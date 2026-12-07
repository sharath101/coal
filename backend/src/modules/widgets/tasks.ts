import {
  addCalendarDays,
  addWorkingDays,
  calendarDaysBetween,
  dateOfInstant,
  directInputs,
  documentHref,
  FINISHED_STATUSES,
  signatureLoad,
  type DateKey,
  type SignOffWait,
  type WidgetRow,
} from '@coal/shared';
import { listWaiting } from '../documents/service';
import { linesOfProjectIds } from '../rnd/service';
import { roleName } from '../rnd/routing';
import { waitingForPeople } from '../tasks/assigning';
import {
  activeTasksOf,
  followsStep,
  recentDoneTasks,
  signOffWaits,
  type TaskRow,
} from '../tasks/service';
import {
  codeOf,
  count,
  dueTone,
  lineGroup,
  projectLink,
  row,
  rowLimit,
  weekEnd,
  type WidgetBody,
  type WidgetContext,
} from './context';
import { loadPortfolio } from './portfolio';

const TASK_TABS = ['todo', 'waiting', 'toAssign', 'done'] as const;

/**
 * The step work waiting for me to give to one of my people, the earliest due first (P164). My
 * tasks and My work both count from here, so their numbers are the same.
 */
export const toAssignOf = async (w: WidgetContext): Promise<TaskRow[]> =>
  (await waitingForPeople(w.deps.db, w.ctx.orgId, [w.actor.userId])).map((x) => x.task);

/** Who a step with its signers waits on: the people who have not signed, or the role's queue. */
export const waitingOnText = (wait: SignOffWait) =>
  [...wait.pending.map((p) => p.name), ...(wait.queued ? [`${wait.signer.name} queue`] : [])].join(
    ', ',
  );

type Lines = Map<string, { id: string; name: string }>;

/** The product lines of the projects these tasks belong to. */
export const linesOfTasks = (w: WidgetContext, tasks: TaskRow[]): Promise<Lines> =>
  linesOfProjectIds(
    w.deps.db,
    w.ctx.orgId,
    tasks.flatMap((t) => (t.subjectType === 'project' && t.subjectId ? [t.subjectId] : [])),
  );

/** A task under the product line of its project; work that is on no project has no line. */
const lineGroupOfTask = (lines: Lines, t: TaskRow) => {
  const line = t.subjectType === 'project' && t.subjectId ? lines.get(t.subjectId) : undefined;
  return line ? lineGroup(line) : null;
};

function matchesFilters(w: WidgetContext, t: TaskRow): boolean {
  const f = w.filters;
  if (f.project && t.subjectId !== f.project && codeOf(t.subjectLabel) !== f.project) return false;
  if (f.step && t.stepKey !== f.step) return false;
  if (f.kind && t.kind !== f.kind) return false;
  if (f.due) {
    const due = t.dueOn;
    if (f.due === 'overdue' && !(t.status !== 'waiting' && due && due < w.today)) return false;
    if (f.due === 'week' && !(due && due >= w.today && due <= weekEnd(w.today))) return false;
    if (f.due === 'later' && !(due && due > weekEnd(w.today))) return false;
    if (f.due === 'none' && due) return false;
  }
  return true;
}

/**
 * My tasks that are not signatures, and which of them are late or due this week. My tasks and My
 * work both count from here, so their numbers are the same.
 */
export function taskLoad(w: WidgetContext, active: TaskRow[]) {
  // Signatures are counted on their own.
  const mine = active.filter((t) => t.kind !== 'sign');
  // A task waiting for the signer isn't late: the signature has its own due date.
  const running = mine.filter((t) => t.status !== 'waiting');
  return {
    mine,
    running,
    overdue: running.filter((t) => t.dueOn && t.dueOn < w.today),
    thisWeek: running.filter((t) => t.dueOn && t.dueOn >= w.today && t.dueOn <= weekEnd(w.today)),
  };
}

/** A task as a row: what it is, where, how late, and what its holder may do with it now. */
export function taskRow(
  w: WidgetContext,
  t: TaskRow,
  lines: Lines,
  waits: Map<string, SignOffWait>,
): WidgetRow {
  const late =
    t.status !== 'waiting' && t.dueOn && t.dueOn < w.today
      ? calendarDaysBetween(t.dueOn, w.today)
      : 0;
  // A doer's task that waits shows who it waits on and how late they are, not the doer's own date.
  const wait = t.status === 'waiting' && t.runStepId ? waits.get(t.runStepId) : undefined;
  const tone = wait
    ? wait.daysLate > 0
      ? 'warning'
      : 'neutral'
    : t.status === 'done' || t.status === 'waiting'
      ? 'neutral'
      : dueTone(w, t.dueOn);
  return row({
    id: t.id,
    title: t.title,
    subtitle: t.subjectLabel,
    link: t.subjectId ? projectLink(t.subjectId, t.stepKey) : null,
    group: lineGroupOfTask(lines, t),
    tone,
    badges: wait
      ? [
          // Days late on this widget are calendar days, as for the person's own tasks.
          wait.daysLate > 0 && wait.dueOn
            ? {
                label: `${wait.signer.name} ${calendarDaysBetween(wait.dueOn, w.today)}d late`,
                tone: 'warning',
              }
            : { label: `With the ${wait.signer.name}`, tone: 'neutral' },
        ]
      : late > 0
        ? [{ label: `${late}d late`, tone: 'danger' }]
        : [],
    cells: {
      project: codeOf(t.subjectLabel),
      step: t.stepKey,
      kind: t.kind,
      due: t.status === 'waiting' ? null : t.dueOn,
      status: t.status,
      waitingOn: wait ? waitingOnText(wait) : null,
    },
    // A step's task follows its step: it is handed in from the step ("open"), not here.
    actions:
      t.status === 'done'
        ? ['open']
        : followsStep(t)
          ? t.status === 'waiting'
            ? wait && !wait.remindedToday
              ? ['remind', 'open']
              : ['open']
            : ['more_time', 'open']
          : ['done', 'more_time', 'open'],
    ref: {
      taskId: t.id,
      ...(t.subjectId && { projectId: t.subjectId }),
      ...(t.stepKey && { stepKey: t.stepKey }),
    },
  });
}

/** The tasks assigned to me, with what is overdue and due this week. */
export async function myTasks(w: WidgetContext): Promise<WidgetBody> {
  const { orgId } = w.ctx;
  // A card may show one tab; the panel opens on To do.
  const tab =
    w.tab && TASK_TABS.includes(w.tab as never) ? w.tab : w.view === 'expanded' ? 'todo' : null;
  const [active, done, toAssign] = await Promise.all([
    activeTasksOf(w.deps.db, orgId, [w.actor.userId]),
    tab === 'done'
      ? recentDoneTasks(w.deps.db, orgId, w.actor.userId, 50)
      : Promise.resolve([] as TaskRow[]),
    toAssignOf(w),
  ]);
  const { mine, running, overdue, thisWeek } = taskLoad(w, active);
  const counts = [
    count('overdue', overdue.length, overdue.length > 0 ? 'danger' : 'neutral', {
      widget: 'my-tasks',
      filters: { due: 'overdue' },
    }),
    count('dueThisWeek', thisWeek.length, thisWeek.length > 0 ? 'warning' : 'neutral', {
      widget: 'my-tasks',
      filters: { due: 'week' },
    }),
  ];

  // A task is under way from the moment I have it: there is no "not started" (P138).
  const tabOf = (t: TaskRow) => (t.status === 'waiting' ? 'waiting' : 'todo');
  // To assign is there only for someone who has work to give out, or who asked for it.
  const tabs = TASK_TABS.filter(
    (key) => key !== 'toAssign' || toAssign.length > 0 || tab === 'toAssign',
  ).map((key) => ({
    key,
    count:
      key === 'done'
        ? 0
        : key === 'toAssign'
          ? toAssign.length
          : mine.filter((t) => tabOf(t) === key).length,
  }));
  // My own work first; what waits on a signer comes after it.
  const source =
    tab === 'done'
      ? done
      : tab === 'toAssign'
        ? toAssign
        : tab
          ? mine.filter((t) => tabOf(t) === tab)
          : [...running, ...mine.filter((t) => t.status === 'waiting')];
  const filtered = source.filter((t) => matchesFilters(w, t));
  const shown = filtered.slice(0, rowLimit(w));
  const lines = await linesOfTasks(w, shown);
  const waits = await signOffWaits(
    w.deps.db,
    orgId,
    shown.flatMap((t) => (t.status === 'waiting' && t.runStepId ? [t.runStepId] : [])),
    w.now,
  );

  return {
    counts,
    tabs: w.view === 'expanded' ? tabs : [],
    tab,
    total: filtered.length,
    // Work to give out is not mine to do: its row offers to assign it, and to open its step.
    rows: shown.map((t) =>
      tab === 'toAssign'
        ? { ...taskRow(w, t, lines, waits), actions: ['reassign', 'open'] }
        : taskRow(w, t, lines, waits),
    ),
  };
}

/** One thing that waits for my signature, with when it was asked for and when it is due. */
export interface SignatureItem {
  at: DateKey;
  /** A step sign-off's own date; a document row's is the signature window after it was asked for. */
  due: DateKey | null;
  project: string;
  code: string;
  row: WidgetRow;
}

/**
 * What waits for my signature, oldest first: document rows and step sign-offs. Waiting for my
 * signature and My work both count from here, so their numbers are the same.
 */
export async function signatureItems(
  w: WidgetContext,
  active: TaskRow[],
): Promise<{ items: SignatureItem[] }> {
  const documents = await listWaiting(w.deps, w.ctx, w.actor);
  const signOffs = active.filter((t) => t.kind === 'sign');
  const lines = await linesOfTasks(w, signOffs);
  const items: SignatureItem[] = [
    ...documents.map((d) => {
      const at = dateOfInstant(new Date(d.requestedAt));
      return {
        at,
        due: addWorkingDays(w.cal, at, w.settings.signatureDueWorkingDays),
        project: d.project.id,
        code: d.project.code,
        row: row({
          id: d.id,
          title: `${d.number} · ${d.title}`,
          subtitle: `${d.project.code} · step ${d.stepKey}`,
          link: documentHref(d.project.id, d.documentId, d.stepKey),
          group: lineGroup(d.productLine),
          tone: 'neutral',
          badges: [{ label: d.meaning, tone: 'neutral' }],
          cells: {
            project: d.project.code,
            what: 'Document',
            row: d.meaning,
            waiting: calendarDaysBetween(at, w.today),
            due: null,
          },
          actions: ['sign', 'return', 'open'],
          ref: { requestId: d.id, projectId: d.project.id, stepKey: d.stepKey },
        }),
      };
    }),
    ...signOffs.map((t) => ({
      at: dateOfInstant(t.createdAt),
      due: t.dueOn,
      project: t.subjectId ?? '',
      code: codeOf(t.subjectLabel),
      row: row({
        id: t.id,
        title: t.title,
        subtitle: t.subjectLabel,
        link: t.subjectId ? projectLink(t.subjectId, t.stepKey) : null,
        group: lineGroupOfTask(lines, t),
        tone: dueTone(w, t.dueOn),
        badges: [{ label: 'Step sign-off', tone: 'neutral' }],
        cells: {
          project: codeOf(t.subjectLabel),
          what: 'Step sign-off',
          row: 'approved',
          waiting: calendarDaysBetween(dateOfInstant(t.createdAt), w.today),
          due: t.dueOn,
        },
        actions: ['open'],
        ref: {
          taskId: t.id,
          ...(t.subjectId && { projectId: t.subjectId }),
          ...(t.stepKey && { stepKey: t.stepKey }),
        },
      }),
    })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  return { items };
}

/** How long the oldest of these has waited, in days. */
export const oldestWait = (w: WidgetContext, items: SignatureItem[]) =>
  items[0] ? calendarDaysBetween(items[0].at, w.today) : 0;

/** What waits for my signature: document rows and step sign-offs. */
export async function waitingSignature(w: WidgetContext): Promise<WidgetBody> {
  const active = await activeTasksOf(w.deps.db, w.ctx.orgId, [w.actor.userId]);
  const { items } = await signatureItems(w, active);
  const mine = items.filter(
    (x) => !w.filters.project || x.project === w.filters.project || x.code === w.filters.project,
  );
  const oldest = oldestWait(w, mine);
  // Past its date: a step sign-off's own, or a document row's signature window. Counted as My
  // team counts a person's late signatures (`signatureLoad`).
  const { late } = signatureLoad(
    mine.map((x) => ({ askedOn: x.at, dueOn: x.due })),
    w.today,
  );
  // "Overdue" shows the signatures past their date alone: what that number counts.
  const rows = w.filters.show === 'overdue' ? mine.filter((x) => x.due && x.due < w.today) : mine;
  return {
    counts: [
      count('waiting', mine.length, mine.length > 0 ? 'warning' : 'neutral'),
      count('oldestDays', oldest, oldest > 3 ? 'warning' : 'neutral'),
      count('overdue', late, late > 0 ? 'danger' : 'neutral', {
        widget: 'waiting-signature',
        filters: { show: 'overdue' },
      }),
    ],
    tabs: [],
    tab: null,
    total: rows.length,
    rows: rows.slice(0, rowLimit(w, 3)).map((x) => x.row),
  };
}

/** The steps of mine that will open soon, and what each waits for. */
export async function comingUp(w: WidgetContext): Promise<WidgetBody> {
  const portfolio = await loadPortfolio(w.deps.db, w.ctx.orgId);
  const items: { at: string; r: ReturnType<typeof row> }[] = [];
  for (const p of portfolio) {
    if (p.run.status !== 'active') continue;
    if (
      w.filters.project &&
      p.project.id !== w.filters.project &&
      p.project.code !== w.filters.project
    )
      continue;
    const onTeam = p.memberIds.includes(w.actor.userId);
    const myLead =
      w.actor.roleKey === 'rd_lead' && w.actor.productLineId === p.project.productLineId;
    for (const step of p.route.steps) {
      const state = p.steps.get(step.key);
      if (!state || state.status !== 'locked') continue;
      const mine =
        step.doers.includes(w.actor.roleKey) || (step.doers.includes('team') && (onTeam || myLead));
      if (!mine || !(onTeam || myLead || ['vp', 'rd_head', 'board'].includes(w.actor.roleKey)))
        continue;
      const starts = state.forecastStart ?? w.today;
      const waiting = directInputs(p.route, step).filter(
        (k) => !FINISHED_STATUSES.includes(p.steps.get(k)?.status as never),
      );
      const waitsFor =
        waiting.length === 0
          ? 'Waiting to open'
          : `Your part starts after ${waiting.map((k) => `step ${k}`).join(' and ')}, expected ${starts}`;
      items.push({
        at: starts,
        r: row({
          id: `${p.project.id}:${step.key}`,
          title: `Step ${step.key}: ${step.name}`,
          subtitle: `${p.project.code} · ${p.project.name}`,
          link: projectLink(p.project.id, step.key),
          group: lineGroup(p.line),
          cells: { project: p.project.code, step: step.key, starts, waitsFor },
          actions: ['open'],
          ref: { projectId: p.project.id, stepKey: step.key },
        }),
      });
    }
  }
  items.sort((a, b) => a.at.localeCompare(b.at));
  const soon = items.filter((i) => i.at <= addCalendarDays(w.today, 14));
  // "Within 14 days" shows those steps alone.
  const shown = w.filters.show === 'startingSoon' ? soon : items;
  return {
    counts: [
      count('upcoming', items.length),
      count('startingSoon', soon.length, soon.length > 0 ? 'warning' : 'neutral', {
        widget: 'coming-up',
        filters: { show: 'startingSoon' },
      }),
    ],
    tabs: [],
    tab: null,
    total: shown.length,
    rows: shown.slice(0, rowLimit(w)).map((i) => i.r),
  };
}

export { roleName };
