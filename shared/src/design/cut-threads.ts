import type { OtherFace, PartShape, PartThread, RoundFace } from './shape';
import { cross, dot, near, plus, times, type Place3 } from './vectors';
import { mm, threadName } from './words';

/**
 * Threads that are really cut into a part (docs/drawings.md#threads). Designers model them: faces that
 * wind like a screw, and the shaft or the hole they are cut into left in many small pieces. Here the
 * pieces are put together again, so that every other rule sees a plain shaft or hole, and the winding
 * faces become what a drawing says of them: a thread, by its name.
 */

/** A thread on a part: one that is marked, or one that is really cut. */
export interface Thread extends PartThread {
  cut?: {
    /** It goes as far as the shaft or the hole it is in. */
    whole: boolean;
    /** How far it gets in one turn. */
    lead: number;
    /** Its two ends, on the line it winds round. */
    from: Place3;
    to: Place3;
    /** A place half-way along it that is on top of it and not in its groove, on the side that lies `way`. */
    top(way: Place3): Place3;
    /** Where its edges end: corners that can be measured to, where a winding edge can't. */
    corners: Place3[];
  };
}

type Winds = NonNullable<OtherFace['winds']>;
type Winding = OtherFace & { winds: Winds };
type Line = Pick<RoundFace, 'on' | 'along'>;

const least = (values: readonly number[]) => Math.min(...values);
const most = (values: readonly number[]) => Math.max(...values);

function isOneLine(a: Line, b: Line): boolean {
  const off = plus(a.on, times(b.on, -1));
  return (
    a.along.every((v, k) => near(v, b.along[k]!)) &&
    Math.hypot(...plus(off, times(a.along, -dot(off, a.along)))) < 5e-3
  );
}

const radiiOf = ({ edges }: Winds) => edges.map(([r]) => r);

/** The sides of one thread belong together: round one line, as steep, and beside each other. */
function threadsIn(faces: readonly Winding[]): Winding[][] {
  const all: Winding[][] = [];
  for (const f of [...faces].sort((a, b) => a.winds.reach[0] - b.winds.reach[0])) {
    const { winds } = f;
    const own = all.find((thread) =>
      thread.some(
        ({ winds: w }) =>
          isOneLine(w, winds) &&
          Math.abs(w.pitch - winds.pitch) < 0.02 * Math.abs(w.pitch) &&
          winds.reach[0] < w.reach[1] + Math.abs(w.pitch) &&
          least(radiiOf(winds)) < most(radiiOf(w)) + 0.05 &&
          most(radiiOf(winds)) > least(radiiOf(w)) - 0.05,
      ),
    );
    if (own) own.push(f);
    else all.push([f]);
  }
  return all;
}

/**
 * Where the top of a thread is, on the side of its line that lies `way`: the ridge that is nearest to
 * the middle of it.
 */
function topOf(thread: readonly Winding[], level: number, middle: number, way: Place3): Place3 {
  const { along, on, zero, pitch } = thread[0]!.winds;
  const lead = Math.abs(pitch);
  // A ridge stands between two edges of the groove: the first is what the longest edge says.
  const [one, ...others] = thread
    .flatMap((f) => f.winds.edges.filter(([r]) => Math.abs(r - level) < 0.01).slice(0, 1))
    .map(([, phase]) => phase);
  const by = (others[0] ?? one ?? 0) - (one ?? 0);
  // Round the turn the short way: the ridge is narrower than the groove.
  const ridge = (one ?? 0) + (by - Math.round(by)) / 2;
  const turn = Math.atan2(dot(way, cross(along, zero)), dot(way, zero));
  const first = ridge * lead + (pitch * turn) / (2 * Math.PI);
  const at = first + Math.round((middle - first) / lead) * lead;
  return plus(plus(on, times(along, at - dot(on, along))), times(way, level));
}

// ----- What it is called

/** The metric threads there are (ISO 261): how wide, and the coarsest pitch each has. */
const METRIC: readonly (readonly [number, number])[] = [
  [1, 0.25],
  [1.2, 0.25],
  [1.4, 0.3],
  [1.6, 0.35],
  [1.8, 0.35],
  [2, 0.4],
  [2.5, 0.45],
  [3, 0.5],
  [3.5, 0.6],
  [4, 0.7],
  [5, 0.8],
  [6, 1],
  [7, 1],
  [8, 1.25],
  [9, 1.25],
  [10, 1.5],
  [11, 1.5],
  [12, 1.75],
  [14, 2],
  [15, 1.5],
  [16, 2],
  [17, 1.5],
  [18, 2.5],
  [20, 2.5],
  [22, 2.5],
  [24, 3],
  [25, 2],
  [26, 1.5],
  [27, 3],
  [28, 2],
  [30, 3.5],
  [32, 2],
  [33, 3.5],
  [35, 1.5],
  [36, 4],
  [38, 1.5],
  [39, 4],
  [40, 3],
  [42, 4.5],
  [45, 4.5],
  [48, 5],
  [50, 3],
  [52, 5],
  [56, 5.5],
  [60, 5.5],
  [64, 6],
];
const PITCHES = [
  0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.6, 0.7, 0.75, 0.8, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4,
  4.5, 5, 5.5, 6,
];
/** How far off the standard width a cut one may be: a shaft is turned a little small, a hole drilled a little large. */
const CLOSE = 0.025;

/**
 * How many threads wind beside each other, and whether its sides stand as those of a metric thread do.
 * `bottom`: how far from the line the bottom of the groove is, and `top` what stands on either side.
 */
function profileOf(thread: readonly Winding[], bottom: number, top: number) {
  const apart = (a: number, b: number) => {
    const by = Math.abs(a - b);
    return Math.min(by, 1 - by);
  };
  const isAt = (r: number, level: number) => Math.abs(r - level) < 0.01;
  const phases: number[] = [];
  for (const [r, phase] of thread.flatMap((f) => f.winds.edges))
    if (isAt(r, bottom) && !phases.some((p) => apart(p, phase) < 0.03)) phases.push(phase);
  // The bottom of a groove is a strip with two edges, or a sharp line.
  const hasStrip = thread.some((f) => radiiOf(f.winds).every((r) => isAt(r, bottom)));
  const steep = thread.flatMap(({ winds: { edges, pitch } }) => {
    const [a, b] = [bottom, top].map((level) => edges.find(([r]) => isAt(r, level)));
    return a && b ? [(apart(a[1], b[1]) * Math.abs(pitch)) / Math.abs(top - bottom)] : [];
  });
  return {
    starts: Math.max(1, Math.round(phases.length / (hasStrip ? 2 : 1))),
    isMetric: steep.length > 0 && steep.every((s) => Math.abs(s - Math.tan(Math.PI / 6)) < 0.04),
  };
}

/**
 * What a drawing calls it. A metric name says what is measured: its width, its pitch and its sides fit
 * the standard. Any other thread, as most bone screws have, is told by its own numbers.
 */
function nameOf(thread: readonly Winding[], low: number, high: number, outside: boolean): string {
  const [{ winds }] = thread as [Winding];
  const { starts, isMetric } = outside
    ? profileOf(thread, low, high)
    : profileOf(thread, high, low);
  const lead = Math.abs(winds.pitch);
  const wide = 2 * high;
  const hand = winds.pitch < 0 ? ' LH' : '';
  const pitch = PITCHES.find((p) => Math.abs(p - lead) < 0.01 * p);
  const [size] = METRIC.filter(([d, p]) => Math.abs(wide - d) < CLOSE * d && pitch && pitch <= p)
    .map(([d]) => d)
    .sort((a, b) => Math.abs(a - wide) - Math.abs(b - wide));
  if (starts === 1 && isMetric && size && pitch) {
    return `${threadName({ diameter: size, pitch })}${hand}`;
  }
  const own = `Ø${wide.toFixed(2)} × ${mm(lead / starts)} PITCH${hand}`;
  return starts > 1 ? `${own}, ${starts} STARTS` : own;
}

/** How wide a thread is by its name: `M8 × 1.25` is 8. Half of it, as a shaft is told. */
export function radiusByName(name: string): number | null {
  const wide = /^(?:M|Ø)(\d+(?:\.\d+)?)/.exec(name.trim())?.[1];
  return wide === undefined ? null : Number(wide) / 2;
}

/** Those that end somewhere on their shaft or in their hole: how far they go is for the designer to say. */
export const openThreads = (threads: readonly Thread[]): Thread[] =>
  threads.filter((t) => t.cut && !t.cut.whole);

// ----- The plain part

const spanOf = (faces: readonly RoundFace[]): [number, number] => [
  least(faces.map((f) => f.ends[0][0])),
  most(faces.map((f) => f.ends[1][0])),
];

/** The other pieces of the same face too: those that go on from the ones that are known. */
function withOthers(known: readonly RoundFace[], alike: readonly RoundFace[]): RoundFace[] {
  const own = new Set(known);
  for (let before = 0; before < own.size;) {
    before = own.size;
    const [from, to] = spanOf([...own]);
    for (const f of alike) if (f.ends[0][0] < to + 1e-3 && f.ends[1][0] > from - 1e-3) own.add(f);
  }
  return [...own];
}

/** Pieces of one face that turns round a line, as the whole face it was. */
function wholeFace(pieces: readonly RoundFace[]): RoundFace {
  const [first] = pieces as [RoundFace, ...RoundFace[]];
  const ends = pieces.flatMap((p) => p.ends).sort((a, b) => a[0] - b[0]);
  const [from, to] = [ends[0]!, ends.at(-1)!];
  const { on, along } = first;
  const radius = Math.max(from[1], to[1]);
  const places = [from, to].flatMap(([at]) => {
    const middle = plus(on, times(along, at - dot(on, along)));
    // How far a circle round the line reaches along X, Y and Z.
    const by = along.map((n) => radius * Math.sqrt(Math.max(0, 1 - n * n))) as Place3;
    return [plus(middle, by), plus(middle, times(by, -1))];
  });
  const box = (pick: (values: readonly number[]) => number) =>
    [0, 1, 2].map((k) => pick(places.map((p) => p[k]!))) as Place3;
  return {
    ...first,
    ends: [from, to],
    middle: [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2],
    turn: 360,
    min: box(least),
    max: box(most),
  };
}

/** Whether two tapers are pieces of one: as steep, and round one line. */
function isOneTaper(a: RoundFace, b: RoundFace): boolean {
  const line = ({ ends: [[x, r], [y, s]] }: RoundFace) => {
    const steep = (s - r) / (y - x || 1);
    return [steep, r - steep * x] as const;
  };
  const [[m, n], [p, q]] = [line(a), line(b)];
  const at = a.middle[0];
  return a.outside === b.outside && Math.abs(m - p) < 0.01 && Math.abs(m * at + n - p * at - q) < 5e-3; // prettier-ignore
}

/** The part as it was before its threads were cut, and those threads by their names. */
export function withoutThreads(shape: PartShape): { shape: PartShape; threads: Thread[] } {
  const winding = shape.others.filter((f): f is Winding => !!f.winds);
  if (winding.length === 0) return { shape, threads: [] };
  const beside = new Map<number, Set<number>>();
  for (const { of } of shape.seams)
    for (const [a, b] of [of, [of[1], of[0]] as const])
      beside.set(a, (beside.get(a) ?? new Set()).add(b));
  const touches = (id: number, ids: ReadonlySet<number>) =>
    [...(beside.get(id) ?? [])].some((other) => ids.has(other));

  const gone = new Set<number>();
  /** The face that each piece is one of. */
  const whole = new Map<number, RoundFace>();
  const threads: Thread[] = [];
  for (const thread of threadsIn(winding)) {
    const [{ winds }] = thread as [Winding];
    const radii = thread.flatMap((f) => radiiOf(f.winds));
    const [low, high] = [least(radii), most(radii)];
    const own = new Set(thread.map((f) => f.id));
    const onLine = shape.rounds.filter((f) => isOneLine(f, winds));
    // What is left of the shaft stands on top of the thread; in a hole it is what is nearest to the middle.
    const isTop = (f: RoundFace) =>
      f.kind === 'cylinder' && Math.abs(f.middle[1] - (f.outside ? high : low)) < 5e-3;
    const tops = onLine.filter((f) => isTop(f) && touches(f.id, own));
    if (tops.length === 0) continue;
    const outside = tops.filter((f) => f.outside).length > tops.length / 2;
    const pieces = withOthers(
      tops.filter((f) => f.outside === outside),
      onLine.filter((f) => isTop(f) && f.outside === outside),
    );
    const shaft = wholeFace(pieces);
    for (const p of pieces) whole.set(p.id, shaft);
    // A bevel at its end is in pieces too.
    const tapers = onLine.filter((f) => f.kind === 'cone' && f.outside === outside);
    for (const f of tapers) {
      if (whole.has(f.id) || !touches(f.id, own) || f.turn > 359) continue;
      const parts = withOthers([f], tapers.filter((t) => isOneTaper(f, t))); // prettier-ignore
      const taper = wholeFace(parts);
      for (const p of parts) whole.set(p.id, taper);
    }
    // Where the groove begins or stops short it ends on small faces of its own, between its bottom and
    // its top. A wall square to the line is none of them, nor what turns round it: a neck, a bevel.
    const lead = Math.abs(winds.pitch);
    const reach = [least(thread.map((f) => f.winds.reach[0])), most(thread.map((f) => f.winds.reach[1]))] as const; // prettier-ignore
    const isInGroove = ({ min, max }: Pick<RoundFace, 'min' | 'max'>) => {
      const middle = times(plus(min, max), 0.5);
      const at = dot(middle, winds.along);
      const r = Math.hypot(...plus(plus(middle, times(winds.on, -1)), times(winds.along, dot(winds.on, winds.along) - at))); // prettier-ignore
      return (
        Math.hypot(...plus(max, times(min, -1))) < 3 * lead &&
        r > low - 0.05 &&
        r < high + 0.05 &&
        at > reach[0] - 2 * lead &&
        at < reach[1] + 2 * lead
      );
    };
    for (const f of [...shape.flats, ...shape.others, ...shape.rounds]) {
      if (own.has(f.id) || whole.has(f.id) || !isInGroove(f)) continue;
      const turnsRoundIt = 'on' in f && isOneLine(f, winds);
      const isWall = 'looks' in f && Math.abs(dot(f.looks, winds.along)) > 0.99;
      if (!turnsRoundIt && !isWall) gone.add(f.id);
    }
    for (const id of own) gone.add(id);

    const [from, to] = [shaft.ends[0][0], shaft.ends[1][0]];
    const place = (at: number) => plus(winds.on, times(winds.along, at - dot(winds.on, winds.along))); // prettier-ignore
    const starts = reach[0] < from + lead ? from : to;
    threads.push({
      name: nameOf(thread, low, high, outside),
      middle: place(starts),
      radius: shaft.middle[1],
      long: null,
      cut: {
        whole: reach[0] < from + lead && reach[1] > to - lead,
        lead,
        from: place(Math.max(from, reach[0])),
        to: place(Math.min(to, reach[1])),
        corners: shape.seams.flatMap((s) => (s.of.some((id) => own.has(id)) ? [s.from, s.to] : [])),
        top: (way) =>
          topOf(thread, shaft.middle[1], (Math.max(from, reach[0]) + Math.min(to, reach[1])) / 2, way), // prettier-ignore
      },
    });
  }

  const nameOfFace = (id: number) => whole.get(id)?.id ?? id;
  const seams = shape.seams.flatMap((s) => {
    const [a, b] = s.of.map(nameOfFace) as [number, number];
    return a === b || gone.has(a) || gone.has(b) ? [] : [{ ...s, of: [a, b] as [number, number] }];
  });
  const corners = new Map(
    seams
      .filter((s) => s.runs === 'line')
      .flatMap((s) => [s.from, s.to].map((p) => [String(p), p] as const)),
  );
  const stays = (f: { id: number }) => !gone.has(f.id);
  return {
    shape: {
      ...shape,
      flats: shape.flats.filter(stays),
      others: shape.others.filter(stays),
      rounds: shape.rounds.filter(stays).flatMap((f) => {
        const own = whole.get(f.id);
        return !own ? [f] : own.id === f.id ? [own] : [];
      }),
      seams,
      corners: [...corners.values()],
    },
    threads,
  };
}
