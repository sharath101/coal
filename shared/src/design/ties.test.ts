import { describe, expect, it } from 'vitest';
import { solveDesign } from './check';
import { circleOf } from './outline';
import { SAMPLE_DESIGNS } from './samples';
import { furthest, HAIR, settle, valueOf } from './settle';
import { DesignRecipe, type DesignSize, type DesignStep, type SolidStep } from './steps';
import { tiesOf, tieDown, worthOf } from './ties';

/** Made-up outlines of every kind, each with the sizes a designer would give. */
const size = (name: string, value: number, unit = 'mm') => ({ name, value, unit, source: 'given' });
const SIZES = [
  size('Length', 29),
  size('Width', 10),
  size('Height', 7),
  size('Nose length', 8),
  size('Nose tip width', 4),
  size('Corner', 1.5),
  size('Bend radius', 22),
  size('Wall', 2),
  size('Window length', 9),
  size('Window shift', 7),
  size('Crown', 4),
  size('Hole', 3.5),
  size('Hole spacing', 12),
  size('Holes', 4, 'count'),
  size('Lean', 25, 'deg'),
  size('Turn', 9, 'deg'),
];
const tilted = (...tilt: [string, string][]) => ({ tilt: tilt.map(([toward, by]) => ({ toward, by })) }); // prettier-ignore
const nose = [
  ['=-Length/2', '=-Width/2'],
  ['=Length/2 - Nose length', '=-Width/2'],
  ['=Length/2', '=-Nose tip width/2'],
  ['=Length/2', '=Nose tip width/2'],
  ['=Length/2 - Nose length', '=Width/2'],
  ['=-Length/2', '=Width/2'],
];
const depth = { from: '=-Height/2', to: '=Height/2' };
const body = (outline: object, plane = 'XY') => ({ do: 'pull', name: 'Body', plane, outline, ...depth }); // prettier-ignore
const bend = { shape: 'band', radius: '=Bend radius', bulges: '+Y' };
const turned = (points: unknown[], axis = 'X') => ({ do: 'spin', name: 'Turned', plane: 'XY', axis, points }); // prettier-ignore
const OUTLINES: Record<string, unknown> = {
  'a rectangle': body({ shape: 'rectangle', length: '=Length', width: '=Width' }),
  'a rectangle to one side': body({ shape: 'rectangle', at: ['=Length/2 + Wall', '=-Width'], length: '=Length', width: '=Width' }), // prettier-ignore
  'a rectangle with round corners': body({ shape: 'rectangle', length: '=Length', width: '=Width', corner: '=Corner' }), // prettier-ignore
  'a slot': body({ shape: 'slot', length: '=Length', width: '=Width', along: 'X' }),
  'a slot the other way': body({ shape: 'slot', at: ['=Wall', 0], length: '=Length', width: '=Width', along: 'Z' }, 'XZ'), // prettier-ignore
  'a circle off the middle': body({ shape: 'circle', at: ['=Wall', '=-Crown'], diameter: '=Width' }), // prettier-ignore
  'a body with a tapered nose': body({ shape: 'points', points: nose }),
  'a tapered nose with every corner round': body({ shape: 'curve', places: nose.map((at) => ({ at, round: '=Corner' })) }), // prettier-ignore
  'a side that bulges': body({ shape: 'curve', places: [{ at: ['=-Length/2', 0] }, { through: [0, '=Crown'] }, { at: ['=Length/2', 0] }, { at: ['=Length/2', '=-Width'] }, { at: ['=-Length/2', '=-Width'], round: '=Corner' }] }), // prettier-ignore
  'a bent bar': body({ ...bend, width: '=Width', length: '=Length' }),
  'a bent bar with square ends': body({ ...bend, width: '=Width', length: '=Length', ends: 'flat' }), // prettier-ignore
  'a window beside the middle of a bend': body({ ...bend, width: '=Width - 2*Wall', length: '=Window length', along: '=Window shift' }), // prettier-ignore
  'a square one on the other side': body({ ...bend, bulges: '-Y', width: '=Width - 2*Wall', length: '=Window length', along: '=-Window shift', ends: 'flat' }), // prettier-ignore
  'a bent bar lying on XZ, bulging back': body({ ...bend, bulges: '-Z', at: [0, '=Wall'], width: '=Width', length: '=Length' }, 'XZ'), // prettier-ignore
  'a row of holes told by places': {
    do: 'hole',
    name: 'Holes',
    plane: 'XY',
    at: [-3, -1, 1, 3].map((n) => [`=${n}*Hole spacing/2`, 0]),
    from: '=Height/2',
    to: '=-Height/2',
    diameter: '=Hole',
    countersink: { diameter: '=Hole*2', angle: 90 },
  },
  // Each of them on a plane of its own, about the place where it opens.
  'two holes at an angle, with room for a head': {
    do: 'hole',
    name: 'Holes',
    plane: 'XY',
    at: [
      ['=Hole spacing', '=Crown'],
      ['=-Hole spacing', 0],
    ],
    from: '=Height/2',
    to: '=-Length',
    diameter: '=Hole',
    countersink: { diameter: '=Hole*2', angle: 90 },
    ...tilted(['-X', '=Lean'], ['+Y', '=Turn']),
  },
  'a pocket at an angle, beside the middle': {
    do: 'cut',
    name: 'Pocket',
    plane: 'XZ',
    outline: {
      shape: 'rectangle',
      at: ['=Wall', '=-Crown'],
      length: '=Nose length',
      width: '=Crown',
      corner: '=Corner/2',
    },
    from: '=Width',
    to: 0,
    ...tilted(['+Z', '=Lean']),
  },
  'a post that leans, from below its plate': {
    do: 'pull',
    name: 'Post',
    plane: 'YZ',
    outline: { shape: 'circle', at: ['=Crown', 0], diameter: '=Nose tip width' },
    from: '=-Wall',
    to: '=Length',
    hinge: 0,
    ...tilted(['-Y', '=Lean']),
  },
  'a turned knob': {
    do: 'spin',
    name: 'Knob',
    plane: 'XY',
    axis: 'Y',
    points: [
      [0, 0],
      ['=Width', 0],
      ['=Width', '=Height'],
      ['=Nose tip width', '=Height + Wall'],
      [0, '=Height + Wall'],
    ],
  },
  // A ball is held by its own size and the axis; where it meets its shaft follows from that.
  'a shaft with a ball head': turned([
    [0, 0],
    { through: ['=Width/2', '=Width/2'] },
    ['=Width/2 + sqr(Width*Width - Height*Height)/2', '=Height/2'],
    ['=Length', '=Height/2'],
    ['=Length', 0],
  ]),
  'a ball cut flat at its top, upright': turned(
    [
      [0, '=Wall'],
      ['=Crown', '=Wall'],
      { through: ['=Bend radius/2 - Wall', '=Length/2'] },
      ['=Height/2', '=Length'],
      [0, '=Length'],
    ],
    'Y',
  ),
  'a pin with a round nose': turned([
    [0, 0],
    [0, '=Width/2'],
    { at: ['=Length', '=Width/2'], round: '=Width/2' },
    ['=Length', 0],
  ]),
  'a handle that bulges, with a hollow and rounded ends': turned([
    [0, 0],
    { at: [0, '=Width'], round: '=Corner' },
    ['=Nose length', '=Width'],
    { through: ['=Nose length + Window length/2', '=Width - Wall'] },
    ['=Nose length + Window length', '=Width'],
    { through: ['=Nose length + Window length + Width/2', '=Width + Corner'] },
    ['=Nose length + Window length + Width', '=Width'],
    ['=Nose length + Window length + Width', 0],
  ]),
  // The last side runs on smoothly into the first: neither has the axis beside it.
  'a ring that is round all over': turned([
    ['=Length - Wall', '=Bend radius'],
    { through: ['=Length', '=Bend radius - Wall'] },
    ['=Length + Wall', '=Bend radius'],
    { through: ['=Length', '=Bend radius + Wall'] },
  ]),
  'a groove with a round bottom, round a shaft along Z': {
    do: 'groove',
    name: 'Neck',
    plane: 'YZ',
    axis: 'Z',
    points: [
      ['=Width', '=Height - Wall'],
      { through: ['=Width - Corner', '=Height'] },
      ['=Width', '=Height + Wall'],
      ['=Width + Wall', '=Height + Wall'],
      ['=Width + Wall', '=Height - Wall'],
    ],
  },
  'a groove round a shaft': {
    do: 'groove',
    name: 'Neck',
    plane: 'YZ',
    axis: 'Z',
    points: [
      ['=Width - Wall', '=Height'],
      ['=Width', '=Height - Wall'],
      ['=Width', '=Height + Wall'],
    ],
  },
};
/** Its corners meet in the middle of its short sides, but for as long as the sizes are as they are: no formula holds that. */
const PILL = body({ shape: 'rectangle', length: '=Length', width: '=Width', corner: '=Hole + Corner' }); // prettier-ignore

const recipe = (step: unknown) => DesignRecipe.parse({ sizes: SIZES, steps: [step] });
const all: [string, DesignStep, DesignSize[]][] = [
  ...Object.entries(OUTLINES).map(([name, step]): [string, DesignStep, DesignSize[]] => {
    const r = recipe(step);
    return [name, r.steps[0]!, r.sizes];
  }),
  ...SAMPLE_DESIGNS.flatMap((s) =>
    s.recipe.steps
      .filter((step) => ['pull', 'cut', 'spin', 'groove', 'hole'].includes(step.do))
      .map((step): [string, DesignStep, DesignSize[]] => [
        `${s.name}: ${step.name}`,
        step,
        s.recipe.sizes,
      ]),
  ),
];

const changed = (sizes: DesignSize[], by: (s: DesignSize, i: number) => number) =>
  sizes.map((s, i) => ({ ...s, value: s.value! * by(s, i) }));
/** Every sketch of a step: those that its plane is turned about, where it is tilted, and what is drawn on that. */
const sketchesOf = ({ sketch, top, stands }: ReturnType<typeof tiesOf>) =>
  [...(stands ? [...stands.starts, stands.again] : []), sketch, top].filter((s) => !!s);
describe('a sketch that is tied down', () => {
  it.each(all)('%s: stays exactly where it was drawn', (_name, step, sizes) => {
    for (const s of sketchesOf(tiesOf(step, sizes))) {
      expect(furthest(settle(s, (t) => t.value), s)).toBeLessThan(HAIR); // prettier-ignore
    }
  });

  it.each(all)('%s: moves as one when any size changes', (_name, step, sizes) => {
    // Every size of it in turn, and then all of them at once, each its own way.
    const ways = [
      ...sizes.map((_, k) => (_s: DesignSize, i: number) => (i === k ? 1.06 : 1)),
      (_s: DesignSize, i: number) => 1 + 0.03 * Math.sin(3 * i + 1),
    ];
    for (const by of ways) {
      const after = changed(sizes, by);
      const [was, is] = [tiesOf(step, sizes), tiesOf(step, after)].map(sketchesOf);
      was!.forEach((sketch, i) => {
        // Only the line that a plane is turned about has a number that no size gives: how long it is.
        const settled = settle(sketch, (t) => (t as { equation?: string }).equation ? valueOf((t as { equation: string }).equation, after) : t.value); // prettier-ignore
        expect(furthest(settled, is![i]!)).toBeLessThan(HAIR);
      });
    }
  });

  it('is held by the designer’s own sizes, by name, and few dimensions', () => {
    const [, step, sizes] = all.find(([name]) => name === 'a body with a tapered nose')!;
    const { ties } = tiesOf(step, sizes).sketch!;
    const named = ties.flatMap((t) => ('name' in t && t.name ? [t.name] : []));
    expect(named.sort()).toEqual(['Length', 'Nose length', 'Nose tip width', 'Width']);
    // Three more hold it in the middle; the rest are relations.
    expect(ties.filter((t) => 'value' in t)).toHaveLength(7);
    expect(ties.filter((t) => t.tie === 'level')).toHaveLength(4);
  });

  it('knows a bend by its radius, and rounds that run on smoothly', () => {
    const [, step, sizes] = all.find(([name]) => name === 'a bent bar')!;
    const { ties } = tiesOf(step, sizes).sketch!;
    expect(ties).toContainEqual(expect.objectContaining({ tie: 'distance', name: 'Bend radius' }));
    expect(ties.filter((t) => t.tie === 'tangent')).toHaveLength(4);
    expect(ties.filter((t) => t.tie === 'concentric')).toHaveLength(1);
    expect(ties.every((t) => !('value' in t) || !!t.equation)).toBe(true);
  });

  it('is still tied down where no formula tells the place, by plain numbers', () => {
    const { sizes, steps } = recipe(PILL);
    const { sketch } = tiesOf(steps[0]!, sizes);
    expect(furthest(settle(sketch!, (t) => t.value), sketch!)).toBeLessThan(HAIR); // prettier-ignore
    expect(sketch!.ties.some((t) => 'value' in t && !t.equation)).toBe(true);
  });
});

describe('a small outline that lies anywhere on the part', () => {
  const sizes = DesignRecipe.parse({ sizes: [size('Place', 2), size('Wide', 4), size('High', 9), size('Up', 1)], steps: [body({ shape: 'circle', diameter: '=Wide' })] }).sizes; // prettier-ignore
  /** A rectangle. Its left side is at the very middle of the part today, and its lower side is a millimetre above that. */
  const drawn = (of: DesignSize[]) => {
    const across = ['Place - Wide/2', 'Place + Wide/2'];
    const over = ['Up', 'Up + High/3'];
    const told = [...across, ...over, 'Wide', 'High/3'];
    const corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([i, j]) => [`=${across[i!]}`, `=${over[j!]}`] as const); // prettier-ignore
    return tieDown(
      (value) => {
        const places = corners.map(([a, b]): [number, number] => [value(a), value(b)]);
        return { pieces: places.map((p, i) => ({ line: [p, places[(i + 1) % 4]!] })), guides: [], centre: false }; // prettier-ignore
      },
      of,
      told,
      { isWhole: true },
    );
  };

  it('is measured from the middle of the part at one place each way, and so goes along when it is there today', () => {
    const was = drawn(sizes);
    const distances = was.ties.flatMap((t) => (t.tie === 'distance' ? [t] : []));
    expect(distances.map((t) => [t.points[1] === null, t.equation])).toEqual([
      [true, '"Place" + "Wide" / 2'],
      [false, '"Wide"'],
      [true, '"Up" + "High" / 3'],
      [false, '"High" / 3'],
    ]);
    // One way and the other, and further than its own width.
    for (const by of [0.5, 0.9, 1.1, 4]) {
      const after = sizes.map((s) => (s.name === 'Place' ? { ...s, value: s.value! * by } : s));
      const settled = settle(was, (t) => valueOf((t as { equation: string }).equation, after));
      expect(furthest(settled, drawn(after))).toBeLessThan(HAIR);
    }
  });
});

describe('what drives the numbers of a feature', () => {
  const links = (step: unknown) => {
    const r = recipe(step);
    return tiesOf(r.steps[0]!, r.sizes).links;
  };

  it('is the size itself where it is one, and its formula where it is not', () => {
    expect(links(OUTLINES['a rectangle'])).toEqual({
      depth: { name: 'Height', equation: '"Height"' },
      level: { equation: '"Height" / 2' },
    });
    expect(
      links({ do: 'round', name: 'R', edges: [{ pick: 'along', axis: 'Z' }], radius: '=Corner/2' }),
    ).toEqual({ radius: { equation: '"Corner" / 2' } });
  });

  it('counts and spaces a row by the designer’s own numbers', () => {
    expect(links({ do: 'repeat_row', name: 'Row', of: 'First', axis: 'X', spacing: '=-Hole spacing', count: '=Holes' })).toEqual({ spacing: { name: 'Hole spacing', equation: '"Hole spacing"' }, count: { name: 'Holes', equation: '"Holes"' } }); // prettier-ignore
  });

  // To see which formula gives a number each size is changed a little. By shares that grew evenly with its place in the list, twice
  // as much for the tenth as for the fifth, what is between two such sizes never changed when one was twice the other.
  it('is none that two of the sizes only happen to come to, whatever their places in the list are', () => {
    const linksWith = (values: Record<string, number>, step: unknown) => {
      const sizes = Object.entries(values).map(([name, value]) => size(name, value));
      const r = DesignRecipe.parse({ sizes, steps: [step] });
      return tiesOf(r.steps[0]!, r.sizes).links;
    };
    // A plate 90 long and 45 wide: made longer, its countersinks would have opened further.
    const plate = { Thick: 6, Hole: 4.4, Sink: 8.4, Apart: 14, Length: 90, Corner: 3, Edge: 10, Deep: 2, Slot: 12, Width: 45 }; // prettier-ignore
    const sunk = holeIn({ at: [[0, 0]], countersink: { diameter: '=Sink', angle: 90 } });
    expect(linksWith(plate, sunk)).toEqual({ depth: expect.anything(), level: expect.anything(), topDepth: expect.anything() }); // prettier-ignore
    // And a pin as high as two of the sizes together went by a third that is as large today.
    const pinSizes = { ...plate, Length: 34, Width: 13, Up: 7, Down: 11, Body: 21 };
    const pin = { do: 'pull', name: 'Pin', plane: 'XY', outline: { shape: 'circle', diameter: '=Hole' }, from: 0, to: '=Width + Body' }; // prettier-ignore
    expect(linksWith(pinSizes, pin)).toEqual({ depth: { equation: '"Width" + "Body"' } });
  });

  it('turns every sketch of a circle’s centre to a number a machine can hold', () => {
    const arc = circleOf([[1, 0], [0, 1], [-1, 0]]); // prettier-ignore
    expect(arc.middle.map((v) => Math.abs(v))).toEqual([0, 0]);
    expect(arc.radius).toBeCloseTo(1, 9);
  });
});

/**
 * The numbers that COAL in SolidWorks makes a feature with, by the name of what drives each (`NumbersOf` in
 * SolidWorksCad.cs, `Shapes.cs`). The middle of a bend stands on two planes: `radius` drives one that is so far out.
 */
function numbersOf(s: SolidStep): [link: string, value: number][] {
  /** How deep it goes, and where its plane is: of one that is tilted also how far that is turned, and how far it goes back. */
  const reach = (r: Extract<SolidStep, { do: 'pull' | 'cut' | 'hole' }>): [string, number][] => {
    if (!r.tilt) return [['depth', Math.abs(r.to - r.from)], ['level', Math.abs(r.from)]]; // prettier-ignore
    const { on, back, level, ways } = r.tilt;
    const turns = ways.map(({ turn }, i): [string, number] => [i ? 'tiltAgain' : 'tilt', turn]);
    return [['depth', on], ['back', back], ['level', Math.abs(level)], ...turns]; // prettier-ignore
  };
  switch (s.do) {
    case 'pull':
    case 'cut':
      return reach(s);
    case 'hole': {
      const [sink, bore] = [s.countersink, s.counterbore];
      const half = (sink?.angle ?? 0) / 2;
      return [
        ...reach(s),
        ...(sink ? [['topDepth', (sink.diameter - s.diameter) / 2 / Math.tan((half * Math.PI) / 180)], ['topAngle', half]] as [string, number][] : []), // prettier-ignore
        ...(bore ? [['topDepth', bore.depth] as [string, number]] : []),
      ];
    }
    case 'repeat_row':
      return [['spacing', Math.abs(s.spacing)], ['count', s.count]]; // prettier-ignore
    case 'repeat_circle':
      return [['count', s.count], ['angle', s.angle]]; // prettier-ignore
    case 'repeat_curve': {
      const radius = (s.spacing / s.turn) * (180 / Math.PI);
      const middle = s.centre.map((v): [string, number] => [Math.abs(Math.abs(v) - radius) < 1e-4 ? 'radius' : 'none', Math.abs(v)]); // prettier-ignore
      return [['count', s.count], ['turn', s.turn], ...middle]; // prettier-ignore
    }
    case 'round':
      return [['radius', s.radius]];
    case 'bevel':
      return [['size', s.size]];
    default:
      return [];
  }
}

const PLATE = [size('Long', 40), size('Wide', 24), size('Thick', 5), size('Hole', 4), size('Sink', 9), size('Cone', 82, 'deg'), size('Aside', 11), size('Up', 6), size('Holes', 4, 'count'), size('Row', 3, 'count'), size('Spread', 150, 'deg'), size('Whole', 360, 'deg'), size('Apart', 7), size('Bend', 50), size('Back', 5), size('Front', 3), size('Deep', 2), size('Beside', 5.002)]; // prettier-ignore
/** What the steps are tilted by, where one is. */
const ANGLES = [size('Lean', 25, 'deg'), size('Turn', 9, 'deg'), size('Level', 0, 'deg')];
const plate = body({ shape: 'rectangle', length: '=Long', width: '=Wide' });
const holeIn = (more: object) => ({ do: 'hole', name: 'Hole', plane: 'XY', at: [['=Aside', 0]], from: '=Thick', to: 0, diameter: '=Hole', ...more }); // prettier-ignore
const round = (more: object) => ({ do: 'repeat_circle', name: 'Ring', of: 'Hole', axis: 'Z', count: '=Holes', ...more }); // prettier-ignore
const bent = (at: unknown[]) => ({ do: 'repeat_curve', name: 'Row', of: 'Hole', plane: 'XY', at, radius: '=Bend', bulges: '+Y', spacing: '=Apart', count: '=Row' }); // prettier-ignore
const pin = (at: unknown[], from: string) => ({ do: 'pull', name: 'Pin', plane: 'XY', outline: { shape: 'circle', at, diameter: '=Hole' }, from, to: '=Long' }); // prettier-ignore
const windowIn = (outline: object, more: object = {}) => ({ do: 'cut', name: 'Window', plane: 'XY', outline, from: 50, to: -50, ...more }); // prettier-ignore
/** The last step of each is looked at. `loose`: the sizes that something of it doesn't follow. */
const LED: Record<string, { steps: unknown[]; loose?: string[] }> = {
  'a countersink': { steps: [holeIn({ countersink: { diameter: '=Sink', angle: '=Cone' } })] },
  'a countersink whose angle is a plain number': { steps: [holeIn({ countersink: { diameter: '=Hole + 2*Deep', angle: 90 } })] }, // prettier-ignore
  'a counterbore': { steps: [holeIn({ counterbore: { diameter: '=Sink', depth: '=Deep' } })] },
  'holes over a part of a circle': { steps: [holeIn({}), round({ angle: '=Spread' })] },
  // SolidWorks has no angle for a whole circle.
  'holes round a whole circle, by a size': { steps: [holeIn({}), round({ angle: '=Whole' })], loose: ['Whole'] }, // prettier-ignore
  'holes along a bend': { steps: [holeIn({ at: [[0, 0]] }), bent([0, 0])] },
  'holes along a bend that stands aside': { steps: [holeIn({}), bent(['=Aside', 0])], loose: ['Aside'] }, // prettier-ignore
  'holes along a bend that stands further up': { steps: [holeIn({ at: [[0, '=Up']] }), bent([0, '=Up'])], loose: ['Up', 'Bend'] }, // prettier-ignore
  'a hole from outside to a size': { steps: [holeIn({ from: 30, to: '=-Wide/2' })] },
  // Three sizes and more in one place: no two formulas of the step give it.
  'a window between two walls': { steps: [windowIn({ shape: 'rectangle', at: ['=Back/2 - Front/2', 0], length: '=Long - Back - Front', width: '=Wide - 2*Front' })] }, // prettier-ignore
  'one with round ends': { steps: [windowIn({ shape: 'slot', at: ['=Back/2 - Front/2', '=Up'], length: '=Long - Back - Front', width: '=Up', along: 'X' })] }, // prettier-ignore
  'one that lies across': { steps: [windowIn({ shape: 'slot', at: ['=-(Long/2)', '=Up/3'], length: '=Wide - Back', width: '=0.5*Up', along: 'Y' })] }, // prettier-ignore
  // Both are 5 today: SolidWorks has no plane there, and no distance.
  'a pull that begins at the middle today': { steps: [pin(['=Aside', '=Up'], '=Back - Thick')], loose: ['Back', 'Thick'] }, // prettier-ignore
  'a pull that stands over the middle today': { steps: [pin(['=Back - Thick', '=Up'], '=Deep')], loose: ['Back', 'Thick'] }, // prettier-ignore
  // 0.002 over it: with hardly any change of either it would be on the other side, and no formula says how far from it both are.
  'a pull that begins a hair beside the middle': { steps: [pin(['=Aside', '=Up'], '=Beside - Thick')], loose: ['Beside', 'Thick'] }, // prettier-ignore
  'a hole at an angle': { steps: [holeIn({ at: [['=Aside', '=Up']], to: '=-Long', ...tilted(['+Y', '=Lean']) })] }, // prettier-ignore
  'holes at two angles, with room for a head': { steps: [holeIn({ at: [['=Aside', '=Up'], [0, 0]], to: '=-Long', countersink: { diameter: '=Sink', angle: '=Cone' }, ...tilted(['-X', '=Lean'], ['+Y', '=Turn']) })] }, // prettier-ignore
  'a hole through the middle of a bar, at an angle': { steps: [holeIn({ from: 50, to: -50, hinge: 0, ...tilted(['+X', '=Spread - Cone - Lean']) })] }, // prettier-ignore
  'a pocket at two angles': { steps: [windowIn({ shape: 'rectangle', at: ['=Aside', '=-Up'], length: '=Sink', width: '=Hole' }, { from: '=Thick', to: '=-Deep', ...tilted(['+Y', '=Turn'], ['+X', '=Lean']) })] }, // prettier-ignore
  'a slot that lies across, at an angle': { steps: [windowIn({ shape: 'slot', at: [0, '=Up'], length: '=Sink', width: '=Hole', along: 'Y' }, { from: '=Thick', to: '=-Deep', ...tilted(['-X', '=Lean']) })] }, // prettier-ignore
  'a post at an angle': { steps: [{ ...pin(['=Aside', 0], '=-Deep'), hinge: '=Thick/2', ...tilted(['-X', '=Lean']) }] }, // prettier-ignore
  // It goes straight in today: there is no plane that could follow the second.
  'a hole with one angle that is nothing today': { steps: [holeIn({ ...tilted(['+Y', '=Lean'], ['+X', '=Level']) })], loose: ['Level'] }, // prettier-ignore
  // Another shape as soon as a size changes: it is held by plain numbers.
  'a window that is a pill today': { steps: [windowIn({ shape: 'rectangle', length: '=Long', width: '=Wide', corner: '=Apart + Back' })], loose: ['Long', 'Wide', 'Apart', 'Back'] }, // prettier-ignore
};

describe('a step in SolidWorks when a size changes', () => {
  const recipes: [string, DesignRecipe, string[] | undefined][] = [
    ...Object.entries(LED).map(([name, { steps, loose }]): [string, DesignRecipe, string[] | undefined] => [name, DesignRecipe.parse({ sizes: [...PLATE, ...ANGLES, size('Height', 5)], steps: [plate, ...steps] }), loose ?? []]), // prettier-ignore
    ...SAMPLE_DESIGNS.map((s): [string, DesignRecipe, undefined] => [`the sample ${s.key}`, s.recipe, undefined]), // prettier-ignore
  ];

  it.each(recipes)('goes along, or that size is told: %s', (_name, { sizes, steps }, told) => {
    const solve = (now: DesignSize[]) => solveDesign({ sizes: now, steps });
    const was = solve(sizes);
    if (!was.ok) throw new Error(JSON.stringify(was.problems));
    const stays = was.steps.map(() => new Set<string>());
    for (const s of sizes) {
      const by = s.unit === 'count' ? [s.value! + 2] : s.value === 0 ? [1] : [s.value! * 0.98, s.value! * 1.01]; // prettier-ignore
      for (const value of by) {
        const after = sizes.map((o) => (o === s ? { ...s, value } : o));
        const is = solve(after);
        if (!is.ok) continue;
        was.steps.forEach((step, i) => {
          const { links = {}, sketch, top, stands } = step;
          const anew = is.steps[i]!;
          const should = numbersOf(anew);
          const isLed = numbersOf(step).every(([key, today], n) => {
            const will = links[key] ? valueOf(links[key].equation, after) : today;
            return Math.abs(will - should[n]![1]) < 1e-4;
          });
          const isDrawn = (
            [
              [sketch, anew.sketch],
              [top, anew.top],
              ...(stands?.starts.map((start, n) => [start, anew.stands!.starts[n]] as const) ?? []),
              [stands?.again, anew.stands?.again],
            ] as const
          ).every(([before, now]) => {
            if (!before?.ties.length) return true;
            const places = settle(before, (t) => ('equation' in t && t.equation ? valueOf(t.equation, after) : t.value)); // prettier-ignore
            return now!.points.length === places.length && furthest(places, now!) < 1e-4;
          });
          if (!isLed || !isDrawn) stays[i]!.add(s.name);
        });
      }
    }
    was.steps.forEach((step, i) => expect([...(step.loose ?? [])].sort(), step.name).toEqual([...stays[i]!].sort())); // prettier-ignore
    if (told) expect([...stays.at(-1)!].sort()).toEqual([...told].sort());
  });

  it('is told how deep a countersink goes, and half its angle: how far SolidWorks narrows a cut', () => {
    const [, r] = recipes.find(([name]) => name === 'a countersink')!;
    const { links } = tiesOf(r.steps.at(-1)!, r.sizes);
    expect(links.topAngle).toEqual({ equation: '"Cone" / 2' });
    expect(valueOf(links.topDepth!.equation, r.sizes)).toBeCloseTo(2.5 / Math.tan((41 * Math.PI) / 180), 5); // prettier-ignore
  });
});

// For the root of a thread COAL writes two things that no step can hold: there they are refused, as they always were.
it('works out exp and log in what COAL writes itself, and in no step', () => {
  const own = 'Thick - log(1 + exp(2*Thick))/2';
  const solve = (to: string, sizes: unknown[] = PLATE) =>
    solveDesign(DesignRecipe.parse({ sizes, steps: [{ ...plate, from: 0, to }] }));
  const { sizes } = DesignRecipe.parse({ sizes: PLATE, steps: [plate, holeIn({})] });
  expect(worthOf(sizes)(own)![0]).toBeCloseTo(5 - Math.log(1 + Math.exp(10)) / 2, 5);
  const saysOf = (to: string) => {
    const solved = solve(to);
    return solved.ok ? 'taken' : solved.problems.map((p) => p.detail).join(' ');
  };
  expect(saysOf(`=${own}`)).toContain('“log”');
  expect(saysOf('=exp(Thick)/20')).toContain('“exp”');
  // Before a bracket they are asked for. Anywhere else it is a designer's own size, as any other name.
  expect(solve('=log/2 + Thick', [...PLATE, size('log', 3)])).toMatchObject({
    steps: [{ to: 6.5 }],
  });
});

describe('a step with a hundred places', () => {
  /** Each hole by two sizes of its own and one of the plate. */
  const tray = (n: number) => {
    const many = Array.from({ length: 50 }, (_, i) => [size(`Column ${i}`, 7 + 3.1 * i), size(`Line ${i}`, 5 + 2.3 * ((i * 7) % 50))]).flat(); // prettier-ignore
    const at = Array.from({ length: n }, (_, i) => [`=Column ${i % 50} - ${i < 50 ? 'Long/2' : 'Wide/3'}`, `=Line ${(i * (i < 50 ? 1 : 3)) % 50} - Wide/2`]); // prettier-ignore
    return DesignRecipe.parse({ sizes: [...PLATE, ...many], steps: [plate, holeIn({ at, countersink: { diameter: '=Sink', angle: 90 } })] }); // prettier-ignore
  };

  it('is held by exactly enough, each place by its own sizes', () => {
    const { sizes, steps } = tray(100);
    const { sketch, loose } = tiesOf(steps[1]!, sizes);
    expect(sketch!.points).toHaveLength(100);
    // A middle has two numbers to hold, and a hole one.
    expect(sketch!.ties).toHaveLength(300);
    expect(sketch!.ties.filter((t) => 'value' in t && !t.equation)).toEqual([]);
    expect(loose).toBeUndefined();
  });

  // It once took five seconds for one of them, and meanwhile the server answered nobody. The clock is wide: it has a tenth.
  it('is tied down while nobody notices', () => {
    const { sizes, steps } = tray(100);
    const began = performance.now();
    for (let i = 0; i < 4; i += 1) tiesOf(steps[1]!, sizes);
    expect(performance.now() - began).toBeLessThan(3000);
  });
});
