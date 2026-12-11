# The Documents page

**Read this when** you work on which documents a step has or needs, who prepares, reviews and signs a document, the Documents page, or where a document's form is added.
**Related:** [documents-and-signing.md](./documents-and-signing.md) for a document's versions, forms and signing, [workflow.md](./workflow.md) for the steps and who does and signs each, [roles-and-access.md](./roles-and-access.md) for who may change the list.

⚠ marks an assumption. See [open-questions.md](./open-questions.md#documents-and-signing).

---

## What it is

The **Documents page** (`/documents` on the website) is the one list of what every R&D project makes. It is the only place that says:

- which documents a step has, and which of them it **needs**;
- whether a document is made from one of **Jayon's forms**, and which version of the form is in use;
- who **prepares** and who **reviews** each document. Its step's signer always **signs it off** ([P137](./decisions.md)).

Nothing else decides these: not the route file, not the code, not a template ([P134](./decisions.md)). The step cards on a project page, the list of what a step still lacks, the document picker, the signing rows, the work messages and the assistant all read this list.

**Who keeps it.** Everyone can read the page. Only the **VP** and the **R&D Head** add, change and take off rows ⚠ (S6).

**What the route still says.** The order of the steps, who **does** each step and who **signs the step off** stay in the route ([workflow.md](./workflow.md#the-steps)). The step's signer also signs off every document of the step, so the page has no setting for a signer.

## A row

Each row is one kind of document (a **document type** in the code and the API).

| On the page | Meaning | Stored in `document_types` |
|---|---|---|
| Name | What people call it | `name` |
| Short code | Goes in the document's number, such as `SPN-26-001-FEA-01` ⚠ (S2). Set when the row is added and never changed after | `code`, `numbering_pattern` |
| Needed at | The steps it belongs to: one or more | `step_keys`: the steps' **ids**, not their numbers ([below](#a-row-is-filed-under-the-step-not-its-number)) |
| Required for the Step | The step can't be submitted until it is made | `required` |
| Template required | Yes: people start from the approved form in the row. No: any file | `kind`: `template` or `upload` |
| Select Preparer | "Whoever does the step", or some of the roles that do it | `prepared_by` (empty: whoever does the step) |
| Select Reviewer | Nobody, or anyone holding one of the roles named | `signature_plan.reviewedBy` |

The row also shows who **signs off**: the step's signer, read from the route. It is shown, not set.

- **The page groups rows by stage and step.** A document that belongs to several steps is shown at each. The stages and steps are those of the route in use; when the admin changes the route ([route-page.md](./route-page.md)), the page follows, and the VP and the Head get a message saying what changed.
- **A step taken off the route keeps its rows,** in a last group, *Steps taken off the route*, for as long as a row names it: a project that had already started the step still uses them. The VP or the Head gives the row a step that is on the route, drops the taken-off one, or takes the row off the list. Such a step can be kept on a row, never added to one. A step that is new has no rows until they are added.
- **The form's file is in the row,** with Preview and Download for everyone. The VP and the Head add a new one in a box that asks for the file and the reason, and approve it; earlier versions are behind one button, not on the page ([adding a template](./documents-and-signing.md#adding-a-template)).
- **The page shows little on purpose.** Jayon's people are not technical, so a row holds only what a person needs: the name, "Required" where it is, who prepares, reviews and signs, and the file. Codes, version numbers and explanations stay in the boxes that need them ([P136](./decisions.md)).
- **COAL's own two kinds are not rows to change:** *Other document* (any file, at any step, signed off by the step's signer) and the *step sign-off record* (made by COAL). They stay as the code has them (`fixed` in `backend/src/modules/templates/catalogue.ts`).
- **Who may open a document is a separate rule, and the page doesn't show it.** The budget annex stays need-to-know ([roles-and-access.md](./roles-and-access.md#content-is-need-to-know)), but the page and the step cards carry no mark for it: a label nobody can act on only confuses ([P139](./decisions.md)). Who sees what is designed with Jayon last ([roadmap.md](./roadmap.md#now-changes-as-they-are-asked-for)).

### Required

A step is never submitted with a required document missing. For each row marked **required** for the step, the step needs at least one document of that kind, **made or uploaded**, with or without a form, whatever its sensitivity. It must not be an empty form: a Word document must differ from the blank form (a copy nobody has filled in says "still the blank form"), and a document filled in COAL from a specification (parked) must have every required part.

- **Otherwise submitting is refused** with `409 DOCUMENTS_NEEDED`, in the preview and for real. The step card lists what is missing and keeps the button off.
- **Approval is not needed.** The document can still be with its signers ⚠ (S7); the preview warns, and the sign-off record lists its status.
- **A step with no required document** asks for nothing, and the confirmation says no documents are attached.
- **A finished step is not asked again.** Making a document required changes nothing for a step already submitted.
- **Not possible yet:** "one or the other" (step 15's study report or its justification ⚠ S21) and "one for each prototype". Such documents are optional rows until Jayon says how they should work.
- **The code:** `backend/src/modules/documents/needs.ts`, called by the step's submit in `rnd/actions.ts` and by the route view.

### Who prepares, reviews and signs

| Row of the document | Who signs it |
|---|---|
| **Prepared** | The person who submits it. They must be one of the document's preparers |
| **Reviewed** | Anyone holding one of the roles the page names, within the project's scope. There is no Reviewed row when nobody is named |
| **Approved** | The step's signer, always, as the route names it (every Board member at steps 4 and 23). On a step with no signer there is no Approved row, and the author's signature is the last |

- **Preparers are chosen among the roles that do the step.** The route says who works in a step, so the page offers only those roles and COAL refuses any other. Where a document belongs to several steps, a named role prepares it at the steps it does; at a step it doesn't do, whoever does that step prepares it (`documentPreparers` in `shared/src/rules/documents.ts`).
- **Only preparers** add, change and submit a document of that kind on the step. The step's other doers can read it.
- **Reviewers can be any role**, inside or outside R&D. A person outside R&D reads what they are asked to sign.
- **Separation of duties still holds:** the person who prepared a version can't sign it off. Where the route has one role both do and sign a step (the Lead at step 14), two people must hold it.

How the rows are signed, returned and recorded: [documents-and-signing.md](./documents-and-signing.md#signature-rows).

## A row is filed under the step, not its number

A step has a number that people call it by, and an id that nobody sees ([route-page.md](./route-page.md#what-can-be-changed)). A number can pass to another step: step 2 is taken off the route and a different step becomes step 2. A row is filed under the step's id, so it stays with the step it was made for.

- **A new step that was given an old number starts with no documents.** The old step's rows stay the old step's, in *Steps taken off the route*.
- **A project is asked for the documents of the step it has.** A project that had started the old step 2 keeps the old step 2's documents, whatever step has that number for a new project. COAL looks a row up with the project's own step (`stepId`).
- **People and the assistant still say numbers.** The API shows a row's steps by their numbers on the route in use (`stepKeys`), and takes numbers when a row is added or changed. The row's steps that are no longer on the route are listed apart (`takenOffSteps`, each with its id, number and name), and a change says which of them the row keeps.
- **For every step COAL started with, the id is the number**, so the rows the list started with are unchanged.

## Changing a row

A change holds for **every project at once** ([P134](./decisions.md)):

| What changes | A step not yet submitted | A step already submitted or signed off |
|---|---|---|
| Required, or the steps | Follows the page from that moment | Not asked again |
| Who prepares | Follows the page from that moment | Nothing to prepare |
| Who reviews | A draft or a returned document goes to whoever the page names **when it is submitted** | A version already with its signers keeps them: its requests were made when it was submitted. A signed version never changes |

- **Saving asks first,** and says this ([P107](./decisions.md)).
- **Every change is in the audit trail** with the row before and after (`document_type.changed`), and who made it.
- **Taking a row off the list keeps it** (`retired_at`). Documents already made stay and can be finished; the kind is no longer offered or asked for. It can be put back.
- **Adding a row** needs a name, a code and at least one step. COAL refuses a name or a code already in use, and a code whose numbers would collide with another kind's.
- **The assistant can't change the list.** `PATCH /document-types/{id}` is closed to it (tier `never`). It reads the list and points to the page.

## The starting list

So that Jayon's people can see what COAL understood, and correct it, the list starts with:

| Rows | Start as |
|---|---|
| The seven documents COAL already had: Project Initiation Document (step 1), Market Research Survey (2), Regulatory plan (2a), Project Planning and Project Approval Form (3), Action Plan and Budget annex (5) | Made from a form; required, except the budget annex. The PID and the Action Plan are reviewed by DARD and the survey by the R&D Lead ⚠ (S1). All are signed off by the step's signer |
| One row for everything Jayon's workflow page said each other step produces: 48 rows, steps 4 to 25 | Any file, optional, prepared by whoever does the step, signed off by the step's signer ⚠ (S20) |

- **It is put in once.** The rows are written out in `backend/src/modules/templates/catalogue.ts` and loaded by `db:migrate`, which only ever adds a row that was never there (`seed_key`). A deploy never overwrites a change made on the page and never puts back a row that was taken off. Nothing is added to the starting list later.
- **Some rows may not be documents** (a purchase, trial sets, a master set, training, launch sets). They are there so that nothing the workflow page said is lost. Jayon takes off what isn't a document.
- **Step 0, the idea, has no row.** It is finished the moment a project starts, so it can hold no document ⚠ (S10).
- **Sample forms.** COAL's made-up sample forms are loaded for the seven ([sample templates](./documents-and-signing.md#sample-templates)). A kind that was taken off, or no longer uses a form, gets none.

## On a project

- **The step card** lists the step's rows: required or optional, a form or any file, who prepares, reviews and signs off (as roles, worked out against the project's own route version), and the documents made so far with their status. A document not made yet says so. Other documents and the sign-off record follow.
- **Add document** offers the step's rows and *Other document*.
- **Work messages** name a step's input as the documents of the steps it waits for.
- **The assistant** is told each step's documents in its instructions and by `get_route` (`produces`, and `needs` for the required ones). `list_document_types` tells it who prepares and reviews.
- **The API:** `GET /projects/{id}/route` returns each step's `documents`.

## Where it is in the code

| What | Where |
|---|---|
| The table | `document_types` in `backend/src/modules/templates/tables.ts` |
| The starting rows, and COAL's own kinds | `backend/src/modules/templates/catalogue.ts` |
| Loading once, adding, changing, taking off | `loadDocumentTypes`, `createDocumentType`, `updateDocumentType` in `templates/service.ts` |
| Who prepares and who signs off (pure rules) | `documentPreparers`, `documentApprovers` in `shared/src/rules/documents.ts` |
| What a step still needs | `backend/src/modules/documents/needs.ts` |
| The endpoints | `documentTypes.list`, `documentTypes.create`, `documentTypes.update` in `shared/src/schemas/templates.ts` |
| A step's documents in the route view | `StepDocument` in `shared/src/schemas/projects.ts`, built in `rnd/views.ts` |
| The page | `web/src/app/(app)/documents/page.tsx`, `web/src/components/document-type-dialog.tsx` (a row's editor), `web/src/components/document-form-file.tsx` (a row's file, the box that adds one, the box of earlier versions) |
| The step card's list | `web/src/components/step-documents.tsx` |
| The tests | `backend/test/documents-page.test.ts` |
