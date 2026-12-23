import { dateOfInstant, workingDaysBetween, type MessageKey } from '@coal/shared';
import type { Tx } from '../../core/db/client';
import type { AppDeps } from '../../core/deps';
import { getRuns } from '../process/service';
import { roleName } from '../rnd/routing';
import { loadCalendar, loadSettings } from '../schedule/calendar';
import { everyonePlaced, withAssigners } from '../tasks/assigning';
import { activeTasksOf, activeTasksOfStep, isGiven, type TaskRow } from '../tasks/service';
import { taskLink } from './subscriptions';
import {
  findActiveUsersByRole,
  findUsersByIds,
  type PlacedUser,
  type UserRow,
} from '../users/service';
import { holdersOf, nextUp, projectContext, type ProjectContext } from './audience';
import { notify, renderMessage, shortDate, stepVars, type NewNotification } from './service';

/**
 * Reminders and escalation (docs/dashboard.md#deadlines-alerts-and-deviations). Run each morning,
 * and safe to run twice: each reminder carries a key that stops a repeat to the same person.
 */
export async function runReminders(
  deps: AppDeps,
  orgId: string,
  now: Date = deps.now(),
): Promise<number> {
  return deps.db.transaction(async (tx) => {
    const [cal, settings, tasks] = await Promise.all([
      loadCalendar(tx, orgId),
      loadSettings(tx, orgId),
      activeTasksOf(tx, orgId),
    ]);
    const today = dateOfInstant(now);
    // Nobody is reminded on a day off.
    if (!cal.isWorkingDay(today)) return 0;
    const due = tasks.filter((t) => t.dueOn && t.runId && t.subjectId);
    const runs = await getRuns(tx, orgId, [...new Set(due.map((t) => t.runId as string))]);
    const contexts = new Map<string, ProjectContext | null>();
    const contextOf = async (projectId: string) => {
      if (!contexts.has(projectId))
        contexts.set(projectId, await projectContext(tx, orgId, projectId));
      return contexts.get(projectId) ?? null;
    };

    const out: NewNotification[] = [];
    let everyone: PlacedUser[] | undefined;
    for (const task of due) {
      if (runs.get(task.runId as string)?.status !== 'active') continue;
      const ctx = await contextOf(task.subjectId as string);
      const step = ctx?.route.steps.find((s) => s.key === task.stepKey);
      if (!ctx || !step) continue;
      const dueOn = task.dueOn as string;
      const untilDue = workingDaysBetween(cal, today, dueOn);
      const late = -untilDue;
      const assignee = task.assigneeId
        ? (await findUsersByIds(tx, orgId, [task.assigneeId]))[0]
        : undefined;
      const base = stepVars(ctx, step);
      const build = (
        people: UserRow[],
        key: MessageKey,
        kind: NewNotification['kind'],
        title: string,
        dedupe: string,
        extra: Record<string, string> = {},
        topic: NewNotification['topic'] = topicOf(kind, key),
      ) => {
        const body = renderMessage(ctx.route, key, { ...base, due: shortDate(dueOn), ...extra });
        for (const p of new Map(people.map((x) => [x.id, x])).values()) {
          out.push({
            userId: p.id,
            kind,
            eventType: `reminder.${key}`,
            topic,
            about: { taskId: task.id },
            title,
            body,
            link: `/projects/${ctx.project.id}?step=${encodeURIComponent(step.key)}`,
            projectId: ctx.project.id,
            stepKey: step.key,
            dedupeKey: `${dedupe}:${task.id}`,
          });
        }
      };

      if (task.kind === 'sign') {
        await signatureReminders(tx, orgId, ctx, task, build, {
          cal,
          today,
          every: settings.signatureReminderEveryWorkingDays,
          ladderAfter: settings.escalateToLadderWorkingDays,
          assignee,
          late,
        });
        continue;
      }
      if (!assignee) {
        // Work nobody has yet is its lead's to give out (P164): the lead is reminded in its place.
        everyone ??= await everyonePlaced(tx, orgId);
        const [waiting] = await withAssigners(tx, orgId, [task], everyone);
        if (waiting && waiting.assigners.length > 0) {
          out.push(
            ...(await toAssignReminders(tx, orgId, ctx, task, waiting.assigners, {
              step: step.key,
              stepName: step.name,
              untilDue,
              settings,
            })),
          );
        }
        continue;
      }
      // Doers waiting for a signature aren't reminded: the signature's own reminders cover it.
      if (task.status === 'waiting') continue;
      if (untilDue > 0 && untilDue <= settings.reminderBeforeWorkingDays) {
        build(
          [assignee],
          'reminder_due_soon',
          'reminder',
          `Step ${step.key} is due soon`,
          `soon:${dueOn}`,
        );
      }
      if (untilDue === 0) {
        const signers = step.signer ? await holdersOf(tx, orgId, ctx, step.signer) : [];
        build(
          [assignee, ...signers],
          'reminder_due_today',
          'reminder',
          `Step ${step.key} is due today`,
          `today:${dueOn}`,
        );
      }
      if (late >= settings.escalateToLadderWorkingDays) {
        build(
          await nextUp(tx, orgId, ctx, assignee),
          'escalation_late',
          'escalation',
          `${assignee.name} is late on step ${step.key}`,
          `late-ladder:${dueOn}`,
          { person: assignee.name, days: String(late) },
        );
      }
      if (late >= settings.escalateToExceptionListWorkingDays) {
        const leaders = [
          ...(await findActiveUsersByRole(tx, orgId, 'rd_head')),
          ...(await findActiveUsersByRole(tx, orgId, 'vp')),
        ];
        build(
          leaders,
          'escalation_late',
          'escalation',
          `On the exception list: step ${step.key}`,
          `late-list:${dueOn}`,
          { person: assignee.name, days: String(late) },
        );
      }
    }
    out.push(...(await givenWorkReminders(tx, orgId, tasks, { cal, today, settings })));
    return notify(tx, orgId, out);
  });
}

/** What a reminder is about: my own date, my own lateness, or someone else's. */
const topicOf = (kind: NewNotification['kind'], key: MessageKey): NewNotification['topic'] =>
  kind === 'escalation' ? 'team_late' : key === 'signature_waiting' ? 'late' : 'due';

/**
 * A step's work that waits for its lead to give it to someone (P164) is reminded at the same
 * points as work someone has: before its date and on the day, to the lead; once it is late, to
 * the people above the lead, and then to the Head and the VP. Nobody has the work, so the words
 * are COAL's own.
 */
async function toAssignReminders(
  tx: Tx,
  orgId: string,
  ctx: ProjectContext,
  task: TaskRow,
  assigners: UserRow[],
  o: {
    step: string;
    stepName: string;
    untilDue: number;
    settings: {
      reminderBeforeWorkingDays: number;
      escalateToLadderWorkingDays: number;
      escalateToExceptionListWorkingDays: number;
    };
  },
): Promise<NewNotification[]> {
  const dueOn = task.dueOn as string;
  const late = -o.untilDue;
  const work = `${roleName(task.queueRole ?? '')} work on step ${o.step}, ${o.stepName}, of ${ctx.project.code}`;
  const names = assigners.map((p) => p.name).join(' or ');
  const out: NewNotification[] = [];
  const tell = (
    people: UserRow[],
    kind: NewNotification['kind'],
    title: string,
    body: string,
    dedupe: string,
    link: string,
  ) => {
    for (const p of new Map(people.map((x) => [x.id, x])).values()) {
      out.push({
        userId: p.id,
        kind,
        eventType: `${kind}.to_assign`,
        topic: kind === 'escalation' ? 'team_late' : 'due',
        about: { taskId: task.id },
        title,
        body,
        link,
        projectId: ctx.project.id,
        stepKey: o.step,
        dedupeKey: `${dedupe}:${dueOn}:${task.id}`,
      });
    }
  };
  const stepLink = `/projects/${ctx.project.id}?step=${encodeURIComponent(o.step)}`;
  if (o.untilDue > 0 && o.untilDue <= o.settings.reminderBeforeWorkingDays) {
    tell(
      assigners,
      'reminder',
      `Still to assign: step ${o.step}`,
      `${work} is due ${shortDate(dueOn)} and nobody has it yet. Give it to one of your people.`,
      'assign-soon',
      '/tasks?scope=assign',
    );
  }
  if (o.untilDue === 0) {
    tell(
      assigners,
      'reminder',
      `Still to assign: step ${o.step}`,
      `${work} is due today and nobody has it yet. Give it to one of your people.`,
      'assign-today',
      '/tasks?scope=assign',
    );
  }
  const lateWords = `${work} is ${late} working days late and nobody has it yet. ${names} gives it to someone.`;
  if (late >= o.settings.escalateToLadderWorkingDays) {
    const above = (await Promise.all(assigners.map((a) => nextUp(tx, orgId, ctx, a)))).flat();
    tell(
      above.filter((p) => !assigners.some((a) => a.id === p.id)),
      'escalation',
      `Not assigned yet: step ${o.step}`,
      lateWords,
      'assign-ladder',
      stepLink,
    );
  }
  if (late >= o.settings.escalateToExceptionListWorkingDays) {
    tell(
      [
        ...(await findActiveUsersByRole(tx, orgId, 'rd_head')),
        ...(await findActiveUsersByRole(tx, orgId, 'vp')),
      ],
      'escalation',
      `On the exception list: step ${o.step}`,
      lateWords,
      'assign-list',
      stepLink,
    );
  }
  return out;
}

/**
 * Work given by hand, or asked for (P140): the person is reminded before its date, and they and
 * whoever gave it are told on the day and on the first late day. It isn't the route's work, so
 * the words are COAL's own and nothing goes up the ladder ⚠ (W25).
 */
async function givenWorkReminders(
  tx: Tx,
  orgId: string,
  tasks: TaskRow[],
  o: {
    cal: Parameters<typeof workingDaysBetween>[0];
    today: string;
    settings: { reminderBeforeWorkingDays: number };
  },
): Promise<NewNotification[]> {
  const due = tasks.filter((t) => isGiven(t) && t.status === 'open' && t.dueOn && t.assigneeId);
  if (due.length === 0) return [];
  // Work on a project that is on hold, dropped or finished waits with it.
  const projectIds = [
    ...new Set(
      due.flatMap((t) => (t.subjectType === 'project' && t.subjectId ? [t.subjectId] : [])),
    ),
  ];
  const running = new Map<string, boolean>();
  for (const id of projectIds) {
    const ctx = await projectContext(tx, orgId, id);
    const run = ctx ? (await getRuns(tx, orgId, [ctx.runId])).get(ctx.runId) : undefined;
    running.set(id, run?.status === 'active');
  }
  const people = await findUsersByIds(tx, orgId, [
    ...new Set(due.flatMap((t) => [t.assigneeId, t.assignedBy].filter((x): x is string => !!x))),
  ]);
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const out: NewNotification[] = [];
  for (const task of due) {
    if (task.subjectType === 'project' && task.subjectId && !running.get(task.subjectId)) continue;
    const dueOn = task.dueOn as string;
    const untilDue = workingDaysBetween(o.cal, o.today, dueOn);
    const assigneeId = task.assigneeId as string;
    const giverId = task.assignedBy && task.assignedBy !== assigneeId ? task.assignedBy : null;
    const who = nameOf.get(assigneeId) ?? 'Someone';
    const where = task.subjectLabel ? ` on ${task.subjectLabel}` : '';
    const base = {
      kind: 'reminder' as const,
      link: taskLink(task, '/tasks'),
      projectId: task.subjectId,
      stepKey: task.stepKey,
    };
    const tell = (
      userId: string,
      key: string,
      title: string,
      body: string,
      link: string = base.link,
    ) =>
      out.push({
        ...base,
        link,
        userId,
        eventType: `reminder.given_${key}`,
        // Whoever gave it hears about the person who has it, not about work of their own.
        topic: userId !== assigneeId ? 'team_late' : key === 'late' ? 'late' : 'due',
        about: { taskId: task.id },
        title,
        body,
        dedupeKey: `given-${key}:${dueOn}:${task.id}`,
      });
    if (untilDue > 0 && untilDue <= o.settings.reminderBeforeWorkingDays) {
      tell(
        assigneeId,
        'soon',
        `Due soon: ${task.title}`,
        `This is due ${shortDate(dueOn)}${where}.`,
      );
    }
    if (untilDue === 0) {
      tell(assigneeId, 'today', `Due today: ${task.title}`, `This is due today${where}.`);
      if (giverId) {
        tell(
          giverId,
          'today',
          `Due today: ${task.title}`,
          `${who} has this${where}, and it is due today.`,
          taskLink(task, '/tasks?scope=sent'),
        );
      }
    }
    if (untilDue < 0) {
      tell(
        assigneeId,
        'late',
        `Late: ${task.title}`,
        `This was due ${shortDate(dueOn)}${where}. When you finish it, say why it is late.`,
      );
      if (giverId) {
        tell(
          giverId,
          'late',
          `Late: ${task.title}`,
          `${who} has not finished this${where}. It was due ${shortDate(dueOn)}.`,
          taskLink(task, '/tasks?scope=sent'),
        );
      }
    }
  }
  return out;
}

type Build = (
  people: UserRow[],
  key: MessageKey,
  kind: NewNotification['kind'],
  title: string,
  dedupe: string,
  extra?: Record<string, string>,
  topic?: NewNotification['topic'],
) => void;

/**
 * A waiting signature: reminded when due and every few working days after. Late ones go up the
 * ladder, except a VP's or the Board's, which isn't escalated above them: the people who asked
 * for it are told instead.
 */
async function signatureReminders(
  tx: Tx,
  orgId: string,
  ctx: ProjectContext,
  task: TaskRow,
  build: Build,
  o: {
    cal: Parameters<typeof workingDaysBetween>[0];
    today: string;
    every: number;
    ladderAfter: number;
    assignee: UserRow | undefined;
    late: number;
  },
) {
  const dueOn = task.dueOn as string;
  if (o.late < 0) return;
  const signers = o.assignee
    ? [o.assignee]
    : task.queueRole
      ? await holdersOf(tx, orgId, ctx, task.queueRole)
      : [];
  const waited = String(workingDaysBetween(o.cal, dateOfInstant(task.createdAt), o.today));
  const every = Math.max(1, o.every);
  if (o.late % every === 0) {
    build(
      signers,
      'signature_waiting',
      'reminder',
      `A signature is waiting on step ${task.stepKey}`,
      `sign:${dueOn}:${o.late}`,
      { days: waited },
    );
  }
  const topSigner = ['vp', 'board'].includes(task.roleKey ?? '');
  if (topSigner) {
    if (o.late > 0 && o.late % every === 0) {
      const asked = (await requesters(tx, ctx, task)).filter((u) => u.id !== o.assignee?.id);
      build(
        asked,
        'signature_waiting',
        'alert',
        `Your signature request on step ${task.stepKey} is waiting`,
        `sign-asked:${dueOn}:${o.late}`,
        { days: waited },
        'team_late',
      );
    }
  } else if (o.assignee && o.late >= o.ladderAfter) {
    build(
      await nextUp(tx, orgId, ctx, o.assignee),
      'escalation_late',
      'escalation',
      `${o.assignee.name} has not signed step ${task.stepKey}`,
      `late-ladder:${dueOn}`,
      { person: o.assignee.name, days: String(o.late) },
    );
  }
}

/** The people who asked for a signature: those still holding the step's work tasks. */
async function requesters(tx: Tx, ctx: ProjectContext, task: TaskRow): Promise<UserRow[]> {
  const open = await activeTasksOfStep(tx, ctx.runId, task.stepKey as string);
  const ids = open.flatMap((t) => (t.kind === 'work' && t.assigneeId ? [t.assigneeId] : []));
  return findUsersByIds(tx, task.orgId, ids);
}
