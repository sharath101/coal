import type { DateKey, WidgetRow } from '@coal/shared';
import { activeTasksOf } from '../tasks/service';
import { count, dueTone, rowLimit, type WidgetBody, type WidgetContext } from './context';
import { isRunning, reasonsToConfirm } from './delays';
import { loadPortfolio } from './portfolio';
import { linesOfTasks, oldestWait, signatureItems, taskLoad, taskRow, toAssignOf } from './tasks';

/**
 * My work: how much waits for me, and what comes first (docs/dashboard.md#my-work). The numbers
 * are the ones My tasks (with the work I have to give out), Waiting for my signature and Delays
 * and risks show, counted by the same
 * rules, and each opens that widget where the number stands. The rows are my tasks and the
 * signatures I owe together, the earliest due first.
 */
export async function myWork(w: WidgetContext): Promise<WidgetBody> {
  const { orgId } = w.ctx;
  const [active, portfolio] = await Promise.all([
    activeTasksOf(w.deps.db, orgId, [w.actor.userId]),
    loadPortfolio(w.deps.db, orgId),
  ]);
  const { running, overdue, thisWeek } = taskLoad(w, active);
  const [{ items: signatures }, toAssign, toConfirm] = await Promise.all([
    signatureItems(w, active),
    toAssignOf(w),
    reasonsToConfirm(
      w,
      portfolio.filter(isRunning).map((p) => p.run.id),
    ),
  ]);
  const oldest = oldestWait(w, signatures);

  const lines = await linesOfTasks(w, running);
  const next: { due: DateKey | null; row: WidgetRow }[] = [
    ...running.map((t) => {
      const r = taskRow(w, t, lines, new Map());
      return {
        due: t.dueOn,
        // One list, the earliest due first: the rows aren't put under product lines.
        row: {
          ...r,
          group: null,
          cells: { what: 'task', project: r.cells.project ?? null, due: t.dueOn },
        },
      };
    }),
    ...signatures.map((s) => ({
      due: s.due,
      row: {
        ...s.row,
        group: null,
        tone: dueTone(w, s.due),
        cells: { what: 'signature', project: s.code || null, due: s.due },
      },
    })),
  ];
  // The earliest due first; what has no date comes last, in the order it was listed.
  next.sort((a, b) => (a.due ?? '9999-12-31').localeCompare(b.due ?? '9999-12-31'));

  return {
    counts: [
      count('late', overdue.length, overdue.length > 0 ? 'danger' : 'neutral', {
        widget: 'my-tasks',
        filters: { due: 'overdue' },
      }),
      count('dueThisWeek', thisWeek.length, thisWeek.length > 0 ? 'warning' : 'neutral', {
        widget: 'my-tasks',
        filters: { due: 'week' },
      }),
      count('toSign', signatures.length, signatures.length > 0 ? 'warning' : 'neutral', {
        widget: 'waiting-signature',
      }),
      // How long the oldest signature has waited, said under "to sign".
      count('oldestDays', oldest, oldest > 3 ? 'warning' : 'neutral', {
        widget: 'waiting-signature',
      }),
      // The step work waiting for me to give to one of my people (P164).
      count('toAssign', toAssign.length, toAssign.length > 0 ? 'warning' : 'neutral', {
        widget: 'my-tasks',
        tab: 'toAssign',
      }),
      count('toConfirm', toConfirm, toConfirm > 0 ? 'warning' : 'neutral', {
        widget: 'delays-risks',
        tab: 'deviations',
      }),
    ],
    tabs: [],
    tab: null,
    total: next.length,
    rows: next.slice(0, rowLimit(w)).map((x) => x.row),
  };
}
