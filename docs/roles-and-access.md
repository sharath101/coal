# Roles and access

**Read this when** you work on accounts, roles, project teams, who sees what, who can do what, task assignment, or permission checks.
**Related:** [workflow.md](./workflow.md) for who does and signs each step, [api.md](./api.md) for the permission on each endpoint, [workstation-and-ai.md](./workstation-and-ai.md#what-the-ai-may-do) for what the AI may do on someone's behalf.

⚠ marks an assumption. See [open-questions.md](./open-questions.md#people-and-access).

---

## Roles

| Key | Role | Who holds it |
|---|---|---|
| `board` | Board | The Managing Director and the CEO. They sign only as the Board, at steps 4 and 23 |
| `vp` | VP | Product strategy and global business development |
| `rd_head` | R&D Head | Head of R&D |
| `rd_lead` | R&D Lead | Lead of one product line: Arthroscopy, Spine or Trauma |
| `design_engineer` | Design engineer | Makes the 3D models and drawings in SolidWorks |
| `aems` | AEMS | Advanced Engineering and Materials Science: the FEA and metallurgy experts |
| `pme` | PME | Prototype Manufacturing and Engineering: makes the prototypes, trial sets and master set |
| `rd_ops` | R&D Ops | R&D Operations, including the R&D Ops Assistant Manager |
| `dard` | DARD | Design Assurance and Regulatory Documentation |
| `qc_inspector` | QC inspector | Part of DARD; inspects each prototype |
| `graphics_designer` | Graphics designer | Makes graphics for R&D. No step of the route names it: it gets the work it is given |
| `company_qa` | Company QA | Outside R&D: test licence, regulatory submissions, transfer |
| `quality_control` | Quality Control | Outside R&D: receives the QC documents at transfer |
| `production` | Production | Outside R&D: lends machines, receives the transfer, signs the handover checklist |
| `marketing` | Marketing | Outside R&D: takes the survey forms to surgeons |
| `admin` | Admin | Sets COAL up for the people who use it, and sees none of what it holds: [The admin](#the-admin). For the demo it also moves between people ([Switching people for the demo](#switching-people-for-the-demo)) |

A **role** is what a person may do on the route. Who someone is on Jayon's org chart is their **position**, below, which holds one role.

**The project team** isn't a role. It's the people named in a project's PID (step 1).

**Departments.** Each role belongs to a department. Both are stored as data, so new departments and roles can be added without changing the code ([data-model.md](./data-model.md#people-and-sessions)). For now:

- **R&D:** `rd_head` to `graphics_designer` in the table above;
- **the departments R&D works with:** Quality Assurance (`company_qa`), Quality Control (`quality_control`), Production and Marketing;
- **above departments:** the Board and the VP.

**Product lines:** Arthroscopy, Spine and Trauma.

**People outside Jayon** (vendors, outside makers, test labs, surgeons) have no accounts for now. R&D Ops or DARD upload what they send.

## The org chart

Jayon's R&D chart gives each person a **position**: its title, the role it holds, who it reports to and how many people may hold it (**seats**). Positions are data like roles ([P111](./decisions.md)); the made-up people in the demo fill them. AM (additive manufacturing) isn't part of R&D's route, so it isn't on the chart here.

| Position | Role | Reports to | Seats |
|---|---|---|---|
| Managing Director | Board | | 1 |
| CEO ⚠ (not on the chart; the workflow has the MD and the CEO sign as the Board, [W2](./open-questions.md#workflow)) | Board | | 1 |
| VP, Product Strategy & Global BD | VP | Managing Director | 1 |
| R&D Head | R&D Head | VP | 1 |
| R&D Lead | R&D Lead | R&D Head | 1 for each product line |
| Design engineer | Design engineer | the R&D Lead of their line | 5 for each product line |
| Metallurgy expert | AEMS | R&D Head | 1 |
| FEA expert | AEMS | R&D Head | 1 |
| Asst. Manager, R&D Ops | R&D Ops | R&D Head | 1 |
| Operations analyst | R&D Ops | Asst. Manager, R&D Ops | 1 ⚠ ([A12](./open-questions.md#people-and-access)) |
| Graphics designer | Graphics designer | Asst. Manager, R&D Ops | 2 |
| DARD Lead | DARD | R&D Head | 1 |
| DARD engineer | DARD | DARD Lead | 2 |
| QC inspector | QC inspector | DARD Lead | 3 |
| Asst. Manager, PME | PME | R&D Head | 1 |
| PME staff (production in-charges, CNC setters and operators, machinists, assembly) | PME | Asst. Manager, PME | no limit |
| Company QA, Quality Control, Production, Marketing | the same | | no limit |
| Admin | Admin | | 1; not offered at sign-up |

- **The route uses roles, the chart uses positions.** A Lead and a design engineer are different positions, but the route only asks for "the R&D Lead" and "design engineers". Two positions of one role do the same route work.
- **Seats.** A position with a seat count can't be chosen once it is full. Only accounts that are switched on count. Where seats are counted for each product line, a Lead or a design engineer also chooses their line, and each line has its own seats.
- **Reporting.** A person reports to the nearest person above them on the chart. The chart is what [assigning work](#assigning-work-and-making-requests), confirming a deviation, delay names, [My team](./my-team.md#who-is-in-my-team) and the morning escalations follow. The roles outside R&D aren't on the chart ([A4](./open-questions.md#people-and-access)).
- **The Lead runs their line's projects.** On the projects of their product line a Lead also stands above everyone in R&D on the project team, as they did before the chart ([P112](./decisions.md)). The managers (the DARD Lead and the two Asst. Managers) direct the people who report to them.
- **Who sees the whole chart.** [My team](./my-team.md) shows each person the part of it below them, with the seats still open there, and a person's profile says who they report to. The VP and the Board also have [the org chart page](./my-team.md#the-pages), drawn from the Board down ([P162](./decisions.md)). `GET /org-chart` still gives the positions and their holders to everyone signed in (the assistant reads it, and so does the demo's list of people) ([P153](./decisions.md)).

## Accounts, for now

COAL starts with the simplest possible accounts, so we can build and demo everything else. Real authentication comes later ([roadmap.md](./roadmap.md#later)).

- **Create an account:** enter your name and choose your position from a dropdown. A Lead or a design engineer also chooses their product line. A position with no seat left can't be chosen. Names must be unique (case doesn't matter).
- **Sign in:** enter your name. If an account with that name exists, you are in.
- **Signing documents:** for now, a signature is a confirmed click by the right person. In the last block you will register Face ID or a fingerprint on your device the first time you sign ([documents-and-signing.md](./documents-and-signing.md#signing-with-face-id-or-fingerprint)).
- **One admin,** who sets COAL up and can't be made at sign-up ([below](#the-admin)). You can change your own name, position and product line from your profile; a full position can't be taken.
- **One position, and so one role, per account** for now. Someone who needs two roles uses the more senior one ⚠.

> **This is a placeholder, not security.** Anyone can sign in as anyone, so nothing in COAL counts as an official record yet, and signatures (a click now, passkeys later) don't prove who signed. COAL holds **made-up data only** until real sign-in exists.

**Built so it can be swapped.** Sign-in lives in one backend module. It issues a session token, and everything else only uses the user ID from that session. Replacing name-only sign-in with company sign-in later changes that one module, not the rest.

## Project teams

- **At Go** ([workstation-and-ai.md](./workstation-and-ai.md#idea-to-project)), the project gets a starting team:
  - the R&D Lead of its product line;
  - the R&D Head;
  - an AEMS metallurgy expert, because the workflow says the metallurgy expert is on every team (the metallurgy expert's position, not the FEA expert's);
  - the Asst. Manager, R&D Ops, who is the R&D Ops of every step, starting with the Market study at step 2, and gives parts of it to the people below him ([P155](./decisions.md)).

  The VP doesn't choose anyone else at Go; the team is changed once the project has started ([P163](./decisions.md)).
- **Step 1 (the PID)** names the final team. When step 1 is signed, the team is confirmed.
- **Later changes:** the Lead or the Head adds and removes members, and every change is recorded.

## What people can see

### Project status is visible to everyone

Everyone with an account can see the **status** of every project. For now, that means R&D and the people it works with. Whether this stays true for everyone once other departments join is open ⚠ ([A9](./open-questions.md#people-and-access)). Status means:

- the code, name, product line, stage and health;
- each step's state, doers and signer;
- planned and forecast dates;
- the category of any blocker or delay (not its details).

### Content is need-to-know

| Content | Board | VP | R&D Head | R&D Lead | Team member | Others in R&D | Outside R&D |
|---|---|---|---|---|---|---|---|
| Project documents and records | Checkpoint papers | All | All | Own product line | Their projects | — | Only items sent to them |
| Budget and cost figures | All | All | All | Own product line | R&D Ops on the project | — | — |
| Board papers (steps 4 and 23) | All | All | All | Outcome only | — | — | — |
| Who caused a delay (by name) | All ⚠ ([A3](./open-questions.md#people-and-access)) | All | All | People below them | Themselves | — | — |
| Productivity measures | Own and people below ⚠ ([A3](./open-questions.md#people-and-access)) | Own and people below | Own and people below | Own and people below | Own, and a manager's people below | Own | Own |
| Designs of a project, which are working copies ⚠ ([S22](./open-questions.md)) | — | All | All, and changes them | Own product line, and changes them | Their projects; design engineers change them and open the SolidWorks files | — | — |
| AI chats | Owner only | Owner only | Owner only | Owner only | Owner only | Owner only | Owner only |
| Research runs (the brief and results not yet kept) | Owner only | Owner only | Owner only | Owner only | Owner only | Owner only | Owner only |

**Rules on top of the table**

- **"Team member"** means anyone on the project's team (designers, AEMS, PME, Ops, DARD, QC), plus anyone doing or signing a step of that project.
- **Drafts.** A draft is visible to the doers, reviewers and signers of its step. Everyone else who can see the project's documents sees it once it's approved.
- **Signers see what they sign.** Anyone asked to review or sign a document can read it and its inputs, even if the table would otherwise hide it.
- **Budget figures** go in a separate budget annex, so the rest of a document can be shared without them.
- **Board papers** are the documents of the steps the Board signs (4 and 23). The Board, the VP and the Head read them; the Lead of the product line sees that they exist and where they stand, not their content; the team doesn't see them.
- **Checkpoint papers** are the documents of the checkpoint steps (4, 12, 18 and 23). Those are the only project documents the Board reads, and only once they are submitted.
- **The budget annex** is a document type of its own (`BUDGET_ANNEX`), read by the Board, the VP, the Head, the Lead of the product line and R&D Ops on the project, and by anyone asked to sign it. Other team members don't see it, nor that it exists.
- **A document with only drafts** isn't listed for anyone except the people who work on the project (the VP, the Head, the Lead of the line, the team). Others see it once it is submitted.
- **Attachments and sources** follow what they are attached to: a document's, or the step's. The Board sees a step's only at checkpoints.
- **"People below"** follows the org chart. For a person's measures it is the chart alone ([my-team.md](./my-team.md#who-is-in-my-team)); for assigning work, confirming a deviation and the name behind a delay, a Lead also stands above everyone in R&D on their line's projects ([P112](./decisions.md)).
- **Delays.** Anyone who can't see the named cause sees only its category and the department or role. The VP and the Head see every name; a person sees themselves and the people below them on the chart (the Board as anyone above: [P153](./decisions.md)), a Lead also everyone in R&D on their line's projects; and whoever recorded a deviation sees the cause they named. An outside party's name shows to people in the project's scope. The sentence of explanation, a review's note, the comments, the reason for a date change and the title of a corrective action's task are content, shown only to people in the project's scope ([P61](./decisions.md)).
- **The Dashboard counts only what its viewer may see.** Status (health, stage, dates, owners, the category of a delay) is open to everyone, so the projects card and the checkpoints list every project. My work, tasks, signatures, "coming up" and "my projects" are the person's own. A person's view decides which cards are on their page, never what they may see ([P148](./decisions.md)). My team and the measures of other people follow the org chart alone ([my-team.md](./my-team.md#who-is-in-my-team)): everyone sees the people below them, so the Board, the VP and the Head see everyone under them, a Lead their line's design engineers, and a manager (the DARD Lead, the Asst. Managers) the people who report to them.
- **History follows the record.** Anyone who can see a record can see its history: who changed or signed it, and when. The project's activity feed follows the same rule for documents: an event about a document is shown only to people who may read it (a team member never sees events about the budget annex, nor the return comment on a Board paper), and drafts only to the people who work on the project.
- **The sign-off record leaves out the budget annex.** Everyone on the team reads a step's sign-off record, so it lists the step's other outputs but not need-to-know documents. The annex is signed on its own.
- **Anything not listed is denied.**

## What people can do

| Action | Who |
|---|---|
| Create a project (Go), and see what Go would do for a concept (`POST /projects/preview`, which the assistant may use) | VP ⚠. Go itself is never the assistant's |
| Make or change a step's documents (save versions, submit them for signing) | The document's preparers, while the step is open and the project is running: the roles its row on the Documents page names among the step's doers, or whoever does the step when it names none ([documents-page.md](./documents-page.md#who-prepares-reviews-and-signs)) |
| Save a draft of a document I was asked to fill entries of | The person holding that task, while it is open and they are in the project's scope. Never making or submitting the document ([P141](./decisions.md), [documents-and-signing.md](./documents-and-signing.md#filling-entries-for-someone-else)) |
| Read the Documents page (each step's documents, whether it needs them, who prepares, reviews and signs them) | Everyone |
| Add, change or take off a row of the Documents page | VP or R&D Head ⚠ (S6). It holds for every project at once ([documents-page.md](./documents-page.md#changing-a-row)). The assistant can't: it reads the list and points to the page |
| Submit a step (nobody starts one: it is in progress once it opens) | Any doer of the step, and the project team where the route names it |
| Remind the signers of a handed-in step | Any doer of the step (once a day per step) |
| Sign a document row (Prepared, Reviewed, Approved) | The person the row names, or anyone holding its role within the project's scope; never Approved by the person who prepared the version ([documents-and-signing.md](./documents-and-signing.md#signature-rows)) |
| Sign off a step | The step's signer ([workflow.md](./workflow.md#the-steps)) |
| Decide at a checkpoint, choose the step-15 path, send work back | As in [workflow.md](./workflow.md#decisions-recorded-at-steps) |
| Record a prerequisite (material received, trial surgeries complete…) | As in [workflow.md](./workflow.md#starting-steps) |
| Set a project's milestones (add, change, remove), and tick off those in the VP's own words | VP and R&D Head, while the project runs or is on hold ⚠ ([P117](./decisions.md), [W26](./open-questions.md#workflow)). Everyone sees them; the assistant only reads them |
| Put on hold, resume, drop | VP; the Board can drop only while step 4 or 23 is open ⚠ |
| Change the team | Lead (of the product line) or Head |
| Raise a corrective action | The Lead, while the case study is open ⚠ |
| Give a step's waiting work to someone, or move it | The lead of its role and anyone above them on the org chart, to the lead's own people ([who gets a task](#the-lead-assigns)) |
| Claim a task from a role's queue | Anyone with the role, for a sign-off or the work of a role with no lead ([queues](#queues-that-are-claimed-from)) |
| Make a task for yourself, assign work or make a request | Anyone: [the org chart](#assigning-work-and-making-requests) decides whether it is assigned or asked. Tying it to a project, or to one of its steps, needs the person to be in the project's scope ([tasks given at a step](#tasks-given-at-a-step)) |
| Mark work done, with the document it asked for | The person it was given to. The file becomes a source of the step, whether or not they could add one to it themselves |
| Reopen finished work | Only the person who gave or asked for it ⚠ ([W27](./open-questions.md#workflow)) |
| Accept or decline a request | The person it was made of |
| Confirm or discard a proposal (action card) | Only the person it was prepared for, from their own session ([api.md](./api.md#proposals-and-action-cards)) |
| Record a deviation | The task's assignee, the Lead of the line, the Head |
| Confirm or correct a deviation | Someone above the person who recorded it on the org chart, or the Lead of the line for people in R&D on the project, within the project's scope; never the person who recorded it. Nobody has to once the step finished in time ([P168](./decisions.md)) |
| Comment on a deviation | The person, or anyone holding the role, named as its cause |
| Write the plan's dates (step 5) | The doers of the Action Plan step: the Lead and the Head, while it is open and not under review |
| Change dates after the Action Plan is signed | The Head, with a reason. Only the VP changes the launch step (25). The Lead proposes by recording a deviation with a new date ⚠ ([W13](./open-questions.md#workflow)) |
| Add pictures, files and sources | The people who do or sign the step, and the project team |
| Add comments | Anyone who can see the record |
| Change the R&D route (the steps, who does and signs each, what each waits for) | Not in COAL yet. Developers change it in the repository, with review. A step's documents are not part of the route: they are set on the Documents page |
| Add a template; make a template version active | VP or R&D Head, in the document's row on the Documents page, including their own upload ⚠ ([documents-and-signing.md](./documents-and-signing.md#adding-a-template)). The assistant may prepare a template on their behalf, on an action card; activating stays their own act |
| Read a template | Everyone reads the active ones; the VP and the Head also read drafts and retired versions |
| Add, change or switch off a place in the source library | VP, R&D Head, R&D Leads ⚠ ([A11](./open-questions.md#people-and-access)). Everyone reads the library |
| Research in public sources | VP, R&D Head, R&D Leads, R&D Ops: the people of steps 0, 1 and 2 ⚠ ([A11](./open-questions.md#people-and-access)). The assistant prepares the card; the person confirms the search words |
| Let the assistant look things up on the web (`ai.web`) | Everyone, in their own chats, while the chat's Web switch is on ⚠ ([P119](./decisions.md), [AI20](./open-questions.md#ai)). Only the assistant asks, from inside its reply; COAL checks every question before it leaves |
| Keep research results as sources of a project (or of one step) | The person who ran the research, into a project they are on, or the VP, the Head or the Lead of its line; for a step, one they may add sources to (above) |

## Assigning work and making requests

The reporting line is [the org chart](#the-org-chart): MD → VP → R&D Head → the Leads, the Metallurgy and FEA experts, the Asst. Managers and the DARD Lead → their own people.

| From | Can assign work to | Otherwise |
|---|---|---|
| Board | VP | Request |
| VP | Anyone in R&D | Request to people outside R&D |
| R&D Head | Anyone in R&D below the Head | Request |
| R&D Lead | Their line's design engineers, and anyone in R&D on the team of a project of their product line (of that project, when the work is tied to one) | Request to anyone else |
| DARD Lead, Asst. Manager R&D Ops, Asst. Manager PME | The people who report to them | Request to anyone else |
| Everyone else | Themselves | Request to anyone |

One pure rule decides it (`howToGive` in `rules.ts`), and `POST /tasks` follows it: the person never picks "assign" or "request" themselves. This is work given by hand; a step's own work that waits for someone is given out by [the lead of its role](#the-lead-assigns).

- **Assigning.** An assigned task lands in the person's task list. It shows who assigned it, and whether it came through the AI (the Workstation).
- **Requests.** A request asks someone for something. They can accept it (it becomes their task, under way at once; marking it done also accepts it) or decline it, with a reason. The person who asked is told either way, and sees the reason on the task under "Given by me"; the notification itself never carries it.
- **Through the AI.** The AI may make the user's own tasks directly. Work for anyone else goes on an action card that the user confirms.
- **Leave.** Covering someone's signatures while they're away comes later.

### Tasks given at a step

Who prepares and who signs a document doesn't say who is holding up the work behind it. So anyone who works on a project can give a task **at one of its steps** ([P140](./decisions.md)): the Lead asks one person for a test report and another to fill part of a form, and the step shows who has what.

- **A due date, always.** Work for someone else can't be given without one. The assistant asks for it.
- **What it asks back.** Nothing, **a document** (the person hands in a file when they mark the task done, and it is kept as a source of the step, where the assistant reads it), or **entries** of one of the step's documents ([documents-and-signing.md](./documents-and-signing.md#filling-entries-for-someone-else)).
- **On the step.** The project page lists a step's tasks, open and finished: who has each, when it is due, how late it is, what it asked for and what came back. People outside the project see that a task exists, who has it and its date, but not its words.
- **Late.** The person is reminded before the date; they and whoever gave the task are told on the day and when it is late. Finishing it late needs a short reason, which stays on the task. Nothing goes up the org chart ⚠ ([W25](./open-questions.md#workflow)).
- **Reopening.** Whoever gave the task can reopen it once it is done, with a comment, and with a new date when the old one has passed.
- **Not the route's work.** No step action closes or moves these tasks. A step can be handed in while some are open: the confirmation lists them, and they stay open. Dropping the project cancels them.

## Who gets a task

When a step opens, the engine creates one task for each doer role on the step, plus a sign-off task when the step is submitted (and review tasks as documents are submitted, later). Where the doer is "the project team", every team member without another task at the step gets one ⚠ ([W18](./open-questions.md#workflow)). Each task goes to the first match in this order:

1. The project team member who holds that role, when exactly one does. For R&D Ops, with several on the team, the Asst. Manager, R&D Ops gets it, even when the Operations analyst is on the team too ([P155](./decisions.md)).
2. For the Lead role: the Lead of the project's product line. For VP and Head: the person holding that role. Each only when exactly one person qualifies.
3. Otherwise the work **waits for the role's lead to assign it** ([P164](./decisions.md)).

### The lead assigns

Nobody takes a step's work for themselves. Work that waits goes to the lead of its role, who gives it to one of their people, judging who has room for it:

| Work for | Waits for |
|---|---|
| DARD, QC inspector | The DARD Lead |
| PME | The Asst. Manager, PME |
| R&D Ops | The Asst. Manager, R&D Ops |
| Design engineer | The R&D Lead of the project's product line |
| AEMS, R&D Lead | The R&D Head |
| R&D Head | The VP |

- **Who the lead is.** The role's own position that stands above its others (the DARD Lead over the DARD engineers), or else the position its people report to (a line's Lead over its design engineers). [The org chart](#the-org-chart) says it (`leadPositionOfRole` in `org/chart.ts`), and nothing about it is stored on the task: with the lead's seat empty, the work waits for the nearest person above, as reporting does.
- **Who may assign.** The lead, and anyone above them on the chart (the Head, the VP), so work does not wait while a lead is away. It shows up for the lead alone: under **To assign** in My tasks, and as a number on My work ([dashboard.md](./dashboard.md#my-work)). Anyone who may assign it also finds **Assign** beside the work in the step's *More about this step* box, where the step says who it waits for. The Board never assigns. A project's R&D Lead does not give out another group's work on their project: that is its own lead's ([P112](./decisions.md) stays for work given by hand, deviations and delay names).
- **To whom.** The people who hold the role and report to the lead (of the project's product line, for design engineers and Leads), and the lead themself when they hold the role, as the DARD Lead and the Asst. Managers do. The box that asks lists them, each with their open work, how much of it is late and how much is due this week, counted as [My team](./my-team.md#the-measures) counts it.
- **Joining the team.** Being given the work joins the person to the project team, so they can act on the step. As the only one with the role on the team, they then get the project's later work for that role directly (rule 1): a lead assigns once for a project.
- **Moving it.** The same people can move a step's work from one of the lead's people to another (**Move**, in the step's box, shown when someone else could take it), and the person it left is told. Both stay on the team, so the role's next work on that project waits for the lead again.
- **Corrective actions.** One raised with no person named, while the line has no single Lead, waits for the Head the same way. Once someone has it, it is not moved this way: its words are content of its project.
- **Late.** Work that waits is reminded like any step's work, to the lead: [dashboard.md](./dashboard.md#deadlines-alerts-and-deviations).

One pure rule decides who may assign (`handsOut`), and `POST /tasks/{id}/assign` checks it and that the person is one of the lead's own (`assignableTo`).

### Queues that are claimed from

Two kinds of task still wait in a role's **queue**, where anyone with the role claims them. Claiming joins the person to the project team, and a Lead claims only for projects of their own product line.

- **A sign-off** whose signer role has no single holder: any holder of the role signs, so no lead hands it out ⚠ ([W31](./open-questions.md#workflow)).
- **The work of a role with no lead on the chart**: Company QA, Quality Control, Production and Marketing, whose departments COAL's chart does not hold ⚠ ([A16](./open-questions.md#people-and-access)), and the VP's and the Board's own.

A role queue never shows another role's tasks.

**The starting team.** At Go, the team is the Lead of the product line, the Head, the metallurgy expert and the Asst. Manager, R&D Ops, each when exactly one person holds the position; the VP doesn't choose anyone at Go ([P163](./decisions.md)). Anyone else joins when their lead gives them work of the project, or when the Lead or Head changes the team.

**Board tasks** go to every Board member, because both must sign ⚠. If nobody holds the Board role yet, the task goes to the Board queue.

**Previews show gaps.** When a task would go to nobody yet, the preview at Go or at a step's action says who it waits for ("No DARD is on the team, so this waits for Dina Example to assign it"), or that it goes to a queue.

## The admin

The admin's job is to set COAL up for the people who use it ([P149](./decisions.md)). It is a role of its own, with one seat ⚠ ([A13](./open-questions.md#people-and-access)).

- **What the admin does.** The set-up pages, at `/setup`. **Dashboards**: which cards each role sees when they open COAL ([dashboard-views.md](./dashboard-views.md#the-dashboards-page)). **The R&D route**: the steps a project goes through, who does and signs each and what each starts after ([route-page.md](./route-page.md), [P159](./decisions.md)); a step's documents stay with the VP and the R&D Head. **Assistant use**: each person's limits on the assistant, and the answers to requests for more ([ai-use.md](./ai-use.md#the-admins-page)). **WhatsApp messages**: which summaries, alerts and reminders each role gets there ([whatsapp-messages.md](./whatsapp-messages.md#what-the-admin-sets)). **Test parts**: trying the design assistant on any part, in no project ([designs.md](./designs.md#test-parts), [P170](./decisions.md)). They are the admin's only pages, with the panel in SolidWorks for the same test parts: the admin has no Dashboard, no Workstation, no tasks. To say how many people a change touches, the admin sees the roles and how many people hold each; on WhatsApp messages, how many of each role have linked a phone; and, for a change to the route, how many projects under way it reaches, as a number and never which ([P166](./decisions.md)).
- **What the admin sees of people: their use of the assistant, and nothing more.** On Assistant use the admin sees each person's name, role and what their use has cost, by day, week, month and year, and the reason someone gives when they ask for more ([P154](./decisions.md)). Never what anyone asked the assistant, or what it answered.
- **What the admin sees of COAL's content: nothing.** Every endpoint that people work with refuses the admin: projects and their status, tasks, documents, the directory, the chart, search, notifications, the widgets, the assistant. **The one exception is a test part**, which holds nothing of COAL's: the endpoints of the design panel let the admin in, and each one's record rule allows a part in no project, a chat about that part and nothing else, and the files for it. That chat has no tool that reads a record. The admin has everyone's limit there, and no bar of their own. This is one rule, not a list: "signed in" in the permission module means "any session but the admin's", so a new endpoint refuses the admin unless its rule says otherwise. The admin can read who they are, sign out, and what anyone may read without signing in (the roles, the product lines). They can't change their own account, so they can't move themselves into a seat on the chart.
- **The admin isn't a colleague.** They don't appear in the directory, the chart, search, teams or the sign-up form.
- **Making the account.** `pnpm --filter @coal/backend admin:create "<name>"`, on the computer that runs COAL; `seed:demo` makes one called *Admin*. Never at sign-up.
- **It is a placeholder like everyone's sign-in.** With name-only sign-in anyone who knows the admin's name can sign in as them, as for every account today, so COAL holds made-up data only until real sign-in ([Accounts, for now](#accounts-for-now), [A8](./open-questions.md#people-and-access)).

## Switching people for the demo

**Temporary, and gone before the hand-off ([P113](./decisions.md)).** For the demo, the **admin** account can also move between people without signing out, so one person can show what the VP, the Head and a designer each see. The admin role stays; only this switching goes.

- **Who and how.** Sign in as *Admin* (made by `seed:demo`). A circle at the top of every page, the set-up pages too, opens a list of everyone: one click takes that person's place, and the list stays there, so the admin can go from Vera to Hari to Mira, and back to the admin.
- **Only from an admin's session.** The circle appears only in a session an admin started by signing in or switching. Signing out and signing in by name gives an ordinary session with no circle, and `POST /auth/switch` refuses it.
- **As the person.** After a switch everything is done as that person, with their role and their checks: the admin has no powers of their own on the route. The switch is recorded in the audit trail under the admin (`session.switched`). The AI can never switch ([api.md](./api.md#accounts-and-profile)).
- **The chart, for the list.** While switching is on, the admin may read the org chart, since the list of people comes from it. Without it they can't.
- **One setting turns it off:** `ADMIN_SWITCHING` (off unless set). Off, nothing can switch, a session reached by switching no longer counts, and the admin only sets COAL up. The code stays small and in one place (`auth/routes.ts`, `resolveSession`, `PersonSwitcher`), so it can be removed at the hand-off ([demo-hosting.md](./demo-hosting.md#before-the-hand-off)).
- **It is a placeholder like name-only sign-in.** Real sign-in comes first ([A8](./open-questions.md#people-and-access)); nothing like this exists then.

## How access is enforced

- **One permission module** in the backend (`backend/src/modules/permissions/`) decides every "can this person see or do this?" question. Screens, APIs, lists, search, Dashboard widgets, notifications and the AI's tools all use it, so they can't drift apart.
- **Project rules.** Acting on a project takes two things. The role must be one the route names for that action *right now* (for example, only the signer approves, only the Head sends work back, and who may drop depends on which step is open). And the person must be in scope: the Board, the VP and the Head on any project, a Lead on their product line's projects, and everyone else on projects whose team they are on. A refusal names who can.
- **Comments and reasons are content.** A return comment, a send-back reason, a decision's reason and a corrective action's text are visible to people in the project's scope. Everyone else sees the status of each event and step, not the words.
- **Lists are filtered, not just checked.** Lists and searches only return what the person may see.
- **Documents** follow [the need-to-know table](#content-is-need-to-know), decided by one pure rule (`documentAccess` in `rules.ts`) that the document endpoints, file links and attachments all use. The rule's cases have their own table in `permissions.test.ts`.
- **Files** are only served through short-lived links issued after the permission check: to the uploader, or to anyone who may see a record that holds the file.
- **Refusals.** When content is restricted, the response says so and names who can see it. It never hints at the content itself. A test checks that every refusal of every permission names who can, in role names ([P103](./decisions.md)).
- **Tests.** A table of role × action × expected result (allowed or denied) runs as tests on every change (`permissions.test.ts`). A new endpoint without a rule fails the build.
- **The AI** acts as the person, with the same checks, plus extra limits ([workstation-and-ai.md](./workstation-and-ai.md#what-the-ai-may-do)).

## Later

These are planned but deliberately left out until we know more ([roadmap.md](./roadmap.md#later)):

- **Identity and administration:**
  - real authentication (company sign-in), with a way in for employees without a company email;
  - more for the admin to set up: people's accounts, the org chart, the settings (the role itself is here: [above](#the-admin));
  - the org chart kept up to date by Jayon (today it is the chart as drawn in the catalogue);
  - several roles per person.

  All of these come before other departments join.
- **Finer access control:** sensitivity labels and compartments on records and document sections, and row-level security in the database as a backstop.
- **Signing on someone's behalf:** covering a person's signatures during leave.
- **Outside access:** accounts or single-use links for outside parties, such as survey links for surgeons and accounts for test labs.
- **Auditing:** an auditor role, and a log of every view of a restricted record.
- **Leavers:** switching off people who leave, and revoking lost devices.
