import { drawingOf, textOf, type ThreadFacts } from '@coal/shared';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { designProposals } from '../src/modules/designs/tables';
import { createTestApp, type TestApp } from './helpers';
import { PATIENT, patientBuilder } from './patient-builder';
import { createWorld, type World } from './world';

/**
 * A design from its steps to its drawing, with COAL's own build behind it (docs/threads.md). The other
 * tests of designs have a stand-in there, which reads one shape out of any file. It can't show that the build,
 * what is kept of it, SolidWorks' part and the drawing all speak of the same threads.
 */
let t: TestApp;
let w: World;
let project: string;

beforeAll(async () => {
  t = await createTestApp({}, { designs: patientBuilder() });
  w = await createWorld(t);
  project = await w.go('Made-up threads');
});
afterAll(async () => {
  await t?.close();
});

const post = (url: string, body: object) => w.ok(w.call('POST', url, 'designer', body));
const size = (name: string, value: number) => ({ name, value, source: 'given' });

/** A part COAL built, and the way to it. */
async function make(title: string, sizes: object[], steps: object[], leftOut: string[] = []) {
  const { id } = await post(`/projects/${project}/designs`, { name: title });
  const url = `/designs/${id}`;
  const part = { kind: 'part', title, sizes, steps, leftOut };
  const { proposal, problems } = await post(`${url}/proposals`, part);
  expect(problems).toEqual([]);
  // Its STEP file was read back, or the same part would be made anew each time the assistant sends it.
  expect(proposal.facts.isFileSound).toBe(true);
  return { id, url, proposal, threads: proposal.facts.threads as ThreadFacts[] };
}
/** Its drawing, worked out as the page does it. */
async function draw(url: string) {
  const { shape, threads } = await post(`${url}/drawing`, { proposal: 1 });
  const plan = drawingOf(shape, { threads });
  return { threads, plan, words: plan.sizes.map(textOf) };
}

describe('a part with threads, built by COAL', { timeout: PATIENT }, () => {
  it('has them in its files, in its drawing and in SolidWorks’ part alike', async () => {
    const { url, proposal, threads } = await make(
      'A stud',
      [
        size('Wide', 6),
        size('Long', 14),
        size('Pitch', 1),
        size('Thread', 5),
        size('Screw', 3),
        size('Screw pitch', 0.5),
        size('Deep', 6),
      ],
      [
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
          thread: { diameter: '=Screw', pitch: '=Screw pitch', depth: '=Screw' },
        },
      ],
      ['the spiral of the thread', 'the flutes'],
    );
    expect(threads).toMatchObject([
      { name: 'Outside', cut: true },
      { name: 'Socket thread', cut: true },
    ]);
    expect(proposal.leftOut).toEqual(['the flutes']);

    // The steps with their threads marked, and what each thread took, are the finished part: SolidWorks may
    // have cut all of them, one or none.
    const { volumes, sizeMm } = proposal.facts;
    const marked = volumes.reduce((sum: number, v: number) => sum + v, 0);
    const names = threads.map((f) => f.name);
    for (const cut of [[], ['Outside'], names]) {
      const took = threads.map((f) => (f.cut && cut.includes(f.name) ? f.volume : 0));
      const facts = { sizeMm, volumeMm3: took.reduce((sum, v) => sum + v, marked) };
      const { built } = await post(`${url}/proposals/1/built`, { facts, threads: cut });
      const onlyMarked = names.filter((name) => !cut.includes(name));
      expect(built).toMatchObject({ differences: [], onlyMarked });
    }

    // Its drawing is read from before they were cut: it names each once, and lacks nothing.
    const { plan, words } = await draw(url);
    expect(plan).toMatchObject({ proven: true, gaps: [] });
    for (const name of ['M6 X 1 THREAD', 'M3 X 0.5 THREAD']) {
      expect(words.filter((said) => said.includes(name))).toHaveLength(1);
    }
    // The file to download has them really cut. With marks only it is a tenth of this.
    const { step } = await w.ok(w.call('GET', `${url}/proposals/1/links`, 'designer'));
    expect((await (await fetch(step.url)).text()).length).toBeGreaterThan(100_000);
  });

  it('has its thread in the drawing where COAL cut it, and not on a corner as round as its shaft', async () => {
    const { url, threads } = await make(
      'A tray with a post in it',
      [
        size('Length', 30),
        size('Width', 20),
        size('Height', 10),
        size('Corner', 2),
        size('Wall', 3),
        size('Post', 4),
        size('Top', 8),
        size('Pitch', 0.7),
      ],
      [
        {
          do: 'pull',
          name: 'Tray',
          plane: 'XY',
          outline: { shape: 'rectangle', length: '=Length', width: '=Width', corner: '=Corner' },
          from: 0,
          to: '=Height',
        },
        {
          do: 'cut',
          name: 'Pocket',
          plane: 'XY',
          outline: { shape: 'rectangle', length: '=Length - 2*Wall', width: '=Width - 2*Wall' },
          from: '=Wall',
          to: '=Height',
        },
        {
          do: 'pull',
          name: 'Post',
          plane: 'XY',
          outline: { shape: 'circle', diameter: '=Post' },
          from: '=Wall',
          to: '=Top',
        },
        {
          do: 'thread',
          name: 'Post thread',
          face: '+Z',
          diameter: '=Post',
          pitch: '=Pitch',
          length: '=Post',
        },
      ],
    );
    const top = [0, 0, 8];
    expect(threads).toMatchObject([{ cut: true, mark: { at: top, long: 4 } }]);
    const drawn = await draw(url);
    expect(drawn.threads).toMatchObject([{ middle: top, radius: 2, long: 4 }]);
    expect(drawn.words.filter((said) => said.includes('M4 X 0.7 THREAD'))).toHaveLength(1);
  });

  it('stays marked in a part from before that tells it loosely, when a person changes another size', async () => {
    const sizes = [
      size('Length', 30),
      size('Width', 12),
      size('Thickness', 3),
      size('Apart', 16),
      size('Post', 5),
      size('Top', 14),
      size('Pitch', 0.8),
      size('Thread', 6),
    ];
    const steps = [
      {
        do: 'pull',
        name: 'Base',
        plane: 'XY',
        outline: { shape: 'rectangle', length: '=Length', width: '=Width' },
        from: 0,
        to: '=Thickness',
      },
      {
        do: 'pull',
        name: 'Post',
        plane: 'XY',
        outline: { shape: 'circle', at: ['=Apart/2', 0], diameter: '=Post' },
        from: '=Thickness',
        to: '=Top',
      },
      { do: 'mirror', name: 'Other post', of: ['Post'], plane: 'YZ' },
      {
        do: 'thread',
        name: 'Post thread',
        face: '+Z',
        at: [['=Apart/2', 0]],
        diameter: '=Post',
        pitch: '=Pitch',
        length: '=Thread',
      },
    ];
    const { id, url } = await make('A base with two posts', sizes, steps);
    // Before COAL cut threads nobody had to say which of the two posts has it, and nothing was kept of it.
    const [kept] = await t.deps.db
      .update(designProposals)
      .set({
        steps: sql`${designProposals.steps} #- '{3,at}'`,
        facts: sql`${designProposals.facts} - 'threads'`,
      })
      .where(eq(designProposals.designId, id))
      .returning();
    expect(kept!.steps[3]).not.toHaveProperty('at');

    const change = (from: number, thickness: number) => {
      const typed = sizes.map((s) => (s.name === 'Thickness' ? { ...s, value: thickness } : s));
      return post(`${url}/proposals`, { kind: 'part', title: 'A thicker base', from, steps, sizes: typed }); // prettier-ignore
    };
    const { proposal } = await change(1, 6);
    expect(proposal.facts.threads).toBeUndefined();
    expect(proposal.facts.volumeMm3).toBeCloseTo(30 * 12 * 6 + 2 * Math.PI * 2.5 ** 2 * 8, 1);
    expect(proposal.words.at(-1)).toMatch(/^Mark an M5/);
    // Asked to cut it, COAL says what it would have to know.
    const { problems } = await change(2, 6);
    expect(problems).toMatchObject([{ step: 'Post thread', detail: /^2 shafts are 5 mm wide/ }]);
  });
});
