import { editsOf, takeOff, withStep, type RouteEdits, type StepEdit } from '@coal/shared';
import { asc, desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditEvents } from '../src/modules/audit/tables';
import { OutboxDispatcher } from '../src/modules/events/dispatcher';
import { SUBSCRIPTIONS } from '../src/modules/events/subscriptions';
import { processVersions } from '../src/modules/process/tables';
import { createUser } from '../src/modules/users/service';
import { createTestApp, sessionCookie, type TestApp } from './helpers';
import { createWorld, type World } from './world';

/** Projects under way following a change to the route (docs/route-page.md#projects-under-way). */
let t: TestApp;
let w: World;
let admin: string;
/** One project for each place a project can be when the route changes under it. */
const p = { fresh: '', waiting: '', ahead: '', past: '', held: '', dropped: '' };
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

/** A made-up step, added between 17 and 18. */
const riskReview: StepEdit = {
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

  // Just started: steps 1, 2 and 2a are open, and the VP set a target on step 9.
  p.fresh = await w.go('Just started');
  await w.ok(
    w.call('POST', `/projects/${p.fresh}/milestones`, 'vp', {
      stepKey: '9',
      targetDate: '2027-06-30',
    }),
  );
  // Step 3 is open: the change below makes the Head sign it.
  p.waiting = await w.go('Step 3 open');
  await w.advance(p.waiting, '2');
  // The Action plan is signed: steps 6 to 9 are open.
  p.ahead = await w.go('In design');
  await w.advance(p.ahead, '5');
  // The prototype is approved: step 19 is open.
  p.past = await w.go('In trials');
  await w.advance(p.past, '18');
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

/** The change: step 17a between 17 and 18, the Head signs step 3, step 9 is taken off. */
const theChange = async () => {
  const base = (await setup()).route;
  let edits = withStep(editsOf(base), riskReview);
  edits = change(edits, '18', { startsAfter: ['17a'] });
  edits = change(edits, '3', { signer: 'rd_head' });
  return takeOff(base, edits, '9');
};

describe('before a change is put into use', () => {
  it('says how many projects under way it would reach, and changes nothing', async () => {
    const before = await stepsOf(p.ahead);
    const res = await put(await theChange(), true);
    expect(res.status).toBe(201);
    // Four follow at once. One has step 3 open, which the change touches. The dropped one is over.
    expect(res.body.reach).toEqual({ now: 4, later: 1 });
    // Numbers only: nothing in the answer names a project.
    expect(JSON.stringify(res.body)).not.toMatch(/SPN-|In design|In trials/);
    expect(res.body.version).toBe(4);
    expect(await versions()).toEqual([2, 3, 4]);
    expect(await stepsOf(p.ahead)).toEqual(before);
    // A change that breaks a rule is refused in a preview too.
    const broken = change(await theChange(), '7', { startsAfter: ['5', '10'] });
    expect((await put(broken, true)).status).toBe(400);
  });
});

describe('when a change is put into use', () => {
  it('tells the admin how many projects follow, and still shows none of them', async () => {
    const res = await put(await theChange());
    expect(res.status).toBe(201);
    expect(res.body.version).toBe(5);
    expect(res.body.reach).toEqual({ now: 4, later: 1 });
    expect(JSON.stringify(res.body)).not.toMatch(/SPN-|In design|In trials/);
    expect((await asAdmin('GET', '/projects')).status).toBe(403);
    expect((await asAdmin('GET', `/projects/${p.ahead}/route`)).status).toBe(403);
  });

  it('gives a project ahead of it the new step, and keeps the taken-off step it had started', async () => {
    const steps = await stepsOf(p.ahead);
    expect(steps['17a']).toMatchObject({ status: 'locked', notNeeded: false, takenOff: false });
    expect(steps['18'].waitsFor).toEqual([{ step_approved: '17a' }]);
    // Step 9 was open when it was taken off: it stays in this project, and can be finished.
    expect(steps['9']).toMatchObject({ status: 'in_progress', takenOff: true });
    expect(steps['9'].tasks.length).toBeGreaterThan(0);
    await w.finish(p.ahead, '9');
    expect((await stepsOf(p.ahead))['9']).toMatchObject({ status: 'approved', takenOff: true });
    // Its documents are still the project's.
    const made = await w.ok(w.call('GET', `/projects/${p.ahead}/documents?step=9`, 'vp'));
    expect(made.items.length).toBeGreaterThan(0);
  });

  it('leaves a taken-off step out of a project that had not reached it', async () => {
    const steps = await stepsOf(p.fresh);
    expect(Object.keys(steps)).not.toContain('9');
    expect(steps['17a']).toMatchObject({ status: 'locked' });
    // The VP's target on step 9 could never be reached: it is taken off, and recorded.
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
      reason: 'The route changed, and this project no longer has to do the step.',
    });
    // When the Action plan is signed, steps 6, 7 and 8 open, and no step 9.
    await w.advance(p.fresh, '5');
    const after = await stepsOf(p.fresh);
    expect(['6', '7', '8'].map((k) => after[k].status)).toEqual([
      'in_progress',
      'in_progress',
      'in_progress',
    ]);
    expect(Object.keys(after)).not.toContain('9');
  });

  it('does not ask a project that is past the new step to do it', async () => {
    const steps = await stepsOf(p.past);
    expect(steps['17a']).toMatchObject({ status: 'cancelled', notNeeded: true, tasks: [] });
    expect(steps['18'].status).toBe('approved');
    expect(steps['19'].status).toBe('in_progress');
    // It had finished step 9, which stays as it was.
    expect(steps['9']).toMatchObject({ status: 'approved', takenOff: true });
    // The project carries on.
    await w.finish(p.past, '19');
    expect((await stepsOf(p.past))['20'].status).toBe('in_progress');
    const project = await w.ok(w.call('GET', `/projects/${p.past}`, 'vp'));
    expect(project.status).toBe('active');
  });

  it('moves a project on hold, which opens what is ready when it is resumed', async () => {
    const steps = await stepsOf(p.held);
    expect(steps['17a']).toMatchObject({ status: 'locked' });
    expect(steps['9']).toMatchObject({ status: 'in_progress', takenOff: true });
    await w.ok(w.call('POST', `/projects/${p.held}/resume`, 'vp', { reason: 'Budget approved' }));
    expect((await w.ok(w.call('GET', `/projects/${p.held}`, 'vp'))).status).toBe('active');
  });

  it('leaves a project that has ended as it was', async () => {
    const steps = await stepsOf(p.dropped);
    expect(Object.keys(steps)).toContain('9');
    expect(Object.keys(steps)).not.toContain('17a');
  });

  it('records the move on each project, as COAL', async () => {
    const [moved] = (await activity(p.ahead)).filter((a) => a.type === 'project.route_changed');
    expect(moved).toMatchObject({
      actor: { type: 'system' },
      payload: { added: '17a', notNeeded: '' },
    });
    const [past] = (await activity(p.past)).filter((a) => a.type === 'project.route_changed');
    expect(past.payload).toEqual({ added: '', notNeeded: '17a' });
    const [fresh] = (await activity(p.fresh)).filter((a) => a.type === 'project.route_changed');
    expect(fresh.payload).toEqual({ added: '17a', notNeeded: '9' });
    const [entry] = await t.deps.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, 'project.route_changed'))
      .orderBy(desc(auditEvents.seq))
      .limit(1);
    expect(entry).toMatchObject({ recordType: 'project', before: { version: 4 } });
    expect((entry!.after as any).version).toBe(5);
    expect(await activity(p.dropped)).not.toContainEqual(
      expect.objectContaining({ type: 'project.route_changed' }),
    );
  });

  it('tells the people who keep the Documents page which projects it reached', async () => {
    await new OutboxDispatcher(t.deps.db, SUBSCRIPTIONS).drain();
    const { items } = await w.ok(w.call('GET', '/notifications?limit=100', 'head'));
    const told = items.find((n: any) => n.title === 'R&D route was changed');
    expect(told.body).toContain(
      `Under way and following it now: ${[code.fresh, code.ahead, code.past, code.held].join(', ')}.`,
    );
    expect(told.body).toContain(
      `Following it once the step they are working on is finished: ${code.waiting}.`,
    );
    expect(told.body).not.toContain(code.dropped);
  });
});

describe('a project with a changed step open', () => {
  it('stays on its route while the step is open', async () => {
    const steps = await stepsOf(p.waiting);
    expect(steps['3']).toMatchObject({ status: 'in_progress', signer: { key: 'vp' } });
    expect(Object.keys(steps)).toContain('9');
    expect(Object.keys(steps)).not.toContain('17a');
  });

  it('says in the preview of the sign-off what following the route will open', async () => {
    await w.attach(p.waiting, '3');
    await w.ok(w.call('POST', `/projects/${p.waiting}/steps/3/submit`, 'head'));
    const preview = await w.ok(
      w.call('POST', `/projects/${p.waiting}/steps/3/approve?preview=true`, 'vp'),
    );
    expect(preview.saved).toBe(false);
    expect(preview.preview.steps.map((s: any) => `${s.key}:${s.change}`)).toEqual([
      '3:approved',
      '4:ready',
    ]);
    // Nothing moved: it was only a preview.
    expect(Object.keys(await stepsOf(p.waiting))).not.toContain('17a');
  });

  it('follows by itself when the step is signed off, as the route it had asked', async () => {
    // The VP signs step 3, as the route this project was on asked.
    await w.ok(w.call('POST', `/projects/${p.waiting}/steps/3/approve`, 'vp'));
    const steps = await stepsOf(p.waiting);
    expect(steps['3']).toMatchObject({ status: 'approved' });
    // From here the project is on the route in use: the new step, and no step 9.
    expect(steps['17a']).toMatchObject({ status: 'locked' });
    expect(Object.keys(steps)).not.toContain('9');
    expect(steps['4'].status).toBe('in_progress');
    // On the route in use the Head signs step 3; who did sign it is the record.
    expect(steps['3'].signer.key).toBe('rd_head');
    expect(steps['3'].approvedBy.map((u: any) => u.name)).toEqual(['Vera Example']);
    const [moved] = (await activity(p.waiting)).filter((a) => a.type === 'project.route_changed');
    expect(moved.payload).toEqual({ added: '17a', notNeeded: '9' });
  });
});

describe('a step added where nothing has come after it', () => {
  it('opens at once, with its tasks, in a project whose earlier steps are done', async () => {
    const base = (await setup()).route;
    const supplierCheck: StepEdit = {
      ...riskReview,
      key: '9a',
      name: 'Supplier check',
      stage: 2,
      doers: ['rd_ops'],
      startsAfter: ['5'],
    };
    const res = await put(withStep(editsOf(base), supplierCheck));
    expect(res.status).toBe(201);
    expect(res.body.reach).toEqual({ now: 5, later: 0 });
    // The Action plan of this project is signed, and nothing waits for the new step: it opens.
    const step = (await stepsOf(p.ahead))['9a'];
    expect(step).toMatchObject({ status: 'in_progress', notNeeded: false });
    expect(step.tasks).toHaveLength(1);
    expect(step.tasks[0]).toMatchObject({ kind: 'work', assignee: { name: 'Om Example' } });
    // The R&D Ops person hears of it like any other task.
    await new OutboxDispatcher(t.deps.db, SUBSCRIPTIONS).drain();
    const { items } = await w.ok(w.call('GET', '/notifications?limit=100', 'ops'));
    expect(items.some((n: any) => n.stepKey === '9a')).toBe(true);
    // On hold, it waits for the project to be resumed; here the project was resumed above.
    expect((await stepsOf(p.held))['9a'].status).toBe('in_progress');
    // It can be done like any step.
    await w.finish(p.ahead, '9a');
    expect((await stepsOf(p.ahead))['9a'].status).toBe('approved');
  });
});
