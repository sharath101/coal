# Data model

**Read this when** you add or change a table, write a migration, or need to know where something is stored.
**Related:** [architecture.md](./architecture.md) for the stack (PostgreSQL with Drizzle), [workflow.md](./workflow.md) for what the process tables represent, [api.md](./api.md) for how data is exposed.

This is the **first-release core** only: about 40 tables. Step-specific and regulatory data is deliberately not modelled yet (see the end of this doc).

---

## Conventions

- **Keys and timestamps.** Every table has an `id` (UUIDv7), `created_at` and `updated_at`, and `created_by` where a person creates rows. Insert-only tables have no `updated_at`. The times the measures count from (when a task was made, when a signature was asked for, given or returned) are the request's clock, not the database's, so a test and the demo seed can make work that took days.
- **Where tables are defined.** Each backend module defines its own tables in its `tables.ts` (Drizzle). Migrations in `backend/migrations/` are generated from them; triggers and other SQL Drizzle can't express go in hand-written migrations there.
- **`org_id`.** Every table carries an `org_id`, with one value for now. It keeps the door open to serving other companies without a painful migration later. The permission module adds it to every query.
- **Platform and department tables.** COAL will grow from R&D to all of Jayon ([architecture.md](./architecture.md#growing-to-all-of-jayon)).
  - *Platform tables* serve every department: people, processes, tasks, documents, templates, signatures, AI, notifications and audit.
  - *Department tables* hold one department's own records. R&D's are `product_lines`, `projects` and `project_members`.
  - Department tables may point at platform tables, never the other way round. The one exception is `users.product_line_id`, the product line of a Lead or a design engineer, until the org chart replaces it ([A4](./open-questions.md#people-and-access)).
- **Processes in general.** A **process run** is one run of a process's route. For R&D, each project has exactly one run. Steps, tasks, decisions, prerequisites, milestones and documents point at the run, so other departments' processes reuse them unchanged.
- **Times.** Stored in UTC, shown in Indian time.
- **Nothing important is overwritten.** Documents, signatures, decisions and deviations are versioned or insert-only. A correction is a new row pointing at the old one. Tables marked *insert-only* can't be changed or deleted: a trigger (`coal_refuse_change`) refuses every `UPDATE`, `DELETE` and `TRUNCATE`, and in production the backend's database account will also lack those privileges.
- **Audit and events in the same transaction.** Every change writes its audit entry and its events in the same transaction as the change itself ([architecture.md](./architecture.md#events-and-live-updates)).
- **JSON for variable content.** Document content (fields and written sections), route definitions, template specifications, and proposal actions and previews are JSON columns, checked against zod schemas in `shared/`.
- **A run's state is its rows.** There is no separate state blob. The engine's state is loaded from `run_steps` (the current iteration of each step), `decisions` and `milestones` (the prerequisites recorded), and each action locks the run's row (`FOR UPDATE`), so two actions on one project happen one after the other. Tasks link to what they belong to with `subject_type` and `subject_id` (for R&D, a project), not a foreign key, so the platform's task table doesn't depend on any department's tables.
- **Two kinds of step reference.** `step_key` (for example `"13"` or `"24a"`) points at a step in the route definition. `run_step_id` points at one iteration of that step in one run.

## The core

```mermaid
erDiagram
  departments ||--o{ roles : has
  process_versions ||--o{ process_runs : "runs on"
  process_runs ||--o{ run_routes : "its own route, when it differs"
  projects |o--|| process_runs : "runs as"
  product_lines ||--o{ projects : groups
  projects ||--o{ project_members : team
  users ||--o{ project_members : is
  process_runs ||--o{ run_steps : "one per step per iteration"
  run_steps ||--o{ tasks : creates
  users ||--o{ tasks : "assigned"
  process_runs ||--o{ documents : owns
  document_types ||--o{ templates : "has versions"
  templates ||--o{ documents : "made from"
  documents ||--o{ document_versions : has
  run_steps ||--o{ document_versions : "made in"
  document_versions ||--o{ signature_requests : needs
  signature_requests ||--o| signatures : "filled by"
  decisions ||--o| signatures : "signed by"
  process_runs ||--o{ attachments : holds
  process_runs ||--o{ sources : cites
  run_steps ||--o{ decisions : records
  process_runs ||--o{ milestones : "prerequisites recorded"
  process_runs ||--o{ run_milestones : "targets set"
  tasks ||--o{ deviations : explains
  users ||--o{ proposals : "confirms"
```

In words:

- A **process run** is one run of a process's **route** (`process_versions`). For R&D, each **project** has one run.
- Each step becomes a **run step**, once per iteration, and run steps create **tasks**.
- Runs produce **documents**. A document is made from a **template** version of its type, or uploaded, and has numbered **versions**.
- A document version that needs signing gets **signature requests**, one for each row, which **signatures** fill. A step sign-off record is a document, so it works the same way. A decision is signed directly: its signature points at the decision.
- **Attachments** hang off a run and a step, document or task; **sources** too, or, with none of them, the whole project.
- **Proposals** hold actions waiting for a person to confirm them.

## Tables

### People and sessions

| Table | Holds | Key columns |
|---|---|---|
| `departments` | Jayon's departments: R&D first, and the ones R&D works with (Quality Assurance, Quality Control, Production, Marketing) | code, name, sort_order |
| `roles` | Every role: what a person may do on the route ([roles-and-access.md](./roles-and-access.md#roles)) | key, name, department_id (empty for the Board and the VP, who sit above departments), sort_order |
| `positions` | The boxes of Jayon's org chart ([roles-and-access.md](./roles-and-access.md#the-org-chart)) | key, title, role_key (the role it holds), reports_to_key (the position above it), per_product_line (seats are counted for each line), seats (empty: no limit), self_service (false for the admin), sort_order |
| `users` | Everyone with an account | name (unique, case-insensitive), role_key (the role of their position), position_key (their box on the chart; empty only for an account made before positions, until the loader places it), product_line_id (Leads and design engineers), status |
| `sessions` | Sign-in sessions | user_id, token_hash (SHA-256 of the token), device, expires_at, revoked_at, switched_by_id (the demo admin who started it by switching, [P113](./decisions.md); temporary) |

Departments, roles, positions and product lines are reference data. Their rows are listed in `backend/src/modules/org/catalogue.ts` and `backend/src/modules/rnd/catalogue.ts`, and loaded into the tables by `db:migrate` on every deploy, which also places accounts made before positions in the first position of their role that has a seat.
| `passkeys` | Devices registered for signing | user_id, credential_id, public_key, sign_count, transports, device_name, backed_up, last_used_at, revoked_at |

### Processes and the calendar

| Table | Holds | Key columns |
|---|---|---|
| `process_versions` *(insert-only)* | Each version of each process's route. The versions COAL starts with are loaded from `shared/` on deploy; from then on a version is made on the route page ([route-page.md](./route-page.md)), and the files of a route kept on the page are not loaded again. Insert-only: a version never changes, whoever made it. The R&D route is the first | key, version, department_code, definition (JSON: the route, with the steps taken off it in `retired_steps`), sha256, loaded_at, made_by (who put it into use on the page; empty for a file) |
| `process_runs` | Each run of a process. For R&D, one per project. A run starts on the latest version of its route. When the route changes it takes the new version for the stages it has not started, and its own route is kept in `run_routes` ([route-page.md](./route-page.md#projects-under-way)); each move is in the audit trail (`project.route_changed`) | process_version_id, status (active, on hold, dropped, completed, closed), stage, hold_reason, drop_reason, started_at, completed_at, planned_launch (set at Go from the default lengths, then the baseline's), forecast_launch, health (green, amber, red) and health_reasons, baseline_no (0 until the Action Plan is signed), scheduled_on (the day the dates were last worked out) |
| `run_steps` | Each step of each run, once per iteration. A send-back marks the closed iteration `reset` and adds the next; a step has one current row. When a run takes a changed route it gains a waiting row for each step it gained, and no row is removed: a never-opened row whose number left the run is set aside (`cancelled`), and nothing walks it | run_id, step_key, iteration, status (locked, in progress, in review, returned, approved, done, reset, cancelled: a step is in progress from the moment it opens, [P138](./decisions.md)), path (step 15), signers and approved_by (who must sign, and who has, where several must), opened_at, submitted_at, completed_at, reset_by_send_back_id, planned_start, planned_end, forecast_start, forecast_end and health (ok, at risk, overdue) |
| `run_routes` *(insert-only)* | The route as one run runs it, where that is no longer its version's: its own steps for the stages it had started when the route changed, and the route in use for the rest ([P166](./decisions.md)). The newest row is the run's route; a run with none runs its version's. Read in one place, `routesOfRuns` | run_id, process_version_id (the version it was joined with), definition (JSON: the route) |
| `work_calendar` | Holidays and working Saturdays | org_id, date, is_working_day, note |
| `settings` | Thresholds and timings, one JSON value per key. `schedule` holds the Dashboard's (health, reminders, escalation); missing values take the defaults in `shared/` | org_id, key, value, updated_by, updated_at |

### R&D

| Table | Holds | Key columns |
|---|---|---|
| `product_lines` | Arthroscopy, Spine, Trauma | code, name |
| `projects` | One per product idea. Its status and stage are its run's (for R&D, a completed run means launched) | code (`SPN-26-004`: product line, the year in India at the moment it is started, then the next number for that line and year), name, description, product_line_id, process_run_id, created_by |
| `project_members` | The project team. A removed member keeps their row, with `removed_at` set | project_id, user_id, role_key (their role when added), added_by, added_at, removed_at |

### Work

| Table | Holds | Key columns |
|---|---|---|
| `milestones` *(insert-only)* | Prerequisites recorded, such as material received: the facts a step waits for ([P116](./decisions.md); the route file calls them milestones) | run_id, milestone, step_key and iteration (where it counts), note, evidence_file_id, recorded_by, recorded_at |
| `decisions` *(insert-only)* | Go, checkpoint and step decisions, and hold, resume and drop | run_id, run_step_id, step_key, iteration, decision (go, checkpoint, prototypes_ok, preclinical_needed, hold, resume, drop), value, reason, decided_by. *Each decision is signed: the signature points at the decision* |
| `send_backs` *(insert-only)* | Each time work is sent back to an earlier step | run_id, from_run_step_id, from_step_key, to_step_key, reason, evidence_file_id, decided_by, reset_run_step_ids. *A send-back isn't signed; its reason is kept in the record and the audit trail* |
| `tasks` | Every task and request | run_id, run_step_id and step_key (empty for work outside a process), task_key (names a task a step makes beyond one per doer role), kind (work, review, sign, decision, corrective action, request, own), title, body, role_key, assignee_id, queue_role (the role it waits for, set while nobody has the task: its lead gives it to someone, or with no lead it is claimed from the queue; who the lead is comes from the org chart and is not stored, [P164](./decisions.md)), assigned_by, via_ai, status (open, waiting, done, declined, cancelled: an open task is under way, and nobody starts it, [P138](./decisions.md)), keep_on_reset (a send-back never cancels it: the step-20 follow-up), subject_type, subject_id and subject_label (the project, for links), done_at, handed_in_at (when the doers handed the step in: the task waits for its signer from then, and the measures stop the clock here), due_on (when it is due now: a person's new date from a deviation moves it) and first_due_on (the first due date, which never moves: the on-time rate counts it), accepted_at and decline_reason (a request's answer). Work given by hand (`POST /tasks`: own tasks, assignments and requests) has no run and no run step, so no step closes or resets it; work given at a step is found by its project (`subject_id`) and `step_key`. `wants` (nothing, document, entries) and `wants_document_type_id` say what work given at a step asks back ([P140](./decisions.md)) |
| `task_notes` *(insert-only)* | What people wrote on a task as it moved: the note it was finished with, why it was late, why it was reopened | task_id, kind (done, late, reopened), body, author_id |
| `timeline_items` | Planned dates per step and role. A `draft` is the plan being written at step 5 (replaced on each save); the VP's sign-off turns it into the `baseline` rows. Later changes are `change` rows. Baseline and change rows can't be changed or deleted (a trigger refuses it); the newest row for a step and role is the plan. The plan of a step is the earliest start and latest end across its roles | run_id, kind (draft, baseline, change), baseline_no, step_key, role_key, planned_start, planned_end, reason, recorded_by, created_at |
| `run_milestones` | A project's milestones: the targets the VP sets at Go or later ([P117](./decisions.md)). Either a route step (reached when its current iteration is signed off or done) or a title in the VP's own words (ticked off by hand); a check refuses both or neither, and a step is a milestone of a run only once. A removed one keeps its row, with `removed_at` set | run_id, step_key or title, target_date, reached_at, reached_by and note (own words only), created_by, removed_at |
| `deviations` *(insert-only)* | Late work, with the reason and the cause. A correction is a new row pointing at the old one | run_id, run_step_id, step_key, task_id, kind (late, forecast slip, rework), planned_date, new_date, reason_code, reason_text, cause_type (person, role, outside party), cause_user_id, cause_role, cause_party, recorded_by, corrects_id |
| `deviation_reviews` *(insert-only)* | The next role up confirms or corrects a deviation, once. One whose step finished in time needs none: that is worked out from the step's dates, not stored ([P168](./decisions.md)) | deviation_id, reviewer_id, outcome (confirmed, corrected), corrected_by_id (the new deviation), note |
| `deviation_comments` *(insert-only)* | Comments from the person or role named as the cause | deviation_id, user_id, body |
| `comments` | Comments on any record | target_type, target_id, author_id, body, mentions |

### Documents, templates, signatures and files

| Table | Holds | Key columns |
|---|---|---|
| `document_types` | Each row of the Documents page: a kind of document and its rules ([documents-page.md](./documents-page.md#a-row)). The rows COAL starts with are put in once from `catalogue.ts`; from then on the page is the only source, and a deploy never overwrites a row or puts one back | code, name, department_code, kind (template: made from a form; upload: any file; record: made by COAL), sensitivity (normal, budget), step_keys (the ids of its steps, not their numbers: [documents-page.md](./documents-page.md#a-row-is-filed-under-the-step-not-its-number); empty: any step), required (its step can't be submitted without it), prepared_by (role keys; empty: whoever does the step), numbering_pattern, signature_plan (JSON: rows, reviewed_by; approved_by is kept empty, because the step's signer always signs a document off), seed_key (set for a starting row, so it is put in only once), retired_at (taken off the list) |
| `templates` | The template library: every version of every document type's template ([documents-and-signing.md](./documents-and-signing.md#the-template-library)). At most one active version per type (a partial unique index) | document_type_id, version, status (draft, active, retired), name, spec (JSON; **null for a plain Word form**, which is what a template is while filling templates in COAL is parked), placeholders (JSON, the tags read from the Word file; empty for a plain form), docx_file_id, form_file_id (the blank form people download: the Word file with any placeholders emptied, or the file itself), sample_pdf_file_id, notes, added_by (empty for templates COAL loaded itself), activated_by, activated_at, retired_at |
| `documents` | Every document, on a run and a step | run_id, step_key, document_type_id, template_id (the version it was made from; empty for an upload), number (unique), title, created_by. Who signs it is not kept here: it is read from its document type when a version is submitted, and the version's `signature_requests` hold it from then on |
| `document_versions` | Each draft and approved revision. **Its content never changes** (a trigger refuses it; see below) | document_id, run_step_id and iteration (the step iteration it was made in), version_no, rev_label (given at approval), status (draft, in review, returned, approved, superseded), content (JSON: fields and written sections), content_sha256, file_id (an uploaded file), pdf_file_id, pdf_sha256, search_text (the title, fields and sections as plain text, with a full-text index for search), note, created_by, via_ai, ai_request_id (the assistant's reply that wrote it), ai_sections (the written sections it wrote that no person has changed since), carried_from_version_id |
| `signature_requests` | Each signature a version needs, in order | version_id, meaning (prepared, reviewed, approved), role_keys (anyone with one of these may sign), assignee_id (when one person is named, such as each Board member), order_index, status (waiting, pending, signed, returned, cancelled), requested_at, completed_at, returned_by, return_comment |
| `signatures` *(insert-only)* | Each signature, on a document version or a decision | request_id (empty for a decision), subject_type (document_version, decision), subject_id, content_sha256, pdf_sha256, user_id, printed_name, role_key, role_name, meaning (prepared, reviewed, approved, decision), decision, reason, method (`click` until passkeys), signed_at. *The passkey columns (intent, authenticator data, client data, assertion) come with passkeys* |
| `files` | Every stored file | storage_key, name, mime_type (from the file extension), size, sha256 (recorded when the upload completes), status (pending, uploaded), uploaded_by (empty for a file COAL made with no person behind it), scan_status (not scanned, clean, infected), origin (internal, outside), derived_from (the file it was made from: a built template's Word file points at its sample, and its sample PDF at the Word file) |
| `design_snapshots` | The 3D view COAL makes of a STEP file ([documents-and-signing.md](./documents-and-signing.md#the-3d-view-of-a-model)). One row for each file, not each version, so a version carried forward has the same view | file_id (the STEP file, unique), status (waiting, ready, failed, too_large), model_file_id (the view, a GLB in `files` with no uploader), facts (JSON: what COAL measured, the overall size in mm and the number of triangles; never what the CAD file says of itself), error |
| `designs` | A part being drawn in a project, or, with none, a part the admin is trying out ([designs.md](./designs.md)) | project_id (empty for a test part), name, brief (JSON), found (JSON: the sizes of the product it starts from), drawing (JSON: what the designer said for its [2D drawing](./drawings.md#what-the-designer-says): the sheet, the title block, the tolerances and the critical sizes, each with where it is on the part; empty until they did), put_away |
| `design_proposals` | What a part was proposed to be, and COAL's own build of it. Its shape never changes: only a size's confirmation or source, what it leaves out, what SolidWorks measured, and why its threads can't be cut are added | design_id, number, kind (part, change), title, sizes, steps, solid (the steps with every number worked out), dimensions, left_out (what was asked for and can't be made yet, in words), facts (size, volume, how much each step did and where, that its STEP file was read back, and what became of each thread; that last is left out in a part from before COAL cut threads until it has tried to, and in one that a person made from such a part while [its thread was told too loosely to be cut](./threads.md#parts-and-versions-from-before)), view_file_id, step_file_id, plain_step_file_id (the same part with its [threads](./threads.md) only marked, which its drawing is read from; empty where none was cut), built (what SolidWorks measured, the names of the threads it cut and of those it no longer tries, which COAL in SolidWorks built it, and what else that said of the part), refused (why SolidWorks could not make it, until it could), via_ai, created_at (when it was asked for, for making it takes a while) |
| `design_versions` *(insert-only)* | Each time a designer saved their files | design_id, version_no, note, proposal |
| `design_version_files` *(insert-only)* | The files of a version | version_id, file_id, role (native, step, drawing, picture) |
| `attachments` | Files and pictures on a step, document or task | run_id, step_key, document_id, task_id (exactly one of the last three), file_id, caption, added_by |
| `sources` | Sources added to a step, document or task, or to the whole project (none of the three) | run_id, step_key, document_id, task_id (at most one of the last three), kind (link, file, citation, research), title, url, file_id, note, research_id (the report it is; one source of a project at most), research_result_id (a single result kept before there were reports), added_by |

**Guards in the database** (migration 0005): `signatures` is insert-only. `document_versions` rows can't be deleted, and an update may change only a version's status and revision letter, forwards: content, files, hashes, step iteration, author and the assistant's marks (`via_ai`, `ai_request_id`, `ai_sections`; migration 0012) never change, an approved version can only become superseded, and a revision letter once given stays.

The step sign-off record is a document of type `STEP_SIGNOFF`, so it needs no table of its own.

### AI and proposals

| Table | Holds | Key columns |
|---|---|---|
| `ai_chats` | Each chat in someone's Workstation. Private to its owner | user_id, run_id (the run of the project it is about), channel (website or whatsapp; later the app), context (JSON: project, step, document, task or widget), title, has_outside_text (a file from outside was attached, or the assistant read a file kept as a source: from then on the assistant only prepares action cards), web_on (the person's Web switch, on unless they turn it off), used_web (the assistant has looked on the web: from then on it only prepares action cards) |
| `ai_messages` | Each message the person sent and each reply | chat_id, sender (user, assistant), parts (JSON: text with its citations, what the AI looked at, action cards by proposal id, looks on the web, choices to pick from), request_id (the request that wrote a reply), stopped. Tool calls are not messages: they are in `ai_tool_calls` |
| `ai_requests` *(insert-only)* | One for each reply the AI wrote, one for the title of a new chat, and one for each look on the web | chat_id, user_id, provider, model, purpose (chat, title, template, research, web, design), prompt_version, model_calls, tool_calls, input_tokens, output_tokens, cost_usd (worked out from the tokens: an estimate that measures use against the person's limits), outcome (completed, stopped, error), error_code, duration_ms |
| `ai_tool_calls` *(insert-only)* | Each tool the AI used, and each search and page read of the web assistant (endpoint `outside:web`) | request_id, tool, endpoint, tier, allowed, denial_reason, input (what it asked for, cut short), records_returned (type, id, version), proposal_id, duration_ms |
| `ai_web_lookups` *(insert-only)* | Each look on the web ([workstation-and-ai.md](./workstation-and-ai.md#looking-things-up-on-the-web)): what left COAL and what came back. Private to the person, like the chat | chat_id, user_id, request_id (the reply that asked), web_request_id (the web assistant's own request), round (1, 2, 3: which lookup of the reply it was), follow_up_of, brief (JSON: the question, what to look for, sources to prefer, sites, since), searches (JSON: as they were sent), pages (JSON: each page's tag, address, title, site, date, and whether it was read in full), report (JSON: answer, findings, not found, cautions, as COAL shaped them), status (done; partial: cut off with part of a report; failed: cut off with nothing; stopped), error (why it was cut off) |
| `ai_limits` | The admin's limits on each person's use of the assistant ([ai-use.md](./ai-use.md)): one row per period for everyone (no role), and for each role that has its own set. Every limit is per person. A new organisation starts with US$5 a day for everyone, put in once | role_key (null: everyone), period (day, week, month, year), amount_usd (null: no limit) |
| `ai_extra_requests` | A person asking the admin for more use of the assistant, and the answer. At most one waiting per person | user_id, period (the limit nearest its end when they asked), reason, status (pending, approved, declined, withdrawn), granted_usd, decided_by_id, decided_at (extra counts towards every period that holds it), note |
| `ai_use_days` | What each person's use of the assistant cost each day, Indian time: `ai_requests` added up as they are written, so the limits and the admin's totals are short sums. Filled from the earlier requests when it was added | user_id, day, cost_usd |
| `proposals` | Actions waiting for confirmation ([api.md](./api.md#proposals-and-action-cards)) | for_user_id, chat_id (the AI chat that prepared it), prepared_by_ai, from_web (prepared in a chat that used the web: the card tells the person to check its facts), version, title, actions (JSON: endpoint calls), preview (JSON: each action's summary, effects and who is told), status (pending, confirmed, rejected, expired, failed), expires_at, confirmed_at, result (what each action returned) |
| `ai_feedback` | Thumbs up or down; one per person and message, which a later rating replaces. `comment` is what the person said was wrong, kept while the rating stays the same ([ai-issues.md](./ai-issues.md#how-a-report-reaches-the-register)) | message_id, user_id, rating, comment |

### Research

Research in published papers ([research.md](./research.md)), in the platform module `research`.

| Table | Holds | Key columns |
|---|---|---|
| `research_papers` | The papers on the question: those the report shows, with their place in it and the notes made from their text, and those it only counts, with a line on what each says | run_id, rank (its place in the report; empty when only counted), place (unique in the run), title, lead (the first author), authors, journal, year, url (built by COAL), study, size, cited_by, side (which possible answer it supports), says, counted, read_in_full, notes (JSON, with the paper's own sentences), abstract |
| `research_runs` | One research: the question, how COAL understood it, and the report. Private to its owner until saved to a project | user_id, question (the person's words), understood (JSON: the question as read, and every name it is searched by), chat_id, status (queued, running, done, failed, stopped), progress (JSON), stop_asked, report (JSON), counts (JSON: found, judged), searches (JSON: each search sent, its source, how many found, when), error, request_id (the `ai_requests` row), started_at, finished_at. From before P172, unused now: terms, source_ids, since, project_id, step_key, proposal_id, brief |
| `research_sources`, `research_results` | Left from before [P172](./decisions.md): the source library, and the results a run listed. Nothing uses them; they are dropped once someone has looked at what was added to the library ([research.md](./research.md#left-over-from-the-first-version)) | |

### Notifications and platform

| Table | Holds | Key columns |
|---|---|---|
| `notifications` | Work messages and alerts, in the bell; WhatsApp takes its part from here ([below](#whatsapp)). A unique key per person stops the same message being sent twice | user_id, kind (work message, reminder, escalation, alert), event_type, topic (what it is about, as WhatsApp sorts it: new_work, to_sign, late…; `other` stays in the bell), about (JSON: the task, document or delay it is for), title, body, link, project_id, step_key, channels, dedupe_key, sent_at, read_at |
| `dashboard_views` | The Dashboards: each a named, ordered list of cards ([dashboard-views.md](./dashboard-views.md#views)). The starting ones are loaded by a seed key that never adds one twice or undoes a change. A view is taken off the list, never deleted | name, cards (JSON: each a widget, a size, and a name, a tab and filters where it has them), is_default (exactly one: the view of every role with none of its own), seed_key, retired_at |
| `dashboard_view_roles` | The view a role gets. A role with no row gets the default view | org_id + role_key (the key), view_id |
| `alerts` | *Not a table: reminders and escalations are notifications with a dedupe key (P63)* | |
| `audit_events` *(insert-only)* | Every change, signature, decision and sign-in | seq, at, actor_type (user, user via AI, system), actor_id, action, record_type, record_id, before, after, reason, request_id, prev_hash, hash. `hash` is the SHA-256 of the entry's fields, including `prev_hash` |
| `outbox_events` | Events waiting to be delivered | type, actor_type, actor_id, project_id, step_key, payload, created_at, available_at, attempts, last_error, delivered_at |
| `idempotency_keys` | Safe retries | key, user_id, request_hash, response_status (empty while the first request is still running), response, created_at |

### WhatsApp

COAL on WhatsApp ([whatsapp.md](./whatsapp.md)), in the platform module `whatsapp`. What the admin sets is one row of `settings` (key `whatsapp`); until it is saved, the starting settings in code apply.

| Table | Holds | Key columns |
|---|---|---|
| `whatsapp_links` | A person's linked phone. One phone for a person and one person for a phone, while the link lasts; an ended link keeps its row | user_id, wa_user_id (WhatsApp's hidden id), phone (when WhatsApp gives it), choice (all, fewer), paused_until, last_in_at (the 24 hours count from it), chat_id (the conversation going on), flow (JSON: what COAL has just asked), linked_at, ended_at, ended_by |
| `whatsapp_codes` | One-time codes that link a phone. One open for each person | user_id, code_hash, expires_at, wa_user_id (the phone that sent it, waiting for the yes), closed_at |
| `whatsapp_messages` | Every message, both ways, with its words: private to the person | user_id (empty for a phone nobody linked), wa_user_id, direction, external_id (counts once), message or inbound (JSON), purpose (answer, new_work, alert, summary, knock), status (waiting, sending, held, sent, failed, dropped; received, handled), about (JSON: what a reply to it means), reply_to, dedupe_key |
| `whatsapp_alerts` | A notification on its way to a phone: told at once or in the next summary. What stays in the bell has no row | user_id, notification_id, topic, together (what happened at one moment is told as one), delivery, status |
| `whatsapp_busy` | The phones being answered now, so one message is handled at a time | wa_user_id, until |

How long messages are kept is not decided ⚠ ([AI26](./open-questions.md#ai)).

## Not modelled yet, on purpose

These need real Jayon documents and answers before they can be designed well. Guessing now would create tables we'd have to undo. Until each one is designed, its step works with tasks, uploads, prerequisites and step sign-off records.

| Area | Steps | Examples of what will be needed |
|---|---|---|
| Materials and purchasing | 6, 9 | Material requirements, lots and heat numbers, raw material tests, orders, outsourced items |
| Design and engineering | 7, 8 | Parts, CAD models and drawings, critical dimensions, FEA studies |
| Prototypes and the shop floor | 10, 11, 19, 21 | Material Issue Slips, run cards and operations, machines, OEE, costing, QC inspections and measurements |
| Testing and feedback | 13 to 16 | Test requirements, requests, plans, results, surveys, pre-clinical studies, corrective-action details |
| Clinical trials | 19, 20 | Trial plans, sites, approvals, cases, follow-ups, adverse events |
| Regulatory, transfer and launch | 2a, 22 to 25 | Regulatory plans and requirements, licences, submissions, transfer packages, launch sets |
| Money | 5, 10, 21 | Budgets, costs, rates |
| Organisation | — | Org chart, outside parties, data labels |
| Other departments | — | Their own records, routes and roles, designed with each department when it joins |

When one of these is designed:

1. Start from the real Jayon documents.
2. Use the archived drafts as a starting point:
   - Madhav's table list in [archive/PLAN.md, Appendix D](./archive/PLAN.md#appendix-d--all-the-tables);
   - Sharath's in [archive/01-base-layer-plan.md, §9.4](./archive/01-base-layer-plan.md#94-tables-by-module).
3. Update this doc, [workflow.md](./workflow.md) and [roadmap.md](./roadmap.md).
