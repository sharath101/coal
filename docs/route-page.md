# The route page

**Read this when** you work on changing the R&D route (its steps, who does and signs each, what each starts after), the rules a change is checked against, or how a changed route is stored.
**Related:** [workflow.md](./workflow.md) for the route COAL started with, [architecture.md](./architecture.md#the-process-engine) for the engine that runs a route, [documents-page.md](./documents-page.md) for a step's documents, [roles-and-access.md](./roles-and-access.md#the-admin) for the admin.

⚠ marks an assumption. See [open-questions.md](./open-questions.md#workflow).

---

## What it is

The R&D route is data, and the **admin** changes it without a release. A change is made from the route in use and put into use as a whole; nothing is changed in place.

Underneath, a route is named by its key, so the same rules and endpoints serve any process. Jayon sees one thing: their R&D route. There is no way to make a new route, and no word such as process, workflow or version on a screen.

## What can be changed

| Can be changed | Kept as it is, and carried with its step |
|---|---|
| A step: its name, its stage, who does it, who signs it (or nobody), whether everyone holding the signing role must sign, whether it is a checkpoint, its working days | The prerequisites a step waits for and where each is recorded (`milestones`) |
| What a step starts after | The questions answered at a step, and the path an answer chooses (`decisions`, `path`) |
| Which earlier steps a step can send work back to, and which role decides | What submitting or signing a step needs (`submit_requires`, `approve_requires`), corrective actions, a step's extra tasks |
| Adding a step, taking a step off the route, putting it back | The baseline step, the first step (only its name), the launch step |
| The names of the stages | How many stages there are; who may hold, resume or drop a project; the words of the work messages |

The right-hand column needs a release today ⚠ ([W28](./open-questions.md#workflow)): which of it the admin should be able to change is for a discussion with Jayon and a mock drill.

A step's documents are not part of the route. They are the VP's and the R&D Head's, on the [Documents page](./documents-page.md).

## The page

At `/setup/route`, for the admin only, under the route's own name ("R&D route"). It lists the stages, each with its steps in order: a step's number and name, who does it, who signs it, its working days, what it starts after, what else it waits for and where it can send work back to.

- **Change** opens a step in a box: its name, stage, who does it, who signs it, whether everyone holding that role must sign, whether it is a go or no-go point, its working days, what it starts after, and where it can send work back to with who decides. What the step carries and the page cannot change is listed in the box, in plain words.
- **The box offers only what the rules allow.** "Starts after" lists the steps of the step's stage or an earlier one that do not themselves come after it; the stage list leaves out stages that would put it before a step it starts after, or after a step that starts after it. Under the stage list, a line names the step that holds it there.
- **Save can always be pressed, and every reason it can't save is said in red** ([P166](./decisions.md)): a missing number or name, nobody to do it, a send-back with nobody to decide, and anything the rules below refuse. Nothing is greyed out without a reason. The same holds for renaming a stage.
- **Add a step** asks for its number too: any number no step on the route has now, one that was taken off included. A step added and not yet put into use can still be given another number, and the steps that start after it follow. A step on the route keeps its number: to use another, take it off and add a new step.
- **Take off the route** is in the box, and is not offered for a step that must stay; the box says why. Steps taken off are listed at the end, each with **Put back**.
- **Put back is an undo** for a step taken off since the route was last put into use: it returns where it was in the list, and the steps that started after it, or sent work back to it, do so again where they have not been changed since. A step taken off earlier comes back last in its stage. Where a step can't come back as it was, it opens in its box with the reasons in red; while another step has its number, Put back is not offered and a line says why.
- **A step moved to another stage** is listed last in that stage.
- **Every change to the working copy is checked** by the same rules (`routeProblems`), whichever button made it: the box, Take off, Put back, the arrows, Rename. A change that would leave a route that cannot run is not taken, and what stops it is said.
- **The arrows** move a step up or down in its stage's list. That is the order steps are listed in on a project; what a step waits for is "Starts after". The first step stays first.
- **Rename** is on each stage.
- **Nothing changes for anyone until the changes are put into use.** They go into a working copy, shown in a bar at the bottom: how many changes are not in use yet, **Discard** and **Put into use**. The working copy is kept in the browser, so a reload does not lose it. It is dropped if the route has changed meanwhile, or if it can no longer be used, and the page says so.
- **Putting into use asks first** ([P107](./decisions.md)): it lists the changes in plain words, says how many people hold the roles the changed steps name, and how many projects under way take the change from their next stage.
- **Only roles and counts are shown.** The admin sees no project, no person and no document here: how many people hold a role, and how many projects under way a change reaches, never which ([roles-and-access.md](./roles-and-access.md#the-admin)).

There is no stored draft and no approval step ⚠ ([A15](./open-questions.md#people-and-access)): the admin alone puts a change into use, and the VP and the R&D Head are told.

## The rules

Every change is checked before it is accepted: on the page as each change is made, and again by the backend when the route is put into use ([principle 3](./README.md#principles)). They are pure rules in `shared/` (`routeProblems`), and the two that matter most are also part of the route's own check (`validateRoute`), so they hold for any route however it was made.

| Rule | Why |
|---|---|
| **The steps form a directed acyclic graph.** No step starts after itself, directly or through other steps. A prerequisite counts: a step that waits for something recorded at step 20 comes after step 20 | A step on a loop could never open |
| **A step is never in a stage before a step it starts after.** The next step is in the same stage or a later one. Checked both ways: moving the step back, or moving what it waits for forward | Work moves forward through the stages |
| Every step but the first starts after something | It could never open |
| A new step's number is Jayon's way of numbering: 17 or 17a, not 0. No two steps on the route share a number. A step on the route keeps its number; a new step may take the number of one taken off | The first step reads as step 0 ([P118](./decisions.md)). A number is only what people call a step |
| **A step is told by a hidden id, never by its number** (`stepId`). A step of the starting route has its number as its id; a step added on the page gets one made for it. So a step taken off and a new step given its number are two steps: one taken off, one added, and the new one carries nothing of the old | Otherwise the new step would silently take the old step's hidden rules and documents, and a step that must stay could be taken off by giving its number away ([P166](./decisions.md)) |
| A step's or stage's name is one line of up to 80 characters, without braces. Two stages don't share a name | Names are read by people and given to the assistant in its instructions |
| A step has at least one role that does it, besides the project team. Every role named exists; the admin is not one | Planning and tasks need a role |
| A step sends work back only to a step that comes before it, and never to the first step. Checked on every step, since rewiring one step can strand another's send-back | The engine's rule; the first step is done when the project is made, so there is no work at it to do again |
| Everyone holding a role can be asked to sign only for the Board, the VP and the R&D Head | Holders of other roles sign only on their own projects, so the step would stick |
| A checkpoint, the baseline step and a step whose questions are answered before it is signed keep a signer | The sign-off is what records the decision and makes the baseline |
| These steps can't be taken off: the first, the launch step, the baseline step, a step where a prerequisite is recorded, a step whose answer another step uses, the steps that raise and close corrective actions, a step named in the rule for dropping a project | A rule the page cannot change depends on them |

**What the page may offer** follows from the rules (`startsAfterChoices`, `stageLimits`, `sendBackChoices`): a step may start after the steps of its stage or an earlier one that do not themselves come after it, so a loop or a wait on a later stage cannot be picked at all.

**Taking a step off** joins the route up around it (`takeOff`): the steps that started after it now start after what it waited for, and no step sends work back to it.

## How a change is kept

- **A change is the next version.** The page sends only what may be changed (`RouteEdits`: the steps in order, and the stages' names). The backend builds the next version from the latest one (`buildRoute`), so everything else the route says is carried as it is. "Starts after" is stored as the earlier step being approved, or done where it has no sign-off, by the signers as they are after the change.
- **Nothing is overwritten.** `process_versions` is insert-only: a version never changes, whoever made it. A version made on the page records who put it into use (`made_by`).
- **A step taken off is kept**, as it was, in the route's `retired_steps`. So it can be put back with everything it carried, while no other step has its number. Nothing that walks the route's steps sees it. A taken-off step may share its number with a step on the route; ids are never shared.
- **Projects.** A project started after a change runs the new route. A project under way takes it from the next stage it starts: [Projects under way](#projects-under-way).
- **The route files are where COAL starts.** `rnd-route.v2`, `v3` and `v4` in `shared/src/process/` are loaded on deploy into a database that has none. Once a route has been changed on the page, the page is where it is kept: its files are not loaded again, so a file can never take the number of a version made on the page. A database made afresh (tests, a demo reset) starts from the files again.
- **Two changes at once.** A change names the version it was made from. If the route has changed since, it is refused and the admin opens the route again.
- **Recorded.** Each change is in the audit trail (`route.changed`) with the version before, the version after and what changed, step by step. The assistant can't read or change the set-up.
- **Who is told.** The VP and the R&D Head, who keep the Documents page, get a message saying what changed and which projects under way take it from their next stage, in COAL's own words, with a link to the Documents page: a step that is new has no documents until they add them there (the event `process.followed`, written once the projects have taken it). Open pages fetch the route again (`process.changed`).

## Projects under way

**A change to the route reaches a project under way only in the stages it has not started. Nothing in progress is affected** ([P166](./decisions.md)). A stage is started once any of its steps has opened. One rule, `takeRoute` in `shared/`:

| In a project under way… | What happens |
|---|---|
| a stage it has started | Stays exactly as the project has it: every step there, whether it is waiting, open or finished, with who does and signs it, what it starts after and its documents |
| a stage it has not started | Is the route in use: its steps, who does and signs them, what they start after |
| a project that has ended (launched, closed or dropped) | Stays as it is |

So no project waits for anything, and no step is marked. What follows from the rule:

- **A waiting step in a started stage is not changed either.** A project at step 13 keeps steps 14 to 18 of stage 4 as they were, although none has opened.
- **"Started" goes by the furthest stage with an opened step.** Step 2a of stage 1 can run long, and a step in a late stage that starts after an early one starts every stage up to it.
- **A step taken off the route** stays in a project that had started its stage, as any step of that project; a project that had not started the stage does not have it.
- **A step added inside a started stage** is not in the project. A step of a later stage that waits for it waits, in this project, for what it waited for.
- **A step moved into a stage the project has started**, which the project has not done, is done at the project's next stage. No step the route still has is lost.
- **A number given to another step** ([above](#the-rules)): a project that had started the old step 2's stage keeps the old step 2 and its documents; one that had not has the new step 2. A project holds one step under a number, so a project that keeps the old step 2 never gets a new step 2 added to a later stage. What waits for a step goes by the step's id, so a kept old step 2 is never taken for the new one.
- **Stage names** are the route's for every project: a name is a label, and two stages must not share one.
- **A step of the next stage whose turn has already come** opens at once, with its tasks. That starts the stage.
- **A project on hold** takes the change, and opens nothing until it is resumed.
- **What sat on a step that left** ⚠ ([W32](./open-questions.md#workflow)): the VP's target on it is taken off, and dates being written for it are dropped. Work given at it, files, sources and signed dates stay filed under its number, whatever step has that number afterwards.

How it runs:

- **A project's own route is stored** (`run_routes`, the newest row; insert-only, so what a project ran before is kept). A project that has never taken a change runs the route of its version. One place answers it (`routesOfRuns`), and everything about a project goes by that route: its page, its documents, its tasks, its dates.
- **When a change is put into use**, every project under way takes it, each in its own change with its run locked, so one that cannot be moved does not stop the others. It gets a waiting row for each step it gained; no row is removed. The move is recorded on the project as COAL's doing (`project.route_changed`, in the audit trail, and in its Activity when something about its steps changed): the admin is on no project.
- **The joined route must be a route that can run** (`validateRoute`). If it is not, the project is left as it is, the VP and the R&D Head are told which, and it is tried again at its next action.
- **Tasks, messages and dates** are made as for any action: a step that opens gives its doers their tasks, and the project's dates are worked out again. A new step has no planned dates, so the forecast can move.
- **The admin sees numbers only**: before putting a change into use, how many projects under way take it from their next stage, and how many it does not reach; never which. The VP and the R&D Head, who see every project, are told which.
- **Runs from before this rule** (under P160) had their route worked out each time it was read. A one-off step at deploy stores the route each of them runs (`backfillRunRoutes`), so nothing they are doing changes.

## What follows the route in use

- **The Documents page** lists the steps of the route in use. A step taken off the route keeps its rows in a last group, *Steps taken off the route*, for as long as a row names it: a project that had already reached the step still uses them. The VP or the R&D Head moves a row to another step or takes it off the list. A taken-off step can be kept on a row, never added to one.
- **Who prepares a document.** If a change to who does a step leaves a document's named preparer out, the document falls back to everyone who does the step (`documentPreparers`), until the row is changed.
- **Who may read a step's documents** follows the step, as before: a step the Board signs is a Board paper, and a checkpoint's documents are open to the Board ([roles-and-access.md](./roles-and-access.md#content-is-need-to-know)). So changing who signs a step, or whether it is a checkpoint, changes who can open its documents in projects on the new route.
- **The assistant** is told the route in use in its instructions (`routeSummary`), and nothing in its fixed text names a step by its number. For a project, it goes by that project's own steps (`get_route`).
- **A project's own pages** (its steps, its timeline, its launch step) come from the route the project runs, never from the route in use.

## Where it is in the code

| What | Where |
|---|---|
| The pure rules: what may be changed, building the next version, the problems, the choices, taking off and putting back, what changed | `shared/src/process/edit.ts` (tests: `edit.test.ts`) |
| The route's own check | `validateRoute` in `shared/src/process/definition.ts` |
| A project taking a change: the rule | `takeRoute`, `startedStage` in `shared/src/process/follow.ts` (tests: `follow.test.ts`); `advance` in `engine.ts` |
| A project's own route, and moving a project onto a joined one | `routesOfRuns`, `moveRun` in `backend/src/modules/process/service.ts`, over `run_routes` |
| One project taking a change; the repair net after each action | `followProject`, `followIfBehind` in `backend/src/modules/rnd/actions.ts` |
| The sweep after a change, and the count before it | `backend/src/modules/rnd/follow.ts`, registered by the route's key in `process/followers.ts` |
| The one-off for runs from before the rule | `backfillRunRoutes` in `backend/src/modules/process/backfill.ts` (test: `route-backfill.test.ts`) |
| Reading the set-up, putting a change into use, the problems in plain words | `routeSetup`, `changeRoute`, `problemText` in `backend/src/modules/process/setup.ts` |
| The table, and loading the route files | `process_versions` in `process/tables.ts`, `loadProcessVersions` in `process/service.ts` |
| The endpoints | `processes.setup`, `processes.change` in `shared/src/schemas/process.ts` ([api.md](./api.md#setting-up)) |
| Who may | `processSetup.read`, `processSetup.write` in `permissions/rules.ts`: the admin alone |
| The page | `web/src/app/(setup)/setup/route/page.tsx`, `web/src/components/route-step-dialog.tsx` (a step's box), `web/src/lib/route-working-copy.ts` (the copy kept in the browser), text under `setup.route` and `confirm.route` in `web/messages/en.json` |
| Telling the VP and the Head, and open pages | `onRouteChanged` in `backend/src/modules/notifications/subscriptions.ts` |
| The tests | `backend/test/route-page.test.ts`, `backend/test/route-follow.test.ts` |
