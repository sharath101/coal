import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_ORG_ID } from '../src/core/config';
import { auditEvents } from '../src/modules/audit/tables';
import { aiToolDefs, proposableCatalogue } from '../src/modules/ai/tools';
import { loadDocumentTypes } from '../src/modules/templates/service';
import { documentTypes } from '../src/modules/templates/tables';
import { ScriptedAi } from './fakes';
import { createTestApp, type TestApp } from './helpers';
import { PEOPLE, createWorld, type World } from './world';

/**
 * The Documents page (docs/documents-page.md): the one list of what every project must produce,
 * and who prepares, reviews and signs each document. Filling is off, as it is for Jayon: a
 * document is a file a person uploads.
 */
let t: TestApp;
let w: World;
const ai = new ScriptedAi();

beforeAll(async () => {
  t = await createTestApp({}, { ai });
  w = await createWorld(t);
});
afterAll(async () => {
  await t?.close();
});

const call = (...args: Parameters<World['call']>) => w.call(...args);
const ok = (res: Promise<{ status: number; body: any }>) => w.ok(res);

const types = async (as = 'designer') => (await ok(call('GET', '/document-types', as))).items;
const typeOf = async (code: string) => (await types()).find((x: any) => x.code === code);
const change = async (code: string, body: Record<string, unknown>, as = 'vp') =>
  call('PATCH', `/document-types/${(await typeOf(code)).id}`, as, body);
const add = (body: Record<string, unknown>, as = 'vp') => call('POST', '/document-types', as, body);
const messages = (res: { body: any }) =>
  (res.body.errors as { message: string }[]).map((e) => e.message).join(' ');

let files = 0;
/** Uploads a made-up file as a document of a step. */
async function makeDoc(id: string, as: string, stepKey: string, documentType: string) {
  const bytes = new TextEncoder().encode(`%PDF-1.4 made-up ${documentType} ${++files}`);
  const fileId = await w.upload(as, `${documentType}.pdf`, bytes);
  return call('POST', `/projects/${id}/documents`, as, { stepKey, documentType, fileId });
}
const open = (docId: string, as: string) => call('GET', `/documents/${docId}`, as);
const submit = (docId: string, as: string) =>
  call('POST', `/documents/${docId}/versions/1/submit`, as);
const rolesOf = (doc: any, meaning: string) =>
  doc.signatureRows.find((r: any) => r.meaning === meaning)?.roles.map((r: any) => r.key);
const needs = async (id: string, key: string) => (await w.stepOf(id, key, 'head')).documentNeeds;

describe('the Documents page', () => {
  it('lists each kind of document: its steps, whether a step needs it, and who signs it', async () => {
    expect(await typeOf('PID')).toMatchObject({
      name: 'Project Initiation Document',
      kind: 'template',
      stepKeys: ['1'],
      required: true,
      preparedBy: [],
      reviewedBy: ['dard'],
      fixed: false,
      retired: false,
    });
    // The budget annex starts as it was: not asked for. Any document can be made required.
    expect(await typeOf('BUDGET_ANNEX')).toMatchObject({ required: false, sensitivity: 'budget' });
    for (const code of ['DOC', 'STEP_SIGNOFF']) {
      expect(await typeOf(code)).toMatchObject({ fixed: true, required: false });
    }
  });

  it('starts with what each step produces, as any file that no step needs yet', async () => {
    const all = await types();
    const route = await ok(call('GET', '/processes/rnd-route', 'designer'));
    const inUse = all.filter((x: any) => !x.fixed);
    // Every step that opens has its documents, and every row belongs to steps of the route.
    const keys = route.steps.map((s: any) => s.key);
    for (const key of keys.filter((k: string) => k !== 'C')) {
      expect([key, inUse.some((x: any) => x.stepKeys.includes(key))]).toEqual([key, true]);
    }
    for (const type of inUse) {
      expect(type.stepKeys.length).toBeGreaterThan(0);
      expect(type.stepKeys.every((k: string) => keys.includes(k))).toBe(true);
    }
    const of = (key: string) =>
      inUse.filter((x: any) => x.stepKeys.includes(key)).map((x: any) => x.name);
    expect(of('7')).toEqual([
      '3D model',
      'Drawings with critical dimensions marked for QC',
      'FEA report',
    ]);
    expect(of('18')).toEqual(['Prototype Approval Form']);
    // Only the documents COAL already asked for are required; the rest are for Jayon to set.
    expect(
      inUse
        .filter((x: any) => x.required)
        .map((x: any) => x.code)
        .sort(),
    ).toEqual(
      ['ACTION_PLAN', 'APPROVAL_FORM', 'MRS', 'PID', 'PROJECT_PLANNING', 'REG_PLAN'].sort(),
    );
    expect(await typeOf('FEA')).toMatchObject({
      kind: 'upload',
      preparedBy: [],
      reviewedBy: [],
      signatureRows: ['prepared', 'approved'],
    });
    // No two kinds of document share a name or would share numbers.
    expect(new Set(all.map((x: any) => x.name.toLowerCase())).size).toBe(all.length);
  });

  it('is changed by the VP and the Head, and by nobody else', async () => {
    for (const as of Object.keys(PEOPLE)) {
      const allowed = ['vp', 'head', 'head2'].includes(as);
      const changed = await change('PROJECT_PLANNING', { name: 'Project Planning' }, as);
      expect([as, changed.status]).toEqual([as, allowed ? 200 : 403]);
      const added = await add(
        { code: `X_${as.toUpperCase()}`, name: `Made up by ${as}`, steps: ['7'] },
        as,
      );
      expect([as, added.status]).toEqual([as, allowed ? 201 : 403]);
    }
    expect(
      (await call('PATCH', `/document-types/${(await typeOf('PID')).id}`, null, {})).status,
    ).toBe(401);
  });

  it('adds a document that is any file, or one made from a form', async () => {
    const file = await ok(
      add({
        code: 'FEA_X',
        name: 'FEA report (made up)',
        steps: ['7', '8'],
        usesForm: false,
        preparedBy: ['aems'],
        reviewedBy: ['rd_lead'],
      }),
    );
    expect(file).toMatchObject({
      kind: 'upload',
      stepKeys: ['7', '8'],
      // Any file is optional unless the page says otherwise.
      required: false,
      preparedBy: ['aems'],
      reviewedBy: ['rd_lead'],
      signatureRows: ['prepared', 'reviewed', 'approved'],
      activeTemplate: null,
    });
    const form = await ok(add({ code: 'TAF_X', name: 'Transfer form (made up)', steps: ['23'] }));
    expect(form).toMatchObject({
      kind: 'template',
      required: true,
      signatureRows: ['prepared', 'approved'],
    });
  });

  it('refuses a step or a role COAL does not have, a preparer who does not do the step, and a name or numbers already taken', async () => {
    const res = await add({
      code: 'PAF',
      name: 'Action Plan',
      steps: ['99'],
      reviewedBy: ['wizard'],
    });
    expect(res.status).toBe(400);
    expect(messages(res)).toMatch(/no step 99/);
    expect(messages(res)).toMatch(/"wizard" is not a role/);
    expect(messages(res)).toMatch(/already a document called Action Plan/);
    // The Project Approval Form is numbered -PAF- already.
    expect(messages(res)).toMatch(/same numbers as Project Approval Form/);

    // Step 2 is done by R&D Ops: the route says who works in a step, the page chooses among them.
    const outsider = await change('MRS', { preparedBy: ['design_engineer'] });
    expect(outsider.status).toBe(400);
    expect(messages(outsider)).toMatch(/Design engineer doesn't do step 2/);
    expect((await change('MRS', { preparedBy: ['rd_ops'] })).status).toBe(200);
    expect((await change('MRS', { preparedBy: [] })).status).toBe(200);
  });

  it('does not change COAL’s own kinds of document', async () => {
    for (const code of ['DOC', 'STEP_SIGNOFF']) {
      const res = await change(code, { required: true });
      expect(res.status).toBe(400);
      expect(messages(res)).toMatch(/part of COAL/);
    }
  });

  it('keeps what a row was and what it became in the audit trail', async () => {
    await ok(change('REG_PLAN', { reviewedBy: ['dard'], required: false }));
    const id = (await typeOf('REG_PLAN')).id;
    const entries = await t.deps.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.recordId, id))
      .orderBy(asc(auditEvents.seq));
    expect(entries.at(-1)).toMatchObject({
      action: 'document_type.changed',
      actorId: w.who.vp!.user.id,
      before: { required: true, reviewedBy: [] },
      after: { required: false, reviewedBy: ['dard'], steps: ['2a'], usesForm: true },
    });
    await ok(change('REG_PLAN', { reviewedBy: [], required: true }));
  });

  it('is not overwritten, and gets nothing put back, when COAL is deployed again', async () => {
    await ok(
      change('APPROVAL_FORM', { name: 'Project Approval Form (ours)', reviewedBy: ['rd_lead'] }),
    );
    await ok(change('X_HEAD2', { retired: true }));
    await t.deps.db
      .update(documentTypes)
      .set({ name: 'Changed behind COAL’s back' })
      .where(eq(documentTypes.code, 'DOC'));
    const before = (await types()).length;

    await loadDocumentTypes(t.deps.db, DEFAULT_ORG_ID);

    expect((await types()).length).toBe(before);
    expect(await typeOf('APPROVAL_FORM')).toMatchObject({
      name: 'Project Approval Form (ours)',
      reviewedBy: ['rd_lead'],
    });
    expect(await typeOf('X_HEAD2')).toMatchObject({ retired: true });
    // COAL's own kinds are kept as COAL has them.
    expect(await typeOf('DOC')).toMatchObject({ name: 'Other document' });
    await ok(change('APPROVAL_FORM', { name: 'Project Approval Form', reviewedBy: [] }));
  });
});

describe('what the Documents page says, on a project', () => {
  it('asks a step for every required document, with or without a form, the budget annex too', async () => {
    const id = await w.go('Plate DP1');
    await w.advance(id, '4');
    expect(await needs(id, '5')).toEqual(['Action Plan: not made or uploaded yet.']);

    await ok(
      add({
        code: 'RMT_X',
        name: 'Raw material note (made up)',
        steps: ['5'],
        usesForm: false,
        required: true,
      }),
    );
    await ok(change('BUDGET_ANNEX', { required: true }));
    await ok(change('ACTION_PLAN', { required: false }));
    try {
      expect(await needs(id, '5')).toEqual([
        'Budget annex: not made or uploaded yet.',
        'Raw material note (made up): not made or uploaded yet.',
      ]);
      const refused = await call('POST', `/projects/${id}/steps/5/submit`, 'lead');
      expect(refused.body.code).toBe('DOCUMENTS_NEEDED');

      await ok(makeDoc(id, 'lead', '5', 'RMT_X'));
      await ok(makeDoc(id, 'lead', '5', 'BUDGET_ANNEX'));
      expect(await needs(id, '5')).toEqual([]);

      // A row taken off the list is no longer asked for, and no new one is made.
      const other = await w.go('Plate DP2');
      await w.advance(other, '4');
      await ok(change('RMT_X', { retired: true }));
      expect(await needs(other, '5')).toEqual(['Budget annex: not made or uploaded yet.']);
      const gone = await makeDoc(other, 'lead', '5', 'RMT_X');
      expect(gone.status).toBe(400);
      expect(messages(gone)).toMatch(/taken off the Documents page/);
      // The one already made is still there.
      const kept = (await ok(call('GET', `/projects/${id}/documents?step=5`, 'lead'))).items;
      expect(kept.map((d: any) => d.type.code).sort()).toEqual(['BUDGET_ANNEX', 'RMT_X']);
    } finally {
      await ok(change('BUDGET_ANNEX', { required: false }));
      await ok(change('ACTION_PLAN', { required: true }));
    }
  });

  it('lets only the named preparer work on a document, among the people who do the step', async () => {
    // Step 1 is done by the Head and the Lead. The page names the Lead for the PID.
    await ok(change('PID', { preparedBy: ['rd_lead'] }));
    try {
      const id = await w.go('Plate DP3');
      expect((await makeDoc(id, 'head', '1', 'PID')).status).toBe(403);
      const doc = await ok(makeDoc(id, 'lead', '1', 'PID'));
      expect(rolesOf(doc, 'prepared')).toEqual(['rd_lead']);
      expect(doc.can).toEqual({ edit: true, submit: true });
      const asHead = await ok(open(doc.id, 'head'));
      expect(asHead.can).toEqual({ edit: false, submit: false });
      expect((await submit(doc.id, 'head')).status).toBe(403);
      await ok(submit(doc.id, 'lead'));
    } finally {
      await ok(change('PID', { preparedBy: [] }));
    }
    // With nobody named, it is whoever does the step again.
    const id = await w.go('Plate DP4');
    const doc = await ok(makeDoc(id, 'head', '1', 'PID'));
    expect(rolesOf(doc, 'prepared')).toEqual(['rd_head', 'rd_lead']);
  });

  it('applies a change of reviewer to a draft at once, and leaves a version with its signers alone', async () => {
    const sentId = await w.go('Plate DP5');
    const sent = await ok(makeDoc(sentId, 'head', '1', 'PID'));
    await ok(submit(sent.id, 'head'));
    const draftId = await w.go('Plate DP6');
    const draft = await ok(makeDoc(draftId, 'head', '1', 'PID'));
    expect([rolesOf(draft, 'reviewed'), rolesOf(draft, 'approved')]).toEqual([['dard'], ['vp']]);

    await ok(change('PID', { reviewedBy: ['rd_ops'] }));
    try {
      const shown = await ok(open(draft.id, 'head'));
      expect(rolesOf(shown, 'reviewed')).toEqual(['rd_ops']);
      const submitted = (await ok(submit(draft.id, 'head'))).document;
      expect(submitted.current.requests.map((r: any) => [r.meaning, r.role.key])).toEqual([
        ['prepared', 'rd_head'],
        ['reviewed', 'rd_ops'],
        ['approved', 'vp'],
      ]);
      // The version that was already with its signers still waits for DARD, then the VP.
      const waiting = await ok(open(sent.id, 'head'));
      expect(waiting.current.requests.map((r: any) => [r.meaning, r.role.key])).toEqual([
        ['prepared', 'rd_head'],
        ['reviewed', 'dard'],
        ['approved', 'vp'],
      ]);

      // No reviewer: the Reviewed row goes.
      await ok(change('PID', { reviewedBy: [] }));
      const plain = await ok(makeDoc(await w.go('Plate DP7'), 'head', '1', 'PID'));
      expect(plain.signatureRows.map((r: any) => r.meaning)).toEqual(['prepared', 'approved']);
    } finally {
      await ok(change('PID', { reviewedBy: ['dard'] }));
    }
  });

  it('always has the step’s signer sign a document off: the page cannot name another', async () => {
    // The page has no such setting, and a signer sent to the API is not taken.
    const sent = await ok(change('PID', { approvedBy: ['rd_lead'] }));
    expect(sent.approvedBy).toBeUndefined();
    const added = await ok(
      add({ code: 'SGN_X', name: 'Signer note (made up)', steps: ['2'], approvedBy: ['rd_head'] }),
    );
    expect(added.approvedBy).toBeUndefined();
    const id = await w.go('Plate DP10');
    // Step 1 and step 2 are signed off by the VP, so the VP signs their documents.
    const pid = await ok(makeDoc(id, 'head', '1', 'PID'));
    expect(rolesOf(pid, 'approved')).toEqual(['vp']);
    const note = await ok(makeDoc(id, 'ops', '2', 'SGN_X'));
    expect(rolesOf(note, 'approved')).toEqual(['vp']);
    const step = await w.stepOf(id, '1', 'head');
    expect(step.documents[0].approvedBy).toEqual([{ key: 'vp', name: 'VP' }]);
    await ok(change('SGN_X', { retired: true }));
  });
});

describe('the assistant and the Documents page', () => {
  const ask = async (as: string, projectId: string, text: string) => {
    const chat = (await ok(call('POST', '/ai/chats', as, { context: { projectId } }))).id;
    return ok(call('POST', `/ai/chats/${chat}/messages`, as, { text }));
  };

  it('is told what each step produces and needs from the page, in its instructions and from get_route (R4)', async () => {
    const projectId = await w.go('Plate DP8');
    ai.reply({ tool: 'get_route', input: { projectId } }, { say: 'Looked.' });
    await ask('designer', projectId, 'What must I produce at step 7?');
    const turn = ai.turns.find((x) => x.system.includes('THE R&D ROUTE'))!;
    // The route summary names each step's documents as the Documents page lists them (the tests
    // above added made-up ones to step 7 too).
    expect(turn.system).toContain(
      '7 Implant design (stage 2; does: design_engineer, aems; signs: rd_lead; produces: 3D model, Drawings with critical dimensions marked for QC, FEA report',
    );
    expect(turn.system).toMatch(/\n1 Project inception .*produces: Project Initiation Document\)/);
    const route = JSON.parse(ai.results.at(-1)!).result;
    const step = (key: string) => route.steps.find((s: any) => s.step === key);
    expect(step('7').produces).toEqual(
      expect.arrayContaining([
        '3D model',
        'Drawings with critical dimensions marked for QC',
        'FEA report',
      ]),
    );
    expect(step('18')).toMatchObject({ produces: ['Prototype Approval Form'], needs: [] });
    expect(step('5')).toMatchObject({
      produces: ['Action Plan', 'Budget annex'],
      needs: ['Action Plan'],
    });
  });

  it('reads who prepares, reviews and signs each document, and cannot change it', async () => {
    const projectId = await w.go('Plate DP9');
    ai.reply({ tool: 'list_document_types' }, { say: 'Looked.' });
    await ask('designer', projectId, 'Who reviews the PID?');
    const list = JSON.parse(ai.results.at(-1)!).result;
    const pid = list.find((x: any) => x.code === 'PID');
    expect(pid).toMatchObject({
      name: 'Project Initiation Document',
      steps: ['1'],
      required: true,
      reviews: 'DARD',
    });
    // Nobody is named to prepare it, so it is whoever does the step: the tool leaves that out.
    expect(pid.prepares).toBeUndefined();
    const fea = list.find((x: any) => x.code === 'FEA');
    expect(fea).toEqual({ code: 'FEA', name: 'FEA report', steps: ['7', '8'], required: false });
    // The whole list reaches the model: a tool result is cut at 12,000 characters.
    expect(list.length).toBeGreaterThan(50);
    expect(ai.results.at(-1)!.length).toBeLessThan(9000);
    // A row taken off the list is not shown to it.
    expect(list.some((x: any) => x.code === 'RMT_X')).toBe(false);
    // Changing the list is for a person, on the page: no tool does it, and no card can carry it.
    expect(aiToolDefs().some((x) => x.endpoint.id === 'documentTypes.update')).toBe(false);
    expect(proposableCatalogue()).not.toContain('documentTypes.update');
  });
});
