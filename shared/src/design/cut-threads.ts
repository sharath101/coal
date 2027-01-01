import { arcOf, type FlatFace, type OtherFace, type PartShape, type PartThread, type RoundFace } from './shape'; // prettier-ignore
import { INCH, machineThread, TRIANGLE } from './thread-standards';
import { cross, dot, near, plus, SAME, times, type Place3 } from './vectors';
import { mm } from './words';

/**
 * Threads that are really cut into a part (docs/drawings.md#threads). Designers model them, and COAL cuts
 * them: faces that wind like a screw, and the shaft or the hole they are cut into left in many small
 * pieces. Here the pieces are put together again, so that every other rule sees a plain shaft or hole, and
 * the winding faces become what a drawing says of them: a thread, by its name. Every program writes such
 * faces in its own way, in one piece or in hundreds. So a face is told by what it is, and none is counted.
 */

/**
 * A thread on a part: one that is marked, or one that is really cut. What only winds like one has no name: an oil
 * groove, the flutes of a drill, a knurl, a spring cut out of a tube. By a name the workshop would cut a thread.
 */
export interface Thread extends PartThread {
  cut?: {
    /** The ends of the shaft or the hole it is in, and its own two, on the line it winds round. */
    on: [Place3, Place3];
    from: Place3;
    to: Place3;
    /** Those of its own that are somewhere on its shaft or in its hole, and not where that ends too. */
    stops: Place3[];
    /**
     * A place on top of it and not in its groove, on the side that lies `way`: as near as there is one to a
     * place on its line, or else half-way along what it has of its first shaft.
     */
    top(way: Place3, by?: Place3): Place3;
    /** Where its edges end: corners that can be measured to, where a winding edge can't. */
    corners: Place3[];
  };
}

type Winds = NonNullable<OtherFace['winds']>;
type Winding = OtherFace & { winds: Winds };
type Line = Pick<RoundFace, 'on' | 'along'>;

const least = (values: readonly number[]) => Math.min(...values);
const most = (values: readonly number[]) => Math.max(...values);

/** How far along a line a place is, and how far from it. */
function beside(p: Place3, { on, along }: Line): Spot {
  const at = dot(p, along);
  return [at, Math.hypot(...plus(plus(p, times(on, -1)), times(along, dot(on, along) - at)))];
}
const isOneLine = (a: Line, b: Line): boolean =>
  a.along.every((v, k) => near(v, b.along[k]!)) && beside(a.on, b)[1] < 5e-3;

const radiiOf = ({ edges, off }: Winds) => [...edges.map(([r]) => r), ...(off ?? [])];

/** Whether faces wind round one line, and as steeply. */
const windAlike = (a: Winds, b: Winds): boolean =>
  isOneLine(a, b) && Math.abs(a.pitch - b.pitch) < 0.02 * Math.abs(a.pitch);
/** Whether they lie beside each other: along that line, and in how far from it they are. */
const areBeside = (a: Winds, b: Winds): boolean =>
  b.reach[0] < a.reach[1] + SAME &&
  least(radiiOf(b)) < most(radiiOf(a)) + 0.05 &&
  most(radiiOf(b)) > least(radiiOf(a)) - 0.05;

/** The sides of one thread belong together: they wind alike, and beside each other. */
function threadsIn(faces: readonly Winding[]): Winding[][] {
  const all: Winding[][] = [];
  for (const f of [...faces].sort((a, b) => a.winds.reach[0] - b.winds.reach[0])) {
    const { winds } = f;
    const [own, ...linked] = all.filter((thread) =>
      thread.some(({ winds: w }) => windAlike(w, winds) && areBeside(w, winds)),
    );
    if (!own) all.push([f]);
    else {
      // It can be what two that seemed apart have between them, as the foot of a side is.
      own.push(f, ...linked.flat());
      for (const other of linked) all.splice(all.indexOf(other), 1);
    }
  }
  return all;
}

/** A thread as it is found on a part, with all its starts: the groove, and what it is cut into. */
interface Groove {
  faces: Winding[];
  /** How near to its line it gets, and how far from it; and from where to where along that. */
  low: number;
  high: number;
  reach: readonly [number, number];
  /** It is on a shaft, and not in a hole. */
  outside: boolean;
  /** What is left of its shaft or its hole: that is on top of it, and in a hole nearest to the middle. */
  tops: RoundFace[];
}
const topOn = ({ outside, low, high }: Groove) => (outside ? high : low);
/**
 * How near to the end of its shaft a thread counts as going there, as a share of its pitch: COAL stops one a
 * tenth before a wall. Any other says how long it is.
 */
const AT_THE_END = 0.3;

// ----- Places in a turn: each is a share of how far one turn gets

const share = (n: number) => n - Math.floor(n);
const apart = (a: number, b: number) => Math.min(share(a - b), share(b - a));
const isAt = (r: number, level: number) => Math.abs(r - level) < 0.01;

/**
 * An edge at the top of a thread: where in a turn it is, and how the side under it leans, as an angle to one
 * side or the other.
 */
interface Rim {
  phase: number;
  leans: number;
}
const leanAlike = (a: Rim, b: Rim) => Math.abs(a.leans - b.leans) < 0.05;
/** Neither of its sides leans, as in a square thread. */
const isUpright = (a: Rim) => Math.abs(a.leans) < 0.025;
/** The two edges of a thin ridge are close together: they lean to different sides. */
const isOneRim = (a: Rim, b: Rim) =>
  leanAlike(a, b) && apart(a.phase, b.phase) < (isUpright(a) ? 0.012 : 0.03);

/**
 * The edges at the top of a thread, each once; and how far each of its sides goes along for every millimetre
 * it goes out.
 */
function rimsOf(g: Groove): { rims: Rim[]; sides: number[] } {
  const rims: Rim[] = [];
  const sides: number[] = [];
  for (const { edges, pitch } of g.faces.map((f) => f.winds)) {
    // The first of them goes round most, and says it best. Where a side comes out of the part it may be the
    // only one that is left: that tells nothing.
    const [upper, other] = edges.filter(([r]) => isAt(r, topOn(g)));
    const lower = edges.find(([r]) => !isAt(r, topOn(g)));
    if (!upper || (!lower && !other)) continue;
    const by = lower ? (share(upper[1] - lower[1] + 0.5) - 0.5) * Math.abs(pitch) : 0;
    const out = lower ? Math.abs(upper[0] - lower[0]) : 1;
    if (lower) sides.push(Math.abs(by) / out);
    // A whole groove in one face has both.
    for (const [, phase] of lower ? [upper] : [upper, other!]) {
      const rim = { phase, leans: Math.atan2(by, out) };
      if (!rims.some((r) => isOneRim(r, rim))) rims.push(rim);
    }
  }
  return { rims, sides };
}

/** Whether a face is of the shaft, or of the hole, that a thread is cut into. */
const isTop = (f: RoundFace, g: Pick<Groove, 'low' | 'high'>) =>
  f.kind === 'cylinder' && Math.abs(f.middle[1] - (f.outside ? g.high : g.low)) < 5e-3;

/**
 * The threads that are cut into a part. One that goes on behind a ring, a window or a bore that was cut
 * through it is one thread all the same: its edges stand where they would have without that, and nothing of
 * its shaft or its hole is between.
 */
function groovesIn(
  winding: readonly Winding[],
  { rounds, flats }: PartShape,
  isBeside: (f: { id: number }, faces: ReadonlySet<number>) => boolean,
): Groove[] {
  const found = threadsIn(winding).flatMap((faces): Groove[] => {
    const [{ winds }] = faces as [Winding];
    const own = new Set(faces.map((f) => f.id));
    const radii = faces.flatMap((f) => radiiOf(f.winds));
    const [low, high] = [least(radii), most(radii)];
    const tops = rounds.filter(
      (f) => isOneLine(f, winds) && isTop(f, { low, high }) && isBeside(f, own),
    );
    const outside = tops.filter((f) => f.outside).length > tops.length / 2;
    const reach = [least(faces.map((f) => f.winds.reach[0])), most(faces.map((f) => f.winds.reach[1]))] as const; // prettier-ignore
    return tops.length === 0 ? [] : [{ faces, low, high, reach, outside, tops }];
  });
  const goesOn = (a: Groove, b: Groove): boolean => {
    const [p, q] = [a, b].map((g) => g.faces[0]!.winds) as [Winds, Winds];
    const isAsDeep = Math.abs(a.low - b.low) < 0.05 && Math.abs(a.high - b.high) < 0.05;
    if (a.outside !== b.outside || !isAsDeep || !windAlike(p, q)) return false;
    const [rims, others] = [a, b].map((g) => rimsOf(g).rims) as [Rim[], Rim[]];
    if (!others.every((r) => rims.some((o) => isOneRim(o, r)))) return false;
    const [from, to] = [a.reach[1], b.reach[0]];
    // What stands there gets as far out as the shaft, or in a hole as far in: its own wall, or a collar.
    const stands = (f: RoundFace) =>
      f.outside === a.outside &&
      isOneLine(f, p) &&
      [...f.ends, f.middle].every(([, r]) => (a.outside ? r > a.high - 5e-3 : r < a.low + 5e-3)) &&
      Math.min(f.ends[1][0], to) - Math.max(f.ends[0][0], from) > AT_THE_END * measuredOf(a).pitch;
    // The floor of a hole, or the side of a collar, looks back at the thread. The walls of a ring look into it.
    const closes = ({ min, looks, rings }: FlatFace) => {
      const at = dot(min, p.along);
      const isOnLine = Math.abs(dot(looks, p.along)) > 0.99 && rings.some((r) => beside(r.middle, p)[1] < 5e-3); // prettier-ignore
      return isOnLine && at > from - SAME && at < to + SAME && (at - (from + to) / 2) * dot(looks, p.along) > 0; // prettier-ignore
    };
    return !rounds.some(stands) && !flats.some(closes);
  };
  const all: Groove[] = [];
  for (const g of found) {
    const before = all.find((o) => goesOn(o, g));
    if (!before) all.push(g);
    else {
      before.faces = [...before.faces, ...g.faces];
      before.tops = [...before.tops, ...g.tops];
      [before.low, before.high] = [Math.min(before.low, g.low), Math.max(before.high, g.high)];
      before.reach = [before.reach[0], Math.max(before.reach[1], g.reach[1])];
    }
  }
  return all;
}

/** Where round its line a way lies, in turns, counted the way a thread winds. */
function turnTo({ along, zero, pitch }: Winds, way: Place3): number {
  const turn = Math.atan2(dot(way, cross(along, zero)), dot(way, zero)) / (2 * Math.PI);
  return Math.sign(pitch) * turn;
}

/**
 * What there is from each edge at the top of a thread to the next: a ridge and a groove, in turn. `left`: how many
 * of the pieces that are left of its shaft are there. `leans`: more than nothing where its two sides lean as those of
 * a ridge do, which gets wider towards its foot, and less for a groove.
 */
function betweenRims(g: Groove) {
  const [{ winds }] = g.faces as [Winding];
  const rims = rimsOf(g).rims.sort((a, b) => a.phase - b.phase);
  const pieces = g.tops.map((f) => f.middle[0] / Math.abs(winds.pitch) - turnTo(winds, f.side));
  return rims.map(({ phase: from, leans }, i) => {
    const next = rims[i + 1] ?? { phase: rims[0]!.phase + 1, leans: rims[0]!.leans };
    const wide = next.phase - from;
    const left = pieces.filter((at) => share(at - from) < wide).length;
    return { from, wide, left, leans: leans - next.leans };
  });
}

/** Whether what winds is a thread, and nothing that only looks like one. */
function isThread(g: Groove): boolean {
  // The flutes of a drill and a knurl climb steeper than 45 degrees, and a spring is cut right through its wall.
  const isSteep = Math.abs(g.faces[0]!.winds.pitch) > 2 * Math.PI * g.high;
  if (isSteep || g.tops.some((f) => f.outside !== g.outside)) return false;
  // Beside an oil groove most of the wall is left. The ridges of a thread are no wider than its grooves: one with
  // sides that stand upright has both as wide, and a tenth of its pitch is left for whatever is made a little off ⚠.
  const all = betweenRims(g);
  const sum = (n: number, what: 'wide' | 'left' | 'leans') =>
    all.reduce((s, one, i) => s + (i % 2 === n ? one[what] : 0), 0);
  const wider = sum(0, 'wide') > sum(1, 'wide') ? 0 : 1;
  if (all.length % 2 > 0 || sum(wider, 'wide') < 0.6) return true;
  // Those are its ridges where they lean as ridges do, and what is left of the shaft doesn't lie elsewhere. Upright
  // sides tell nothing: then nearly all that is left has to be there, and it has to be enough to tell by.
  const [leans, there, elsewhere] = [sum(wider, 'leans'), sum(wider, 'left'), sum(1 - wider, 'left')]; // prettier-ignore
  const isRidge = Math.abs(leans) > 0.05 ? leans > 0 && there >= elsewhere : there > 3 && there > 3 * elsewhere; // prettier-ignore
  return !isRidge;
}

/**
 * Where the top of a thread is, on the side of its line that lies `way`: the ridge that is nearest to a
 * place on that line.
 */
function topOf(g: Groove, way: Place3, by: number): Place3 {
  const [{ winds }] = g.faces as [Winding];
  const { along, on } = winds;
  const lead = Math.abs(winds.pitch);
  // The ridge is the narrower one. Where both are as wide, as in a square thread, what is left of the shaft tells:
  // it is on the ridges.
  const [ridge = { from: 0, wide: 0 }] = betweenRims(g).sort((a, b) =>
    near(a.wide, b.wide) ? b.left - a.left : a.wide - b.wide,
  );
  const first = (ridge.from + ridge.wide / 2 + turnTo(winds, way)) * lead;
  const at = first + Math.round((by - first) / lead) * lead;
  return plus(plus(on, times(along, at - dot(on, along))), times(way, topOn(g)));
}

// ----- What it is called

/** A thread by what can be measured of it: on the part, or as its steps have it. */
export interface MeasuredThread {
  /** Its steps told it: then it has just these numbers, and is no other thread that is nearly the same. */
  isTold?: true;
  wide: number;
  /** From one ridge to the next, and how many of them wind side by side. */
  pitch: number;
  starts: number;
  left: boolean;
  inside: boolean;
  /** How wide it is over the bottom of its groove, in a hole over its ridges. Left out when nobody knows. */
  core?: number;
  /** How far each side goes along for every millimetre it goes out. None when nobody knows. */
  sides: readonly number[];
}

/** How far off the standard width a cut one may be: a shaft is turned a little small, a hole drilled a little large. */
export const CLOSE = 0.025;

/**
 * What a drawing calls a thread. A machine thread goes by its name, when what is measured fits it: its
 * width, its pitch and its sides. Any other, as most bone screws have, is told by its own numbers, and
 * its core is one of them: how strong the screw is hangs on it.
 */
export function nameOnSheet(t: MeasuredThread): string {
  const { wide, pitch, core } = t;
  const winds = `${t.left ? ' LH' : ''}${t.starts > 1 ? `, ${t.starts} STARTS` : ''}`;
  const deep = core === undefined ? '' : `, CORE Ø${core.toFixed(2)}`;
  const isMachine = t.sides.length > 0 && t.sides.every((s) => Math.abs(s - Math.tan(Math.PI / 6)) < 0.04); // prettier-ignore
  const measured = t.isTold ? undefined : { inside: t.inside, within: CLOSE };
  const known = isMachine ? machineThread({ diameter: wide, pitch }, measured) : undefined;
  if (!known) return `Ø${wide.toFixed(2)} × ${mm(pitch)} PITCH${winds}${deep}`;
  // On a shaft the name says the core too, from what a round bottom leaves to what a flat one does: a core
  // that is another is said beside it. Of a hole it is how wide that is drilled, which stands before the name.
  const thinnest = Math.min(wide, known.diameter) - ((17 / 12) * TRIANGLE + 0.05) * pitch;
  const thickest = Math.max(wide, known.diameter) - ((5 / 4) * TRIANGLE - 0.05) * pitch;
  const isUsual = t.inside || core === undefined || (core > thinnest && core < thickest);
  return `${known.name}${winds}${isUsual ? '' : deep}`;
}

/** What is measured of a cut thread. */
function measuredOf(g: Groove): MeasuredThread {
  const { pitch } = g.faces[0]!.winds;
  const { rims, sides } = rimsOf(g);
  // Every groove has two edges at its top. Of a thread that is less than a turn long some of them are not
  // there: then those that lean alike are counted, for each groove has one of these.
  const isShort = g.reach[1] - g.reach[0] < Math.abs(pitch);
  const alike = rims.map(
    (r) => rims.filter((o) => leanAlike(o, r)).length / (isUpright(r) ? 2 : 1),
  );
  const starts = Math.max(1, isShort ? Math.ceil(most([0, ...alike])) : Math.round(rims.length / 2)); // prettier-ignore
  return { wide: 2 * g.high, pitch: Math.abs(pitch) / starts, starts, left: pitch < 0, inside: !g.outside, core: 2 * g.low, sides }; // prettier-ignore
}

/** How wide a thread is by its name: `M8 × 1.25` is 8. Half of it, as a shaft is told. */
export function radiusByName(name: string): number | null {
  const inch = INCH.find(([own]) => name.trim().startsWith(own))?.[1];
  const wide = inch ?? /^(?:M|Ø)(\d+(?:\.\d+)?)/.exec(name.trim())?.[1];
  return wide === undefined ? null : Number(wide) / 2;
}
const plainName = (name: string) => name.toLowerCase().replaceAll('×', 'x').replaceAll(' ', '');
/** How far apart its ridges are, by its name: 0 where that doesn't say. */
export const pitchByName = (name: string): number =>
  INCH.find(([own]) => name.trim().startsWith(own))?.[2] ??
  Number(/x(\d+(?:\.\d+)?)/.exec(plainName(name))?.[1] ?? 0);

const LEFT = /\b(LH|left)\b/i;
/** Whether two names say no other pitch of each other. */
function isAsSteep(a: string, b: string): boolean {
  const [p, q] = [pitchByName(a), pitchByName(b)];
  return !p || !q || Math.abs(p - q) < 0.01 * q;
}
/**
 * Whether two names are of one thread: as wide, as steep where both say it, and with the same hand. SolidWorks
 * itself calls M6 × 1 `M6x1.0`, and a designer writes a class behind that.
 */
export const isSameThread = (a: string, b: string): boolean =>
  near(radiusByName(a) ?? 0, radiusByName(b) ?? 0) && isAsSteep(a, b) && LEFT.test(a) === LEFT.test(b); // prettier-ignore
/** What a name says beside how wide a thread is and how steep, and how another way of naming it would say so. */
const ALSO: readonly [own: RegExp, said: RegExp][] = [
  [/ LH/, LEFT],
  [/, \d+ STARTS/, /start/i],
  [/, CORE Ø[\d.]+/, /core/i],
];

/**
 * Every thread once. One that was told, by a mark in SolidWorks or by a step, and is really cut as well is
 * the cut one: on one shaft, as wide, and in the same stretch. It keeps the length and the name it was told
 * with. What that name doesn't say of what was cut is said after it: nobody would cut a left-handed thread,
 * or two side by side, that they never hear of.
 */
export function eachOnce(told: readonly PartThread[], cut: readonly Thread[]): Thread[] {
  const left = [...told];
  const all = cut.map((t): Thread => {
    if (!t.name) return t;
    const { on, from, to } = t.cut!;
    const way = plus(on[1], times(on[0], -1));
    const line = { on: on[0], along: times(way, 1 / Math.hypot(...way)) };
    const [low, begins, ends, high] = [on[0], from, to, on[1]].map((p) => dot(p, line.along)) as [number, number, number, number]; // prettier-ignore
    const index = left.findIndex((m) => {
      const [at, off] = beside(m.middle, line);
      return (
        off < 5e-3 &&
        Math.abs(m.radius - t.radius) < 5e-3 &&
        at > low - SAME &&
        at < high + SAME &&
        Math.max(begins - at, at - ends) < (m.long ?? Infinity) + (m.skip ?? 0) &&
        // Told with another pitch than it was cut with, or as left-handed when it isn't, both are named: one
        // of the two is a mistake.
        isAsSteep(m.name, t.name) &&
        (!LEFT.test(m.name) || LEFT.test(t.name))
      );
    });
    if (index < 0) return t;
    const [m] = left.splice(index, 1) as [PartThread];
    const at = dot(m.middle, line.along);
    // A mark that COAL made has the same name, or less of it.
    const isOurs = m.name.startsWith('Ø') || plainName(t.name).startsWith(plainName(m.name));
    const unsaid = ALSO.flatMap(([own, said]) =>
      said.test(m.name) ? [] : (own.exec(t.name) ?? []),
    );
    const name = isOurs ? t.name : m.name + unsaid.join('');
    // A mark goes on from its edge over what is plain before the thread begins, which is no part of that.
    const [start, by] = at - begins < ends - at ? [begins, begins - at] : [ends, at - ends];
    const isLate = !m.fromEnd && !m.skip && t.cut!.stops.some((p) => near(dot(p, line.along), start)); // prettier-ignore
    const { fromEnd: _, ...own } = t;
    return { ...own, ...m, name, ...(isLate && { skip: by, long: m.long && m.long - by }) };
  });
  return [...left, ...all];
}

// ----- The plain part

/** A place beside a line: how far along it, and how far from it. */
export type Spot = readonly [at: number, off: number];
/**
 * Where a shaft ends that has its full width up to an edge: on from there over what only draws back, as a
 * bevel, a point or a ball does, or in a hole a countersink. `sides`: what turns round its line, each from
 * end to end. `way`: 1 along the line, -1 back along it.
 */
export function endPast(
  sides: readonly (readonly [Spot, Spot])[],
  [at, off]: Spot,
  way: 1 | -1,
  outside: boolean,
): number {
  const next = sides
    .map(([a, b]) => (way > 0 ? ([a, b] as const) : ([b, a] as const)))
    .find(([a, b]) => near(a[0], at) && near(a[1], off) && (b[0] - at) * way > SAME && (outside ? off - b[1] : b[1] - off) > SAME); // prettier-ignore
  return next ? endPast(sides, next[1], way, outside) : at;
}

/** Whether a wall that is straight along its line ends in this round edge, told by its middle. */
export function isEdgeOf(f: RoundFace, middle: Place3, radius: number): boolean {
  const [at, off] = beside(middle, f);
  return f.kind === 'cylinder' && off < 5e-3 && f.ends.some(([end, r]) => near(end, at) && near(r, radius)); // prettier-ignore
}

/**
 * How far an edge that a thread is told from is from the end of its shaft or its hole: over what only draws
 * back there. `inFront`: from the end of the first shaft as wide on that line, where a collar stands between.
 */
function outFrom({ rounds }: PartShape, { middle, radius }: PartThread, inFront = false): number {
  for (const f of rounds) {
    const [at, off] = beside(middle, f);
    const end = f.ends.findIndex((e) => near(e[0], at) && near(e[1], radius));
    if (f.kind !== 'cylinder' || off > 5e-3 || end < 0) continue;
    const way = end === 0 ? -1 : 1;
    const others = rounds.filter((o) => o.outside === f.outside && isOneLine(o, f));
    const asWide = others.filter((o) => o.kind === 'cylinder' && near(o.middle[1], radius));
    const first = inFront ? way * most(asWide.map((o) => way * o.ends[end]![0])) : at;
    return Math.abs(endPast(others.map((o) => o.ends), [first, radius], way, f.outside) - at); // prettier-ignore
  }
  return 0;
}

/**
 * How long a thread is and how much is plain before it as a drawing says that: from the end of its shaft or
 * its hole. A mark is told from an edge, and the end can lie further out: by this `tip`.
 */
export function fromItsEnd(
  shape: PartShape,
  thread: PartThread,
): { long: number | null; skip: number; tip: number } {
  const { long, skip, fromEnd } = thread;
  const tip = outFrom(shape, thread);
  const more = fromEnd ? 0 : tip;
  if (skip !== undefined) return { long, skip: skip + more, tip };
  return { long: long === null ? null : long + more, skip: 0, tip };
}

/**
 * Whether a thread is at a round edge of what it is on: it begins there, or it begins at the other end of the same
 * wall and goes as far as that. Less than a turn before the edge counts.
 */
export function isAtEdge(
  { rounds }: PartShape,
  t: Thread,
  { middle, radius }: Pick<PartThread, 'middle' | 'radius'>,
): boolean {
  if (Math.abs(t.radius - radius) > 5e-3) return false;
  const turn = pitchByName(t.name) || 1;
  if (t.cut) {
    const { from, to } = t.cut;
    const all = plus(to, times(from, -1));
    const long = Math.hypot(...all);
    const line = { on: [0, 0, 0] as Place3, along: times(all, 1 / long) };
    const [at, off] = beside(plus(middle, times(from, -1)), line);
    return off < 5e-3 && at > -turn && at < long + turn;
  }
  const gap = Math.hypot(...plus(middle, times(t.middle, -1)));
  const isOneWall = rounds.some((f) => [t.middle, middle].every((p) => isEdgeOf(f, p, radius)));
  return gap < 5e-3 || (isOneWall && (t.long ?? Infinity) + (t.skip ?? 0) > gap - turn);
}

/**
 * A mark whose words say that so much is plain before its thread (`readMark`). It is drawn from the edge on,
 * over that too, and the words count from the end of the shaft. Null when they can't both be true: the
 * designer changed one of them.
 */
export function withPlain(shape: PartShape, mark: PartThread, plain: number): PartThread | null {
  const skip = Math.max(0, plain - outFrom(shape, mark, true));
  const long = mark.long === null ? null : mark.long - skip;
  return long !== null && long < SAME ? null : { ...mark, skip, long };
}

const circleOf = (f: RoundFace) => (f.kind === 'cylinder' || f.kind === 'cone' ? null : arcOf(f));

/** How long the profile of a face is, from end to end. */
const longOf = ({ ends: [[a, r], [b, s]] }: RoundFace) => Math.hypot(b - a, s - r);

/** Pieces of one face that turns round a line, as the whole face it was. */
function wholeRound(pieces: readonly RoundFace[]): RoundFace {
  const [first] = pieces as [RoundFace, ...RoundFace[]];
  const { on, along } = first;
  const ends = pieces.flatMap((p) => p.ends).sort((a, b) => a[0] - b[0]);
  const [from, to] = [ends[0]!, ends.at(-1)!];
  let middle: [number, number] = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
  // The longest piece says best which circle it is.
  const circle = circleOf(pieces.reduce((a, b) => (longOf(b) > longOf(a) ? b : a)));
  if (circle) {
    // Half-way round its circle, on the side that its pieces are on.
    const [x, y] = [middle[0] - circle.at, middle[1] - circle.r];
    const by = circle.radius / (Math.hypot(x, y) || 1);
    middle = [circle.at + x * by, circle.r + y * by];
  }
  // How far a circle round the line reaches along X, Y and Z.
  const wide = most([from[1], to[1], middle[1]]);
  const by = along.map((n) => wide * Math.sqrt(Math.max(0, 1 - n * n))) as Place3;
  const places = [from, to].flatMap(([at]) => {
    const middle = plus(on, times(along, at - dot(on, along)));
    return [plus(middle, by), plus(middle, times(by, -1))];
  });
  const box = (pick: (values: readonly number[]) => number) =>
    [0, 1, 2].map((k) => pick(places.map((p) => p[k]!))) as Place3;
  return { ...first, ends: [from, to], middle, turn: 360, min: box(least), max: box(most) };
}

/** Whether two faces round one line are pieces of one bevel, one cone, one ball or one rounded edge. */
function isOneEnd(a: RoundFace, b: RoundFace): boolean {
  const [p, q] = [circleOf(a), circleOf(b)];
  if (a.kind !== b.kind || !p !== !q) return false;
  if (p && q) {
    // Which circle a sliver is of can't be worked out from places so close together: but it lies on that of
    // the longer one.
    const [circle, piece] = longOf(a) > longOf(b) ? [p, b] : [q, a];
    const off = ([at, r]: Spot) => Math.hypot(at - circle.at, r - circle.r) - circle.radius;
    return [...piece.ends, piece.middle].every((spot) => Math.abs(off(spot)) < 5e-3);
  }
  const line = ({ ends: [[x, r], [y, s]] }: RoundFace) => {
    const steep = (s - r) / (y - x || 1);
    return [steep, r - steep * x] as const;
  };
  const [[m, n], [o, k]] = [line(a), line(b)];
  const at = a.middle[0];
  return Math.abs(m - o) < 0.01 && Math.abs(m * at + n - o * at - k) < 5e-3;
}

/** The part as it was before its threads were cut, and those threads by their names. */
export function withoutThreads(shape: PartShape): { shape: PartShape; threads: Thread[] } {
  const winding = shape.others.filter((f): f is Winding => !!f.winds);
  if (winding.length === 0) return { shape, threads: [] };
  /** The faces beside each face, and where its edges end. */
  const nextTo = new Map<number, Set<number>>();
  const cornersOf = new Map<number, Place3[]>();
  for (const { of, from, to } of shape.seams) {
    for (const [a, b] of [of, [of[1], of[0]] as const]) {
      nextTo.set(a, (nextTo.get(a) ?? new Set()).add(b));
      cornersOf.set(a, [...(cornersOf.get(a) ?? []), from, to]);
    }
  }
  const isBeside = (f: { id: number }, faces: ReadonlySet<number>) =>
    [...(nextTo.get(f.id) ?? [])].some((id) => faces.has(id));

  const gone = new Set<number>();
  /** The face that each piece is one of. */
  const whole = new Map<number, RoundFace>();
  /** The flat faces square to its line that a groove runs out through, each with that line. */
  const ranThrough = new Map<number, Line>();
  const threads: Thread[] = [];
  for (const g of groovesIn(winding, shape, isBeside)) {
    const { faces, low, high, reach, outside } = g;
    const [{ winds }] = faces as [Winding];
    const lead = Math.abs(winds.pitch);
    const own = new Set(faces.map((f) => f.id));
    const touches = (f: { id: number }) => isBeside(f, own);
    const [bottom, top] = outside ? [low, high] : [high, low];

    /** What some pieces make together, if this thread is what they are in pieces by. */
    const putTogether = (pieces: readonly RoundFace[]): RoundFace[] => {
      if (!pieces.some(touches)) return [];
      const face = wholeRound(pieces);
      for (const p of pieces) whole.set(p.id, face);
      return [face];
    };
    const mine = shape.rounds.filter((f) => f.outside === outside && isOneLine(f, winds));
    /** Whether something else turns round the line between two places on it: a neck, a head, a ring cut into it. */
    const isBetween = (from: number, to: number) =>
      mine.some((f) => !isTop(f, g) && !isAt(f.middle[1], bottom) && f.ends[0][0] > from - 1e-3 && f.ends[1][0] < to + 1e-3); // prettier-ignore
    const stretches: RoundFace[][] = [];
    for (const f of mine.filter((m) => isTop(m, g)).sort((a, b) => a.ends[0][0] - b.ends[0][0])) {
      const [last, at] = [stretches.at(-1), f.ends[0][0]];
      const end = last ? most(last.map((p) => p.ends[1][0])) : 0;
      if (last && at < end + lead && !isBetween(end, at)) last.push(f);
      else stretches.push([f]);
    }
    const shafts = stretches.flatMap(putTogether);
    // The bevel at its end is in pieces too, or its point, or the ball it ends in. The longest comes first: a
    // sliver beside it could as well be of what is on its other side.
    const isLeft = (f: RoundFace) => f.kind !== 'cylinder' && !whole.has(f.id);
    for (const f of mine.filter(isLeft).sort((a, b) => longOf(b) - longOf(a)))
      if (isLeft(f)) putTogether(mine.filter((e) => isLeft(e) && isOneEnd(f, e)));

    const [from, to] = [shafts[0]!.ends[0][0], shafts.at(-1)!.ends[1][0]];
    const place = (at: number) => plus(winds.on, times(winds.along, at - dot(winds.on, winds.along))); // prettier-ignore
    /** Whether a place is in its groove, or right beside it. */
    const isIn = (p: Place3) => {
      const [at, off] = beside(p, winds);
      return off > low - 0.05 && off < high + 0.05 && at > reach[0] - 2 * lead && at < reach[1] + 2 * lead; // prettier-ignore
    };
    const isSmall = (f: { id: number; min: Place3; max: Place3 }) =>
      cornersOf.get(f.id)!.every(isIn) && Math.hypot(...plus(f.max, times(f.min, -1))) < 3 * lead;

    // Where the groove begins, stops or is cut off it ends on a flat wall of its own.
    for (const f of shape.flats.filter(touches)) {
      const [at] = beside(times(plus(f.min, f.max), 0.5), winds);
      const square = dot(f.looks, winds.along);
      if (Math.abs(square) > 0.99) {
        // Square to the line it closes the groove only where that is cut off flush, for what goes on there is
        // thinner than the thread: it looks back into the groove, and is all under its top.
        const isUnder = (p: Place3) => isIn(p) && Math.abs(beside(p, winds)[1] - top) > 0.01;
        const isFlush = near(at, reach[square < 0 ? 1 : 0]) && cornersOf.get(f.id)!.every(isUnder);
        if (isFlush) gone.add(f.id);
        else ranThrough.set(f.id, winds);
      } else if (Math.abs(dot(place(at), f.looks) - f.at) < 0.05 && isSmall(f)) {
        // Where it stands across the groove it goes through the line. A flat side of the shaft is beside that.
        gone.add(f.id);
      }
    }
    for (const f of [...shape.others, ...shape.rounds]) {
      if (own.has(f.id) || whole.has(f.id) || !touches(f)) continue;
      // What turns round the line is a neck, unless it is the groove's own bottom, under its shaft. A small
      // piece of the groove can look as if it turned round another line, and then it has no plain name: what
      // has one, as a hole across the thread or a slot along it, was cut in by itself.
      const isBottom = (r: RoundFace) => r.outside === outside && isAt(r.middle[1], bottom) && r.ends[0][0] > from - 1e-3 && r.ends[1][0] < to + 1e-3; // prettier-ignore
      const isIts = !('along' in f) ? isSmall(f) : isOneLine(f, winds) ? isBottom(f) : f.kind === 'ring' && isSmall(f); // prettier-ignore
      if (isIts) gone.add(f.id);
    }
    for (const id of own) gone.add(id);

    const measured = measuredOf(g);
    const [begins, stops] = [Math.max(from, reach[0]), Math.min(to, reach[1])];
    const slack = AT_THE_END * measured.pitch;
    const [isAtStart, isAtEnd] = [begins < from + slack, stops > to - slack];
    // Over a ring it is on two shafts. Then it says how far it goes: each of them alone would look plain.
    const isOver = shafts.some(
      (s, i) => i > 0 && isBetween(shafts[i - 1]!.ends[1][0], s.ends[0][0]),
    );
    const profile = mine.map((f) => (whole.get(f.id) ?? f).ends);
    const tip = (at: number, way: 1 | -1) => endPast(profile, [at, top], way, outside);
    const long = isOver && isAtStart && isAtEnd ? tip(to, 1) - tip(from, -1) : null;
    const half = (begins + Math.min(stops, shafts[0]!.ends[1][0])) / 2;
    threads.push({
      name: isThread(g) ? nameOnSheet(measured) : '',
      middle: place(isAtStart ? from : to),
      radius: shafts[0]!.middle[1],
      long,
      ...(long !== null && { fromEnd: true }),
      cut: {
        on: [place(from), place(to)],
        from: place(begins),
        to: place(stops),
        stops: [...(isAtStart ? [] : [place(begins)]), ...(isAtEnd ? [] : [place(stops)])],
        corners: shape.seams.flatMap((s) => (s.of.some((id) => own.has(id)) ? [s.from, s.to] : [])),
        top: (way, by) => topOf(g, way, by ? dot(by, winds.along) : half),
      },
    });
  }

  /**
   * The flat end of a shaft that a groove ran out through: it reaches as far as its round edge again, when
   * nothing else was cut into it.
   */
  const endWhole = (f: FlatFace): FlatFace => {
    const line = ranThrough.get(f.id);
    if (!line) return f;
    const isRound = (id: number) => shape.rounds.some((r) => r.id === id && isOneLine(r, line));
    const isAlone = [...nextTo.get(f.id)!].every((id) => gone.has(id) || isRound(id));
    const wide = most([0, ...f.rings.filter((r) => beside(r.middle, line)[1] < 5e-3).map((r) => r.radius)]); // prettier-ignore
    if (!isAlone || wide === 0) return f;
    const [at] = beside(f.min, line);
    const middle = plus(line.on, times(line.along, at - dot(line.on, line.along)));
    const by = line.along.map((n) => wide * Math.sqrt(Math.max(0, 1 - n * n))) as Place3;
    return { ...f, min: plus(middle, times(by, -1)), max: plus(middle, by) };
  };

  const nameOfFace = (id: number) => whole.get(id)?.id ?? id;
  const seams = shape.seams.flatMap((s) => {
    const [a, b] = s.of.map(nameOfFace) as [number, number];
    return a === b || gone.has(a) || gone.has(b) ? [] : [{ ...s, of: [a, b] as [number, number] }];
  });
  const straight = seams.filter((s) => s.runs === 'line').flatMap((s) => [s.from, s.to]);
  const stays = ({ id }: { id: number }) => !gone.has(id) && nameOfFace(id) === id;
  return {
    shape: {
      ...shape,
      flats: shape.flats.filter(stays).map(endWhole),
      others: shape.others.filter(stays),
      rounds: shape.rounds.filter(stays).map((f) => whole.get(f.id) ?? f),
      seams,
      corners: [...new Map(straight.map((p) => [String(p), p])).values()],
    },
    threads,
  };
}
