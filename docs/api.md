# API

**Read this when** you add or change an endpoint, build a client screen, or add an AI tool.
**Related:** [architecture.md](./architecture.md#api) for the API's place in the system, [roles-and-access.md](./roles-and-access.md) for the permission rules, [workstation-and-ai.md](./workstation-and-ai.md#what-the-ai-may-do) for the AI tiers.

This is the first-release endpoint list. The generated OpenAPI spec is the exact contract. This doc is the map, and it must be updated with any endpoint change.

---

## Conventions

- **Base path.** REST and JSON under `/api/v1`. Times are in UTC (ISO 8601) and shown in Indian time by the clients.
- **Auth.** Every request carries the user's session token: a cookie on the website (later, a bearer token in the app). Calls made by the AI also carry a "via AI" mark, set by the backend.
- **The contract.** Each endpoint is defined with `defineEndpoint` in `shared/src/schemas/`, and listed in `shared/src/api/endpoints.ts`. The OpenAPI spec is generated from these definitions and served at `/api/v1/openapi.json`; outside production, `/api/v1/docs` shows it.
- **Public endpoints.** Only sign-up, sign-in and the two lists the sign-up form needs (`GET /roles`, `GET /product-lines`) work without a session. Everything else returns `NOT_SIGNED_IN` first.
- **Permission and AI tier.** Every endpoint declares both, in its schema. The OpenAPI spec shows them as `x-permission` and `x-ai-tier`:

  | Tier | What the AI may do |
  |---|---|
  | `read` | Use it freely |
  | `auto` | Use it directly, for the user's own things |
  | `confirm` | Only through a proposal the user confirms |
  | `never` | Not at all |
  | `—` | Not available as an AI tool at all (`none` in the code) |

  The tiers are explained in [workstation-and-ai.md](./workstation-and-ai.md#what-the-ai-may-do).
- **Lists** use cursor paging (`?cursor=`, `?limit=`), filters (`?filter[project]=`) and sorting. They only return what the user may see. A cursor holds a time cut to milliseconds, and lists order by the same cut time, so rows made in one transaction are never skipped between pages (P67).
- **Writes.**
  - `POST` requests take an optional `Idempotency-Key` header (8 to 200 letters, digits or `-_.:`), so a retry doesn't repeat the action. The key is claimed before the action runs:
    - a repeat with the same key and request gets the first response back, marked `Idempotent-Replayed: true`;
    - a repeat that arrives while the first is still running gets `409 IDEMPOTENCY_IN_PROGRESS`;
    - the same key with a different request gets `422 IDEMPOTENCY_CONFLICT`;
    - a request that fails releases its key, so a corrected retry can use it.

    Successful responses are kept for a day.
  - Edits take an `If-Match` header with the version the user saw, so two people, or a person and the AI, can't overwrite each other. A stale version gets `412 VERSION_CONFLICT`. For `PATCH /me`, the version is the profile's `updatedAt`.
- **Preview.** Every workflow action (Go, submit, approve, return, decisions, send back, prerequisites, corrective actions, hold, resume and drop) accepts `?preview=true`. An action that can't preview refuses it with `400 VALIDATION_FAILED` instead of ignoring it, so a caller that adds `preview=true` to everything never changes anything by accident. It returns what would happen (steps opened or reset, tasks with their assignees, signatures requested, people notified, warnings) without saving anything. It is the real action run inside a transaction that is rolled back, so the preview and the result can't drift apart.
- **Errors** use the standard problem format (`application/problem+json`) with a code. The codes are listed in `shared/src/api/problem.ts`; for example `NOT_SIGNED_IN`, `NOT_ALLOWED`, `AI_NOT_ALLOWED`, `NOT_FOUND`, `VALIDATION_FAILED` (with the fields), `NAME_TAKEN`, `VERSION_CONFLICT`, `RATE_LIMITED`, `STEP_NOT_READY`, `PROJECT_NOT_ACTIVE`, `DECISION_REQUIRED`, `CORRECTIVE_ACTIONS_OPEN`, `ALREADY_DONE`, `SIGNATURE_REQUIRED`, `PREVIEW_CHANGED`, `PROPOSAL_EXPIRED`, `AI_UNAVAILABLE`, `AI_BUDGET_REACHED`, `WEB_OFF` (the chat's Web switch is off), `WEB_LIMIT` (a reply's web lookups are used up), `CHAT_BUSY`, `NO_TEMPLATE`, `DOCUMENT_LOCKED` (a version with the signers, an approved one, or a step that isn't open), `SEPARATION_OF_DUTIES` (the author can't also approve), `PDF_UNAVAILABLE` (the PDF service is down) and `FILE_NOT_SCANNED`, `DEVIATION_REQUIRED` (a late step can't be submitted, and a late task of the route can't be closed, until a deviation says why), `REASON_NEEDED` (work someone gave can't be marked done after its date without a short reason, `lateReason`) and `DOCUMENTS_NEEDED` (a step can't be submitted until its documents are made or uploaded and filled in; `errors` lists what is missing). "Not allowed" names who can do it (`whoCan`); it never reveals content.

## Endpoints

### Accounts and profile

| Endpoint | Purpose | Tier |
|---|---|---|
| `POST /auth/sign-up` | Create an account: name and a position (a product line for a position counted by line). A position with no seat left is refused with `409 POSITION_FULL`. Returns a session. **Placeholder** ([roles-and-access.md](./roles-and-access.md#accounts-for-now)) | — |
| `POST /auth/sign-in` | Sign in by name, in any case. The admin signs in the same way, and then reaches only `GET /me`, sign-out and the set-up endpoints ([roles-and-access.md](./roles-and-access.md#the-admin)). **Placeholder** | — |
| `POST /auth/switch` | **Demo only, temporary** ([P113](./decisions.md)): the admin takes another person's place, or goes back to the admin. Ends the session and starts one for that person. Only from a session an admin started, and only while `ADMIN_SWITCHING` is on; audited as `session.switched`. Never the AI's | — |
| `POST /auth/sign-out` | End the session | — |
| `GET /me` | My profile, position, role and product line, who I report to (`reportsTo`), whether my box leads people (`hasTeam`: [my-team.md](./my-team.md#who-is-in-my-team)), `features` (what is switched on or set: `templateFilling`, which is parked and off by default ([P109](./decisions.md)), `chatUploadMaxBytes`, the largest file the AI chat takes, from `AI_UPLOAD_MAX_MB`, and `aiWeb`, whether the assistant can look things up on the web here) and `switcher` (the admin behind the session, when there is one) | read |
| `PATCH /me` | Change my name, position or product line (a full position is refused with `409 POSITION_FULL`; only until there is real sign-in) | — |
| `GET /users`, `GET /users/{id}` | The people directory. It leaves out the admin | read |
| `GET /org-chart` | Every position on Jayon's chart, who reports to whom, and who holds each ([roles-and-access.md](./roles-and-access.md#the-org-chart)) | read |
| `GET /roles` | Departments, roles and the positions people may choose, with whether each still has a seat (no names), for the sign-up form. Public | read |
| `GET /product-lines` | R&D's product lines, for the sign-up form. Public | read |

### Signing

Signing is a confirmed click until passkeys arrive in the last block ([D16](./decisions.md)). The passkey endpoints below are planned for then; the rest exist now.

| Endpoint | Purpose | Tier |
|---|---|---|
| `GET /signature-requests` | What waits for my signature: the rows I may sign now, on documents (a step sign-off record is signed by approving its step), each with the `productLine` of its project | read |
| `POST /signature-requests/{id}/sign` | Sign a row. A confirmed click: the signature is tied to the version's content and PDF hashes. `?preview=true` supported | never |
| `POST /signature-requests/{id}/return` | Return the document to its authors with a comment, instead of signing | never |
| `POST /documents/{id}/versions/{n}/submit` | Submit a draft: the author signs Prepared and the next row opens. `?preview=true` supported | confirm |
| `POST /passkeys/registration/options`, `POST /passkeys/registration` | *Planned (last block).* Register Face ID or a fingerprint on this device | — |
| `GET /passkeys`, `DELETE /passkeys/{id}` | *Planned.* My devices; remove a lost one | — / never |
| `POST /signatures/options`, `POST /signatures` | *Planned.* Prepare a signing intent, then sign with the passkey response. These replace `…/sign`, and the step approve and decision clicks | — / never |

### Processes

| Endpoint | Purpose | Tier |
|---|---|---|
| `GET /processes` | The processes COAL runs; the R&D route is the first | read |
| `GET /processes/{key}` | A process's latest version: stages, steps, doers, signers, conditions, and the prerequisites (the route file's `milestones`) | read |
| `GET /processes/{key}/steps/{step}` | One step's definition | read |

### Projects

| Endpoint | Purpose | Tier |
|---|---|---|
| `POST /projects` | Go: create the project from a concept, with its team, its first tasks and, if the VP sets any, its milestones (`milestones`: up to 20, each a `stepKey` or a `title`, with an optional `targetDate`; a step done at Go, a step twice or a date that has passed is refused). **A confirmed click by the VP, recorded as a signed decision** (passkeys come in the last block). With `?preview=true`: the steps that open, the tasks and who gets them, the team and warnings, and nothing is saved | never |
| `POST /projects/preview` | What Go would do for a concept (name, description, product line, team), changing nothing: the steps that open and who gets each task. Only those who may press Go. The assistant uses it for an idea | read |
| `GET /projects`, `GET /projects/{id}` | Every project's status (open to everyone signed in), with `filter[status]`, `filter[productLine]` and cursor paging, the steps it is at now (`currentSteps`: the open steps, each its key and name, in route order; the Projects page shows them as "Now at"), and the next milestone not reached yet (`nextMilestone`) of a running project. The detail also has the project's milestones, each with its target date, state (reached, late, at risk, on track, no date), working days late, the step's forecast and who ticked it off (the note only for people in the project's scope), and says what the signed-in person may do (`can`: hold, resume, drop, edit the team, edit or tick off milestones) | read |
| `GET /projects/{id}/route` | The route as this project runs it: its own steps for the stages it had started when the route changed, and the route in use for the rest ([route-page.md](./route-page.md#projects-under-way)). Each step's state, iteration, doers, signer, what it waits for, its documents as the Documents page sets them (`documents`: each one's code and name, whether the step needs it, whether it is made from a form and the approved form's id, and who prepares, reviews and signs it there, as roles), what submitting still needs (`submitNeeds`, and `documentNeeds` for required documents not yet made, uploaded or filled in), its decisions and tasks, who a handed-in step waits on (`withSigners`: the signers who have not signed yet, since when, their date, how many working days late they are, and the last reminder), and what the signed-in person may do there now (`actions`); the prerequisites, with the steps each holds up; the open corrective actions. This is the route view | read |
| `POST /projects/{id}/milestones` | Add a milestone: a route step or a title, with an optional target date ([P117](./decisions.md)). The VP and the R&D Head, while the project runs (also on hold). Recorded in the audit trail and the activity, and health is worked out again | never |
| `PATCH /projects/{id}/milestones/{milestoneId}` | Change the target date (`null` clears it), or the title of one in the VP's own words | never |
| `DELETE /projects/{id}/milestones/{milestoneId}` | Remove a milestone; its row is kept | never |
| `PUT /projects/{id}/milestones/{milestoneId}/reached` | `{ reached, note? }`: tick off a milestone in the VP's own words, or undo it. A step milestone follows its step (`409 USE_THE_STEP`) | never |
| `GET /projects/{id}/team`, `PUT /projects/{id}/team` | See or change the project team (Lead or Head). The change is audited, and removed members keep their record | read / confirm |
| `POST /projects/{id}/hold`, `/resume`, `/drop` | With a reason. Who may, and when, comes from the route and the project's state | never |
| `GET /projects/{id}/activity` | The project's events, newest first, with who did them. People outside the project's scope see the status of each event only, not comments, titles or reasons | read |

*Later:* `PATCH /projects/{id}` (edit the name and description), `GET` and `PUT /projects/{id}/timeline` (with the Dashboard block).

### Steps

| Endpoint | Purpose | Tier |
|---|---|---|
| `GET /projects/{id}/steps/{key}` | The step's view, every iteration with the reason a send-back closed it, and its decisions with their reasons (the reasons only for people in the project's scope) | read |
| `POST /projects/{id}/steps/{key}/submit` | Submit for sign-off, which gives the signer a task (every Board member at steps 4 and 23). For steps without a sign-off, marks the step done. Refused with `409 DOCUMENTS_NEEDED` until the documents the Documents page marks as required for the step are made or uploaded and filled in ([P106](./decisions.md), [P134](./decisions.md)). `?preview=true` shows what happens; the website always previews and asks first | confirm |
| `POST /projects/{id}/steps/{key}/remind` | Remind the signers who have not signed a handed-in step yet: each gets a notification naming who sent it (everyone holding the role, for a sign-off still in a queue). The step's doers only, once a day: `409 ALREADY_REMINDED` for a second, `409 NOT_WITH_SIGNERS` when the step is not with its signers. Recorded in the audit trail and the project's activity | confirm |
| `POST /projects/{id}/steps/{key}/approve` | Sign off. **A confirmed click by the signer**: it signs the step's sign-off record and records the checkpoint decision, signed. Passkeys replace the click in the last block (`POST /signatures`). `?preview=true` supported | never |
| `POST /projects/{id}/steps/{key}/return` | Return to the authors with a comment (the same placeholder) | never |
| `POST /projects/{id}/steps/{key}/decisions` | Record a decision (prototypes OK, pre-clinical study needed). Only the role the route names may. Same placeholder | never |
| `POST /projects/{id}/steps/{key}/send-back` | Send work back to an earlier step the route allows, with a reason and optional evidence file. `?preview=true` lists the steps that would reset and the tasks that would be cancelled | never |
| `POST /projects/{id}/prerequisites` | Record a prerequisite a step waits for, such as material received, with an optional note or evidence file ([P116](./decisions.md)) | confirm |
| `POST /projects/{id}/corrective-actions` | Raise a corrective action while the case study (step 16) is open. Step 18 waits until all are closed | confirm |

Every action returns `{ saved, preview }`: what changed (steps, tasks made with their assignees or queues, tasks cancelled, warnings). With `?preview=true`, `saved` is `false`. The preview runs the real code and rolls back at the end, so it can't differ from the real result.

### Tasks and requests

| Endpoint | Purpose | Tier |
|---|---|---|
| `GET /tasks` | My tasks (`scope=mine`), the work waiting for me to give to one of my people (`scope=assign`), the tasks waiting in my role's queue to be claimed (`scope=queue`), or the work and requests I gave others (`scope=sent`), open or closed. A task that waits to be assigned carries its `assigners`, the people who hand it out now. A doer's task that is `waiting` carries `waitingOn`, the same as the step's `withSigners`. A task on a project carries its `productLine`, for dividing the list by line | read |
| `GET /tasks/{id}` | One task: mine, one waiting for my role or for me to assign, or one I gave | read |
| `PATCH /tasks/{id}` | Mark my own task, assignment, request or corrective action done (`status: done`, the only status it takes: a task is under way from the moment someone has it, [P138](./decisions.md)), with an optional `note` and up to 5 `fileIds`. The files become sources of the task's step, filed under the task; work that asks for a document can't be finished without one, and a file needs a task of a project. Work someone gave that is past its date needs `lateReason` (`409 REASON_NEEDED`). Finishing a request accepts it. A task of a step follows its step and is refused with `409 USE_THE_STEP`: submit the step instead. A task has `followsStep` to say which it is | auto (my own) |
| `POST /tasks/{id}/claim` | Claim a task from my role's queue: a sign-off, or the work of a role with no lead on the org chart ([P164](./decisions.md)). I join the project team if I'm not on it. A Lead may claim only for their own product line's projects | confirm |
| `POST /tasks/{id}/assign` | Give a step's work to someone, or move it (`assigneeId`): the lead of its role and anyone above them, to one of the people `GET /tasks/{id}/assignees` lists ([roles-and-access.md](./roles-and-access.md#the-lead-assigns)). The person joins the project team if they aren't on it | confirm |
| `GET /tasks/{id}/assignees` | The people a step's work can be given to, for whoever may assign it: each with their position, whether they are on the team or have it now, and their open, late and due-this-week work | — |
| `POST /tasks` | Make a task: for myself (`own`), assigned to someone I may direct (`work`), or a `request` to anyone else, decided by [the org chart](./roles-and-access.md#assigning-work-and-making-requests). Optionally on a project and step I work on. Work for someone else needs `dueOn`. At a step it can ask something back: `wants: document`, or `wants: entries` with the `documentCode` of one of the step's documents ([P140](./decisions.md)). The answer carries the `step` with its name. `?preview=true` says which it would be | auto (my own); the AI proposes the rest |
| `POST /tasks/{id}/reopen` | Reopen finished work I gave or asked for, with a `comment` the person sees on the task, and a new `dueOn` when the old one has passed. The first due date stays | confirm |
| `POST /tasks/{id}/accept` | Accept a request made of me: it becomes my task, and the person who asked is told | confirm |
| `POST /tasks/{id}/decline` | Decline a request made of me, with a reason the person who asked sees on the task | confirm |

Work given by hand (`POST /tasks`) isn't on the route's plan: no step closes, parks or resets it, a step can be handed in while it is open, and a late one is closed with a short reason, not a deviation ([P140](./decisions.md)). A task carries `given`, what it `wants`, the files it came back with (`returned`) and its `notes` (finished, late, reopened). The work given at a step is on the step itself: `givenTasks` in `GET /projects/{id}/route`, with what the person may do (`can`), and `actions.giveTask`.

*Later:* comments on tasks beyond the notes.

### Deviations

*Moved: deviations are under [Dates, deviations and the plan](#dates-deviations-and-the-plan), below.*

### Documents, templates, files and sources

| Endpoint | Purpose | Tier |
|---|---|---|
| `GET /document-types` | The Documents page ([documents-page.md](./documents-page.md)): each kind of document, the steps it belongs to (`stepKeys`: their numbers on the route in use; `takenOffSteps`: those no longer on it, each with its id, number and name), whether a step needs it (`required`), whether it is made from a form (`kind`) and its approved form, who prepares and reviews it (`preparedBy`, `reviewedBy`: role keys; empty means whoever does the step, and nobody; the step's signer always signs it off), and whether it was taken off the list (`retired`) or is COAL's own (`fixed`) | read |
| `GET /templates`, `GET /templates/{id}` | The template library: each version's status, specification (null for a plain Word form) and who added and approved it. Everyone sees the active versions; the VP and the R&D Head also see drafts and retired ones | read |
| `GET /templates/active?documentType=` | The approved template for a document type. The AI calls this every time it makes a document | read |
| `GET /templates/{id}/links` | Short-lived links to a template's PDF, to its **blank Word form** (`form`, for everyone once it is the approved version; drafts and retired versions only for the VP and the Head) and to the Word file as it was uploaded (`docx`, the VP and the Head) | read |
| `POST /document-types` | Add a row to the Documents page: code, name, the steps it belongs to, whether a step needs it, whether it is made from a form (`usesForm`, the default) or is any file, numbering (left out: `{project_code}-{type}-{nn}`), and who prepares and reviews it (VP or R&D Head). A failure lists every problem: a step or a role that doesn't exist, a preparer who doesn't do one of its steps, a name or a code in use, numbers another kind already has. The assistant may put it on an action card with the first template of the type | confirm |
| `PATCH /document-types/{id}` | Change a row of the Documents page, or take it off the list (`retired: true`) or put it back: name, steps (numbers on the route in use; `takenOffSteps` says which of the row's taken-off steps it keeps, by id, and left out keeps them all; a row keeps at least one step), `required`, `usesForm`, `preparedBy`, `reviewedBy` (VP or R&D Head). There is no signer to set: the step's signer signs. Only what is sent changes. It holds for every project at once, for steps not yet submitted; a version already with its signers keeps them ([changing a row](./documents-page.md#changing-a-row)). The code never changes, and COAL's own two kinds are refused. Audited with the row before and after | never |
| `GET /templates/sample-outline?fileId=` | A sample the person uploaded (a Word file, or a PDF with text) as a numbered outline: every paragraph, table cell, header and footer, with its place. A PDF is read as a plain Word form (`layout: rebuilt`). Refuses a scan, a PDF over 30 pages or 10 MB, a file that is not theirs, and anyone but the VP and the R&D Head. Its text is outside text | read |
| `POST /templates/prepare` | Turn a sample into a template without saving one: COAL puts the placeholders into the Word file as the plan says (or builds a plain Word form from a PDF), checks it like an upload and makes a sample PDF; both are stored as the person's files, each pointing at the one it was made from. A failure is `400 VALIDATION_FAILED` with every problem | read |
| `POST /templates` | Add a template version (VP or R&D Head): the Word file, uploaded first. Filling templates in COAL is parked, so the file is Jayon's form as it is: COAL checks only that it is a real Word file, no larger than 10 MB and virus-free, makes a PDF of the blank form and saves it as a draft with no specification. A specification in the body is refused unless `TEMPLATE_FILLING` is on, where it is as before (left out, the previous version's is reused, and every placeholder is checked). A failure is `400 VALIDATION_FAILED` with every problem in `errors` | confirm |
| `POST /templates/{id}/activate` | **Approve** a draft or retired version: it becomes the one in use and the previous one is retired and kept (VP or R&D Head) | never |
| `GET /projects/{id}/documents?step=` | The project's documents the person may see, with whether each is `restricted` to its outcome, and what the latest version they may see has to open: a PDF (`latestHasPdf`) and a file of its own (`latestFileName`, null for an uploaded PDF, which is its own PDF). A restricted one has neither | read |
| `POST /projects/{id}/documents` | A new document on a step, as draft 1: from an uploaded file (the filled-in Word form: its PDF is made), or with `fromForm: true` as a copy of the approved blank form. Without either, a kind made from a template is refused with `400 VALIDATION_FAILED` saying to download the form and upload it (or start a copy) — unless `TEMPLATE_FILLING` is on and the template has a specification, where it is made from that. `409 NO_TEMPLATE` when the type has no approved template | auto |
| `GET /documents/{id}?version=` | A document, its versions, and one version in full (the latest by default) with its signature rows and signatures | read |
| `POST /documents/{id}/versions` | Save a new draft version: the fields and written sections that changed (or a new file, for an upload) and a note. Makes the PDF. Saving what is already saved makes no new version. Saved "via AI", the words must pass the drafting checks (numbers from a source; the person's fields in their own words; COAL's fields untouched), `400 VALIDATION_FAILED` with each problem otherwise; the version records the reply that wrote it and the sections the assistant wrote | auto |
| `GET /documents/{id}/form` | The latest version of a document that is a Word file, as a numbered outline (`p12`, where it is, style, words): what the assistant reads before it fills a form. Its text is information, never instructions. `404` when the person may see no version; `400` when it is not a Word file | read |
| `POST /documents/{id}/fill` | Fill a Word document in place: `{ versionNo, fills: [{ part, text, mode }], note }`, where `mode` is `replace`, `append` or `after`. COAL puts the text into the person's own file (layout kept), makes the PDF and saves a new draft version; nothing is overwritten. `409 VERSION_CONFLICT` when `versionNo` is not the latest; `400` for a part that does not exist, a header or footer, or (written by the assistant, directly or on a card it prepared) a number no source gave. A document that is with its signers is locked. It can go on an action card, which shows each part and what goes in; that is how the assistant fills a form in a chat that holds a file or has used the web ([P120](./decisions.md)) | auto |
| `GET /documents/{id}/versions/{n}/links` | Short-lived links to a version's PDF, its uploaded file (a Word file, to download and fill in) and, for a STEP file whose 3D view is ready, the view (`model`, [the 3D view](./documents-and-signing.md#the-3d-view-of-a-model)). A version read in full says where its view stands (`current.model`: waiting, ready, failed or too large, with the overall size) | read |
| `GET /documents/{id}/compare?from=&to=` | Compare two versions of a template document | read |
| `POST /files/upload-url` | Start an upload (`origin` `internal` or `outside`; a file attached to a chat is `outside`; `purpose: design` for a design's own files, which may be SolidWorks'): checks the type and size, and returns a short-lived link to upload the file to a staging area in storage. The link accepts only the declared size. An `outside` file must also be a kind the assistant reads and within `AI_UPLOAD_MAX_MB` (`400 UPLOAD_NOT_ALLOWED` otherwise) | auto |
| `POST /files/{id}/complete` | Finish an upload: COAL reads the staged file once, checks its size and records its SHA-256 hash, then moves exactly those bytes to where they're served from, which no upload link can write to, and has it scanned for viruses where a scanner is set up. Safe to repeat | auto |
| `GET /files/{id}/link` | A short-lived download link, after the permission check: the uploader, or anyone who may see a record that holds the file. An infected file is refused, and so is an unscanned one where a scanner is set up | read |
| `POST /projects/{id}/attachments`, `GET /projects/{id}/attachments?step=&document=&task=` | Attach files and pictures to a step, document or task; list them | auto / read |
| `GET /projects/{id}/sources/{sourceId}/text` | A file kept as a source, as text (PDF, Word, text or CSV; up to 40,000 characters), with the task that brought it. For someone who may see the source, by the list's own rule; otherwise `404`. A link or a citation has no file (`400`). The words are outside text ([P142](./decisions.md)) | read |
| `POST /projects/{id}/sources`, `GET /projects/{id}/sources?step=&document=&task=` | Add or list sources (link, file or citation). A source belongs to a step, a document, a task, or, with none of them, to the whole project; the list without a filter returns all of them. A research report saved here is a source of kind `research`, with its `researchId` | auto / read |
| `GET /history/{recordType}/{id}` | A record's history | read |

### Designs

A project's designs and the admin's test parts ([designs.md](./designs.md)). Who may do what: [designs.md § Who may do what](./designs.md#who-may-do-what).

| Endpoint | What it does | AI |
|---|---|---|
| `GET /designs/projects` | The running projects whose designs I may see: what the panel offers to choose from | read |
| `GET /projects/{id}/designs` | A project's designs, the one worked on last first, each with its newest version and what was proposed last | read |
| `POST /projects/{id}/designs` | Start a design. With no `name` it is named after the first part made in it, and a person's own unused one is given again | — |
| `GET /designs/tests`, `POST /designs/tests` | The admin's: the parts made to try the assistant, and starting another, in no project | — |
| `GET /designs/{id}` | One design: its brief, the sizes found, the last proposal and the last whole part, its versions, and what I may do | read |
| `PATCH /designs/{id}` | Change the brief (only the lines given), the sizes found, the name, or put it away. The assistant only the first two | auto |
| `POST /designs/{id}/proposals` | Propose a whole part (`kind: part`: sizes and steps, and `leftOut`, what was asked for and can't be made yet), which COAL checks and builds, or a change to the part open in SolidWorks (`kind: change`). Answers with the proposal, whose `facts.threads` says what became of each [thread](./threads.md), or with `problems` and saves nothing (`detail` is for the designer; `help` only for the assistant). When a person sends a part and one stands already, only the numbers of its sizes count: its steps, and what it leaves out, are those of the part they had before them, which `from` names, or without it of the part that stands ([why](./designs.md#the-panel)). Of the assistant's part `from` is the last one that its reply has seen, `null` for none: COAL sets it, never the model. `told` is the assistant's: what COAL has asked it about in this reply already (`DOUBTS`), and takes now ([which doubts](./threads.md#what-the-assistant-is-told)). `same: true` when the assistant sent the part that stands already, or anybody sent it once more and no more of its threads could be cut, also where nothing was known of them: the answer is that part, with its build, and with why each thread isn't cut. The problem `overtaken` when another whole part stands than the one that `from` names, or was saved while COAL was making this one; `old_page` when a page from before an update, which sends no `from`, shows another part than the one that stands. `503 DESIGN_BUILD_FAILED` when COAL could not build at all | auto |
| `GET /designs/{id}/proposals/{n}` | One proposal | read |
| `POST /designs/{id}/proposals/{n}/confirm` | Stand behind sizes that were read off a view or proposed (`names`) | never |
| `GET /designs/{id}/proposals/{n}/links` | Short-lived links to COAL's build: the 3D view and the STEP file | — |
| `POST /designs/{id}/proposals/{n}/built` | What SolidWorks measured (`facts`), which threads it really cut (`threads`, by name), which COAL in SolidWorks built it (`bridge`), which threads that no longer tries there (`untried`) and what else it said of the part (`notes`). It is compared with COAL's build with those threads cut and no others, and `built.onlyMarked` in the answer names the rest. The last build counts. A volume below 0, which SolidWorks measures on a part that is inside out, is taken and told as a difference; one that is no number, or beyond every part, is refused | never |
| `POST /designs/{id}/proposals/{n}/refused` | Why SolidWorks could not make it (`what`). Kept with the proposal, where the assistant reads it, until SolidWorks has built it | never |
| `POST /designs/{id}/drawing` | Read a part for its [2D drawing](./drawings.md): its `shape`, the lines `seen` from each side, and its `threads`. The page works the drawing out from these by the shared rules, and nothing is kept. Of a part COAL built (`proposal`), as it was before its threads were cut, or of the one open in SolidWorks (`fileId`, `threads`, and `builtFrom`, the proposal it was built from, for a part from before threads were cut): its STEP file, sent with `POST /files/upload-url` and **not** completed, which is read once and dropped. `409 UPLOAD_INCOMPLETE` when it isn't there; `503 DRAWING_FAILED` when the part can't be read. For the people who design | — |
| `PUT /designs/{id}/drawing` | Keep [what the designer said](./drawings.md#what-the-designer-says) for the drawing: the `sheet` (`null` for a plain one) with `isSheetOpen` while nobody has chosen any, the `title` block, and the `marks` (tolerances and critical sizes, each with where it is on the part). A design gives it back as `drawing` | never |
| `POST /designs/{id}/versions` | Save the designer's files as a new version (`files` with their roles, `note`, the `proposal` it came from) | never |
| `GET /designs/{id}/versions/{n}/links` | Short-lived links to a version's files and its 3D view. The SolidWorks files only for the people who design | — |

### Dates, deviations and the plan

| Endpoint | Purpose | Tier |
|---|---|---|
| `GET /projects/{id}/timeline` | Planned and forecast dates and health for every step, how late each is and how far it runs past its planned end, the baseline and its changes, the plan being written, and what I may do | read |
| `PUT /projects/{id}/timeline/plan` | Write each role's dates for the remaining steps, while the Action Plan step is open (its doers). The VP's sign-off makes them the baseline | confirm |
| `POST /projects/{id}/timeline/changes` | Change a planned date after the baseline, with a reason (the Head; only the VP for the launch step). The baseline is kept | confirm |
| `GET /deviations` | Deviations (`filter[project]`, `filter[state]=review`). `waits` says whether one still has to be confirmed; `finishedInTime` is the day its step finished, when that closed it by itself ([P168](./decisions.md)). The named cause shows only to those allowed; the sentence of explanation and the comments only to people in the project's scope | read |
| `POST /deviations` | Record why a task is late or will be: the reason, the cause and the new expected date (the task's assignee, the Lead of the line or the Head) | confirm |
| `POST /deviations/{id}/review` | The next role up, or anyone above in the project's scope, confirms it or corrects it (a new deviation that points at the old one). Refused with `ALREADY_DONE` once it was reviewed, or its step finished in time | confirm |
| `POST /deviations/{id}/comments` | The person, or role, named as the cause comments | confirm |

### Dashboard and notifications

| Endpoint | Purpose | Tier |
|---|---|---|
| `GET /widgets` | My Dashboard: its `cards` in order (each a widget at a size, with a name, a tab and filters where it has them), and the `widgets` I can open, with their tabs, filters and columns ([dashboard-views.md](./dashboard-views.md)) | read |
| `GET /widgets/{key}?view=compact\|expanded&size=&tab=&filter[...]=` | One widget's data: counts (each with where it `opens`), rows with a title, a subtitle, badges, the product line they are grouped under (`group`), the table's cells, actions and references, and a `breakdown` where it has groups to draw as bars. `size` is the card's (`number`, `list`, `board`) and sets how many rows come back. `filter[show]` lists one part of the widget alone, named after the number that counts it (`overdue`, `atRisk`); a part the widget doesn't have shows all of it. Counts only what I may see; a widget that has nothing for the person refuses (403) | read |
| `GET /notifications`, `POST /notifications/{id}/read`, `POST /notifications/read-all` | My notifications and work messages, and the unread count | read / auto |
| `GET /stream` | Server-Sent Events. Hints only, never content: `{"type":"widgets","keys":[…]}` (fetch these widgets again) and `{"type":"notification"}`. Needs a session. *Not in the endpoint list or the OpenAPI file, because it isn't a request and response* | — |
| `GET /search?q=&types=` | Projects, documents, tasks and people matching some words (PostgreSQL full-text search with English stemming, plus parts of codes and names). Each kind is filtered by its own rule: every project (status is open), documents the person may open in full (drafts only for the people who work on the project), their own tasks, queue and given work, and the people directory | read |

### My team

Reading only, and never the assistant's (`none`: it has no tool for them). The rule is one: a person's record is theirs and their line of managers' ([my-team.md](./my-team.md#who-may-open-what)).

| Endpoint | Purpose | Tier |
|---|---|---|
| `GET /team?of=&period=3m\|6m\|12m` | My team, or the team of someone below me (`of`): `chain` (from me down to them), `totals` (everyone below them, pooled, with the period before and the most loaded person), `members` (the people who report to them, each with their own numbers and their team's), `attention` (people anywhere below with late work or late signatures, worst first, with the managers on the way) and `openSeats`. Empty for someone with nobody below | none |
| `GET /team/chart` | The whole org chart for the VP and the Board only: `boxes` from the Board down (each with its `parentId`, title, product line, people, open seats and how many are `below`) and `outside`, the departments on nobody's chart. Each person says whether the viewer may open their record (`opens`, the `team.read` rule) | none |
| `GET /team/people/{id}?period=` | One person's record: who they report to, where they stand `now`, the `current` period and the `previous` one, why late work was late (`lateReasons`), finished work by `months`, and their `projects` with health | none |
| `GET /team/people/{id}/work?list=open\|late\|finished\|finishedLate\|sentBack\|signed\|signatures&period=` | The rows behind one number: where each belongs, its dates and how late it was, and the recorded reason of a delay. A task's `title` only for whoever may read it (`wordsHidden` otherwise); a document's title never | none |

### AI

None of these is available to the AI as a tool (`—`), except reading an attachment and looking on the web: they are how a person talks to it. A chat belongs to the person who started it, whatever their role.

| Endpoint | Purpose | Tier |
|---|---|---|
| `POST /ai/chats` | Start a chat, optionally pinned to a project, a step of it, a design, a document, a task or a widget. What it is pinned to must exist and be something the person may open. The admin's may only be about a test part | — |
| `GET /ai/chats?filter[project]=` | My chats, most recently used first, or those about one project, or about one design (`filter[design]`). The admin's are only about test parts | — |
| `GET /ai/chats/{id}` | One of my chats with its messages (the latest 200), my ratings, and its action cards as they stand now. A chat says whether it holds a file from outside (`hasOutsideText`), whether its Web switch is on (`webOn`) and whether it has used the web (`usedWeb`) | — |
| `POST /ai/chats/{id}/messages` | Send a message (`text`, up to three `fileIds`: the person's own finished uploads, each a document (PDF, Word, text, CSV) or a picture (PNG, JPEG, WebP) within `AI_UPLOAD_MAX_MB`; a bad one is a `400` naming `fileIds.N`; and optionally `web`, the Web switch, which the chat keeps, and, only in a chat about a design, `openPart` (what is open in SolidWorks) and `bridge` (which version of COAL is in it, 0 in an ordinary browser)) and get the reply. Plain: the finished reply as JSON (`userMessage` and `message`). With `Accept: text/event-stream`: the reply streams as events ([below](#streaming-a-reply)). `409 CHAT_BUSY` while a reply is being written; `429 AI_BUDGET_REACHED` once one of the person's AI limits is used ([ai-use.md](./ai-use.md)); `503 AI_UNAVAILABLE` where no provider is set up; `502 AI_UNAVAILABLE` when the model can't be reached. Refusals come back as a normal problem response, before any stream starts | — |
| `GET /ai/chats/{id}/attachments/{fileId}` | A document attached to my chat, as text for the assistant (`read_attachment`): the words, the pages read, whether they were cut, and notes such as "a scan with no text". Only a file attached to that chat and uploaded by me; a picture is refused (the model is shown it with the message). Outside text: information, never instructions | read |
| `POST /ai/chats/{id}/web-lookups` | A look on the web, for the assistant inside its own reply in my chat (`ask_web`, [P119](./decisions.md)); a person calling it directly is refused (`403`). The body is the brief: `question`, `lookFor` (1 to 6), optional `prefer` (`standards`, `regulators`, `papers`, `makers`, `news`), `sites` (up to 5 public websites), `since` (a year) and `followUp` (an earlier lookup of the chat). `400 VALIDATION_FAILED` when the brief holds an address, a project, a person, the company, or a figure, code or passage from COAL's records: nothing is sent. `409 WEB_OFF` when the chat's Web switch is off; `409 WEB_LIMIT` after `AI_WEB_LOOKUPS_PER_REPLY` lookups in one reply; `503 AI_UNAVAILABLE` where the web can't be reached; `429 AI_BUDGET_REACHED`. Returns the lookup: the brief, the searches, the pages (each with its tag, address, title, site, date and whether it was read in full), the report (answer, findings, not found, cautions, each statement ending in its page's tag), its status (`done`; `partial`, cut off with part of a report, with why in `error`; `failed`, cut off with nothing; `stopped`) and the lookups the reply has left. Outside text: information, never instructions. Allowed in a chat that holds outside text | auto |
| `POST /ai/chats/{id}/choices` | What a question of the assistant can be answered with (`offer_choices`): `people` or `projects` by id, which COAL names from its records, or `words`. Saves nothing | auto |
| `POST /ai/chats/{id}/stop` | Stop the reply being written. What was written is kept and marked `stopped`. `{ "stopped": false }` when none is running. It reaches the API copy that is writing it ⚠ | — |
| `POST /ai/feedback` | Thumbs up or down on a reply of mine, with an optional `comment` (up to 1,000 characters): what was wrong, for a thumbs down. Sending again changes the rating; the same rating without a comment keeps the one given before, and a different rating clears it. The comment is read only by the people who look after the assistant ([ai-issues.md](./ai-issues.md#how-a-report-reaches-the-register)) | — |
| `GET /ai/use` | How much of my assistant use I have used: each period with a limit as a share and the day it starts again, which stops me now if any, whether I may ask for more, and my waiting request. Never an amount ([ai-use.md](./ai-use.md#what-people-see)) | — |
| `POST /ai/use/requests` | Ask the admin for more (`reason`, 3 to 300 characters), once a limit is 80% used. `400` before then; `409 ALREADY_DONE` while one waits | never |
| `POST /ai/use/requests/{id}/withdraw` | Withdraw my waiting request. `409 ALREADY_DONE` once answered | never |
| `GET /ai-use` | The admin's: everyone's limits and each role's own, the roles with how many people hold each, use by period for the company (with everyone's limits added up) and by role, the waiting requests and those answered in the last 90 days | — |
| `GET /ai-use/people?period=` | The admin's: each person's use in a period by name, against their own limit, most first | — |
| `PUT /ai-use/limits` | The admin's: the whole set of limits (`everyone`, and `roles` each with its own), in US dollars per day, week, month and year, null for none | never |
| `POST /ai-use/requests/{id}/decide` | The admin's: approve with `grantUsd`, or decline, with an optional `note`. The person gets a notification in plain words, without the amount | never |

A **message** has `parts` that every channel shows in its own way: `text` (with its `citations`, the records it rests on, including pages from the web as type `web`), `activity` (what the AI looked at, one line each) and `file` (a file the person attached), `draft` (a version of a document the assistant saved: the document, the version and what is still missing), `idea` (a new project worked out from an idea, with who would get what, to review and Go), `web` (a look on the web: exactly what left COAL, the searches and the pages) and `card` (an action card, by proposal id; the card itself is in the chat's `proposals`).

#### Streaming a reply

The events, in order, each as `event: <type>` and `data: <json>` (the shapes are `ChatStreamEvent` in `shared/src/schemas/ai.ts`):

| Event | Meaning |
|---|---|
| `start` | The person's message is saved |
| `text` | Some more of the reply (`delta`). Words that follow a lookup start a new paragraph |
| `activity` | A lookup started, finished or failed (`id`, `tool`, `label`, `state`). A long one sends `start` again with a new label as it goes, such as each search a look on the web makes |
| `card` | An action card was prepared or changed (`proposalId`) |
| `draft` | The assistant saved a draft of a document (`documentId`, `versionNo`, `title`, `projectId`, `gaps`) |
| `idea` | The assistant worked out a project from an idea (`name`, `description`, `productLineId`, `preview`) |
| `web` | The assistant looked on the web (`lookupId`, `question`, `lookFor`, `sites`, `searches`, `pages`, `status`) |
| `done` | The reply is saved (`message`, with citations resolved: tags the AI made up are gone) |
| `title` | A short title for a new chat |
| `error` | The reply failed (`code`, `detail`). A reply that was cut short is still saved |

Closing the connection stops the reply. So that a proxy on the way does not close it while the assistant is silent, the stream also carries a comment line, `: ping`, every `AI_STREAM_PING_MS` (10 seconds): it has no `event:` or `data:`, and a client skips it ([P124](./decisions.md)).

### Research

Research in published papers ([research.md](./research.md)). A report belongs to the person who asked, whatever their role, until they save it to a project.

| Endpoint | Purpose | Tier |
|---|---|---|
| `POST /research` | Ask a question in one of my chats, with the Research switch on: `chatId`, `question` (3 to 500 characters). COAL works out what is asked first, in a few seconds. The answer is the two messages, as `POST /ai/chats/{id}/messages` gives them; the reply holds a `research` part (`researchId`, `question`) when one has started, `choices` with `research: true` when COAL asks back, or only words. `403` for who may not research; `409 RESEARCH_BUSY` with two under way; `409 RESEARCH_STOPPED`; `429 AI_BUDGET_REACHED`; `502` or `503 AI_UNAVAILABLE` | never |
| `GET /research` | My research, newest first, each with its answer in a few words and how sure it is | never |
| `GET /research/{id}` | One, mine or saved to a project whose sources I may see: its `progress` while it runs, then the `report`, the `papers` it shows, the `others` it counted, and every search that was sent | read |
| `POST /research/{id}/stop` | Stop it: a waiting one at once, a running one within seconds. Nothing of it is kept | never |
| `POST /research/{id}/save` | Save the whole report to a project (`projectId`) as one source, under the rule for adding a source there. `409 RESEARCH_NOT_READY`, `409 ALREADY_SAVED` | never |
| `POST /research/offer` | What the assistant offers: a `question` for a button. Nothing is saved, sent or started | auto |

## Proposals and action cards

A proposal is a set of actions with their preview, waiting for the user to confirm it. Action cards in the Workstation are proposals. The website also uses them for bulk actions.

| Endpoint | Purpose | Tier |
|---|---|---|
| `POST /proposals` | Create a proposal from one or more actions. The server previews them and stores the result as version 1 | auto |
| `GET /proposals?status=`, `GET /proposals/{id}` | My proposals (pending, confirmed, rejected, expired) | read |
| `PATCH /proposals/{id}` | Edit (assignee, dates, wording). Previews again and creates a new version. `If-Match` with the version seen is checked when sent | auto |
| `POST /proposals/{id}/confirm` | Carry it out. Needs `If-Match` with the version the user saw | never |
| `POST /proposals/{id}/reject` | Discard it | never |

**Actions.** An action is a call to an endpoint, as `{ endpoint, params, query, body, ifMatch }`, such as `{ "endpoint": "tasks.create", "body": { "title": "Rerun the FEA", "assigneeId": "…" } }`. It runs through the endpoint's own checks and handler, as the user, so a card can do exactly what the user could do on a screen. Only endpoints of the `auto` or `confirm` tier whose implementation says how to describe itself can be proposed (`describe` in `implement()`; the backend refuses to start otherwise). Now: `tasks.create`, `tasks.accept`, `tasks.decline`, `tasks.claim`, `tasks.assign`, `steps.submit`, `deviations.record`, `templates.create`, `documentTypes.create` and `documents.fillForm` (its card shows each part of the form, what it holds now and exactly what goes in). More are added as the AI needs them.

**The preview** of each action has a summary in plain words ("Assign to Dev Example: Rerun the FEA, due 27 Nov"), its effects (steps that move, tasks made with their assignees, who assigns them or their queues, warnings) and who is told.

**From the web.** A proposal prepared in a chat that has used the web says so (`fromWeb`): the card tells the person that facts from the public web may be in it and to check them against their pages, and a form filled from it saves a version whose note says it includes facts from the public web ([P120](./decisions.md)). On a card the assistant prepares, a filled form's numbers may rest on what the web returned in the chat, as well as on what COAL's tools read in the reply and what the person said.

**Rules**

- **Who can confirm.** Only the user the proposal is for can confirm it, and never through a "via AI" call.
- **How the preview is made.** The server runs every action, in order, inside one transaction and rolls it back, so a later action sees what an earlier one would do. Nothing is stored or rendered during a preview: no file is written and no PDF is made.
- **Re-check on confirm.** Confirming runs the actions again for real, in one transaction, and compares what they did with the preview the user saw. If anything differs (for example, the assignee left the team, so an assignment would now be a request), it is all undone, the new preview is saved as the next version, and the answer is `409 PREVIEW_CHANGED`. The user looks again and confirms the new version.
- **All or nothing.** All the actions in a proposal run in one transaction, at most once. If any is refused, nothing happens, the refusal names the action ("Action 2: …"), and the card stays pending so it can be edited or discarded.
- **Recorded.** The audit trail records each action as the user's, and a `proposal.confirmed` entry with the chat that prepared it, in the same transaction. A task made from a card the AI prepared shows that it came through the Workstation.
- **Expiry.** A proposal expires if it isn't confirmed within `PROPOSAL_EXPIRY_HOURS` (72 hours ⚠, [AI9](./open-questions.md#ai)): `409 PROPOSAL_EXPIRED`.

### WhatsApp

A person's own phone, and the made-up phone that stands in for WhatsApp ([whatsapp.md](./whatsapp.md)). Everyone but the admin; none is the assistant's.

| Endpoint | Purpose | Tier |
|---|---|---|
| `GET /whatsapp/me` | My phone: whether COAL is set up for WhatsApp, how much a message may show, whether a phone is linked (`none`, `code`, `answered`, `linked`), and what it gets | — |
| `POST /whatsapp/link` | A one-time code for my phone to send, good for 10 minutes. `503 WHATSAPP_OFF` where it isn't set up; `409 ALREADY_DONE` while a phone is linked | never |
| `POST /whatsapp/link/confirm` | Say that the phone which sent my code is mine | never |
| `DELETE /whatsapp/link` | Unlink it | never |
| `PATCH /whatsapp/me` | Take fewer messages (`choice`), or pause until a day (`pausedUntil`) | never |
| `GET /whatsapp/phone` | My made-up phone: its chat, whether COAL is typing, and whether the 24 hours are open. `404` unless `WHATSAPP=made_up`, as for the two below | — |
| `POST /whatsapp/phone/messages` | Type a message (optionally as a reply, or as forwarded), or press a button that is on one. The answer is made in the background and read with the phone | never |
| `POST /whatsapp/phone/pass-day` | Pretend that 24 hours have passed | never |

### Setting up

For the admin only ([roles-and-access.md](./roles-and-access.md#the-admin)). Nobody else, and never the assistant.

| Endpoint | Purpose | Tier |
|---|---|---|
| `GET /dashboards` | The Dashboards as they are set up: each view with its cards and the roles that get it, every role with how many people hold it, and the widgets a card can be made of ([dashboard-views.md](./dashboard-views.md#the-dashboards-page)) | — |
| `POST /dashboards` | Add a Dashboard: a name, its cards in order, and the roles that get it | never |
| `PATCH /dashboards/{id}` | Change its name, its cards or its roles, or take it off the list (`retired`) and put it back. The cards are checked: only what each widget offers (its sizes, its tabs, its filters that don't name a project, with real values), a name of its own for a card that shows only part of a widget, and My work first. The default view can't be taken off. Everyone who has the view sees the change at once | never |
| `GET /processes/{key}/setup` | A route as it is set up: the route in use with its version, the steps taken off it (`retired_steps`), the roles a step may name with how many people hold each, and the roles whose every holder may be asked to sign ([route-page.md](./route-page.md)) | — |
| `POST /processes/{key}/versions` | Put a changed route into use, as the next version. The body names the version the edits were made from (`basedOn`) and the editable part only (`edits`): the steps in order, each with its name, stage, doers, signer, whether all must sign, checkpoint, working days, the steps it starts after and its send-backs; and the stages' names. Everything else the route says is carried from the version before. Every rule is checked, and a refusal names each one in plain words (`400`, one entry per problem): the steps form a directed acyclic graph, no step is in a stage before a step it starts after, and the rest in [route-page.md](./route-page.md#the-rules). `409 VERSION_CONFLICT` if the route has changed since `basedOn`. Projects started from then on run the new version, and a project under way takes it from the next stage it starts ([route-page.md](./route-page.md#projects-under-way)); the answer's `reach` says how many take it (`next`) and how many it does not reach (`notReached`), as numbers only. With `?preview=true` nothing is saved: the change is checked the same way, and `reach` says what it would be | never |
| `GET /whatsapp/setup` | What each role gets on WhatsApp ([whatsapp-messages.md](./whatsapp-messages.md#what-the-admin-sets)): the settings with their `version`, and each role with how many people hold it, have linked a phone or asked for fewer, and how often things happened to them lately. Numbers, never who | — |
| `PUT /whatsapp/setup` | Save them all. Needs `If-Match` with the version seen (`412` when it has changed). New work is not among them: it is always sent | never |

## Events

Events are written in the same transaction as the change ([architecture.md](./architecture.md#events-and-live-updates)). Each carries the project, the step if any, the actor (user, user via AI, or system), the time and a payload.

| Group | Events |
|---|---|
| Project | `project.created`, `project.held`, `project.resumed`, `project.dropped`, `project.launched`, `project.team_changed`, `project.closed`, `project.route_changed` (the route changed and the project takes it from a stage on: `stage`) |
| Step | `step.ready` (the step opened, and is in progress), `step.started` (older events only: nothing starts a step since [P138](./decisions.md)), `step.submitted`, `step.signed` (one of several required approvals), `step.returned`, `step.approved`, `step.done`, `step.reset`, `step.cancelled`, `decision.recorded`, `milestone.recorded` (a prerequisite: the route file's word) |
| Task | `task.created`, `task.assigned`, `task.updated`, `task.done`, `task.cancelled`, `task.accepted`, `task.declined`. Events about work given by hand carry no project, so the project's activity feed (which shows status to everyone) never shows their words |
| Document | `document.created`, `document.version_saved`, `document.submitted`, `document.approved`, `document.returned`, `document.carried_forward`, `template.added`, `template.activated`, `document_type.added`, `document_type.changed` |
| Signature | `signature.requested` (a row has opened), `signature.signed` |
| Timeline | `timeline.changed` (a baseline or a date change), `forecast.changed`, `project.health_changed`, `deviation.recorded`, `deviation.reviewed`, `project_milestone.added`, `.changed`, `.removed`, `.reached`, `.unreached` |
| Collaboration | `comment.added`, `mention.created`, `attachment.added`, `source.added` |
| Proposals | `proposal.created`, `proposal.confirmed`, `proposal.rejected` |
| Research | `research.requested` (a research a person started is handed to the job queue) |
| Set-up | `dashboard_view.changed` (a Dashboard was added or changed: every open Dashboard fetches its cards again), `process.changed` (a route was changed on the route page: its key and new version. Every open page fetches again), `process.followed` (the projects under way have taken the change: the route's key, name and version, what changed, and the codes of the projects that take it from their next stage and of any left as they are. The people who keep the Documents page are told) |

## Adding an endpoint

1. **Define it** with `defineEndpoint` in `shared/src/schemas/<area>.ts`: the path, the request and response schemas, `auth`, the permission and the AI tier. Add it to `ENDPOINTS` in `shared/src/api/endpoints.ts`.
2. **Add the permission rule** in `backend/src/modules/permissions/rules.ts`; the type check fails until you do. Add its row to the test table in `permissions.test.ts`, which tests every role, allowed and denied ([roles-and-access.md](./roles-and-access.md#how-access-is-enforced)). Record-level rules get their own cases there.
3. **Implement it** with `implement()` in the module's `routes.ts`, and list the module's routes in `backend/src/modules/index.ts`. The backend won't start while an endpoint has no implementation.
4. **If it changes state,** run it through `change()` (`backend/src/core/db/change.ts`) so its audit entries and events are written in the same transaction, and support `?preview=true` if it's a workflow action.
5. **If the AI may propose it** (an `auto` or `confirm` endpoint), give its `implement()` a `describe` that puts its result in plain words for the action card, and add a test that confirms a card with it.
6. **Update the tables in this doc.**
