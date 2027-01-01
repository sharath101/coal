import {
  drawingOf,
  keepDrawingNotes,
  ProposeDesignBody,
  readForDrawing,
  reportDesignBuild,
  SAMPLE_DESIGNS,
  type DesignProposal,
  type DesignSize,
  type SeenView,
  type ThreadFacts,
} from '@coal/shared';
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Actor } from '../src/core/http/context';
import { lastProposed, propose as proposeIn, stepFilesOfDesigns } from '../src/modules/designs/service'; // prettier-ignore
import { designProposals } from '../src/modules/designs/tables';
import { convertModel, sweepModels } from '../src/modules/documents/design';
import { ScriptedAi } from './fakes';
import { createTestApp, type TestApp } from './helpers';
import { addAdmin, createWorld, type World } from './world';

/** Designs, their proposals and their versions (docs/solidworks.md), with a stand-in for the CAD build. */
let t: TestApp;
let w: World;
let project: string;
const ai = new ScriptedAi();

beforeAll(async () => {
  t = await createTestApp({}, { ai });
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

const size = (name: string, value: number) => ({ name, value, source: 'given' });
/** A made-up stud with two threads: one outside, from its right end, and one in the hole in its left end. */
const stud = {
  title: 'A stud',
  sizes: [
    size('Wide', 24),
    size('Long', 48),
    size('Pitch', 2),
    size('Thread', 12),
    size('Screw', 6),
    size('Screw pitch', 1),
    size('Deep', 10),
  ],
  steps: [
    {
      do: 'pull',
      name: 'Shaft',
      plane: 'YZ',
      outline: { shape: 'circle', diameter: '=Wide' },
      from: 0,
      to: '=Long',
    },
    {
      do: 'thread',
      name: 'Outside',
      face: '+X',
      diameter: '=Wide',
      pitch: '=Pitch',
      length: '=Thread',
    },
    {
      do: 'hole',
      name: 'Socket',
      plane: 'YZ',
      at: [[0, 0]],
      from: 0,
      to: '=Deep',
      diameter: '=Screw - Screw pitch',
      thread: { diameter: '=Screw', pitch: '=Screw pitch' },
    },
  ],
};

const sample = (key: string) => {
  const { name: title, recipe } = SAMPLE_DESIGNS.find((s) => s.key === key)!;
  return { title, ...recipe };
};
/** Sizes with other numbers for some of them, as the page sends them. */
const typedOver = (sizes: object[], values: Record<string, number>) =>
  sizes.map((s: any) => (s.name in values ? { ...s, value: values[s.name] } : s));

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

/** Asks for a part whose build goes on until it is let go. */
const ask = async (id: string, change: object = {}) => {
  const before = t.designs.asked.length;
  let finish = () => {};
  t.designs.wait = new Promise<void>((done) => (finish = done));
  const answer = ok(propose(id, change));
  await vi.waitFor(() => expect(t.designs.asked.length).toBe(before + 1));
  return { answer, finish };
};
/** The assistant sends a part. Gives the part that stands then. */
const sendByAi = async (id: string, { sizes, steps }: { sizes: object[]; steps: object[] }) => {
  const context = { projectId: project, designId: id };
  const chat = (await ok(call('POST', '/ai/chats', 'designer', { context }))).id;
  const input = { title: 'A real one', sizes, steps };
  ai.reply({ tool: 'propose_design', input }, { say: 'It is ready.' });
  await ok(call('POST', `/ai/chats/${chat}/messages`, 'designer', { text: 'Make it real' }));
  return (await read(id)).part;
};
/** Its proposals become as they were kept before COAL looked at this on its own build. */
const forget = (id: string, what: 'threads' | 'isFileSound') =>
  t.deps.db
    .update(designProposals)
    .set({ facts: sql`${designProposals.facts} - ${what}::text` })
    .where(eq(designProposals.designId, id));
/** What SolidWorks measured on a part, and what it said of it. */
const reportBuilt = (id: string, n: number, more: object = {}, as = 'designer') =>
  call('POST', `/designs/${id}/proposals/${n}/built`, as, {
    facts: { sizeMm: { x: 60, y: 12, z: 3 }, volumeMm3: 2044.5 },
    ...more,
  });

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

  it('asked for first and done last does not take the place of the newer one', async () => {
    const id = await start();
    const first = await ask(id, { title: 'First' });
    const second = await ask(id, { title: 'Second' });
    second.finish();
    expect((await second.answer).proposal.number).toBe(1);
    first.finish();
    // Whoever asked for it is told: what they wanted is not in the part that stands.
    expect(await first.answer).toMatchObject({ proposal: null, problems: [{ code: 'overtaken' }] });
    expect((await read(id)).part).toMatchObject({ number: 1, title: 'Second' });

    // Side by side, and done in the order they were asked for: both are kept, and the last one stands.
    const both = [await ask(id, { title: 'Third' }), await ask(id, { title: 'Fourth' })];
    for (const { answer, finish } of both) {
      finish();
      await answer;
    }
    expect((await read(id)).part).toMatchObject({ number: 3, title: 'Fourth' });
  });

  it('asked for in the same instant as another one is kept beside it: neither is the newer one', async () => {
    const id = await start();
    const clock = vi.spyOn(t.deps, 'now').mockReturnValue(new Date());
    try {
      const both = [await ask(id, { title: 'First' }), await ask(id, { title: 'Second' })];
      for (const { answer, finish } of both) {
        finish();
        expect((await answer).problems).toEqual([]);
      }
    } finally {
      clock.mockRestore();
    }
    expect((await read(id)).part).toMatchObject({ number: 2, title: 'Second' });
  });

  it('is kept though a change to the open part was asked for while COAL was making it', async () => {
    const id = await start();
    const slow = await ask(id, stud);
    const hole = {
      kind: 'change',
      title: 'A hole',
      sizes: [size('Hole', 3)],
      steps: [{ ...stud.steps[2], to: '=Hole', diameter: '=Hole', thread: undefined }],
    };
    expect((await ok(propose(id, hole, 'lead'))).proposal.number).toBe(1);
    slow.finish();
    expect((await slow.answer).proposal).toMatchObject({ number: 2, kind: 'part' });
    expect((await read(id)).part.number).toBe(2);
  });

  it('waits its turn beside the others of whoever asked for it, and so does the reading of one', async () => {
    const id = await start();
    const { whose } = t.designs;
    const from = whose.length;
    await ok(propose(id));
    await ok(propose(id, {}, 'lead'));
    await ok(call('POST', `/designs/${id}/drawing`, 'lead', { proposal: 1 }));
    expect(whose.slice(from)).toEqual(w.ids('designer', 'lead', 'lead'));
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

  it('for the open part leaves the whole part standing behind it, for the assistant too', async () => {
    const id = await start();
    const last = () => lastProposed(t.deps.db, id);
    expect(await last()).toBeNull();
    const hole = {
      kind: 'change',
      title: 'A hole',
      sizes: [size('Hole', 3)],
      steps: [{ ...stud.steps[2], to: '=Hole', diameter: '=Hole', thread: undefined }],
    };
    await ok(propose(id, hole));
    expect(await last()).toMatchObject({ kind: 'change', threads: [], part: null });
    const { solid, facts } = (await ok(propose(id, stud))).proposal;
    const untried = { built: false, refused: false };
    const own = { kind: 'part', solid, dimensions: [], threads: facts.threads, ...untried };
    const part = { number: 2, solid, askedAt: undefined };
    expect(await last()).toEqual({ ...own, part });
    await ok(propose(id, hole));
    expect(await last()).toMatchObject({ kind: 'change', solid: [{ do: 'hole' }], part });
    // What they asked the assistant for is in the last part that it made itself. A person only changes its sizes.
    const { createdAt } = await sendByAi(id, { ...stud, steps: stud.steps.slice(0, 2) });
    const askedAt = new Date(createdAt);
    expect((await last())!.part).toMatchObject({ number: 4, askedAt });
    await ok(propose(id, { from: 4, sizes: typedOver(stud.sizes, { Long: 52 }) }));
    expect((await last())!.part).toMatchObject({ number: 5, askedAt });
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

describe('a size that a person changes', () => {
  /** What a page from before COAL cut threads knows of one on a shaft: any other word is gone when it reads the part. */
  const KNOWN_BEFORE = ['do', 'name', 'face', 'diameter', 'pitch', 'length'];
  const readBefore = (steps: object[]) =>
    steps.map((s: any) =>
      s.do === 'thread'
        ? Object.fromEntries(Object.entries(s).filter(([word]) => KNOWN_BEFORE.includes(word)))
        : s,
    );
  const NEWER = 'The part was changed meanwhile. Look at the new one, and change the size there.';

  it('leaves its steps as they are, whatever the page that sends them has dropped of them', async () => {
    for (const key of ['lead-pin', 'bone-screw']) {
      const id = await start();
      const { proposal: first } = await ok(propose(id, sample(key)));
      const change = (length: number, more: object) =>
        propose(id, { sizes: typedOver(first.sizes, { Length: length }), ...more });
      // A page that was open during the update doesn't say which part it shows.
      const { proposal } = await ok(change(24, { steps: readBefore(first.steps) }));
      expect(proposal, key).toMatchObject({ number: 2, facts: { threads: [{ cut: true }] } });
      expect(proposal.steps, key).toEqual(first.steps);
      expect(proposal.words.at(-1), key).toBe(first.words.at(-1));
      expect(proposal.sizes, key).toContainEqual(
        expect.objectContaining({ name: 'Length', value: 24, source: 'given', confirmed: true }),
      );
      const { proposal: next } = await ok(change(26, { from: 2, steps: [first.steps[0]] }));
      expect([next.number, next.steps], key).toEqual([3, first.steps]);
    }
  });

  it('leaves what the part can’t have as it is, also a line that isn’t shown while all threads are cut', async () => {
    const id = await start();
    const leftOut = ['the spiral of the thread', 'the flutes'];
    const { proposal: shown } = await ok(propose(id, { ...stud, leftOut }));
    expect(shown.leftOut).toEqual(['the flutes']);
    t.designs.marked = { Socket: 'no_room' };
    const sizes = typedOver(shown.sizes, { Long: 52 });
    const { proposal } = await ok(propose(id, { ...stud, sizes, leftOut: shown.leftOut, from: 1 }));
    t.designs.marked = {};
    expect(proposal.leftOut).toEqual(leftOut);
  });

  it('is of the part they had before them: a newer one is not undone, and only what they typed is theirs', async () => {
    const id = await start();
    const own = (core: number) => ({
      ...sample('bone-screw'),
      sizes: typedOver(sample('bone-screw').sizes, { Core: core }).map((s) => ({
        ...s,
        source: 'proposed',
        from: 'usual',
      })),
    });
    const { proposal: shown } = await ok(propose(id, own(3)));
    await sendByAi(id, own(3.2));
    // The lead's page still shows the first.
    const change = (p: DesignProposal, long: number, more: object = {}) =>
      ok(propose(id, { from: p.number, steps: p.steps, sizes: typedOver(p.sizes, { Length: long }), ...more }, 'lead')); // prettier-ignore
    const late = await change(shown, 16);
    expect(late).toMatchObject({
      proposal: null,
      problems: [{ code: 'overtaken', detail: NEWER }],
    });
    // Nor is a thread cut in a part that isn't the last one: no size is to be changed for that.
    const uncut = await change(shown, 14);
    expect(uncut.problems).toMatchObject([
      { code: 'overtaken', detail: 'The part was changed meanwhile. Look at the new one.' },
    ]);
    const { part } = await read(id);
    expect(part.number).toBe(2);

    const { proposal } = await change(part, 16);
    const typed = { value: 16, source: 'given', from: '', confirmed: true };
    expect(proposal.sizes).toEqual(
      part.sizes.map((s: DesignSize) => (s.name === 'Length' ? { ...s, ...typed } : s)),
    );
    // Whatever is said of a size whose number they left alone, it is as it was.
    const all = part.sizes.map((s: DesignSize) => ({ ...s, source: 'given', confirmed: true }));
    const { proposal: next } = await change(proposal, 16, {
      sizes: typedOver(all, { Length: 17 }),
    });
    expect(next.sizes.filter((s: DesignSize) => s.confirmed)).toEqual([
      expect.objectContaining({ name: 'Length', value: 17 }),
    ]);
    expect((await propose(id, { from: 9 })).status).toBe(404);
  });

  it('is not kept where somebody else changed the same part while COAL was making it', async () => {
    const id = await start();
    const { proposal: shown } = await ok(propose(id));
    const change = (width: number) =>
      ask(id, { from: 1, sizes: typedOver(shown.sizes, { Width: width }) });
    const [first, second] = [await change(14), await change(16)];
    first.finish();
    expect((await first.answer).proposal.number).toBe(2);
    second.finish();
    // Asked for later, and still made from the part before: it would undo the other without a word.
    expect(await second.answer).toMatchObject({
      proposal: null,
      problems: [{ code: 'overtaken', detail: NEWER }],
    });
  });

  it('is refused where a page from before an update shows another part than the one that stands', async () => {
    const id = await start();
    await ok(propose(id, sample('lead-pin')));
    const says =
      'COAL was updated. Close the COAL panel, open it again, and change the size there.';
    const { sizes, steps } = sample('lead-pin');
    for (const other of [
      {},
      { sizes, steps: steps.slice(0, 1) },
      { sizes: sizes.filter((s) => s.name !== 'Plain end'), steps: readBefore(steps) },
    ]) {
      const { proposal, problems } = await ok(propose(id, other));
      expect(proposal).toBeNull();
      expect(problems).toMatchObject([{ step: null, detail: says }]);
    }
    expect((await read(id)).part.number).toBe(1);
  });
});

describe('a part whose threads are really cut', () => {
  afterEach(() => {
    t.designs.marked = {};
    t.designs.misplaced = null;
  });

  /** Its proposals become as they were saved before COAL cut threads: marks, which take nothing away. */
  const makeOld = async (id: string) => {
    await forget(id, 'threads');
    await forget(id, 'isFileSound');
    await t.deps.db.execute(
      sql`update design_proposals set facts = jsonb_set(facts, '{volumeMm3}', '2044.55'), plain_step_file_id = null where design_id = ${id}`,
    );
  };
  /** What a designer reads of the threads in its steps. */
  const wordsOf = (part: { words: string[] }) => part.words.slice(1);
  /** A rod with a thread that is too coarse for a machine thread, and nobody told its form. */
  const coarse = (long = 48) => ({
    sizes: [size('Wide', 6.5), size('Long', long), size('Pitch', 2), size('Thread', 20)],
    steps: stud.steps.slice(0, 2),
  });

  it('says of each thread what became of it, and of a change to an open part that it is a mark', async () => {
    const id = await start();
    const { proposal: cut } = await ok(propose(id, stud));
    expect(wordsOf(cut)).toEqual([
      'Cut an M24 × 2 thread, 12 mm long from the right end of the 24 mm wide shaft',
      'A hole of 5, 10 mm deep at Y 0, Z 0, with an M6 × 1 thread all the way',
    ]);
    expect(cut.facts.threads).toMatchObject([
      { name: 'Outside', cut: true },
      { name: 'Socket thread', cut: true },
    ]);
    expect(cut.facts.volumeMm3).toBeLessThan(2044.55);

    const close = { why: 'close' as const, say: 'Make its neck 0.1 mm thinner.' };
    t.designs.marked = { Socket: close };
    const { proposal: some } = await ok(propose(await start(), stud));
    t.designs.marked = {};
    expect(some.facts.threads).toMatchObject([{ cut: true }, { cut: false, ...close }]);
    expect(wordsOf(some)).toEqual([wordsOf(cut)[0], `${wordsOf(cut)[1]}, only marked`]);

    const { proposal: change } = await ok(
      propose(id, { kind: 'change', title: 'A hole', sizes: stud.sizes, steps: [stud.steps[2]] }),
    );
    expect(change.words).toEqual([wordsOf(some)[1]]);
  });

  it('is made anew from one of before, though its steps are the same; the next time it is the same', async () => {
    const id = await start();
    await ok(propose(id, stud));
    await makeOld(id);
    // Built in SolidWorks as it was, it is still the same part, and nothing of it is missing there.
    const facts = { sizeMm: { x: 60, y: 12, z: 3 }, volumeMm3: 2044.5 };
    const old = await ok(call('POST', `/designs/${id}/proposals/1/built`, 'designer', { facts }));
    expect(old.facts.threads).toBeUndefined();
    expect(old.built).toMatchObject({ differences: [], onlyMarked: [] });
    expect(wordsOf(old)).toEqual([
      expect.stringMatching(/^Mark an M24/),
      expect.stringMatching(/, only marked$/),
    ]);
    const real = await sendByAi(id, stud);
    expect(real).toMatchObject({ number: 2, facts: { threads: [{ cut: true }, { cut: true }] } });
    expect(await sendByAi(id, stud)).toEqual(real);
    // One with no thread at all has nothing to make up for.
    const plain = await start();
    await ok(propose(plain));
    await makeOld(plain);
    expect((await sendByAi(plain, plate)).number).toBe(1);
  });

  it('is tried again where COAL had no time for a thread or did not get it right, and only there', async () => {
    for (const why of ['late', 'failed'] as const) {
      const id = await start();
      t.designs.marked = { Socket: why };
      await ok(propose(id, stud));
      // It comes out no better this time: it is still the part they have, and may have built.
      const before = t.designs.asked.length;
      expect((await sendByAi(id, stud)).number, why).toBe(1);
      expect(t.designs.asked.length, why).toBe(before + 1);
      expect(JSON.parse(ai.results.at(-1)!).result, why).toMatchObject({ sameAsProposal: 1 });
      t.designs.marked = {};
      const cut = { number: 2, facts: { threads: [{ cut: true }, { cut: true }] } };
      expect(await sendByAi(id, stud), why).toMatchObject(cut);
    }
    // Any other reason lies in the part itself: the next try would find the same.
    const id = await start();
    t.designs.marked = { Socket: 'wall' };
    await ok(propose(id, stud));
    t.designs.marked = {};
    const before = t.designs.asked.length;
    expect((await sendByAi(id, stud)).number).toBe(1);
    expect(t.designs.asked.length).toBe(before);
  });

  it('says why a thread is not cut as the last try found it: to try again later doesn’t help every one', async () => {
    const id = await start();
    t.designs.marked = { Socket: 'late' };
    const { proposal: first } = await ok(propose(id, stud));
    const why = async (marked: typeof t.designs.marked) => {
      t.designs.marked = marked;
      const { proposal, same } = await ok(propose(id, { ...stud, from: 1 }));
      return [same, ...proposal.facts.threads.map((f: ThreadFacts) => (f.cut ? 'cut' : f.why))];
    };
    // The outside one is cut in the part that stands, whatever came of it this time.
    expect(await why({ Outside: 'late', Socket: 'wall' })).toEqual([true, 'cut', 'wall']);
    expect((await read(id)).part.facts).toMatchObject({ ...first.facts, threads: [first.facts.threads[0], { why: 'wall' }] }); // prettier-ignore
  });

  it('never loses a thread to another try, and what a person changed is always kept', async () => {
    const id = await start();
    const send = async (marked: typeof t.designs.marked, spare = 1) => {
      t.designs.marked = marked;
      const sizes = [...stud.sizes, size('Spare', spare)];
      const { proposal } = await ok(propose(id, { ...stud, sizes }));
      expect((await read(id)).part).toEqual(proposal);
      return [proposal.number, ...proposal.facts.threads.map((f: ThreadFacts) => f.cut)];
    };
    expect(await send({ Socket: 'late' })).toEqual([1, true, false]);
    const facts = { sizeMm: { x: 60, y: 12, z: 3 }, volumeMm3: 2044.5 };
    await ok(call('POST', `/designs/${id}/proposals/1/built`, 'designer', { facts }));
    // The next time COAL is busier, and gets to none: the better part stays, and what is known of it.
    expect(await send({ Outside: 'late', Socket: 'late' })).toEqual([1, true, false]);
    expect((await read(id)).part.built).not.toBeNull();
    expect(await send({ Socket: 'late' }, 2)).toEqual([2, true, false]);
    expect(await send({}, 2)).toEqual([3, true, true]);
  });

  it('stays as it is, with its build, where a person has its threads cut and no more of them can be', async () => {
    /** The designer built the part before COAL cut threads, and presses Cut the threads on it now. */
    const pressed = async (part: { sizes: object[]; steps: object[] }, marked: typeof t.designs.marked) => {
      const id = await start();
      const leftOut = ['the spiral of the thread', 'the flutes'];
      await ok(propose(id, { ...part, leftOut }));
      await makeOld(id);
      const { built } = await ok(reportBuilt(id, 1));
      t.designs.marked = marked;
      const { proposal, same, problems } = await ok(propose(id, { ...part, from: 1 }));
      expect((await read(id)).part).toEqual(proposal);
      return { id, proposal, same, problems, built };
    }; // prettier-ignore
    const none = { number: 1, built: { differences: [], onlyMarked: [] } };
    // Nobody told the form of a bone screw's thread; or there is too much of it, or no time for it.
    const { proposal: screw, ...answer } = await pressed(coarse(), {});
    expect(answer).toMatchObject({ same: true, problems: [], built: screw.built });
    expect(screw).toMatchObject({ ...none, facts: { threads: [{ cut: false, why: 'no_form' }] } });
    for (const why of ['many', 'late'] as const) {
      const { proposal, same } = await pressed(stud, { Outside: why, Socket: why });
      expect([same, proposal], why).toMatchObject([true, { ...none, facts: { threads: [{ why }, { why }] } }]); // prettier-ignore
      expect(wordsOf(proposal), why).toEqual([
        expect.stringMatching(/^Mark an M24/),
        expect.stringMatching(/, only marked$/),
      ]);
    }
    // One of them can be cut: that is another part, and it isn't built yet.
    const { proposal: better, same } = await pressed(stud, { Socket: 'many' });
    expect([same, better]).toMatchObject([false, { number: 2, built: null }]);
    expect(better.facts.threads).toMatchObject([{ cut: true }, { cut: false, why: 'many' }]);
  });

  it('is asked about once: a page that shows what was known before gets the part as it stands', async () => {
    const id = await start();
    await ok(propose(id, stud));
    await makeOld(id);
    t.designs.marked = { Outside: 'many', Socket: 'wall' };
    const press = () => ok(propose(id, { ...stud, from: 1 }));
    const { proposal } = await press();
    const before = t.designs.asked.length;
    // Another page is still from before that. What keeps them from being cut lies in the part itself.
    t.designs.marked = {};
    expect(await press()).toMatchObject({ same: true, proposal });
    expect(t.designs.asked.length).toBe(before);
    // The assistant is told the same of it.
    expect(await sendByAi(id, stud)).toEqual(proposal);
    expect(JSON.parse(ai.results.at(-1)!).result).toMatchObject({
      sameAsProposal: 1,
      threads: { Outside: expect.stringContaining('more thread than COAL can cut') },
    });
  });

  it('stays the same for the assistant too, where none of its threads can be cut', async () => {
    const id = await start();
    await ok(propose(id, stud));
    await makeOld(id);
    t.designs.marked = { Outside: 'many', Socket: 'many' };
    const part = await sendByAi(id, stud);
    expect(part).toMatchObject({
      number: 1,
      facts: { threads: [{ why: 'many' }, { why: 'many' }] },
    });
    // What was kept of it is in the record of what was done.
    const { rows } = await t.deps.db.execute<{ threads: ThreadFacts[] }>(
      sql`select after -> 'threads' as threads from audit_events where action = 'design.proposal_noted' and record_id = ${id}`,
    );
    expect(rows).toEqual([{ threads: part.facts.threads }]);
  });

  it('stays marked where a person changes a size of one from before whose thread is told too loosely', async () => {
    const id = await start();
    const { proposal: first } = await ok(propose(id, stud));
    await makeOld(id);
    const detail =
      '2 shafts are 24 mm wide at that end, and it isn’t told which of them gets the thread.';
    t.designs.misplaced = { step: 'Outside', code: 'thread', detail };
    const change = async (from: number, values: Record<string, number> = {}) =>
      ok(propose(id, { ...stud, from, sizes: typedOver(first.sizes, values) }));
    const { proposal: longer } = await change(1, { Long: 52 });
    expect(longer).toMatchObject({ number: 2, facts: { volumeMm3: 2044.55 } });
    expect(longer.facts.threads).toBeUndefined();
    expect(wordsOf(longer)).toEqual([
      expect.stringMatching(/^Mark an M24/),
      expect.stringMatching(/, only marked$/),
    ]);
    // It is still one from before: also the next time.
    expect((await change(2, { Long: 56 })).proposal).toMatchObject({ number: 3 });
    // To have its threads cut is all they ask for then, so they read why that can't be.
    const refused = { proposal: null, problems: [{ step: 'Outside', detail }] };
    expect(await change(3, { Long: 56 })).toMatchObject(refused);
    // Where COAL can place them they are cut, and from then on a thread that doesn't fit is theirs to put right.
    t.designs.misplaced = null;
    const { proposal: cut } = await change(3, { Long: 60 });
    expect(cut).toMatchObject({ number: 4, facts: { threads: [{ cut: true }, { cut: true }] } });
    t.designs.misplaced = { step: 'Outside', code: 'thread', detail };
    expect(await change(4, { Long: 64 })).toMatchObject(refused);
    t.designs.misplaced = null;
  });

  it('keeps a mark whose form a person can’t tell, and says so; the assistant is asked for it', async () => {
    const id = await start();
    await ok(propose(id, coarse()));
    await makeOld(id);
    const { proposal, problems } = await ok(propose(id, coarse(56)));
    expect(problems).toEqual([]);
    expect(proposal.facts.threads).toMatchObject([{ cut: false, why: 'no_form' }]);
    expect(wordsOf(proposal)).toEqual([expect.stringMatching(/^Mark a Ø6.5 × 2 pitch thread/)]);
    expect((await sendByAi(id, coarse(56))).number).toBe(proposal.number);
    expect(ai.results.at(-1)).toContain('thread_form');
  });

  /** Builds a stud, and gives how to report what SolidWorks made of it: `less` is what that takes away less than COAL's. */
  const inSolidWorks = async () => {
    const id = await start();
    const { facts } = (await ok(propose(id, stud))).proposal;
    const takes = facts.threads.map((f: ThreadFacts) => (f.cut ? -f.volume : 0)) as number[];
    const report = (less: number, threads?: string[], as = 'designer') =>
      call('POST', `/designs/${id}/proposals/1/built`, as, {
        facts: { sizeMm: facts.sizeMm, volumeMm3: facts.volumeMm3 + less },
        ...(threads && { threads }),
      });
    return { id, report, outside: takes[0]!, socket: takes[1]! };
  };

  it('is held to what SolidWorks could cut of it, and the rest is named', async () => {
    const { report, outside, socket } = await inSolidWorks();
    const both = ['Outside', 'Socket thread'];
    const built = async (less: number, threads?: string[]) => {
      const { differences, onlyMarked } = (await ok(report(less, threads))).built;
      return { same: differences.length === 0, onlyMarked };
    };
    expect(await built(0, both)).toEqual({ same: true, onlyMarked: [] });
    expect(await built(socket, ['Outside'])).toEqual({ same: true, onlyMarked: ['Socket thread'] });
    expect(await built(outside + socket, [])).toEqual({ same: true, onlyMarked: both });
    // A version of COAL from before it cut threads marks them all, and says nothing of them.
    expect(await built(outside + socket)).toEqual({ same: true, onlyMarked: both });
    // A thread that is said to be cut and isn't there, or the other way round, makes another part.
    expect(await built(socket, both)).toEqual({ same: false, onlyMarked: [] });
    expect(await built(0, ['Outside'])).toEqual({ same: false, onlyMarked: ['Socket thread'] });
  });

  it('keeps which COAL in SolidWorks built it last, and nothing where that wasn’t told', async () => {
    const { id } = await inSolidWorks();
    const { facts } = (await read(id)).part;
    const report = async (told: object) => {
      const body = { facts, ...told };
      await ok(call('POST', `/designs/${id}/proposals/1/built`, 'designer', body));
      return (await read(id)).part.built.bridge;
    };
    // One from before it cut threads didn't fail at them: it never tried.
    expect(await report({ bridge: 5 })).toBe(5);
    expect(await report({ bridge: 6, threads: ['Outside', 'Socket thread'] })).toBe(6);
    expect(await report({})).toBeNull();
    const { rows } = await t.deps.db.execute<{ bridge: string | null }>(
      sql`select after ->> 'bridge' as bridge from audit_events where action = 'design.built' and record_id = ${id} order by seq`,
    );
    expect(rows.map((r) => r.bridge)).toEqual(['5', '6', null]);
  });

  it('keeps what COAL in SolidWorks said of it, for whoever opens it later', async () => {
    const { id } = await inSolidWorks();
    const built = async (as: string) => (await read(id, as)).part.built;
    const notes = ['“Outside” doesn’t follow “Wide” in Equations: change its numbers by hand too.'];
    const untried = ['Socket thread'];
    await ok(reportBuilt(id, 1, { threads: ['Outside'], bridge: 6, notes, untried }));
    for (const as of ['designer', 'lead', 'vp']) {
      expect(await built(as), as).toMatchObject({ notes, untried, onlyMarked: untried });
    }
    // The last build counts, and one from before said nothing of either.
    await ok(reportBuilt(id, 1, { threads: ['Outside', 'Socket thread'] }));
    expect(await built('lead')).toMatchObject({ notes: [], untried: [], onlyMarked: [] });
  });

  it('keeps all of it, however much there is to say', async () => {
    const { id } = await inSolidWorks();
    // A sentence that names as many sizes as a part can have, and one for each step and each thread of it.
    const all = Array.from({ length: 120 }, (_, i) => `“${`Size ${i} `.padEnd(40, 'x')}”`).join(
      ', ',
    );
    const notes = [all, ...Array.from({ length: 200 }, (_, i) => `“Step ${i}”`)].map(
      (what) => `${what}: change the numbers by hand too.`,
    );
    await ok(reportBuilt(id, 1, { notes }));
    expect((await read(id)).part.built.notes).toEqual(notes);
  });

  it('counts as built however many of its threads are told: a plate can have a hundred', async () => {
    const { id } = await inSolidWorks();
    for (const n of [41, 400]) {
      const names = Array.from({ length: n }, (_, i) => `Hole ${i} thread`);
      await ok(reportBuilt(id, 1, { threads: names, untried: names }));
      expect((await read(id)).part.built.untried, String(n)).toEqual(names);
    }
  });

  it('may differ in SolidWorks by half a percent of its threads, and by no more', async () => {
    const { report, outside, socket } = await inSolidWorks();
    const differences = async (less: number) =>
      (await ok(report(less, ['Outside', 'Socket thread']))).built.differences;
    expect(await differences(0.005 * (outside + socket))).toEqual([]);
    expect(await differences(-0.005 * (outside + socket))).toEqual([]);
    expect(await differences(0.01 * (outside + socket))).toEqual([
      expect.stringMatching(/^Its volume is/),
    ]);
  });

  it('is reported only by the people who design; the file it is drawn from is nobody’s to open', async () => {
    const { id, report } = await inSolidWorks();
    for (const as of ['pme', 'aems', 'vp', 'md', 'outsider', 'leadOther', 'admin']) {
      expect((await report(0, ['Outside'], as)).status, as).toBe(403);
    }
    expect((await read(id)).part.built).toBeNull();
    for (const as of ['lead', 'head']) await ok(report(0, ['Outside'], as));
    expect(reportDesignBuild.aiTier).toBe('never');
    const { rows } = await t.deps.db.execute<{ file: string }>(
      sql`select plain_step_file_id as file from design_proposals where design_id = ${id}`,
    );
    for (const as of ['designer', 'lead', 'vp']) {
      expect((await call('GET', `/files/${rows[0]!.file}/link`, as)).status, as).toBe(403);
    }
  });

  it('no longer leaves out the spiral of its thread once all of them are cut, or while COAL can still cut them', async () => {
    // That groove is a flute, and no thread of this part (left-out.test.ts).
    const others = ['the spiral groove at the end of the thread', 'the flutes'];
    const leftOut = ['the spiral of the thread', ...others];
    const said = async (part: object, isOld = false) => {
      const id = await start();
      await ok(propose(id, { ...part, leftOut }));
      if (isOld) await makeOld(id);
      return (await read(id)).part.leftOut;
    };
    expect(await said(stud)).toEqual(others);
    t.designs.marked = { Socket: 'no_room' };
    expect(await said(stud)).toEqual(leftOut);
    // COAL had no time for it, or nobody told its form: above that line stands the button that has it cut.
    t.designs.marked = { Socket: 'late' };
    expect(await said(stud)).toEqual(others);
    t.designs.marked = {};
    expect(await said(coarse())).toEqual(others);
    // So it does on a part from before COAL cut threads, of which nothing is known.
    expect(await said(stud, true)).toEqual(others);
    // A part that has no thread at all still lacks the one it says it leaves out.
    expect(await said({})).toEqual(leftOut);
    expect(await said({}, true)).toEqual(leftOut);
  });
});

describe('the part that stands, sent once more', () => {
  it('is the same however COAL writes what ties its sketches down, and stays built', async () => {
    /** A plate with one hole in it, 10 mm from the middle by this formula. */
    const holed = (place: string) => ({
      sizes: [...plate.sizes, size('Edge', 20)],
      steps: [plate.steps[0]!, { ...plate.steps[1]!, at: [[place, 0]] }],
    });
    const id = await start();
    await ok(propose(id, holed('=Length/2 - Edge')));
    await ok(reportBuilt(id, 1));
    // As it was kept before: the equations with other spaces in them, less said of which size a number follows, and a size
    // that nothing of the step followed there yet.
    const own = eq(designProposals.designId, id);
    const [kept] = await t.deps.db.select().from(designProposals).where(own);
    const solid = JSON.parse(JSON.stringify(kept!.solid), (key, value) =>
      ['names', 'links'].includes(key) ? {} : key === 'equation' ? ` ${value}` : value,
    ).map((step: object) => ({ ...step, loose: ['Edge'] }));
    expect(solid).not.toEqual(kept!.solid);
    await t.deps.db.update(designProposals).set({ solid }).where(own);
    const again = await sendByAi(id, holed('=Length / 2 - Edge'));
    expect(again).toMatchObject({ number: 1, built: { differences: [] } });
    // By another formula the same hole follows the sizes in another way: that is what they asked for.
    expect(await sendByAi(id, holed('=Edge/2'))).toMatchObject({ number: 2, built: null });
  });

  it('is made anew where its STEP file can be without its nose: one that nobody read back', async () => {
    const pin = {
      sizes: [size('Wide', 8), size('Long', 36), size('Nose', 6)],
      steps: [
        {
          do: 'spin',
          name: 'Pin',
          plane: 'XY',
          axis: 'X',
          points: [
            [0, 0],
            [0, '=Wide/2'],
            ['=Long - Nose', '=Wide/2'],
            { through: ['=Long - Nose*0.45', '=Wide*0.36'] },
            ['=Long', 0],
          ],
        },
      ],
    };
    const fileOf = async (id: string, n: number) => {
      const { step } = await ok(call('GET', `/designs/${id}/proposals/${n}/links`, 'designer'));
      return new URL(step.url).pathname;
    };
    const id = await start();
    await ok(propose(id, pin));
    expect((await sendByAi(id, pin)).number).toBe(1);
    await forget(id, 'isFileSound');
    expect(await sendByAi(id, pin)).toMatchObject({ number: 2, facts: { isFileSound: true } });
    expect(await fileOf(id, 2)).not.toBe(await fileOf(id, 1));
    expect((await sendByAi(id, pin)).number).toBe(2);
    // A ball ends on the axis too, but was never without its end. Nor was any other part.
    for (const key of ['ball-stud', 'plate']) {
      const other = await start();
      await ok(propose(other, sample(key)));
      await forget(other, 'isFileSound');
      expect((await sendByAi(other, sample(key))).number, key).toBe(1);
    }
  });

  it('is not what they have where a newer part came while its threads were tried again', async () => {
    const id = await start();
    t.designs.marked = { Socket: 'late' };
    await ok(propose(id, stud));
    const again = await ask(id, stud);
    await ok(propose(id, { ...stud, sizes: typedOver(stud.sizes, { Long: 52 }) }));
    again.finish();
    const answer = await again.answer;
    t.designs.marked = {};
    // Whoever only had its threads cut changed nothing, and has nothing to change on the new one.
    const detail = 'The part was changed meanwhile. Look at the new one.';
    expect(answer).toMatchObject({ proposal: null, problems: [{ code: 'overtaken', detail }] });
    expect((await read(id)).part.number).toBe(2);
  });
});

describe('a doubt that COAL has told the assistant of in this reply already', () => {
  /** The assistant sends a part, by itself: with what it was told before (`told`), and what the designer wrote. */
  const send = (id: string, said: string, part: object, told: string[]) => {
    const { id: userId, name } = w.who.designer!.user;
    const actor: Actor = { userId, name, roleKey: 'design_engineer', positionKey: 'design_engineer', productLineId: w.spine, switcherId: null }; // prettier-ignore
    const aiChat = { chatId: '', requestId: '', grounding: { said, read: () => '' } };
    const ctx = { orgId: t.deps.config.orgId, requestId: '', actor, sessionId: null, viaAi: true, aiChat }; // prettier-ignore
    const body = ProposeDesignBody.parse({ kind: 'part', title: 'A made-up part', ...part, told });
    return proposeIn(t.deps, ctx, actor, id, body);
  };
  const own = (sizes: object[]) => sizes.map((s) => ({ ...s, source: 'proposed', from: 'usual' }));
  const lockingPlate = {
    sizes: own([...plate.sizes, size('Screw', 4), size('Pitch', 0.7)]),
    steps: [
      plate.steps[0],
      {
        ...plate.steps[1],
        name: 'Screw hole',
        diameter: '=Screw - Pitch',
        thread: { diameter: '=Screw', pitch: '=Pitch' },
      },
    ],
  };
  const screw = sample('bone-screw');
  const thinScrew = {
    ...screw,
    sizes: own(typedOver(screw.sizes, { Outside: 6.5, Pitch: 2.75, Head: 10, Length: 24 })),
  };

  it.each([
    ['locking_thread', 'a locking plate', lockingPlate],
    ['thin_core', 'a pedicle screw 6.5 wide', thinScrew],
  ])('keeps no part back a second time: %s', async (doubt, said, part) => {
    const id = await start();
    for (const told of [[], ['locking_thread', 'thin_core'].filter((other) => other !== doubt)]) {
      const { proposal, problems } = await send(id, said, part, told);
      expect([proposal, problems.map((p) => p.code)]).toEqual([null, [doubt]]);
    }
    const { proposal, problems } = await send(id, said, part, [doubt]);
    expect([proposal?.number, problems]).toEqual([1, []]);
  });
});

describe('what can’t be so', () => {
  it('is no number of a proposal, and no measure of a part', async () => {
    const id = await start();
    await ok(propose(id));
    const far = 99_999_999_999;
    const fileId = await file('designer', 'plate.step');
    const save = { files: [{ fileId, role: 'step' }], proposal: far };
    const sizeMm = { x: 60, y: 12, z: 3 };
    for (const [what, sent] of Object.entries({
      get: call('GET', `/designs/${id}/proposals/${far}`, 'designer'),
      built: reportBuilt(id, far),
      drawing: call('POST', `/designs/${id}/drawing`, 'designer', { proposal: far }),
      version: call('POST', `/designs/${id}/versions`, 'designer', save),
      from: propose(id, { from: far }),
      'more than any part': reportBuilt(id, 1, { facts: { sizeMm, volumeMm3: 1e308 } }),
      'less than any part': reportBuilt(id, 1, { facts: { sizeMm, volumeMm3: -1e308 } }),
      'no number': reportBuilt(id, 1, { facts: { sizeMm, volumeMm3: NaN } }),
      'a side below 0': reportBuilt(id, 1, {
        facts: { sizeMm: { ...sizeMm, x: -1 }, volumeMm3: 9 },
      }),
      'a side without end': reportBuilt(id, 1, { facts: { sizeMm: { ...sizeMm, x: 1e300 }, volumeMm3: 9 } }), // prettier-ignore
    })) {
      expect((await sent).status, what).toBe(400);
    }
    expect(await read(id)).toMatchObject({ part: { built: null }, versions: [] });
    await ok(reportBuilt(id, 1, { facts: { sizeMm: { x: 0, y: 0, z: 0 }, volumeMm3: 0 } }));
    // SolidWorks measures less than nothing on a part that is inside out. It came out wrong, and they are told so.
    const { built } = await ok(reportBuilt(id, 1, { facts: { sizeMm, volumeMm3: -2044.55 } }));
    expect(built.differences).toEqual(['Its volume is -2044.55 mm³ in SolidWorks, and 2044.55 mm³ in COAL.']); // prettier-ignore
  });

  it('is no name in two lines, or with a sign that nobody can see: it becomes one line', async () => {
    const id = await start('A\u0000plate');
    expect((await read(id)).name).toBe('A plate');
    const steps = structuredClone(plate.steps) as { name: string; of?: string }[];
    steps[1]!.name = steps[2]!.of = '\u0000First\u0000\nhole';
    const words = { title: 'A plain\n\u0000plate', leftOut: ['the\u0000flutes'] };
    const { proposal } = await ok(propose(id, { ...words, steps }));
    expect(proposal).toMatchObject({ title: 'A plain plate', leftOut: ['the flutes'] });
    expect(proposal.steps.slice(1)).toMatchObject([{ name: 'First hole' }, { of: 'First hole' }]);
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
    // Each of its views is among the sides that were read, with what the cut goes through; and so is the whole of it.
    const linesOf = ({ right, up, make }: (typeof plan.views)[number]): SeenView | undefined =>
      read.seen.find(
        (v: SeenView) =>
          [v.right, v.up].join() === [right, up].join() && !!v.cut === (make.how === 'cut'),
      );
    for (const view of plan.views) expect(linesOf(view)?.lines, view.key).toHaveLength(1);
    expect(linesOf(plan.views[2]!)?.hatched).toHaveLength(1);
    expect(read.seen.length).toBeGreaterThan(plan.views.length);
  });

  it('of a part COAL built is read from before its threads were cut, and names them by its steps', async () => {
    const id = await start();
    await ok(propose(id, stud));
    const { threads, shape } = await ok(draw(id, { proposal: 1 }));
    expect(t.designs.given.at(-1)).toContain('its threads only marked');
    // On the stand-in's own part, which is as wide there with a small edge at its end, and has no such hole.
    expect(threads).toMatchObject([
      { name: 'M24 × 2', middle: [47.5, 0, 0], radius: 12, long: 12 },
      { name: 'M6 × 1' },
    ]);
    const said = drawingOf(shape, { threads }).sizes.map((s) => s.words);
    expect(said).toContain('M24 X 2 THREAD X 12.00 LONG');
    // The part itself, to look at and to download, has them really cut.
    const { step } = await ok(call('GET', `/designs/${id}/proposals/1/links`, 'designer'));
    expect(await (await fetch(step.url)).text()).toBe('ISO-10303-21; fake part of 3 steps');

    // Where none is cut there is one file, which is read, and so it is of a part from before.
    t.designs.marked = { Outside: 'failed', Socket: 'many' };
    const uncut = await start();
    await ok(propose(uncut, stud));
    t.designs.marked = {};
    expect((await ok(draw(uncut, { proposal: 1 }))).threads).toEqual(threads);
    expect(t.designs.given.at(-1)).toBe('ISO-10303-21; fake part of 3 steps');
  });

  it('of a part has all of its threads, however many holes it has', async () => {
    const id = await start();
    const hole = { ...stud.steps[2], name: 'Hole', plane: 'XY', at: [[0, '=Side']], to: '=High' };
    const sizes = [
      size('Side', 12),
      size('High', 6),
      size('Apart', 8),
      size('Holes', 101),
      size('Screw', 4),
      size('Screw pitch', 0.7),
    ];
    const steps = [
      { ...plate.steps[0], outline: { shape: 'rectangle', length: '=2*Apart*Holes', width: '=3*Side' }, to: '=High' }, // prettier-ignore
      hole,
      { do: 'repeat_row', name: 'Row', of: 'Hole', axis: 'X', spacing: '=Apart', count: '=Holes' },
      { do: 'mirror', name: 'Other side', of: ['Hole', 'Row'], plane: 'XZ' },
    ];
    await ok(propose(id, { sizes, steps }));
    expect((await ok(draw(id, { proposal: 1 }))).threads).toHaveLength(202);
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

  it('of the open part has its threads as long as was told, where COAL built it before it cut any', async () => {
    const id = await start();
    await ok(propose(id, stud));
    // Then a mark was made as long as was told, though from the edge behind the bevel, and not from the end.
    const mark = { name: 'M24 x 2', middle: [47.5, 0, 0], radius: 12, long: 12 };
    const threadsOn = async (more: object) =>
      (await ok(draw(id, { fileId: await send('designer'), threads: [mark], ...more }))).threads;
    expect(await threadsOn({ builtFrom: 1 })).toEqual([mark]);
    await forget(id, 'threads');
    await forget(id, 'isFileSound');
    expect(await threadsOn({ builtFrom: 1 })).toEqual([{ ...mark, fromEnd: true }]);
    // To have its threads cut came to nothing. Why is known of it now, and it is still the same part in SolidWorks.
    t.designs.marked = { Outside: 'many', Socket: 'many' };
    expect(await ok(propose(id, { ...stud, from: 1 }))).toMatchObject({ same: true });
    t.designs.marked = {};
    expect(await threadsOn({ builtFrom: 1 })).toEqual([{ ...mark, fromEnd: true }]);
    // Of a part that COAL didn't build, or whose marks can't be read, nothing more is known.
    expect(await threadsOn({})).toEqual([mark]);
    expect(await threadsOn({ builtFrom: 1, threads: true })).toBe(true);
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
    // Null is a plain sheet that was chosen. While nobody has chosen any, a word of its own says so: a page, or a
    // server, from before reads past that, and needs the null.
    const noSheet = { ...NOTES, sheet: null, isSheetOpen: true };
    await ok(keep(id, noSheet));
    expect((await read(id)).drawing).toEqual(noSheet);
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
