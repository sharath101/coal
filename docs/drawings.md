# 2D drawings

**Read this when** you work on the 2D drawing COAL makes of a part: its rules, the sheet and its title block, the picture in the panel, or how the add-in makes it in SolidWorks.
**Related:** [designs.md](./designs.md) for designs, the panel and the bridge, [threads.md](./threads.md) for how threads are cut, [solidworks.md § Drawings](./solidworks.md#drawings) for what comes next and why, [solidworks/README.md](../solidworks/README.md) for the add-in's code.

Two of three rounds are built ([P179 to P182](./decisions.md)). ⚠ **No drawing is known to have been made on a real SolidWorks yet.** A designer's first tries, on 30 December 2026, ended before COAL had the part ([what happened](./solidworks.md#what-has-been-tried)); that is mended. COAL's part of it is proven here; the add-in's part is tried against SolidWorks' own definitions and a made-up SolidWorks that is stricter than the real one. The [self-test](#the-self-test) makes three drawings, and is what proves it there.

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
- **It works from the shape alone,** never from the steps, so a part drawn by hand is drawn as one that COAL built. Only [threads](#threads) that are told come from elsewhere: those of a part COAL built from its steps, and those that are marked in SolidWorks, which a shape doesn't show, from there.
- **COAL never** makes up a tolerance, decides which sizes are critical, fills in who verified or approved a drawing, changes a drawing that is already there, or calls one finished.
- **Outside SolidWorks** the button shows the drawing of the last part COAL built, to look at and try, on a plain sheet or a made-up company's.
- **An older add-in goes on working** as far as it can. One from before 0.3.0 only shows the drawing. 0.3.0 makes it on a plain sheet, without tolerances, and the box names every size it can't draw (`forOlderAddIn`). One from before 0.5.0 tells only the first mark in a row of holes, so until it is updated that mark speaks for every hole as wide and as deep (`forAllAlike`). **Neither 0.3.0 nor 0.4.0 can send the open part** where SolidWorks' own connection is refused ([P183](./decisions.md)). When COAL built that part, the drawing is then worked out from COAL's own build, and the box says so. The sizes still go on the open part: one that fits it no longer is named and never drawn wrong, and what is new on it is the designer's to add. A part drawn by hand needs 0.4.1.

## What a drawing has

| | A round part | Any other part |
|---|---|---|
| **Which parts** | Its outside turns round one line from end to end, that line goes through it, and nothing stands out further, whatever else is cut into it: a handle, a sleeve, a shaft, a knob, a screw's blank | Plates, brackets, cages, also a curved one, for it bends round a line that lies outside it; and a round part with something on its side |
| **Views** | From the side, with the round end on its right. Then only where they show something more: a cut through the middle of a hollow part, the view from above, the other end | The one that shows most, and those that fold out of it where they show something more |
| **Sizes** | Lengths, diameters, tapers, balls, domes, round ends and hollow necks, small edges; holes, slots, flats on one side or more, squares, hexes, keyways and grooves cut into it; at its ends bores, also with flat sides, holes round the middle, and a hex or a square for a driver | The overall size; holes with their depths and wider mouths; windows, slots, steps, bosses and pins, corners and small edges: how large, and where |
| **[Threads](#threads)** | By name, on a line to the shaft or after the size of the hole | The same, in holes and on posts |
| **Listed as missing** | A hole at an angle, by its width; anything else that is cut in at one; two flats of unlike depth right across from each other, teeth, a groove in an end, slits in the end of a sleeve, a groove that winds and is no thread, the form of a bone thread, a thread that is missing in SolidWorks, and faces that run into each other without an edge | A hole or something round that stands at an angle, by its width; a boss that narrows, more than four slanted faces, such as teeth, the same of threads and of what winds and is none, and whatever is not square to the part |

- **On a company's sheet there is a picture of the whole part too,** where there is room for one. A part that isn't round has it on a plain sheet as well.
- **A size is only put on what its view shows.** COAL first works out what can be seen of the part from each side (`seen.ts`). A size on a hidden edge says nothing to who makes the part.
- **What can't be sized is named,** never passed over: free forms, slanted faces, anything there was no room for. An overall size that there is nothing to measure from, such as the height of a wedge whose edges are rounded, is named with its number, so the designer can add it.
- **A slanted hole is one line of that list,** with its seat: *One hole at an angle, Ø4: its size, where it is and its angle* (`angled.ts`). No view looks straight at it, so it would need a cut along its own line, which COAL doesn't draw yet ([P192](./decisions.md)). It used to read *6 rounded faces*.
- **A part that is no closed solid is never complete.** One with a face missing, or a surface alone, is drawn as far as it goes, and the panel says that something of it can be missing.
- **A face that leans is slanted, however little** (`isInLine`: straight is within a twelfth of a degree). A cage's faces lean by a degree or two. Taken for straight ones, they gave the first drawing of a curved cage nineteen sizes that mean nothing, and a hole that leans would have been drawn upright.

### Edges, flats and bosses

What designers add by hand, as often as not.

- **An edge that goes all round is one size,** over its corners too: *R0.50 ALL ROUND*, with *2x* when it is the same on both sides (`edges.ts`). Designers press on a face and take its whole edge. ⚠ The words are COAL's: how Jayon's designers write it is asked ([S29](./open-questions.md)).
- **Round a hole it is said with the hole:** *2x Ø5.00, EDGE R0.50*. A pocket is as deep as its floor, also where the edge of that is rounded: *14.00 X 5.00 DEEP, FLOOR R1.00*.
- **A depth counts from where the hole or the keyway opens,** also where its floor lies past the middle of the part.
- **What is sunk into a hole says from which side.** A counterbore, a countersink or a rounded edge at the far end reads *Ø5.00, C’BORE Ø10.00 X 4.00 DEEP FROM THE OTHER SIDE*, and *BOTH SIDES* where both ends have it. Two holes that are sunk from different sides are two sizes. ⚠ These words are COAL's too ([S29](./open-questions.md)).
- **A hex or a square for a driver is one only where each of its sides stands right across from the middle line.** A channel across a bore, as in the head of a pedicle screw, leaves four flat sides as far from the middle, and is a channel.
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

A thread is either **marked** on a model, or **really cut**, as Jayon's designers do and [COAL does](./threads.md): a groove that winds, which leaves the shaft or the hole in dozens of small pieces.

- **A cut thread is taken off first** (`cut-threads.ts`): the pieces are put together again, so that every other rule sees a plain shaft or hole, and what wound becomes a thread with a name. It doesn't matter in how many faces a program wrote it, or whether its ends run out, stop inside or are cut off at a step. One that a ring, a window or a bore interrupts is one thread. With plain shaft, a floor or a collar between them they are two.
- **A part COAL built is drawn from what it was before its threads were cut,** a STEP file kept for that. What each thread is called and how long it is come from its steps (`threadsOf` in `threads.ts`), by the same rule that names a measured one (`nameOnSheet`), so both read alike. Where it is, COAL's own build has told; only in a part from before threads were cut is it looked for by its width.
- **It is called M8 X 1.25, or 1/4-20, only when it is one.** Its width, its pitch and the slant of its sides must fit the standard. One that is measured goes by the nearest there is: its shaft may be up to 2.5 % ⚠ smaller, or its hole larger, and never the other way. One that its steps tell goes by just its own numbers. It says its core only when that isn't the standard's.
- **What winds and is no thread is never called one** (`isThread` in `cut-threads.ts`): flutes and knurls, which climb steeper than 45 degrees, a spring cut out of a tube, and an oil groove, which leaves most of the wall beside it. By the name the workshop would cut a thread. It is listed as a cut that COAL can't measure. ⚠ How much wall is most of it, six tenths, comes from the parts that were tried. A groove whose sides stand upright looks like a square thread and is called one, with its form listed as missing.
- **Any other is told by its own numbers, its core among them:** *Ø4.50 X 1.75 PITCH, CORE Ø3.00*, as for most bone screws. How strong the screw is hangs on the core. *LH* and *2 STARTS* are said of every thread that has them.
- **The form of such a thread is listed as missing:** how the sides lean, the crest and the root radius. So is that of a machine thread whose core is another, and of a mark named like a machine thread that there is none of, such as *M4.5 X 1.75*. That takes a section drawn large, which COAL doesn't make yet. So no drawing of a bone screw is called complete. Where the name of a thread doesn't say its core, the list names that too.
- **A thread that is marked and cut is named once,** with the name and the length of the mark. What the mark leaves out, such as *LH*, is said after it. Only where the two contradict each other are both named, for one of them is a mistake. A short piece of a groove can be as steep as two threads round one line: it is of the one that it lies beside.
- **How long it is counts from the end of its shaft,** a point or a bevel there included: *X 9.50 LONG*, and *5.00 FROM THE RIGHT END* where it begins later. A mark in SolidWorks counts from the edge behind the bevel, and COAL adds the rest; one that says *FIRST 8.00 PLAIN* begins so much further on. In a part that COAL built before it cut threads the marks begin behind the bevel and are as long as was told: there the told length counts, as long as nobody changed the mark (`marksFromBefore` in `threads.ts`). Such a part is told by its STEP file, which nobody read back (`facts.isFileSound`): why its threads can't be cut can be known since. A thread as long as its shaft gets no length, unless its mark says one. One that goes on over a ring in its shaft always gets it: each side of the ring would look plain by itself.
- **Where a cut thread stops on its shaft is measured** to the corner where its groove ends, as Jayon's designers do. Less than three tenths of a pitch before the end counts as going there. When that corner is on the far side, or in a hole, the panel lists it as missing. So it does with a flat side that a cut thread runs over.
- **It says how wide its shaft is,** so a shaft that is threaded all along gets no diameter beside the name.
- **In a hole or on a post it is said behind how wide that is,** with *FROM THE OTHER SIDE*, *FROM ITS FOOT* or *BOTH SIDES* where it stops on its way, and in the view of its own side where that is drawn anyway. A hole told from its floor is drawn from the end COAL threaded it from; so is each copy in a row by itself, for one can go right through a thinner place.
- **Holes and posts are told together only when their threads are the same too:** a tapped hole and a plain one drilled alike are two sizes. A hole through both walls of a tube that is tapped in one of them says how long that is.
- **What can't be read is never passed over.** A mark like that is listed as *The threads*, beside the names of all others. A thread that SolidWorks has neither cut nor marked is listed by its name, until one starts at the round edge that it was for. Where nobody knows that edge any more, it is listed until there is one like it and nothing it would fit is still plain. Two names are of one thread when their width, their pitch and their hand are the same: SolidWorks writes M6 × 1 as *M6x1.0*, and a designer adds a class.

⚠ How SolidWorks writes a thread that [COAL has it cut](./threads.md#in-solidworks) isn't known yet. The [self-test](./solidworks.md#working-over-anydesk) keeps such files for us to try.

## How it is laid out

- **As large as it goes:** the largest scale that fits with all its sizes, clear of whatever is printed on the sheet. A plain sheet has the usual scales from 10:1 to 1:20; a company's has more between them, up to 20:1.
- **The view from the right stands on the right** (the third angle), as Jayon's designers have it. A sheet that says it is for the first angle is refused: every view on it would be read wrong.
- **Lengths of a round part** run from the left end, or from the right one where the left has no flat end. Depths run from the end the tool came in by. The shortest is nearest the part.
- **Each size is given once.** Equal ones become one with a count: *4x R5.00*, *2x Ø4.00 X 5.00 DEEP*. A small edge is a note: *2x 0.50 X 45°*. ⚠ On a round part a slanted edge counts as small up to 1 mm, or a quarter of the radius beside it; a longer one is a taper, given by its diameters.
- **Every size looks for a free place,** so that no text stands on another, on a line or on the part. When something that comes later runs through it, it moves along its line, or beside its arrows. Where no place is free it goes where it is least in the way, and the panel says so.
- ⚠ At most 12 lengths and 12 diameters go on a round part. The panel says how many were left out.
- **When something stands outside the paper** the panel says so, and to choose a larger sheet (`isOffPaper`).
- **The lines of both ends and of the view from above are always asked for,** whether or not the drawing of a round part needs them. A thread that is only marked can be what tells two holes apart, and the server doesn't know of it when it reads the part.

## How COAL knows that every size is on it

It checks twice, in two ways that know nothing of each other. Only when both agree does the panel say that every size is on it.

1. **It makes the part again,** from the sizes on the drawing and nothing else. Of a turned part the volume must come out the same, to a millionth. Of what is cut into it, and of any other part, every face must follow from the sizes.
2. **It reads its own finished sheet back** (`drawing-check.ts`), as somebody would who has nothing else: is it known where every flat face, hole, shaft and corner is, how wide, and how round or slanted its edges are?

And whatever the two say, a drawing isn't called complete when a size doesn't stand as far apart on it as it says (`misdrawnSizes`). On thin parts with a shallow dome one did: the number was right, and its arrows stood beside the part.

When something has no size the panel lists it. When nothing is listed and the two still don't agree, it says that it can't be sure.

**How the checks are checked.** In the tests a number of a part is changed, and the drawing must change with it: one that can change without the drawing saying so has no size on it. That is done for every number of 68 made-up parts with holes, slots, windows, flats, bosses, sockets, steps, grooves, edges that go all round, balls, domes and cut threads, and for every number a thread hangs on, its core too, of fifteen more whose threads COAL cut itself (`drawing-cuts.test.ts`, `drawing-threads.test.ts`). No size may read 0.00, and no view may be empty. Of a part that isn't round each size is also taken off again, and what is said after it, such as how deep a hole is: the second look has to miss it. That one also counts: *2x Ø3.30* says nothing of a third hole that is as wide. Another 240 round parts with random sizes must each be proven, with nothing in anything's way.

Two drawings that were called complete and weren't are why it is this strict: one didn't say how long a flat is, and one said nothing of the rounded edge of its holes, and gave a depth to a hole that goes right through.

By hand it was also tried on the 24 different parts of a real instrument, as SolidWorks wrote them, and on some hundreds of random parts with everything that designers add ([what came of it](./solidworks.md#what-has-been-tried)).

## The sheet

- **COAL has no company's sheet and keeps none.** They are templates on the designer's computer. The add-in lists those in SolidWorks' template folders. When one is chosen it opens for a moment, its lines, texts and tables are read, and it is closed again (`Sheets.cs`). The page remembers what was read, on that computer only, until the file changes.
- **COAL works out how the sheet is made** from those lines and texts (`sheet.ts`): the frame, what is printed inside it, and which cell of the title block is for what. So a new sheet needs no new code. A cell it doesn't recognise is left alone.
- **What it fills in:** the product's name (the design's), the material (the brief's), who draws it, the date and the scale. The number, the revision, the generic name, the set, the specification and the finish are typed once, in **Title block**, and kept with the design.
- **A value goes where the sheet wants it:** into the property that a text follows, over the text that stands there, or into the empty cell. What SolidWorks writes by itself is left to it. A sheet that shows the *part's* own properties has them written into the part, and the panel says which.
- **The sheet chosen for a design stays with it,** also where this computer doesn't have it, or SolidWorks can't say which it has: then the box says so and shows a plain one. A design for which nobody has chosen any gets the one chosen last on this computer. A plain sheet is kept only where somebody chose it (`sheet: null`); while nobody has chosen any, a word of its own says so (`isSheetOpen`).
- **Outside SolidWorks** there is one to try, of no company (`SAMPLE_FORM`).

## What the designer says

A press on a size, in the picture or in the list under **Tolerances**, opens a small box: no tolerance, the same both ways (±0.20), or different up and down (+0.05 / 0.00), and a tick for **Critical: QC inspects it**. The picture shows it at once.

- **A critical size** gets a filled dot before it, and one line over the title block says what the dot means, as Jayon's designers write it. ⚠ That the same marks become QC's inspection list is planned, not built.
- **It is kept with the design** (`designs.drawing`), so the next drawing of the part has it.
- **It is never put on another size.** What was said belongs to one size: by what it is, what it reads and where it is on the part. COAL's own part and the one in SolidWorks have their faces in different orders, and only the place says which of two holes it is. When a hole moves it keeps what was said of it, as long as no other is like it. Otherwise the panel names what was said, for the designer to look at again. What was kept before has no place, and goes by its number in the drawing.
- **It goes from that list in one of three ways** (`withMark` and `withoutLost` in `drawing-rules.ts`): once they say something of the same size, whatever number it has now; once they say it of a size that is like it; or with **I checked it**. The same size is the one with its name, at its place, in a drawing with as many sizes as then (`among`). With a step more in the part the names move on, and several lengths begin at one end: then COAL doesn't guess. The button is there only where the part itself is drawn. On an older part, on another design's and outside SolidWorks the marks are not lost, they are only not on that drawing.
- **Only a person says these.** The assistant has no tool for it (tier `never`).

## From the button to the sheet

Nobody waits at a screen that says nothing.

1. **The part is read in the background:** right after SolidWorks has built it, and whenever the button is pressed. The add-in exports it only when it has changed since the last time. Pressed while SolidWorks is busy, it waits its turn (`askInTurn`), and the picture comes by itself. The box says what is being done, and can be closed meanwhile; the button then says that the drawing is being made ready. The part that is drawn is [the one in front](./designs.md#the-panel), and of one that may not be meant the box says what it is. Pressed again while a part is read, the reading that is under way is used, for each costs SolidWorks a STEP file; only when SolidWorks has made something since is the part read anew.
2. **The page works the drawing out itself,** with the rules in `shared/`. So another sheet or a tolerance shows at once, and nothing is asked of the server. Should the rules break on a part, the box says that COAL could not make a drawing of it, and the panel stays (`DRAWING_FAILED`).
3. **While SolidWorks draws,** it does one view or size at a time and answers its own windows in between. The panel counts along, also on the button when the box is closed, and SolidWorks shows its own bar, where **Esc** stops it. An unfinished drawing is closed again. How it ended is still told after a look at another tab.

Measured on 30 and 31 December 2026: COAL reads a part in about a second, and at once the next time. One covered in teeth takes two to four, and one with threads that are really cut one to three; a plate with twelve cut holes, a file of 13 MB, takes seven to nine. The drawing itself takes about a tenth of a second.

### What is read

- **From the STEP file** (`read-shape.mjs`): each round face with the line it turns round and its profile beside it, each flat face, the edges and which faces meet in them, and the faces that wind like a thread. All faces of one thread are counted by one pitch, for other programs write them wavering a little, or in quarter circles. A program such as SolidWorks writes a round face as two halves, which are joined first.
- **The lines of each view** (`view-lines.mjs`) are COAL's own quick picture. The part is made of small triangles once (`surface.mjs`, which also puts right [how the tip of a ball looks](./designs.md#coals-own-build)), and a cut goes through these: the CAD kernel's own way is exact, and takes many seconds over a thread.
- **The open part is read once and not kept.** The page sends it, COAL reads it in a process of its own and drops it. The upload is never completed, so nobody can be given it, and the audit trail says `file.read_and_dropped`. It isn't scanned for viruses, because nothing of it is stored or opened by anyone.
- **Threads that are only marked** are not in a STEP file. The add-in reads those of the open part, also the ones SolidWorks took along with a pattern ⚠, and names each thread that COAL built the part with and that is neither cut nor marked there. A mark that a designer made with no standard and no words is named by how wide its thread is outside: on a shaft that is the edge it is on, in a hole the mark's own width. With them goes which part of COAL's the open one was built from (`builtFrom`). [Those of a part COAL built](#threads) come from its steps.

## Making it in SolidWorks

COAL says which views there are, what each size is put on and what it must read. The add-in (`Drafter.cs`) carries it out and trusts nothing it asked for.

- **The part is still the one COAL looked at.** SolidWorks' own measure of it, taken then and again now, must agree. (It isn't held to COAL's: where rounded edges meet, two programs can differ on a part nobody touched.)
- **A part with no file yet is saved first,** in COAL's folder: SolidWorks draws only what has one.
- **Each view is checked:** that the part lies in it the way COAL meant, and that its middle is where COAL has it.
- **Each size is put on the part's own edge,** found by its exact place, and the number is read back. To the middle of a hole or a post any piece of its round edge will do, for a thread that is cut through that leaves only some of it. An edge of a thread that SolidWorks can't tell is passed over, and keeps no size from being drawn. When SolidWorks refuses it or it reads something else, it is taken off and tried another way: by another edge, by an older call, or in another view. **A size that no way gives is named to the designer, and never left there wrong.** A tolerance is read back too, and stands there as text when SolidWorks takes none.
- **A bevel or a rounding may end up as words** on a line, where SolidWorks measures no such thing: one that goes round a sharp corner or a window has no plain edge to measure. The panel then says that it won't follow the part.
- **The drawing is left open and not saved.** It is the designer's from there on. Pressing the button again makes another, and leaves this one alone.

**With the part.** **Save to COAL** takes every open drawing of the part, or the one that lies beside it under its name, each as SolidWorks' own file and as a PDF. A version that is opened gets a new folder, and its drawing is pointed at the part in it.

### The self-test

**Test SolidWorks** draws three of its parts, the turned grip, the plate with countersunk holes and the plate with six tapped holes, and tries every way of every size, not only the first that works. The threads of the last are really cut there, and leave only a piece of each hole's round edge. So **Copy the log** tells which ways that SolidWorks takes. Anything it doesn't take fails the test. The log also says how each of the company's sheets is made, so that COAL can be tried on one that it reads wrongly without going back to that computer. (It stays on that computer until somebody copies it.)

⚠ **Only a real SolidWorks can tell:**

- whether it gives the lines and texts of a company's sheet the way its description says, and opens one at its own size;
- whether a hole that goes into a round face takes a diameter, a size to the side of an arc goes where COAL asks, the corner of a cut thread can be measured to, and a size to a hole's middle holds on the piece of its edge that a thread has left;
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
| Threads: a cut one taken off, what winds and is none, what each is called, each named once, and whether a missing one is there now | `cut-threads.ts` |
| Where everything goes | `drawing-place.ts` |
| The finished sheet read back | `drawing-check.ts` |
| A company's sheet and its title block | `sheet.ts` |
| What a part is read into, and when it is round; what is seen of it; the threads its steps tell of | `shape.ts`, `seen.ts`, `threads.ts` |

And around them:

| What | Where |
|---|---|
| Reading a STEP file | `backend/src/modules/designs/read-shape.mjs` and `view-lines.mjs`, run by `shape-worker.mjs` through `builder.ts` |
| The endpoints: `POST` and `PUT /designs/{id}/drawing` | `readForDrawing` and `keepDrawingNotes` in `designs/service.ts`, `takeUpload` in `files/service.ts` |
| The page: reading ahead, the sheet, what is said, making it | `web/src/lib/drawings.ts` |
| The picture and the boxes | `drawing-sheet.tsx`, `drawing-dialog.tsx`, `drawing-size-dialog.tsx` and `drawing-title-dialog.tsx` in `web/src/components/design/` |
| The add-in | `Drafter.cs` (makes it), `Sheets.cs` (the company's sheets), `Blank.cs` (a plain one), `Drawings.cs` (which drawing shows which part), `StatusBar.cs`, `DrawingPlan.cs` |

**Tests:** `drawing.test.ts` and `cut-threads.test.ts` beside the rules, `backend/test/drawing.test.ts` (real STEP files, and the random parts of `round-parts.mjs`), `drawing-cuts.test.ts` and `drawing-threads.test.ts` (each number changed in turn, on the parts of `cut-parts.mjs`; `other-faces.mjs` makes threads with faces as other programs write them), `designs.test.ts` (who may, what is kept and that nothing else is), `designs-end-to-end.test.ts` (a part built, kept and drawn with COAL's real build), and `DrafterTests.cs` on the made-up drawing (`MadeUpDrawing.cs`, `MadeUpShape.cs`), where a size measures what is really selected and a cut needs its line: it draws 36 of those made-up parts. **Never loosen a check, the reading back or the made-up SolidWorks to make a drawing pass.**

**A new kind of size** goes in together with how the part follows from it (`drawing-sizes.ts`, `round-cuts.ts` or `drawing-block.ts`), with how it is read back (`drawing-check.ts`), with where it is in the part (`at`), so that what the designer says of it stays on it, and with a made-up part in `cut-parts.mjs` that has it: a size no check knows can't be missed. A new way of making it goes in `Drafter.cs` and `MadeUpDrawing.cs`.
