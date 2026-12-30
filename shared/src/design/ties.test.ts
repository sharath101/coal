import { describe, expect, it } from 'vitest';
import { workOut } from './formula';
import { circleOf, type Place } from './outline';
import { SAMPLE_DESIGNS } from './samples';
import { DesignRecipe, type DesignSize, type DesignStep } from './steps';
import { tiesOf, type Sketch, type Tie } from './ties';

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
];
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

const valueOf = (equation: string, sizes: DesignSize[]) => {
  const r = workOut(`=${equation.replace(/"/g, '')}`, new Map(sizes.map((s) => [s.name, s.value])));
  if (!r.ok) throw new Error(`${equation}: ${r.reason}`);
  return r.value;
};

/**
 * What SolidWorks does with a sketch when a dimension changes: it moves the lines until every
 * relation and every dimension holds again. Newton's way, from where the lines were.
 */
function settle(sketch: Sketch, valueFor: (tie: Tie & { value: number }) => number): Place[] {
  const { pieces, points, ties } = sketch;
  const circles = pieces.flatMap((p, i) => ('circle' in p ? [i] : []));
  const x = [
    ...points.flatMap((p) => p.at),
    ...circles.map((i) => (pieces[i] as { diameter: number }).diameter / 2),
  ];
  const find = (at: Place) => points.findIndex((p) => p.is === 'end' && Math.hypot(p.at[0] - at[0], p.at[1] - at[1]) < 1e-5); // prettier-ignore
  const ends = pieces.map((p) => ('line' in p ? p.line.map(find) : 'arc' in p ? [find(p.arc[0]), find(p.arc[2])] : [])); // prettier-ignore
  const middle = pieces.map((_, i) => points.findIndex((p) => p.is === 'middle' && p.of === i));
  const at = (v: number[], p: number | null): Place => (p === null ? [0, 0] : [v[2 * p]!, v[2 * p + 1]!]); // prettier-ignore
  const far = (a: Place, b: Place) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const radius = (v: number[], i: number) =>
    'circle' in pieces[i]!
      ? v[2 * points.length + circles.indexOf(i)]!
      : far(at(v, ends[i]![0]!), at(v, middle[i]!));
  /** Which way a piece runs at a point of it. */
  const way = (v: number[], i: number, p: number): Place => {
    if ('line' in pieces[i]!) {
      const [a, b] = ends[i]!.map((e) => at(v, e)) as [Place, Place];
      return [b[0] - a[0], b[1] - a[1]];
    }
    const [m, q] = [at(v, middle[i]!), at(v, p)];
    return [m[1] - q[1], q[0] - m[0]];
  };
  // Which side each distance was on stays as it was, as in SolidWorks.
  const side = (p: number, q: number | null, w: 0 | 1) => Math.sign(at(x, p)[w] - at(x, q)[w]);
  const rules: ((v: number[]) => number)[] = [];
  pieces.forEach((p, i) => {
    if ('arc' in p) rules.push((v) => far(at(v, ends[i]![0]!), at(v, middle[i]!)) - far(at(v, ends[i]![1]!), at(v, middle[i]!))); // prettier-ignore
  });
  for (const t of ties) {
    switch (t.tie) {
      case 'level': {
        const [a, b] = ends[t.piece] as [number, number];
        const w = Math.abs(at(x, a)[0] - at(x, b)[0]) < 1e-5 ? 0 : 1;
        rules.push((v) => at(v, a)[w] - at(v, b)[w]);
        break;
      }
      case 'concentric':
        for (const w of [0, 1] as const) rules.push((v) => at(v, middle[t.pieces[0]]!)[w] - at(v, middle[t.pieces[1]]!)[w]); // prettier-ignore
        break;
      case 'tangent': {
        const [i, j] = t.pieces;
        const shared = ends[i]!.find((e) => ends[j]!.includes(e))!;
        rules.push((v) => {
          const [a, b] = [way(v, i, shared), way(v, j, shared)];
          return (a[0] * b[1] - a[1] * b[0]) / (Math.hypot(...a) * Math.hypot(...b));
        });
        break;
      }
      case 'equal':
        rules.push((v) => radius(v, t.pieces[0]) - radius(v, t.pieces[1]));
        break;
      case 'on':
        rules.push((v) => {
          const p = at(v, t.point);
          if ('arc' in pieces[t.piece]!)
            return far(p, at(v, middle[t.piece]!)) - radius(v, t.piece);
          const [a, b] = ends[t.piece]!.map((e) => at(v, e)) as [Place, Place];
          return ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / far(a, b);
        });
        break;
      case 'origin':
        for (const w of [0, 1] as const) rules.push((v) => at(v, t.point)[w]);
        break;
      case 'aligned':
        rules.push((v) => at(v, t.points[0])[t.way] - at(v, t.points[1])[t.way]);
        break;
      case 'distance': {
        const [p, q] = t.points;
        const sign = side(p, q, t.way);
        rules.push((v) => (at(v, p)[t.way] - at(v, q)[t.way]) * sign - valueFor(t));
        break;
      }
      case 'radius':
      case 'diameter':
        rules.push((v) => radius(v, t.piece) * (t.tie === 'diameter' ? 2 : 1) - valueFor(t));
        break;
    }
  }
  // As many rules as there are free numbers: none missing, and none too many.
  expect(rules.length).toBe(x.length);
  for (let turn = 0; turn < 40; turn += 1) {
    const off = rules.map((r) => r(x));
    if (Math.max(...off.map(Math.abs)) < 1e-10) break;
    const slope = rules.map((r) =>
      x.map((v, i) => {
        const [up, down] = [[...x], [...x]];
        up[i] = v + 1e-6;
        down[i] = v - 1e-6;
        return (r(up) - r(down)) / 2e-6;
      }),
    );
    // Gauss, with the largest number first.
    const m = slope.map((row, i) => [...row, -off[i]!]);
    for (let c = 0; c < x.length; c += 1) {
      const best = m.slice(c).reduce((b, row, i) => (Math.abs(row[c]!) > Math.abs(m[b]![c]!) ? c + i : b), c); // prettier-ignore
      [m[c], m[best]] = [m[best]!, m[c]!];
      if (Math.abs(m[c]![c]!) < 1e-9) throw new Error('something is still loose');
      for (let r = 0; r < x.length; r += 1) {
        if (r === c) continue;
        const f = m[r]![c]! / m[c]![c]!;
        for (let k = c; k <= x.length; k += 1) m[r]![k]! -= f * m[c]![k]!;
      }
    }
    m.forEach((row, i) => (x[i]! += row[x.length]! / row[i]!));
  }
  return points.map((_, i) => at(x, i));
}

const changed = (sizes: DesignSize[], by: (s: DesignSize, i: number) => number) =>
  sizes.map((s, i) => ({ ...s, value: s.value! * by(s, i) }));
/** How far the place that is furthest off is from where it should be. */
const furthest = (places: Place[], { points }: Sketch): number => {
  expect(places.length).toBe(points.length);
  return Math.max(...places.flatMap((p, i) => p.map((v, k) => Math.abs(v - points[i]!.at[k]!))));
};
/** In millimetres: what is left of numbers that are worked out to a millionth. */
const HAIR = 1e-5;

describe('a sketch that is tied down', () => {
  it.each(all)('%s: stays exactly where it was drawn', (_name, step, sizes) => {
    const { sketch, top } = tiesOf(step, sizes);
    for (const s of [sketch!, ...(top ? [top] : [])]) {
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
      const [was, is] = [tiesOf(step, sizes).sketch!, tiesOf(step, after).sketch!];
      const settled = settle(was, (t) => valueOf((t as { equation: string }).equation, after));
      expect(furthest(settled, is)).toBeLessThan(HAIR);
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

  it('turns every sketch of a circle’s centre to a number a machine can hold', () => {
    const arc = circleOf([[1, 0], [0, 1], [-1, 0]]); // prettier-ignore
    expect(arc.middle.map((v) => Math.abs(v))).toEqual([0, 0]);
    expect(arc.radius).toBeCloseTo(1, 9);
  });
});
