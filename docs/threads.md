# Threads

**Read this when** you work on a thread: how one is told, cut and checked, in COAL's own build or in SolidWorks, when it is only marked, and what the designer and the assistant are told of it.
**Related:** [designs.md](./designs.md) for designs, COAL's own build, the panel and the bridge, [drawings.md § Threads](./drawings.md#threads) for a thread on a 2D drawing, [solidworks/README.md](../solidworks/README.md) for the add-in's code.

Threads are really cut, in COAL's own build and in SolidWorks ([P189](./decisions.md)): machine threads by their name, metric or inch, and any other by a form of its own, such as a bone screw's. ⚠ **None has been cut in a real SolidWorks yet.** There it is tried against SolidWorks' own definitions and a made-up SolidWorks that is stricter than the real one. The [self-test](./solidworks.md#working-over-anydesk) is what proves it.

---

## In short

```mermaid
flowchart LR
  S["Every step is made,<br/>each thread only a mark"] --> P["The marked part:<br/>it stands, whatever<br/>comes next"]
  G["The groove is<br/>worked out once"] --> C
  P --> C["COAL cuts the threads,<br/>and proves each cut"]
  C --> W["SolidWorks makes the steps,<br/>then cuts the same groove,<br/>held to COAL's numbers"]
  C -->|"can't be cut"| M["It stays a mark, and<br/>the designer reads why"]
  W -->|"can't be cut"| M
```

All the steps are made first, with each thread only a mark in them. Then the threads are cut on the finished part, one after the other, in COAL and in SolidWorks alike. So

- **no part is refused because a thread can't be cut:** the marked part stands, whatever comes next;
- **no rounding, bevel or hole is made where a groove is already.** COAL's library can't round an edge that a groove has cut into;
- **no thread is mirrored.** The mirror image of a thread is left-handed, so a mirrored hole gets a thread of its own;
- **each step is held to the numbers it always had.**

## How a thread is told

On a shaft it is a step of its own, in a hole it belongs to the hole. The words for it are in `steps.ts`, the rules in `thread-told.ts`, and what the standards say (widths, pitches, drills, the bone threads of ISO 5835 and ISO 9268) in `thread-standards.ts`, all in `shared/src/design/`.

- **A machine thread needs only its width and its pitch:** M4 is 4 and 0.7, 1/4-20 is 6.35 and 1.27. Its form is the standard's. COAL knows the metric ones up to 64 wide, and those in inches, coarse and fine, up to an inch.
- **Any other has a `form` too:** a bone thread, a trapezoid, a square or a sawtooth one. It is the ridge as a cut through the axis shows it: the **core** (how wide the shaft is at the bottom of the groove), the **crest** (the flat top of the ridge), how far its **slanted** and its **steep** side lean, and the radius at the foot of each. In a hole the core is the width of the hole itself.
- **Each kind has a core of its own:** a square thread its width less its pitch, a trapezoid one that less twice the clearance of its standard (`trapezoidCore`). Tr 8 x 1.5 has 6.2, and the hole of its nut 6.5. The assistant is told both: with the core of a bone screw the nut would not go on.
- **Which way the steep side looks is told by a direction of the part** (`steepFaces`), and not by the end where the thread starts. Told by that end, a screw told from its head came out turned round, and no check could see it.
- **Its length counts from the end of the shaft,** a point or a bevel there included; in a hole from the mouth, or from the bottom of a counterbore. `skip` leaves a stretch plain before it, counted from where the shaft gets as wide as the thread, never from the head or a thinner shank.
- **`at` says which shaft,** where several are as wide. Left out, it is the one that reaches furthest that way, with its bevel or point and without. Where those are two, COAL asks which.
- **What flutes or flats leave of a shaft is still a shaft,** such as the lands of a tap, while some of its wall stands on every side of its line. The rounded corner of a plate is none, however sharp.
- **The pitch goes from one ridge to the next.** With two `starts` one turn takes it on by twice that. `left` is left-handed.
- **A hole may be told from its floor.** Its thread goes in from where the hole opens all the same, and counts from there. The groove is turned round with it, so the steep side looks where it was told (`otherWayRound`; `fromFloor` in `facts.threads`).
- **What makes no thread is sent back,** with numbers that would (`threadFault` in `thread-form.ts`). A pitch too coarse for a machine thread needs a form. One that doesn't fit the part is sent back too, once that is made: longer than its shaft, starting at the head, meeting another on the same shaft, or on one of two shafts that could be meant. Too long by less than a tenth of a pitch, it just goes to the end of its shaft.
- **A thread has one name everywhere** (`machineThread` in `thread-standards.ts`). One that is told goes by just its own numbers: 16.4 x 1 is no M16. One that is only measured on a part goes by [the nearest there is](./drawings.md#threads).
- **The assistant's own words for a thread are put right,** such as *length* for how deep one goes in a hole. Any other is [sent back by its name](./designs.md#sizes-and-steps), as in every step.

## In which order they are cut

COAL decides it (`findThreads` in `threads.mjs`), and SolidWorks is told the same order.

- **A hole goes with its rows and its mirror images:** all of its threads are cut, or none. Shafts come before holes, and the fewest turns first.
- **Of threads on shafts round one line the widest comes first.** SolidWorks puts back [the neck behind it](#in-solidworks), and would fill a thread that is on that neck already.
- **A thread in a hole through a threaded shaft comes right after that shaft's.** COAL cuts the two anew as one body, in less than half the time.
- **A hole told to the middle of the part and mirrored** gets one thread from end to end.

## One groove, made twice

The groove is worked out once, as lines and arcs in a plane through the axis (`grooveOf` in `thread-form.ts`). With it comes how far it reaches to either side, how far before a wall it stops, and how far it winds on past an open end (`reach`, `clear`, `runsOn`). COAL winds it round the thread's line (`groove.mjs`), and SolidWorks draws the same one and sweeps it. So both take away the same, and SolidWorks can be held to what COAL measured. Both begin on the same side of the line, or the middles of what they take would not agree: a thread along X or Y is drawn on `XY`, one along Z on `XZ`.

How the groove ends is read off the finished part (`thread-places.mjs`), by what comes next there:

| An end is | When | Then the groove |
|---|---|---|
| **Free** | What follows only draws back until nothing is in its way: a bevel, a point, a ball, a countersink | Runs out into the air |
| **Flush** | What follows on a shaft is a plain round neck, thinner than the thread and thicker than its core: the shank of a partly threaded bone screw | Is cut off square where the neck begins |
| **Shut** | Anything else: a head, the bottom of a hole, a thread that is told to stop before the end | Stops inside, with its furthest edge at the told place, or a tenth of a pitch before a wall |

- **Beyond a free or a flush end the groove winds on** by half its width and a twentieth of a pitch.
- **The turn at an end can stay solid though nothing wider stands there:** the shaft goes on about as wide as the core, with a rounded or a sloping corner, with a flute or a hole in it, or for too short a stretch. COAL says so, with the width or the length that would do (`say`). Where the shaft gets no thinner, as at the rounding under a head, there is nothing to say.
- **Before something askew,** such as the curved plate under a post, the groove stops before the nearest place of it, up to a pitch sooner.
- **Two threads on two widths of one line** each go up to the step.
- **A row of holes gets one groove, long enough for all of them,** also where the part gets thicker along the row. Where one of them ends in another way, each becomes a thread of its own, with a name of its own.

## How a cut proves itself

The library can cut a thread wrongly and say nothing. So COAL works out beforehand what each cut should take, without asking the cut: along lines beside the thread's own, all round it, it reads off the part's surface where there is material, and adds up what of that lies in the groove (`shouldTake` in `threads.mjs`).

- **A cut counts only when it took just that,** to 0.2 %, or 0.002 mm³ where that is more, and left the part sound and in as many pieces as before. Where it took something else the sum is made once more, from the part as it is now and along three times as many lines. If the two still disagree, the same groove is cut again with its faces parted elsewhere, four more times at most, once of them with a finer measure of what is one place (0.00001 mm). Then the thread stays a mark.
- **A cut that took just that and still leaves the part in pieces** is no fault of the library: the thread itself parts it, as it does the fingers of an anchor whose bore gets wider than the core. It stays a mark after that one try, and the designer reads that it would break through the wall. What comes loose and is less than 0.002 mm³ is a crumb: it is left away, and the thread counts.
- **Each ring has 359 lines, a prime number,** and they stand a little further round than those of the ring before (`AROUND` in `surface.mjs`). Slots and flutes stand evenly round a shaft: along 360 lines each of them would be counted wrong in the same way, and a right cut was once thrown away for that.
- **Only what is near a thread is looked at closely.** Where a large ball, cup or barrel comes near its line, a piece is cut out of the part round that line first, and held to the surface the part is shown by (`pieceRound` in `thread-places.mjs`). That takes a second or two, in place of 7 to 20.
- **A part can be right, and broken only in its STEP file.** So where a corner is less sure than 0.00002 mm after a cut, the file is written and read back before that cut counts.
- **The finished part must be shown whole,** and its STEP file be right, [as any part's](./designs.md#coals-own-build). One whose surface isn't whole is looked at more finely, then as it comes back from its STEP file, and only then shown with all its threads marked.
- **What a thread took is measured by the library's own sum,** from the faces that went and the ones that came. `facts.volumes` stays that of the steps with their threads marked, `facts.threads` says what became of each thread, and `facts.volumeMm3` is of the finished part.
- **The marked part's STEP file is kept beside the finished one,** for its [2D drawing](./drawings.md#threads).

## When it isn't cut

The part stands, and a mark takes the thread's place, as on a drawing: its name, its width and its length. The panel says why under **Build**, once for each reason (`thread-lines.ts`, with its words in `panel.threads`). A row of four that isn't cut is four threads. Where only some of a row are at fault, it says which, by their place.

| Why it isn't cut | What the designer reads |
|---|---|
| They asked for a mark (`onlyMark`) | That it is as they asked; or, where [no mark can stand](#neither-cut-nor-marked), to ask the assistant to cut it |
| It would come out through a wall, into a bore or beside the part, or come too near another thread: in the next hole, in one that passes it, or inside its own shaft | To make the wall thicker or the thread smaller; how far apart two holes have to be |
| Something is in the way, where it starts or further on; or the hole's wall is gone | Where it stands, and to make room or end the thread before it |
| A bevel misses the depth of the thread by a hair, or a ring groove or the mouth of its hole is about as wide as its core. On faces like that SolidWorks hung in somebody else's project | How deep or how wide to make it |
| The part has more thread than COAL cuts ([the limits](#what-threads-cost)) | To cut it themselves in SolidWorks, if they need it real |
| COAL's own cut was not right | That the rest of the part is right, and to tell us |
| COAL had no time left for it | That, with a button: **Cut the threads**. If that cuts no more: to try later, or to cut it in SolidWorks |
| Nobody told its form: the part is from before COAL cut threads, or a person changed a size of such a one | To ask the assistant to cut it, with a button that does |
| It is added to the part that is open | That COAL cuts threads only when it makes the whole part, and to cut it themselves if they need it real |
| The part is from before COAL cut threads | The same button: **Cut the threads**, for those whose form is known |
| COAL in SolidWorks is from before 0.5.0 | That it needs an update. COAL's STEP file has the real thread |
| It was from before 0.5.0 when it built the part, and is newer now | To build the part again: it can be cut now. In an ordinary browser nobody knows which COAL is there by now: that with its update it can |
| SolidWorks could not cut it | To build the part again, and to tell us if it stays so. Where no mark can stand either, a note from SolidWorks says what to add by hand |
| SolidWorks stopped answering once while it cut one like it | To cut it there themselves if they need it. A note says that COAL doesn't try it there again, and to tell us. Nobody says to build the part again, for that can't help (`built.untried`) |
| It stands at an angle to the part: in a [slanted hole](./designs.md#at-an-angle), or in one square to a bend, which is a thread of its own because the part is another at each copy | That COAL can't cut such a thread in SolidWorks, and to cut it there themselves if they need it. COAL's own build and its STEP file have it. SolidWorks isn't asked for it: there is no plane to draw its groove on |

**A slot, a flute or a hole beside the groove** that is open to the surface is no broken wall, and the wall there isn't called thin, as long as it is no wider behind the groove than at its mouth. Under the lips of a T-slot or a dovetail a wall is broken, and so it is where a bore breaks into what slots leave of a shaft. A hole that is partly outside its plate has no lip there, and its thread is cut.

**What COAL had no time for, or did not get right, is tried again** when the same part is sent once more. The part is a new one only when more of its threads are cut then, so no try takes a cut thread away. Otherwise it stays the part they have, with its build in SolidWorks, and says why each of the others isn't cut, as the last try found it.

### Neither cut nor marked

A mark hangs on a round edge, and a thread that starts on a round side has none: a hole tapped into the side of a rod. Where such a thread isn't cut it is *neither cut nor marked*, and the panel, the steps in words and the assistant say so. In SolidWorks, which can also refuse a mark, the designer is told to add it by hand, by its name and length. The part remembers it for its [drawing](./drawings.md#threads), with the round edge that it would start at: the other end of the same shaft can have a thread of the same name.

## What COAL says of a thread it cut

What a designer would ask of it stands beside [what COAL notices](./designs.md#what-coal-notices-by-itself) of any part (`threadNotices` in `noticed.ts`). It could be made as it was told, so it is said and not refused. ⚠ What counts as thin or as deep enough is taken from the standards, or assumed.

- **Of a bone thread:** a thin core, a sharp bottom with the radius that would be better and whether there is room for it, a thin crest, and a steep side that faces the tip, where it can be told which end that is. Nothing of this is said of a shallow thread, or of one that leans back to lock.
- **Of a machine thread in a hole:** a floor that no tap gets so near to, and a hole too wide for its thread. A hole that only just doesn't go through, such as one as deep as a curved wall is thick in its middle, is told as that, with how much is left at its end (`skin` in `facts.threads`).
- **How sharp a bottom is hangs on how deep it is:** it is held to a strong bolt's thread of that depth, and not to one of that pitch. Two starts side by side have a coarse pitch and a shallow groove.
- **Of any:** hardly any wall behind the groove, a radius made smaller to fit, a pitch that looks like what one turn takes, and a turn that stays solid.

## What threads cost

Measured on 31 December 2026 on the computer COAL is made on: a whole build with its picture, with the threads only marked and with them cut.

| | Turns | Time | Memory | STEP file | 3D view |
|---|---|---|---|---|---|
| A bone screw | 20 | 0.8 → 5.2 s | 400 → 600 MB | 0.01 → 2.3 MB | 0.03 → 1.4 MB |
| A plate with a row of twelve M4 | 137 | 1.6 → 27 s | 500 → 1000 MB | 0.09 → 13 MB | 0.1 → 3.6 MB |
| A cage with teeth and one M4 | 7 | 5.0 → 9.5 s | 550 → 600 MB | 1.0 → 2.0 MB | 0.4 → 0.5 MB |
| A sleeve, M5 outside and M4 inside | 32 | 1.1 → 9.6 s | 450 → 650 MB | 0.01 → 2.9 MB | 0.02 → 0.8 MB |
| A block with two M4 that cross | 46 | 1.0 → 35 s | 450 → 800 MB | 0.04 → 7.1 MB | 0.03 → 1.0 MB |

⚠ What the server takes for the same isn't known yet. So there are limits, all of them assumed ⚠:

- **At most 150 turns in one part** (`MOST_TURNS`), those of each start counted, and 1000 mirrored holes: a mirror of mirrors doubles them.
- **45 seconds for the threads of a part,** on top of the time for its steps (`builder.ts`). None is begun later than that. After 90 the part stands as COAL gave it last: with its threads marked, or, where some cross, with those that were cut before one that runs into another. That cut takes longest.
- **Where each is on the part is looked up before that,** in what is left of the time for the steps and at least 10 seconds: numbers that don't fit send the part back. Holes that no turns are left for aren't looked at closely.
- **Heavy work runs alone:** a part told with more than 40 turns takes both places of the builder, and so does reading a STEP file of more than 3 MB.
- **The next turn is of whoever had none for longest,** so a dozen parts of one person don't keep everybody else's waiting. When it is heavy work's turn, all others wait with it.
- **The website waits five minutes for an answer** (`proxyTimeout` in `web/next.config.ts`), because a build may have to wait for another one first. ⚠ A heavy one that waits behind another heavy one can take longer than that.

## In SolidWorks

The page sends every thread of the part beside its steps, also the ones COAL only marks (`threadsForSolidWorks` in `thread-cuts.ts`). The add-in makes the steps, and then the threads (`ThreadCutter.cs`). It has no list of ways and no names of its own: COAL tells it all.

- **It is told** the groove as a sketch, [tied down](./designs.md#tied-down) as any other; the circle its helix winds on, and its line; where it begins, and how far it goes in one turn and in all; how it ends; how much it takes in COAL's build, and where; and the mark for where it can't be cut.
- **It is asked in more than one way** (`THREAD_WAYS`), one after the other, until one comes out right: along a helix by the older call or by the newer one, with a minimum twist, along a straight line that twists, or as a body that is then taken away. Which of them a SolidWorks takes only that SolidWorks can tell. The page sends the list, so another order needs no new add-in.
- **Each way is held to COAL's build,** and to the part as it was right before: how much it takes (to half a percent ⚠) and where; its hand, its pitch and its ends (to 0.02 mm), read off its own faces; no more pieces or faults than before, and nothing newly marked as broken. When anything is wrong it is taken away whole, and what the designer made in between stays. A Combine doesn't say which faces it made, and SolidWorks may name none of a sweep either: then only those count that lie where the groove is. Whether a thread counts as cut hangs on its edges, so each is asked in more than one way: the edge itself, the curve it lies on, and two places of it close together. A place beyond its ends doesn't count. A face or an edge that can't be read is passed over and counted in the log, and of the first one in each way the log has all that SolidWorks answered. Where SolidWorks can't look for faults, the way doesn't count.
- **Several starts are one thing,** right together or taken away together: the first groove, turned round its own line. Copies are a pattern.
- **At a flush end the groove winds on over the neck,** and one pull puts back what it took there: a ring as wide as the neck, which begins a little inside the groove's bottom, so that the bore of a hollow screw stays open. It goes only as far as the part is as wide there, also when a size makes that shorter: to the end of the shank or the bevel on it, or to where a later step turns it down, cuts it off, bores it wider or goes across it. Where SolidWorks pulls the wrong way, it is made the other way round.
- **Nobody waits longer than it is worth.** The way that was right last goes first. Where none was right, a thread with the same numbers is marked at once. After three minutes of threads in one part ⚠ the rest are marked. The panel gives up after ten minutes without a word, also for a change to the open part, for Undo and for Save to COAL: each has all its threads to make or to write (three minutes with a COAL in SolidWorks that cuts none). What SolidWorks answers after that still counts, and the part is still compared with COAL's.
- **A sweep can hang SolidWorks for good.** So the thread, by its numbers, and the way are written on the disk before it is tried. One that never came back isn't tried again there in any way, until one of its sizes changes or COAL no longer sends that way. A way that hung on two different threads is left out for all. The designer reads that in a note, once for all threads that are alike, and the answer to the build names each of them (`untried`). While COAL builds, some of the person's own options in SolidWorks are other ones, such as the box for the number of a new dimension. They are on the disk too, and given back when SolidWorks is started again after it had to be ended; one that the person has changed since stays as it is.
- **COAL compares like with like:** its own part with only those threads cut that SolidWorks cut (`partWith` in `compare.ts`), and half a percent of them on top of the [usual margin](./designs.md#sizes-and-steps).
- **What is added to the part later goes at its end,** as in any part. Only a rounding or a bevel goes in front of the threads, for behind them the edges a groove touches are in pieces; and only where it works on the same edges there (`GoTo` in `SolidWorksCad.Threads.cs`).

### It follows the designer's sizes

A thread moves with the sizes in [Equations](./designs.md#tied-down), its angles too, as COAL would make it anew (`thread-formulas.ts`). It goes along with what it ends in or crosses: the end of its shaft, windows, slots, bends, bores and turned bodies, mirrored and repeated ones too (`step-places.ts`). That goes for a ball, a barrel or a dome that a hole is drilled into as well, and for a point or a bevel whose very end is bored away. One corner of the groove is measured from the middle of the part, and all others from the groove itself. Then the thread is looked at once more, and lets go of the sizes if it came out wrong by them.

**The root radii are as they are told,** and each gives way by its share where other sizes leave too little room for them. With the angles in it that fits one equation only as `log(1 + exp( ))` (`above` in `sums.ts`). ⚠ SolidWorks' help has both functions, but no real SolidWorks has worked one out for us yet: [the self-test](./solidworks.md#working-over-anydesk) tries it, on a bone screw with a finer pitch. Where the radii give way the sketch there keeps a flat of 0.02 mm between them, and COAL's own build lets them meet, which is about a third of a percent of the groove. So a standard's screw that is made into another by its sizes has the root of that one, to 0.01 mm, but for the two named below.

**What it doesn't follow is told by the name of the size,** in one sentence for each thread, because COAL has no formula for it or SolidWorks doesn't take one:

- the sizes of an arc or a slope that no equation holds, where a thread ends on it. One that runs out over it into the air keeps its distance from the end of the part, and that is told only when a tenth more or less of a size would have it end with a step. One whose depth counts from there is told only when that moves it by more than a tenth of a pitch;
- the depth of a hole that opens into something made earlier;
- the number of copies, where each is a thread of its own, and a number of starts that is 1;
- a shaft and a thread that are as wide by two sizes, and a neck right behind the thread that is only just thinner than its core;
- the root radii of a groove whose two roundings meet today, as those of HA 1.5 and HA 2.0 do: with more room there would have to be a flat between them, and its sketch has none;
- a place that lies on the very middle of the part today. ⚠ What SolidWorks makes of one that a size moves across the middle isn't known; the self-test tries it;
- whatever would need an equation of more than 250 characters ⚠.

## Parts and versions from before

- **A part from before COAL cut threads** has the same steps, and only marks. It is built once more when the assistant sends it again, or by **Cut the threads** ([R23](./ai-issues.md)), and is a new part when at least one of its threads is cut then. Where none can be, it stays as it is, with its build in SolidWorks, and COAL keeps with it why. A bone screw from then first gets a pitch and a form of its own, for its mark has those of a machine thread. On its drawing such a coarse thread has no core: nobody told it.
- **A person who changes a size of such a part** is never sent back for its thread: they have no box for it. Where nobody told its form it stays a mark, and the assistant is asked for it. Where it is told too loosely to be cut, such as on either of two posts as wide, or longer than its shaft, the part is made with all of its threads marked, as before, and still counts as one from before. Only **Cut the threads** is refused then, and says why.
- **An add-in from before 0.5.0** gets the steps as it knows them (`stepsForSolidWorks`), marks every thread, and is held to COAL's part with all of them marked. It builds only parts with plain metric threads. Any other it would mark as another thread, so there the panel says that it needs an update (`bridgeFor`).
- **Every build keeps which COAL in SolidWorks made it** (`built.bridge`). One that nobody kept counts as from before 0.5.0, and isn't said to have failed at threads it never tried.

## What the assistant is told

- **What became of each,** with every part it sends or looks at (`ai/threads.ts`): cut, only marked, or neither, in COAL and in SolidWorks, with why and what helps. It has to say which one is not cut, and may not call that one real. Why one that COAL cut is not cut in SolidWorks is one rule for the page and for the assistant (`notThere` in `thread-lines.ts`). That COAL there needs an update to cut them is said only where COAL itself cut one.
- **What COAL only doubts it asks about once in a reply, and then takes** (`AskedOnce` in `ai/tools.ts`): a thin core, a mark that nobody asked for, and a straight thread where a locking screw may go. Only the designer knows whether they want it so, and no list has all their words and languages. The assistant hears when that is right, and then sends the part again as it is. The next message begins anew, but what stands in the part they have by then isn't asked about again.
- **A thin core of its own.** The core decides how strong a screw is, and no rule finds it. It is the designer's, or that of the standard they named, by its letters or its kind: a cortical screw is HA, a cancellous one HB. The assistant has the standards' numbers from COAL (`boneThreadsInWords`), for what it remembers of them isn't to be relied on. Otherwise it proposes one that is never thin (`proposedCore`), makes the part with it at once, and asks them to check it in one sentence, once. One of its own that is less than two thirds of the width is the doubt (`thinCores` in `open-part.ts`): asked for a pedicle screw, it once took the core of a cancellous one as wide, which is not half of it ([R25](./ai-issues.md)). The page says beside the size what hangs on it.
- **Whose core it is.** A standard counts as named by the last line that says which screw they want, and only where no other kind is named with it: of “change cancellous to pedicle screw” COAL can't tell which is meant, so it asks. The core of the screw they have is known, on a thread as wide and as coarse, until they want another: one of another kind, such as a pedicle or a lag screw, or *another*, *a new one*, *now a …*, *one more*. The word *screw* alone says nothing, for designers write “make screw 70 long” of the one they have. What counts is all they wrote since the assistant made its last part, for it can have asked them something in between. That they checked a core holds for that screw and no further: the core of the next one is unchecked, in the panel too. ⚠ The kinds are a list of English names (`KINDS_OF_SCREWS`): one that isn't in it counts as the screw they have.
- **A mark that nobody asked for** is no way out of a question about the form. COAL looks for the wish in what the designer wrote (`unaskedMarks`): “the thread is cosmetic” is one, asking why it is only a mark isn't. Nor is leaving the thread out a way: a line of `leftOut` that says nothing but a thread COAL can cut is sent back, to be made (`designs/left-out.ts`).
- **A straight thread where a locking screw may go** (`straightInLocking` in `open-part.ts`: `locking_thread`). It looks right, and no locking screw holds in it: such a hole gets the plain cone, and the thread stands with what is left out. Sent again, the thread is cut. Only where they asked for an ordinary thread in a hole for a locking screw does the answer say that none holds in it: the thread in the top of a nail is right. Once it stands in the part they have, nobody asks about it again. But where they speak of locking only now it is asked about once: a plate with threaded holes can turn out to be a locking one. Plates called angle-stable, fixed-angle or variable-angle count as locking.
- **A hole that is called a locking one never gets a straight thread,** however often the assistant sends it (`locking_hole`). Asked about it only once, the real assistant kept the straight threads of a locking plate ([R24](./ai-issues.md)). A thread that the designer asked for by its name, such as M5, or as an ordinary one, is theirs all the same, and so is a hole named by another use, such as one for an inserter. What else a thread can't be stands in [the list of what can't be made yet](./designs.md#what-cant-be-made-yet).
- **The bevel in front of a thread is a little deeper than the thread:** 0.7 of the pitch for a machine thread, and a tenth of a pitch deeper for any other. One that misses the depth of the thread by a hair [keeps it from being cut](#when-it-isnt-cut).
- **In a change to the open part** a thread is told by its width, pitch, length, starts and hand alone: it is only marked there. A form is sent back by its name, for it was dropped without a word once, and the core that the designer gave with it. A hole that is there already gets its thread by that same hole once more, as wide and as deep as it is and at its place: SolidWorks then [marks the thread on it](./designs.md#the-bridge-and-the-add-in).
- **From a picture,** the reader says of each thread where it winds, how coarse it is, which side is steep and whether two ridges run side by side. The reviewer is told which of ours aren't cut, because our drawing doesn't show those. What COAL noticed of a thread comes before what the comparison says, for no picture shows it.
