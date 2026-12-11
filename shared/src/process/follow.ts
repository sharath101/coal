import {
  directInputs,
  stepId,
  validateRoute,
  type Condition,
  type RouteDefinition,
  type StepDefinition,
  type StepKey,
} from './definition';
import { advance, hasOpened, type Effect, type RunState, type StepState } from './engine';

const fresh = (status: 'locked'): StepState => ({
  iteration: 1,
  status,
  path: null,
  signers: [],
  approvedBy: [],
});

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
