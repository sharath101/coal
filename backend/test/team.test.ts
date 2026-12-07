import { dateOfInstant } from '@coal/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from './helpers';
import { createWorld, type World } from './world';

/**
 * My team (docs/my-team.md, P153): the org chart decides whose record a person may open, the
 * numbers are counted from the records, and a task's words show only to whoever may read them.
 */
let t: TestApp;
let w: World;
// A Monday, so the days that follow are working days.
const START = new Date('2027-03-01T06:30:00Z');
const clock = { now: START };

beforeAll(async () => {
  t = await createTestApp({}, { now: () => clock.now });
  w = await createWorld(t);
});
afterAll(async () => {
  await t?.close();
});

const call = (...args: Parameters<World['call']>) => w.call(...args);
const ok = (res: Promise<{ status: number; body: any }>) => w.ok(res);
const fresh = (name: string) => `${name} ${Math.random().toString(36).slice(2, 7)}`;
const id = (as: string) => w.who[as]!.user.id;
const at = (days: number) => new Date(START.getTime() + days * 24 * 3_600_000);
const day = (days: number) => dateOfInstant(at(days));
const team = (as: string, query = '') => call('GET', `/team${query}`, as);
const record = (as: string, of: string, query = '') =>
  call('GET', `/team/people/${id(of)}${query}`, as);
const work = async (as: string, of: string, list: string) =>
  (await ok(call('GET', `/team/people/${id(of)}/work?list=${list}`, as))).items as any[];
const give = (as: string, body: Record<string, unknown>) => ok(call('POST', '/tasks', as, body));
const done = (as: string, taskId: string, body: Record<string, unknown> = {}) =>
  ok(call('PATCH', `/tasks/${taskId}`, as, { status: 'done', ...body }));
const names = (people: any[]) => people.map((p) => p.person.name);

describe('whose team, and whose record', () => {
  it('says in my profile whether my box leads people', async () => {
    const hasTeam = async (as: string) => (await ok(call('GET', '/me', as))).hasTeam;
    for (const as of ['md', 'ceo', 'vp', 'head', 'lead', 'dard', 'ops', 'pme']) {
      expect(await hasTeam(as), as).toBe(true);
    }
    for (const as of ['designer', 'aems', 'qc', 'qa', 'outsider']) {
      expect(await hasTeam(as), as).toBe(false);
    }
  });

  it('shows the people who report to me, and everyone below them one level at a time', async () => {
    const head = await ok(team('head'));
    expect(head.of.name).toBe('Hari Example');
    expect(head.chain.map((p: any) => p.name)).toEqual(['Hari Example']);
    // The Leads and the managers report to the Head; a design engineer reports to their Lead.
    expect(names(head.members)).toEqual(
      expect.arrayContaining([
        'Leela Example',
        'Lena Example',
        'Dina Example',
        'Om Example',
        'Pia Example',
        'Asha Example',
      ]),
    );
    expect(names(head.members)).not.toContain('Dev Example');
    expect(names(head.members)).not.toContain('Quin Example');
    // Everyone below is counted at the top, and under the person they report to.
    expect(head.totals.people).toBe(8);
    const leela = head.members.find((m: any) => m.person.name === 'Leela Example');
    expect(leela.team).toMatchObject({ people: 1 });
    expect(head.members.find((m: any) => m.person.name === 'Asha Example').team).toBeNull();

    // One level down: opening a Lead shows the Lead's people, and the way back up.
    const below = await ok(team('head', `?of=${id('lead')}`));
    expect(names(below.members)).toEqual(['Dev Example']);
    expect(below.chain.map((p: any) => p.name)).toEqual(['Hari Example', 'Leela Example']);
  });

  it('follows the chart alone: a Lead’s team is their own line’s people', async () => {
    const lead = await ok(team('lead'));
    expect(names(lead.members)).toEqual(['Dev Example']);
    // Om is on the Lead's projects, and reports to the Head: not the Lead's to appraise.
    await w.go(fresh('On the Lead’s line'));
    expect((await record('lead', 'ops')).status).toBe(403);
    expect((await team('lead', `?of=${id('ops')}`)).status).toBe(403);
    expect((await team('lead', `?of=${id('dard')}`)).status).toBe(403);
    expect(names((await ok(team('leadOther'))).members)).toEqual([]);
    expect(names((await ok(team('dard'))).members)).toEqual(['Quin Example']);
  });

  it('puts the Board above the VP, by name, and nobody outside the chart in a team', async () => {
    for (const as of ['md', 'ceo']) {
      const board = await ok(team(as));
      expect(names(board.members), as).toEqual(['Vera Example']);
      // Everyone under the VP, never the other Board member or another department.
      // The VP, both Heads of the test world, and the eight people under them.
      expect(board.totals.people, as).toBe(11);
      expect((await record(as, 'designer')).status, as).toBe(200);
      expect((await record(as, 'qa')).status, as).toBe(403);
    }
    expect((await record('md', 'ceo')).status).toBe(403);
    const down = await ok(record('md', 'designer'));
    // The test world has two Heads: the line shown goes through the first by name.
    expect(down.chain.map((p: any) => p.name)).toEqual([
      'Mira Example',
      'Vera Example',
      'Hana Example',
      'Leela Example',
      'Dev Example',
    ]);
  });

  it('opens a record to the person and to the people above them, and to nobody else', async () => {
    const mine = await ok(record('designer', 'designer'));
    expect(mine).toMatchObject({
      isMe: true,
      hasTeam: false,
      person: { name: 'Dev Example' },
      reportsTo: { name: 'Leela Example', positionTitle: 'R&D Lead' },
      period: '3m',
    });
    expect(mine.chain.map((p: any) => p.name)).toEqual(['Dev Example']);
    for (const as of ['lead', 'head', 'vp', 'md']) {
      expect((await record(as, 'designer')).status, as).toBe(200);
    }
    // A peer, another line's Lead, a manager of another team, someone below, another department.
    for (const as of ['leadOther', 'dard', 'ops', 'qc', 'qa', 'outsider']) {
      const refused = await record(as, 'designer');
      expect(refused.status, as).toBe(403);
      expect(refused.body.whoCan, as).toEqual([
        'The person themself',
        'The people above them on the org chart',
      ]);
    }
    expect((await record('designer', 'lead')).status).toBe(403);
    expect((await work('outsider', 'outsider', 'open')).length).toBe(0);
    expect((await call('GET', `/team/people/${id('designer')}/work?list=open`, 'qc')).status).toBe(
      403,
    );

    // Someone with nobody below has an empty team, not a refusal.
    const empty = await ok(team('designer'));
    expect(empty).toMatchObject({ members: [], totals: null, attention: [] });
    expect((await team(null as never)).status).toBe(401);
    expect(
      (await call('GET', '/team/people/00000000-0000-7000-8000-000000000000', 'vp')).status,
    ).toBe(404);
  });

  it('lists the seats still open under me', async () => {
    const lead = await ok(team('lead'));
    // Five design engineers for the line, one of them here.
    expect(lead.openSeats).toEqual([
      expect.objectContaining({
        position: expect.objectContaining({ key: 'design_engineer' }),
        open: 4,
      }),
    ]);
    expect(lead.openSeats[0].productLine.id).toBe(w.spine);
  });
});

describe('the whole org chart (P162)', () => {
  const chart = (as: string) => call('GET', '/team/chart', as);
  /** Where a person sits on the chart, and what the viewer may do with their name. */
  const place = (body: any, of: string) => {
    for (const box of [...body.boxes, ...body.outside]) {
      const person = box.people.find((p: any) => p.id === id(of));
      if (person) return { box, person };
    }
    return null;
  };

  it('draws the whole chart for the VP, with links to the records below them', async () => {
    const body = await ok(chart('vp'));
    expect(body.boxes[0]).toMatchObject({ id: 'board', parentId: null, title: null });
    expect(place(body, 'md')?.person).toMatchObject({ title: 'Managing Director', opens: false });
    expect(place(body, 'ceo')?.person).toMatchObject({ title: 'CEO', opens: false });
    expect(place(body, 'vp')?.person).toMatchObject({ me: true, opens: true });
    expect(place(body, 'head')?.box.parentId).toBe('vp');
    for (const below of ['head', 'lead', 'designer', 'aems', 'qc', 'pme']) {
      expect(place(body, below)?.person, below).toMatchObject({ opens: true, me: false });
    }
    // A Lead's box, and its line's design engineers under it.
    expect(place(body, 'lead')?.box).toMatchObject({
      id: `rd_lead:${w.spine}`,
      productLine: expect.objectContaining({ id: w.spine }),
    });
    expect(place(body, 'designer')?.box.parentId).toBe(`rd_lead:${w.spine}`);
    // The departments R&D works with, apart from the tree; the VP may not open them.
    expect(body.outside.map((b: any) => b.id)).toEqual(
      expect.arrayContaining(['company_qa', 'marketing']),
    );
    expect(place(body, 'qa')?.person.opens).toBe(false);
    expect(body.boxes.some((b: any) => b.parentId === null && b.id !== 'board')).toBe(false);
  });

  it("gives the Board the same chart, opening R&D's records and not the other departments'", async () => {
    const body = await ok(chart('md'));
    expect(place(body, 'md')?.person).toMatchObject({ me: true, opens: true });
    expect(place(body, 'ceo')?.person.opens).toBe(false);
    expect(place(body, 'vp')?.person.opens).toBe(true);
    expect(place(body, 'qc')?.person.opens).toBe(true);
    expect(place(body, 'outsider')?.person.opens).toBe(false);
  });

  it('is refused to everyone else', async () => {
    for (const as of ['head', 'lead', 'designer', 'qa']) {
      expect((await chart(as)).status, as).toBe(403);
    }
    expect((await chart(null as never)).status).toBe(401);
  });
});

describe('what a record counts', () => {
  let projectId: string;
  let step: string;
  let lateTitle: string;

  it('counts finished work on time or late, what was reopened, and what is late now', async () => {
    clock.now = START;
    projectId = await w.go(fresh('Record'));
    step = (await w.route(projectId)).steps.find((s: any) => s.status === 'in_progress').key;
    lateTitle = fresh('Check the torque values');
    const at3 = { assigneeId: id('designer'), projectId, stepKey: step };
    const a = await give('lead', { ...at3, title: fresh('On time'), dueOn: day(3) });
    const b = await give('lead', { ...at3, title: lateTitle, dueOn: day(1) });
    await give('lead', { ...at3, title: fresh('Still open'), dueOn: day(10) });

    clock.now = at(2);
    await done('designer', a.task.id);
    // Due on Tuesday, done on Thursday: two working days late, with the reason it asks for.
    clock.now = at(3);
    await done('designer', b.task.id, { lateReason: 'The test rig was booked' });
    // Whoever gave it reopens the first: it was not right, and it is open again with a new date.
    clock.now = at(4);
    await ok(
      call('POST', `/tasks/${a.task.id}/reopen`, 'lead', {
        comment: 'The second sample is missing',
        dueOn: day(8),
      }),
    );

    clock.now = at(5);
    const now = await ok(record('lead', 'designer'));
    expect(now.current).toMatchObject({
      finished: 1,
      onTime: { n: 0, of: 1 },
      lateDays: { average: 2, worst: 2 },
      sentBack: { reopened: 1 },
    });
    expect(now.now).toMatchObject({ open: 2, late: 0, oldestLateDays: 0 });
    expect(now.lateReasons).toMatchObject({ reasonGiven: 1, noReason: 0, themselves: 0 });
    // The month it was finished in, the current one last.
    expect(now.months).toHaveLength(6);
    expect(now.months.at(-1)).toMatchObject({ month: '2027-03', onTime: 0, late: 1 });
    expect(now.previous).toMatchObject({ finished: 0, onTime: { n: 0, of: 0 } });
    expect(now.projects.map((p: any) => p.id)).toContain(projectId);

    // Two weeks on, both open tasks are past their dates: 2 and 4 working days.
    clock.now = at(14);
    const later = await ok(record('lead', 'designer'));
    expect(later.now).toMatchObject({ open: 2, late: 2, oldestLateDays: 4 });
  });

  it('shows the rows behind each number', async () => {
    clock.now = at(14);
    const late = await work('lead', 'designer', 'late');
    expect(late.map((i) => i.daysLate)).toEqual([4, 2]);
    expect(late[0]).toMatchObject({
      what: 'work',
      wordsHidden: false,
      givenBy: { name: 'Leela Example' },
      project: { id: projectId },
      stepKey: step,
      link: `/projects/${projectId}?step=${step}`,
    });
    const finishedLate = await work('lead', 'designer', 'finishedLate');
    expect(finishedLate).toHaveLength(1);
    expect(finishedLate[0]).toMatchObject({
      title: lateTitle,
      daysLate: 2,
      dueOn: day(1),
      doneOn: day(3),
      lateReason: 'The test rig was booked',
    });
    expect(await work('lead', 'designer', 'finished')).toHaveLength(1);
    const sentBack = await work('lead', 'designer', 'sentBack');
    expect(sentBack).toHaveLength(1);
    expect(sentBack[0]).toMatchObject({ outcome: 'reopened', what: 'work' });
    expect((await work('lead', 'designer', 'open')).length).toBe(2);
  });

  it('keeps a task’s words from someone who may not read them', async () => {
    clock.now = at(14);
    // The designer's own task, on no project: theirs to read, not their manager's.
    const own = fresh('A private note to myself');
    await give('designer', { title: own, dueOn: day(20) });
    const seenBy = async (as: string) =>
      (await work(as, 'designer', 'open')).find((i) => i.what === 'own');
    expect(await seenBy('designer')).toMatchObject({ title: own, wordsHidden: false });
    for (const as of ['lead', 'head', 'md']) {
      expect(await seenBy(as), as).toMatchObject({
        title: null,
        wordsHidden: true,
        dueOn: day(20),
        project: null,
      });
    }
    // Work given at a step is content of its project: the Board reads it only at a checkpoint.
    const forBoard = (await work('md', 'designer', 'finishedLate'))[0];
    expect(forBoard).toMatchObject({
      title: null,
      wordsHidden: true,
      lateReason: null,
      daysLate: 2,
      project: { id: projectId },
    });
    expect((await work('vp', 'designer', 'finishedLate'))[0]).toMatchObject({ title: lateTitle });
    // The work of the route is named after its step, which everyone may see.
    const routeWork = (await work('md', 'designer', 'open')).filter(
      (i) => i.what === 'work' && !i.givenBy,
    );
    for (const item of routeWork) expect(item.wordsHidden).toBe(false);
  });

  it('pools a team, and puts the people with late work on top for everyone above them', async () => {
    clock.now = at(14);
    const lead = await ok(team('lead'));
    expect(lead.totals).toMatchObject({ people: 1, withLateWork: 1 });
    expect(lead.totals.now.late).toBe(2);
    expect(lead.totals.period.onTime).toEqual({ n: 0, of: 1 });
    expect(lead.members[0]).toMatchObject({ person: { name: 'Dev Example' }, team: null });
    expect(lead.attention[0]).toMatchObject({
      person: { name: 'Dev Example' },
      through: [],
      lateTasks: 2,
      oldestLateDays: 4,
    });
    // The Head sees the same person without opening the Lead, with the Lead named on the way.
    const head = await ok(team('head'));
    const dev = head.attention.find((x: any) => x.person.name === 'Dev Example');
    expect(dev).toMatchObject({ lateTasks: 2, through: [{ name: 'Leela Example' }] });
    const leela = head.members.find((m: any) => m.person.name === 'Leela Example');
    expect(leela.team).toMatchObject({ people: 1, withLateWork: 1 });
    expect(leela.team.now.late).toBe(2);
    expect(head.totals.mostLoaded).toBeTruthy();
  });

  it('agrees with the Dashboard’s cards about the same person', async () => {
    clock.now = at(14);
    const mine = await ok(record('lead', 'designer'));
    const cards = async (key: string) =>
      (await ok(call('GET', `/widgets/${key}?view=expanded`, 'lead'))).rows.find(
        (r: any) => r.title === 'Dev Example',
      ).cells;
    const going = await cards('how-its-going');
    const { n, of } = mine.current.onTime;
    expect(going.onTime).toBe(Math.round((n / of) * 100));
    expect(going.overdue).toBe(mine.now.late);
    expect(going.openLoad).toBe(mine.now.open);
    const workload = await cards('team-workload');
    expect(workload).toMatchObject({ open: mine.now.open, overdue: mine.now.late });
  });

  it('takes the period asked for, and refuses one it does not know', async () => {
    clock.now = at(14);
    const year = await ok(record('lead', 'designer', '?period=12m'));
    expect(year).toMatchObject({ period: '12m', window: { to: day(14) } });
    expect(year.months).toHaveLength(12);
    expect((await ok(team('lead', '?period=6m'))).period).toBe('6m');
    expect((await record('lead', 'designer', '?period=2y')).status).toBe(400);
  });
});

describe('signing, and work that was sent back', () => {
  it('counts how long a signature waited, and a late one while it waits', async () => {
    clock.now = at(20);
    const before = (await ok(record('vp', 'vp'))).current.signing.answered;
    const projectId = await w.go(fresh('Signing'));
    await w.attach(projectId, '2');
    await ok(call('POST', `/projects/${projectId}/steps/2/submit`, 'ops'));

    // A week on, the sign-off is past its window (three working days) and still waiting.
    clock.now = at(27);
    const waiting = await ok(record('md', 'vp'));
    expect(waiting.now.signatures.waiting).toBeGreaterThanOrEqual(1);
    expect(waiting.now.signatures.late).toBeGreaterThanOrEqual(1);
    const item = (await work('md', 'vp', 'signatures')).find(
      (i) => i.project?.id === projectId && i.what === 'step_signoff',
    );
    expect(item).toMatchObject({ askedOn: day(20), stepKey: '2' });
    expect(item.daysLate).toBeGreaterThan(0);
    // It is the first thing the people above the VP see.
    const md = await ok(team('md'));
    expect(
      md.attention.find((x: any) => x.person.name === 'Vera Example').lateSignatures,
    ).toBeGreaterThanOrEqual(1);
    // Two Heads here, so the Head's work at step 1 waits for the VP to give to one of them
    // (P164): the VP's record says how much waits, and that it is late by now.
    expect(waiting.now.toAssign.waiting).toBeGreaterThanOrEqual(1);
    expect(waiting.now.toAssign.late).toBeGreaterThanOrEqual(1);
    expect(waiting.now.toAssign.oldestDays).toBeGreaterThanOrEqual(7);
    expect((await ok(record('head', 'ops'))).now.toAssign).toEqual({
      waiting: 0,
      late: 0,
      oldestDays: 0,
    });
    // The person who handed the work in is not late: it is with its signer.
    const ops = await ok(record('head', 'ops'));
    expect(ops.now.withSigner).toBeGreaterThanOrEqual(1);

    await ok(call('POST', `/projects/${projectId}/steps/2/approve`, 'vp'));
    const after = (await ok(record('vp', 'vp'))).current.signing;
    expect(after.answered).toBe(before + 1);
    // Asked on a Sunday, answered the Sunday after: five working days, two past the window.
    const signed = (await work('vp', 'vp', 'signed')).find((i) => i.project?.id === projectId);
    expect(signed).toMatchObject({ what: 'step_signoff', outcome: 'signed', daysLate: 2 });
    expect(after.inWindow.of).toBe(after.answered);
    expect(after.inWindow.n).toBeLessThan(after.answered);
  });

  it('counts a step its signer returned against whoever handed it in, and as an answer', async () => {
    clock.now = at(30);
    const before = (await ok(record('head', 'ops'))).current.sentBack;
    const signedBefore = (await ok(record('vp', 'vp'))).current.signing.answered;
    const projectId = await w.go(fresh('Returned'));
    await w.attach(projectId, '2');
    await ok(call('POST', `/projects/${projectId}/steps/2/submit`, 'ops'));
    await ok(
      call('POST', `/projects/${projectId}/steps/2/return`, 'vp', {
        comment: 'The survey has no surgeons from Spine.',
      }),
    );
    const after = (await ok(record('head', 'ops'))).current.sentBack;
    expect(after.submitted).toBe(before.submitted + 1);
    expect(after.returned).toBe(before.returned + 1);
    const row = (await work('head', 'ops', 'sentBack')).find((i) => i.project?.id === projectId);
    // Where it was and when, never a document's title or the signer's comment.
    expect(row).toMatchObject({
      what: 'step_signoff',
      outcome: 'returned',
      title: null,
      stepKey: '2',
    });
    expect((await ok(record('vp', 'vp'))).current.signing.answered).toBe(signedBefore + 1);
    // Sending a step back to an earlier one returns nothing to a person: it is not counted.
    const going = (await ok(call('GET', '/widgets/how-its-going?view=expanded', 'head'))).rows.find(
      (r: any) => r.title === 'Om Example',
    ).cells;
    expect(going.rework).toBe(Math.round((after.returned / after.submitted) * 100));
  });

  it('shows the recorded reason of a delay, and the name behind it only to those allowed', async () => {
    clock.now = at(40);
    const projectId = await w.go(fresh('Delay'));
    const task = (await w.stepOf(projectId, '2')).tasks[0];
    await ok(
      call('POST', '/deviations', 'ops', {
        taskId: task.id,
        reasonCode: 'test_lab_delay',
        reasonText: 'The lab is booked until next week.',
        causeType: 'person',
        causeUserId: id('dard'),
        newDate: day(60),
      }),
    );
    const seen = async (as: string) =>
      (await work(as, 'ops', 'open')).find((i) => i.id === task.id).delay;
    expect(await seen('head')).toMatchObject({
      reasonCode: 'test_lab_delay',
      cause: { type: 'person', named: true, name: 'Dina Example' },
      themselves: false,
      confirmed: false,
    });
    // The Board sees the name as anyone above does; the person sees their own record's cause too.
    expect((await seen('md')).cause).toMatchObject({ named: true, name: 'Dina Example' });
    expect((await seen('ops')).cause.named).toBe(true);
  });
});
