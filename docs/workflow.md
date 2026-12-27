# Workflow: Jayon's R&D route

**Read this when** you work on the process engine, steps, tasks, gates, rework, or anything that depends on who does or signs a step.
**Source:** Jayon's workflow page, revision 2 with the COAL meeting points, 16 November 2026. A copy is in [source/jayon-rnd-workflow-rev2.html](./source/jayon-rnd-workflow-rev2.html). Where this doc and the page differ, the page wins; fix this doc.
**Related:** [roles-and-access.md](./roles-and-access.md) for the roles, [documents-page.md](./documents-page.md) for each step's documents and who prepares, reviews and signs them, [documents-and-signing.md](./documents-and-signing.md) for signatures, [architecture.md](./architecture.md#the-process-engine) for the engine.

⚠ marks an assumption we use until Jayon answers. Each links to [open-questions.md](./open-questions.md).

---

## The route in brief

A product goes from the VP's idea (step **0**) to launch (step **25**) through **28 steps** in **6 stages**:

- **Numbering.** Steps 1 to 25 keep Jayon's own numbers. The COAL meeting added 2a and split step 24 into 24a and 24b, so there is no step 24. **Step 0**, the idea, is the start: it comes before Jayon's numbered steps and is done at Go. Its key is `C` in the route file, the API and the database, and people see it as 0 ([P118](./decisions.md)).
- **Checkpoints.** Four steps (4, 12, 18 and 23) are go or no-go points. Nothing after a checkpoint starts until it is signed.
- **Sign-offs.** 26 steps have a sign-off: the R&D Head signs 10, the R&D Lead 7, the VP 7 and the Board 2. Steps 0 and 24a have none. The VP signs step 2a from route version 3 ([P132](./decisions.md)); a project started on version 2 keeps 2a without a sign-off.
- **Parallel steps.** Some steps start together (1, 2 and 2a; 6 to 9; 10 and 11; 14 and 15).

**The route is data, not code, and the admin changes it on the route page** ([route-page.md](./route-page.md), [P159](./decisions.md)). It is stored as versioned definitions, and a version never changes; a change reaches a project under way only in the stages it has not started ([P166](./decisions.md)). **This doc describes version 4, the route COAL started with** (`shared/src/process/rnd-route.v4.yaml`): Jayon's workflow page as built. Once the admin has changed the route, the route in use is what the route page shows, and this doc is no longer a list of it: it stays the record of where the route started, and of the rules that the page does not change (the prerequisites, the decisions and paths, corrective actions, hold and drop).

**The route in use since 28 December 2026 is Jayon's newer flow**, on the test deployment and locally: [D27](./decisions.md#founders-decisions) says what differs from the steps below, and the route page shows it in full. Where a doc names a step by its number (the Board signs at 4 and 23, for example), it means the starting route.

- **Version 4** is version 3 without what a step produces. The route says the steps, who does and signs each, and what each waits for. A step's documents, and who prepares, reviews and signs them, are set on the Documents page and nowhere else ([P134](./decisions.md), [documents-page.md](./documents-page.md)). Nothing reads what versions 2 and 3 say a step produces any more, so a project on an older version shows the same documents.
- **Version 3** differs from version 2 only in step 2a, which the VP signs, and step 22, which waits for that sign-off ([P132](./decisions.md)). (Version 2 was extended in place with each step's default length, the step that writes the plan, and the work-message templates, because it had not been deployed anywhere: [P55](./decisions.md).)

**Where this is built.** The whole route runs in COAL: tasks, sign-offs, decisions, prerequisites, a project's own milestones, sending work back, hold and drop, due dates, the forecast, health, reminders, deviations and notifications. What is not built yet, and which block adds it:

| Not yet | Comes with |
|---|---|
| Signing with Face ID or a fingerprint. Until then, a sign-off, a decision or Go is a confirmed click by the right role, recorded with who and when | Passkey signing (the last block, [D16](./decisions.md)) |
| The AI's help: questions, drafting, assigning work | The Workstation and AI |

## The steps

**Key:** Head = R&D Head · Lead = R&D Lead of the product line · Designers = design engineers · Ops = R&D Ops · QC = QC inspectors (part of DARD) · Team = the project team named in the PID (step 1) · *(italics)* = people outside R&D.
**Starts when:** "N approved" means step N's sign-off is done. "Done" is used for steps with no sign-off, which a doer marks complete.
**Produces** is what Jayon's workflow page says, to help read the route. It decides nothing in COAL: a step's documents are the rows of the [Documents page](./documents-page.md), which started from this column ([the starting list](./documents-page.md#the-starting-list)) and which Jayon changes there.

| Step | Name | Stage | Does the work | Signs | Starts when | Produces |
|---|---|---|---|---|---|---|
| **0** | The idea | 1 | VP | — (Go is the VP's signed decision) | — | Product concept |
| **1** | Project inception | 1 | Head, Lead | VP | Go | Project Initiation Document (PID), naming the team |
| **2** | Market study | 1 | Ops (the Asst. Manager, R&D Ops, on every project: [P155](./decisions.md)) | VP | Go | Market Research Survey, with sources |
| **2a** | Regulatory planning (new) | 1 | Lead, DARD ⚠ | VP | Go ⚠ | Regulatory plan: the bodies that must approve and the documents each needs |
| **3** | Project proposal | 1 | Head | VP | 1 and 2 approved | Project Planning and the Project Approval Form |
| **4** | Board approval ◆ | 1 | VP brings it | Board (MD and CEO ⚠) | 3 approved | The approved proposal |
| **5** | Action plan | 2 | Lead, Head | VP | 4 approved | Action Plan: team, dates for each role, budget, raw material definition |
| **6** | Raw material | 2 | Lead, Ops, DARD *(vendors)* | Head | 5 approved | Requirement, purchase, raw material test. Records the "material received" prerequisite |
| **7** | Implant design | 2 | Designers, AEMS | Lead | 5 approved | 3D model, FEA report, drawings with critical dimensions marked for QC |
| **8** | Instrument design | 2 | Designers, AEMS | Lead | 5 approved | The same as step 7, for the instruments |
| **9** | Outsourcing | 2 | Lead, Ops, DARD *(outside makers)* | Head | 5 approved | List of items made outside or bought, and the orders |
| **10** | Implant prototype | 3 | PME, QC | Lead | 7 approved, material received, test licence recorded ⚠ | Prototype with its Material Issue Slip and run card, a QC inspection report per prototype, Prototype Approval Form |
| **11** | Instrument prototype | 3 | PME, QC | Lead | 8 approved, material received, test licence recorded ⚠ | The same as step 10, for the instruments |
| **12** | Review meeting ◆ | 3 | Lead, Team | Head | 10 and 11 approved | Minutes, plus the Head's decisions: are the prototypes OK, and is a pre-clinical study needed? |
| **13** | Testing and validation | 4 | Ops, DARD, PME, Designers *(test lab)* | Lead | 12 approved | Testing parameters and test labs report (BP), TRF, checked test plan, test report, testing and validation document for CE and FDA |
| **14** | Market feedback | 4 | Ops, Lead *(marketing, surgeons)* | Lead | 13 approved | Market Research Survey form with new questions about the prototype, and the surgeons' answers |
| **15** | Pre-clinical study | 4 | Ops, DARD | Lead | 13 approved | Animal or cadaver study report, or a justification if no study is needed |
| **16** | Prototype case study | 4 | Lead | Head | 14 and 15 approved | Case study (BP) with corrective actions |
| **17** | Marketing tools | 4 | Lead, Ops | Head | 16 approved | Surgical technique, catalogue, instructions for use (IFU) |
| **18** | Prototype approval ◆ | 4 | Lead brings it | Head (final; not the VP) | 17 approved and every corrective action from step 16 closed | Prototype Approval Form |
| **19** | Trial set planning | 5 | Head, Lead, Ops, PME | VP | 18 approved | Trial set planning document (its form is still to be defined); trial sets made by PME |
| **20** | Clinical trials | 5 | Lead, Ops, DARD *(surgeons)* | Head | 19 approved | Surgery cases, and each patient's follow-up and scores for one year |
| **21** | Design revision and master set | 6 | Lead, Ops, PME | Head | "Trial surgeries complete" prerequisite in step 20 | Design revision on the Non-Conformity Investigation form, controlled copies, process plan, QC documents, costing, master set (made by PME) |
| **22** | Regulatory approval | 6 | Lead, DARD *(company QA team)* | Head | 21 approved (and 2a approved ⚠) | Submission to QA for each body, trade mark, registrations, QA approval |
| **23** | Release approval ◆ | 6 | VP and Head bring it | Board (MD and CEO ⚠) | 22 approved | Transfer Approval Form |
| **24a** | Pre-transfer (new) | 6 | Lead, Team, DARD *(production, Quality Control dept., company QA team)* | none ⚠ | 23 approved, and positive feedback on about 50 cases ⚠ | The transfer documents, sent to each receiving department |
| **24b** | Final transfer and training (new) | 6 | Lead, Team, DARD *(the same three)* | Head; the production head also signs the handover checklist | 24a done | Transfer forms, master set, signed handover checklist, training |
| **25** | Product launch | 6 | Head, Ops | VP | 24b approved | Launch sets sent to the market |

◆ = checkpoint.

## The route as a diagram

```mermaid
flowchart LR
  C(["0 Idea"]) --> S1["1 Inception"] & S2["2 Market study"] & S2a["2a Regulatory plan"]
  S1 & S2 --> S3["3 Proposal"]
  S3 --> G4{{"4 Board"}} --> S5["5 Action plan"]
  S5 --> S6["6 Raw material"] & S7["7 Implant design"] & S8["8 Instrument design"] & S9["9 Outsourcing"]
  S7 --> S10["10 Implant prototype"]
  S8 --> S11["11 Instrument prototype"]
  S6 -.->|"material received"| S10 & S11
  S10 & S11 --> G12{{"12 Review"}} --> S13["13 Testing"]
  S13 --> S14["14 Market feedback"] & S15["15 Pre-clinical"]
  S14 & S15 --> S16["16 Case study"] --> S17["17 Marketing tools"] --> G18{{"18 Prototype approval"}}
  G18 --> S19["19 Trial planning"] --> S20["20 Clinical trials"]
  S20 -->|"surgeries complete"| S21["21 Revision and master set"]
  S21 --> S22["22 Regulatory approval"] --> G23{{"23 Release"}} --> S24a["24a Pre-transfer"]
  S24a --> S24b["24b Transfer and training"] --> S25(["25 Launch"])
  S2a -.-> S22
```

## Rules the engine follows

### Sign-offs

- **The signer's choices.** At a sign-off the signer either approves, or returns the work to its authors with comments (rework within the same step).
- **Checkpoints and failure points** also allow sending the work back to an earlier step (see "Failure and rework" below).
- **Signed online.** Every sign-off is signed online with Face ID or fingerprint, and signs the step's **sign-off record**, which COAL makes when the step is submitted ([documents-and-signing.md](./documents-and-signing.md#step-sign-off-records)). *Until passkeys arrive (the last block), the signer confirms with a click; the website says so.*
- **A step needs its required documents first.** A step can't be submitted until each document the Documents page marks as required for it is made or uploaded, and is not still a blank form, so the signer never gets a blank template (`DOCUMENTS_NEEDED`, [what "required" means](./documents-page.md#required)). The step page lists what is missing. The documents needn't be *approved* yet ⚠ ([S7](./open-questions.md#documents-and-signing)): the preview warns which are not, and the sign-off record lists each output with its status and hash. Which documents the list starts with as required is an assumption ⚠ ([S12](./open-questions.md#documents-and-signing)); Jayon sets it on the page.
- **Nothing is done by one click.** On the website, every click that hands work on, signs, marks done or changes what others rely on shows what will happen and waits for a yes ([P107](./decisions.md)). The question is always the same kind of box: centred over the page, which is dimmed and can't be clicked until the box closes; the keyboard stays in the box, and Escape or a click on the page behind is Cancel ([P133](./decisions.md)):
  - *Workflow actions with a preview* (submit or mark a step done, approve, answer a decision, record a prerequisite): the API's own preview, with the documents handed in at a submit, the tasks that change, who is asked to sign and any warning, then "Yes, …" or Cancel. A late step asks for its deviation first, then shows the preview. *Signing a document's row and submitting a document version* show their signing preview the same way.
  - *Task actions* (assign a step's work to someone, claim from a queue, accept a request, mark done), *approving a template version*, *reminding signers* and *stopping a research or saving its report to a project*: a short box saying what will happen. Leaving a document's form with changes that aren't saved asks the same way.
  - *Already a confirmation:* forms that end in a button naming the act (return with a comment, send back after its preview, hold, resume or drop with a reason, Go) and the assistant's action cards.
  - *Not asked:* marking a notification read, and saving a draft version (nothing is overwritten and nobody is told).
  Documents then can't change until the signer approves or returns the step.
- **The Board.** The MD and the CEO sign only as the Board, at steps 4 and 23. We assume both must sign ⚠. When the step is submitted, every person holding the Board role gets a sign-off task, and the step is approved when all of them have approved. If any one returns it, it goes back to its authors and the approvals so far are cleared. Anyone who joins the Board later doesn't join a sign-off already under way.
- **Who may submit and sign.** Any doer of a step may submit it; only the step's signer may approve or return it. For checkpoints, approving records a `checkpoint` decision. Step 12 can't be approved until the Head has answered both of its questions, and "Are the prototypes OK?" must be *yes*.
- **Steps without a sign-off.** 0 and 24a are complete when a doer marks them done (and 2a on a project still on route version 2). Step 0 is completed by the VP's signed Go.

### Starting steps

- **When a step opens.** It opens when everything in its "Starts when" column is true, and is **in progress** from that moment: nobody starts a step, and there is no Start button ([P138](./decisions.md)). Its doers can work on it and submit it at once.
- **Tasks.** The engine then creates tasks for its doers ([roles-and-access.md](./roles-and-access.md#who-gets-a-task)): one for each doer role. Where the doer is "the project team" (steps 12, 24a and 24b), every team member who has no other task at the step gets one ⚠ ([W18](./open-questions.md#workflow)). When a step is submitted, its signer gets a sign-off task; approving, returning or resetting the step closes its tasks.
- **A step's tasks follow the step.** They are under way from the moment the step opens. Submitting it for sign-off makes the doers' tasks wait for the signer (a step with no sign-off is done at once). While they wait, the step and the doers' tasks show who has not signed yet and how late they are: that lateness is the signers', and the doers can remind them once a day ([P110](./decisions.md)). Signing it off closes them, and returning it opens them again. So a step's task is **never marked done or reopened by hand**: that would leave the step open with nothing handed in, or a sign-off task closed without a signature (`USE_THE_STEP`). The task list and the Dashboard offer **Open step** where they used to offer Mark done; the step page has Submit for sign-off. Corrective actions, own tasks, assignments and requests are not on the step's flow, and are closed by hand ([P96](./decisions.md)).
- **Prerequisites** are facts recorded by a person that a step waits for, with a note or a file as evidence ([P116](./decisions.md)):

  | Prerequisite | Recorded at | Opens |
  |---|---|---|
  | Material received (implant, instrument) | Step 6, by Ops | Steps 10 and 11 |
  | Test licence recorded ⚠ | Before 10 and 11, by DARD for the company QA team | Steps 10 and 11 |
  | Trial surgeries complete | Step 20, by the Lead or Ops | Step 21 |
  | Positive feedback threshold reached (about 50 cases) ⚠ | Step 20, by the Lead | Step 24a, together with step 23 |
  | Follow-up complete | Step 20, by the Lead or Ops | Step 20 can be signed off ⚠ |

  Until the step modules exist, prerequisites are recorded by hand, by the roles in the table, with an optional note or file as evidence, on the card of the step they are recorded at. The test licence belongs to no step: it shows on the cards of steps 10 and 11, and is recorded from step 10's. A prerequisite recorded at a step can be recorded once the step has opened. Those recorded at step 20 count for that iteration of the step only, so sending work back to 10 means they are needed again. Later, some will be worked out from records (see [roadmap.md](./roadmap.md)). The route file calls them `milestones` (`milestone_reached`), because a loaded route version never changes; they are not a project's milestones, which are the VP's own targets ([dashboard.md](./dashboard.md#milestones)).
- **Item-level rules.** Some rules apply to individual items, not whole steps. For example, a custom outsourced item at step 9 waits for its approved drawing. These are followed by people, and the engine will enforce them once the item records exist ([roadmap.md](./roadmap.md)).

### Decisions recorded at steps

| Step | Decision | By | Effect |
|---|---|---|---|
| 0 | Go | VP (signed) | Creates the project and opens 1, 2 and 2a |
| 4, 23 | Approve, send back, or drop | Board | Approve opens the next step. Where the work goes back to is an open question ⚠ |
| 12 | Are the prototypes OK? | Head | Yes opens 13. No sends the work back to 7 or 8 |
| 12 | Is a pre-clinical study needed? | Head | Sets the path of step 15 |
| 18 | Approve, or send back | Head | Approve opens 19. Otherwise back to a step between 7 and 17, depending on severity |

### Step 15 has two paths

Step 15 always opens after step 13. If the Head decided at step 12 that a study is needed, it produces the animal or cadaver report. If not, it produces a short justification. Either way, the Lead signs.

### Step 16 to 18: corrective actions

The case study at step 16 lists corrective actions. Each becomes a task of kind *corrective action*: the Lead raises them while the case study is open ⚠ ([W19](./open-questions.md#workflow)), and the person they are assigned to closes them. Step 18 can't be submitted while any of them is open (`CORRECTIVE_ACTIONS_OPEN`), and its page says so.

### Failure and rework

| Where | What fails | Who decides | Work goes back to |
|---|---|---|---|
| 7, 8 | The FEA | Lead | The same step (the design is reworked) |
| 10 | An implant prototype | Head | 7 |
| 11 | An instrument prototype | Head | 8 |
| 12 | The prototypes at the review | Head | 7 or 8 |
| 13 | A lab test | Ops with DARD make the first call; it is presented to the Lead and the Head. The Head confirms ⚠ | 7 (8 for an instrument-only failure ⚠) |
| 18 | The prototype is not approved | Head | Any step from 7 to 17, by severity |
| 20, 21 | The trials call for design changes | Head ⚠ | 10 (instrument-only changes: 8 or 10? ⚠) |
| Any sign-off | The work isn't acceptable | The signer | The same step, back to its authors |

**What happens when work goes back to an earlier step**

1. **Preview first.** The decider sees which steps would be reset before confirming. Then they give the reason and any evidence, such as a QC or lab report.
2. **Reopen.** The earlier step reopens as a new **iteration** (iteration 2, 3 and so on). History is never edited: the closed iteration, its decisions and the send-back with its reason stay on record. The reopened step is in progress at once, because everything it waits for is upstream and untouched.
3. **Reset what depends on it.** Every later step that depends on the reopened one, directly or indirectly, is reset to a new iteration that waits for its inputs. This includes the step where the failure happened. A step that hadn't opened yet has nothing to reset. Decisions and prerequisites belong to an iteration, so those of a reset step are needed again (for example, the Head answers step 12's questions again). Steps that don't depend on it carry on: for example, rework on the implant design (7) doesn't touch the instrument design (8) or the instrument prototype (11).
4. **Clean up.** Open tasks on the reset steps are cancelled, and their new iterations create tasks again when they open.
5. **Carry the documents forward.** The latest version of each document on a reset step becomes a new draft in the new iteration (same content and PDF, marked carried forward), so people revise rather than start again. A version that was with its signers is returned first. A step's sign-off record isn't copied: a new one is made when the step is submitted again.
6. **Never reset the follow-up.** The step-20 patient follow-up is never reset, because patients already treated must still be followed. It is a task of its own, which a send-back never cancels, and which isn't created twice when step 20 reopens.
7. **Record the delay.** The delay is recorded as a deviation with the reason "rework" ([dashboard.md](./dashboard.md#deadlines-alerts-and-deviations)), against the step sent back to, with the send-back's reason. It is the system's record: nobody has to confirm it, and the forecast moves by itself because the reset steps start again.

Sending work back is a decision of the person named in the table, with a reason and optional evidence (a file the person uploaded). The preview and the real thing run the same code; the preview rolls back at the end, so it can't differ from what happens.

### Hold and drop ⚠

- **The VP** can put a project on hold, resume it, or drop it, always with a reason.
- **The Board** can drop it only while step 4 or 23 is open.
- **Hold** stops all step work (submitting, signing, deciding, recording prerequisites, raising corrective actions, sending back) until the VP resumes. Open tasks stay. Reminders and escalations stop for a project on hold; its planned dates don't move, so a long hold shows up as a slip.
- **Drop** cancels open steps and tasks and keeps every record. A dropped project can't be resumed.
- **After launch.** When step 25 is approved the project is *launched*, and step 20's follow-up can still be finished. When every step is finished, the project is *closed*.

Who else may do this is an open question.

## Notes on specific steps

These are details from the workflow page that matter for tasks and documents. Step modules for them come later ([roadmap.md](./roadmap.md)).

- **Steps 0, 1 and 2.** What published papers say can be researched, and the report saved to the project, where the Market Research Survey can cite its papers ([research.md](./research.md)); products on the market and safety problems are looked up on the web for now.
- **Steps 7 and 8.** The FEA runs at the start of the design. The metallurgy expert in AEMS covers the material work through to the FEA, and is part of every project team. Drawings mark the critical dimensions for QC inspection.
- **Steps 10 and 11.**
  - *The test licence.* The company QA team (not NPD QA) applies to CDSCO for the manufacturing test licence before prototypes are made.
  - *The run card.* It records the Material Issue Slip number, the material batch number, and the drawing number and revision. For each operation it records the machine, operator, start and finish times, and quantity finished.
  - *QC.* QC inspectors check each prototype and write a separate inspection report for it.
  - *Borrowed machines.* When a production or general-instruments machine is needed, the R&D Ops Assistant Manager asks the Chief Production Manager, who allocates it.
  - *Approval form.* The Prototype Approval Form is used here and at step 18.
- **Step 12.** The meeting is held in a room or online, in English and Malayalam.
- **Step 13.**
  - *Planning.* The step opens with two pieces of sub-work: identify the testing parameters, and identify the test labs. These are written up as a BP report, and the Lead decides from it whether to proceed.
  - *Tests and fixtures.* DARD works out which tests are needed and the fixtures the lab will need.
  - *The lab exchange.* The lab sends its test request form (TRF), which is filled in and returned. The lab then sends a test plan, which DARD and Ops check together: it must not differ from the company's own data. Only then does the lab test.
  - *Signatures.* Ops handles all the signatures, and the Lead signs off the step.
  - *The report.* The final test report goes to the Head for information. The Head doesn't sign it.
- **Step 14.** Marketing takes the form to key surgeons (KOLs) and brings it back to Ops.
- **Step 20.** After each surgery the patient is followed up and scored for one year. Step 21 doesn't wait for the follow-up.
- **Step 21.** The design revision is recorded on QA's Non-Conformity Investigation form.
- **Step 24b.**
  - *Who receives what.* The production documents go to the Chief Manager, Production. The QC documents go to the Quality Control department: implant documents to the Sr. Manager, QC, and instrument documents to the Asst. Manager, QC. The company QA team takes part too.
  - *Acceptance.* The production head accepts the transfer by signing a checklist of every item.
  - *Training.* The transfer ends with training.

## Assumptions in use ⚠

| Assumption | Question |
|---|---|
| Step 2a: done by the Lead and DARD, starts at Go. Only step 22 waits for it. *Answered for the route in use by [D27](./decisions.md)* | [W1](./open-questions.md#answered) |
| The Board signs as the MD and the CEO, both required | [W2](./open-questions.md#workflow) |
| Steps 10 and 11 need a test licence recorded (applied for or granted is open) | [W3](./open-questions.md#workflow) |
| Step 13: the Head confirms a failure; an instrument-only failure may go back to 8 | [W4](./open-questions.md#workflow) |
| Step 20 is signed off when the follow-up is complete; step 21 starts at "surgeries complete" | [W5](./open-questions.md#workflow) |
| Step 24a: no sign-off; the threshold is the positive step-20 cases, recorded by hand | [W6](./open-questions.md#workflow) |
| Hold and drop: the VP at any time, the Board at 4 and 23 | [W7](./open-questions.md#workflow) |
| Steps 12, 24a and 24b: every team member gets a task | [W18](./open-questions.md#workflow) |
| Step 16: the Lead raises corrective actions and the assignee closes them | [W19](./open-questions.md#workflow) |
| Design changes after the trials restart at 10; instrument-only changes are open | [W8](./open-questions.md#workflow) |

Possible regulatory additions to this route, such as design reviews, risk management, clinical approvals and UDI, are reference only for now: see [regulatory-notes.md](./regulatory-notes.md). They are not part of the route until we have the full picture and Jayon agrees.
