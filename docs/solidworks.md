# COAL in SolidWorks

**Read this when** you work on design files (3D models, drawings), the 3D view of a model, or the COAL panel in SolidWorks.
**Related:** [documents-and-signing.md](./documents-and-signing.md) for documents, versions and the 3D view, [workflow.md](./workflow.md) for steps 7, 8 and 13, [documents-page.md](./documents-page.md) for a step's documents, [ai-safety.md](./ai-safety.md) for the checklist a new AI feature follows, [roadmap.md](./roadmap.md) for where this sits.

**This is the plan. Built so far:** the [3D view](./documents-and-signing.md#the-3d-view-of-a-model) ([P165](./decisions.md)) and most of [the beta](#the-phases) ([P169](./decisions.md)); **what is built is described in [designs.md](./designs.md), [threads.md](./threads.md) and [drawings.md](./drawings.md)**, and this page says why and what comes next. A designer has made simple parts with it in SolidWorks ([what has been tried](#what-has-been-tried)). The founders decided that the assistant designs from the first beta and that COAL keeps the SolidWorks files ([D24](./decisions.md)); how it is done below is a proposal.

⚠ marks an assumption. The questions behind them are [below](#questions).

---

## The idea

A designer opens SolidWorks and COAL is there, in a panel on the right. It does four jobs:

1. **It designs with you.** Say what you need in words, give it the papers and pictures of a product that exists, or point at an old part. The assistant proposes the design, and SolidWorks builds it as an ordinary part you can carry on with.
2. **It keeps your files.** Every project's designs, with every version, one click away. No shared folders, no `final_v3_new`.
3. **It does the dull part.** Drawings, title blocks, parts lists, the facts a form asks for.
4. **It checks before others do.** What is missing or doesn't add up, before the Lead sees it.

And three things it never does: **sign, release, or build anything the designer didn't press a button for.**

## A few words

| Word | What it means here |
|---|---|
| **Part, assembly, drawing** | SolidWorks' three kinds of file: one solid piece (`.SLDPRT`), several pieces put together (`.SLDASM`), and the 2D sheet made from either (`.SLDDRW`) |
| **STEP** | The exchange format any CAD program opens. It holds the finished shape, not how it was made |
| **Predicate** | A product already on the market somewhere in the world, usually another maker's, that the new design starts from. There is no SolidWorks file of it: the designer has a paper, a brochure, a surgeon's guide or a regulator's summary, and the views in them. (Regulators use the same word for the product a new one is compared with. It is often the same one, not always) |
| **Earlier design** | One of Jayon's own, with its SolidWorks file |
| **Add-in** | A program that plugs into SolidWorks and starts with it |
| **Steps** | How a part is made in SolidWorks: draw an outline, pull it up into a solid, cut, repeat, round the edges. SolidWorks keeps the list, so a number in it can be changed later |
| **PDM** | A system that looks after design files: one store, versions, one editor at a time, release |

## How designers work, and where this helps

As the founders describe it ⚠ (to be confirmed with the designers):

| Where the design starts | How often | What the assistant does |
|---|---|---|
| **A predicate,** known from papers, documents and views | Most | Reads them, puts every size in one table with where it comes from, says what is missing, and drafts a new part ([below](#starting-from-a-predicate)) |
| **A small change** to an existing design, for a custom order | Some | Finds which numbers to change, shows old and new, changes a copy |
| **A new product** | Rare | Helps look for what exists (COAL's research and web tools), then drafts from the brief |

So **most models are built new,** from documents, and not by changing a file somebody already has. That makes reading the documents and drafting a part the heart of the beta.

After the model come the 2D drawing, the documents, the Lead's review and the sign-off of step 7 or 8.

## The panel

One tab in SolidWorks' strip on the right, in three parts. It follows COAL's rule for people who are not technical: show little, and put the rest behind one plain button.

```
┌ COAL ───────────────────────────┐
│ Project: made-up knee plate   ▾ │   only the projects this person works on
│ [ Designs ]  [ Assistant ]  [ To do ]
│                                 │
│ Tibial plate          Saved 14:20│   the open file's design is on top
│   you have it · version 6       │
│   [ Save to COAL ]  [ Versions ]│
│                                 │
│ Drill guide                     │
│   Dina Example has it · v2      │   open to look, not to change
│   [ Open ]                      │
│                                 │
│ [ New design ]                  │
└─────────────────────────────────┘
```

- **Designs.** The project's designs, each with a picture, who has it, and its versions.
- **Assistant.** The same assistant as the Workstation, in the project's chat. It also knows the part that is open.
- **To do.** What step 7 or 8 still needs, comments that came back from the Lead, and the person's own tasks.

The panel shows a page of the COAL website, so it is changed without touching the designers' PCs. Only the thin layer that talks to SolidWorks is installed.

## Designing with the assistant

### The brief comes first

Every design starts with a short **brief**, which the assistant writes by asking: what it is for, what it fits with, the sizes that are fixed, the material, what it is based on, what must not change. The designer corrects it and keeps it with the design.

It is worth the two minutes, because everything later uses it: the draft, the checks, the drawing and the forms. **It is also what gives the assistant the context to review anything.**

**Every size says where it comes from:** given by the designer, stated in a document (with its page), worked out from stated sizes, read off a view, measured on a sample, or proposed by the assistant. One read off a view or proposed is marked until the designer confirms it. A missing size is asked for, never made up.

### Starting from a predicate

1. **Gather.** The designer drops in what they were given: papers, brochures, guides, pictures. What the team kept as the project's sources at steps 0 to 2 is already there. The assistant can look for more in the places COAL already searches: published studies, the US clearances and device list, and makers' pages.
2. **Read.** The words and tables, and the pages as pictures, because the views matter as much as the words.
3. **One table of sizes.** From a real public guide of a common straight plate, tried on 23 December 2026:

   | Size | Value | How it is known |
   |---|---|---|
   | Length | 33 mm with 2 holes, up to 215 mm with 16 | Stated, page 5 |
   | Hole spacing | 13 mm | Worked out: each extra hole adds 13 mm |
   | Width | About 10.8 mm | Read off the straight-on view, using the known length. A published table says 11 |
   | Thickness | Not found | No number, and no side view |
   | Shape of the holes | Not found | Seen in a photo, with no sizes |

4. **Read a size off a view** (not built yet). The designer clicks two points whose distance is known, then any other two. Only on a straight-on view: a photo taken at an angle, or a curved plate, gives a wrong size, and the panel says so.
5. **Close the gaps.** A short list of what is missing. Each is measured on a sample if Jayon has one, found in another document, or decided by the designer.
6. **Say what Jayon's version changes.** The brief keeps two lists: what stays like the predicate, and what is different and why. The draft is made from Jayon's list, not from the predicate's.
7. **Draft it,** by the first way below, and lay its outline over the predicate's view to see where they differ.

**For a designer who would rather draw it by hand** (not built yet), the panel puts the view behind their sketch at its true size, to trace over ⚠ (SolidWorks lets a program do this; not tried yet).

**What documents don't give** ⚠ (judged from a few). A guide gives lengths and hole counts, and a regulator's summary gives ranges for a whole family. Neither tends to give one plate's thickness, its edges, its tolerances, or the curve of a plate shaped to the bone. For those, a sample that is measured or scanned is worth more than any paper.

### Three ways to work with it

**1. Build a new part from a list of steps.** For most of the work: a design that starts from a predicate, or a new product. The assistant returns a list, not a program:

```json
[
  { "step": "spin",   "name": "Sleeve", "outline": [[1.6,0],[7,0],[7,4],[4,4],[4,40],[1.6,40]] },
  { "step": "cut",    "name": "Window", "circle": 4, "at": 25, "through": "one wall" },
  { "step": "round",  "name": "Ends",   "edges": "both ends, outside", "radius": 0.5 }
]
```

- **Why a list.** A program could do anything on the PC. A list can only build shapes, a designer can read it, and each kind of step is tested once and then trusted.
- **Every number gets a name in SolidWorks,** so a part built this way can be re-sized later by the second way.
- **The kinds of step in the beta:** pull up, spin, cut, hole (plain, countersunk, threaded), repeat in a row, round a circle or along a bend, mirror, thread, round and bevel edges ([all of them](./designs.md#sizes-and-steps)).
- **What it builds is tied down:** every sketch fully defined, every number following the designer's sizes ([how](./designs.md#tied-down)).

**2. Change the numbers of a part that exists.** For custom orders, and for other sizes of a design.

1. The add-in reads the open part: its steps and its sizes.
2. Sizes in a real part often have no names (`D5`). The assistant says what each one probably is, a click lights it up in SolidWorks, and the designer confirms. The names stay in the part, so this is done once.
3. The assistant shows a table of old and new numbers. The designer presses **Build**.
4. The add-in changes **a copy**, rebuilds it, and reports any step that broke.

**3. Ask while you work.** In the middle of a part, the designer clicks a face or an edge and says what they want: "a 3.5 mm hole here, right through", "eight of these, evenly spaced, 10 mm from each end", "round all the outer edges 0.5", "the same on the other side".

1. **"Here" is what they clicked.** The add-in reads the selected face, edge or hole, and the part's steps and sizes.
2. A click is only roughly placed, so the assistant answers with exact numbers in one line: *Hole 3.5 mm, right through, 10 mm from this end, in the middle of the width.* A missing number is asked for, not guessed.
3. The designer presses **Do it**. The steps are added to **the open part**, as ordinary SolidWorks steps with named sizes.
4. **Undo** takes the whole request back at once. If a step fails or breaks a later one, it is taken back and the panel says why. Where SolidWorks keeps something of it, the panel says what.

It uses the same kinds of step as a new part. For one plain hole, a practised designer is as quick by hand; it earns its place where there is counting, spacing, repeating, or changing many things at once. ⚠ Reading what is selected and adding steps to a part somebody else built haven't been tried on a real SolidWorks yet.

### The loop

This is the loop for a new part. A request in the middle of work goes straight to SolidWorks, where the designer sees it at once.

```mermaid
flowchart LR
  B["Brief"] --> P["The assistant proposes<br/>steps or new numbers"]
  P --> K["COAL builds it itself,<br/>without SolidWorks"]
  K -->|"a step fails"| P
  K --> S["The designer sees it<br/>in 3D, with its sizes"]
  S -->|"what is wrong"| P
  S -->|"Build"| W["SolidWorks builds it"]
  W --> M["Measured, and compared<br/>with COAL's own build"]
  M -->|"they differ, or<br/>it isn't right"| P
  M --> D["The designer carries on<br/>by hand"]
```

**COAL builds the part itself first,** on the server, with an open-source CAD kernel. This brings three things:

- the assistant finds and corrects most mistakes before the designer sees them;
- the designer sees the shape in the panel before anything happens in SolidWorks;
- the assistant can be developed and examined without a SolidWorks PC. Two independent builds that agree are also a strong check.

### What it can't do, and says so

- **Not in the beta:** a thread on a cone, plates curved to the bone, blends between shapes, and assemblies made of several parts. A designer does these by hand; each kind of step comes later, when a real part needs it. [The whole list](./designs.md#what-cant-be-made-yet), with where each is needed, comes from 35 typical parts tried on 30 December 2026. ⚠ Many plates on the market are curved to the bone. For those the beta drafts the flat plate with its holes, and the designer shapes it. If most of Jayon's predicates are like that, this moves up.
- **It is a draft.** Published tests of AI models drafting CAD parts still show many failures on harder shapes. A designer checks every part, and nothing goes on because the assistant made it.
- **It doesn't choose** a material grade, a tolerance or a critical dimension. It may propose one, marked as a proposal.

## Design files: a light PDM

COAL keeps the SolidWorks files, the STEP and the drawing together, as one **design** in a project.

| What the designer does | What happens |
|---|---|
| **Save to COAL**, at any time | A new version of the design: every SolidWorks file it needs (parts, drawing, library parts), a STEP and a picture. Nothing is overwritten. A short note says why |
| **Open** a design | Its files are put in a COAL folder on that PC and opened |
| **Take it to work on** | One person has a design at a time. Others see who, and can open it to look. The Lead can free it when someone is away |
| **Versions** | Each with its picture, note, who and when. Open an old one to look, put two side by side, or use it again (which makes a new version) |
| **Hand it in** | The version becomes the step's documents (3D model, drawing), and goes through the signing COAL already has |
| **Released** | When it is signed, that version is locked, and it is plain everywhere which one is released |
| **Start from this** | A copy as a new design, in this project or another. It remembers where it came from |

**Rules**

- **Saving is not handing in.** Saved versions are the designer's working copies: no signature, and nobody is told. Handing in is a separate step with its own yes ([P107](./decisions.md)).
- **What is signed doesn't change:** the STEP and the drawing PDF, as today. The version also records the fingerprint (hash) of each SolidWorks file, so the signed document points at exactly the files it came from.
- **The same file is stored once,** however many versions hold it.
- **Working offline is fine.** The files are on the PC. The panel says when something isn't saved to COAL yet, and asks when SolidWorks closes.
- **Nothing is deleted.** A design can be put away.
- **Who can open the SolidWorks files** ⚠: the people who do or sign the step. Everyone else who may read the document sees the 3D view and the PDF.

**What it leaves out on purpose:** parts shared live between designs, automatic merging, and replacing Jayon's company-wide file store. Each design holds its own copy of what it needs, which is what keeps this simple. If Jayon already uses a PDM, this is looked at again ([I3](./open-questions.md)).

## Drawings

Designers asked for these on their first day with the beta. **The first two rounds are built** ([drawings.md](./drawings.md)) and wait for their first run on a real SolidWorks.

**How one is made by hand** (a video of a designer, seen 28 December 2026): a plain A4 sheet, a side view, the round end beside it, and a cut through the middle. Then four lengths from the left end and five diameters, each placed by hand and moved when it runs into another. One round part took just under two minutes. One size had caught the wrong edge and was done again, three small slanted edges were left without a size, and one diameter was given three times. These are steps a program can follow, and mistakes it need not make.

| Round | What it adds | Waits for |
|---|---|---|
| **1. The drawing in the video, by one button** (**built**, [P179](./decisions.md)) | Round parts get all their sizes, and COAL proves that none is missing. Any other part gets its views, its overall size, and a list of what the designer must still add. A plain A4 sheet; the drawing and its PDF are kept with the part | A first run on a real SolidWorks |
| **2. Jayon's own sheet, and every kind of part** (**built**, [P180, P181](./decisions.md)) | The company's sheet, read where it lies on the designer's computer, with its title block filled in. Cages and plates with every size; in round parts the holes, slots, flats, sockets and grooves cut into them; threads by name, also those that are really cut. The designer types the tolerances and ticks the critical sizes. Nobody waits at a screen that stands still | A first run on a real SolidWorks, with Jayon's sheets |
| **3. What Jayon's own have besides, and checking** | From [the comparison below](#what-has-been-tried): small things enlarged in a view of their own, such as the form of a thread, teeth, a table for a family of sizes, the table of revisions with its letters on the sheet. "Measure from the other end", "cut it through the window". The critical sizes become the list QC inspects at steps 10 and 11 ⚠. COAL checks a drawing made by hand, says when one is older than its part, and hands it in for steps 7 and 8. Later: assemblies with their parts list, and the drawings for single machining stages | Round 2 in use, and which of these the designers miss most |

- **A layout for each kind of part,** after Jayon's own drawings, and not one general layout. At the trial a general one was not fit to use: views ran into each other.
- **A person finishes it.** The goal is that most of the work is done, not all of it. COAL makes up no tolerance and calls no drawing finished.

## Checking a design

An assistant that only sees a shape can't say whether it is right. So the check is in three parts, and says plainly which is which:

| Part | Needs context? | Examples |
|---|---|---|
| **1. Checked by the program** | No, exact | A step that failed, an outline not fully sized, a drawing older than its model, views that overlap, a hole with no size, an empty title block, no material, parts that run into each other |
| **2. Compared with what COAL knows** | COAL has it | Against the **brief** (asked for 102 mm, it is 98), the material approved at step 6, the Lead's last comments, the corrective actions, the predicate's table of sizes, the version before, and similar earlier designs ("the last three plates have 2 mm at the edge, this has 1.2"). Each finding shows its source |
| **3. Questions for a person** | It says it can't judge | "Is 1.2 mm at the edge strong enough? Nothing in the project says." |

- **It never says a design is good.** It lists what it checked, what it found and what it could not check.
- **It never blocks.** The designer fixes, explains or leaves each finding, and the Lead sees the list with the design.
- **For the Lead:** what changed since the last version, as numbers and as the two models side by side (the second is built), so a review starts at the change.
- **Comments come back into the panel,** beside the design they are about.

## Documents around a design

COAL already fills Jayon's Word forms with the assistant ([how](./workstation-and-ai.md#filling-a-form-with-the-assistant)). The panel gives it the model's own facts (sizes, material, weight, parts list, what changed), so they aren't typed again. Likely ones ⚠, to be confirmed with the designers and set on the Documents page, never in code:

- the comparison with the predicate, from the sizes table;
- the parts list of an instrument, with what is bought and what is made (step 9);
- the change note between two versions (step 21);
- the inspection list of critical dimensions (steps 10 and 11);
- the design's inputs and how each was met, from the brief;
- a pack for an outside maker: the drawing and the STEP of the released version (step 9).

The FEA stays with AEMS; COAL keeps its report as today.

## The phases

Each phase is of use by itself, and ends with something seen to work on a real SolidWorks PC. **For now that PC is Jayon's, reached with AnyDesk.**

| Phase | What the designer gets | Waits for |
|---|---|---|
| **0. The 3D view** | See any STEP in COAL | **Built** |
| **1. The beta: design with the assistant** (**built, and in first use**: [designs.md](./designs.md)) | The panel; signing in; the brief; a predicate's documents read into a table of sizes; new parts from steps; new numbers in a part; asking while you work (holes, cuts, repeats, rounding on what is selected); **Save to COAL**, versions, open an old one | Made-up parts, and public documents we choose ourselves. Administrator rights once, to install |
| **1b. What the beta leaves out** | Read a size off a view by clicking two points; a view placed behind the sketch at true size; naming the sizes of a part somebody else built, and re-sizing a copy of it; a reminder when a part isn't saved to COAL. **Built since:** sizes inside a sketch with their names ([P176](./decisions.md)) | What the first visits show |
| **2. Drawings and checks** (two of [three rounds](#drawings) of drawings are **built**) | The drawing by one button, on Jayon's sheet; the program's checks; the comparison with the brief; hand in as the step's documents | The drawings' first run on a real SolidWorks |
| **3. The files, for real** | One person at a time, release, start from this, where a design is used, parts lists | **[Real sign-in and private hosting](#before-any-real-file)** |
| **4. The library** | Jayon's earlier designs brought in; find the closest one by name, size or picture; a whole size family from one brief; the documents above | Phase 3, and Jayon's yes to bringing them in |
| **5. More shapes** | Blends; steps on curved faces; simple instruments of several parts. **Built since:** bent bodies and smooth outlines ([P175](./decisions.md)), and two that have not run on a real SolidWorks yet: [threads that are really cut](./threads.md) ([P189](./decisions.md)) and [holes, cuts and bodies at an angle](./designs.md#at-an-angle) ([P192](./decisions.md)) | What the designers ask for |

Phase 1 is right when, with made-up parts:

- a designer who didn't build it describes **five** simple parts, and at least **four** come out right within three rounds ⚠;
- from the public documents of **three** simple products, the table holds the sizes they state, each with its page, and **no size that isn't there**;
- three changes of size are made on a copy of a made-up part;
- five requests in the middle of work ("a hole here") do what was meant, and each is undone in one go;
- a version saved a week ago opens again exactly as it was;
- nothing in SolidWorks was changed, saved or closed without their yes.

### Working over AnyDesk

Time on that PC is short, so the beta is built to need little of it:

- **Everything is tried here first:** the assistant and the panel against COAL's own kernel, and the add-in, down to each call it makes, against a made-up SolidWorks that is stricter than the real one. The one press of the self-test is rehearsed as well: the page's own question, with every part, way, changed size and drawing, takes about four seconds there (`SelfTestTests.cs`). It is also stopped with Esc in the middle: in a step, in one more way of cutting a thread, in a change of a size and in a drawing. ⚠ How long all of it takes on the designers' computer isn't known.
- **One odd answer costs no part, and no visit.** What a part needs for its shape is asked strictly. Whatever only tells, looks or makes it nicer fails by itself: the log says it, and the work goes on ([solidworks/README.md](../solidworks/README.md#rules)). A test has each call of a build fail in turn.
- **A self-test button** in the panel, **Test SolidWorks**. One press tests a new version on their PC, and has to tell us everything there is to know. It builds twenty-one small made-up parts and closes them again: nine that use every kind of step, three with something [at an angle](./designs.md#at-an-angle), and nine made for threads that are [really cut](./threads.md) (`samples.ts`). It compares each with COAL's build, [draws three of them](./drawings.md#the-self-test), and says which are right. It goes on when its box is closed, and what came of it stays as long as the panel is open. **Esc** in SolidWorks stops it.
  - **Save first.** The box asks for it before anything runs: cutting a thread can hang SolidWorks for good. The next run then leaves out the thread it hung on, and goes on with the others.
  - **Every way.** On a short bone screw, a block with a tapped hole and a pin with a left-handed double thread it tries every way of cutting a thread, and not only the first that is right.
  - **At an angle.** A plate with two slanted screw seats, each up and outwards at once, and one the mirror image of the other; a nail with a hole at 130 degrees through its middle, and three marks round it; a side plate with a barrel and its bore. The log says of each slanted plane to which side SolidWorks turned it, which way it looks and how its own directions lie: nobody knows that yet.
  - **Other sizes.** In eleven of the finished parts it changes sizes, twenty-one in all, one at a time, as a designer would in Equations: the length, the angle of a hole and of a barrel, the pitch, the core, how far a side leans, the window that a tapped hole opens into, the bore through a screw, how far a countersink opens, how many holes stand over a part of a circle, and how wide a ball head is. One pitch is so fine that [the root radii have to give way](./threads.md#it-follows-the-designers-sizes), for only there it shows whether SolidWorks works out their equations. The length of a rod whose thread begins near its middle is changed so that it crosses that. The part must then hold what COAL's own build of it holds, and have its middle where COAL's has it: a thread that stays behind on a longer shaft takes just as much there.
  - **A name with a point in it.** One tapped hole is called *M4 x 0.7 hole*, as the assistant calls them. COAL [writes another sign there](./designs.md#tied-down), and here it shows whether SolidWorks takes that.
  - **A thread that is only marked is a fault here** (`self-test.ts`), though a designer's part stands with one. Otherwise a SolidWorks that cuts none would pass.
  - **What it leaves for us.** The log begins with the versions of SolidWorks and of COAL there. It ends with one table: every try, with how much it took beside how much it should, its hand and its ends, SolidWorks' own warnings, seconds and memory; and what was left out, and why. Last it says what came of a step that was asked for while the window was locked: if SolidWorks makes it, a designer's clicks could be kept out of a part that is being built. Each change of a size is written before it is made, so a log that ends there says at what SolidWorks stood still. For each part it says what SolidWorks failed at that the part didn't need, what calls itself rolled back in a blank part, every number that each feature has and by which name, and which equations SolidWorks has worked out to another number than the one they stand for, with how long it took to make all of the part again. So the first log tells whether this SolidWorks works out `exp( )`, `log( )` and `tan( )`, and what equations cost. A log that is full is put aside only where a piece of work begins, never in the middle of a test: so what is sent begins with the versions.
  - **One folder is all there is to send:** `Documents\COAL\Self-test\<date and time>` on that computer. The log is in it as `log.txt`, also after Esc, and a STEP file and a picture of each part that was tried in every way. The box says where it is. After Esc it says what came of the parts until then, and asks for the folder all the same. When a click or a closed window stopped the test, what they did is told at the part it was at.
- **Copy the log** puts what the add-in did on the clipboard, to paste where it is needed: after a self-test, all of that. It can be pressed while the test runs, and it is what there is when SolidWorks hung in the middle of one. While SolidWorks is at one long step the box says that the log comes as soon as that is done.
- **Files are saved before anything is made from them,** the PC's own templates are searched for, and COAL brings its own if there are none. The trial failed on both.

Three visits are expected: the panel opens and reads a part; the self-test passes; a designer uses it.

## Before any real file

COAL holds made-up data only until real sign-in exists ([README](./README.md#the-plan-on-one-page)), and the test deployment is signed in to by name alone. Design files are Jayon's most valuable data, so before the first real one:

1. real sign-in for the people using the panel;
2. private hosting with backups, a restore that was tried, and virus scanning;
3. Jayon's yes to keeping SolidWorks files in COAL in daily use, and to what the AI provider may see: the brief, the names and sizes of a part's steps, and pictures, never the file itself ⚠. Testing with real files, away from the test deployment, is allowed already ([D28](./decisions.md)).

Until then the beta uses made-up parts, including when a designer tries it. A predicate's documents are public, but **which product a Jayon project starts from is not**, so for the beta we choose the products ourselves.

## How it is built

What is built, and how, is in [designs.md](./designs.md); the add-in's code is in [`solidworks/`](../solidworks/README.md). Still to design:

- **Drawings:** what Jayon's own have besides, and the checks ([round 3](#drawings)).
- **Who has a design, release, and handing a version in** as a step's documents (Phase 3). Handing in and signing stay on the website; the panel opens it there.
- **Designers and COAL's research.** They may use it in the Workstation ⚠ ([A11](./open-questions.md#people-and-access), [P172](./decisions.md)), not in the panel. A paper is kept as a link with the facts taken from it; the file itself only where Jayon may keep a copy ⚠.
- **Large files:** the same limits as other uploads ([I9](./open-questions.md#it-and-data)). ⚠ Assemblies may need more, and are not handled yet.

## What has been tried

- **The trial at Jayon, 15 December 2026** (macros and a small helper, made-up parts): a program drove their SolidWorks. A part was re-sized from numbers five times out of five, each in under 2 seconds, and an impossible set was refused. A part drafted by the AI from a description was right first time, though it was one we had chosen. A drawing's numbers followed the model and its layout did not. The helper put a new version in COAL. The one real part we read had no named sizes, no material and no part number in it.
- **COAL's own build, 23 December 2026:** two of the trial's parts, built from steps without SolidWorks. Size and volume match what SolidWorks measured, and an impossible rounding was refused.
- **Reading a predicate, 23 and 24 December 2026:** one public guide, first by hand and then by COAL's assistant ([what it found](./designs.md#the-design-exam)). By hand: Lengths and hole counts were stated, the spacing followed from them, and the width read off a view came within 2% of a published figure. The thickness was nowhere in it. One easy document: a flat plate, seen straight on.
- **The beta's first use, 24 December 2026:** a designer opened the panel in SolidWorks and in half an hour asked for a flat plate, a plate like the one in a picture, a cage after a product on the market, endplates on that cage, and a cage like the one in another picture. Each was drafted in one reply, in 15 to 122 seconds. The three parts they built in SolidWorks matched COAL's own build with no difference. **The two after a picture did not look like it** ([R7](./ai-issues.md)); fixed the same day ([how](./designs.md#working-from-a-picture)), and not yet tried by a designer. They also asked for a 2D drawing and an assembly, which COAL can't make yet. Nothing was saved to COAL, and three different products went into one design. ⚠ Not known: whether the endplates were put on (COAL doesn't record that a change was pressed), and whether the self-test passed. So [Phase 1's marks](#the-phases) are not met yet.
- **The first full day, 26 December 2026:** sixteen requests in two hours, nearly all for cages: bent ones from catalogue pictures, one from a long written specification, a bolt with a thread. All ten parts built in SolidWorks matched COAL's. One good part was refused ([R9](./ai-issues.md)), two long requests ended with nothing ([R10](./ai-issues.md)), and the bent cages came out as straight blocks ([R12](./ai-issues.md)). A sketch was shown in which every line could be dragged ([P176](./decisions.md)). All of it was worked on over the next two days, and **none of the new add-in has run on a real SolidWorks yet**.
- **COAL's drawings beside Jayon's, 30 December 2026:** eight of the parts in the drawings Jayon sent (six of instruments, two of implants) were made again from their sheets, drawn by COAL on the same sheet and laid beside the designer's. The parts and the pictures are Jayon's and stay out of git. All eight came out with every size of the part that was made, their cut threads by name, and nothing in anything's way. The designer's had besides: tolerances and critical marks (theirs to say), teeth (left out when the parts were made again), small things enlarged, a table for a family of sizes, and the letters of a revision. ⚠ The parts were made from the drawings, so a slip in reading one would be in both.
- **Parts that SolidWorks itself wrote, 30 December 2026:** the one real model here is an instrument of 38 pieces, 24 of them different. It showed what made-up parts had not: a drawing that failed altogether, twice; threads that are really cut, in dozens of pieces; sockets for a driver; a groove written in two halves. All of it is in the tests now, on made-up parts. After that no piece failed, 10 of the 24 were drawn completely, and the others said what they lack: ratchet teeth, engraved letters, rings with no straight side, holes that stand at an odd angle. ⚠ Some stand so only because they were taken out of an assembly.
- **Parts that COAL built, changed afterwards, 30 December 2026:** 34 changes a designer often makes, one at a time, to the shape of four made-up parts: one more hole or a wider one, corners, slots, pockets, grooves, flats, a part made longer or shorter. They were made to the shape alone and not in SolidWorks, and each part was drawn again. None failed, and 27 were drawn completely. The other 7 said what they lack: one flat side on a round part, an edge slanted or rounded all round a plate, a boss, a pin on the side of a turned part, a hole at an angle. **All but the hole at an angle have their sizes now** ([how](./drawings.md#edges-flats-and-bosses)), so 33 of the 34 are complete. On the way a mistake was found: a plate whose holes have a rounded edge was called complete, though that edge had no size. Of the random parts tried after, some hundreds with all of these mixed, none was called complete with a number missing, and none was crowded.
- **The first drawings by a designer, 30 December 2026:** a newer add-in is in use there. A screw with a marked thread was built and matched COAL's part; then **Make drawing** ended in an error. In a quarter of an hour COAL asked for the part seven times and never got it. The add-in could not send it to COAL's storage: inside SolidWorks its connection offered only rules of long ago, and the storage refuses those. In the same minutes the panel's own page sent pictures to the same place without trouble. The tests had missed it because the storage on a developer's computer refuses nothing. The page carries the files now ([P183](./decisions.md)). Drawn here, the screw is complete. A curved cage was not fit to be shown: faces that lean by a degree or two were taken for straight, and gave nineteen sizes that mean nothing, some of 0.01 and some that differ by as little. They are listed as slanted now. ⚠ The new add-in has not run there yet. The screw's round head was made of six straight pieces, because the outline of a turned part could only have straight lines: its drawing had some twelve sizes where a designer writes one radius ([next](#what-has-been-tried)).
- **A true ball for a ball head, 30 December 2026** ([P186, P187](./decisions.md)): made-up parts, not in SolidWorks. A stud with a ball head comes to the volume worked out by hand. The sources of the four add-ins since 0.2.0 were each run on it, and all ask SolidWorks for the same. As a true ball the head had no sizes at first: COAL took the part for one that isn't round. Now a shaft with a ball head and a hollow neck is drawn with five. Of 5,830 turned parts made up at random, with balls, domes, hollows and barrels, 5,820 are drawn completely, 10 are said not to be, and in 11 a number stands on a line. In 135 of them every size was changed in turn, and no drawing was called complete with one missing. The real pieces and the rebuilt ones are drawn as before, but for one that gets rounder numbers. On the way three faults were found that were there already: a pin with two round ends stopped the drawing, the length of a thin button was drawn beside it, and a dome had a small circle in its middle, like a hole. ⚠ How SolidWorks writes a ball into a file isn't known, for none of the real pieces has one: COAL reads it whichever way it is written. ⚠ The assistant hasn't been asked for a ball head with the real model yet.
- **The rest of that afternoon, 30 December 2026:** three parts in two hours: a screw from a drawing with its sizes on it, a bent cage from a page of specification, and the screw once more. The cage and the second screw were built at the first press, and matched COAL's. The first screw took forty minutes and was never built: “yes” got the same part again, and Build was greyed out in the older version they still had ([R15, R16](./ai-issues.md)). The ball of the second came out a tenth too narrow ([R14](./ai-issues.md)). They asked why the shank has no thread to see, and for a head of one curve. A part with a countersunk hole came out of SolidWorks just as COAL's that day. That settles a doubt: by SolidWorks' help the sides of such a cut would lean the other way. The assistant's part of this was mended the same day. Asked the same things again, it gave the ball as wide as the drawing says and the star for the driver, both times. ⚠ No designer has tried that yet. The thread was only a mark then; it is really cut since (below).
- **Threads that are really cut, 30 and 31 December 2026** ([P189](./decisions.md)): made-up parts, and **none of them in a real SolidWorks.** COAL's own build cut 944 threads made up at random, each held to a sum worked out apart from it: 905 were right at once, 27 were rightly left as marks, and what was wrong with the others is mended. Then 297 parts were made up to break it, with threads that meet, cross, stand in each other or end at a slope. 14 were sent back in words, as they should be. 249 were right, and in 21 only threads were missing that are rightly marked. The program that judged them doubted 13: for four of these its own sum was wrong, and the other nine hold as much as they should. What the add-in would draw of the test parts is built with COAL's kernel too: each thread takes what it should, and winds the right way. Every call it makes is on the help pages of SolidWorks 2023. ⚠ Whether a thread follows its sizes was tried by sums alone, on 2,670 threads with each size changed a little: 49 ended a quarter of a turn or more from where COAL would end them, and nothing was said of it, because something else ends the thread then. ⚠ Which way of cutting a thread their SolidWorks takes, how long that takes and whether it hangs, only the [self-test](#working-over-anydesk) can tell.
- **The same, attacked once more, 31 December 2026:** eight fresh looks at the finished version, each with parts, clicks and conversations made up to break it, found 98 things, from small to grave. Among the grave ones: what puts a neck back shut the bore of a hollow screw in SolidWorks, and nothing said so; a right cut was thrown away where slots run along a thread; a tap was sent back whole; a size typed earlier came back over a newer part; a left-handed thread came back right-handed from a page that was open during an update; and a tolerance landed on another hole that is as wide. All but a few small ones are mended, most of them with a test that failed before. Held against what they were, some thousands of parts and drawings differ only where that was meant. The made-up SolidWorks now also does what is awkward in SolidWorks' own help: edges that run against their curve, a relation by a wrong name that is passed over without a word, Esc in the middle of a rebuild. With only that changed, 151 of the add-in's 373 tests failed. ⚠ **None of it has run in a real SolidWorks either.**
- **What was mended, looked at once more, 1 January 2027:** two fresh looks found twenty things, some of them made by the repairs. Among them: the assistant put back a size that the designer had changed while it was answering ([R26](./ai-issues.md)); the core of a cancellous screw that they had checked went along into the next screw; a variant made with Save As could neither be saved nor drawn in a design of its own; a thread was cut right through the lips of a slot, and nobody was told; and the drawing of a curved cage, taken for a piece of a turned part, had a diameter of 51 mm, or was none at all. Those are mended.
- **Steps at an angle, 2 January 2027** ([P192](./decisions.md)): made-up parts, and **none of them in a real SolidWorks.** In COAL's own build each was held to a sum worked out apart from it, line by line along the bar: a plate at one angle and at two, with a seat, a nail, a barrel, a cup, a three-sided tip, and the cage with two screws that a designer had asked for first. Of some 400 slanted parts made up at random none came out wrong; what was refused had been cut in two by its own recipe. What the add-in would draw, each copy on a plane of its own too, is built with COAL's kernel. On the made-up SolidWorks, which works out by itself what a slanted hole takes, the three parts of the self-test are right in each of the eight ways a plane might come out there, and also where its sketch lies askew. The real assistant, given the picture that the designer had sent first, made that cage with both of its screw holes in two minutes. ⚠ How the real SolidWorks makes such a plane only the [self-test](#working-over-anydesk) can tell.
- **The assistant asked for threads, 31 December 2026 and 1 January 2027:** the real model, on made-up parts ([what came of it](./designs.md#the-design-exam)). ⚠ No designer has tried it yet.

## What SolidWorks' own AI does

SolidWorks 2026 has an assistant of its own that changes a model by chat, drafts drawings, checks sketches and turns a STEP into editable steps. According to a reseller ([ohmycad.com](https://ohmycad.com/en/whats-new-in-solidworks-2026/), read 23 December 2026), it needs SolidWorks 2026 connected to Dassault's cloud and paid tokens, so an older version doesn't get it.

So COAL doesn't compete on general SolidWorks skills. What only COAL has is **Jayon's projects**: the brief, the route, the earlier designs, the drawing style, the forms, the signatures. If Jayon upgrades, the first draft of a drawing may come from SolidWorks and the panel does the rest.

## A SolidWorks to test on

The add-in can only be tried on a licensed commercial seat: Jayon's, or the 30-day trial a reseller sets up. The 7-day trial runs in a browser and takes no add-ins. The Makers edition is barred from company work and its files don't open on commercial seats. An unlicensed copy is never used. In the long run, SolidWorks' partner programme is meant for companies that make add-ins.

## Questions

| Question | Assumed until answered ⚠ | Who |
|---|---|---|
| How does a design really start, and how long does each part of it take? ([S23](./open-questions.md)) | As [above](#how-designers-work-and-where-this-helps) | Designers |
| What is a designer given of a predicate: only documents, or also a sample, a scan or a STEP? How are the missing sizes decided? ([S26](./open-questions.md)) | Documents and views only | Designers |
| Are the sizes of a family in one file, one file each, or in Excel? | Not known. It decides how families work in Phase 4 | Designers |
| Which documents does a designer prepare, and on which forms? | The list [above](#documents-around-a-design) | Designers, R&D Leads |
| Who checks a drawing before it is released, and which tolerance goes with what? ([S29](./open-questions.md)) | The designer types each; COAL proposes none | Designers, R&D Leads |
| Which side of the thread is the steep one in their screws, and is an ordinary thread to be cut or only marked? ([S28](./open-questions.md)) | The side that faces the head; every thread is cut | Designers |
| Who may open the SolidWorks files, and what becomes of the shared drive? ([S22](./open-questions.md)) | The people who do or sign the step; the drive stays, and COAL holds the released version | R&D Head |
| What may the AI provider see of a design? ([S24](./open-questions.md)) | The brief, steps, sizes and pictures; never the file | Jayon |
| Which SolidWorks version, PDM and Simulation licences, and how many editors? ([I3](./open-questions.md)) | No PDM | Jayon IT |
| How large are the assemblies? ([I10](./open-questions.md)) | Within today's upload limit | Designers |
| The offer to Jayon says SolidWorks files are not stored and that help with making models is not part of the delivery. Does it change? ([S25](./open-questions.md)) | This plan goes further than the offer, which stands as written | Founders |

## Risks

| Risk | What is done about it |
|---|---|
| **A wrong part that looks right** | Two builds compared, every size with its source, a designer's check, and the Lead's signature as today |
| **Designers don't use it** | The beta goes to one designer early, and the files side is useful even to someone who never talks to the assistant |
| **Work lost or overwritten** | New numbers go into a copy, a request in the open part is undone in one go, versions only add, and the files stay on the PC too |
| **A design leaks** | Nothing real before [the conditions above](#before-any-real-file) |
| **A part from outside carries instructions** | Its texts are outside text; the assistant can only propose, and the add-in only knows building steps |
| **A design too close to another maker's product** (a patent or a registered design). It matters more because most designs start from one | COAL doesn't judge this. The brief keeps what is different and why, and asks whether patents were looked at, and by whom ⚠ |
| **A wrong size taken from a document** | Each size shows its page; one read off a view is marked until a designer confirms it |
| **A new SolidWorks version breaks the add-in** | The self-test, run on each version before designers move to it |
| **SolidWorks hangs while it cuts a thread** | The self-test tries every way before a designer gets one, and asks to save first. A thread it never came back from isn't tried again on that computer, and the designer is told so and asked to tell us |
| **The 3D view is measured from** | It is a picture; the screen says so |
