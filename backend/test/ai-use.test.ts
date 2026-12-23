import { dateOfInstant } from '@coal/shared';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { aiExtraRequests, aiLimits, aiRequests, aiUseDays } from '../src/modules/ai/tables';
import { auditEvents } from '../src/modules/audit/tables';
import { createUser } from '../src/modules/users/service';
import { ScriptedAi } from './fakes';
import { createTestApp, sessionCookie, type TestApp } from './helpers';
import { createWorld, type World } from './world';

/**
 * How much of the assistant each person may use (docs/ai-use.md): limits the admin sets, only a
 * person's own limit stops them, people see shares and never money, and the admin answers
 * requests for more.
 */
let t: TestApp;
let w: World;
let admin: string;
const ai = new ScriptedAi();
const clock = { now: new Date() };

beforeAll(async () => {
  t = await createTestApp({}, { ai, now: () => clock.now });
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
}, 60_000);
afterAll(async () => {
  await t?.close();
});
afterEach(() => {
  expect(ai.pending).toBe(0);
  ai.usage = { inputTokens: 1000, outputTokens: 200 };
});

type Method = 'GET' | 'POST' | 'PUT';
const asAdmin = async (method: Method, url: string, payload?: unknown) => {
  const res = await t.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: { cookie: admin },
    ...(payload !== undefined && { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.json() };
};
const call = (...args: Parameters<World['call']>) => w.call(...args);
const ok = (res: Promise<{ status: number; body: any }>) => w.ok(res);
const newChat = async (as: string) =>
  (await ok(call('POST', '/ai/chats', as, { context: {} }))).id as string;
const send = (chatId: string, as: string, text: string) =>
  call('POST', `/ai/chats/${chatId}/messages`, as, { text });
const myUse = (as: string) => ok(call('GET', '/ai/use', as));
const userId = (who: string): string => w.who[who]!.user.id;

const NO_LIMITS = { day: null, week: null, month: null, year: null };
const setLimits = async (body: unknown) => {
  const res = await asAdmin('PUT', '/ai-use/limits', body);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
};
/** Records use for a person today, as if they had used the assistant. */
const used = (who: string, usd: number) =>
  t.deps.db
    .insert(aiUseDays)
    .values({
      orgId: t.deps.config.orgId,
      userId: userId(who),
      day: dateOfInstant(clock.now),
      costUsd: usd.toFixed(6),
    })
    .onConflictDoUpdate({
      target: [aiUseDays.orgId, aiUseDays.userId, aiUseDays.day],
      set: { costUsd: sql`${aiUseDays.costUsd} + excluded.cost_usd` },
    });

describe('the limits', () => {
  it('start at US$5 a day for everyone', async () => {
    const setup = (await asAdmin('GET', '/ai-use')).body;
    expect(setup.everyone).toEqual({ day: 5, week: null, month: null, year: null });
    expect(setup.roles).toEqual([]);
    expect(setup.roleOptions.map((r: any) => r.key)).not.toContain('admin');
    expect(setup.roleOptions.find((r: any) => r.key === 'rd_lead').people).toBe(2);
    expect(setup.periods.map((p: any) => p.period)).toEqual(['day', 'week', 'month', 'year']);
  });

  it('are shown to a person as shares and when each starts again, never as money', async () => {
    const mine = await myUse('vp');
    expect(mine).toEqual({
      periods: [{ period: 'day', share: 0, reached: false, resetsOn: expect.any(String) }],
      closest: 'day',
      blockedBy: null,
      mayAsk: false,
      waiting: null,
    });
    expect(JSON.stringify(mine)).not.toMatch(/usd/i);
  });

  it('stop a person at their own limit, and never anyone else', async () => {
    await setLimits({ everyone: { ...NO_LIMITS, day: 1 }, roles: [] });
    const chat = await newChat('designer');
    ai.usage = { inputTokens: 2_000_000, outputTokens: 0 };
    ai.reply({ say: 'A big one.' });
    expect((await send(chat, 'designer', 'First')).status).toBe(201);
    ai.usage = { inputTokens: 1000, outputTokens: 200 };

    const before = ai.turns.length;
    const refused = await send(chat, 'designer', 'Second');
    expect(refused.status).toBe(429);
    expect(refused.body.code).toBe('AI_BUDGET_REACHED');
    expect(refused.body.detail).toMatch(/today’s assistant allowance.*tomorrow.*ask the admin/);
    expect(ai.turns.length).toBe(before);
    expect(await myUse('designer')).toMatchObject({ blockedBy: 'day', mayAsk: true });

    // Someone else, with use left, carries on.
    ai.reply({ say: 'Fine.' });
    expect((await send(await newChat('pme'), 'pme', 'Hello')).status).toBe(201);

    // What each day holds is what the replies cost.
    const [requests] = await t.deps.db
      .select({ total: sql<string>`sum(${aiRequests.costUsd})` })
      .from(aiRequests)
      .where(eq(aiRequests.userId, userId('designer')));
    const [days] = await t.deps.db
      .select({ total: sql<string>`sum(${aiUseDays.costUsd})` })
      .from(aiUseDays)
      .where(eq(aiUseDays.userId, userId('designer')));
    expect(Number(days!.total)).toBeCloseTo(Number(requests!.total), 6);
  });

  it('stop a look on the web the same way, before anything is sent', async () => {
    // Just under the limit: the first look goes, and what it cost stops the second.
    await used('head', 0.995);
    const chat = await newChat('head');
    const brief = {
      question: 'What fatigue test must a spinal construct pass under ASTM F1717?',
      lookFor: ['the test, its cycles and its load'],
    };
    ai.web({
      text: 'ANSWER\nA made-up answer [https://standards.example.org/a].',
      searches: ['spinal construct fatigue test'],
      pages: [{ url: 'https://standards.example.org/a', title: 'Made-up', date: null, read: true }],
    });
    ai.reply(
      { tool: 'ask_web', input: brief },
      { tool: 'ask_web', input: { ...brief, question: 'Which edition of ASTM F1717 is current?' } },
      { say: 'Done.' },
    );
    const before = ai.lookups.length;
    expect((await send(chat, 'head', 'Look it up twice')).status).toBe(201);
    expect(ai.lookups.length).toBe(before + 1);
    expect(ai.results.at(-1)).toMatch(/AI_BUDGET_REACHED/);
  });

  it('for a role, are what each person in it gets instead', async () => {
    const setup = await setLimits({
      everyone: { ...NO_LIMITS, day: 1 },
      roles: [{ roleKey: 'design_engineer', limits: { ...NO_LIMITS, day: 50, year: 500 } }],
    });
    expect(setup.roles).toEqual([
      {
        key: 'design_engineer',
        name: expect.any(String),
        people: 1,
        limits: { day: 50, week: null, month: null, year: 500 },
      },
    ]);
    const mine = await myUse('designer');
    expect(mine.blockedBy).toBeNull();
    expect(mine.periods.map((p: any) => p.period)).toEqual(['day', 'year']);
    // A role with no limit for any period has none at all.
    await setLimits({
      everyone: { ...NO_LIMITS, day: 1 },
      roles: [{ roleKey: 'design_engineer', limits: NO_LIMITS }],
    });
    expect((await myUse('designer')).periods).toEqual([]);
    await setLimits({ everyone: { ...NO_LIMITS, day: 1 }, roles: [] });
    expect((await myUse('designer')).blockedBy).toBe('day');
  });

  it('show the admin what was used, by role, and the company figure', async () => {
    const setup = (await asAdmin('GET', '/ai-use')).body;
    const today = setup.periods.find((p: any) => p.period === 'day');
    expect(today.usedUsd).toBeGreaterThan(1);
    const people = setup.roleOptions.reduce((n: number, r: any) => n + r.people, 0);
    // Everyone who works in COAL, and the admin, who may try parts out (P170).
    expect(today.figureUsd).toBe((people + 1) * 1);
    // Nobody has a limit for the year, so there is no figure for it.
    expect(setup.periods.find((p: any) => p.period === 'year').figureUsd).toBeNull();
    expect(today.byRole[0]).toMatchObject({ key: 'design_engineer', people: 1 });
    const list = (await asAdmin('GET', '/ai-use/people?period=day')).body;
    expect(list.people[0]).toMatchObject({ name: 'Dev Example', limitUsd: 1 });
    expect(list.people[0].share).toBeGreaterThanOrEqual(1);
  });

  it('refuse a role COAL lacks, the admin, and one role twice', async () => {
    const day = { ...NO_LIMITS, day: 1 };
    for (const roles of [
      [{ roleKey: 'astronaut', limits: day }],
      [{ roleKey: 'admin', limits: day }],
      [
        { roleKey: 'pme', limits: day },
        { roleKey: 'pme', limits: day },
      ],
    ]) {
      expect((await asAdmin('PUT', '/ai-use/limits', { everyone: day, roles })).status).toBe(400);
    }
    expect(
      (await asAdmin('PUT', '/ai-use/limits', { everyone: { ...day, week: -1 }, roles: [] }))
        .status,
    ).toBe(400);
  });
});

describe('asking for more', () => {
  it('is only once a limit is 80% used', async () => {
    const res = await call('POST', '/ai/use/requests', 'outsider', { reason: 'More please' });
    expect(res.status).toBe(400);
  });

  it('goes to the admin, who approves it, and the person can carry on', async () => {
    const asked = await ok(
      call('POST', '/ai/use/requests', 'designer', { reason: 'A long report to finish today' }),
    );
    expect(asked.waiting).toMatchObject({ period: 'day', reason: 'A long report to finish today' });
    expect(asked.mayAsk).toBe(false);
    // One at a time.
    const again = await call('POST', '/ai/use/requests', 'designer', { reason: 'And more' });
    expect(again.status).toBe(409);

    const setup = (await asAdmin('GET', '/ai-use')).body;
    expect(setup.waiting).toHaveLength(1);
    const request = setup.waiting[0];
    expect(request).toMatchObject({
      person: { name: 'Dev Example' },
      period: 'day',
      limitUsd: 1,
      suggestedUsd: 1,
      status: 'pending',
    });
    expect(request.usedUsd).toBeGreaterThan(1);

    // Nobody but the admin answers.
    expect(
      (
        await call('POST', `/ai-use/requests/${request.id}/decide`, 'vp', {
          approve: true,
          grantUsd: 9,
        })
      ).status,
    ).toBe(403);
    // Approving says how much.
    expect(
      (await asAdmin('POST', `/ai-use/requests/${request.id}/decide`, { approve: true })).status,
    ).toBe(400);
    const after = await asAdmin('POST', `/ai-use/requests/${request.id}/decide`, {
      approve: true,
      grantUsd: 20,
      note: 'Good luck with it',
    });
    expect(after.status).toBe(200);
    expect(after.body.waiting).toEqual([]);
    expect(after.body.decided[0]).toMatchObject({
      status: 'approved',
      grantedUsd: 20,
      decidedBy: 'Admin',
      limitUsd: 21,
    });
    // Answered once.
    expect(
      (await asAdmin('POST', `/ai-use/requests/${request.id}/decide`, { approve: false })).status,
    ).toBe(409);

    const notes = await ok(call('GET', '/notifications', 'designer'));
    const note = notes.items.find((n: any) => n.eventType === 'ai.use.approved');
    expect(note.title).toBe('You can use the assistant more');
    expect(note.body).toContain('Good luck with it');
    expect(note.body).not.toMatch(/\$|usd/i);

    expect((await myUse('designer')).blockedBy).toBeNull();
    ai.reply({ say: 'Carrying on.' });
    expect((await send(await newChat('designer'), 'designer', 'Again')).status).toBe(201);

    const audited = await t.deps.db
      .select({ action: auditEvents.action })
      .from(auditEvents)
      .where(eq(auditEvents.recordId, request.id));
    expect(audited.map((a) => a.action).sort()).toEqual(['ai.use.approved', 'ai.use.asked']);
  });

  it('counts the extra towards the periods it was given in only', async () => {
    // The extra was given today: tomorrow it no longer raises the day, and the day starts afresh.
    const saved = clock.now;
    clock.now = new Date(saved.getTime() + 24 * 3_600_000);
    try {
      await used('designer', 1.5);
      expect((await myUse('designer')).blockedBy).toBe('day');
    } finally {
      clock.now = saved;
    }
  });

  it('can be declined, with a note the person reads', async () => {
    await used('pme', 2);
    await ok(call('POST', '/ai/use/requests', 'pme', { reason: 'Testing a lot today' }));
    const id = (await asAdmin('GET', '/ai-use')).body.waiting[0].id;
    await asAdmin('POST', `/ai-use/requests/${id}/decide`, {
      approve: false,
      note: 'Please wait until tomorrow',
    });
    const notes = await ok(call('GET', '/notifications', 'pme'));
    const note = notes.items.find((n: any) => n.eventType === 'ai.use.declined');
    expect(note.body).toContain('Please wait until tomorrow');
    expect((await myUse('pme')).blockedBy).toBe('day');
    const [row] = await t.deps.db.select().from(aiExtraRequests).where(eq(aiExtraRequests.id, id));
    expect(row).toMatchObject({ status: 'declined', grantedUsd: null });
  });

  it('can be withdrawn by the person who asked, and only them', async () => {
    const asked = await ok(call('POST', '/ai/use/requests', 'pme', { reason: 'Once more' }));
    const id = asked.waiting.id;
    expect((await call('POST', `/ai/use/requests/${id}/withdraw`, 'designer')).status).toBe(403);
    const after = await ok(call('POST', `/ai/use/requests/${id}/withdraw`, 'pme'));
    expect(after).toMatchObject({ waiting: null, mayAsk: true });
    expect((await call('POST', `/ai/use/requests/${id}/withdraw`, 'pme')).status).toBe(409);
    expect(
      (await asAdmin('POST', `/ai-use/requests/${id}/decide`, { approve: false })).status,
    ).toBe(409);
    const decided = (await asAdmin('GET', '/ai-use')).body.decided;
    expect(decided[0]).toMatchObject({ id, status: 'withdrawn' });
  });
});

describe('who may see and set it', () => {
  it('is the admin alone for the limits and everyone’s use, and never the admin for their own', async () => {
    for (const as of ['vp', 'head', 'designer', 'md']) {
      expect((await call('GET', '/ai-use', as)).status).toBe(403);
      expect((await call('GET', '/ai-use/people', as)).status).toBe(403);
      expect(
        (await call('PUT', '/ai-use/limits', as, { everyone: NO_LIMITS, roles: [] })).status,
      ).toBe(403);
    }
    expect((await t.app.inject({ method: 'GET', url: '/api/v1/ai-use' })).statusCode).toBe(401);
    expect((await asAdmin('GET', '/ai/use')).status).toBe(403);
  });
});

describe('the starting limit', () => {
  it('is put in only while there are no limits, and never once the admin has saved some', async () => {
    const { loadAiLimits } = await import('../src/modules/ai/allowance');
    const org = t.deps.config.orgId;
    await setLimits({ everyone: NO_LIMITS, roles: [] });
    await loadAiLimits(t.deps.db, org);
    // Everyone's four rows stay, with no limit in any: nothing was put back.
    const rows = await t.deps.db
      .select()
      .from(aiLimits)
      .where(and(eq(aiLimits.orgId, org)));
    expect(rows.map((r) => r.amountUsd)).toEqual([null, null, null, null]);
    await t.deps.db.delete(aiLimits).where(eq(aiLimits.orgId, org));
    await loadAiLimits(t.deps.db, org);
    expect((await asAdmin('GET', '/ai-use')).body.everyone.day).toBe(5);
  });
});
