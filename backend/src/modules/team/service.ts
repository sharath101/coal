import {
  addWorkingDays,
  dateOfInstant,
  daysLate,
  monthlySeries,
  periodWindows,
  workingDaysBetween,
  type DateKey,
  type DateWindow,
  type Deviation,
  type MeasurePeriod,
  type PersonRecord,
  type ProductLine,
  type TeamChart,
  type TeamView,
  type User,
  type WorkItem,
} from '@coal/shared';
import type { AppDeps } from '../../core/deps';
import type { Actor, RequestContext } from '../../core/http/context';
import { notFound } from '../../core/http/errors';
import { presentDeviations } from '../deviations/service';
import { deviationsOfTasks } from '../deviations/store';
import { placesOfVersions } from '../documents/store';
import { chartBoxes, reportsOf, type ChartBox } from '../org/chart';
import { listPositions } from '../org/service';
import { assertCanAccess, canAccess, canSeeContent } from '../permissions';
import { taskWordsVisible } from '../permissions/rules';
import { listProductLines } from '../rnd/service';
import { lateReasonsOf, tasksByIds, type TaskRow } from '../tasks/service';
import { findTypesById } from '../templates/service';
import {
  findUsersByIds,
  listActiveUsers,
  personOf,
  positionOf,
  present,
  reportingLinesOf,
  type PlacedUser,
} from '../users/service';
import { projectLink } from '../widgets/context';
import { loadPortfolio, scopeOfProject, type PortfolioProject } from '../widgets/portfolio';
import {
  asClosed,
  finishedIn,
  loadFacts,
  measureEnv,
  nowOf,
  openOf,
  periodOf,
  waitingFor,
  type MeasureEnv,
  type People,
  type PeopleFacts,
  type WaitingItem,
} from './measures';

/** My team and a person's record (docs/my-team.md). The org chart decides who is in whose team. */

const ref = (p: { id: string; name: string }) => ({ id: p.id, name: p.name });

/** The people asked about, and the right to ask: their own record, or anyone above them on the chart. */
async function openPerson(deps: AppDeps, ctx: RequestContext, actor: Actor, id: string) {
  const lines = await reportingLinesOf(deps.db, ctx.orgId);
  const person = lines.person(id);
  if (!person) throw notFound('person');
  assertCanAccess('team.read', actor, { userId: person.id, person: personOf(person) });
  return { lines, person };
}

/** The people of a team together: pooled, not averaged. */
function totalsOf(env: MeasureEnv, facts: PeopleFacts, people: PlacedUser[], window: DateWindow) {
  const ids: People = new Set(people.map((p) => p.id));
  return {
    people: people.length,
    withLateWork: people.filter((p) => nowOf(env, facts, [p.id]).late > 0).length,
    now: nowOf(env, facts, ids),
    period: periodOf(env, facts, ids, window),
  };
}

/** The seats still open in the boxes that report to this person's. */
async function openSeatsUnder(
  deps: AppDeps,
  ctx: RequestContext,
  head: PlacedUser,
  below: PlacedUser[],
) {
  const [positions, lines] = await Promise.all([
    listPositions(deps.db, ctx.orgId),
    listProductLines(deps.db, ctx.orgId),
  ]);
  const everyone = [head, ...below];
  const headBox = positions.find((p) => p.key === head.positionKey);
  const out: TeamView['openSeats'] = [];
  for (const key of reportsOf(head.positionKey)) {
    const box = positions.find((p) => p.key === key);
    if (!box || box.seats === null) continue;
    // A box with a seat per line: a Lead's own line, or each line under anyone else.
    const ofLines = box.perProductLine
      ? lines.filter((l) => !headBox?.perProductLine || l.id === head.productLineId)
      : [null];
    for (const line of ofLines) {
      const taken = everyone.filter(
        (p) => positionOf(p) === key && (!line || p.productLineId === line.id),
      ).length;
      if (box.seats > taken) {
        out.push({
          position: { key: box.key, title: box.title },
          productLine: line,
          open: box.seats - taken,
        });
      }
    }
  }
  return out;
}

/** My team, or the team of someone below me. */
export async function teamOf(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  query: { of?: string | undefined; period: MeasurePeriod },
): Promise<TeamView> {
  const { lines, person: head } = await openPerson(deps, ctx, actor, query.of ?? actor.userId);
  const env = await measureEnv(deps, ctx);
  const windows = periodWindows(query.period, env.today);
  const below = lines.below(head.id);
  const reports = lines.reports(head.id);
  const facts = await loadFacts(env, below, windows.previous.from);
  const users = new Map(
    (await present(deps.db, ctx.orgId, [head, ...below])).map((u) => [u.id, u]),
  );
  const user = (id: string) => users.get(id) as User;

  const attention = below
    .map((p) => ({ p, now: nowOf(env, facts, [p.id]) }))
    .filter(({ now }) => now.late > 0 || now.signatures.late > 0)
    .sort(
      (a, b) =>
        b.now.oldestLateDays - a.now.oldestLateDays ||
        b.now.late - a.now.late ||
        b.now.signatures.late - a.now.signatures.late,
    )
    .slice(0, 20)
    .map(({ p, now }) => ({
      person: user(p.id),
      through: (lines.chain(head.id, p.id) ?? []).slice(1, -1).map(ref),
      lateTasks: now.late,
      oldestLateDays: now.oldestLateDays,
      lateSignatures: now.signatures.late,
    }));

  const loads = below
    .map((p) => ({ person: ref(p), open: nowOf(env, facts, [p.id]).open }))
    .sort((a, b) => b.open - a.open);

  return {
    of: user(head.id),
    chain: (lines.chain(actor.userId, head.id) ?? [head]).map(ref),
    period: query.period,
    window: windows.current,
    totals:
      below.length === 0
        ? null
        : {
            ...totalsOf(env, facts, below, windows.current),
            previous: periodOf(env, facts, new Set(below.map((p) => p.id)), windows.previous),
            mostLoaded: loads[0] && loads[0].open > 0 ? loads[0] : null,
          },
    members: reports.map((p) => {
      const theirs = lines.below(p.id);
      return {
        person: user(p.id),
        now: nowOf(env, facts, [p.id]),
        period: periodOf(env, facts, [p.id], windows.current),
        team: theirs.length > 0 ? totalsOf(env, facts, theirs, windows.current) : null,
      };
    }),
    attention,
    openSeats: await openSeatsUnder(deps, ctx, head, below),
  };
}

/**
 * The whole chart, for the VP and the Board (docs/my-team.md#the-org-chart): where everyone sits,
 * and which records the viewer may open, by the same rule as My team's.
 */
export async function chartOf(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
): Promise<TeamChart> {
  const [rows, positions, productLines] = await Promise.all([
    listActiveUsers(deps.db, ctx.orgId),
    listPositions(deps.db, ctx.orgId),
    listProductLines(deps.db, ctx.orgId),
  ]);
  const people: PlacedUser[] = rows.map((row) => ({ ...row, positionKey: positionOf(row) }));
  const { boxes, outside } = chartBoxes(positions, productLines, people);
  const show = (box: ChartBox<PlacedUser, ProductLine>) => ({
    ...box,
    people: box.people.map(({ person, title }) => ({
      id: person.id,
      name: person.name,
      title,
      opens: canAccess('team.read', actor, { userId: person.id, person: personOf(person) }).allowed,
      me: person.id === actor.userId,
    })),
  });
  return { boxes: boxes.map(show), outside: outside.map(show) };
}

/** How many months of finished work a record draws: the period, and never fewer than six. */
const MONTHS: Record<MeasurePeriod, number> = { '3m': 6, '6m': 6, '12m': 12 };

/** The first day of the month that starts the series. */
function monthsStart(today: DateKey, months: number): DateKey {
  const [year, month] = today.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, month - months, 1)).toISOString().slice(0, 10);
}

/** What the lists need beyond the facts: the projects, to place a row and decide whose words show. */
interface Places {
  env: MeasureEnv;
  actor: Actor;
  person: PlacedUser;
  byProject: Map<string, PortfolioProject>;
  byRun: Map<string, PortfolioProject>;
}

async function placesOf(env: MeasureEnv, actor: Actor, person: PlacedUser): Promise<Places> {
  const portfolio = await loadPortfolio(env.deps.db, env.ctx.orgId);
  return {
    env,
    actor,
    person,
    byProject: new Map(portfolio.map((p) => [p.project.id, p])),
    byRun: new Map(portfolio.map((p) => [p.run.id, p])),
  };
}

const projectRef = (p: PortfolioProject | undefined) =>
  p ? { id: p.project.id, code: p.project.code, name: p.project.name } : null;

const blank = (id: string, what: WorkItem['what']): WorkItem => ({
  id,
  what,
  title: null,
  wordsHidden: true,
  project: null,
  stepKey: null,
  givenBy: null,
  askedOn: null,
  dueOn: null,
  doneOn: null,
  daysLate: 0,
  withSigner: false,
  outcome: null,
  delay: null,
  lateReason: null,
  link: null,
});

/**
 * Tasks as rows. The work of the route is named after its step, which everyone may see; the words
 * of anything else (given work, own tasks, corrective actions) show only to whoever may read them.
 */
async function taskItems(
  places: Places,
  tasks: TaskRow[],
  outcome: WorkItem['outcome'] = null,
): Promise<WorkItem[]> {
  const { env, actor, person } = places;
  const { db } = env.deps;
  const ids = tasks.map((t) => t.id);
  const [deviationRows, lateReasons, givers] = await Promise.all([
    deviationsOfTasks(db, ids),
    lateReasonsOf(db, ids),
    findUsersByIds(db, env.ctx.orgId, [
      ...new Set(tasks.flatMap((t) => (t.assignedBy ? [t.assignedBy] : []))),
    ]),
  ]);
  const presented = new Map<string, Deviation>(
    (await presentDeviations(db, env.ctx.orgId, actor, deviationRows)).map((d) => [d.id, d]),
  );
  // The latest reason of each task that nobody corrected.
  const delayOf = new Map<string, { row: (typeof deviationRows)[number]; shown: Deviation }>();
  for (const row of deviationRows) {
    const shown = presented.get(row.id);
    if (!row.taskId || !shown || shown.correctedBy || delayOf.has(row.taskId)) continue;
    delayOf.set(row.taskId, { row, shown });
  }
  const giver = new Map(givers.map((u) => [u.id, u]));

  return tasks.map((t) => {
    const project =
      t.subjectType === 'project' && t.subjectId ? places.byProject.get(t.subjectId) : undefined;
    const routeWork = !!t.runStepId && (t.kind === 'work' || t.kind === 'sign');
    const words =
      routeWork ||
      taskWordsVisible(
        actor,
        t,
        project
          ? {
              seesContent: canSeeContent(actor, scopeOfProject(project)),
              atCheckpoint: !!project.route.steps.find((s) => s.key === t.stepKey)?.checkpoint,
            }
          : null,
      );
    const closed = t.status === 'done';
    const waiting = t.status === 'waiting';
    const due = closed ? t.firstDueOn : t.dueOn;
    const late = closed
      ? daysLate(env.cal, asClosed(t))
      : !waiting && due && due < env.today
        ? workingDaysBetween(env.cal, due, env.today)
        : 0;
    const delay = delayOf.get(t.id);
    const by = t.assignedBy && t.assignedBy !== t.assigneeId ? giver.get(t.assignedBy) : undefined;
    return {
      ...blank(t.id, t.kind === 'sign' ? 'step_signoff' : t.kind),
      title: words ? t.title : null,
      wordsHidden: !words,
      project: projectRef(project),
      stepKey: t.stepKey,
      givenBy: by ? ref(by) : null,
      askedOn: dateOfInstant(t.createdAt),
      dueOn: due,
      doneOn: closed ? asClosed(t).doneOn : null,
      daysLate: late,
      withSigner: waiting,
      outcome,
      delay: delay
        ? {
            reasonCode: delay.shown.reasonCode,
            cause: delay.shown.cause,
            themselves: delay.shown.cause.named && delay.row.causeUserId === person.id,
            confirmed: delay.shown.review?.outcome === 'confirmed',
          }
        : null,
      lateReason: words ? (lateReasons.get(t.id) ?? null) : null,
      link: project ? projectLink(project.project.id, t.stepKey) : null,
    };
  });
}

/**
 * Document versions as rows: where they belong and their dates, never their title or number. A
 * document's existence can itself be need-to-know, and the step is one press away for whoever
 * may read it.
 */
async function versionItems(
  places: Places,
  rows: {
    id: string;
    versionId: string;
    askedOn: DateKey;
    doneOn: DateKey;
    dueOn: DateKey | null;
    outcome: WorkItem['outcome'];
  }[],
): Promise<WorkItem[]> {
  const { env } = places;
  const at = await placesOfVersions(
    env.deps.db,
    rows.map((r) => r.versionId),
  );
  const types = await findTypesById(env.deps.db, env.ctx.orgId, [
    ...new Set([...at.values()].map((p) => p.documentTypeId)),
  ]);
  return rows.map((r) => {
    const place = at.get(r.versionId);
    const project = place ? places.byRun.get(place.runId) : undefined;
    const record = place ? types.get(place.documentTypeId)?.kind === 'record' : false;
    return {
      ...blank(r.id, record ? 'step_signoff' : 'document'),
      project: projectRef(project),
      stepKey: place?.stepKey ?? null,
      askedOn: r.askedOn,
      dueOn: r.dueOn,
      doneOn: r.doneOn,
      daysLate: r.dueOn && r.doneOn > r.dueOn ? workingDaysBetween(env.cal, r.dueOn, r.doneOn) : 0,
      outcome: r.outcome,
      link: project && place ? projectLink(project.project.id, place.stepKey) : null,
    };
  });
}

/** The signatures waiting for the person, as rows. */
async function waitingItems(places: Places, waiting: WaitingItem[]): Promise<WorkItem[]> {
  const { env } = places;
  const signOffs = await taskItems(
    places,
    waiting.flatMap((w) => (w.task ? [w.task] : [])),
  );
  const byId = new Map(signOffs.map((s) => [s.id, s]));
  return waiting.map((w) => {
    const lateBy =
      w.dueOn && w.dueOn < env.today ? workingDaysBetween(env.cal, w.dueOn, env.today) : 0;
    if (w.task) return { ...(byId.get(w.id) as WorkItem), daysLate: lateBy };
    const d = w.document as NonNullable<WaitingItem['document']>;
    return {
      ...blank(w.id, 'document'),
      project: d.project,
      stepKey: d.stepKey,
      askedOn: w.askedOn,
      dueOn: w.dueOn,
      daysLate: lateBy,
      link: projectLink(d.project.id, d.stepKey),
    };
  });
}

/** A signature is due when its window ends, counted from the day it was asked for. */
const signatureDue = (env: MeasureEnv, askedOn: DateKey): DateKey =>
  addWorkingDays(env.cal, askedOn, env.settings.signatureDueWorkingDays);

type WorkList =
  'open' | 'late' | 'finished' | 'finishedLate' | 'sentBack' | 'signed' | 'signatures';

/** The rows behind one number of a person's record. */
async function workOf(
  places: Places,
  facts: PeopleFacts,
  list: WorkList,
  window: DateWindow,
): Promise<WorkItem[]> {
  const { env, person } = places;
  const me = [person.id];
  const on = (at: Date) => {
    const day = dateOfInstant(at);
    return day >= window.from && day <= window.to;
  };
  switch (list) {
    case 'open':
    case 'late': {
      const items = await taskItems(places, openOf(facts, me));
      // The latest first: the longest late on top, then by date.
      const sorted = items.sort(
        (a, b) => b.daysLate - a.daysLate || (a.dueOn ?? '9999').localeCompare(b.dueOn ?? '9999'),
      );
      return list === 'late' ? sorted.filter((i) => i.daysLate > 0) : sorted;
    }
    case 'finished':
    case 'finishedLate': {
      const items = await taskItems(places, finishedIn(facts, me, window));
      return list === 'finishedLate' ? items.filter((i) => i.daysLate > 0) : items;
    }
    case 'signatures':
      return waitingItems(places, waitingFor(env, facts, me));
    case 'signed':
      return versionItems(
        places,
        facts.answered
          .filter((s) => s.userId === person.id && on(s.answeredAt))
          .sort((a, b) => b.answeredAt.getTime() - a.answeredAt.getTime())
          .map((s) => {
            const askedOn = dateOfInstant(s.requestedAt);
            return {
              id: s.requestId,
              versionId: s.versionId,
              askedOn,
              doneOn: dateOfInstant(s.answeredAt),
              dueOn: signatureDue(env, askedOn),
              outcome: s.returned ? ('returned' as const) : ('signed' as const),
            };
          }),
      );
    case 'sentBack': {
      const versions = await versionItems(
        places,
        facts.submitted
          .filter((v) => v.userId === person.id && v.returned && on(v.at))
          .sort((a, b) => b.at.getTime() - a.at.getTime())
          .map((v) => ({
            id: v.versionId,
            versionId: v.versionId,
            askedOn: dateOfInstant(v.at),
            doneOn: dateOfInstant(v.at),
            dueOn: null,
            outcome: 'returned' as const,
          })),
      );
      const reopened = facts.reopened.filter((r) => r.userId === person.id && on(r.at));
      const tasks = await tasksByIds(env.deps.db, [...new Set(reopened.map((r) => r.taskId))]);
      return [...versions, ...(await taskItems(places, [...tasks.values()], 'reopened'))];
    }
  }
}

/** One person's record: theirs, or anyone's above them. */
export async function personRecord(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  id: string,
  period: MeasurePeriod,
): Promise<PersonRecord> {
  const { lines, person } = await openPerson(deps, ctx, actor, id);
  const env = await measureEnv(deps, ctx);
  const windows = periodWindows(period, env.today);
  const months = MONTHS[period];
  const start = monthsStart(env.today, months);
  const from = start < windows.previous.from ? start : windows.previous.from;
  const facts = await loadFacts(env, [person], from);
  const places = await placesOf(env, actor, person);
  const [[user], lateItems, positions] = await Promise.all([
    present(deps.db, ctx.orgId, [person]),
    workOf(places, facts, 'finishedLate', windows.current),
    listPositions(deps.db, ctx.orgId),
  ]);
  const [manager] = lines.managers(person.id);

  const delays = lateItems.filter((i) => i.delay);
  const count = (test: (i: WorkItem) => boolean) => lateItems.filter(test).length;
  const lateReasons = {
    themselves: count((i) => !!i.delay?.themselves),
    someoneElse: count(
      (i) => i.delay?.cause.type === 'person' && i.delay.cause.named && !i.delay.themselves,
    ),
    aPerson: count((i) => i.delay?.cause.type === 'person' && !i.delay.cause.named),
    aRole: count((i) => i.delay?.cause.type === 'role'),
    outside: count((i) => i.delay?.cause.type === 'outside'),
    // Work given by hand has no deviation: the reason is words on the task, counted whoever may read them.
    reasonGiven: 0,
    noReason: 0,
    confirmed: delays.filter((i) => i.delay?.confirmed).length,
  };
  const noDelay = lateItems.filter((i) => !i.delay).map((i) => i.id);
  const reasons = await lateReasonsOf(deps.db, noDelay);
  lateReasons.reasonGiven = noDelay.filter((taskId) => reasons.has(taskId)).length;
  lateReasons.noReason = noDelay.length - lateReasons.reasonGiven;

  const projects = [...places.byProject.values()]
    .filter((p) => ['active', 'on_hold'].includes(p.run.status))
    .map((p) => ({
      p,
      leads: person.roleKey === 'rd_lead' && p.project.productLineId === person.productLineId,
    }))
    .filter(({ p, leads }) => leads || p.memberIds.includes(person.id))
    .map(({ p, leads }) => ({
      id: p.project.id,
      code: p.project.code,
      name: p.project.name,
      health: p.run.health,
      leads,
    }));

  return {
    person: user as User,
    reportsTo: manager
      ? {
          id: manager.id,
          name: manager.name,
          positionTitle:
            positions.find((p) => p.key === manager.positionKey)?.title ?? manager.positionKey,
        }
      : null,
    chain: (lines.chain(actor.userId, person.id) ?? [person]).map(ref),
    isMe: person.id === actor.userId,
    hasTeam: lines.reports(person.id).length > 0,
    period,
    window: windows.current,
    previousWindow: windows.previous,
    now: nowOf(env, facts, [person.id]),
    current: periodOf(env, facts, [person.id], windows.current),
    previous: periodOf(env, facts, [person.id], windows.previous),
    lateReasons,
    months: monthlySeries(
      facts.closed.filter((t) => t.assigneeId === person.id).map(asClosed),
      env.today,
      months,
    ),
    projects,
  };
}

/** How many rows a list returns at most. */
const LIST_LIMIT = 200;

export async function personWork(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  id: string,
  query: { list: WorkList; period: MeasurePeriod },
): Promise<{ items: WorkItem[]; total: number }> {
  const { person } = await openPerson(deps, ctx, actor, id);
  const env = await measureEnv(deps, ctx);
  const { current } = periodWindows(query.period, env.today);
  const facts = await loadFacts(env, [person], current.from);
  const items = await workOf(await placesOf(env, actor, person), facts, query.list, current);
  return { items: items.slice(0, LIST_LIMIT), total: items.length };
}
