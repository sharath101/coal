# Dashboard

**Read this when** you work on the Dashboard page, My work, the project page, measures, health, deadlines, alerts, deviations, a project's milestones or notifications.
**Related:** [dashboard-views.md](./dashboard-views.md) for each widget and view, [roles-and-access.md](./roles-and-access.md) for what each person may see, [api.md](./api.md#dashboard-and-notifications) for the widget endpoints, [workstation-and-ai.md](./workstation-and-ai.md) for "Ask AI".

---

## What the Dashboard is for

The Dashboard is one of each person's two pages; the Workstation is the other. A toggle in the top bar switches between them. The website comes first; the mobile app comes later.

It says two things at once, and little else ([P147](./decisions.md)):

1. **How much work waits for me.** My tasks and the signatures I owe.
2. **How what I oversee is doing.** The projects, and the people below me.

Everything else is one click away. Every number comes from the database, never from the AI. Every widget counts only what the viewer may see.

**Where it stands.** The page, the widgets, the project page's dates and health, deviations, reminders, notifications and the live stream are built. Each role's page is a view, kept as data: the admin changes it on the Dashboards page ([dashboard-views.md](./dashboard-views.md#the-dashboards-page)).

## The page

Top to bottom:

- **The day, a greeting and one sentence** that says what waits for me before any card is read: how many tasks are late and how many signatures are waiting ("2 tasks are late and 3 signatures are waiting for you."), or that nothing is. Someone whose page has the projects card also reads how many projects are off track. The numbers are those of the cards below, asked for the same way, so the sentence and the cards never disagree.
- **My work**, for everyone ([below](#my-work)).
- **What I oversee:** the projects and the people, as the person's [view](./dashboard-views.md#views) sets them. Someone outside R&D has nothing here.
- **A quiet row** of small cards: the next checkpoint, what is coming up for me, how it is going.

The page shows numbers first and few lists: only what to do next, and what needs attention. Messages are behind the bell, not on the page. How a card looks and moves is in [architecture.md § How the website looks](./architecture.md#how-the-website-looks).

- **Pressing a card anywhere** opens its panel. My work has no panel of its own, so it opens My tasks.
- **Pressing a number** opens the panel where that number stands, on every card: "Late 2" opens My tasks with only the late ones, "Off track 1" the projects with only those, "Overdue steps 4" the delays with only those four. Inside a panel the numbers do the same ([P152](./decisions.md)).
- **The panel** is a widget in full: tabs, filters, a table, and actions on a row. It opens over the Dashboard (full screen on a phone), has its own link (`/dashboard?w=my-tasks&due=overdue`), and Back or Esc closes it. Any widget a person may use opens this way, on their page or not.
- **Rows** open the project page, the step, the document or the task.
- **Ask AI** is in the panel: it opens the Workstation with that widget as context ([workstation-and-ai.md](./workstation-and-ai.md)).
- **Live.** When something relevant changes, the card refreshes itself ([architecture.md](./architecture.md#events-and-live-updates)).

### My work

The first card on every page, and one no view can take off: nobody's own work can be hidden.

- **Numbers:** *Late* and *Due this week* (my tasks), *To sign* with how long the oldest has waited, *To assign* (a step's work waiting for me to give to one of my people, shown only when there is some: [roles-and-access.md](./roles-and-access.md#the-lead-assigns)), and *To confirm* (delay reasons waiting for me, shown only when there are some). They are counted by the same code as the widgets they open, so they can't disagree with them.
- **Next up:** my tasks and the signatures I owe in one list, the earliest due first, five of them. A document's signature is due when its signature window ends (3 working days after it was asked for).

## Widgets

Three words ([P148](./decisions.md)):

- A **widget** is one subject COAL knows how to count and list: my tasks, the projects, the delays. It is code, defined in `shared/` (`widgets/definitions.ts`), so the website, and later the mobile app, draw the same thing. Each department's module adds its own.
- A **card** is a widget placed on a page at a size, under its own name where it has one, and narrowed to a tab or filters where it shows only part of the widget.
- A **view** is a named, ordered list of cards. Each role has one.

And three rules:

1. **The view says what is shown.**
2. **The widget says whose data it is.** Its numbers follow the viewer: my tasks, my line's projects, the people below me. A widget with an audience (`has_people_below`) leaves itself off the page of someone it has nothing for.
3. **Neither grants access.** A widget's data never looks at the view, and counts only what the viewer may see. So no arrangement can show someone what they may not see.

Each widget, what it counts, the sizes a card can take, the shape of a widget's data and the views each role starts with are in [dashboard-views.md](./dashboard-views.md).

## The Projects page

Every project, by product line, one row each, with only what places it: its name and code, **Now at** (the steps open now, by number and name, the first three and "+n more"), the forecast launch, the next milestone, its health and its status. Who started it and its stage are in the project's About box.

## The project page

Opened from any widget row. It shows little ([P136](./decisions.md), [P143](./decisions.md)): what a person needs to see where a project stands and to act, with the rest one button away.

- **Header:** code, name, status, health, product line, stage, the planned and forecast launch and the slip, and the VP's buttons (hold, resume, drop). **About this project** opens a box with the description, who started it and why it is at risk or off track.
- **The route:** every step in its stage, live: locked, in progress (from the moment it opens), in review, returned, approved, not required. A stage nobody is working in is one line ("Stage 1 · 6 of 6 done") that opens on a click; a stage with a step in progress, in review or returned is open. Overdue steps get a red ring, and reopened steps show their iteration.
- **When the route has changed under the project** ([route-page.md](./route-page.md#projects-under-way)), the route shown is the project's own: the stages it had started are as they were, and the stages it had not are the route in use. Nothing on a step says so, because nothing the project is doing changed. The Activity says when the project took the change, and from which stage.
- **A step** opens when it is in progress, in review or returned, and shows:
  - its **dates**: planned start and end, the forecast end and how late it is. Once the step is finished, the day it finished stands in place of the forecast ("Finished 1 Dec");
  - what it **waits for** or still **needs** before it can go on, and a decision or a prerequisite ([workflow.md](./workflow.md#starting-steps)) the person can act on now;
  - its **documents**, as the Documents page sets them ([documents-page.md](./documents-page.md#on-a-project)): each one's name, whether the step needs it, who prepares it, whether it is made, and the documents made. A document's number and title, and its "n versions", open the **document's box** over the page ([P157](./decisions.md)): the version shown large, every version beside it (pick one to read it, download any), and only what the person can do now (upload a new version, fill it in with the assistant, send it for signature, sign), with comparing, attachments and Ask AI behind **More**. There is no page for a document: its address is the project's, `?step=…&document=…`, and closing the box leaves the step in view. **Preview** opens the PDF of its latest version in a large box and **Download** saves that version's own file (the Word file, a drawing), or the PDF where it has no other file, without leaving the page. A document the person sees only the outcome of has neither ([P130](./decisions.md)). **Add document** while the step is open, in a box over the page where the kind is chosen and the file uploaded ([P158](./decisions.md));
  - its **tasks**: the work people gave at the step ([roles-and-access.md](./roles-and-access.md#tasks-given-at-a-step)), open ones first: what, who, the due date, how late, what it asks for and what came back, with **Add task**, **Mark done** for the person it is for, and **Reopen** for whoever gave it. A few finished ones stay in view; a longer list folds under "n done";
  - its **buttons**: submit, approve, return, send back, raise a corrective action. Each asks first, and one that needs words (a comment, a reason) opens a box with only that.
- **More about this step** opens a box with the rest: who does and signs it, all it waits for, its prerequisites and decisions, the route's own work, earlier iterations, who prepares, reviews and signs each document, and its attachments and sources (a file handed in with a task is among them).
- **Beside the route:** the **team** and the project's **milestones**, with their target dates and state ([below](#milestones)); the VP and the R&D Head add, change and remove milestones here. **Project sources** and **Activity** are one line each, and open on a click.
- **Timeline tab:** the [Gantt chart](#the-gantt-chart), then planned against forecast, the milestones, and the deviations.

Content inside the page follows the access rules ([roles-and-access.md](./roles-and-access.md#what-people-can-see)). Someone who may only see status sees the route, dates and owners, but not the documents.

## Measures

They measure the flow of work, not activity: no keystrokes, no screen time. **The measures of people** (on time, late finishes, sent back, signing, what is open now) are defined in [my-team.md](./my-team.md#the-measures) and shown on My team, on a person's record and in How it's going. Each person sees their own. Everyone with people below them on the org chart sees theirs ([my-team.md](./my-team.md#who-is-in-my-team)), with the reasons for any delay attached. A late task caused by a vendor shows that cause, and the person named can comment.

| Measure | Definition | Where it shows |
|---|---|---|
| Overdue steps | Project steps past their planned end and not yet approved | Delays and risks, project page |
| Schedule slip | Forecast launch minus planned launch, in days, per project | Project page, R&D today |
| Days per stage | Days since the stage's first step opened. *Against plan, and per stage, comes with the history snapshots* | R&D today |

They are calculated live from tasks, signatures and deviations, so they work from day one. Finished work is drawn month by month from the records ([my-team.md](./my-team.md#the-measures)); a trend of what stood open on a past day needs daily snapshots, which come later.

### Health

Health uses dates only.

- **Step:**
  - *overdue:* past its planned end and not approved;
  - *at risk:* either of these is true (a step is under way from the moment it opens, so "due soon and not started" is not a test: [P138](./decisions.md)):
    - its forecast end is after its planned end;
    - a signature on it has waited more than 3 working days.
- **Project:**
  - **red** if a checkpoint is overdue, the forecast launch has slipped more than 30 days, a step is more than 10 working days overdue, or a [milestone](#milestones) is more than 10 working days late ⚠;
  - **amber** if any step is at risk or overdue, or any milestone is late or at risk;
  - **green** otherwise.

All thresholds are settings. A milestone uses the step setting (`redOverdueWorkingDays`) ⚠ ([W26](./open-questions.md#workflow)).

### The Gantt chart

Every project has one, at the top of its Timeline tab ([P161](./decisions.md)): a row for each step, by stage, against the months. It works out no date of its own: it draws the dates of the timeline, which the table under it gives in words.

| What is drawn | What it means |
|---|---|
| A pale slot | When the step was planned: the baseline and its changes, or the default length from the day the step opened. A step with no planned dates yet has none |
| A solid blue bar | The time the step took, or has taken up to today |
| A softer blue bar | The time the step is still expected to take |
| **Red** | Every day after the step's planned end: solid for days that have passed, softer for days still expected. A step that finished late keeps its red |
| A line, marked Today | Today. Left out once the project's dates are all in the past or the future |
| A diamond, on a row of their own | A milestone at its target date, in the colour of its state |

A step the project does not have to do has no bar. The box under the pointer (or on moving to a step with the keyboard) gives the step's state, its planned dates, its own dates, and how many working days it ran or is expected to run past its planned end. A step's name opens that step on the route. **Whole project** fits the chart to the page; **Close up** shows weeks, starting at today. The count beside the heading says how many steps have gone past their planned end.

Code: the parts of a bar and the months shown are pure rules in `shared/src/rules/gantt.ts`; the chart is `web/src/components/project-gantt.tsx`, drawn by hand, with its colours named in `globals.css` and checked for people who see colour differently. `daysOver` on a step of `GET /projects/{id}/timeline` is the working days past its planned end.

## Deadlines, alerts and deviations

**Where dates come from**

1. **Before the Action Plan.** Each step uses the default duration in the route definition (`default_days`, placeholders until W14 is answered), counted in working days from when it opens. A task is due on that date. A signature is due 3 working days after it is asked for.
2. **The baseline.** While step 5 is open, its doers (the Lead and the Head) write each role's planned start and end for the remaining steps as structured dates (`PUT /projects/{id}/timeline/plan`, on the project page's Timeline). The VP's sign-off at step 5 turns them into the **baseline**, which becomes everyone's due dates and the planned launch. If step 5 is submitted with no dates, the preview warns and the default lengths stay.
3. **Changes.** After the baseline, the Head changes a date with a reason; only the VP changes the launch step (25). Each change is a new row beside the baseline, which is kept, because the on-time rate is measured against first due dates. The Lead proposes a change by recording a deviation with a new date, which moves the forecast ([W13](./open-questions.md#workflow)).
4. **The forecast.** An open step's expected end is its start plus its length, moved later by a doer's new date from a deviation, and never into the past. Once the work is handed in, the step isn't finished until it is signed, so its expected end is the latest of today, the doer's new date and the signer's window after the hand-in (3 working days): it can be a day or two later than the deviation's new date, and that is not a disagreement. A waiting step starts when its inputs are expected to end. The project's forecast launch is the expected end of step 25. It's recalculated on every action, change and deviation, and every night at 00:10.

**The working calendar.** Monday to Friday, except the holidays and worked Saturdays in `work_calendar` (Jayon's calendar, [W22](./open-questions.md#workflow); a few made-up holidays until it arrives). Dates are calendar days in Indian time.

**Reminders and escalation.** These timings are settings (`settings`, key `schedule`; defaults in `shared/`), not code. They run each working day at 08:30 Indian time, once per person.

| When | What happens |
|---|---|
| 2 working days before the due date | A reminder to the assignee |
| On the due date | A reminder to the assignee and to the step's signer. The task turns red. The assignee is asked for a new expected date and the reason |
| 2 working days late | Tell the person they report to on the [org chart](./roles-and-access.md#assigning-work-and-making-requests), and, for people in R&D, the Lead of the project's line |
| 5 working days late | The task joins the exception list: one notification to the R&D Head and the VP, and a row in the Delays widget ([W24](./open-questions.md#workflow)) |
| A signature waiting | Reminders when due and every 2 working days after. An overdue VP or Board signature isn't escalated above them; the people who asked for it (those still holding the step's tasks) are told instead |
| Whenever the doers choose | **Remind them**, on the step, the doer's task or My tasks: each signer who has not signed yet gets the route's signature reminder, naming who sent it. Once a day per step, and recorded ([P110](./decisions.md)) |

Reminders aren't sent for a project on hold, or for a task waiting in a queue to be claimed.

**Work nobody has yet.** A step's work that waits for its lead to give it to someone ([P164](./decisions.md)) is reminded at the same four points, in COAL's own words: two working days before and on the due date, the lead ("Still to assign"); two working days late, the person the lead reports to; five working days late, the R&D Head and the VP. The work does not wait unseen because nobody has it.

**Deviations.** When a task will be late, or is, the assignee (or the Lead of the line, or the Head) records, from the task:

- **the reason**, picked from: waiting for another step, vendor delay, test lab delay, rework, person unavailable, scope change, other. Plus a sentence of explanation.
- **the cause:** a person, a role or department, or an outside party (vendor, lab, surgeon).
- **the new expected date.**

The new date becomes the task's due date (its *first* due date stays) and, while that work is open, holds the step's forecast. **A late step can't be submitted, and a late task of the route can't be closed, until a deviation explains the miss** (`DEVIATION_REQUIRED`). Once a step is handed in, the wait is its signers': the step stops asking its doers why it is late, and says instead who has not signed and how late they are ([P110](./decisions.md)). What explains a miss: for a step, a person's new date that hasn't passed yet; for a task, a deviation made for the due date it missed. Work given by hand (own tasks, assignments and requests) isn't on the plan, so it needs none ⚠ ([W25](./open-questions.md#workflow)). When the new date is missed too, the doer says why again. The project page and My tasks offer the form at that moment. The next role up the ladder, or anyone above in the project's scope (never the person who recorded it), confirms or corrects it: a correction is a new record pointing at the old one. The person or role named as the cause can add a comment. **When the step finishes by its planned end, a record nobody has reviewed closes by itself:** there was no delay after all, so it asks nothing of anyone and counts nowhere as waiting. It is kept as it was, and says the day the step finished; a step that finished late still has its reason to confirm ([P168](./decisions.md)). A deviation opens **in a box of its own** over the project's Timeline tab (`?tab=timeline&deviation=…`), with Confirm and Correct for whoever it waits for: the Dashboard's *To confirm*, the notification, WhatsApp and the assistant's citations all open it there, never the step's card. Who sees the named cause is in [roles-and-access.md](./roles-and-access.md#content-is-need-to-know).

## Milestones

A project's milestones are the targets the VP sets for it, so everyone can see whether the project is where it should be by a date ([P117](./decisions.md)). They are different for each project, and optional.

- **What a milestone is.** Either a **step of the route**, such as Board approval (4), Prototype approval (18) or Product launch (25), or something in the **VP's own words**, such as "Surgeon advisory meeting". Each may have a **target date**.
- **When they are set.** At Go the VP may add any number, or none. Afterwards the **VP and the R&D Head** ⚠ add, change (the target date, or the words) and remove them on the project page, each in a box over the page ([P163](./decisions.md)), while the project runs or is on hold. Each change asks first or ends in a button naming the act ([P107](./decisions.md)), and is recorded in the audit trail and the project's activity. A removed one is kept on record. The assistant reads them but can't change them.
- **Reached.** A step milestone is reached when its step is signed off (or marked done, for a step with no sign-off), on that day. If work is sent back and the step reopens, it isn't reached until the step is signed off again. One in the VP's own words is ticked off by the VP or the Head, with an optional note, and can be unticked.
- **State.** *Reached*; *late* once its target date has passed and it isn't reached, counted in working days; *at risk* while its step's forecast end is after the target; *on track*; or *no target date*. The state is worked out from today, so it changes as the days pass.
- **Where they show.** The project page lists them beside the route. The Timeline tab has a table of them: target, forecast and state. The Projects page and My projects show the next one not reached yet, marked when it is late or at risk. Delays and risks lists the late and at-risk ones with the late steps. A late or at-risk milestone counts in the project's [health](#health).

These are not the prerequisites some steps wait for, such as "material received" ([workflow.md](./workflow.md#starting-steps)): those are part of the route and the same on every project.

## Notifications and work messages

| Event | Who is told |
|---|---|
| A task is made for me; my part of a step opens | The assignee, with a work message. With nobody to have it yet: the lead who gives it to someone ("To assign"), or everyone who can claim it from a queue ([who gets a task](./roles-and-access.md#who-gets-a-task)) |
| A task is given to me by someone else | Me |
| A task of mine is given to someone else | Me: it is no longer mine |
| A signature is requested | The signer |
| The doers remind the signers of a handed-in step | The signers who have not signed yet |
| Work is returned for rework | The people still holding the step's tasks |
| Reminders and escalations | As in the table above |
| A checkpoint is decided; a project is put on hold, resumed or dropped | The project team |
| A deviation is recorded | The next role up, to confirm it; and the person named as the cause |
| I'm mentioned in a comment | Me *(later, with comments on steps)* |

- **Channels:** in-app on the website for now (the bell, and the Messages widget). Email follows once accounts have email addresses. WhatsApp alerts are built on a made-up phone ([whatsapp-messages.md](./whatsapp-messages.md#alerts-and-summaries)); a real number comes next, and push notifications come with the mobile app.
- **Work messages** are written from templates in the route definition (`messages` in the route file). For example: *"Your part on SPN-26-004: step 3, Project proposal, with the Spine Lead. The VP signs. Due 27 Nov. Input: Project Initiation Document; Market Research Survey."* The input is the documents of the steps it waits for, as the Documents page names them. A message never carries a comment, a reason or a document's content.
- **Live.** Open pages hear hints over the live stream and fetch what changed ([architecture.md](./architecture.md#events-and-live-updates)).
- **Privacy.** Messages sent outside COAL (email, and later WhatsApp and push) show no project details, for example "You have 1 new task in COAL". Opening COAL shows the details. For WhatsApp, Jayon may choose to show more ([AI7](./open-questions.md#ai), [whatsapp.md](./whatsapp.md#what-may-be-shown)).

## Later

- **Widgets from the step modules and from other departments,** as they are built: each module brings its own.
- **History:** trend charts, using daily snapshots.
- **More channels:** push notifications with the mobile app, a daily email digest, WhatsApp alerts, and work messages written by the AI.
