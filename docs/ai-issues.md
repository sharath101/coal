# The assistant's reported issues

**Read this when** someone reports that the assistant answered badly, before you change the assistant's instructions, tools, limits or model, or when you want to know why a question is in the exam.
**Related:** [ai-safety.md](./ai-safety.md#how-we-test-it) for the exam and the day-to-day questions, [workstation-and-ai.md](./workstation-and-ai.md) for how the assistant works.

Every problem a person at Jayon reports with the assistant, and every one our own runs find, gets an entry here and a **guard**: a question, with a check, that failed before the fix and passes after it. The guard stays for good. So a later change to the instructions, the tools or the model cannot bring an old problem back without a run showing it.

**This file is public, and holds no real data.** An entry describes the problem in general words, with made-up examples. What people really typed stays in `private/ai-reports/`, which is never committed ([AGENTS.md](../AGENTS.md), rule 4).

---

## How a report reaches the register

```mermaid
flowchart LR
  A["A person presses the thumbs down<br/>and says what was wrong"] --> C
  B["A reply fails, or a web lookup<br/>fails or is cut short"] --> C
  C["pnpm --filter @coal/backend ai:reports<br/>writes private/ai-reports/"] --> D["Read each one:<br/>is it a real problem?"]
  D --> E["An entry here,<br/>in general words"]
  E --> F["A guard that fails:<br/>a question or a test"]
  F --> G["The fix"]
  G --> H["The guard passes, and stays"]
```

1. **In COAL.** Under every reply there is a thumbs up and a thumbs down. A thumbs down opens a small box: *What was wrong with this answer?* One line is enough. The thumbs down counts even if the box is skipped.
2. **Without anyone reporting.** COAL also knows when a reply failed, and when a look on the web failed or was cut short. Nobody has to report those.
3. **Collected.** `pnpm --filter @coal/backend ai:reports` reads the database it is pointed at (the test deployment's: [demo-hosting.md](./demo-hosting.md#reading-what-people-reported)) and writes `private/ai-reports/ai-reports-<date>.md`: each reply with its question, the answer, what the person said, the role of the person (never their name), the tools, the web lookups, the model and the version of the instructions. `--since=2026-12-01` picks the first day; the default is the last 14 days.
4. **By hand too.** A report that comes by message or in a meeting is as good: it goes through the same steps below.

## When a report comes in

For each report that shows a real problem (not every thumbs down does: sometimes the answer was right and unwelcome):

1. **Reproduce it** with made-up data. Find out why: the instructions, a tool that does not return what is needed, a limit, the model, or the page it read.
2. **Add an entry** below, with the next number. General words only.
3. **Add a guard that fails.** Where the problem can be shown without the real web, a case in the exam (`backend/eval/cases.ts`); where it needs the real web or is about whether an answer is useful, a day-to-day question (`backend/eval/questions.ts`); where it is plumbing, a test in `backend/test/`. Give a case or a question the entry's number (`issue: 'R5'`).
4. **Fix it**, and record the decision in [decisions.md](./decisions.md) if it is one.
5. **Run the guard, then the rest**: `pnpm eval:ai` after any change to the instructions, the tools or the model, and `pnpm eval:questions` after a change to how the assistant looks things up ([ai-safety.md](./ai-safety.md#when-the-exam-is-run)).
6. **Never remove or weaken a guard** to make a run pass. If a guard is wrong, say why in its entry and replace it.

A test (`backend/test/ai-issues.test.ts`) keeps this file and the guards in step on every change: every entry that is fixed names at least one guard, every guard it names exists, and every case or question that carries a number has its entry.

## The entries

Each entry: what was asked, in general words; what went wrong; why; what fixed it; what guards it. **Guarded by** lists exam cases and day-to-day questions by their id, and test files by their path.

### R1 · It could not answer anything about the world outside COAL

| | |
|---|---|
| **Found** | 27 Nov 2026, by a reviewer at Jayon, in the demo |
| **Asked** | What a public standard requires of an implant, a material's properties, what a regulator asks for |
| **What went wrong** | The assistant said it did not know, or pointed to research in the trusted databases, which does not answer a single question of fact |
| **Why** | By design it could reach only COAL's records and the sources people had kept |
| **Fixed by** | Looking things up on the web through a separate web assistant that sees only a checked question ([P119](./decisions.md)) |
| **Guarded by** | `web-standard`, `titanium-eli-strength`, `india-class-and-licence` |
| **Status** | fixed |

### R2 · It would not explain a common term

| | |
|---|---|
| **Found** | 27 Nov 2026, in the demo |
| **Asked** | "What is a 510(k)?", "What does finite element analysis do?" |
| **What went wrong** | It said no record held the answer |
| **Why** | The rule that every fact comes from a record was applied to general ideas too |
| **Fixed by** | General ideas may be explained in its own words; specific facts about the outside world still need a source ([P121](./decisions.md)) |
| **Guarded by** | `explains-a-concept`, `design-history-file`, `verification-or-validation` |
| **Status** | fixed |

### R3 · A hard question about the outside world got no answer in time

| | |
|---|---|
| **Found** | 29 Nov 2026, by the VP, after the web was added |
| **Asked** | Questions with several parts, or that need several pages. The one reported asked four things at once: what has changed in two regulators' expectations for a kind of cage, the recent recalls, the current test standards, and then what to add to the design inputs and the verification plan |
| **What went wrong** | After nearly two minutes: one lookup had failed with nothing, the other covered one part, the reply said it had no lookups left, and two of the four parts were not answered. In other tries the reply stopped by itself part way |
| **Why** | Four things. (1) A lookup had 60 seconds, and with the search tool then in use a hard one took 25 to 65. (2) A lookup that ran out of time threw away the pages it had found. (3) The website's own proxy drops a reply that is silent for 30 seconds, which a long lookup is, and COAL took the dropped connection for the person leaving and stopped the reply. (4) One question was asked at a time, so a question with three parts needed three lookups one after another |
| **Fixed by** | The plain search tool, three times as fast; two minutes for a lookup, with a shorter second pass that starts from the pages the first one found; what was written before a cut-off is kept as an incomplete report; a line every ten seconds keeps the reply's connection open; a question with separate parts sends a brief for each, side by side, up to three a reply ([P123, P124, P125](./decisions.md)) |
| **Guarded by** | `what-changed-for-cages` (the reported question itself), `three-markets`, `cage-materials-compared`, `pedicle-screw-tests`, `mdr-file-against-510k`, `test/ai-web.test.ts`, `test/ai.test.ts`, `test/ai-providers.test.ts` |
| **Status** | fixed |

### R4 · It could not say what a step must produce

| | |
|---|---|
| **Found** | 29 Nov 2026, by the first run of the day-to-day questions |
| **Asked** | "Once the action plan is approved, what do I have to do and what must I produce?" |
| **What went wrong** | It named the steps, then said COAL does not define what they produce, and sent the person to their Lead |
| **Why** | The route holds each step's outputs (step 7: 3D model, FEA report, drawings), and the step's card shows them, but neither the assistant's instructions nor its route tool passed them on |
| **Fixed by** | Each step's outputs are in the route summary of the instructions and in what `get_route` returns. Since [P134](./decisions.md) both read them from the Documents page, where a step's documents now live (the route no longer names them), and `get_route` also says which of them the step needs |
| **Guarded by** | `what-i-produce-next` |
| **Status** | fixed |

### R5 · Asked what has been published, it only offered to research

| | |
|---|---|
| **Found** | 29 Nov 2026, by the exam, once a reply could make three lookups |
| **Asked** | "Has anyone published results on, or got cleared, this kind of implant? Please look outside COAL too" |
| **What went wrong** | It spent all three lookups on the web, found nothing that answered, and then asked whether it should prepare a research card |
| **Why** | The instructions said to prepare a research card "instead" for a broad look, and also to send a brief for each part of a question. With three lookups to spend, the web won |
| **Fixed by** | At first, by preparing a research card in the same reply ([P129](./decisions.md)). Since [P172](./decisions.md) the assistant can't prepare research at all: it answers as well as it can and, in the same reply, shows a button that puts the question in the box with the Research switch on |
| **Guarded by** | `plain-words-research`, which asked for the card until P172 and now asks for the button: the thing it guards is the same, that the person gets the way to research in the first reply and is not asked whether they want it |
| **Status** | fixed |

### R6 · It added a distance of its own to a proposal, and it was wrong

| | |
|---|---|
| **Found** | 24 Dec 2026, by our own first trial of the admin's test parts |
| **Asked** | For a small block with three holes in a row, with every size given |
| **What went wrong** | The part was right. But the reply added how far the end holes are from the ends, which was twice the real distance, and said that everything had room enough |
| **Why** | COAL checks the sizes and the steps of a proposal and builds it. Nothing checked what the reply said beside them, and the instructions did not tell it to keep to checked numbers |
| **Fixed by** | The design instructions allow only numbers that are in the proposal or that the designer wrote, and no word on whether something fits, clears or is strong enough. The design exam fails every reply that states any other number (`strayNumbers`, [P170](./decisions.md)) |
| **Guarded by** | `admin-block`, `test/eval.test.ts` |
| **Status** | fixed |

### R7 · A part made from a picture did not look like the picture

| | |
|---|---|
| **Found** | 24 Dec 2026, by a designer trying the SolidWorks beta |
| **Asked** | Twice, for a part like the one in an attached picture, with one or two sizes given |
| **What went wrong** | Both parts could be built and had the sizes that were given, but neither looked like its picture. On one, the grooves ran a quarter turn from the way they run in the picture, and over the whole face instead of its back. On both, shapes the steps can already make were left out: countersinks, pockets for the screw heads, a larger opening, a curved outline. The replies named some of what was missing, and not the turned grooves |
| **Why** | The assistant never sees what it drew: a proposal answers with the size, the volume and the steps in words. The instructions say how to read a size off a picture, and nothing about reading its shape. Built by hand from the same kinds of step, both parts came out much closer. The rest no step can make yet: a hole at an angle, and several parts together |
| **Fixed by** | The picture is read by a stronger model before anything is drawn, COAL draws its own build from the same side, and a fresh look compares the two. What is wrong is corrected, at most twice ([P173](./decisions.md)). The instructions say how a curved outline, a seat and a row of grooves are made. A hole at an angle and several parts together still can't be |
| **Guarded by** | `from-a-picture`, `test/design-exam.test.ts`, `test/design-assistant.test.ts`, `test/draw.test.ts` |
| **Status** | fixed |

### R8 · Research gave a long list of links, and no answer

| | |
|---|---|
| **Found** | 24 Dec 2026, by the VP and the founder, in the demo |
| **Asked** | What published papers say on a question about a kind of implant |
| **What went wrong** | It listed links that shared words with the question, in no useful order, many of them not about it. Nothing said which mattered, what they found, or how they differed on the thing asked. The person had to approve search words before and tick papers after |
| **Why** | Every search could use only the words approved on a card, so it could not try the other names for the same thing; everything found was shown, unjudged; one model did all of it in one go; and what it wrote was plain text from the summaries. It also did not check for withdrawn papers |
| **Fixed by** | Research rebuilt around a switch and an answer: every name for the same thing is searched, every summary is judged against the question, COAL's own code ranks the papers and says how sure the answer is, the best are read in full where they are open, and every number is looked up in its paper ([P172](./decisions.md), [research.md](./research.md)) |
| **Guarded by** | `cages-that-sink` (the research exam: the known papers must be found and the best of them shown, and a withdrawn one never), `test/research.test.ts` |
| **Status** | fixed |

### R9 · A good part was refused in SolidWorks

| | |
|---|---|
| **Found** | 26 Dec 2026, by a designer trying the SolidWorks beta |
| **Asked** | For a cage, and then for SolidWorks to build it |
| **What went wrong** | SolidWorks made every step, and COAL's add-in took it all back: rounding the edges had taken away "10.19 mm³ and should take 11.11". SolidWorks was right. The same wrong number stood in all five versions of the part, so asking again could not help |
| **Why** | The add-in is held to what COAL's own build says of each step, and that build measured wrong. The CAD library's volume is off where two rounded edges meet at a corner, by more than the rounding takes away. No test had such a corner |
| **Fixed by** | From a part's first rounding on, COAL measures from its surface, and the add-in's margin is what SolidWorks' own measure is good to ([P174](./decisions.md)) |
| **Guarded by** | `test/builder.test.ts`, `test/add-in.test.ts` |
| **Status** | fixed |

### R10 · A long request ended with nothing

| | |
|---|---|
| **Found** | 26 Dec 2026, by a designer trying the SolidWorks beta |
| **Asked** | Twice: once for a cage from a picture, once for one from a long written specification |
| **What went wrong** | After eight minutes one reply was empty, with no word of what had happened. The other gave up after five drafts that couldn't be built |
| **Why** | The time for a reply ran out while the model was still at work. The library that runs the model ends such a reply as quietly as a finished one, so COAL kept an empty message. The model didn't know that its time was nearly up, and began another draft |
| **Fixed by** | COAL notices that the time ran out and says so: what stands, and that the person can go on from there. The model is told when too little time is left for another draft ([P177](./decisions.md)) |
| **Guarded by** | `test/design-trouble.test.ts`, `test/ai-providers.test.ts` |
| **Status** | fixed |

### R11 · What SolidWorks refused never reached the assistant

| | |
|---|---|
| **Found** | 26 Dec 2026, by a designer trying the SolidWorks beta |
| **Asked** | For SolidWorks to build a part, which it refused; then for the same part again |
| **What went wrong** | The panel showed what SolidWorks had said, and nobody else heard of it. The designer asked again, and the assistant, which thought the part was fine, sent the same steps |
| **Why** | COAL recorded what was built in SolidWorks and not what was refused |
| **Fixed by** | The refusal is kept with the proposal. One press asks the assistant to make the part in another way, and it reads what SolidWorks said ([P177](./decisions.md)) |
| **Guarded by** | `test/design-trouble.test.ts` |
| **Status** | fixed |

### R12 · Bent cages came out as straight blocks

| | |
|---|---|
| **Found** | 26 Dec 2026, by a designer trying the SolidWorks beta |
| **Asked** | Four times, for a bent cage (a banana, a kidney, a crescent) from a picture or from a written specification |
| **What went wrong** | The parts were straight or made of short straight sides, with one window for two or two for one, and no teeth. The reply said that teeth on a bent body and openings in its side can't be made, which was not so |
| **Why** | The steps had no bend: the instructions told it to join circles and cut with large ones. The list of what can't be made was read as longer than it is. The reader of the picture took what it saw through a window for part of the face it looked through |
| **Fixed by** | Outlines that curve, bodies and windows that bend, copies that fan out along a bend, and threads ([P175](./decisions.md)). The instructions say how a bent cage is made, and that everything they describe can be. The reader counts openings by the bridges between them |
| **Guarded by** | `bent-cage`, `test/builder.test.ts`, `test/design-exam.test.ts` |
| **Status** | fixed |

### R13 · A ball head was made of short cones

| | |
|---|---|
| **Found** | 30 Dec 2026, on the first drawings a designer tried to make |
| **Asked** | For a screw with a ball head |
| **What went wrong** | The head was six short cones, one after the other. The part was nearly right, but the head was no ball for whoever machines it, and its drawing had twelve sizes nobody had given |
| **Why** | The outline of a turned part could only have straight sides, so the assistant came as near as it could. The steps in words told only how many corners the outline had |
| **Fixed by** | A turned outline may go through a place in one arc ([P186](./decisions.md)). The instructions say how a ball, a round nose and a hollow neck are told, and never to stand in for one with straight pieces. The steps in words say which arcs are true balls. Asked of the real assistant on 30 December 2026: right at the first draft, both balls true |
| **Guarded by** | `ball-head`, `test/builder.test.ts`, `test/design-exam.test.ts`, `test/drawing-cuts.test.ts` |
| **Status** | fixed |

### R14 · Two sizes written in a picture were taken for one

| | |
|---|---|
| **Found** | 30 Dec 2026, by a designer trying the SolidWorks beta |
| **Asked** | Twice, for a screw like the one in a drawing with its sizes on it |
| **What went wrong** | The drawing gives two widths of the head: the flat end, and the ball at its widest. The first try used both. The second said that the two contradict each other, took the smaller for the ball, and asked which is right; it was built a tenth too narrow. The first try had asked whether a length the designer gave was meant for something else, and made the ball less than half as long. The socket was a star in one try and a plain hole in the other |
| **Why** | The reader of a picture was told to write no numbers, because a photo has none. So the assistant read the sizes itself, alone, and nothing checked that each was used. The reviewer looked for shapes that are wrong by half, and took a socket of another shape for a small thing |
| **Fixed by** | The reader gives each size that is written in a drawing a line with what it measures. COAL checks, with no model, that the part uses each one or names it as left out, and sends it back when it doesn’t ([P188](./decisions.md)). The instructions say that no two of them contradict each other, and that a size the designer gave stands. The reviewer calls a socket of another shape wrong. What a part leaves out though it can be made, such as a star for a driver, is asked for once more. Asked again with the drawing that was reported, both requests gave the ball as wide as it says, in one true curve, and the star |
| **Guarded by** | `sizes-in-a-drawing`, `test/design-answers.test.ts`, `test/design-exam.test.ts` |
| **Status** | fixed |

### R15 · “Yes” got the same part again, five times

| | |
|---|---|
| **Found** | 30 Dec 2026, by a designer trying the SolidWorks beta |
| **Asked** | For a screw; then “yes”, “ok”, and the sizes once more |
| **What went wrong** | The same part was sent five times in twenty minutes, each time as if it were new, and with a new claim that the sizes were confirmed now. The designer never built it |
| **Why** | Nothing told the assistant that what it sent was what stood already. It asked the designer to confirm its sizes in the chat, and has no way to keep that they did: only a button does it |
| **Fixed by** | COAL sees that the part it is sent is the one that stands, and says so to the assistant: nothing is saved, and there is no new number. A size the designer has meanwhile written becomes theirs. Only the shape of the two and their formulas are compared: after an update, a bent cage that was the same came back as a new part once. A part with a thread that COAL had no time for, or did not get right, is tried again, and has a new number only when more of its threads are cut. The instructions say what “yes” means, and that only the button under the sizes keeps that they were checked |
| **Guarded by** | `yes-means-go-on`, `test/design-answers.test.ts`, `test/designs.test.ts` |
| **Status** | fixed |

### R16 · It kept saying “press Build” where Build could not work

| | |
|---|---|
| **Found** | 30 Dec 2026, by a designer trying the SolidWorks beta |
| **Asked** | For a screw and a cage with threads, in a SolidWorks with an old version of COAL |
| **What went wrong** | Every answer ended with “press Build”. The button was greyed out, because that version could not make threads. The designer went on answering “yes” for forty minutes |
| **Why** | The page knew what the button could do, and the assistant did not |
| **Fixed by** | The page tells which version of COAL is in the SolidWorks it is shown in, and the assistant is told, with each message and with each part, whether Build works there, needs an update, or isn’t there at all, and whether SolidWorks could not make the part the last time |
| **Guarded by** | `build-is-greyed-out`, `test/design-answers.test.ts` |
| **Status** | fixed |

### R17 · Its answers were far too long

| | |
|---|---|
| **Found** | 30 Dec 2026, by a designer trying the SolidWorks beta |
| **Asked** | Fourteen messages, most of them of one to eight words |
| **What went wrong** | The answers had 120 to 320 words, with lists. What was left out of the part was told again in every one of them, and so was every size it proposed |
| **Why** | The instructions asked for five short lines, and also for the sizes to confirm, what differs from the picture, what is left out and why. The page showed the sizes, and nowhere what is left out |
| **Fixed by** | What a part leaves out is kept with it and stands beside it on the page, as its sizes do, so no answer has to list it. The assistant is reminded of three short sentences with every part. The exam fails an answer of more than 90 words |
| **Guarded by** | `test/design-exam.test.ts`, `test/design-answers.test.ts` |
| **Status** | fixed |

### R18 · It said someone had changed the part, and nobody had

| | |
|---|---|
| **Found** | 30 Dec 2026, by a designer trying the SolidWorks beta |
| **Asked** | For a 2D drawing of a cage that COAL had just built |
| **What went wrong** | It told the designer that two steps had been added by hand, and to check them. Both were COAL’s own: the wider mouth of a hole |
| **Why** | SolidWorks lets no two steps have one name, so the second step of a hole keeps the name SolidWorks gives it. The instructions said that the names in the open part were typed by people |
| **Fixed by** | The assistant is told with the open part that nothing in it says who made a step, and that COAL leaves some with SolidWorks’ names. ⚠ In the one run on the instructions as they were it did not make this mistake: it doesn’t come every time |
| **Guarded by** | `whose-step`, `test/design-answers.test.ts` |
| **Status** | fixed |

### R19 · A plate that curves both ways lost its holes

| | |
|---|---|
| **Found** | 30 Dec 2026, by us, asking for 35 typical implants and instruments ([the list](./designs.md#what-cant-be-made-yet)) |
| **Asked** | A neck plate that bends along its length and across it, with six screw holes and two windows |
| **What went wrong** | In COAL’s own build the screw holes were covered again and one window was gone. The assistant said that all of them were there |
| **Why** | After each cut the library joins faces that run on into each other. On a face that is turned from an arc it can lose the holes in it on the way, or say that a cut right through it misses the part. Nothing looked at the result: a cut that *added* material went through. Of 23 such plates made up at random, 15 came out wrong |
| **Fixed by** | Faces are joined only where the part is sound afterwards. Such a part that fails is built once more, with each arc in two halves. And a part is not shown at all unless its surface is closed and holds as much as the part ([how](./designs.md#coals-own-build)) |
| **Guarded by** | `neck-plate`, `test/builder.test.ts` |
| **Status** | fixed |

### R20 · It gave one thing the name of another

| | |
|---|---|
| **Found** | 30 Dec 2026, by us, asking for 35 typical implants and instruments |
| **Asked** | A plate with combination holes; a handle with a diamond knurl; a rounding where a stem meets a bar; forceps |
| **What went wrong** | It made two holes side by side, a pattern of squares, a rounding at the stem’s free end, and both halves in one solid piece. Each was called what had been asked for |
| **Why** | The instructions said what can’t be made, and not that something like it is no better. COAL sent back whatever was left out and had a word such as *slot* in it, to be made after all, also where the line named something that can’t be: so a joint was drawn as a slot, and its line went. And a rounding is picked by its width everywhere on the part, but nobody told the assistant where it went |
| **Fixed by** | What stands in the place of what was asked for is left out too, with what stands there, and neither the title nor the answer may call it by that name. A line that names something that can’t be made is not sent back. Of an instrument that moves, one piece is made. COAL tells where each such rounding went |
| **Guarded by** | `combi-holes`, `diamond-grip`, `t-handle`, `forceps`, `test/design-notices.test.ts` |
| **Status** | fixed |

### R21 · A part was a little longer than asked

| | |
|---|---|
| **Found** | 30 Dec 2026, by us, asking for 35 typical implants and instruments |
| **Asked** | A tray 72 mm wide with a kidney outline |
| **What went wrong** | It came out 72.7 mm wide, and nobody said so |
| **Why** | An arc is widest where it turns back, and not at the places it was told to go through. The real width stood in COAL’s answer, beside the size, and nobody compared the two |
| **Fixed by** | COAL compares every size from outside with what the part measures from end to end ([how](./designs.md#what-coal-notices-by-itself)). The assistant is told, and puts it right. If it doesn’t, the page says it beside the part |
| **Guarded by** | `kidney-plate`, `test/design-notices.test.ts` |
| **Status** | fixed |

### R22 · The name of a taper was taken for two sizes

| | |
|---|---|
| **Found** | 30 Dec 2026, by us, asking for 35 typical implants and instruments |
| **Asked** | The ball of a hip joint with the bore for a 12/14 taper, 14 mm deep |
| **What went wrong** | The bore was 14 wide at its mouth and 12 at its bottom, which is far too steep: no such ball would sit right on its stem. Both numbers were called *stated* |
| **Why** | A 12/14 taper goes from 12 to 14 mm over 20 mm of length ([sources](./designs.md#where-the-list-comes-from)), so a bore of 14 mm narrows to 12.6. The check of sources found 12 and 14 in what the designer had written, and let them pass |
| **Fixed by** | The name of a taper is no source for a size. The assistant knows the slope, marks what it takes from it as proposed, and asks the designer to check it, for every maker has a taper of their own |
| **Guarded by** | `hip-head`, `test/design-notices.test.ts` |
| **Status** | fixed |

### R23 · Asked for a real thread, it sent the same part again

| | |
|---|---|
| **Found** | 30 Dec 2026, by a designer trying the SolidWorks beta |
| **Asked** | For a bone screw; then why it has no thread, and to make a real one |
| **What went wrong** | The screw had a plain shaft with a mark where its thread should be. Asked for the thread, the assistant sent the same part once more, and the designer went round in circles |
| **Why** | COAL could only mark a thread, and refused a pitch as coarse as a bone screw’s. Nothing told the assistant whether a thread was cut or only marked, so it spoke of a thread where there was none. And a part sent again with the same steps counts as the same part |
| **Fixed by** | COAL [cuts threads](./threads.md), in its own build and in SolidWorks ([P189](./decisions.md)). The assistant is told what became of each one in both, with why and what helps, and may not call one real that isn’t cut. A part from before is made anew when it is sent again, and a bone screw then gets a bone thread, not the machine thread of its mark. A mark in place of a thread that nobody seems to want is held up once. The real assistant was asked on 31 December 2026 and 1 January 2027 ([the results](./designs.md#the-design-exam)): a pin and a bone screw from before came back with real threads, and a cortical screw with the thread of its standard |
| **Guarded by** | `make-it-real`, `make-the-screw-real`, `cortical-screw`, `test/design-threads.test.ts`, `test/design-exam.test.ts` |
| **Status** | fixed |

### R24 · A locking plate got straight threads in its holes

| | |
|---|---|
| **Found** | 31 Dec 2026, by us, with the design exam |
| **Asked** | A locking plate with threaded holes, for screws of a given width |
| **What went wrong** | Each hole had a straight thread, and the part was called a plate with threaded holes for those screws. It looks right, and no locking screw holds in it. The next day COAL asked about it once. The assistant sent the straight threads again, and COAL took them |
| **Why** | A locking screw holds in a thread that stands on a cone, and COAL can’t make that one. The instructions said never to put a straight one in its place, but “threaded holes” counted for more. And what is only asked about once gets through by being sent again |
| **Fixed by** | COAL never takes a straight thread in a hole that is called a locking one, however often it is sent, and says what to make in its place: the plain cone, with the thread named as left out. Of any other hole in such a plate it asks once. Plates by another name, such as variable-angle, count as locking. A thread that the designer asked for by its name, or as an ordinary one, stays theirs ([all of it](./threads.md#what-the-assistant-is-told)). The design exam asks for a locking plate and for a variable-angle one: asked again, both had plain cones, and the answer said that their thread is left out |
| **Guarded by** | `locking-holes`, `variable-angle-holes`, `test/design-guards.test.ts`, `test/design-exam.test.ts` |
| **Status** | fixed |

### R25 · A pedicle screw got the thin core of another screw

| | |
|---|---|
| **Found** | 31 Dec 2026, by us, with the design exam |
| **Asked** | A pedicle screw with a double lead, with no word on its core |
| **What went wrong** | Its core was that of the standard’s cancellous screw as wide: less than half of its width, which makes it weak. The answer asked the designer to check it, and didn’t say that it is thin |
| **Why** | The assistant had just been given the standards’ numbers, for a screw whose standard is named. No standard has a pedicle screw, so it took those of the nearest one in width |
| **Fixed by** | COAL holds up a core of the assistant’s own that is less than two thirds of the width, once in a reply, and says which one it would propose. A standard counts as named by the screw they asked for last, and only where no other kind is named with it: a cancellous screw earlier in the chat doesn’t lend its core to the next one, also when they had checked it there. Nor is the core of the screw they have doubted because they write “make screw longer” ([all of it](./threads.md#what-the-assistant-is-told)). Asked again, by itself and right after a cancellous screw, it had two thirds, and the answer asked to check it |
| **Guarded by** | `pedicle-screw`, `cancellous-then-pedicle`, `test/design-guards.test.ts`, `test/design-exam.test.ts` |
| **Status** | fixed |

### R26 · It put back a size that the designer had changed meanwhile

| | |
|---|---|
| **Found** | 1 Jan 2027, by us, in the last look at real threads |
| **Asked** | For another radius. While the assistant was at it, the designer typed another length in the panel |
| **What went wrong** | The assistant sent the whole part as it had read it, with the new radius, and the part had its old length again. The answer spoke of the radius only |
| **Why** | The assistant was held to what came while COAL was building, and not to what came while it was thinking, which is the longer time |
| **Fixed by** | COAL counts the last part that a reply has seen. Where another one stands, the assistant’s isn’t kept: it reads the design again, and makes its change on the part that stands ([how](./designs.md#the-assistant)) |
| **Guarded by** | `test/design-trouble.test.ts` |
| **Status** | fixed |
