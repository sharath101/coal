import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  BRIDGE_ANSWERS,
  BRIDGE_VERSION,
  bridgeFor,
  drawingOf,
  SAME_THREAD,
  SAME_VOLUME,
  SAMPLE_DESIGNS,
  SAMPLE_FORM,
  SAMPLE_SHAPES,
  sampleDrawings,
  sheetFrom,
  sizesToBuild,
  solveDesign,
  stepsForSolidWorks,
  THREAD_WAYS,
  threadsCut,
  threadsForSolidWorks,
  viewsToDraw,
  textOf,
  type DrawingPlan,
  type PartShape,
  type SeenView,
  type SheetForm,
  type SizeMark,
} from '@coal/shared';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { PartRead } from '../src/modules/designs/builder';
import { shapeOf } from '../src/modules/designs/read-shape.mjs';
import { viewLines } from '../src/modules/designs/view-lines.mjs';
import { COAL_THREADED, OTHER_PARTS, ROUND_PARTS, THREADED_ROUND_PARTS } from './cut-parts.mjs';
import { PATIENT, patientBuilder } from './patient-builder';
import { makePlanned, startKernel, type Made } from './planned-parts.mjs';
import { sampleRounds, threadSamples } from './thread-parts';

/**
 * The SolidWorks add-in, without SolidWorks (solidworks/README.md). Its own tests write down what
 * it would ask SolidWorks to draw for each made-up sample (`planned.json`); here COAL's CAD kernel
 * draws exactly that, and each step and each thread must do to the part what it does in COAL's own build.
 */
const file = (name: string) =>
  fileURLToPath(new URL(`../../solidworks/tests/${name}`, import.meta.url));

/** The samples as the page sends them for the self-test, and the add-in's tests read them: written again with COAL_WRITE_SAMPLES=1. */
const samples = `${JSON.stringify(
  SAMPLE_DESIGNS.map(({ key, name, recipe, facts, everyWay, changes }) => {
    const solved = solveDesign(recipe);
    const solid = solved.ok ? solved.steps : [];
    return {
      key,
      name,
      steps: stepsForSolidWorks(solid, facts, BRIDGE_VERSION),
      volumes: facts.volumes,
      centres: facts.centres,
      sizes: sizesToBuild(recipe.sizes),
      ...(facts.threads && { threads: threadsForSolidWorks({ ...recipe, solid }, facts) }),
      ...(everyWay && { everyWay }),
      ...(changes && { changes }),
    };
  }),
  null,
  2,
)}\n`;

/** What a designer might say of the grip's sizes: a tolerance both ways alike, one that is not, and what QC looks at. */
const said = (): SizeMark[] => {
  const { sizes } = drawingOf(SAMPLE_SHAPES.grip);
  const mark = (i: number, more: Partial<SizeMark>): SizeMark => {
    const { key, what, value } = sizes[i]!;
    return { key, what, value, ...more };
  };
  return [
    mark(0, { tolerance: { upper: 0.2, lower: -0.2 } }),
    mark(1, { tolerance: { upper: 0.05, lower: 0 }, critical: true }),
    mark(5, { critical: true }),
  ];
};

/** The sample form with a cell that follows a property, and one with a note to write over, as companies' sheets have. */
const FORM: SheetForm = {
  ...SAMPLE_FORM,
  name: 'MADE-UP A2',
  words: [
    ...SAMPLE_FORM.words,
    { id: 'Material 1', text: '-', linked: '$PRPSHEET:"Material"', box: [404, 60, 420, 63] },
    { id: 'Name 1', text: '-', linked: '$PRP:"Drawing name"', box: [404, 44, 420, 47] },
    { id: 'Set 1', text: 'SET', linked: 'SET', box: [502, 44, 520, 47] },
  ],
};

const builder = patientBuilder();
vi.setConfig({ testTimeout: PATIENT });
type Drawn = keyof typeof SAMPLE_SHAPES;
/** The parts that the self-test draws, as COAL built them: with their threads marked, as the panel knows them, and really cut, as they stand in SolidWorks. */
async function readDrawn() {
  const all = (Object.keys(SAMPLE_SHAPES) as Drawn[]).map(async (key) => {
    const solved = solveDesign(SAMPLE_DESIGNS.find((s) => s.key === key)!.recipe);
    const built = solved.ok ? await builder.build(solved.steps, undefined, solved.reaches, solved.threads) : null; // prettier-ignore
    if (!built?.ok || built.facts.threads?.some((t) => !t.cut)) throw new Error(`${key} was not built`); // prettier-ignore
    const read = async (file: Buffer) => (await builder.read(file, viewsToDraw))!;
    const [marked, cut] = [await read(built.plain ?? built.step), await read(built.step)];
    return [key, { marked, cut }] as const;
  });
  return Object.fromEntries(await Promise.all(all)) as Record<Drawn, { marked: PartRead; cut: PartRead }>; // prettier-ignore
}

/** Of what is seen of a part only the sides that a size can be on: no other is asked for, and of a thread one side has hundreds of lines. */
const seenOn = ({ views, sizes }: DrawingPlan, seen: readonly SeenView[]): SeenView[] => {
  type Side = Pick<SeenView, 'right' | 'up'>;
  const towards = ({ right: [a, b, c], up: [d, e, f] }: Side) => [b * f - c * e, c * d - a * f, a * e - b * d]; // prettier-ignore
  const isSame = (one: Side, other: Side) => towards(one).every((v, k) => Math.abs(v - towards(other)[k]!) < 1e-6); // prettier-ignore
  const used = views.filter((v) => sizes.some((s) => s.ways.some((w) => w.view === v.key)));
  return seen.filter((v) => used.some((own) => !!v.cut === (own.make.how === 'cut') && isSame(v, own))); // prettier-ignore
};

/**
 * Drawings of three parts, as the add-in's tests read them: a round one, one that isn't and one with its threads
 * really cut, on a plain sheet, and the round one on a company's sheet, with everything a designer can say. Next to
 * each, what is seen of the part: what is hidden there can't be selected in SolidWorks.
 */
async function drawings(read: Awaited<ReturnType<typeof readDrawn>>) {
  const { grip } = read;
  const marked = Object.fromEntries(Object.entries(read).map(([key, own]) => [key, own.marked.shape])) as Record<Drawn, PartShape>; // prettier-ignore
  const plain = sampleDrawings(marked).map(({ of, plan }) => {
    const { shape, seen } = read[of].cut;
    // Of the part as it stands there COAL works out the same.
    expect(drawingOf(shape, { seen }), of).toEqual(plan);
    return { key: of, shape, seen, plan };
  });
  const onSheet = {
    key: 'grip on a sheet',
    shape: grip.cut.shape,
    seen: grip.cut.seen,
    form: FORM,
    plan: drawingOf(grip.cut.shape, {
      sheet: sheetFrom(FORM, {
        number: 'MU 1000/00',
        name: 'Grip',
        set: 'Handles',
        material: 'Ti-6Al-4V',
        drawnBy: 'D. Example',
      }),
      threads: [{ name: 'M24 × 2', middle: [47.5, 0, 0], radius: 12, long: 10 }],
      marks: said(),
    }),
  };
  const all = [...plain, onSheet].map((d) => ({ ...d, seen: seenOn(d.plan, d.seen), texts: d.plan.sizes.map(textOf) })); // prettier-ignore
  return `${JSON.stringify(all)}\n`;
}

/** Made-up parts with something cut into them, and their drawings: every way the add-in has to find an edge. */
const CUT = [
  'a tube with slots in two directions',
  'a tube with windows',
  'a tube with a flat at its end',
  'a shaft with a hex end',
  'a knob with eight grooves along it and a bore',
  'a flange with a ring of blind holes',
  'a flange with holes for screw heads, sunk from its left end',
  'a cage with two windows and a slot from above',
  'a plate with holes for screw heads',
  'a plate with two holes for screw heads, one sunk from each side',
  'a wedge',
  'a block with small slanted edges',
  'a sleeve with a square for a driver, its corners bored away',
  'a screw with a hex socket, its thread really cut',
  'a ring with a thread really cut inside it',
  // Of the round edges that it is measured to, its threads leave only pieces.
  'a plate with two tapped holes and a threaded post',
  'a shaft with one flat side',
  'a shaft with two flats, a quarter round from each other',
  'a shaft with a keyway that is open at its end',
  'a knob whose bore has one flat side',
  'a handle with a blind bore that has two flat sides',
  'a plate whose edge is slanted all round',
  'a plate with holes, every edge of its upper side rounded',
  'a frame whose window has a slanted edge all round',
  'a plate with a boss on it, and a hole through both',
  'a plate with two studs, and a pin right through it',
  'a disc with a pin and a hole beside its middle',
  'a shaft with a flat piece at its end',
  'a shaft with a waist, and a pin on its side',
  'a shaft with a ball head and a rounded neck',
  'a ball head with a hex socket in its flat top',
  'a ball head with two flats',
  'a tube with a ball at its end',
  'a bar with a seat for a ball in its end',
  'a pin that is round at both ends',
  'a button, a shallow dome on a thin disc',
];
const cutDrawings = () => {
  const all = CUT.map((key) => {
    const { make, numbers } = { ...ROUND_PARTS, ...OTHER_PARTS, ...THREADED_ROUND_PARTS, ...COAL_THREADED }[key]!; // prettier-ignore
    const part = make(numbers);
    const shape = shapeOf(part);
    const seen = viewsToDraw(shape).map((view) => ({ ...view, ...viewLines(part, view) }));
    const plan = drawingOf(shape, { seen });
    return { key, shape, seen: seenOn(plan, seen), plan, texts: plan.sizes.map(textOf) };
  });
  return `${JSON.stringify(all)}\n`;
};

const SHAPES = new URL('../../shared/src/design/sample-shapes.ts', import.meta.url);
/** Writes these made-up parts for the panel. `pnpm format` puts the file in order. */
function writeShapes(read: Awaited<ReturnType<typeof readDrawn>>) {
  const shapes = Object.fromEntries(Object.entries(read).map(([key, { marked }]) => [key, marked.shape])); // prettier-ignore
  const text = readFileSync(SHAPES, 'utf8');
  const start = text.indexOf('= {') + 2;
  writeFileSync(SHAPES, `${text.slice(0, start)}${JSON.stringify(shapes)};\n`);
}

beforeAll(startKernel);

describe('the SolidWorks add-in', () => {
  // Some of the parts have threads, and the kernel takes a second or two over each.
  it('is tested on the same samples as COAL', async () => {
    const drawn = await readDrawn();
    const read = {
      'samples.json': samples,
      'sample-rounds.json': sampleRounds(),
      'thread-samples.json': threadSamples(),
      'thread-ways.json': `${JSON.stringify(THREAD_WAYS, null, 2)}\n`,
      'drawings.json': await drawings(drawn),
      'cut-drawings.json': cutDrawings(),
    };
    if (process.env.COAL_WRITE_SAMPLES === '1') {
      for (const [name, text] of Object.entries(read)) writeFileSync(file(name), text);
      writeShapes(drawn);
    }
    for (const [name, text] of Object.entries(read)) {
      expect(readFileSync(file(name), 'utf8'), name).toBe(text);
    }
  });

  const planned = JSON.parse(readFileSync(file('planned.json'), 'utf8')) as {
    key: string;
    /** Every copy drawn, as when SolidWorks makes no pattern. */
    drawn: boolean;
    made: Made[];
  }[];

  it.each(planned.map((p) => [p.key, p.drawn ? 'copy by copy' : 'with patterns', p] as const))(
    'makes the made-up %s as COAL builds it, step by step, %s',
    (key, _way, { drawn, made }) => {
      const { recipe, facts } = SAMPLE_DESIGNS.find((s) => s.key === key)!;
      const solved = solveDesign(recipe);
      if (!solved.ok) throw new Error('not solved');
      // Rounding and bevelling are SolidWorks' own work: done here only where a later step is cut
      // into them. The others come last, on edges this kernel is not asked to find.
      const last = solved.steps.findLastIndex((s) => s.do !== 'round' && s.do !== 'bevel');
      const steps = solved.steps.slice(0, last + 1);
      // The threads are the same however the copies of a hole are made, so they are planned once.
      const threads = drawn ? [] : threadsCut(facts);
      const did = makePlanned(made, steps, threads);
      for (const [i, step] of steps.entries()) {
        if (step.do !== 'thread') {
          expect(made.filter((m) => m.name === step.name).length, step.name).toBeGreaterThan(0);
        }
        const difference = Math.abs(did.steps[i]!.volume - facts.volumes[i]!);
        expect(difference, step.name).toBeLessThan(0.05);
      }
      if (threads.length === 0) return;
      for (const [i, { name, volume, middle }] of threads.entries()) {
        expect(did.threads[i]!.volume, name).toBeCloseTo(volume, 2);
        middle.forEach((v, k) => expect(did.threads[i]!.middle[k], name).toBeCloseTo(v, 2));
      }
      // No sum tells which way a thread winds. The part's own faces do: how far each gets in a turn, and
      // below 0 for a left-handed one.
      const winds = shapeOf(did.part).others.flatMap((face) => face.winds?.pitch ?? []);
      const told = solved.threads.filter((t) => t.do === 'cut').map((t) => (t.left ? -1 : 1) * t.starts * t.pitch); // prettier-ignore
      expect(new Set(winds)).toEqual(new Set(told));
    },
  );

  it('is planned for every sample', () => {
    const keys = planned.filter((p) => !p.drawn).map((p) => p.key);
    expect(keys).toEqual(SAMPLE_DESIGNS.map((s) => s.key));
  });
});

describe('the bridge between the page and the add-in', () => {
  const bridge = readFileSync(
    new URL('../../solidworks/src/Coal.Design/Bridge.cs', import.meta.url),
    'utf8',
  );

  it('is of one version on both sides, with the same questions', () => {
    expect(Number(/const int Version = (\d+);/.exec(bridge)?.[1])).toBe(BRIDGE_VERSION);
    const asked = [...bridge.matchAll(/case "(\w+)":/g)].map((m) => m[1]);
    expect(asked.sort()).toEqual(Object.keys(BRIDGE_ANSWERS).sort());
  });

  it('asks for the newer add-in only for what an older one can’t make', () => {
    const needs = SAMPLE_DESIGNS.map((s) => {
      const solved = solveDesign(s.recipe);
      return [s.key, solved.ok && bridgeFor(solved.steps)];
    });
    expect(Object.fromEntries(needs)).toEqual({
      plate: 1,
      sleeve: 1,
      'sunk-plate': 1,
      knob: 1,
      bracket: 1,
      'curved-cage': 2,
      stud: 2,
      'ball-stud': 2,
      grip: 1,
      // A plane at an angle, and copies that stand on other planes than the first.
      'angled-plate': 7,
      'angled-nail': 7,
      'angled-barrel': 7,
      // One from before threads were cut would call these by another name, or mark them elsewhere.
      'bone-screw': 6,
      'tapped-block': 2,
      'lead-pin': 6,
      'tapped-plate': 2,
      'lag-screw': 6,
      'flat-pin': 2,
      'tapped-cage': 2,
      'middle-rod': 6,
      'long-screw': 6,
    });
  });
});

describe('what stands in COAL and once more in the add-in', () => {
  const source = (name: string) =>
    readFileSync(new URL(`../../solidworks/src/${name}`, import.meta.url), 'utf8');

  it('lets a thread, and a part with a size changed, be off by as much', () => {
    const thread = /SameThread = ([\d.]+);/.exec(source('Coal.Design/ThreadCutter.cs'));
    expect(Number(thread?.[1])).toBe(SAME_THREAD);
    const changed = /([\d.]+) \* change\.VolumeMm3 \+ ([\d.]+) \* part\.Threads\.Sum/.exec(source('Coal.AddIn/Actions.cs')); // prettier-ignore
    expect(changed?.slice(1).map(Number)).toEqual([SAME_VOLUME, SAME_THREAD]);
  });
});
