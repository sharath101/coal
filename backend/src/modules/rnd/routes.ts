import {
  approveStep,
  assignTask as assignTaskEndpoint,
  claimTask,
  createCorrectiveAction,
  createProject,
  dateOfInstant,
  decideStep,
  dropProject,
  endOfWeek,
  getActivity,
  getProject,
  getProjectRoute,
  getStep,
  getTeam,
  holdProject,
  listAssignChoices,
  listProductLines as listProductLinesEndpoint,
  loadNow,
  listProjects,
  previewGo,
  putTeam,
  recordPrerequisite,
  remindSigners,
  resumeProject,
  returnStep,
  runActionRoles,
  sendBackStep,
  submitStep,
  type Action,
  type ActionResult,
  type StepDefinition,
} from '@coal/shared';
import { change, previewable } from '../../core/db/change';
import type { Executor, Tx } from '../../core/db/client';
import type { AppDeps } from '../../core/deps';
import type { Actor, RequestContext } from '../../core/http/context';
import { implement, noEffects, type ActionDescription } from '../../core/http/endpoint';
import { AppError, notFound, validationFailed } from '../../core/http/errors';
import { assertUsableEvidence } from '../files/service';
import { positionSeed } from '../org/catalogue';
import { assertCanAccess } from '../permissions';
import { handedOutRole } from '../permissions/rules';
import { loadCalendar } from '../schedule/calendar';
import { assignChoices } from '../tasks/assigning';
import {
  SIGNERS_REMINDED,
  activeTasksOf,
  assignTask,
  findTask,
  presentTask,
  previewTaskOf,
  signOffWaits,
  whereOf,
  type TaskRow,
} from '../tasks/service';
import { findActiveUsersByRole, findUser, type PlacedUser } from '../users/service';
import { registerFollower } from '../process/followers';
import {
  RND_ROUTE,
  goProject,
  performAction,
  raiseCorrectiveAction,
  toPreview,
  type Env,
} from './actions';
import { rndRouteFollower } from './follow';
import { assertMay, loadEnv, type ScopedPermission } from './env';
import {
  activeMembers,
  addMembers,
  findProject,
  listProjectRows,
  removeMembers,
  requireActiveUsers,
} from './projects';
import { listProductLines } from './service';
import {
  presentActivity,
  presentProject,
  presentProjects,
  presentRoute,
  presentStep,
  presentTeam,
} from './views';

interface StepActionArgs {
  deps: AppDeps;
  ctx: RequestContext;
  actor: Actor;
  projectId: string;
  key: string;
  preview?: boolean;
  permission: ScopedPermission;
  /** The roles the route lets do this, for this step. Empty: nobody, and the engine says why. */
  roles: (step: StepDefinition, env: Env) => string[];
  action: (tx: Tx, env: Env, step: StepDefinition) => Promise<Action> | Action;
  attribution?: { reason?: string; note?: string; evidenceFileId?: string };
}

/** One workflow action on a step: lock the run, check the person, run the engine, save. */
async function stepAction(a: StepActionArgs): Promise<ActionResult> {
  const preview = a.preview ?? false;
  return previewable(a.deps.db, a.ctx, preview, async (tx, log) => {
    const env = await loadEnv(tx, a.ctx.orgId, a.actor, a.projectId, { forUpdate: true });
    const step = env.loaded.route.steps.find((s) => s.key === a.key);
    if (!step) throw notFound('step');
    assertMay(env, a.permission, a.roles(step, env));
    if (a.attribution?.evidenceFileId) {
      await assertUsableEvidence(
        tx,
        a.ctx.orgId,
        a.actor,
        a.attribution.evidenceFileId,
        'evidenceFileId',
      );
    }
    const collected = await performAction(
      tx,
      log,
      env,
      await a.action(tx, env, step),
      { userId: a.actor.userId, ...a.attribution },
      { deps: a.deps, preview },
    );
    return { saved: !preview, preview: toPreview(collected) };
  });
}

/** Hold, resume and drop: the roles allowed come from the route and the run's state. */
async function runAction(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  projectId: string,
  type: 'hold' | 'resume' | 'drop',
  reason: string,
  preview: boolean,
): Promise<ActionResult> {
  return previewable(deps.db, ctx, preview, async (tx, log) => {
    const env = await loadEnv(tx, ctx.orgId, actor, projectId, { forUpdate: true });
    const permission = {
      hold: 'projects.hold',
      resume: 'projects.resume',
      drop: 'projects.drop',
    } as const;
    assertMay(env, permission[type], runActionRoles(env.loaded.route, env.loaded.state)[type]);
    const collected = await performAction(
      tx,
      log,
      env,
      { type },
      { userId: actor.userId, reason },
      { deps, preview },
    );
    return { saved: !preview, preview: toPreview(collected) };
  });
}

const OPEN_TASK = ['open', 'waiting'];

/**
 * A step's work that this person may hand out, with its project and the people it can go to
 * (P164). Refuses, naming the lead, when it is not theirs to hand out.
 */
async function whoCanTake(
  ex: Executor,
  orgId: string,
  actor: Actor,
  task: TaskRow,
): Promise<{ env: Env; people: PlacedUser[] }> {
  if (task.subjectType !== 'project' || !task.subjectId) {
    throw validationFailed("Only a step's work is handed out here.");
  }
  const env = await loadEnv(ex, orgId, actor, task.subjectId);
  const resource = { ...task, productLineId: env.project.productLineId };
  assertCanAccess('tasks.assign', actor, resource);
  const role = handedOutRole(resource) as string;
  return { env, people: await assignChoices(ex, orgId, role, env.project.productLineId) };
}

/** An action card for a step action: the route's own preview, and who gets a task from it. */
const describeStep =
  (verb: string) =>
  (result: ActionResult, input: { params: { key: string } }): ActionDescription => {
    const step = result.preview.steps.find((s) => s.key === input.params.key);
    return {
      summary: `${verb} step ${input.params.key}${step ? `, ${step.name}` : ''}`,
      effects: result.preview,
      notified: [
        ...new Map(
          result.preview.tasks.flatMap((t) => (t.assignee ? [[t.assignee.id, t.assignee]] : [])),
        ).values(),
      ],
    };
  };

// When the R&D route changes, its projects follow it (docs/route-page.md#projects-under-way).
registerFollower(RND_ROUTE, rndRouteFollower);

export const rndRoutes = [
  implement(listProductLinesEndpoint, async ({ deps, ctx }) => ({
    items: await listProductLines(deps.db, ctx.orgId),
  })),

  implement(createProject, ({ deps, ctx, actor, query, body }) =>
    previewable(deps.db, ctx, query.preview, async (tx, log) => {
      const { project, collected, team } = await goProject(tx, log, ctx, actor, body, {
        deps,
        preview: query.preview,
      });
      const preview = toPreview(
        collected,
        team.map((u) => ({ id: u.id, name: u.name })),
      );
      if (query.preview) return { saved: false, preview, project: null };
      const env = await loadEnv(tx, ctx.orgId, actor, project.id);
      return { saved: true, preview, project: await presentProject(tx, env, deps.now()) };
    }),
  ),

  implement(previewGo, ({ deps, ctx, actor, body }) =>
    previewable(deps.db, ctx, true, async (tx, log) => {
      const { collected, team } = await goProject(tx, log, ctx, actor, body, {
        deps,
        preview: true,
      });
      return {
        preview: toPreview(
          collected,
          team.map((u) => ({ id: u.id, name: u.name })),
        ),
      };
    }),
  ),

  implement(listProjects, async ({ deps, ctx, query }) => {
    const { rows, nextCursor } = await listProjectRows(deps.db, ctx.orgId, {
      cursor: query.cursor,
      limit: query.limit,
      status: query['filter[status]'],
      productLineId: query['filter[productLine]'],
    });
    return { items: await presentProjects(deps.db, ctx.orgId, rows, deps.now()), nextCursor };
  }),

  implement(getProject, async ({ deps, ctx, actor, params }) =>
    presentProject(deps.db, await loadEnv(deps.db, ctx.orgId, actor, params.id), deps.now()),
  ),

  implement(getProjectRoute, async ({ deps, ctx, actor, params }) =>
    presentRoute(deps.db, await loadEnv(deps.db, ctx.orgId, actor, params.id), deps.now()),
  ),

  implement(getTeam, async ({ deps, ctx, actor, params }) => ({
    items: await presentTeam(deps.db, await loadEnv(deps.db, ctx.orgId, actor, params.id)),
  })),

  implement(putTeam, ({ deps, ctx, actor, params, body }) =>
    change(deps.db, ctx, async (tx, log) => {
      const env = await loadEnv(tx, ctx.orgId, actor, params.id, { forUpdate: true });
      assertMay(env, 'projects.team.write', ['rd_head', 'rd_lead']);
      const wanted = await requireActiveUsers(tx, ctx.orgId, body.userIds, 'userIds');
      const current = env.team.map((u) => u.id);
      const wantedIds = wanted.map((u) => u.id);
      const added = wantedIds.filter((id) => !current.includes(id));
      const removed = current.filter((id) => !wantedIds.includes(id));
      await removeMembers(tx, env.project.id, removed);
      await addMembers(
        tx,
        ctx.orgId,
        env.project.id,
        wanted.filter((u) => added.includes(u.id)),
        actor.userId,
      );
      log.audit({
        action: 'project.team_changed',
        recordType: 'project',
        recordId: env.project.id,
        before: { userIds: [...current].sort() },
        after: { userIds: [...wantedIds].sort() },
      });
      log.event({
        type: 'project.team_changed',
        projectId: env.project.id,
        payload: { added, removed },
      });
      return { items: await presentTeam(tx, await loadEnv(tx, ctx.orgId, actor, params.id)) };
    }),
  ),

  implement(holdProject, ({ deps, ctx, actor, params, query, body }) =>
    runAction(deps, ctx, actor, params.id, 'hold', body.reason, query.preview),
  ),
  implement(resumeProject, ({ deps, ctx, actor, params, query, body }) =>
    runAction(deps, ctx, actor, params.id, 'resume', body.reason, query.preview),
  ),
  implement(dropProject, ({ deps, ctx, actor, params, query, body }) =>
    runAction(deps, ctx, actor, params.id, 'drop', body.reason, query.preview),
  ),

  implement(getActivity, async ({ deps, ctx, actor, params, query }) =>
    presentActivity(deps.db, await loadEnv(deps.db, ctx.orgId, actor, params.id), query),
  ),

  implement(getStep, async ({ deps, ctx, actor, params }) => {
    const env = await loadEnv(deps.db, ctx.orgId, actor, params.id);
    if (!env.loaded.route.steps.some((s) => s.key === params.key)) throw notFound('step');
    return presentStep(deps.db, env, params.key, deps.now()) as never;
  }),

  implement(
    submitStep,
    ({ deps, ctx, actor, params, query }) =>
      stepAction({
        deps,
        ctx,
        actor,
        projectId: params.id,
        key: params.key,
        preview: query.preview,
        permission: 'steps.submit',
        roles: (step) => step.doers,
        action: async (tx, env, step) => {
          // At a Board checkpoint every Board member signs: the people holding the role now.
          const signers =
            step.all_must_sign && step.signer
              ? (await findActiveUsersByRole(tx, env.orgId, step.signer)).map((u) => u.id)
              : [];
          return { type: 'submit', step: params.key, signers };
        },
      }),
    { describe: describeStep('Submit for sign-off:') },
  ),

  implement(approveStep, ({ deps, ctx, actor, params, query }) =>
    stepAction({
      deps,
      ctx,
      actor,
      projectId: params.id,
      key: params.key,
      preview: query.preview,
      permission: 'steps.approve',
      roles: (step) => (step.signer ? [step.signer] : []),
      action: () => ({ type: 'approve', step: params.key, by: actor.userId }),
    }),
  ),

  implement(returnStep, ({ deps, ctx, actor, params, query, body }) =>
    stepAction({
      deps,
      ctx,
      actor,
      projectId: params.id,
      key: params.key,
      preview: query.preview,
      permission: 'steps.return',
      roles: (step) => (step.signer ? [step.signer] : []),
      action: () => ({ type: 'return', step: params.key, by: actor.userId, comment: body.comment }),
      attribution: { reason: body.comment },
    }),
  ),

  implement(decideStep, ({ deps, ctx, actor, params, query, body }) =>
    stepAction({
      deps,
      ctx,
      actor,
      projectId: params.id,
      key: params.key,
      preview: query.preview,
      permission: 'steps.decide',
      roles: (step) => step.decisions.filter((d) => d.key === body.decision).map((d) => d.by),
      action: () => ({
        type: 'decide',
        step: params.key,
        decision: body.decision,
        value: body.value,
      }),
      ...(body.reason && { attribution: { reason: body.reason } }),
    }),
  ),

  implement(sendBackStep, ({ deps, ctx, actor, params, query, body }) =>
    stepAction({
      deps,
      ctx,
      actor,
      projectId: params.id,
      key: params.key,
      preview: query.preview,
      permission: 'steps.sendBack',
      roles: (step) =>
        step.send_back.filter((r) => r.to.includes(body.to)).map((r) => r.decided_by),
      action: () => ({ type: 'send_back', from: params.key, to: body.to }),
      attribution: {
        reason: body.reason,
        ...(body.evidenceFileId && { evidenceFileId: body.evidenceFileId }),
      },
    }),
  ),

  implement(remindSigners, ({ deps, ctx, actor, params }) =>
    change(deps.db, ctx, async (tx, log) => {
      const env = await loadEnv(tx, ctx.orgId, actor, params.id, { forUpdate: true });
      const step = env.loaded.route.steps.find((s) => s.key === params.key);
      if (!step) throw notFound('step');
      assertMay(env, 'steps.remind', step.doers);
      if (env.loaded.state.status !== 'active') {
        throw new AppError(
          409,
          'PROJECT_NOT_ACTIVE',
          "The project is on hold or finished, so this can't be done now.",
        );
      }
      const runStepId = env.loaded.stepIds.get(step.key);
      const now = deps.now();
      const wait =
        runStepId && env.loaded.state.steps[step.key]?.status === 'in_review'
          ? (await signOffWaits(tx, ctx.orgId, [runStepId], now)).get(runStepId)
          : undefined;
      if (!runStepId || !wait) {
        throw new AppError(409, 'NOT_WITH_SIGNERS', 'This step is not waiting for a sign-off.');
      }
      if (wait.remindedToday && wait.lastReminder) {
        throw new AppError(
          409,
          'ALREADY_REMINDED',
          `${wait.lastReminder.by.name} already reminded them today. They can be reminded again tomorrow.`,
        );
      }
      // A sign-off still in a queue is everyone's who holds the role, as when it was asked for.
      const queued = wait.queued
        ? await findActiveUsersByRole(tx, ctx.orgId, wait.signer.key, {
            productLineId: wait.signer.key === 'rd_lead' ? env.project.productLineId : null,
          })
        : [];
      const reminded = [
        ...new Map(
          [...wait.pending, ...queued.map((u) => ({ id: u.id, name: u.name }))].map((p) => [
            p.id,
            p,
          ]),
        ).values(),
      ];
      log.audit({
        action: 'step.signers_reminded',
        recordType: 'run_step',
        recordId: runStepId,
        after: { stepKey: step.key, userIds: reminded.map((p) => p.id) },
      });
      log.event({
        type: SIGNERS_REMINDED,
        projectId: env.project.id,
        stepKey: step.key,
        payload: { runStepId, userIds: reminded.map((p) => p.id), at: now.toISOString() },
      });
      return { reminded, at: now.toISOString() };
    }),
  ),

  implement(recordPrerequisite, ({ deps, ctx, actor, params, query, body }) =>
    previewable(deps.db, ctx, query.preview, async (tx, log) => {
      const env = await loadEnv(tx, ctx.orgId, actor, params.id, { forUpdate: true });
      // The route file calls prerequisites milestones; the engine records them as such.
      const def = env.loaded.route.milestones.find((m) => m.key === body.prerequisite);
      assertMay(env, 'prerequisites.record', def?.recorded_by ?? []);
      if (body.evidenceFileId) {
        await assertUsableEvidence(tx, ctx.orgId, actor, body.evidenceFileId, 'evidenceFileId');
      }
      const collected = await performAction(
        tx,
        log,
        env,
        { type: 'record_milestone', milestone: body.prerequisite },
        {
          userId: actor.userId,
          ...(body.note && { note: body.note }),
          ...(body.evidenceFileId && { evidenceFileId: body.evidenceFileId }),
        },
        { deps, preview: query.preview },
      );
      return { saved: !query.preview, preview: toPreview(collected) };
    }),
  ),

  implement(createCorrectiveAction, ({ deps, ctx, actor, params, query, body }) =>
    previewable(deps.db, ctx, query.preview, async (tx, log) => {
      const env = await loadEnv(tx, ctx.orgId, actor, params.id, { forUpdate: true });
      assertMay(env, 'correctiveActions.create', ['rd_lead']);
      const collected = await raiseCorrectiveAction(tx, log, env, body, deps.now());
      return { saved: !query.preview, preview: toPreview(collected) };
    }),
  ),

  implement(
    claimTask,
    ({ deps, ctx, actor, params }) =>
      change(deps.db, ctx, async (tx, log) => {
        const task = await findTask(tx, ctx.orgId, params.id, { forUpdate: true });
        if (!task) throw notFound('task');
        const project =
          task.subjectType === 'project' && task.subjectId
            ? await findProject(tx, ctx.orgId, task.subjectId)
            : null;
        assertCanAccess('tasks.claim', actor, {
          ...task,
          productLineId: project?.productLineId ?? null,
        });
        if (!OPEN_TASK.includes(task.status)) {
          throw new AppError(409, 'ALREADY_DONE', 'This task is already closed.');
        }
        const updated = await assignTask(tx, task, actor.userId, actor.userId);
        // Whoever picks up queued work joins the project team, so they can act on its step.
        if (task.subjectType === 'project' && task.subjectId) {
          const team = await activeMembers(tx, ctx.orgId, task.subjectId);
          const me = await findUser(tx, ctx.orgId, actor.userId);
          if (me && !team.some((m) => m.user.id === me.id)) {
            await addMembers(tx, ctx.orgId, task.subjectId, [me], actor.userId);
            log.audit({
              action: 'project.team_changed',
              recordType: 'project',
              recordId: task.subjectId,
              after: { added: [me.id], by: 'claim' },
            });
            log.event({
              type: 'project.team_changed',
              projectId: task.subjectId,
              payload: { added: [me.id], removed: [] },
            });
          }
        }
        log.audit({
          action: 'task.claimed',
          recordType: 'task',
          recordId: task.id,
          before: { assigneeId: null, queueRole: task.queueRole },
          after: { assigneeId: actor.userId },
        });
        log.event({
          type: 'task.assigned',
          projectId: task.subjectId,
          stepKey: task.stepKey,
          payload: { taskId: task.id, assigneeId: actor.userId },
        });
        return presentTask(tx, ctx.orgId, updated, deps.now());
      }),
    {
      describe: (task) => ({
        summary: `Claim from the queue: ${task.title}${whereOf(task)}`,
        effects: { ...noEffects(), tasks: [previewTaskOf(task)] },
        notified: [],
      }),
    },
  ),

  implement(
    assignTaskEndpoint,
    ({ deps, ctx, actor, params, body }) =>
      change(deps.db, ctx, async (tx, log) => {
        const task = await findTask(tx, ctx.orgId, params.id, { forUpdate: true });
        if (!task) throw notFound('task');
        const { env, people } = await whoCanTake(tx, ctx.orgId, actor, task);
        if (!OPEN_TASK.includes(task.status)) {
          throw new AppError(409, 'ALREADY_DONE', 'This task is already closed.');
        }
        const assignee = people.find((p) => p.id === body.assigneeId);
        if (!assignee) {
          throw validationFailed(
            "This work goes to someone who holds its role and reports to the role's lead.",
            'assigneeId',
          );
        }
        if (assignee.id === task.assigneeId) {
          throw validationFailed(`${assignee.name} already has this.`, 'assigneeId');
        }
        // Whoever is given a step's work joins the project team, so they can act on its step.
        if (!env.team.some((u) => u.id === assignee.id)) {
          await addMembers(tx, ctx.orgId, env.project.id, [assignee], actor.userId);
          log.audit({
            action: 'project.team_changed',
            recordType: 'project',
            recordId: env.project.id,
            after: { added: [assignee.id], by: 'assign' },
          });
          log.event({
            type: 'project.team_changed',
            projectId: env.project.id,
            payload: { added: [assignee.id], removed: [] },
          });
        }
        const updated = await assignTask(tx, task, assignee.id, actor.userId);
        log.audit({
          action: 'task.assigned',
          recordType: 'task',
          recordId: task.id,
          before: { assigneeId: task.assigneeId, queueRole: task.queueRole },
          after: { assigneeId: assignee.id },
        });
        log.event({
          type: 'task.assigned',
          projectId: env.project.id,
          stepKey: task.stepKey,
          payload: {
            taskId: task.id,
            assigneeId: assignee.id,
            previousAssigneeId: task.assigneeId,
          },
        });
        return presentTask(tx, ctx.orgId, updated, deps.now());
      }),
    {
      describe: (task) => ({
        summary: `Give to ${task.assignee?.name ?? 'them'}: ${task.title}${whereOf(task)}`,
        effects: { ...noEffects(), tasks: [previewTaskOf(task)] },
        notified: task.assignee ? [task.assignee] : [],
      }),
    },
  ),

  implement(listAssignChoices, async ({ deps, ctx, actor, params }) => {
    const task = await findTask(deps.db, ctx.orgId, params.id);
    if (!task) throw notFound('task');
    const { env, people } = await whoCanTake(deps.db, ctx.orgId, actor, task);
    const today = dateOfInstant(deps.now());
    const [open, cal] = await Promise.all([
      activeTasksOf(
        deps.db,
        ctx.orgId,
        people.map((p) => p.id),
      ),
      loadCalendar(deps.db, ctx.orgId),
    ]);
    return {
      people: people.map((p) => {
        // The same count as My team shows for the person (docs/my-team.md#the-measures).
        const load = loadNow(
          cal,
          open.filter((t) => t.assigneeId === p.id),
          today,
          endOfWeek(today),
        );
        return {
          person: { id: p.id, name: p.name },
          position: positionSeed(p.positionKey)?.title ?? '',
          onTeam: env.team.some((u) => u.id === p.id),
          current: p.id === task.assigneeId,
          now: { open: load.open, late: load.late, dueThisWeek: load.dueThisWeek },
        };
      }),
    };
  }),
];
