import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  BRIDGE_ANSWERS,
  BRIDGE_VERSION,
  bridgeFor,
  drawingOf,
  SAMPLE_DESIGNS,
  SAMPLE_DRAWING,
  SAMPLE_SHAPE,
  solveDesign,
  type PartShape,
} from '@coal/shared';
import { beforeAll, describe, expect, it } from 'vitest';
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

/** The plain plate, as COAL reads it once it is built: a part that is not round. */
const PLATE: PartShape = {
  min: [-30, -6, 0],
  max: [30, 6, 3],
  volumeMm3: 2044.54647,
  pieces: 1,
  rounds: [-18, -6, 6, 18].map((x) => ({
    kind: 'cylinder',
    outside: false,
    on: [x, 0, 1.5],
    along: [0, 0, 1],
    ends: [
      [0, 1.75],
      [3, 1.75],
    ],
    middle: [1.5, 1.75],
    turn: 360,
  })),
  flats: [],
  others: 0,
  corners: [-30, 30].flatMap((x) =>
    [-6, 6].flatMap((y) => [0, 3].map((z): [number, number, number] => [x, y, z])),
  ),
};
/** Two parts and their drawings, as the add-in's tests read them: a round one, and one that isn't. */
const drawings = `${JSON.stringify(
  [
    { key: SAMPLE_DRAWING.of, shape: SAMPLE_SHAPE, plan: SAMPLE_DRAWING.plan },
    { key: 'plate', shape: PLATE, plan: drawingOf(PLATE) },
  ],
  null,
  1,
)}\n`;

beforeAll(startKernel);

describe('the SolidWorks add-in', () => {
  it('is tested on the same samples as COAL', () => {
    if (process.env.COAL_WRITE_SAMPLES === '1') {
      writeFileSync(file('samples.json'), samples);
      writeFileSync(file('drawings.json'), drawings);
    }
    expect(readFileSync(file('samples.json'), 'utf8')).toBe(samples);
    expect(readFileSync(file('drawings.json'), 'utf8')).toBe(drawings);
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
      grip: 1,
    });
  });
});
