import { asEquation, OWN_TOO, sizesIn, workOut } from './formula';
import {
  aboutItself,
  circleOf,
  guidesOf,
  middleOfBend,
  piecesOf,
  turnedOutline,
  waysOfBend,
  type Guide,
  type Place,
  type ValueOf,
} from './outline';
import {
  PLANE_AXES,
  type DesignSize,
  type DesignStep,
  type OutlinePiece,
  type Plane,
  type SolidOutline,
} from './steps';
import { divided, half, less, plain, product, root, scaled, sum, sumOf, tangent, written, type Sum } from './sums'; // prettier-ignore
import { clearing, LEAST_TILT, secondTurn, tiltedWays, waysOf } from './tilt';

/**
 * What holds a sketch in place in SolidWorks (docs/designs.md#tied-down): the relations between its
 * lines, and the dimensions, each driven by the designer's own sizes. Without them a line can be
 * dragged anywhere, and changing one number moves nothing else. They are worked out here, where it
 * can be proven that a sketch has exactly enough of them: the add-in only does as it is told.
 */
export interface SketchPoint {
  at: Place;
  /** The end of a piece, the middle of the piece `of`, or a place that is only there to be measured to. */
  is: 'end' | 'middle' | 'guide';
  of?: number;
}

/** A dimension, or a depth, a radius or a count of a feature: what drives it. */
export interface Link {
  /** The size it is, when it is just that. */
  name?: string;
  /** Its formula over the sizes, as SolidWorks reads one. */
  equation: string;
}

/**
 * `null` stands for the part's own origin; on a plane that is tilted, for the place that it is turned about. `way`: the plane's
 * first direction (0) or its second (1).
 */
export type Tie =
  /** A straight side that runs along a direction of the plane. */
  | { tie: 'level'; piece: number }
  | { tie: 'concentric' | 'tangent' | 'equal'; pieces: [number, number] }
  | { tie: 'on'; point: number; piece: number }
  | { tie: 'origin'; point: number }
  /** Two points at the same place in one direction: one straight above, or straight beside, the other. */
  | { tie: 'aligned'; points: [number, number | null]; way: 0 | 1 }
  | ({
      tie: 'distance';
      points: [number, number | null];
      way: 0 | 1;
      value: number;
    } & Partial<Link>)
  | ({ tie: 'radius' | 'diameter'; piece: number; value: number } & Partial<Link>);

export interface Sketch {
  /** A centre line comes first, where the outline is turned round one. */
  pieces: (OutlinePiece & { centre?: true })[];
  points: SketchPoint[];
  ties: Tie[];
}

/**
 * What a step that is tilted stands on in SolidWorks: in each sketch one centre line, that a plane is turned about, and its
 * first end is the place that stays where it is. `starts`: on a plane of the part, one for each place of a hole. `again`: of
 * one that is tilted two ways, on the plane that is turned once, for the second time.
 */
export interface Stands {
  starts: Sketch[];
  again?: Sketch;
}

type Values = ReadonlyMap<string, number | null>;
/** The sizes as they are, and slightly changed, each its own way: what holds for all of them holds always. */
const TRIES = 4;
const SAME = 5e-6;
const same = (a: readonly number[], b: readonly number[]) =>
  a.every((v, i) => Math.abs(v - b[i]!) < SAME * Math.max(1, Math.abs(v)));

function variants(sizes: readonly DesignSize[]): Values[] {
  return Array.from({ length: TRIES + 1 }, (_, k) => {
    const nudged = sizes.map((s, i): [string, number | null] => {
      // Never the same share twice: two sizes that are equal today must not look like one. Nor do the shares grow evenly with the
      // places in the list: where a size is twice another and gets half its share, what is between them would never change.
      const share = ((i + 1) ** (k + 1) * 0.6180339887) % 1;
      return [s.name, s.value === null || k === 0 ? s.value : s.value * (1 + 0.004 * share)];
    });
    return new Map(nudged);
  });
}

const valueIn =
  (sizes: Values): ValueOf =>
  (raw) => {
    if (typeof raw === 'number') return raw;
    // A step's own formulas have passed the check by now, and COAL's may hold more.
    const r = workOut(raw, sizes, undefined, undefined, OWN_TOO);
    if (!r.ok) throw new Error(r.reason);
    return r.value;
  };

const worthIn =
  (tries: readonly Values[]) =>
  (text: string): number[] | null => {
    try {
      return tries.map((t) => valueIn(t)(`=${text}`));
    } catch {
      return null;
    }
  };
type Worth = (text: string) => number[] | null;
/** Every step of a part asks for the same sizes, their halves and more: each is worked out once. */
const worths = new WeakMap<readonly DesignSize[], Worth>();
/**
 * What a formula comes to with the sizes as they are, and then with each slightly changed. Two that
 * give the same all along are one. Null for one that gives no number.
 */
export function worthOf(sizes: readonly DesignSize[]): Worth {
  const before = worths.get(sizes);
  if (before) return before;
  const worth = worthIn(variants(sizes));
  const known = new Map<string, number[] | null>();
  const own: Worth = (text) => {
    if (!known.has(text)) known.set(text, worth(text));
    return known.get(text)!;
  };
  worths.set(sizes, own);
  return own;
}

/** The sizes that these numbers go by: with a little more of one of them alone they are others, or there are none. */
function movedBy(
  sizes: readonly DesignSize[],
  told: readonly string[],
  of: (value: ValueOf) => number[] | null,
): string[] {
  /** `more`: the one that is a little larger. */
  const numbers = (more?: string) => {
    const values = sizes.map((s) => [s.name, s.name === more && s.value !== null ? s.value * 1.004 : s.value] as const); // prettier-ignore
    try {
      return of(valueIn(new Map(values)));
    } catch {
      return null;
    }
  };
  const now = numbers();
  return [...new Set(told.flatMap(sizesIn))].filter((name) => {
    const is = numbers(name);
    return !now || !is || !same(is, now);
  });
}

/**
 * SolidWorks takes no longer equation ⚠. One that comes near is written without the spaces between its parts: the name of
 * what it drives stands in front of it there.
 */
const LONGEST = 250;
function equationOf(text: string): string {
  const whole = asEquation(text);
  if (whole.length <= LONGEST - 50) return whole;
  return whole.split('"').map((part, i) => (i % 2 ? part : part.replaceAll(' ', ''))).join('"'); // prettier-ignore
}
export const isTooLong = (text: string): boolean => equationOf(text).length > LONGEST;

/**
 * Finds the formula that gives a number, whatever the sizes are: a size itself first, then the step's own
 * formulas. Of a small outline (`isWhole`) those come first: they say more than is seen of them today.
 */
function finder(sizes: readonly DesignSize[], told: readonly string[], isWhole = false) {
  const worth = worthOf(sizes);
  const list = (texts: readonly string[]) =>
    [...new Set(texts)].flatMap((text) => {
      const values = worth(text);
      return values ? [{ text, values }] : [];
    });
  const names = sizes.filter((s) => s.value !== null).map((s) => s.name);
  const own = list(names);
  const halves = list(names.map((n) => `${n} / 2`));
  const steps = list(told.map((t) => t.trim().replace(/^=/, '').trim()));
  const near = isWhole ? [...steps, ...own, ...halves] : [...own, ...halves, ...steps];
  const alone = (values: number[], all: typeof near): Link | null => {
    const back = values.map((v) => -v);
    for (const c of all) {
      const isSize = names.includes(c.text);
      if (same(c.values, values)) return { ...(isSize && { name: c.text }), equation: equationOf(c.text) }; // prettier-ignore
      if (same(c.values, back)) return { equation: equationOf(`-(${c.text})`) };
    }
    return null;
  };

  // By how large each is today. With a hundred places in a step, all of them with all others take seconds.
  const bySize = near.map(({ values }, i) => ({ at: values[0]!, i })).sort((a, b) => a.at - b.at);
  /** Those that come to as much as this today, or as good as, by where they stand in `near`. */
  const like = (value: number, within: number): number[] => {
    let [low, high] = [0, bySize.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (bySize[middle]!.at < value - within) low = middle + 1;
      else high = middle;
    }
    const found: number[] = [];
    for (let k = low; k < bySize.length && bySize[k]!.at <= value + within; k += 1) found.push(bySize[k]!.i); // prettier-ignore
    return found;
  };
  /** The first two of them that give it when they are added up, or one taken from the other. */
  const together = (values: number[]): Link | null => {
    const [now, within] = [values[0]!, 2 * SAME * Math.max(1, Math.abs(values[0]!))];
    for (const a of near) {
      const first = (sign: 1 | -1) =>
        Math.min(...like(sign * (now - a.values[0]!), within).filter((i) => same(a.values.map((v, k) => v + sign * near[i]!.values[k]!), values))); // prettier-ignore
      const [plus, minus] = [first(1), first(-1)];
      const b = near[Math.min(plus, minus)];
      if (b) return { equation: equationOf(`(${a.text}) ${plus <= minus ? '+' : '-'} (${b.text})`) }; // prettier-ignore
    }
    return null;
  };
  return {
    names: own,
    /**
     * Null when no formula gives it: it is then a plain number. `last`: some that the step doesn't write out itself,
     * looked at when none of its own does.
     */
    link: (values: number[], last: readonly string[] = []): Link | null =>
      alone(values, near) ?? (isWhole ? null : together(values)) ?? alone(values, list(last)),
  };
}

/** One sketch as it is with one set of sizes: every point, and the radius of every whole circle. */
interface Shot {
  pieces: OutlinePiece[];
  at: Place[];
  radii: number[];
}

const apart = (p: Place, q: Place) => Math.hypot(q[0] - p[0], q[1] - p[1]);

interface Holding {
  /**
   * A small outline that lies anywhere on the part, as the groove of a thread does. Each of its places is among
   * `told`, and how far any two are apart. So none is looked for as the sum of two, for two that have nothing to do with it
   * can add up to one, and only one of its places is measured from the middle of the part.
   */
  isWhole?: boolean;
  /** Where its lines are, in formulas that the step doesn't write out itself: for what nothing else gives. */
  last?: readonly string[];
  /** Gets the sizes that should move something of it and don't, because no formula says how. */
  loose?: Set<string>;
}

/**
 * Ties a sketch down. Each relation and each dimension that would hold is tried in turn, the ones a
 * designer would choose first, and kept only if it pins something that was still free: so there is
 * never one too many, and in the end nothing is loose. `told`: the formulas its numbers come from.
 */
export function tieDown(
  draw: (value: ValueOf) => { pieces: OutlinePiece[]; guides: Guide[]; centre: boolean },
  sizes: readonly DesignSize[],
  told: readonly string[],
  { isWhole = false, last = [], loose }: Holding = {},
): Sketch {
  const tries = variants(sizes);
  const [first, ...others] = tries.map((t) => {
    try {
      return draw(valueIn(t));
    } catch {
      return null;
    }
  });
  const base = first!;
  type Drawn = typeof base;
  const kind = (p: OutlinePiece) => Object.keys(p)[0];
  const isAlike = (d: Drawn | null): d is Drawn =>
    d?.pieces.length === base.pieces.length &&
    d.guides.length === base.guides.length &&
    d.pieces.every((p, i) => kind(p) === kind(base.pieces[i]!));
  // A shape that turns into another one when a size changes a little is tied by plain numbers.
  const steady = others.every(isAlike);
  const drawings = steady ? [base, ...others] : [base];
  const find = finder(sizes, told, isWhole);
  /** The measures that no formula gives: each stays what it is today. */
  const plain: ((d: Drawn) => number)[] = [];

  // The points, told apart by where they are in the drawing as it is.
  const points: SketchPoint[] = [];
  const pick: ((d: Drawn) => Place)[] = [];
  const add = (p: SketchPoint, where: (d: Drawn) => Place) => {
    points.push(p);
    pick.push(where);
    return points.length - 1;
  };
  const endAt = (at: Place, where: (d: Drawn) => Place) => {
    const known = points.findIndex((p) => p.is === 'end' && apart(p.at, at) < SAME);
    return known >= 0 ? known : add({ at, is: 'end' }, where);
  };
  const lineOf = (d: Drawn, i: number) => (d.pieces[i] as { line: [Place, Place] }).line;
  const arcOf = (d: Drawn, i: number) => (d.pieces[i] as { arc: [Place, Place, Place] }).arc;
  /** Each piece by the points it hangs on: a line's ends, an arc's ends and middle, a circle's middle. */
  const hangs = base.pieces.map((p, i) => {
    if ('line' in p) {
      return {
        ends: p.line.map((at, k) => endAt(at, (d) => lineOf(d, i)[k as 0 | 1])),
        middle: -1,
      };
    }
    if ('arc' in p) {
      const middle = (d: Drawn) => circleOf(arcOf(d, i)).middle;
      const ends = [0, 2].map((k) => endAt(p.arc[k]!, (d) => arcOf(d, i)[k as 0 | 2]));
      return { ends, middle: add({ at: middle(base), is: 'middle', of: i }, middle) };
    }
    const middle = (d: Drawn) => (d.pieces[i] as { circle: Place }).circle;
    return { ends: [], middle: add({ at: middle(base), is: 'middle', of: i }, middle) };
  });
  const level = (i: number, way: 0 | 1) =>
    'line' in base.pieces[i]! &&
    drawings.every((d) => Math.abs(lineOf(d, i)[0][1 - way]! - lineOf(d, i)[1][1 - way]!) < SAME);
  const guides = base.guides.flatMap((g, k) => {
    // A rounded corner between two level sides is held by them: only a sloping one needs its tip.
    const needed = g.on.some(
      (i) => 'arc' in base.pieces[i]! || !([0, 1] as const).some((way) => level(i, way)),
    );
    return needed ? [{ ...g, point: add({ at: g.at, is: 'guide' }, (d) => d.guides[k]!.at) }] : [];
  });
  const circles = base.pieces.flatMap((p, i) => ('circle' in p ? [i] : []));
  const shots: Shot[] = drawings.map((d) => ({
    pieces: d.pieces,
    at: pick.map((where) => where(d)),
    radii: circles.map((i) => (d.pieces[i] as { diameter: number }).diameter / 2),
  }));

  // What is free: two numbers for each point, one for each whole circle. What pins it: a number
  // that must stay 0. Each is a direction in the space of what is free, and pins something new
  // only when it goes some way along what no other has pinned yet.
  const now = shots[0]!;
  const state = [...now.at.flat(), ...now.radii];
  /**
   * The directions that are still free, each of length 1 and square to all others, and to everything that is pinned. A pin
   * looks at two to eight of hundreds of numbers, so whether it says anything new is seen at once.
   */
  let free = state.map((_, i) => new Float64Array(state.length).fill(1, i, i + 1));
  type Pin = (x: readonly number[]) => number;
  /** Which numbers a pin looked at. */
  const seen = new Set<number>();
  const at = (x: readonly number[], i: number) => {
    seen.add(i);
    return x[i]!;
  };
  const spot = (x: readonly number[], p: number | null): Place =>
    p === null ? [0, 0] : [at(x, 2 * p), at(x, 2 * p + 1)];
  /** Where a pin points: the numbers it goes by, and how much by each. */
  const directionOf = (pin: Pin): { on: number[]; by: number[] } => {
    // Much less than the smallest arc is round.
    const step = 1e-5;
    const x = [...state];
    seen.clear();
    pin(x);
    const on = [...seen];
    const by = on.map((i) => {
      x[i] = state[i]! + step;
      const up = pin(x);
      x[i] = state[i]! - step;
      const down = pin(x);
      x[i] = state[i]!;
      return (up - down) / (2 * step);
    });
    const size = Math.hypot(...by);
    return { on, by: by.map((v) => (size < 1e-9 ? 0 : v / size)) };
  };
  /** Takes these pins if every one of them pins something new. */
  const hold = (...pins: Pin[]): boolean => {
    const before = free;
    for (const pin of pins) {
      const { on, by } = directionOf(pin);
      // How far it goes along each that is free. Plain loops: a long outline has thousands of pins to try.
      const along = new Float64Array(free.length);
      let most = 0;
      for (let k = 0; k < free.length; k += 1) {
        let share = 0;
        for (let j = 0; j < on.length; j += 1) share += free[k]![on[j]!]! * by[j]!;
        if (Math.abs(share) > 1e-14) along[k] = share;
        if (Math.abs(share) > Math.abs(along[most]!)) most = k;
      }
      const fresh = Math.hypot(...along);
      if (fresh < 1e-5) {
        free = before;
        return false;
      }
      // Those it goes along are turned, all together, until only one of them lies along it: that one is pinned.
      along[most]! += Math.sign(along[most]!) * fresh;
      const turned = new Float64Array(state.length);
      const add = (to: Float64Array, own: Float64Array, times: number) => {
        for (let i = 0; i < to.length; i += 1) to[i]! += own[i]! * times;
      };
      free.forEach((own, k) => along[k] !== 0 && add(turned, own, along[k]!));
      const share = -1 / (fresh * Math.abs(along[most]!));
      free = free.map((own, k) => {
        if (along[k] === 0) return own;
        const next = own.slice();
        add(next, turned, along[k]! * share);
        return next;
      });
      free.splice(most, 1);
    }
    return true;
  };

  const circleAt = new Map(circles.map((i, c) => [i, points.length * 2 + c]));
  const radius = (x: readonly number[], i: number) =>
    circleAt.has(i)
      ? at(x, circleAt.get(i)!)
      : apart(spot(x, hangs[i]!.ends[0]!), spot(x, hangs[i]!.middle));
  const radiusIn = (d: Pick<Drawn, 'pieces'>, i: number) => {
    const p = d.pieces[i]!;
    return 'circle' in p
      ? p.diameter / 2
      : circleOf((p as { arc: [Place, Place, Place] }).arc).radius;
  };
  const radii = base.pieces.map((p, i) => ('line' in p ? [] : shots.map((s) => radiusIn(s, i))));
  const radiusOf = (i: number) => radii[i]!;
  const zero = shots.map(() => 0);
  const places = ([0, 1] as const).map((way) => points.map((_, p) => shots.map((s) => s.at[p]![way]))); // prettier-ignore
  const place = (p: number | null, way: 0 | 1) => (p === null ? zero : places[way]![p]!);
  const always = (a: number[], b: number[]) => steady && same(a, b);
  const round = base.pieces.flatMap((p, i) => ('line' in p ? [] : [i]));
  const ties: Tie[] = [];
  /**
   * Tries every two of these that are alike, but for two that are tied to one third already: a hundred holes are five
   * thousand pairs, and all but a hundred of them say nothing new.
   */
  const pairs = (
    all: readonly number[],
    isAlike: (a: number, b: number) => boolean,
    tie: (a: number, b: number) => void,
  ) => {
    const first = new Map<number, number>();
    const firstOf = (i: number) => first.get(i) ?? i;
    all.forEach((a, k) => {
      for (const b of all.slice(k + 1)) {
        if (firstOf(a) === firstOf(b) || !isAlike(a, b)) continue;
        tie(a, b);
        first.set(b, firstOf(a));
      }
    });
  };

  // An arc's two ends are as far from its middle: that is what an arc is, and needs no relation.
  for (const [i, p] of base.pieces.entries()) {
    if (!('arc' in p)) continue;
    const { ends, middle } = hangs[i]!;
    hold((x) => apart(spot(x, ends[0]!), spot(x, middle)) - apart(spot(x, ends[1]!), spot(x, middle))); // prettier-ignore
  }

  // Relations, as a designer sets them.
  const line = (i: number) => hangs[i]!.ends as [number, number];
  if (steady) {
    for (const i of base.pieces.keys()) {
      for (const way of [0, 1] as const) {
        if (!level(i, way)) continue;
        const [a, b] = line(i);
        if (hold((x) => spot(x, a)[1 - way]! - spot(x, b)[1 - way]!)) ties.push({ tie: 'level', piece: i }); // prettier-ignore
      }
    }
    const middle = (i: number) => hangs[i]!.middle;
    const isOver = (a: number, b: number, way: 0 | 1) => always(place(a, way), place(b, way));
    pairs(
      round,
      (i, j) => ([0, 1] as const).every((way) => isOver(middle(i), middle(j), way)),
      (i, j) => {
        const beside =
          (way: 0 | 1): Pin =>
          (x) =>
            spot(x, middle(i))[way] - spot(x, middle(j))[way];
        if (hold(beside(0), beside(1))) ties.push({ tie: 'concentric', pieces: [i, j] });
      },
    );
    // The line an outline is turned round comes first, and is no side of it.
    const start = base.centre ? 1 : 0;
    base.pieces.forEach((p, i) => {
      if (i < start) return;
      const j = i + 1 < base.pieces.length ? i + 1 : start;
      const q = base.pieces[j]!;
      if (i === j || 'circle' in p || 'circle' in q || ('line' in p && 'line' in q)) return;
      const shared = hangs[i]!.ends.find((e) => hangs[j]!.ends.includes(e));
      if (shared === undefined) return;
      /** How far the two are from running on smoothly where they meet: 0 when they do. */
      const kink = (at: (n: number) => Place) => {
        const ways = [i, j].map((n): Place => {
          const h = hangs[n]!;
          const [from, to] =
            h.middle >= 0 ? [at(h.middle), at(shared)] : [at(h.ends[0]!), at(h.ends[1]!)];
          const way: Place = [to[0] - from[0], to[1] - from[1]];
          return h.middle >= 0 ? [-way[1], way[0]] : way;
        }) as [Place, Place];
        const [u, v] = ways;
        return (u[0] * v[1] - u[1] * v[0]) / (Math.hypot(...u) * Math.hypot(...v) || 1);
      };
      if (!shots.every((s) => Math.abs(kink((n) => s.at[n]!)) < 1e-5)) return;
      if (hold((x) => kink((n) => spot(x, n)))) ties.push({ tie: 'tangent', pieces: [i, j] });
    });
    pairs(
      round,
      (i, j) => always(radiusOf(i), radiusOf(j)),
      (i, j) => {
        if (hold((x) => radius(x, i) - radius(x, j))) ties.push({ tie: 'equal', pieces: [i, j] });
      },
    );
    /** How far a point is from a straight side, or from where it would run on. */
    const offLine = (at: (n: number) => Place, i: number, point: number) => {
      const [p, u, v] = [at(point), at(line(i)[0]), at(line(i)[1])];
      return ((v[0] - u[0]) * (p[1] - u[1]) - (v[1] - u[1]) * (p[0] - u[0])) / apart(u, v);
    };
    for (const g of guides) {
      for (const i of g.on) {
        const off: Pin =
          'arc' in base.pieces[i]!
            ? (x) => apart(spot(x, g.point), spot(x, hangs[i]!.middle)) - radius(x, i)
            : (x) => offLine((n) => spot(x, n), i, g.point);
        if (hold(off)) ties.push({ tie: 'on', point: g.point, piece: i });
      }
    }
    // A side that points at the middle of a bend, such as its square end.
    for (const i of base.pieces.keys()) {
      if (!('line' in base.pieces[i]!) || level(i, 0) || level(i, 1)) continue;
      for (const p of points.keys()) {
        if (points[p]!.is !== 'middle') continue;
        if (!shots.every((shot) => Math.abs(offLine((n) => shot.at[n]!, i, p)) < SAME)) continue;
        if (hold((x) => offLine((n) => spot(x, n), i, p))) {
          ties.push({ tie: 'on', point: p, piece: i });
        }
      }
    }
    for (const p of points.keys()) {
      const on = ([0, 1] as const).filter((way) => always(place(p, way), zero));
      if (
        on.length === 2 &&
        hold(
          (x) => spot(x, p)[0],
          (x) => spot(x, p)[1],
        )
      ) {
        ties.push({ tie: 'origin', point: p });
        continue;
      }
      for (const way of on) {
        if (hold((x) => spot(x, p)[way])) ties.push({ tie: 'aligned', points: [p, null], way });
      }
    }
    for (const way of [0, 1] as const) {
      pairs(
        [...points.keys()],
        (p, q) => isOver(p, q, way),
        (p, q) => {
          if (hold((x) => spot(x, p)[way] - spot(x, q)[way])) ties.push({ tie: 'aligned', points: [p, q], way }); // prettier-ignore
        },
      );
    }
  }

  // Dimensions: his own sizes first, then what is worked out from them, then plain numbers.
  /** One point of each different place in a direction, the origin first, ends before middles. */
  const stops = ([0, 1] as const).map((way) => {
    const order = [...points.keys()].sort(
      (a, b) => ['end', 'middle', 'guide'].indexOf(points[a]!.is) - ['end', 'middle', 'guide'].indexOf(points[b]!.is), // prettier-ignore
    );
    const kept: (number | null)[] = [null];
    for (const p of order) {
      if (!kept.some((q) => same(place(q, way), place(p, way)))) kept.push(p);
    }
    return kept;
  });
  const measure = (p: number, q: number | null, way: 0 | 1) => {
    const side = Math.sign(place(p, way)[0]! - place(q, way)[0]!) || 1;
    return {
      values: place(p, way).map((v, i) => (v - place(q, way)[i]!) * side),
      pin: ((x) => (spot(x, p)[way] - spot(x, q)[way]) * side) as Pin,
    };
  };
  const distance = (p: number, q: number | null, way: 0 | 1, link: Link | null) => {
    const m = measure(p, q, way);
    if (!hold(m.pin)) return;
    ties.push({ tie: 'distance', points: [p, q], way, value: m.values[0]!, ...link });
    if (!link) plain.push((d) => pick[p]!(d)[way] - (q === null ? 0 : pick[q]!(d)[way]));
  };
  const size = (i: number, link: Link | null) => {
    const whole = 'circle' in base.pieces[i]!;
    if (!hold((x) => radius(x, i))) return;
    const value = radiusOf(i)[0]! * (whole ? 2 : 1);
    ties.push({ tie: whole ? 'diameter' : 'radius', piece: i, value, ...link });
    if (!link) plain.push((d) => radiusIn(d, i));
  };
  const across = (i: number) => radiusOf(i).map((r) => ('circle' in base.pieces[i]! ? 2 * r : r));
  if (steady && !isWhole) {
    const wide = round.map((i) => [i, across(i)] as const);
    const today = stops.map((list, way) => list.map((p) => place(p, way as 0 | 1)[0]!));
    for (const s of find.names) {
      const link = find.link(s.values);
      for (const [i, values] of wide) if (same(values, s.values)) size(i, link);
      const own = s.values[0]!;
      const within = 2 * SAME * Math.max(1, Math.abs(own));
      for (const way of [0, 1] as const) {
        const [list, at] = [stops[way]!, today[way]!];
        for (const [k, q] of list.entries()) {
          for (let l = k + 1; l < list.length; l += 1) {
            // As they are today first: that costs nothing, and hardly any two are so far apart.
            if (Math.abs(Math.abs(at[l]! - at[k]!) - own) > within) continue;
            if (same(measure(list[l]!, q, way).values, s.values)) distance(list[l]!, q, way, link);
          }
        }
      }
    }
  }
  /**
   * What the places are measured from, each way: the part's origin. The middle of the part may run right through a small
   * outline. A place of it that is there today would then be tied to it for good, and one beside it would cross it when a
   * size changes. So of such an outline one place is measured from the origin, the furthest from it that a size
   * drives. All others are measured from that one, or from each other where a size drives only that.
   */
  const furthest = ([0, 1] as const).map((way): number | null => {
    if (!isWhole || !steady) return null;
    const off = (p: number) => Math.abs(place(p, way)[0]!);
    const driven = (stops[way]!.slice(1) as number[]).filter((p) => find.link(place(p, way)));
    return driven.sort((p, q) => off(q) - off(p))[0] ?? null;
  });
  for (const linked of steady ? [true, false] : [false]) {
    for (const i of round) {
      const link = linked ? find.link(across(i), last) : null;
      if (link || !linked) size(i, link);
    }
    for (const way of [0, 1] as const) {
      const far = furthest[way]!;
      const all = linked ? (stops[way]!.slice(1) as number[]) : [...points.keys()];
      for (const p of far === null ? all : [far, ...all]) {
        const from = far === null || p === far ? [null] : linked ? [far, ...all] : [far];
        for (const q of from) {
          const { values } = measure(p, q, way);
          if (Math.abs(values[0]!) < SAME) continue;
          const link = linked ? find.link(values, last) : null;
          if (!link && linked) continue;
          distance(p, q, way, link);
          break;
        }
      }
    }
  }
  // What is left is at the origin by chance only: there is no distance that a size could drive.
  for (const way of [0, 1] as const) {
    for (const p of points.keys()) {
      if (Math.abs(place(p, way)[0]!) < SAME && hold((x) => spot(x, p)[way])) {
        ties.push({ tie: 'aligned', points: [p, null], way });
        plain.push((d) => pick[p]!(d)[way]);
      }
    }
  }
  if (free.length > 0) throw new Error(`A sketch is left loose: ${free.length} of ${state.length}`);
  if (loose && plain.length > 0) {
    const measured = (value: ValueOf) => {
      const d = draw(value);
      return isAlike(d) ? plain.map((of) => of(d)) : null;
    };
    for (const name of movedBy(sizes, told, measured)) loose.add(name);
  }
  return {
    pieces: base.pieces.map((p, i) => (base.centre && i === 0 ? { ...p, centre: true } : p)),
    points,
    ties,
  };
}

type Outline = Extract<DesignStep, { do: 'pull' }>['outline'];

/** Every text in a part of a step, or of what is made of one. */
export const textsIn = (part: unknown): string[] =>
  typeof part === 'string'
    ? [part]
    : part && typeof part === 'object'
      ? Object.values(part).flatMap(textsIn)
      : [];
/** Every formula written in a part of a step. */
export const formulasIn = (part: unknown): string[] => textsIn(part).filter((t) => t.trim().startsWith('=')); // prettier-ignore

const bare = (raw: number | string | undefined): string =>
  raw === undefined ? '0' : String(raw).trim().replace(/^=/, '');

/** What a bend's own numbers come to, where it has no line to show them. */
function ofBand(o: Outline): string[] {
  if (o.shape !== 'band') return [];
  const [r, w, l] = [bare(o.radius), bare(o.width), bare(o.length)];
  const across = o.ends === 'round' ? `((${l}) - (${w})) / 2` : `(${l}) / 2`;
  const outer = `(${r}) + (${w}) / 2`;
  const own = [outer, `(${r}) - (${w}) / 2`, across, `(${r})`];
  if (o.along === undefined) return own.map((text) => `=${text}`);
  // A window to one side: its ends are as far round again as its middle is, one way and the other.
  // A root gives the other leg of a right triangle, so no angle is needed.
  const s = bare(o.along);
  const reach = o.ends === 'round' ? `(${r})` : `(${outer})`;
  const leg = (long: string, short: string) => `sqr(${long} * ${long} - (${short}) * (${short}))`;
  const [out, off] = [leg(reach, across), leg(`(${r})`, s)];
  const ends = ['+', '-'].flatMap((way) =>
    own
      .filter((_, i) => i !== 2)
      .map((at) => `(${at}) * ((${s}) * ${out} ${way} ${off} * (${across})) / (${reach} * (${r}))`),
  );
  return [...own, ...ends].map((text) => `=${text}`);
}

type TurnedStep = Extract<DesignStep, { do: 'spin' | 'groove' }>;

/** What a turned outline is drawn as: the line it is turned round first, as far as its places go, and then its sides. */
function turnedDrawing({ points, plane, axis }: TurnedStep, value: ValueOf) {
  const along = axis === PLANE_AXES[plane].first ? 0 : 1;
  const { pieces, guides } = turnedOutline(points, along, value);
  const run = points.map((p) =>
    value((Array.isArray(p) ? p : 'through' in p ? p.through : p.at)[along]!),
  );
  const on = (v: number): Place => (along === 0 ? [v, 0] : [0, v]);
  const centre: OutlinePiece = { line: [on(Math.min(...run)), on(Math.max(...run))] };
  return {
    pieces: [centre, ...pieces],
    guides: guides.map((g) => ({ ...g, on: g.on.map((i) => i + 1) })),
    centre: true,
  };
}

/**
 * A turned outline with nothing to hold it: for one that couldn't be tied down. The add-in takes its
 * arcs from its sketch and from nowhere else, and SolidWorks can hold it by itself.
 */
export function looseSketch(step: TurnedStep, sizes: readonly DesignSize[]): Sketch {
  const values = new Map(sizes.map((s) => [s.name, s.value]));
  const { pieces } = turnedDrawing(step, valueIn(values));
  return {
    pieces: pieces.map((p, i) => (i === 0 ? { ...p, centre: true } : p)),
    points: [],
    ties: [],
  };
}

export interface Tied {
  sketch?: Sketch;
  /** The wider mouth of a hole: a sketch of its own. */
  top?: Sketch;
  stands?: Stands;
  /**
   * What drives the numbers of the feature itself, by what they are. Of a countersink `topDepth` is how deep its cone
   * goes, and `topAngle` half its angle, in degrees: how far a cut narrows. `angle`: the part of a circle that copies are
   * spread over; a whole circle has none. Of a step that is tilted `tilt` is how far its plane is turned, `tiltAgain` how far
   * the second time, and `back` how far it goes the other way from there.
   */
  links: Record<string, Link>;
  /** The designer's sizes that something of it should follow and doesn't: they are told so. */
  loose?: string[];
}

/** What drives the numbers of a feature itself. `told`: the formulas they come from. Whether anything does is what `link` answers. */
export function linker(sizes: readonly DesignSize[], told: readonly string[]) {
  const tries = variants(sizes);
  const find = finder(sizes, told);
  const links: Record<string, Link> = {};
  const link = (key: string, of: (value: ValueOf) => number, last?: readonly string[]): boolean => {
    const values = tries.map((t) => of(valueIn(t)));
    const found = find.link(values, last);
    if (found) links[key] = found;
    return !!found;
  };
  return { links, link };
}

/** Every size that a step names, but for those of its thread: what that follows is told by itself. */
export const sizesNamedIn = (step: DesignStep): string[] => {
  const own = step.do === 'thread' ? null : step.do === 'hole' ? { ...step, thread: undefined } : step; // prettier-ignore
  return [...new Set(formulasIn(own).flatMap(sizesIn))];
};

/** Where the sides of a rectangle or a slot lie, and the middles of a slot's round ends: each comes of three numbers. */
function ofBox(o: Outline, plane: Plane): Sum[] {
  if (o.shape !== 'rectangle' && o.shape !== 'slot') return [];
  const [u, v] = (o.at ?? [0, 0]).map(sumOf) as [Sum, Sum];
  const [length, width] = [half(o.length), half(o.width)];
  const along = o.shape === 'slot' ? less(length, width) : length;
  const isAcross = o.shape === 'slot' && o.along !== PLANE_AXES[plane].first;
  const [first, second] = isAcross ? [width, along] : [along, width];
  return [sum(u, first), less(u, first), sum(v, second), less(v, second)];
}

/** How long the line is that a plane is turned about. Nothing hangs on it: it only has to be there. */
const LINE = 5;

/** An outline that lies evenly about its middle, with its numbers worked out, and how far it goes each way as formulas. Null for any other. */
function evenOutline(o: Outline, v: ValueOf): SolidOutline | null {
  const at: Place = [0, 0];
  if (o.shape === 'circle') return { shape: 'circle', at, diameter: v(o.diameter) };
  if (o.shape !== 'rectangle' && o.shape !== 'slot') return null;
  const wide = { at, length: v(o.length), width: v(o.width) };
  return o.shape === 'slot' ? { shape: 'slot', along: o.along, ...wide } : { shape: 'rectangle', corner: 0, ...wide }; // prettier-ignore
}

/** How a step is tied to the sizes. Only for a design that passed every check. */
export function tiesOf(step: DesignStep, sizes: readonly DesignSize[]): Tied {
  const told = formulasIn(step);
  const { links, link } = linker(sizes, told);
  const loose = new Set<string>();
  /** A number that nothing drives, or that SolidWorks doesn't have: whatever size moves it is told. */
  const stays = (of: (value: ValueOf) => number) =>
    movedBy(sizes, told, (value) => [of(value)]).forEach((name) => loose.add(name));
  const today = valueIn(new Map(sizes.map((s) => [s.name, s.value])));
  /** As a step would write them, had it to: each as a length, and so not below 0. One without a size drives nothing. */
  const writtenOut = (all: readonly Sum[]) =>
    all.filter((of) => sizesIn(written(of)).length > 0).map((of) => written(today(`=${written(of)}`) < 0 ? scaled(of, -1) : of)); // prettier-ignore
  /** `own`: a formula of it that the step doesn't write out itself. */
  const drive = (key: string, of: (value: ValueOf) => number, own?: Sum) => {
    if (!link(key, of, writtenOut(own ? [own] : []))) stays(of);
  };
  const reach = (s: { from: number | string; to: number | string }) => {
    // It may be told from a plain number outside the part: then no two formulas give it.
    drive('depth', (v) => Math.abs(v(s.to) - v(s.from)), less(sumOf(s.to), sumOf(s.from)));
    const level = (v: ValueOf) => Math.abs(v(s.from));
    // At the part's own middle there is no plane, and so no number that could follow.
    if (level(today) < 1e-6) stays(level);
    else drive('level', level);
  };
  const outline = (o: Outline, plane: Plane) =>
    tieDown(
      (value) => ({ pieces: piecesOf(plane, o, value), guides: guidesOf(o, value), centre: false }),
      sizes,
      [...told, ...ofBand(o)],
      { last: writtenOut(ofBox(o, plane)), loose },
    );

  type Tiltable = Extract<DesignStep, { do: 'pull' | 'cut' | 'hole' }>;
  /** The ways a step is tilted with these sizes. None where it goes straight in today: then it stands on no plane of its own. */
  const waysIn = (s: Tiltable, v: ValueOf) => waysOf((s.tilt ?? []).map(({ toward, by }) => ({ toward, by: v(by) }))); // prettier-ignore
  const isTilted = (s: Tiltable) => waysIn(s, today).length > 0;
  /**
   * What holds a step that is tilted. `places`: those it is turned about, on its plane. `mouth`: what opens on the face, for a
   * cut; a pull goes back only as far as it is told to.
   */
  const stand = (
    s: Tiltable,
    places: readonly (readonly (number | string)[])[],
    mouth: Outline | null,
  ): Stands => {
    // prettier-ignore
    const { first } = PLANE_AXES[s.plane];
    const hinge = s.hinge ?? s.from;
    drive('depth', (v) => Math.abs(v(s.to) - v(hinge)), less(sumOf(s.to), sumOf(hinge)));
    const level = (v: ValueOf) => Math.abs(v(hinge));
    if (level(today) < 1e-6) stays(level);
    else drive('level', level);
    const ways = s.tilt!.filter(({ by }) => Math.abs(today(by)) >= LEAST_TILT);
    // Where one is nothing today there is no plane that could follow it.
    const none = s.tilt!.filter((way) => !ways.includes(way));
    for (const name of none.flatMap(({ by }) => sizesIn(String(by)))) loose.add(name);
    const [one, other] = ways.map(({ by }) => (today(by) < 0 ? scaled(sumOf(by), -1) : sumOf(by)));
    drive('tilt', (v) => Math.abs(v(ways[0]!.by)));
    if (other) {
      const turn = `atn(${written(product(tangent(other), [[`cos(${written(one!)})`, 1]]))})`;
      drive('tiltAgain', (v) => secondTurn(Math.abs(v(ways[0]!.by)), Math.abs(v(ways[1]!.by))), [[turn, 1]]); // prettier-ignore
    }

    const isAtItsMouth = Math.abs(today(hinge) - today(s.from)) < 1e-6;
    if (!isAtItsMouth)
      drive('back', (v) => Math.abs(v(s.from) - v(hinge)), less(sumOf(s.from), sumOf(hinge))); // prettier-ignore
    else if (mouth && evenOutline(mouth, today)) {
      const back = (v: ValueOf) => clearing(s.plane, evenOutline(mouth, v)!, tiltedWays(s.plane, 1, waysIn(s, v))); // prettier-ignore
      const slopes = [one!, ...(other ? [other] : [])].map(tangent);
      const steep = other ? root(sum(...slopes.map((t) => product(t, t)))) : slopes[0]!;
      const isLongFirst = mouth.shape !== 'slot' || mouth.along === first;
      const sides = mouth.shape === 'circle' ? [] : ways.map(({ toward }) => sumOf((toward.slice(1) === first) === isLongFirst ? (mouth as { length: string }).length : (mouth as { width: string }).width)); // prettier-ignore
      const own = mouth.shape === 'circle' ? product(sumOf(mouth.diameter), steep) : sum(...sides.map((side, i) => product(side, slopes[i]!))); // prettier-ignore
      // It only has to be far enough back, and is twice that: where no formula says it, nothing of the part changes by it.
      link('back', back, writtenOut([own]));
    }

    const isAcross = ways[0]!.toward.slice(1) === first;
    /** From a place on, a line along one direction of the plane: away from the middle, where it can't end by chance. */
    const line = (at: readonly (number | string)[], along: 0 | 1) => {
      const long = today(at[along]!) < 0 ? -LINE : LINE;
      return tieDown(
        (value) => {
          const from = [value(at[0]!), value(at[1]!)] as Place;
          const to: Place = along === 0 ? [from[0] + long, from[1]] : [from[0], from[1] + long];
          return { pieces: [{ line: [from, to] }], guides: [], centre: true };
        },
        sizes,
        told,
        { last: writtenOut([sum(sumOf(at[along]), plain(long))]), loose },
      );
    };
    return {
      starts: places.map((at) => line(at, isAcross ? 1 : 0)),
      ...(other && { again: line([0, 0], isAcross ? 0 : 1) }),
    };
  };
  const tied = (own: Pick<Tied, 'sketch' | 'top' | 'stands'> = {}): Tied => ({
    ...own,
    links,
    ...(loose.size > 0 && { loose: sizes.flatMap((s) => (loose.has(s.name) ? [s.name] : [])) }),
  });
  switch (step.do) {
    case 'pull':
    case 'cut': {
      if (!isTilted(step)) {
        reach(step);
        return tied({ sketch: outline(step.outline, step.plane) });
      }
      // Drawn about the place that it is turned about.
      const at = ('at' in step.outline ? step.outline.at : undefined) ?? [0, 0];
      const stands = stand(step, [at], step.do === 'cut' ? step.outline : null);
      return tied({ sketch: outline(aboutItself(step.outline), step.plane), stands });
    }
    case 'spin':
    case 'groove':
      return tied({ sketch: tieDown((value) => turnedDrawing(step, value), sizes, told, { loose }) }); // prettier-ignore
    case 'hole': {
      const wide = step.countersink ?? step.counterbore;
      const mouth = { shape: 'circle', diameter: (wide ?? step).diameter } as const;
      const stands = isTilted(step) ? stand(step, step.at, mouth) : undefined;
      if (!stands) reach(step);
      // One that is tilted is drawn by itself, each on a plane of its own.
      const places = stands ? [[0, 0]] : step.at;
      const holes = (diameter: number | string) =>
        tieDown(
          (value) => ({
            pieces: places.map((p) => ({
              circle: [value(p[0]!), value(p[1]!)] as Place,
              diameter: value(diameter),
            })),
            guides: [],
            centre: false,
          }),
          sizes,
          told,
          { loose },
        );
      if (step.counterbore) {
        const { depth } = step.counterbore;
        drive('topDepth', (v) => v(depth));
      }
      if (step.countersink) {
        const { diameter, angle } = step.countersink;
        const deep = divided(less(half(diameter), half(step.diameter)), tangent(half(angle)));
        drive('topDepth', (v) => v(`=${written(deep)}`), deep);
        drive('topAngle', (v) => v(angle) / 2, half(angle));
      }
      return tied({
        sketch: holes(step.diameter),
        ...(wide && { top: holes(wide.diameter) }),
        ...(stands && { stands }),
      });
    }
    case 'repeat_row':
      drive('spacing', (v) => Math.abs(v(step.spacing)));
      drive('count', (v) => v(step.count));
      return tied();
    case 'repeat_circle': {
      drive('count', (v) => v(step.count));
      const spread = (v: ValueOf) => v(step.angle);
      if (spread(today) === 360) stays(spread);
      else drive('angle', spread);
      return tied();
    }
    case 'repeat_curve': {
      drive('count', (v) => v(step.count));
      // Two planes hold its middle, and one of them goes by the radius: where the bend itself is at the part's own middle.
      const { out } = waysOfBend(step.plane, step.bulges)!;
      const at = step.at ?? [0, 0];
      for (const way of [0, 1] as const) {
        const isRadius = out[way] !== 0 && sumOf(at[way]).length === 0;
        if (isRadius) drive('radius', (v) => v(step.radius));
        else stays((v) => middleOfBend([v(at[0]!), v(at[1]!)], v(step.radius), out)[way]);
      }
      // From one to the next, in degrees round the bend.
      const turn = `(${bare(step.spacing)}) / (${bare(step.radius)}) * ${180 / Math.PI}`;
      drive('turn', (v) => v(`=${turn}`), [[turn, 1]]);
      return tied();
    }
    case 'round':
      drive('radius', (v) => v(step.radius));
      return tied();
    case 'bevel':
      drive('size', (v) => v(step.size));
      return tied();
    case 'mirror':
    case 'thread':
      return tied();
  }
}
