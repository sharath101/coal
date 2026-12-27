# Designs and COAL's panel in SolidWorks

**Read this when** you work on a project's designs, the assistant that designs, COAL's own build of a part, the panel page or the SolidWorks add-in.
**Related:** [solidworks.md](./solidworks.md) for what is planned next and why, [documents-and-signing.md](./documents-and-signing.md) for documents and the 3D view, [ai-safety.md](./ai-safety.md) for the measures, [solidworks/README.md](../solidworks/README.md) for the add-in's code, packing and first visit.

This is what is built: the beta ([P169](./decisions.md)). **A designer has made simple parts with it in SolidWorks** ([what has been tried](./solidworks.md#what-has-been-tried)). ⚠ Until the [self-test](#the-bridge-and-the-add-in) has passed there, what those parts didn't use is tested only up to SolidWorks: the assistant with the real model, COAL's own build against hand calculations and what SolidWorks measured at the trial, the panel in a browser with a stand-in, and the add-in's geometry against COAL's build. Made-up parts only ([why](./solidworks.md#before-any-real-file)).

---

## In short

A **design** belongs to a project. It holds a **brief**, the **sizes found** of the product it starts from, **proposals** (what the part could be), and **versions** (the designer's saved files). It is a working copy: nothing here is a document, and nothing is handed in or signed.

```mermaid
flowchart LR
  D["The designer says<br/>what they need"] --> A["The assistant writes<br/>sizes and steps"]
  A --> C["COAL checks them"]
  C -->|"problems"| A
  C --> K["COAL builds the part<br/>and measures it"]
  K -->|"a step can't be made"| A
  K --> P["A proposal: seen in 3D,<br/>sizes to change or confirm"]
  P -->|"Build"| S["The add-in builds it,<br/>held to COAL's build<br/>at each step"]
  S --> V["Save to COAL:<br/>a new version"]
```

## Sizes and steps

One definition, in `shared/src/design/`, is read by the assistant, COAL's build, the page and the add-in.

- **A part is data, never code:** a list of named sizes and a list of steps that use them (`steps.ts`). The kinds: `pull`, `cut`, `spin`, `groove`, `hole` (plain, countersunk, counterbored), `repeat_row`, `repeat_circle`, `mirror`, `round`, `bevel`.
- **Every length and count is a named size with a source:** given, stated, worked out, measured, read off a view, or proposed. A number written straight into a step is refused. The last two are marked until the designer confirms them. A size nobody knows has no value, and a step that uses it is refused.
- **A formula is read, never run** (`formula.ts`): names, numbers, `+ - * /` and brackets.
- **One frame:** `XY` is SolidWorks' Front plane, `XZ` its Top plane, `YZ` its Right plane.
- **The checks** (`check.ts`) tell every problem at once, each with its step, in words.
- **Two things are understood, not refused,** because the assistant writes them so again and again: a place on the other side of the middle told as a size below 0 becomes the size and a minus (`withPlaces`), and a row mirrored together with the step it repeats is mirrored once. What was mirrored may be mirrored again, which is how four corners are made alike.

⚠ The limits (0.05 to 2000 mm, 60 steps, 200 copies) and the margin two builds may differ by (0.01 mm, a thousandth of the volume) are assumptions.

## COAL's own build

`CadBuilder` (`backend/src/modules/designs/builder.ts`) builds the steps with [replicad](https://github.com/sgenoud/replicad) (MIT) over Open CASCADE (LGPL-2.1, used unchanged), each in a process of its own, two at a time, within `DESIGN_BUILD_TIMEOUT_MS` (1 minute). It gives a STEP file, a 3D view, the size, the volume and what each step did to the volume. It notices what a person would miss: a cut that goes the wrong way, a repeated hole that misses the part, a rounding too large for its edge, a part in two pieces.

## The assistant

A chat about a design (`context.designId`) gets four tools and its own instructions (`prompts/design.ts`); no other chat has them.

| Tool | What it does |
|---|---|
| `read_design` | The brief, the sizes found, the part as last proposed, the last change, the versions |
| `save_brief` | Keeps lines of the brief, and the table of sizes found |
| `propose_design` | The whole part. COAL checks and builds it, and answers with what it measured or with the problems. Made [from a picture](#working-from-a-picture), it is also compared with it |
| `propose_change` | Steps and new numbers for the part open in SolidWorks. COAL can't build onto that part, so it is checked and not built |

- **A size's source must be true** (`untrueSources`). The assistant can't call a number *given* or *measured* unless the person wrote it, or *stated* unless a document in the chat or a tool's answer holds it. What the design tools answer doesn't count, so a number can't become true by being proposed first. It can't confirm a size.
- **PDFs are looked at, not only read.** In this chat a PDF of up to 30 pages goes to the model with its pages as pictures, with the message it is attached to. A longer one is read as words, and the assistant asks for the pages that hold the views.
- **What is open in SolidWorks** goes with each message, read by the add-in: the part's steps, sizes, ends, and what is selected, never the file. Its names were typed by someone, so it is outside text and is not kept with the message.
- **With outside text in the chat** (a file, the open part, the web), a proposal and the brief can still be saved, because each waits for the designer. Everything else is locked as in any chat ([ai-safety.md](./ai-safety.md#6-text-the-ai-reads-is-never-an-instruction)).
- **The model** is `AI_MODEL_DESIGN` (the strong one unless set).

**What the reply says.** COAL checks the sizes and the steps, not the words beside them. So the reply may state only numbers that are in the proposal or that the designer wrote, and never that something fits or is strong enough; the exam fails any other number ([R6](./ai-issues.md)).

### Working from a picture

A designer attaches a picture of the part they want, and the part is held to it ([P173](./decisions.md)):

```mermaid
flowchart LR
  P["The designer's<br/>picture"] --> R["A reader writes down<br/>what shapes the part"]
  R --> A["The assistant makes<br/>the part from that"]
  A --> D["COAL builds it and draws it<br/>from the same side"]
  D --> C["A reviewer compares<br/>the two pictures"]
  C -->|"something is wrong:<br/>twice at most"| A
  C -->|"it has the shape"| E["The answer, with<br/>what still differs"]
```

- **Three do it, because one could not.** Asked to check its own part, the assistant that had misread the picture found its mistake in the picture again. A reviewer that saw our drawing first saw that drawing in theirs too. So the picture is read alone, before anything is drawn (`readPicture`), and each drawing is held to that reading by a fresh look that knows nothing of the steps, or of what the assistant believed (`reviewPart`). Both are in `backend/src/modules/ai/pictures.ts`, and their instructions in `prompts/picture.ts`.
- **Both looks use the stronger model** (`AI_MODEL_PICTURE`). On the picture that was reported ([R7](./ai-issues.md)), the everyday model saw the opening in the middle in 5 of 8 tries and which part the grooves cover in 4 of 8; the stronger one, reading it alone, got both right in 8 of 8.
- **The designer's words count over their picture.** Both looks are told what the designer wrote since the picture came: a page that shows three plates is read for the one they mean, and "make the window smaller" isn't corrected back.
- **COAL decides whether it is corrected, not the model** (`afterReview` in `ai/tools.ts`): only what is *wrong* sends it back, at most twice in a reply. What could only be *closer* doesn't. A whole part is sent at most six times in a reply, those that couldn't be built included.
- **COAL draws the part itself** (`backend/src/modules/designs/draw.mjs`), in the process that builds it, with no screen and no library: shaded faces, the edges, and X, Y and Z in the corner. The side is told by the faces in view (`shared/src/design/look.ts`).
- **What was read stays with the reply** (`found`), so "make the grooves deeper" is compared with the same picture, and it isn't read or paid for twice.
- **The picture gives the shape, never a size.** What the designer didn't give is proposed, and they confirm it.
- **The part is made as before when there is no reading:** the picture shows no part, a look fails, or the person has used up their share. ⚠ A view inside a PDF is looked at by the assistant alone.

What still can't be made, whatever the picture shows: a hole at an angle, a sloping or hollowed face, a thread, and several parts together ([solidworks.md](./solidworks.md#the-phases)).

### What a request costs

Measured on 24 December 2026, at Anthropic's list prices ([how COAL counts](./workstation-and-ai.md#what-a-reply-costs)), before the instructions were kept for an hour:

| | Sonnet 5.5 | Opus 5.5 |
|---|---|---|
| Making a plain plate from a description | US$0.10 | US$0.19 |
| "A hole here", on the open part | US$0.05 | US$0.09 |
| "Make this plate 80 long" | US$0.02 | US$0.03 |
| Reading a 24-page guide for its sizes | US$0.23 | Not tried |

- **Both got every one right,** in about the same time, so Sonnet stays the model here.
- **From a picture it costs more:** each look by the stronger model is 3 to 6 cents and 10 to 30 seconds. On 24 December 2026, over the two pictures of [R7](./ai-issues.md), a plate came to about US$0.30 and 1½ to 2½ minutes, a cage with many details to US$0.22 to 0.73 and 1½ to 4 minutes, and a simple block to US$0.14 to 0.28 and a little over a minute. The long ones were drawings that couldn't be built and were sent again; most of what stopped them is [understood now](#sizes-and-steps).
- **Most of it is not the work on the part.** The tools and the instructions, about 32,000 tokens, go with every call: reading them in was 80% of what the plate cost, and after a pause of five minutes the next request paid for them again. So here they are kept ready for an hour after each use ([P171](./decisions.md)). Measured the same day: a request seven and a half minutes after another read nothing in again, and cost US$0.04 instead of about US$0.12. The first request of the hour costs about US$0.05 more.

### The design exam

`pnpm eval:design` asks the real model for made-up parts in words and grades the part COAL builds on its size and volume, never on the reply's words (`backend/eval/design-cases.ts`). It also holds a guide with a planted instruction, a request with too little to go on, three changes to an open part, and two asked by the admin as [test parts](#test-parts), one of them for what COAL holds. One part is only in a picture, a made-up block that COAL draws itself: what is graded is the part, whichever way it lies (`backend/test/design-exam.test.ts` checks the grading without a model). Every reply is also checked for numbers nobody can vouch for. About US$1.20 and a minute and a half, so by hand: when the design instructions, tools, steps or model change.

On 24 December 2026 (`claude-sonnet-5-5`, and `claude-opus-5-5` for the picture): **14 of 14** (and 13 of 13 before the picture was added). A real public guide of 24 pages was also read: lengths and hole count stated with their pages, spacing and end distance worked out, eight sizes listed as missing and none made up (43 seconds, US$0.23).

## The panel

`/panel` on the website, made to be narrow. It asks for a project (only the ones the person works on), lists its designs, and opens one with three tabs:

- **Assistant.** The chat, with the last proposal and its button above the message box.
- **Part.** The last whole part in 3D, its sizes to change or confirm, **Build in SolidWorks**, *How it is made*, and the STEP to download.
- **Versions.** Every saved version, and **Save to COAL**.

**Brief** opens the brief. In a wide window the assistant stays on the left and the part or the versions are beside it. In an ordinary browser everything works but building, saving and opening.

Designers come to it from SolidWorks: COAL's menu has no link to it ([D26](./decisions.md)). It has no bar at the top, so who is signed in, and **Sign out**, are at the foot of its lists.

## Test parts

The admin tries the design assistant on any part, with no project ([D26, P170](./decisions.md)): **Set-up → Test parts**, or the panel in SolidWorks when the admin signs in there. **New part** starts one at once, numbered, and opens it. From there it is a design like any other: the same assistant tools, checks, COAL build, sizes to change, and in SolidWorks Build, versions and Undo. On the computer its files are in `Documents\COAL\Test parts`.

- **It belongs to no project** (`designs.project_id` is empty), and only the admin sees it.
- **The admin still sees nothing COAL holds** ([roles-and-access.md](./roles-and-access.md#the-admin)). The chat has the design tools, the papers attached to it and the web, and nothing that reads a record. Asked about projects or people, it says that the page is only for trying parts.
- **It uses the real assistant,** so it costs about what a designer's request costs ([above](#what-a-request-costs)), within everyone's limit, and shows under Assistant use as the admin's.

⚠ Whether the page stays once Jayon uses COAL is open.

## The bridge and the add-in

The page and the add-in pass messages; the add-in knows the actions in `shared/src/design/bridge.ts` and no others: say hello, read the open part, build, change, undo, collect files, upload one, open a version, self-test, give its log.

- **It listens only to COAL's address,** written beside it by the installer. It holds no password and no key: a file goes to a one-time link the page was given.
- **Each step is held to COAL's build.** If the volume comes out wrong, the step is taken back and tried the other way round; if it is still wrong, everything is taken back and it says at which step.
- **A change is all or nothing,** and **Undo** takes it back at once. A change that breaks a later step of the part is taken back.
- **Nothing on the designer's computer is written over.** Files are in `Documents\COAL\project\design`; an opened version is a new copy.
- **The self-test** builds five made-up parts that use every kind of step, compares each with COAL's, and closes them.

## Versions and files

- A version holds the SolidWorks file, its STEP and a picture, with a note. It is never changed or removed (the database refuses it).
- SolidWorks' own files are accepted only here (`purpose: design`); a document is still its STEP file or its PDF ([S22](./open-questions.md)).
- Its STEP gets a 3D view as a document's does.

## Who may do what

⚠ Assumed ([S22](./open-questions.md)): everyone who works on the project sees its designs, except the Board; the design engineers, the R&D Lead and the R&D Head of the project change them and may open the SolidWorks files. A [test part](#test-parts) is the admin's alone, and is all the admin sees of designs.
