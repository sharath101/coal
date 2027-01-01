import { expect, it, vi } from 'vitest';
import { solveDesign } from './check';
import { SAMPLE_DESIGNS } from './samples';
import type { DesignSize, DesignStep } from './steps';
import type * as Ties from './ties';

/**
 * A sketch that couldn't be tied down is still drawn right, only loose. No outline is known for which
 * that happens, so here it is made to.
 */
vi.mock('./ties', async (original) => ({
  ...(await original<typeof Ties>()),
  tiesOf: () => {
    throw new Error('A sketch is left loose');
  },
}));

it('keeps the arcs of a turned outline when nothing ties it down', () => {
  const { recipe } = SAMPLE_DESIGNS.find((s) => s.key === 'ball-stud')!;
  const solved = solveDesign(recipe);
  if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
  for (const step of solved.steps) {
    if (step.do !== 'spin' && step.do !== 'groove') throw new Error('not turned');
    const [axis, ...sides] = step.sketch!.pieces;
    expect(axis).toMatchObject({ centre: true });
    // The add-in draws what is in the sketch: every line and every arc of it, and the axis first.
    expect(sides).toEqual(step.pieces);
    expect(step.sketch).toMatchObject({ points: [], ties: [] });
  }
});

it('names every size of it then, for nothing drives any of them; but none that only its thread has', () => {
  const sizes = Object.entries({ Wide: 20, Thick: 6, Drill: 3.3, Thread: 4, Fine: 0.7, Aside: 5 }).map(([name, value]): DesignSize => ({ name, value, unit: 'mm', source: 'given', from: '', confirmed: true })); // prettier-ignore
  const steps = [
    { do: 'pull', name: 'Plate', plane: 'XY', outline: { shape: 'rectangle', length: '=Wide', width: '=Wide' }, from: 0, to: '=Thick' }, // prettier-ignore
    { do: 'hole', name: 'Hole', plane: 'XY', at: [['=Aside', 0]], from: '=Thick', to: 0, diameter: '=Drill', thread: { diameter: '=Thread', pitch: '=Fine' } }, // prettier-ignore
    { do: 'mirror', name: 'Other', of: ['Hole'], plane: 'YZ' },
  ] as DesignStep[];
  const solved = solveDesign({ sizes, steps });
  if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
  expect(solved.steps.map((s) => s.loose)).toEqual([['Wide', 'Thick'], ['Aside', 'Thick', 'Drill'], undefined]); // prettier-ignore
});
