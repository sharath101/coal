import {
  FINISHED_STATUSES,
  OPEN_STATUSES,
  conditionSteps,
  directInputs,
  validateRoute,
  type Condition,
  type RouteDefinition,
  type StepDefinition,
  type StepKey,
} from '@coal/shared';
import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import type { Executor } from '../../core/db/client';
import { versionsByIds, type RunStepRow } from './service';
import { processRuns, runRoutes, runSteps } from './tables';

/**
 * One-off, for runs that followed a route change before the next-stage rule (P166). Under the
 * rule before it (P160), a run stayed on a version and its own route was worked out each time it
 * was read: the version's steps, plus a step taken off that the run had started (described only
 * by the version's `retired_steps`), minus a step added behind it, which was marked "not needed"
 * (`cancelled`, never opened). Since P166 a run's own route is stored (`run_routes`). This stores,
 * once, the route each such run runs today, so that nothing it is doing changes.
 *
 * Safe to run on every deploy: a run with a stored route, or whose route is simply its
 * version's, is left alone. It can go once no database holds a run from before P166.
 */
export async function backfillRunRoutes(ex: Executor, orgId: string): Promise<number> {
  const stored = ex.select({ runId: runRoutes.runId }).from(runRoutes);
  const runs = await ex
    .select({ id: processRuns.id, processVersionId: processRuns.processVersionId })
    .from(processRuns)
    .where(and(eq(processRuns.orgId, orgId), notInArray(processRuns.id, stored)));
  if (runs.length === 0) return 0;
  const versions = await versionsByIds(
    ex,
    runs.map((r) => r.processVersionId),
  );
  const rows = await ex
    .select()
    .from(runSteps)
    .where(
      and(
        inArray(
          runSteps.runId,
          runs.map((r) => r.id),
        ),
        sql`${runSteps.status} <> 'reset'`,
      ),
    );
  let done = 0;
  for (const run of runs) {
    const version = versions.get(run.processVersionId);
    if (!version) continue;
    const route = routeBeforeNextStageRule(
      version.route,
      rows.filter((r) => r.runId === run.id),
    );
    if (!route) continue;
    await ex.insert(runRoutes).values({
      orgId,
      runId: run.id,
      processVersionId: version.id,
      definition: route,
    });
    done += 1;
  }
  return done;
}

type Row = Pick<RunStepRow, 'stepKey' | 'status' | 'iteration' | 'openedAt'>;

/**
 * The route a run ran under the rule before P166, or null where it is simply its version's.
 * A step taken off that the run had started is an ordinary step of it; a step it was told it did
 * not have to do is not in it, and what waited for that step waits for what it waited for.
 */
export function routeBeforeNextStageRule(
  versionRoute: RouteDefinition,
  rows: Row[],
): RouteDefinition | null {
  const rowOf = new Map(rows.map((r) => [r.stepKey, r]));
  const started = (r: Row | undefined) =>
    !!r &&
    ([...OPEN_STATUSES, ...FINISHED_STATUSES].includes(r.status) ||
      r.iteration > 1 ||
      // Work that was stopped when the project was dropped had opened.
      (r.status === 'cancelled' && r.openedAt !== null));
  const notNeeded = (r: Row | undefined) =>
    !!r && r.status === 'cancelled' && r.openedAt === null && r.iteration === 1;

  const kept = (versionRoute.retired_steps ?? []).filter((s) => started(rowOf.get(s.key)));
  const dropped = versionRoute.steps.filter((s) => notNeeded(rowOf.get(s.key)));
  if (kept.length === 0 && dropped.length === 0) return null;

  const base = { ...versionRoute };
  delete base.retired_steps;
  const gone = new Set(dropped.map((s) => s.key));
  const steps = [...versionRoute.steps.filter((s) => !gone.has(s.key)), ...kept].sort(
    (a, b) => a.stage - b.stage,
  );
  const here = new Set(steps.map((s) => s.key));
  const every = new Map(
    [...versionRoute.steps, ...(versionRoute.retired_steps ?? [])].map((s) => [s.key, s]),
  );
  const stepOfCondition = (c: Condition): StepKey | null =>
    'step_approved' in c ? c.step_approved : 'step_done' in c ? c.step_done : null;
  /** A condition as the run can meet it: one on a step it lacks becomes what that step waited for. */
  const resolve = (c: Condition, seen: Set<StepKey> = new Set()): Condition[] => {
    const key = stepOfCondition(c);
    if (key === null) return conditionSteps(base, c).every((k) => here.has(k)) ? [c] : [];
    if (here.has(key)) return [c];
    if (seen.has(key)) return [];
    return (every.get(key)?.starts_when ?? []).flatMap((x) => resolve(x, new Set([...seen, key])));
  };
  const distinct = (conditions: Condition[]): Condition[] => {
    const seen = new Set<string>();
    return conditions.filter((c) => {
      const text = JSON.stringify(c);
      return !seen.has(text) && !!seen.add(text);
    });
  };
  const standing = (conditions: Condition[]) =>
    conditions.filter((c) => conditionSteps(base, c).every((k) => here.has(k)));

  const joined = steps.map((step): StepDefinition => {
    const { path, ...rest } = step;
    return {
      ...rest,
      starts_when: distinct(step.starts_when.flatMap((c) => resolve(c))),
      submit_requires: standing(step.submit_requires),
      approve_requires: standing(step.approve_requires),
      ...(path && here.has(path.decided_at.step) && { path }),
    };
  });
  const provisional: RouteDefinition = { ...base, steps: joined };
  const waits = new Map(joined.map((s) => [s.key, directInputs(provisional, s)]));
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
    ...provisional,
    run: {
      ...base.run,
      drop: base.run.drop.map((rule) =>
        rule.while_open
          ? { ...rule, while_open: rule.while_open.filter((k) => here.has(k)) }
          : rule,
      ),
    },
    steps: joined.map((step) => {
      const earlier = before(step.key);
      return {
        ...step,
        send_back: step.send_back
          .map((rule) => ({ ...rule, to: rule.to.filter((k) => earlier.has(k)) }))
          .filter((rule) => rule.to.length > 0),
      };
    }),
  };
  const problems = validateRoute(route);
  if (problems.length > 0) {
    console.error('a run from before P166 keeps the route of its version', problems);
    return null;
  }
  return route;
}
