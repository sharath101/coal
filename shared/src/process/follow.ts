import {
  conditionSteps,
  directInputs,
  type Condition,
  type RouteDefinition,
  type StepDefinition,
  type StepKey,
} from './definition';
import {
  OPEN_STATUSES,
  advance,
  hasOpened,
  isNotNeeded,
  type Effect,
  type RunState,
  type StepState,
} from './engine';

/**
 * A project following a change to its route (docs/route-page.md#projects-under-way). The route
 * changes on the route page while projects are running; each takes the change where it has not
 * started the changed steps. Pure, like the engine: the backend saves what this works out.
 */

/**
 * The route as one project runs it: the route's steps, and any step taken off the route that
 * this project had already started, as it was. Such a step is marked `retired`: it can be
 * finished, is never opened again, and nothing waits for it. A project that never reached a
 * taken-off step does not have it. For a route with no taken-off steps, this is the route.
 */
export function routeOfRun(
  route: RouteDefinition,
  steps: Record<StepKey, Pick<StepState, 'status' | 'iteration'> | undefined>,
): RouteDefinition {
  const kept = (route.retired_steps ?? []).filter((step) => {
    const row = steps[step.key];
    // Opened now, or opened before work was sent back: either way the project has work at it.
    return !!row && (hasOpened(row.status) || row.iteration > 1);
  });
  if (kept.length === 0) return route;
  const live = new Set(route.steps.map((s) => s.key));
  const here = new Set([...live, ...kept.map((s) => s.key)]);
  // What a kept step names that is no longer in this project's route can't hold it up.
  const stands = (c: Condition) => conditionSteps(route, c).every((key) => here.has(key));
  const asKept = (step: StepDefinition): StepDefinition => {
    const { path, ...rest } = step;
    return {
      ...rest,
      retired: true,
      starts_when: step.starts_when.filter(stands),
      submit_requires: step.submit_requires.filter(stands),
      approve_requires: step.approve_requires.filter(stands),
      send_back: step.send_back
        .map((rule) => ({ ...rule, to: rule.to.filter((key) => live.has(key)) }))
        .filter((rule) => rule.to.length > 0),
      ...(path && here.has(path.decided_at.step) && { path }),
    };
  };
  return {
    ...route,
    steps: [...route.steps, ...kept.map(asKept)].sort((a, b) => a.stage - b.stage),
  };
}

/** A condition on a step, however that step is finished: signed off or marked done. */
const settled = (c: Condition): unknown =>
  'step_approved' in c ? { after: c.step_approved } : 'step_done' in c ? { after: c.step_done } : c;

/**
 * The part of a step that is its work: who does and signs it, how long it takes, what handing it
 * in and signing it need, its questions, its paths and its tasks. Its name, its stage, what it
 * starts after and where it sends work back to are not: changing those under an open step
 * changes nothing for the people working on it. Everything else counts, so a field added to a
 * step later is treated as work until it is listed here.
 */
function workOf(step: StepDefinition): string {
  const {
    key: _key,
    name: _name,
    stage: _stage,
    new: _new,
    outside: _outside,
    assumptions: _assumptions,
    starts_when: _startsWhen,
    send_back: _sendBack,
    outputs: _outputs,
    retired: _retired,
    ...work
  } = step;
  return JSON.stringify({
    ...work,
    submit_requires: step.submit_requires.map(settled),
    approve_requires: step.approve_requires.map(settled),
  });
}

export type FollowOutcome =
  | {
      follows: true;
      /** The route the project runs from now on: the new route, with what it keeps (`routeOfRun`). */
      route: RouteDefinition;
      /** The run with its steps placed on the new route, before anything opens. */
      placed: RunState;
      /** The run once what can open has opened, and the effects of that. */
      state: RunState;
      effects: Effect[];
      /** Steps the project gained. */
      added: StepKey[];
      /** Steps it does not have to do: added behind it, or taken off before it reached them. */
      notNeeded: StepKey[];
    }
  | {
      follows: false;
      /** `later`: when the open steps named here are finished. `ended`: never, the project is over. */
      when: 'later' | 'ended';
      steps: StepKey[];
    };

const fresh = (status: 'locked' | 'cancelled'): StepState => ({
  iteration: 1,
  status,
  path: null,
  signers: [],
  approvedBy: [],
});

/**
 * Moves a run from the route it runs (`from`) to a changed route (`to`), if it can.
 *
 * - A project that has ended (launched, closed or dropped) stays as it is.
 * - A step that is open now and whose work changed makes the project wait: the people working on
 *   it were given the step as it was. It follows when that step is finished.
 * - Otherwise it follows. Finished steps are history and are left alone, whatever changed about
 *   them. A step taken off stays in the project if the project had started it, and is not needed
 *   if it had not. A step added ahead of the project waits its turn; one added behind it (a step
 *   that comes after it has already opened) is not needed in this project.
 */
export function followRoute(
  from: RouteDefinition,
  to: RouteDefinition,
  current: RunState,
): FollowOutcome {
  if (current.status !== 'active' && current.status !== 'on_hold') {
    return { follows: false, when: 'ended', steps: [] };
  }
  const live = new Map(to.steps.map((s) => [s.key, s]));
  const was = new Map(from.steps.map((s) => [s.key, s]));

  const waiting = [...live.values()]
    .filter((step) => {
      const now = current.steps[step.key];
      const before = was.get(step.key);
      return (
        !!now && !!before && OPEN_STATUSES.includes(now.status) && workOf(before) !== workOf(step)
      );
    })
    .map((step) => step.key);
  if (waiting.length > 0) return { follows: false, when: 'later', steps: waiting };

  const steps: Record<StepKey, StepState> = Object.fromEntries(
    Object.entries(current.steps).map(([key, s]) => [
      key,
      { ...s, signers: [...s.signers], approvedBy: [...s.approvedBy] },
    ]),
  );
  // Behind the project: a step that comes straight after it has already opened.
  const opened = (key: StepKey) => {
    const s = current.steps[key];
    return !!s && hasOpened(s.status);
  };
  const behind = (key: StepKey) =>
    to.steps.some((s) => opened(s.key) && directInputs(to, s).includes(key));

  const added: StepKey[] = [];
  const notNeeded: StepKey[] = [];
  for (const step of to.steps) {
    const now = steps[step.key];
    if (!now) {
      const status = behind(step.key) ? 'cancelled' : 'locked';
      steps[step.key] = fresh(status);
      added.push(step.key);
      if (status === 'cancelled') notNeeded.push(step.key);
    } else if (isNotNeeded(current.status, now.status) && !behind(step.key)) {
      // Put back on the route ahead of the project: it is needed after all.
      now.status = 'locked';
    }
  }
  for (const [key, now] of Object.entries(steps)) {
    // Taken off before the project reached it.
    if (!live.has(key) && now.status === 'locked') {
      now.status = 'cancelled';
      notNeeded.push(key);
    }
  }

  const placed: RunState = { ...current, steps };
  const route = routeOfRun(to, steps);
  const outcome = advance(route, placed);
  return {
    follows: true,
    route,
    placed,
    state: outcome.state,
    effects: outcome.effects,
    added,
    notNeeded,
  };
}
