# Roadmap

**Read this when** you plan work, need to know whether something is in the first release, or are about to build something listed as "later".
**Related:** [decisions.md](./decisions.md) for why, [open-questions.md](./open-questions.md) for what's blocking.

This roadmap gives an **order, not dates**. Madhav's effort estimates and costs are in [archive/PLAN.md, Parts 10 and 11](./archive/PLAN.md#part-11--build-plan), for reference.

**Where we are:** the initial build is done (2 December 2026). Work now comes as changes Jayon asks for: [Now](#now-changes-as-they-are-asked-for). Passkey signing is the one block not built.

---

## The first release

**Goal:** the whole R&D route works end to end, with made-up data, on the website, with basic AI.

### What's in it

| Area | In the first release | Doc |
|---|---|---|
| Accounts | Sign up by name and position on Jayon's R&D chart, with seats; sign in by name (placeholder); an admin who sets COAL up, and for the demo moves between people | [roles-and-access.md](./roles-and-access.md#accounts-for-now) |
| The route | All 28 steps, checkpoints, prerequisites (recorded by hand), step 15's two paths, sending work back, hold and drop | [workflow.md](./workflow.md) |
| Tasks | Tasks from the route; assigning work, requests, role queues, comments | [roles-and-access.md](./roles-and-access.md#assigning-work-and-making-requests) |
| Access | Status visible to everyone; content need-to-know; one permission module with tests | [roles-and-access.md](./roles-and-access.md#how-access-is-enforced) |
| Documents | The template library, with each step's templates as they're provided (stages 1 and 2 first); uploads where there's no template yet; versions; PDFs; pictures and sources; virus scanning | [documents-and-signing.md](./documents-and-signing.md#the-template-library) |
| Signing | Signature rows; step sign-off records; signed decisions; audit trail. Signing is a confirmed click until the last block adds Face ID or fingerprint passkeys on the website (D16) | [documents-and-signing.md](./documents-and-signing.md#signature-rows) |
| Dashboard | The widget framework and the first widgets; the project page; dates, forecast, reminders, deviations; each project's milestones; in-app notifications | [dashboard.md](./dashboard.md) |
| Workstation and AI | Chat by project on the website, built channel-neutral for WhatsApp later; the five AI features, only when asked; action cards; Claude behind one gateway | [workstation-and-ai.md](./workstation-and-ai.md) |
| Platform | Backend, website and shared code, built to grow to all of Jayon; local setup; simple demo hosting when needed | [architecture.md](./architecture.md) |

### Build order

Each block depends on the ones before it. Within a block, the work can run side by side.

**Progress:** the initial build is done ([P135](./decisions.md)): blocks 1 (Foundations), 2 (the route), 3 (Documents and signing), 4 (Dashboard) and 5 (the Workstation and AI, parts 5a to 5j). Passkey signing, block 6, is not built: it is the last block (D16).

1. **Foundations** ✅
   - The monorepo (pnpm workspaces): `backend/`, `web/` and `shared/`; `app/` waits for its phase.
   - Linting, type checks and tests on every change.
   - Docker Compose for local work.
   - The backend skeleton: Fastify, Drizzle and migrations, pg-boss, schemas in `shared/`, OpenAPI generation, and the split into platform and department modules.
   - Departments and roles as data; name-only accounts and sessions.
   - The permission module and its test table.
   - The audit trail and the event outbox.
   - File storage.
   - The website skeleton with the Dashboard and Workstation toggle, with its text ready for translation.
2. **The route** ✅
   - The route definition (version 2) in YAML, and the pure engine, with tests for every step, rework path, branch and prerequisite.
   - Process runs and their steps, R&D projects, tasks and their routing; Go as a plain form.
   - Decisions, sending work back, prerequisites, hold and drop.
   - On the website: Go with its preview, the projects list, the project page (the route by stage, with each step's actions, team, prerequisites and activity), and My tasks.
   - Left for later blocks, as planned: documents on steps (block 3), due dates and deviations (route durations, `default_days`, arrive with the Dashboard), notifications, and signing with passkeys (sign-offs are a confirmed click until the last block).
3. **Documents and signing** ✅
   - Document types and the template library: adding, checking and activating templates (VP and R&D Head, on the Templates page, since 5j in each document's row on the Documents page); the import command for `private/templates/`; made-up sample templates for each document type until Jayon's forms arrive.
   - Documents from templates and uploads, on each step; versions, comparison and PDFs (docxtemplater and Gotenberg); the budget annex as its own need-to-know document.
   - Signature rows (Prepared, Reviewed, Approved) as a confirmed click, separation of duties, returns, revision letters; step sign-off records; signed decisions (Go included); documents carried forward when work is sent back.
   - Attachments and sources on steps, documents and tasks; virus scanning with ClamAV (optional locally, required in production).
   - On the website: the Templates page (the Documents page since 5j), documents on each step, the document page (form, versions, PDF, compare, signing), and "Waiting for my signature" on My tasks.
   - Left for later: passkey signing (the last block, D16), the signature block and seal on PDFs, the handover checklist at step 24b, and templates for each of the other steps as Jayon's documents arrive.
4. **Dashboard** ✅
   - Dates: the working calendar and settings; each step's default length in the route; due dates on every task; the Action Plan's dates written at step 5 and made the baseline by the VP's sign-off; date changes by the Head (the launch by the VP).
   - The forecast and health: each step's planned and forecast dates, the forecast launch, step and project health, worked out after every change and nightly.
   - Deviations: reason, cause and new date; a late step or task can't be closed without one; the next role up confirms or corrects; the named cause shown only to those allowed; a "rework" deviation on every send-back.
   - Notifications and live updates: work messages written from the route's templates; reminders and escalation each morning; the bell; a live stream of hints.
   - The widget framework and the first ten widgets with each role's default layout and expanded views (since replaced by the numbers-first page and views, [P147](./decisions.md)); the measures (on-time rate, days per task, sign-off turnaround, rework rate, open load); the project page's health, dates and Timeline tab.
   - `seed:demo` makes a Dashboard worth looking at in local work.
   - Left for later: the weekly digest of the exception list (with email), @mentions (with comments on steps), days per stage against plan and trend charts (with daily snapshots), and editing the settings and the calendar on a page (today: rows in `settings` and `work_calendar`).
5. **Workstation and AI** ✅ in ten parts:
   - **5a. Groundwork** ✅ `POST /tasks` (own tasks, assignments and requests by the org chart, [P111](./decisions.md)) with accept and decline, and a "Given by me" list; proposals (action cards) with preview, edit, confirm, `PREVIEW_CHANGED` and expiry; `GET /search` over projects, documents, tasks and people.
   - **5b. The AI gateway and chat** ✅ the provider adapter (Anthropic; the Copilot SDK on one laptop for now, D19; a scripted stand-in for tests), the AI tables, the tools tied to the tiers, layered instructions, budgets and logging, chats streamed over Server-Sent Events.
   - **5c. The Workstation page** ✅ three panes, citations, action cards, commands, and "Ask AI" and "Open in Workstation" from other pages.
   - **5d. The writing features** ✅ in four steps:
     - **5d-1. Templates from a sample document** ✅ attach a Word file or a text PDF in the chat; the assistant turns it into a template and an action card (editable) saves a draft template, adding the document type if there is none ([the flow](./workstation-and-ai.md#making-a-template-from-a-sample-document)). Built: the paperclip, the numbered-outline reader for Word and PDF, the placeholder editor, the plain-Word builder for PDFs, `prepare_template`, `POST /document-types`, `templates.create` at the `confirm` tier, the template card with its editor, the preview pane, and the outside-chat rule.
     - **5d-2. Drafting from the template library** ✅ *(parked with 5g)* `start_draft` and `save_draft`, the checks on numbers and the person's words, gaps, the marks on sections the assistant wrote, the draft card and the preview.
     - **5d-3. Idea to project** ✅ `preview_project` (`POST /projects/preview`), the idea card with one box for each person, and Review and Go.
     - **5d-4. Explaining and comparing documents** ✅ `read_document` reports gaps and the assistant's sections; the rules for `/brief`, comparing versions and completeness checks.
   - **5e. Safety and the test sets** ✅ the AI exam (`pnpm eval:ai`: known answers, leaks, tricks and injections on a made-up company with planted secrets, graded by code from COAL's own records, with a release bar and a baseline for each model, [how it works](./ai-safety.md#how-we-test-it)); a test that every refusal names who can help; the AI safety document, [ai-safety.md](./ai-safety.md). Moved to later: the reader with no tools for lab reports (P104).
   - **5f. Research from the source library** ✅ (asked for by the R&D Head, built before 5e; replaced on 24 Dec 2026 by [research.md](./research.md), [P172](./decisions.md)): the source library and its page (the VP, the Head and the Leads keep it), connectors for PubMed, Europe PMC, ClinicalTrials.gov, openFDA and journals by ISSN, websites through the provider's web search, links the person opens; `/research` and a card that shows the words that will leave COAL; the research assistant in the background, with only the approved words; the brief, the results and keeping them as sources of a step .
   - **5g. Templates as plain Word forms, and the assistant fills them** ✅ (asked for after the first real upload failed): a template is Jayon's Word form as it is, uploaded and approved to replace the old one; people download the blank form, or start a copy and fill it in with the assistant (`start_form`, `read_form`, `fill_form`); everything built on placeholders is parked behind `TEMPLATE_FILLING` (P109, S18) ([the flow](./workstation-and-ai.md#filling-a-form-with-the-assistant)).
   - **5h. Jayon's org chart, and the demo admin** ✅ (asked for before the demo to Jayon): positions with seats and reporting lines from Jayon's chart replace the guessed role ladder ([P111](./decisions.md), [P112](./decisions.md)); sign-up and profile choose a position, and a full one can't be taken; the People page; Team workload for managers; and a **temporary** admin that moves between people in one click, behind `ADMIN_SWITCHING`, removed before the hand-off ([P113](./decisions.md)). The made-up people have single first names.
   - **5i. Looking things up on the web** ✅ (asked for after a reviewer at Jayon found the assistant limited to COAL and its sources): the assistant writes a brief in general words (`ask_web`), the backend checks it and a separate web assistant with no COAL tools searches and reads public pages, at most twice a reply; the report comes back shaped, cited `[W1]`, and the assistant uses only what answers the person; the Web switch in each chat; facts from the web go into a form only on a card that says to check them; the assistant may also explain general ideas from what it knows ([P119](./decisions.md) to [P121](./decisions.md), [the flow](./workstation-and-ai.md#looking-things-up-on-the-web)). Built: `POST /ai/chats/{id}/web-lookups`, `ai_web_lookups`, `used_web`, the fill card (`documents.fillForm`), the web section and links in the chat, and seven exam questions on a made-up web.
   - **5j. The Documents page** ✅ (asked for after talks with Jayon kept getting stuck on which documents a step needs and whether each needs a template): one list, kept by the VP and the R&D Head and read by everyone, of what every project makes: for each document, its steps, whether the step needs it, whether it is made from a Jayon form (added and approved in the same row), and who prepares, reviews and signs it. It replaces the rules that were in code and in the route, takes the Templates page's place, and holds for every project at once; each step card shows it. It starts with what COAL understood from Jayon's workflow page, for Jayon to correct, and route version 4 no longer names documents ([P134](./decisions.md), [documents-page.md](./documents-page.md)).
6. **Passkey signing** (last, D16; not built yet)
   - Passkey registration on the website, and the signing intent: Face ID, fingerprint or Windows Hello for every signature, replacing the confirmed click.
   - One prompt signs a step's sign-off record and the step's main document together.
   - Signatures show on screen and on the PDF with name, role, meaning and Indian time.

**Demo hosting:** a test deployment on Railway runs COAL as it runs locally, with made-up data, and updates when `main` passes CI ([demo-hosting.md](./demo-hosting.md), D20).

### Done when

- **The route works end to end.** A made-up project goes from idea (Go) to launch, locally or on the demo host:
  - every step is signed with Face ID or a fingerprint on the website (after block 6; a confirmed click until then);
  - at least one send-back is exercised (13 → 7);
  - both paths of step 15 are exercised.
- **The Dashboards work.** Every role's Dashboard shows the right live data, and nobody sees content they shouldn't.
- **The AI works.** On Claude, it:
  - answers questions with citations;
  - turns an idea into a previewed project;
  - drafts documents from the active templates in the library (at least stages 1 and 2), and uses a newly activated template version straight away;
  - assigns work through action cards.
- **The tests pass.** All engine, permission and AI tests are green.

## Now: changes as they are asked for

**The initial build is done** (2 December 2026, [P135](./decisions.md)): blocks 1 to 5 of [the build order](#build-order), ending with the Documents page.

From here the work is not a planned block. It is a run of changes, large and small, that come from Jayon's people as they use COAL and from talks with them, done as they are required. The last parts of block 5 were already this kind of work: 5f to 5j were each asked for by someone at Jayon.

- **Where each change is recorded:** its decision in [decisions.md](./decisions.md), and the doc of its area, in the same change ([README.md](./README.md#keeping-the-docs-up-to-date)). This roadmap does not list every change.
- **A problem with the assistant** gets an entry and a guard first ([ai-issues.md](./ai-issues.md)).
- **A change to a step's documents** is made on the [Documents page](./documents-page.md), not in code. A change to the route itself (a step, who does or signs it, what it starts after) is made by the admin on the [route page](./route-page.md), not in code ([P159](./decisions.md)); only a change to a special rule the page does not offer is still a release.
- **Who sees what is settled last.** What every role may see of a project's content is designed with Jayon in a final discussion ([P139](./decisions.md)). What is on each role's Dashboard is not part of that any more: it is a view, kept as data ([P147](./decisions.md), [dashboard-views.md](./dashboard-views.md#views)). Until then the access rules stay as they are ([roles-and-access.md](./roles-and-access.md#content-is-need-to-know)), and screens don't label what is restricted.
- **Research, rebuilt around a switch and an answer** ([P172](./decisions.md)): phase 1, published papers, is built and waits for the VP's opinion. Next, each on a yes: products and safety problems (phase 2), then research that works for a project (phase 3) ([research.md](./research.md#the-phases)).
- **What is still planned keeps its place:** passkey signing (block 6, not built, last by D16), then the steps [after the first release](#after-the-first-release).

## After the first release

The likely next steps. Their order is decided as we learn, mostly by what the first real project will reach next.

1. **Real sign-in and admin:**
   - company sign-in, with a way in for employees without a company email;
   - more for the admin to set up (accounts, the chart, the settings); the role itself and its first page are here ([P149](./decisions.md)), and the demo's switching is removed first;
   - the org chart kept by Jayon, rather than from the catalogue;
   - several roles per person.

   This must come before any real Jayon data, and before other departments join.
2. **WhatsApp:** alerts, action cards and the AI chat on WhatsApp. Phase 1 is built, on a made-up phone ([P167](./decisions.md)). The plan, in phases, is [whatsapp.md](./whatsapp.md): its first three phases use made-up data and need neither real sign-in nor a registered business; Jayon's people come after item 1.
3. **The mobile app:** iOS and Android with Expo, push notifications, and signing with the same passkeys. It needs the final web domain.
4. **Templates run by Jayon:** company QA adds and approves templates in COAL, and the AI helps turn a raw form into a template.
5. **Step modules**, one at a time, each designed from Jayon's real documents ([data-model.md](./data-model.md#not-modelled-yet-on-purpose)):
   - sourcing (6, 9);
   - design and FEA (7, 8);
   - prototypes, run cards, QC, machines and costing (10, 11);
   - testing (13);
   - feedback and pre-clinical work (14, 15);
   - trials (19, 20);
   - regulatory work, transfer and launch (2a, 22 to 25).
6. **Ready for official records:** the checklist in [regulatory-notes.md](./regulatory-notes.md#before-coal-holds-official-records).
7. **More AI:**
   - runs that start when a task opens, following playbooks;
   - AI-written work messages and a daily briefing;
   - more research: phases 2 and 3 ([research.md](./research.md#the-phases));
   - meeting minutes;
   - the outside-document reader;
   - vector search;
   - routing by data sensitivity.
8. **Connectors:** SolidWorks (a panel where the assistant designs with the designer and COAL keeps the files: [D24](./decisions.md); the plan, in phases, is [solidworks.md](./solidworks.md); its 3D view of a model ([P165](./decisions.md)) and most of its beta ([P169](./decisions.md), [designs.md](./designs.md)) are built, and the beta waits for its first run on a real SolidWorks. It uses made-up parts; real files come after item 1), the ERP (read-only first), shop-floor tablets.
9. **Other departments,** one at a time, on the same base: their roles, routes, records, widgets and templates ([architecture.md](./architecture.md#growing-to-all-of-jayon)).

## Later

Everything deliberately left out of the first release, and why:

| Item | Why not now | Noted in |
|---|---|---|
| Real authentication, an org chart kept by Jayon, several roles per person | Not decided yet; name-only accounts and the chart as drawn let us build everything else | [roles-and-access.md](./roles-and-access.md#later) |
| Step modules (materials, design, prototypes, QC, machines, costing, testing, trials, regulatory, transfer) | Need Jayon's real documents and answers; designing from guesses creates rework | [data-model.md](./data-model.md#not-modelled-yet-on-purpose) |
| Regulatory gates beyond hand-recorded prerequisites | Need the full picture, Jayon's agreement and legal advice | [regulatory-notes.md](./regulatory-notes.md) |
| Sealed PDFs, Aadhaar eSign or DSC, identity checks and e-signature agreements | Only matter for official records, which need real sign-in first | [documents-and-signing.md](./documents-and-signing.md#later) |
| Signing on someone's behalf during leave | Needs real identity and admin | [roles-and-access.md](./roles-and-access.md#later) |
| Sensitivity labels, compartments, row-level security | The simple content rules are enough for made-up data | [roles-and-access.md](./roles-and-access.md#later) |
| AI runs that start on their own, playbooks, AI work messages and briefings | Decided: the AI runs only when asked, for now | [workstation-and-ai.md](./workstation-and-ai.md#later) |
| Meeting minutes, outside-document reader, vector search, a patents connector | Useful, but not needed to prove the base | [workstation-and-ai.md](./workstation-and-ai.md#later) |
| SolidWorks and ERP connectors, shop-floor tablets, machine data | Need Jayon's IT details and the step modules first. The 3D view of a model, the first phase of the SolidWorks plan, needed neither and is built ([P165](./decisions.md)) | [solidworks.md](./solidworks.md); [archive/PLAN.md §5.5, §5.6](./archive/PLAN.md#55-cad-the-solidworks-connector) |
| WhatsApp chat and alerts | Built on a made-up phone. Next: our own phones, a pilot, then Jayon's number | [whatsapp.md](./whatsapp.md) |
| More widgets, trends, email digest | Come with the data they need | [dashboard.md](./dashboard.md#later) |
| Cost estimates and durations | Not needed to start building; Madhav's figures are archived | [archive/PLAN.md, Part 10](./archive/PLAN.md#part-10--hosting-and-running-cost) |
| The mobile app and push notifications | Decided: web first; the app comes in a later phase (D12) | [decisions.md](./decisions.md) |
| The web domain and production hosting | Decided at the end; local and simple demo hosting until then (D13) | [architecture.md](./architecture.md#environments-and-hosting) |
| Other departments | R&D first; the base is built to grow | [architecture.md](./architecture.md#growing-to-all-of-jayon) |

## Not planned

These were in one of the earlier plans and were deliberately dropped. Reopen them only with a reason.

- **Keycloak and Cerbos:** more infrastructure than COAL needs, even at about 800 users. Real sign-in is expected to use Jayon's company accounts or a hosted sign-in service, and the backend's permission module does the rest. Cerbos can come back if the rules outgrow code.
- **A separate AI agent service and tool server (MCP):** the AI module inside the backend is enough. An MCP server may come back with the SolidWorks connector.
- **Opt-in consent for background AI:** there is no background AI for now.
- **A vault for patient identities:** patients will never be named in COAL.
- **A trial of commercial quality systems:** only if Jayon's QA team asks for one.
