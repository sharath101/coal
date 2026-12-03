import {
  addCalendarDays,
  loadNow,
  MEASURE_WINDOW_DAYS,
  type NowMeasures,
  type PeriodMeasures,
  type Rate,
} from '@coal/shared';
import { roleName } from '../rnd/routing';
import { activeTasksOf, type TaskRow } from '../tasks/service';
import { loadFacts, nowOf, periodOf, since } from '../team/measures';
import { reportingLinesOf, type UserRow } from '../users/service';
import {
  codeOf,
  count,
  percent,
  row,
  rowLimit,
  weekEnd,
  type WidgetBody,
  type WidgetContext,
} from './context';

/**
 * Everyone below this person on the org chart: the people of My team
 * (docs/my-team.md#who-is-in-my-team). The chart alone decides: a Lead's are their own line's
 * people, not everyone on their projects.
 */
async function peopleBelow(w: WidgetContext): Promise<UserRow[]> {
  return (await reportingLinesOf(w.deps.db, w.ctx.orgId)).below(w.actor.userId);
}

/** Me, and everyone below me. */
async function meAndBelow(w: WidgetContext): Promise<{ me: UserRow | null; below: UserRow[] }> {
  const lines = await reportingLinesOf(w.deps.db, w.ctx.orgId);
  return { me: lines.person(w.actor.userId), below: lines.below(w.actor.userId) };
}

/** Open and overdue tasks of each person below me, by when they fall due. Signatures are counted apart. */
export async function teamWorkload(w: WidgetContext): Promise<WidgetBody> {
  const people = await peopleBelow(w);
  const tasks = (
    await activeTasksOf(
      w.deps.db,
      w.ctx.orgId,
      people.map((p) => p.id),
    )
  ).filter((t) => t.kind !== 'sign');
  const f = w.filters.project;
  const thisWeekEnd = weekEnd(w.today);
  const nextWeekEnd = addCalendarDays(thisWeekEnd, 7);
  const of = (id: string): TaskRow[] =>
    tasks.filter(
      (t) => t.assigneeId === id && (!f || t.subjectId === f || codeOf(t.subjectLabel) === f),
    );
  const rows = people
    .map((p) => {
      const mine = of(p.id);
      // The same count as My team's "late now".
      const { open, late: overdue } = loadNow(w.cal, mine, w.today, thisWeekEnd);
      const due = (t: TaskRow) => t.dueOn;
      return {
        overdue,
        r: row({
          id: p.id,
          title: p.name,
          subtitle: roleName(p.roleKey),
          tone: overdue > 0 ? 'danger' : 'neutral',
          cells: {
            role: roleName(p.roleKey),
            open,
            overdue,
            thisWeek: mine.filter(
              (t) => due(t) && (due(t) as string) >= w.today && (due(t) as string) <= thisWeekEnd,
            ).length,
            nextWeek: mine.filter(
              (t) =>
                due(t) && (due(t) as string) > thisWeekEnd && (due(t) as string) <= nextWeekEnd,
            ).length,
            later: mine.filter((t) => !due(t) || (due(t) as string) > nextWeekEnd).length,
          },
          // The row opens the person's record on My team.
          link: `/team/${p.id}`,
          actions: ['open'],
          ref: { userId: p.id },
        }),
      };
    })
    .sort((a, b) => b.overdue - a.overdue);
  const totalOverdue = rows.reduce((n, r) => n + r.overdue, 0);
  // "Overdue" shows the people who have overdue tasks alone.
  const shown = w.filters.show === 'overdue' ? rows.filter((r) => r.overdue > 0) : rows;
  return {
    counts: [
      count('people', people.length),
      count('openTasks', tasks.length),
      count('overdue', totalOverdue, totalOverdue > 0 ? 'danger' : 'neutral', {
        widget: 'team-workload',
        filters: { show: 'overdue' },
      }),
    ],
    tabs: [],
    tab: null,
    total: shown.length,
    rows: shown.slice(0, rowLimit(w)).map((r) => r.r),
  };
}

/** A share as the card shows it: a percentage whatever it is counted from; null from nothing. */
const share = (rate: Rate): number | null => (rate.of === 0 ? null : percent(rate.n / rate.of));

/**
 * My measures, and those of each person below me, over the last 90 days: the numbers of My team's
 * shortest period, counted by the same code (`team/measures.ts`).
 */
export async function howItsGoing(w: WidgetContext): Promise<WidgetBody> {
  const { me, below } = await meAndBelow(w);
  const from = addCalendarDays(w.today, -MEASURE_WINDOW_DAYS);
  const facts = await loadFacts(w, [...(me ? [me] : []), ...below], from);
  const measures = (userIds: string[]): PeriodMeasures & { now: NowMeasures } => ({
    ...periodOf(w, facts, userIds, since(from)),
    now: nowOf(w, facts, userIds),
  });

  const toRow = (
    id: string,
    title: string,
    role: string,
    m: ReturnType<typeof measures>,
    you: boolean,
  ) =>
    row({
      id,
      title,
      subtitle: role,
      tone: m.now.late > 0 ? 'warning' : 'neutral',
      badges: you ? [{ label: 'You', tone: 'neutral' }] : [],
      cells: {
        role,
        onTime: share(m.onTime),
        daysPerTask: m.daysPerTask ? `${m.daysPerTask.actual} / ${m.daysPerTask.planned}` : null,
        signTurnaround: m.signing.averageDays,
        rework: share({ n: m.sentBack.returned, of: m.sentBack.submitted }),
        openLoad: m.now.open,
        overdue: m.now.late,
      },
      link: `/team/${id}`,
      actions: ['open'],
      ref: { userId: id },
    });

  const rows = [];
  const mine = measures([w.actor.userId]);
  rows.push(toRow(w.actor.userId, w.actor.name, roleName(w.actor.roleKey), mine, true));
  for (const person of below) {
    rows.push(
      toRow(person.id, person.name, roleName(person.roleKey), measures([person.id]), false),
    );
  }
  const team = below.length > 0 ? measures(below.map((u) => u.id)) : null;
  return {
    counts: [
      count('myOnTime', share(mine.onTime)),
      ...(team ? [count('teamOnTime', share(team.onTime))] : []),
    ],
    tabs: [],
    tab: null,
    total: rows.length,
    rows: rows.slice(0, rowLimit(w)),
  };
}
