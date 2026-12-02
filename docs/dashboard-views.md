# Dashboard widgets and views

**Read this when** you add or change a widget, a card's size, a view, or what a role's Dashboard shows.
**Related:** [dashboard.md](./dashboard.md) for the page itself, [api.md](./api.md#dashboard-and-notifications) for the endpoints, [roles-and-access.md](./roles-and-access.md) for what each person may see.

---

A **widget** is one subject COAL counts and lists; a **card** is a widget placed on a page at a size; a **view** is a named, ordered list of cards, and each role has one. The view says what is shown, the widget says whose data it is, and neither grants access ([dashboard.md § Widgets](./dashboard.md#widgets), [P148](./decisions.md)).

## Sizes

| Size | What the card shows |
|---|---|
| `number` | The widget's numbers and one line, the row that matters most. The whole card opens the panel |
| `list` | The numbers and the top few rows |
| `board` | A wide card: the numbers, a bar for each group, and every row of each group as a small chip |

A card on a view is `{ id, widget, size, title?, tab?, filters? }`. It may only use what its widget offers: one of its sizes, one of its tabs, and those of its filters that narrow without naming a project (`line`, `stage`, `health`, `due`, `kind`). `cardProblem` and `viewProblem` in `shared/` (`widgets/views.ts`) check it.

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
  filters: string[];               // 'project', 'step', 'kind', 'due', …
  columns: string[];               // the panel's columns, as keys of each row's cells
  compactCells: string[];          // the cells a card shows under a row
  actions: WidgetAction[];         // what a row may offer: done, more_time, sign, …
  refreshOn: string[];             // events that make it refresh
}
```

## A widget's data

**One shape for every widget.** `GET /widgets/{key}` returns `counts` (the numbers, each with a tone and where it `opens`), `rows`, `tabs`, and a `breakdown` where the widget has groups to draw as bars. A row has a title, a subtitle, a link, a tone, badges, a `group`, `cells` and the `actions` this person may take, plus references (task, request, project, step) for those actions. A client needs no code of its own for a new widget, only labels; My work is the one card drawn on its own.

**Grouped by product line** ([P114](./decisions.md)). A widget whose rows belong to a project puts them under a heading for that project's product line. A row's `group` is the line, and the server sorts the rows so each line's rows sit together, the lines by name, and work on no project last. My work is one list, in order of due date, with no headings. The **Projects** page and the **My tasks** page are divided the same way, by one pure rule, `groupByLine` in `shared/` (`rules/lines.ts`).

## The widgets

| Widget | Where | Its card | Its panel |
|---|---|---|---|
| **My work** | Work, first | See [dashboard.md § My work](./dashboard.md#my-work) | None: its numbers open the others |
| **My tasks** | Work | Late, due this week; the most urgent | Tabs: To do, Waiting, Done. Filters: project, step, kind, due date. Actions: mark done, more time, remind the signers, open the step |
| **Waiting for my signature** | Work | How many, the oldest in days | Each document row or step sign-off, with Sign or Return |
| **Messages and activity** | Work | My latest notifications | The full feed, mark as read. Opened from the bell |
| **R&D today** (`pipeline`) | Oversee | Running projects on track, at risk, off track, and late milestones; a bar for each product line; the few projects that need attention, each with why. As a board, every project as a chip (code and stage, coloured by health) | Every project: line, stage, open steps, Lead, days in stage, health, forecast launch; how many are in each stage |
| **My projects** | Oversee | The projects I am on or lead: stage, health, next due date, next milestone | The same, in full |
| **Delays and risks** | Oversee | Overdue steps, at-risk steps, late milestones, reasons to confirm; the worst slip | Each delay: owner, planned and forecast dates, days late, reason and cause. A deviations tab |
| **My team** (`team-workload`) | Oversee | People below me, their open and overdue tasks | Person by week; reassign (where allowed) |
| **Upcoming checkpoints** | More | The next checkpoints (4, 12, 18, 23) | For each: whether its inputs are finished, and who signs |
| **Coming up** | More | My steps that will open soon | Each with what it waits for ("Your part starts after step 5, expected 3 Feb") |
| **How it's going** | More | My on-time rate, and my team's | The [measures](./dashboard.md#measures), for me and for each person below me |

## What each widget counts

- **My tasks:** my assigned tasks (signatures are on their own widget). "This week" runs to the coming Sunday. Tabs: To do, Waiting (the step is with its signer: not late, [P69](./decisions.md)), Done (the last 50). A task is under way from the moment I have it ([P138](./decisions.md)). A waiting task shows **who it waits on** instead of its own date ("With the Board", or "Board 4d late" in amber), and offers **Remind them** ([P110](./decisions.md)). A step's task offers **More time** and **Open step**, not Mark done: it follows its step ([workflow.md](./workflow.md#starting-steps)). Mark done is for work given by hand, own tasks and corrective actions, and a late corrective action can't be marked done until its deviation is recorded.
- **Waiting for my signature:** the document rows waiting for me, and the step sign-offs assigned to me, oldest first.
- **R&D today:** every project; status, so open to everyone. The card counts the running ones, and follows its own filters, so a card for one line counts that line only.
- **My projects:** the projects I'm on, and for a Lead their line's, each with the next milestone not reached yet, marked when it is late or at risk.
- **Delays and risks:** every running project's overdue and at-risk steps, with the owner (the people holding the step's work tasks; once the step is handed in, the signers who have not signed yet, as "Board sign-off: Mira, Chet"), the dates, days late, and the reason and cause of the latest deviation. The cause shows by name only to those allowed; the sentence of explanation appears on the Deviations tab only for people in the project's scope ([roles-and-access.md](./roles-and-access.md#content-is-need-to-know)). Late and at-risk milestones are listed with them, marked "Milestone", and counted apart.
- **My team:** for anyone with people reporting to them on the org chart (the VP, the Head, the Leads, the DARD Lead, the Asst. Managers); never the Board, who see department totals. The open tasks of each person below me, by when they fall due. A Lead's people are those below them on the chart and everyone in R&D on their line's projects. Only the VP, the Head and the Leads can reassign from it.
- **Upcoming checkpoints:** the next unfinished checkpoint of each running project. Status, so open to everyone.
- **Coming up:** the steps of mine that are still locked, in projects I'm on (or lead): the step's doers include my role, or "the project team" and I'm on it.
- **How it's going:** my measures, then each person below me. The Board sees department totals, not people.
- **Messages and activity:** my notifications, newest first.

## Views

| View | Roles | Cards, in order |
|---|---|---|
| Leadership | Board, VP | My work · R&D today (list) · Delays and risks · Upcoming checkpoints · How it's going |
| Department head | R&D Head | My work · R&D today (board) · My team · Delays and risks · Upcoming checkpoints · Coming up · How it's going |
| Lead | R&D Lead | My work · My projects (list) · My team · Upcoming checkpoints · Coming up · How it's going |
| Team member | Everyone else in R&D, and any role not listed | My work · My projects (list) · My team · Coming up · How it's going |
| Outside R&D | Company QA, Quality Control, Production, Marketing | My work |

Cards with no size named are `number` cards. My team shows only to people with someone below them, so in the Team member view it appears for a manager (the DARD Lead, the Asst. Managers) and for nobody else.

The views are in code for now (`DEFAULT_VIEWS` and `VIEW_OF_ROLE` in `shared/src/widgets/views.ts`). `GET /widgets` gives a person the cards of their role's view that have something for them, with My work first whatever the view says.
