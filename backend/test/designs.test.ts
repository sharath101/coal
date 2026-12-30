import {
  drawingOf,
  keepDrawingNotes,
  readForDrawing,
  SAMPLE_DESIGNS,
  type DesignSize,
} from '@coal/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { stepFilesOfDesigns } from '../src/modules/designs/service';
import { convertModel, sweepModels } from '../src/modules/documents/design';
import { createTestApp, type TestApp } from './helpers';
import { addAdmin, createWorld, type World } from './world';

/** Designs, their proposals and their versions (docs/solidworks.md), with a stand-in for the CAD build. */
let t: TestApp;
let w: World;
let project: string;

beforeAll(async () => {
  t = await createTestApp();
  w = await createWorld(t);
  await addAdmin(t, w);
  project = await w.go('Made-up plate');
});
afterAll(async () => {
  await t?.close();
});

const call = (...args: Parameters<World['call']>) => w.call(...args);
const ok = (res: Promise<{ status: number; body: any }>) => w.ok(res);
const plate = SAMPLE_DESIGNS[0]!.recipe;

const start = async (name = 'Plate', as = 'designer') =>
  (await ok(call('POST', `/projects/${project}/designs`, as, { name }))).id as string;
const propose = (id: string, change: object = {}, as = 'designer') =>
  call('POST', `/designs/${id}/proposals`, as, {
    kind: 'part',
    title: 'A plain plate',
    ...plate,
    ...change,
  });
const read = (id: string, as = 'designer') => ok(call('GET', `/designs/${id}`, as));

let made = 0;
const file = (as: string, name: string) =>
  w.upload(
    as,
    name,
    new TextEncoder().encode(`made-up ${name} ${(made += 1)}`),
    'internal',
    'design',
  );

describe('a design started with one press', () => {
  const press = (as = 'designer') =>
    ok(call('POST', `/projects/${project}/designs`, as, {})) as Promise<{
      id: string;
      name: string;
    }>;

  it('needs no name, and leaves no empty one behind when it is pressed twice', async () => {
    const first = await press();
    expect(first.name).toBe('New design');
    expect((await press()).id).toBe(first.id);
    // Another person's is their own, and one that was used is not given again.
    expect((await press('lead')).id).not.toBe(first.id);
    await ok(propose(first.id));
    expect((await press()).id).not.toBe(first.id);
  });

  it('is only for who may start one', async () => {
    for (const as of ['pme', 'outsider']) {
      expect((await call('POST', `/projects/${project}/designs`, as, {})).status, as).toBe(403);
    }
  });
});

describe('a design', () => {
  it('starts with an empty brief, and is listed in its project', async () => {
    const id = await start('Bone plate');
    const d = await read(id);
    expect(d).toMatchObject({ name: 'Bone plate', proposal: null, versions: [], found: [] });
    expect(d.brief).toMatchObject({ purpose: '', keeps: [], changes: [] });
    expect(d.can).toEqual({ write: true, openFiles: true });
    const list = await ok(call('GET', `/projects/${project}/designs`, 'lead'));
    expect(list.items).toContainEqual(
      expect.objectContaining({ id, version: null, proposals: 0, createdBy: expect.anything() }),
    );
  });

  it('is for the people of the project: others see nothing of it, and only designers change it', async () => {
    const id = await start('Private plate');
    // AEMS is on every project's team: they look at the design for the material and the FEA.
    for (const as of ['lead', 'head', 'vp', 'pme', 'aems'])
      expect((await call('GET', `/designs/${id}`, as)).status, as).toBe(200);
    for (const as of ['md', 'outsider', 'leadOther']) {
      expect((await call('GET', `/designs/${id}`, as)).status, as).toBe(403);
      expect((await call('GET', `/projects/${project}/designs`, as)).status, as).toBe(403);
    }
    expect((await read(id, 'pme')).can).toEqual({ write: false, openFiles: false });
    for (const as of ['pme', 'vp', 'aems', 'leadOther']) {
      expect((await propose(id, {}, as)).status, as).toBe(403);
      expect((await call('PATCH', `/designs/${id}`, as, { name: 'Mine' })).status, as).toBe(403);
      expect(
        (await call('POST', `/projects/${project}/designs`, as, { name: 'Another' })).status,
        as,
      ).toBe(403);
    }
  });

  it('offers each person the projects they work on', async () => {
    const offered = async (as: string) =>
      (await ok(call('GET', '/designs/projects', as))).items.map((p: { id: string }) => p.id);
    for (const as of ['designer', 'lead', 'head']) expect(await offered(as), as).toContain(project);
    for (const as of ['md', 'outsider', 'leadOther']) expect(await offered(as), as).toEqual([]);
  });

  it('keeps the lines of the brief that were not changed', async () => {
    const id = await start();
    await ok(
      call('PATCH', `/designs/${id}`, 'designer', { brief: { purpose: 'Hold a made-up bone' } }),
    );
    await ok(
      call('PATCH', `/designs/${id}`, 'lead', { brief: { changes: ['Thinner: lower profile'] } }),
    );
    expect((await read(id)).brief).toMatchObject({
      purpose: 'Hold a made-up bone',
      changes: ['Thinner: lower profile'],
    });
  });

  it('is put away, not deleted', async () => {
    const id = await start('Old idea');
    await ok(call('PATCH', `/designs/${id}`, 'designer', { putAway: true }));
    const list = await ok(call('GET', `/projects/${project}/designs`, 'designer'));
    expect(list.items.map((d: { id: string }) => d.id)).not.toContain(id);
    expect((await read(id)).putAway).toBe(true);
  });
});

describe('a proposal', () => {
  it('is built by COAL, and saved with its sizes, its steps in words and its 3D view', async () => {
    const id = await start();
    const r = await ok(propose(id));
    expect(r.problems).toEqual([]);
    expect(r.proposal).toMatchObject({
      number: 1,
      viaAi: false,
      facts: { sizeMm: { x: 60, y: 12, z: 3 } },
      built: null,
    });
    expect(r.proposal.words[0]).toBe('Pull a 60 × 12 rectangle into 3 mm of material');
    // The builder is given numbers, never formulas.
    expect(JSON.stringify(t.designs.asked.at(-1))).not.toContain('=');
    expect((await read(id)).proposal.number).toBe(1);

    const links = await ok(call('GET', `/designs/${id}/proposals/1/links`, 'lead'));
    expect(await (await fetch(links.view.url)).text()).toContain('glTF');
    expect(await (await fetch(links.step.url)).text()).toContain('ISO-10303-21');
    expect((await call('GET', `/designs/${id}/proposals/1/links`, 'outsider')).status).toBe(403);
    expect((await call('GET', `/designs/${id}/proposals/2`, 'designer')).status).toBe(404);
  });

  it('is not saved when a step is wrong, or can’t be built: the answer says why', async () => {
    const id = await start();
    const steps = structuredClone(plate.steps) as { diameter?: unknown }[];
    steps[1]!.diameter = 3.5;
    const wrong = await ok(propose(id, { steps }));
    expect(wrong.proposal).toBeNull();
    expect(wrong.problems).toMatchObject([{ step: 'First hole', code: 'unnamed_number' }]);

    t.designs.next = {
      ok: false,
      problem: { step: 'Hole row', code: 'removes_nothing', detail: 'Copy 5 misses the part.' },
    };
    expect((await ok(propose(id))).problems).toMatchObject([{ code: 'removes_nothing' }]);
    t.designs.next = { ok: false, problem: null, detail: 'too slow' };
    expect(await propose(id)).toMatchObject({
      status: 503,
      body: { code: 'DESIGN_BUILD_FAILED' },
    });
    expect((await read(id)).proposal).toBeNull();
  });

  it('takes a number a person typed as given by them', async () => {
    const id = await start();
    const why = { source: 'proposed', from: 'usual for a small plate' };
    const sizes = plate.sizes.map((s) => (s.name === 'Thickness' ? { ...s, ...why } : s));
    await ok(propose(id, { sizes }));
    const typed = sizes.map((s) => (s.name === 'Thickness' ? { ...s, value: 2.5 } : s));
    const r = await ok(propose(id, { sizes: typed }));
    expect(r.proposal.number).toBe(2);
    expect(r.proposal.sizes.find((s: DesignSize) => s.name === 'Thickness')).toMatchObject({
      value: 2.5,
      source: 'given',
      confirmed: true,
    });
    // The first stays as it was.
    const first = await ok(call('GET', `/designs/${id}/proposals/1`, 'designer'));
    expect(first.sizes).toContainEqual(expect.objectContaining({ name: 'Thickness', value: 3 }));
  });

  it('has its guesses confirmed by the designer, and only by someone who designs', async () => {
    const id = await start();
    const sizes = plate.sizes.map((s) => ({ ...s, source: 'proposed', from: 'usual' }));
    await ok(propose(id, { sizes }));
    const confirm = (names: string[], as = 'designer') =>
      call('POST', `/designs/${id}/proposals/1/confirm`, as, { names });
    const r = await ok(confirm(['Thickness']));
    const settled = r.sizes.filter((s: DesignSize) => s.confirmed).map((s: DesignSize) => s.name);
    expect(settled).toEqual(['Thickness']);
    // Still the same proposal, and still said to be proposed: a person stands behind it now.
    expect(r).toMatchObject({ number: 1, facts: { volumeMm3: 2044.55 } });
    expect((await confirm(['Depth'])).status).toBe(400);
    expect((await confirm(['Width'], 'pme')).status).toBe(403);
  });

  it('for the open part is steps and new numbers, which only SolidWorks can build', async () => {
    const id = await start();
    const before = t.designs.asked.length;
    const sizes = [
      { name: 'Hole', value: 3.5, unit: 'mm', source: 'given' },
      { name: 'New length', value: 72, unit: 'mm', source: 'given' },
    ];
    const hole = {
      do: 'hole',
      name: 'New hole',
      plane: 'XY',
      at: [[0, 0]],
      from: '=New length',
      to: 0,
      diameter: '=Hole',
    };
    const change = { kind: 'change', title: 'A hole, and longer', sizes, steps: [hole] };
    const dimensions = [{ dimension: 'D1@Sketch1', to: '=New length' }];
    const r = await ok(propose(id, { ...change, dimensions }));
    expect(r.proposal).toMatchObject({
      kind: 'change',
      facts: null,
      dimensions: [{ dimension: 'D1@Sketch1', to: 72 }],
    });
    expect(r.proposal.words).toHaveLength(2);
    expect(t.designs.asked.length).toBe(before);
    // The whole part stays in view beside it.
    expect(await read(id)).toMatchObject({ proposal: { number: 1 }, part: null });
    await ok(propose(id));
    await ok(propose(id, { ...change, dimensions }));
    expect(await read(id)).toMatchObject({
      proposal: { number: 3, kind: 'change' },
      part: { number: 2, kind: 'part' },
    });

    const bare = await ok(propose(id, { ...change, dimensions: [{ dimension: 'D1@S', to: 72 }] }));
    expect(bare.problems).toMatchObject([{ code: 'dimension' }]);
    const empty = await ok(propose(id, { ...change, steps: [], dimensions: [] }));
    expect(empty.problems).toMatchObject([{ code: 'nothing' }]);
  });

  it('is compared with what SolidWorks measured', async () => {
    const id = await start();
    await ok(propose(id));
    const report = (x: number, as = 'designer') =>
      call('POST', `/designs/${id}/proposals/1/built`, as, {
        facts: { sizeMm: { x, y: 12, z: 3 }, volumeMm3: 2044.5 },
      });
    expect((await ok(report(60))).built.differences).toEqual([]);
    const off = await ok(report(61));
    expect(off.built.differences).toHaveLength(1);
    expect(off.built.by.name).toBe('Dev Example');
    expect((await report(60, 'pme')).status).toBe(403);
  });
});

describe('a drawing', () => {
  /** Sends a file as the add-in does for a drawing: to be read, and never completed. */
  const send = async (as: string, name = 'grip.STEP', text = 'ISO-10303-21; the open part') => {
    const bytes = new TextEncoder().encode(text);
    const body = { name, size: bytes.length, purpose: 'design' };
    const { file: row, upload } = await ok(call('POST', '/files/upload-url', as, body));
    await fetch(upload.url, { method: 'PUT', headers: upload.headers, body: bytes });
    return row.id as string;
  };
  const draw = (id: string, body: object, as = 'designer') =>
    call('POST', `/designs/${id}/drawing`, as, body);
  const filesNow = async () =>
    (await t.deps.db.execute(sql`select count(*)::int as n from files`)).rows[0]!.n;

  it('of a part COAL built starts from that part, with the lines of every view it can have', async () => {
    const id = await start();
    await ok(propose(id));
    const read = await ok(draw(id, { proposal: 1 }));
    expect(t.designs.given.at(-1)).toContain('fake part of');
    // What the page works the drawing out from, by itself and again for each thing that is said.
    const plan = drawingOf(read.shape, { threads: read.threads });
    expect(plan.views.map((v) => v.key)).toEqual(['side', 'end', 'cut']);
    expect(plan).toMatchObject({ proven: true, gaps: [] });
    expect(read.threads).toEqual([]);
    // From the side, from its end, cut through, and the whole of it.
    expect(read.seen.map((v: { cut?: unknown }) => !!v.cut)).toEqual([false, false, true, false]);
    expect(read.seen[2].hatched).toHaveLength(1);
  });

  it('of a part COAL built knows its threads, which the shape doesn’t show', async () => {
    const id = await start();
    const thread = { do: 'thread', name: 'Its thread', face: '+X' };
    const shaft = {
      do: 'pull',
      name: 'Shaft',
      plane: 'YZ',
      outline: { shape: 'circle', diameter: '=Wide' },
      from: 0,
      to: '=Long',
    };
    const size = (name: string, value: number) => ({
      name,
      value,
      source: 'proposed',
      from: 'usual',
    });
    const proposed = await ok(
      propose(id, {
        sizes: [size('Wide', 24), size('Long', 48), size('Pitch', 2), size('Thread', 12)],
        steps: [shaft, { ...thread, diameter: '=Wide', pitch: '=Pitch', length: '=Thread' }],
      }),
    );
    expect(proposed.problems).toEqual([]);
    const { threads, shape } = await ok(draw(id, { proposal: 1 }));
    // On the stand-in's own part, which is as wide there with a small edge at its end.
    expect(threads).toEqual([{ name: 'M24 × 2', middle: [47.5, 0, 0], radius: 12, long: 12 }]);
    const said = drawingOf(shape, { threads }).sizes.map((s) => s.words);
    expect(said).toContain('M24 X 2 THREAD X 12.00 LONG');
  });

  it('of the open part is read once, and nothing of the part is kept', async () => {
    const id = await start();
    const before = await filesNow();
    const fileId = await send('designer');
    const { shape, threads } = await ok(draw(id, { fileId, threads: true }));
    expect(t.designs.given.at(-1)).toBe('ISO-10303-21; the open part');
    // A thread is a mark, which the shape doesn't show: the designer hears of it.
    expect(drawingOf(shape, { threads })).toMatchObject({
      proven: false,
      gaps: [{ what: 'threads' }],
    });
    expect(await filesNow()).toBe(before);
    expect((await draw(id, { fileId, threads: false })).status).toBe(404);
    expect((await read(id)).versions).toEqual([]);
  });

  it('is only for the people who design, and only of what they sent themselves', async () => {
    const id = await start();
    await ok(propose(id));
    for (const as of ['lead', 'head']) await ok(draw(id, { proposal: 1 }, as));
    for (const as of ['pme', 'aems', 'vp', 'outsider']) {
      expect((await draw(id, { proposal: 1 }, as)).status, as).toBe(403);
    }
    const theirs = await send('lead');
    expect((await draw(id, { fileId: theirs, threads: false })).status).toBe(403);
    // It is still there for the one who sent it.
    await ok(draw(id, { fileId: theirs, threads: false }, 'lead'));
  });

  it('says so when there is no part to draw', async () => {
    const id = await start();
    const wrong = await send('designer', 'notes.pdf', '%PDF-1.4 no part');
    expect((await draw(id, { fileId: wrong, threads: false })).status).toBe(400);
    expect((await draw(id, { proposal: 1 })).status).toBe(404);
    const { file: row } = await ok(
      call('POST', '/files/upload-url', 'designer', { name: 'a.step', size: 9, purpose: 'design' }),
    );
    expect(await draw(id, { fileId: row.id, threads: false })).toMatchObject({
      status: 409,
      body: { code: 'UPLOAD_INCOMPLETE' },
    });
    // A finished upload is a stored file: it is not one to read and drop.
    const kept = await file('designer', 'kept.step');
    expect((await draw(id, { fileId: kept, threads: false })).status).toBe(409);
    t.designs.readable = false;
    const fileId = await send('designer');
    expect(await draw(id, { fileId, threads: false })).toMatchObject({
      status: 503,
      body: { code: 'DRAWING_FAILED' },
    });
    t.designs.readable = true;
  });

  const NOTES = {
    sheet: 'A made-up sheet',
    title: { number: 'MU 1000/01', material: '' },
    marks: [
      { key: 'length 1', what: 'length', value: 4, tolerance: { upper: 0.2, lower: -0.2 } },
      { key: 'diameter left 1', what: 'diameter', value: 9, critical: true },
    ],
  };
  const keep = (id: string, body: object = NOTES, as = 'designer') =>
    call('PUT', `/designs/${id}/drawing`, as, body);

  it('keeps what the designer said for it, and says it again the next time', async () => {
    const id = await start();
    expect((await read(id)).drawing).toBeNull();
    expect(await ok(keep(id))).toEqual(NOTES);
    // An empty line was emptied on purpose, so it stays empty.
    expect((await read(id)).drawing).toEqual(NOTES);
    const later = { ...NOTES, sheet: null, marks: [] };
    await ok(keep(id, later, 'lead'));
    expect((await read(id)).drawing).toEqual(later);
    expect((await keep(id, { ...NOTES, marks: [{ key: 'length 1' }] })).status).toBe(400);
  });

  it('lets only the people who design say it, and never the assistant', async () => {
    const id = await start();
    for (const as of ['pme', 'aems', 'vp', 'outsider']) {
      expect((await keep(id, NOTES, as)).status, as).toBe(403);
    }
    expect((await read(id)).drawing).toBeNull();
    // A tolerance, and which size is critical, are a person's to say (docs/drawings.md).
    expect(keepDrawingNotes.aiTier).toBe('never');
    expect(readForDrawing.aiTier).toBe('none');
  });
});

describe('a version', () => {
  const save = (id: string, files: object[], as = 'designer', more: object = {}) =>
    call('POST', `/designs/${id}/versions`, as, { files, ...more });

  it('keeps the SolidWorks file with its STEP, and each save is a new one', async () => {
    const id = await start();
    const native = await file('designer', 'plate.SLDPRT');
    const step = await file('designer', 'plate.step');
    const files = [
      { fileId: native, role: 'native' },
      { fileId: step, role: 'step' },
    ];
    const v1 = await ok(save(id, files, 'designer', { note: 'First try' }));
    expect(v1).toMatchObject({ versionNo: 1, note: 'First try', model: { status: 'waiting' } });
    const v2 = await ok(
      save(id, [{ fileId: await file('designer', 'plate.sldprt'), role: 'native' }]),
    );
    expect(v2).toMatchObject({ versionNo: 2, model: null });
    expect((await read(id)).versions.map((v: { versionNo: number }) => v.versionNo)).toEqual([
      2, 1,
    ]);

    // Its STEP gets a 3D view, as a document's does.
    const sent: string[] = [];
    await sweepModels(
      t.deps,
      async (f) => void sent.push(f),
      await stepFilesOfDesigns(t.deps.db, t.deps.config.orgId),
    );
    expect(sent).toContain(step);
    expect(await convertModel(t.deps, step)).toBe('ready');
    const links = await ok(call('GET', `/designs/${id}/versions/1/links`, 'designer'));
    expect(links.view.url).toMatch(/^http/);
    expect(links.files.map((f: { role: string }) => f.role).sort()).toEqual(['native', 'step']);
  });

  it('gives the SolidWorks file only to the people who design', async () => {
    const id = await start();
    const native = await file('designer', 'plate.sldprt');
    const step = await file('designer', 'plate.step');
    await ok(
      save(id, [
        { fileId: native, role: 'native' },
        { fileId: step, role: 'step' },
      ]),
    );
    const roles = async (as: string) =>
      (await ok(call('GET', `/designs/${id}/versions/1/links`, as))).files.map(
        (f: { role: string }) => f.role,
      );
    expect((await roles('lead')).sort()).toEqual(['native', 'step']);
    for (const as of ['pme', 'vp']) expect(await roles(as), as).toEqual(['step']);
    expect((await call('GET', `/designs/${id}/versions/1/links`, 'outsider')).status).toBe(403);
    // Nor by the file's own link.
    expect((await call('GET', `/files/${native}/link`, 'pme')).status).toBe(403);
  });

  it('refuses a file in the wrong place, someone else’s file, and a version with no part', async () => {
    const id = await start();
    const native = await file('designer', 'plate.sldprt');
    const picture = await file('designer', 'plate.png');
    expect((await save(id, [{ fileId: picture, role: 'picture' }])).status).toBe(400);
    expect((await save(id, [{ fileId: picture, role: 'native' }])).status).toBe(400);
    expect((await save(id, [{ fileId: native, role: 'native' }], 'lead')).status).toBe(403);
    expect((await read(id)).versions).toEqual([]);
  });

  it('is never changed or removed', async () => {
    const id = await start();
    await ok(save(id, [{ fileId: await file('designer', 'plate.sldprt'), role: 'native' }]));
    for (const change of [
      sql`update design_versions set note = 'x'`,
      sql`delete from design_version_files`,
    ]) {
      await expect(t.deps.db.execute(change)).rejects.toThrow();
    }
  });
});

describe('SolidWorks’ own files', () => {
  it('are accepted for a design, and still not as an ordinary upload', async () => {
    const upload = (purpose?: string) =>
      call('POST', '/files/upload-url', 'designer', { name: 'part.sldprt', size: 10, purpose });
    expect((await upload('design')).status).toBe(201);
    expect(await upload()).toMatchObject({ status: 400, body: { code: 'UPLOAD_NOT_ALLOWED' } });
  });
});

describe('a part the admin tries out (P170)', () => {
  const startTest = async () => (await ok(call('POST', '/designs/tests', 'admin'))).id as string;

  it('belongs to no project, and needs no name', async () => {
    const first = await ok(call('POST', '/designs/tests', 'admin'));
    const second = await ok(call('POST', '/designs/tests', 'admin'));
    expect(first).toMatchObject({ projectId: null, projectCode: null, can: { write: true } });
    expect([first.name, second.name]).toEqual(['Test part 1', 'Test part 2']);
    await ok(propose(first.id, { title: 'A plate with four holes' }, 'admin'));
    const { items } = await ok(call('GET', '/designs/tests', 'admin'));
    // The one worked on last comes first, and says what was made in it.
    expect(items[0]).toMatchObject({ id: first.id, latest: 'A plate with four holes' });
    expect(items).toHaveLength(2);
  });

  it('is made, changed, built and saved as any design is', async () => {
    const id = await startTest();
    const sizes = plate.sizes.map((s) => ({ ...s, source: 'proposed', from: 'usual' }));
    await ok(propose(id, { sizes }, 'admin'));
    await ok(call('POST', `/designs/${id}/proposals/1/confirm`, 'admin', { names: ['Width'] }));
    await ok(call('PATCH', `/designs/${id}`, 'admin', { brief: { purpose: 'A try' } }));
    const links = await ok(call('GET', `/designs/${id}/proposals/1/links`, 'admin'));
    expect(await (await fetch(links.view.url)).text()).toContain('glTF');
    const { shape } = await ok(call('POST', `/designs/${id}/drawing`, 'admin', { proposal: 1 }));
    expect(drawingOf(shape).sizes.length).toBeGreaterThan(0);
    const notes = { sheet: null, title: { number: 'T 1' }, marks: [] };
    await ok(call('PUT', `/designs/${id}/drawing`, 'admin', notes));
    const facts = { sizeMm: { x: 60, y: 12, z: 3 }, volumeMm3: 2044.5 };
    const built = await ok(call('POST', `/designs/${id}/proposals/1/built`, 'admin', { facts }));
    expect(built.built.differences).toEqual([]);
    const native = await file('admin', 'try.sldprt');
    const files = [{ fileId: native, role: 'native' }];
    await ok(call('POST', `/designs/${id}/versions`, 'admin', { files }));
    const saved = await ok(call('GET', `/designs/${id}/versions/1/links`, 'admin'));
    expect(saved.files.map((f: { role: string }) => f.role)).toEqual(['native']);
  });

  it('is the admin’s alone', async () => {
    const id = await startTest();
    for (const as of ['designer', 'lead', 'head', 'vp', 'md']) {
      expect((await call('GET', `/designs/${id}`, as)).status, as).toBe(403);
      expect((await call('GET', '/designs/tests', as)).status, as).toBe(403);
      expect((await call('POST', '/designs/tests', as)).status, as).toBe(403);
    }
    // Nor is it among any project's designs.
    const list = await ok(call('GET', `/projects/${project}/designs`, 'head'));
    expect(list.items.map((d: { id: string }) => d.id)).not.toContain(id);
  });

  it('opens nothing of the projects to the admin', async () => {
    const id = await start('A project’s own plate');
    await ok(propose(id));
    const native = await file('designer', 'plate.sldprt');
    await ok(
      call('POST', `/designs/${id}/versions`, 'designer', {
        files: [{ fileId: native, role: 'native' }],
      }),
    );
    for (const [method, url, body] of [
      ['GET', `/projects/${project}/designs`],
      ['POST', `/projects/${project}/designs`, { name: 'Mine' }],
      ['GET', '/designs/projects'],
      ['GET', `/designs/${id}`],
      ['GET', `/designs/${id}/proposals/1`],
      ['GET', `/designs/${id}/proposals/1/links`],
      ['GET', `/designs/${id}/versions/1/links`],
      ['PATCH', `/designs/${id}`, { name: 'Mine' }],
      ['POST', `/designs/${id}/proposals`, { kind: 'part', title: 'Mine', ...plate }],
      ['POST', `/designs/${id}/drawing`, { proposal: 1 }],
      ['PUT', `/designs/${id}/drawing`, { sheet: null, title: {}, marks: [] }],
      ['GET', `/files/${native}/link`],
    ] as [Parameters<World['call']>[0], string, object?][]) {
      const res = await call(method, url, 'admin', body);
      expect(res.status, `${method} ${url}`).toBe(403);
      expect(JSON.stringify(res.body), url).not.toContain('plate');
    }
  });

  it('is all the admin may upload files for', async () => {
    const upload = (more: object) =>
      call('POST', '/files/upload-url', 'admin', { name: 'x.pdf', size: 10, ...more });
    expect((await upload({ origin: 'outside' })).status).toBe(201);
    expect((await upload({ purpose: 'design' })).status).toBe(201);
    expect((await upload({})).status).toBe(403);
  });
});
