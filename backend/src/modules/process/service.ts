import { createHash } from 'node:crypto';
import {
  RouteDefinition,
  currentStage,
  type Effect,
  type RunState,
  type StepKey,
  type StepState,
} from '@coal/shared';
import { loadRouteFiles, type RouteFile } from '@coal/shared/process-files';
import { and, asc, desc, eq, inArray, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import type { Executor, Tx } from '../../core/db/client';
import { notFound } from '../../core/http/errors';
import { ROLES } from '../org/catalogue';
import {
  decisions,
  milestones,
  processRuns,
  processVersions,
  runRoutes,
  runSteps,
  sendBacks,
} from './tables';

export type RunRow = typeof processRuns.$inferSelect;
export type RunStepRow = typeof runSteps.$inferSelect;
type VersionRow = typeof processVersions.$inferSelect;

/**
 * Loads the route files in shared/ into `process_versions`. Safe to run on every deploy.
 *
 * The files are the route COAL starts with. Once a route has been changed on the route page
 * (docs/route-page.md), the page is where it is kept and its files are not loaded again, so a
 * file can never take the number of a version made on the page or stand in its way.
 */
export async function loadProcessVersions(
  ex: Executor,
  orgId: string,
  files: RouteFile[] = loadRouteFiles({ roles: ROLES.map((r) => r.key) }),
): Promise<void> {
  const rows = await ex
    .select({
      key: processVersions.key,
      version: processVersions.version,
      sha256: processVersions.sha256,
      madeBy: processVersions.madeBy,
    })
    .from(processVersions)
    .where(eq(processVersions.orgId, orgId));
  const keptOnThePage = new Set(rows.filter((r) => r.madeBy !== null).map((r) => r.key));
  for (const { route } of files) {
    if (keptOnThePage.has(route.process)) continue;
    const sha256 = hashOf(route);
    const existing = rows.find((r) => r.key === route.process && r.version === route.version);
    if (existing && existing.sha256 !== sha256) {
      // Runs stay on the version they started with, so a version's content never changes.
      throw new Error(
        `${route.process} v${route.version} is already loaded with different content. ` +
          'Add a new version file instead of editing this one.',
      );
    }
    if (!existing) {
      await ex.insert(processVersions).values({
        orgId,
        key: route.process,
        version: route.version,
        departmentCode: route.department,
        definition: route,
        sha256,
      });
    }
  }
}

export const hashOf = (route: RouteDefinition): string =>
  createHash('sha256').update(JSON.stringify(route)).digest('hex');

const parseVersion = (row: VersionRow) => ({
  id: row.id,
  key: row.key,
  version: row.version,
  route: RouteDefinition.parse(row.definition),
});
export type Version = ReturnType<typeof parseVersion>;

/** The latest version of each process. */
export async function listLatestVersions(ex: Executor, orgId: string): Promise<Version[]> {
  const rows = await ex
    .select()
    .from(processVersions)
    .where(eq(processVersions.orgId, orgId))
    .orderBy(asc(processVersions.key), desc(processVersions.version));
  const seen = new Set<string>();
  return rows.filter((r) => !seen.has(r.key) && seen.add(r.key)).map(parseVersion);
}

export async function latestVersion(ex: Executor, orgId: string, key: string) {
  const [row] = await ex
    .select()
    .from(processVersions)
    .where(and(eq(processVersions.orgId, orgId), eq(processVersions.key, key)))
    .orderBy(desc(processVersions.version))
    .limit(1);
  return row ? parseVersion(row) : null;
}

async function versionById(ex: Executor, id: string) {
  const [row] = await ex.select().from(processVersions).where(eq(processVersions.id, id));
  if (!row) throw notFound('process version');
  return parseVersion(row);
}

/** Several versions at once, keyed by id: a list of runs may be on different versions. */
export async function versionsByIds(ex: Executor, ids: string[]): Promise<Map<string, Version>> {
  if (ids.length === 0) return new Map();
  const rows = await ex
    .select()
    .from(processVersions)
    .where(inArray(processVersions.id, [...new Set(ids)]));
  return new Map(rows.map((r) => [r.id, parseVersion(r)]));
}

/** The columns of a step row that change as the step moves. */
const stepChanges = (s: StepState, now: Date, previous?: StepState) => ({
  status: s.status,
  path: s.path,
  signers: s.signers,
  approvedBy: s.approvedBy,
  // A step is under way from the moment it opens (P138).
  ...(s.status === 'in_progress' && previous?.status !== 'in_progress' && { openedAt: now }),
  ...(s.status === 'in_review' && previous?.status !== 'in_review' && { submittedAt: now }),
  ...(['approved', 'done'].includes(s.status) &&
    !['approved', 'done'].includes(previous?.status ?? '') && { completedAt: now }),
});

const newStepRow = (orgId: string, runId: string, key: StepKey, s: StepState, now: Date) => ({
  orgId,
  runId,
  stepKey: key,
  iteration: s.iteration,
  ...stepChanges(s, now),
});

/** Creates a run on a version of its route, with every step in its starting state. */
export async function createRun(
  tx: Tx,
  orgId: string,
  version: Version,
  state: RunState,
  now: Date = new Date(),
): Promise<{ run: RunRow; stepIds: Map<StepKey, string> }> {
  const [run] = await tx
    .insert(processRuns)
    .values({
      orgId,
      processVersionId: version.id,
      status: state.status,
      stage: currentStage(version.route, state),
      startedAt: now,
    })
    .returning();
  const rows = await tx
    .insert(runSteps)
    .values(
      version.route.steps.map((step) =>
        newStepRow(orgId, (run as RunRow).id, step.key, state.steps[step.key] as StepState, now),
      ),
    )
    .returning({ id: runSteps.id, stepKey: runSteps.stepKey });
  return { run: run as RunRow, stepIds: new Map(rows.map((r) => [r.stepKey, r.id])) };
}

/**
 * The route in use of a version, as a run that starts on it runs it: its steps, without the
 * steps taken off it, which are kept in the version only so that they can be put back.
 */
export function routeInUse(version: Version): RouteDefinition {
  const { retired_steps: _off, ...route } = version.route;
  return route;
}

/**
 * The route each run runs. A run under way keeps its own steps for the stages it has started
 * when the route changes, so its route is its own once it has taken a change (`run_routes`, the
 * newest row); a run that never has runs the route of its version. This is the one place that
 * answers it: `loadRun` and every list of projects ask here, and anything about a project goes by
 * this route, never by its version's (docs/route-page.md#projects-under-way).
 */
export async function routesOfRuns(
  ex: Executor,
  runs: Pick<RunRow, 'id' | 'processVersionId'>[],
): Promise<Map<string, RouteDefinition>> {
  if (runs.length === 0) return new Map();
  const own = await ex
    .selectDistinctOn([runRoutes.runId], {
      runId: runRoutes.runId,
      definition: runRoutes.definition,
    })
    .from(runRoutes)
    .where(
      inArray(
        runRoutes.runId,
        runs.map((r) => r.id),
      ),
    )
    .orderBy(runRoutes.runId, desc(runRoutes.id));
  const ownOf = new Map(own.map((r) => [r.runId, r.definition]));
  const versions = await versionsByIds(
    ex,
    runs.filter((r) => !ownOf.has(r.id)).map((r) => r.processVersionId),
  );
  const routes = new Map<string, RouteDefinition>();
  for (const run of runs) {
    const definition = ownOf.get(run.id);
    const version = versions.get(run.processVersionId);
    if (definition) routes.set(run.id, RouteDefinition.parse(definition));
    else if (version) routes.set(run.id, routeInUse(version));
  }
  return routes;
}

export interface LoadedRun {
  run: RunRow;
  /** The version of the route in use the run last took: on start, or when the route changed. */
  version: Version;
  /** The route as this run runs it (`routesOfRuns`). Everything about a run goes by this one. */
  route: RouteDefinition;
  state: RunState;
  /** The current iteration's row id for each step. */
  stepIds: Map<StepKey, string>;
}

/** Loads a run with its state. `forUpdate` locks the run, so actions on it happen one at a time. */
export async function loadRun(
  ex: Executor,
  orgId: string,
  runId: string,
  options: { forUpdate?: boolean } = {},
): Promise<LoadedRun> {
  const query = ex
    .select()
    .from(processRuns)
    .where(and(eq(processRuns.orgId, orgId), eq(processRuns.id, runId)));
  const [run] = options.forUpdate ? await query.for('update') : await query;
  if (!run) throw notFound('project');
  const version = await versionById(ex, run.processVersionId);

  const [ownRoutes, rows, decisionRows, milestoneRows] = await Promise.all([
    // The run's own route, if it has taken a change while under way (`routesOfRuns`).
    ex
      .select({ definition: runRoutes.definition })
      .from(runRoutes)
      .where(eq(runRoutes.runId, runId))
      .orderBy(desc(runRoutes.id))
      .limit(1),
    ex
      .select()
      .from(runSteps)
      .where(and(eq(runSteps.runId, runId), sql`${runSteps.status} <> 'reset'`)),
    ex
      .select()
      .from(decisions)
      .where(eq(decisions.runId, runId))
      .orderBy(asc(decisions.createdAt), asc(decisions.id)),
    ex
      .select()
      .from(milestones)
      .where(eq(milestones.runId, runId))
      .orderBy(asc(milestones.recordedAt)),
  ]);

  const steps: Record<StepKey, StepState> = {};
  const stepIds = new Map<StepKey, string>();
  for (const row of rows) {
    steps[row.stepKey] = {
      iteration: row.iteration,
      status: row.status,
      path: row.path,
      signers: row.signers,
      approvedBy: row.approvedBy,
    };
    stepIds.set(row.stepKey, row.id);
  }
  const state: RunState = {
    status: run.status,
    steps,
    decisions: decisionRows.map((d) => ({
      step: d.stepKey,
      iteration: d.iteration,
      decision: d.decision,
      value: d.value,
    })),
    milestones: milestoneRows.map((m) => ({ milestone: m.milestone, iteration: m.iteration })),
    // Set by the caller, from the run's open corrective-action tasks.
    openCorrectiveActions: 0,
  };
  const own = ownRoutes[0];
  const route = own ? RouteDefinition.parse(own.definition) : routeInUse(version);
  return { run, version, route, state, stepIds };
}

/** The runs still going (active or on hold) on any version of a route, with the version each is on. */
export async function runningRunsOf(
  ex: Executor,
  orgId: string,
  key: string,
): Promise<{ id: string; processVersionId: string }[]> {
  return ex
    .select({ id: processRuns.id, processVersionId: processRuns.processVersionId })
    .from(processRuns)
    .innerJoin(processVersions, eq(processRuns.processVersionId, processVersions.id))
    .where(
      and(
        eq(processRuns.orgId, orgId),
        eq(processVersions.key, key),
        inArray(processRuns.status, ['active', 'on_hold']),
      ),
    )
    .orderBy(asc(processRuns.startedAt), asc(processRuns.id));
}

/**
 * Moves a run onto the route that `takeRoute` joined for it: the route is kept as the run's own,
 * the run is marked as having taken this version, and it gets a waiting row for each step it
 * gained. No row is removed: a never-opened row whose number left the run is set aside
 * (`cancelled`), and nothing walks it. Nothing opens here; the caller saves what opens next, as
 * for any action.
 */
export async function moveRun(
  tx: Tx,
  orgId: string,
  loaded: LoadedRun,
  version: Version,
  route: RouteDefinition,
  placed: RunState,
  now: Date = new Date(),
): Promise<LoadedRun> {
  const [run] = await tx
    .update(processRuns)
    .set({ processVersionId: version.id, updatedAt: now })
    .where(eq(processRuns.id, loaded.run.id))
    .returning();
  await tx.insert(runRoutes).values({
    orgId,
    runId: loaded.run.id,
    processVersionId: version.id,
    definition: route,
    createdAt: now,
  });
  const stepIds = new Map(loaded.stepIds);
  for (const [key, step] of Object.entries(placed.steps)) {
    const id = loaded.stepIds.get(key);
    if (!id) {
      const [row] = await tx
        .insert(runSteps)
        .values(newStepRow(orgId, loaded.run.id, key, step, now))
        .returning({ id: runSteps.id });
      stepIds.set(key, (row as { id: string }).id);
    } else if (step.status !== loaded.state.steps[key]?.status) {
      await tx
        .update(runSteps)
        .set({ status: step.status, updatedAt: now })
        .where(eq(runSteps.id, id));
    }
  }
  return { run: run as RunRow, version, route, state: placed, stepIds };
}

export interface Attribution {
  userId: string;
  reason?: string | undefined;
  note?: string | undefined;
  evidenceFileId?: string | undefined;
}

/** Records a send-back before the state moves, so the rows it closes can point at it. */
export async function recordSendBack(
  tx: Tx,
  orgId: string,
  loaded: LoadedRun,
  input: {
    fromStep: StepKey;
    toStep: StepKey;
    effects: Effect[];
    attribution: Attribution;
  },
): Promise<string> {
  const reset = input.effects
    .filter((e): e is Extract<Effect, { type: 'step.reset' }> => e.type === 'step.reset')
    .map((e) => loaded.stepIds.get(e.step) as string);
  const [row] = await tx
    .insert(sendBacks)
    .values({
      orgId,
      runId: loaded.run.id,
      fromRunStepId: loaded.stepIds.get(input.fromStep) as string,
      fromStepKey: input.fromStep,
      toStepKey: input.toStep,
      reason: input.attribution.reason ?? '',
      evidenceFileId: input.attribution.evidenceFileId ?? null,
      decidedBy: input.attribution.userId,
      resetRunStepIds: reset,
    })
    .returning({ id: sendBacks.id });
  return (row as { id: string }).id;
}

/**
 * Saves what an action did: the run's status, each step that changed (a send-back closes the
 * old iteration and adds a new one), and the decisions and milestones it recorded.
 * Returns each step's current row id, and the decisions it recorded (which are then signed).
 */
export async function saveOutcome(
  tx: Tx,
  orgId: string,
  loaded: LoadedRun,
  after: RunState,
  effects: Effect[],
  attribution: Attribution,
  sendBackId?: string,
  now: Date = new Date(),
): Promise<{ stepIds: Map<StepKey, string>; decisions: DecisionRow[] }> {
  const { run, route, state: before } = loaded;
  const recorded: DecisionRow[] = [];
  const stepIds = new Map(loaded.stepIds);

  for (const step of route.steps) {
    const was = before.steps[step.key] as StepState;
    const is = after.steps[step.key] as StepState;
    const rowId = loaded.stepIds.get(step.key) as string;
    if (is.iteration > was.iteration) {
      await tx
        .update(runSteps)
        .set({ status: 'reset', resetBySendBackId: sendBackId ?? null, updatedAt: now })
        .where(eq(runSteps.id, rowId));
      const [created] = await tx
        .insert(runSteps)
        .values(newStepRow(orgId, run.id, step.key, is, now))
        .returning({ id: runSteps.id });
      stepIds.set(step.key, (created as { id: string }).id);
    } else if (
      is.status !== was.status ||
      is.path !== was.path ||
      JSON.stringify(is.approvedBy) !== JSON.stringify(was.approvedBy) ||
      JSON.stringify(is.signers) !== JSON.stringify(was.signers)
    ) {
      await tx
        .update(runSteps)
        .set({ ...stepChanges(is, now, was), updatedAt: now })
        .where(eq(runSteps.id, rowId));
    }
  }

  const stage = currentStage(route, after);
  if (after.status !== run.status || stage !== run.stage) {
    await tx
      .update(processRuns)
      .set({
        status: after.status,
        stage,
        // A run that launches with every step already finished goes straight to `closed`.
        ...(['completed', 'closed'].includes(after.status) &&
          !run.completedAt && { completedAt: now }),
        ...(after.status === 'on_hold' && { holdReason: attribution.reason ?? null }),
        ...(after.status === 'dropped' && { dropReason: attribution.reason ?? null }),
        ...(after.status === 'active' && run.status === 'on_hold' && { holdReason: null }),
        updatedAt: now,
      })
      .where(eq(processRuns.id, run.id));
  }

  for (const effect of effects) {
    if (effect.type === 'decision.recorded') {
      recorded.push(
        await recordDecision(tx, orgId, run.id, {
          runStepId: effect.step ? stepIds.get(effect.step) : undefined,
          stepKey: effect.step,
          iteration: effect.iteration,
          decision: effect.decision,
          value: effect.value,
          reason: attribution.reason,
          by: attribution.userId,
        }),
      );
    } else if (effect.type === 'milestone.recorded') {
      await tx.insert(milestones).values({
        orgId,
        runId: run.id,
        milestone: effect.milestone,
        stepKey: effect.step,
        iteration: effect.iteration,
        note: attribution.note ?? null,
        evidenceFileId: attribution.evidenceFileId ?? null,
        recordedBy: attribution.userId,
      });
    }
  }
  return { stepIds, decisions: recorded };
}

export type DecisionRow = typeof decisions.$inferSelect;

/** Hold, resume and drop are decisions of the run, with their reason. */
export async function recordDecision(
  tx: Tx,
  orgId: string,
  runId: string,
  input: {
    runStepId?: string | undefined;
    stepKey?: string | null | undefined;
    iteration?: number | null | undefined;
    decision: string;
    value: string;
    reason?: string | null | undefined;
    by: string;
  },
): Promise<DecisionRow> {
  const [row] = await tx
    .insert(decisions)
    .values({
      orgId,
      runId,
      runStepId: input.runStepId ?? null,
      stepKey: input.stepKey ?? null,
      iteration: input.iteration ?? null,
      decision: input.decision,
      value: input.value,
      reason: input.reason ?? null,
      decidedBy: input.by,
    })
    .returning();
  return row as DecisionRow;
}

export async function findRunStep(ex: Executor, id: string): Promise<RunStepRow | null> {
  const [row] = await ex.select().from(runSteps).where(eq(runSteps.id, id));
  return row ?? null;
}

/**
 * A step that finished by its planned end, as days in Indian time. The one place this is said: the
 * two functions below ask it of steps, and of what points at a step.
 */
const finishedInTime = sql`(${runSteps.completedAt} at time zone 'Asia/Kolkata')::date <= ${runSteps.plannedEnd}`;

/** The steps among these that finished by their planned end, each with the day it finished. */
export async function stepsFinishedInTime(
  ex: Executor,
  runStepIds: string[],
): Promise<Map<string, string>> {
  if (runStepIds.length === 0) return new Map();
  const rows = await ex
    .select({
      id: runSteps.id,
      on: sql<string>`to_char(${runSteps.completedAt} at time zone 'Asia/Kolkata', 'YYYY-MM-DD')`,
    })
    .from(runSteps)
    .where(and(inArray(runSteps.id, runStepIds), finishedInTime));
  return new Map(rows.map((r) => [r.id, r.on]));
}

/** The same, as a condition on a column of another table that holds a step's id. */
export const whereStepFinishedInTime = (runStepId: AnyColumn): SQL =>
  sql`exists (select 1 from ${runSteps} where ${runSteps.id} = ${runStepId} and ${finishedInTime})`;

export async function runsByStatus(ex: Executor, orgId: string, statuses: RunRow['status'][]) {
  const rows = await ex
    .select({ id: processRuns.id })
    .from(processRuns)
    .where(and(eq(processRuns.orgId, orgId), inArray(processRuns.status, statuses)));
  return rows.map((r) => r.id);
}

export async function getRuns(
  ex: Executor,
  orgId: string,
  ids: string[],
): Promise<Map<string, RunRow>> {
  if (ids.length === 0) return new Map();
  const rows = await ex
    .select()
    .from(processRuns)
    .where(and(eq(processRuns.orgId, orgId), inArray(processRuns.id, ids)));
  return new Map(rows.map((r) => [r.id, r]));
}

/** Every iteration of one step, newest last, with the reason a send-back closed it. */
export async function stepHistory(ex: Executor, runId: string, key: StepKey) {
  const rows = await ex
    .select({
      step: runSteps,
      resetReason: sendBacks.reason,
    })
    .from(runSteps)
    .leftJoin(sendBacks, eq(runSteps.resetBySendBackId, sendBacks.id))
    .where(and(eq(runSteps.runId, runId), eq(runSteps.stepKey, key)))
    .orderBy(asc(runSteps.iteration));
  const decisionRows = await ex
    .select()
    .from(decisions)
    .where(and(eq(decisions.runId, runId), eq(decisions.stepKey, key)))
    .orderBy(asc(decisions.createdAt), asc(decisions.id));
  return { iterations: rows, decisions: decisionRows };
}

/** The current iteration of every step of a run, with its dates. */
export async function currentSteps(ex: Executor, runId: string): Promise<RunStepRow[]> {
  return ex
    .select()
    .from(runSteps)
    .where(and(eq(runSteps.runId, runId), sql`${runSteps.status} <> 'reset'`));
}

/** The current steps of several runs at once, for lists. */
export async function currentStepsOfRuns(ex: Executor, runIds: string[]): Promise<RunStepRow[]> {
  if (runIds.length === 0) return [];
  return ex
    .select()
    .from(runSteps)
    .where(and(inArray(runSteps.runId, runIds), sql`${runSteps.status} <> 'reset'`));
}

export interface StepScheduleRow {
  id: string;
  plannedStart: string | null;
  plannedEnd: string | null;
  forecastStart: string;
  forecastEnd: string;
  health: 'ok' | 'at_risk' | 'overdue' | null;
}

export interface RunScheduleRow {
  plannedLaunch?: string | null;
  forecastLaunch: string | null;
  health: 'green' | 'amber' | 'red' | null;
  healthReasons: unknown[];
  scheduledOn: string;
  baselineNo?: number;
}

/** Stores what the schedule module worked out: each step's dates and health, and the run's. */
export async function saveSchedule(
  tx: Tx,
  runId: string,
  steps: StepScheduleRow[],
  run: RunScheduleRow,
): Promise<void> {
  for (const s of steps) {
    await tx
      .update(runSteps)
      .set({
        plannedStart: s.plannedStart,
        plannedEnd: s.plannedEnd,
        forecastStart: s.forecastStart,
        forecastEnd: s.forecastEnd,
        health: s.health,
      })
      .where(eq(runSteps.id, s.id));
  }
  await tx
    .update(processRuns)
    .set({
      ...(run.plannedLaunch !== undefined && { plannedLaunch: run.plannedLaunch }),
      ...(run.baselineNo !== undefined && { baselineNo: run.baselineNo }),
      forecastLaunch: run.forecastLaunch,
      health: run.health,
      healthReasons: run.healthReasons,
      scheduledOn: run.scheduledOn,
    })
    .where(eq(processRuns.id, runId));
}
