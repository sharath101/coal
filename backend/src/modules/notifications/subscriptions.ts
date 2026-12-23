import {
  WIDGETS,
  addWorkingDays,
  dateOfInstant,
  deviationHref,
  documentHref,
  workingDaysBetween,
  type MessageKey,
  type RouteChange,
} from '@coal/shared';
import type { Tx } from '../../core/db/client';
import { findDeviation } from '../deviations/store';
import { pendingSignersOf } from '../documents/service';
import type { OutboxEvent, Subscription } from '../events/dispatcher';
import { assignersOf } from '../org/chart';
import { DOCUMENT_KEEPER_ROLES } from '../permissions/rules';
import { changeWords } from '../process/setup';
import { roleName } from '../rnd/routing';
import { loadCalendar, loadSettings } from '../schedule/calendar';
import { everyonePlaced, hasLead } from '../tasks/assigning';
import { SIGNERS_REMINDED, findTask, activeTasksOfStep, signOffWaits } from '../tasks/service';
import { findUser, findActiveUsersByRole, findUsersByIds, type UserRow } from '../users/service';
import { holdersOf, projectContext, nextUp, type ProjectContext } from './audience';
import {
  notify,
  renderMessage,
  sendLiveHint,
  shortDate,
  stepVars,
  type NewNotification,
} from './service';

type Payload = Record<string, unknown>;
const str = (value: unknown): string | null => (typeof value === 'string' ? value : null);

const linkTo = (projectId: string, stepKey: string | null) =>
  stepKey ? `/projects/${projectId}?step=${encodeURIComponent(stepKey)}` : `/projects/${projectId}`;

/** One notification per person, with the event it came from as its dedupe key (safe to run twice). */
function messageTo(
  people: UserRow[],
  event: OutboxEvent,
  ctx: ProjectContext,
  options: {
    key: MessageKey;
    kind: NewNotification['kind'];
    topic: NewNotification['topic'];
    about?: NewNotification['about'];
    title: string;
    vars: Parameters<typeof renderMessage>[2];
  },
): NewNotification[] {
  const body = renderMessage(ctx.route, options.key, options.vars);
  return [...new Map(people.map((p) => [p.id, p])).values()].map((p) => ({
    userId: p.id,
    kind: options.kind,
    eventType: event.type,
    topic: options.topic,
    about: options.about ?? {},
    title: options.title,
    body,
    link: linkTo(ctx.project.id, event.stepKey),
    projectId: ctx.project.id,
    stepKey: event.stepKey,
    dedupeKey: `event:${event.id}`,
  }));
}

async function context(tx: Tx, event: OutboxEvent): Promise<ProjectContext | null> {
  return event.projectId ? projectContext(tx, event.orgId, event.projectId) : null;
}

/**
 * A task was made: tell the person it is for. With nobody to have it yet, tell the lead who gives
 * it to someone (P164), or the holders of the role whose queue it joined.
 */
async function onTaskCreated(event: OutboxEvent, tx: Tx) {
  if ((event.payload as Payload).given) return onTaskGiven(event, tx);
  const ctx = await context(tx, event);
  const p = event.payload as Payload;
  const step = ctx?.route.steps.find((s) => s.key === event.stepKey);
  if (!ctx || !step) return;
  const assigneeId = str(p.assigneeId);
  const queueRole = str(p.queueRole);
  if (!assigneeId && queueRole && p.kind !== 'sign' && hasLead(queueRole)) {
    return onWorkWaiting(event, tx, ctx, queueRole);
  }
  const people = assigneeId
    ? await findUsersByIds(tx, event.orgId, [assigneeId])
    : queueRole
      ? await findActiveUsersByRole(tx, event.orgId, queueRole, {
          productLineId: queueRole === 'rd_lead' ? ctx.project.productLineId : null,
        })
      : [];
  const sign = p.kind === 'sign';
  await notify(
    tx,
    event.orgId,
    messageTo(people, event, ctx, {
      key: sign ? 'signature_requested' : 'task_assigned',
      kind: 'work_message',
      topic: sign ? 'to_sign' : 'new_work',
      about: { taskId: str(p.taskId) ?? undefined },
      title: sign ? `Sign off step ${step.key}` : (str(p.title) ?? 'New task'),
      vars: {
        ...stepVars(ctx, step),
        due: shortDate(str(p.dueOn)),
      },
    }),
  );
}

/**
 * A step's work waits for the lead of its role to give it to one of their people (P164): the lead
 * hears. Nobody has the work yet, so the words are COAL's own, not the route's "your part".
 */
async function onWorkWaiting(event: OutboxEvent, tx: Tx, ctx: ProjectContext, queueRole: string) {
  const p = event.payload as Payload;
  const assigners = assignersOf(
    queueRole,
    ctx.project.productLineId,
    await everyonePlaced(tx, event.orgId),
  );
  const due = str(p.dueOn) ? ` Due ${shortDate(str(p.dueOn))}.` : '';
  await notify(
    tx,
    event.orgId,
    assigners.map((lead) => ({
      userId: lead.id,
      kind: 'work_message' as const,
      eventType: event.type,
      topic: 'to_assign' as const,
      about: { taskId: str(p.taskId) ?? undefined },
      title: `To assign: ${str(p.title) ?? 'New task'}`,
      body: `${roleName(queueRole)} work on ${ctx.project.code} waits for you to give to one of your people.${due}`,
      link: '/tasks?scope=assign',
      projectId: ctx.project.id,
      stepKey: event.stepKey,
      dedupeKey: `event:${event.id}`,
    })),
  );
}

/**
 * Work given by hand, or a request: the person it is for hears who gave it. These aren't the
 * route's work, so the words are COAL's own, not the route's templates.
 */
async function onTaskGiven(event: OutboxEvent, tx: Tx) {
  const taskId = str((event.payload as Payload).taskId);
  const task = taskId ? await findTask(tx, event.orgId, taskId) : null;
  if (!task?.assigneeId || !task.assignedBy || task.assigneeId === task.assignedBy) return;
  const giver = await findUser(tx, event.orgId, task.assignedBy);
  const name = giver?.name ?? 'Someone';
  const where = task.subjectLabel ? ` on ${task.subjectLabel}` : '';
  const due = task.dueOn ? ` Due ${shortDate(task.dueOn)}.` : '';
  await notify(tx, event.orgId, [
    {
      userId: task.assigneeId,
      kind: 'work_message',
      eventType: event.type,
      topic: task.kind === 'request' ? 'request' : 'new_work',
      about: { taskId: task.id },
      title: task.kind === 'request' ? `${name} asks: ${task.title}` : task.title,
      body:
        task.kind === 'request'
          ? `${name} asked you for this${where}.${due} Accept it to make it your task, or decline it with a reason.`
          : `${name} assigned this to you${where}.${due}`,
      link: '/tasks',
      projectId: task.subjectId,
      stepKey: task.stepKey,
      dedupeKey: `event:${event.id}`,
    },
  ]);
}

/** Where a message about given work leads: its step on the project page, or the task list. */
export const taskLink = (
  task: { subjectType: string | null; subjectId: string | null; stepKey: string | null },
  fallback: string,
) =>
  task.subjectType === 'project' && task.subjectId && task.stepKey
    ? `/projects/${task.subjectId}?step=${encodeURIComponent(task.stepKey)}`
    : fallback;

/**
 * Given work was finished: the person who gave it hears (P140). The route's own tasks finish with
 * their step and tell nobody here. The note and the files stay on the task.
 */
async function onGivenTaskDone(event: OutboxEvent, tx: Tx) {
  const p = event.payload as Payload;
  if (p.given !== true) return;
  const taskId = str(p.taskId);
  const task = taskId ? await findTask(tx, event.orgId, taskId) : null;
  if (!task?.assignedBy || !task.assigneeId || task.assignedBy === task.assigneeId) return;
  const person = await findUser(tx, event.orgId, task.assigneeId);
  const name = person?.name ?? 'Someone';
  await notify(tx, event.orgId, [
    {
      userId: task.assignedBy,
      kind: 'work_message',
      eventType: event.type,
      topic: 'answered',
      about: { taskId: task.id },
      title: `${name} finished: ${task.title}`,
      body:
        task.wants === 'document'
          ? `${name} marked it done and came back with a document, kept as a source of the step.`
          : `${name} marked it done.`,
      link: taskLink(task, '/tasks?scope=sent&filter[status]=closed'),
      projectId: task.subjectId,
      stepKey: task.stepKey,
      dedupeKey: `event:${event.id}`,
    },
  ]);
}

/** Finished work was reopened: the person who did it hears. The comment stays on the task. */
async function onTaskReopened(event: OutboxEvent, tx: Tx) {
  const taskId = str((event.payload as Payload).taskId);
  const task = taskId ? await findTask(tx, event.orgId, taskId) : null;
  if (!task?.assigneeId || !task.assignedBy) return;
  const giver = await findUser(tx, event.orgId, task.assignedBy);
  const name = giver?.name ?? 'Someone';
  const due = task.dueOn ? ` Due ${shortDate(task.dueOn)}.` : '';
  await notify(tx, event.orgId, [
    {
      userId: task.assigneeId,
      kind: 'alert',
      eventType: event.type,
      topic: 'returned',
      about: { taskId: task.id },
      title: `${name} reopened: ${task.title}`,
      body: `${name} reopened this.${due} Open it to see why.`,
      link: taskLink(task, '/tasks'),
      projectId: task.subjectId,
      stepKey: task.stepKey,
      dedupeKey: `event:${event.id}`,
    },
  ]);
}

/** A request was accepted or declined: the person who asked hears. The reason stays on the task. */
async function onRequestAnswered(event: OutboxEvent, tx: Tx) {
  const taskId = str((event.payload as Payload).taskId);
  const task = taskId ? await findTask(tx, event.orgId, taskId) : null;
  if (!task?.assignedBy || !task.assigneeId) return;
  const person = await findUser(tx, event.orgId, task.assigneeId);
  const name = person?.name ?? 'Someone';
  const accepted = event.type === 'task.accepted';
  await notify(tx, event.orgId, [
    {
      userId: task.assignedBy,
      kind: accepted ? 'work_message' : 'alert',
      eventType: event.type,
      topic: 'answered',
      about: { taskId: task.id },
      title: `${name} ${accepted ? 'accepted' : 'declined'}: ${task.title}`,
      body: accepted
        ? `${name} took on your request.`
        : `${name} declined your request. Open it to see why.`,
      link: '/tasks?scope=sent',
      projectId: task.subjectId,
      stepKey: task.stepKey,
      dedupeKey: `event:${event.id}`,
    },
  ]);
}

/**
 * A task was claimed or given to someone: tell them, unless they did it themselves. When it was
 * moved from someone else, that person hears that it is no longer theirs (P164).
 */
async function onTaskAssigned(event: OutboxEvent, tx: Tx) {
  const p = event.payload as Payload;
  const assigneeId = str(p.assigneeId);
  const taskId = str(p.taskId);
  if (!assigneeId || !taskId) return;
  const [ctx, task, people] = await Promise.all([
    context(tx, event),
    findTask(tx, event.orgId, taskId),
    findUsersByIds(tx, event.orgId, [assigneeId]),
  ]);
  const step = ctx?.route.steps.find((s) => s.key === event.stepKey);
  if (!ctx || !task || !step) return;
  const previousId = str(p.previousAssigneeId);
  if (previousId && previousId !== assigneeId && previousId !== event.actorId) {
    const to = people[0]?.name ?? 'someone else';
    await notify(tx, event.orgId, [
      {
        userId: previousId,
        kind: 'work_message',
        eventType: event.type,
        topic: 'returned',
        title: `Given to ${to}: ${task.title}`,
        body: `This is no longer yours: it was given to ${to}.`,
        link: linkTo(ctx.project.id, event.stepKey),
        projectId: ctx.project.id,
        stepKey: event.stepKey,
        dedupeKey: `event:${event.id}`,
      },
    ]);
  }
  if (assigneeId === event.actorId) return;
  await notify(
    tx,
    event.orgId,
    messageTo(people, event, ctx, {
      key: 'task_assigned',
      kind: 'work_message',
      topic: 'new_work',
      about: { taskId: task.id },
      title: task.title,
      vars: { ...stepVars(ctx, step), due: shortDate(task.dueOn) },
    }),
  );
}

/** Work was returned: the doers still holding the step's tasks hear of it. */
async function onStepReturned(event: OutboxEvent, tx: Tx) {
  const ctx = await context(tx, event);
  const step = ctx?.route.steps.find((s) => s.key === event.stepKey);
  if (!ctx || !step) return;
  const tasks = await activeTasksOfStep(tx, ctx.runId, step.key);
  const ids = tasks.flatMap((t) => (t.kind === 'work' && t.assigneeId ? [t.assigneeId] : []));
  const people = await findUsersByIds(tx, event.orgId, ids);
  await notify(
    tx,
    event.orgId,
    messageTo(people, event, ctx, {
      key: 'work_returned',
      kind: 'alert',
      topic: 'returned',
      title: `Step ${step.key} was returned`,
      vars: stepVars(ctx, step),
    }),
  );
}

/** A checkpoint was decided: the whole team hears. */
async function onDecision(event: OutboxEvent, tx: Tx) {
  const p = event.payload as Payload;
  if (p.decision !== 'checkpoint') return;
  const ctx = await context(tx, event);
  const step = ctx?.route.steps.find((s) => s.key === event.stepKey);
  if (!ctx || !step) return;
  await notify(
    tx,
    event.orgId,
    messageTo(ctx.team, event, ctx, {
      key: 'checkpoint_decided',
      kind: 'alert',
      topic: 'project',
      title: `${step.name}: decision recorded`,
      vars: {
        ...stepVars(ctx, step),
        decision: str(p.value) ?? '',
      },
    }),
  );
}

const onProject =
  (key: 'project_held' | 'project_resumed' | 'project_dropped', title: string) =>
  async (event: OutboxEvent, tx: Tx) => {
    const ctx = await context(tx, event);
    if (!ctx) return;
    await notify(
      tx,
      event.orgId,
      messageTo(ctx.team, event, ctx, {
        key,
        kind: 'alert',
        topic: 'project',
        title: `${ctx.project.code}: ${title}`,
        vars: { project: ctx.project.code, project_name: ctx.project.name },
      }),
    );
  };

/** A deviation was recorded: the next role up is asked to confirm it, and a named person is told. */
async function onDeviationRecorded(event: OutboxEvent, tx: Tx) {
  // A send-back's "rework" record has no new date to confirm: the step's own events tell the team.
  if ((event.payload as Payload).kind === 'rework') return;
  const ctx = await context(tx, event);
  const step = ctx?.route.steps.find((s) => s.key === event.stepKey);
  if (!ctx || !step) return;
  const recorder = event.actorId ? await findUser(tx, event.orgId, event.actorId) : null;
  if (!recorder) return;
  const vars = {
    ...stepVars(ctx, step),
    person: recorder.name,
    due: shortDate(str((event.payload as Payload).newDate)),
  };
  const deviationId = str((event.payload as Payload).deviationId);
  const reviewers = await nextUp(tx, event.orgId, ctx, recorder);
  const items = messageTo(reviewers, event, ctx, {
    key: 'deviation_to_review',
    kind: 'work_message',
    topic: 'delay',
    about: { deviationId: deviationId ?? undefined },
    title: `A deviation on step ${step.key} needs a look`,
    vars,
  });
  const causeUserId = await namedCause(tx, event);
  if (causeUserId && causeUserId !== recorder.id) {
    const [named] = await findUsersByIds(tx, event.orgId, [causeUserId]);
    if (named) {
      items.push(
        ...messageTo([named], event, ctx, {
          key: 'named_as_cause',
          kind: 'alert',
          topic: 'delay',
          title: `You were named on a delay (step ${step.key})`,
          vars,
        }).map((n) => ({ ...n, dedupeKey: `event:${event.id}:cause` })),
      );
    }
  }
  // Both open the record itself: it is confirmed, or commented on, there and not on the step (P168).
  const link = deviationId ? deviationHref(ctx.project.id, deviationId) : undefined;
  await notify(
    tx,
    event.orgId,
    items.map((n) => ({ ...n, ...(link && { link }) })),
  );
}

async function namedCause(tx: Tx, event: OutboxEvent): Promise<string | null> {
  const id = str((event.payload as Payload).deviationId);
  if (!id) return null;
  const row = await findDeviation(tx, event.orgId, id);
  return row?.causeType === 'person' ? row.causeUserId : null;
}

/** A document's signature row opened: the person (or everyone holding the role) is asked to sign. */
async function onSignatureRequested(event: OutboxEvent, tx: Tx) {
  const documentId = str((event.payload as Payload).documentId);
  const ctx = await context(tx, event);
  const step = ctx?.route.steps.find((s) => s.key === event.stepKey);
  if (!documentId || !ctx || !step) return;
  const due = addWorkingDays(
    await loadCalendar(tx, event.orgId),
    dateOfInstant(event.createdAt),
    (await loadSettings(tx, event.orgId)).signatureDueWorkingDays,
  );
  const items: NewNotification[] = [];
  for (const request of await pendingSignersOf(tx, event.orgId, documentId)) {
    const people = request.assigneeId
      ? await findUsersByIds(tx, event.orgId, [request.assigneeId])
      : (
          await Promise.all(request.roleKeys.map((role) => holdersOf(tx, event.orgId, ctx, role)))
        ).flat();
    items.push(
      ...messageTo(people, event, ctx, {
        key: 'signature_requested',
        kind: 'work_message',
        topic: 'to_sign',
        about: { documentId },
        title: `Sign ${request.number}`,
        vars: { ...stepVars(ctx, step), due: shortDate(due) },
      }).map((n) => ({
        ...n,
        link: documentHref(ctx.project.id, documentId, step.key),
        dedupeKey: `event:${event.id}:${request.meaning}`,
      })),
    );
  }
  await notify(tx, event.orgId, items);
}

/**
 * The doers reminded a step's signers: each one who still has not signed hears who reminded them
 * and how long it has waited. The words are the route's signature reminder; nothing the doer wrote.
 */
async function onSignersReminded(event: OutboxEvent, tx: Tx) {
  const p = event.payload as Payload;
  const runStepId = str(p.runStepId);
  const ctx = await context(tx, event);
  const step = ctx?.route.steps.find((s) => s.key === event.stepKey);
  if (!runStepId || !ctx || !step) return;
  const at = new Date(str(p.at) ?? event.createdAt.toISOString());
  const wait = (await signOffWaits(tx, event.orgId, [runStepId], at)).get(runStepId);
  if (!wait) return;
  // Someone who signed after the click isn't reminded; a queue stays everyone's who holds the role.
  const stillToSign = new Set(wait.pending.map((x) => x.id));
  const asked = Array.isArray(p.userIds) ? p.userIds.filter((id) => typeof id === 'string') : [];
  const people = await findUsersByIds(
    tx,
    event.orgId,
    asked.filter((id) => wait.queued || stillToSign.has(id)),
  );
  const by = event.actorId ? await findUser(tx, event.orgId, event.actorId) : null;
  const days = workingDaysBetween(
    await loadCalendar(tx, event.orgId),
    dateOfInstant(new Date(wait.since)),
    dateOfInstant(at),
  );
  await notify(
    tx,
    event.orgId,
    messageTo(people, event, ctx, {
      key: 'signature_waiting',
      kind: 'reminder',
      topic: 'to_sign',
      about: { remindedBy: by?.name },
      title: `${by?.name ?? 'The team'} reminded you to sign off step ${step.key}`,
      vars: {
        ...stepVars(ctx, step),
        days: String(Math.max(0, days)),
      },
    }),
  );
}

/** How many changes a message spells out before it says how many more there are. */
const CHANGES_SPELLED_OUT = 6;

/**
 * The route was changed on the route page, and the projects under way have taken it for the
 * stages they had not started (docs/route-page.md): the people who keep the Documents page hear
 * what changed and which projects it reaches, in COAL's own words. They see every project; the
 * admin, who made the change, sees none. A step that is new has no documents until they add them.
 */
async function onRouteChanged(event: OutboxEvent, tx: Tx) {
  const p = event.payload as Payload;
  const changes = (Array.isArray(p.changes) ? p.changes : []) as RouteChange[];
  const labels = (value: unknown) =>
    (Array.isArray(value) ? value : []).filter((x): x is string => typeof x === 'string');
  const taking = labels(p.taking);
  const left = labels(p.left);
  const name = str(p.name) ?? 'The route';
  const words = changeWords(changes);
  const more = words.length - CHANGES_SPELLED_OUT;
  const added = changes.some((c) => c.type === 'step_added' || c.type === 'step_put_back');
  const body = [
    ...words.slice(0, CHANGES_SPELLED_OUT),
    ...(more > 0 ? [`And ${more} more ${more === 1 ? 'change' : 'changes'}.`] : []),
    'Projects started from now on follow it.',
    ...(taking.length > 0
      ? [`Under way, and taking it from their next stage: ${taking.join(', ')}.`]
      : []),
    ...(left.length > 0
      ? [`Left as they are, because the change could not be joined to them: ${left.join(', ')}.`]
      : []),
    ...(added ? ['A new step has no documents until they are added on the Documents page.'] : []),
  ].join(' ');
  const keepers = (
    await Promise.all(
      DOCUMENT_KEEPER_ROLES.map((role) => findActiveUsersByRole(tx, event.orgId, role)),
    )
  ).flat();
  await notify(
    tx,
    event.orgId,
    keepers.map((person) => ({
      userId: person.id,
      kind: 'alert' as const,
      eventType: event.type,
      topic: 'other' as const,
      title: `${name} was changed`,
      body,
      link: '/documents',
      dedupeKey: `event:${event.id}`,
    })),
  );
}

/** Tells open websites which widgets to fetch again. A hint only, never content. */
async function sendWidgetHints(event: OutboxEvent, tx: Tx) {
  // A Dashboard view or the route changed: every open page fetches again (no keys: everything).
  if (event.type === 'dashboard_view.changed' || event.type === 'process.changed') {
    await sendLiveHint(tx, { type: 'widgets', keys: [] });
    return;
  }
  const keys = WIDGETS.filter((w) => w.refreshOn.includes(event.type)).map((w) => w.key);
  if (keys.length > 0) await sendLiveHint(tx, { type: 'widgets', keys });
}

export const NOTIFICATION_SUBSCRIPTIONS: Subscription[] = [
  { type: 'task.created', handle: onTaskCreated },
  { type: 'task.assigned', handle: onTaskAssigned },
  { type: 'task.accepted', handle: onRequestAnswered },
  { type: 'task.declined', handle: onRequestAnswered },
  { type: 'task.done', handle: onGivenTaskDone },
  { type: 'task.reopened', handle: onTaskReopened },
  { type: 'step.returned', handle: onStepReturned },
  { type: 'decision.recorded', handle: onDecision },
  { type: 'project.held', handle: onProject('project_held', 'on hold') },
  { type: 'project.resumed', handle: onProject('project_resumed', 'running again') },
  { type: 'project.dropped', handle: onProject('project_dropped', 'dropped') },
  { type: 'deviation.recorded', handle: onDeviationRecorded },
  { type: 'signature.requested', handle: onSignatureRequested },
  { type: SIGNERS_REMINDED, handle: onSignersReminded },
  { type: 'process.followed', handle: onRouteChanged },
  { type: '*', handle: sendWidgetHints },
];
