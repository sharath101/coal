import {
  addCalendarDays,
  dateOfInstant,
  daysPerTask,
  MEASURE_WINDOW_DAYS,
  onTimeRate,
  openLoad,
  reworkRate,
  signTurnaround,
  type ClosedTask,
} from '@coal/shared';
import { reworkCounts } from '../documents/store';
import { roleName } from '../rnd/routing';
import { closedTasksSince, activeTasksOf, type TaskRow } from '../tasks/service';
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

/** Open and overdue tasks of each person below me, by when they fall due. */
export async function teamWorkload(w: WidgetContext): Promise<WidgetBody> {
  const people = await peopleBelow(w);
  const tasks = await activeTasksOf(
    w.deps.db,
    w.ctx.orgId,
    people.map((p) => p.id),
  );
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
      const { open, overdue } = openLoad(
        mine.map((t) => ({ dueOn: t.status === 'waiting' ? null : t.dueOn })),
        w.today,
      );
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
          actions: ['vp', 'rd_head', 'rd_lead'].includes(w.actor.roleKey) ? ['reassign'] : [],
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

interface PersonMeasures {
  onTime: number | null;
  daysPerTask: { actual: number; planned: number } | null;
  signTurnaround: number | null;
  rework: number | null;
  open: number;
  overdue: number;
}

/** My measures, and those of each person below me. */
export async function howItsGoing(w: WidgetContext): Promise<WidgetBody> {
  const { orgId } = w.ctx;
  const below = await peopleBelow(w);
  const ids = [w.actor.userId, ...below.map((u) => u.id)];
  const since = new Date(w.now.getTime() - MEASURE_WINDOW_DAYS * 86_400_000);
  const [closed, active, rework] = await Promise.all([
    closedTasksSince(w.deps.db, orgId, ids, since),
    activeTasksOf(w.deps.db, orgId, ids),
    reworkCounts(w.deps.db, orgId, ids, since),
  ]);
  const asClosed = (t: TaskRow): ClosedTask => ({
    kind: t.kind,
    createdOn: dateOfInstant(t.createdAt),
    firstDueOn: t.firstDueOn,
    doneOn: dateOfInstant(t.handedInAt ?? t.doneAt ?? t.updatedAt),
  });

  const measures = (userIds: string[]): PersonMeasures => {
    const set = new Set(userIds);
    const done = closed.filter((t) => t.assigneeId && set.has(t.assigneeId)).map(asClosed);
    const submitted = [...rework.entries()].filter(([id]) => set.has(id));
    const load = openLoad(
      active
        .filter((t) => t.assigneeId && set.has(t.assigneeId))
        .map((t) => ({ dueOn: t.status === 'waiting' ? null : t.dueOn })),
      w.today,
    );
    return {
      onTime: onTimeRate(done),
      daysPerTask: daysPerTask(w.cal, done),
      signTurnaround: signTurnaround(w.cal, done),
      rework: reworkRate(
        submitted.reduce((n, [, c]) => n + c.submitted, 0),
        submitted.reduce((n, [, c]) => n + c.returned, 0),
      ),
      ...load,
    };
  };

  const toRow = (id: string, title: string, role: string, m: PersonMeasures, you: boolean) =>
    row({
      id,
      title,
      subtitle: role,
      tone: m.overdue > 0 ? 'warning' : 'neutral',
      badges: you ? [{ label: 'You', tone: 'neutral' }] : [],
      cells: {
        role,
        onTime: percent(m.onTime),
        daysPerTask: m.daysPerTask ? `${m.daysPerTask.actual} / ${m.daysPerTask.planned}` : null,
        signTurnaround: m.signTurnaround,
        rework: percent(m.rework),
        openLoad: m.open,
        overdue: m.overdue,
      },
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
      count('myOnTime', percent(mine.onTime)),
      ...(team ? [count('teamOnTime', percent(team.onTime))] : []),
    ],
    tabs: [],
    tab: null,
    total: rows.length,
    rows: rows.slice(0, rowLimit(w)),
  };
}
