import {
  conditionSteps,
  directInputs,
  stepId,
  validateRoute,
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

/**
 * The next-stage rule (P166, docs/route-page.md#projects-under-way): a change to the route
 * reaches a project under way only in the stages it has not started. Everything in a started
 * stage stays exactly as the project has it, whether a step there is waiting, open or finished.
 * So nothing in progress is ever changed, no project waits, and no step is marked.
 */

/**
 * The furthest stage a project has started: the highest stage with a step that has opened, now
 * or before work was sent back. The first step is done when the project is made, so its stage is
 * always started.
 */
export function startedStage(route: RouteDefinition, state: RunState): number {
  const started = route.steps
    .filter((step) => {
      const row = state.steps[step.key];
      return !!row && (hasOpened(row.status) || row.iteration > 1);
    })
    .map((step) => step.stage);
  return Math.max(Math.min(...route.stages.map((s) => s.no)), ...started);
}

const conditionKey = (c: Condition): StepKey | null =>
  'step_approved' in c ? c.step_approved : 'step_done' in c ? c.step_done : null;

export type TakeOutcome =
  | {
      taken: true;
      /** The route the project runs from now on. */
      route: RouteDefinition;
      /** The first stage that follows the route in use: the stage after the furthest started. */
      fromStage: number;
      /** Nothing about the project's steps changed: the change was all in stages it had started. */
      same: boolean;
      /** The run with a waiting row for each step it gained, before anything opens. */
      placed: RunState;
      /** The run once what can open has opened, and the effects of that. */
      state: RunState;
      effects: Effect[];
      /** Numbers the project gained, and numbers it no longer has (never opened). */
      added: StepKey[];
      removed: StepKey[];
      /** Numbers that now name another step: one taken off, and a new one given its number. */
      replaced: StepKey[];
    }
  | {
      taken: false;
      /** `ended`: the project is over. `invalid`: the two routes can't be joined, so it stays as it is. */
      reason: 'ended' | 'invalid';
      problems: string[];
    };

/**
 * Joins a project's own route with the route in use: its own steps for the stages it has
 * started, the route in use for the rest.
 *
 * - **Kept:** every step of the project in a stage up to the furthest started, untouched.
 * - **Taken:** the steps of the route in use in later stages, as that route defines them. Not a
 *   step the project keeps, and not one whose number a kept step has: a project holds one step
 *   under a number.
 * - A step the route in use moved into a started stage, which the project has not done, is done
 *   at the project's next stage, so no step is lost.
 * - A step the route in use added inside a started stage is not in the project. A taken step
 *   that waits for it waits for what it waited for. That goes by id, never by number, so a kept
 *   old step 2 is never taken for the new step 2.
 */
export function takeRoute(
  own: RouteDefinition,
  latest: RouteDefinition,
  current: RunState,
): TakeOutcome {
  if (current.status !== 'active' && current.status !== 'on_hold') {
    return { taken: false, reason: 'ended', problems: [] };
  }
  const started = startedStage(own, current);
  const kept = own.steps.filter((s) => s.stage <= started);
  const keptIds = new Set(kept.map(stepId));
  const keptNumbers = new Set(kept.map((s) => s.key));
  const ownIds = new Set(own.steps.map(stepId));
  const taken = latest.steps
    .filter(
      (s) =>
        !keptIds.has(stepId(s)) &&
        !keptNumbers.has(s.key) &&
        (s.stage > started || ownIds.has(stepId(s))),
    )
    .map((s) => ({ ...s, stage: Math.max(s.stage, started + 1) }));

  // The number each step has in the project, by id; and the route in use, by number.
  const numberOf = new Map([...kept, ...taken].map((s) => [stepId(s), s.key]));
  const signerOf = new Map([...kept, ...taken].map((s) => [s.key, s.signer]));
  const inUse = new Map(latest.steps.map((s) => [s.key, s]));
  const finished = (key: StepKey): Condition =>
    signerOf.get(key) ? { step_approved: key } : { step_done: key };
  /** The project's number for the step the route in use has under `key`, or null if it lacks it. */
  const here = (key: StepKey): StepKey | null => {
    const step = inUse.get(key);
    return (step && numberOf.get(stepId(step))) ?? null;
  };
  /** A condition of the route in use, as the project can meet it. */
  const resolve = (c: Condition, seen: Set<StepKey> = new Set()): Condition[] => {
    const key = conditionKey(c);
    if (key !== null) {
      const number = here(key);
      if (number !== null) return [finished(number)];
      // The project doesn't have the step: wait for what that step waited for.
      if (seen.has(key)) return [];
      const missing = inUse.get(key);
      return (missing?.starts_when ?? []).flatMap((x) => resolve(x, new Set([...seen, key])));
    }
    const at =
      'decision_equals' in c
        ? c.decision_equals.step
        : 'decision_recorded' in c
          ? c.decision_recorded.step
          : null;
    if (at === null) return [c];
    const number = here(at);
    if (number === null) return [];
    return 'decision_equals' in c
      ? [{ decision_equals: { ...c.decision_equals, step: number } }]
      : 'decision_recorded' in c
        ? [{ decision_recorded: { ...c.decision_recorded, step: number } }]
        : [];
  };
  const distinct = (conditions: Condition[]): Condition[] => {
    const seen = new Set<string>();
    return conditions.filter((c) => {
      const text = JSON.stringify(c);
      return !seen.has(text) && !!seen.add(text);
    });
  };
  /** What must be met in place, where waiting for something else would change its meaning. */
  const inPlace = (conditions: Condition[]): Condition[] =>
    conditions.flatMap((c) => {
      const key = conditionKey(c);
      if (key === null) return resolve(c);
      const number = here(key);
      return number === null ? [] : [finished(number)];
    });

  const joined = taken.map((step): StepDefinition => {
    const { path, ...rest } = step;
    const decidedAt = path ? here(path.decided_at.step) : null;
    return {
      ...rest,
      starts_when: distinct(step.starts_when.flatMap((c) => resolve(c))).filter(
        (c) => conditionKey(c) !== step.key,
      ),
      submit_requires: distinct(inPlace(step.submit_requires)),
      approve_requires: distinct(inPlace(step.approve_requires)),
      send_back: step.send_back
        .map((rule) => ({
          ...rule,
          to: [...new Set(rule.to.flatMap((key) => here(key) ?? []))],
        }))
        .filter((rule) => rule.to.length > 0),
      ...(path &&
        decidedAt !== null && {
          path: { ...path, decided_at: { ...path.decided_at, step: decidedAt } },
        }),
    };
  });

  const takenNumbers = new Set(joined.map((s) => s.key));
  const { retired_steps: _off, ...rest } = latest;
  const launch = conditionKey(latest.run.completed_when);
  const launchHere = launch === null ? null : here(launch);
  const joinedRoute: RouteDefinition = {
    ...rest,
    run: {
      ...latest.run,
      ...(launchHere !== null && { completed_when: finished(launchHere) }),
      drop: latest.run.drop.map((rule) =>
        rule.while_open
          ? { ...rule, while_open: rule.while_open.flatMap((key) => here(key) ?? []) }
          : rule,
      ),
    },
    steps: [...kept, ...joined].sort((a, b) => a.stage - b.stage),
  };
  // A send-back goes only to a step that comes before: what the join took away is dropped.
  const waits = new Map(joinedRoute.steps.map((s) => [s.key, directInputs(joinedRoute, s)]));
  const before = (key: StepKey): Set<StepKey> => {
    const found = new Set<StepKey>();
    const queue = [...(waits.get(key) ?? [])];
    while (queue.length > 0) {
      const next = queue.shift() as StepKey;
      if (found.has(next)) continue;
      found.add(next);
      queue.push(...(waits.get(next) ?? []));
    }
    return found;
  };
  const route: RouteDefinition = {
    ...joinedRoute,
    steps: joinedRoute.steps.map((step) => {
      if (!takenNumbers.has(step.key) || step.send_back.length === 0) return step;
      const earlier = before(step.key);
      return {
        ...step,
        send_back: step.send_back
          .map((rule) => ({ ...rule, to: rule.to.filter((key) => earlier.has(key)) }))
          .filter((rule) => rule.to.length > 0),
      };
    }),
  };
  const problems = validateRoute(route);
  if (problems.length > 0) return { taken: false, reason: 'invalid', problems };

  const ownNumbers = new Map(own.steps.map((s) => [s.key, stepId(s)]));
  const nowNumbers = new Map(route.steps.map((s) => [s.key, stepId(s)]));
  const added = route.steps.filter((s) => !ownNumbers.has(s.key)).map((s) => s.key);
  const removed = own.steps.filter((s) => !nowNumbers.has(s.key)).map((s) => s.key);
  const replaced = route.steps
    .filter((s) => ownNumbers.has(s.key) && ownNumbers.get(s.key) !== stepId(s))
    .map((s) => s.key);

  const rows: Record<StepKey, StepState> = Object.fromEntries(
    Object.entries(current.steps).map(([key, s]) => [
      key,
      { ...s, signers: [...s.signers], approvedBy: [...s.approvedBy] },
    ]),
  );
  for (const step of route.steps) {
    const row = rows[step.key];
    if (!row) rows[step.key] = fresh('locked');
    // A leftover of a number that left the project and is back: it never opened.
    else if (row.status === 'cancelled' && row.iteration === 1) row.status = 'locked';
  }
  for (const key of removed) {
    const row = rows[key];
    if (row?.status === 'locked') row.status = 'cancelled';
  }
  const placed: RunState = { ...current, steps: rows };
  const outcome = advance(route, placed);
  const { retired_steps: _ownOff, ...ownRoute } = own;
  // Compared whatever order the fields are written in: a taken step is the same step rebuilt.
  const shape = (r: RouteDefinition) =>
    JSON.stringify({ steps: r.steps, stages: r.stages, run: r.run }, (_key, value: unknown) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(
            Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)),
          )
        : value,
    );
  return {
    taken: true,
    route,
    fromStage: started + 1,
    same: shape(route) === shape(ownRoute),
    placed,
    state: outcome.state,
    effects: outcome.effects,
    added,
    removed,
    replaced,
  };
}
