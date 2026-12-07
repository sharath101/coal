# My team

**Read this when** you work on who is below whom, the My team page, a person's record, or the measures of people.
**Related:** [roles-and-access.md](./roles-and-access.md#the-org-chart) for the org chart, [dashboard.md](./dashboard.md#measures) for the measures of projects, [dashboard-views.md](./dashboard-views.md) for the Dashboard's cards about people.

⚠ marks an assumption. See [open-questions.md](./open-questions.md#people-and-access).

---

## Who is in my team

The org chart decides, and nothing else ([P153](./decisions.md)).

- **The people I manage** are the people who report to me: I hold the nearest box above theirs that has anyone in it. So while a line has no Lead, its design engineers are the Head's.
- **Everyone below me** is the people I manage, the people they manage, and so on down.
- **A box with a seat for each product line** counts for its own line: the Spine Lead manages Spine's design engineers, not Trauma's.
- **The Board is one box.** The VP reports to the MD and the CEO both, so each of them has everyone under the VP below them, by name ⚠ ([A3](./open-questions.md#people-and-access)).
- **A Lead's team is their own line's people.** The people from DARD, PME, R&D Ops and AEMS on a Lead's projects report to someone else, so they are in that person's team, not the Lead's. The Lead still runs them on those projects: assigning work, confirming a deviation, seeing who caused a delay ([P112](./decisions.md)).
- **The departments R&D works with** (Company QA, Quality Control, Production, Marketing) are on nobody's chart, so they are in nobody's team.
- **The admin** is nobody's colleague: in no team, with no team.

One piece of code answers it: `reportingLines` in `backend/src/modules/org/chart.ts` (pure), loaded for the people who work in COAL now by `reportingLinesOf` in `users/service.ts`. The Dashboard's cards about people ([My team and How it's going](./dashboard-views.md#what-each-widget-counts)) ask the same code, so a card and a page never mean different people. `GET /me` says whether a person's box leads people (`hasTeam`).

## The pages

**My team** (`/team`) is in the top bar of everyone whose box leads people. It shows little, and the rest is one press away:

- **Everyone below me, in one line:** how many people, the on-time share with how it moved from the period before, the tasks late now and how many people have some, what was sent back, how signatures are answered, and the signatures late now. Under it, who has the most open work.
- **Needs attention:** the people anywhere below me with work or signatures late now, the longest late first, each with the manager they report to. Six at first, and a button for the rest. This is what makes the page useful at the top, where the VP has one person reporting to them.
- **The people who report to me:** a card each, with their four numbers, and their own team in a line when they manage people. The card opens the person.
- **Open seats** in the boxes under mine, in one quiet line.
- **The period:** the last 3, 6 or 12 months. It is in the page's link, and carried from page to page.

**A person's record** (`/team/{id}`) is what My team opens, and what each person opens for themselves from their profile:

- **Who they are:** position, product line, who they report to. Above it, the way back up: *My team › Hari › Leela*.
- **Four numbers for the period,** each with what it is counted from and how it moved: on time, late now, sent back, signing. A sentence under them says how late the late work was, and how long a task took against its plan.
- **Finished, month by month:** a column for each month, on time below and late above, with the totals on the columns and the numbers of a month under the pointer. A table says the same to a screen reader.
- **Right now:** open tasks, due this week, with a signer, signatures waiting, and for a lead the work waiting for them to assign.
- **Why work was late:** what the records name as the cause of each late finish (themselves, someone else, a role, an outside party, a reason written on the task, none), and how many of those reasons someone above confirmed.
- **Their projects,** with health.
- **Every number opens the rows it counts** ([P152](./decisions.md)), over the page: where each belongs, its dates, how late it was, why.
- **Print summary** prints the record as it stands, on one page, without the bar and the buttons: for an appraisal meeting.
- **Their team,** under the record, when they manage people: the same view as My team, for them. Opening one of their people is how the page goes down the chart.

**The org chart** (`/team/chart`) is for the VP and the Board only, opened from My team's **See the whole org chart** ([P162](./decisions.md)). It draws the whole chart as a flow chart, from the Board down, level by level:

- **A box for each position**, with its people. The Board is one box, the MD and the CEO each with their title. A box with a seat per product line is drawn once for each line, so each Lead's box has their own line's design engineers under it.
- **What a box says:** the position and the product line, the people in it (a box with nobody says so), the seats still open, and how many people sit below a box that has boxes under it. **No numbers about work**: those are on the records the names open.
- **Boxes with nobody under them stack** in one column on a line down their left side, so the chart stays about seven boxes wide; on a phone it scrolls sideways inside its own space and opens on the top.
- **A name opens the person's record** where the viewer may open it, by the same rule as My team: the VP opens everyone below them, not the MD's or the CEO's; the Board opens everyone in R&D. The viewer's own box is marked *You*.
- **Works with R&D:** Company QA, Quality Control, Production and Marketing, which are on nobody's chart, in a row below it, with no lines.

The boxes are where people sit, not who manages whom when a box is empty: Trauma's design engineers stay in their box under the empty Lead's seat, while they report to the Head ([above](#who-is-in-my-team)).

Someone with nobody below them has no My team in the bar; `/team` takes them to their own record. The Dashboard's two cards about people open the same records from their rows.

Code: `web/src/app/(app)/team/`, `web/src/components/team/`. The org chart's boxes are built by the pure `chartBoxes` (`backend/src/modules/org/chart.ts`) and drawn by `org-chart.tsx`, its lines by the `org-*` styles in `globals.css`. The month chart is drawn by hand (`month-bars.tsx`), with its colours named in `globals.css` and checked for people who see colour differently.

## The measures

They measure the flow of work, not activity: no keystrokes, no screen time, no count of how often someone used the assistant ([P17](./decisions.md)). Each is counted from records that are already kept, so they work from the first day.

| Measure | How it is counted |
|---|---|
| **Finished** | Tasks done in the period: work of the route, work given by hand, own tasks, corrective actions. Signatures are counted below, not here |
| **On time** | Finished by the **first** due date ÷ finished with a due date, shown with what it is counted from ("9 of 11"). A task counts as done when the doers handed the step in, not when the signer signed. Moving a date doesn't improve it ([P56](./decisions.md)) |
| **Late finishes** | Working days past the first due date, over the late ones: the average and the worst |
| **Days per task against plan** | Working days from when a task opens to when it's done, and the days planned (to its first due date), on average |
| **Now** | Open tasks; how many are late and how many working days the oldest is late; how many fall due by Sunday; how many are with their signer. Work that waits for its signer is never late ([P69](./decisions.md)) |
| **Sent back** | The versions a person submitted (they signed Prepared) that a signer sent back with a comment, of the versions they submitted. A step returned by its signer counts through its sign-off record, against whoever handed it in. Beside it: work given by hand that whoever gave it reopened. *Work sent back by a step reset is nobody's, and isn't counted* |
| **Signing** | The signatures a person answered as reviewer or approver, document rows and step sign-offs alike: how many, the working days each waited on average, and how many were answered inside the signature window (3 working days, a setting). Sending work back is an answer |
| **Signatures waiting** | What waits for a person's signature now, how many are past their date (a step sign-off's own date, a document row's signature window), and how many days the oldest has waited |
| **To assign** | The step work waiting for a person to give to one of their people ([roles-and-access.md](./roles-and-access.md#the-lead-assigns)): how much, how much is past its date, and how many days the oldest has waited. It is nobody's open work until it is given, so it is counted here and not under Now |

- **Periods.** The last 3, 6 or 12 months ⚠ ([A14](./open-questions.md#people-and-access)): 90, 180 and 365 days back from today. Work belongs to the period it was finished in. The period just before, of the same length, is counted the same way to compare with.
- **Month by month.** Finished work falls into calendar months by the day it was done, so the months need no stored history. What can't be drawn this way is what stood open on a past day; that still needs daily snapshots ([dashboard.md](./dashboard.md#later)).
- **A team's numbers are pooled.** The team's on-time rate is all its finished tasks together, not the average of its people's rates.
- **Few tasks, no percentage.** Under 5 ⚠ ([A14](./open-questions.md#people-and-access)) the page shows the count alone ("2 of 3"). The Dashboard's card shows a percentage whatever it is counted from.
- **No score, no ranking, no targets.** Roles are not comparable, and a single score gets gamed. Jayon has given no targets, so no percentage is coloured good or bad: only facts are red, such as work that is late now ⚠ ([A14](./open-questions.md#people-and-access)).

Code: the pure rules are in `shared/src/rules/measures.ts`. `backend/src/modules/team/measures.ts` loads the records once (`loadFacts`: one query for each kind of record, whatever the number of people) and counts them for one person or for many (`periodOf`, `nowOf`). The Dashboard's cards ask the same functions, so a card and the page can't disagree.

## Who may open what

- **A person's record is theirs, and their line of managers'.** The person, and anyone above them on the org chart: nobody beside them, nobody below, and no Lead who only runs them on a project. One rule decides it (`team.read` in `permissions/rules.ts`, on the pure `inLineBelow`), and a refusal names who can.
- **A team is asked for by its head's record.** `GET /team?of=` gives the team of anyone whose record I may open, so going down the chart needs no rule of its own. Someone with nobody below gets an empty team, not a refusal.
- **The rows behind a number show where and when, not what.** Each row has its project, its step, its dates, how late it was and the category of a delay, which everyone may see as a project's status. More than that follows the rules that are already there:
  - **The words of a task** (its title, and the reason written when given work was finished late) show to whoever holds it, whoever gave it, and the people who may read its project's content; the Board at checkpoints only (`taskWordsVisible`, the rule the project page uses). The route's own work is named after its step, so its name always shows. A person's own task on no project is theirs alone: their manager sees that it exists and its dates.
  - **A document is never named.** A row for a version that was signed or sent back says "Document" or "Step sign-off", the project and the step. Even that a document exists can be need-to-know (the budget annex), and the step is one press away for whoever may read it.
  - **The name behind a delay** follows `causeNameVisible`: a manager who is not on the project sees that a person was named, not who.
- **The assistant can't read any of it.** The endpoints have no tool. It still reads the two Dashboard cards about people as the person asking, which show the same numbers of the people below them.
- **The admin sees none of it**, like everything else people work with.

Endpoints: [api.md](./api.md#my-team). Code: `backend/src/modules/team/` (`service.ts`, `routes.ts`; no tables of its own), `shared/src/schemas/team.ts`. Tests: `backend/test/team.test.ts`, and the record cases in `permissions.test.ts`.

**At Jayon's size.** A team view is about ten queries whatever the team's size, and the records are counted in memory. That suits R&D. For 800 people and a year of work, the period counts should move into the database (grouped by person and month) ⚠.
