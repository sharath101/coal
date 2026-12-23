import type { MyWhatsApp } from '@coal/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { auditEvents } from '../src/modules/audit/tables';
import { bodies, createPhones, titles, type Phones } from './phones';

let p: Phones;
beforeAll(async () => {
  p = await createPhones();
});
afterAll(() => p.close());

describe('linking a phone', () => {
  it('tells a phone nobody linked nothing, and only once a day', async () => {
    expect(bodies(await p.type('pme', 'hello, who is this?'))).toEqual([
      'This number does not take messages.',
    ]);
    expect(await p.type('pme', 'Is this COAL at Jayon?')).toEqual([]);
  });

  it('takes a code sent by the phone, and a yes on the website', async () => {
    const start = await p.w.ok(p.w.call('POST', '/whatsapp/link', 'lead'));
    expect(start.text).toMatch(/^LINK [A-Z2-9]{6}$/);
    // Nothing is linked until the phone sends it, whoever says yes.
    expect((await p.w.call('POST', '/whatsapp/link/confirm', 'lead')).status).toBe(400);
    const [question] = await p.type('lead', start.text);
    expect(question?.body).toContain('Is this you, Leela?');
    // Still not linked: the person has to say so where they are signed in.
    expect((await p.phone('lead')).linked).toBe(false);
    const me: MyWhatsApp = await p.w.ok(p.w.call('GET', '/whatsapp/me', 'lead'));
    expect(me.state).toBe('answered');

    const linked: MyWhatsApp = await p.w.ok(p.w.call('POST', '/whatsapp/link/confirm', 'lead'));
    expect(linked.state).toBe('linked');
    const [welcome] = await p.news('lead');
    expect(welcome?.body).toContain('Welcome, Leela.');
    expect(titles(welcome)).toContain('Work to give out');
  });

  it('works once: a used, old or replaced code links nothing', async () => {
    const first = await p.w.ok(p.w.call('POST', '/whatsapp/link', 'designer'));
    const second = await p.w.ok(p.w.call('POST', '/whatsapp/link', 'designer'));
    await p.type('designer', first.text);
    expect((await p.w.call('POST', '/whatsapp/link/confirm', 'designer')).status).toBe(400);
    p.at('2026-11-24 10:11');
    await p.type('designer', second.text);
    expect((await p.w.call('POST', '/whatsapp/link/confirm', 'designer')).status).toBe(400);
  });

  it('is on record, without the code', async () => {
    const rows = await p.t.deps.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, 'whatsapp.linked'));
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toMatch(/LINK/);
  });

  it('ends with "stop", on the phone or on the website', async () => {
    await p.link('qa');
    const [bye] = await p.type('qa', 'Stop');
    expect(bye?.body).toContain('This phone is unlinked');
    expect((await p.phone('qa')).linked).toBe(false);
    await p.link('qa');
    await p.w.ok(p.w.call('DELETE', '/whatsapp/link', 'qa'));
    expect((await p.phone('qa')).linked).toBe(false);
  });

  it('is not for the admin, and there is no phone page for someone else’s phone', async () => {
    const res = await p.t.app.inject({ method: 'GET', url: '/api/v1/whatsapp/me' });
    expect(res.statusCode).toBe(401);
    const [mine] = (await p.phone('lead')).messages;
    const other = await p.w.call('POST', '/whatsapp/phone/messages', 'pme', {
      tap: { messageId: mine!.id, buttonId: 'menu' },
    });
    expect(other.status).toBe(404);
  });
});

describe('new work', () => {
  let project: string;
  beforeAll(async () => {
    p.at('2026-11-24 11:00');
    await p.link('designer', 'head', 'dard');
    project = await p.w.go('Interbody cage');
    await p.deliver();
  });

  const giveTask = (as: string, body: object) =>
    p.w.ok(
      p.w.call('POST', '/tasks', as, {
        title: 'Rerun the FEA with 3 mm walls',
        dueOn: '2026-12-01',
        ...body,
      }),
    );

  it('is a message each time it is given, and is mine at once: nothing to accept', async () => {
    await p.news('designer');
    await giveTask('lead', { assigneeId: p.idOf('designer') });
    await p.deliver();
    await giveTask('lead', { assigneeId: p.idOf('designer'), title: 'Check the drawing' });
    await p.deliver();
    const got = await p.news('designer');
    expect(got).toHaveLength(2);
    expect(got[0]?.body).toContain('*New task from Leela Example*');
    expect(got[0]?.body).toContain('Rerun the FEA with 3 mm walls');
    expect(got[0]?.body).toContain('Due Tue 1 Dec');
    expect(titles(got[0])).toEqual(['Show details']);
  });

  it('asks to accept only what someone outside my line asks of me', async () => {
    await p.news('designer');
    await giveTask('dard', { assigneeId: p.idOf('designer'), title: 'Send me the hole sizes' });
    await p.deliver();
    const [asked] = await p.news('designer');
    expect(asked?.body).toContain('*Dina Example asks you*');
    expect(titles(asked)).toEqual(['Accept', 'Decline', 'Show details']);
    const [done] = await p.press('designer', 'Accept');
    expect(done?.body).toContain('It is your task now');
    const mine = await p.w.ok(p.w.call('GET', '/tasks', 'designer'));
    const task = mine.items.find((x: { title: string }) => x.title === 'Send me the hole sizes');
    expect(task.request.state).toBe('accepted');
  });

  it('declines with a reason the person types, and nothing on "never mind"', async () => {
    await giveTask('dard', { assigneeId: p.idOf('designer'), title: 'Make a poster' });
    await p.deliver();
    await p.press('designer', 'Decline');
    expect(bodies(await p.press('designer', 'Never mind'))).toEqual(['Fine. Nothing was changed.']);
    await p.press('designer', 'Decline');
    const [said] = await p.type('designer', 'Not my job, ask the graphics designer');
    expect(said?.body).toBe('Declined. Dina Example is told why.');
    const closed = await p.w.ok(p.w.call('GET', '/tasks?scope=sent&filter[status]=closed', 'dard'));
    expect(closed.items[0].request.declineReason).toContain('graphics designer');
  });

  it('is marked done in two taps, and whoever gave it hears', async () => {
    const mine = await p.w.ok(p.w.call('GET', '/tasks', 'designer'));
    const task = mine.items.find((x: { title: string }) => x.title === 'Check the drawing');
    const told = (await p.phone('designer')).messages.find((m) =>
      m.message?.body.includes('Check the drawing'),
    );
    await p.tap('designer', told!.id, `task:${task.id}`);
    const [sure] = await p.press('designer', 'Mark it done');
    expect(sure?.body).toBe('Mark “Check the drawing” as done? Leela Example is told.');
    expect(bodies(await p.press('designer', 'Yes, done'))).toEqual([
      'Done. Leela Example is told.',
    ]);
    expect((await p.w.ok(p.w.call('GET', `/tasks/${task.id}`, 'designer'))).status).toBe('done');
  });

  it('says so when it was dealt with on the website meanwhile', async () => {
    const [again] = await p.press('designer', 'Yes, done');
    expect(again?.body).toBe('This task is already closed.');
  });

  it('is told once for one thing that opened several steps', async () => {
    await p.w.advance(project, '4');
    await p.deliver();
    await p.news('lead');
    await p.w.finish(project, '5');
    await p.deliver();
    const got = await p.news('lead');
    const work = got.filter((m) => /new tasks|New work/.test(m.body));
    expect(work).toHaveLength(1);
    expect(work[0]?.body).toMatch(/\*2 new tasks\*/);
  });
});

describe('an unexpected failure', () => {
  it('is written down without a word of what it was about', async () => {
    const { noteFailure } = await import('../src/modules/whatsapp/talk');
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    noteFailure('answering a message', new Error('Failed query: params: secret geometry'));
    expect(log).toHaveBeenCalledOnce();
    expect(String(log.mock.calls[0]?.[0])).toMatch(/answering a message failed \(Error\)/);
    expect(String(log.mock.calls[0]?.[0])).not.toContain('secret geometry');
    log.mockRestore();
  });
});
