import { editsOf, takeOff, withStep, type RouteEdits, type StepEdit } from '@coal/shared';
import { asc, desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditEvents } from '../src/modules/audit/tables';
import { OutboxDispatcher } from '../src/modules/events/dispatcher';
import { SUBSCRIPTIONS } from '../src/modules/events/subscriptions';
import { processVersions, runRoutes } from '../src/modules/process/tables';
import { createUser } from '../src/modules/users/service';
import { createTestApp, sessionCookie, type TestApp } from './helpers';
import { createWorld, type World } from './world';

/**
 * Projects under way when the route changes (docs/route-page.md#projects-under-way): a change
 * reaches a project only in the stages it has not started, and nothing in progress changes.
 */
let t: TestApp;
let w: World;
let admin: string;
/** One project for each place a project can be when the route changes under it. */
const p = { fresh: '', atThree: '', design: '', trials: '', held: '', dropped: '' };
const code: Record<string, string> = {};

const URL = '/processes/rnd-route';
const asAdmin = async (method: 'GET' | 'POST', url: string, payload?: unknown) => {
  const res = await t.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: { cookie: admin },
    ...(payload !== undefined && { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.json() };
};
const setup = async () => (await asAdmin('GET', `${URL}/setup`)).body;
const put = async (edits: RouteEdits, preview = false) =>
  asAdmin('POST', `${URL}/versions${preview ? '?preview=true' : ''}`, {
    basedOn: (await setup()).version,
    edits,
  });
const change = (e: RouteEdits, key: string, patch: Partial<StepEdit>): RouteEdits => ({
  ...e,
  steps: e.steps.map((s) => (s.key === key ? { ...s, ...patch } : s)),
});
const stepsOf = async (id: string) =>
  Object.fromEntries((await w.route(id)).steps.map((s: any) => [s.key, s]));
const versions = async () =>
  (
    await t.deps.db
      .select({ version: processVersions.version })
      .from(processVersions)
      .where(eq(processVersions.key, 'rnd-route'))
      .orderBy(asc(processVersions.version))
  ).map((v) => v.version);
const activity = async (id: string) =>
  (await w.ok(w.call('GET', `/projects/${id}/activity?limit=100`, 'vp'))).items as any[];
const taken = async (id: string) =>
  (await activity(id)).filter((a) => a.type === 'project.route_changed');

/** A made-up step, added between 17 and 18, in stage 4. */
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
  await t.deps.db.transaction((tx) =>
    createUser(
      tx,
      t.deps.config.orgId,
      { name: 'Admin', positionKey: 'admin' },
      { reserved: true },
    ),
  );
  admin = sessionCookie(
    await t.app.inject({ method: 'POST', url: '/api/v1/auth/sign-in', payload: { name: 'Admin' } }),
  );

  // Stage 1: steps 1, 2 and 2a are open, and the VP set a target on step 9, in stage 2.
  p.fresh = await w.go('Just started');
  await w.ok(
    w.call('POST', `/projects/${p.fresh}/milestones`, 'vp', {
      stepKey: '9',
      targetDate: '2027-06-30',
    }),
  );
  // Stage 1: step 3 is open. The change below makes the Head sign step 3.
  p.atThree = await w.go('Step 3 open');
  await w.advance(p.atThree, '2');
  // Stage 2: the Action plan is signed, and steps 6 to 9 are open.
  p.design = await w.go('In design');
  await w.advance(p.design, '5');
  // Stage 5: the prototype is approved, and step 19 is open.
  p.trials = await w.go('In trials');
  await w.advance(p.trials, '18');
  p.held = await w.go('On hold');
  await w.advance(p.held, '5');
  await w.ok(w.call('POST', `/projects/${p.held}/hold`, 'vp', { reason: 'Waiting for budget' }));
  p.dropped = await w.go('Dropped');
  await w.ok(w.call('POST', `/projects/${p.dropped}/drop`, 'vp', { reason: 'No market' }));
  for (const [name, id] of Object.entries(p)) {
    code[name] = (await w.ok(w.call('GET', `/projects/${id}`, 'vp'))).code;
  }
}, 240_000);
afterAll(async () => {
  await t?.close();
});

/**
 * The change: the Head signs step 3 (stage 1), step 9 is taken off (stage 2), and step 17a is
 * added between 17 and 18 (stage 4).
 */
const theChange = async () => {
  const base = (await setup()).route;
  let edits = withStep(editsOf(base), riskReview);
  edits = change(edits, '18', { startsAfter: ['17a'] });
  edits = change(edits, '3', { signer: 'rd_head' });
  return takeOff(base, edits, '9');
};

describe('before a change is put into use', () => {
  it('says how many projects under way it would reach, and changes nothing', async () => {
    const before = await stepsOf(p.design);
    const res = await put(await theChange(), true);
    expect(res.status).toBe(201);
    // Four have a stage ahead of them that the change touches. The one in trials has started
    // every stage it touches. The dropped one is over.
    expect(res.body.reach).toEqual({ next: 4, notReached: 1 });
    // Numbers only: nothing in the answer names a project.
    expect(JSON.stringify(res.body)).not.toMatch(/SPN-|In design|In trials/);
    expect(res.body.version).toBe(4);
    expect(await versions()).toEqual([2, 3, 4]);
    expect(await stepsOf(p.design)).toEqual(before);
    // A change that breaks a rule is refused in a preview too.
    const broken = change(await theChange(), '7', { startsAfter: ['5', '10'] });
    expect((await put(broken, true)).status).toBe(400);
  });
});

describe('when a change is put into use', () => {
  it('tells the admin how many projects it reaches, and still shows none of them', async () => {
    const res = await put(await theChange());
    expect(res.status).toBe(201);
    expect(res.body.version).toBe(5);
    expect(res.body.reach).toEqual({ next: 4, notReached: 1 });
    expect(JSON.stringify(res.body)).not.toMatch(/SPN-|In design|In trials/);
    expect((await asAdmin('GET', '/projects')).status).toBe(403);
    expect((await asAdmin('GET', `/projects/${p.design}/route`)).status).toBe(403);
  });

  it('changes nothing in a stage the project has started', async () => {
    // Stage 2 has started: step 9, taken off the route, is this project's step as before.
    const design = await stepsOf(p.design);
    expect(design['9']).toMatchObject({ status: 'in_progress', name: 'Outsourcing' });
    expect(design['9'].tasks.length).toBeGreaterThan(0);
    expect(design['9'].documents.map((d: any) => d.code)).toContain('ORD');
    // Stage 1 has started: step 3 is signed by the VP in this project, as it was.
    expect(design['3']).toMatchObject({ status: 'approved', signer: { key: 'vp' } });
    // It can be finished like any step, and its documents are still the project's.
    await w.finish(p.design, '9');
    expect((await stepsOf(p.design))['9'].status).toBe('approved');
    const made = await w.ok(w.call('GET', `/projects/${p.design}/documents?step=9`, 'vp'));
    expect(made.items.length).toBeGreaterThan(0);
  });

  it('does not change a step that is open, nor one still waiting in a started stage', async () => {
    // Step 3 is open in stage 1, and the change gives it another signer: not in this project.
    const steps = await stepsOf(p.atThree);
    expect(steps['3']).toMatchObject({ status: 'in_progress', signer: { key: 'vp' } });
    await w.finish(p.atThree, '3');
    const after = await stepsOf(p.atThree);
    expect(after['3'].approvedBy.map((u: any) => u.name)).toEqual(['Vera Example']);
    // Step 4 was waiting in stage 1 and opens as the project's own step 4.
    expect(after['4'].status).toBe('in_progress');
  });

  it('gives the project the route in use for the stages it has not started', async () => {
    // In stage 2, stage 4 is still ahead: the new step is there, and step 18 waits for it.
    const design = await stepsOf(p.design);
    expect(design['17a']).toMatchObject({ status: 'locked', name: 'Risk review' });
    expect(design['18'].waitsFor).toEqual([{ step_approved: '17a' }]);
    // In stage 1, stage 2 is still ahead: step 9 is not in it any more.
    const fresh = await stepsOf(p.fresh);
    expect(Object.keys(fresh)).not.toContain('9');
    expect(fresh['17a']).toMatchObject({ status: 'locked' });
    await w.advance(p.fresh, '5');
    const later = await stepsOf(p.fresh);
    expect(['6', '7', '8'].map((k) => later[k].status)).toEqual([
      'in_progress',
      'in_progress',
      'in_progress',
    ]);
    expect(Object.keys(later)).not.toContain('9');
    // Its own stage 1 was not touched: the VP signed step 3.
    expect(later['3'].signer.key).toBe('vp');
  });

  it("takes off the VP's target on a step that left the project", async () => {
    const project = await w.ok(w.call('GET', `/projects/${p.fresh}`, 'vp'));
    expect(project.milestones.map((m: any) => m.stepKey)).not.toContain('9');
    const [entry] = await t.deps.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, 'project_milestone.removed'))
      .orderBy(desc(auditEvents.seq))
      .limit(1);
    expect(entry).toMatchObject({
      before: { stepKey: '9', targetDate: '2027-06-30' },
      reason: 'The route changed, and this project no longer has the step the target was set on.',
    });
  });

  it('does not reach a project that has started every stage it touches', async () => {
    const steps = await stepsOf(p.trials);
    expect(Object.keys(steps)).not.toContain('17a');
    expect(steps['18']).toMatchObject({ status: 'approved' });
    expect(steps['9']).toMatchObject({ status: 'approved' });
    expect(steps['19'].status).toBe('in_progress');
    // Nothing about it changed, so nothing is said on it.
    expect(await taken(p.trials)).toEqual([]);
    await w.finish(p.trials, '19');
    expect((await stepsOf(p.trials))['20'].status).toBe('in_progress');
  });

  it('reaches a project on hold the same way, and not one that has ended', async () => {
    const held = await stepsOf(p.held);
    expect(held['17a']).toMatchObject({ status: 'locked' });
    expect(held['9']).toMatchObject({ status: 'in_progress' });
    await w.ok(w.call('POST', `/projects/${p.held}/resume`, 'vp', { reason: 'Budget approved' }));
    expect((await w.ok(w.call('GET', `/projects/${p.held}`, 'vp'))).status).toBe('active');
    const dropped = await stepsOf(p.dropped);
    expect(Object.keys(dropped)).toContain('9');
    expect(Object.keys(dropped)).not.toContain('17a');
    expect(await taken(p.dropped)).toEqual([]);
  });

  it('keeps the route each project ran before, and records the move as COAL', async () => {
    const [moved] = await taken(p.design);
    expect(moved).toMatchObject({ actor: { type: 'system' }, payload: { stage: 3 } });
    expect((await taken(p.fresh))[0].payload).toEqual({ stage: 2 });
    const [entry] = await t.deps.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, 'project.route_changed'))
      .orderBy(desc(auditEvents.seq))
      .limit(1);
    expect(entry).toMatchObject({ recordType: 'project', before: { version: 4 } });
    expect((entry!.after as any).version).toBe(5);
    // Each project that was moved has its own route on record, and it is never changed.
    const rows = await t.deps.db.select({ runId: runRoutes.runId }).from(runRoutes);
    expect(rows).toHaveLength(5);
    await expect(t.deps.db.delete(runRoutes)).rejects.toThrow();
  });

  it('tells the people who keep the Documents page which projects it reaches', async () => {
    await new OutboxDispatcher(t.deps.db, SUBSCRIPTIONS).drain();
    const { items } = await w.ok(w.call('GET', '/notifications?limit=100', 'head'));
    const told = items.find((n: any) => n.title === 'R&D route was changed');
    expect(told.body).toContain(
      `Under way, and taking it from their next stage: ${[code.fresh, code.atThree, code.design, code.held].join(', ')}.`,
    );
    expect(told.body).not.toContain(code.trials);
    expect(told.body).not.toContain(code.dropped);
  });

  it('is the whole route of a project started from now on', async () => {
    const id = await w.go('Started after the change');
    const steps = await stepsOf(id);
    expect(Object.keys(steps)).not.toContain('9');
    expect(steps['17a']).toMatchObject({ status: 'locked' });
    expect(steps['3'].signer.key).toBe('rd_head');
  });
});

describe('a later change', () => {
  it('still leaves alone the stages a project has started since', async () => {
    // Step 7 gets one doer. The projects in design have started stage 2, so it is not for them.
    const base = (await setup()).route;
    const res = await put(change(editsOf(base), '7', { doers: ['design_engineer'] }));
    expect(res.status).toBe(201);
    const design = await stepsOf(p.design);
    expect(design['7'].doers.map((d: any) => d.key)).toEqual(['design_engineer', 'aems']);
    expect(design['7'].status).toBe('in_progress');
    // A project still in stage 1 has it.
    const atThree = await stepsOf(p.atThree);
    expect(atThree['7'].doers.map((d: any) => d.key)).toEqual(['design_engineer']);
  });

  it('opens a new step of the next stage at once when its turn has already come', async () => {
    // A step in stage 3 that starts after the Action plan, which this project has signed.
    const base = (await setup()).route;
    const supplierAudit: StepEdit = {
      ...riskReview,
      id: 's-supplier-audit',
      key: '9b',
      name: 'Supplier audit',
      stage: 3,
      doers: ['rd_ops'],
      startsAfter: ['5'],
    };
    const res = await put(withStep(editsOf(base), supplierAudit));
    expect(res.status).toBe(201);
    const step = (await stepsOf(p.design))['9b'];
    expect(step).toMatchObject({ status: 'in_progress' });
    expect(step.tasks).toHaveLength(1);
    expect(step.tasks[0]).toMatchObject({ kind: 'work', assignee: { name: 'Om Example' } });
    // The R&D Ops person hears of it like any other task.
    await new OutboxDispatcher(t.deps.db, SUBSCRIPTIONS).drain();
    const { items } = await w.ok(w.call('GET', '/notifications?limit=100', 'ops'));
    expect(items.some((n: any) => n.stepKey === '9b')).toBe(true);
    await w.finish(p.design, '9b');
    expect((await stepsOf(p.design))['9b'].status).toBe('approved');
    // The project in trials has started stage 3: the new step is not in it.
    expect(Object.keys(await stepsOf(p.trials))).not.toContain('9b');
  });
});
