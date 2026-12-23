# WhatsApp: how messages look and behave

**Read this when** you work on what COAL sends on WhatsApp: an alert, a choice, an action card, the menu, the formatting, or what the assistant does there.
**Related:** [whatsapp.md](./whatsapp.md) for the plan, the phases and what may be shown, [api.md](./api.md#proposals-and-action-cards) for how an action card works underneath, [dashboard.md](./dashboard.md#notifications-and-work-messages) for the events.

**Built, on a made-up phone** ([whatsapp.md § Phase 1](./whatsapp.md#phase-1-build-it)); what is not built yet is marked *(later)*. ⚠ marks an assumption. The people and projects are made up, as in COAL's demo. Examples show [level 3](./whatsapp.md#what-may-be-shown), which shows most; lower levels say less in the same shape. `[Square brackets]` are buttons.

---

## How a message looks

One renderer in `shared/` turns every message, from the assistant or from code, into WhatsApp's form. Nothing is sent any other way, so everything looks alike.

| Rule | Why |
|---|---|
| The first line, in bold, says what it is about. The next says what is wanted | It is read in the list of chats, half a line long |
| One screen: about 900 characters. More goes behind **Tell me more**, or opens in COAL | Nobody scrolls a wall of text |
| Short lines, "- " or "1." for lists, one blank line between parts. No tables, no headings, no links written out inside a sentence | WhatsApp has no tables, and raw marks look broken |
| A table becomes one line for each row: **who or what** · the facts | The only form that survives a narrow screen |
| A project is its code, then its name (level 3): *SPN-26-004* Interbody cage. A step is its number and name | The same words as the website |
| Dates as "Fri 27 Nov", with "today" and "tomorrow". Never 27/11 | No doubt about the day |
| Three marks only: 🔴 late, 🟠 at risk, 🟢 on track, each with its word | Read at a glance, also by someone who sees colour differently |
| Sources in one last line: "From: SPN-26-004-TR-01 · Test report" | The website's citations, in the space there is |
| Stars and underscores in names and titles are made harmless | "FEA_v2_final" would turn half a message italic |
| One answer, one message | Each costs money and buzzes a phone |

If an answer takes long, the person sees "typing", and after 20 seconds one line that says what is being done: "Read a document…".

## Alerts and summaries

The danger here is spam: a chat that buzzes all day is a chat nobody opens. So there is one rule:

> **New work is a message of its own, every time. Everything else is set by the admin, for each role: at once, in a summary, or only in the bell.**

COAL already decides [who is told of what](./dashboard.md#notifications-and-work-messages), and all of it stays in the bell on the website. WhatsApp gets a part of it.

| What happened | Starts as ⚠ | The admin can change it |
|---|---|---|
| **I'm given work:** by a person, by my lead, or because my part of a step opened. It is mine at once; there is nothing to accept | **At once, each time** | No |
| **I'm asked something** by someone who can't assign me work ([a request](#a-request-is-not-an-assignment)) | **At once, each time** | No |
| Something to sign; work returned to me or reopened; work waiting for me to give out; a signer reminded by the doers | At once | Yes |
| Work I gave is done, or my request is answered | The Board: at once. Others: in the summary | Yes |
| **Reminders:** due soon, due today, late | In the summary. The Board, for what is late: at once, every second working day | Yes, and how often a late one repeats |
| Someone below me is late; a delay names me, or waits for me to confirm its reason | In the summary | Yes |
| A checkpoint decided; a project held, resumed or dropped; a project I follow changed *(later)* | In the summary | Yes |
| What I did myself, or already dealt with on the website | Never | No |

One thing that happens is one message: when a Board approval opens three steps for the same Lead, the Lead gets one message naming the three.

### Summaries

A summary is one message a person can count on, at a time they know. The admin makes them, as many or as few as Jayon wants. Each has a name, the roles that get it, what is in it, and when it comes: every working day, on chosen days, once a week or once a month, at a time.

**What can go in it** are the subjects the [Dashboard](./dashboard-views.md#what-each-widget-counts) already counts, in the order the admin puts them: my work, my team, projects, delays and risks, checkpoints, coming up, how it's going; and one it does not have yet, what I gave others. They are counted by the same code, so WhatsApp and the Dashboard never disagree, and each still shows only what its reader may see.

COAL would start with these ⚠:

| Summary | Roles | When | What is in it |
|---|---|---|---|
| **My day** | Everyone but the Board | Every working day, 08:30 | My work: due, late, to sign, to give out. My team, for whoever leads people |
| **The week in R&D** | Board, VP, R&D Head | Friday, 16:00 | Projects · Delays and risks · Checkpoints |
| **My projects' week** | R&D Leads | Friday, 16:00 | My projects · My team · Coming up |

### What the admin sets

A new page beside Dashboards, the route and Assistant use, for the [admin](./roles-and-access.md#the-admin) only. Three parts, each a short list with a **Change** button that opens a box:

1. **Summaries.** Add one, change it, or take it off: its name, roles, contents, days and time.
2. **Alerts and reminders.** For each row of the first table that can change, and each role: **At once**, **In the summary** or **Only in the bell**. A late reminder sent at once also says how often it repeats: once, every working day, every two, or once a week, until the work is done.
3. **Hours and limits.** When COAL may write (starts as 08:30 to 19:00 on working days), and the most messages a day that COAL starts besides new work (starts as 3). Beyond it, the rest waits for the next summary.

And what helps the admin choose well:

- **"About how many is that?"** Beside each role, the messages a person would get in a day with these settings, worked out from the last two weeks. It turns red above a number Jayon picks ⚠. This is where spam is caught, before anyone feels it.
- **A warning when something would wait long.** The Board has only a weekly summary, so a reminder left "in the summary" could reach them days late. The page says so beside the setting.
- **A preview** of a summary as WhatsApp shows it, with made-up projects.
- **How many people** in each role have linked, paused or stopped. Numbers only, never who: the admin sees none of COAL's work.
- **Saving asks first** and says how many people it touches. Changes are in the audit trail, the assistant can't make them, and the starting settings are put in once, so a deploy never undoes the admin's.

Changing a summary needs no new approval from Meta, because the approved message only says that it is ready.

### What holds whatever the admin sets

- **An empty summary isn't sent.** No "you have nothing today".
- **Two at the same time arrive as one message.**
- **Outside the hours nothing is sent.** New work given at night comes when the hours begin.
- **Never twice.** An old button answers "You signed this at 10:42".
- **Each person can get less, never more:** type "alerts" for **Fewer** (new work and the summaries only), **Pause until…** or **Stop**. Meta requires that stopping always works.
- **The admin can't switch off new work,** only a person can, by pausing or stopping. It is still in the bell and in My tasks.

### A request is not an assignment

COAL has both today, and the person giving never chooses: [the org chart does](./roles-and-access.md#assigning-work-and-making-requests).

| | Work I'm assigned | A request |
|---|---|---|
| From | The route, someone above me on the chart, or the Lead of a project I'm on | Anyone else: a DARD engineer asks a designer, a Lead asks another line |
| Mine | At once | Once I accept, or simply do it |
| Buttons | **Show details** | **Accept**, **Decline** (with a reason), **Show details** |

### Templates

What COAL may send when the person has not written for 24 hours. Each is approved by Meta in advance, holds no project detail, and is worded as an update to the person's own work, since vague or cheerful wording is charged as marketing.

| Template | Wording ⚠ | Button |
|---|---|---|
| New work | Hello {name}, you have a new task in COAL, due {date}. It is on your list now. | Show me |
| A request | Hello {name}, a colleague asks something of you in COAL, by {date}. Please accept or decline it. | Show me |
| To sign | Hello {name}, {3 things wait} in COAL for your signature. | Show me |
| To give out | Hello {name}, {2 pieces of work wait} in COAL for you to give to one of your people. | Show me |
| News | Hello {name}, there is an update on your work in COAL. | Show me |
| My day | Hello {name}, you have {4 things} to do in COAL today, {1} of them late. | Show my day |
| Any other summary | Hello {name}, your COAL summary for {date} is ready. | Show me |
| Linked | This phone is now linked to your COAL account, {name}. Reply STOP to end it at any time. | Show the menu |

They are in `TEMPLATE_WORDS` (`shared/src/whatsapp/text.ts`). None starts or ends with a blank, which Meta refuses.

Each has one reply button and no link: a template with both can't be seen on WhatsApp for computers.

## Choices

Whenever there is something to pick, COAL shows the options. Nobody has to guess what to type, and nobody is stopped from typing.

| The choice | How it is shown |
|---|---|
| 2 or 3 short options | Buttons (up to 20 characters each) |
| 4 to 10, or options that need a line of explanation | A list: a name (24 characters) and a line under it (72) |
| More than 10 | The 9 most likely, then **Someone else** or **Another one**, which asks for a few letters |
| A date | A few working days to pick from; or typed: "next Tuesday", "4 Dec", "4/12" (day first) |
| A person | Always with what helps to choose: open work, late, due this week. Two people with one name show their positions |
| Free words (a reason, a note) | Just asked for, with one example |

- **One question in a message.** Never a form in prose.
- **What fits in the button is short; what matters is in the text.** A cut-off name is always whole in the message.
- **Typing works too:** "Divya" or "2". What changes something for others is only ever pressed, never typed.
- **Options are COAL's, not the model's.** People, projects, steps and dates come from records with their own hidden keys. The assistant can say *which* choice to offer, and can offer plain-word options of its own, but can't invent a person.
- **A choice belongs to its message.** A button on last week's message still says what it was for; if it no longer holds, COAL says what changed and offers what is possible now.
- **There is always a way out:** "Not now", or just writing something else.
- **The same on the website,** where the options become buttons under the reply. ⚠ Its assistant is given the tool with the next full exam; until then only chats from WhatsApp have them.

## Action cards

A card is one message: what will happen, who is told, and three buttons.

> **Give work to Divya**
> Rerun the FEA with 3 mm walls
>
> Project: SPN-26-004 Interbody cage, step 7
> Due: Tue 1 Dec
> Comes back: a document
>
> Divya will be told now.
>
> `[Confirm]` `[Change]` `[Cancel]`

- **The card is the answer.** The assistant doesn't also write that it prepared one, or what is on it: that would be a second buzz. It adds one short line only when it settled something the person left open (which project, which step, which Friday).
- **Only a tap confirms.** "Yes", a thumbs up or a voice note brings the buttons again. The tap names this card in this version, which words can't. ([P107](./decisions.md) asks for a yes to every change; this is that yes.)
- **Change** asks what: the person, the date or the words. The new card replaces the old one, and the old one's buttons no longer confirm anything.
- **If something changed meanwhile** (the person left the team), nothing is done: COAL shows the new card and says what is different.
- **Afterwards** one line says it happened: "Done. Divya has it, due Tue 1 Dec." Or in plain words why it couldn't.
- **A known action needs no separate card.** The message says what its button does ("Accept: it becomes your task, and Dan is told"), so the tap is the yes.
- **Several at once** share a card, one line each. All happen, or none.
- **Too long for one message** (over 1,024 characters, such as a filled form): the card opens on the website. What is confirmed is always seen whole.
- Cards run out after 72 hours, as everywhere ([AI9](./open-questions.md#ai)).

### What can be done from WhatsApp

| Done here | Opens the right screen in COAL |
|---|---|
| Give work, ask something of someone, accept or decline a request, mark done with a note, reopen | **Sign, approve, return, send back** |
| Give out waiting work; move it to someone else | **Go, checkpoint decisions,** hold, resume, drop |
| Say why work is late and the new date; confirm someone's reason | Fill a form, upload a new version |
| Remind signers | Change milestones, the plan's dates, the team |
| Hand in a step, through the assistant, on a card ⚠ | Research, anything on the web |
| Put a photo or a file on a task *(later)* | Compare versions, look at a 3D model |

The right column is the backend's rule (`never`), or work that needs a real screen. Reopening and moving work go through the assistant; the rest of the left column also works without it.

### Giving out work, in two taps

> **Step 8, Instrument design, has nobody yet**
> SPN-26-006 Locking plate · due Fri 4 Dec
>
> Dev: 3 open, 1 late, 2 due this week
> Divya: 1 open, none late
>
> Who should do it?
>
> `[Dev]` `[Divya]` `[Not now]`

Then: "Give step 8, Instrument design, on SPN-26-006 to **Divya**, due Fri 4 Dec? Divya joins the project's team and is told now." `[Give it to Divya]` `[Someone else]` `[Cancel]`

The people and their load are the ones the website shows ([P164](./decisions.md)). Work given in words ("Ask Divya to rerun the FEA on 004 by Tuesday, I need the report") goes straight to the card.

## The menu

"Hi" or "menu" brings a list, by role, at most ten lines. It uses no AI, so it always works, and COAL brings it too when the assistant can't answer.

**My day** · **To sign** · **Work to give out** and **My team** (whoever leads people) · **Give someone work** (**Ask someone**, for everyone else) · **A project** · **The week in R&D** · **What I gave others** · **Alerts** · **Help**

Typed words that also always work: *new* (a fresh conversation), *alerts*, *help*, *stop*. *Help* says what COAL can do here, how to stop, and to ask whoever looks after COAL at Jayon ⚠ (a named person before Phase 4).

## The assistant here

The same assistant as the Workstation (`answerMessage`), with three differences. Its rules here are `prompts/whatsapp.ts`; its tools leave out the web, research, forms, new projects and files (`NOT_ON_WHATSAPP` in `ai/tools.ts`), and add `offer_choices`.

1. **Shorter.** It answers first, in two or three lines, and offers the rest.
2. **Only Jayon's work, and its terms.** It explains what a term of that work is (a design history file, an FEA) in two or three lines ([D25](./decisions.md)); a figure, or what a standard asks for, needs a source and is looked up on the website. No web lookups, research or other general questions here ([why](./whatsapp.md#what-whatsapps-rules-mean-for-the-design)). It says so.
3. **It works out what "it" is** from the message replied to, else from the talk so far, else it asks with a choice of projects.

**Voice notes** (Phase 3). Turned into text, in English, Malayalam or both mixed. COAL shows what it heard before acting: "I heard: *ask Divya to rerun the FEA by Tuesday*", with the card under it.

**Photos and files** (Phase 3). "Which work is this for?", with the person's open tasks as the choice, then it is put there. A photo with "what does this say?" is read by the assistant instead. Every file is scanned for viruses, as on the website, and counts as outside text.

**What it can't take** (stickers, locations, contacts) gets one friendly line. A reaction means nothing to COAL.

## Examples

As COAL sends them; the exact form of each is held by a test (`shared/src/whatsapp/text.test.ts`, `sections.test.ts`).

**New work, for an engineer**

> **New task from Leela**
> Rerun the FEA with 3 mm walls
> SPN-26-004 Interbody cage, step 7, Implant design · due Tue 1 Dec · hand in a document
>
> It is on your list now. Reply to ask about it.
>
> `[Show details]`

**My day, for a Lead**

> **My day** · Friday 27 November
>
> **Needs you**
> 1. Step 2a, Regulatory plan · SPN-26-006 · 🔴 2 working days late
> 2. Sign off step 7, Implant design · SPN-26-004 · due today
> 3. Give out: Step 8, Instrument design · SPN-26-006 · due Fri 4 Dec
> 2 more due this week
>
> **Your team**
> Dev: 1 late of 3 open
> Everyone else is on time.
>
> `[Choose one]`

**The week in R&D, for the Board**

> **The week in R&D** · Friday 27 November
>
> **Projects**
> 4 projects: 2 on track, 1 at risk, 1 off track
> 🔴 **SPN-26-006** Locking plate: off track, step 13 is 6 working days late. Launch expected Fri 12 Mar 2027.
> 🟠 **ART-26-001** Suture anchor: at risk, a milestone is at risk. Launch expected Wed 5 May 2027.
>
> **Late or at risk**
> 🔴 SPN-26-006, step 13, Testing and validation: 6 working days late, with Dina
>
> **Next checkpoints**
> SPN-26-004, step 4, Board approval · about Thu 3 Dec · ready · Board signs
>
> `[Choose one]`

**The checkpoint brief, for the Board**

> **Board approval: SPN-26-004 Interbody cage**
> You are asked to sign step 4, Board approval.
>
> - Why: three hospitals asked for it
> - Budget: ₹42 lakh
> - Risk: one supplier for the raw material
>
> - Papers: Project proposal, Market study
> - Also asked: Chet
> - Launch expected Fri 14 May 2027
> - Still open: step 5, Action plan
>
> Reply with any question before you sign.
>
> `[Open and sign]`

Everything in a brief comes from records except the first three lines, which the assistant writes from the papers the person may read. It is told never to recommend a decision. Without the assistant, or below level 3, the brief comes without them.

**Why work is late, for an engineer.** From the task, **Say why it is late**:

> **Work on step 7: Implant design**
> It was due yesterday.
>
> What held it up?
>
> `[Choose a reason]` → Waiting for another step · Vendor delay · Test lab delay · Rework · Person unavailable · Scope change · Something else

Then who or what caused it, one sentence, the new date, and a message with **Record it**.
