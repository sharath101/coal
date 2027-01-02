import { endPast, isSameThread, nameOnSheet, type Spot } from './cut-threads';
import type { ThreadFacts } from './compare';
import type { PartShape, PartThread, RoundFace } from './shape';
import {
  PLANE_AXES,
  PLANES,
  type Axis,
  type Face,
  type Plane,
  type SolidStep,
  type SolidThread,
} from './steps';
import { grooveOf, type Groove } from './thread-form';
import { needsForm } from './thread-standards';
import { cross, dot, isInLine, near, plus, SAME, times, type Place3 } from './vectors';

/**
 * Where the threads of a part are, from its steps (docs/threads.md). They are cut last, when all
 * else is made: `threadsToCut` lists them for COAL's own build and for SolidWorks. `threadsOf` names those
 * of the part as it is before that, with its threads marked, for its 2D drawing.
 */

/** Threads are cut one after the other, and each turn takes time and memory: what is over this in one part stays marked ⚠. */
export const MOST_TURNS = 150;

export type Repeat = Extract<SolidStep, { do: 'repeat_row' | 'repeat_circle' | 'repeat_curve' }>;

/**
 * How a copy is moved from the first one: so far each way, or turned round a line along an axis, as a
 * right-handed screw goes in along it.
 */
export type Move = { by: Place3 } | { round: Axis; at: Place3; degrees: number };

/**
 * One thread to cut when everything else is made, or the copies of one, in the order they are cut.
 * Where exactly it begins and ends is seen on the part itself: what is told here is where to look.
 */
export type ThreadToCut = {
  /** What it goes by in SolidWorks and in COAL: no two things in a part have the same. */
  name: string;
  /** The step it belongs to. */
  step: string;
  /** The hole or the shaft it all began with: a hole with its rows and its mirror images is cut whole or not at all. */
  family: string;
  /** It is only to be marked, and why. */
  onlyMark?: 'asked' | 'no_form';
} & (
  | {
      do: 'cut';
      groove: Groove;
      diameter: number;
      pitch: number;
      /** How many grooves wind side by side: each gets so many pitches further in one turn. They are one thread, cut whole or not at all. */
      starts: number;
      left: boolean;
      /** The end of the shaft it starts at. The shaft is found by its width, and by where it stands where that is told. */
      shaft?: { face: Face; at?: [number, number][]; skip: number; length: number };
      /**
       * The hole it is in: its mouth, the way it goes in and how deep. The thread begins there, or at the bottom
       * of its counterbore, and is so long. `back`: one at an angle is begun so far before its mouth, for that is
       * slanted, and on its deeper side the wall begins sooner. The thread begins there too, and ends where it is told to.
       */
      hole?: { on: Place3; way: Place3; deep: number; depth: number; back?: number };
    }
  /**
   * The same threads again, each moved whole: a copy is never mirrored, which would make it left-handed.
   */
  | { do: 'copy'; of: string[]; repeat: Repeat; moves: Move[] }
);

const INDEX: Readonly<Record<Axis, 0 | 1 | 2>> = { X: 0, Y: 1, Z: 2 };

/** A place on a plane, at a height over it. */
function placeOn(plane: Plane, [a, b]: readonly [number, number], out: number): Place3 {
  const axes = PLANE_AXES[plane];
  const at: Place3 = [0, 0, 0];
  [at[INDEX[axes.first]], at[INDEX[axes.second]], at[INDEX[axes.out]]] = [a, b, out];
  return at;
}

type Hole = Extract<SolidStep, { do: 'hole' }>;
type Mouth = Pick<NonNullable<Extract<ThreadToCut, { do: 'cut' }>['hole']>, 'on' | 'way' | 'back'>;
/** Where each place of a hole opens, and the way it goes in from there. One that is tilted can begin before the place that it is turned about. */
function mouthsOf({ plane, at, from, to, tilt }: Hole): Mouth[] {
  const way: Place3 = tilt?.way ?? placeOn(plane, [0, 0], Math.sign(to - from));
  const begins = tilt ? Math.abs(from - tilt.level) : 0;
  const back = tilt ? tilt.back - begins : 0;
  return at.map((p) => ({ on: plus(placeOn(plane, p, tilt?.level ?? from), times(way, -begins)), way, ...(back > SAME && { back }) })); // prettier-ignore
}

/** Threads that belong together: those of one hole step, or of its mirror image, and what repeats them. */
interface Together {
  hole: Hole;
  mouths: Mouth[];
  repeat?: Repeat;
  /** Whether it goes round the other way: the mirror image of one that is turned. */
  back?: boolean;
}

const mirrored = (p: Place3, k: number) => p.map((v, i) => (i === k ? -v + 0 : v)) as Place3;

function mirrorImage({ hole, mouths, repeat, back = false }: Together, axis: Axis): Together {
  const k = INDEX[axis];
  const image: Together = {
    hole,
    mouths: mouths.map(({ on, way, ...m }) => ({ on: mirrored(on, k), way: mirrored(way, k), ...m })), // prettier-ignore
  };
  if (!repeat) return image;
  if (repeat.do === 'repeat_row') {
    const spacing = repeat.axis === axis ? -repeat.spacing : repeat.spacing;
    return { ...image, repeat: { ...repeat, spacing } };
  }
  if (repeat.do === 'repeat_circle') {
    return { ...image, repeat, back: back !== (repeat.axis !== axis) };
  }
  // The copies along a bend go evenly to both sides, so only the middle of the bend moves.
  const { first, second } = PLANE_AXES[repeat.plane];
  const [a, b] = repeat.centre;
  return {
    ...image,
    repeat: { ...repeat, centre: [first === axis ? -a : a, second === axis ? -b : b] },
  };
}

/** How each copy is moved from the first. */
function movesOf(repeat: Repeat, back = false): Move[] {
  const from = (count: number, move: (i: number) => Move) =>
    Array.from({ length: count - 1 }, (_, i) => move(i + 1));
  if (repeat.do === 'repeat_row') {
    const way: Place3 = [0, 0, 0];
    way[INDEX[repeat.axis]] = repeat.spacing;
    return from(repeat.count, (i) => ({ by: times(way, i) }));
  }
  if (repeat.do === 'repeat_circle') {
    const { count, angle, axis } = repeat;
    const step = (angle === 360 ? 360 / count : angle / (count - 1)) * (back ? -1 : 1);
    return from(count, (i) => ({ round: axis, at: [0, 0, 0], degrees: i * step }));
  }
  const { out } = PLANE_AXES[repeat.plane];
  const at = placeOn(repeat.plane, repeat.centre, 0);
  const half = (repeat.count - 1) / 2;
  return Array.from({ length: half }, (_, i) => (i + 1) * repeat.turn).flatMap((degrees) => [
    { round: out, at, degrees },
    { round: out, at, degrees: -degrees },
  ]);
}

/**
 * Why a thread is only to be marked, if it is. A part from before threads were cut doesn't say so of its own:
 * where one needs a form, nobody told it.
 */
const onlyMarkOf = (t: SolidThread): SolidThread['onlyMark'] =>
  t.onlyMark ?? (!t.form && needsForm(t) ? 'no_form' : undefined);

/** Every thread of these steps, in the order they are cut: also the ones that are only to be marked. */
export function threadsToCut(steps: readonly SolidStep[]): ThreadToCut[] {
  const taken = new Set(steps.map((s) => s.name.toLowerCase()));
  const nameFor = (wanted: string) => {
    let name = wanted;
    for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `${wanted} ${n}`;
    taken.add(name.toLowerCase());
    return name;
  };
  const all: ThreadToCut[] = [];
  /** What a repeat or a mirror of each step is a repeat or a mirror of. */
  const by = new Map<string, Together[]>();
  /** What the threads of a hole step are called, for its copies. */
  const names = new Map<string, string[]>();

  const cut = (
    name: string,
    step: string,
    family: string,
    of: SolidThread & { hole?: number },
    where: Pick<Extract<ThreadToCut, { do: 'cut' }>, 'shaft' | 'hole'>,
  ): string => {
    const { diameter, pitch, starts = 1, left = false } = of;
    const onlyMark = onlyMarkOf(of);
    all.push({
      do: 'cut',
      name,
      step,
      family,
      ...(onlyMark && { onlyMark }),
      groove: grooveOf(of),
      diameter,
      pitch,
      starts,
      left,
      ...where,
    });
    return name;
  };
  /** The threads of a hole step, one for each mouth, by the name of the step that puts them there. */
  const inHoles = (step: string, { hole, mouths }: Together): string[] =>
    mouths.map((mouth, i) => {
      const thread = hole.thread!;
      const deep = Math.abs(hole.to - hole.from);
      return cut(
        nameFor(`${step} thread${mouths.length > 1 ? ` ${i + 1}` : ''}`),
        step,
        hole.name,
        { ...thread, hole: hole.diameter },
        { hole: { ...mouth, deep, depth: thread.depth } },
      );
    });
  const copy = (step: string, of: string[], { hole, repeat, back }: Together) => {
    if (!repeat) return;
    const name = nameFor(`${step} threads`);
    const onlyMark = onlyMarkOf(hole.thread!);
    const own = { step, family: hole.name, ...(onlyMark && { onlyMark }) };
    all.push({ do: 'copy', name, ...own, of, repeat, moves: movesOf(repeat, back) });
  };

  for (const s of steps) {
    if (s.do === 'thread') {
      // The step is the thread, so nothing else has its name.
      cut(s.name, s.name, s.name, s, {
        shaft: { face: s.face, ...(s.at && { at: s.at }), skip: s.skip ?? 0, length: s.length },
      });
    } else if (s.do === 'hole' && s.thread) {
      const own: Together = { hole: s, mouths: mouthsOf(s) };
      by.set(s.name, [own]);
      names.set(s.name, inHoles(s.name, own));
    } else if (s.do === 'repeat_row' || s.do === 'repeat_circle' || s.do === 'repeat_curve') {
      const [first] = by.get(s.of) ?? [];
      if (!first) continue;
      const row: Together = { ...first, repeat: s };
      by.set(s.name, [row]);
      copy(s.name, names.get(s.of)!, row);
    } else if (s.do === 'mirror') {
      const images = s.of.flatMap((name) =>
        (by.get(name) ?? []).map((t) => mirrorImage(t, PLANE_AXES[s.plane].out)),
      );
      if (images.length === 0) continue;
      by.set(s.name, images);
      for (const image of images) copy(s.name, inHoles(s.name, image), image);
    }
  }
  return all;
}

/** Where a place of the first one is at a copy of it. */
export function moved(p: Place3, move: Move): Place3 {
  if ('by' in move) return plus(p, move.by);
  const axis: Place3 = [0, 0, 0];
  axis[INDEX[move.round]] = 1;
  const turn = (move.degrees * Math.PI) / 180;
  const off = plus(p, times(move.at, -1));
  const along = times(axis, dot(axis, off));
  const beside = plus(times(plus(off, times(along, -1)), Math.cos(turn)), times(cross(axis, off), Math.sin(turn))); // prettier-ignore
  return plus(plus(move.at, along), beside);
}

type Cut = Extract<ThreadToCut, { do: 'cut' }>;
/** A thread on its line: a place on that, and the way it goes into the part. */
interface Placed {
  cut: Cut;
  on: Place3;
  way: Place3;
}

/** Where a thread is that is told by an end of its shaft: on the ones it names, or else on the one of its width that reaches furthest that way. */
function shaftsOf(
  cut: Cut,
  { face, at }: NonNullable<Cut['shaft']>,
  shape: PartShape,
  mark?: Place3,
): Placed[] {
  const k = INDEX[face.slice(1) as Axis];
  const plane = PLANES.find((p) => INDEX[PLANE_AXES[p].out] === k)!;
  const way: Place3 = [0, 0, 0];
  way[k] = face.startsWith('+') ? -1 : 1;
  if (at) return at.map((p) => ({ cut, on: placeOn(plane, p, 0), way }));
  if (mark) return [{ cut, on: mark, way }];
  const reach = (f: RoundFace) => Math.min(f.min[k] * way[k], f.max[k] * way[k]);
  const wide = shape.rounds.filter((f) => f.kind === 'cylinder' && f.outside && isInLine(f.along[k]) && near(f.middle[1], cut.groove.surface)); // prettier-ignore
  /**
   * Whether it goes round its line: the rounded corner of a plate is no shaft, however wide it is. Flutes can
   * leave little of one, as of a tap, but some of it stands on every side of its line.
   */
  const isShaft = (f: RoundFace): boolean => {
    const own = wide.filter((g) => Math.hypot(...cross(plus(g.on, times(f.on, -1)), way)) < 5e-3);
    const isAround = (i: number) =>
      own.some((g) => g.min[i]! < f.on[i]! - 5e-3) && own.some((g) => g.max[i]! > f.on[i]! + 5e-3);
    const turn = own.reduce((sum, g) => sum + g.turn, 0);
    return turn >= 120 || [0, 1, 2].every((i) => i === k || isAround(i));
  };
  const [shaft] = wide.filter(isShaft).sort((a, b) => reach(a) - reach(b));
  return shaft ? [{ cut, on: shaft.on, way }] : [];
}

/** What a drawing calls a thread that is told: the same as when it is cut, and measured on the part. */
export function calledOnSheet(t: Cut): string {
  const { pieces, surface, bottom } = t.groove;
  const inside = !!t.hole;
  const told = { ...t, wide: t.diameter, inside, isTold: true as const };
  // One that is only marked may be coarser than any machine thread, and told without a form: nobody knows it.
  if (t.onlyMark && needsForm(t)) {
    return nameOnSheet({ ...told, sides: [] });
  }
  const sides = [pieces[0], pieces.at(-1)].map((side) => {
    const [[a, r], [b, s]] = (side as { line: [[number, number], [number, number]] }).line;
    return Math.abs((b - a) / (s - r));
  });
  return nameOnSheet({ ...told, sides, core: 2 * (inside ? surface : bottom) });
}

const PLAIN_FIRST = /, FIRST (\d+(?:\.\d+)?) PLAIN$/;
/**
 * What is written on the mark that stands for a thread in SolidWorks: what a drawing calls it. A mark begins at
 * the round edge, so of a thread that begins further on it says how much stays plain before it.
 */
export const markWords = (t: Cut): string =>
  `${calledOnSheet(t)}${t.shaft?.skip ? `, FIRST ${t.shaft.skip.toFixed(2)} PLAIN` : ''}`;
/** The same read back off a mark: what the thread is called, and how much of the mark is plain. */
export function readMark(words: string): { name: string; skip: number } {
  const [, skip] = PLAIN_FIRST.exec(words) ?? [];
  return { name: words.replace(PLAIN_FIRST, ''), skip: Number(skip ?? 0) };
}

/**
 * The marks on a part that COAL built before it cut threads: its proposal has no `facts.threads`. Each was made as
 * long as was told, but from the round edge behind a point, a bevel or a countersink, and what is told counts from the
 * end of the shaft or the mouth of the hole. So one that is still as long as its step says counts from there too.
 */
export function marksFromBefore(
  marks: readonly PartThread[],
  steps: readonly SolidStep[],
): PartThread[] {
  const told = threadsToCut(steps).filter((t): t is Cut => t.do === 'cut');
  const isToldBy = ({ name, radius, long }: PartThread, t: Cut) =>
    long !== null &&
    near(long, t.shaft?.length ?? t.hole!.depth) &&
    near(radius, t.groove.surface) &&
    isSameThread(name, calledOnSheet(t));
  return marks.map((m) => (told.some((t) => isToldBy(m, t)) ? { ...m, fromEnd: true } : m));
}

/**
 * Where the build cut the thread of this hole, of all it says of the step (`own`): it goes in from where a hole opens,
 * and that is the other end where the hole is told from its floor. None for a copy that is cut as the first one is.
 */
function cutFrom(told: Placed, own: readonly ThreadFacts[]): Placed | undefined {
  const { cut, on, way } = told;
  for (const f of own) {
    const at = f.cut ? f.at : null;
    if (!at) continue;
    const [from, into] = [at.on as Place3, at.way as Place3];
    const mouth = at.fromFloor ? plus(on, times(way, cut.hole!.deep)) : on;
    const isHere = Math.hypot(...plus(mouth, times(from, -1))) < 5e-3;
    if (isHere && dot(into, way) > 0 !== !!at.fromFloor) {
      return at.fromFloor ? { cut, on: from, way: into } : told;
    }
  }
  return undefined;
}

/**
 * The threads of these steps, on the part as it is before any is cut (`shape`). Each is as long as it was
 * told: counted from the end of its shaft, a point or a bevel there included, or from the mouth of its
 * hole, or the bottom of its counterbore.
 */
export function threadsOf(
  steps: readonly SolidStep[],
  shape: PartShape,
  found: readonly ThreadFacts[] = [],
): PartThread[] {
  /** Each as it is told, and as it was cut: of a copy both are those of the first one, moved. */
  const known = new Map<string, { told: Placed; seen: Placed }[]>();
  const copied = ({ cut, on, way }: Placed, move: Move): Placed => {
    const to = moved(on, move);
    return { cut, on: to, way: plus(moved(plus(on, way), move), times(to, -1)) };
  };
  for (const t of threadsToCut(steps)) {
    // Where the build found it. A part from before threads were cut doesn't say.
    const own = found.filter((f) => f.of === t.name);
    const mark = own[0]?.mark?.at as Place3 | undefined;
    const placed = (told: Placed, seen = told) => ({ told, seen: cutFrom(told, own) ?? seen });
    known.set(
      t.name,
      t.do === 'copy'
        ? t.of
            .flatMap((name) => known.get(name)!)
            .flatMap((p) => t.moves.map((m) => placed(copied(p.told, m), copied(p.seen, m))))
        : t.hole
          ? [placed({ cut: t, ...t.hole })]
          : shaftsOf(t, t.shaft!, shape, mark).map((p) => ({ told: p, seen: p })),
    );
  }
  const threads: PartThread[] = [];
  /** Those of each family: from where to where each goes, how far on from `on`, and where what it is on ends. */
  const taken = new Map<string, (Placed & { from: number; to: number; end: number; thread: PartThread })[]>(); // prettier-ignore
  for (const { cut, on, way } of [...known.values()].flat().map((p) => p.seen)) {
    const { shaft, hole, groove, family } = cut;
    const [radius, outside] = [groove.surface, !!shaft];
    /** What turns round its line: how far on from `on` it begins and ends, and how far from the line that is. */
    const sides = shape.rounds.flatMap((f) => {
      const same = dot(f.along, way);
      const off = Math.hypot(...cross(plus(f.on, times(on, -1)), way));
      if (f.outside !== outside || !isInLine(same) || off > 5e-3) return [];
      const [a, b] = f.ends.map(([at, r]) => [at * Math.sign(same) - dot(on, way), r] as const) as [Spot, Spot]; // prettier-ignore
      return [{ id: f.id, ends: a[0] < b[0] ? ([a, b] as const) : ([b, a] as const) }];
    });
    const walls = sides
      .filter(({ ends }) => ends.every(([, r]) => near(r, radius)))
      .filter(({ ends: [a, b] }) => !hole || (b[0] > SAME && a[0] < hole.deep - SAME))
      .sort((p, q) => p.ends[0][0] - q.ends[0][0]);
    const [first] = walls;
    const told = shaft?.length ?? hole!.depth;
    const thread: PartThread = { name: calledOnSheet(cut), middle: on, radius, long: told, ...(shaft?.skip && { skip: shaft.skip }), fromEnd: true }; // prettier-ignore
    if (!first) {
      threads.push(thread);
      continue;
    }
    // A shaft goes on over a neck, or a ring cut into it, until something wider than its thread stands there.
    const [rim] = first.ends;
    const wider = sides.flatMap(({ ends: [a, b] }) => (a[0] > rim[0] && Math.max(a[1], b[1]) > radius + SAME ? [a[0]] : [])); // prettier-ignore
    const last = walls.findLast(({ ends: [a] }) => !!hole || a[0] < Math.min(...wider))!;
    const profile = sides.map((s) => s.ends);
    const from = endPast(profile, rim, -1, outside) + (shaft?.skip ?? 0);
    // All along one shaft, or one hole, nothing needs to be said of how long it is. Over a ring that is cut into
    // it that has to be said: each side of the ring would look plain by itself.
    const isOver = sides.some(({ id, ends: [a, b] }) => a[0] > first.ends[1][0] - SAME && b[0] < last.ends[0][0] + SAME && !walls.some((w) => w.id === id)); // prettier-ignore
    const end = shaft?.skip || isOver ? Infinity : endPast(profile, last.ends[1], 1, outside);
    const own = { cut, on, way, from, to: from + told, end, thread };
    // A hole can be mirrored onto itself, or to its own other end. Where two meet they are one thread, as long
    // as both together.
    const others = taken.get(family) ?? [];
    const seenFrom = (o: Placed, at: number) => dot(plus(plus(on, times(way, at)), times(o.on, -1)), o.way); // prettier-ignore
    const met = others.find((o) => {
      const isOnLine = isInLine(dot(o.way, way)) && Math.hypot(...cross(plus(o.on, times(on, -1)), way)) < 5e-3; // prettier-ignore
      const ends = [own.from, own.to].map((at) => seenFrom(o, at));
      return isOnLine && Math.min(...ends) < o.to + cut.pitch / 10 && Math.max(...ends) > o.from - cut.pitch / 10; // prettier-ignore
    });
    const place = (at: number) => plus(on, times(way, at));
    const wall: [Place3, Place3] = [place(rim[0]), place(last.ends[1][0])];
    if (met) {
      const ends = [own.from, own.to].map((at) => seenFrom(met, at));
      [met.from, met.to] = [Math.min(met.from, ...ends), Math.max(met.to, ...ends)];
      met.end = Math.max(met.end, seenFrom(met, own.from), end === Infinity ? end : seenFrom(met, end)); // prettier-ignore
      met.thread.long = met.to > met.end - SAME ? null : met.to - met.from;
      if (met.thread.on) {
        const both = [...met.thread.on, ...wall].sort((a, b) => dot(a, met.way) - dot(b, met.way));
        met.thread.on = [both[0]!, both.at(-1)!];
      }
      continue;
    }
    taken.set(family, [...others, own]);
    threads.push(Object.assign(thread, { middle: wall[0], ...(hole && { on: wall }), ...(own.to > end - SAME && { long: null }) })); // prettier-ignore
  }
  return threads;
}
