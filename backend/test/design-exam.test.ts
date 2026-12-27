import { solveDesign, type Design, type DesignRecipe } from '@coal/shared';
import { describe, expect, it } from 'vitest';
import { DESIGN_CASES } from '../eval/design-cases';

/**
 * The design exam grades the part, so its own checks are checked here, without a model: the right
 * part passes, and one with the mistake that was reported does not (docs/ai-issues.md, R7).
 */
const fromAPicture = DESIGN_CASES.find((c) => c.id === 'from-a-picture')!;
const block = fromAPicture.picture!.recipe as DesignRecipe;

const graded = (change: (recipe: any) => void = () => undefined) => {
  const recipe = structuredClone(block);
  change(recipe);
  const solved = solveDesign(recipe);
  if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
  const { value: width } = recipe.sizes.find((s) => s.name === 'Width')!;
  const facts = { sizeMm: { x: 24, y: width, z: 8 }, volumeMm3: 1, volumes: [], triangles: 1 };
  const proposal = { kind: 'part', solid: solved.steps, facts };
  return fromAPicture.check({
    design: { proposal } as unknown as Design,
    reply: '',
    outside: true,
  });
};
const step = (recipe: any, name: string) => recipe.steps.find((s: any) => s.name === name);

describe('the exam’s part made from a picture', () => {
  it('is right as it is, with other proportions, and lying another way in its frame', () => {
    expect(graded()).toEqual([]);
    expect(graded((r) => (r.sizes.find((s: any) => s.name === 'Width').value = 13))).toEqual([]);
    // Turned round: the front looks the other way.
    const turned = (r: any) => {
      for (const s of ['Groove']) {
        for (const p of step(r, s).outline.points)
          p[0] = p[0].replace('=', '=-Groove spacing*Grooves + ');
      }
      Object.assign(step(r, 'Front holes'), { from: '=Width/2' });
    };
    expect(graded(turned)).toEqual([]);
  });

  it('fails with the grooves a quarter turn round, over the whole face, or without the seats', () => {
    const quarter = (r: any) => {
      Object.assign(step(r, 'Groove'), { plane: 'XZ', from: '=-Width/2', to: '=Width/2' });
      step(r, 'Groove row').axis = 'X';
    };
    expect(graded(quarter).join()).toContain('do not run along the front');
    const allOver = (r: any) => {
      for (const p of step(r, 'Groove').outline.points) p[0] = `${p[0]} - Width/2`;
      r.sizes.find((s: any) => s.name === 'Grooves').value = 8;
    };
    expect(graded(allOver).join()).toContain('only over the back half');
    expect(graded((r) => delete step(r, 'Front holes').counterbore).join()).toContain('0 holes');
    expect(graded((r) => r.steps.pop()).join()).toContain('pocket');
  });
});
