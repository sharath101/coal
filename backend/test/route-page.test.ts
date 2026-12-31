import {
  dateOfInstant,
  editsOf,
  takeOff,
  withStep,
  type RouteEdits,
  type StepEdit,
} from '@coal/shared';
import { loadRoute } from '@coal/shared/process-files';
import { asc, desc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditEvents } from '../src/modules/audit/tables';
import { OutboxDispatcher } from '../src/modules/events/dispatcher';
import { SUBSCRIPTIONS } from '../src/modules/events/subscriptions';
import { outboxEvents } from '../src/modules/events/tables';
import { loadProcessVersions } from '../src/modules/process/service';
import { processVersions } from '../src/modules/process/tables';
import { createUser } from '../src/modules/users/service';
import { createTestApp, sessionCookie, type TestApp } from './helpers';
import { createWorld, type World } from './world';

/** The route kept on the admin's route page (docs/route-page.md). */
let t: TestApp;
let w: World;
let admin: string;
let adminId: string;

beforeAll(async () => {
  t = await createTestApp();
  w = await createWorld(t);
  const made = await t.deps.db.transaction((tx) =>
    createUser(
      tx,
      t.deps.config.orgId,
      { name: 'Admin', positionKey: 'admin' },
      { reserved: true },
    ),
  );
  adminId = made.id;
  admin = sessionCookie(
    await t.app.inject({ method: 'POST', url: '/api/v1/auth/sign-in', payload: { name: 'Admin' } }),
  );
});
afterAll(async () => {
  await t?.close();
});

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
const put = async (edits: RouteEdits, basedOn?: number) =>
  asAdmin('POST', `${URL}/versions`, { basedOn: basedOn ?? (await setup()).version, edits });
const change = (e: RouteEdits, key: string, patch: Partial<StepEdit>): RouteEdits => ({
  ...e,
  steps: e.steps.map((s) => (s.key === key ? { ...s, ...patch } : s)),
});
const versions = () =>
  t.deps.db
    .select({ version: processVersions.version, madeBy: processVersions.madeBy })
    .from(processVersions)
    .where(eq(processVersions.key, 'rnd-route'))
    .orderBy(asc(processVersions.version));

/** A made-up step, added between 17 and 18. */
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

describe('the route as it is set up', () => {
  it('shows the route COAL starts with, and the roles a step may name', async () => {
    const s = await setup();
    expect(s).toMatchObject({ key: 'rnd-route', version: 4 });
    expect(s.route.steps).toHaveLength(28);
    expect(s.route.steps[1]).toMatchObject({ key: '1', doers: ['rd_head', 'rd_lead'] });
    // Roles and how many hold each: never who they are. The admin works on no step.
    const lead = s.roles.find((r: any) => r.key === 'rd_lead');
    expect(lead).toEqual({ key: 'rd_lead', name: 'R&D Lead', people: 2 });
    expect(s.roles.map((r: any) => r.key)).not.toContain('admin');
    expect(s.everyoneSigns).toEqual(['board', 'vp', 'rd_head']);
    expect((await asAdmin('GET', '/processes/no-such-route/setup')).status).toBe(404);
  });
});

describe('who may change the route', () => {
  it('is the admin alone: nobody who works in COAL, and nobody signed out', async () => {
    const edits = editsOf(loadRoute('rnd-route', 4));
    for (const as of ['vp', 'head', 'lead', 'designer', 'outsider']) {
      expect((await w.call('GET', `${URL}/setup`, as)).status, as).toBe(403);
      const res = await w.call('POST', `${URL}/versions`, as, { basedOn: 4, edits });
      expect(res.status, as).toBe(403);
      expect(res.body.whoCan).toEqual(['Admin']);
    }
    expect((await w.call('GET', `${URL}/setup`, null)).status).toBe(401);
    expect((await w.call('POST', `${URL}/versions`, null, { basedOn: 4, edits })).status).toBe(401);
  });

  it('shows the admin the route, and still nothing of the work', async () => {
    await w.go('A project the admin cannot see');
    expect((await asAdmin('GET', `${URL}/setup`)).status).toBe(200);
    for (const url of ['/projects', '/processes', URL, '/document-types', '/users']) {
      expect((await asAdmin('GET', url)).status, url).toBe(403);
    }
  });
});

describe('a change that breaks a rule', () => {
  const refused = async (edits: RouteEdits, words: RegExp) => {
    const res = await put(edits);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.errors[0].message).toMatch(words);
    return res.body;
  };

  it('is refused in plain words, and nothing is saved', async () => {
    const base = (await setup()).route;
    const edits = () => editsOf(base);
    // The steps form a directed acyclic graph.
    await refused(
      change(edits(), '7', { startsAfter: ['5', '10'] }),
      /These steps would wait for each other.*7, 10/,
    );
    // A step is in the stage of what it starts after, or a later one.
    const stage = await refused(
      change(edits(), '12', { stage: 2 }),
      /Step 12 starts after step 10, so it can't be in an earlier stage than step 10/,
    );
    expect(stage.errors).toHaveLength(2);
    expect(stage.errors[0].path).toBe('edits.steps.12');
    await refused(change(edits(), '13', { startsAfter: [] }), /Step 13 starts after nothing/);
    await refused(change(edits(), '7', { doers: ['wizard'] }), /There is no role "wizard"/);
    await refused(change(edits(), '7', { signer: 'admin' }), /There is no role "admin"/);
    await refused(change(edits(), '7', { name: 'Design {project}' }), /Step 7 needs a name/);
    await refused(change(edits(), '12', { signer: null }), /Step 12 is a go or no-go point/);
    await refused(change(edits(), '7', { allMustSign: true }), /Everyone holding a role/);
    await refused(takeOff(base, edits(), '12'), /question answered at step 12/);
    await refused(takeOff(base, edits(), '25'), /Step 25 is the launch/);
    // The first step reads as step 0 (P118).
    await refused(change(edits(), 'C', { signer: 'vp' }), /Only its name can be changed/);
    await refused(
      { ...edits(), steps: edits().steps.filter((s) => s.key !== 'C') },
      /starts after step 0, which is not on the route/,
    );
    await refused(withStep(edits(), { ...riskReview, key: '0' }), /"0" can't be a step's number/);
    await refused(edits(), /Nothing about the route was changed/);
    // What is not the page's to change cannot be sent at all.
    const sneaked = change(edits(), '7', { decisions: [] } as any);
    expect((await put(sneaked)).status).toBe(400);
    expect((await versions()).map((v) => v.version)).toEqual([2, 3, 4]);
  });
});

describe('putting a change into use', () => {
  let running: string;
  let designing: string;

  it('makes the next version, and records who made it and what changed', async () => {
    // Two projects under way: one in stage 1, one in stage 2 with step 9 open.
    running = await w.go('Started before the change');
    await w.advance(running, '2');
    designing = await w.go('Designing before the change');
    await w.advance(designing, '5');
    const base = (await setup()).route;
    let edits = withStep(editsOf(base), riskReview);
    edits = change(edits, '18', { startsAfter: ['17a'] });
    edits = change(edits, '3', { signer: 'rd_head', days: 7 });
    edits = takeOff(base, edits, '9');
    edits = {
      ...edits,
      stages: edits.stages.map((s) => (s.no === 6 ? { ...s, name: 'Release' } : s)),
    };

    const res = await put(edits);
    expect(res.status).toBe(201);
    expect(res.body.version).toBe(5);
    // Every project under way has a stage ahead of it that the change touches.
    expect(res.body.reach).toEqual({ next: 3, notReached: 0 });
    const route = res.body.route;
    expect(route.steps).toHaveLength(28);
    expect(route.steps.find((s: any) => s.key === '17a')).toMatchObject({
      name: 'Risk review',
      signer: 'rd_head',
      starts_when: [{ step_approved: '17' }],
    });
    expect(route.steps.find((s: any) => s.key === '18').starts_when).toEqual([
      { step_approved: '17a' },
    ]);
    expect(route.stages[5]).toEqual({ no: 6, name: 'Release' });
    expect(route.retired_steps.map((s: any) => s.key)).toEqual(['9']);
    // What the page cannot change is carried as it was.
    expect(route.steps.find((s: any) => s.key === '12')).toEqual(
      base.steps.find((s: any) => s.key === '12'),
    );
    expect(route.milestones).toEqual(base.milestones);
    expect(route.messages).toEqual(base.messages);

    expect(await versions()).toEqual([
      { version: 2, madeBy: null },
      { version: 3, madeBy: null },
      { version: 4, madeBy: null },
      { version: 5, madeBy: adminId },
    ]);
    const [entry] = await t.deps.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, 'route.changed'))
      .orderBy(desc(auditEvents.createdAt));
    expect(entry).toMatchObject({
      recordType: 'process_version',
      before: { key: 'rnd-route', version: 4 },
    });
    expect((entry!.after as any).version).toBe(5);
    expect((entry!.after as any).changes).toEqual([
      { type: 'stage_renamed', stage: 6, from: 'Release and launch', to: 'Release' },
      { type: 'step_changed', step: '3', name: 'Project proposal', fields: ['signer', 'days'] },
      { type: 'step_changed', step: '18', name: 'Prototype approval', fields: ['startsAfter'] },
      { type: 'step_added', step: '17a', name: 'Risk review' },
      { type: 'step_taken_off', step: '9', name: 'Outsourcing' },
    ]);
    const [event] = await t.deps.db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.type, 'process.changed'));
    expect(event!.payload).toEqual({ key: 'rnd-route', version: 5 });
    // Once the projects under way have followed, a second event carries what the people who
    // keep the Documents page are told: what changed, and which projects it reached.
    const [followed] = await t.deps.db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.type, 'process.followed'));
    expect(followed!.payload).toMatchObject({ key: 'rnd-route', version: 5, name: 'R&D route' });
    expect((followed!.payload as any).changes).toHaveLength(5);
  });

  it('is the route of a project started from now on', async () => {
    const id = await w.go('Started after the change');
    const route = await w.route(id);
    const keys = route.steps.map((s: any) => s.key);
    expect(keys).toContain('17a');
    expect(keys).not.toContain('9');
    expect(route.stages[5].name).toBe('Release');
    expect(route.steps.find((s: any) => s.key === '3').signer.key).toBe('rd_head');
    // The people who work in COAL read the route in use.
    const latest = await w.ok(w.call('GET', URL, 'designer'));
    expect(latest.version).toBe(5);
    expect(latest.steps.map((s: any) => s.key)).not.toContain('9');
    expect((await w.ok(w.call('GET', '/processes', 'designer'))).items[0]).toMatchObject({
      key: 'rnd-route',
      version: 5,
      stepCount: 28,
    });
    // The new route runs: with step 3 signed by the Head now, the project reaches the Board.
    await w.advance(id, '3');
    expect((await w.stepOf(id, '4')).status).toBe('in_progress');
  });

  it('reaches a project under way only in the stages it has not started', async () => {
    // In stage 1: its step 3 keeps the VP's sign-off, and the later stages are the route in use.
    const route = await w.route(running);
    const keys = route.steps.map((s: any) => s.key);
    expect(route.steps.find((s: any) => s.key === '3').signer.key).toBe('vp');
    expect(keys).not.toContain('9');
    expect(keys).toContain('17a');
    // A stage's name is a label, and is the route's for every project.
    expect(route.stages[5].name).toBe('Release');
    // In stage 2: step 9, taken off the route, is still this project's step.
    const own = (await w.route(designing)).steps.map((s: any) => s.key);
    expect(own).toContain('9');
    expect(own).toContain('17a');
  });

  it('tells the people who keep the Documents page what changed, and nobody else', async () => {
    await new OutboxDispatcher(t.deps.db, SUBSCRIPTIONS).drain();
    const year = dateOfInstant(new Date()).slice(2, 4);
    const underWay = [1, 2, 3].map((n) => `SPN-${year}-00${n}`).join(', ');
    const told = async (as: string) =>
      (await w.ok(w.call('GET', '/notifications?limit=100', as))).items.find(
        (n: any) => n.title === 'R&D route was changed',
      );
    for (const as of ['vp', 'head', 'head2']) {
      expect(await told(as), as).toMatchObject({
        body:
          'Stage 6 is now called Release. ' +
          'Step 3, Project proposal, was changed: who signs it, its working days. ' +
          'Step 18, Prototype approval, was changed: what it starts after. ' +
          'Step 17a, Risk review, was added. ' +
          'Step 9, Outsourcing, was taken off. ' +
          'Projects started from now on follow it. ' +
          `Under way, and taking it from their next stage: ${underWay}. ` +
          'A new step has no documents until they are added on the Documents page.',
        link: '/documents',
      });
    }
    for (const as of ['lead', 'designer', 'md']) expect(await told(as), as).toBeUndefined();
  });

  it("keeps a taken-off step's documents for the projects that still have the step", async () => {
    const types = async () => (await w.ok(w.call('GET', '/document-types', 'vp'))).items;
    const orders = (await types()).find((x: any) => x.code === 'ORD');
    // The row is filed under the step itself: it is on no step of the route in use now.
    expect(orders.stepKeys).toEqual([]);
    expect(orders.takenOffSteps).toEqual([{ id: '9', key: '9', name: 'Outsourcing' }]);
    // The project that had started stage 2 still has step 9, and still sees its documents.
    const step9 = await w.stepOf(designing, '9');
    expect(step9.documents.map((d: any) => d.code)).toContain('ORD');
    // The row can be changed and keeps the step, which reads as taken off in the route in use.
    const renamed = await w.call('PATCH', `/document-types/${orders.id}`, 'vp', {
      name: 'Orders placed outside',
    });
    expect(renamed.status).toBe(200);
    expect(renamed.body.takenOffSteps.map((x: any) => x.id)).toEqual(['9']);
    const latest = await w.ok(w.call('GET', URL, 'vp'));
    expect(latest.retired_steps.map((x: any) => x.key)).toEqual(['9']);
    // A taken-off step can be kept on a row, never added to one: not by its number, not by its id.
    const pid = (await types()).find((x: any) => x.code === 'PID');
    const byNumber = await w.call('PATCH', `/document-types/${pid.id}`, 'vp', {
      steps: ['1', '9'],
    });
    expect(byNumber.status).toBe(400);
    expect(byNumber.body.errors[0].message).toBe('There is no step 9 in the route.');
    const byId = await w.call('PATCH', `/document-types/${pid.id}`, 'vp', {
      takenOffSteps: ['9'],
    });
    expect(byId.status).toBe(400);
    expect(byId.body.errors[0].message).toMatch(/can be kept on a document that had it/);
    // A row belongs to at least one step.
    const none = await w.call('PATCH', `/document-types/${orders.id}`, 'vp', {
      takenOffSteps: [],
    });
    expect(none.status).toBe(400);
    expect(none.body.errors[0].message).toBe('A document belongs to at least one step.');
    // It can be given a step that is on the route, with the taken-off one kept or dropped.
    const both = await w.call('PATCH', `/document-types/${orders.id}`, 'vp', { steps: ['6'] });
    expect(both.body).toMatchObject({ stepKeys: ['6'] });
    expect(both.body.takenOffSteps.map((x: any) => x.id)).toEqual(['9']);
    const moved = await w.call('PATCH', `/document-types/${orders.id}`, 'vp', {
      steps: ['6'],
      takenOffSteps: [],
    });
    expect(moved.body).toMatchObject({ stepKeys: ['6'], takenOffSteps: [] });
    // Once dropped, the step is no longer the row's to keep.
    const back = await w.call('PATCH', `/document-types/${orders.id}`, 'vp', {
      takenOffSteps: ['9'],
    });
    expect(back.status).toBe(400);
  });

  it("names a project's launch step from the route the project runs", async () => {
    const timeline = await w.ok(w.call('GET', `/projects/${running}/timeline`, 'vp'));
    expect(timeline.launchStep).toBe('25');
  });

  it('refuses a change made from a route that has changed since', async () => {
    const stale = change(editsOf(loadRoute('rnd-route', 4)), '7', { days: 20 });
    const res = await put(stale, 4);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('VERSION_CONFLICT');
    expect(res.body.detail).toMatch(/The route has changed since you opened it/);
    expect((await versions()).at(-1)!.version).toBe(5);
  });

  it('puts a step back as it was', async () => {
    const s = await setup();
    const was = loadRoute('rnd-route', 4).steps.find((x) => x.key === '9')!;
    expect(s.route.retired_steps).toEqual([was]);
    const back: StepEdit = {
      id: '9',
      key: '9',
      name: was.name,
      stage: 2,
      doers: was.doers,
      signer: was.signer,
      allMustSign: false,
      checkpoint: false,
      days: was.default_days,
      startsAfter: ['5'],
      sendBack: [],
    };
    const res = await put(withStep(editsOf(s.route), back));
    expect(res.status).toBe(201);
    expect(res.body.version).toBe(6);
    expect(res.body.route.retired_steps).toBeUndefined();
    // It comes back with what the page cannot change: who outside COAL takes part.
    expect(res.body.route.steps.find((x: any) => x.key === '9')).toEqual(was);
  });

  it('gives the number of a step taken off to a new step, which is another step', async () => {
    // Step 9 is back on the route, with a document of its own again.
    const types = async () => (await w.ok(w.call('GET', '/document-types', 'vp'))).items;
    const orders = (await types()).find((x: any) => x.code === 'ORD');
    const filed = await w.call('PATCH', `/document-types/${orders.id}`, 'vp', {
      steps: ['6', '9'],
    });
    expect(filed.body).toMatchObject({ stepKeys: ['6', '9'], takenOffSteps: [] });

    // In one change: step 9 comes off, and a new step is numbered 9.
    const s = await setup();
    const visit: StepEdit = {
      id: 's-supplier-visit',
      key: '9',
      name: 'Supplier visit',
      stage: 2,
      doers: ['rd_lead'],
      signer: 'rd_head',
      allMustSign: false,
      checkpoint: false,
      days: 2,
      startsAfter: ['5'],
      sendBack: [],
    };
    const res = await put(withStep(takeOff(s.route, editsOf(s.route), '9'), visit));
    expect(res.status).toBe(201);
    expect(res.body.version).toBe(7);
    expect(res.body.route.steps.find((x: any) => x.key === '9')).toMatchObject({
      id: 's-supplier-visit',
      name: 'Supplier visit',
    });
    expect(res.body.route.retired_steps.map((x: any) => [x.key, x.name])).toEqual([
      ['9', 'Outsourcing'],
    ]);
    // One step taken off and one added, never one step changed.
    const [event] = await t.deps.db
      .select({ payload: outboxEvents.payload })
      .from(outboxEvents)
      .where(
        sql`${outboxEvents.type} = 'process.followed' and ${outboxEvents.payload}->>'version' = '7'`,
      );
    expect((event!.payload as any).changes.map((c: any) => [c.type, c.step, c.name])).toEqual([
      ['step_added', '9', 'Supplier visit'],
      ['step_taken_off', '9', 'Outsourcing'],
    ]);

    // The new step starts with no documents: the old step's stay with the old step.
    const row = (await types()).find((x: any) => x.code === 'ORD');
    expect(row.stepKeys).toEqual(['6']);
    expect(row.takenOffSteps).toEqual([{ id: '9', key: '9', name: 'Outsourcing' }]);
    // A project that had started that stage still does the old step 9, with its documents.
    const old = await w.stepOf(designing, '9');
    expect(old.name).toBe('Outsourcing');
    expect(old.documents.map((d: any) => d.code)).toContain('ORD');
    // A project that had not takes the new step 9, which has none.
    const fresh = await w.stepOf(running, '9');
    expect(fresh.name).toBe('Supplier visit');
    expect(fresh.documents).toEqual([]);
    // A document filed under step 9 from now on is the new step's alone.
    const pid = (await types()).find((x: any) => x.code === 'PID');
    const added = await w.call('PATCH', `/document-types/${pid.id}`, 'vp', { steps: ['1', '9'] });
    expect(added.body).toMatchObject({ stepKeys: ['1', '9'], takenOffSteps: [] });
    expect((await w.stepOf(running, '9')).documents.map((d: any) => d.code)).toEqual(['PID']);
    expect((await w.stepOf(designing, '9')).documents.map((d: any) => d.code)).not.toContain('PID');
  });

  it('never lets a number hide which step it is', async () => {
    const s = await setup();
    const edits = editsOf(s.route);
    const refused = async (next: RouteEdits, words: RegExp) => {
      const res = await put(next);
      expect(res.status).toBe(400);
      expect(res.body.errors.map((e: any) => e.message).join(' ')).toMatch(words);
    };
    // A step on the route keeps its number.
    await refused(
      { ...edits, steps: edits.steps.map((x) => (x.id === '7' ? { ...x, key: '7x' } : x)) },
      /Step 7 is on the route, so it keeps its number/,
    );
    // The launch can't be taken off by giving its number to another step.
    const launch = edits.steps.find((x) => x.key === '25')!;
    await refused(
      {
        ...edits,
        steps: edits.steps.map((x) => (x === launch ? { ...x, id: 's-not-the-launch' } : x)),
      },
      /Step 25 is the launch: .* so it can't be taken off/,
    );
    // Two steps can't share a number.
    await refused(
      withStep(edits, { ...launch, id: 's-second', key: '7', stage: 2, startsAfter: ['5'] }),
      /Two steps are numbered 7/,
    );
    expect((await setup()).version).toBe(7);
  });

  it('never changes or removes a version', async () => {
    const db = t.deps.db;
    await expect(
      db.execute(sql`update process_versions set version = 9 where version = 5`),
    ).rejects.toThrow();
    await expect(db.execute(sql`delete from process_versions where version = 5`)).rejects.toThrow();
    await expect(db.execute(sql`truncate process_versions cascade`)).rejects.toThrow();
  });
});

describe('when COAL is deployed again', () => {
  it('leaves a route kept on the page alone, whatever its files say', async () => {
    const orgId = t.deps.config.orgId;
    await t.deps.db.transaction((tx) => loadProcessVersions(tx, orgId));
    expect((await versions()).map((v) => v.version)).toEqual([2, 3, 4, 5, 6, 7]);
    // A file that would take a number the page has used, or change a loaded version, is not loaded.
    const v4 = loadRoute('rnd-route', 4);
    const files = [
      { file: 'rnd-route.v4.yaml', route: { ...v4, name: 'Changed in the file' } },
      { file: 'rnd-route.v5.yaml', route: { ...v4, version: 5 } },
      { file: 'rnd-route.v8.yaml', route: { ...v4, version: 8 } },
    ];
    await t.deps.db.transaction((tx) => loadProcessVersions(tx, orgId, files));
    expect((await versions()).map((v) => v.version)).toEqual([2, 3, 4, 5, 6, 7]);
    expect((await setup()).version).toBe(7);
  });

  it('still refuses a changed file for a route that was never changed on the page', async () => {
    const other = await createTestApp();
    try {
      const orgId = other.deps.config.orgId;
      const v4 = loadRoute('rnd-route', 4);
      const changed = [{ file: 'rnd-route.v4.yaml', route: { ...v4, name: 'Changed' } }];
      await expect(
        other.deps.db.transaction((tx) => loadProcessVersions(tx, orgId, changed)),
      ).rejects.toThrow(/Add a new version file instead of editing this one/);
      // A new file is still how a route that is not kept on the page gets its next version.
      const next = [{ file: 'rnd-route.v5.yaml', route: { ...v4, version: 5 } }];
      await other.deps.db.transaction((tx) => loadProcessVersions(tx, orgId, next));
      const rows = await other.deps.db
        .select({ version: processVersions.version })
        .from(processVersions)
        .orderBy(asc(processVersions.version));
      expect(rows.map((r) => r.version)).toEqual([2, 3, 4, 5]);
    } finally {
      await other.close();
    }
  });
});
