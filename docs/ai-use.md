# AI use: limits, the bar and asking for more

**Read this when** you work on how much of the assistant people may use: the limits, the bar in the top bar, requests for more, or the admin's Assistant use page.
**Related:** [workstation-and-ai.md](./workstation-and-ai.md#what-a-reply-costs) for what a reply costs, and [roles-and-access.md](./roles-and-access.md#the-admin) for the admin. Decided in [P154](./decisions.md).

---

## In short

- **Each person has their own limits.** The admin sets them for a day, a week, a month and a year. Only a person's own limits ever stop them.
- **Everyone sees a bar** in the top bar showing how much of their allowance they have used, as a percentage, never as money.
- **A person who runs short asks the admin for more**, with a few words why. The admin approves with an amount, or declines, and the person is told.
- **The admin counts too**: trying out [test parts](./designs.md#test-parts) uses the assistant, within everyone's limit, and shows with the rest as the admin's ([P170](./decisions.md)). No limit is set for the admin alone, and the admin has no bar.
- **The admin sees amounts and names**: what each person and role has used. The admin never sees what anyone asked the assistant.

## Limits

- **Every limit is per person.** There is one set of limits for **everyone**, and a role can have **its own set**. Each person in that role gets the role's set instead of everyone's. For example, the R&D Head at US$10 a day means each R&D Head may use US$10 a day.
- **A set has four periods:** a day, a week, a month and a year. Any period can be left empty, which means no limit for that period. A role with all four empty has no limit at all.
- **The periods follow the calendar in Indian time.** A day starts at midnight. A week starts on Monday. A month starts on the 1st. A year starts on 1 April: India's financial year.
- **The company figure is only a figure.** For a period, it is every active person's own limit added up (the admin's too), plus the extra given in that period. The admin sees it beside what was used. It never stops anyone, because a total running out must not stop someone who still has use left. If anyone has no limit for the period, there is no figure.
- **The starting limit:** a new organisation starts with US$5 a day for everyone (D18's figure, `STARTING_LIMITS`), so cost can't run away before the admin first sets limits. It is put in once, on deploy, only while there are no limits at all. The admin changes it from then on. There is no setting for it in `.env`.
- **The amounts are what the replies cost** at Anthropic's list prices ([what a reply costs](./workstation-and-ai.md#what-a-reply-costs)). They are the measure of use, not a bill.

## When a limit stops someone

- **The check runs before anything reaches a model:** before each chat message, before each look on the web, when a person asks a research question, and when its work starts. If any of the person's limits is used, the answer is `AI_BUDGET_REACHED` (429). Its words say which limit and when it starts again.
- **A reply already running is finished, not cut off.** That can take a person a little past a limit. So can two chats replying at the same time.
- **Use is counted as it is logged.** Every row of `ai_requests` adds its cost to the person's day in `ai_use_days`. A reply, its title, a web lookup and a research all count.

## What people see

- **A ring in the top bar**, next to the bell, for the limit nearest its end, with its percentage. It turns the warning colour from 80% and the "bad" colour at 100%. It is not shown to someone with no limits.
- **Pressing the ring** shows each period that has a limit, as a bar with its percentage and when it starts again ("Starts again tomorrow", "Starts again on 7 Dec").
- **Asking for more:** once a limit is 80% used, the ring's box offers **Ask for more**. If a request is waiting, it says so, with **Withdraw request**.
- **In the chat**, once a limit is used, the box to write in is replaced by the same sentence and the same button.
- **No money anywhere.** A person sees shares and dates. The notification after an answer has no amount.
- **When it refreshes:** the bar is fetched again after every reply, and when a notification arrives.

## Asking for more

- **Who and when:** anyone who works in COAL, once any of their limits is at least 80% used, with nothing already waiting. They give a reason of 3 to 300 characters. The box says the admin will see their name, role, use and reason, and asks them to leave out project details.
- **One at a time.** A person has at most one waiting request. They may withdraw it until it is answered.
- **The admin answers.**
  - **Approving:** the admin gives an amount in US dollars. It starts at the limit of the period that was nearly used, and the admin can change it.
  - **Declining:** the person's limits stay as they are.
  - **Either way**, the admin may add a note. The person gets a bell notification in plain words, with the note.
- **What extra counts towards:** every period that holds the moment it was given.
  - Extra given on Thursday raises Thursday's limit, the week's, the month's and the year's.
  - On Friday it still counts for the week, month and year, but no longer for the day.
  - Nothing expires separately.
- **The assistant can't ask.** Every endpoint here is out of its reach (tier `none` to read, `never` to change).

## The admin's page

Set-up → **Assistant use** (`/setup/assistant`). The set-up home shows how many requests are waiting. The page shows little, with the rest behind buttons:

1. **Requests waiting**, oldest first. Each shows who asked, their role, which limit, what is used against it, when they asked and why, with **Approve** and **Decline**.
2. **Limits for each person.** Everyone's set, then each role with its own set and how many people hold it, each with **Change**. A role's set also has **Remove**, which asks first. **Set a different limit for a role** adds one, starting from everyone's set.
3. **Used so far**, for today, this week, this month or this year. It shows the company's use against the company figure, and use by role.
   - **See everyone** lists each person by name, most used first, against their own limit.
   - **Past requests** lists what was answered or withdrawn in the last 90 days.

The admin has no bell and no live stream, so the page fetches again every minute and on coming back to it.

## Where it lives

| What | Where |
|---|---|
| The periods, a person's limits, how they stand, the company figure | `shared/src/rules/ai-use.ts` (pure, with tests) |
| The endpoints' shapes | `shared/src/schemas/ai-use.ts` |
| The tables: `ai_limits`, `ai_extra_requests`, `ai_use_days` | `backend/src/modules/ai/tables.ts` ([data-model.md](./data-model.md#ai-and-proposals)) |
| The check, counting use, the starting limit | `backend/src/modules/ai/allowance.ts` (`assertWithinAllowance`, `useOfPeople`, `loadAiLimits`); `logRequest` in `ai/service.ts` adds to `ai_use_days` |
| A person's use, asking, the admin's page and answers | `backend/src/modules/ai/use.ts`, `use-routes.ts` |
| The ring, its box and the chat's notice | `web/src/components/ai-use-meter.tsx` |
| The admin's page | `web/src/app/(setup)/setup/assistant/page.tsx`, `web/src/components/setup/ai-use-*.tsx` |
| Tests | `backend/test/ai-use.test.ts`, `shared/src/rules/ai-use.test.ts`, and the permission table |
