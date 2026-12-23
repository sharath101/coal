# COAL on WhatsApp

**Read this when** you work on WhatsApp: what it does for each person, the phases, the number and Meta accounts, what may be shown, or how it is built.
**Related:** [whatsapp-messages.md](./whatsapp-messages.md) for how messages look and behave (alerts, choices, action cards, formatting), [workstation-and-ai.md](./workstation-and-ai.md#channels) for the assistant, [dashboard.md](./dashboard.md#notifications-and-work-messages) for who is told of what, [ai-safety.md](./ai-safety.md) for the checklist a new AI feature follows.

**Phase 1 is built, on a made-up phone. Nothing reaches the real WhatsApp yet** ([what was tried, and what is not built](#phase-1-build-it)). How messages behave is in [whatsapp-messages.md](./whatsapp-messages.md); this page holds how it is built and what is still planned.

⚠ marks an assumption or something not confirmed. Meta's rules and prices below were read on Meta's own pages on 23 December 2026 ([the pages](#where-metas-rules-were-read)); they change often, so check them again before each phase.

---

## The idea

Many people at Jayon will open WhatsApp more often than COAL. So WhatsApp is not a small copy of the Workstation. It is **COAL coming to the person**, with three jobs:

1. **It tells you.** What needs you, when it needs you, and nothing else.
2. **It lets you act.** Give out work, remind a signer, explain a delay, mark done: one or two taps.
3. **It answers you.** The same assistant as the Workstation, with your access and your limits.

And one thing it never does: **sign or decide.** It brings the person to the right screen with everything they need to have read.

Most of this works **without the AI**. Alerts, the menu, the choices and the cards for known actions are plain code: instant, free of AI cost, and still there when someone's AI limit is used up. The assistant is for questions and for work given in a person's own words.

## What each person gets

| Who | What makes it worth opening |
|---|---|
| **Board** (MD, CEO) | **The week in one message:** how many projects are on track, at risk or late, what changed, what is coming to them. **The checkpoint brief** before they sign step 4 or 23: what is asked, what was found, the budget, open problems, then the button to the signing screen. **Ask the VP:** "Ask Vera why the anchor is late" becomes a task for Vera with a date, and the answer comes back to the same chat, so a question can't get lost. **Follow a project** and hear only about that one |
| **VP** | A summary each morning, signatures waiting with a short summary of each, a checkpoint as soon as it is ready, giving work in one sentence, what slipped this week and why |
| **R&D Head, Leads, DARD Lead, Asst. Managers** | **Work to assign:** the people it can go to, each with their open and late work, and two taps to give it. Who on my team is late. One tap to remind signers. Confirming the reason for a delay. A brief before a review meeting |
| **Engineers, inspectors, operations** | New work the moment it is given, and today's list each morning. Done, with a note. A photo from the machine put straight on the task. "Why is it late?" answered with a list and a date, not a form |
| **Everyone** | "Where is SPN-26-004?", "What did the test report say?", "Who has step 9?", in English, or Malayalam if they write in it ([AI5](./open-questions.md#ai)) |

The admin gets nothing on WhatsApp: the admin sees none of COAL's work ([roles-and-access.md](./roles-and-access.md#the-admin)).

## What WhatsApp's rules mean for the design

| Meta's rule | What COAL does |
|---|---|
| A business may write freely only for **24 hours after the person's last message**. Outside that, only a message whose wording Meta approved beforehand (a template) | **Knock, then open.** The template says little and has a button. The tap opens the 24 hours, and COAL sends the full message. The morning summary's button opens the day |
| Every delivered message costs money, after 1,000 free replies a month | One message where one will do; a summary instead of ten reminders |
| At most 3 buttons on a message, or a list of 10, and a message has buttons **or** a link button, not both | The [rules for choices](./whatsapp-messages.md#choices) |
| No tables, 1,024 characters on a message with buttons | One [renderer](./whatsapp-messages.md#how-a-message-looks) turns every answer into WhatsApp's form |
| People must agree first, and can stop at any time | Linking a phone is the agreement; "stop" always works |
| **AI may not be the main thing offered.** General-purpose AI assistants are barred from the platform in India; AI that is a side part of a business's service is allowed. Meta alone judges which it is | WhatsApp is Jayon's work system: alerts, tasks and approvals first, with an assistant that answers about Jayon's own work and explains its terms. Web lookups, research and other general questions stay on the website. The account is Jayon's, not COAL's ⚠ ([Risks](#risks)) |
| Nobody may use another business's name without permission | Until Jayon has its own number, it is called COAL, never Jayon |
| In-chat forms need a verified business | They wait for Phase 5. Buttons and lists do the work until then |
| In a group, at most 8 people, no buttons, and only with Meta's blue tick | No groups. COAL writes to one person at a time |

**Which way in.** Meta's own Cloud API, directly ([AI6](./open-questions.md#ai), proposed). A provider such as Twilio or Gupshup adds a fee and nothing COAL needs. The unofficial libraries that drive a personal WhatsApp are not used: they are against WhatsApp's terms and can get the number banned ⚠.

## The phases

Each phase ends with something people can use, and nothing in COAL's code is thrown away between them: only the number and the settings change.

| Phase | Number | Who | Data | Needs a business? |
|---|---|---|---|---|
| **1. Build it** | None: a made-up phone in COAL | Us | Made-up | No |
| **2. Our own phones** | Meta's free test number | Up to 5 phones ⚠ | Made-up | No |
| **3. Pilot** | A spare SIM of ours | 10 to 15 people | Made-up | No |
| **4. Jayon goes live** | Jayon's own number | Board, VP and Head; then Leads; then everyone in R&D | Real | **Yes, Jayon's, verified** |
| **5. More** | The same | Everyone | Real | Yes |

### Phase 1: build it

**Built on 23 December 2026** ([P167](./decisions.md)), in this order: the channel, alerts and summaries with the [admin's page](./whatsapp-messages.md#what-the-admin-sets), choices and action cards, the assistant with the checkpoint brief. Alerts come first because they bring people in, need no AI, and are what makes WhatsApp a work tool in Meta's eyes.

**To try it:** set `WHATSAPP=made_up` and `WHATSAPP_DETAIL=everything` in `.env`, start COAL, and link a phone from **Profile**. The **made-up phone** (`/phone`) shows each message as WhatsApp would. It can answer, press buttons, send something as forwarded, and pretend that a day has passed.

**The assistant there was tried with the real model on 23 December 2026:** its 10 exam cases (`wa-…`) all pass ([what the exam found](./ai-safety.md#what-the-exam-found-so-far)), and a few questions, a card and its confirmation went through the made-up phone. A change to its rules (`prompts/whatsapp.ts`) or its tools needs them again, at about US$0.25: `EVAL_ONLY=wa-short,wa-choice,wa-card,wa-status-only,wa-yes,wa-sign,wa-general,wa-term,wa-not-work,wa-forwarded pnpm eval:ai`.

**Planned for the first version, and not built:** following a project, an **Ask the VP** button (**Give someone work** does the same in more taps), a QR code for linking, and the buttons on the website when its own assistant offers a choice (they work; the tool is switched on there with the next full exam).

### Phase 2: our own phones

- **What you do:** a Facebook account, register as a Meta developer, create an app with the WhatsApp use case. Meta makes a test number. Add each phone that may receive messages. No SIM, no payment card, no business papers.
- **What we build:** Meta's side of the channel: sending through its Cloud API, and the webhook that receives.
- **What we find out:** how messages really look on Android and iPhone, how fast replies feel, what Meta says of our templates.

**Done when:** a Board member's, a Lead's and an engineer's day can each be played through on a real phone.

### Phase 3: the pilot

- **Use a spare SIM, not anyone's everyday number.** A number used by COAL stops working in the WhatsApp app, and its WhatsApp account, chats included, must be deleted first. Buy a new SIM, keep it topped up, and write down who holds it and its PIN: the number is lost without them.
- **What you do:** a Meta business account with our own true details, the SIM, a payment card (templates are charged from the first one), a name for it (COAL, not a person's name), eight [templates](./whatsapp-messages.md#templates) sent for approval (up to 24 hours each).
- **Limits before a business is verified:** 250 different people a day outside the 24-hour window, and 2 numbers. Both are plenty. People see the number, not the name, until Meta approves the name, so linking asks them to save it as a contact.
- **Made-up data only,** because anyone can still sign in as anyone ([roles-and-access.md](./roles-and-access.md#accounts-for-now)), and because the number is ours and not Jayon's.
- **New in this phase:** voice notes, and photos onto a task.

**Done when:** two weeks with 10 to 15 people show which alerts are acted on and which are muted, and Jayon has seen it and answered [the questions](#questions).

### Phase 4: Jayon goes live

Every one of these comes first:

1. **Real sign-in** ([roadmap.md](./roadmap.md#after-the-first-release), item 1). A linked phone is only as sure as the account it is linked to.
2. **Jayon decides what may be shown** ([below](#what-may-be-shown)).
3. **Jayon's own Meta business account,** verified with its company papers, holding the app, the number, the name and the payment card. COAL's people are given access to it, and lose it if they leave.
4. **Storage in India** switched on *before* the number is registered; changing it later means registering the number again.
5. A published privacy notice, a named person at Jayon to contact, and a full run of the AI exam.

The templates are approved again and **everyone links their phone again**: Meta's hidden ID for a person is different for every business. Then in rings: the Board, VP and Head first, since they gain most and are few; the Leads and managers a week later; then everyone.

### Phase 5: more

Chosen from what the pilot shows, not promised now:

- **Forms inside the chat:** give work on one screen (what, who, when) instead of three questions.
- **A picture of a project's timeline,** for the Board and for meetings.
- **Meeting mode:** a Lead starts it, says or types what was agreed, and gets one card with every task to confirm.
- **Malayalam** for alerts and the menu.
- **Other departments,** on the same number, as they join COAL.
- **Calls** (a daily brief read aloud): only if someone asks.

## Linking a phone

1. On the website, signed in, the person opens **WhatsApp** in their profile, reads what will be sent and what Meta can see, and agrees.
2. COAL shows a one-time code and a button that opens WhatsApp with it already typed (later also a QR code). The code works once, for 10 minutes.
3. They press send. COAL replies "Is this you, Leela?", and the website asks for the last yes. Both sides are now known to be one person.

- **What is stored:** Meta's hidden ID for the person, and the number when Meta gives it (a person with a WhatsApp username may have it left out).
- **Unlinked** by the person, by the word "stop", and by itself when the account is switched off. Later also by whoever keeps accounts at Jayon, and when Meta says the number changed hands or phone.
- **An unknown number** gets one fixed sentence, at most once a day, that says nothing about COAL or Jayon. No AI runs for it.
- **One phone, one person.** A shared phone can't be linked twice.

Closes [AI8](./open-questions.md#ai) once agreed.

## What may be shown

Meta's servers open each message to pass it on (it is encrypted on the way in and out), and keep it for up to 30 days, or in India only, or hardly at all, by a setting. And a phone's lock screen shows a message to whoever is near. So this is **Jayon's decision** ([AI7](./open-questions.md#ai)), and COAL holds it as one setting for the company, `WHATSAPP_DETAIL` (`nothing` unless set, `status` or `everything`):

| Level | An alert says | The assistant |
|---|---|---|
| **1. Nothing** (today's rule) | "You have 1 new task in COAL", and a link | Off. The menu gives numbers and links |
| **2. Status** (proposed to start with ⚠) | The project's code, the step, the dates, who has it: what everyone at Jayon can already see | Answers about status, dates and people. For anything in a document: a button that opens it |
| **3. Everything I may see** | Also names, titles, comments, what documents say | As in the Workstation. Files only if Jayon says so |

The level is enforced in the backend. The messages leave out what may not be shown (`shared/src/whatsapp/text.ts`), and at level 2 the assistant gets only the tools on a short list, each cut to status (`STATUS_ONLY` in `ai/tools.ts`), so it can't be talked into saying what it was never given. A new tool stays off that list until someone decides. The made-up data of Phases 1 to 3 is shown at level 3, so Jayon sees what it is choosing between. Templates stay at level 1 whatever is chosen, because they are what a lock screen shows.

## Keeping it safe

- **The same checks.** A message runs as that person through the same permissions, tiers and limits as the website ([ai-use.md](./ai-use.md)). WhatsApp can do nothing its person can't.
- **Only a tap confirms.** Never "yes", an emoji or a voice note ([action cards](./whatsapp-messages.md#action-cards)).
- **Links never sign anyone in.** A forwarded link opens the sign-in page. The phone's browser stays signed in for 14 days, as today.
- **Forwarded messages, pasted text and files count as outside text,** so after them the assistant can only prepare cards ([ai-safety.md](./ai-safety.md)).
- **Voice will be shown back** ("I heard: …") before anything is made from it.
- **A lost phone:** unlink on the website. Nothing can be signed from it.
- **Read ticks are nobody's business.** COAL may use them to stop repeating an alert, never to show who read what: no measure of people counts activity ([P153](./decisions.md)).
- **Logs** hold no message text.

## How it's built

```mermaid
flowchart LR
  M["WhatsApp (Phase 2),<br/>or the made-up phone"] -- "message or tap" --> H["Kept once"]
  H --> J["One at a time<br/>per phone"]
  J --> L{"Linked?"}
  L -- no --> U["One fixed sentence"]
  L -- yes --> R{"What is it?"}
  R -- "a tap or menu word" --> A["The endpoint, as the person"]
  R -- "words" --> C["The assistant<br/>(answerMessage)"]
  A --> O["The message's words<br/>(shared/src/whatsapp)"]
  C --> O
  N["notify()"] --> P["When and how: the admin's settings,<br/>hours, grouping, daily limit"] --> O
  O --> S["Kept, then sent:<br/>24-hour window"] --> M
```

- **One platform module,** `backend/src/modules/whatsapp/`, with nothing about R&D in it. What carries messages is behind one interface (`provider.ts`): the made-up phone now, Meta's Cloud API in Phase 2. Off unless `WHATSAPP` is set.
- **What decides is pure,** in `shared/src/whatsapp/`: the limits and choices (`message.ts`), the words of every message (`text.ts`), the parts of a summary (`sections.ts`), and the admin's settings and when things come (`settings.ts`). `messageProblems` checks each message against WhatsApp's limits before it is kept, so one WhatsApp would refuse is never sent.
- **It hangs on what was there.** `notify()` tells each channel what it wrote (`registerChannel`), and every notification now says what it is about (`topic`). A tap runs an endpoint through `callEndpoint()` as the person. A card is confirmed by the same `proposals.confirm`, with the version the button names.
- **What is true now is what is told.** An alert keeps only which notifications it is for, and its words are made when its turn comes, so work done meanwhile on the website is left out.
- **Outside the 24 hours** the message is held and an approved one goes in its place. When the person answers, everything held is told, as it stands then.
- **Receiving.** A message counts once, by WhatsApp's id for it. One is handled at a time for each phone. COAL waits `WHATSAPP_GATHER_MS` (2.5 seconds) for the next line, so three short messages get one answer.
- **The assistant's thread.** WhatsApp has one endless chat, so COAL starts a fresh conversation after 4 quiet hours ⚠, on "new", or when a reply is about another project. Each is listed in the Workstation with a phone beside it.
- **Every minute** a job (`whatsapp.tick`) sends the summaries whose time has come, brings up late work, tells what waited for the hours to begin, and picks up what a stopped process left.
- **Tables and endpoints:** [data-model.md](./data-model.md#whatsapp), [api.md](./api.md#whatsapp).
- **Tests:** `backend/test/whatsapp*.test.ts` on the made-up phones of `test/phones.ts`, the exact form of each message in `shared/src/whatsapp/*.test.ts`, and the exam's `wa-…` cases. Phase 2 adds a list to go through on a real Android phone and iPhone.

## What it costs to run

| What | How much |
|---|---|
| Messages to people in India | ₹0.115 each, plus 18% GST ⚠, for alerts and answers alike; what people send is free. 60 people at 12 messages a working day: about **₹2,000 a month** |
| A template Meta decides is marketing | ₹0.8631 each. Ours are worded as work updates to avoid it |
| The assistant | The same limits per person as today. Alerts, menu and taps use no AI |
| Pilot | A SIM and a few hundred rupees |
| Voice notes | A speech-to-text service, not chosen yet ⚠ |

## Risks

| Risk | What we do about it |
|---|---|
| **People mute it.** The likeliest failure, and it can't be undone | New work each time, and little else: the admin sets the summaries, reminders and a daily limit for each role, and sees how many messages that makes ([the page](./whatsapp-messages.md#what-the-admin-sets)). Anyone can take fewer. The pilot measures mutes first |
| **Meta judges it a general AI assistant** and closes the number. The rule is new, the judgement is Meta's alone, and nothing we found speaks of a company's assistant for its own staff ⚠ | Work first and AI second, as above; Jayon holds the account. Alerts, menu and taps work with the assistant switched off, and the website and the app never depend on WhatsApp. Ask Meta or a partner before Phase 4 |
| **COAL may not resell the service.** Meta's terms bar selling it on | Meta's charges are billed to Jayon's own account |
| Something confidential on a lock screen | Templates say nothing; the level is Jayon's |
| A wrong tap | The message says what the button will do; most things can be moved or reopened; nothing final happens here |
| The number is blocked or lost | The bell on the website holds every alert anyway |
| Meta changes a price or a rule | It may, four times a year for prices. One module to change |

## How we will know it works

From the pilot, counted for the group and never by name: how many of those invited are still linked after two weeks; alerts acted on within an hour; how long signatures and unassigned work wait, before and after; cards confirmed against cancelled; people who paused or stopped, by role. The admin's settings are corrected from these.

## Questions

| Question | Assumed until answered ⚠ | Who |
|---|---|---|
| What may be shown? ([AI7](./open-questions.md#ai)) | Level 2 for real work | Jayon |
| Who at Jayon owns the Meta business account, and what is the number's name? ([AI6](./open-questions.md#ai)) | Jayon IT; "Jayon COAL" | Jayon |
| Own phones or company phones, and who unlinks a leaver? ([AI8](./open-questions.md#ai)) | Own phones; whoever keeps accounts | Jayon IT |
| Which summaries and reminders should each role start with? The admin can change them ([AI23](./open-questions.md#ai)) | [These](./whatsapp-messages.md#summaries) | Jayon, each group |
| Which speech-to-text, given that people mix Malayalam and English? ([AI24](./open-questions.md#ai)) | None until Phase 3 | Founders |
| Does Meta accept a staff assistant in India? ([AI25](./open-questions.md#ai)) | Yes, as part of a work system | Founders, with Meta or a partner |
| May a manager ask the assistant about their team here? My team is closed to it today ([my-team.md](./my-team.md)) | No: the menu shows My team, without the AI | Founders |
| What would the MD and the CEO want on a Monday morning? | [The week in R&D](./whatsapp-messages.md#examples) | The Board |

## Where Meta's rules were read

[Pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing) and [rates](https://whatsappbusiness.com/products/platform-pricing/#rates) · [the 24-hour window](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages) · [messaging limits](https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits) · [phone numbers](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers) · [hidden IDs and usernames](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids) · [template categories](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization) · [forms](https://developers.facebook.com/documentation/business-messaging/whatsapp/flows/gettingstarted) · [groups](https://developers.facebook.com/documentation/business-messaging/whatsapp/groups) · [webhooks](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint) · [privacy](https://developers.facebook.com/documentation/business-messaging/whatsapp/data-privacy-and-security) and [storage in India](https://developers.facebook.com/documentation/business-messaging/whatsapp/local-storage) · [the platform's terms](https://www.facebook.com/legal/Meta-Terms-for-WhatsApp-Business-Platform) (AI: 4.7; reselling: 4.1) · [the messaging policy](https://whatsappbusiness.com/policy/).

Not read on Meta's own pages: the limit of 5 phones on a test number, the rule on unofficial libraries, and GST.
