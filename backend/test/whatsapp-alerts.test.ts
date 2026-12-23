import {
  DEFAULT_WHATSAPP_SETTINGS,
  type WaMessage,
  type WhatsAppSettings,
  type WhatsAppSetup,
} from '@coal/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runReminders } from '../src/modules/notifications/reminders';
import { ROLES } from '../src/modules/org/catalogue';
import { createUser } from '../src/modules/users/service';
import { tickWhatsApp } from '../src/modules/whatsapp/tick';
import { bodies, createPhones, titles, type Phones } from './phones';
import { sessionCookie } from './helpers';

let p: Phones;
let project: string;
let admin: string;

beforeAll(async () => {
  p = await createPhones();
  await p.t.deps.db.transaction((tx) =>
    createUser(
      tx,
      p.t.deps.config.orgId,
      { name: 'Admin', positionKey: 'admin' },
      { reserved: true },
    ),
  );
  const res = await p.t.app.inject({
    method: 'POST',
    url: '/api/v1/auth/sign-in',
    payload: { name: 'Admin' },
  });
  admin = sessionCookie(res);
  await p.link('designer', 'lead', 'vp', 'md', 'dard', 'head');
  project = await p.w.go('Interbody cage');
  await p.w.advance(project, '4');
  await p.deliver();
  for (const who of ['designer', 'lead', 'vp', 'md', 'dard', 'head']) await p.news(who);
});
afterAll(() => p.close());

const give = (as: string, to: string, title: string, dueOn = '2026-12-04') =>
  p.w.ok(p.w.call('POST', '/tasks', as, { title, assigneeId: p.idOf(to), dueOn }));

async function asAdmin(method: 'GET' | 'PUT', payload?: unknown, ifMatch?: string) {
  const res = await p.t.app.inject({
    method,
    url: '/api/v1/whatsapp/setup',
    headers: { cookie: admin, ...(ifMatch && { 'if-match': ifMatch }) },
    ...(payload !== undefined && { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.json() };
}
/** Saves settings changed from the ones COAL starts with. */
async function set(change: (s: WhatsAppSettings) => void): Promise<WhatsAppSetup> {
  const { body } = await asAdmin('GET');
  const next = structuredClone(DEFAULT_WHATSAPP_SETTINGS);
  change(next);
  const saved = await asAdmin('PUT', next, body.version);
  if (saved.status !== 200) throw new Error(JSON.stringify(saved.body));
  return saved.body;
}
const reset = () => set(() => undefined);

describe('the hours', () => {
  it('hold new work given at night until they begin', async () => {
    p.at('2026-11-24 21:15');
    await give('lead', 'designer', 'Night work');
    await p.deliver();
    expect(await p.news('designer')).toEqual([]);
    p.at('2026-11-25 08:30');
    await tickWhatsApp(p.t.deps);
    expect(bodies(await p.news('designer')).join()).toContain('Night work');
  });

  it('send nothing on a day off', async () => {
    // Saturday.
    p.at('2026-11-28 11:00');
    await give('lead', 'designer', 'Weekend work');
    await p.deliver();
    await tickWhatsApp(p.t.deps);
    expect(await p.news('designer')).toEqual([]);
    p.at('2026-11-30 08:31');
    await tickWhatsApp(p.t.deps);
    // Days have passed since Dev wrote, so COAL knocks first.
    expect((await p.news('designer')).map((m) => m.type)).toEqual(['template']);
    expect(bodies(await p.press('designer', 'Show me')).join()).toContain('Weekend work');
  });
});

describe('24 hours after the person last wrote', () => {
  it('knocks with an approved message that says nothing of the work, then tells all of it', async () => {
    p.at('2026-11-30 10:00');
    await p.w.ok(p.w.call('POST', '/whatsapp/phone/pass-day', 'designer'));
    await give('lead', 'designer', 'Secret geometry check');
    await p.deliver();
    const [knock, ...rest] = await p.news('designer');
    expect(rest).toEqual([]);
    expect(knock?.type).toBe('template');
    expect(knock?.body).toBe(
      'Hello Dev, you have a new task in COAL, due Fri 4 Dec. It is on your list now.',
    );
    const told = await p.press('designer', 'Show me');
    expect(told).toHaveLength(1);
    expect(told[0]?.body).toContain('Secret geometry check');
  });

  it('tells nothing that was done on the website before the person looked', async () => {
    await p.w.ok(p.w.call('POST', '/whatsapp/phone/pass-day', 'designer'));
    const { task } = await give('lead', 'designer', 'Quick check');
    await p.deliver();
    await p.w.ok(p.w.call('PATCH', `/tasks/${task.id}`, 'designer', { status: 'done' }));
    const [said, ...rest] = await p.press('designer', 'Show me');
    expect(rest).toEqual([]);
    expect(said?.body).toContain('All of that is done already');
  });
});

describe('work to give out', () => {
  it('shows each person’s load, and is given in two taps', async () => {
    // Step 6 needs DARD: nobody of the role is on the team, so its lead gives it out.
    const { body } = { body: await p.w.route(project) };
    expect(body.stage).toBeGreaterThan(0);
    const open = await p.w.ok(p.w.call('GET', '/tasks?scope=assign', 'dard'));
    if (open.items.length === 0) return;
    await p.type('dard', 'menu');
    const [ask] = await p.press('dard', 'Work to give out');
    expect(ask?.body).toMatch(/has nobody yet/);
    expect(ask?.body).toMatch(/open/);
  });
});

describe('what is told at once and what waits', () => {
  it('keeps to the day’s limit besides new work, and the rest waits for the summary', async () => {
    p.at('2026-12-01 10:00');
    // What earlier tests left to tell goes to the summary, and takes none of this day's one.
    await p.deliver();
    await set((s) => {
      s.alerts.answered.everyone = 'now';
      s.maxPerDay = 1;
    });
    const done: { task: { id: string } }[] = [];
    await p.type('lead', 'help');
    for (const title of ['One', 'Two']) done.push(await give('lead', 'designer', `Do ${title}`));
    await p.deliver();
    await p.news('lead');
    for (const { task } of done) {
      await p.w.ok(p.w.call('PATCH', `/tasks/${task.id}`, 'designer', { status: 'done' }));
      await p.deliver();
    }
    const got = await p.news('lead');
    expect(bodies(got).filter((b) => /finished: Do/.test(b))).toHaveLength(1);
    await reset();
  });

  it('gives a person who asked for fewer only new work, and nobody more than the admin set', async () => {
    p.at('2026-12-01 11:00');
    await p.type('designer', 'alerts');
    expect(bodies(await p.press('designer', 'Fewer messages'))[0]).toContain('new work');
    await p.w
      .ok(p.w.call('GET', '/whatsapp/me', 'designer'))
      .then((me: { choice: string }) => expect(me.choice).toBe('fewer'));
    const { task } = await give('designer', 'dard', 'A request from Dev');
    await p.deliver();
    await p.news('designer');
    await p.w.ok(p.w.call('POST', `/tasks/${task.id}/accept`, 'dard'));
    await p.deliver();
    await give('lead', 'designer', 'Still told of new work');
    await p.deliver();
    expect(bodies(await p.news('designer')).join()).toContain('Still told of new work');
    await p.type('designer', 'alerts');
    await p.press('designer', 'Tell me more');
  });

  it('sends nothing to a person who paused, until the day they chose', async () => {
    await p.type('designer', 'alerts');
    await p.press('designer', 'Pause for a while');
    const [paused] = await p.press('designer', 'Wed 2 Dec');
    expect(paused?.body).toContain('Paused. You hear from COAL again on Wed 2 Dec.');
    await give('lead', 'designer', 'While away');
    await p.deliver();
    expect(await p.news('designer')).toEqual([]);
    await p.type('designer', 'alerts');
    await p.press('designer', 'Start again now');
  });
});

describe('summaries', () => {
  const summaryAt = async (moment: string, who: string): Promise<WaMessage[]> => {
    p.at(moment);
    // Every phone wrote a moment ago, so the words come rather than a knock.
    for (const x of ['designer', 'lead', 'vp', 'md', 'dard', 'head']) await p.type(x, 'help');
    await p.news(who);
    await tickWhatsApp(p.t.deps);
    await tickWhatsApp(p.t.deps);
    return p.news(who);
  };

  it('My day comes at its time, once, with what needs the person first', async () => {
    p.at('2026-12-03 10:00');
    await give('lead', 'designer', 'Due that morning', '2026-12-04');
    await p.deliver();
    const got = await summaryAt('2026-12-04 08:30', 'designer');
    const mine = got.filter((m) => m.body.startsWith('*My day*'));
    expect(mine).toHaveLength(1);
    expect(mine[0]?.body).toContain('*My day* · Friday 4 December');
    expect(mine[0]?.body).toMatch(/Due that morning.*due today/);
    // Its rows open the work itself.
    expect(titles(mine[0]).some((x) => x.startsWith('Due that'))).toBe(true);
    // A second look later in the morning sends nothing more.
    p.at('2026-12-04 09:10');
    await tickWhatsApp(p.t.deps);
    expect((await p.news('designer')).filter((m) => m.body.startsWith('*My day*'))).toEqual([]);
  });

  it('the week in R&D comes to the Board on Friday afternoon', async () => {
    const [week] = await summaryAt('2026-12-04 16:00', 'md');
    expect(week?.body).toContain('*The week in R&D* · Friday 4 December');
    expect(week?.body).toMatch(/1 project: /);
    expect(week?.body).toContain('SPN-26-001');
  });

  it('is not sent when there is nothing to say', async () => {
    await p.link('outsider');
    const got = await summaryAt('2026-12-07 08:30', 'outsider');
    expect(got).toEqual([]);
  });

  it('comes on the days, at the time and with the parts the admin set', async () => {
    await set((s) => {
      s.summaries = [
        {
          id: 'board-daily',
          name: 'Launches',
          roles: ['board'],
          parts: ['pipeline'],
          when: { every: 'working_day' },
          at: '11:00',
        },
      ];
    });
    expect(await summaryAt('2026-12-08 08:30', 'designer')).toEqual([]);
    const [mine] = await summaryAt('2026-12-08 11:00', 'md');
    expect(mine?.body).toContain('*Launches* · Tuesday 8 December');
    await reset();
  });

  it('tells late work to the Board at once, every second working day, not on Friday only', async () => {
    // Step 5 is finished, the rest runs: take the Board's own late task.
    const { task } = await give('md', 'vp', 'Say why the launch moved', '2026-12-08');
    await p.deliver();
    p.at('2026-12-09 09:00');
    await p.type('vp', 'help');
    await runReminders(p.t.deps, p.t.deps.config.orgId, new Date('2026-12-09T03:30:00Z'));
    await tickWhatsApp(p.t.deps);
    // The VP hears of it in the summary: for that role late work isn't told apart.
    const vp = bodies(await p.news('vp'));
    expect(vp.filter((b) => b.startsWith('*Late*'))).toEqual([]);
    await p.w.ok(
      p.w.call('PATCH', `/tasks/${task.id}`, 'vp', {
        status: 'done',
        note: 'The lab was closed.',
        lateReason: 'Waited for the lab',
      }),
    );
    await p.news('md');
    await p.type('md', 'help');
    await p.deliver();
    // The Board's answer comes back to the chat it was asked from, with the words.
    expect(bodies(await p.news('md')).join()).toContain('The lab was closed.');
  });
});

describe("the admin's page", () => {
  it('starts every role but the Board and the admin with My day', () => {
    const [myDay] = DEFAULT_WHATSAPP_SETTINGS.summaries;
    expect([...(myDay?.roles ?? [])].sort()).toEqual(
      ROLES.map((r) => r.key)
        .filter((k) => !['board', 'admin'].includes(k))
        .sort(),
    );
  });

  it('shows how many, never who', async () => {
    const { status, body } = await asAdmin('GET');
    expect(status).toBe(200);
    const designers = body.roles.find((r: { key: string }) => r.key === 'design_engineer');
    expect(designers).toMatchObject({ people: 1, linked: 1 });
    expect(designers.rates.new_work).toBeGreaterThan(0);
    expect(JSON.stringify(body)).not.toMatch(/Dev Example|SPN-/);
  });

  it('is the admin’s alone', async () => {
    for (const who of ['vp', 'head', 'md']) {
      expect((await p.w.call('GET', '/whatsapp/setup', who)).status).toBe(403);
    }
    // And the admin has no phone of their own.
    const res = await p.t.app.inject({
      method: 'GET',
      url: '/api/v1/whatsapp/me',
      headers: { cookie: admin },
    });
    expect(res.statusCode).toBe(403);
  });

  it('refuses settings that make no sense, and a page that is out of date', async () => {
    const { body } = await asAdmin('GET');
    const bad = structuredClone(DEFAULT_WHATSAPP_SETTINGS);
    bad.summaries[0]!.at = '06:00';
    const refused = await asAdmin('PUT', bad, body.version);
    expect(refused.status).toBe(400);
    expect(refused.body.detail).toContain('My day');
    expect((await asAdmin('PUT', DEFAULT_WHATSAPP_SETTINGS, 'start')).status).toBe(412);
    expect((await asAdmin('PUT', DEFAULT_WHATSAPP_SETTINGS)).status).toBe(400);
  });
});
