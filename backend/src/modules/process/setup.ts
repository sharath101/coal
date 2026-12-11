import {
  RouteDefinition,
  buildRoute,
  routeChanges,
  routeProblems,
  stepLabel,
  type ChangeRouteBody,
  type ProtectedReason,
  type RouteChange,
  type RouteProblem,
  type RouteSetup,
  type StepField,
} from '@coal/shared';
import { change } from '../../core/db/change';
import { isUniqueViolation } from '../../core/db/errors';
import type { Executor } from '../../core/db/client';
import type { AppDeps } from '../../core/deps';
import type { Actor, RequestContext } from '../../core/http/context';
import { AppError, notFound, validationFailed } from '../../core/http/errors';
import { ANY_PROJECT_ROLES } from '../permissions/rules';
import { rolesWithPeople } from '../users/service';
import { followerOf } from './followers';
import { hashOf, latestVersion } from './service';
import { processVersions } from './tables';

/**
 * Setting a route up on the route page (docs/route-page.md). A change is a new version, made
 * from the latest one: what the page may change comes from the page, and everything else a route
 * says is carried as it is. Nothing here is specific to one department: a route is named by its key.
 */

/** Everything the route page shows: the route in use, and the roles a step may name. */
export async function routeSetup(ex: Executor, orgId: string, key: string): Promise<RouteSetup> {
  const latest = await latestVersion(ex, orgId, key);
  if (!latest) throw notFound('route');
  return {
    key,
    version: latest.version,
    route: latest.route,
    roles: await rolesWithPeople(ex, orgId),
    everyoneSigns: [...ANY_PROJECT_ROLES],
  };
}

const WHY_IT_STAYS: Record<ProtectedReason, (step: string) => string> = {
  first: () => "The first step can't be taken off the route.",
  launch: (step) =>
    `Step ${step} is the launch: a project is finished when it is done, so it can't be taken off.`,
  baseline: (step) => `Step ${step} sets a project's dates, so it can't be taken off.`,
  prerequisite: (step) =>
    `Something other steps wait for is recorded at step ${step}, so it can't be taken off.`,
  answer_used: (step) =>
    `Another step depends on a question answered at step ${step}, so it can't be taken off.`,
  corrective: (step) =>
    `Corrective actions are raised and closed between step ${step} and another step, so it can't be taken off.`,
  drop_rule: (step) =>
    `Who may drop a project depends on step ${step} being open, so it can't be taken off.`,
};

const NAME_RULE = 'one line of up to 80 characters, without { or }';

/** A problem with a changed route, in words the admin reads. */
export function problemText(problem: RouteProblem): string {
  const step = problem.step ? stepLabel(problem.step) : '';
  const other = problem.other ? stepLabel(problem.other) : '';
  switch (problem.code) {
    case 'stages_fixed':
      return 'The stages can be renamed, but not added or taken away.';
    case 'stage_name_invalid':
      return `Stage ${problem.stage} needs a name: ${NAME_RULE}.`;
    case 'stage_name_twice':
      return 'Two stages have the same name.';
    case 'id_twice':
      return `Step ${step} is listed twice.`;
    case 'number_fixed':
      return `Step ${step} is on the route, so it keeps its number. To use another number, take it off and add a new step.`;
    case 'number_invalid':
      return `"${step}" can't be a step's number. Use a number, with a letter after it if you like: 17 or 17a.`;
    case 'number_taken':
      return `Two steps are numbered ${step}.`;
    case 'name_invalid':
      return `Step ${step} needs a name: ${NAME_RULE}.`;
    case 'stage_unknown':
      return `Step ${step} is in a stage the route doesn't have.`;
    case 'no_doer':
      return `Step ${step} needs at least one role that does it, besides the project team.`;
    case 'role_unknown':
      return `There is no role "${problem.role}" to name at step ${step}.`;
    case 'role_twice':
      return `Step ${step} names the same role twice.`;
    case 'starts_after_itself':
      return `Step ${step} can't start after itself.`;
    case 'starts_after_unknown':
      return `Step ${step} starts after step ${other}, which is not on the route.`;
    case 'starts_after_twice':
      return `Step ${step} names the same step twice in what it starts after.`;
    case 'starts_after_nothing':
      return `Step ${step} starts after nothing, so it could never open. Only the first step starts by itself.`;
    case 'send_back_unknown':
      return `Step ${step} sends work back to step ${other}, which is not on the route.`;
    case 'send_back_no_decider':
      return `Step ${step} can send work back, so choose who decides to.`;
    case 'send_back_first':
      return `Step ${step} can't send work back to the first step, which is done when a project is made.`;
    case 'send_back_not_before':
      return `Step ${step} can send work back only to a step that comes before it, and step ${other} does not.`;
    case 'loop':
      return `These steps would wait for each other, so none of them could ever open: ${(
        problem.steps ?? []
      )
        .map(stepLabel)
        .join(', ')}.`;
    case 'stage_before_input':
      return `Step ${step} starts after step ${other}, so it can't be in an earlier stage than step ${other}.`;
    case 'all_sign_role':
      return `Everyone holding a role can be asked to sign only where they all work on every project. That is not so for the role that signs step ${step}.`;
    case 'checkpoint_no_signer':
      return `Step ${step} is a go or no-go point, so someone must sign it.`;
    case 'baseline_no_signer':
      return `Step ${step} sets a project's dates when it is signed, so someone must sign it.`;
    case 'needs_signer':
      return `Step ${step} has questions that are answered before it is signed, so someone must sign it.`;
    case 'first_step_fixed':
      return 'The first step is the idea, done when a project is made. Only its name can be changed.';
    case 'protected':
      return WHY_IT_STAYS[problem.reason as ProtectedReason](step);
    case 'not_valid':
      return `The route would not work: ${problem.detail}.`;
  }
}

const FIELD_WORDS: Record<StepField, string> = {
  name: 'its name',
  stage: 'its stage',
  doers: 'who does it',
  signer: 'who signs it',
  allMustSign: 'whether everyone must sign it',
  checkpoint: 'whether it is a go or no-go point',
  days: 'its working days',
  startsAfter: 'what it starts after',
  sendBack: 'where it can send work back to',
};

/** What a change to a route did, one sentence for each step or stage: for the people who are told. */
export function changeWords(changes: RouteChange[]): string[] {
  return changes.map((c) => {
    switch (c.type) {
      case 'step_added':
        return `Step ${stepLabel(c.step)}, ${c.name}, was added.`;
      case 'step_put_back':
        return `Step ${stepLabel(c.step)}, ${c.name}, was put back.`;
      case 'step_taken_off':
        return `Step ${stepLabel(c.step)}, ${c.name}, was taken off.`;
      case 'step_changed':
        return `Step ${stepLabel(c.step)}, ${c.name}, was changed: ${c.fields
          .map((f) => FIELD_WORDS[f])
          .join(', ')}.`;
      case 'stage_renamed':
        return `Stage ${c.stage} is now called ${c.to}.`;
      case 'order_changed':
        return 'The order the steps are listed in was changed.';
    }
  });
}

const refusal = (problems: RouteProblem[]): AppError => {
  const errors = problems.map((p) => ({
    path: p.step ? `edits.steps.${p.step}` : 'edits',
    message: problemText(p),
  }));
  return new AppError(400, 'VALIDATION_FAILED', (errors[0] as { message: string }).message, {
    errors,
  });
};

const CHANGED_SINCE = new AppError(
  409,
  'VERSION_CONFLICT',
  'The route has changed since you opened it. Open it again to see it as it is now, then make your change.',
);

/**
 * Puts a changed route into use, as the next version. Every rule the page checks is checked
 * again here. A version is never changed or removed: the one before stays.
 *
 * Then every project under way takes it, from the next stage it starts
 * (docs/route-page.md#projects-under-way): each in its own change, after the new version is saved,
 * so a project that can't be moved leaves the route changed and is tried again at its next
 * action. With `preview`, nothing is saved: the change is checked, and the answer says how many
 * projects it would reach.
 */
export async function changeRoute(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  key: string,
  body: ChangeRouteBody,
  preview = false,
): Promise<RouteSetup> {
  const { orgId } = ctx;
  const follower = followerOf(key);

  /** The next version as the edits make it, or a refusal: the same checks for a preview and for real. */
  const nextVersion = async (ex: Executor) => {
    const latest = await latestVersion(ex, orgId, key);
    if (!latest) throw notFound('route');
    if (body.basedOn !== latest.version) throw CHANGED_SINCE;
    const roles = (await rolesWithPeople(ex, orgId)).map((role) => role.key);
    const problems = routeProblems(latest.route, body.edits, {
      roles,
      everyoneSigns: ANY_PROJECT_ROLES,
    });
    if (problems.length > 0) throw refusal(problems);
    const changes = routeChanges(latest.route, body.edits);
    if (changes.length === 0) {
      throw validationFailed('Nothing about the route was changed.', 'edits');
    }
    // The schema has the last word on what is stored: it is what every reader parses.
    const route = RouteDefinition.parse(
      buildRoute(latest.route, body.edits, { version: latest.version + 1 }),
    );
    return { latest, route, changes };
  };

  if (preview) {
    const { route } = await nextVersion(deps.db);
    const reach = (await follower?.count(deps.db, orgId, route)) ?? { next: 0, notReached: 0 };
    return { ...(await routeSetup(deps.db, orgId, key)), reach };
  }

  let made: Awaited<ReturnType<typeof nextVersion>>;
  try {
    made = await change(deps.db, ctx, async (tx, log) => {
      const next = await nextVersion(tx);
      const { latest, route, changes } = next;
      const [row] = await tx
        .insert(processVersions)
        .values({
          orgId,
          key,
          version: route.version,
          departmentCode: route.department,
          definition: route,
          sha256: hashOf(route),
          madeBy: actor.userId,
        })
        .returning({ id: processVersions.id });
      log.audit({
        action: 'route.changed',
        recordType: 'process_version',
        recordId: (row as { id: string }).id,
        before: { key, version: latest.version },
        after: { key, version: route.version, changes },
      });
      // Open pages fetch the route again.
      log.event({ type: 'process.changed', payload: { key, version: route.version } });
      return next;
    });
  } catch (error) {
    // Two changes at once: the second finds its number taken.
    if (isUniqueViolation(error)) throw CHANGED_SINCE;
    throw error;
  }

  const moved = (await follower?.follow(deps, orgId, actor)) ?? {
    taking: [],
    notReached: [],
    left: [],
  };
  // Once the projects have taken it, the people who keep the Documents page are told all of it.
  await change(deps.db, ctx, async (_tx, log) => {
    log.event({
      type: 'process.followed',
      payload: {
        key,
        version: made.route.version,
        name: made.route.name,
        changes: made.changes,
        taking: moved.taking.map((run) => run.label),
        left: moved.left.map((run) => run.label),
      },
    });
  });
  return {
    ...(await routeSetup(deps.db, orgId, key)),
    reach: {
      next: moved.taking.length,
      notReached: moved.notReached.length + moved.left.length,
    },
  };
}
