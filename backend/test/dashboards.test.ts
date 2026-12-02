import { DEFAULT_VIEWS } from '@coal/shared';
import { desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditEvents } from '../src/modules/audit/tables';
import { OutboxDispatcher } from '../src/modules/events/dispatcher';
import { SUBSCRIPTIONS } from '../src/modules/events/subscriptions';
import { outboxEvents } from '../src/modules/events/tables';
import { createUser } from '../src/modules/users/service';
import { loadDashboardViews } from '../src/modules/widgets/views';
import { createTestApp, sessionCookie, type TestApp } from './helpers';
import { createWorld, type World } from './world';

/** Dashboard views kept as data, and the admin's Dashboards page (docs/dashboard-views.md). */
let t: TestApp;
let w: World;
let admin: string;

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
});
afterAll(async () => {
  await t?.close();
});

type Method = 'GET' | 'POST' | 'PATCH';
const asAdmin = async (method: Method, url: string, payload?: unknown) => {
  const res = await t.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: { cookie: admin },
    ...(payload !== undefined && { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.json() };
};
const setup = async () => (await asAdmin('GET', '/dashboards')).body;
const viewNamed = async (name: string) => (await setup()).views.find((v: any) => v.name === name);
const cardsOf = async (as: string) =>
  ((await w.ok(w.call('GET', '/widgets', as))).cards as any[]).map((c) => `${c.widget}:${c.size}`);
const card = (widget: string, size: string, more: object = {}) => ({
  id: widget,
  widget,
  size,
  ...more,
});

describe('the views COAL starts with', () => {
  it('are loaded once, each with the roles it starts with', async () => {
    const { views, roles } = await setup();
    expect(views.map((v: any) => v.name).sort()).toEqual(DEFAULT_VIEWS.map((v) => v.name).sort());
    const byName = Object.fromEntries(views.map((v: any) => [v.name, v]));
    expect(byName.Leadership.roles.sort()).toEqual(['board', 'vp']);
    expect(byName['Department head'].roles).toEqual(['rd_head']);
    expect(byName.Lead.roles).toEqual(['rd_lead']);
    expect(byName['Outside R&D'].roles.sort()).toEqual(
      ['company_qa', 'marketing', 'production', 'quality_control'].sort(),
    );
    // The default view is everyone else's, and comes last.
    expect(views.at(-1)).toMatchObject({ name: 'Team member', isDefault: true });
    expect(byName['Team member'].roles).toContain('design_engineer');
    // Every role has exactly one view, and the admin is not a role to give one to.
    expect(views.flatMap((v: any) => v.roles).sort()).toEqual(roles.map((r: any) => r.key).sort());
    expect(roles.map((r: any) => r.key)).not.toContain('admin');
    // The people counted are the people who hold the roles.
    expect(byName.Leadership.people).toBe(
      roles
        .filter((r: any) => ['board', 'vp'].includes(r.key))
        .reduce((n: number, r: any) => n + r.people, 0),
    );
  });

  it('offers every widget for a card, with the sizes and filters a card of it may use', async () => {
    const { widgets } = await setup();
    const byKey = Object.fromEntries(widgets.map((x: any) => [x.key, x]));
    expect(byKey['my-work']).toMatchObject({ pinned: true, sizes: ['list'] });
    expect(byKey.pipeline.sizes).toEqual(['list', 'board', 'number']);
    expect(byKey.pipeline.filters).toEqual(['line', 'stage', 'health']);
    // A card never names a project or a step, even where the widget filters by one.
    expect(byKey['my-tasks'].filters).toEqual(['due', 'kind']);
    expect(byKey['team-workload'].audience).toBe('has_people_below');
  });

  it('are not put back or overwritten when COAL is deployed again', async () => {
    const lead = await viewNamed('Lead');
    const cards = [card('my-work', 'list'), card('my-projects', 'number')];
    expect(
      (await asAdmin('PATCH', `/dashboards/${lead.id}`, { name: 'Line lead', cards })).status,
    ).toBe(200);
    await t.deps.db.transaction((tx) => loadDashboardViews(tx, t.deps.config.orgId));
    const after = await setup();
    expect(after.views).toHaveLength(DEFAULT_VIEWS.length);
    expect(after.views.find((v: any) => v.id === lead.id)).toMatchObject({
      name: 'Line lead',
      cards,
    });
    // Put back as it was, for the tests below.
    await asAdmin('PATCH', `/dashboards/${lead.id}`, { name: 'Lead', cards: lead.cards });
  });
});

describe('changing a view', () => {
  it("changes the Dashboard of everyone who has it, and nobody else's", async () => {
    const before = await cardsOf('vp');
    const designer = await cardsOf('designer');
    const leadership = await viewNamed('Leadership');
    const cards = [card('my-work', 'list'), card('pipeline', 'board'), card('messages', 'number')];
    const res = await asAdmin('PATCH', `/dashboards/${leadership.id}`, { cards });
    expect(res.status).toBe(200);
    expect(await cardsOf('vp')).toEqual(['my-work:list', 'pipeline:board', 'messages:number']);
    expect(await cardsOf('md')).toEqual(await cardsOf('vp'));
    expect(await cardsOf('designer')).toEqual(designer);
    await asAdmin('PATCH', `/dashboards/${leadership.id}`, { cards: leadership.cards });
    expect(await cardsOf('vp')).toEqual(before);
  });

  it('never shows someone a card whose widget has nothing for them, whatever the view says', async () => {
    const outside = await viewNamed('Outside R&D');
    const cards = [card('my-work', 'list'), card('team-workload', 'number')];
    expect((await asAdmin('PATCH', `/dashboards/${outside.id}`, { cards })).status).toBe(200);
    // Marketing has nobody below them: the card is left off, and the widget still refuses them.
    expect(await cardsOf('outsider')).toEqual(['my-work:list']);
    expect((await w.call('GET', '/widgets/team-workload', 'outsider')).status).toBe(403);
    await asAdmin('PATCH', `/dashboards/${outside.id}`, { cards: outside.cards });
  });

  it('refuses a card its widget does not offer, and a view without My work first', async () => {
    const lead = await viewNamed('Lead');
    const bad = async (cards: unknown[]) => asAdmin('PATCH', `/dashboards/${lead.id}`, { cards });
    const noSuchSize = await bad([card('my-work', 'list'), card('my-tasks', 'board')]);
    expect(noSuchSize.status).toBe(400);
    expect(noSuchSize.body.detail).toMatch(/size/);
    expect((await bad([card('pipeline', 'list')])).status).toBe(400);
    expect((await bad([card('pipeline', 'list'), card('my-work', 'list')])).status).toBe(400);
    expect((await bad([card('my-work', 'list'), card('nope', 'list')])).status).toBe(400);
    // A card never names a project.
    const named = card('my-tasks', 'list', { filters: { project: 'SPN-26-001' } });
    expect((await bad([card('my-work', 'list'), named])).status).toBe(400);
    expect((await viewNamed('Lead')).cards).toEqual(lead.cards);
  });

  it('gives a new view to the roles named, each leaving the view it had', async () => {
    const made = await asAdmin('POST', '/dashboards', {
      name: 'Quality',
      cards: [card('my-work', 'list'), card('delays-risks', 'list')],
      roles: ['company_qa', 'quality_control'],
    });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ name: 'Quality', isDefault: false, retired: false });
    expect(made.body.roles.sort()).toEqual(['company_qa', 'quality_control']);
    expect((await viewNamed('Outside R&D')).roles.sort()).toEqual(['marketing', 'production']);
    // The same name twice, or a role that doesn't exist, is refused.
    const again = await asAdmin('POST', '/dashboards', { name: 'quality', cards: made.body.cards });
    expect(again.status).toBe(400);
    const noRole = await asAdmin('PATCH', `/dashboards/${made.body.id}`, { roles: ['admin'] });
    expect(noRole.status).toBe(400);

    // A role left out goes back to the default view; taking the view off sends the rest back too.
    await asAdmin('PATCH', `/dashboards/${made.body.id}`, { roles: ['company_qa'] });
    expect((await viewNamed('Team member')).roles).toContain('quality_control');
    const off = await asAdmin('PATCH', `/dashboards/${made.body.id}`, { retired: true });
    expect(off.body).toMatchObject({ retired: true, roles: [], people: 0 });
    expect((await viewNamed('Team member')).roles).toContain('company_qa');
    // Giving a role to the default view is taking away its own.
    const outside = await viewNamed('Outside R&D');
    const team = await viewNamed('Team member');
    await asAdmin('PATCH', `/dashboards/${team.id}`, { roles: ['marketing'] });
    expect((await viewNamed('Outside R&D')).roles).toEqual(['production']);
    await asAdmin('PATCH', `/dashboards/${outside.id}`, {
      roles: ['company_qa', 'quality_control', 'production', 'marketing'],
    });
  });

  it('keeps the default view: it cannot be taken off', async () => {
    const team = await viewNamed('Team member');
    const res = await asAdmin('PATCH', `/dashboards/${team.id}`, { retired: true });
    expect(res.status).toBe(400);
    expect((await viewNamed('Team member')).retired).toBe(false);
  });

  it('is recorded, and tells open Dashboards to fetch their cards again', async () => {
    const lead = await viewNamed('Lead');
    await asAdmin('PATCH', `/dashboards/${lead.id}`, { name: 'Lead of a line' });
    const [entry] = await t.deps.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.recordId, lead.id))
      .orderBy(desc(auditEvents.seq))
      .limit(1);
    expect(entry).toMatchObject({ action: 'dashboard_view.changed', recordType: 'dashboard_view' });
    expect((entry!.before as any).name).toBe('Lead');
    expect((entry!.after as any).name).toBe('Lead of a line');
    const [event] = await t.deps.db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.type, 'dashboard_view.changed'))
      .orderBy(desc(outboxEvents.createdAt))
      .limit(1);
    expect(event?.payload).toEqual({ viewId: lead.id });
    // The hint is sent without failing; what it carries is checked in the stream's own test.
    await new OutboxDispatcher(t.deps.db, SUBSCRIPTIONS).drain();
    await asAdmin('PATCH', `/dashboards/${lead.id}`, { name: 'Lead' });
  });
});

describe("a card made from one of COAL's subjects", () => {
  const made = (more: object) => ({
    id: 'made',
    widget: 'pipeline',
    size: 'number',
    title: 'Spine projects on track',
    filters: { line: 'SPN', health: 'green' },
    ...more,
  });

  it('is a widget narrowed by its own filters, under a name of its own', async () => {
    await w.go(`Made card ${Math.random().toString(36).slice(2, 7)}`);
    const leadership = await viewNamed('Leadership');
    const res = await asAdmin('PATCH', `/dashboards/${leadership.id}`, {
      cards: [...leadership.cards, made({})],
    });
    expect(res.status).toBe(200);
    const mine = (await w.ok(w.call('GET', '/widgets', 'vp'))).cards.find(
      (c: any) => c.id === 'made',
    );
    expect(mine).toEqual(made({}));

    // Its number is how many rows the narrowed widget has: the same as the panel it opens.
    const query = '&filter[line]=SPN&filter[health]=green';
    const number = await w.ok(w.call('GET', `/widgets/pipeline?size=number${query}`, 'vp'));
    const panel = await w.ok(w.call('GET', `/widgets/pipeline?view=expanded${query}`, 'vp'));
    expect(number.total).toBeGreaterThan(0);
    expect(number.total).toBe(panel.total);
    expect(number.rows).toHaveLength(1);
    // The widget's own numbers follow the narrowing too, so they never disagree with the name.
    const countOf = (key: string) => number.counts.find((c: any) => c.key === key).value;
    expect(countOf('projects')).toBe(number.total);
    expect(countOf('onTrack')).toBe(number.total);
    expect(countOf('atRisk') + countOf('offTrack')).toBe(0);
    expect(number.breakdown.map((g: any) => g.name)).toEqual(['Spine']);
    await asAdmin('PATCH', `/dashboards/${leadership.id}`, { cards: leadership.cards });
  });

  it('may show one tab of a widget', async () => {
    const lead = await viewNamed('Lead');
    const waiting = {
      id: 'waiting',
      widget: 'my-tasks',
      size: 'list',
      title: 'With the signers',
      tab: 'waiting',
    };
    const unread = {
      id: 'unread',
      widget: 'messages',
      size: 'number',
      title: 'Unread',
      tab: 'unread',
    };
    const res = await asAdmin('PATCH', `/dashboards/${lead.id}`, {
      cards: [...lead.cards, waiting, unread],
    });
    expect(res.status).toBe(200);
    expect(
      (await w.ok(w.call('GET', '/widgets/messages?size=number&tab=unread', 'lead'))).tab,
    ).toBe('unread');
    await asAdmin('PATCH', `/dashboards/${lead.id}`, { cards: lead.cards });
  });

  it('is refused when it is narrowed to something that does not exist, or has no name', async () => {
    const lead = await viewNamed('Lead');
    const bad = async (more: object) =>
      asAdmin('PATCH', `/dashboards/${lead.id}`, { cards: [...lead.cards, made(more)] });
    expect((await bad({ filters: { health: 'purple' } })).status).toBe(400);
    expect((await bad({ filters: { line: 'XXX' } })).status).toBe(400);
    expect((await bad({ filters: { stage: '9' } })).status).toBe(400);
    const unnamed = await bad({ title: undefined });
    expect(unnamed.status).toBe(400);
    expect(unnamed.body.detail).toMatch(/needs a name/);
    // A card never names a project: the admin sees none.
    expect((await bad({ filters: { project: 'SPN-26-001' } })).status).toBe(400);
    expect((await viewNamed('Lead')).cards).toEqual(lead.cards);
  });
});

describe('who may set Dashboards up', () => {
  it('is the admin alone: nobody who works in COAL, and nobody signed out', async () => {
    for (const as of ['vp', 'head', 'designer', 'outsider']) {
      expect((await w.call('GET', '/dashboards', as)).status, as).toBe(403);
      expect((await w.call('POST', '/dashboards', as, { name: 'Mine', cards: [] })).status).toBe(
        403,
      );
    }
    expect((await w.call('GET', '/dashboards', null)).status).toBe(401);
    const lead = await viewNamed('Lead');
    const res = await w.call('PATCH', `/dashboards/${lead.id}`, 'vp', { name: 'Taken' });
    expect(res.status).toBe(403);
    expect(res.body.whoCan).toEqual(['Admin']);
  });

  it('shows the admin what is set up, and still nothing of the work', async () => {
    expect((await asAdmin('GET', '/dashboards')).status).toBe(200);
    for (const url of ['/widgets', '/widgets/pipeline', '/projects', '/users']) {
      expect((await asAdmin('GET', url)).status, url).toBe(403);
    }
  });
});
