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
| **Fixed by** | Asked what already exists, it prepares the research card in the same reply and may also make a lookup or two; asked for the web by name, it uses the web and only offers the card ([P129](./decisions.md)) |
| **Guarded by** | `plain-words-research` |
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
