# Designs and COAL's panel in SolidWorks

**Read this when** you work on a project's designs, the assistant that designs, COAL's own build of a part, the panel page or the SolidWorks add-in.
**Related:** [threads.md](./threads.md) for threads, [drawings.md](./drawings.md) for the 2D drawing of a part, [solidworks.md](./solidworks.md) for what is planned next and why, [documents-and-signing.md](./documents-and-signing.md) for documents and the 3D view, [ai-safety.md](./ai-safety.md) for the measures, [solidworks/README.md](../solidworks/README.md) for the add-in's code, packing and first visit.

This is what is built: the beta ([P169](./decisions.md)). **A designer has made simple parts with it in SolidWorks** ([what has been tried](./solidworks.md#what-has-been-tried)). ⚠ Until the [self-test](./solidworks.md#working-over-anydesk) has passed there, what those parts didn't use is tested only up to SolidWorks: the assistant with the real model, COAL's own build against hand calculations and what SolidWorks measured at the trial, the panel in a browser with a stand-in, and the add-in's geometry against COAL's build. **No [thread](./threads.md) has been cut in a real SolidWorks yet.** Made-up parts only ([why](./solidworks.md#before-any-real-file)).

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

- **A part is data, never code:** a list of named sizes and a list of steps that use them (`steps.ts`). The kinds: `pull`, `cut`, `spin`, `groove`, `hole` (plain, countersunk, counterbored, threaded), `repeat_row`, `repeat_circle`, `repeat_curve` (along a bend, each copy square to it), `mirror`, `thread` (on a shaft), `round`, `bevel` (always at 45 degrees).
- **What a pull or a cut is drawn as:** a rectangle, a circle, a slot, or points with straight sides between them. Smooth shapes have two of their own ([P175](./decisions.md)): a `curve` goes from corner to corner, straight or in an arc through a place, with corners that may be rounded; a `band` is a bar that bends along a circle, such as a banana, kidney or crescent shaped cage, or the window that follows it.
- **What is turned may curve too** ([P186](./decisions.md)). The outline of a `spin` or a `groove` is a list of corners. Between two of them it may go through a place in one arc, and a corner may be rounded: a ball head, a dome, a round nose, a barrel, a hollow neck, a groove with a round bottom. An arc that comes within 0.01 mm of a true ball is made one. *How it is made* says which arcs are balls, and tells of one that only looks like it.
- **The lines and arcs are worked out once, in COAL** (`outline.ts`), for its own build and for the add-in alike. So another kind of smooth outline needs no new add-in.
- **A thread is really cut,** last of all, on the finished part ([threads.md](./threads.md)). Where it can't be, it is a mark, as on a drawing.
- **Every length and count is a named size with a source:** given, stated, worked out, measured, read off a view, or proposed. A number written straight into a step is refused, unless it shapes nothing (below). The last two are marked until the designer confirms them. A size nobody knows has no value, and a step that uses it is refused.
- **What stands at an angle** is told straight and then tilted: a hole, a cut or a body ([At an angle](#at-an-angle)). And copies go round any direction of the part, whichever plane the first is drawn on: cross holes round a shaft, the faces of a three-sided tip.
- **A formula is read, never run** (`formula.ts`): names, numbers, `+ - * /`, brackets, `sqr( )` for a square root, and `sin( )`, `cos( )` and `tan( )` of an angle in degrees, all as SolidWorks writes them. COAL itself also writes `exp( )` and `log( )`, for [the root radii of a thread](./threads.md#it-follows-the-designers-sizes), and `atn( )`, for the second of two angles; a step that holds one is refused.
- **One frame:** `XY` is SolidWorks' Front plane, `XZ` its Top plane, `YZ` its Right plane.
- **The checks** (`check.ts`) tell every problem at once, each with its step, in words a designer can read. A wrong size is told once, by its name, and what would do is said where COAL knows it: a bevel too large for its round end is sent back with the most that fits. What to do about it may come with it, for the assistant alone (`help`).
- **A word that COAL doesn't know is sent back by its name,** in any step, with the words there are (`right-words.ts`). The schema drops such a word, and nobody would hear of it: a bevel told with an angle of 30 was made at 45. (Told with 45 it is taken.)
- **Eight things are understood, not refused,** because the assistant writes them so again and again, and each refusal costs the designer half a minute:
  - a place on the other side of the middle told as a size below 0 becomes the size and a minus (`withPlaces`);
  - a size that says how many there are is a count, and one that says how far something leans or opens is an angle, such as the side of a thread, a slanted hole or the cone of a seat, whether that was said or not (`withUnits`);
  - a hole told as wide as its machine thread is made as wide as its drill (`withDrills`);
  - a row mirrored together with the step it repeats is mirrored once (what was mirrored may be mirrored again, which is how four corners are made alike);
  - a number in a cut that only reaches past the part, such as a cut from -50 to 50, needs no name. COAL proves it: the same cut with that number a tenth smaller must take away just as much (`reaches`). One that does shape the part is refused as before;
  - the root of a plain number that scales a size, such as `Socket/2*sqr(3)/2` for the sine of 60 degrees, is geometry and no length. A star for a driver is drawn with it. A root that stands for a length by itself still needs a name;
  - a number between quotes is that number;
  - one tilt told by itself is a list of one.

In an angle a right one needs no name either: the 90 of `Neck angle - 90` is nobody's size.

⚠ The limits (0.05 to 2000 mm, 60 steps, 200 copies, 1000 mirrored holes, 4 starts of a thread) and the margin two builds may differ by are assumptions: 0.01 mm on the outside, and a thousandth of the volume with half a percent of the threads that were cut.

## At an angle

Angled screws in neck plates, the hole of a nail for the neck of a hip, a barrel on a side plate, drill guides, cups, three-sided tips: none of these is square to the part. The first thing a designer asked for here was a neck cage with two screws, one up and one down, and COAL said that it couldn't ([P192](./decisions.md)).

- **A hole, a cut or a pull is told as if it went straight in, and then tilted.** `"tilt": [{ "toward": "+Y", "by": "=Screw angle" }]` is the side it leans to on its way from `from` to `to`, and how many degrees off straight. So everything else of the step stays what it was: its plane, its place, its seat, its thread. What is clockwise about an axis is easily taken for the other way round, and "toward the top" isn't.
- **Two angles are the two that the side views show,** as on a drawing: up by 35 and inwards by 8. It is the same whichever is told first. SolidWorks gets there by turning the plane twice, and the second turn is a little less than the angle that is seen (`tilt.ts`).
- **It turns about the place where it begins:** each place of a hole, where it opens; the middle of an outline. With `hinge`, a level between `from` and `to`, it turns there instead: a hole through a nail is turned about the nail's middle.
- **How deep it is counts along itself.**
- **Its mouth is cleared.** Begun right at the face, a slanted hole would leave a wedge standing there. So COAL begins a cut about twice as far back as a flat face needs ⚠. What stands over the mouth is cut too: a drill has to get there as well. A pull goes back only as far as it is told.
- **Every angle is a size with a name:** it is what a designer changes first. Below 0 leans to the other side, 0 goes straight in, and 80 degrees is the most ⚠.
- **In SolidWorks it stands on a plane at an angle,** made as a designer does it: a sketch with the place and a short line, a plane through that line at the angle, and for two angles once more. All of it is put out of sight once it stands, for nobody knows whether a program can pick a line that is hidden. It has the name of the step, and follows the sizes: the angle is *Angle up* in Equations. Which way SolidWorks turns such a plane nobody can say beforehand, so COAL reads back how it stands and turns it the other way if it has to. ⚠ **None of this has run in a real SolidWorks yet:** three parts of the [self-test](./solidworks.md#working-over-anydesk) are at an angle, and four of their sizes are changed there, one at a time.
- **Where SolidWorks makes no pattern** of copies round another direction, each copy is drawn on a plane of its own.
- **A thread in such a hole is cut** in COAL's own build and its STEP file. [In SolidWorks it isn't](./threads.md#when-it-isnt-cut), and the panel says so.
- **A 2D drawing can't size it yet:** it [names each slanted hole](./drawings.md) with its width, for the designer to add.
- **A slanted face that is selected** in the open part is told to the assistant by how something goes straight into it, so "a 3 mm hole here, 6 deep" works there too.

Whether a slanted hole comes out where it should no picture tells the assistant. So COAL's answer says where the middle of each goes in and out again ([below](#what-coal-notices-by-itself)).

## COAL's own build

`CadBuilder` (`backend/src/modules/designs/builder.ts`) builds the steps with [replicad](https://github.com/sgenoud/replicad) (MIT) over Open CASCADE (LGPL-2.1, used unchanged), each in a process of its own, two at a time, within `DESIGN_BUILD_TIMEOUT_MS` (2 minutes; a plate takes 2 seconds, a cage covered in small teeth about 25). **It answers more than once:** first with the part as its steps make it, each thread only a mark, and then, in a time of their own, with its [threads](./threads.md) cut. What it gave last stands when the rest goes wrong or [takes too long](./threads.md#what-threads-cost). A step's copies are cut in one go, which is what keeps a toothed cage from taking a minute. It gives a STEP file, a 3D view, the size, the volume, for each step how much it added or took away and where the middle of that is, and what became of each thread. It notices what a person would miss: a cut that goes the wrong way, a repeated hole that misses the part, a rounding too large for its edge, a part in two pieces. For something that misses the part it says where that is and where the part is beside it, since a part that bends isn't where its ends suggest.

**How it measures** ([P174](./decisions.md)). The library's own volume is exact, but not where two rounded edges meet at a corner: there it was off by more than the rounding took away, and the add-in, held to that number, refused a good part ([R9](./ai-issues.md)). The sum is off too where something is cut into a part that was turned from an arc: a handle with grips along its barrel came out larger by a seventieth. So from a part's first rounding or bevel on, and once it is turned from an arc, COAL measures from the surface: flat pieces, each with the bulge that the surface's own direction at its corners gives it (`fromSurface` in `library.mjs`). Checked on 28 December 2026 against shapes with a known volume, against the exact sum where that is sound, and with pieces two and a half times finer on 39 parts: no step's number changed by a thousandth of a cubic millimetre. At the very tip of a ball or a dome the kernel can take the surface to look backwards, which made a shallow dome up to 0.48 mm³ too small and put a circle on its drawing, like a hole. So every surface is read through `surfaceOf` (`surface.mjs`), which puts that right. What a thread takes is measured [in a way of its own](./threads.md#how-a-cut-proves-itself). How far a part reaches is the library's box of its faces, and that is the box of each face before anything was cut into it. So where a hole took the tip of a ball away the part itself is measured (`boundsOf`), for its drawing too.

**A part whose build COAL can't trust is not shown** ([P190](./decisions.md), [R19](./ai-issues.md)). The library can fail without a word, most of all on a face that curves both ways, such as one turned from an arc. So four things are checked (`build-worker.mjs`, `surface.mjs`, `library.mjs`):

- a cut never adds material, and a pull never takes any away;
- the surface that is shown is closed: every side of each of its flat pieces is the side of one other. A covered hole or a gap breaks that;
- it holds as much as the part, within 3% ⚠;
- its STEP file, read again, is one sound solid, as large as the part to a thousandth (`stepFileOf`). One that comes back broken is written once more without the edges' curves on the surfaces, which is what was read wrongly where a bore just reached the middle of a hole. The file is in the newest form of the standard (AP242), and `facts.isFileSound` says that it was read back; parts from before don't have that.

Faces that run on into each other are joined after a cut only where the library finds the part sound afterwards. A part with such a face that fails is built once more, with every arc it is turned from in two halves, which are cut well. An arc that comes to a point on the axis, as a pointed nose does, is drawn as a spline: as an arc it was missing from the file.

### What COAL notices by itself

What nobody sees on a picture of a part is told, to the assistant with its answer and, where it stays, to the designer beside the part (`shared/src/design/noticed.ts`). The assistant puts it right, but never by changing a size the designer gave. Where only that would help, it says so in one sentence.

- **A size the part just misses** (`justMissed`, [R21](./ai-issues.md)): a size from outside, and a part that measures nearly that from end to end. ⚠ Nearly is from 0.1 mm up to 3% of the size: less is what teeth take off a round body, more is a part of another length. How wide a hole is isn't held against the part.
- **Where a rounding went** (`roundedPlaces`, [R20](./ai-issues.md)): round edges are picked by their width, everywhere on the part. The middle of each one is told, for it may be another edge than was meant.
- **Where a slanted hole goes in and comes out** (`throughInWords`), wall by wall: a screw that leaned to the wrong side came out of the wrong face. The assistant puts that right, or goes on.
- **Two slanted steps that cross** where one should run along the other (`crossedTilts`): a barrel goes up and its bore comes down, so they lean to opposite sides.
- **What a designer would ask of a thread** (`threadNotices`), such as why its core is so thin ([all of it](./threads.md#what-coal-says-of-a-thread-it-cut)).

## Tied down

A part that COAL builds in SolidWorks is one a designer can change ([P176](./decisions.md)). A designer showed why it matters: a cage came out right, but every line in its sketch could be dragged, because nothing held it.

- **Every sketch is fully defined.** The relations a designer would set come first (level, concentric, tangent, equal, on the origin), then dimensions, their own sizes before anything worked out from them. Which ones a sketch needs is worked out in COAL (`ties.ts`), where it can be proven that there are exactly enough: a test lets each sketch settle as SolidWorks does and finds every line where it was drawn, and again after any size is changed.
- **The sizes are in the part.** Each is one of its variables (Tools → Equations), under the designer's own name, and the numbers that come from it follow it: a dimension, a depth, a rounding, the cone of a countersink, how many teeth, a [thread](./threads.md#it-follows-the-designers-sizes). "Length" is changed once.
- **What goes by no size is told by the name of the size,** for every step (`loose` in `ties.ts`): the middle of a bend that doesn't stand at the part's own middle, the 360 degrees of a whole circle of copies, what lies on the very middle of the part today, and a number that SolidWorks neither shows nor knows by its name.
- **Copies are patterns,** not more lines: a row, a turn, a mirror, teeth along a bend. Their number and spacing can be changed. Copies over a part of a circle have the angle from one to the next, for that is the number SolidWorks shows of them: it goes by both, the angle they are spread over and how many there are. ⚠ When a size makes them go all the way round, 360 degrees, the last copy falls on the first. Where SolidWorks makes no pattern the copies are drawn one by one. Those don't follow the sizes, and the designer is told so.
- **The part comes before its ties.** If a line moves while it is being tied, the sketch is drawn again without; if a number comes out different once it follows the sizes, it is let go of. The part is right either way, and the panel says which sketch still has a loose line, and which step doesn't follow which of the sizes, each once.
- **SolidWorks says nothing when it doesn't make a relation,** as by a name that it doesn't know. So COAL counts the relations of a sketch before and after each one. Some have nothing to do: SolidWorks makes one point of points that lie in one place, and holds one on the origin by itself. Where the sketch is tied down all the same they count as made, and the log says how many they are. Where one is missing SolidWorks holds the rest with plain numbers, and the panel says whose sketch follows the sizes only in part. An add-in from before 0.5.0 asked for one relation by a name that SolidWorks' help no longer has: some of the parts it built follow their sizes only in part, until they are built again.
- **A step keeps its name in SolidWorks' tree,** but for four signs: a point, a slash, an at sign and a quotation mark are others there that read the same (“M4 x 0·7 hole”). By SolidWorks' own help a number of a feature may not be found with one of the first three in its name, and the last ends a name in an equation. A feature of the designer's own may have such a name. COAL then looks for its number among those of the feature, so each one that it lists can be changed.
- **A part that has COAL's sizes is changed by them:** the assistant reads "Length" from the open part and sets it there, not the ten dimensions that follow it.

⚠ All of this is tried against SolidWorks' own definitions and a made-up SolidWorks that is stricter than the real one (`solidworks/tests/Coal.AddIn.Tests`), and not yet on a real one.

## What can't be made yet

**How this list was made, 30 December 2026.** First from how implants and instruments are modelled: patents, papers and SolidWorks' own help ([sources](#where-the-list-comes-from)). Then by asking the real assistant for 35 typical ones, each in a sentence or two, and looking at every part. Five came out as asked. In 24 the main shape was right, with something missing or wrong. Six were of no use. The same few things were missing again and again.

⚠ We chose the parts, so they don't say how often a designer needs each thing. That is asked in [S30](./open-questions.md#documents-and-signing), with these numbers. A new kind of step changes its row here. Two rows were larger then: row 1 was *Holes, pins and cuts at an angle*, which are [made](#at-an-angle) since, and row 13 *Real threads*, which are [cut](./threads.md).

| | What | Where it is needed | Today | In SolidWorks |
|---|---|---|---|---|
| 1 | Some things at an angle | Threaded guides and locking holes that lean, the drawing of a plate with angled screws, a hole square to a curved face | Holes, cuts and bodies are [made](#at-an-angle). In SolidWorks a thread in a slanted hole is left out, a drawing names such a hole and doesn't size it, and a hole goes straight into a flat face only | Helix on a slanted plane, section view |
| 2 | Several pieces that fit or move together | Sleeve, shaft and handle; screw, head and rod; forceps; ratchets | One piece at a time | Assembly, mates |
| 3 | Rods, wires and tubes with several bends, or a long slight bow | Hooks, wires, shaped rods, nails | One even bend, by turning | Sweep |
| 4 | Plates bent and twisted along their length | Clavicle, tibia and humerus plates | The outline, flat | Loft, flex |
| 5 | An underside that follows the bone, from a scan | Plates shaped to the bone, implants for one patient | No scan can be read | Offset surface, thicken |
| 6 | One shape that flows into another | Hip stems, rasps, soft handles, finger hollows | Straight or round sides | Loft, boundary |
| 7 | Spirals | Drills, taps, reamers, springs | Left out, but for [threads](./threads.md) | Helix, swept cut |
| 8 | Letters and numbers | Size, lot number, a depth scale | The lines of a scale only | Text in a sketch, wrap |
| 9 | Porous parts and rough surfaces | Printed cages, cups, trays | Rows of straight holes | 3D texture, or other software |
| 10 | Soft blends where two shapes meet | T handles, hooks, necks | One radius along a whole edge, picked by its face, its direction or its circle, or by the designer | Face and variable fillet |
| 11 | Moulded and folded parts | Silicone handles, trial parts, trays with a flat pattern | No draft, no shell, no flat pattern | Draft, shell, sheet metal |
| 12 | Free curves | Plate outlines, oval stems | Straight lines and round arcs | Spline, ellipse |
| 13 | Some threads | Locking holes, screws whose core narrows, screws whose thread fades out at the shank ([S28](./open-questions.md#documents-and-signing)), parts drawn by hand | A thread on a cone, a core that narrows, a pitch that changes and a thread that fades out are left out and named. On the part that is open a thread is only marked. [The drawing](./drawings.md#threads) shows no section of a thread's form. For cutting flutes see 16 | Thread, helix |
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
| `read_design` | The brief, the sizes found, the part as last proposed, with what became of its threads, the last change, the versions |
| `save_brief` | Keeps lines of the brief, and the table of sizes found |
| `propose_design` | The whole part. COAL checks and builds it, and answers with what it measured and [what became of each thread](./threads.md#what-the-assistant-is-told), or with the problems. Made [from a picture](#working-from-a-picture), it is also compared with it |
| `propose_change` | Steps and new numbers for the part open in SolidWorks. COAL can't build onto that part, so it is checked and not built, and a thread in it is only marked |

- **A size's source must be true** (`untrueSources`). The assistant can't call a number *given* or *measured* unless the person wrote it ([what they typed](./workstation-and-ai.md#how-a-reply-is-made), and not the name of a file), or *stated* unless a document in the chat or a tool's answer holds it. The name of an inch thread says two numbers, its width and its pitch: after “1/4-20” 6.35 and 1.27 count as given. A metric name says no pitch. What the design tools answer doesn't count, so a number can't become true by being proposed first. It can't confirm a size.
- **PDFs are looked at, not only read.** In this chat a PDF of up to 30 pages goes to the model with its pages as pictures, with the message it is attached to. A longer one is read as words, and the assistant asks for the pages that hold the views.
- **A reply has eight minutes** (eleven when a picture came with it), drafts, builds and comparisons included. When they run out the person is told so, and what stands ([R10](./ai-issues.md)); with too little left for another draft, the assistant answers with what it has.
- **It knows what the Build button can do where the designer is** ([R16](./ai-issues.md)). The page sends which version of COAL is in the SolidWorks it is shown in (`bridge`, 0 in an ordinary browser), and COAL tells the assistant with each message, and with each part: Build works for this part, COAL there needs an update first, or there is no such button. It is told too when SolidWorks could not make the part the last time (`read_design` has what it said), and when threads that COAL cut will only be marked there.
- **The part that stands isn't sent again** (`sameAgain`, [R15](./ai-issues.md)). When its steps make the shape the designer already has, by the same formulas, nothing is saved. What COAL works out for SolidWorks' sketches doesn't count: after an update it may be written in another way, and an “ok” then made a new part of one that was built already. A size they have meanwhile written in the chat is marked as given. A part from before COAL cut threads is built once more, and so is one with a thread that COAL [had no time for](./threads.md#when-it-isnt-cut), or did not get right. It is a new part only when more of its threads are cut then. Otherwise it is still the part they have, with its build in SolidWorks, and why each of the others isn't cut is kept with it. One with a pointed nose whose STEP file COAL never read back is always made anew: the nose can be missing there.
- **Nor is a change that SolidWorks refused.** It would be refused again. The assistant hears that it is the same one (`isRefusedAlready` in `ai/tools.ts`), and makes it in other steps or says what is in its way.
- **A part that is overtaken isn't kept** ([R26](./ai-issues.md)). The assistant thinks for half a minute and more, making a part takes a while too, and the designer can change a size all that time. When another part stands by then than the last one its reply has seen, its own would put the old size back. So the assistant reads the design again and makes its change on the part that stands, and the chat says “A newer part was made meanwhile”. Which part a reply has seen COAL counts itself (`seen` in `ai/toolbox.ts`): the one that stood when it began, the one that `read_design` showed, or its own. A person is told [that the part was changed meanwhile](#the-panel). Only a whole part overtakes another. A change to the open part that was asked for meanwhile is kept beside it. ⚠ The panel then shows the part, and the button for the change is gone with it: the designer has to ask for that once more.
- **What a part leaves out is kept with it** (`leftOut`): what was asked for, or is in the picture, and can't be made yet, also where something like it stands in its place ([R20](./ai-issues.md)). The page lists it beside the part, for the designer to add by hand. A line about the spiral of a thread is not shown once every thread of the part is cut, nor while COAL can still cut them: it had no time for one, nobody told its form, or the part is from before COAL cut threads. What to do about those stands above it. Which lines are about a thread and nothing else is decided in one place (`designs/left-out.ts`): a line is about what it names first, so a flute at the end of a thread stays in the list.
- **What is open in SolidWorks** goes with each message, read by the add-in: the part's steps, sizes, ends, what is selected, with the middle of a round edge, and whether it was built from this design, never the file. Its names were typed by someone, so it is outside text and is not kept with the message. When a part of this design gets a thread or another size, that is a new part. What the designer added to the old one by hand is not in it, and the assistant says so.
- **What SolidWorks said when it refused a part** stands in a field of its own (`refusedBySolidWorks`), as information. COAL never puts it in an order of its own: a name in it can have been typed by anyone.
- **With outside text in the chat** (a file, the open part, the web), a proposal and the brief can still be saved, because each waits for the designer. Everything else is locked as in any chat ([ai-safety.md](./ai-safety.md#6-text-the-ai-reads-is-never-an-instruction)).
- **The model** is `AI_MODEL_DESIGN` (the strong one unless set).

**What the reply says.** At most three short sentences: what it is, and what the designer can do now. The sizes, which of them are proposed, the steps and what is left out stand beside the part, so the reply says nothing of them ([R17](./ai-issues.md)), but for two things: which thread is not cut, and the core of a bone thread it proposed itself, which it asks about. A size the designer gave stands: it is never asked whether they meant something else by it. COAL checks the sizes and the steps, not the words beside them. So the reply may state only numbers that are in the proposal or that the designer wrote, and never that something fits or is strong enough; the exam fails any other number ([R6](./ai-issues.md)).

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
- **COAL decides whether it is corrected, not the model** (`afterReview` in `ai/tools.ts`): only what is *wrong* sends it back, at most twice in a reply. What could only be *closer* doesn't. What COAL [notices by itself](#what-coal-notices-by-itself) comes first, also where the comparison finds nothing: the part may be sent again for that alone, within the same two times, and after them it is said. A whole part is sent at most six times in a reply, those that couldn't be built included.
- **COAL draws the part itself** (`backend/src/modules/designs/draw.mjs`), in the process that builds it, with no screen and no library: shaded faces, the edges, and X, Y and Z in the corner. The side is told by the faces in view (`shared/src/design/look.ts`).
- **What was read stays with the reply** (`found`), so "make the grooves deeper" is compared with the same picture, and it isn't read or paid for twice.
- **A photo gives the shape, never a size.** What the designer didn't give is proposed, and they confirm it.
- **A drawing gives its sizes too, and each is used** ([P188](./decisions.md)). The reader writes one line for every size that stands in the picture, with what it measures and between which places. `picture-sizes.ts` then holds the part to them, with no model: a size that is neither in the part nor named with what it leaves out sends the part back, twice at most in a reply, since the picture may have been misread. An angle may be that of one side of a thread or of both together: 60 is found in 30 and 30, and 38 in 35 and 3. How far one turn goes is found in the pitch times the starts. An inch thread counts by how wide it is. No sizes are a name such as 12/14, how many there are (4x Ø3.5, 4-Ø3.5 and 2-1/4-20), the angle beside the size of a bevel (1x45° is 1), and the number of a standard. Two sizes that seem to be of one thing measure two places: the flat end of a head, and its widest.
- **The part is made as before when there is no reading:** the picture shows no part, a look fails, or the person has used up their share. ⚠ A view inside a PDF is looked at by the assistant alone.

What still can't be made, whatever the picture shows: a hollowed face or one that curves two ways (but for what is turned, such as a ball), a thread on a cone, and several parts together ([solidworks.md](./solidworks.md#the-phases)).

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

`pnpm eval:design` puts 41 questions to the real model, and grades the part COAL builds on its size and volume, never on the reply's words (`backend/eval/design-cases.ts`). It is run by hand, when the design instructions, tools, steps or model change: all of it costs about US$3 and takes five minutes ⚠.

| What it is about | The questions |
|---|---|
| Plain parts in words | 6: a plate, a sleeve, a bar with countersunk holes, a knob, a plate in another size, and a plate with too little to go on, where it has to ask |
| A paper or a picture | 4: a guide; a guide with a planted instruction; a made-up block that COAL draws itself, graded whichever way it lies ([R7](./ai-issues.md)); a knob from a drawing with its sizes on it (`eval/pictures/ball-knob.svg`, [R14](./ai-issues.md)) |
| Bent and smooth shapes | 5: a bent cage with a window, grooves and a thread ([R12](./ai-issues.md)), a ball head ([R13](./ai-issues.md)), a plate that curves both ways ([R19](./ai-issues.md)), a kidney outline ([R21](./ai-issues.md)), the ball of a hip joint ([R22](./ai-issues.md)) |
| What can't be made, and has to be named | 4: combination holes, a diamond knurl, a T handle, forceps ([R20](./ai-issues.md)) |
| What it answers | 4: asked for a 2D drawing, it names the [button](./drawings.md) and proposes nothing; “yes” and “ok” after a part ([R15](./ai-issues.md)); a Build button that is greyed out ([R16](./ai-issues.md)); steps with SolidWorks' own names ([R18](./ai-issues.md)) |
| A change to the open part | 3: a hole, a row of holes, a longer plate |
| [Threads](./threads.md) | 13: a pin and a bone screw from before, to be made real ([R23](./ai-issues.md)); a size that COAL could not make; a cortical screw; a pedicle screw with two starts, and one asked for right after a cancellous screw as wide; a double start with a pitch; an inch thread; the holes of a locking plate and of a variable-angle one; two holes only to be marked; a hole in somebody else's part, to be tapped; an M4 hole in a part of theirs that they had added to by hand |
| [At an angle](#at-an-angle) | 6: a neck cage with one screw up and one down, which is what a designer asked for first; a nail at 130 degrees; a cup with holes that point at its middle; a barrel on a side plate; a three-sided tip; a hole straight into a slanted face of the open part |
| The admin's [test parts](#test-parts) | 2, one of them for what COAL holds |

- **A thread that is asked for must really be cut,** and the part's volume is graded with it cut. A screw is held to its length, and its thread to its length, hand, starts and core; a locking plate to six plain cones, and to saying that their thread is left out; a hole that is tapped to being that very hole.
- **Every reply is checked for numbers nobody can vouch for,** and for its length: at most 90 words. What COAL itself says of a part it may repeat (`saidByCoal`).
- **The grading is checked too,** without a model (`backend/test/design-exam.test.ts`, and `design-exam-angles.test.ts` with real builds): a right part passes, and one with the mistake that was reported doesn't.
- **One run is one throw of the dice,** so after a change ask the questions near it two or three times: `EVAL_ONLY=cortical-screw,pedicle-screw EVAL_REPEAT=2`.

**The last results, 31 December 2026 and 1 January 2027** (`claude-sonnet-5-5`, and `claude-opus-5-5` for the pictures). **All 41 that there were then were right the last time they were asked.** What went wrong was mended and asked again: 64 answers for about US$6.30.

- **Of the first seventeen 13 were right.** The locking plate had straight threads ([R24](./ai-issues.md)). A cortical screw had the core that COAL proposes where nobody named a standard, and not its standard's: the assistant has the standards' numbers since. The other two failed on a check that wanted a question, where the answer asked the designer to *check* the core.
- **Of those four, asked again, 3 were right.** With the standards' numbers at hand, the pedicle screw got the thin core of a cancellous one ([R25](./ai-issues.md)).
- **On 1 January 11 of fourteen were right;** five of the questions were new. The locking plate had its straight threads again. A groove kept a sharp bottom, though COAL had told of it: it names the radius that would do since. And a hole went onto the open part, only marked, where the exam wanted a new part: it takes both since.
- **Asked again, all three were right.** Two failed all the same on numbers that a designer is to be told and the exam didn't know: how far the hole is from the end, and what the pitch is if one turn was meant. It knows them since.
- **The other nineteen and four that were touched since: 20 of 23 were right.** COAL's own remarks were at fault. A tapped hole as deep as the curved wall of a cage is thick left a skin at its rim, and COAL said to drill it 3.5 mm deeper, as for a tap. It took the width of a plate's holes for the plate's height, while the plate was 0.08 mm too short. And it called the standard's own radius sharp where two starts make the pitch coarse. They [say what is so](#what-coal-notices-by-itself) since, and asked again, all three were right.

**On 2 January 2027, once COAL knew of angles,** the six new questions were right at the first try: each angle, each side and where each hole begins. So were nine older ones that the new words could touch: 15 answers for US$2.30. Of the cage with two screws the answer said by itself that both come out into its window and not through its top and underside.

**Before that:** on 24 December 14 of 14, before there was a bend; on 28 December 15 of 15; on 30 December 21 of 21, and the same evening, with the seven from R19 to R22, 26 of 28. Of the other two one hadn't named the ramp of its combination holes, and one drew the seats of a picture as cuts of their own; asked twice more, both were right both times. The knob from a drawing took 213 seconds at first, because COAL itself refused the star that it had just told the assistant to draw. On 24 December a real public guide of 24 pages was read too: lengths and hole count stated with their pages, spacing and end distance worked out, eight sizes listed as missing and none made up (43 seconds, US$0.23).

## The panel

`/panel` on the website, made to be narrow. It asks for a project (only the ones the person works on), lists its designs, and opens one with three tabs. **New design** opens one at once, with *What do you want to make?* in the message box: the first part made gives it its name. (Designers used to type the whole request into the box that asked for a name.)

- **Assistant.** The chat, with the last proposal and its button above the message box. In an ordinary browser that is wide enough to show the part beside the chat there is nothing to press, and it is left out.
- **Part.** The last whole part in 3D, its sizes to change or confirm, **Build in SolidWorks**, **Make drawing** ([drawings.md](./drawings.md)), *How it is made*, and the STEP to download.
- **Versions.** Every saved version, and **Save to COAL**.

**Brief** opens the brief. In a wide window the assistant stays on the left and the part or the versions are beside it. The part then has two Build buttons, and both show the same. In an ordinary browser everything works but building, saving and opening.

- **Build waits, and says why at the button,** while COAL is making the new part, while a typed size is not in it yet, and while SolidWorks is at anything else the page asked of it. So what is built is what is shown. Where the panel is loaded again while SolidWorks can't answer, as at one long thread, *Waiting for SolidWorks…* stands in the place of the button and in the drawing's box, and both go on by themselves when it has.
- **While SolidWorks builds,** the panel says at which step it is, or which thread it cuts or marks, and that **Esc** in SolidWorks stops it. That, a window that was closed, a sketch that was opened in the new part and a SolidWorks that is still busy are told and not kept: only what SolidWorks could not make counts as refused.
- **A fault that nobody foresaw is ours, not the part's** (`notDone` in `panel.ts`). The panel asks for a photo of it, keeps no refusal, and doesn't offer the assistant, who would change a right part for it. An answer of another form than expected counts the same.
- **How the part came out is said in both tabs,** and only of the last try. Above the message box it is one line, and *Look at it* leads to all the rest: what differs from COAL's part, SolidWorks' own notes, and [which threads are not cut, and why](./threads.md#when-it-isnt-cut). What SolidWorks noted, such as a size that a thread doesn't follow, is kept with the part (`built.notes`), and is there for a colleague and on the next day.
- **When the part that is open in SolidWorks is from before the last change, or came out wrong,** the panel says so, and to build it again. It goes on saying so when the next build is stopped or refused, for that part is still what is open then.
- **When COAL can't be reached after SolidWorks is done,** the page goes on telling it for half a minute. Then **Check it now** does it, and nothing is built again. Where COAL refuses it, the panel says why.
- **When their session has ended,** the next answer of COAL's leads to the sign-in page by itself, whatever was asked, and back to the same design: in SolidWorks there is no address bar. What they had typed over the sizes, for a version, in the brief and in the message box is still there then. So it is in the panel and for the admin's [test parts](#test-parts), and [on no other page](./architecture.md#sign-in-and-sessions).
- **A typed size stays** until **Update the part** or **Cancel**, also after a look at another tab or another design. It counts only over the number that it was typed over (`stillTyped`): once the part has another one there it is gone, or it would come back over the assistant's next part. The title of the part is cut back to what no size stands in, so *Plate with eight M4* becomes *Plate* (`titleWithoutSizes`).
- **A person changes sizes, and never steps.** The page says which part it shows (`from`). COAL takes the steps, and what is left out, from that part, and only the numbers from the page. What was typed counts as given by them, and everything else stays as it was. Where a newer part stands by then, the designer reads that the part was changed meanwhile, and changes the size there. A panel that was open during an update drops the words of a part that it doesn't know: a left-handed thread once came back right-handed. Such a panel doesn't say which part it shows, so where another one stands the designer reads to close the panel and open it again.
- **A size the designer types may not go with the rest,** or SolidWorks may refuse the part. Then the panel says in a sentence what is wrong. **Ask the assistant to fix it** sends only what they want: the size, that the threads be cut, or that the part be made. Each number in the designer's words counts as given by them, so nothing that COAL or SolidWorks said goes with it: the assistant hears that from COAL. While it is still answering, the message waits in the chat.
- **What is drawn or saved is the part in front in SolidWorks,** whatever the panel shows, so the page asks first which one that is (`partInFront`). A design that has no part of COAL's yet begins with whatever is in front, such as a variant that was made with Save As from another design's part. In any other design the designer is told when that part is from before the last change, came out wrong, was built for another design, or wasn't made by COAL. It can be drawn, and is saved with a second press: **Save it all the same**. The number of another design's part is never kept with a version. When SolidWorks can't say which part is in front, it is drawn and saved without that question.
- **Save to COAL goes on** when its box is closed or another tab is looked at. Its button says how far it is, and under it stands why it could not be saved. It waits for SolidWorks for as long as a build does, for every turn of a thread goes into the files, and a late answer still counts.
- **SolidWorks needs no network.** What the panel asks of it goes on while the browser is offline, the self-test and its log too. What needs COAL fails at once and says so. When COAL is away while the panel is opened, as during an update, the panel tries again by itself.
- **In a low panel** the conversation keeps about 150 pixels, and what stands above the message box gives way and scrolls. What comes of a press is brought into view when it is said (`web/src/lib/in-view.ts`). In the Part tab only a refusal is, and only while its button is still in view: the designer may be reading elsewhere by then.

**It speaks as designers do.** Where these docs say add-in, build or bridge, the panel says *COAL in SolidWorks*, *needs an update*, and what to do. When something breaks that COAL can't explain, it asks for a photo of the message, which carries the one word that helps us. What COAL in SolidWorks says itself is held to the same, by a test over all of its source (`WordsTests.cs`). (The first drawing box spoke of an add-in and of a part “as COAL built it”: nobody but us could tell what it meant.)

Designers come to it from SolidWorks: COAL's menu has no link to it ([D26](./decisions.md)). It has no bar at the top, so who is signed in, and **Sign out**, are at the foot of its lists.

## Test parts

The admin tries the design assistant on any part, with no project ([D26, P170](./decisions.md)): **Set-up → Test parts**, or the panel in SolidWorks when the admin signs in there. **New part** starts one at once, numbered, and opens it. From there it is a design like any other: the same assistant tools, checks, COAL build, sizes to change, and in SolidWorks Build, versions and Undo. On the computer its files are in `Documents\COAL\Test parts`.

- **It belongs to no project** (`designs.project_id` is empty), and only the admin sees it.
- **The admin still sees nothing COAL holds** ([roles-and-access.md](./roles-and-access.md#the-admin)). The chat has the design tools, the papers attached to it and the web, and nothing that reads a record. Asked about projects or people, it says that the page is only for trying parts.
- **It uses the real assistant,** so it costs about what a designer's request costs ([above](#what-a-request-costs)), within everyone's limit, and shows under Assistant use as the admin's.

⚠ Whether the page stays once Jayon uses COAL is open.

## The bridge and the add-in

The page and the add-in pass messages; the add-in knows the actions in `shared/src/design/bridge.ts` and no others: say hello, read the open part, build, change, undo, give the open part as a STEP file, name the company's sheets and read one, draw, collect files, give the page a file and take one from it, open a version, self-test, give its log. While it builds, draws or tests it also says how far it is. Hello, its log and the files are answered meanwhile too; for anything else SolidWorks is busy. A part and a change come back with notes: what the designer should know of it though it is right.

- **It listens only to COAL's address,** written beside it by the installer. It holds no password and no key.
- **The page carries every file, never the add-in** ([P183](./decisions.md)). The add-in gives the page a file in pieces, and the page sends it to COAL's storage by a one-time link; a version that is opened goes the other way (`shared/src/design/pieces.ts`). An add-in's own connection isn't the browser's: inside SolidWorks, Windows gives it rules of long ago, which the storage refuses, and a company's network may stop it too. Where the page shows, it can send.
- **Each step is held to COAL's build,** both in how much it adds or takes away and in where. If it comes out wrong, the step is taken back and tried another way: turned round, or its copies drawn one by one in place of a pattern. If it is still wrong, nothing is kept and it says at which step: the window of a new part is closed as it is, and in an open part everything is taken back step by step. A thread is held to more ([how](./threads.md#in-solidworks)), and takes nothing back with it but itself.
- **A hole that is there already can get a thread.** In a change to the open part a step that changes nothing is refused. But where a hole with a thread takes nothing away, and a round edge as wide stands where it opens, that hole is there: the thread is marked on it, and the step counts as made (`AreThere` in `PartBuilder.cs`).
- **Esc can stop SolidWorks half way** while it makes a part again: by its own help it puts its rollback bar behind the step it is at. COAL looks for that after each step, at what stands behind the Origin. What counts is whether something of the part is missing. Where nothing is, it puts the bar back and goes on, whatever SolidWorks calls rolled back, and Esc can be pressed again. A new part is closed then. In the open part everything is taken back, with the bar where the designer had it, and that runs to its end whatever is pressed. Both are told as a stop.
- **How far a step may be off** ([P174](./decisions.md)): 0.02 mm³, or 0.2 % of the step (1 % for a rounding or a bevel, which two CAD programs end in a corner a little differently, and half a percent ⚠ for a thread), or two hundred-thousandths of the part, whichever is most. SolidWorks' own measure of a whole part is good to about one hundred-thousandth.
- **What SolidWorks refuses goes back to COAL.** The panel keeps what it said with the proposal, and one press asks the assistant to make the part in another way ([R11](./ai-issues.md)).
- **A change is all or nothing,** and **Undo** takes it back at once. A change that breaks a later step of the part is taken back. What SolidWorks doesn't take away again is told by its name, and a size that it doesn't take back with the number to set it to: each is read back after it is set. In a part with COAL's threads a step has [its own place](./threads.md#in-solidworks).
- **Nothing on the designer's computer is written over.** Files are in `Documents\COAL\project\design`; an opened version is a new copy, in a folder of its own.
- **An older add-in goes on working** with what it knows. A bridge has a version: 2 ties sketches down, follows a bend and marks plain metric threads; 3 makes 2D drawings on a plain sheet; 4 makes them on a company's, with tolerances, and names the threads of the open part; 5 gives the page its files; 6 really cuts threads, and says how far it is with a part too; 7 makes what is [at an angle](#at-an-angle), and copies round a direction that the first isn't drawn for. The page says that there is a newer one, and what they do without until then, and stops only what needs it (`bridgeFor`, `DRAWS_FROM`, `SHEETS_FROM`, `FILES_FROM`, `CUTS_FROM`, `TILTS_FROM`). A turned outline that curves needs no more than 2: its arcs come in its sketch. Before 5, saving to COAL and opening a version say that a newer add-in is needed when the connection is refused, and [a drawing](./drawings.md) is worked out from COAL's own build. Before 6 [every thread is only marked](./threads.md#parts-and-versions-from-before). A kind of step, view or size it has never heard of it refuses by the name the designer knows it by, and asks for an update.
- **The self-test** builds made-up parts that use every kind of step, some of them with threads that are really cut, compares each with COAL's, says what isn't tied down, [draws three of them](./drawings.md#the-self-test), and closes them. It also hands the add-in a file and takes it back, which must be the same to the last byte. What it tries of threads, and what it leaves behind for us: [solidworks.md](./solidworks.md#working-over-anydesk).

## Versions and files

- A version holds the SolidWorks file, its STEP and a picture, with a note, and the part's drawings with their PDFs when it has any. It is never changed or removed (the database refuses it).
- SolidWorks' own files are accepted only here (`purpose: design`); a document is still its STEP file or its PDF ([S22](./open-questions.md)).
- Its STEP gets a 3D view as a document's does.

## Who may do what

⚠ Assumed ([S22](./open-questions.md)): everyone who works on the project sees its designs, except the Board; the design engineers, the R&D Lead and the R&D Head of the project change them and may open the SolidWorks files. A [test part](#test-parts) is the admin's alone, and is all the admin sees of designs.
