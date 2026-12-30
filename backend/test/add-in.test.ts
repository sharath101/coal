import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  BRIDGE_ANSWERS,
  BRIDGE_VERSION,
  bridgeFor,
  drawingOf,
  SAMPLE_DESIGNS,
  SAMPLE_FORM,
  SAMPLE_SHAPES,
  sampleDrawings,
  sheetFrom,
  solveDesign,
  viewsToDraw,
  textOf,
  type PartShape,
  type SheetForm,
  type SizeMark,
} from '@coal/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { CadBuilder } from '../src/modules/designs/builder';
import { shapeOf } from '../src/modules/designs/read-shape.mjs';
import { viewLines } from '../src/modules/designs/view-lines.mjs';
import { OTHER_PARTS, ROUND_PARTS, THREADED_ROUND_PARTS } from './cut-parts.mjs';
import { startKernel, volumesOf, type Made } from './planned-parts.mjs';

/**
 * The SolidWorks add-in, without SolidWorks (solidworks/README.md). Its own tests write down what
 * it would ask SolidWorks to draw for each made-up sample (`planned.json`); here COAL's CAD kernel
 * draws exactly that, and each step must do to the part what it does in COAL's own build.
 */
const file = (name: string) =>
  fileURLToPath(new URL(`../../solidworks/tests/${name}`, import.meta.url));

/** The samples as the add-in's tests read them: written again with COAL_WRITE_SAMPLES=1. */
const samples = `${JSON.stringify(
  SAMPLE_DESIGNS.map((s) => {
    const solved = solveDesign(s.recipe);
    return {
      key: s.key,
      steps: solved.ok ? solved.steps : [],
      volumes: s.facts.volumes,
      centres: s.facts.centres,
      sizes: s.recipe.sizes.map(({ name, value, unit }) => ({ name, value, unit })),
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

const builder = new CadBuilder({ buildTimeoutMs: 60_000 });
async function readSample(key: string) {
  const solved = solveDesign(SAMPLE_DESIGNS.find((s) => s.key === key)!.recipe);
  const built = solved.ok ? await builder.build(solved.steps) : null;
  if (!built?.ok) throw new Error(`${key} was not built`);
  return (await builder.read(built.step, viewsToDraw))!;
}

/**
 * Drawings of two parts, as the add-in's tests read them: a round one and one that isn't on a plain
 * sheet, and the round one on a company's sheet, with everything a designer can say. Next to each,
 * what is seen of the part from every side: what is hidden there can't be selected in SolidWorks.
 */
async function drawings() {
  const [grip, plate] = await Promise.all(['grip', 'sunk-plate'].map(readSample));
  const plain = sampleDrawings().map(({ of, plan }) => ({
    key: of,
    shape: SAMPLE_SHAPES[of],
    seen: (of === 'grip' ? grip : plate)!.seen,
    plan,
  }));
  const onSheet = {
    key: 'grip on a sheet',
    shape: SAMPLE_SHAPES.grip,
    seen: grip!.seen,
    form: FORM,
    plan: drawingOf(SAMPLE_SHAPES.grip, {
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
  const all = [...plain, onSheet].map((d) => ({ ...d, texts: d.plan.sizes.map(textOf) }));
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
  'a cage with two windows and a slot from above',
  'a plate with holes for screw heads',
  'a wedge',
  'a block with small slanted edges',
  'a sleeve with a square for a driver, its corners bored away',
  'a screw with a hex socket, its thread really cut',
  'a ring with a thread really cut inside it',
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
    const { make, numbers } = { ...ROUND_PARTS, ...OTHER_PARTS, ...THREADED_ROUND_PARTS }[key]!;
    const part = make(numbers);
    const shape = shapeOf(part);
    const seen = viewsToDraw(shape).map((view) => ({ ...view, ...viewLines(part, view) }));
    const plan = drawingOf(shape, { seen });
    return { key, shape, seen, plan, texts: plan.sizes.map(textOf) };
  });
  return `${JSON.stringify(all)}\n`;
};

const SHAPES = new URL('../../shared/src/design/sample-shapes.ts', import.meta.url);
/** Writes the two made-up parts, read again, for the panel. `pnpm format` puts the file in order. */
async function writeShapes() {
  const shapes: Record<string, PartShape> = {};
  for (const key of ['grip', 'sunk-plate']) shapes[key] = (await readSample(key)).shape;
  const text = readFileSync(SHAPES, 'utf8');
  const start = text.indexOf('= {') + 2;
  writeFileSync(SHAPES, `${text.slice(0, start)}${JSON.stringify(shapes)};\n`);
}

beforeAll(startKernel);

describe('the SolidWorks add-in', () => {
  // Three of the parts have threads, and the kernel takes a second or two over each.
  it('is tested on the same samples as COAL', { timeout: 120_000 }, async () => {
    const [drawn, cut] = [await drawings(), cutDrawings()];
    if (process.env.COAL_WRITE_SAMPLES === '1') {
      writeFileSync(file('samples.json'), samples);
      writeFileSync(file('drawings.json'), drawn);
      writeFileSync(file('cut-drawings.json'), cut);
      await writeShapes();
    }
    expect(readFileSync(file('samples.json'), 'utf8')).toBe(samples);
    expect(readFileSync(file('drawings.json'), 'utf8')).toBe(drawn);
    expect(readFileSync(file('cut-drawings.json'), 'utf8')).toBe(cut);
  });

  const planned = JSON.parse(readFileSync(file('planned.json'), 'utf8')) as {
    key: string;
    /** Every copy drawn, as when SolidWorks makes no pattern. */
    drawn: boolean;
    made: Made[];
  }[];

  it.each(planned.map((p) => [p.key, p.drawn ? 'copy by copy' : 'with patterns', p] as const))(
    'makes the made-up %s as COAL builds it, step by step, %s',
    (key, _way, { made }) => {
      const sample = SAMPLE_DESIGNS.find((s) => s.key === key)!;
      const solved = solveDesign(sample.recipe);
      if (!solved.ok) throw new Error('not solved');
      // Rounding and bevelling are SolidWorks' own work: done here only where a later step is cut
      // into them. The others come last, on edges this kernel is not asked to find.
      const last = solved.steps.findLastIndex((s) => s.do !== 'round' && s.do !== 'bevel');
      const steps = solved.steps.slice(0, last + 1);
      const volumes = volumesOf(made, steps);
      for (const [i, step] of steps.entries()) {
        if (step.do !== 'thread') {
          expect(made.filter((m) => m.name === step.name).length, step.name).toBeGreaterThan(0);
        }
        const difference = Math.abs(volumes[i]! - sample.facts.volumes[i]!);
        expect(difference, step.name).toBeLessThan(0.05);
      }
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
    });
  });
});
