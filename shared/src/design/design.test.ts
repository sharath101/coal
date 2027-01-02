import { describe, expect, it } from 'vitest';
import { buildDifferences } from './compare';
import {
  solveDesign,
  withUnits,
  withDrills,
  withPlaces,
  type SolvedDesign,
  type UnnamedReach,
} from './check';
import { bridgeFor } from './bridge';
import { anglesIn, asEquation, sizesIn, workOut } from './formula';
import { viewFrom } from './look';
import { justMissed, roundedPlaces } from './noticed';
import { untrueSources } from './open-part';
import { circleOf, spanOf } from './outline';
import { SAMPLE_DESIGNS } from './samples';
import {
  DesignRecipe,
  needsConfirming,
  type DesignSize,
  type DesignStep,
  type SolidStep,
} from './steps';
import { stepsInWords, titleWithoutSizes } from './words';

const sizes = new Map<string, number | null>([
  ['Length', 60],
  ['Hole spacing', 12],
  ['Holes', 4],
  ['Edge', null],
]);
const value = (text: string) => {
  const r = workOut(text, sizes, new Set(['Holes']));
  return r.ok ? r.value : r.reason;
};

describe('workOut', () => {
  it('reads named sizes, numbers, the four signs and brackets', () => {
    expect(value('=Length/2')).toBe(30);
    expect(value('= Length - Hole spacing * 2')).toBe(36);
    expect(value('=-(Length - Hole spacing)/2')).toBe(-24);
    expect(value('=Hole  spacing')).toBe(12);
    expect(value('=0.1*Length + 0.2*Length')).toBe(18);
  });

  it('takes a square root as SolidWorks writes one, and little else by name', () => {
    expect(value('=sqr(Length * Length - 48*48)')).toBe(36);
    expect(value('=2 * sqr ( Length / 15 ) - Holes')).toBe(0);
    expect(value('=sqr(-Length)')).toBe('not_a_number');
    expect(value('=sqr')).toBe('unknown_size');
    expect(value('=sqr(Length')).toBe('unreadable');
    for (const text of [
      '=atn(Length)',
      '=arcsin(Length)',
      '=Length(2)',
      '=sqrt(Length)',
      '=Length sqr(4)',
    ]) {
      // prettier-ignore
      expect(['unreadable', 'unknown_size'], text).toContain(value(text));
    }
    expect(asEquation('=Length - sqr(Hole spacing * 3)')).toBe(
      '"Length" - sqr ( "Hole spacing" * 3 )',
    );
  });

  it('takes the tangent of an angle in degrees, as the part’s equations count them', () => {
    expect(value('=tan(45)')).toBe(1);
    expect(value('=Length * tan( 30 ) * sqr(3)')).toBe(60);
    expect(value('=3 * tan(Length / 2) * tan(Length / 2)')).toBe(1);
    expect(value('=tan')).toBe('unknown_size');
    expect(asEquation('=Length/2 * tan(Length)')).toBe('"Length" / 2 * tan ( "Length" )');
    expect(sizesIn('=Length*tan(Hole spacing) + sqr(Length)')).toEqual(['Length', 'Hole spacing']);
  });

  it('takes the sine and the cosine of an angle as well, for what stands round at an angle', () => {
    expect(value('=sin(30)')).toBe(0.5);
    expect(value('=Length * cos(Length)')).toBe(30);
    expect(value('=Hole spacing * sin(Length + 30) - Hole spacing')).toBe(0);
    expect(asEquation('=Length * sin(Hole spacing)')).toBe('"Length" * sin ( "Hole spacing" )');
    expect(sizesIn('=Length*cos(Hole spacing)')).toEqual(['Length', 'Hole spacing']);
    // They scale a size, and are no length by themselves.
    const bare = (text: string) => workOut(text, sizes) as { bare: number[] };
    expect(bare('=Length*sin(30)').bare).toEqual([]);
    expect(bare('=Length - 2*sin(30)').bare).toEqual([1]);
    // An angle is counted from a right one, and that is nobody's size. Any other number in it is, and 90 mm are too.
    expect(bare('=Length * tan(Hole spacing - 90) + Length * sin(180 - Hole spacing)').bare).toEqual([]); // prettier-ignore
    expect(bare('=Length * tan(Hole spacing - 85)').bare).toEqual([85]);
    expect(bare('=Length - 90').bare).toEqual([90]);
  });

  it('is only ever a number: anything else is refused, never run', () => {
    for (const text of [
      '=process.exit(1)',
      '=Length; 1',
      '=Length = 2',
      '=[1]',
      '=',
      '=2 Length',
      '=Length 2',
      '=(Length',
      '=`x`',
      '=Length ** 2',
    ]) {
      expect(['unreadable', 'unknown_size'], text).toContain(value(text));
    }
    expect(value('=Length/0')).toBe('not_a_number');
    expect(value('=constructor')).toBe('unknown_size');
  });

  it('says which size is unknown, and which has no value yet', () => {
    expect(workOut('=Depth', sizes)).toMatchObject({ reason: 'unknown_size', what: 'Depth' });
    expect(workOut('=Length - Edge', sizes)).toMatchObject({ reason: 'no_value', what: 'Edge' });
  });

  it('finds lengths written straight in, but not a scale, or one taken off a count', () => {
    const bare = (text: string) => {
      const r = workOut(text, sizes, new Set(['Holes']));
      return r.ok ? r.bare : null;
    };
    expect(bare('=Length/2')).toEqual([]);
    expect(bare('=Length/2 - 10')).toEqual([10]);
    expect(bare('=5')).toEqual([5]);
    expect(bare('=Hole spacing * (Holes - 1) / 2')).toEqual([]);
    expect(bare('=Hole spacing * (Holes - 1) - 3')).toEqual([3]);
    // The root of three scales a size, as the sine of 60 degrees does: it is no length.
    expect(bare('=Length/2*sqr(3)/2')).toEqual([]);
    expect(bare('=Length*(sqr(3)/2) - Length*(1/2)')).toEqual([]);
    expect(bare('=Length*tan(30)')).toEqual([]);
    // One that stands for a length by itself still has no name, and so has one under a root.
    expect(bare('=sqr(100)')).toEqual([10]);
    expect(bare('=Length - (5 + 5)')).toEqual([10]);
    expect(bare('=sqr(Length*Length - 9)')).toEqual([9]);
  });
});

const solved = (key: string): SolidStep[] => {
  const s = SAMPLE_DESIGNS.find((d) => d.key === key);
  const r = solveDesign(s!.recipe);
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r.steps;
};

/** The plain plate with something changed, as the assistant might write it. */
const plate = (change: (r: { sizes: DesignSize[]; steps: unknown[] }) => void) => {
  const r = structuredClone(SAMPLE_DESIGNS[0]!.recipe) as { sizes: DesignSize[]; steps: unknown[] };
  change(r);
  return DesignRecipe.parse(r);
};
const codes = (r: SolvedDesign) => (r.ok ? [] : r.problems.map((p) => p.code));
const withStep = (step: unknown, more: Partial<DesignSize>[] = []) =>
  codes(
    solveDesign(
      plate((r) => {
        r.sizes.push(...more.map((m) => ({ unit: 'mm', source: 'given', ...m }) as DesignSize));
        r.steps.push(step);
      }),
    ),
  );

describe('solveDesign', () => {
  it('works out every sample, and keeps which numbers are a named size', () => {
    for (const s of SAMPLE_DESIGNS) expect(solveDesign(s.recipe).ok, s.key).toBe(true);
    const [body, hole, row] = solved('plate');
    expect(body).toMatchObject({ from: 0, to: 3, outline: { length: 60, width: 12 } });
    expect(body?.names).toEqual({
      'outline.length': 'Length',
      'outline.width': 'Width',
      to: 'Thickness',
    });
    expect(hole).toMatchObject({ at: [[-18, 0]], diameter: 3.5 });
    expect(row).toMatchObject({ spacing: 12, count: 4 });
  });

  it('uses every kind of step between the samples, so the self-test tries them all', () => {
    const used = new Set(SAMPLE_DESIGNS.flatMap((s) => s.recipe.steps.map((x) => x.do)));
    expect([...used].sort()).toEqual([
      'bevel',
      'cut',
      'groove',
      'hole',
      'mirror',
      'pull',
      'repeat_circle',
      'repeat_curve',
      'repeat_row',
      'round',
      'spin',
      'thread',
    ]);
  });

  it('refuses a length with no name, so every number has a source', () => {
    const r = solveDesign(
      plate((x) => {
        (x.steps[1] as { diameter: unknown }).diameter = 3.5;
      }),
    );
    expect(codes(r)).toEqual(['unnamed_number']);
    expect(r.ok ? '' : r.problems[0]?.detail).toContain('3.5 (diameter)');
  });

  it('refuses a size nobody knows yet, instead of making one up', () => {
    const r = solveDesign(plate((x) => (x.sizes[2]!.value = null)));
    expect(new Set(codes(r))).toEqual(new Set(['no_value']));
  });

  it('asks where a size comes from, unless a person gave or measured it', () => {
    const source = (source: DesignSize['source'], from = '') =>
      codes(solveDesign(plate((x) => Object.assign(x.sizes[2]!, { source, from }))));
    expect(source('stated')).toEqual(['no_source']);
    expect(source('stated', 'the guide, page 5')).toEqual([]);
    expect(source('proposed')).toEqual(['no_source']);
    expect(source('given')).toEqual([]);
    expect(source('measured')).toEqual([]);
  });

  it('refuses sizes and steps that share a name, and sizes nobody could make', () => {
    expect(
      codes(solveDesign(plate((x) => x.sizes.push({ ...x.sizes[0]!, name: 'length' })))),
    ).toEqual(['size_twice']);
    expect(codes(solveDesign(plate((x) => (x.sizes[2]!.value = -3))))).toContain('size_range');
    expect(codes(solveDesign(plate((x) => (x.sizes[4]!.value = 2.5))))).toContain('size_range');
    expect(withStep({ ...SAMPLE_DESIGNS[0]!.recipe.steps[1]! })).toEqual(['step_twice']);
  });

  it('starts with material, unless it is added to the open part', () => {
    const only = (r: DesignRecipe) => ({ ...r, steps: [r.steps[1]!] });
    const recipe = only(SAMPLE_DESIGNS[0]!.recipe);
    expect(codes(solveDesign(recipe))).toEqual(['no_material']);
    expect(solveDesign(recipe, { onOpenPart: true }).ok).toBe(true);
  });

  it('uses what is selected only on the open part', () => {
    const round = { do: 'round', name: 'R', edges: [{ pick: 'selected' }], radius: '=R' };
    expect(withStep(round, [{ name: 'R', value: 0.5 }])).toEqual(['selected']);
  });

  it.each([
    [
      'a repeat of a step that is not there',
      {
        do: 'repeat_row',
        name: 'N',
        of: 'Gone',
        axis: 'X',
        spacing: '=Hole spacing',
        count: '=Holes',
      },
      'no_such_step',
    ],
    [
      'a repeat of a repeat',
      {
        do: 'repeat_row',
        name: 'N',
        of: 'Hole row',
        axis: 'Y',
        spacing: '=Hole spacing',
        count: '=Holes',
      },
      'cannot_repeat',
    ],
    [
      'a step with no depth',
      {
        do: 'cut',
        name: 'N',
        plane: 'XY',
        outline: { shape: 'circle', diameter: '=Hole' },
        from: '=Width',
        to: '=Width',
      },
      'no_depth',
    ],
    [
      'a corner that does not fit',
      {
        do: 'cut',
        name: 'N',
        plane: 'XY',
        outline: { shape: 'rectangle', length: '=Width', width: '=Hole', corner: '=Hole' },
        from: 0,
        to: '=Width',
      },
      'corner',
    ],
    [
      'a slot wider than it is long',
      {
        do: 'cut',
        name: 'N',
        plane: 'XY',
        outline: { shape: 'slot', length: '=Hole', width: '=Width', along: 'X' },
        from: 0,
        to: '=Width',
      },
      'slot',
    ],
    [
      'a slot along a direction its plane has not',
      {
        do: 'cut',
        name: 'N',
        plane: 'XY',
        outline: { shape: 'slot', length: '=Width', width: '=Hole', along: 'Z' },
        from: 0,
        to: '=Width',
      },
      'axis',
    ],
    [
      'an outline that crosses itself',
      {
        do: 'cut',
        name: 'N',
        plane: 'XY',
        outline: {
          shape: 'points',
          points: [
            [0, 0],
            ['=Width', '=Width'],
            ['=Width', 0],
            [0, '=Width'],
          ],
        },
        from: 0,
        to: '=Width',
      },
      'outline',
    ],
    [
      'a groove across its own axis',
      {
        do: 'groove',
        name: 'N',
        plane: 'XZ',
        axis: 'Z',
        points: [
          ['=-Hole', 0],
          ['=Width', 0],
          [0, '=Width'],
        ],
      },
      'across_axis',
    ],
    [
      'a countersink narrower than its hole',
      {
        do: 'hole',
        name: 'N',
        plane: 'XY',
        at: [[0, 0]],
        from: '=Width',
        to: 0,
        diameter: '=Hole',
        countersink: { diameter: '=Hole/2', angle: 90 },
      },
      'countersink',
    ],
    [
      'two holes in one place',
      {
        do: 'hole',
        name: 'N',
        plane: 'XY',
        at: [
          [0, 0],
          [0, 0],
        ],
        from: '=Width',
        to: 0,
        diameter: '=Hole',
      },
      'hole_twice',
    ],
    [
      'a countersink deeper than its hole',
      {
        do: 'hole',
        name: 'N',
        plane: 'XY',
        at: [[0, 0]],
        from: '=Thickness',
        to: 0,
        diameter: '=Hole',
        countersink: { diameter: '=Hole spacing', angle: 60 },
      },
      'countersink',
    ],
    [
      'a formula with no equals sign',
      {
        do: 'hole',
        name: 'N',
        plane: 'XY',
        at: [['Width', 0]],
        from: '=Width',
        to: 0,
        diameter: '=Hole',
      },
      'formula',
    ],
  ])('refuses %s', (_what, step, code) => {
    expect(withStep(step)).toEqual([code]);
  });

  it('refuses a bevel that is larger than the round end it is on, and says what fits', () => {
    // A bone screw told with a pitch of 5: the 0.7 of it that is usual for a bevel is more than half the shaft.
    const all = Object.entries({ Thread: 6, Bevel: 3.5, Length: 35, Head: 9, 'Head height': 4, Bore: 1.6, Flats: 3, Side: 20 }); // prettier-ignore
    const said = (steps: object[], sizes: object = {}, face = '+X', how = {}) => {
      const told = { sizes: all.map(([name, value]) => ({ name, value, source: 'given', ...((sizes as Record<string, object>)[name] ?? {}) })), steps: [...steps, { do: 'bevel', name: 'Tip', edges: [{ pick: 'face', face }], size: '=Bevel' }] }; // prettier-ignore
      const solved = solveDesign(DesignRecipe.parse(told), how);
      return solved.ok ? [] : solved.problems.map((p) => p.detail);
    };
    const pull = (name: string, wide: string, from: unknown, to: unknown) => ({ do: 'pull', name, plane: 'YZ', outline: { shape: 'circle', diameter: wide }, from, to }); // prettier-ignore
    const shaft = pull('Shaft', '=Thread', 0, '=Length');
    const head = pull('Head', '=Head', 0, '=-Head height');
    const TOO_LARGE =
      'A bevel of 3.5 mm is too large for a round end 6 mm wide: 3 mm is the most, and makes a point of it.';
    expect(said([shaft, head])).toEqual([TOO_LARGE]);
    const turned = { do: 'spin', name: 'Screw', plane: 'XY', axis: 'X', points: [['=-Head height', 0], ['=-Head height', '=Head/2'], [0, '=Head/2'], [0, '=Thread/2'], ['=Length', '=Thread/2'], ['=Length', 0]] }; // prettier-ignore
    expect(said([turned])).toEqual([TOO_LARGE]);
    // As large as the radius it is built, and a head is wide enough for it.
    expect(said([shaft, head], { Bevel: { value: 3 } })).toEqual([]);
    expect(said([shaft, head], {}, '-X')).toEqual([]);
    expect(said([turned], {}, '-X')).toEqual([]);
    // Where something else was made there, or before, the build tells: it knows the edges.
    const bore = { do: 'hole', name: 'Bore', plane: 'YZ', at: [[0, 0]], from: '=Length', to: 0, diameter: '=Bore' }; // prettier-ignore
    const block = { do: 'pull', name: 'Block', plane: 'YZ', outline: { shape: 'rectangle', length: '=Side', width: '=Side' }, from: 0, to: '=Length' }; // prettier-ignore
    const across = { ...block, plane: 'XY', from: 0, to: '=Side' };
    const point = {
      ...turned,
      points: [
        [0, 0],
        [0, '=Thread/2'],
        ['=Length', 0],
      ],
    };
    const tube = { ...turned, points: [[0, '=Bore/2'], [0, '=Thread/2'], ['=Length', '=Thread/2'], ['=Length', '=Bore/2']] }; // prettier-ignore
    for (const steps of [
      [shaft, bore],
      [block],
      [shaft, block],
      [shaft, across],
      [point],
      [tube],
    ]) {
      expect(said(steps), JSON.stringify(steps.at(-1))).toEqual([]);
    }
    // What is added to an open part may end inside it.
    expect(said([shaft], {}, '+X', { onOpenPart: true })).toEqual([]);
  });

  it('tells a wrong number once, by the name of its size, and nothing of what hangs on it', () => {
    const lines = (key: string, name: string, value: number) => {
      const { sizes: all, steps } = SAMPLE_DESIGNS.find((s) => s.key === key)!.recipe;
      const solved = solveDesign({ sizes: all.map((s) => (s.name === name ? { ...s, value } : s)), steps }); // prettier-ignore
      return solved.ok ? [] : solved.problems.map((p) => p.detail);
    };
    const wrong = (name: string, value: number) => `“${name}” is ${value} mm. ${value > 0 ? 'It must be at least 0.05' : 'A size is above 0 and at most 2000 mm'}.`; // prettier-ignore
    // The width of a plate, how high a turned one is, and how long a bent body is, whose outline is worked out anew.
    for (const [key, name] of [
      ['plate', 'Width'],
      ['curved-cage', 'Length'],
    ] as const) {
      for (const value of [0, 0.02]) expect(lines(key, name, value), key).toEqual([wrong(name, value)]); // prettier-ignore
    }
    expect(lines('sleeve', 'Height', 0)).toEqual([wrong('Height', 0)]);
    expect(lines('plate', 'Length', 2500)).toEqual(['“Length” is 2500 mm. A size is above 0 and at most 2000 mm.']); // prettier-ignore
  });

  it('tells every problem at once, each with its step', () => {
    const r = solveDesign(
      plate((x) => {
        (x.steps[1] as { diameter: unknown }).diameter = '=Drill';
        (x.steps[2] as { of: unknown }).of = 'Gone';
      }),
    );
    expect(r.ok ? [] : r.problems.map((p) => [p.step, p.code])).toEqual([
      ['First hole', 'unknown_size'],
      ['Hole row', 'no_such_step'],
    ]);
  });
});

describe('a turned outline that curves', () => {
  const size = (name: string, value: number) => ({ name, value, unit: 'mm', source: 'given' });
  const SIZES = [size('Ball', 7.3), size('Shaft', 3.1), size('Length', 30), size('Edge', 0.5)];
  const ballEnd = '=Ball/2 + sqr(Ball*Ball - Shaft*Shaft)/2';
  const HEAD = [[0, 0], { through: ['=Ball/2', '=Ball/2'] }, [ballEnd, '=Shaft/2']];
  const SHAFT = [['=Length', '=Shaft/2'], ['=Length', 0]]; // prettier-ignore
  const solve = (points: unknown[], more: object = {}, sizes: object[] = SIZES) =>
    solveDesign(
      DesignRecipe.parse({
        sizes,
        steps: [{ do: 'spin', name: 'Pin', plane: 'XY', axis: 'X', points, ...more }],
      }),
    );
  const pinOf = (r: SolvedDesign) => {
    if (!r.ok) throw new Error(JSON.stringify(r.problems));
    return r.steps[0] as Extract<SolidStep, { do: 'spin' | 'groove' }>;
  };

  it('is told as any other: a corner by its two numbers, a place an arc passes, a rounded corner', () => {
    const nose = { at: ['=Length', '=Shaft/2'], round: '=Shaft/2' };
    const pin = pinOf(solve([...HEAD, nose, ['=Length', 0]]));
    const kinds = pin.pieces!.map((p) => Object.keys(p)[0]);
    // The ball, the shaft, its round nose, and back along the axis: the end is round all over.
    expect(kinds).toEqual(['arc', 'line', 'arc', 'line']);
    expect(pin.points).toHaveLength(4);
    expect(pin.names).toEqual({ 'points[3].at[0]': 'Length', 'points[4][0]': 'Length' });
    // With straight sides only it is what it always was, however its corners are written.
    const straight = [[0, 0], [0, '=Shaft/2'], ...SHAFT];
    const told = [{ at: [0, 0] }, [0, '=Shaft/2'], ...SHAFT];
    expect(pinOf(solve(straight)).pieces).toBeUndefined();
    expect(pinOf(solve(told)).points).toEqual(pinOf(solve(straight)).points);
  });

  it('has a true ball for a ball, also where its places are told with rounded numbers', () => {
    const middleOf = (r: SolvedDesign) => {
      const [arc] = pinOf(r).pieces!.flatMap((p) => ('arc' in p ? [p.arc] : []));
      return circleOf(arc!).middle;
    };
    const [x, y] = middleOf(solve([...HEAD, ...SHAFT]));
    expect(x).toBeCloseTo(3.65, 6);
    // So near to the axis that every CAD program knows it for a ball: these make one to a ten-millionth.
    expect(Math.abs(y)).toBeLessThan(1e-8);
    // Where the ball ends is 6.9544…: told as 6.95 it is a ball all the same. Told as 7 it is none.
    const end = (at: number) =>
      solve([[0, 0], HEAD[1], ['=Ball end', '=Shaft/2'], ...SHAFT], {}, [
        ...SIZES,
        size('Ball end', at),
      ]);
    expect(Math.abs(middleOf(end(6.95))[1])).toBeLessThan(1e-8);
    expect(Math.abs(middleOf(end(7))[1])).toBeGreaterThan(0.01);
    expect(stepsInWords([pinOf(end(6.95))])[0]).toContain('a ball 7.29');
    expect(stepsInWords([pinOf(end(7))])[0]).toMatch(/an arc of radius 3\.\d+, not quite a ball: its middle is 0\.0\d+ beside the axis/); // prettier-ignore
  });

  it.each([
    ['two arcs with no corner between them', [[0, 0], { through: ['=Ball/4', '=Ball/4'] }, { through: ['=Ball/2', '=Ball/2'] }, [ballEnd, '=Shaft/2'], ...SHAFT], 'outline'], // prettier-ignore
    ['a rounded corner beside an arc', [[0, 0], HEAD[1], { at: [ballEnd, '=Shaft/2'], round: '=Edge' }, ...SHAFT], 'outline'], // prettier-ignore
    ['an arc through a place on the straight line', [[0, 0], [0, '=Shaft/2'], { through: ['=Length/2', '=Shaft/2'] }, ...SHAFT], 'outline'], // prettier-ignore
    ['two places that are as good as one', [[0, 0], [0, '=Shaft/2'], { through: ['=Edge/50', '=Shaft/2'] }, ...SHAFT], 'outline'], // prettier-ignore
    ['a rounded corner with no room for it', [[0, 0], { at: [0, '=Shaft/2'], round: '=Ball' }, ...SHAFT], 'outline'], // prettier-ignore
    // Both its ends are on one side of the axis: only the arc between them goes over it.
    ['an arc that goes over the axis between its ends', [[0, '=Shaft'], { through: ['=Length/2', '=-Shaft'] }, ['=Length', '=Shaft'], ['=Length', '=Ball'], [0, '=Ball']], 'across_axis'], // prettier-ignore
    ['an arc that crosses a side', [[0, 0], [0, '=Ball/2'], { through: ['=Length/2', '=Edge/5'] }, ['=Length', '=Ball/2'], ['=Length', '=Shaft/2'], ['=Length/2', '=Shaft/2'], ['=Length/2', 0]], 'outline'], // prettier-ignore
    ['a number with no name', [[0, 0], { through: [3.65, '=Ball/2'] }, [ballEnd, '=Shaft/2'], ...SHAFT], 'unnamed_number'], // prettier-ignore
    ['a rounding with no name', [[0, 0], [0, '=Shaft/2'], { at: SHAFT[0], round: 0.5 }, SHAFT[1]], 'unnamed_number'], // prettier-ignore
    ['a size that is not there', [[0, 0], { through: ['=Head/2', '=Ball/2'] }, [ballEnd, '=Shaft/2'], ...SHAFT], 'unknown_size'], // prettier-ignore
  ])('is refused for %s', (_what, points, code) => {
    expect(codes(solve(points))).toEqual([code]);
  });

  it('reaches as far as its arcs do, and not only to their ends', () => {
    const { pieces } = pinOf(solve([...HEAD, ...SHAFT]));
    expect(spanOf(pieces!, 1)).toEqual([0, expect.closeTo(3.65, 6)]);
    expect(spanOf(pieces!, 0)).toEqual([0, 30]);
    // Half round, over the end of the line between its ends; the other half lies the other way.
    expect(spanOf([{ arc: [[0, -2], [2, 0], [0, 2]] }], 0)).toEqual([0, 2]); // prettier-ignore
    expect(spanOf([{ arc: [[0, -2], [-2, 0], [0, 2]] }], 0)).toEqual([-2, 0]); // prettier-ignore
    expect(spanOf([{ circle: [1, 5], diameter: 4 }], 1)).toEqual([3, 7]);
  });

  it('may reach past the part in a groove by a number of its own, as a straight one may', () => {
    const groove = [
      ['=Length/2 - Edge', '=Shaft/2'],
      { through: ['=Length/2', '=Shaft/2 - Edge'] },
      ['=Length/2 + Edge', '=Shaft/2'],
      ['=Length/2 + Edge', 20],
      ['=Length/2 - Edge', 20],
    ];
    const shaft = [[0, 0], [0, '=Shaft/2'], ...SHAFT];
    const r = solveDesign(
      DesignRecipe.parse({
        sizes: SIZES,
        steps: [
          { do: 'spin', name: 'Pin', plane: 'XY', axis: 'X', points: shaft },
          { do: 'groove', name: 'Ring', plane: 'XY', axis: 'X', points: groove },
        ],
      }),
    );
    if (!r.ok) throw new Error(JSON.stringify(r.problems));
    const piecesOf = (step: SolidStep) => ('pieces' in step && step.pieces) || [];
    const [ring, smaller] = [r.steps[1]!, r.reaches[0]!.smaller].map(piecesOf);
    // Only the 20 is made smaller: the arc, which shapes the part, stays as it is.
    expect([spanOf(ring!, 1)[1], spanOf(smaller!, 1)[1]]).toEqual([20, 18]);
    expect(smaller![0]).toEqual(ring![0]);
  });

  it('is told in words by its balls and its arcs, and a straight one by its corners', () => {
    const [stud, ring] = stepsInWords(solved('ball-stud'));
    expect(stud).toBe('Spin an outline of 3 lines, a ball 10 wide, an arc of radius 2.5 and an arc of radius 1 round the X axis'); // prettier-ignore
    expect(ring).toBe('Cut a groove with an arc of radius 1 all round the X axis');
    expect(stepsInWords(solved('grip'))[0]).toBe('Spin an outline of 8 corners round the X axis');
    const both = [[0, 0], { at: [0, '=Shaft/2'], round: '=Edge' }, { at: SHAFT[0], round: '=Edge' }, SHAFT[1]]; // prettier-ignore
    expect(stepsInWords([pinOf(solve(both))])[0]).toContain('4 lines and 2 arcs of radius 0.5');
    // A ring that is round all over: beside the axis, so it is no ball.
    const allRound = [['=Edge', '=Ball'], { through: ['=Edge*2', '=Ball + Edge'] }, ['=Edge*3', '=Ball'], { through: ['=Edge*2', '=Ball - Edge'] }]; // prettier-ignore
    expect(stepsInWords([pinOf(solve(allRound))])[0]).toBe('Spin an outline of 2 arcs of radius 0.5 round the X axis'); // prettier-ignore
  });

  it('asks for an add-in that ties its sketches down, and a straight one for none', () => {
    expect(bridgeFor([pinOf(solve([...HEAD, ...SHAFT]))])).toBe(2);
    expect(bridgeFor([pinOf(solve([[0, 0], [0, '=Shaft/2'], ...SHAFT]))])).toBe(1);
  });
});

describe('a row and the step it repeats, mirrored together', () => {
  it('is mirrored once: the row already has the step in it', () => {
    const plate = SAMPLE_DESIGNS.find((s) => s.key === 'plate')!.recipe;
    const mirrored = (of: string[]) => {
      const mirror = { do: 'mirror' as const, name: 'Other side', of, plane: 'XZ' as const };
      const r = solveDesign({ ...plate, steps: [...plate.steps, mirror] });
      if (!r.ok) throw new Error(JSON.stringify(r.problems));
      return r.steps.at(-1);
    };
    expect(mirrored(['First hole', 'Hole row'])).toMatchObject({ of: ['Hole row'] });
    expect(mirrored(['Hole row', 'Hole row'])).toMatchObject({ of: ['Hole row'] });
    expect(mirrored(['First hole'])).toMatchObject({ of: ['First hole'] });
  });
});

describe('what COAL understands in place of refusing it', () => {
  it('a number between quotes, which needs a name as any other', () => {
    const hole = (at: unknown) => codes(solveDesign(plate((r) => Object.assign(r.steps[1] as object, { at: [at] })))); // prettier-ignore
    expect(hole(['=-Length/4', '0'])).toEqual([]);
    expect(hole(['=-Length/4', '-1.5'])).toEqual(['unnamed_number']);
    expect(hole(['=-Length/4', 'Width'])).toEqual(['formula']);
  });

  const plain = SAMPLE_DESIGNS.find((s) => s.key === 'plate')!.recipe;
  const cut = (more: object) =>
    ({ do: 'cut', name: 'N', plane: 'XY', outline: { shape: 'circle', diameter: '=Hole' }, from: -50, to: 50, ...more }) as unknown as DesignStep; // prettier-ignore
  const solve = (...steps: DesignStep[]) => solveDesign({ ...plain, steps: [...plain.steps, ...steps] }); // prettier-ignore

  it('a size that says how many there are is a count, whether that was said or not', () => {
    const [size] = plain.sizes.filter((s) => s.unit === 'count');
    const sizes = plain.sizes.map((s) => (s === size ? { ...s, unit: 'mm' as const } : s));
    expect(solveDesign({ ...plain, sizes }).ok).toBe(false);
    const told = withUnits({ ...plain, sizes });
    expect(told.sizes.find((s) => s.name === size!.name)?.unit).toBe('count');
    expect(solveDesign(told).ok).toBe(true);
    // What is counted right already, and lengths, stay as they are.
    expect(withUnits(plain)).toBe(plain);
  });

  it('a size that says how far something leans or opens is an angle, whether that was said or not', () => {
    const size = (name: string, value: number, unit = 'mm') => ({ name, value, unit, source: 'given' }); // prettier-ignore
    const hole = { do: 'hole', name: 'Seat', plane: 'XY', at: [['=Aside * sin(Turned + 90)', 0]], from: '=Thick', to: -50, diameter: '=Hole', countersink: { diameter: '=Sink', angle: '=Seat angle' }, tilt: [{ toward: '+Y', by: '=Neck angle - 90' }] }; // prettier-ignore
    const ring = { do: 'repeat_circle', name: 'Seats', of: 'Seat', axis: 'Z', angle: '=Spread / (Seats in all - 1)', count: '=Seats in all' }; // prettier-ignore
    const sizes = [size('Aside', 9), size('Turned', 20), size('Thick', 4), size('Hole', 3), size('Sink', 6), size('Seat angle', 90), size('Neck angle', 110), size('Spread', 120), size('Seats in all', 3)]; // prettier-ignore
    const told = withUnits(DesignRecipe.parse({ sizes, steps: [hole, ring] }));
    expect(Object.fromEntries(told.sizes.map((s) => [s.name, s.unit]))).toEqual({
      Aside: 'mm', Turned: 'deg', Thick: 'mm', Hole: 'mm', Sink: 'mm', 'Seat angle': 'deg', 'Neck angle': 'deg', Spread: 'deg', 'Seats in all': 'count',
    }); // prettier-ignore
    expect(anglesIn('=Long * tan((Lean + 2) / 2) + sqr(Wide) * cos(30) - sin(Turn)')).toEqual(['Lean', 'Turn']); // prettier-ignore
  });

  it('a hole told as wide as its thread is drilled for it', () => {
    const hole = (diameter: string) =>
      ({ do: 'hole', name: 'Inserter', plane: 'XY', at: [[0, 0]], from: '=Thickness', to: 0, diameter, thread: { diameter: '=Hole', pitch: '=Hole/7' } }) as unknown as DesignStep; // prettier-ignore
    const wide = { ...plain, steps: [plain.steps[0]!, hole('= Hole')] };
    expect(codes(solveDesign(wide))).toEqual(['thread']);
    const told = solveDesign(withDrills(wide));
    expect(told.ok && told.steps[1]).toMatchObject({ diameter: 3, thread: { diameter: 3.5, pitch: 0.5 } }); // prettier-ignore
    const right = { ...plain, steps: [plain.steps[0]!, hole('=Hole - Hole/7')] };
    expect(withDrills(right)).toBe(right);
  });

  it('a number that may only reach past the part goes to the build, which can tell', () => {
    const r = solve(cut({}));
    expect(r).toMatchObject({ ok: true, reaches: [{ step: 'N', smaller: { from: -45, to: 45 } }] });
    const wedge = cut({ outline: { shape: 'points', points: [['=Length/2 + 5', 0], ['=Length/2', '=Width/2'], ['=Length/4', 0]] }, from: 0, to: '=Thickness' }); // prettier-ignore
    const [reach] = (solve(wedge) as { reaches: UnnamedReach[] }).reaches;
    // Only the number nobody named is made smaller, and not the sizes beside it.
    expect(reach!.smaller).toMatchObject({ outline: { points: [[34.5, 0], [30, 6], [15, 0]] } }); // prettier-ignore
    expect(reach!.each).toMatchObject([
      { what: '5 in “=Length/2 + 5” (outline.points[0][0])', smaller: reach!.smaller },
    ]);
    // Each by itself too, to tell which of them the part hangs on.
    const [two] = (r as { reaches: UnnamedReach[] }).reaches;
    expect(two!.each).toMatchObject([
      { what: '-50 (from)', smaller: { from: -45, to: 50 } },
      { what: '50 (to)', smaller: { from: -50, to: 45 } },
    ]);
    expect((solve() as { reaches: unknown[] }).reaches).toEqual([]);
  });

  it('but a width, a pull or a change to an open part is no reach, and needs its name', () => {
    expect(codes(solve(cut({ outline: { shape: 'circle', diameter: 4 } })))).toEqual(['unnamed_number']); // prettier-ignore
    expect(codes(solve(cut({ do: 'pull', from: 0, to: 20 })))).toEqual(['unnamed_number']);
    const open = solveDesign({ sizes: plain.sizes, steps: [cut({})] }, { onOpenPart: true });
    expect(codes(open)).toEqual(['unnamed_number', 'unnamed_number']);
  });

  it('a bend with a very short straight run doesn’t cross itself', () => {
    const outline = { shape: 'band', radius: '=Length', bulges: '-Y', width: '=Hole', length: '=Hole + Hole/40', along: '=-Hole' }; // prettier-ignore
    expect(solve(cut({ outline })).ok).toBe(true);
  });
});

describe('what was mirrored, mirrored again', () => {
  it('makes four corners alike from one', () => {
    const { sizes, steps } = SAMPLE_DESIGNS.find((s) => s.key === 'plate')!.recipe;
    const mirror = (name: string, of: string[], plane: 'XZ' | 'YZ') => ({ do: 'mirror' as const, name, of, plane }); // prettier-ignore
    const four = [mirror('Across', ['First hole'], 'YZ'), mirror('Along', ['First hole', 'Across'], 'XZ')]; // prettier-ignore
    expect(solveDesign({ sizes, steps: [...steps, ...four] })).toMatchObject({ ok: true });
    // A rounding is no body of its own, so it still can't be.
    const round = { do: 'round' as const, name: 'Edge', edges: [{ pick: 'along' as const, axis: 'Z' as const }], radius: '=Thickness/4' }; // prettier-ignore
    const refused = solveDesign({
      sizes,
      steps: [...steps, round, mirror('Other', ['Edge'], 'YZ')],
    });
    expect(JSON.stringify(refused)).toContain('cannot_repeat');
  });
});

describe('withPlaces', () => {
  const mm = (name: string, value: number | null) =>
    ({ name, value, unit: 'mm', source: 'given', from: '', confirmed: false }) as const;
  const block = (offset: number) => ({
    sizes: [mm('Length', 20), mm('Hole', 3), mm('Hole place', offset), mm('Unknown', null)],
    steps: DesignRecipe.shape.steps.parse([
      {
        do: 'pull',
        name: 'Body',
        plane: 'XY',
        outline: { shape: 'rectangle', length: '=Length', width: '=Length' },
        from: 0,
        to: '=Length',
      },
      {
        do: 'hole',
        name: 'Hole',
        plane: 'XY',
        at: [['=Hole place', '=Length/4 - Hole place*2']],
        from: '=Length',
        to: 0,
        diameter: '=Hole',
      },
    ]),
  });
  const at = (recipe: ReturnType<typeof block>) => {
    const r = solveDesign({ ...recipe, sizes: recipe.sizes.filter((s) => s.value !== null) });
    return r.ok ? r.steps.flatMap((s) => (s.do === 'hole' ? s.at : [])) : r.problems;
  };

  it('tells a place below the middle as a size and a minus, and the hole stays where it was meant', () => {
    expect(JSON.stringify(at(block(-1.5)))).toContain('size_range');
    const told = withPlaces(block(-1.5));
    expect(told.sizes.find((s) => s.name === 'Hole place')?.value).toBe(1.5);
    expect(at(told)).toEqual([[-1.5, 8]]);
    const middle = withPlaces(block(0));
    expect(middle.sizes.map((s) => s.name)).not.toContain('Hole place');
    expect(at(middle)).toEqual([[0, 5]]);
  });

  it('leaves everything else exactly as it was', () => {
    const plain = block(2);
    expect(withPlaces(plain)).toBe(plain);
  });
});

describe('what a person must confirm', () => {
  it('is a size read off a view or proposed, until they do', () => {
    const size = (source: DesignSize['source'], confirmed = false, v: number | null = 1) =>
      needsConfirming({ name: 'A', value: v, unit: 'mm', source, from: 'x', confirmed });
    expect(size('read_off')).toBe(true);
    expect(size('proposed')).toBe(true);
    expect(size('proposed', true)).toBe(false);
    expect(size('stated')).toBe(false);
    expect(size('proposed', false, null)).toBe(false);
  });
});

describe('untrueSources', () => {
  const size = (name: string, v: number, source: DesignSize['source']): DesignSize => ({
    name,
    value: v,
    unit: 'mm',
    source,
    from: 'x',
    confirmed: false,
  });
  const ground = { said: 'A plate 72,5 long with six holes', read: 'Width: 11 mm', known: [] };
  const untrue = (s: DesignSize, more: object = {}) => untrueSources([s], { ...ground, ...more });

  it('lets a number pass that the person wrote, in digits or in words', () => {
    expect(untrue(size('Length', 72.5, 'given'))).toEqual([]);
    expect(untrue(size('Holes', 6, 'given'))).toEqual([]);
    expect(untrue(size('Holes', 7, 'given'))).toHaveLength(1);
    expect(untrue(size('Length', 72, 'measured'))).toHaveLength(1);
  });

  it('lets a stated number pass only when a document here holds it', () => {
    expect(untrue(size('Width', 11, 'stated'))).toEqual([]);
    expect(untrue(size('Thickness', 3.3, 'stated'))).toHaveLength(1);
    // Honest about being a guess: nothing to check, and the designer confirms it.
    expect(untrue(size('Thickness', 3.3, 'read_off'))).toEqual([]);
    expect(untrue(size('Thickness', 3.3, 'proposed'))).toEqual([]);
  });

  it('asks nothing new of a size that was kept before, unless its source changed', () => {
    const known = [size('Thickness', 3, 'given')];
    expect(untrue(size('Thickness', 3, 'given'), { known })).toEqual([]);
    expect(untrue(size('Thickness', 3, 'stated'), { known })).toHaveLength(1);
  });
});

describe('the name of a taper (R22)', () => {
  const size = (value: number, source: DesignSize['source']): DesignSize => ({
    name: 'Mouth',
    value,
    unit: 'mm',
    source,
    from: '',
    confirmed: false,
  });
  const untrue = (said: string, s: DesignSize, read = '') =>
    untrueSources([s], { said, read, known: [] });

  it('is no size of the part, however it is written, whatever the source is called', () => {
    for (const said of [
      'Head 28 with a 12/14 taper bore',
      'taper 12/14, 14 mm deep is too much, make 15',
      'a cone of 12 / 14',
      'Euro 12/14 taper',
    ]) {
      expect(untrue(said, size(12, 'given')).join(), said).toContain('is the name of a taper');
      expect(untrue(said, size(12, 'stated')).join(), said).toContain('“proposed”');
      expect(untrue(said, size(12, 'proposed')), said).toEqual([]);
    }
    expect(untrue('see the guide', size(12, 'stated'), 'A 12/14 taper.')).toHaveLength(1);
  });

  it('takes nothing from a number they wrote as a size too, nor from two sizes with a stroke', () => {
    expect(untrue('12/14 taper bore, 14 deep', size(14, 'given'))).toEqual([]);
    expect(untrue('a pin 12/14 long, which is better?', size(12, 'given'))).toEqual([]);
    expect(untrue('12/14 taper bore', size(28, 'given')).join()).toContain('never wrote 28');
  });
});

describe('justMissed (R21)', () => {
  const size = (name: string, value: number, source: DesignSize['source'] = 'given') =>
    ({ name, value, unit: 'mm', source, from: '', confirmed: false }) as DesignSize;
  const measured = (x: number, y = 48, z = 6) => ({ sizeMm: { x, y, z } });
  const tray = [size('Length', 72), size('Width', 48), size('Thickness', 6)];

  it('tells a size the part has nearly from end to end, too long or too short', () => {
    expect(justMissed(tray, measured(72.714))).toEqual([
      { name: 'Length', value: 72, axis: 'x', is: 72.714 },
    ]);
    expect(justMissed(tray, measured(71.2, 48, 5.86))).toEqual([
      { name: 'Length', value: 72, axis: 'x', is: 71.2 },
      { name: 'Thickness', value: 6, axis: 'z', is: 5.86 },
    ]);
  });

  it('says nothing of a part that is right, of a hair, or of another length altogether', () => {
    expect(justMissed(tray, measured(72))).toEqual([]);
    expect(justMissed(tray, measured(72.004))).toEqual([]);
    // Teeth cut into a round body take a hair off it.
    expect(justMissed([size('Diameter', 30)], measured(115, 29.96, 29.96))).toEqual([]);
    // A plate 72 long with a hook that reaches 19 past it.
    expect(justMissed(tray, measured(91))).toEqual([]);
    // Another size says just that: the head of a screw comes on top of its length.
    expect(justMissed([...tray, size('Overall', 72.714, 'worked_out')], measured(72.714))).toEqual(
      [],
    );
    // The part is 72 long, and 70.5 across for a reason of its own.
    expect(justMissed(tray, measured(72, 70.5))).toEqual([]);
  });

  it('never takes how wide a hole is for how high the part is', () => {
    // A curved plate, 3.9 high in all, with holes of 4.
    const plate = [...tray, size('Hole', 4)];
    const hole = { do: 'hole', name: 'Holes', names: { diameter: 'Hole' } } as unknown as SolidStep;
    expect(justMissed(plate, measured(71.5, 48, 3.9), [hole])).toEqual([
      { name: 'Length', value: 72, axis: 'x', is: 71.5 },
    ]);
  });

  it('holds the part to sizes from outside only, until a designer confirms the others', () => {
    const own = size('Length', 72, 'proposed');
    expect(justMissed([own], measured(72.7))).toEqual([]);
    expect(justMissed([{ ...own, confirmed: true }], measured(72.7))).toHaveLength(1);
    expect(justMissed([{ ...own, source: 'given', value: null }], measured(72.7))).toEqual([]);
  });
});

describe('roundedPlaces (R20)', () => {
  const rounding = (name: string, pick: object) =>
    ({ do: 'round', name, radius: 2, edges: [pick], names: {} }) as unknown as SolidStep;
  const at = (n: number): [number, number, number][] =>
    Array.from({ length: n }, (_, i) => [0, 10 * i + 5, 0]);

  it('tells where edges picked by their width are, each place once', () => {
    const steps = [rounding('Blend', { pick: 'circles', diameter: 14 })];
    const [near, far] = at(2);
    expect(roundedPlaces(steps, [{ step: 'Blend', at: [near!, far!, near!] }])).toEqual([
      { step: 'Blend', at: [near, far] },
    ]);
  });

  it('leaves out edges that were named by their face, and a whole pattern of them', () => {
    const face = rounding('Top', { pick: 'face', face: '+Z', which: 'outside' });
    expect(roundedPlaces([face], [{ step: 'Top', at: at(1) }])).toEqual([]);
    const holes = rounding('Mouths', { pick: 'circles', diameter: 4 });
    expect(roundedPlaces([holes], [{ step: 'Mouths', at: at(12) }])).toEqual([]);
  });
});

describe('stepsInWords', () => {
  it('says each step with its real numbers', () => {
    expect(stepsInWords(solved('sunk-plate'))).toEqual([
      'Pull a 50 × 14 rectangle with 5 corners into 4 mm of material',
      'A hole of 4, 4 mm deep, countersunk to 7 at 90° at X 17, Y 0',
      'Mirror “End hole” to the other side',
      'Cut a 12 × 4 slot, 4 mm deep',
      'Round the outside edge of the back face by 0.5',
    ]);
  });
});

describe('viewFrom', () => {
  it('stands towards the faces in view, most of all the first', () => {
    expect(viewFrom({ faces: ['-Y'], up: '+Z' })).toEqual({ from: [0, -1, 0], up: [0, 0, 1] });
    const corner = viewFrom({ faces: ['-Y', '-X', '+Z'], up: '+Z' })!.from;
    expect(corner.map(Math.sign)).toEqual([-1, -1, 1]);
    expect(Math.abs(corner[1])).toBeGreaterThan(Math.abs(corner[0]));
    expect(Math.abs(corner[0])).toBeGreaterThan(Math.abs(corner[2]));
    // A plate seen from above, over its near edge.
    expect(viewFrom({ faces: ['+Z', '-Y'], up: '+Y' })).toEqual({
      from: [0, -0.6, 1],
      up: [0, 1, 0],
    });
  });

  it('is no side when a face and its opposite are in view, or when up is towards the viewer', () => {
    expect(viewFrom({ faces: ['-Y', '+Y'], up: '+Z' })).toBeNull();
    expect(viewFrom({ faces: ['+Z'], up: '-Z' })).toBeNull();
    expect(viewFrom({ faces: ['+Z', '-Y'], up: '+Z' })).not.toBeNull();
  });
});

describe('titleWithoutSizes', () => {
  it('keeps what the part is, and drops the sizes that may have changed', () => {
    const title = (t: string) => titleWithoutSizes(t, 'Test part 1');
    expect(title('Drill guide block 60 × 20 × 12, three seated holes')).toBe('Drill guide block');
    expect(title('Six-hole plate, 2.8 mm thick')).toBe('Six-hole plate');
    expect(title('A plain plate')).toBe('A plain plate');
    expect(title('60 mm plate')).toBe('Test part 1');
    expect(title('Test part 1')).toBe('Test part 1');
  });

  it('leaves no word behind that led on to a size, and nothing of the name of a thread', () => {
    const titles = {
      'Plate with eight M4': 'Plate',
      'Plate with eight M4 holes': 'Plate',
      'Block with an M4 hole': 'Block',
      'Threaded stud M6 × 30': 'Threaded stud',
      'Pin with an M6 × 1 thread, 20 long': 'Pin',
      'Rod M3': 'Rod',
      'Stud 1/4-20 × 25': 'Stud',
      'Locking plate, six M3.5 holes': 'Locking plate',
      'Drill guide for 2.5 mm drills': 'Drill guide',
      // What the last words were about came after the size, and is gone.
      'Block with a blind M4 hole': 'Block',
      'Plate for the ulna with eight tapped M4 holes, 3 mm thick': 'Plate for the ulna',
      // Here it is there.
      'Plate for the distal radius 2.4 mm': 'Plate for the distal radius',
      'Screw with a hexagonal socket 3.5': 'Screw with a hexagonal socket',
      'Bone plate with eight holes, 85 × 11': 'Bone plate with eight holes',
      'A plain plate 60 × 12': 'A plain plate',
      // Nothing in these can be wrong now, or nothing is left.
      'Base with two threaded posts': 'Base with two threaded posts',
      'Plate, version two': 'Plate, version two',
      'ISO 5835 screw': 'Mine',
      'The M4 stud': 'Mine',
      'An M4 stud': 'Mine',
    };
    for (const [title, left] of Object.entries(titles))
      expect(titleWithoutSizes(title, 'Mine'), title).toBe(left);
  });
});

describe('buildDifferences', () => {
  const facts = (x: number, volumeMm3: number) => ({ sizeMm: { x, y: 12, z: 3 }, volumeMm3 });
  it('is empty when the two builds agree within the margin', () => {
    expect(buildDifferences(facts(60, 2044.55), facts(60.005, 2045))).toEqual([]);
  });
  it('says which size or volume differs', () => {
    expect(buildDifferences(facts(60, 2044.55), facts(61, 2100))).toEqual([
      'Along X it is 61 mm in SolidWorks, and 60 mm in COAL.',
      'Its volume is 2100 mm³ in SolidWorks, and 2044.55 mm³ in COAL.',
    ]);
  });
});
