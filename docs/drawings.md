# 2D drawings

**Read this when** you work on the 2D drawing COAL makes of a part: its rules, the picture in the panel, or how the add-in makes it in SolidWorks.
**Related:** [designs.md](./designs.md) for designs, the panel and the bridge, [solidworks.md § Drawings](./solidworks.md#drawings) for what comes next and why, [solidworks/README.md](../solidworks/README.md) for the add-in's code.

This is the first of three rounds ([P179](./decisions.md)). ⚠ **It has not run on a real SolidWorks yet.** COAL's part of it is proven here; the add-in's part is tried against SolidWorks' own definitions and a made-up SolidWorks that is stricter than the real one. The [self-test](#the-self-test) makes a drawing too, and is what proves it there.

---

## In short

With a part open, the designer presses **Make drawing** in the Part tab. COAL shows its picture of the sheet and lists what has no size on it. **Make it in SolidWorks** then makes a normal drawing of the open part, for the designer to finish. **Save to COAL** keeps the drawing and its PDF with the part.

```mermaid
flowchart LR
  P["The open part,<br/>as a STEP file"] --> R["COAL reads<br/>its faces"]
  R --> W["Rules work out the views,<br/>the sizes and their places"]
  W --> M["Proof: the part made again<br/>from those sizes alone"]
  M --> S["The panel shows the sheet<br/>and what has no size"]
  S -->|"Make it in SolidWorks"| A["The add-in draws it and<br/>reads every number back"]
  A --> D["The designer<br/>finishes it"]
```

- **There is no AI in it.** The same part gives the same drawing every time, and it costs nothing. Asked for a drawing, the assistant names the button and proposes nothing.
- **It works from the shape alone,** never from the steps, so a part drawn by hand is drawn as one that COAL built.
- **COAL never** makes up a tolerance, decides which sizes are critical, changes a drawing that is already there, or calls one finished.
- **Outside SolidWorks,** and with an add-in older than 0.3.0, the button shows the drawing of the last part COAL built, to look at.

## What a drawing has

| | A round part | Any other part |
|---|---|---|
| **Which parts** | Its outside turns round one line from end to end, whatever else is cut into it: a handle, a sleeve, a spacer, a screw's blank | Plates, cages, brackets |
| **Views** | From the side; the round end, on its right; and a cut through the middle below, when the part is hollow | Front, top and right, and one from the corner |
| **Sizes** | All of them: lengths, diameters, tapers, the depths of holes along the middle, small edges | The overall size |
| **Listed as missing** | Cross holes, grooves and flats, round ends and faces that run into each other, threads | Every hole, by how wide it is, and every size but the overall ones |

**How it is laid out**

- **The sheet** is a plain A4 lying down, in the largest standard scale (10:1 to 1:20) that fits with all its sizes. The view from the right stands on the right, as the designers have it.
- **Lengths** run from the left end, or from the right one where the left has no flat end. Depths run from the end the tool came in by. The shortest is nearest the part.
- **Each diameter is given once,** on the cut, the smallest nearest the part. The same one again on the same side, or three times anywhere, becomes one with a count: *2 × Ø30.00*.
- **Small edges share a note** for each size: *2 × 0.50 × 45°*. ⚠ A slanted edge counts as small up to 1 mm, or a quarter of the radius beside it; a longer one is a taper, given by its diameters.
- **Every size looks for a free place,** so no text stands on another, on a line or on the part. Where a part leaves no room the panel says so.
- ⚠ At most 12 lengths and 12 diameters go on it. The panel says how many were left out.

⚠ That each size is given once and small edges get a note is assumed until Jayon answers ([S29](./open-questions.md)).

## How COAL knows that every size is on it

It makes the part again, from the numbers on the drawing and nothing else, and compares how much material there is. Only when the two are the same, to a millionth, does the panel say that every size is on it. When something has no size the panel lists it, and when nothing is listed and the two still differ it says that it can't be sure.

240 made-up round parts with random sizes are drawn in the tests. Each must be read right, proven, and have nothing in anything's way. (2,400 were tried while it was made, and so were three parts that SolidWorks itself had written at the trial.)

## Reading the part

- **What is read** (`read-shape.mjs`): each round face with the line it turns round and its profile beside it, each flat face with its round edges, the corners, and the exact lines of each view for the picture. A program such as SolidWorks writes a round face as two halves, which are joined first.
- **The open part is read once and not kept.** The add-in exports it, the page sends it, COAL reads it in a process of its own and drops it. The upload is never completed, so nobody can be given it, and the audit trail says `file.read_and_dropped`. It isn't scanned for viruses, because nothing of it is stored or opened by anyone.
- **Threads are marks,** which a STEP file doesn't hold, so the add-in says whether there are any and the panel lists them as missing.
- **How long it takes,** measured on 28 December 2026: about a second for a round part, five for a cage.

## Making it in SolidWorks

COAL says which views there are, what each size is put on and what it must read. The add-in (`Drafter.cs`) carries it out and trusts nothing it asked for.

- **The part is still the one COAL looked at.** SolidWorks' own measure of it, taken then and again now, must agree. (It isn't held to COAL's: where rounded edges meet, two programs can differ on a part nobody touched.)
- **A part with no file yet is saved first,** in COAL's folder: SolidWorks draws only what has one.
- **The sheet** is SolidWorks' own plain one where there is one. A company's sheets bring their frame with them.
- **Each view is checked:** that the part lies in it the way COAL meant, and that its middle is where COAL has it.
- **Each size is put on the part's own edge,** found by its exact place, and the number is read back. When SolidWorks refuses it or it reads something else, it is taken off and tried another way: by another edge, by an older call, or in another view. **A size that no way gives is named to the designer, and never left there wrong.**
- **A bevel or a rounding may end up as words** on a line, where SolidWorks measures no such thing. The panel then says that it won't follow the part.
- **The drawing is left open and not saved.** It is the designer's from there on. Pressing the button again makes another, and leaves this one alone.

**With the part.** **Save to COAL** takes every open drawing of the part, or the one that lies beside it under its name, each as SolidWorks' own file and as a PDF. A version that is opened gets a new folder, and its drawing is pointed at the part in it.

### The self-test

**Test SolidWorks** draws one of its parts, the turned grip, and tries every way of every size, not only the first that works. So **Copy the log** tells which ways that SolidWorks takes. Anything it doesn't take fails the test.

⚠ Only a real SolidWorks can tell whether a diameter goes on the cut the way it is asked for (if not, it goes on the side view), and how its own text sits.

## Where it lives

| What | Where |
|---|---|
| The drawing as data, how a size looks on the sheet, what is in the way of what | `shared/src/design/drawing.ts` |
| What needs a size, and the part made again from them | `shared/src/design/drawing-sizes.ts` |
| Where everything goes | `shared/src/design/drawing-rules.ts` |
| What a part is read into, and when it is round | `shared/src/design/shape.ts` |
| Reading a STEP file | `backend/src/modules/designs/read-shape.mjs`, run by `shape-worker.mjs` through `builder.ts` |
| The endpoint: `POST /designs/{id}/drawing` | `planDrawing` in `designs/service.ts`, `takeUpload` in `files/service.ts` |
| The picture and the box | `web/src/components/design/drawing-sheet.tsx`, `drawing-dialog.tsx` |
| The add-in | `Drafter.cs` (makes it), `Drawings.cs` (which drawing shows which part), `Blank.cs` (the sheet), `DrawingPlan.cs` |

Tests: `shared/src/design/drawing.test.ts` (the rules), `backend/test/drawing.test.ts` (real STEP files, and the random parts of `round-parts.mjs`), `designs.test.ts` (who may, and that nothing is kept), and `DrafterTests.cs` on the made-up drawing (`MadeUpDrawing.cs`), where a size measures what is really selected and a cut needs its line. **Never loosen the proof, or the made-up SolidWorks, to make a drawing pass.**

**A new kind of size** goes in `drawing-sizes.ts` together with its part of the proof (`madeAgain`): a size that isn't in the proof can't be missed there. What it is put on goes in `drawing-rules.ts`, and a new way of making it in `Drafter.cs` and `MadeUpDrawing.cs`.
