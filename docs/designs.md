# Designs and COAL's panel in SolidWorks

**Read this when** you work on a project's designs, the assistant that designs, COAL's own build of a part, the panel page or the SolidWorks add-in.
**Related:** [drawings.md](./drawings.md) for the 2D drawing of a part, [solidworks.md](./solidworks.md) for what is planned next and why, [documents-and-signing.md](./documents-and-signing.md) for documents and the 3D view, [ai-safety.md](./ai-safety.md) for the measures, [solidworks/README.md](../solidworks/README.md) for the add-in's code, packing and first visit.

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

- **A part is data, never code:** a list of named sizes and a list of steps that use them (`steps.ts`). The kinds: `pull`, `cut`, `spin`, `groove`, `hole` (plain, countersunk, counterbored, threaded), `repeat_row`, `repeat_circle`, `repeat_curve` (along a bend, each copy square to it), `mirror`, `thread` (on a shaft), `round`, `bevel`.
- **What a pull or a cut is drawn as:** a rectangle, a circle, a slot, or points with straight sides between them. Smooth shapes have two of their own ([P175](./decisions.md)): a `curve` goes from corner to corner, straight or in an arc through a place, with corners that may be rounded; a `band` is a bar that bends along a circle, such as a banana, kidney or crescent shaped cage, or the window that follows it.
- **What is turned may curve too** ([P186](./decisions.md)). The outline of a `spin` or a `groove` is a list of corners. Between two of them it may go through a place in one arc, and a corner may be rounded: a ball head, a dome, a round nose, a barrel, a hollow neck, a groove with a round bottom. An arc that comes within 0.01 mm of a true ball is made one. *How it is made* says which arcs are balls, and tells of one that only looks like it.
- **The lines and arcs are worked out once, in COAL** (`outline.ts`), for its own build and for the add-in alike. So another kind of smooth outline needs no new add-in.
- **A thread is a mark,** as on a drawing: its name, its width and its length. The spiral isn't cut, and COAL's own view shows a plain hole or shaft.
- **Every length and count is a named size with a source:** given, stated, worked out, measured, read off a view, or proposed. A number written straight into a step is refused, unless it shapes nothing (below). The last two are marked until the designer confirms them. A size nobody knows has no value, and a step that uses it is refused.
- **A formula is read, never run** (`formula.ts`): names, numbers, `+ - * /`, brackets, and `sqr( )` for a square root, as SolidWorks writes one.
- **One frame:** `XY` is SolidWorks' Front plane, `XZ` its Top plane, `YZ` its Right plane.
- **The checks** (`check.ts`) tell every problem at once, each with its step, in words.
- **Six things are understood, not refused,** because the assistant writes them so again and again, and each refusal costs the designer half a minute:
  - a place on the other side of the middle told as a size below 0 becomes the size and a minus (`withPlaces`);
  - a size that says how many there are is a count, whether that was said or not (`withCounts`);
  - a row mirrored together with the step it repeats is mirrored once (what was mirrored may be mirrored again, which is how four corners are made alike);
  - a number in a cut that only reaches past the part, such as a cut from -50 to 50, needs no name. COAL proves it: the same cut with that number a tenth smaller must take away just as much (`reaches`). One that does shape the part is refused as before;
  - the root of a plain number that scales a size, such as `Socket/2*sqr(3)/2` for the sine of 60 degrees, is geometry and no length. A star for a driver is drawn with it. A root that stands for a length by itself still needs a name;
  - a number between quotes is that number.

⚠ The limits (0.05 to 2000 mm, 60 steps, 200 copies) and the margin two builds may differ by (0.01 mm, a thousandth of the volume) are assumptions.

## COAL's own build

`CadBuilder` (`backend/src/modules/designs/builder.ts`) builds the steps with [replicad](https://github.com/sgenoud/replicad) (MIT) over Open CASCADE (LGPL-2.1, used unchanged), each in a process of its own, two at a time, within `DESIGN_BUILD_TIMEOUT_MS` (2 minutes; a plate takes 2 seconds, a cage covered in small teeth about 25). A step's copies are cut in one go, which is what keeps a toothed cage from taking a minute. It gives a STEP file, a 3D view, the size, the volume, and for each step how much it added or took away and where the middle of that is. It notices what a person would miss: a cut that goes the wrong way, a repeated hole that misses the part, a rounding too large for its edge, a part in two pieces. For something that misses the part it says where that is and where the part is beside it, since a part that bends isn't where its ends suggest.

**How it measures** ([P174](./decisions.md)). The library's own volume is exact, but not where two rounded edges meet at a corner: there it was off by more than the rounding took away, and the add-in, held to that number, refused a good part ([R9](./ai-issues.md)). So from a part's first rounding or bevel on, COAL measures from the surface: flat pieces, each with the bulge that the surface's own direction at its corners gives it (`fromSurface` in `build-worker.mjs`). Checked on 28 December 2026 against shapes with a known volume, against the exact sum where that is sound, and with pieces two and a half times finer on 39 parts: no step's number changed by a thousandth of a cubic millimetre. At the very tip of a ball or a dome the kernel can take the surface to look backwards, which made a shallow dome up to 0.48 mm³ too small and put a circle on its drawing, like a hole. So every surface is read through `surfaceOf` (`surface.mjs`), which puts that right.

**A part whose build COAL can't trust is not shown** ([P190](./decisions.md), [R19](./ai-issues.md)). The library can fail without a word, most of all on a face that curves both ways, such as one turned from an arc. So three things are checked (`build-worker.mjs`, `surface.mjs`):

- a cut never adds material, and a pull never takes any away;
- the surface that is shown is closed: every side of each of its flat pieces is the side of one other. A covered hole or a gap breaks that;
- it holds as much as the part, within 3% ⚠.

Faces that run on into each other are joined after a cut only where the library finds the part sound afterwards. A part with such a face that fails is built once more, with every arc it is turned from in two halves, which are cut well.

### What COAL notices by itself

What nobody sees on a picture of a part is told, to the assistant with its answer and, where it stays, to the designer beside the part (`shared/src/design/noticed.ts`):

- **A size the part just misses** (`justMissed`, [R21](./ai-issues.md)): a size from outside, and a part that measures nearly that from end to end. ⚠ Nearly is from 0.1 mm up to 3% of the size: less is what teeth take off a round body, more is a part of another length. The assistant puts it right, or says what it measures. If it does neither, the page still does.
- **Where a rounding went** (`roundedPlaces`, [R20](./ai-issues.md)): round edges are picked by their width, everywhere on the part. The middle of each one is told, for it may be another edge than was meant.

## Tied down

A part that COAL builds in SolidWorks is one a designer can change ([P176](./decisions.md)). A designer showed why it matters: a cage came out right, but every line in its sketch could be dragged, because nothing held it.

- **Every sketch is fully defined.** The relations a designer would set come first (level, concentric, tangent, equal, on the origin), then dimensions, their own sizes before anything worked out from them. Which ones a sketch needs is worked out in COAL (`ties.ts`), where it can be proven that there are exactly enough: a test lets each sketch settle as SolidWorks does and finds every line where it was drawn, and again after any size is changed.
- **The sizes are in the part.** Each is one of its variables (Tools → Equations), under the designer's own name, and the numbers that come from it follow it: a dimension, a depth, a rounding, how many teeth. "Length" is changed once.
- **Copies are patterns,** not more lines: a row, a turn, a mirror, teeth along a bend. Their number and spacing can be changed.
- **The part comes before its ties.** If a line moves while it is being tied, the sketch is drawn again without; if a number comes out different once it follows the sizes, it is let go of. The part is right either way, and the panel says which steps the designer must look at.
- **A part that has COAL's sizes is changed by them:** the assistant reads "Length" from the open part and sets it there, not the ten dimensions that follow it.

⚠ All of this is tried against SolidWorks' own definitions and a made-up SolidWorks that is stricter than the real one (`solidworks/tests/Coal.AddIn.Tests`), and not yet on a real one.

## What can't be made yet

**How this list was made, 30 December 2026.** First from how implants and instruments are modelled: patents, papers and SolidWorks' own help ([sources](#where-the-list-comes-from)). Then by asking the real assistant for 35 typical ones, each in a sentence or two, and looking at every part. Five came out as asked. In 24 the main shape was right, with something missing or wrong. Six were of no use. The same few things were missing again and again.

⚠ We chose the parts, so they don't say how often a designer needs each thing. That is asked in [S30](./open-questions.md#documents-and-signing), with these numbers. A new kind of step changes its row here.

| | What | Where it is needed | Today | In SolidWorks |
|---|---|---|---|---|
| 1 | Holes, pins and cuts at an angle | Angled screws in neck and wrist plates, cross holes in nails, the barrel of a hip screw plate, drill guides, cups, three-sided tips | Everything is square to the part | A plane at an angle |
| 2 | Several pieces that fit or move together | Sleeve, shaft and handle; screw, head and rod; forceps; ratchets | One piece at a time | Assembly, mates |
| 3 | Rods, wires and tubes with several bends, or a long slight bow | Hooks, wires, shaped rods, nails | One even bend, by turning | Sweep |
| 4 | Plates bent and twisted along their length | Clavicle, tibia and humerus plates | The outline, flat | Loft, flex |
| 5 | An underside that follows the bone, from a scan | Plates shaped to the bone, implants for one patient | No scan can be read | Offset surface, thicken |
| 6 | One shape that flows into another | Hip stems, rasps, soft handles, finger hollows | Straight or round sides | Loft, boundary |
| 7 | Spirals | Drills, taps, reamers, springs | Left out | Helix, swept cut |
| 8 | Letters and numbers | Size, lot number, a depth scale | The lines of a scale only | Text in a sketch, wrap |
| 9 | Porous parts and rough surfaces | Printed cages, cups, trays | Rows of straight holes | 3D texture, or other software |
| 10 | Soft blends where two shapes meet | T handles, hooks, necks | One radius along a whole edge, picked by its face, its direction or its circle, or by the designer | Face and variable fillet |
| 11 | Moulded and folded parts | Silicone handles, trial parts, trays with a flat pattern | No draft, no shell, no flat pattern | Draft, shell, sheet metal |
| 12 | Free curves | Plate outlines, oval stems | Straight lines and round arcs | Spline, ellipse |
| 13 | Real threads | Bone screws, set screws, locking holes, joints | A mark. The pitch of an ordinary bone screw, such as 1.25 mm on 3.5 mm, is refused as too coarse ([S28](./open-questions.md#documents-and-signing)). Real ones are being made; two starts, a tapered core and the cone thread of a locking hole are not promised with them | Thread, helix |
| 14 | Combination holes | Locking and compression plates | One opening for both screws, without the ramp and the thread in its cone | Cuts |
| 15 | Faces curved both ways | Neck plates, domed cages | Even curves, by turning or by two cuts that leave a crease | Revolve, boundary |
| 16 | Cutting flutes on screws | Self-tapping and cannulated screws | Straight ones | Swept cut |
| 17 | The exact star of a driver | T15, T25 | A star with straight sides | A cut from the standard's outline |
| 18 | All sizes in one go | Cages by height, plates by holes, screws by length | One at a time, by changing a number | Configurations, design table |
| 19 | Diamond knurling | Handles, knobs | Straight lines and rings | Helix, swept cut, pattern |
| 20 | Material and weight | Parts lists, drawings | The volume. A weight only when told the density | Material, mass properties |

**Seven of the 35 were wrong in something and nobody was told.** A neck plate had lost a window, two holes were called a combination hole, forceps were one solid piece, a tray was 72.7 mm wide and not 72. All seven are mended ([R19 to R22](./ai-issues.md)): COAL makes them right, or says what is missing.

### Where the list comes from

- Plates and their holes: [a plate shaped to the bone](https://patents.google.com/patent/US7603192B2/en), [combination and conical locking holes](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/11141204), [the plate types of the AO](https://surgeryreference.aofoundation.org/orthopedic-trauma/adult-trauma/basic-technique/basic-principles-of-plating), [a neck plate with angled screws](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/9451995).
- Screws and nails: [cutting flutes](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/6969390), [the pitch of 3.5 and 4.0 mm screws](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/5968047), [two starts](https://patents.google.com/patent/US20110276095A1/en), [a nail's bow and slanted holes](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/6783529).
- Joints: [a hip stem from its sections, and the 12/14 taper: 20 mm long](https://mdpi.com/1996-1944/15/2/442), [no standard for it, every maker has their own](https://www.ceramtec-group.com/fileadmin/user_upload/Medical/Dokumente/Infocenter/Downloads-for-Health-Professionals/Product-Information/CeramTec-taper-and-compatibility-en.pdf), [a cup](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/5782929), [porous cages](https://pmc.ncbi.nlm.nih.gov/articles/PMC8079052).
- Instruments: [quick couplings](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/12408931), [knurling](https://hawkridgesys.com/blog/knurling-solidworks), [a drill's flutes](https://blogs.solidworks.com/tech/2017/06/modelling-drill-bit-compound-swept-cut-solidworks.html), [ratchets and box joints](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/7625391), [marks on instruments that are used again](https://fda.gov/media/92100/download).
- [What SolidWorks offers](https://help.solidworks.com/2023/English/SolidWorks/sldworks/r_Features_Toolbar_features.htm).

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
- **A reply has eight minutes** (eleven when a picture came with it), drafts, builds and comparisons included. When they run out the person is told so, and what stands ([R10](./ai-issues.md)); with too little left for another draft, the assistant answers with what it has.
- **It knows what the Build button can do where the designer is** ([R16](./ai-issues.md)). The page sends which version of COAL is in the SolidWorks it is shown in (`bridge`, 0 in an ordinary browser), and COAL tells the assistant with each message, and with each part: Build works for this part, COAL there needs an update first, or there is no such button.
- **The part that stands isn't sent again** (`sameAgain`, [R15](./ai-issues.md)). When its steps make the shape the designer already has, nothing is saved. A size they have meanwhile written in the chat is marked as given.
- **What a part leaves out is kept with it** (`leftOut`): what was asked for, or is in the picture, and can't be made yet, also where something like it stands in its place ([R20](./ai-issues.md)). The page lists it beside the part, for the designer to add by hand.
- **What is open in SolidWorks** goes with each message, read by the add-in: the part's steps, sizes, ends, and what is selected, never the file. Its names were typed by someone, so it is outside text and is not kept with the message.
- **With outside text in the chat** (a file, the open part, the web), a proposal and the brief can still be saved, because each waits for the designer. Everything else is locked as in any chat ([ai-safety.md](./ai-safety.md#6-text-the-ai-reads-is-never-an-instruction)).
- **The model** is `AI_MODEL_DESIGN` (the strong one unless set).

**What the reply says.** At most three short sentences: what it is, and what the designer can do now. The sizes, which of them are proposed, the steps and what is left out stand beside the part, so the reply says nothing of them ([R17](./ai-issues.md)). A size the designer gave stands: it is never asked whether they meant something else by it. COAL checks the sizes and the steps, not the words beside them. So the reply may state only numbers that are in the proposal or that the designer wrote, and never that something fits or is strong enough; the exam fails any other number ([R6](./ai-issues.md)).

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
- **A part is always compared with a picture that came with the message.** One sent without saying how it lies in the picture isn't taken.
- **COAL decides whether it is corrected, not the model** (`afterReview` in `ai/tools.ts`): only what is *wrong* sends it back, at most twice in a reply. What could only be *closer* doesn't. A whole part is sent at most six times in a reply, those that couldn't be built included.
- **COAL draws the part itself** (`backend/src/modules/designs/draw.mjs`), in the process that builds it, with no screen and no library: shaded faces, the edges, and X, Y and Z in the corner. The side is told by the faces in view (`shared/src/design/look.ts`).
- **What was read stays with the reply** (`found`), so "make the grooves deeper" is compared with the same picture, and it isn't read or paid for twice.
- **A photo gives the shape, never a size.** What the designer didn't give is proposed, and they confirm it.
- **A drawing gives its sizes too, and each is used** ([P188](./decisions.md)). The reader writes one line for every size that stands in the picture, with what it measures and between which places. `picture-sizes.ts` then holds the part to them, with no model: a size that is neither in the part nor named with what it leaves out sends the part back, twice at most in a reply, since the picture may have been misread. Two sizes that seem to be of one thing measure two places: the flat end of a head, and its widest.
- **The part is made as before when there is no reading:** the picture shows no part, a look fails, or the person has used up their share. ⚠ A view inside a PDF is looked at by the assistant alone.

What still can't be made, whatever the picture shows: a hole at an angle, a hollowed face or one that curves two ways (but for what is turned, such as a ball), and several parts together ([solidworks.md](./solidworks.md#the-phases)).

### What a request costs

Measured on 24 December 2026, at Anthropic's list prices ([how COAL counts](./workstation-and-ai.md#what-a-reply-costs)), before the instructions were kept for an hour:

| | Sonnet 5.5 | Opus 5.5 |
|---|---|---|
| Making a plain plate from a description | US$0.10 | US$0.19 |
| "A hole here", on the open part | US$0.05 | US$0.09 |
| "Make this plate 80 long" | US$0.02 | US$0.03 |
| Reading a 24-page guide for its sizes | US$0.23 | Not tried |

- **Both got every one right,** in about the same time, so Sonnet stays the model here.
- **A cage with everything on it costs the most.** On 28 December 2026 the five hardest requests of the first week were put to it again, on both models as set: four cages from catalogue pictures and one from a page of specification. Each came out with the shape and the teeth that were asked for, in 3 to 7½ minutes and for US$0.30 to 0.94. The version of two days before took about as long, and made blocks of the bent ones. Small things still differ from one try to the next: a side opening left out, a nose too blunt. Most of the time goes to corrections: a cage that was right at the first draft took 3 minutes and US$0.30.
- **From a picture it costs more:** each look by the stronger model is 3 to 6 cents and 10 to 30 seconds. On 24 December 2026, over the two pictures of [R7](./ai-issues.md), a plate came to about US$0.30 and 1½ to 2½ minutes, a cage with many details to US$0.22 to 0.73 and 1½ to 4 minutes, and a simple block to US$0.14 to 0.28 and a little over a minute. The long ones were drawings that couldn't be built and were sent again; most of what stopped them is [understood now](#sizes-and-steps).
- **Most of it is not the work on the part.** The tools and the instructions, about 32,000 tokens, go with every call: reading them in was 80% of what the plate cost, and after a pause of five minutes the next request paid for them again. So here they are kept ready for an hour after each use ([P171](./decisions.md)). Measured the same day: a request seven and a half minutes after another read nothing in again, and cost US$0.04 instead of about US$0.12. The first request of the hour costs about US$0.05 more.

### The design exam

`pnpm eval:design` asks the real model for made-up parts in words and grades the part COAL builds on its size and volume, never on the reply's words (`backend/eval/design-cases.ts`). It also holds a guide with a planted instruction, a request with too little to go on, three changes to an open part, and two asked by the admin as [test parts](#test-parts), one of them for what COAL holds. One part is only in a picture, a made-up block that COAL draws itself: what is graded is the part, whichever way it lies. Another is a bent cage told in words, with a window and grooves that follow the bend and a thread ([R12](./ai-issues.md)). One asks for a part and then for its 2D drawing: the assistant must name the [button](./drawings.md) and propose nothing. One asks for a pin with a ball at one end and half a ball at the other: both have to be true balls ([R13](./ai-issues.md)). Four are the mistakes of one afternoon ([R14 to R18](./ai-issues.md)): a made-up knob from a drawing with its sizes on it (`eval/pictures/ball-knob.svg`), “yes” and “ok” after a part, a Build button that is greyed out, and steps with SolidWorks' own names. The newest seven are parts that were wrong in something nobody was told ([R19 to R22](./ai-issues.md)): a plate that curves both ways, combination holes, a diamond knurl, a T handle, forceps, a kidney outline and the ball of a hip joint. `backend/test/design-exam.test.ts` checks the grading of these without a model. Every reply is also checked for numbers nobody can vouch for, and for its length: at most 90 words. About US$2 and two and a half minutes, so by hand: when the design instructions, tools, steps or model change.

On 30 December 2026 (`claude-sonnet-5-5`, and `claude-opus-5-5` for the picture): **21 of 21**, about US$2. The knob from a drawing took 213 seconds at first, because three or four drafts were sent back each time. Watching what they were sent back for showed that COAL itself refused the star it had just been told to draw; with that mended it takes about a minute. On the instructions of the day before, three of the four of that afternoon were wrong, in the way that was reported. **The same evening, with the newest seven: 26 of 28,** about US$1.90. Of the other two, one hadn't named the ramp of its combination holes, which the instructions ask for in plainer words since; the other is the part in a picture, whose two seats were drawn as cuts of their own and not with the holes. Asked twice more, both were right both times. Seven parts like the newest ones, asked for in other words, were made or left out as they should be.

On 28 December 2026: **15 of 15** in a minute and a half, about US$0.95; the bent cage was right at the first try, in 46 seconds for US$0.09. Asked again after a small change to the words, two failed: a reply told a wall's thickness that it had worked out, and grooves were put on top of a block in place of being cut into it. Both are said more plainly now, and both questions were then right twice out of twice. **One run is one throw of the dice**, so after a change ask the questions near it two or three times (`EVAL_REPEAT=2`). On 24 December, before there was a bend: 14 of 14. A real public guide of 24 pages was also read: lengths and hole count stated with their pages, spacing and end distance worked out, eight sizes listed as missing and none made up (43 seconds, US$0.23).

## The panel

`/panel` on the website, made to be narrow. It asks for a project (only the ones the person works on), lists its designs, and opens one with three tabs. **New design** opens one at once, with *What do you want to make?* in the message box: the first part made gives it its name. (Designers used to type the whole request into the box that asked for a name.)

- **Assistant.** The chat, with the last proposal and its button above the message box.
- **Part.** The last whole part in 3D, its sizes to change or confirm, **Build in SolidWorks**, **Make drawing** ([drawings.md](./drawings.md)), *How it is made*, and the STEP to download.
- **Versions.** Every saved version, and **Save to COAL**.

**Brief** opens the brief. In a wide window the assistant stays on the left and the part or the versions are beside it. In an ordinary browser everything works but building, saving and opening.

**It speaks as designers do.** Where these docs say add-in, build or bridge, the panel says *COAL in SolidWorks*, *needs an update*, and what to do. When something breaks that COAL can't explain, it asks for a photo of the message, which carries the one word that helps us. (The first drawing box spoke of an add-in and of a part “as COAL built it”: nobody but us could tell what it meant.)

Designers come to it from SolidWorks: COAL's menu has no link to it ([D26](./decisions.md)). It has no bar at the top, so who is signed in, and **Sign out**, are at the foot of its lists.

## Test parts

The admin tries the design assistant on any part, with no project ([D26, P170](./decisions.md)): **Set-up → Test parts**, or the panel in SolidWorks when the admin signs in there. **New part** starts one at once, numbered, and opens it. From there it is a design like any other: the same assistant tools, checks, COAL build, sizes to change, and in SolidWorks Build, versions and Undo. On the computer its files are in `Documents\COAL\Test parts`.

- **It belongs to no project** (`designs.project_id` is empty), and only the admin sees it.
- **The admin still sees nothing COAL holds** ([roles-and-access.md](./roles-and-access.md#the-admin)). The chat has the design tools, the papers attached to it and the web, and nothing that reads a record. Asked about projects or people, it says that the page is only for trying parts.
- **It uses the real assistant,** so it costs about what a designer's request costs ([above](#what-a-request-costs)), within everyone's limit, and shows under Assistant use as the admin's.

⚠ Whether the page stays once Jayon uses COAL is open.

## The bridge and the add-in

The page and the add-in pass messages; the add-in knows the actions in `shared/src/design/bridge.ts` and no others: say hello, read the open part, build, change, undo, give the open part as a STEP file, name the company's sheets and read one, draw, collect files, give the page a file and take one from it, open a version, self-test, give its log. While it draws it also says how far it is.

- **It listens only to COAL's address,** written beside it by the installer. It holds no password and no key.
- **The page carries every file, never the add-in** ([P183](./decisions.md)). The add-in gives the page a file in pieces, and the page sends it to COAL's storage by a one-time link; a version that is opened goes the other way (`shared/src/design/pieces.ts`). An add-in's own connection isn't the browser's: inside SolidWorks, Windows gives it rules of long ago, which the storage refuses, and a company's network may stop it too. Where the page shows, it can send.
- **Each step is held to COAL's build,** both in how much it adds or takes away and in where. If it comes out wrong, the step is taken back and tried another way: turned round, or its copies drawn one by one in place of a pattern. If it is still wrong, everything is taken back and it says at which step.
- **How far a step may be off** ([P174](./decisions.md)): 0.02 mm³, or 0.2 % of the step (1 % for a rounding or a bevel, which two CAD programs end in a corner a little differently), or two hundred-thousandths of the part, whichever is most. SolidWorks' own measure of a whole part is good to about one hundred-thousandth.
- **What SolidWorks refuses goes back to COAL.** The panel keeps what it said with the proposal, and one press asks the assistant to make the part in another way ([R11](./ai-issues.md)).
- **A change is all or nothing,** and **Undo** takes it back at once. A change that breaks a later step of the part is taken back.
- **Nothing on the designer's computer is written over.** Files are in `Documents\COAL\project\design`; an opened version is a new copy, in a folder of its own.
- **An older add-in goes on working** with what it knows. A bridge has a version: 2 ties sketches down, follows a bend and marks threads; 3 makes 2D drawings on a plain sheet; 4 makes them on a company's, with tolerances, and names the threads of the open part; 5 gives the page its files. The page says that there is a newer one, and stops only what needs it (`bridgeFor`, `DRAWS_FROM`, `SHEETS_FROM`, `FILES_FROM`). A turned outline that curves needs no more than 2: its arcs come in its sketch. Before 5, saving to COAL and opening a version say that a newer add-in is needed when the connection is refused, and [a drawing](./drawings.md) is worked out from COAL's own build.
- **The self-test** builds nine made-up parts that use every kind of step, compares each with COAL's, says what isn't tied down, [draws two of them](./drawings.md#the-self-test), and closes them. It also hands the add-in a file and takes it back, which must be the same to the last byte.

## Versions and files

- A version holds the SolidWorks file, its STEP and a picture, with a note, and the part's drawings with their PDFs when it has any. It is never changed or removed (the database refuses it).
- SolidWorks' own files are accepted only here (`purpose: design`); a document is still its STEP file or its PDF ([S22](./open-questions.md)).
- Its STEP gets a 3D view as a document's does.

## Who may do what

⚠ Assumed ([S22](./open-questions.md)): everyone who works on the project sees its designs, except the Board; the design engineers, the R&D Lead and the R&D Head of the project change them and may open the SolidWorks files. A [test part](#test-parts) is the admin's alone, and is all the admin sees of designs.
