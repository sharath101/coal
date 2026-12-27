import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { convertModel, designSubscriptions, sweepModels } from '../src/modules/documents/design';
import { aiToolDefs } from '../src/modules/ai/tools';
import { designSnapshots } from '../src/modules/documents/tables';
import { OutboxDispatcher } from '../src/modules/events/dispatcher';
import { files } from '../src/modules/files/tables';
import { FakeScanner } from './fakes';
import { createTestApp, type TestApp } from './helpers';
import { createWorld, type World } from './world';

/** The 3D view of a model (docs/documents-and-signing.md#the-3d-view-of-a-model), with the stand-in converter. */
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

let made = 0;
/** A made-up STEP file: the stand-in converter reads nothing of it, and each one is a file of its own. */
const stepBytes = () =>
  new TextEncoder().encode(
    `ISO-10303-21;\nHEADER;\n/* made-up model ${(made += 1)} */\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n`,
  );

/** A project at step 7 with a 3D model document, as the designer uploads it. */
async function modelAtStep7(name: string) {
  const id = await w.go(name);
  await w.advance(id, '6');
  const fileId = await w.upload('designer', 'plate.step', stepBytes());
  const doc = await ok(
    call('POST', `/projects/${id}/documents`, 'designer', {
      stepKey: '7',
      documentType: 'MDL',
      fileId,
    }),
  );
  return { id, doc, fileId };
}

const open = (docId: string, as = 'designer') => ok(call('GET', `/documents/${docId}`, as));
const links = (docId: string, n: number, as = 'designer') =>
  call('GET', `/documents/${docId}/versions/${n}/links`, as);
const snapshotOf = async (fileId: string) =>
  (await t.deps.db.select().from(designSnapshots).where(eq(designSnapshots.fileId, fileId)))[0];

/** Delivers the waiting events to the 3D view's subscriptions, and says which files were sent to the job. */
async function deliver(): Promise<string[]> {
  const sent: string[] = [];
  await new OutboxDispatcher(
    t.deps.db,
    designSubscriptions(async (fileId) => void sent.push(fileId)),
  ).drain();
  return sent;
}

describe('the 3D view of a model', () => {
  it('is made after a STEP file is saved, and opened only through the document', async () => {
    const { doc, fileId } = await modelAtStep7('Plate MA');
    // Saving does not wait for the view.
    expect(doc.current.model).toEqual({ status: 'waiting', sizeMm: null });
    expect((await ok(links(doc.id, 1))).model).toBeNull();

    expect(await deliver()).toContain(fileId);
    expect(await convertModel(t.deps, fileId)).toBe('ready');

    const ready = await open(doc.id);
    expect(ready.current.model).toEqual({ status: 'ready', sizeMm: { x: 60, y: 12, z: 3 } });
    // The STEP is still the document: the view changed nothing of the version.
    expect(ready.current.contentSha256).toBe(doc.current.contentSha256);
    expect(ready.current.file).toMatchObject({ name: 'plate.step', mimeType: 'model/step' });

    const found = await ok(links(doc.id, 1));
    expect(found.file.url).toMatch(/^http/);
    const view = await fetch(found.model.url);
    expect(await view.text()).toContain('glTF fake view');

    // The people who may open the version get the view; nobody else does.
    for (const as of ['lead', 'head', 'vp']) expect((await links(doc.id, 1, as)).status).toBe(200);
    expect((await links(doc.id, 1, 'outsider')).status).toBe(403);
    // And the view is no file of anyone's: it is never opened by its own link.
    const snapshot = await snapshotOf(fileId);
    for (const as of ['designer', 'lead', 'outsider']) {
      expect((await call('GET', `/files/${snapshot!.modelFileId}/link`, as)).status).toBe(403);
    }
  });

  it('is made once, however often the job runs', async () => {
    const { fileId } = await modelAtStep7('Plate MB');
    expect(await convertModel(t.deps, fileId)).toBe('ready');
    const calls = t.models.calls;
    expect(await convertModel(t.deps, fileId)).toBe('skipped');
    expect(t.models.calls).toBe(calls);
    const rows = await t.deps.db
      .select()
      .from(designSnapshots)
      .where(eq(designSnapshots.fileId, fileId));
    expect(rows).toHaveLength(1);
  });

  it('has none for a file that is not a model', async () => {
    const id = await w.go('Plate MC');
    await w.advance(id, '6');
    const fileId = await w.upload(
      'designer',
      'drawing.pdf',
      new TextEncoder().encode('%PDF-1.4 made-up drawing'),
    );
    const doc = await ok(
      call('POST', `/projects/${id}/documents`, 'designer', {
        stepKey: '7',
        documentType: 'DOC',
        title: 'Plate drawing',
        fileId,
      }),
    );
    expect(doc.current.model).toBeNull();
    expect(await deliver()).not.toContain(fileId);
    expect(await convertModel(t.deps, fileId)).toBe('skipped');
    expect(await snapshotOf(fileId)).toBeUndefined();
  });

  it('says so when the view could not be made or the file is too large, and keeps the file', async () => {
    for (const reason of ['failed', 'too_large'] as const) {
      const { doc, fileId } = await modelAtStep7(`Plate MD ${reason}`);
      t.models.answer = reason;
      try {
        expect(await convertModel(t.deps, fileId)).toBe(reason);
      } finally {
        t.models.answer = null;
      }
      expect((await open(doc.id)).current.model).toEqual({ status: reason, sizeMm: null });
      const found = await ok(links(doc.id, 1));
      expect(found.model).toBeNull();
      expect(found.file.url).toMatch(/^http/);
      // It is not tried again by itself.
      expect(await convertModel(t.deps, fileId)).toBe('skipped');
    }
  });

  it('follows the rule a link follows on virus scans', async () => {
    const scanned = { ...t.deps, scanner: new FakeScanner() };
    // Where a scanner is set up, a file it has not looked at waits.
    const waiting = await modelAtStep7('Plate ME');
    expect(await convertModel(scanned, waiting.fileId)).toBe('skipped');
    expect(await snapshotOf(waiting.fileId)).toBeUndefined();
    // Where there is none (the test deployment), it is converted all the same.
    expect(await convertModel(t.deps, waiting.fileId)).toBe('ready');

    // An infected file is never read.
    const infected = await modelAtStep7('Plate MF');
    await t.deps.db
      .update(files)
      .set({ scanStatus: 'infected' })
      .where(eq(files.id, infected.fileId));
    const calls = t.models.calls;
    expect(await convertModel(scanned, infected.fileId)).toBe('failed');
    expect(t.models.calls).toBe(calls);
  });

  it('is swept up when its event was missed, and when a worker stopped half way', async () => {
    const { fileId } = await modelAtStep7('Plate MG');
    const sweep = async () => {
      const sent: string[] = [];
      await sweepModels(t.deps, async (id) => void sent.push(id));
      return sent;
    };
    // No view and no row: the sweep sends it.
    expect(await sweep()).toContain(fileId);

    // A worker took it and stopped: after the time limit the sweep sends it again, and it can be taken.
    await t.deps.db.insert(designSnapshots).values({
      orgId: t.deps.config.orgId,
      fileId,
      status: 'waiting',
      updatedAt: new Date(Date.now() - t.deps.config.models.timeoutMs - 120_000),
    });
    expect(await sweep()).toContain(fileId);
    expect(await convertModel(t.deps, fileId)).toBe('ready');
    // Once it has a view the sweep leaves it alone.
    expect(await sweep()).not.toContain(fileId);

    // One that is being converted now is left to its worker.
    const busy = await modelAtStep7('Plate MH');
    await t.deps.db
      .insert(designSnapshots)
      .values({ orgId: t.deps.config.orgId, fileId: busy.fileId, status: 'waiting' });
    expect(await sweep()).not.toContain(busy.fileId);
    expect(await convertModel(t.deps, busy.fileId)).toBe('skipped');
  });

  it('gives the assistant a rough size through the document it already reads, and no more', async () => {
    const { doc, fileId } = await modelAtStep7('Plate MJ');
    expect(await convertModel(t.deps, fileId)).toBe('ready');
    const readDocument = aiToolDefs().find((tool) => tool.name === 'read_document')!;
    const seen = (as: string) =>
      open(doc.id, as).then(
        (d) =>
          (
            readDocument.shape(d as never, {} as never, {
              chatId: '',
              drawn: 0,
              sent: 0,
              left: 300_000,
              pictured: false,
            }).data as any
          ).current,
      );
    expect((await seen('designer')).model3d).toEqual({
      view: 'ready',
      approximateSizeMm: { x: 60, y: 12, z: 3 },
    });
    // No link and no file of the view reaches the model.
    expect(JSON.stringify(await seen('designer'))).not.toMatch(/glb|http/i);
    // Someone who may not open the draft gets nothing of it.
    expect((await call('GET', `/documents/${doc.id}`, 'outsider')).status).toBe(403);
  });

  it('is the same view for a version carried forward, with nothing converted again', async () => {
    const { id, doc, fileId } = await modelAtStep7('Plate MI');
    expect(await convertModel(t.deps, fileId)).toBe('ready');
    const calls = t.models.calls;

    await w.advance(id, '12', { from: '7' });
    await ok(
      call('POST', `/projects/${id}/steps/13/send-back`, 'head', {
        to: '7',
        reason: 'The lab test failed on the plate',
      }),
    );
    const carried = await open(doc.id);
    expect(carried.current).toMatchObject({ versionNo: 2, carried: true });
    expect(carried.current.model).toEqual({ status: 'ready', sizeMm: { x: 60, y: 12, z: 3 } });
    expect((await ok(links(doc.id, 2))).model.url).toMatch(/^http/);
    expect(t.models.calls).toBe(calls);
  });
});
