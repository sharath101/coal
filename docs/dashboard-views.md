# Dashboard widgets and views

**Read this when** you add or change a widget, a card's size, a view, what a role's Dashboard shows, or the admin's Dashboards page.
**Related:** [dashboard.md](./dashboard.md) for the page itself, [api.md](./api.md#dashboard-and-notifications) for the endpoints, [roles-and-access.md](./roles-and-access.md) for what each person may see.

---

A **widget** is one subject COAL counts and lists; a **card** is a widget placed on a page at a size; a **view** is a named, ordered list of cards, and each role has one. The view says what is shown, the widget says whose data it is, and neither grants access ([dashboard.md § Widgets](./dashboard.md#widgets), [P148](./decisions.md)).

## Sizes

| Size | What the card shows |
|---|---|
| `number` | The widget's numbers and one line, the row that matters most. The whole card opens the panel |
| `list` | The numbers and the top few rows |
| `board` | A wide card: the numbers, a bar for each group, and every row of each group as a small chip |

A card on a view is `{ id, widget, size, title?, tab?, filters? }`. It may only use what its widget offers: one of its sizes, one of its tabs, and those of its filters that narrow without naming a project (`line`, `stage`, `health`, `due`, `kind`), set to a value people can pick in the panel. A card that shows only part of its widget (a tab, or what its filters leave) has a name of its own. `cardProblem` and `viewProblem` in `shared/` (`widgets/views.ts`) check it; the backend also checks that a product line is one of Jayon's.

A card that shows part of its widget shows **one number**: how many rows that part has, the same count as the panel it opens. So its number always fits its name. The projects card is the one exception: its own numbers and bars follow its filters, so a card for Spine counts Spine.

## A widget's definition

Every widget is defined in `shared/` (`widgets/definitions.ts`), and its data is worked out in `backend/src/modules/widgets/`.

```ts
interface WidgetDefinition {
  key: WidgetKey;                  // 'my-tasks'
  title: string;
  band: 'work' | 'oversee' | 'more';  // where its cards sit on the page
  audience: 'everyone' | 'has_people_below';
  sizes: CardSize[];               // the sizes a card of it may take; the first is the usual one
  pinned?: true;                   // My work: first on every page, never taken off
  tabs: string[];                  // 'todo', 'waiting', …
  filters: string[];               // 'project', 'step', 'kind', 'due', 'show', …
  shows?: string[];                // the parts a number can show alone: 'overdue', 'atRisk', …
  columns: string[];               // the panel's columns, as keys of each row's cells
  compactCells: string[];          // the cells a card shows under a row
  actions: WidgetAction[];         // what a row may offer: done, more_time, sign, …
  refreshOn: string[];             // events that make it refresh
}
```

## A widget's data

**A number shows its part.** Where a widget counts a part of its rows (overdue steps, checkpoints within 14 days, my projects off track), that count `opens` the widget with `filter[show]` set to the count's own key, and the handler lists only the rows the number counts. So a new number needs no filter of its own: its key goes in the widget's `shows`. The numbers themselves stay the whole widget's while a part is shown. A number that already has a filter or a tab uses it instead (late tasks, a project's health, unread messages).

**One shape for every widget.** `GET /widgets/{key}` returns `counts` (the numbers, each with a tone and where it `opens`), `rows`, `tabs`, and a `breakdown` where the widget has groups to draw as bars. A row has a title, a subtitle, a link, a tone, badges, a `group`, `cells` and the `actions` this person may take, plus references (task, request, project, step) for those actions. A client needs no code of its own for a new widget, only labels; My work is the one card drawn on its own.

**Grouped by product line** ([P114](./decisions.md)). A widget whose rows belong to a project puts them under a heading for that project's product line. A row's `group` is the line, and the server sorts the rows so each line's rows sit together, the lines by name, and work on no project last. My work is one list, in order of due date, with no headings. The **Projects** page and the **My tasks** page are divided the same way, by one pure rule, `groupByLine` in `shared/` (`rules/lines.ts`).

## The widgets

| Widget | Where | Its card | Its panel |
|---|---|---|---|
| **My work** | Work, first | See [dashboard.md § My work](./dashboard.md#my-work) | None: its numbers open the others |
| **My tasks** | Work | Late, due this week; the most urgent | Tabs: To do, Waiting, To assign (only for someone with work to give out), Done. Filters: project, step, kind, due date. Actions: mark done, more time, remind the signers, assign, open the step |
| **Waiting for my signature** | Work | How many, the oldest in days | Each document row or step sign-off, with Sign or Return |
| **Messages and activity** | Work | My latest notifications | The full feed, mark as read. Opened from the bell |
| **R&D today** (`pipeline`) | Oversee | Running projects on track, at risk, off track, and late milestones; a bar for each product line; the few projects that need attention, each with why. As a board, every project as a chip (code and stage, coloured by health) | Every project: line, stage, open steps, Lead, days in stage, health, forecast launch; how many are in each stage |
| **My projects** | Oversee | The projects I am on or lead: stage, health, next due date, next milestone | The same, in full |
| **Delays and risks** | Oversee | Overdue steps, at-risk steps, late milestones, reasons to confirm; the worst slip | Each delay: owner, planned and forecast dates, days late, reason and cause. A deviations tab |
| **My team** (`team-workload`) | Oversee | People below me, their open and overdue tasks | Person by week; a row opens the person's record on [My team](./my-team.md#the-pages) |
| **Upcoming checkpoints** | More | The next checkpoints (4, 12, 18, 23) | For each: whether its inputs are finished, and who signs |
| **Coming up** | More | My steps that will open soon | Each with what it waits for ("Your part starts after step 5, expected 3 Feb") |
| **How it's going** | More | My on-time rate, and my team's | The [measures](./my-team.md#the-measures), for me and for each person below me |

## What each widget counts

- **My tasks:** my assigned tasks (signatures are on their own widget). "This week" runs to the coming Sunday. Tabs: To do, Waiting (the step is with its signer: not late, [P69](./decisions.md)), Done (the last 50), and for a lead **To assign**: the step work waiting for them to give to one of their people ([P164](./decisions.md)), which is not their own work and is counted in no other tab; its rows offer **Assign** and Open step. A task is under way from the moment I have it ([P138](./decisions.md)). A waiting task shows **who it waits on** instead of its own date ("With the Board", or "Board 4d late" in amber), and offers **Remind them** ([P110](./decisions.md)). A step's task offers **More time** and **Open step**, not Mark done: it follows its step ([workflow.md](./workflow.md#starting-steps)). Mark done is for work given by hand, own tasks and corrective actions, and a late corrective action can't be marked done until its deviation is recorded.
- **Waiting for my signature:** the document rows waiting for me, and the step sign-offs assigned to me, oldest first. *Overdue* counts both kinds past their date: a step sign-off's own, a document row's signature window.
- **R&D today:** every project; status, so open to everyone. The card counts the running ones, and follows its own filters, so a card for one line counts that line only.
- **My projects:** the projects I'm on, and for a Lead their line's, each with the next milestone not reached yet, marked when it is late or at risk.
- **Delays and risks:** every running project's overdue and at-risk steps, with the owner (the people holding the step's work tasks; once the step is handed in, the signers who have not signed yet, as "Board sign-off: Mira, Chet"), the dates, days late, and the reason and cause of the latest deviation. The cause shows by name only to those allowed; the sentence of explanation appears on the Deviations tab only for people in the project's scope ([roles-and-access.md](./roles-and-access.md#content-is-need-to-know)). Late and at-risk milestones are listed with them, marked "Milestone", and counted apart.
- **My team:** for anyone with people below them on the org chart (the Board, the VP, the Head, the Leads, the DARD Lead, the Asst. Managers). The open tasks of each person below me, by when they fall due; signatures are counted apart, as on My tasks. Who is below me is the chart's answer alone ([my-team.md](./my-team.md#who-is-in-my-team)): a Lead's people are their line's design engineers. A row opens the person's record.
- **Upcoming checkpoints:** the next unfinished checkpoint of each running project. Status, so open to everyone.
- **Coming up:** the steps of mine that are still locked, in projects I'm on (or lead): the step's doers include my role, or "the project team" and I'm on it.
- **How it's going:** my [measures](./my-team.md#the-measures) over the last 90 days, then each person below me: the numbers of My team's shortest period, counted by the same code. A row opens the person's record.
- **Messages and activity:** my notifications, newest first.

## Views

| View | Roles | Cards, in order |
|---|---|---|
| Leadership | Board, VP | My work · R&D today (list) · Delays and risks · Upcoming checkpoints · How it's going |
| Department head | R&D Head | My work · R&D today (board) · My team · Delays and risks · Upcoming checkpoints · Coming up · How it's going |
| Lead | R&D Lead | My work · My projects (list) · My team · Upcoming checkpoints · Coming up · How it's going |
| Team member | Everyone else in R&D, and any role not listed | My work · My projects (list) · My team · Coming up · How it's going |
| Outside R&D | Company QA, Quality Control, Production, Marketing | My work |

Cards with no size named are `number` cards. My team shows only to people whose box leads people, so in the Team member view it appears for a manager (the DARD Lead, the Asst. Managers) and for nobody else. No starting view of the Board's has it; the admin can add it.

These are the views COAL **starts with** (`DEFAULT_VIEWS` and `VIEW_OF_ROLE` in `shared/src/widgets/views.ts`). They are data from then on: the admin changes them on the Dashboards page ([P150](./decisions.md)).

- **Put in once.** A starting view is loaded only if it was never there (by its seed key), and a role is given a view only together with the view it starts with. So a deploy never overwrites a change made on the page, puts back a view that was taken off, or moves a role.
- **One view per role.** A role with no view of its own gets the default view (Team member). There is always exactly one default, and it can't be taken off.
- **What a person gets.** `GET /widgets` gives the cards of their role's view that have something for them, with My work first whatever the view says. A card that is no longer valid, because its widget changed after the view was saved, is left out instead of failing.

## The Dashboards page

At `/setup/dashboards`, for the [admin](./roles-and-access.md#the-admin) only. It shows how the pages are arranged, never what is on them: the admin sees none of the work.

- **The list.** Each Dashboard with the roles that get it, how many people that is, and its cards in order with their sizes. The default one is marked "Everyone else".
- **Change.** Its name, the roles that get it, and its cards: add a card from COAL's widgets, set its size, move it up or down, take it off. My work stays first and can't be taken off. A role that is ticked leaves the Dashboard it had; a role that is unticked goes back to the default one.
- **Make a card.** "Add a card" asks what it is about, one of COAL's widgets, and then lets the admin show only part of it, with the same choices people have in that widget's panel (a product line, a stage, health, what is late, a kind of task, one of its tabs), pick its size, and name it: *Spine projects off track* as a number, *Trauma delays* as a list, *Late tasks* as a number. A card that shows only part must be named. There is no other way to make a card: no choosing of tables, columns or sums ([P151](./decisions.md)). What COAL doesn't count yet (budgets, prototypes) needs a new widget, which is a developer's work.
- **Add a Dashboard,** or **take one off the list** (its roles go back to the default; it can be put back). Nothing is ever deleted.
- **Saving asks first** ([P107](./decisions.md)), and says how many people have that Dashboard. They see the change at once: open Dashboards are told to fetch their cards again.
- **It can't show anyone what they may not see.** The page only arranges cards. A card may use only what its widget offers, checked on the page and again in the backend (`viewProblem`); a card whose widget has nothing for a person is left off their page; and every widget still counts only what its viewer may see.
- **Recorded.** Each change is in the audit trail with the view before and after (`dashboard_view.added`, `dashboard_view.changed`). The assistant can't read or change the set-up.

Tables: `dashboard_views` and `dashboard_view_roles` ([data-model.md](./data-model.md#notifications-and-platform)). Endpoints: [api.md](./api.md#setting-up). Code: `backend/src/modules/widgets/views.ts`, `web/src/app/(setup)/setup/dashboards/page.tsx`, `web/src/components/dashboard-view-dialog.tsx`.
