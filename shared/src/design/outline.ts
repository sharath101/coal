import { PLANE_AXES, type DesignStep, type Face, type OutlinePiece, type Plane } from './steps';

/**
 * The lines and arcs an outline is made of (docs/designs.md#sizes-and-steps). They are worked out
 * here once, for COAL's own build and for the add-in alike, so a new kind of outline needs no new
 * add-in. A place is two numbers in its plane's own order.
 */
export type Place = [number, number];
type Outline = Extract<DesignStep, { do: 'pull' }>['outline'];
type Turned = Extract<DesignStep, { do: 'spin' }>['points'];
type Amount = number | string;
/** What a number or a formula of the step comes to. */
export type ValueOf = (raw: Amount) => number;

/** Why an outline can't be drawn as it is told, in words. */
export class OutlineFault extends Error {}

const plus = (p: Place, way: Place, by: number): Place => [p[0] + way[0] * by, p[1] + way[1] * by];
const apart = (p: Place, q: Place) => Math.hypot(q[0] - p[0], q[1] - p[1]);
const towards = (p: Place, q: Place): Place => {
  const d = apart(p, q) || 1;
  return [(q[0] - p[0]) / d, (q[1] - p[1]) / d];
};
const TINY = 1e-6;

/** The two ways a bend has on its plane: out of the bulge, and along the bend in its middle. */
export function waysOfBend(plane: Plane, bulges: Face): { out: Place; along: Place } | null {
  const { first, second } = PLANE_AXES[plane];
  const sign = bulges[0] === '+' ? 1 : -1;
  if (bulges[1] === first) return { out: [sign, 0], along: [0, 1] };
  if (bulges[1] === second) return { out: [0, sign], along: [1, 0] };
  return null;
}

/** The middle of the circle a bend is part of. */
export function middleOfBend(at: Place, radius: number, out: Place): Place {
  return plus(at, out, -radius);
}

const closed = (places: Place[]): OutlinePiece[] =>
  places.map((p, i) => ({ line: [p, places[(i + 1) % places.length]!] }));

/** Four sides whose corners are rounded; a slot is one whose ends are half circles. */
function rounded([a, b]: Place, length: number, width: number, r: number): OutlinePiece[] {
  const [l, w] = [length / 2, width / 2];
  const corners: Place[] = [
    [a - l, b - w],
    [a + l, b - w],
    [a + l, b + w],
    [a - l, b + w],
  ];
  if (r < TINY) return closed(corners);
  const [flatEnds, flatSides] = [width - 2 * r > TINY, length - 2 * r > TINY];
  if (!flatEnds && !flatSides) return [{ circle: [a, b], diameter: 2 * r }];
  if (flatEnds && flatSides) return curved(corners.map((at) => ({ at, round: r }))).pieces;
  // A slot has one arc at each end, not two quarters.
  const at = (x: number, y: number): Place => (flatSides ? [a + x, b + y] : [a - y, b + x]);
  const [half, wide] = flatSides ? [l - r, w] : [w - r, l];
  return [
    { line: [at(-half, -wide), at(half, -wide)] },
    { arc: [at(half, -wide), at(half + r, 0), at(half, wide)] },
    { line: [at(half, wide), at(-half, wide)] },
    { arc: [at(-half, wide), at(-half - r, 0), at(-half, -wide)] },
  ];
}

/** The middle of an arc of a rounded corner, and where it leaves each of its two sides. */
function corner(before: Place, at: Place, after: Place, r: number) {
  const [u, v] = [towards(at, before), towards(at, after)];
  const half = Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1]))) / 2;
  // Sides that run on straight have no corner to round.
  if (Math.PI / 2 - half < 1e-4) return null;
  if (half < 1e-3) throw new OutlineFault('two of its sides lie on top of each other');
  const back = r / Math.tan(half);
  const inward = towards([0, 0], [u[0] + v[0], u[1] + v[1]]);
  const middle = plus(at, inward, r / Math.sin(half));
  return {
    back,
    from: plus(at, u, back),
    through: plus(middle, inward, -r),
    to: plus(at, v, back),
  };
}

type Told = { at: Place; round?: number } | { through: Place };

/** A place that shapes an outline without being on it as a corner, and the pieces it lies on. */
export interface Guide {
  at: Place;
  on: number[];
}

/**
 * The pieces, and the places behind them: where the sides of a rounded corner would meet, and what
 * a curved side passes through. They are what the designer's sizes tell, so a sketch is tied to them.
 */
function curved(told: Told[]): { pieces: OutlinePiece[]; guides: Guide[] } {
  const n = told.length;
  const next = (i: number) => told[(i + 1) % n]!;
  const last = (i: number) => told[(i + n - 1) % n]!;
  const corners = told.filter((p) => 'at' in p).length;
  if (corners < 2 || (corners === 2 && n === 2)) {
    throw new OutlineFault('it needs at least three places, two of them corners');
  }
  const cut = told.map((p, i) => {
    if ('through' in p) {
      if ('through' in next(i)) {
        throw new OutlineFault('two “through” places follow each other: put a corner between them');
      }
      return null;
    }
    if (!p.round) return null;
    const [before, after] = [last(i), next(i)];
    if ('through' in before || 'through' in after) {
      throw new OutlineFault('a corner is rounded only between two straight sides');
    }
    return corner(before.at, p.at, after.at, p.round);
  });
  const pieces: OutlinePiece[] = [];
  /** The straight side that leaves each corner, by its place among the pieces. */
  const sides: (number | null)[] = told.map(() => null);
  const guides: Guide[] = [];
  told.forEach((p, i) => {
    if ('through' in p) return;
    const here = cut[i];
    if (here) pieces.push({ arc: [here.from, here.through, here.to] });
    const start = here ? here.to : p.at;
    const after = next(i);
    if ('through' in after) {
      const end = next(i + 1);
      // An arc ends at a corner: a rounded one was refused above.
      const stop = 'at' in end ? end.at : start;
      const [way, off] = [towards(start, stop), after.through];
      if (Math.abs(way[0] * (off[1] - start[1]) - way[1] * (off[0] - start[0])) < 1e-3) {
        throw new OutlineFault(
          'a “through” place is on the straight line between its two corners: leave it out',
        );
      }
      guides.push({ at: after.through, on: [pieces.length] });
      pieces.push({ arc: [start, after.through, stop] });
      return;
    }
    const there = cut[(i + 1) % n];
    const left = apart(p.at, after.at) - (here?.back ?? 0) - (there?.back ?? 0);
    if (left < -TINY) {
      throw new OutlineFault('a rounded corner is too large for its sides: make it smaller');
    }
    if (left > TINY) {
      sides[i] = pieces.length;
      pieces.push({ line: [start, there ? there.from : after.at] });
    }
  });
  told.forEach((p, i) => {
    const on = [sides[(i + n - 1) % n], sides[i]];
    if ('at' in p && cut[i] && on.every((s) => s !== null)) guides.push({ at: p.at, on: on as number[] }); // prettier-ignore
  });
  return { pieces, guides };
}

const toldBy = (places: Turned, value: ValueOf): Told[] => {
  const place = (p: Amount[]): Place => [value(p[0]!), value(p[1]!)];
  return places.map((p) => {
    if (Array.isArray(p)) return { at: place(p) };
    if ('through' in p) return { through: place(p.through) };
    return { at: place(p.at), ...(p.round && { round: value(p.round) }) };
  });
};

/** The places behind an outline that its sizes tell and its pieces don't show. */
export function guidesOf(o: Outline, value: ValueOf): Guide[] {
  return o.shape === 'curve' ? curved(toldBy(o.places, value)).guides : [];
}

/** Whether a turned outline has a curved side, or a rounded corner. */
export const isCurved = (points: Turned): boolean =>
  points.some((p) => !Array.isArray(p) && ('through' in p || !!p.round));

/** How near an arc has to be to a ball, in millimetres, to be meant as one. */
const A_BALL = 0.01;

/**
 * Where an arc that is turned round an axis passes when it is a piece of a ball, which has its middle
 * on that axis; null when it is none. Told by rounded numbers it misses the axis by a hair, and a CAD
 * program then makes some other round face of it, which is no ball for whoever machines it.
 */
function onBall([from, by, to]: [Place, Place, Place], along: 0 | 1): Place | null {
  const run = to[along] - from[along];
  if (Math.abs(run) < 1e-3) return null;
  // The one place on the axis that is as far from both its ends.
  const at = (to[0] ** 2 + to[1] ** 2 - from[0] ** 2 - from[1] ** 2) / (2 * run);
  const middle: Place = along === 0 ? [at, 0] : [0, at];
  const place = plus(middle, towards(middle, by), apart(middle, from));
  return apart(place, by) < A_BALL ? place : null;
}

/** An outline that is turned round an axis, which runs `along` its plane's first direction (0) or its second (1). */
export function turnedOutline(
  points: Turned,
  along: 0 | 1,
  value: ValueOf,
): { pieces: OutlinePiece[]; guides: Guide[] } {
  const told = curved(toldBy(points, value));
  const balls = told.pieces.map((p) => ('arc' in p ? onBall(p.arc, along) : null));
  return {
    pieces: told.pieces.map((p, i) => {
      const by = balls[i];
      return 'arc' in p && by ? { arc: [p.arc[0], by, p.arc[2]] } : p;
    }),
    guides: told.guides.map((g) => ({ ...g, at: balls[g.on[0]!] ?? g.at })),
  };
}

/** How far a bend reaches to each side of its middle, in radians, for a bar of this length. */
export function reachOfBend(
  length: number,
  width: number,
  radius: number,
  ends: 'round' | 'flat',
): number {
  if (radius <= width / 2 + TINY) {
    throw new OutlineFault('its bend is tighter than half its width: use a larger radius');
  }
  const sine =
    ends === 'round' ? (length - width) / (2 * radius) : length / (2 * (radius + width / 2));
  if (ends === 'round' && length <= width + TINY) {
    throw new OutlineFault('a band is longer than it is wide');
  }
  if (sine > 1) {
    throw new OutlineFault(
      'it is longer than half a circle of that radius: use a larger radius or a shorter band',
    );
  }
  return Math.asin(sine);
}

function band(plane: Plane, o: Extract<Outline, { shape: 'band' }>, value: ValueOf) {
  const ways = waysOfBend(plane, o.bulges);
  if (!ways) throw new OutlineFault(`${o.bulges} is not a direction of the plane ${plane}`);
  const at: Place = o.at ? [value(o.at[0]!), value(o.at[1]!)] : [0, 0];
  const [radius, width, length] = [value(o.radius), value(o.width), value(o.length)];
  const half = reachOfBend(length, width, radius, o.ends);
  const along = o.along === undefined ? 0 : value(o.along);
  if (Math.abs(along) > radius) {
    throw new OutlineFault('it is further to the side than its bend goes: bring it nearer');
  }
  const shift = Math.asin(along / radius);
  const middle = middleOfBend(at, radius, ways.out);
  const turned = (turn: number): Place => [
    Math.cos(turn) * ways.out[0] + Math.sin(turn) * ways.along[0],
    Math.cos(turn) * ways.out[1] + Math.sin(turn) * ways.along[1],
  ];
  const place = (r: number, turn: number) => plus(middle, turned(turn), r);
  const [outer, inner] = [radius + width / 2, radius - width / 2];
  const [from, to] = [shift - half, shift + half];
  const end = (turn: number, a: number, b: number, way: 1 | -1): OutlinePiece =>
    o.ends === 'flat'
      ? { line: [place(a, turn), place(b, turn)] }
      : {
          arc: [
            place(a, turn),
            plus(place(radius, turn), turned(turn + Math.PI / 2), (way * width) / 2),
            place(b, turn),
          ],
        };
  return [
    { arc: [place(outer, from), place(outer, shift), place(outer, to)] },
    end(to, outer, inner, 1),
    { arc: [place(inner, to), place(inner, shift), place(inner, from)] },
    end(from, inner, outer, -1),
  ] satisfies OutlinePiece[];
}

/** The pieces of an outline, with every number worked out by `value`. Throws an `OutlineFault` when it can't be drawn. */
export function piecesOf(plane: Plane, o: Outline, value: ValueOf): OutlinePiece[] {
  const place = (p: Amount[]): Place => [value(p[0]!), value(p[1]!)];
  const at: Place = 'at' in o && o.at ? place(o.at) : [0, 0];
  switch (o.shape) {
    case 'circle':
      return [{ circle: at, diameter: value(o.diameter) }];
    case 'rectangle':
      return rounded(at, value(o.length), value(o.width), o.corner ? value(o.corner) : 0);
    case 'slot': {
      const [l, w] = [value(o.length), value(o.width)];
      return o.along === PLANE_AXES[plane].first
        ? rounded(at, l, w, w / 2)
        : rounded(at, w, l, w / 2);
    }
    case 'points':
      return closed(o.points.map(place));
    case 'curve':
      return curved(toldBy(o.places, value)).pieces;
    case 'band':
      return band(plane, o, value);
  }
}

/** The circle an arc is part of: its middle and its radius. */
export function circleOf([a, b, c]: [Place, Place, Place]): { middle: Place; radius: number } {
  const [bx, by, cx, cy] = [b[0] - a[0], b[1] - a[1], c[0] - a[0], c[1] - a[1]];
  const d = 2 * (bx * cy - by * cx);
  const [bb, cc] = [bx * bx + by * by, cx * cx + cy * cy];
  const [x, y] = [(cy * bb - by * cc) / d, (bx * cc - cx * bb) / d];
  return { middle: [a[0] + x, a[1] + y], radius: Math.hypot(x, y) };
}

/** An outline as it is told about its own middle, wherever that is on its plane. */
export function aboutItself(o: Outline): Outline {
  if (!('at' in o)) return o;
  const { at: _, ...own } = o;
  return own;
}

/** From where to where an outline goes along one direction of its plane: an arc may go further than its ends. */
export function spanOf(pieces: readonly OutlinePiece[], way: 0 | 1): [number, number] {
  const all = pieces.flatMap((piece) => {
    if ('line' in piece) return piece.line.map((p) => p[way]);
    if ('circle' in piece) {
      return [-1, 1].map((side) => piece.circle[way] + (side * piece.diameter) / 2);
    }
    const [from, by, to] = piece.arc;
    const { middle, radius } = circleOf(piece.arc);
    /** On which side of the line from end to end a place is: the arc lies on the side it passes through. */
    const side = (p: Place) =>
      Math.sign((to[0] - from[0]) * (p[1] - from[1]) - (to[1] - from[1]) * (p[0] - from[0]));
    const furthest = [-1, 1].map((sign): Place => {
      const p: Place = [...middle];
      p[way] += sign * radius;
      return p;
    });
    return [from, to, ...furthest.filter((p) => side(p) === side(by))].map((p) => p[way]);
  });
  return [Math.min(...all), Math.max(...all)];
}

/** Places along an outline, close enough together to see whether it crosses itself. */
export function walk(pieces: readonly OutlinePiece[], steps = 12): Place[] {
  return pieces.flatMap((piece) => {
    if ('line' in piece) return [piece.line[0]];
    if ('circle' in piece) return [];
    const { middle, radius } = circleOf(piece.arc);
    const turn = (p: Place) => Math.atan2(p[1] - middle[1], p[0] - middle[0]);
    const [from, by, to] = piece.arc.map(turn) as [number, number, number];
    const round = (x: number) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    const whole = round(to - from);
    const sweep = round(by - from) < whole ? whole : whole - 2 * Math.PI;
    return Array.from({ length: steps }, (_, i): Place => {
      const t = from + (sweep * i) / steps;
      return [middle[0] + radius * Math.cos(t), middle[1] + radius * Math.sin(t)];
    });
  });
}
