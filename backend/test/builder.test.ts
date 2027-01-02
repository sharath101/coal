import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildDifferences,
  circleOf,
  SAMPLE_DESIGNS,
  solveDesign,
  DesignRecipe,
  threadsCut,
  type ChangedPart,
  type DesignFacts,
  type SolidStep,
  type ThreadFacts,
} from '@coal/shared';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/core/config';
import { runInProcess } from '../src/core/worker-process';
import { CadBuilder, type BuildResult } from '../src/modules/designs/builder';
import { shownWhole } from '../src/modules/designs/surface.mjs';
import { PATIENT, patientBuilder } from './patient-builder';
import { SAMPLES_BY_HAND, sizesOf, stepsDid, withSize } from './thread-parts';

/**
 * COAL's own build of a design (docs/solidworks.md#the-loop), for real, on made-up parts. The
 * volumes are worked out by hand from the sizes, and the plate's and the sleeve's are what
 * SolidWorks measured at the trial. It needs no outside service, so it always runs.
 */
const builder = patientBuilder();
vi.setConfig({ testTimeout: PATIENT });

const solved = (recipe: DesignRecipe) => {
  const r = solveDesign(recipe);
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r;
};
const stepsOf = (recipe: DesignRecipe): SolidStep[] => solved(recipe).steps;
const sampleOf = (key: string) => SAMPLE_DESIGNS.find((s) => s.key === key)!;
const sample = (key: string) => stepsOf(sampleOf(key).recipe);

const factsOf = (r: BuildResult): DesignFacts => {
  if (!r.ok) throw new Error(r.problem?.detail ?? (r as { detail: string }).detail);
  return r.facts;
};
const built = async (steps: SolidStep[]) => factsOf(await builder.build(steps));
/** With its threads really cut, as a designer's part is built. */
const builtWhole = async ({ steps, reaches, threads }: ReturnType<typeof solved>) =>
  factsOf(await builder.build(steps, undefined, reaches, threads));
const refused = async (steps: SolidStep[]) => {
  const r = await builder.build(steps);
  return r.ok ? null : r.problem;
};

const PI = Math.PI;
/** What a countersink takes besides the hole: a cone, less the cylinder inside it. */
const sink = (wide: number, hole: number) => {
  const deep = (wide - hole) / 2;
  const [R, r] = [wide / 2, hole / 2];
  return (PI * deep * (R * R + R * r + r * r)) / 3 - PI * r * r * deep;
};

/** What a ball holds from its tip to where it is as wide as its shaft. */
const headOf = (ball: number, shaft: number) => {
  const [R, off] = [ball / 2, Math.sqrt(ball * ball - shaft * shaft) / 2];
  return PI * (R * R * (R + off) - (off ** 3 + R ** 3) / 3);
};
/** What is inside a hollow neck: its two halves `half` long, and so thin in its middle, by an arc of this radius. */
const neckOf = (half: number, thin: number, radius: number) => {
  const middle = thin / 2 + radius;
  const arc = half * Math.sqrt(radius ** 2 - half ** 2) + radius ** 2 * Math.asin(half / radius);
  return PI * ((middle ** 2 + radius ** 2) * 2 * half - 2 * middle * arc - (2 * half ** 3) / 3);
};
/** What rounding the edge of an end takes away: a quarter circle's waste, round the middle of itself. */
const roundedEnd = (radius: number, by: number) =>
  2 * PI * (radius - (by * (10 - 3 * PI)) / (12 - 3 * PI)) * (1 - PI / 4) * by * by;
/** And what bevelling it does: a triangle, turned round. */
const bevelledEnd = (radius: number, by: number) => PI * (radius - by / 3) * by * by;

/** What COAL's build of a sample should say of its steps and its threads, summed up by hand (thread-parts.ts). A sample without threads has none. */
function byHandOf(key: string, recipe: DesignRecipe, { threads }: ReturnType<typeof solved>) {
  const known = SAMPLES_BY_HAND[key]?.(sizesOf(recipe));
  const told = threads.filter((t) => t.do === 'cut');
  return {
    ...stepsDid(known?.did ?? []),
    threads: known?.threads(told, known.round) ?? [],
  };
}
/** The same, with each number in it good to half a hundredth: two builds of a part differ by less. */
function near(value: unknown, digits = 2): unknown {
  if (typeof value === 'number') return expect.closeTo(value, digits);
  if (Array.isArray(value)) return value.map((own) => near(own, digits));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, own]) => [key, near(own, digits)]));
}
/** Where one round surface runs into another the library measures a part to about a hundred-thousandth of it, and not better. */
const digitsOf = (key: string) => (key === 'angled-nail' ? 1 : 2);

/** What is left of a sample when each of its steps has done what it should by hand. */
const didOf = (key: string) =>
  stepsDid(SAMPLES_BY_HAND[key]!(sizesOf(sampleOf(key).recipe)).did!).volumes.reduce((sum, v) => sum + v, 0); // prettier-ignore

/** How much a part holds and where its middle is, by what each of its steps and its threads did. */
function whole({ volumes, centres = [], threads }: Told): ChangedPart {
  const did = [
    ...volumes.map((volume, i) => ({ volume, middle: centres[i] ?? [0, 0, 0] })),
    ...threadsCut({ threads }),
  ];
  const volumeMm3 = did.reduce((sum, { volume }) => sum + volume, 0);
  const middle = [0, 1, 2].map((k) => did.reduce((sum, own) => sum + own.volume * own.middle[k]!, 0) / volumeMm3); // prettier-ignore
  return { volumeMm3, middle: middle.map((v) => Math.round(v * 1e4) / 1e4 + 0) };
}
type Told = Pick<DesignFacts, 'volumes' | 'centres' | 'threads'>;

/** What was written down of COAL's build of the samples' threads: with COAL_WRITE_SAMPLES=1 it is written anew. */
const isWriting = process.env.COAL_WRITE_SAMPLES === '1';
const written = new Map<string, { threads: ThreadFacts[]; changed: Record<string, ChangedPart> }>(
  SAMPLE_DESIGNS.map(({ key, facts: { threads = [] }, changes = [] }) => {
    const changed = Object.fromEntries(changes.map(({ size, to, ...own }) => [`${size} ${to}`, own])); // prettier-ignore
    return [key, { threads, changed }];
  }),
);
/** `pnpm format` puts the file in order. */
function writeThreads() {
  const file = new URL('../../shared/src/design/sample-threads.ts', import.meta.url);
  const text = readFileSync(file, 'utf8');
  const all = [...written].flatMap(([key, { threads, changed }]) =>
    threads.length + Object.keys(changed).length > 0
      ? [[key, { ...(threads.length > 0 && { threads }), changed }] as const]
      : [],
  );
  const start = text.indexOf('= {') + 2;
  writeFileSync(file, `${text.slice(0, start)}${JSON.stringify(Object.fromEntries(all))};\n`);
}

describe('COAL builds a part from its steps', () => {
  /** Each sample's size and volume by hand, with its threads only marked, and how far off the volume may be. */
  const byHand = [
    ['plate', { x: 60, y: 12, z: 3 }, 2044.55, 0.01],
    ['sleeve', { x: 14, y: 14, z: 40 }, 2035.7, 0.1],
    [
      'sunk-plate',
      { x: 50, y: 14, z: 4 },
      (50 * 14 - (4 - PI) * 25 - (8 * 4 + PI * 4)) * 4 -
        2 * (PI * 4 * 4 + sink(7, 4)) -
        // The rounded edge: a quarter circle's waste, all the way round.
        (1 - PI / 4) * 0.25 * (2 * 40 + 2 * 4 + 2 * PI * 5),
      0.5,
    ],
    [
      'knob',
      { x: 30, y: 30, z: 18 },
      PI * 225 * 10 +
        PI * 36 * 8 -
        PI * 9 * 18 -
        PI * (4.5 ** 2 - 9) * 3 -
        6 * PI * 1.5 ** 2 * 10 -
        // And the three that go round a part of it.
        3 * PI * 10 -
        PI * (225 - 196) * 2 -
        // The bevel: a triangle turned round the hub's rim.
        ((0.8 * 0.8) / 2) * 2 * PI * (6 - 0.8 / 3),
      0.5,
    ],
    [
      'bracket',
      { x: 25, y: 18, z: 25 },
      3312 -
        PI * 2.25 ** 2 * 4 -
        (1 - PI / 4) * 100 -
        // Both ends of the hole, bevelled.
        2 * 2 * PI * (2.25 + 0.5 / 3) * 0.125,
      1,
    ],
    [
      'curved-cage',
      { x: 30, y: 9, z: 13.4 },
      // The bent bar, its two windows and its rounded edges, each its middle line times what is across it.
      (40 * Math.asin(19 / 40) * 11 + (PI * 121) / 4) * 9 -
        2 * (40 * Math.asin(3 / 40) * 6 + (PI * 36) / 4) * 9 -
        2 * (1 - PI / 4) * 0.25 * (40 * Math.asin(19 / 40) * 2 + 2 * PI * 5.39) -
        // Eighteen teeth across the body: a triangle, along what the windows leave of the width.
        18 * 0.42 * (11 - 0.6 * 6),
      7,
    ],
    [
      'stud',
      { x: 30, y: 10, z: 10 },
      PI * 9 * 30 + PI * 16 * 3 - 2 * PI * (3 - 0.5 / 3) * 0.125 - PI * 1.25 ** 2 * 8,
      0.01,
    ],
    [
      'ball-stud',
      { x: 40, y: 10, z: 10 },
      // The ball, the neck, the shaft with its rounded end, less the groove: half a circle, turned.
      headOf(10, 6) +
        neckOf(2, 4, 2.5) +
        PI * 9 * 27 -
        roundedEnd(3, 1) -
        2 * PI * (3 - 4 / (3 * PI)) * (PI / 2),
      0.01,
    ],
    [
      'grip',
      { x: 48, y: 28, z: 28 },
      // The rim, the taper, the neck and the body, less the hole.
      PI * (14 ** 2 * 4 + (5 * (14 ** 2 + 14 * 9 + 9 ** 2)) / 3 + 9 ** 2 * 11 + 12 ** 2 * 28) -
        PI * 4 ** 2 * 15 -
        // The rounded edge: a quarter circle's waste, round the rim. The two bevels: a triangle each.
        roundedEnd(14, 1) -
        2 * PI * 0.125 * (12 - 0.5 / 3 + 4 + 0.5 / 3),
      0.01,
    ],
    // What is at an angle is summed up line by line (round-bars.ts), for how it is told and with a size changed.
    ['angled-plate', { x: 40, y: 20, z: 6 }, didOf('angled-plate'), 0.01],
    ['angled-nail', { x: 40, y: 9, z: 9 }, didOf('angled-nail'), 0.05],
    [
      'angled-barrel',
      {
        x: 4 + 30 * Math.cos(PI / 6) + 6 * Math.sin(PI / 6),
        y: 18,
        // From the plate's foot to the top of the barrel's far end.
        z: 30 + 12 + 30 * Math.sin(PI / 6) + 6 * Math.cos(PI / 6),
      },
      didOf('angled-barrel'),
      0.01,
    ],
    [
      'bone-screw',
      { x: 14, y: 8, z: 8 },
      PI * 16 * 3 + PI * 2.25 ** 2 * 11 - bevelledEnd(2.25, 0.5),
      0.01,
    ],
    ['tapped-block', { x: 12, y: 9, z: 10 }, 12 * 9 * 10 - PI * 1.65 ** 2 * 8, 0.01],
    ['lead-pin', { x: 6, y: 20, z: 6 }, PI * 9 * 20, 0.01],
    ['tapped-plate', { x: 36, y: 20, z: 4 }, 36 * 20 * 4 - 6 * PI * 1.25 ** 2 * 4, 0.01],
    [
      'lag-screw',
      { x: 4, y: 4, z: 22 },
      PI * 1.3 ** 2 * 10 + PI * 4 * 12 - bevelledEnd(2, 0.8) - PI * 0.55 ** 2 * 22,
      0.01,
    ],
    [
      'flat-pin',
      { x: 5.5, y: 5, z: 8 },
      // The bar, less what is cut off a circle 1 from its middle.
      5.5 * (PI * 16 - (16 * Math.acos(1 / 4) - Math.sqrt(16 - 1))),
      0.01,
    ],
    [
      'tapped-cage',
      { x: 26, y: 10, z: 8 },
      // Its hole is only there where the window isn't.
      26 * 10 * 8 - 14 * 5 * 8 - PI * 1.65 ** 2 * 6,
      0.01,
    ],
    ['middle-rod', { x: 40, y: 8, z: 8 }, PI * 16 * 40, 0.01],
    [
      'long-screw',
      { x: 45, y: 9, z: 9 },
      // The head, the neck, the shaft and the cone of its tip.
      PI * (4.5 ** 2 * 3 + 1.75 ** 2 * 4 + 2.5 ** 2 * 35 + 2.5 ** 2 + 2.5 * 1.5 + 1.5 ** 2),
      0.01,
    ],
  ] as const;

  it('which are all the samples there are', () => {
    expect(byHand.map(([key]) => key)).toEqual(SAMPLE_DESIGNS.map((s) => s.key));
  });

  // Two are built at a time.
  it.concurrent.each(byHand)(
    'the made-up %s, to its size and volume, and each of its threads',
    async (key, size, volume, within) => {
      const { recipe } = sampleOf(key);
      const design = solved(recipe);
      const facts = await builtWhole(design);
      expect(facts.sizeMm.x).toBeCloseTo(size.x, 2);
      expect(facts.sizeMm.y).toBeCloseTo(size.y, 2);
      expect(facts.sizeMm.z).toBeCloseTo(size.z, 2);
      const { threads: cut } = byHandOf(key, recipe, design);
      expect(facts.threads).toEqual(near(cut));
      const taken = threadsCut({ threads: cut }).reduce((sum, t) => sum + t.volume, 0);
      expect(Math.abs(facts.volumeMm3 - volume - taken)).toBeLessThan(within);
      // What the add-in's self-test holds SolidWorks to is this same build, step by step.
      const told = sampleOf(key).facts;
      facts.volumes.forEach((v, i) => expect(Math.abs(v - told.volumes[i]!)).toBeLessThan(0.01));
      facts.centres!.forEach((c, i) =>
        c
          ? c.forEach((v, k) => expect(Math.abs(v - told.centres![i]![k]!)).toBeLessThan(0.01))
          : expect(told.centres![i]).toBeNull(),
      );
      if (isWriting) written.get(key)!.threads = facts.threads!;
      expect(written.get(key)!.threads).toEqual(near(facts.threads));
      if (!isWriting) expect(buildDifferences(facts, told)).toEqual([]);
    },
  );

  it.concurrent.each(
    SAMPLE_DESIGNS.flatMap(({ key, changes = [] }) =>
      changes.map(({ size, to }) => [key, size, to] as const),
    ),
  )('the made-up %s with a %s of %d, to what SolidWorks is held to then', async (key, name, to) => {
    const recipe = withSize(sampleOf(key).recipe, name, to);
    const design = solved(recipe);
    const facts = await builtWhole(design);
    const should = byHandOf(key, recipe, design);
    const { volumes, centres, threads } = facts;
    expect({ volumes, centres, threads }).toEqual(near(should, digitsOf(key)));
    const own = { ...whole(facts), volumeMm3: facts.volumeMm3 };
    const close = ({ volumeMm3, middle }: ChangedPart) => ({
      volumeMm3: expect.closeTo(volumeMm3, 1),
      middle: middle.map((v) => expect.closeTo(v, 3)),
    });
    expect(own).toEqual(close(whole(should)));
    const { changed } = written.get(key)!;
    if (isWriting) changed[`${name} ${to}`] = own;
    expect(changed[`${name} ${to}`]).toEqual(close(own));
  });

  if (isWriting) afterAll(writeThreads);

  it('gives a STEP file and a 3D view', async () => {
    const r = await builder.build(sample('plate'));
    if (!r.ok) throw new Error('not built');
    expect(r.step.subarray(0, 12).toString('latin1')).toBe('ISO-10303-21');
    expect(r.view.subarray(0, 4).toString('latin1')).toBe('glTF');
    expect(r.facts.triangles).toBeGreaterThan(50);
    expect(r.facts.isFileSound).toBe(true);
  });

  it('gives every STEP file in the newest form of the standard, the first one too', async () => {
    const { steps, reaches, threads } = solved(sampleOf('stud').recipe);
    const [plate, stud] = await Promise.all([builder.build(sample('plate')), builder.build(steps, undefined, reaches, threads)]); // prettier-ignore
    if (!plate.ok || !stud.ok) throw new Error('not built');
    // The stud's marked one is written first, and then the one with its threads.
    const forms = [plate.step, stud.plain!, stud.step].map((file) => /FILE_SCHEMA\(\(\s*'(\w+)/.exec(file.toString('latin1'))?.[1]); // prettier-ignore
    expect(forms).toEqual(Array(3).fill('AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF'));
    expect(stud.facts.isFileSound).toBe(true);
  });
});

describe('the STEP file of a part is read back before it is given', () => {
  it('and written in another way, where that shows it broken: a bore that just reaches the middle of a hole', async () => {
    const sizes = Object.entries({ Length: 12, Width: 10, Hole: 2.5, Level: 4.1, Bore: 3.5, 'Bore level': 5.85, Aside: 1.9 }).map(([name, value]) => ({ name, value, unit: 'mm', source: 'given' })); // prettier-ignore
    const steps = [
      { do: 'pull', name: 'Block', plane: 'XY', outline: { shape: 'rectangle', length: '=Length', width: '=Width' }, from: 0, to: '=Width' }, // prettier-ignore
      { do: 'cut', name: 'Bore', plane: 'YZ', outline: { shape: 'circle', at: ['=Aside', '=Bore level'], diameter: '=Bore' }, from: '=-Length', to: '=Length' }, // prettier-ignore
      { do: 'hole', name: 'Hole', plane: 'XZ', at: [[0, '=Level']], from: '=Width', to: '=-Width', diameter: '=Hole' }, // prettier-ignore
    ];
    const r = await builder.build(stepsOf(DesignRecipe.parse({ sizes, steps })));
    if (!r.ok) throw new Error('not built');
    // Each edge comes with its curve on both its surfaces. Without those the same part is read rightly.
    const plate = await builder.build(sample('plate'));
    const hasCurves = (own: BuildResult) => own.ok && own.step.includes('PCURVE');
    expect([plate, r].map(hasCurves)).toEqual([true, false]);
    const { shape } = (await builder.read(r.step, () => []))!;
    expect(shape.volumeMm3).toBeCloseTo(r.facts.volumeMm3, 1);
  });
});

/** The plain plate, with a step added or changed. */
const plateWith = (change: (steps: SolidStep[]) => SolidStep[]) => change(sample('plate'));

describe('a curve drawn in short straight pieces, with its edges rounded', () => {
  /** A made-up curved bar: a band of a circle, in straight pieces, its middle at 0, 0. */
  const bar = (pieces: number): [number, number][] => {
    const [radius, half, end] = [22, 3.5, 0.6];
    const at = (r: number, i: number): [number, number] => {
      const turn = -end + (2 * end * i) / pieces;
      return [r * Math.sin(turn), r * Math.cos(turn) - radius];
    };
    const places = Array.from({ length: pieces + 1 }, (_, i) => i);
    return [
      ...places.map((i) => at(radius - half, i)),
      ...places.reverse().map((i) => at(radius + half, i)),
    ];
  };
  /** What rounding both faces takes away, by hand: a quarter circle's waste along every edge, mitred at the corners. */
  const waste = (points: [number, number][], r: number) => {
    let around = 0;
    let corners = 0;
    points.forEach(([x, y], i) => {
      const [px, py] = points.at(i - 1)!;
      const [nx, ny] = points[(i + 1) % points.length]!;
      const [u, v] = [Math.atan2(y - py, x - px), Math.atan2(ny - y, nx - x)];
      around += Math.hypot(nx - x, ny - y);
      corners += Math.tan((((v - u + 3 * PI) % (2 * PI)) - PI) / 2);
    });
    return 2 * (around * r * r * (1 - PI / 4) - r ** 3 * (5 / 3 - PI / 2) * corners);
  };
  const bodyOn = (plane: 'XY' | 'XZ' | 'YZ', face: 'Z' | 'Y' | 'X'): SolidStep[] => [
    { do: 'pull', name: 'Body', plane, outline: { shape: 'points', points: bar(14) }, from: -5, to: 5, names: {} }, // prettier-ignore
    {
      do: 'round',
      name: 'Face edges',
      edges: [
        { pick: 'face', face: `+${face}`, which: 'all' },
        { pick: 'face', face: `-${face}`, which: 'all' },
      ],
      radius: 0.6,
      names: {},
    },
  ];

  // The rounding takes 10.15 mm³. The library's own sum is off by 10 to 21 here, another amount each
  // way the part lies: the add-in was held to such a number, and took a good part away
  // (docs/ai-issues.md, R9).
  it.each([
    ['XY', 'Z'],
    ['XZ', 'Y'],
    ['YZ', 'X'],
  ] as const)('is measured truly, drawn on %s', async (plane, face) => {
    const facts = await built(bodyOn(plane, face));
    expect(Math.abs(facts.volumes[1]! + waste(bar(14), 0.6))).toBeLessThan(0.02);
  });

  it('is measured truly by the steps that follow, too', async () => {
    const slab: SolidStep = { do: 'cut', name: 'Top off', plane: 'XY', outline: { shape: 'rectangle', at: [0, 0], length: 60, width: 60, corner: 0 }, from: 3, to: 5, names: {} }; // prettier-ignore
    const [rounded, plain] = await Promise.all([
      built([...bodyOn('XY', 'Z'), slab]),
      built([bodyOn('XY', 'Z')[0]!, slab]),
    ]);
    // The cut takes the slab, less what the rounding had taken from it already.
    expect(rounded.volumes[2]).toBeCloseTo(plain.volumes[1]! + waste(bar(14), 0.6) / 2, 1);
    expect(rounded.volumeMm3).toBeCloseTo(plain.volumeMm3 - waste(bar(14), 0.6) / 2, 1);
  });
});

describe('outlines that turn smoothly', () => {
  const size = (name: string, value: number, unit = 'mm') => ({
    name,
    value,
    unit,
    source: 'given',
  });
  const sizes = [
    size('Length', 30),
    size('Width', 10),
    size('Height', 8),
    size('Bend radius', 20),
    size('Wall', 2.5),
    size('Window length', 11),
    size('Window shift', 7),
    size('Crown', 5),
    size('Corner', 2),
    size('Tooth pitch', 2),
    size('Tooth depth', 0.8),
    size('Teeth', 9, 'count'),
    size('Edge round', 0.6),
  ];
  const of = (...steps: object[]) => stepsOf(DesignRecipe.parse({ sizes, steps }));
  const bend = { radius: '=Bend radius', bulges: '-Z' };
  const upright = { from: '=-Height/2', to: '=Height/2' };
  const cage = {
    do: 'pull',
    name: 'Body',
    plane: 'XZ',
    outline: { shape: 'band', ...bend, width: '=Width', length: '=Length' },
    ...upright,
  };
  /** What a bent bar covers, by hand: its middle line times its width, and its two round ends. */
  const covers = (length: number, width: number, ends: 'round' | 'flat' = 'round') =>
    ends === 'round'
      ? 2 * 20 * Math.asin((length - width) / 40) * width + (PI * width * width) / 4
      : 2 * 20 * Math.asin(length / (2 * (20 + width / 2))) * width;

  it.each(['round', 'flat'] as const)('a bent bar with %s ends', async (ends) => {
    const facts = await built(of({ ...cage, outline: { ...cage.outline, ends } }));
    expect(facts.sizeMm.x).toBeCloseTo(30, 2);
    expect(facts.sizeMm.y).toBeCloseTo(8, 2);
    expect(facts.volumeMm3).toBeCloseTo(covers(30, 10, ends) * 8, 1);
  });

  it('windows that follow the bend, one to each side of its middle', async () => {
    const window = (name: string, along: string) => ({
      do: 'cut',
      name,
      plane: 'XZ',
      outline: {
        shape: 'band',
        ...bend,
        width: '=Width - 2*Wall',
        length: '=Window length',
        along,
      },
      ...upright,
    });
    const facts = await built(
      of(cage, window('Left', '=-Window shift'), window('Right', '=Window shift')),
    );
    const each = -covers(11, 5) * 8;
    expect(facts.volumes[1]).toBeCloseTo(each, 1);
    expect(facts.volumes[2]).toBeCloseTo(each, 1);
    // 7 mm to the side, straight across, on the bar's own middle line of radius 20.
    const [x = 0, , z = 0] = facts.centres?.[2] ?? [];
    expect(Math.atan2(x, 20 - z)).toBeCloseTo(Math.asin(7 / 20), 4);
  });

  it('teeth square to the bend, evenly to both sides of the first', async () => {
    const tooth = {
      do: 'cut',
      name: 'Tooth',
      plane: 'XY',
      outline: {
        shape: 'points',
        points: [
          // Half the pitch, so that they don't run into each other on the inside of the bend.
          ['=-Tooth pitch/4', '=Height/2'],
          ['=Tooth pitch/4', '=Height/2'],
          [0, '=Height/2 - Tooth depth'],
        ],
      },
      from: '=-Width',
      to: '=Width',
    };
    const row = { do: 'repeat_curve', name: 'Teeth', of: 'Tooth', plane: 'XZ', ...bend, spacing: '=Tooth pitch', count: '=Teeth' }; // prettier-ignore
    const below = { do: 'mirror', name: 'Below', of: ['Teeth'], plane: 'XZ' };
    const { volumes } = await built(of(cage, tooth, row, below));
    // All alike, since each stands square to the bend: eight more, and nine below.
    expect(volumes[2]).toBeCloseTo(8 * volumes[1]!, 1);
    expect(volumes[3]).toBeCloseTo(9 * volumes[1]!, 1);
  });

  it('points all over a bent body: rows that fan out, crossed by rows along the bend', async () => {
    // The middle of the bend's circle is at 0, 0, so the rows along it are one groove round that axis.
    const round = { at: [0, '=Bend radius'], radius: '=Bend radius', bulges: '+Y' };
    const flat = { plane: 'XY', from: '=-Height/2', to: '=Height/2' };
    const zigzag = Array.from({ length: 11 }, (_, k) => [
      `=Bend radius - Width/2 + ${k}*Tooth pitch/2`,
      k % 2 ? '=Height/2 - Tooth depth' : '=Height/2',
    ]);
    const across = [['=-Tooth pitch/2', '=Height/2'], ['=Tooth pitch/2', '=Height/2'], [0, '=Height/2 - Tooth depth']]; // prettier-ignore
    const { volumes, centres } = await built(
      of(
        { do: 'pull', name: 'Body', ...flat, outline: { shape: 'band', ...round, width: '=Width', length: '=Length' } }, // prettier-ignore
        { do: 'cut', name: 'Tooth', plane: 'XZ', from: 0, to: 60, outline: { shape: 'points', points: across } }, // prettier-ignore
        { do: 'repeat_curve', name: 'Fanned', of: 'Tooth', plane: 'XY', ...round, spacing: '=Tooth pitch', count: '=Teeth' }, // prettier-ignore
        { do: 'groove', name: 'Along', plane: 'XZ', axis: 'Z', points: [...zigzag, ['=Bend radius + Width/2', '=Height'], ['=Bend radius - Width/2', '=Height']] }, // prettier-ignore
        { do: 'mirror', name: 'Below', of: ['Fanned', 'Along'], plane: 'XY' },
      ),
    );
    // One V across is half its width times its depth, all along the 10 mm of the bar.
    expect(volumes[1]).toBeCloseTo(-0.5 * 2 * 0.8 * 10, 1);
    // Below is the same as above, taken away in one go: as much, and as far from the middle.
    const [, tooth = 0, fanned = 0, along = 0, below = 0] = volumes;
    expect(below).toBeCloseTo(tooth + fanned + along, 2);
    const height = (i: number) => centres?.[i]?.[2] ?? 0;
    const above = (tooth * height(1) + fanned * height(2) + along * height(3)) / below;
    expect(height(4)).toBeCloseTo(-above, 2);
  });

  it('a side that bulges through a place, and round corners in the outline', async () => {
    const outline = {
      shape: 'curve',
      places: [
        { at: ['=-Length/2', 0] },
        { through: [0, '=Crown'] },
        { at: ['=Length/2', 0] },
        { at: ['=Length/2', '=-Width'], round: '=Corner' },
        { at: ['=-Length/2', '=-Width'], round: '=Corner' },
      ],
    };
    const facts = await built(of({ do: 'pull', name: 'Body', plane: 'XY', outline, ...upright }));
    const r = (15 * 15 + 5 * 5) / 10;
    const bulge = r * r * Math.asin(15 / r) - 15 * (r - 5);
    expect(facts.sizeMm.y).toBeCloseTo(15, 2);
    expect(facts.volumeMm3).toBeCloseTo((30 * 10 + bulge - 2 * (1 - PI / 4) * 4) * 8, 1);
  });

  it('a ball on a shaft is a true ball, whatever its sizes, and is measured truly after a bevel', async () => {
    // None of these comes out even: a ball that is off by a ten-millionth is no ball to a CAD program.
    for (const [ball, shaft] of [
      [7.3, 3.1],
      [11.7, 4.9],
    ] as const) {
      const own = [size('Ball', ball), size('Shaft', shaft), size('Length', 30), size('Edge', 0.5)];
      const points = [
        [0, 0],
        { through: ['=Ball/2', '=Ball/2'] },
        ['=Ball/2 + sqr(Ball*Ball - Shaft*Shaft)/2', '=Shaft/2'],
        ['=Length', '=Shaft/2'],
        ['=Length', 0],
      ];
      const steps = stepsOf(
        DesignRecipe.parse({
          sizes: own,
          steps: [
            { do: 'spin', name: 'Pin', plane: 'XZ', axis: 'X', points },
            { do: 'bevel', name: 'End', edges: [{ pick: 'face', face: '+X' }], size: '=Edge' },
          ],
        }),
      );
      const r = await builder.build(steps);
      if (!r.ok) throw new Error('not built');
      const surfaces = r.step.toString('latin1').match(/[A-Z]+_SURFACE(_OF_REVOLUTION)?/g) ?? [];
      expect([...new Set(surfaces)].sort()).toEqual(['CONICAL_SURFACE', 'CYLINDRICAL_SURFACE', 'SPHERICAL_SURFACE']); // prettier-ignore
      // From a bevel on COAL measures from the surface, and a ball comes to a point there on the axis.
      const end = (ball + Math.sqrt(ball * ball - shaft * shaft)) / 2;
      const whole = headOf(ball, shaft) + PI * (shaft / 2) ** 2 * (30 - end);
      const bevel = 2 * PI * (shaft / 2 - 0.5 / 3) * 0.125;
      expect(r.facts.volumes[1]).toBeCloseTo(-bevel, 2);
      expect(Math.abs(r.facts.volumeMm3 - (whole - bevel))).toBeLessThan(0.01);
    }
  });

  it('a shallow dome is measured truly after a bevel, and so is what is then cut into its tip', async () => {
    // At the very tip of these the kernel takes the surface to look backwards. The part was then 0.45 mm³
    // short, and the hole as much: the add-in allows 0.09, so it would have taken a good part away.
    for (const [wide, high, long] of [
      [24, 1, 10],
      [30, 2, 12],
    ] as const) {
      const [r, around] = [wide / 2, (wide * wide + 4 * high * high) / (8 * high)];
      const own = [size('Wide', wide), size('Dome radius', around), size('Length', long), size('Edge', 0.5), size('Hole', 3)]; // prettier-ignore
      const out = (half: string) =>
        `=Length - Dome radius + sqr(Dome radius*Dome radius - ${half}*${half})`;
      const points = [[0, 0], [0, '=Wide/2'], [out('Wide/2'), '=Wide/2'], { through: [out('Wide/4'), '=Wide/4'] }, ['=Length', 0]]; // prettier-ignore
      const facts = await built(
        stepsOf(
          DesignRecipe.parse({
            sizes: own,
            steps: [
              { do: 'spin', name: 'Cap', plane: 'XY', axis: 'X', points },
              { do: 'bevel', name: 'Rim', edges: [{ pick: 'face', face: '-X' }], size: '=Edge' },
              { do: 'hole', name: 'Tip hole', plane: 'YZ', at: [[0, 0]], from: '=Length', to: 0, diameter: '=Hole' }, // prettier-ignore
            ],
          }),
        ),
      );
      /** What lies under the dome as far as this from its middle: a round bar, and a cap of the dome on it. */
      const under = (far: number) => {
        const cap = around - Math.sqrt(around ** 2 - far ** 2);
        return PI * far * far * (long - cap) + (PI * cap * (3 * far * far + cap * cap)) / 6;
      };
      const bevel = 2 * PI * (r - 0.5 / 3) * 0.125;
      const should = [under(r), -bevel, -under(1.5)];
      facts.volumes.forEach((v, i) => expect(Math.abs(v - should[i]!)).toBeLessThan(0.02));
      expect(Math.abs(facts.volumeMm3 - should.reduce((sum, v) => sum + v))).toBeLessThan(0.02);
    }
  });

  it('a ball and a barrel are as large as they still are where a hole took their furthest place away, for a drawing too', async () => {
    const own = Object.entries({ Radius: 9.9, Hole: 5, Deep: 6, End: 8, Middle: 13, Long: 75, Beside: 2 }).map(([name, value]) => size(name, value)); // prettier-ignore
    const part = async (...steps: object[]) => {
      const r = await builder.build(stepsOf(DesignRecipe.parse({ sizes: own, steps })));
      if (!r.ok) throw new Error('not built');
      const { shape } = (await builder.read(r.step, () => []))!;
      const { x, y, z } = r.facts.sizeMm;
      [x, y, z].forEach((v, k) => expect(shape.max[k]! - shape.min[k]!).toBeCloseTo(v, 2));
      return r.facts;
    };
    const across = (plane: string, at: unknown[], from: string) => ({ do: 'hole', name: 'Hole', plane, at: [at], from: `=-${from}`, to: `=Deep - ${from}`, diameter: '=Hole' }); // prettier-ignore
    const ball = { do: 'spin', name: 'Ball', plane: 'XZ', axis: 'Z', points: [[0, '=-Radius'], { through: ['=Radius', 0] }, [0, '=Radius']] }; // prettier-ignore
    const barrel = { do: 'spin', name: 'Barrel', plane: 'XY', axis: 'X', points: [[0, 0], [0, '=End'], { through: ['=Long/2', '=Middle'] }, ['=Long', '=End'], ['=Long', 0]] }; // prettier-ignore
    const [knob, aside, handle, whole] = await Promise.all([
      part(ball, across('YZ', [0, 0], 'Radius')),
      part(ball, across('YZ', ['=Beside', 0], 'Radius')),
      part(barrel, across('XY', ['=Long/2', 0], 'Middle')),
      part(ball),
    ]);
    // What is left ends at the edge of the hole, which is 2.5 from its middle.
    expect(knob.sizeMm.x).toBeCloseTo(9.9 + Math.sqrt(9.9 ** 2 - 2.5 ** 2), 3);
    // Beside the middle it is the near side of the edge that reaches furthest.
    expect(aside.sizeMm.x).toBeCloseTo(9.9 + Math.sqrt(9.9 ** 2 - 0.5 ** 2), 3);
    const { middle: [x, y], radius } = circleOf([[0, 8], [37.5, 13], [75, 8]]); // prettier-ignore
    /** How high the barrel is, so far on from its middle and so far to its side. */
    const high = (on: number, side: number) => Math.sqrt((y + Math.sqrt(radius ** 2 - (37.5 + on - x) ** 2)) ** 2 - side ** 2); // prettier-ignore
    const edge = Array.from({ length: 721 }, (_, i) => (i * PI) / 1440).map((a) => high(2.5 * Math.cos(a), 2.5 * Math.sin(a))); // prettier-ignore
    expect(handle.sizeMm.z).toBeCloseTo(13 + Math.max(...edge), 2);
    expect([knob, aside, handle].map((f) => f.sizeMm.y)).toEqual([19.8, 19.8, 26]);
    expect(whole.sizeMm).toEqual({ x: 19.8, y: 19.8, z: 19.8 });
  });

  it('a nose and a dimple that one arc brings to a point, whole in the STEP file too', async () => {
    type P2 = [number, number];
    /** What lies between the axis and an arc through three places, turned round it, by a fine sum along that. */
    const under = (arc: [P2, P2, P2]) => {
      const { middle: [x, y], radius } = circleOf(arc); // prettier-ignore
      const [from, by, to] = arc.map((p) => Math.atan2(p[1] - y, p[0] - x)) as [number, number, number]; // prettier-ignore
      const less = (angle: number) => angle - 2 * PI * Math.round(angle / (2 * PI));
      const [slices, turned] = [20_000, less(by - from) + less(to - by)];
      const sines = Array.from({ length: slices }, (_, i) => Math.sin(from + ((i + 0.5) * turned) / slices)); // prettier-ignore
      return Math.abs(sines.reduce((sum, sine) => sum + (PI * (y + radius * sine) ** 2 * radius * sine * turned) / slices, 0)); // prettier-ignore
    };
    const [nose, dimple, knob]: [P2, P2, P2][] = [[[20, 3], [24, 2.3], [27, 0]], [[0, 0], [1.6, 1.4], [2.5, 2]], [[2, 3], [7.5, 6.5], [13.5, 0]]]; // prettier-ignore
    const own = Object.entries({ Radius: 3, Nose: 20, Long: 27, 'Through': 24, High: 2.3, Deep: 2.5, 'Half way': 1.6, Low: 1.4, Mouth: 2, Neck: 2, Middle: 7.5, Wide: 6.5, Knob: 13.5 }).map(([name, value]) => size(name, value)); // prettier-ignore
    const pin = (points: unknown[], ...more: object[]) =>
      stepsOf(DesignRecipe.parse({ sizes: own, steps: [{ do: 'spin', name: 'Pin', plane: 'XY', axis: 'X', points }, ...more] })); // prettier-ignore
    const pointed = [[0, 0], [0, '=Radius'], ['=Nose', '=Radius'], { through: ['=Through', '=High'] }, ['=Long', 0]]; // prettier-ignore
    const hollow = { do: 'groove', name: 'Dimple', plane: 'XY', axis: 'X', points: [['=Deep', 0], { through: ['=Deep - Half way', '=Low'] }, [0, '=Mouth'], ['=-Mouth', '=Mouth'], ['=-Mouth', 0]] }; // prettier-ignore
    const whole = PI * 9 * 20 + under(nose!);
    // Drawn from its tip on, and from its mouth: it is the same nose. And with an edge that comes after it.
    const edge = {
      do: 'bevel',
      name: 'Edge',
      edges: [{ pick: 'face', face: '-X' }],
      size: '=Deep/5',
    };
    // Most of a ball on its neck, but not a true one: a spline that goes so far round is easily summed up wrongly.
    const ball = [[0, 0], [0, '=Radius'], ['=Neck', '=Radius'], { through: ['=Middle', '=Wide'] }, ['=Knob', 0]]; // prettier-ignore
    const { middle: [x], radius } = circleOf(knob!); // prettier-ignore
    const furthest = Math.round((x + radius) * 1000) / 1000;
    const cases: [SolidStep[], number, number?][] = [
      [pin(pointed), whole],
      [pin([...pointed].reverse()), whole],
      [pin(pointed, edge), whole - bevelledEnd(3, 0.5)],
      [pin(pointed, hollow), whole - under(dimple!)],
      [pin(ball), PI * 9 * 2 + under(knob!), furthest],
    ];
    for (const [steps, should, long = 27] of cases) {
      const r = await builder.build(steps);
      if (!r.ok) throw new Error('not built');
      expect(r.facts.sizeMm.x).toBeCloseTo(long, 3);
      expect(Math.abs(r.facts.volumeMm3 - should)).toBeLessThan(0.02);
      // As one piece of a circle the nose was missing from the file, and nobody noticed.
      const { shape } = (await builder.read(r.step, () => []))!;
      expect([shape.min[0], shape.max[0]].map((v) => Math.round(v * 1000) / 1000)).toEqual([0, long]); // prettier-ignore
      expect(Math.abs(shape.volumeMm3 - should)).toBeLessThan(0.02);
      expect(shape.rounds.some((f) => f.kind === 'ring' && f.outside && f.ends.some(([, at]) => at < 1e-3))).toBe(true); // prettier-ignore
    }
  });

  it('a barrel with grips along it, which the library’s own sum makes too large', async () => {
    const own = Object.entries({ End: 8, Middle: 13, Long: 75, Grip: 12, Beside: 15, Grips: 6 }).map(([name, value]) => size(name, value, name === 'Grips' ? 'count' : 'mm')); // prettier-ignore
    const facts = await built(
      stepsOf(
        DesignRecipe.parse({
          sizes: own,
          steps: [
            { do: 'spin', name: 'Barrel', plane: 'XY', axis: 'X', points: [[0, 0], [0, '=End'], { through: ['=Long/2', '=Middle'] }, ['=Long', '=End'], ['=Long', 0]] }, // prettier-ignore
            { do: 'cut', name: 'Grip', plane: 'YZ', outline: { shape: 'circle', at: ['=Beside', 0], diameter: '=Grip' }, from: 0, to: '=Long' }, // prettier-ignore
            { do: 'repeat_circle', name: 'Grips', of: 'Grip', axis: 'X', count: '=Grips', angle: 360 }, // prettier-ignore
          ],
        }),
      ),
    );
    const { middle: [x, y], radius } = circleOf([[0, 8], [37.5, 13], [75, 8]]); // prettier-ignore
    const wideAt = (at: number) => y + Math.sqrt(radius ** 2 - (at - x) ** 2);
    /** What two circles share, so wide and so far apart. */
    const shared = (r: number, q: number, apart: number) => {
      if (apart >= r + q) return 0;
      const [a, b] = [(apart ** 2 + r * r - q * q) / (2 * apart * r), (apart ** 2 + q * q - r * r) / (2 * apart * q)]; // prettier-ignore
      return r * r * (Math.acos(a) - a * Math.sqrt(1 - a * a)) + q * q * (Math.acos(b) - b * Math.sqrt(1 - b * b)); // prettier-ignore
    };
    const slices = 20_000;
    const along = (area: (at: number) => number) => Array.from({ length: slices }, (_, i) => (area(((i + 0.5) * 75) / slices) * 75) / slices).reduce((sum, v) => sum + v, 0); // prettier-ignore
    const grip = along((at) => shared(wideAt(at), 6, 15));
    const should = [along((at) => PI * wideAt(at) ** 2), -grip, -5 * grip];
    facts.volumes.forEach((v, i) => expect(Math.abs(v - should[i]!)).toBeLessThan(0.1));
  });

  it('a seat that a ball fits in, and grooves with round bottoms, repeated and mirrored', async () => {
    const own = [size('Head', 16), size('Length', 40), size('Ball', 10), size('Deep', 3), size('Groove', 1.2), size('Pitch', 4), size('Grooves', 4, 'count')]; // prettier-ignore
    const facts = await built(
      stepsOf(
        DesignRecipe.parse({
          sizes: own,
          steps: [
            { do: 'pull', name: 'Bar', plane: 'YZ', outline: { shape: 'circle', diameter: '=Head' }, from: '=-Length/2', to: '=Length/2' }, // prettier-ignore
            // As deep as said: the rest of the ball stays outside.
            { do: 'groove', name: 'Seat', plane: 'XY', axis: 'X', points: [['=-Length/2 - Ball/2 + Deep', '=Ball/2'], { through: ['=-Length/2 - Ball/2 + Deep + Ball/2*sqr(1/2)', '=Ball/2*sqr(1/2)'] }, ['=-Length/2 + Deep', 0], ['=-Length/2 - Ball/2 + Deep', 0]] }, // prettier-ignore
            { do: 'groove', name: 'Ring', plane: 'XY', axis: 'X', points: [['=Groove', '=Head/2'], { through: ['=2*Groove', '=Head/2 - Groove'] }, ['=3*Groove', '=Head/2'], ['=3*Groove', '=Head'], ['=Groove', '=Head']] }, // prettier-ignore
            { do: 'repeat_row', name: 'Rings', of: 'Ring', axis: 'X', spacing: '=Pitch', count: '=Grooves' }, // prettier-ignore
            { do: 'mirror', name: 'Other half', of: ['Rings'], plane: 'YZ' },
          ],
        }),
      ),
    );
    const cap = (PI * 3 * 3 * (3 * 5 - 3)) / 3;
    const ring = 2 * PI * (8 - (4 * 1.2) / (3 * PI)) * (PI / 2) * 1.2 ** 2;
    expect(facts.volumes[1]).toBeCloseTo(-cap, 2);
    expect(facts.volumes[2]).toBeCloseTo(-ring, 2);
    expect(facts.volumes[3]).toBeCloseTo(-3 * ring, 2);
    expect(facts.volumes[4]).toBeCloseTo(-4 * ring, 2);
  });

  it('measures its rounded edges truly: a true curve has no corners to go wrong', async () => {
    const round = { do: 'round', name: 'Edges', edges: [{ pick: 'face', face: '+Y' }, { pick: 'face', face: '-Y' }], radius: '=Edge round' }; // prettier-ignore
    const { volumes } = await built(of(cage, round));
    const [r, half] = [0.6, Math.asin(20 / 40)];
    // A quarter circle's waste, carried round the middle of itself, which lies a little inside the edge.
    const waste = (1 - PI / 4) * r * r;
    const inside = (r * (5 / 6 - PI / 4)) / (1 - PI / 4);
    const around = 2 * half * (25 - inside) + 2 * half * (15 + inside) + 2 * PI * (5 - inside);
    expect(volumes[1]).toBeCloseTo(-2 * waste * around, 2);
  });

  it('marks a thread without changing the part, and only where there is a shaft for it', async () => {
    const stud = [
      { do: 'pull', name: 'Shaft', plane: 'YZ', outline: { shape: 'circle', diameter: '=Width' }, from: 0, to: '=Length' }, // prettier-ignore
      { do: 'thread', name: 'Thread', face: '+X', diameter: '=Width', pitch: '=Corner/2', length: '=Bend radius' }, // prettier-ignore
    ];
    const { volumes } = await built(of(...stud));
    expect(volumes[1]).toBe(0);
    const wrong = of(stud[0]!, { ...stud[1]!, diameter: '=Height' });
    expect(await refused(wrong)).toMatchObject({ step: 'Thread', code: 'no_edges' });
  });
});

describe('a row mirrored together with the step it repeats', () => {
  it('is built, with each groove cut once on the other side', async () => {
    const size = (name: string, value: number, unit = 'mm') => ({
      name,
      value,
      unit,
      source: 'given',
    });
    const block = (of: string[]) =>
      stepsOf(
        DesignRecipe.parse({
          sizes: [size('Length', 20), size('Height', 8), size('Groove', 1), size('Pitch', 3), size('Grooves', 4, 'count')], // prettier-ignore
          steps: [
            { do: 'pull', name: 'Body', plane: 'XY', outline: { shape: 'rectangle', length: '=Length', width: '=Length' }, from: '=-Height/2', to: '=Height/2' }, // prettier-ignore
            { do: 'cut', name: 'Groove', plane: 'XY', outline: { shape: 'rectangle', at: ['=-Length/4', 0], length: '=Groove', width: '=Length' }, from: '=Height/2 - Groove', to: '=Height/2' }, // prettier-ignore
            { do: 'repeat_row', name: 'Row', of: 'Groove', axis: 'X', spacing: '=Pitch', count: '=Grooves' }, // prettier-ignore
            { do: 'mirror', name: 'Underneath', of, plane: 'XY' },
          ],
        }),
      );
    const [both, row] = await Promise.all([block(['Groove', 'Row']), block(['Row'])].map(built));
    expect(both!.volumeMm3).toBeCloseTo(20 * 20 * 8 - 8 * 20, 1);
    expect(both!.volumes).toEqual(row!.volumes);
  });
});

describe('what was mirrored, mirrored again', () => {
  it('makes a plate with four round corners alike from one', async () => {
    const size = (name: string, value: number) => ({ name, value, unit: 'mm', source: 'given' });
    const facts = await built(
      stepsOf(
        DesignRecipe.parse({
          sizes: [size('Length', 20), size('Width', 10), size('Thickness', 2), size('Lobe', 6)],
          steps: [
            { do: 'pull', name: 'Body', plane: 'XY', outline: { shape: 'rectangle', length: '=Length', width: '=Width' }, from: 0, to: '=Thickness' }, // prettier-ignore
            { do: 'pull', name: 'Lobe one', plane: 'XY', outline: { shape: 'circle', at: ['=Length/2', '=Width/2'], diameter: '=Lobe' }, from: 0, to: '=Thickness' }, // prettier-ignore
            { do: 'mirror', name: 'Lobe two', of: ['Lobe one'], plane: 'YZ' },
            { do: 'mirror', name: 'Other side', of: ['Lobe one', 'Lobe two'], plane: 'XZ' },
          ],
        }),
      ),
    );
    expect(facts.sizeMm).toEqual({ x: 26, y: 16, z: 2 });
    // Three quarters of each circle lie outside the corner it is on.
    expect(facts.volumeMm3).toBeCloseTo(20 * 10 * 2 + 4 * 0.75 * PI * 9 * 2, 1);
  });
});

describe('a face that curves both ways (R19)', () => {
  /** A made-up neck plate: cut out of a ring, so that it bends along its length and across it. */
  const neckPlate = (openings: DesignRecipe['steps']): SolidStep[] =>
    stepsOf(
      DesignRecipe.parse({
        sizes: Object.entries({
          'Bend radius': 150, 'Cross radius': 24, Thickness: 2.4, Length: 40, Width: 17, 'Hole diameter': 4,
          'Hole spacing': 14, 'Row spacing': 9.6, 'Window length': 7, 'Window width': 4,
        }).map(([name, value]) => ({ name, value, unit: 'mm', source: 'given' })), // prettier-ignore
        steps: [
          {
            do: 'spin',
            name: 'Ring',
            plane: 'XY',
            axis: 'Y',
            points: [
              ['=Bend radius - Cross radius + sqr(Cross radius*Cross radius - Width*Width/4)', '=-Width/2'], // prettier-ignore
              { through: ['=Bend radius', 0] },
              ['=Bend radius - Cross radius + sqr(Cross radius*Cross radius - Width*Width/4)', '=Width/2'], // prettier-ignore
              ['=Bend radius - Cross radius - Thickness + sqr((Cross radius)*(Cross radius) - Width*Width/4)', '=Width/2'], // prettier-ignore
              { through: ['=Bend radius - Thickness', 0] },
              ['=Bend radius - Cross radius - Thickness + sqr((Cross radius)*(Cross radius) - Width*Width/4)', '=-Width/2'], // prettier-ignore
            ],
          },
          ...['Rest of the ring', 'Beyond one end', 'Beyond the other end'].map((name, i) => ({
            do: 'cut',
            name,
            plane: 'XZ',
            from: -50,
            to: 50,
            outline: {
              shape: 'rectangle',
              ...[
                { at: [-40, 0], length: 340, width: 700 },
                { at: [200, '=Length/2 + 150'], length: 200, width: 300 },
                { at: [200, '=-Length/2 - 150'], length: 200, width: 300 },
              ][i],
            },
          })),
          ...openings,
        ],
      }),
    );
  const holes = {
    do: 'hole',
    name: 'Screw holes',
    plane: 'YZ',
    from: '=Bend radius + 10',
    to: '=Bend radius - 20',
    diameter: '=Hole diameter',
    at: [-1, 0, 1].flatMap((i) =>
      ['-', ''].map((side) => [`=${side}Row spacing/2`, `=${i}*Hole spacing`]),
    ),
  } as DesignRecipe['steps'][number];
  const windows = ([-1, 1] as const).map((i) => ({
    do: 'cut',
    name: i < 0 ? 'Lower window' : 'Upper window',
    plane: 'YZ',
    from: '=Bend radius + 10',
    to: '=Bend radius - 20',
    outline: {
      shape: 'rectangle',
      at: [0, `=${i}*Hole spacing/2`],
      length: '=Window width',
      width: '=Window length',
    },
  })) as DesignRecipe['steps'];

  it('keeps every hole and window, whichever comes first: none is covered again', async () => {
    const blank = await built(neckPlate([]));
    const each = await built(neckPlate([holes]));
    const other = await built(neckPlate(windows));
    // What each kind takes by itself is right, so together they take both.
    const left = each.volumeMm3 + other.volumeMm3 - blank.volumeMm3;
    expect(blank.volumeMm3 - each.volumeMm3).toBeGreaterThan(6 * PI * 4 * 2.4);
    for (const openings of [
      [holes, ...windows],
      [...windows, holes],
    ]) {
      // The builder shows no part whose surface isn't closed: the holes are open in the view too.
      const all = await built(neckPlate(openings));
      expect(Math.abs(all.volumeMm3 - left)).toBeLessThan(0.05);
      expect(all.volumes.slice(1).every((v) => v < 0)).toBe(true);
    }
  });

  it('is shown however wide its ring is: one of three metres had no surface at all', async () => {
    const ring = stepsOf(
      DesignRecipe.parse({
        sizes: Object.entries({ Tube: 11, Ring: 1500 }).map(([name, value]) => ({
          name,
          value,
          unit: 'mm',
          source: 'given',
        })),
        steps: [
          {
            do: 'spin',
            name: 'Ring',
            plane: 'XZ',
            axis: 'Z',
            points: [
              ['=Ring - Tube/2', 0],
              { through: ['=Ring', '=Tube/2'] },
              ['=Ring + Tube/2', 0],
              { through: ['=Ring', '=-Tube/2'] },
            ],
          },
        ],
      }),
    );
    const { sizeMm, volumeMm3 } = await built(ring);
    expect(sizeMm).toEqual({ x: 3011, y: 3011, z: 11 });
    expect(volumeMm3 / (2 * PI * PI * 1500 * 5.5 ** 2)).toBeCloseTo(1, 4);
  });
});

describe('the surface a part is shown by (R19)', () => {
  // A cube two wide, each side in two flat pieces, all facing out.
  const at = [0, 1].flatMap((x) => [0, 1].flatMap((y) => [0, 1].map((z) => [x, y, z])));
  const vertices = at.flat().map((v) => v * 2);
  const triangles = [
    [0, 1, 3], [0, 3, 2], [4, 6, 7], [4, 7, 5], [0, 4, 5], [0, 5, 1],
    [2, 3, 7], [2, 7, 6], [0, 2, 6], [0, 6, 4], [1, 5, 7], [1, 7, 3],
  ]; // prettier-ignore
  const whole = (pieces: number[][], volume = 8) =>
    shownWhole({ vertices, triangles: pieces.flat() }, volume);

  it('is whole when it is closed and holds as much as the part', () => {
    expect(whole(triangles)).toBe(true);
    // Flat pieces hold a little less than what is round.
    expect(whole(triangles, 8.1)).toBe(true);
  });

  it('is not with a gap in it, with nothing in it, or when it holds something else', () => {
    expect(whole(triangles.slice(1))).toBe(false);
    expect(whole([])).toBe(false);
    expect(whole(triangles, 9)).toBe(false);
  });
});

describe('COAL says which step can’t be built, and why', () => {
  it('notices a cut that goes the wrong way and takes nothing', async () => {
    const steps = plateWith((s) => s.map((x) => (x.do === 'hole' ? { ...x, from: 3, to: 6 } : x)));
    expect(await refused(steps)).toMatchObject({ step: 'First hole', code: 'removes_nothing' });
  });

  it('notices a repeated hole that misses the part', async () => {
    const steps = plateWith((s) => s.map((x) => (x.do === 'repeat_row' ? { ...x, count: 8 } : x)));
    const problem = await refused(steps);
    expect(problem).toMatchObject({ step: 'Hole row', code: 'removes_nothing' });
    expect(problem?.detail).toContain('Copy 5 of 7');
    // Where it is and where the part is, so that one look puts it right.
    expect(problem?.detail).toContain(
      'It goes from X 40.3 to 43.8, and the part there from -30 to 30',
    );
  });

  it('says where a part that bends is, beside what misses it, and not only its ends', async () => {
    // Well within the part's ends, but beside the bend.
    const sizes = Object.entries({ Radius: 20, Width: 6, Length: 34, Hole: 2, Place: 3, Out: 12 }).map(([name, value]) => ({ name, value, source: 'given' })); // prettier-ignore
    const steps = [
      { do: 'pull', name: 'Bar', plane: 'XY', outline: { shape: 'band', radius: '=Radius', bulges: '+Y', width: '=Width', length: '=Length' }, from: 0, to: '=Hole' }, // prettier-ignore
      { do: 'hole', name: 'Marker', plane: 'XY', at: [['=Out', '=Place - Hole/2']], from: '=Hole', to: 0, diameter: '=Hole' }, // prettier-ignore
    ];
    const problem = await refused(stepsOf(DesignRecipe.parse({ sizes, steps })));
    expect(problem).toMatchObject({ step: 'Marker', code: 'removes_nothing' });
    // At that height the bar runs from -9.4 to 9.4 only, though it is 34 long.
    expect(problem?.detail).toContain(
      'It goes from X 11 to 13, and the part there from -9.4 to 9.4',
    );
  });

  it('lets a number stand by itself only where it just reaches past the part', async () => {
    const plate = SAMPLE_DESIGNS.find((s) => s.key === 'plate')!.recipe;
    const cut = async (from: number | string, to: number | string) => {
      const outline = { shape: 'circle', at: [0, 0], diameter: '=Hole' };
      const step = { do: 'cut', name: 'Bore', plane: 'XY', outline, from, to };
      const steps = [plate.steps[0], step];
      const r = solveDesign(DesignRecipe.parse({ sizes: plate.sizes, steps }));
      if (!r.ok) throw new Error(JSON.stringify(r.problems));
      return builder.build(r.steps, undefined, r.reaches);
    };
    // Right through, however far beyond; not half way, and not to a face that will move with its size.
    expect(await cut(-20, 20)).toMatchObject({ ok: true });
    expect(await cut('=Thickness + 1', 0)).toMatchObject({ ok: true });
    const half = await cut(1.5, 20);
    expect(half).toMatchObject({ ok: false, problem: { step: 'Bore', code: 'unnamed_number' } });
    // Only the one that matters is named.
    expect(JSON.stringify(half)).toContain('No name for 1.5 (from), and the part changes with it');
    expect(await cut(0, 3)).toMatchObject({ ok: false, problem: { code: 'unnamed_number' } });
  });

  it('refuses a rounding too large for its edges, and one on edges that are not there', async () => {
    const round = (radius: number, face: '+Z' | '-Z'): SolidStep => ({
      do: 'round',
      name: 'Edge',
      edges: [{ pick: 'face', face, which: 'outside' }],
      radius,
      names: {},
    });
    expect(await refused(plateWith((s) => [...s, round(9, '+Z')]))).toMatchObject({
      step: 'Edge',
      code: 'cannot_build',
    });
    expect(await refused(plateWith((s) => [...s, round(1, '+Z')]))).toBeNull();
    const circles: SolidStep = {
      do: 'bevel',
      name: 'Edge',
      edges: [{ pick: 'circles', diameter: 5 }],
      size: 0.2,
      names: {},
    };
    expect(await refused(plateWith((s) => [...s, circles]))).toMatchObject({ code: 'no_edges' });
  });

  it('says why a face has no edges left to round: a slope took it', async () => {
    const [plate] = sample('plate');
    const slope = { do: 'cut', name: 'Slope', plane: 'YZ', outline: { shape: 'points', points: [[-6, 3], [6, 3], [6, 2]] }, from: -30, to: 30, names: {} } as unknown as SolidStep; // prettier-ignore
    const round = { do: 'round', name: 'Edge', edges: [{ pick: 'face', face: '+Z', which: 'outside' }], radius: 0.3, names: {} } as unknown as SolidStep; // prettier-ignore
    const problem = await refused([plate!, slope, round]);
    expect(problem).toMatchObject({ step: 'Edge', code: 'no_edges' });
    expect(problem?.detail).toContain(
      'No flat face looks +Z at this point: an earlier step sloped it',
    );
    expect(await refused([plate!, round, slope])).toBeNull();
  });

  it('refuses steps that leave two pieces', async () => {
    const steps = plateWith((s) => [
      ...s,
      {
        do: 'cut',
        name: 'Split',
        plane: 'XY',
        outline: { shape: 'rectangle', at: [0, 0], length: 1, width: 20, corner: 0 },
        from: 0,
        to: 3,
        names: {},
      },
    ]);
    expect(await refused(steps)).toMatchObject({ step: null, code: 'separate_pieces' });
  });

  it('gives up on a build that takes too long, without blaming a step', async () => {
    const hurried = new CadBuilder({ buildTimeoutMs: 1 });
    expect(await hurried.build(sample('plate'))).toMatchObject({ ok: false, problem: null });
  });

  it('and one that is asked to go on has a time of its own for that, longer or shorter than its first', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'coal-worker-'));
    const file = join(folder, 'worker.mjs');
    // It answers at once, and so long after it is asked for more.
    writeFileSync(
      file,
      `process.on('message', () => setTimeout(() => process.send('second'), Number(process.argv[2]))); process.send('first');`,
    );
    const asked = (after: number, timeoutMs: number, withinMs?: number) =>
      runInProcess<string>(file, [String(after)], timeoutMs, (answer) =>
        answer === 'first' ? { ask: {}, withinMs } : null,
      );
    const all = await Promise.all([
      asked(3_500, 3_000, 60_000),
      asked(60_000, 60_000, 100),
      asked(10, 60_000),
    ]);
    rmSync(folder, { recursive: true });
    expect(all).toEqual([
      { ok: true, answer: 'second' },
      { ok: false, reason: 'timeout', detail: 'It took too long.' },
      { ok: true, answer: 'second' },
    ]);
  });

  it('in turn: the next is of whoever had none for longest, however many parts somebody else has waiting', async () => {
    /** Every build gives up at once: only the order they come in counts. One with fifty turns of thread runs alone. */
    const hurried = new CadBuilder({ buildTimeoutMs: 1 });
    const [long] = solved(sampleOf('stud').recipe).threads;
    if (long?.do !== 'cut' || !long.shaft) throw new Error('no thread');
    const heavy = [{ ...long, shaft: { ...long.shaft, length: 50 * long.pitch } }];
    const came: string[] = [];
    const ask = (name: string, who?: string, threads = heavy) =>
      hurried.build(sample('plate'), undefined, [], threads, who).then(() => came.push(name));
    const all = [ask('A1', 'A'), ask('A2', 'A'), ask('A3', 'A'), ask('B1', 'B'), ask('nobody’s'), ask('B2', 'B'), ask('nobody’s too')]; // prettier-ignore
    await Promise.all(all);
    expect(came).toEqual(['A1', 'B1', 'nobody’s', 'A2', 'B2', 'nobody’s too', 'A3']);

    // Two light ones run at once. Heavy work waits for both, and nobody goes before it when it is its turn.
    came.length = 0;
    const light: typeof heavy = [];
    await Promise.all([ask('light', 'A', light), ask('light', 'A', light), ask('heavy', 'C'), ask('light after it', 'A', light)]); // prettier-ignore
    expect(came).toEqual(['light', 'light', 'heavy', 'light after it']);
  });

  it('is waited for by the website for longer than two builds may take, since one can wait for another', () => {
    const website = readFileSync(new URL('../../web/next.config.ts', import.meta.url), 'utf8');
    const waits = /proxyTimeout: ([\d_]+)/.exec(website)?.[1]?.replaceAll('_', '');
    const { designs } = loadConfig({ NODE_ENV: 'test' });
    expect(Number(waits)).toBeGreaterThan(2 * designs.buildTimeoutMs);
  });
});
