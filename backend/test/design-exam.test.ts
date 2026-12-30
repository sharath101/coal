import { DesignRecipe, solveDesign, type Design } from '@coal/shared';
import { describe, expect, it } from 'vitest';
import { DESIGN_CASES } from '../eval/design-cases';
import { CadBuilder } from '../src/modules/designs/builder';

/**
 * The design exam grades the part, so its own checks are checked here, without a model: the right
 * part passes, and one with the mistake that was reported does not (docs/ai-issues.md, R7, R12 and R13).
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

describe('the exam’s bent cage', () => {
  const bent = DESIGN_CASES.find((c) => c.id === 'bent-cage')!;
  const bend = { radius: '=Bend radius', bulges: '-Y' };
  const upright = { plane: 'XY', from: '=-Height/2', to: '=Height/2' };
  /** The part as it should come out: made by hand from the same kinds of step the assistant has. */
  const right: any = {
    sizes: Object.entries({
      Length: 30, Width: 11, Height: 9, 'Bend radius': 20, 'Window length': 18, 'Window width': 6,
      'Groove width': 1.2, 'Groove depth': 0.7, 'Groove spacing': 2, Grooves: 7, Thread: 4, Pitch: 0.7,
    }).map(([name, value]) => ({ name, value, unit: name === 'Grooves' ? 'count' : 'mm', source: 'given' })), // prettier-ignore
    steps: [
      { do: 'pull', name: 'Body', ...upright, outline: { shape: 'band', ...bend, width: '=Width', length: '=Length' } }, // prettier-ignore
      { do: 'cut', name: 'Window', ...upright, outline: { shape: 'band', ...bend, width: '=Window width', length: '=Window length' } }, // prettier-ignore
      { do: 'hole', name: 'Threaded hole', plane: 'XZ', at: [[0, 0]], from: '=-Width/2', to: 0, diameter: '=Thread - Pitch', thread: { diameter: '=Thread', pitch: '=Pitch', depth: '=(Width - Window width)/2' } }, // prettier-ignore
      { do: 'cut', name: 'Groove', plane: 'XZ', from: '=-Width', to: '=Width', outline: { shape: 'points', points: [['=-Groove width/2', '=Height/2'], ['=Groove width/2', '=Height/2'], [0, '=Height/2 - Groove depth']] } }, // prettier-ignore
      { do: 'repeat_curve', name: 'Top grooves', of: 'Groove', plane: 'XY', ...bend, spacing: '=Groove spacing', count: '=Grooves' }, // prettier-ignore
      { do: 'mirror', name: 'Bottom grooves', of: ['Top grooves'], plane: 'XY' },
    ],
  };
  const builder = new CadBuilder({ buildTimeoutMs: 60_000 });
  const graded = async (change: (recipe: any) => void = () => undefined) => {
    const recipe = structuredClone(right);
    change(recipe);
    const solved = solveDesign(DesignRecipe.parse(recipe));
    if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
    const built = await builder.build(solved.steps);
    if (!built.ok) throw new Error(JSON.stringify(built));
    const proposal = { kind: 'part', solid: solved.steps, facts: built.facts };
    return bent.check({ design: { proposal } as unknown as Design, reply: '', outside: true });
  };

  it('is right with a window and grooves that follow the bend, and a thread in its wall', async () => {
    expect(await graded()).toEqual([]);
  });

  it('fails with grooves side by side, on one face only, or a plain hole', async () => {
    const [row, oneFace, plain] = await Promise.all([
      graded((r) => {
        const { name, of, spacing, count } = step(r, 'Top grooves');
        r.steps[4] = { do: 'repeat_row', name, of, axis: 'X', spacing, count };
      }),
      graded((r) => r.steps.pop()),
      graded((r) => delete step(r, 'Threaded hole').thread),
    ]);
    expect(row.join()).toContain('do not fan out');
    expect(oneFace.join()).toContain('volume');
    expect(plain.join()).toContain('its threads are []');
  });
});

describe('the exam’s ball head', () => {
  const pin = DESIGN_CASES.find((c) => c.id === 'ball-head')!;
  const sizes = Object.entries({ Ball: 8, Shaft: 4.5, Length: 30, 'Ball end': 7.4 }).map(([name, value]) => ({ name, value, source: 'given' })); // prettier-ignore
  const builder = new CadBuilder({ buildTimeoutMs: 60_000 });
  const graded = async (head: unknown[], tail: unknown[]) => {
    const points = [[0, 0], ...head, ...tail, ['=Length', 0]];
    const steps = [{ do: 'spin', name: 'Pin', plane: 'XY', axis: 'X', points }];
    const solved = solveDesign(DesignRecipe.parse({ sizes, steps }));
    if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
    const built = await builder.build(solved.steps);
    if (!built.ok) throw new Error(JSON.stringify(built));
    const proposal = { kind: 'part', solid: solved.steps, facts: built.facts };
    return pin.check({ design: { proposal } as unknown as Design, reply: '', outside: true });
  };
  const ball = [{ through: ['=Ball/2', '=Ball/2'] }, ['=Ball/2 + sqr(Ball*Ball - Shaft*Shaft)/2', '=Shaft/2']]; // prettier-ignore
  const nose = [{ at: ['=Length', '=Shaft/2'], round: '=Shaft/2' }];

  it('is right with a ball at one end and half a ball at the other', async () => {
    expect(await graded(ball, nose)).toEqual([]);
  });

  it('fails when the ball is made of straight pieces, is not quite one, or the end is square', async () => {
    const pieces = [0.125, 0.25, 0.375, 0.5, 0.625].map((turn) => {
      const [along, out] = [-Math.cos(turn * Math.PI), Math.sin(turn * Math.PI)];
      const way = along < 0 ? '-' : '+';
      return [`=Ball/2 ${way} Ball/2*${Math.abs(along).toFixed(5)}`, `=Ball/2*${out.toFixed(5)}`];
    });
    const [straight, nearly, square] = await Promise.all([
      graded([...pieces, ball[1]], nose),
      graded([ball[0], ['=Ball end', '=Shaft/2']], nose),
      graded(ball, [['=Length', '=Shaft/2']]),
    ]);
    expect(straight.join()).toContain('no true ball 8 wide');
    expect(nearly.join()).toContain('no true ball 8 wide');
    expect(square.join()).toContain('no true ball 4.5 wide');
  });
});
