import {
  acceptTask,
  createTask,
  dateOfInstant,
  declineTask,
  getTask,
  listTasks as listTasksEndpoint,
  needsDueDate,
  needsLateReason,
  reopenNeedsDate,
  reopenTask as reopenTaskEndpoint,
  stepActions,
  stepLabel,
  updateTask,
  wantsProblem,
  stepId,
} from '@coal/shared';
import { change, previewable } from '../../core/db/change';
import type { Tx } from '../../core/db/client';
import type { Actor } from '../../core/http/context';
import { implement, noEffects } from '../../core/http/endpoint';
import { AppError, notFound, validationFailed } from '../../core/http/errors';
import { insertTaskSources } from '../attachments/store';
import { taskHasDeviation } from '../deviations/store';
import { accessOf, documentResource } from '../documents/access';
import { documentsOfRun } from '../documents/store';
import { assertUsableEvidence } from '../files/service';
import { shortDate } from '../notifications/service';
import { assertCanAccess } from '../permissions';
import { howToGive } from '../permissions/rules';
import { factsOf, loadEnv, scopeOf } from '../rnd/env';
import { findProject, onLineTeam } from '../rnd/projects';
import { linesOfProjectIds } from '../rnd/service';
import { recompute } from '../schedule/service';
import { findTypeByCode } from '../templates/service';
import { actorOf, findUser, personOf } from '../users/service';
import {
  addTaskNote,
  answerRequest,
  createTasks,
  findTask,
  isActive,
  isGiven,
  followsStep,
  listTasks,
  presentTask,
  previewTaskOf,
  reopenTask,
  setTaskStatus,
  whereOf,
  type TaskRow,
} from './service';

/** Loads a request made of the actor that is still waiting for an answer. */
async function openRequest(tx: Tx, orgId: string, actor: Actor, id: string): Promise<TaskRow> {
  const task = await findTask(tx, orgId, id, { forUpdate: true });
  if (!task) throw notFound('task');
  assertCanAccess('tasks.answer', actor, task);
  if (task.kind !== 'request') {
    throw validationFailed('Only a request is accepted or declined.');
  }
  if (task.acceptedAt || !isActive(task)) {
    throw new AppError(409, 'ALREADY_DONE', 'This request has already been answered.');
  }
  return task;
}

export const tasksRoutes = [
  implement(listTasksEndpoint, ({ deps, ctx, actor, query }) =>
    listTasks(deps.db, ctx.orgId, actor, query, deps.now()),
  ),

  implement(getTask, async ({ deps, ctx, actor, params }) => {
    const task = await findTask(deps.db, ctx.orgId, params.id);
    if (!task) throw notFound('task');
    // Whoever hands a waiting task out reads it too: that is asked with its project's line.
    const lines =
      task.assigneeId === null && task.subjectType === 'project' && task.subjectId
        ? await linesOfProjectIds(deps.db, ctx.orgId, [task.subjectId])
        : null;
    assertCanAccess('tasks.readOne', actor, {
      ...task,
      productLineId: (task.subjectId && lines?.get(task.subjectId)?.id) || null,
    });
    return presentTask(deps.db, ctx.orgId, task, deps.now());
  }),

  implement(updateTask, ({ deps, ctx, actor, params, body }) =>
    change(deps.db, ctx, async (tx, log) => {
      const task = await findTask(tx, ctx.orgId, params.id, { forUpdate: true });
      if (!task) throw notFound('task');
      assertCanAccess('tasks.update', actor, task);
      if (!isActive(task)) {
        throw new AppError(409, 'ALREADY_DONE', 'This task is already closed.');
      }
      // The step is the one truth: marking its task done by hand would leave the step open with
      // nobody holding it, and nothing handed in for sign-off (docs/workflow.md#starting-steps).
      if (followsStep(task)) {
        throw new AppError(
          409,
          'USE_THE_STEP',
          `This task belongs to step ${task.stepKey}, so it follows the step: submit it${
            task.kind === 'sign' ? ' (a sign-off task closes when you sign)' : ' for sign-off'
          } from the step, and the task closes when the step is signed off.`,
        );
      }
      // A late task of the route can't be closed until someone has said why (docs/dashboard.md#deadlines-alerts-and-deviations).
      // Work given by hand isn't on the plan, so it needs no deviation.
      if (
        body.status === 'done' &&
        task.runStepId &&
        task.dueOn &&
        dateOfInstant(deps.now()) > task.dueOn &&
        !(await taskHasDeviation(tx, task.id, task.dueOn))
      ) {
        throw new AppError(
          409,
          'DEVIATION_REQUIRED',
          `This task was due on ${task.dueOn}. Record why it is late, and the new date, before closing it.`,
        );
      }
      // Given work that is late is finished with a short reason, which the step shows (P140).
      const late = needsLateReason(
        { given: isGiven(task), dueOn: task.dueOn },
        dateOfInstant(deps.now()),
      );
      if (late && !body.lateReason) {
        throw new AppError(
          409,
          'REASON_NEEDED',
          `This was due on ${task.dueOn}. Say in a few words why it is late, then mark it done.`,
        );
      }
      const fileIds = [...new Set(body.fileIds ?? [])];
      if (task.wants === 'document' && fileIds.length === 0) {
        throw validationFailed(
          'This task asks for a document: add the file it comes back with.',
          'fileIds',
        );
      }
      const project =
        task.subjectType === 'project' && task.subjectId
          ? await findProject(tx, ctx.orgId, task.subjectId)
          : null;
      if (fileIds.length > 0 && !project) {
        throw validationFailed(
          'A file can come back only with a task of a project, where it is kept as a source.',
          'fileIds',
        );
      }
      // The task is the permission: the person may not be one who adds sources to the step.
      const files = [];
      for (const fileId of fileIds) {
        const file = await assertUsableEvidence(tx, ctx.orgId, actor, fileId, 'fileIds');
        files.push({ id: file.id, name: file.name });
      }
      const returned = project
        ? await insertTaskSources(tx, ctx.orgId, {
            runId: project.processRunId,
            stepKey: task.stepKey,
            taskId: task.id,
            addedBy: actor.userId,
            note: body.note ?? '',
            files,
          })
        : [];
      for (const source of returned) {
        log.audit({
          action: 'source.added',
          recordType: 'source',
          recordId: source.sourceId,
          after: { stepKey: task.stepKey, taskId: task.id, kind: 'file', title: source.name },
        });
        log.event({
          type: 'source.added',
          projectId: task.subjectId,
          stepKey: task.stepKey,
          payload: { sourceId: source.sourceId, stepKey: task.stepKey, taskId: task.id },
        });
      }
      if (late && body.lateReason) {
        await addTaskNote(
          tx,
          ctx.orgId,
          { taskId: task.id, kind: 'late', body: body.lateReason, authorId: actor.userId },
          deps.now(),
        );
      }
      if (body.note) {
        await addTaskNote(
          tx,
          ctx.orgId,
          { taskId: task.id, kind: 'done', body: body.note, authorId: actor.userId },
          deps.now(),
        );
      }
      const updated = await setTaskStatus(tx, task, body.status, deps.now());
      log.audit({
        action: 'task.updated',
        recordType: 'task',
        recordId: task.id,
        before: { status: task.status },
        after: {
          status: updated.status,
          ...(returned.length > 0 && { sourceIds: returned.map((r) => r.sourceId) }),
          ...(late && { late: true }),
        },
        ...(late && body.lateReason && { reason: body.lateReason }),
      });
      if (body.status === 'done') {
        log.event({
          type: 'task.done',
          projectId: task.subjectId,
          stepKey: task.stepKey,
          payload: {
            taskId: task.id,
            ...(isGiven(task) && { given: true, assignedBy: task.assignedBy }),
          },
        });
        // Finished work no longer holds the step's forecast back.
        if (task.runId && task.subjectId) {
          await recompute(tx, log, deps.now(), ctx.orgId, task.subjectId, task.runId);
        }
      }
      return presentTask(tx, ctx.orgId, updated, deps.now());
    }),
  ),

  implement(
    createTask,
    ({ deps, ctx, actor, query, body }) =>
      previewable(deps.db, ctx, query.preview, async (tx, log) => {
        if (body.stepKey && !body.projectId) {
          throw validationFailed('A step needs its project.', 'stepKey');
        }
        const env = body.projectId ? await loadEnv(tx, ctx.orgId, actor, body.projectId) : null;
        assertCanAccess('tasks.create', actor, { project: env ? scopeOf(env) : null });
        const step = env?.loaded.route.steps.find((s) => s.key === body.stepKey) ?? null;
        if (env && body.stepKey && !step) {
          throw validationFailed("The project's route has no such step.", 'stepKey');
        }
        const today = dateOfInstant(deps.now());
        if (body.dueOn && body.dueOn < today) {
          throw validationFailed('That date has passed.', 'dueOn');
        }
        const assignee = await findUser(tx, ctx.orgId, body.assigneeId ?? actor.userId);
        if (!assignee || assignee.status !== 'active') {
          throw validationFailed('There is no active account for that person.', 'assigneeId');
        }
        const onLine =
          actor.roleKey === 'rd_lead' && actor.productLineId
            ? await onLineTeam(tx, ctx.orgId, assignee.id, actor.productLineId, env?.project.id)
            : false;
        const kind = howToGive(actor, { id: assignee.id, ...personOf(assignee) }, onLine);
        if (ctx.viaAi && kind !== 'own') {
          throw new AppError(
            403,
            'AI_NOT_ALLOWED',
            'The AI can only propose work for someone else. You confirm it on an action card.',
          );
        }
        // Work for someone else always has a date (P140).
        if (needsDueDate(kind !== 'own') && !body.dueOn) {
          throw validationFailed(
            `Work for someone else needs a due date: say when ${assignee.name} should have it done.`,
            'dueOn',
          );
        }
        const problem = wantsProblem({
          wants: body.wants,
          forSomeoneElse: kind !== 'own',
          hasProject: !!env,
          hasStep: !!step,
          hasDocument: !!body.documentCode,
        });
        if (problem) throw validationFailed(problem.message, problem.path);
        const warnings: string[] = [];
        const stepState = env && step ? env.loaded.state.steps[step.key] : undefined;
        const stepOpen =
          !!env && !!step && stepActions(env.loaded.route, env.loaded.state, step.key).submit;
        if (step && stepState) {
          if (['approved', 'done'].includes(stepState.status)) {
            warnings.push(`Step ${stepLabel(step.key)} is already finished.`);
          } else if (stepState.status === 'locked') {
            warnings.push(`Step ${stepLabel(step.key)} has not opened yet.`);
          }
        }
        // Entries are asked of one of the step's documents, of someone who can already open it.
        let wantsDocumentTypeId: string | null = null;
        if (body.wants === 'entries' && env && step && body.documentCode) {
          const type = await findTypeByCode(tx, ctx.orgId, body.documentCode);
          if (
            !type ||
            type.retiredAt ||
            type.kind === 'record' ||
            !type.stepKeys.includes(stepId(step))
          ) {
            throw validationFailed(
              `Step ${stepLabel(step.key)} has no document "${body.documentCode}" to fill.`,
              'documentCode',
            );
          }
          if (!stepOpen) {
            throw validationFailed(
              `Step ${stepLabel(step.key)} is not open, so its documents can't be filled now.`,
              'stepKey',
            );
          }
          const access = accessOf(
            actorOf(assignee),
            documentResource(await factsOf(tx, env), step, type, []),
          );
          if (access.level !== 'full' || !access.drafts) {
            throw validationFailed(
              `${assignee.name} can't open ${type.name} on this project. Add them to the project team first, or ask for a document instead.`,
              'assigneeId',
            );
          }
          const started = (await documentsOfRun(tx, ctx.orgId, env.loaded.run.id, step.key)).some(
            (d) => d.documentTypeId === type.id,
          );
          if (!started) {
            warnings.push(
              `${type.name} has not been started on this step yet. Whoever prepares it starts it; then ${assignee.name} can fill it.`,
            );
          }
          wantsDocumentTypeId = type.id;
        }
        const [row] = await createTasks(
          tx,
          ctx.orgId,
          [
            {
              kind,
              title: body.title,
              body: body.body,
              assigneeId: assignee.id,
              assignedBy: actor.userId,
              viaAi: ctx.viaAi || !!ctx.proposal?.preparedByAi,
              stepKey: body.stepKey ?? null,
              subjectType: env ? 'project' : null,
              subjectId: env?.project.id ?? null,
              subjectLabel: env?.project.code ?? null,
              dueOn: body.dueOn ?? null,
              firstDueOn: body.dueOn ?? null,
              wants: body.wants,
              wantsDocumentTypeId,
            },
          ],
          deps.now(),
        );
        const task = row as TaskRow;
        log.audit({
          action: 'task.created',
          recordType: 'task',
          recordId: task.id,
          after: {
            kind,
            title: task.title,
            assigneeId: task.assigneeId,
            dueOn: task.dueOn,
            projectId: task.subjectId,
            stepKey: task.stepKey,
            viaAi: task.viaAi,
            ...(task.wants !== 'nothing' && { wants: task.wants }),
            ...(body.documentCode && { documentCode: body.documentCode }),
            ...(ctx.proposal && { proposalId: ctx.proposal.id, chatId: ctx.proposal.chatId }),
          },
        });
        // Kept off the project's activity feed, which shows status to everyone: a given task's words are content.
        log.event({
          type: 'task.created',
          payload: { taskId: task.id, kind, assigneeId: task.assigneeId, given: true },
        });
        if (kind === 'request') {
          warnings.unshift(
            `${assignee.name} isn't someone you assign work to, so this goes as a request they can accept or decline.`,
          );
        }
        return {
          saved: !query.preview,
          task: await presentTask(tx, ctx.orgId, task, deps.now()),
          step: step ? { key: step.key, name: step.name } : null,
          warnings,
        };
      }),
    {
      describe: ({ task, step, warnings }) => ({
        summary: `${
          task.kind === 'own'
            ? 'Add to my tasks'
            : task.kind === 'request'
              ? `Ask ${task.assignee?.name ?? 'them'}`
              : `Assign to ${task.assignee?.name ?? 'them'}`
        }: ${task.title}${task.dueOn ? `, due ${shortDate(task.dueOn)}` : ''}${whereOf(
          task,
          step?.name,
        )}${
          task.wants === 'document'
            ? '. They come back with a document, kept as a source of the step'
            : task.wants === 'entries'
              ? `. They fill entries in ${task.wantsDocument?.name ?? 'the document'}`
              : ''
        }`,
        effects: { ...noEffects(warnings), tasks: [previewTaskOf(task)] },
        notified: task.kind !== 'own' && task.assignee ? [task.assignee] : [],
      }),
    },
  ),

  implement(
    reopenTaskEndpoint,
    ({ deps, ctx, actor, params, body }) =>
      change(deps.db, ctx, async (tx, log) => {
        const task = await findTask(tx, ctx.orgId, params.id, { forUpdate: true });
        if (!task) throw notFound('task');
        assertCanAccess('tasks.reopen', actor, task);
        if (!isGiven(task)) {
          throw validationFailed('Only work you gave or asked someone for can be reopened.');
        }
        if (task.status !== 'done') {
          throw validationFailed('Only finished work can be reopened.');
        }
        const today = dateOfInstant(deps.now());
        if (body.dueOn && body.dueOn < today) {
          throw validationFailed('That date has passed.', 'dueOn');
        }
        if (!body.dueOn && reopenNeedsDate(task.dueOn, today)) {
          throw validationFailed('Its date has passed: say when it should be done now.', 'dueOn');
        }
        const updated = await reopenTask(tx, task, body.dueOn ?? task.dueOn, deps.now());
        await addTaskNote(
          tx,
          ctx.orgId,
          { taskId: task.id, kind: 'reopened', body: body.comment, authorId: actor.userId },
          deps.now(),
        );
        log.audit({
          action: 'task.reopened',
          recordType: 'task',
          recordId: task.id,
          before: { status: task.status, dueOn: task.dueOn },
          after: { status: updated.status, dueOn: updated.dueOn },
          reason: body.comment,
        });
        // Off the project's activity feed, like the giving of it: the words are content.
        log.event({
          type: 'task.reopened',
          payload: { taskId: task.id, assigneeId: task.assigneeId },
        });
        return presentTask(tx, ctx.orgId, updated, deps.now());
      }),
    {
      describe: (task, { body }) => ({
        summary: `Reopen ${task.assignee?.name ?? 'their'}${
          task.assignee ? "'s" : ''
        } task: ${task.title}${task.dueOn ? `, now due ${shortDate(task.dueOn)}` : ''}${whereOf(
          task,
        )}, because "${body.comment}"`,
        effects: noEffects(),
        notified: task.assignee ? [task.assignee] : [],
      }),
    },
  ),

  implement(
    acceptTask,
    ({ deps, ctx, actor, params }) =>
      change(deps.db, ctx, async (tx, log) => {
        const task = await openRequest(tx, ctx.orgId, actor, params.id);
        const updated = await answerRequest(tx, task, { accepted: true }, deps.now());
        log.audit({
          action: 'task.accepted',
          recordType: 'task',
          recordId: task.id,
          after: { acceptedAt: updated.acceptedAt?.toISOString() ?? null },
        });
        log.event({
          type: 'task.accepted',
          payload: { taskId: task.id, assignedBy: task.assignedBy },
        });
        return presentTask(tx, ctx.orgId, updated, deps.now());
      }),
    {
      describe: (task) => ({
        summary: `Accept the request: ${task.title}${whereOf(task)}`,
        effects: noEffects(),
        notified: task.assignedBy ? [task.assignedBy] : [],
      }),
    },
  ),

  implement(
    declineTask,
    ({ deps, ctx, actor, params, body }) =>
      change(deps.db, ctx, async (tx, log) => {
        const task = await openRequest(tx, ctx.orgId, actor, params.id);
        const updated = await answerRequest(
          tx,
          task,
          { accepted: false, reason: body.reason },
          deps.now(),
        );
        log.audit({
          action: 'task.declined',
          recordType: 'task',
          recordId: task.id,
          before: { status: task.status },
          after: { status: updated.status },
          reason: body.reason,
        });
        log.event({
          type: 'task.declined',
          payload: { taskId: task.id, assignedBy: task.assignedBy },
        });
        return presentTask(tx, ctx.orgId, updated, deps.now());
      }),
    {
      describe: (task, { body }) => ({
        summary: `Decline the request: ${task.title}, because "${body.reason}"`,
        effects: noEffects(),
        notified: task.assignedBy ? [task.assignedBy] : [],
      }),
    },
  ),
];
