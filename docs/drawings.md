# 2D drawings

**Read this when** you work on the 2D drawing COAL makes of a part: its rules, the sheet and its title block, the picture in the panel, or how the add-in makes it in SolidWorks.
**Related:** [designs.md](./designs.md) for designs, the panel and the bridge, [solidworks.md § Drawings](./solidworks.md#drawings) for what comes next and why, [solidworks/README.md](../solidworks/README.md) for the add-in's code.

Two of three rounds are built ([P179 to P182](./decisions.md)). ⚠ **No drawing is known to have been made on a real SolidWorks yet.** A designer's first tries, on 30 December 2026, ended before COAL had the part ([what happened](./solidworks.md#what-has-been-tried)); that is mended. COAL's part of it is proven here; the add-in's part is tried against SolidWorks' own definitions and a made-up SolidWorks that is stricter than the real one. The [self-test](#the-self-test) makes two drawings, and is what proves it there.

---

## In short

With a part open, the designer presses **Make drawing** in the Part tab. COAL shows its picture of the drawing on the company's own sheet, with the title block filled in as far as it knows, and lists what has no size on it. The designer types the tolerances and ticks the sizes that QC inspects. **Make it in SolidWorks** then makes a normal drawing of the open part, for them to finish. **Save to COAL** keeps the drawing and its PDF with the part.

```mermaid
flowchart LR
  P["The open part,<br/>as a STEP file"] --> R["COAL reads its faces,<br/>in the background"]
  R --> W["Rules work out the views,<br/>the sizes and their places"]
  W --> M["Two checks: is every<br/>size on it?"]
  M --> S["The panel shows it, and<br/>the designer adds tolerances"]
  S -->|"Make it in SolidWorks"| A["The add-in draws it and<br/>reads every number back"]
  A --> D["The designer<br/>finishes it"]
```

- **There is no AI in it.** The same part gives the same drawing every time, and it costs nothing. Asked for a drawing, the assistant names the button and proposes nothing.
- **It works from the shape alone,** never from the steps, so a part drawn by hand is drawn as one that COAL built. Only threads that are marked and not cut, which a shape doesn't show, come from the steps or from SolidWorks.
- **COAL never** makes up a tolerance, decides which sizes are critical, fills in who verified or approved a drawing, changes a drawing that is already there, or calls one finished.
- **Outside SolidWorks** the button shows the drawing of the last part COAL built, to look at and try, on a plain sheet or a made-up company's.
- **An older add-in goes on working** as far as it can. One from before 0.3.0 only shows the drawing. 0.3.0 makes it on a plain sheet, without tolerances, and the box names every size it can't draw (`forOlderAddIn`). **Neither 0.3.0 nor 0.4.0 can send the open part** where SolidWorks' own connection is refused ([P183](./decisions.md)). When COAL built that part, the drawing is then worked out from COAL's own build, and the box says so. The sizes still go on the open part: one that fits it no longer is named and never drawn wrong, and what is new on it is the designer's to add. A part drawn by hand needs 0.4.1.

## What a drawing has

| | A round part | Any other part |
|---|---|---|
| **Which parts** | Its outside turns round one line from end to end, whatever else is cut into it: a handle, a sleeve, a shaft, a knob, a screw's blank | Plates, cages, brackets, and a round part with something on its side |
| **Views** | From the side, with the round end on its right. Then only where they show something more: a cut through the middle of a hollow part, the view from above, the other end | The one that shows most, and those that fold out of it where they show something more |
| **Sizes** | Lengths, diameters, tapers, balls, domes, round ends and hollow necks, small edges; holes, slots, flats on one side or more, squares, hexes, keyways and grooves cut into it; at its ends bores, also with flat sides, holes round the middle, and a hex or a square for a driver | The overall size; holes with their depths and wider mouths; windows, slots, steps, bosses and pins, corners and small edges: how large, and where |
| **[Threads](#threads)** | By name, on a line to the shaft or after the size of the hole | The same, in holes |
| **Listed as missing** | What is cut in at an angle, two flats of unlike depth right across from each other, teeth, a groove in an end, and faces that run into each other without an edge | A hole at an angle, a boss that narrows, more than four slanted faces, such as teeth, and whatever is not square to the part |

- **On a company's sheet there is a picture of the whole part too,** where there is room for one. A part that isn't round has it on a plain sheet as well.
- **A size is only put on what its view shows.** COAL first works out what can be seen of the part from each side (`seen.ts`). A size on a hidden edge says nothing to who makes the part.
- **What can't be sized is named,** never passed over: free forms, slanted faces, anything there was no room for.
- **A face that leans is slanted, however little** (`isInLine`: straight is within a twelfth of a degree). A cage's faces lean by a degree or two. Taken for straight ones, they gave the first drawing of a curved cage nineteen sizes that mean nothing, and a hole that leans would have been drawn upright.

### Edges, flats and bosses

What designers add by hand, as often as not.

- **An edge that goes all round is one size,** over its corners too: *R0.50 ALL ROUND*, with *2x* when it is the same on both sides (`edges.ts`). Designers press on a face and take its whole edge. ⚠ The words are COAL's: how Jayon's designers write it is asked ([S29](./open-questions.md)).
- **Round a hole it is said with the hole:** *2x Ø5.00, EDGE R0.50*. A pocket is as deep as its floor, also where the edge of that is rounded: *14.00 X 5.00 DEEP, FLOOR R1.00*.
- **A single flat side is measured from the round right across from it,** as a caliper does: *12.50* on a shaft of Ø14.00. So is the floor of a keyway that is open at the end, in the view of that end, and the flat side of a bore, in the cut.
- **Something round that stands on a part is told as a hole is:** how wide, and where. How high it is, is told from its side. A pin that comes out on both sides is one. On a disc everything is measured from its middle.

### Balls, domes and round ends

- **A ball gets one radius,** and its place where that doesn't follow ([P187](./decisions.md)). That its middle is on the middle line is plain to see, so no diameter stands beside it ⚠. An arc whose middle is anywhere else, as a barrel's is, gets both.
- **A hollow neck** is given by its radius and by how thin it is, which can be measured. Where the middle of its arc lies comes only when it has to.
- **Of all that would do, the best sizes are chosen for the whole outline at once:** round numbers first, and what can be measured before what can't. So where a ball ends in its neck is no size, once the neck has its own.
- **The overall length goes to the tip.** A part that is round at both ends is measured from one tip to the other. A hole across such a part has nothing to be measured from, and is listed as missing. So is the overall length of a part that ends in a sharp point.
- **A ball turns round every line through its middle,** and a program may write down any of them. COAL takes the one that the shaft or the hole beside it turns round.
- **With flats on a ball,** its radius points at what is left of it.

### Threads

A thread is either **marked** on a model, as COAL's own steps do, or **really cut**, as Jayon's designers do: a groove that winds, which leaves the shaft or the hole in dozens of small pieces.

- **A cut thread is taken off first** (`cut-threads.ts`): the pieces are put together again, so that every other rule sees a plain shaft or hole, and what wound becomes a thread with a name.
- **It is called M8 X 1.25 only when it is one.** Its width, its pitch and the slant of its sides are measured, and must fit the metric standard (⚠ the width to 2.5 %). Any other, as most bone screws have, is told by its own numbers: *Ø6.50 X 2.75 PITCH*, with *2 STARTS* or *LH* where that is so.
- **It says how wide its shaft is,** so a shaft that is threaded all along gets no diameter beside the name.
- **Where it stops on its shaft is measured** to the corner where its groove ends, as Jayon's designers do. When that corner is on the far side, or in a hole, the panel lists it as missing.

## How it is laid out

- **As large as it goes:** the largest scale that fits with all its sizes, clear of whatever is printed on the sheet. A plain sheet has the usual scales from 10:1 to 1:20; a company's has more between them, up to 20:1.
- **The view from the right stands on the right** (the third angle), as Jayon's designers have it. A sheet that says it is for the first angle is refused: every view on it would be read wrong.
- **Lengths of a round part** run from the left end, or from the right one where the left has no flat end. Depths run from the end the tool came in by. The shortest is nearest the part.
- **Each size is given once.** Equal ones become one with a count: *4x R5.00*, *2x Ø4.00 X 5.00 DEEP*. A small edge is a note: *2x 0.50 X 45°*. ⚠ On a round part a slanted edge counts as small up to 1 mm, or a quarter of the radius beside it; a longer one is a taper, given by its diameters.
- **Every size looks for a free place,** so that no text stands on another, on a line or on the part. When something that comes later runs through it, it moves along its line, or beside its arrows. Where no place is free it goes where it is least in the way, and the panel says so.
- ⚠ At most 12 lengths and 12 diameters go on a round part. The panel says how many were left out.

## How COAL knows that every size is on it

It checks twice, in two ways that know nothing of each other. Only when both agree does the panel say that every size is on it.

1. **It makes the part again,** from the sizes on the drawing and nothing else. Of a turned part the volume must come out the same, to a millionth. Of what is cut into it, and of any other part, every face must follow from the sizes.
2. **It reads its own finished sheet back** (`drawing-check.ts`), as somebody would who has nothing else: is it known where every flat face, hole, shaft and corner is, how wide, and how round or slanted its edges are?

And whatever the two say, a drawing isn't called complete when a size doesn't stand as far apart on it as it says (`misdrawnSizes`). On thin parts with a shallow dome one did: the number was right, and its arrows stood beside the part.

When something has no size the panel lists it. When nothing is listed and the two still don't agree, it says that it can't be sure.

**How the checks are checked.** In the tests a number of a part is changed, and the drawing must change with it: one that can change without the drawing saying so has no size on it. That is done for every number of 63 made-up parts with holes, slots, windows, flats, bosses, sockets, steps, grooves, edges that go all round, balls, domes and cut threads (`drawing-cuts.test.ts`, `drawing-threads.test.ts`). Of a part that isn't round each size is also taken off again, and what is said after it, such as how deep a hole is: the second look has to miss it. Another 240 round parts with random sizes must each be proven, with nothing in anything's way.

Two drawings that were called complete and weren't are why it is this strict: one didn't say how long a flat is, and one said nothing of the rounded edge of its holes, and gave a depth to a hole that goes right through.

By hand it was also tried on the 24 different parts of a real instrument, as SolidWorks wrote them, and on some hundreds of random parts with everything that designers add ([what came of it](./solidworks.md#what-has-been-tried)).

## The sheet

- **COAL has no company's sheet and keeps none.** They are templates on the designer's computer. The add-in lists those in SolidWorks' template folders. When one is chosen it opens for a moment, its lines, texts and tables are read, and it is closed again (`Sheets.cs`). The page remembers what was read, on that computer only, until the file changes.
- **COAL works out how the sheet is made** from those lines and texts (`sheet.ts`): the frame, what is printed inside it, and which cell of the title block is for what. So a new sheet needs no new code. A cell it doesn't recognise is left alone.
- **What it fills in:** the product's name (the design's), the material (the brief's), who draws it, the date and the scale. The number, the revision, the generic name, the set, the specification and the finish are typed once, in **Title block**, and kept with the design.
- **A value goes where the sheet wants it:** into the property that a text follows, over the text that stands there, or into the empty cell. What SolidWorks writes by itself is left to it. A sheet that shows the *part's* own properties has them written into the part, and the panel says which.
- **The sheet chosen last** on a computer comes back by itself. When a design's sheet isn't on this computer, the box says so and shows a plain one.
- **Outside SolidWorks** there is one to try, of no company (`SAMPLE_FORM`).

## What the designer says

A press on a size, in the picture or in the list under **Tolerances**, opens a small box: no tolerance, the same both ways (±0.20), or different up and down (+0.05 / 0.00), and a tick for **Critical: QC inspects it**. The picture shows it at once.

- **A critical size** gets a filled dot before it, and one line over the title block says what the dot means, as Jayon's designers write it. ⚠ That the same marks become QC's inspection list is planned, not built.
- **It is kept with the design** (`designs.drawing`), so the next drawing of the part has it.
- **It is never put on another size.** A mark belongs to one size, by what it is and what it reads. When the part changes and that size is gone, the panel names it, for the designer to look at again.
- **Only a person says these.** The assistant has no tool for it (tier `never`).

## From the button to the sheet

Nobody waits at a screen that says nothing.

1. **The part is read in the background:** right after SolidWorks has built it, and whenever the button is pressed. The add-in exports it only when it has changed since the last time. The box says what is being done, and can be closed meanwhile; the button then says that the drawing is being made ready.
2. **The page works the drawing out itself,** with the rules in `shared/`. So another sheet or a tolerance shows at once, and nothing is asked of the server.
3. **While SolidWorks draws,** it does one view or size at a time and answers its own windows in between. The panel counts along, also on the button when the box is closed, and SolidWorks shows its own bar, where **Esc** stops it. An unfinished drawing is closed again.

Measured on 30 December 2026: COAL reads a part in about a second (one covered in teeth or with cut threads: two to four), and at once the next time. The drawing itself takes about a tenth of a second.

### What is read

- **From the STEP file** (`read-shape.mjs`): each round face with the line it turns round and its profile beside it, each flat face, the edges and which faces meet in them, and the faces that wind like a thread. A program such as SolidWorks writes a round face as two halves, which are joined first.
- **The lines of each view** (`view-lines.mjs`) are COAL's own quick picture. The part is made of small triangles once (`surface.mjs`, which also puts right [how the tip of a ball looks](./designs.md#coals-own-build)), and a cut goes through these: the CAD kernel's own way is exact, and takes many seconds over a thread.
- **The open part is read once and not kept.** The page sends it, COAL reads it in a process of its own and drops it. The upload is never completed, so nobody can be given it, and the audit trail says `file.read_and_dropped`. It isn't scanned for viruses, because nothing of it is stored or opened by anyone.
- **Threads that are only marked** are not in a STEP file. The add-in reads those of the open part; those of a part COAL built are found from its steps (`threads.ts`). One that nothing more is known of is listed as missing.

## Making it in SolidWorks

COAL says which views there are, what each size is put on and what it must read. The add-in (`Drafter.cs`) carries it out and trusts nothing it asked for.

- **The part is still the one COAL looked at.** SolidWorks' own measure of it, taken then and again now, must agree. (It isn't held to COAL's: where rounded edges meet, two programs can differ on a part nobody touched.)
- **A part with no file yet is saved first,** in COAL's folder: SolidWorks draws only what has one.
- **Each view is checked:** that the part lies in it the way COAL meant, and that its middle is where COAL has it.
- **Each size is put on the part's own edge,** found by its exact place, and the number is read back. When SolidWorks refuses it or it reads something else, it is taken off and tried another way: by another edge, by an older call, or in another view. **A size that no way gives is named to the designer, and never left there wrong.** A tolerance is read back too, and stands there as text when SolidWorks takes none.
- **A bevel or a rounding may end up as words** on a line, where SolidWorks measures no such thing: one that goes round a sharp corner or a window has no plain edge to measure. The panel then says that it won't follow the part.
- **The drawing is left open and not saved.** It is the designer's from there on. Pressing the button again makes another, and leaves this one alone.

**With the part.** **Save to COAL** takes every open drawing of the part, or the one that lies beside it under its name, each as SolidWorks' own file and as a PDF. A version that is opened gets a new folder, and its drawing is pointed at the part in it.

### The self-test

**Test SolidWorks** draws two of its parts, the turned grip and the plate with countersunk holes, and tries every way of every size, not only the first that works. So **Copy the log** tells which ways that SolidWorks takes. Anything it doesn't take fails the test. The log also says how each of the company's sheets is made, so that COAL can be tried on one that it reads wrongly without going back to that computer. (It stays on that computer until somebody copies it.)

⚠ **Only a real SolidWorks can tell:**

- whether it gives the lines and texts of a company's sheet the way its description says, and opens one at its own size;
- whether a hole that goes into a round face takes a diameter, a size to the side of an arc goes where COAL asks, and the corner of a cut thread can be measured to;
- how its own texts, tolerances and the dot sit, and how smoothly it goes on answering while it draws.

## Where it lives

The rules are in `shared/src/design/`:

| What | Where |
|---|---|
| The drawing as data, how a size looks on the sheet, what is in the way of what | `drawing.ts` |
| The whole of it: which views are asked for, the drawing, the picture, what the dot means | `drawing-rules.ts` |
| A round part: its sizes and the part made again from them, and how it is drawn | `drawing-sizes.ts` with `drawing-told.ts`, `drawing-round.ts` |
| What is cut into a round part | `round-cuts.ts` |
| Any other part | `drawing-block.ts` |
| Holes, slots, windows and sockets, with their wider mouths and rounded edges; bosses and pins | `openings.ts` |
| Small edges: which faces are one, and which go all the way round something | `edges.ts` |
| Threads that are really cut: taken off, and named | `cut-threads.ts` |
| Where everything goes | `drawing-place.ts` |
| The finished sheet read back | `drawing-check.ts` |
| A company's sheet and its title block | `sheet.ts` |
| What a part is read into, and when it is round; what is seen of it; the threads its steps mark | `shape.ts`, `seen.ts`, `threads.ts` |

And around them:

| What | Where |
|---|---|
| Reading a STEP file | `backend/src/modules/designs/read-shape.mjs` and `view-lines.mjs`, run by `shape-worker.mjs` through `builder.ts` |
| The endpoints: `POST` and `PUT /designs/{id}/drawing` | `readForDrawing` and `keepDrawingNotes` in `designs/service.ts`, `takeUpload` in `files/service.ts` |
| The page: reading ahead, the sheet, what is said, making it | `web/src/lib/drawings.ts` |
| The picture and the boxes | `drawing-sheet.tsx`, `drawing-dialog.tsx`, `drawing-size-dialog.tsx` and `drawing-title-dialog.tsx` in `web/src/components/design/` |
| The add-in | `Drafter.cs` (makes it), `Sheets.cs` (the company's sheets), `Blank.cs` (a plain one), `Drawings.cs` (which drawing shows which part), `StatusBar.cs`, `DrawingPlan.cs` |

**Tests:** `drawing.test.ts` and `cut-threads.test.ts` beside the rules, `backend/test/drawing.test.ts` (real STEP files, and the random parts of `round-parts.mjs`), `drawing-cuts.test.ts` and `drawing-threads.test.ts` (each number changed in turn, on the parts of `cut-parts.mjs`), `designs.test.ts` (who may, what is kept and that nothing else is), and `DrafterTests.cs` on the made-up drawing (`MadeUpDrawing.cs`, `MadeUpShape.cs`), where a size measures what is really selected and a cut needs its line: it draws 33 of those made-up parts. **Never loosen a check, the reading back or the made-up SolidWorks to make a drawing pass.**

**A new kind of size** goes in together with how the part follows from it (`drawing-sizes.ts`, `round-cuts.ts` or `drawing-block.ts`), with how it is read back (`drawing-check.ts`), and with a made-up part in `cut-parts.mjs` that has it: a size no check knows can't be missed. A new way of making it goes in `Drafter.cs` and `MadeUpDrawing.cs`.
