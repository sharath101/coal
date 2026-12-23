import { addWorkingDays, deviationHref, makeCalendar } from '@coal/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_ORG_ID } from '../src/core/config';
import { OutboxDispatcher } from '../src/modules/events/dispatcher';
import { SUBSCRIPTIONS } from '../src/modules/events/subscriptions';
import { runReminders } from '../src/modules/notifications/reminders';
import { createTestApp, type TestApp } from './helpers';
import { createWorld, type World } from './world';

let t: TestApp;
let w: World;
beforeAll(async () => {
  t = await createTestApp();
  w = await createWorld(t);
});
afterAll(async () => {
  await t?.close();
});

const call = (...args: Parameters<World['call']>) => w.call(...args);
const ok = (res: Promise<{ status: number; body: any }>) => w.ok(res);
const drain = () => new OutboxDispatcher(t.deps.db, SUBSCRIPTIONS).drain();
const inbox = async (as: string, query = '') =>
  (await ok(call('GET', `/notifications?limit=100${query}`, as))) as {
    items: any[];
    unread: number;
  };
const texts = async (as: string) => (await inbox(as)).items.map((n) => n.body as string);
const cal = makeCalendar();
/** Midday in India on a date: the instant the reminders run at. */
const noon = (date: string) => new Date(`${date}T06:30:00Z`);
const fresh = (name: string) => `${name} ${Math.random().toString(36).slice(2, 7)}`;

/** The VP gives the Head's work at step 1 to one of the two Heads (it waits for the VP, P164). */
async function give(projectId: string, to: string) {
  const task = (await w.stepOf(projectId, '1')).tasks.find(
    (x: any) => x.title.startsWith('Work on') && x.mayAssign,
  );
  return ok(call('POST', `/tasks/${task.id}/assign`, 'vp', { assigneeId: w.who[to]!.user.id }));
}

describe('work messages', () => {
  it('tells each person their part, written from the route template', async () => {
    const id = await w.go(fresh('Messages'));
    await drain();
    const lead = await inbox('lead');
    const own = lead.items.find((n) => n.projectId === id && n.stepKey === '1');
    // Step 1 waits only for the idea, which has no document, so it takes nothing as input.
    expect(own.body).toMatch(
      /^Your part on SPN-\d\d-\d+: step 1, Project inception, with the Spine Lead\. The VP signs\. Due \d+ \w{3}\. Input: none\.$/,
    );
    expect(own.link).toBe(`/projects/${id}?step=1`);
    expect(own.kind).toBe('work_message');
    expect(own.readAt).toBeNull();

    // Step 2 is the R&D Ops person's.
    expect((await texts('ops')).some((b) => b.includes('step 2, Market study'))).toBe(true);
    // Two people hold the Head's role, so its work waits for the VP to say whose it is (P164):
    // the VP is told, and neither Head yet.
    const toAssign = (await inbox('vp')).items.find(
      (n) => n.projectId === id && n.stepKey === '1' && n.title.startsWith('To assign: '),
    );
    expect(toAssign.body).toMatch(
      /^R&D Head work on SPN-\d\d-\d+ waits for you to give to one of your people\. Due \d+ \w{3}\.$/,
    );
    expect(toAssign.link).toBe('/tasks?scope=assign');
    for (const as of ['head', 'head2']) {
      expect((await texts(as)).some((b) => b.includes('step 1, Project inception'))).toBe(false);
    }
    // Given to one Head, they hear their part, and are the project's Head from then on.
    await give(id, 'head');
    await drain();
    expect((await texts('head')).some((b) => b.includes('step 1, Project inception'))).toBe(true);
    // Nobody is told about work that isn't theirs.
    expect((await texts('designer')).some((b) => b.includes('step 1,'))).toBe(false);

    // A step's input is the documents of the steps it waits for, as the Documents page names them.
    await w.finish(id, '1');
    await w.finish(id, '2');
    await drain();
    const proposal = (await texts('head')).find((b) => b.includes('step 3, Project proposal'));
    expect(proposal).toContain('Input: Project Initiation Document; Market Research Survey.');
  });

  it('tells the person a task was moved away from that it is no longer theirs', async () => {
    const id = await w.go(fresh('Moved'));
    await give(id, 'head');
    await give(id, 'head2');
    await drain();
    const moved = (await inbox('head')).items.find(
      (n) => n.projectId === id && n.title.startsWith('Given to Hana Example: '),
    );
    expect(moved.body).toBe('This is no longer yours: it was given to Hana Example.');
    expect(moved.link).toBe(`/projects/${id}?step=1`);
    expect((await inbox('head2')).items.some((n) => n.projectId === id && n.stepKey === '1')).toBe(
      true,
    );
    // The VP, who moved it, is told nothing about their own act.
    expect((await inbox('vp')).items.some((n) => n.title.startsWith('Given to '))).toBe(false);
  });

  it('sends a notification once, however often the events are delivered', async () => {
    const id = await w.go(fresh('Once'));
    await drain();
    const first = (await inbox('lead')).items.filter((n) => n.projectId === id).length;
    expect(first).toBeGreaterThan(0);
    await drain();
    expect((await inbox('lead')).items.filter((n) => n.projectId === id).length).toBe(first);
  });

  it('asks the signer to sign, and tells the doers when work is returned', async () => {
    const id = await w.go(fresh('Sign and return'));
    await w.attach(id, '2');
    await ok(call('POST', `/projects/${id}/steps/2/submit`, 'ops'));
    await drain();
    expect(
      (await texts('vp')).some((b) =>
        /^Your signature is needed on SPN-\d\d-\d+: step 2, Market study\. Please sign by \d+ \w{3}\.$/.test(
          b,
        ),
      ),
    ).toBe(true);

    await ok(
      call('POST', `/projects/${id}/steps/2/return`, 'vp', { comment: 'Please redo the sizing.' }),
    );
    await drain();
    const returned = (await inbox('ops')).items.find((n) => n.title === 'Step 2 was returned');
    expect(returned.kind).toBe('alert');
    expect(returned.body).toContain('was returned for rework');
    // The comment is content: the message doesn't carry it.
    expect(returned.body).not.toContain('sizing');
  });

  it('tells the team about checkpoints, holds and drops', async () => {
    const id = await w.go(fresh('Team news'));
    await ok(call('POST', `/projects/${id}/hold`, 'vp', { reason: 'Waiting for funds.' }));
    await ok(call('POST', `/projects/${id}/resume`, 'vp', { reason: 'Funds arrived.' }));
    await w.advance(id, '4');
    await ok(call('POST', `/projects/${id}/drop`, 'vp', { reason: 'Not needed.' }));
    await drain();
    const seen = await texts('designer');
    expect(seen.some((b) => /is on hold\.$/.test(b))).toBe(true);
    expect(seen.some((b) => /is running again\.$/.test(b))).toBe(true);
    expect(seen.some((b) => /the decision at step 4, Board approval, is recorded/.test(b))).toBe(
      true,
    );
    expect(seen.some((b) => /has been dropped\.$/.test(b))).toBe(true);
    // A person who isn't on the team isn't told.
    expect((await texts('outsider')).length).toBe(0);
  });

  it('asks the next role up to review a deviation, and tells the person named', async () => {
    const id = await w.go(fresh('Deviation news'));
    const task = (await w.stepOf(id, '2')).tasks[0];
    await ok(
      call('POST', '/deviations', 'ops', {
        taskId: task.id,
        reasonCode: 'test_lab_delay',
        reasonText: 'The lab is booked.',
        causeType: 'person',
        causeUserId: w.who.dard!.user.id,
        newDate: addWorkingDays(cal, new Date().toISOString().slice(0, 10), 5),
      }),
    );
    await drain();
    expect(
      (await texts('lead')).some((b) =>
        /^Om Example gave a new date, \d+ \w{3}, for step 2, Market study/.test(b),
      ),
    ).toBe(true);
    const dard = await texts('dard');
    expect(dard.some((b) => b.includes('named you as the cause'))).toBe(true);
    // The explanation is content: the message to the person named doesn't carry it.
    expect(dard.some((b) => b.includes('booked'))).toBe(false);
    // Both open the record itself, where it is confirmed or commented on, not the step (P168).
    const [dev] = (await ok(call('GET', `/deviations?filter[project]=${id}`, 'lead'))).items;
    for (const as of ['lead', 'dard']) {
      const news = (await inbox(as)).items.find(
        (n) => n.projectId === id && n.eventType === 'deviation.recorded',
      );
      expect(news?.link, as).toBe(deviationHref(id, dev.id));
    }
  });
});

describe('reading notifications', () => {
  it('marks one, or all, as read, and only for the person they were sent to', async () => {
    await w.go(fresh('Reading'));
    await drain();
    const before = await inbox('lead');
    expect(before.unread).toBeGreaterThan(1);
    const one = before.items[0];
    expect((await call('POST', `/notifications/${one.id}/read`, 'vp')).status).toBe(403);
    const read = await ok(call('POST', `/notifications/${one.id}/read`, 'lead'));
    expect(read.readAt).toBeTruthy();
    expect((await inbox('lead')).unread).toBe(before.unread - 1);
    expect((await inbox('lead', '&filter[unread]=true')).items.every((n) => !n.readAt)).toBe(true);

    const all = await ok(call('POST', '/notifications/read-all', 'lead'));
    expect(all.marked).toBe(before.unread - 1);
    expect((await inbox('lead')).unread).toBe(0);
    expect((await call('GET', '/notifications', null)).status).toBe(401);
  });

  it('pages through a long list without skipping any', async () => {
    const seen = new Set<string>();
    let cursor = '';
    let pages = 0;
    do {
      const page = await ok(call('GET', `/notifications?limit=3${cursor}`, 'lead'));
      for (const n of page.items) {
        expect(seen.has(n.id)).toBe(false);
        seen.add(n.id);
      }
      cursor = page.nextCursor ? `&cursor=${page.nextCursor}` : '';
      pages += 1;
    } while (cursor && pages < 50);
    expect(seen.size).toBe((await inbox('lead')).items.length);
  });
});

describe('reminders and escalation', () => {
  /** A project, and the date its step-1 task is due. */
  async function project() {
    const id = await w.go(fresh('Reminders'));
    const task = (await w.stepOf(id, '2')).tasks[0];
    return { id, task, due: task.dueOn as string };
  }
  const sent = async (as: string, id: string, kind: string) =>
    (await inbox(as)).items.filter((n) => n.projectId === id && n.kind === kind);
  /** Step 1 and 2a are due sooner than step 2, so the tests look at step 2's messages only. */
  const onStep2 = async (as: string, id: string, kind: string) =>
    (await sent(as, id, kind)).filter((n) => n.stepKey === '2');

  it('reminds two working days before, on the due date, and escalates when late', async () => {
    const { id, due } = await project();
    await runReminders(t.deps, DEFAULT_ORG_ID, noon(addWorkingDays(cal, due, -3)));
    expect(await onStep2('ops', id, 'reminder')).toHaveLength(0);

    // Two working days before: the person whose task it is.
    await runReminders(t.deps, DEFAULT_ORG_ID, noon(addWorkingDays(cal, due, -2)));
    const soon = await onStep2('ops', id, 'reminder');
    expect(soon).toHaveLength(1);
    expect(soon[0].body).toMatch(
      /^Reminder: step 2, Market study, on SPN-\d\d-\d+ is due \d+ \w{3}\.$/,
    );
    // The same reminder isn't sent twice.
    expect(await runReminders(t.deps, DEFAULT_ORG_ID, noon(addWorkingDays(cal, due, -2)))).toBe(0);

    // On the due date: the person, and the step's signer.
    await runReminders(t.deps, DEFAULT_ORG_ID, noon(due));
    expect(
      (await onStep2('ops', id, 'reminder')).some((n) => n.title === 'Step 2 is due today'),
    ).toBe(true);
    expect(
      (await onStep2('vp', id, 'reminder')).some((n) => n.title === 'Step 2 is due today'),
    ).toBe(true);

    // Two working days late: the next role up. Five: the Head and the VP's exception list.
    await runReminders(t.deps, DEFAULT_ORG_ID, noon(addWorkingDays(cal, due, 2)));
    const ladder = await onStep2('lead', id, 'escalation');
    expect(ladder).toHaveLength(1);
    expect(ladder[0].body).toMatch(
      /^Om Example is 2 working days late on step 2, Market study, of SPN-/,
    );
    expect(await onStep2('vp', id, 'escalation')).toHaveLength(0);

    await runReminders(t.deps, DEFAULT_ORG_ID, noon(addWorkingDays(cal, due, 5)));
    for (const as of ['head', 'head2', 'vp']) {
      const list = await onStep2(as, id, 'escalation');
      expect(
        list.some((n) => n.title === 'On the exception list: step 2'),
        as,
      ).toBe(true);
    }
  });

  it('reminds the lead of work nobody has yet, and tells the people above when it is late', async () => {
    // Two Heads, so the Head's work at step 1 waits for the VP to give to one of them (P164).
    const id = await w.go(fresh('Unassigned'));
    const task = (await w.stepOf(id, '1')).tasks.find((x: any) => x.queueRole?.key === 'rd_head');
    const due = task.dueOn as string;
    const onStep1 = async (as: string, kind: string) =>
      (await sent(as, id, kind)).filter((n) => n.stepKey === '1');

    await runReminders(t.deps, DEFAULT_ORG_ID, noon(addWorkingDays(cal, due, -2)));
    const soon = await onStep1('vp', 'reminder');
    expect(soon).toHaveLength(1);
    expect(soon[0].title).toBe('Still to assign: step 1');
    expect(soon[0].body).toMatch(
      /^R&D Head work on step 1, Project inception, of SPN-\d\d-\d+ is due \d+ \w{3} and nobody has it yet\. Give it to one of your people\.$/,
    );
    expect(soon[0].link).toBe('/tasks?scope=assign');
    // Neither Head is reminded of work that is not theirs yet.
    expect(await onStep1('head', 'reminder')).toHaveLength(0);

    await runReminders(t.deps, DEFAULT_ORG_ID, noon(due));
    expect((await onStep1('vp', 'reminder')).some((n) => n.body.includes('is due today'))).toBe(
      true,
    );

    // Two working days late: the people above the lead. Five: the exception list.
    await runReminders(t.deps, DEFAULT_ORG_ID, noon(addWorkingDays(cal, due, 2)));
    const above = await onStep1('md', 'escalation');
    expect(above).toHaveLength(1);
    expect(above[0].title).toBe('Not assigned yet: step 1');
    expect(above[0].body).toMatch(
      /is 2 working days late and nobody has it yet\. Vera Example gives it to someone\.$/,
    );
    await runReminders(t.deps, DEFAULT_ORG_ID, noon(addWorkingDays(cal, due, 5)));
    for (const as of ['head', 'head2', 'vp']) {
      expect(
        (await onStep1(as, 'escalation')).some((n) => n.title === 'On the exception list: step 1'),
        as,
      ).toBe(true);
    }
  });

  it('sends nothing on a day off, or for a project on hold', async () => {
    const { id, due } = await project();
    const sunday = new Date(noon(due).getTime());
    while (sunday.getUTCDay() !== 0) sunday.setUTCDate(sunday.getUTCDate() + 1);
    expect(await runReminders(t.deps, DEFAULT_ORG_ID, sunday)).toBe(0);

    await ok(call('POST', `/projects/${id}/hold`, 'vp', { reason: 'Paused.' }));
    await runReminders(t.deps, DEFAULT_ORG_ID, noon(due));
    expect(await sent('ops', id, 'reminder')).toHaveLength(0);
  });

  it('reminds a signer, and tells the people who asked when a VP signature is overdue', async () => {
    const id = await w.go(fresh('Signature wait'));
    await w.attach(id, '2');
    await ok(call('POST', `/projects/${id}/steps/2/submit`, 'ops'));
    const signTask = (await ok(call('GET', '/tasks?limit=100', 'vp'))).items.find(
      (x: any) => x.kind === 'sign' && x.subject?.id === id,
    );
    expect(signTask.dueOn).toBeTruthy();
    await runReminders(t.deps, DEFAULT_ORG_ID, noon(signTask.dueOn));
    expect((await sent('vp', id, 'reminder')).some((n) => n.title.includes('waiting'))).toBe(true);

    // Two working days past due: reminded again, and the requester is told. Nothing goes above the VP.
    await runReminders(t.deps, DEFAULT_ORG_ID, noon(addWorkingDays(cal, signTask.dueOn, 2)));
    expect(
      (await sent('ops', id, 'alert')).some((n) => n.title.includes('signature request')),
    ).toBe(true);
    expect(await sent('md', id, 'escalation')).toHaveLength(0);
  });
});

describe('reminding the signers', () => {
  it('shows the doers who a handed-in step waits on, and lets them remind the signers once a day', async () => {
    const id = await w.go(fresh('Board wait'));
    await w.advance(id, '3');
    await w.attach(id, '4');
    await ok(call('POST', `/projects/${id}/steps/4/submit`, 'vp'));

    const step = await w.stepOf(id, '4', 'vp');
    expect(step.withSigners).toMatchObject({
      signer: { key: 'board', name: 'Board' },
      pending: [{ name: 'Mira Example' }, { name: 'Chet Example' }],
      queued: false,
      daysLate: 0,
      lastReminder: null,
      remindedToday: false,
    });
    expect(step.actions.remind).toBe(true);
    // The VP's own task waits on the Board, and says so.
    const mine = (await ok(call('GET', '/tasks?limit=100', 'vp'))).items.find(
      (x: any) => x.subject?.id === id && x.stepKey === '4' && x.kind === 'work',
    );
    expect(mine).toMatchObject({ status: 'waiting', daysLate: 0 });
    expect(mine.waitingOn.pending.map((p: any) => p.name)).toEqual([
      'Mira Example',
      'Chet Example',
    ]);

    // Only the doers may remind: not the signers, nor anyone else.
    for (const as of ['md', 'head', 'designer']) {
      expect((await call('POST', `/projects/${id}/steps/4/remind`, as)).status, as).toBe(403);
    }
    // Step 5 is the Lead's, and it is not with its signer.
    expect((await call('POST', `/projects/${id}/steps/5/remind`, 'lead')).body.code).toBe(
      'NOT_WITH_SIGNERS',
    );

    // One member signs; only the other is still to sign, and only they are reminded.
    await ok(call('POST', `/projects/${id}/steps/4/approve`, 'md'));
    const reminded = await ok(call('POST', `/projects/${id}/steps/4/remind`, 'vp'));
    expect(reminded.reminded.map((p: any) => p.name)).toEqual(['Chet Example']);
    await drain();
    const toCeo = (await inbox('ceo')).items.filter(
      (n) => n.projectId === id && n.eventType === 'signature.reminded',
    );
    expect(toCeo).toHaveLength(1);
    expect(toCeo[0]).toMatchObject({
      kind: 'reminder',
      title: 'Vera Example reminded you to sign off step 4',
      link: `/projects/${id}?step=4`,
    });
    expect(toCeo[0].body).toMatch(
      /^A signature on SPN-\d\d-\d+, step 4, Board approval, has waited \d+ working days\.$/,
    );
    expect(
      (await inbox('md')).items.some(
        (n) => n.projectId === id && n.eventType === 'signature.reminded',
      ),
    ).toBe(false);

    // Once a day: the second is refused, and everyone sees who reminded them.
    const again = await call('POST', `/projects/${id}/steps/4/remind`, 'vp');
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('ALREADY_REMINDED');
    const after = await w.stepOf(id, '4', 'vp');
    expect(after.withSigners).toMatchObject({
      pending: [{ name: 'Chet Example' }],
      remindedToday: true,
      lastReminder: { by: { name: 'Vera Example' } },
    });
    expect(after.actions.remind).toBe(false);

    // Days later the Board is late: that is theirs, so the step asks the VP for no reason, and the
    // VP may remind them again.
    const real = t.deps.now;
    t.deps.now = () => new Date(Date.now() + 10 * 86_400_000);
    try {
      const late = await w.stepOf(id, '4', 'vp');
      expect(late.daysLate).toBeGreaterThan(0);
      expect(late.needsDeviation).toBe(false);
      expect(late.withSigners.daysLate).toBeGreaterThan(0);
      expect(late.withSigners.remindedToday).toBe(false);
      await ok(call('POST', `/projects/${id}/steps/4/remind`, 'vp'));
    } finally {
      t.deps.now = real;
    }
  });
});

describe('the live stream', () => {
  it('needs a session, and sends hints, never content', async () => {
    const address = await t.app.listen({ host: '127.0.0.1', port: 0 });
    const anonymous = await fetch(`${address}/api/v1/stream`);
    expect(anonymous.status).toBe(401);
    await anonymous.body?.cancel();

    const abort = new AbortController();
    const res = await fetch(`${address}/api/v1/stream`, {
      headers: { cookie: w.who.lead!.cookie },
      signal: abort.signal,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let text = '';
    const readUntil = async (needle: string, ms: number) => {
      const deadline = Date.now() + ms;
      while (!text.includes(needle) && Date.now() < deadline) {
        const next = await Promise.race([
          reader.read(),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 200)),
        ]);
        if (next && !next.done) text += decoder.decode(next.value);
      }
      return text.includes(needle);
    };
    expect(await readUntil(': connected', 3000)).toBe(true);
    // Give the listener time to start before something changes.
    await new Promise((resolve) => setTimeout(resolve, 500));

    await w.go(fresh('Live'));
    await drain();
    expect(await readUntil('"type":"notification"', 5000)).toBe(true);
    expect(await readUntil('"type":"widgets"', 5000)).toBe(true);
    // Only hints: no titles, no names, no project codes.
    expect(text).not.toMatch(/SPN-|Project inception|Leela/);
    abort.abort();
    await reader.cancel().catch(() => undefined);
  });
});
