import { expect, it, vi } from 'vitest';
import { solveDesign } from './check';
import { SAMPLE_DESIGNS } from './samples';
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
