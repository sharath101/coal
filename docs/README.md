# COAL: the plan

**Status:** base version 1, 18 November 2026. This plan is improved step by step; it isn't meant to be complete yet.
**Built from:** Jayon's R&D workflow (revision 2) and the two earlier plans, now in [archive/](./archive/README.md).

This is the main doc. It gives the whole picture on one page and points to the doc that holds the detail. **Start here, then read only the docs your task needs.**

---

## The plan on one page

**What COAL is.** An AI-assisted platform that runs Jayon's R&D: from the VP's product idea, step by step, to the launch. Every person sees their own work and what matters to them, and has an AI assistant to help with it. Jayon is an orthopaedic implant maker; its R&D product lines are Arthroscopy, Spine and Trauma. COAL starts with R&D and is built to grow to the whole company, about 800 employees.

**Two pages per person**, on the website first (WhatsApp and a mobile app come later):

- **Dashboard:** a few numbers that say how much work waits for me and how what I oversee is doing, with the rest one click away → [dashboard.md](./dashboard.md)
- **Workstation:** a chat assistant organised by project, where people ask questions, draft documents, assign work and sign. The same chat is on WhatsApp too, with alerts, and work given out from there: built on a made-up phone, not on a real number yet → [workstation-and-ai.md](./workstation-and-ai.md), [whatsapp.md](./whatsapp.md)

**How work moves.**

1. The VP describes an idea and says **Go**, a signed decision. COAL creates the project and opens the first steps.
2. Each step opens when its inputs are signed. Its doers get tasks, and its signer signs it off. Whoever works on a step can give others tasks at it, each with a due date: for a document it needs, or for entries of one of its documents ([roles-and-access.md](./roles-and-access.md#tasks-given-at-a-step)).
3. Checkpoints (4, 12, 18, 23) gate everything after them. Failures send work back to earlier steps as new iterations.
4. Dates come from the signed Action Plan. Late work needs a reason.

→ [workflow.md](./workflow.md)

**The AI** helps only when asked:

- it answers questions;
- turns an idea into a project;
- helps fill in Jayon's templates (Word forms kept in COAL's template library, always the approved one) by reading the form and writing into a copy of it;
- assigns work;
- explains documents before you sign, and general ideas and terms from what it knows;
- researches what published papers say on a question you ask: it finds the best ones, reads them, and tells you the answer, how sure it is and where they disagree;
- looks things up on the open web when COAL's records don't hold the answer, through a separate web assistant that sees only a general question, while the chat's Web switch is on.

It acts as you, sees only what you can see, and anything that affects other people needs your confirmation on an action card. It never signs or decides. It runs on Claude (Anthropic). → [workstation-and-ai.md](./workstation-and-ai.md)

**Signing.** Documents and decisions are signed in rows (Prepared, Reviewed, Approved), each signature tied to the exact version's hash. Until the last block it is a confirmed click; then Face ID or a fingerprint (passkeys). Everything is recorded in an add-only audit trail. → [documents-and-signing.md](./documents-and-signing.md)

**Who sees what.** Everyone sees every project's status. Content is need-to-know, by role and project team. → [roles-and-access.md](./roles-and-access.md)

**Accounts, for now.** Sign up with a name and a role; sign in with your name. This is a placeholder until real authentication is chosen, so COAL holds **made-up data only** until then. → [roles-and-access.md](./roles-and-access.md#accounts-for-now)

**How it's built.** A separate backend (its API also serves the WhatsApp chat and the mobile app later), a Next.js website, and shared TypeScript code, on PostgreSQL. Platform modules serve every department, and each department adds its own. It runs locally for now; demos use a test deployment on Railway ([demo-hosting.md](./demo-hosting.md)). → [architecture.md](./architecture.md)

**First release.** The whole route, end to end, with made-up data, on the website, with basic AI and the template library. **The initial build is done** (2 December 2026): work now comes as changes Jayon asks for, and passkey signing is the one block not built ([P135](./decisions.md)). Step-specific modules (prototypes, QC, trials, regulatory) come after, designed from Jayon's real documents. → [roadmap.md](./roadmap.md)

## Principles

These hold everywhere. If a change breaks one, raise it first.

1. **People decide; the AI prepares.** The AI never signs, decides, or sends anything outside Jayon on its own but general words: research sends only general search words that the backend checks, once a person has turned its switch on and asked ([P172](./decisions.md)), and a look on the web only a general question that the backend checks, while the chat's Web switch is on ([P119](./decisions.md)). Changes that affect others need a person's confirmation, on the website as well as on a card: no click changes something by itself ([P107](./decisions.md)).
2. **Facts come from records.** Numbers, dates, names and statuses come from the database, with their source, never from the AI.
3. **The backend enforces the rules.** Permissions, AI tiers and signatures are checked in the backend, never only in a client or in the AI's instructions.
4. **Processes are data.** Jayon's processes, starting with the R&D route, live in versioned definitions, not in code. The admin changes the R&D route on a page, and each change is a new version ([route-page.md](./route-page.md)). A change reaches a project under way only in the stages it has not started: nothing in progress is affected.
5. **Nothing important is overwritten.** Versions, signatures, decisions and the audit trail are add-only.
6. **Build from real information.** Don't design tables or rules from guesses. Mark assumptions ⚠ and list them in [open-questions.md](./open-questions.md).
7. **Keep it simple.** Build the smallest thing that works, and leave room to grow.
8. **Build for all of Jayon.** Platform code serves every department; anything specific to R&D stays in R&D's module ([architecture.md](./architecture.md#growing-to-all-of-jayon)).

## Key decisions

The full log, with reasons, is in [decisions.md](./decisions.md).

- **Scope:** R&D first, built to grow to all of Jayon, about 800 employees (D11).
- **Parts:** a separate backend, website and mobile app, with shared code (D1). Web first; the app comes in a later phase (D12).
- **Hosting:** local first; a test deployment on Railway for demos (D13, D20); the domain and production hosting are decided at the end (D13).
- **AI:** Claude (Anthropic) behind one gateway (D17, replacing D2), with limits on each person's use that the admin sets by day, week, month and year, for everyone or by role, and raises on request ([P154](./decisions.md), replacing D18's fixed US$5 a day); the Copilot SDK stands in on one development laptop for now (D19). Basic AI in the first release, only when asked (D3). The chat also comes to WhatsApp (D14).
- **The route:** since 28 December 2026 it is Jayon's own new flow, 29 steps ([D27](./decisions.md)). The admin changes it on a page, with no release: steps, who does and signs each, what each starts after, send-backs and stage names. Every change is checked (the steps form a directed acyclic graph; a step is never in a stage before a step it starts after), and is the next version ([P159](./decisions.md)). A project under way takes it from the next stage it starts, so nothing in progress changes; a step's documents stay with the step when its number passes to another ([P166](./decisions.md)).
- **Documents:** one page, kept by the VP and the R&D Head, says which documents each step has and needs, and who prepares and reviews each; the step's signer signs them off. Nothing else decides it, and a change holds for every project at once ([P134](./decisions.md), [P137](./decisions.md)).
- **Who gets a step's work:** the one person with the role on the project team; otherwise it waits for the role's lead on the org chart, who gives it to one of their people, and nobody claims it ([P164](./decisions.md)).
- **Tasks at a step:** anyone working on a project gives tasks at one of its steps. Work for someone else always has a due date, can ask for a document (kept as a source of the step, which the assistant reads) or for entries of one of the step's documents, is finished with a reason when late, and can be reopened by whoever gave it ([P140](./decisions.md), [P141](./decisions.md), [P142](./decisions.md)).
- **Templates:** a template for a document is Jayon's Word form as it is, kept in COAL's template library and added in the document's row; the AI uses the approved one every time (D15, P109).
- **Signing:** Face ID or fingerprint passkeys, with the device PIN as fallback (D4), built last (D16). A confirmed click until then.
- **Accounts:** name and position sign-up (seats from Jayon's chart), and name sign-in, for now. One admin sets COAL up and sees none of what it holds, only people's use of the assistant ([P149](./decisions.md), [P154](./decisions.md)); for the demo it also moves between people, which is temporary (D5, [P113](./decisions.md)).
- **Visibility:** project status visible to everyone (D6).
- **My team:** everyone with people below them on the org chart sees those people and how their work is going, a level at a time, and each person sees their own record; the chart alone decides who is in whose team, the Board included; no score and no ranking ([P153](./decisions.md)).
- **Dashboard:** numbers first: My work for everyone, then what the person oversees; each role's page is a view, a list of cards kept by the admin on a page, that never decides what a person may see. The admin also makes cards, from what COAL already counts: there is no free widget builder (D7, [P147](./decisions.md), [P148](./decisions.md), [P150](./decisions.md), [P151](./decisions.md)).
- **Regulatory:** reference only until we have the full picture (D8).

## The docs

| Doc | What it covers |
|---|---|
| [workflow.md](./workflow.md) | The R&D route COAL started with: its 28 steps, who does and signs each one, when each starts, checkpoints, decisions, prerequisites, rework |
| [route-page.md](./route-page.md) | The route page: how the admin changes the R&D route (steps, who does and signs each, what each starts after), the rules every change is checked against, and how a change is kept |
| [roles-and-access.md](./roles-and-access.md) | Roles, accounts, project teams, who sees what, who can do what, assigning work, task routing, enforcement |
| [dashboard.md](./dashboard.md) | The Dashboard page, My work, the project page, measures, health, deadlines and deviations, a project's milestones, notifications |
| [my-team.md](./my-team.md) | My team: who is below whom, the page for people who manage people, a person's record, the measures of people |
| [dashboard-views.md](./dashboard-views.md) | Widgets, cards and views: what each widget counts, the sizes of a card, the shape of a widget's data, the view each role starts with, and the Dashboards page where the admin keeps them |
| [workstation-and-ai.md](./workstation-and-ai.md) | The Workstation, the AI's features, tiers and action cards, the main flows, channels (website, WhatsApp, app), AI providers, safety basics, AI tests |
| [ai-safety.md](./ai-safety.md) | How the AI is kept safe, for the company and for reuse: the threats, every measure and where it lives, the exam that tests it, the day-to-day questions that show it is useful, what isn't covered, and a checklist for the next AI project |
| [research.md](./research.md) | Research in published papers: the switch, the report, how the best papers are found, ranked, read and checked, the research exam, and the phases still to come |
| [ai-use.md](./ai-use.md) | How much of the assistant each person may use: the limits, the bar everyone sees, asking for more, and the admin's Assistant use page |
| [ai-issues.md](./ai-issues.md) | Every problem reported with the assistant: what went wrong, why, the fix, and the question or test that guards it for good; how a report gets from a person to the register |
| [documents-page.md](./documents-page.md) | The Documents page: which documents each step has and needs, who prepares, reviews and signs each, changing a row, the list it started with |
| [documents-and-signing.md](./documents-and-signing.md) | Documents, the template library, versions, signature rows, step sign-off records, passkey signing, audit trail, files |
| [solidworks.md](./solidworks.md) | A plan in phases: COAL's panel inside SolidWorks, where the assistant designs with the designer, COAL keeps the design files and their versions, and drawings and checks follow. The 3D view, most of the beta and two of the three rounds of drawings are built |
| [designs.md](./designs.md) | What is built of it: a project's designs, sizes and steps, COAL's own build of a part, what can't be made yet, the assistant that designs, the panel page, the bridge to SolidWorks and the add-in |
| [threads.md](./threads.md) | Threads that are really cut, in COAL's own build and in SolidWorks: how one is told, in which order and how they are cut, how a cut proves itself, when it is only marked and what the designer reads then, what they cost |
| [drawings.md](./drawings.md) | The 2D drawing of a part by one button, on the company's own sheet: what goes on it and where, how COAL proves that no size is missing, what the designer adds, how the add-in makes it |
| [whatsapp.md](./whatsapp.md) | COAL on WhatsApp, in phases; Phase 1 is built, on a made-up phone: what each role gets from it, the phases from no business account to Jayon's own number, what may be shown, safety, how it is built, cost, risks and questions |
| [whatsapp-messages.md](./whatsapp-messages.md) | The messages: how they look, what comes at once and what waits for a summary, the page where the admin sets that for each role, choices, action cards, the menu, the assistant there, examples |
| [architecture.md](./architecture.md) | The parts, stack, growing to all of Jayon, repo layout, how the website looks, process engine, events, AI module, sign-in, jobs, security, hosting |
| [demo-hosting.md](./demo-hosting.md) | The test deployment on Railway: its pieces and settings, updating, filling and resetting it |
| [api.md](./api.md) | API conventions, every first-release endpoint with its AI tier, proposals, events |
| [data-model.md](./data-model.md) | Conventions and the first-release tables; what isn't modelled yet |
| [regulatory-notes.md](./regulatory-notes.md) | Reference only: what the rules may require, and what's needed before COAL holds official records |
| [roadmap.md](./roadmap.md) | First release scope and build order, what comes next, what's later, what's not planned |
| [quotation.md](./quotation.md) | The quotation to Jayon: the price, what it covers, the three new modules (SolidWorks connector, WhatsApp, mobile app), delivery and payment, commercial terms. An offer, not the build plan |
| [decisions.md](./decisions.md) | Every decision, with why |
| [open-questions.md](./open-questions.md) | Unanswered questions and the assumptions used meanwhile; inputs needed from Jayon |
| [glossary.md](./glossary.md) | Words and abbreviations |
| [source/](./source/jayon-rnd-workflow-rev2.html) | Jayon's workflow page (revision 2), the source of the route |
| [archive/](./archive/README.md) | The earlier plans. History, not the current plan |

## Which docs to read for a task

| If you're working on… | Read |
|---|---|
| The process engine, steps, gates or rework | [workflow.md](./workflow.md), [architecture.md § The process engine](./architecture.md#the-process-engine) |
| Changing the route: the route page, the rules a change is checked against, how a changed route is stored | [route-page.md](./route-page.md) |
| Accounts, sign-in, permissions or task assignment | [roles-and-access.md](./roles-and-access.md) |
| An API endpoint | [api.md](./api.md), plus the doc for its area |
| A database table or migration | [data-model.md](./data-model.md), plus the doc for its area |
| The Dashboard page, dates, a project's milestones, alerts or notifications | [dashboard.md](./dashboard.md) |
| My team, a person's record, who is below whom, or how people are measured | [my-team.md](./my-team.md), then [roles-and-access.md](./roles-and-access.md#the-org-chart) |
| A Dashboard widget, a card's size, or what a role's Dashboard shows | [dashboard-views.md](./dashboard-views.md), then [dashboard.md](./dashboard.md#widgets) |
| The Workstation, the AI, a tool, a prompt or a chat channel | [workstation-and-ai.md](./workstation-and-ai.md) |
| How a request is processed, step by step, and where it can stop | [workstation-and-ai.md § How a reply is made](./workstation-and-ai.md#how-a-reply-is-made) |
| AI safety: presenting it, a new AI feature, a change to instructions, tools, tiers or the model, or running the exam | [ai-safety.md](./ai-safety.md) |
| Someone reports that the assistant answered badly, or a change to the assistant that could bring an old problem back | [ai-issues.md](./ai-issues.md), then [ai-safety.md § The day-to-day questions](./ai-safety.md#the-day-to-day-questions) |
| How much of the assistant people may use: limits, the bar, requests for more | [ai-use.md](./ai-use.md) |
| Research: the switch, finding and ranking papers, the report, a source of papers | [research.md](./research.md) |
| The assistant's looks on the web: the brief, its checks, the web assistant | [workstation-and-ai.md § Looking things up on the web](./workstation-and-ai.md#looking-things-up-on-the-web), then [ai-safety.md](./ai-safety.md#7-nothing-leaves-coal-but-general-questions) |
| Which documents a step has or needs, who prepares, reviews or signs a document, or the Documents page | [documents-page.md](./documents-page.md) |
| A template or the template library | [documents-and-signing.md § The template library](./documents-and-signing.md#the-template-library) |
| Documents, versions or signing | [documents-and-signing.md](./documents-and-signing.md) |
| The 3D view of a model (a STEP file shown in COAL) | [documents-and-signing.md § The 3D view of a model](./documents-and-signing.md#the-3d-view-of-a-model) |
| A project's designs, the assistant that designs, COAL's panel in SolidWorks or the add-in | [designs.md](./designs.md), then [solidworks.md](./solidworks.md) for the plan and [solidworks/README.md](../solidworks/README.md) for the add-in |
| A thread: how it is told, cut and checked, and when it is only marked | [threads.md](./threads.md), then [drawings.md § Threads](./drawings.md#threads) for a thread on a drawing |
| The 2D drawing of a part | [drawings.md](./drawings.md), then [solidworks.md § Drawings](./solidworks.md#drawings) for what comes next |
| WhatsApp: alerts, the assistant, action cards or choices there | [whatsapp.md](./whatsapp.md), then [whatsapp-messages.md](./whatsapp-messages.md) |
| The repo setup, the stack, hosting or security | [architecture.md](./architecture.md) |
| Deploying, updating or resetting the test deployment | [demo-hosting.md](./demo-hosting.md) |
| A new department or process | [architecture.md § Growing to all of Jayon](./architecture.md#growing-to-all-of-jayon), [data-model.md](./data-model.md), [roles-and-access.md](./roles-and-access.md) |
| A new step module (prototypes, QC, testing, trials…) | [roadmap.md](./roadmap.md), [data-model.md § Not modelled yet](./data-model.md#not-modelled-yet-on-purpose), [regulatory-notes.md](./regulatory-notes.md), [workflow.md](./workflow.md) |
| What Jayon's real documents look like, step by step | `private/README.md`, on this computer only: the documents and drawings of two real projects, and which steps have none. [open-questions.md § Inputs needed](./open-questions.md#inputs-needed-from-jayon) says it in general words |
| Deciding what to build next | [roadmap.md](./roadmap.md), [open-questions.md](./open-questions.md) |
| An unfamiliar term | [glossary.md](./glossary.md) |

## Repository layout

```
coal/
  backend/   The API, process engine (database side), AI module, workers
  web/       The website
  app/       The mobile app (a later phase)
  shared/    Schemas and types, route definitions and the pure engine, widget definitions
  docs/      This plan
  private/   Jayon's files on this computer, listed in its own README.md. Git-ignored: never committed
  AGENTS.md  Rules for AI coding agents (CLAUDE.md imports it)
```

Details: [architecture.md § Repository layout](./architecture.md#repository-layout).

## Keeping the docs up to date

The docs are the plan. Keep them true:

1. **Update docs in the same change.** A change to behaviour, an endpoint, a table, the route or a decision updates its doc in the same commit or pull request.
2. **One home per fact.** Each topic lives in one doc (the map above). Other docs link to it rather than repeating it. If you find the same fact in two places, keep one and link to it.
3. **Decisions go in the log.** Add the decision to [decisions.md](./decisions.md), update every doc it affects, and update [Key decisions](#key-decisions) above if it's a key one.
4. **Answered questions are closed.** Move them to "Answered" in [open-questions.md](./open-questions.md), and remove the ⚠ wherever the assumption was used.
5. **When Jayon's route changes:** the admin changes it on the route page, with no release ([route-page.md](./route-page.md)). A change to what the page cannot change (a special rule, the engine, the rules a change is checked against) is code:
   - add the new workflow page to [source/](./source/), if Jayon sent one;
   - update the rules and their tests in `shared/src/process/`;
   - update [route-page.md](./route-page.md) and [workflow.md](./workflow.md), and record the decision.
6. **Where each kind of change goes:**

   | Change | Doc |
   |---|---|
   | New endpoint | [api.md](./api.md) |
   | New table | [data-model.md](./data-model.md) |
   | New widget, or a change to a view | [dashboard-views.md](./dashboard-views.md) |
   | New AI feature, tool or tier | [workstation-and-ai.md](./workstation-and-ai.md) |
   | A reported problem with the assistant, and its fix | [ai-issues.md](./ai-issues.md), with a guard |
   | New role or access rule | [roles-and-access.md](./roles-and-access.md) |
   | New department or process | [architecture.md](./architecture.md#growing-to-all-of-jayon), [data-model.md](./data-model.md), [roles-and-access.md](./roles-and-access.md) |
   | Moving something from "later" into scope | [roadmap.md](./roadmap.md), plus the area doc |
7. **Mark assumptions.** Put ⚠ next to anything assumed, and give it an entry in [open-questions.md](./open-questions.md).
8. **Keep docs small.** Each doc stays focused, under about 20 KB. If one grows past that, split it and update the map above.
9. **Plain language.** Short sentences, everyday words, and tables for anything with several attributes.
10. **Leave the archive alone.** Don't edit [archive/](./archive/README.md), except to fix links. Don't treat it as current. Re-check anything you take from it.
