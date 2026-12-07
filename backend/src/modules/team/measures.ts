import {
  addWorkingDays,
  dateOfInstant,
  endOfWeek,
  inWindow,
  loadNow,
  signatureLoad,
  signingMeasures,
  toAssignLoad,
  workMeasures,
  type ClosedTask,
  type DateKey,
  type DateWindow,
  type NowMeasures,
  type PeriodMeasures,
  type ScheduleSettings,
  type WaitingSignature,
  type WorkCalendar,
} from '@coal/shared';
import type { AppDeps } from '../../core/deps';
import type { RequestContext } from '../../core/http/context';
import { waitingSignaturesOf } from '../documents/service';
import {
  answeredRequests,
  submittedVersions,
  type AnsweredRequest,
  type SubmittedVersion,
} from '../documents/store';
import { loadCalendar, loadSettings } from '../schedule/calendar';
import { waitingForPeople, type WaitingWork } from '../tasks/assigning';
import { activeTasksOf, closedTasksSince, reopenedSince, type TaskRow } from '../tasks/service';
import { actorOf, type UserRow } from '../users/service';

/**
 * The measures of people, counted in one place (docs/my-team.md#the-measures): My team and the
 * Dashboard's cards about people both ask here, so a card and a page can't disagree.
 */

/** When the measures are taken, and Jayon's calendar and settings. */
export interface MeasureEnv {
  deps: AppDeps;
  ctx: RequestContext;
  now: Date;
  today: DateKey;
  cal: WorkCalendar;
  settings: ScheduleSettings;
}

export async function measureEnv(deps: AppDeps, ctx: RequestContext): Promise<MeasureEnv> {
  const now = deps.now();
  return {
    deps,
    ctx,
    now,
    today: dateOfInstant(now),
    cal: await loadCalendar(deps.db, ctx.orgId),
    settings: await loadSettings(deps.db, ctx.orgId),
  };
}

/** The start of a day in Indian time, as an instant. */
export const startOfDay = (date: DateKey): Date => new Date(`${date}T00:00:00+05:30`);

/** A window with no end: everything since a date. */
export const since = (from: DateKey): DateWindow => ({ from, to: '9999-12-31' });

/** The people to count for: one, a few, or a set of many. */
export type People = readonly string[] | ReadonlySet<string>;
const has = (people: People, id: string): boolean =>
  Array.isArray(people) ? people.includes(id) : (people as ReadonlySet<string>).has(id);
const each = (people: People): string[] => [...people];

/** What the records say about some people: loaded once, then counted for one person or many. */
export interface PeopleFacts {
  /** Finished tasks, the newest first. */
  closed: TaskRow[];
  /** Open tasks, the earliest due first. */
  active: TaskRow[];
  answered: AnsweredRequest[];
  submitted: SubmittedVersion[];
  reopened: { userId: string; taskId: string; at: Date }[];
  /** The document rows waiting for each person's signature. */
  waiting: Map<string, WaitingSignature[]>;
  /** The step work waiting for any of them to give to one of their people (P164). */
  toAssign: WaitingWork[];
}

/** Loads what the measures count, for these people, back to a date: one query for each kind of record. */
export async function loadFacts(
  env: MeasureEnv,
  people: UserRow[],
  from: DateKey,
): Promise<PeopleFacts> {
  const { db } = env.deps;
  const { orgId } = env.ctx;
  const ids = people.map((p) => p.id);
  const start = startOfDay(from);
  const [closed, active, answered, submitted, reopened, waiting, toAssign] = await Promise.all([
    closedTasksSince(db, orgId, ids, start),
    activeTasksOf(db, orgId, ids),
    answeredRequests(db, orgId, ids, start),
    submittedVersions(db, orgId, ids, start),
    reopenedSince(db, orgId, ids, start),
    waitingSignaturesOf(env.deps, env.ctx, people.map(actorOf)),
    waitingForPeople(db, orgId, ids),
  ]);
  return { closed, active, answered, submitted, reopened, waiting, toAssign };
}

/**
 * A finished task as the measures see it. It counts as done when the doers handed the step in,
 * not when the signer signed: the wait in between is the signer's.
 */
export const asClosed = (t: TaskRow): ClosedTask => ({
  kind: t.kind,
  createdOn: dateOfInstant(t.createdAt),
  firstDueOn: t.firstDueOn,
  doneOn: dateOfInstant(t.handedInAt ?? t.doneAt ?? t.updatedAt),
});

/** The finished tasks of these people that fall in a window, signatures apart. */
export const finishedIn = (facts: PeopleFacts, userIds: People, window: DateWindow) =>
  facts.closed.filter(
    (t) =>
      t.kind !== 'sign' &&
      !!t.assigneeId &&
      has(userIds, t.assigneeId) &&
      inWindow(asClosed(t).doneOn, window),
  );

/** What these people did in a window: one person's measures, or a team's, pooled. */
export function periodOf(
  env: MeasureEnv,
  facts: PeopleFacts,
  userIds: People,
  window: DateWindow,
): PeriodMeasures {
  const mine = <T extends { userId: string }>(rows: T[]) =>
    rows.filter((r) => has(userIds, r.userId));
  const on = (at: Date) => inWindow(dateOfInstant(at), window);
  const submitted = mine(facts.submitted).filter((v) => on(v.at));
  return {
    ...workMeasures(env.cal, finishedIn(facts, userIds, window).map(asClosed)),
    sentBack: {
      submitted: submitted.length,
      returned: submitted.filter((v) => v.returned).length,
      reopened: mine(facts.reopened).filter((r) => on(r.at)).length,
    },
    signing: signingMeasures(
      env.cal,
      mine(facts.answered)
        .filter((s) => on(s.answeredAt))
        .map((s) => ({
          requestedOn: dateOfInstant(s.requestedAt),
          answeredOn: dateOfInstant(s.answeredAt),
        })),
      env.settings.signatureDueWorkingDays,
    ),
  };
}

/** A signature waiting for someone: a step sign-off (a task) or a document row. */
export interface WaitingItem {
  id: string;
  userId: string;
  askedOn: DateKey;
  /** A step sign-off's own date; a document row's is the signature window after it was asked for. */
  dueOn: DateKey | null;
  task: TaskRow | null;
  document: WaitingSignature | null;
}

/**
 * The signatures waiting for these people, the oldest first. A row anyone of a role may sign
 * waits for each of them, and is counted once for a team.
 */
export function waitingFor(env: MeasureEnv, facts: PeopleFacts, userIds: People): WaitingItem[] {
  const items = new Map<string, WaitingItem>();
  for (const t of facts.active) {
    if (t.kind !== 'sign' || !t.assigneeId || !has(userIds, t.assigneeId)) continue;
    items.set(t.id, {
      id: t.id,
      userId: t.assigneeId,
      askedOn: dateOfInstant(t.createdAt),
      dueOn: t.dueOn,
      task: t,
      document: null,
    });
  }
  for (const userId of each(userIds)) {
    for (const d of facts.waiting.get(userId) ?? []) {
      if (items.has(d.id)) continue;
      const askedOn = dateOfInstant(new Date(d.requestedAt));
      items.set(d.id, {
        id: d.id,
        userId,
        askedOn,
        dueOn: addWorkingDays(env.cal, askedOn, env.settings.signatureDueWorkingDays),
        task: null,
        document: d,
      });
    }
  }
  return [...items.values()].sort((a, b) => a.askedOn.localeCompare(b.askedOn));
}

/** The open tasks of these people, signatures apart. */
export const openOf = (facts: PeopleFacts, userIds: People) =>
  facts.active.filter((t) => t.kind !== 'sign' && !!t.assigneeId && has(userIds, t.assigneeId));

/** The step work waiting for these people to give to someone, counted once for a team. */
export const toAssignOf = (facts: PeopleFacts, userIds: People) =>
  facts.toAssign.filter((w) => w.assigners.some((a) => has(userIds, a.id)));

/**
 * Where these people stand today: their open work, the signatures waiting for them, and the work
 * waiting for them to give to one of their people.
 */
export function nowOf(env: MeasureEnv, facts: PeopleFacts, userIds: People): NowMeasures {
  return {
    ...loadNow(env.cal, openOf(facts, userIds), env.today, endOfWeek(env.today)),
    signatures: signatureLoad(waitingFor(env, facts, userIds), env.today),
    toAssign: toAssignLoad(
      toAssignOf(facts, userIds).map((w) => ({
        since: dateOfInstant(w.task.createdAt),
        dueOn: w.task.dueOn,
      })),
      env.today,
    ),
  };
}
