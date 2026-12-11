import {
  buildRoute,
  editsOf,
  takeOff,
  withStep,
  type RouteDefinition,
  type StepEdit,
} from '@coal/shared';
import { loadRoute } from '@coal/shared/process-files';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { backfillRunRoutes } from '../src/modules/process/backfill';
import { hashOf } from '../src/modules/process/service';
import { processRuns, processVersions, runRoutes, runSteps } from '../src/modules/process/tables';
import { projects } from '../src/modules/rnd/tables';
import { createTestApp, type TestApp } from './helpers';
import { createWorld, type World } from './world';

/**
 * Runs that followed a route change under the rule before the next-stage rule (P160, then P166),
 * as the database held them: on a version, with a step taken off that they had started described
 * only by the version, and a step added behind them marked "not needed". The one-off backfill
 * stores the route each runs, so nothing they are doing changes.
 */
let t: TestApp;
let w: World;
const p = { design: '', trials: '', fresh: '' };
const run: Record<string, string> = {};
let v5: RouteDefinition;

const stepsOf = async (id: string) =>
  Object.fromEntries((await w.route(id)).steps.map((s: any) => [s.key, s]));

const riskReview: StepEdit = {
  id: 's-risk-review',
  key: '17a',
  name: 'Risk review',
  stage: 4,
  doers: ['rd_lead'],
  signer: 'rd_head',
  allMustSign: false,
  checkpoint: false,
  days: 3,
  startsAfter: ['17'],
  sendBack: [],
};

beforeAll(async () => {
  t = await createTestApp();
  w = await createWorld(t);
  const { db } = t.deps;
  const orgId = t.deps.config.orgId;
  p.design = await w.go('In design');
  await w.advance(p.design, '5');
  p.trials = await w.go('In trials');
  await w.advance(p.trials, '18');
  p.fresh = await w.go('Just started');
  for (const [name, id] of Object.entries(p)) {
    const [row] = await db.select().from(projects).where(eq(projects.id, id));
    run[name] = row!.processRunId;
  }

  // Version 5, as the route page stored it before P166: step 9 taken off, 17a between 17 and 18.
  const v4 = loadRoute('rnd-route', 4);
  let edits = withStep(editsOf(v4), riskReview);
  edits = {
    ...edits,
    steps: edits.steps.map((s) => (s.key === '18' ? { ...s, startsAfter: ['17a'] } : s)),
  };
  v5 = buildRoute(v4, takeOff(v4, edits, '9'), { version: 5 });
  const [version] = await db
    .insert(processVersions)
    .values({
      orgId,
      key: 'rnd-route',
      version: 5,
      departmentCode: v5.department,
      definition: v5,
      sha256: hashOf(v5),
    })
    .returning({ id: processVersions.id });

  // The three runs as the old rule left them when they followed version 5.
  const row = (name: string, status: 'locked' | 'cancelled') => ({
    orgId,
    runId: run[name]!,
    stepKey: '17a',
    iteration: 1,
    status,
    signers: [],
    approvedBy: [],
  });
  for (const id of Object.values(run)) {
    await db
      .update(processRuns)
      .set({ processVersionId: version!.id })
      .where(eq(processRuns.id, id));
  }
  // In design: step 9 was open, so it stayed; 17a was ahead, so it got a waiting row.
  await db.insert(runSteps).values(row('design', 'locked'));
  // In trials: past where 17a was added, so 17a was marked "not needed".
  await db.insert(runSteps).values(row('trials', 'cancelled'));
  // Just started: 17a ahead, and step 9, never reached, was set aside.
  await db.insert(runSteps).values(row('fresh', 'locked'));
  await db
    .update(runSteps)
    .set({ status: 'cancelled' })
    .where(and(eq(runSteps.runId, run.fresh!), eq(runSteps.stepKey, '9')));
}, 240_000);
afterAll(async () => {
  await t?.close();
});

describe('runs from before the next-stage rule', () => {
  it('have their route stored once, as they ran it', async () => {
    const { db } = t.deps;
    const orgId = t.deps.config.orgId;
    // Without it, the open step that only the version's taken-off list describes is not shown.
    expect(Object.keys(await stepsOf(p.design))).not.toContain('9');

    expect(await db.transaction((tx) => backfillRunRoutes(tx, orgId))).toBe(2);
    // The run that had started nothing the change touched simply runs version 5.
    const stored = await db.select({ runId: runRoutes.runId }).from(runRoutes);
    expect(stored.map((r) => r.runId).sort()).toEqual([run.design, run.trials].sort());
    // Run again, it does nothing.
    expect(await db.transaction((tx) => backfillRunRoutes(tx, orgId))).toBe(0);
  });

  it('keep a step taken off that they had started, as an ordinary step', async () => {
    const steps = await stepsOf(p.design);
    expect(steps['9']).toMatchObject({ status: 'in_progress', name: 'Outsourcing' });
    expect(steps['17a'].status).toBe('locked');
    await w.finish(p.design, '9');
    expect((await stepsOf(p.design))['9'].status).toBe('approved');
  });

  it('do not have a step they were told they did not need, and carry on', async () => {
    const steps = await stepsOf(p.trials);
    expect(Object.keys(steps)).not.toContain('17a');
    expect(steps['9'].status).toBe('approved');
    expect(steps['18'].status).toBe('approved');
    expect(steps['19'].status).toBe('in_progress');
    await w.finish(p.trials, '19');
    expect((await stepsOf(p.trials))['20'].status).toBe('in_progress');
  });

  it('run the version as it is where they had started nothing it touched', async () => {
    const steps = await stepsOf(p.fresh);
    expect(Object.keys(steps)).not.toContain('9');
    expect(steps['17a'].status).toBe('locked');
    await w.advance(p.fresh, '5');
    const later = await stepsOf(p.fresh);
    expect(later['6'].status).toBe('in_progress');
    expect(Object.keys(later)).not.toContain('9');
  });
});
