import { dateOfInstant } from '@coal/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_ORG_ID } from '../src/core/config';
import { OutboxDispatcher } from '../src/modules/events/dispatcher';
import { SUBSCRIPTIONS } from '../src/modules/events/subscriptions';
import { runReminders } from '../src/modules/notifications/reminders';
import { createTestApp, type TestApp } from './helpers';
import { PEOPLE, createWorld, type World } from './world';

/**
 * Work given at a step of a project (P140): it always has a date, it can ask for a document or
 * for entries of one of the step's documents, the step shows it, and no step action closes it.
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
const drain = () => new OutboxDispatcher(t.deps.db, SUBSCRIPTIONS).drain();
const inbox = async (as: string) =>
  (await ok(call('GET', '/notifications?limit=100', as))).items as any[];
const fresh = (name: string) => `${name} ${Math.random().toString(36).slice(2, 7)}`;
const id = (as: string) => w.who[as]!.user.id;
const at = (days: number) => new Date(START.getTime() + days * 24 * 3_600_000);
const day = (days: number) => dateOfInstant(at(days));
const give = (as: string, body: Record<string, unknown>, preview = false) =>
  call('POST', `/tasks${preview ? '?preview=true' : ''}`, as, body);
const done = (as: string, taskId: string, body: Record<string, unknown> = {}) =>
  call('PATCH', `/tasks/${taskId}`, as, { status: 'done', ...body });
const reopen = (as: string, taskId: string, body: Record<string, unknown>) =>
  call('POST', `/tasks/${taskId}/reopen`, as, body);
const givenAt = async (project: string, step: string, as: string) =>
  (await w.stepOf(project, step, as)).givenTasks as any[];
const pdf = (words: string) => new TextEncoder().encode(`%PDF-1.4 made-up ${words}`);

/** A project, and one of its open steps with a document a person can be asked to fill. */
async function project(name: string) {
  const projectId = await w.go(fresh(name));
  const route = await w.route(projectId);
  const open = route.steps.filter((s: any) => s.status === 'in_progress');
  const withDocument = open.find((s: any) => s.documents.some((d: any) => !d.restricted));
  return {
    projectId,
    step: open[0].key as string,
    fillStep: withDocument?.key as string,
    document: withDocument?.documents.find((d: any) => !d.restricted) as { code: string },
  };
}

describe('giving work at a step', () => {
  it('needs a due date for someone else, and none for myself', async () => {
    clock.now = START;
    const { projectId, step } = await project('Dates');
    const body = { title: fresh('Get the fatigue data'), projectId, stepKey: step };
    const missing = await give('lead', { ...body, assigneeId: id('designer') });
    expect(missing.status).toBe(400);
    expect(missing.body.errors[0]).toMatchObject({ path: 'dueOn' });
    expect(missing.body.errors[0].message).toMatch(/needs a due date/);
    // The preview refuses too, so the assistant can't prepare a card without a date.
    expect((await give('lead', { ...body, assigneeId: id('designer') }, true)).status).toBe(400);

    const made = await ok(give('lead', { ...body, assigneeId: id('designer'), dueOn: day(3) }));
    expect(made).toMatchObject({
      task: { kind: 'work', given: true, dueOn: day(3), wants: 'nothing', stepKey: step },
      step: { key: step },
    });
    expect(made.step.name).toBeTruthy();
    // A note to myself needs none.
    expect((await give('lead', { title: fresh('Read the standard'), projectId })).status).toBe(201);
  });

  it('asks for something back only at a step, of someone else, and names a real document', async () => {
    clock.now = START;
    const { projectId, fillStep, document } = await project('Wants');
    const base = { title: fresh('Bring it'), assigneeId: id('designer'), dueOn: day(4) };
    const refused = async (body: Record<string, unknown>, path: string) => {
      const res = await give('lead', { ...base, ...body });
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.errors[0].path).toBe(path);
    };
    await refused({ wants: 'document' }, 'stepKey');
    await refused({ wants: 'document', projectId }, 'stepKey');
    await refused({ wants: 'entries', projectId, stepKey: fillStep }, 'documentCode');
    await refused(
      { wants: 'entries', projectId, stepKey: fillStep, documentCode: 'NO_SUCH_FORM' },
      'documentCode',
    );
    await refused(
      { wants: 'document', projectId, stepKey: fillStep, documentCode: document.code },
      'documentCode',
    );
    // A note to myself asks nothing back.
    const own = await give('lead', {
      title: fresh('Mine'),
      projectId,
      stepKey: fillStep,
      wants: 'document',
    });
    expect(own.status).toBe(400);
    expect(own.body.errors[0].path).toBe('wants');

    // Entries are asked only of someone who can already open the document.
    const outside = await give('lead', {
      ...base,
      assigneeId: id('qa'),
      wants: 'entries',
      projectId,
      stepKey: fillStep,
      documentCode: document.code,
    });
    expect(outside.status).toBe(400);
    expect(outside.body.errors[0].message).toMatch(/Add them to the project team first/);

    const asked = await ok(
      give('lead', {
        ...base,
        wants: 'entries',
        projectId,
        stepKey: fillStep,
        documentCode: document.code,
      }),
    );
    expect(asked.task).toMatchObject({ wants: 'entries', wantsDocument: { code: document.code } });
    // Nobody has started the document, so there is nothing to fill yet: the giver is told.
    expect(asked.warnings.join(' ')).toMatch(/has not been started on this step yet/);
  });

  it('shows on the step, with its words kept from people outside the project', async () => {
    clock.now = START;
    const { projectId, step } = await project('Shown');
    const title = fresh('Measure the screw pitch');
    const made = await ok(
      give('lead', {
        title,
        body: 'Three samples',
        assigneeId: id('designer'),
        dueOn: day(2),
        projectId,
        stepKey: step,
        wants: 'document',
      }),
    );

    const forLead = (await givenAt(projectId, step, 'lead')).find((x) => x.id === made.task.id);
    expect(forLead).toMatchObject({
      title,
      body: 'Three samples',
      status: 'open',
      assignee: { id: id('designer') },
      assignedBy: { id: id('lead') },
      dueOn: day(2),
      daysLate: 0,
      wants: 'document',
      wordsHidden: false,
      can: { done: false, reopen: false },
    });
    const forDesigner = (await givenAt(projectId, step, 'designer')).find(
      (x) => x.id === made.task.id,
    );
    expect(forDesigner.can).toEqual({ done: true, reopen: false });
    // Status is open to everyone; the words are not.
    const forOutsider = (await givenAt(projectId, step, 'outsider')).find(
      (x) => x.id === made.task.id,
    );
    expect(forOutsider).toMatchObject({
      title: 'Task',
      body: '',
      wordsHidden: true,
      assignee: { id: id('designer') },
      dueOn: day(2),
    });
    // Who may give a task here: people who work on the project.
    expect((await w.stepOf(projectId, step, 'lead')).actions.giveTask).toBe(true);
    expect((await w.stepOf(projectId, step, 'outsider')).actions.giveTask).toBe(false);

    // Late, it says by how much.
    clock.now = at(4);
    const late = (await givenAt(projectId, step, 'lead')).find((x) => x.id === made.task.id);
    expect(late.daysLate).toBe(2);
    clock.now = START;
  });
});

describe('finishing given work', () => {
  it('comes back with a file that becomes a source of the step, from someone outside the team', async () => {
    clock.now = START;
    const { projectId, step } = await project('Returned');
    const title = fresh('Send the supplier datasheet');
    // Company QA is outside R&D and not on the team, so the Lead can only ask.
    const made = await ok(
      give('lead', {
        title,
        assigneeId: id('qa'),
        dueOn: day(3),
        projectId,
        stepKey: step,
        wants: 'document',
      }),
    );
    expect(made.task.kind).toBe('request');
    const taskId = made.task.id as string;

    const fileId = await w.upload('qa', 'datasheet.pdf', pdf('datasheet'));
    // They may not add a source to the step by hand: the task is what lets them.
    const direct = await call('POST', `/projects/${projectId}/sources`, 'qa', {
      kind: 'file',
      title: 'Datasheet',
      fileId,
      stepKey: step,
    });
    expect(direct.status).toBe(403);
    // It asks for a document, so it can't be finished without one.
    const empty = await done('qa', taskId, { note: 'Nothing to send' });
    expect(empty.status).toBe(400);
    expect(empty.body.errors[0].path).toBe('fileIds');
    // Someone else's upload can't be handed in.
    const foreign = await w.upload('designer', 'other.pdf', pdf('other'));
    expect((await done('qa', taskId, { fileIds: [foreign] })).status).toBe(403);

    const finished = await ok(
      done('qa', taskId, { note: 'Rev B, from the mill', fileIds: [fileId] }),
    );
    expect(finished).toMatchObject({
      status: 'done',
      request: { state: 'accepted' },
      returned: [{ fileId, name: 'datasheet.pdf' }],
      notes: [{ kind: 'done', body: 'Rev B, from the mill', by: { id: id('qa') } }],
    });

    // The step's sources hold it, and say which task brought it.
    const sources = (await ok(call('GET', `/projects/${projectId}/sources?step=${step}`, 'lead')))
      .items as any[];
    const source = sources.find((s) => s.file?.id === fileId);
    expect(source).toMatchObject({
      kind: 'file',
      title: 'datasheet.pdf',
      note: 'Rev B, from the mill',
      target: { stepKey: step, taskId },
      task: { id: taskId, title },
      addedBy: { id: id('qa') },
    });
    // The Lead can open the file through it.
    expect((await call('GET', `/files/${fileId}/link`, 'lead')).status).toBe(200);
    // And the step shows what came back.
    const shown = (await givenAt(projectId, step, 'lead')).find((x) => x.id === taskId);
    expect(shown).toMatchObject({
      status: 'done',
      returned: [{ fileId }],
      can: { done: false, reopen: true },
    });

    await drain();
    const told = (await inbox('lead')).find((n) => n.title === `Quinn Example finished: ${title}`);
    expect(told).toMatchObject({
      kind: 'work_message',
      link: `/projects/${projectId}?step=${step}`,
    });
    expect(told.body).not.toContain('Rev B');
  });

  it('refuses a file on a task that belongs to no project', async () => {
    clock.now = START;
    const made = await ok(
      give('head', { title: fresh('Find the old report'), assigneeId: id('aems'), dueOn: day(2) }),
    );
    const fileId = await w.upload('aems', 'report.pdf', pdf('report'));
    const res = await done('aems', made.task.id, { fileIds: [fileId] });
    expect(res.status).toBe(400);
    expect((await done('aems', made.task.id, { note: 'It is in the archive' })).status).toBe(200);
  });

  it('asks why when it is finished after its date', async () => {
    clock.now = START;
    const { projectId, step } = await project('Late');
    const made = await ok(
      give('lead', {
        title: fresh('Check the torque values'),
        assigneeId: id('designer'),
        dueOn: day(1),
        projectId,
        stepKey: step,
      }),
    );
    clock.now = at(3);
    const refused = await done('designer', made.task.id);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('REASON_NEEDED');
    const finished = await ok(
      done('designer', made.task.id, {
        lateReason: 'The test rig was booked',
        note: 'All within range',
      }),
    );
    expect(finished.notes.map((n: any) => [n.kind, n.body])).toEqual([
      ['late', 'The test rig was booked'],
      ['done', 'All within range'],
    ]);
    // On time, no reason is asked.
    const onTime = await ok(
      give('lead', {
        title: fresh('On time'),
        assigneeId: id('designer'),
        dueOn: day(5),
        projectId,
        stepKey: step,
      }),
    );
    expect((await done('designer', onTime.task.id)).status).toBe(200);
    // My own late task needs none either.
    clock.now = START;
    const own = await ok(give('designer', { title: fresh('Mine'), dueOn: day(1) }));
    clock.now = at(3);
    expect((await done('designer', own.task.id)).status).toBe(200);
    clock.now = START;
  });
});

describe('reopening given work', () => {
  it('is for the person who gave it, with a comment and a date that has not passed', async () => {
    clock.now = START;
    const { projectId, step } = await project('Reopen');
    const title = fresh('List the test standards');
    const made = await ok(
      give('lead', {
        title,
        assigneeId: id('designer'),
        dueOn: day(2),
        projectId,
        stepKey: step,
      }),
    );
    const taskId = made.task.id as string;
    // Open work can't be reopened.
    expect((await reopen('lead', taskId, { comment: 'Not yet' })).status).toBe(400);
    await ok(done('designer', taskId, { note: 'Four standards' }));

    // Not by the person who did it, nor by anyone else.
    expect((await reopen('designer', taskId, { comment: 'Again' })).status).toBe(403);
    const other = await reopen('head', taskId, { comment: 'Again' });
    expect(other.status).toBe(403);
    expect(other.body.whoCan).toEqual(['The person who gave the task']);
    expect((await reopen('lead', taskId, {})).status).toBe(400);

    // Its date still stands, so none is needed.
    const again = await ok(reopen('lead', taskId, { comment: 'The ISO one is missing' }));
    expect(again).toMatchObject({ status: 'open', dueOn: day(2), doneAt: null });
    expect(again.notes.at(-1)).toMatchObject({
      kind: 'reopened',
      body: 'The ISO one is missing',
      by: { id: id('lead') },
    });
    await drain();
    const told = (await inbox('designer')).find(
      (n) => n.title === `Leela Example reopened: ${title}`,
    );
    expect(told).toMatchObject({ kind: 'alert' });
    expect(told.body).not.toContain('ISO');

    // Once the date has passed, reopening names a new one.
    clock.now = at(1);
    await ok(done('designer', taskId));
    clock.now = at(5);
    const noDate = await reopen('lead', taskId, { comment: 'Still missing' });
    expect(noDate.status).toBe(400);
    expect(noDate.body.errors[0].path).toBe('dueOn');
    expect((await reopen('lead', taskId, { comment: 'Still missing', dueOn: day(4) })).status).toBe(
      400,
    );
    const moved = await ok(reopen('lead', taskId, { comment: 'Still missing', dueOn: day(8) }));
    expect(moved).toMatchObject({ status: 'open', dueOn: day(8) });
    clock.now = START;
  });

  it('can be put on an action card, which the giver confirms', async () => {
    clock.now = START;
    const { projectId, step } = await project('Card');
    const title = fresh('Photograph the worn inserts');
    const made = await ok(
      give('lead', { title, assigneeId: id('designer'), dueOn: day(4), projectId, stepKey: step }),
    );
    await ok(done('designer', made.task.id));
    const card = await ok(
      call('POST', '/proposals', 'lead', {
        title: 'Reopen the photographs',
        actions: [
          {
            endpoint: 'tasks.reopen',
            params: { id: made.task.id },
            body: { comment: 'Two are out of focus' },
          },
        ],
      }),
    );
    expect(card.preview.actions[0].summary).toMatch(
      new RegExp(`^Reopen Dev Example's task: ${title}, now due .*because "Two are out of focus"$`),
    );
    expect(card.preview.actions[0].notified).toEqual([{ id: id('designer'), name: 'Dev Example' }]);
    // Nothing happened yet.
    expect((await ok(call('GET', `/tasks/${made.task.id}`, 'lead'))).status).toBe('done');
    const confirmed = await t.app.inject({
      method: 'POST',
      url: `/api/v1/proposals/${card.id}/confirm`,
      headers: { cookie: w.who.lead!.cookie, 'if-match': String(card.version) },
    });
    expect(confirmed.statusCode).toBe(200);
    expect((await ok(call('GET', `/tasks/${made.task.id}`, 'lead'))).status).toBe('open');
  });

  it("never reopens the route's own work, or a note to myself", async () => {
    clock.now = START;
    const { projectId } = await project('Not these');
    const own = await ok(give('lead', { title: fresh('Mine'), projectId }));
    await ok(done('lead', own.task.id));
    expect((await reopen('lead', own.task.id, { comment: 'Again' })).status).toBe(403);
    const routeTask = (await ok(call('GET', '/tasks?limit=100', 'ops'))).items.find(
      (x: any) => x.followsStep && x.subject?.id === projectId,
    );
    if (routeTask) {
      expect((await reopen('vp', routeTask.id, { comment: 'Again' })).status).toBe(403);
    }
  });
});

describe('the step and its given work', () => {
  it('hands in with a warning, and leaves the work open through sign-off', async () => {
    clock.now = START;
    const projectId = await w.go(fresh('Hand-in'));
    const title = fresh('Collect surgeon feedback');
    const made = await ok(
      give('lead', {
        title,
        assigneeId: id('designer'),
        dueOn: day(6),
        projectId,
        stepKey: '1',
      }),
    );
    await w.attach(projectId, '1');
    const step = await w.stepOf(projectId, '1');
    const doer = { vp: 'vp', rd_head: 'head', rd_lead: 'lead', rd_ops: 'ops' }[
      step.doers[0].key as string
    ] as string;
    const preview = await ok(
      call('POST', `/projects/${projectId}/steps/1/submit?preview=true`, doer),
    );
    expect(preview.preview.warnings.join(' ')).toMatch(
      new RegExp(`1 task given at this step is still open: ${title} \\(Dev Example\\)`),
    );
    await w.finish(projectId, '1');
    expect((await w.stepOf(projectId, '1')).status).not.toBe('in_progress');
    const still = (await givenAt(projectId, '1', 'lead')).find((x) => x.id === made.task.id);
    expect(still).toMatchObject({ status: 'open', dueOn: day(6) });
    // A finished step takes no new work from its card.
    expect((await w.stepOf(projectId, '1', 'lead')).actions.giveTask).toBe(false);
  });

  it('cancels given work when the project is dropped', async () => {
    clock.now = START;
    const { projectId, step } = await project('Dropped');
    const made = await ok(
      give('lead', {
        title: fresh('Order the sample kit'),
        assigneeId: id('designer'),
        dueOn: day(6),
        projectId,
        stepKey: step,
      }),
    );
    await ok(call('POST', `/projects/${projectId}/drop`, 'vp', { reason: 'The market moved' }));
    expect((await ok(call('GET', `/tasks/${made.task.id}`, 'lead'))).status).toBe('cancelled');
  });
});

describe('filling entries for someone else (P141)', () => {
  const COOKIE: Record<string, string> = {
    vp: 'vp',
    rd_head: 'head',
    rd_lead: 'lead',
    design_engineer: 'designer',
    aems: 'aems',
    pme: 'pme',
    rd_ops: 'ops',
    dard: 'dard',
    qc_inspector: 'qc',
  };
  const TEAM = ['qc', 'dard', 'pme', 'designer', 'ops'];

  /** A document on an open step, made by one of its preparers, and a team member who doesn't prepare it. */
  async function setting(name: string) {
    const { projectId, fillStep, document } = await project(name);
    const step = await w.stepOf(projectId, fillStep);
    const roles = [
      ...step.doers.map((d: any) => d.key),
      ...step.documents
        .find((d: any) => d.code === document.code)
        .preparedBy.map((r: any) => r.key),
    ] as string[];
    expect(roles).not.toContain('team');
    const preparer = COOKIE[
      step.documents.find((d: any) => d.code === document.code).preparedBy[0].key
    ] as string;
    const helper = TEAM.find((as) => !roles.includes(PEOPLE[as]![1])) as string;
    const make = async (project: string) => {
      const fileId = await w.upload(preparer, `${document.code}.pdf`, pdf(`first ${project}`));
      return (
        await ok(
          call('POST', `/projects/${project}/documents`, preparer, {
            stepKey: fillStep,
            documentType: document.code,
            fileId,
          }),
        )
      ).id as string;
    };
    return { projectId, step: fillStep, code: document.code, preparer, helper, make };
  }
  const save = async (as: string, documentId: string, words: string) =>
    call('POST', `/documents/${documentId}/versions`, as, {
      fileId: await w.upload(as, 'filled.pdf', pdf(words)),
    });

  it('lets the person save drafts of that one document while their task is open, and nothing else', async () => {
    clock.now = START;
    const s = await setting('Entries');
    const documentId = await s.make(s.projectId);
    // Without a task they may read it, not write it.
    expect((await save(s.helper, documentId, 'too early')).status).toBe(403);
    expect((await ok(call('GET', `/documents/${documentId}`, s.helper))).can).toMatchObject({
      edit: false,
    });

    const asked = await ok(
      give('lead', {
        title: fresh('Fill the material rows'),
        assigneeId: id(s.helper),
        dueOn: day(3),
        projectId: s.projectId,
        stepKey: s.step,
        wants: 'entries',
        documentCode: s.code,
      }),
    );
    expect(asked.task.kind).toBe('work');
    // Now they may save a draft, and the page says so; submitting stays with the preparer.
    expect((await ok(call('GET', `/documents/${documentId}`, s.helper))).can).toMatchObject({
      edit: true,
      submit: false,
    });
    const saved = await save(s.helper, documentId, 'material rows filled');
    expect(saved.status).toBe(201);
    const versionNo = saved.body.latestVersionNo as number;
    expect(versionNo).toBe(2);
    expect(
      (await call('POST', `/documents/${documentId}/versions/${versionNo}/submit`, s.helper))
        .status,
    ).toBe(403);
    // They can't make a new document on the step.
    const another = await call('POST', `/projects/${s.projectId}/documents`, s.helper, {
      stepKey: s.step,
      documentType: s.code,
      fileId: await w.upload(s.helper, 'mine.pdf', pdf('mine')),
    });
    expect(another.status).toBe(403);
    // Nor write the same kind of document on another project.
    const other = await setting('Entries elsewhere');
    const otherDocument = await other.make(other.projectId);
    expect((await save(s.helper, otherDocument, 'not asked')).status).toBe(403);
    // The preparer still may, and still submits.
    expect((await save(s.preparer, documentId, 'checked')).status).toBe(201);

    // The trail says whose task it was saved under.
    const { auditEvents } = await import('../src/modules/audit/tables');
    const { eq } = await import('drizzle-orm');
    const entries = await t.deps.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, 'document.version_saved'));
    expect(
      entries.some(
        (e) => (e.after as any)?.underTaskId === asked.task.id && (e.after as any)?.versionNo === 2,
      ),
    ).toBe(true);

    // Done, the door closes.
    await ok(done(s.helper, asked.task.id));
    expect((await save(s.helper, documentId, 'after done')).status).toBe(403);
  });

  it('counts a request only once the person has taken it on', async () => {
    clock.now = START;
    const s = await setting('Asked');
    const documentId = await s.make(s.projectId);
    // One team member asks another: a request, not an assignment.
    const giver = s.helper === 'designer' ? 'qc' : 'designer';
    const asked = await ok(
      give(giver, {
        title: fresh('Fill the test rows'),
        assigneeId: id(s.helper),
        dueOn: day(3),
        projectId: s.projectId,
        stepKey: s.step,
        wants: 'entries',
        documentCode: s.code,
      }),
    );
    expect(asked.task.kind).toBe('request');
    expect((await save(s.helper, documentId, 'not accepted yet')).status).toBe(403);
    await ok(call('POST', `/tasks/${asked.task.id}/accept`, s.helper));
    expect((await save(s.helper, documentId, 'accepted')).status).toBe(201);
  });
});

describe('reminders for given work', () => {
  it('reminds the person before the date, and both people on the day and when late', async () => {
    clock.now = START;
    const { projectId, step } = await project('Reminded');
    const title = fresh('Weigh the trial implants');
    await ok(
      give('lead', {
        title,
        assigneeId: id('designer'),
        dueOn: day(3),
        projectId,
        stepKey: step,
      }),
    );
    const titles = async (as: string) =>
      (await inbox(as)).filter((n) => n.title.endsWith(title)).map((n) => n.title);

    await runReminders(t.deps, DEFAULT_ORG_ID, at(2));
    expect(await titles('designer')).toContain(`Due soon: ${title}`);
    expect(await titles('lead')).not.toContain(`Due soon: ${title}`);

    await runReminders(t.deps, DEFAULT_ORG_ID, at(3));
    expect(await titles('designer')).toContain(`Due today: ${title}`);
    expect(await titles('lead')).toContain(`Due today: ${title}`);

    await runReminders(t.deps, DEFAULT_ORG_ID, at(4));
    await runReminders(t.deps, DEFAULT_ORG_ID, at(7));
    // Told once that it is late, however often the reminders run.
    expect((await titles('designer')).filter((x) => x === `Late: ${title}`)).toHaveLength(1);
    expect((await titles('lead')).filter((x) => x === `Late: ${title}`)).toHaveLength(1);
    const late = (await inbox('designer')).find((n) => n.title === `Late: ${title}`);
    expect(late).toMatchObject({ kind: 'reminder', link: `/projects/${projectId}?step=${step}` });
  });
});
