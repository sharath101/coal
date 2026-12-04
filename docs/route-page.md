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
- **The box offers only what the rules allow.** "Starts after" lists the steps of the step's stage or an earlier one that do not themselves come after it; the stage list leaves out stages that would put it before a step it starts after, or after a step that starts after it. Saving checks the whole route with the change in it, and says what is wrong instead of saving.
- **Add a step** asks for its number too. **Take off the route** is in the box, and is not offered for a step that must stay; the box says why. Steps taken off are listed at the end, each with **Put back**, which opens the step as it was.
- **The arrows** move a step up or down in its stage's list. That is the order steps are listed in on a project; what a step waits for is "Starts after". The first step stays first.
- **Rename** is on each stage.
- **Nothing changes for anyone until the changes are put into use.** They go into a working copy, shown in a bar at the bottom: how many changes are not in use yet, **Discard** and **Put into use**. The working copy is kept in the browser, so a reload does not lose it; it is dropped if the route has changed meanwhile.
- **Putting into use asks first** ([P107](./decisions.md)): it lists the changes in plain words, says how many people hold the roles the changed steps name, and how many projects under way follow the change at once and how many when the step they are working on is finished.
- **Only roles and counts are shown.** The admin sees no project, no person and no document here: how many people hold a role, and how many projects under way a change reaches, never which ([roles-and-access.md](./roles-and-access.md#the-admin)).

There is no stored draft and no approval step ⚠ ([A15](./open-questions.md#people-and-access)): the admin alone puts a change into use, and the VP and the R&D Head are told.

## The rules

Every change is checked before it is accepted: on the page as each change is made, and again by the backend when the route is put into use ([principle 3](./README.md#principles)). They are pure rules in `shared/` (`routeProblems`), and the two that matter most are also part of the route's own check (`validateRoute`), so they hold for any route however it was made.

| Rule | Why |
|---|---|
| **The steps form a directed acyclic graph.** No step starts after itself, directly or through other steps. A prerequisite counts: a step that waits for something recorded at step 20 comes after step 20 | A step on a loop could never open |
| **A step is never in a stage before a step it starts after.** The next step is in the same stage or a later one. Checked both ways: moving the step back, or moving what it waits for forward | Work moves forward through the stages |
| Every step but the first starts after something | It could never open |
| A new step's number is Jayon's way of numbering: 17 or 17a, not 0. A number is one step's for good: a step taken off keeps it | Documents, tasks and history are filed under the number; the first step reads as step 0 ([P118](./decisions.md)) |
| A step's or stage's name is one line of up to 80 characters, without braces. Two stages don't share a name | Names are read by people and given to the assistant in its instructions |
| A step has at least one role that does it, besides the project team. Every role named exists; the admin is not one | Planning and tasks need a role |
| A step sends work back only to a step that comes before it, and never to the first step. Checked on every step, since rewiring one step can strand another's send-back | The engine's rule; the first step is done when the project is made, so there is no work at it to do again |
| Everyone holding a role can be asked to sign only for the Board, the VP and the R&D Head | Holders of other roles sign only on their own projects, so the step would stick |
| A checkpoint, the baseline step and a step whose questions are answered before it is signed keep a signer | The sign-off is what records the decision and makes the baseline |
| These steps can't be taken off: the first, the launch step, the baseline step, a step where a prerequisite is recorded, a step whose answer another step uses, the steps that raise and close corrective actions, a step named in the rule for dropping a project | A rule the page cannot change depends on them |

**What the page may offer** follows from the rules (`startsAfterChoices`, `stageChoices`, `sendBackChoices`): a step may start after the steps of its stage or an earlier one that do not themselves come after it, so a loop or a wait on a later stage cannot be picked at all.

**Taking a step off** joins the route up around it (`takeOff`): the steps that started after it now start after what it waited for, and no step sends work back to it.

## How a change is kept

- **A change is the next version.** The page sends only what may be changed (`RouteEdits`: the steps in order, and the stages' names). The backend builds the next version from the latest one (`buildRoute`), so everything else the route says is carried as it is. "Starts after" is stored as the earlier step being approved, or done where it has no sign-off, by the signers as they are after the change.
- **Nothing is overwritten.** `process_versions` is insert-only: a version never changes, whoever made it. A version made on the page records who put it into use (`made_by`).
- **A step taken off is kept**, as it was, in the route's `retired_steps`. So it can be put back with everything it carried, and its number is never given to another step. Nothing that walks the route's steps sees it.
- **Projects.** A project started after a change runs the new route. A project under way follows it where it has not started the changed steps: [Projects under way](#projects-under-way).
- **The route files are where COAL starts.** `rnd-route.v2`, `v3` and `v4` in `shared/src/process/` are loaded on deploy into a database that has none. Once a route has been changed on the page, the page is where it is kept: its files are not loaded again, so a file can never take the number of a version made on the page. A database made afresh (tests, a demo reset) starts from the files again.
- **Two changes at once.** A change names the version it was made from. If the route has changed since, it is refused and the admin opens the route again.
- **Recorded.** Each change is in the audit trail (`route.changed`) with the version before, the version after and what changed, step by step. The assistant can't read or change the set-up.
- **Who is told.** The VP and the R&D Head, who keep the Documents page, get a message saying what changed and which projects under way it reached, in COAL's own words, with a link to the Documents page: a step that is new has no documents until they add them there (the event `process.followed`, written once the projects have followed). Open pages fetch the route again (`process.changed`).

## Projects under way

R&D projects run for a year or more, so a change that reached only new projects would take years to show. A project under way follows a change where it has not started the changed steps ([P160](./decisions.md)). One rule, `followRoute` in `shared/`:

| The project… | What happens |
|---|---|
| has ended (launched, closed or dropped) | It stays as it is |
| has a step open now whose work changed (who does or signs it, its working days, whether it is a checkpoint) | It waits, and follows by itself when that step is finished. The people working on the step were given it as it was |
| anything else, on hold too | It follows at once |

When a project follows:

- **What it has done is never changed.** A finished step stays as it was signed, whatever changed about it since. If a finished step gained or lost its sign-off, the steps that wait for it still count it as finished.
- **A step added ahead of it** waits its turn, and opens with its tasks when the steps before it are finished. If its turn has already come and nothing after it has started, it opens at once ⚠ ([W30](./open-questions.md#workflow)).
- **A step added behind it** (a step that comes after it has already opened) is **not needed in this project** ⚠ ([W29](./open-questions.md#workflow)). It shows on the project as that, asks nobody for anything, and counts as finished for the steps that wait for it. If work is later sent back to before it, it is on the way again and is done like any step.
- **A step taken off the route** stays in a project that had started it, as it was: it can be finished, its documents stay, it is never opened again, and nothing waits for it. A project that had not reached it does not have it, and a target the VP set on it is taken off, since it could never be reached.
- **A project on hold** moves and opens nothing until it is resumed.
- **Tasks, messages and dates** are made as for any action: a step that opens gives its doers their tasks, and the project's dates are worked out again. A new step has no planned dates, so the forecast can move.

How it runs:

- **A project's own route** is the route in use plus any taken-off step the project had started (`routeOfRun`). Everything about a project goes by that: its page, its documents, its tasks, its dates.
- **When a change is put into use**, every project under way that can follow is moved, each in its own change with its run locked, so one that cannot be moved does not stop the others. The move is recorded on the project as COAL's doing (`project.route_changed`, in its Activity and in the audit trail): the admin is on no project.
- **A project left waiting** is tried again at the end of every action on it (`performAction`), in the action's own transaction behind a savepoint. So it follows the moment its open step is signed, and the preview of that sign-off shows what following will open.
- **No row is ever removed.** A step a project does not have to do is `cancelled` in a project that is not dropped (`isNotNeeded`).
- **The admin sees numbers only**: before putting a change into use, how many projects under way follow at once and how many follow later; never which. The VP and the R&D Head, who see every project, are told which.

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
| A project following a change: the rule, a project's own route | `followRoute`, `routeOfRun` in `shared/src/process/follow.ts` (tests: `follow.test.ts`); `advance`, `isNotNeeded` in `engine.ts` |
| Moving a project, and trying again after each action | `followProject`, `followIfBehind` in `backend/src/modules/rnd/actions.ts`; `moveRunToVersion` in `process/service.ts` |
| The sweep after a change, and the count before it | `backend/src/modules/rnd/follow.ts`, registered by the route's key in `process/followers.ts` |
| Reading the set-up, putting a change into use, the problems in plain words | `routeSetup`, `changeRoute`, `problemText` in `backend/src/modules/process/setup.ts` |
| The table, and loading the route files | `process_versions` in `process/tables.ts`, `loadProcessVersions` in `process/service.ts` |
| The endpoints | `processes.setup`, `processes.change` in `shared/src/schemas/process.ts` ([api.md](./api.md#setting-up)) |
| Who may | `processSetup.read`, `processSetup.write` in `permissions/rules.ts`: the admin alone |
| The page | `web/src/app/(setup)/setup/route/page.tsx`, `web/src/components/route-step-dialog.tsx` (a step's box), `web/src/lib/route-working-copy.ts` (the copy kept in the browser), text under `setup.route` and `confirm.route` in `web/messages/en.json` |
| Telling the VP and the Head, and open pages | `onRouteChanged` in `backend/src/modules/notifications/subscriptions.ts` |
| The tests | `backend/test/route-page.test.ts`, `backend/test/route-follow.test.ts` |
