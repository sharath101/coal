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
