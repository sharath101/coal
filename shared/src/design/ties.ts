import { asEquation, workOut } from './formula';
import {
  circleOf,
  guidesOf,
  piecesOf,
  turnedOutline,
  type Guide,
  type Place,
  type ValueOf,
} from './outline';
import { PLANE_AXES, type DesignSize, type DesignStep, type OutlinePiece } from './steps';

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

/** `null` stands for the part's own origin. `way`: the plane's first direction (0) or its second (1). */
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

type Values = ReadonlyMap<string, number | null>;
/** The sizes as they are, and slightly changed, each its own way: what holds for all of them holds always. */
const TRIES = 4;
const SAME = 5e-6;
const same = (a: readonly number[], b: readonly number[]) =>
  a.every((v, i) => Math.abs(v - b[i]!) < SAME * Math.max(1, Math.abs(v)));

function variants(sizes: readonly DesignSize[]): Values[] {
  return Array.from({ length: TRIES + 1 }, (_, k) => {
    const nudged = sizes.map((s, i): [string, number | null] => {
      // Never the same share twice: two sizes that are equal today must not look like one.
      const share = ((i + 1) * (k + 1) * 0.6180339887) % 1;
      return [s.name, s.value === null || k === 0 ? s.value : s.value * (1 + 0.004 * share)];
    });
    return new Map(nudged);
  });
}

const valueIn =
  (sizes: Values): ValueOf =>
  (raw) => {
    if (typeof raw === 'number') return raw;
    const r = workOut(raw, sizes);
    if (!r.ok) throw new Error(r.reason);
    return r.value;
  };

/** Finds the formula that gives a number, whatever the sizes are: a size itself first, then the step's own formulas. */
function finder(sizes: readonly DesignSize[], tries: readonly Values[], told: readonly string[]) {
  const worth = (text: string): number[] | null => {
    try {
      return tries.map((t) => valueIn(t)(`=${text}`));
    } catch {
      return null;
    }
  };
  const list = (texts: string[]) =>
    [...new Set(texts)].flatMap((text) => {
      const values = worth(text);
      return values ? [{ text, values }] : [];
    });
  const names = sizes.filter((s) => s.value !== null).map((s) => s.name);
  const own = list(names);
  const written = list(told.map((t) => t.trim().replace(/^=/, '').trim()));
  const near = [...own, ...list(names.map((n) => `${n} / 2`)), ...written];
  return {
    names: own,
    /** Null when no formula of these gives it: it is then a plain number. */
    link(values: number[]): Link | null {
      const size = own.find((c) => same(c.values, values));
      if (size) return { name: size.text, equation: asEquation(size.text) };
      const back = values.map((v) => -v);
      for (const c of near) {
        if (same(c.values, values)) return { equation: asEquation(c.text) };
        if (same(c.values, back)) return { equation: asEquation(`-(${c.text})`) };
      }
      for (const a of near) {
        for (const b of near) {
          if (same(a.values.map((v, i) => v + b.values[i]!), values)) return { equation: asEquation(`(${a.text}) + (${b.text})`) }; // prettier-ignore
          if (same(a.values.map((v, i) => v - b.values[i]!), values)) return { equation: asEquation(`(${a.text}) - (${b.text})`) }; // prettier-ignore
        }
      }
      return null;
    },
  };
}

/** One sketch as it is with one set of sizes: every point, and the radius of every whole circle. */
interface Shot {
  pieces: OutlinePiece[];
  at: Place[];
  radii: number[];
}

const apart = (p: Place, q: Place) => Math.hypot(q[0] - p[0], q[1] - p[1]);

/**
 * Ties a sketch down. Each relation and each dimension that would hold is tried in turn, the ones a
 * designer would choose first, and kept only if it pins something that was still free: so there is
 * never one too many, and in the end nothing is loose.
 */
function tie(
  draw: (value: ValueOf) => { pieces: OutlinePiece[]; guides: Guide[]; centre: boolean },
  sizes: readonly DesignSize[],
  told: readonly string[],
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
  const kind = (p: OutlinePiece) => Object.keys(p)[0];
  // A shape that turns into another one when a size changes a little is tied by plain numbers.
  const steady = others.every(
    (d) =>
      d?.pieces.length === base.pieces.length &&
      d.guides.length === base.guides.length &&
      d.pieces.every((p, i) => kind(p) === kind(base.pieces[i]!)),
  );
  const drawings = steady ? [base, ...others.map((d) => d!)] : [base];
  const find = finder(sizes, steady ? tries : tries.slice(0, 1), told);

  // The points, told apart by where they are in the drawing as it is.
  const points: SketchPoint[] = [];
  const pick: ((d: (typeof drawings)[number]) => Place)[] = [];
  const add = (p: SketchPoint, where: (d: (typeof drawings)[number]) => Place) => {
    points.push(p);
    pick.push(where);
    return points.length - 1;
  };
  const endAt = (at: Place, where: (d: (typeof drawings)[number]) => Place) => {
    const known = points.findIndex((p) => p.is === 'end' && apart(p.at, at) < SAME);
    return known >= 0 ? known : add({ at, is: 'end' }, where);
  };
  const lineOf = (d: (typeof drawings)[number], i: number) =>
    (d.pieces[i] as { line: [Place, Place] }).line;
  const arcOf = (d: (typeof drawings)[number], i: number) =>
    (d.pieces[i] as { arc: [Place, Place, Place] }).arc;
  /** Each piece by the points it hangs on: a line's ends, an arc's ends and middle, a circle's middle. */
  const hangs = base.pieces.map((p, i) => {
    if ('line' in p) {
      return {
        ends: p.line.map((at, k) => endAt(at, (d) => lineOf(d, i)[k as 0 | 1])),
        middle: -1,
      };
    }
    if ('arc' in p) {
      const middle = (d: (typeof drawings)[number]) => circleOf(arcOf(d, i)).middle;
      const ends = [0, 2].map((k) => endAt(p.arc[k]!, (d) => arcOf(d, i)[k as 0 | 2]));
      return { ends, middle: add({ at: middle(base), is: 'middle', of: i }, middle) };
    }
    const middle = (d: (typeof drawings)[number]) => (d.pieces[i] as { circle: Place }).circle;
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
  // only when it is not made of the ones already there.
  const now = shots[0]!;
  const free = points.length * 2 + circles.length;
  const state = [...now.at.flat(), ...now.radii];
  const pinned: number[][] = [];
  type Pin = (x: readonly number[]) => number;
  const spot = (x: readonly number[], p: number | null): Place =>
    p === null ? [0, 0] : [x[2 * p]!, x[2 * p + 1]!];
  const directionOf = (pin: Pin): number[] => {
    const step = 1e-4;
    const x = [...state];
    const way = state.map((v, i) => {
      x[i] = v + step;
      const up = pin(x);
      x[i] = v - step;
      const down = pin(x);
      x[i] = v;
      return (up - down) / (2 * step);
    });
    const size = Math.hypot(...way);
    return size < 1e-9 ? way.map(() => 0) : way.map((v) => v / size);
  };
  /** Takes these pins if every one of them pins something new. */
  const hold = (...pins: Pin[]): boolean => {
    const fresh: number[][] = [];
    for (const pin of pins) {
      const rest = directionOf(pin);
      let left = 0;
      // Twice, so the last digits don't add up to a direction that isn't there. Plain loops: a long
      // outline has thousands of pins to try, and nearly all of its time goes here.
      for (let turn = 0; turn < 2; turn += 1) {
        for (const p of [...pinned, ...fresh]) {
          let share = 0;
          for (let i = 0; i < free; i += 1) share += rest[i]! * p[i]!;
          for (let i = 0; i < free; i += 1) rest[i]! -= share * p[i]!;
        }
        left = Math.hypot(...rest);
        if (left < 1e-5) return false;
      }
      fresh.push(rest.map((v) => v / left));
    }
    pinned.push(...fresh);
    return true;
  };

  const radius = (x: readonly number[], i: number) => {
    const c = circles.indexOf(i);
    if (c >= 0) return x[points.length * 2 + c]!;
    return apart(spot(x, hangs[i]!.ends[0]!), spot(x, hangs[i]!.middle));
  };
  const radiusOf = (i: number) =>
    shots.map((s) => {
      const p = s.pieces[i]!;
      return 'circle' in p
        ? p.diameter / 2
        : circleOf((p as { arc: [Place, Place, Place] }).arc).radius;
    });
  const place = (p: number | null, way: 0 | 1) =>
    shots.map((s) => (p === null ? 0 : s.at[p]![way]));
  const always = (a: number[], b: number[]) => steady && same(a, b);
  const round = base.pieces.flatMap((p, i) => ('line' in p ? [] : [i]));
  const ties: Tie[] = [];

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
    round.forEach((i, k) => {
      for (const j of round.slice(k + 1)) {
        const [a, b] = [hangs[i]!.middle, hangs[j]!.middle];
        if (!always(place(a, 0), place(b, 0)) || !always(place(a, 1), place(b, 1))) continue;
        if (hold((x) => spot(x, a)[0] - spot(x, b)[0], (x) => spot(x, a)[1] - spot(x, b)[1])) ties.push({ tie: 'concentric', pieces: [i, j] }); // prettier-ignore
      }
    });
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
    round.forEach((i, k) => {
      for (const j of round.slice(k + 1)) {
        if (!always(radiusOf(i), radiusOf(j))) continue;
        if (hold((x) => radius(x, i) - radius(x, j))) ties.push({ tie: 'equal', pieces: [i, j] });
      }
    });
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
    const zero = shots.map(() => 0);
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
      for (const p of points.keys()) {
        for (let q = p + 1; q < points.length; q += 1) {
          if (!always(place(p, way), place(q, way))) continue;
          if (hold((x) => spot(x, p)[way] - spot(x, q)[way])) ties.push({ tie: 'aligned', points: [p, q], way }); // prettier-ignore
        }
      }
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
    if (hold(m.pin)) ties.push({ tie: 'distance', points: [p, q], way, value: m.values[0]!, ...link }); // prettier-ignore
  };
  const size = (i: number, link: Link | null) => {
    const whole = 'circle' in base.pieces[i]!;
    if (hold((x) => radius(x, i))) {
      const value = radiusOf(i)[0]! * (whole ? 2 : 1);
      ties.push({ tie: whole ? 'diameter' : 'radius', piece: i, value, ...link });
    }
  };
  const across = (i: number) => radiusOf(i).map((r) => ('circle' in base.pieces[i]! ? 2 * r : r));
  if (steady) {
    for (const s of find.names) {
      const link = find.link(s.values);
      for (const i of round) if (same(across(i), s.values)) size(i, link);
      for (const way of [0, 1] as const) {
        const list = stops[way]!;
        list.forEach((q, k) => {
          for (const p of list.slice(k + 1)) {
            if (same(measure(p!, q, way).values, s.values)) distance(p!, q, way, link);
          }
        });
      }
    }
  }
  for (const linked of steady ? [true, false] : [false]) {
    for (const i of round) {
      const link = linked ? find.link(across(i)) : null;
      if (link || !linked) size(i, link);
    }
    for (const way of [0, 1] as const) {
      for (const p of linked ? stops[way]!.slice(1) : points.keys()) {
        if (Math.abs(place(p, way)[0]!) < SAME) continue;
        const link = linked ? find.link(measure(p!, null, way).values) : null;
        if (link || !linked) distance(p!, null, way, link);
      }
    }
  }
  // What is left is at the origin by chance only, in a shape that is not steady.
  for (const way of [0, 1] as const) {
    for (const p of points.keys()) {
      if (Math.abs(place(p, way)[0]!) < SAME && hold((x) => spot(x, p)[way])) {
        ties.push({ tie: 'aligned', points: [p, null], way });
      }
    }
  }
  if (pinned.length !== free)
    throw new Error(`A sketch is left loose: ${pinned.length} of ${free}`);
  return {
    pieces: base.pieces.map((p, i) => (base.centre && i === 0 ? { ...p, centre: true } : p)),
    points,
    ties,
  };
}

type Outline = Extract<DesignStep, { do: 'pull' }>['outline'];

/** Every formula written in a part of a step. */
const formulasIn = (part: unknown): string[] =>
  typeof part === 'string'
    ? part.trim().startsWith('=')
      ? [part]
      : []
    : part && typeof part === 'object'
      ? Object.values(part).flatMap(formulasIn)
      : [];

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
  /** What drives the numbers of the feature itself, by what they are. */
  links: Record<string, Link>;
}

/** How a step is tied to the sizes. Only for a design that passed every check. */
export function tiesOf(step: DesignStep, sizes: readonly DesignSize[]): Tied {
  const tries = variants(sizes);
  const told = formulasIn(step);
  const links: Record<string, Link> = {};
  const link = (key: string, of: (value: ValueOf) => number) => {
    const values = tries.map((t) => of(valueIn(t)));
    const found = finder(sizes, tries, told).link(values);
    if (found) links[key] = found;
  };
  const reach = (s: { from: number | string; to: number | string }) => {
    link('depth', (v) => Math.abs(v(s.to) - v(s.from)));
    if (s.from !== 0) link('level', (v) => Math.abs(v(s.from)));
  };
  const outline = (o: Outline, plane: Parameters<typeof piecesOf>[0]) =>
    tie(
      (value) => ({ pieces: piecesOf(plane, o, value), guides: guidesOf(o, value), centre: false }),
      sizes,
      [...told, ...ofBand(o)],
    );
  switch (step.do) {
    case 'pull':
    case 'cut':
      reach(step);
      return { sketch: outline(step.outline, step.plane), links };
    case 'spin':
    case 'groove':
      return { sketch: tie((value) => turnedDrawing(step, value), sizes, told), links };
    case 'hole': {
      reach(step);
      const holes = (diameter: number | string) =>
        tie(
          (value) => ({
            pieces: step.at.map((p) => ({
              circle: [value(p[0]!), value(p[1]!)] as Place,
              diameter: value(diameter),
            })),
            guides: [],
            centre: false,
          }),
          sizes,
          told,
        );
      const wide = step.countersink ?? step.counterbore;
      if (step.counterbore) {
        const { depth } = step.counterbore;
        link('topDepth', (v) => v(depth));
      }
      return { sketch: holes(step.diameter), ...(wide && { top: holes(wide.diameter) }), links };
    }
    case 'repeat_row':
      link('spacing', (v) => Math.abs(v(step.spacing)));
      link('count', (v) => v(step.count));
      return { links };
    case 'repeat_circle':
    case 'repeat_curve':
      link('count', (v) => v(step.count));
      if (step.do === 'repeat_curve') {
        link('radius', (v) => v(step.radius));
        // From one to the next, in degrees round the bend.
        told.push(`=(${bare(step.spacing)}) / (${bare(step.radius)}) * ${180 / Math.PI}`);
        link('turn', (v) => (v(step.spacing) / v(step.radius)) * (180 / Math.PI));
      }
      return { links };
    case 'round':
      link('radius', (v) => v(step.radius));
      return { links };
    case 'bevel':
      link('size', (v) => v(step.size));
      return { links };
    case 'mirror':
    case 'thread':
      return { links };
  }
}
