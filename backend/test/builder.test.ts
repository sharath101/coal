import {
  buildDifferences,
  SAMPLE_DESIGNS,
  solveDesign,
  type DesignRecipe,
  type DesignFacts,
  type SolidStep,
} from '@coal/shared';
import { describe, expect, it } from 'vitest';
import { CadBuilder } from '../src/modules/designs/builder';

/**
 * COAL's own build of a design (docs/solidworks.md#the-loop), for real, on made-up parts. The
 * volumes are worked out by hand from the sizes, and the plate's and the sleeve's are what
 * SolidWorks measured at the trial. It needs no outside service, so it always runs.
 */
const builder = new CadBuilder({ buildTimeoutMs: 60_000 });

const stepsOf = (recipe: DesignRecipe): SolidStep[] => {
  const r = solveDesign(recipe);
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r.steps;
};
const sample = (key: string) => stepsOf(SAMPLE_DESIGNS.find((s) => s.key === key)!.recipe);

const built = async (steps: SolidStep[]): Promise<DesignFacts> => {
  const r = await builder.build(steps);
  if (!r.ok) throw new Error(r.problem?.detail ?? (r as { detail: string }).detail);
  return r.facts;
};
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

describe('COAL builds a part from its steps', () => {
  it.each([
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
  ] as const)('the made-up %s, to its size and volume', async (key, size, volume, within) => {
    const facts = await built(sample(key));
    expect(facts.sizeMm.x).toBeCloseTo(size.x, 2);
    expect(facts.sizeMm.y).toBeCloseTo(size.y, 2);
    expect(facts.sizeMm.z).toBeCloseTo(size.z, 2);
    expect(Math.abs(facts.volumeMm3 - volume)).toBeLessThan(within);
    // What the add-in's self-test holds SolidWorks to is this same build.
    expect(buildDifferences(facts, SAMPLE_DESIGNS.find((x) => x.key === key)!.facts)).toEqual([]);
  });

  it('gives a STEP file and a 3D view', async () => {
    const r = await builder.build(sample('plate'));
    if (!r.ok) throw new Error('not built');
    expect(r.step.subarray(0, 12).toString('latin1')).toBe('ISO-10303-21');
    expect(r.view.subarray(0, 4).toString('latin1')).toBe('glTF');
    expect(r.facts.triangles).toBeGreaterThan(50);
  });
});

/** The plain plate, with a step added or changed. */
const plateWith = (change: (steps: SolidStep[]) => SolidStep[]) => change(sample('plate'));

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
});
