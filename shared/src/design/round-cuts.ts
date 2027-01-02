import {
  FIRST_SIZE,
  NEXT_SIZE,
  type DrawingGap,
  type DrawingPick,
  type DrawingSize,
  type DrawingWay,
  type SheetPoint,
  type ViewKey,
} from './drawing';
import { isAskewTo, slantedOf } from './angled';
import { moreAlong, rows, textsAlong, type Room, type Rooms } from './drawing-place';
import { CLOSE, fromItsEnd, isAtEdge, isEdgeOf, isSameThread, pitchByName, radiusByName, type Thread } from './cut-threads'; // prettier-ignore
import { bossesOf, boxOf, depthOf, openingsOf, unit, WAYS, type Mouth, type Opening, type Way } from './openings'; // prettier-ignore
import {
  radiusAt,
  type FlatFace,
  type MissingThread,
  type PartShape,
  type PartThread,
  type ProfileSpot,
  type RoundFace,
  type RoundPart,
} from './shape';
import { isMetric } from './thread-standards';
import { boxRound, cross, dot, isInLine, near, plus, SAME, times, type Place3 } from './vectors';

/**
 * What is cut into a round part besides its own outline (docs/drawings.md#what-a-drawing-has):
 * holes and slots across it, flats, grooves along it, and what goes into its ends. Each is told in
 * the view that shows it face on: how wide, how long, where, and how many.
 */

type Placer = (rooms: Rooms, k: number) => void;
type PartBox = [Place3, Place3];

export interface RoundCuts {
  /** How the part lies, so that most of what is cut across it is seen face on. */
  up: Place3;
  needs: { over: boolean; start: boolean };
  /** There is nothing but the outline. */
  none: boolean;
  gaps: DrawingGap[];
  /** `boxes`: where each of them is in the part, from where it begins to where it ends. */
  threads: { words: string; at: ProfileSpot[]; outside: boolean; wide: number; boxes: PartBox[] }[];
  /** The box of what turns round the middle line from one place along the part to another, so far out from it. */
  boxAt(from: number, to: number, r?: number): PartBox;
  /** Whether the outline is still there at a place of it, on the side that lies `way`: nothing was cut into it there. */
  isClear(spot: ProfileSpot, way: Place3): boolean;
  /** Whether it is there all the way round: one round edge, and not one in pieces. */
  isWhole(spot: ProfileSpot): boolean;
  /**
   * A place from one to another along the part where a face as wide as `r` is still there on both
   * sides, `way` and across from it: the middle one, if there. Null when it is there nowhere.
   */
  clearAt(from: number, to: number, r: number, way: Place3): number | null;
  /** What a length at a step of the part is measured to, on the side that lies `way`. */
  edgeAt(spot: ProfileSpot, way: Place3): DrawingPick;
  /**
   * Where a thread is cut all along a face as wide as `r` there is nothing but its ridges to measure
   * to: one on the side that lies `way`, and one across from it.
   */
  ridgesAt(at: number, r: number, way: Place3): [DrawingPick, DrawingPick] | null;
  put(rooms: Rooms, part: RoundPart, k: number): void;
}

const wayOf = (p: Place3): Way => WAYS.find((k) => Math.abs(p[k]) > 0.5)!;
const two = (n: number) => n.toFixed(2);

/** A wider mouth of a hole: for a head, for a countersunk one, or only a small edge round it. */
function mouthWords(m: Mouth, radius: number): string {
  const [by, up] = [Math.abs(m.from - m.to), m.radius - radius];
  if (m.kind === 'round') return `EDGE R${two(by)}`;
  if (m.kind === 'step') return `C’BORE Ø${two(2 * m.radius)} X ${two(by)} DEEP`;
  const steep = Math.round((2 * Math.atan2(up, by) * 1800) / Math.PI) / 10;
  return Math.max(by, up) <= 1 + SAME && near(by, up)
    ? `${two(by)} X 45°`
    : `C’SINK Ø${two(2 * m.radius)} X ${steep}°`;
}

/** The end of its hole that a wider mouth is at: the upper one along its way (1), or the lower (-1). */
const endOf = ({ from, to }: Mouth): 1 | -1 => (from > to ? 1 : -1);
/** What the wider mouths of a hole are, to tell which holes are alike: one that is sunk from its other side is not. */
export const mouthsOf = ({ mouths }: Pick<Opening, 'mouths'>): string =>
  mouths
    .map((m) => alike(m.kind, m.radius, Math.abs(m.from - m.to), endOf(m)))
    .sort()
    .join();

/**
 * What is said after a hole's width: how deep it goes, how round its floor's edge is, and the wider mouths it has.
 * `end`: the one it is looked at from. Whoever makes the part sinks a hole there, unless it says otherwise.
 */
export function afterHole(
  o: Pick<Opening, 'mouths' | 'radius' | 'floor' | 'open'>,
  deep: number | null,
  end: 1 | -1,
): string {
  const isThrough = o.open[0] === o.open[1];
  const wordsOf = (m: Mouth) => mouthWords(m, o.radius);
  const said = [...new Set(o.mouths.map(wordsOf))].map((words) => {
    const ends = new Set(o.mouths.filter((m) => wordsOf(m) === words).map(endOf));
    if (ends.size > 1) return `, ${words} BOTH SIDES`;
    return `, ${words}${isThrough && !ends.has(end) ? ' FROM THE OTHER SIDE' : ''}`;
  });
  const floor = o.floor > 0 ? [`, FLOOR R${two(o.floor)}`] : [];
  return [...(deep === null ? [] : [` X ${two(deep)} DEEP`]), ...floor, ...said].join('');
}

/**
 * How a thread is written on a drawing. `skip`: how far from an end it begins. `from`: which end that is, where
 * nobody would think so.
 */
export const threadWords = (
  { name, long, skip = 0 }: { name: string; long: number | null; skip?: number },
  from?: string,
): string =>
  [
    `${name.replace(/\s*[x×]\s*/i, ' X ')} THREAD`,
    long === null ? '' : ` X ${two(long)} LONG`,
    skip > SAME ? `, ${two(skip)} FROM ${from ?? 'ITS END'}` : from ? ` FROM ${from}` : '',
  ].join('');

/** Whether a thread is in this hole, or on this boss: it winds round its line, and begins somewhere on it. */
function isIn({ middle }: Pick<PartThread, 'middle'>, o: Opening): boolean {
  const ends = [o.from, o.to, ...o.mouths.map((m) => m.from)];
  const isAlong =
    middle[o.way] > Math.min(...ends) - SAME && middle[o.way] < Math.max(...ends) + SAME;
  return (
    (o.kind === 'hole' || o.kind === 'boss') &&
    isAlong &&
    WAYS.every((k) => k === o.way || near(middle[k], o.middle[k]))
  );
}
/**
 * The threads in a hole, or on a boss. Where a post has a hole in it, a thread is on the one of the two that is
 * as wide as it. `all`: the holes and the bosses of the part.
 */
export const threadsOn = (o: Opening, threads: readonly Thread[], all: readonly Opening[]) =>
  threads.filter((t) => {
    const off = (one: Opening) => Math.abs(one.radius - t.radius);
    return isIn(t, o) && all.every((p) => !isIn(t, p) || off(o) < off(p) + SAME);
  });

/**
 * The marks of a part as a COAL in SolidWorks from before `CUTS_FROM` tells them: of a row of holes the first one
 * alone, and none of those that the pattern took along. So a mark speaks for every hole that is as wide and as deep,
 * sunk alike and open to the same side, and has none of its own.
 */
export function forAllAlike(shape: PartShape, marks: readonly PartThread[]): PartThread[] {
  const holes = openingsOf(shape).filter((o) => o.kind === 'hole');
  const things = [...holes, ...bossesOf(shape)];
  const own = new Map(holes.map((o) => [o, threadsOn(o, marks, things)]));
  const kind = (o: Opening) => alike(o.way, o.radius, o.size[o.way], o.open.join(), mouthsOf(o));
  const more = holes.flatMap((o) => {
    const first = holes.find((h) => kind(h) === kind(o) && own.get(h)!.length > 0);
    if (!first || own.get(o)!.length > 0) return [];
    const by = plus(o.middle, times(first.middle, -1));
    return own.get(first)!.map((t) => ({ ...t, middle: plus(t.middle, by) }));
  });
  return [...marks, ...more];
}

/**
 * What is said of the threads in a hole, or on a boss, that is looked at from one of its ends: from the upper
 * one along its way (1), or from the lower (-1). Whoever makes the part takes a thread to begin there, or at
 * the only end that is open. One that begins elsewhere and stops on its way says so.
 */
export function wordsOn(
  o: Opening,
  there: readonly Thread[],
  shape: PartShape,
  end: 1 | -1,
): string[] {
  const threads = there.filter((t) => t.name);
  const isThrough = o.open[0] === o.open[1];
  const usual = isThrough ? end : o.open[1] ? 1 : -1;
  /** From where to where along its way a thread goes that is as long as what it is on. */
  const onOf = ({ cut, on }: Thread) => ((cut?.on ?? on)?.map((p) => p[o.way]) ?? [o.from, o.to]).sort((a, b) => a - b) as [number, number]; // prettier-ignore
  const isOpenEnded = (t: Thread) => t.long === null && !t.cut?.stops.length;
  // A hole through both walls of a tube can have a thread in one of them alone. That says how long it is.
  const isAlong = (t: Thread, f: RoundFace) => isOpenEnded(t) && onOf(t)[0] < f.min[o.way] + SAME && onOf(t)[1] > f.max[o.way] - SAME; // prettier-ignore
  const isBare = shape.rounds.some((f) => f.kind === 'cylinder' && o.faces.includes(f.id) && !threads.some((t) => isAlong(t, f))); // prettier-ignore
  const all = threads.map((t) => {
    const own = { ...fromItsEnd(shape, t), name: t.name };
    if (isBare && isOpenEnded(t)) own.long = onOf(t)[1] - onOf(t)[0] + own.tip;
    const at = t.middle[o.way];
    const start = Math.abs(at - o.to) < Math.abs(at - o.from) ? 1 : -1;
    /** How far it goes from where it begins; all the way, or nobody knows, when there is no number. */
    const goes = own.long === null ? null : at - start * (own.skip + own.long - own.tip);
    const isWhole = goes === null ? t.cut?.stops.length !== 1 : start > 0 ? goes < o.from + SAME : goes > o.to - SAME; // prettier-ignore
    return { own, start: isWhole && own.skip < SAME ? 0 : start, plain: threadWords(own) };
  });
  const said = all.map(({ own, start, plain }) => {
    const isTwice = isThrough && start !== 0 && all.some((p) => p.plain === plain && p.start === -start); // prettier-ignore
    if (isTwice) return `${plain} BOTH SIDES`;
    if (start === 0 || start === usual) return plain;
    return threadWords(own, isThrough ? 'THE OTHER SIDE' : 'ITS FOOT');
  });
  return [...new Set(said)];
}

/**
 * What the threads in a hole or on a boss are, to tell which holes are alike: how far a cut one goes too, which
 * the drawing lists as missing where it stops on its way, and that there is something else that winds.
 */
export const kindOf = (o: Opening, threads: readonly Thread[], shape: PartShape): string =>
  [
    ...wordsOn(o, threads, shape, 1),
    ...threads.map(({ name, long, cut }) => (!name ? 'groove' : long === null && cut?.stops.length ? Math.hypot(...plus(cut.to, times(cut.from, -1))).toFixed(1) : '')), // prettier-ignore
  ].join();

/**
 * Whether a thread that SolidWorks could neither cut nor mark is still not there. The designer may have made it
 * since: then there is one like it at the round edge that it was to start at. Where nobody knows of such an edge, or
 * the part has none there any more, it counts as made when there is one like it, and no hole and no shaft without a
 * thread is left that it could have been for.
 */
export function isStillMissing(
  { name, middle, radius }: MissingThread,
  shape: PartShape,
  there: readonly Thread[],
): boolean {
  const threads = there.filter((t) => t.name);
  if (middle && radius !== null && shape.rounds.some((f) => isEdgeOf(f, middle, radius))) {
    // A name of their own, such as HA 8, needn't say how wide it is: there it is as wide as its edge.
    const isIt = (t: Thread) => isSameThread(t.name, name) || radiusByName(t.name) === null;
    return !threads.some((t) => isIt(t) && isAtEdge(shape, t, { middle, radius }));
  }
  if (!threads.some((t) => isSameThread(t.name, name))) return true;
  const wide = radiusByName(name) ?? 0;
  const core = Number(/CORE Ø(\d+(?:\.\d+)?)/.exec(name)?.[1] ?? 0) / 2;
  // A hole is drilled narrower than its thread, and no narrower than the core of that.
  const least = (core || wide - 0.62 * pitchByName(name)) - 0.01;
  const things = [...openingsOf(shape), ...bossesOf(shape)];
  const fits = ({ kind, radius: r }: Opening) =>
    kind === 'boss' ? Math.abs(r - wide) < CLOSE * wide : kind === 'hole' && r > least && r < wide;
  return things.some((o) => fits(o) && threadsOn(o, threads, things).length === 0);
}

/**
 * Whether a name tells the form of a thread. Its own numbers don't. Nor does one that looks like a machine
 * thread's and is none: older ones of COAL in SolidWorks named every thread so.
 */
function tellsForm(name: string): boolean {
  if (/^Ø|CORE/.test(name)) return false;
  const [, wide, pitch] = /^M(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)/i.exec(name) ?? [];
  return !pitch || isMetric({ diameter: Number(wide), pitch: Number(pitch) });
}

/**
 * What the sizes don't say of these threads, each thing once: how far one goes that stops somewhere on its
 * shaft or in its hole, unless that is `measured`; and the form of one that has only numbers for a name, or
 * another core than its name says.
 */
export function threadGaps(
  there: readonly Thread[],
  measured: ReadonlySet<Thread> = new Set(),
): DrawingGap[] {
  const threads = there.filter((t) => t.name);
  const namesOf = (all: readonly Thread[]) => [
    ...new Set(all.map(({ name }) => threadWords({ name, long: null }))),
  ];
  const isOpen = (t: Thread) => t.long === null && !!t.cut?.stops.length && !measured.has(t);
  return [
    ...namesOf(threads.filter(isOpen)).map((name) => ({ what: 'threadEnd' as const, name })),
    ...namesOf(threads.filter(({ name }) => !tellsForm(name))).map((name) => ({
      what: 'threadForm' as const,
      name,
      // How strong a screw is hangs on its core: where the name has none, nobody would hear of it.
      ...(!/CORE/.test(name) && { noCore: true as const }),
    })),
  ];
}

/** Grouped by what they are, in the order they come. */
function grouped<T>(all: readonly T[], key: (one: T) => string): [T, ...T[]][] {
  const groups = new Map<string, [T, ...T[]]>();
  for (const one of all) {
    const own = groups.get(key(one));
    if (own) own.push(one);
    else groups.set(key(one), [one]);
  }
  return [...groups.values()];
}
const alike = (...values: (number | string | boolean)[]) =>
  values.map((v) => (typeof v === 'number' ? v.toFixed(3) : String(v))).join('|');

export function cutsOf(
  part: RoundPart,
  shape: PartShape,
  ownThreads: readonly Thread[],
): RoundCuts {
  const { right, start, long, bands, walls } = part;
  const main = wayOf(right);
  const stationOf = (p: Place3) => dot(p, right) - dot(start, right);
  const onLine = (at: number) => plus(start, times(right, at));
  /** `beside`: from the middle line to the one it turns round, where that is another. */
  const boxAt = (from: number, to: number, r = 0, beside: Place3 = [0, 0, 0]): PartBox => {
    const out = times(plus(part.up, cross(right, part.up)), r);
    const ends = [plus(onLine(from), out), plus(onLine(to), times(out, -1))];
    return boxRound(...ends.map((p) => plus(p, beside)));
  };
  /** How far a place is from the middle line, the way `way` goes. */
  const offOf = (p: Place3, way: Place3) => dot(p, way) - dot(start, way);
  /** How far out the outside is, at a place along the part. */
  const outsideAt = (at: number) => {
    const b = bands.find((o) => o.outside && o.from.at < at + SAME && o.to.at > at - SAME);
    return b ? radiusAt(b, at) : part.widest;
  };
  /** How far out the hollow goes there; nothing where the part is solid. */
  const insideAt = (at: number) => {
    const b = bands.find((o) => !o.outside && o.from.at < at + SAME && o.to.at > at - SAME);
    return b ? radiusAt(b, at) : 0;
  };
  /** Whether what is so far from the middle line can be seen from an end: nothing of the part stands before it. */
  const isBare = (at: number, fromRight: boolean, inner: number, outer: number): boolean => {
    const [low, high] = fromRight ? [at, long] : [0, at];
    if (high - low < SAME) return true;
    return Array.from({ length: 24 }, (_, i) => low + ((i + 0.5) / 24) * (high - low)).every(
      (s) => outsideAt(s) < inner + SAME || insideAt(s) > outer - SAME,
    );
  };
  const hollow = bands.some((b) => !b.outside);
  /** Those of the part's own outline, and not of a hole across it. */
  const onOutline = ownThreads.filter((t) =>
    near(Math.hypot(...WAYS.map((k) => (k === main ? 0 : t.middle[k] - start[k]))), 0),
  );

  const openings = openingsOf(shape, part.own);
  const inOpening = new Set(openings.flatMap((o) => [...o.faces, ...o.mouths.flatMap((m) => m.faces)])); // prettier-ignore
  const spare = <T extends { id: number }>(faces: readonly T[]) =>
    faces.filter((f) => !part.own.has(f.id) && !inOpening.has(f.id));
  const flats = spare(shape.flats).filter((f) => near(f.looks[main], 0));
  const steps = spare(shape.flats).filter((f) => isInLine(f.looks[main]));
  const lengthwise = spare(shape.rounds).filter(
    (f) => f.kind === 'cylinder' && !f.outside && isInLine(f.along[main]),
  );

  /** How many of a flat's long sides lie on the outside of the part, and how many in its bore. */
  const rimsOf = (f: FlatFace, outside: boolean): number => {
    const round = new Set(shape.rounds.filter((r) => part.own.has(r.id) && r.outside === outside).map((r) => r.id)); // prettier-ignore
    return shape.seams.filter(
      ({ of, runs, from, to }) =>
        of.includes(f.id) &&
        of.some((id) => round.has(id)) &&
        runs === 'line' &&
        !near(stationOf(from), stationOf(to)),
    ).length;
  };
  /** The flat side of a bore, as a shaft with a flat goes into: it is seen in a cut, and not from outside. */
  const inside = new Set(
    flats
      .filter((f) => dot(start, f.looks) > f.at && rimsOf(f, false) > 0 && rimsOf(f, true) === 0)
      .map((f) => f.id),
  );

  // The part lies so that flats are seen from their edge, and what is cut across it looks at the
  // viewer. A hollow part has a cut too, which shows what goes the other way, and what is inside.
  const worth = (up: Place3) => {
    const toViewer = cross(right, up);
    const viewer = wayOf(toViewer);
    const isLevel = (f: FlatFace) => isInLine(dot(f.looks, inside.has(f.id) ? toViewer : up));
    return (
      openings.filter((o) => o.way === viewer).length * (hollow ? 0.2 : 1) +
      flats.filter(isLevel).reduce((sum, f) => sum + (inside.has(f.id) ? 1 : 0.5), 0)
    );
  };
  const [first, second] = part.lies;
  const { up } = worth(second.up) > worth(first.up) + 0.1 ? second : first;
  const toViewer = cross(right, up);
  const [viewer, upright] = [wayOf(toViewer), wayOf(up)];

  /** Whether a thread is really cut there, so that nothing round is left whole. */
  const threadAt = (at: number, r: number): Thread | undefined =>
    onOutline.find(({ cut, radius }) => {
      if (!cut || !near(radius, r)) return false;
      const ends = [cut.from, cut.to].map(stationOf);
      return at > Math.min(...ends) - SAME && at < Math.max(...ends) + SAME;
    });
  /**
   * Whether there is nothing over a flat, the way it looks: it was cut off there. The side of a slot
   * looks at the middle line, and so does what is left of a shaft of which more than half was cut
   * away: but that one goes from one side of the shaft to the other, and nothing stands across from it.
   */
  const isOpenOver = (f: FlatFace): boolean => {
    if (dot(start, f.looks) < f.at) return true;
    const isAcross = (g: FlatFace) =>
      dot(g.looks, f.looks) < -1 + 1e-6 &&
      stationOf(g.min) < stationOf(f.max) &&
      stationOf(g.max) > stationOf(f.min);
    return rimsOf(f, true) > 1 && !flats.some(isAcross);
  };
  /** Whether something was cut away at a place on the outline, just before or after it along the part. */
  const isGone = (at: number, r: number, way: Place3): boolean => {
    const p = plus(onLine(at), times(way, r));
    const beside = (a: Place3, b: Place3) => {
      const [low, high] = [stationOf(a), stationOf(b)].sort((m, n) => m - n) as [number, number];
      return at > low - SAME && at < high + SAME;
    };
    const across = WAYS.filter((k) => k !== main);
    return (
      !!threadAt(at, r) ||
      flats.some((f) => {
        if (!beside(f.min, f.max)) return false;
        const over = dot(p, f.looks) - f.at;
        return inside.has(f.id) ? over < -SAME && r < insideAt(at) + SAME : over > SAME && isOpenOver(f); // prettier-ignore
      }) ||
      lengthwise.some(
        (f) =>
          beside(f.min, f.max) &&
          Math.hypot(...across.map((k) => p[k] - f.on[k])) < f.middle[1] - SAME,
      ) || // prettier-ignore
      openings.some((o) => {
        const off = plus(p, times(o.middle, -1));
        const inside = WAYS.every((k) => Math.abs(off[k]) < o.size[k] / 2 + (k === o.way ? 0.5 : -SAME)); // prettier-ignore
        const round = Math.hypot(...WAYS.map((k) => (k === o.way ? 0 : off[k])));
        if (o.kind !== 'socket') return inside && (o.kind !== 'hole' || round < o.radius - SAME);
        const sides = shape.flats.filter((f) => o.faces.includes(f.id) && near(f.looks[o.way], 0));
        return sides.every((f) => dot(p, f.looks) > f.at + SAME) && Math.abs(off[o.way]) < o.size[o.way] / 2 + 0.5; // prettier-ignore
      })
    );
  };
  const isClear = (spot: ProfileSpot, way: Place3): boolean => {
    // At the end of a face it is that face's own side that counts.
    const sides = bands.flatMap((b) => [
      ...(near(b.from.at, spot.at) && near(b.from.r, spot.r) ? [0.01] : []),
      ...(near(b.to.at, spot.at) && near(b.to.r, spot.r) ? [-0.01] : []),
    ]);
    return (sides.length > 0 ? sides : [0]).some((by) => !isGone(spot.at + by, spot.r, way));
  };
  const isWhole = (spot: ProfileSpot): boolean =>
    Array.from({ length: 16 }, (_, i) => (i * Math.PI) / 8).every((turn) =>
      isClear(spot, plus(times(up, Math.sin(turn)), times(toViewer, Math.cos(turn)))),
    );
  /** The round edge there; or, where something took it away on that side, the corner that is left furthest out. */
  const edgeAt = (spot: ProfileSpot, way: Place3): DrawingPick => {
    const ring = { ring: onLine(spot.at), radius: spot.r };
    if (isClear(spot, way)) return ring;
    const cut = threadAt(spot.at, spot.r)?.cut;
    if (cut) {
      // A thread leaves only pieces of the edge: to a corner of one that is in view, on the near side
      // of a shaft or on the far side of a hollow. Failing that, the wall is one line from its side.
      const viewer = isInLine(dot(way, up)) ? toViewer : times(up, -1);
      const isOutside = bands.some((b) => b.outside && near(b.from.r, spot.r) && b.from.at < spot.at + SAME && b.to.at > spot.at - SAME); // prettier-ignore
      const [corner] = cut.corners
        .filter((c) => near(stationOf(c), spot.at))
        .filter((c) => offOf(c, viewer) * (isOutside ? 1 : -1) > 0.1 * spot.r)
        .sort((a, b) => dot(b, way) - dot(a, way));
      return corner ? { corner } : { line: plus(onLine(spot.at), times(way, 0.2 * spot.r)) };
    }
    const [corner] = shape.corners
      .filter((c) => near(stationOf(c), spot.at) && offOf(c, way) < spot.r + SAME)
      .sort((a, b) => dot(b, way) - dot(a, way) || dot(b, toViewer) - dot(a, toViewer));
    return corner && offOf(corner, way) > SAME ? { corner } : ring;
  };

  /** Where a size can be measured from: an end of the part that has a wall. */
  const wallAt = (at: number) => {
    const radii = walls.find((w) => near(w.at, at))?.radii;
    return radii ? { at, radius: Math.max(...radii) } : null;
  };
  const [left, far] = [wallAt(0), wallAt(long)];
  /** The end nearer to what reaches from `from` to `to`. */
  const endFor = (from: number, to: number) =>
    (left && far ? (from <= long - to + SAME ? left : far) : (left ?? far)) ?? null;

  const told = new Set<number>();
  const named = new Set<Thread>(onOutline);
  const inHole = (o: Opening) => threadsOn(o, ownThreads, openings);
  /** What is said of a hole after how wide it is, looked at from where `toViewer` goes. */
  const behind = (o: Opening, deep: number | null, toViewer: Place3): string => {
    const end = toViewer[o.way] > 0 ? 1 : -1;
    const threads = wordsOn(o, inHole(o), shape, end).map((words) => `, ${words}`);
    return [afterHole(o, deep, end), ...threads].join('');
  };
  const placers: Placer[] = [];
  const needs = { over: false, start: false };
  let n = 0;
  const next = (what: string) => `${what} ${(n += 1)}`;

  // ----- Putting them on the sheet

  type Spot = { at: number; pick: DrawingPick };
  const x = (at: number, k: number) => (at - long / 2) * k;
  const halfOf = (room: Room) => room.view.size[1] / 2;

  /** Where along the part something is, told once in each view: two holes one in the other are at one place. */
  const placesTold = new Set<string>();
  const isNewPlace = (view: ViewKey, from: Spot, to: Spot): boolean => {
    const name = alike(view, from.at, to.at);
    const isNew = !placesTold.has(name);
    placesTold.add(name);
    return isNew;
  };

  /**
   * Distances along the part, above the view they are seen in: one after the other where they fit. `opens`: from
   * the middle line to where what is measured comes out, for another can be at the same place on another side.
   */
  const alongThePart = (
    room: Room,
    k: number,
    all: { key: string; from: Spot; to: Spot; count: number }[],
    opens: Place3 = [0, 0, 0],
  ) => {
    const sized = all.map((one) => {
      const { key, from, to, count } = one;
      const box = boxRound(plus(onLine(from.at), times(opens, 0.5)), plus(onLine(to.at), opens));
      const size = { key, value: Math.abs(to.at - from.at), what: 'length' as const, count, at: [box] }; // prettier-ignore
      const ends = [x(from.at, k), x(to.at, k)] as const;
      return { ...one, size, texts: textsAlong(room, ...ends, size), more: moreAlong(room, ...ends, size) }; // prettier-ignore
    });
    // Those with room for their text between their ends come first: the others can stand beside them.
    for (const { from, to, size, texts, more } of sized.sort(
      (a, b) => a.texts.length - b.texts.length,
    )) {
      const places = (all: number[]) =>
        rows(0, 12).flatMap((row) =>
          all.map((t): SheetPoint => [t, halfOf(room) + room.mm(FIRST_SIZE + row * NEXT_SIZE)]),
        );
      room.put(
        places(texts),
        (at) => ({
          ...size,
          ways: [{ view: room.view.key, as: 'across', on: [from.pick, to.pick], at }],
        }),
        places(more),
      );
    }
  };
  /** A width across the part, on a line through what it is about, its text beyond the part. */
  const acrossThePart = (
    room: Room,
    k: number,
    size: Omit<DrawingSize, 'ways'>,
    spots: readonly { at: number; on: [DrawingPick, DrawingPick] }[],
  ) => {
    const w = room.wide(size);
    const beyond = halfOf(room) + room.mm(3) + w / 2;
    room.put(
      spots.flatMap((spot) =>
        // Past the lengths that stand above and below the view, where there are some.
        rows(0, 6).flatMap((far) =>
          [1, -1].map((way) => ({
            spot,
            at: [x(spot.at, k), way * (beyond + far * room.mm(NEXT_SIZE))] as SheetPoint,
          })),
        ),
      ),
      ({ spot, at }) => ({
        ...size,
        ways: [{ view: room.view.key, as: 'up', on: spot.on, at }],
      }),
    );
  };
  /** A width in the view of an end, below it or beside it. `ends`: from where to where it goes on the sheet. */
  const acrossTheEnd = (
    room: Room,
    size: Omit<DrawingSize, 'ways'>,
    axis: number,
    ends: readonly [number, number],
    on: DrawingPick[],
  ) => {
    const texts = textsAlong(room, ...ends, size);
    const reach = room.view.size[0] / 2;
    room.put(
      rows(0, 8).flatMap((row) =>
        texts.flatMap((t) =>
          [1, -1].map((side): SheetPoint => {
            const level = side * (reach + room.mm(FIRST_SIZE + row * NEXT_SIZE));
            return axis === 0 ? [t, -level] : [level, t];
          }),
        ),
      ),
      (at) => ({
        ...size,
        ways: [{ view: room.view.key, as: axis === 0 ? 'across' : 'up', on, at }],
      }),
    );
  };
  /** A text beyond the view, with a line to what it is about. */
  const withLine = (
    room: Room,
    size: Omit<DrawingSize, 'ways'>,
    spots: readonly { at: SheetPoint; ways: Omit<DrawingWay, 'at' | 'view'>[] }[],
  ) => {
    const w = room.wide(size);
    const [wide, high] = [room.view.size[0] / 2, halfOf(room)];
    room.putNear(
      spots.flatMap((spot) =>
        rows(0, 8).flatMap((row) =>
          [6, 16].flatMap((off) =>
            [1, -1].flatMap((side) =>
              [1, -1].map((above) => {
                const out = spot.at[0] + side * (room.mm(off) + w / 2);
                return {
                  spot,
                  to: spot.at,
                  at: [
                    // Beside a round end there is room to its sides too.
                    wide < 2 * high ? side * (Math.max(wide * 0.75, Math.abs(spot.at[0])) + room.mm(off) + w / 2) : out, // prettier-ignore
                    above * (high + room.mm(6 + row * 6)),
                  ] as SheetPoint,
                };
              }),
            ),
          ),
        ),
      ),
      ({ spot, at }) => ({
        ...size,
        ways: spot.ways.map((way) => ({ ...way, view: room.view.key, at })),
      }),
    );
  };

  // ----- What goes in across the part

  /** The view that shows an opening face on, and which way is up in it; null when none does. */
  const viewOf = (o: Opening): { view: ViewKey; up: Place3 } | null => {
    const openTo = (way: Place3) => o.open[way[o.way] > 0 ? 1 : 0];
    if (o.way === viewer) return openTo(toViewer) ? { view: 'side', up } : null;
    if (o.way !== upright) return null;
    if (!hollow) return openTo(up) ? { view: 'over', up: times(toViewer, -1) } : null;
    // The half that is left of the cut is seen from inside: what goes through its wall.
    const reaches = Math.max(...[o.from, o.to].map((at) => offOf(times(unit(o.way), at), up)));
    return reaches > SAME && openTo(times(up, -1)) ? { view: 'cut', up: toViewer } : null;
  };
  /** How deep it goes from the outside, when it ends in the part. */
  const deepOf = (o: Opening): number | null => {
    const closed = o.open.indexOf(false);
    if (closed < 0) return null;
    // Counted from the side that it opens to: its floor can lie past the middle line.
    const floor = offOf(times(unit(o.way), closed === 0 ? o.from : o.to), unit(o.way));
    return outsideAt(stationOf(o.middle)) - (closed === 0 ? floor : -floor);
  };

  /** The same thing cut in from the other side: it is told by the one that is seen. */
  const twinOf = (o: Opening) =>
    openings.find(
      (p) =>
        p !== o &&
        p.way === o.way &&
        p.kind === o.kind &&
        near(p.radius, o.radius) &&
        near(stationOf(p.middle), stationOf(o.middle)) &&
        near(p.size[main], o.size[main]) &&
        near(deepOf(p) ?? 0, deepOf(o) ?? 0) &&
        kindOf(p, inHole(p), shape) === kindOf(o, inHole(o), shape),
    );
  const seen = openings.flatMap((o) => {
    if (o.way === main) return [];
    const twin = twinOf(o);
    const view = viewOf(o) ?? (twin ? viewOf(twin) : null);
    return view && near(offOf(o.middle, view.up), 0) ? [{ o, ...view }] : [];
  });
  /** The way from the part to the viewer in one of these views: at what goes in across it. */
  const lookedAtFrom = (view: ViewKey) => (view === 'side' ? toViewer : view === 'over' ? up : times(up, -1)); // prettier-ignore
  const groups = grouped(seen, ({ o, view }) => {
    const wide = alike(view, o.kind, o.radius, o.size[main], deepOf(o) ?? 'through');
    return [wide, mouthsOf(o), kindOf(o, inHole(o), shape)].join();
  });
  for (const group of groups) {
    const { view, up: upright } = group[0];
    const viewUp = view === 'side' ? up : upright;
    if (view === 'over') needs.over = true;
    // Two that go in from opposite sides at one place are told once, and counted as two.
    const all = grouped(
      group.map(({ o }) => ({ o, at: stationOf(o.middle) })),
      (one) => alike(one.at),
    )
      .map(([one]) => one)
      .sort((a, b) => a.at - b.at);
    for (const { o } of group) {
      for (const id of [...o.faces, ...o.mouths.flatMap((m) => m.faces)]) told.add(id);
      for (const t of inHole(o)) named.add(t);
    }
    const [{ o }] = all as [(typeof all)[number]];
    const { kind, radius } = o;
    const [halfLong, halfWide] = [o.size[main] / 2, (o.size.reduce((s, v) => s + v, 0) - o.size[main] - o.size[o.way]) / 2]; // prettier-ignore
    const middleAt = onLine;
    const across = (at: number, by: number): DrawingPick => ({
      line: plus(middleAt(at), times(upright, by)),
    });
    /** The round end of a slot, or a whole hole, by its middle or by its side. */
    const round = (at: number, to: 'middle' | 'near' | 'far', side: number): DrawingPick => ({
      arc: middleAt(at),
      radius,
      by: plus(middleAt(at), times(right, side * radius)),
      to,
    });
    const first = all[0]!;
    const last = all.at(-1)!;
    const end = endFor(first.at - halfLong, last.at + halfLong);
    const fromLeft = !end || near(end.at, 0);
    const line = fromLeft ? all : [...all].reverse();
    const way = fromLeft ? 1 : -1;
    const endPick: Spot | null = end && { at: end.at, pick: edgeAt({ at: end.at, r: end.radius }, viewUp) }; // prettier-ignore
    const isHole = kind === 'hole';
    const isLong = kind === 'slot' && o.long === main;
    /** The side of one that is nearer to the end it is measured from, or further. */
    const sideOf = (one: { at: number }, further: boolean, against: 'near' | 'far'): Spot => {
      const by = (further ? 1 : -1) * way;
      const at = one.at + by * halfLong;
      return {
        at,
        pick: isLong ? round(one.at + by * (halfLong - radius), against, by) : across(at, 0),
      };
    };
    const middle = (one: { at: number }): Spot => ({
      at: one.at,
      pick: round(one.at, 'middle', -way),
    });
    /** The gaps from one to the next: once, with how many there are, when they are all the same. */
    const gapsOf = (from: (one: { at: number }) => Spot, to: (one: { at: number }) => Spot) => {
      const gaps = line.slice(1).map((one, i) => ({ from: from(line[i]!), to: to(one) }));
      const wide = gaps.map((g) => Math.abs(g.to.at - g.from.at));
      const same = gaps.length > 1 && wide.every((w) => near(w, wide[0]!));
      return (same ? gaps.slice(0, 1) : gaps).map((g) => ({
        key: next('gap'),
        ...g,
        count: same ? gaps.length : 1,
      }));
    };
    const place = next('place');
    const lengths = isHole
      ? [
          ...(endPick ? [{ key: place, from: endPick, to: middle(line[0]!), count: 1 }] : []),
          ...gapsOf(middle, middle),
        ].filter((l) => isNewPlace(view, l.from, l.to))
      : [
          ...(endPick
            ? [{ key: place, from: endPick, to: sideOf(line[0]!, false, 'near'), count: 1 }]
            : []),
          {
            key: next('long'),
            from: sideOf(line[0]!, false, 'far'),
            to: sideOf(line[0]!, true, 'far'),
            count: group.length,
          },
          ...gapsOf(
            (one) => sideOf(one, true, 'near'),
            (one) => sideOf(one, false, 'near'),
          ),
        ];
    const [name, deep, count] = [next('cut'), deepOf(o), group.length];
    const at = group.map((g) => boxOf(g.o));
    const mouth = times(unit(o.way), offOf(times(unit(o.way), o.open[1] ? o.to : o.from), unit(o.way))); // prettier-ignore
    const after = behind(o, deep, lookedAtFrom(view));
    placers.push((rooms, k) => {
      const room = rooms[view]!;
      alongThePart(room, k, lengths, mouth);
      if (isHole) {
        const size = { key: name, value: 2 * radius, what: 'diameter' as const, count, at, ...(after && { after }) }; // prettier-ignore
        const spots = line.map((one) => {
          const pick: DrawingPick = {
            arc: middleAt(one.at),
            radius,
            by: plus(middleAt(one.at), times(upright, radius)),
            to: 'middle',
          };
          const at: SheetPoint = [x(one.at, k), 0];
          return { at, ways: [{ as: 'circle' as const, on: [pick] }, { as: 'note' as const, on: [pick] }] }; // prettier-ignore
        });
        withLine(room, size, spots);
        return;
      }
      const size = { key: name, value: 2 * halfWide, what: 'length' as const, count, at, ...(after && { after }) }; // prettier-ignore
      acrossThePart(
        room,
        k,
        size,
        line.map((one) => ({ at: one.at, on: [across(one.at, halfWide), across(one.at, -halfWide)] })), // prettier-ignore
      );
      if (kind === 'window' && radius > SAME) {
        const corner = { key: `${name} corner`, value: radius, what: 'radius' as const, count: 4 * count, at }; // prettier-ignore
        const spots = line.map((one) => {
          const by = plus(
            onLine(one.at + halfLong - radius * (1 - Math.SQRT1_2)),
            times(upright, halfWide - radius * (1 - Math.SQRT1_2)),
          );
          const at: SheetPoint = [x(one.at + halfLong, k), halfWide * k];
          return { at, ways: [{ as: 'radius' as const, on: [{ line: by }] }] };
        });
        withLine(room, corner, spots);
      }
    });
  }

  // ----- Flats, squares, and slots across an end

  const flatGroups = grouped(flats, (f) =>
    alike(f.min[main], f.max[main], Math.abs(f.at - dot(f.looks, start))),
  );
  /**
   * What is right across from a single flat, where that is straight and nothing was cut into it: the
   * far side of the shaft, or of the bore it is in. Where along the part, and how far from the
   * middle line.
   */
  const acrossFrom = (f: FlatFace, [low, high]: [number, number]): ProfileSpot[] => {
    const isInside = inside.has(f.id);
    const all = [0, 0.3, -0.3, 0.45, -0.45].flatMap((share) => {
      const at = (low + high) / 2 + share * (high - low);
      const face = bands.find((b) => b.outside !== isInside && b.kind === 'straight' && b.from.at < at - SAME && b.to.at > at + SAME); // prettier-ignore
      return face && isClear({ at, r: face.from.r }, times(f.looks, isInside ? 1 : -1)) ? [{ at, r: face.from.r }] : []; // prettier-ignore
    });
    // All of them over one shaft: the size is the same wherever it stands.
    return all.filter((s) => near(s.r, all[0]!.r));
  };
  /** Flats that are told together: two across from each other, or one and the round across from it. */
  interface FlatSize {
    /** All that is told by it, and the one it is measured on, which can be in pieces. */
    faces: readonly FlatFace[];
    flat: FlatFace;
    /** From where to where along the part. */
    reach: [number, number];
    /**
     * Where it can be measured: how far along, and how far from the middle line each side is, the way
     * the flat looks. `round`: the other side is the round one, this far out.
     */
    spots: readonly { at: number; on: [number, number]; round?: number }[];
    what: DrawingSize['what'];
  }
  const piecesOf = ({ faces, flat }: FlatSize) =>
    faces.filter((f) => f.looks.every((v, k) => near(v, flat.looks[k]!)));
  /**
   * Whether flats are seen at all where they are seen from their edge: the floor of a keyway stands
   * behind its side. Of a cut only the half that lies up is left, and it is looked at from below.
   */
  const isInView = (it: FlatSize, view: ViewKey): boolean => {
    const viewer = view === 'side' ? toViewer : view === 'over' ? up : times(up, -1);
    const pieces = piecesOf(it);
    const ends = pieces.flatMap((f) => [f.min, f.max].map((p) => offOf(p, viewer)));
    const [far, close] = [Math.min(...ends), Math.max(...ends)];
    if (view === 'cut' && far < -SAME && close > SAME) return true;
    if (view === 'cut' && far > -SAME) return false;
    return !shape.seams.some(
      ({ inner, of, from, to }) =>
        inner &&
        pieces.some((f) => of.includes(f.id)) &&
        [from, to].every((p) => near(offOf(p, viewer), close)) &&
        !near(stationOf(from), stationOf(to)),
    );
  };
  /** Each length once: two flats that end at one place say it together. */
  const lengthsTold = new Set<string>();
  /**
   * Where flats begin and end along the part, measured in this view; null when that can't be told.
   * Nothing, where they end only because the part does, or what they are on.
   */
  const lengthsOf = (it: FlatSize, view: ViewKey, way: Place3) => {
    const { reach } = it;
    const pieces = new Set(piecesOf(it).map((f) => f.id));
    const seams = shape.seams.filter((s) => s.of.some((id) => pieces.has(id)));
    const viewer = view === 'side' ? toViewer : up;
    const cornerAt = (at: number): Spot | null => {
      const ends = seams
        .filter((s) => [s.from, s.to].every((p) => near(stationOf(p), at)))
        .flatMap((s) => [s.from, s.to])
        .sort((a, b) => dot(b, viewer) - dot(a, viewer));
      return ends[0] ? { at, pick: { corner: ends[0] } } : null;
    };
    /** Whether it ends there only because the outline does: at a shoulder, or where a curve runs out of it. */
    const endsByItself = (at: number) =>
      seams.some((s) => {
        const next = pieces.has(s.of[0]) ? s.of[1] : s.of[0];
        const [from, to] = [s.from, s.to].map(stationOf) as [number, number];
        return part.own.has(next) && (near(from, at) || near(to, at) || !near(from, to));
      }) && !steps.some((s) => near(stationOf(times(s.looks, s.at)), at) && seams.some((m) => m.of.includes(s.id))); // prettier-ignore
    const end = endFor(...reach);
    const [freeLow, freeHigh] = reach.map((at) => near(at, 0) || near(at, long) || (cornerAt(at) === null && endsByItself(at)) || walls.some((w) => near(w.at, at))) as [boolean, boolean]; // prettier-ignore
    const endPick: Spot | null = end && { at: end.at, pick: edgeAt({ at: end.at, r: end.radius }, way) }; // prettier-ignore
    const [low, high] = [cornerAt(reach[0]), cornerAt(reach[1])];
    if ((!freeLow && !low) || (!freeHigh && !high) || (!endPick && !(freeLow && freeHigh)))
      return null;
    const nearer = !freeLow && !freeHigh ? (near(endPick!.at, 0) ? low! : high!) : freeLow ? high : low; // prettier-ignore
    const all = [
      ...(freeLow && freeHigh ? [] : [{ from: endPick!, to: nearer! }]),
      ...(!freeLow && !freeHigh ? [{ from: low!, to: high! }] : []),
    ];
    return all.map((l) => ({ ...l, name: alike(...[l.from.at, l.to.at].sort((a, b) => a - b)) })); // prettier-ignore
  };
  /** Both sides of what a flat is measured by, on the end that shows it; null when neither does. */
  const onAnEnd = (it: FlatSize) => {
    const { reach, flat, faces, spots } = it;
    const [{ on, round }] = spots as [(typeof spots)[number]];
    for (const view of ['end', 'start'] as const) {
      const isRight = view === 'end';
      const at = isRight ? reach[1] : reach[0];
      if (!on.every((off, i) => (i === 1 && round) || isBare(at, isRight, Math.abs(off), Math.abs(off)))) continue; // prettier-ignore
      /** The middle of the edge a flat has there. */
      const edgeOf = (sign: number): DrawingPick | null => {
        const own = faces.filter((f) => near(dot(f.looks, flat.looks), sign));
        const [edge] = shape.seams.filter(
          ({ of, runs, from, to }) =>
            runs === 'line' &&
            own.some((f) => of.includes(f.id)) &&
            [from, to].every((p) => near(stationOf(p), at)),
        );
        return edge ? { line: times(plus(edge.from, edge.to), 0.5) } : null;
      };
      const far = Math.sign(on[1] - on[0]);
      const face = round && bands.find((b) => b.outside !== inside.has(flat.id) && b.kind === 'straight' && near(b.from.r, round) && b.from.at < at + SAME && b.to.at > at - SAME); // prettier-ignore
      const rim = face && { at: isRight ? face.to.at : face.from.at, r: face.from.r };
      if (round && (!rim || !isClear(rim, times(flat.looks, far)) || !isBare(rim.at, isRight, rim.r, rim.r))) continue; // prettier-ignore
      const second = rim ? ({ arc: onLine(rim.at), radius: rim.r, by: plus(onLine(rim.at), times(flat.looks, far * rim.r)), to: 'far' } as DrawingPick) : edgeOf(-1); // prettier-ignore
      const first = edgeOf(1);
      if (first && second) return { view, on: [first, second] as [DrawingPick, DrawingPick] };
    }
    return null;
  };
  /** Says of flats how far they are from what is across from them, and where along the part they are. */
  function tellFlats(it: FlatSize): boolean {
    const { faces, flat, reach, spots, what } = it;
    const { looks } = flat;
    const isInside = inside.has(flat.id);
    const views: [ViewKey, Place3][] = [
      ...(isInside ? [] : [['side', up] as [ViewKey, Place3]]),
      hollow ? ['cut', toViewer] : ['over', times(toViewer, -1)],
    ];
    const fromSide = views.find(([view, way]) => isInLine(dot(looks, way)) && isInView(it, view)); // prettier-ignore
    const fromEnd = fromSide ? null : onAnEnd(it);
    // What is told from the end lies face on to the viewer beside it: or, inside, in the cut.
    const [lengthView, way] = fromSide ?? (isInside ? (['cut', toViewer] as const) : (['side', up] as const)); // prettier-ignore
    const isFaceOn = fromSide || (isInside ? hollow : dot(looks, toViewer) > 0.5);
    const lengths = lengthsOf(it, lengthView, way)?.filter((l) => !lengthsTold.has(l.name));
    const isLevel = [up, toViewer].some((way) => isInLine(dot(looks, way)));
    if (!isLevel || !lengths || (!fromSide && !fromEnd) || (lengths.length > 0 && !isFaceOn)) return false; // prettier-ignore
    for (const l of lengths) lengthsTold.add(l.name);
    if (lengthView === 'over') needs.over = true;
    if (fromEnd?.view === 'start') needs.start = true;
    for (const f of faces) told.add(f.id);
    // The walls it ends on are where it begins and ends.
    for (const s of steps) if (reach.some((at) => near(stationOf(times(s.looks, s.at)), at))) told.add(s.id); // prettier-ignore
    const [{ on }] = spots as [(typeof spots)[number]];
    const at = [what === 'length' ? boxRound(...reach.map((s, i) => plus(onLine(s), times(looks, on[i]!)))) : boxAt(...reach, on[0])]; // prettier-ignore
    const size = { key: next('across'), value: Math.abs(on[0] - on[1]), what, count: 1, at };
    const own = lengths.map(({ from, to }) => ({ key: next('flat'), from, to, count: 1 }));
    placers.push((rooms, k) => {
      if (own.length > 0) alongThePart(rooms[lengthView]!, k, own);
      if (fromSide) {
        const [view, up] = fromSide;
        const line = (at: number, by: number): DrawingPick => ({ line: plus(onLine(at), times(looks, by)) }); // prettier-ignore
        // The side that is up comes first.
        const upFirst = ([a, b]: [number, number]): [number, number] => ((a - b) * dot(looks, up) > 0 ? [a, b] : [b, a]); // prettier-ignore
        acrossThePart(rooms[view]!, k, size, spots.map(({ at, on }) => ({ at, on: upFirst(on).map((by) => line(at, by)) as [DrawingPick, DrawingPick] }))); // prettier-ignore
      } else if (fromEnd) {
        const room = rooms[fromEnd.view]!;
        const axis = isInLine(dot(looks, up)) ? 1 : 0;
        const sign = dot(looks, axis === 0 ? room.view.right : up);
        acrossTheEnd(room, size, axis, [on[0] * sign * k, on[1] * sign * k], fromEnd.on);
      }
    });
    return true;
  }
  for (const group of flatGroups) {
    const [one] = group;
    const reach = [one.min, one.max].map((p) => stationOf(p)).sort((a, b) => a - b) as [number, number]; // prettier-ignore
    /** How far it is from the middle line, the way it looks: less than nothing for the side of a slot. */
    const off = one.at - dot(one.looks, start);
    const sides = grouped(group, (f) => alike(...f.looks));
    const across = (f: FlatFace) => group.some((g) => dot(g.looks, f.looks) < -1 + 1e-6);
    // A square or a hex is told by one pair of its sides; two pairs that are not are told by neither.
    const isSquare = sides.length === 4 && off > 0 && sides.every(([f]) => across(f) && sides.some(([g]) => near(dot(g.looks, f.looks), 0))); // prettier-ignore
    const isHex = sides.length === 6 && off > 0;
    if (isSquare || isHex || (sides.length === 2 && across(one))) {
      const what = isSquare ? 'square' : isHex ? 'hex' : 'length';
      const spots = [0, 0.3, -0.3].map((share) => ({
        at: (reach[0] + reach[1]) / 2 + share * (reach[1] - reach[0]),
        on: [off, -off] as [number, number],
      }));
      // By the pair of them that a view shows from its edge.
      sides.some(([flat]) => across(flat) && tellFlats({ faces: group, flat, reach, spots, what }));
      continue;
    }
    // One flat side, with only the round across from it: how far it is from there, as it is measured.
    for (const faces of sides) {
      const [flat] = faces;
      const isInside = inside.has(flat.id);
      if (!isInside && !isOpenOver(flat)) continue;
      const spots = acrossFrom(flat, reach).map(({ at, r }) => ({ at, on: [off, isInside ? r : -r] as [number, number], round: r })); // prettier-ignore
      if (spots.length > 0) tellFlats({ faces, flat, reach, spots, what: 'length' });
    }
  }

  // ----- Grooves along it, and what goes into its ends: seen from the end they come out at

  const endUp = up;
  type Along = {
    id: number[];
    middle: Place3;
    radius: number;
    /** From where to where along the part it goes, a hole with its wider mouths. */
    from: number;
    to: number;
    /** Where a hole itself begins and ends: that is where its edge is. */
    ends: [number, number];
    /** Whether a hole is open there. */
    open?: [boolean, boolean];
  };
  /**
   * Told in the view of an end: how many there are round the part, how wide, and how far apart. `after`: what
   * is said of a hole behind that, looked at from there.
   */
  const roundTheEnd = (
    group: readonly Along[],
    what: 'groove' | 'hole',
    after: (toViewer: Place3) => string = () => '',
  ): boolean => {
    const [one] = group as [Along];
    const right2 = times(toViewer, -1);
    const [low, high] = [Math.min(one.from, one.to), Math.max(one.from, one.to)];
    const off = Math.hypot(offOf(one.middle, up), offOf(one.middle, toViewer));
    /** It comes out at that end, or a hole does at the bottom of what is wider there. */
    const comesOut = (atEnd: boolean) =>
      near(atEnd ? high : low, atEnd ? long : 0) ||
      (!!one.open?.[atEnd ? 1 : 0] &&
        isBare(atEnd ? high : low, atEnd, off - one.radius, off + one.radius));
    // From the left end, where that is drawn anyway and less has to be said there.
    const left = times(right, -1);
    const isBetterThere =
      needs.start && comesOut(false) && after(left).length < after(right).length;
    const atRight = comesOut(true) && !isBetterThere;
    if (!atRight && !comesOut(false)) return false;
    const behind = after(atRight ? right : left);
    const view: ViewKey = atRight ? 'end' : 'start';
    const across = atRight ? right2 : toViewer;
    const face = onLine(atRight ? high : low);
    const place = (a: Along): [number, number] => [offOf(a.middle, across), offOf(a.middle, endUp)];
    const away = group.map((a) => Math.hypot(...place(a)));
    if (away.some((r) => !near(r, away[0]!)) || away[0]! < SAME) return false;
    const turns = group.map((a) => Math.atan2(place(a)[1], place(a)[0])).sort((a, b) => a - b);
    const step = (2 * Math.PI) / group.length;
    if (!turns.every((t, i) => i === 0 || Math.abs(t - turns[i - 1]! - step) < 1e-3)) return false;
    // Two of them right across from each other, level or upright: that is what can be measured. Or
    // one hole, from the middle of the part.
    const rim = wallAt(atRight ? long : 0);
    const level = [0, 1].map((axis) => ({ axis, pair: group.filter((a) => near(place(a)[1 - axis]!, 0)) })); // prettier-ignore
    const straight =
      level.find((l) => l.pair.length === 2) ??
      (what === 'hole' && rim ? level.find((l) => l.pair.length === 1) : undefined);
    if (!straight) return false;
    if (view === 'start') needs.start = true;
    /** The edge of a hole, which has a place on every side of it for a line from a text. */
    const edgeOf = (a: Along): DrawingPick => {
      const at = atRight ? Math.max(...a.ends) : Math.min(...a.ends);
      const [u, v] = place(a);
      return { ring: plus(onLine(at), plus(times(across, u), times(endUp, v))), radius: a.radius };
    };
    const pickOf = (a: Along, to: 'middle' | 'near'): DrawingPick => {
      const [u, v] = place(a);
      const centre = plus(face, plus(times(across, u), times(endUp, v)));
      // Picked on its flank: at its very bottom another edge may touch it.
      const [far, r] = [Math.hypot(u, v), a.radius];
      const opens = (far * far + r * r - part.widest ** 2) / (2 * far * r);
      const turn = Math.atan2(-v, -u) + 0.6 * Math.acos(Math.min(1, Math.max(-1, opens)));
      const by = plus(centre, plus(times(across, r * Math.cos(turn)), times(endUp, r * Math.sin(turn)))); // prettier-ignore
      return { arc: centre, radius: r, by, to };
    };
    const { axis, pair } = straight;
    const isGroove = what === 'groove';
    const isPair = pair.length === 2;
    const apart = (isPair ? 2 : 1) * away[0]! - (isGroove ? 2 * one.radius : 0);
    const middleOfPart = (): DrawingPick[] => {
      if (isPair || !rim) return [];
      const middle = onLine(rim.at);
      const ways = [across, endUp, times(across, -1), times(endUp, -1)];
      const way = ways.find((w) => isClear({ at: rim.at, r: rim.radius }, w)) ?? across;
      return [{ arc: middle, radius: rim.radius, by: plus(middle, times(way, rim.radius)), to: 'middle' }]; // prettier-ignore
    };
    const [own, between] = [next(what), next('between')];
    /** From the middle of the part to its own, or to the side of a groove that is nearer to that. */
    const beside = (a: Along, share = 1) =>
      times(plus(a.middle, times(onLine(stationOf(a.middle)), -1)), share);
    const sides = pair.map((a) => beside(a, isGroove ? 1 - a.radius / away[0]! : 1));
    if (!isPair) sides.push([0, 0, 0]);
    const at = [boxRound(...sides.flatMap((s) => [one.from, one.to].map((e) => plus(onLine(e), s))))]; // prettier-ignore
    placers.push((rooms, k) => {
      const room = rooms[view]!;
      const size = { key: between, value: apart, what: 'length' as const, count: 1, at };
      // From one to the other, or to the middle of the part; of grooves it is what is between them.
      const ends = pair.map((a) => (place(a)[axis]! - (isGroove ? Math.sign(place(a)[axis]!) * a.radius : 0)) * k); // prettier-ignore
      const on = [...middleOfPart(), ...pair.map((a) => pickOf(a, isGroove ? 'near' : 'middle'))];
      acrossTheEnd(room, size, axis, [ends[0]!, isPair ? ends[1]! : 0], on);
      const wide = {
        key: own,
        value: isGroove ? one.radius : 2 * one.radius,
        what: isGroove ? ('radius' as const) : ('diameter' as const),
        count: group.length,
        at: group.map((a) => boxAt(a.from, a.to, a.radius, beside(a))),
        ...(behind && { after: behind }),
      };
      withLine(
        room,
        wide,
        group.map((a) => {
          const [u, v] = place(a);
          const ways = isGroove
            ? [{ as: 'radius' as const, on: [pickOf(a, 'middle')] as [DrawingPick] }]
            : [
                { as: 'circle' as const, on: [edgeOf(a)] as [DrawingPick] },
                { as: 'circle' as const, on: [pickOf(a, 'middle')] as [DrawingPick] },
              ];
          return { at: [u * k, v * k], ways };
        }),
      );
    });
    for (const a of group) for (const id of a.id) told.add(id);
    return true;
  };

  for (const group of grouped(lengthwise, (f: RoundFace) =>
    alike(f.middle[1], Math.hypot(offOf(f.on, up), offOf(f.on, toViewer)), f.turn < 359),
  )) {
    // prettier-ignore
    const [one] = group;
    if (one.turn > 359) continue;
    const lines = grouped(group, (f) => alike(offOf(f.on, up), offOf(f.on, toViewer)));
    roundTheEnd(
      lines.map((faces) => {
        const ends = faces.flatMap((f) => [stationOf(f.min), stationOf(f.max)]);
        return {
          id: faces.map((f) => f.id),
          middle: faces[0].on,
          radius: faces[0].middle[1],
          from: Math.min(...ends),
          to: Math.max(...ends),
          ends: [Math.min(...ends), Math.max(...ends)] as [number, number],
        };
      }),
      'groove',
    );
  }
  /** Where along the part an opening is open, its left end first. */
  const openOf = ({ open: [a, b] }: Opening): [boolean, boolean] =>
    right[main] > 0 ? [a, b] : [b, a];
  const lengthHoles = openings.filter((o) => o.way === main && o.kind === 'hole');
  const holeGroups = grouped(lengthHoles, (o) =>
    alike(o.radius, o.size[main], o.open.join(), mouthsOf(o), kindOf(o, inHole(o), shape)),
  );
  const tellHoles = (group: readonly [Opening, ...Opening[]]) => {
    const ends = (o: Opening) =>
      [o.from, o.to].map((at) => stationOf(times(unit(main), at))).sort((a, b) => a - b) as [number, number]; // prettier-ignore
    const isTold = roundTheEnd(
      group.map((o) => {
        const [from, to] = ends(o);
        const mouths = o.mouths.map((m) => stationOf(times(unit(main), m.from)));
        return {
          id: [...o.faces, ...o.mouths.flatMap((m) => m.faces)],
          middle: o.middle,
          radius: o.radius,
          from: Math.min(from, ...mouths),
          to: Math.max(to, ...mouths),
          ends: [from, to] as [number, number],
          open: openOf(o),
        };
      }),
      'hole',
      (toViewer) => behind(group[0], depthOf(group[0]), toViewer),
    );
    if (isTold) for (const o of group) for (const t of inHole(o)) named.add(t);
  };
  /** Whether it is sunk at the left end, or a thread in it begins there and stops on its way: that is told best from there. */
  const isFromLeft = ([o]: readonly [Opening, ...Opening[]]) =>
    behind(o, null, times(right, -1)).length < behind(o, null, right).length;
  for (const group of holeGroups) if (!isFromLeft(group)) tellHoles(group);

  // ----- Sockets: a hex or a square for a driver, in the middle of an end

  interface Socket {
    sides: FlatFace[];
    ids: number[];
    from: number;
    to: number;
    open: [boolean, boolean];
    corner: number;
  }
  const isMiddle = (p: Place3) => near(Math.hypot(offOf(p, up), offOf(p, toViewer)), 0);
  const sockets: Socket[] = [
    ...openings
      .filter(
        (o) => o.way === main && (o.kind === 'socket' || o.kind === 'window') && isMiddle(o.middle),
      ) // prettier-ignore
      .map((o) => {
        const [from, to] = [o.from, o.to].map((at) => stationOf(times(unit(main), at))).sort((a, b) => a - b) as [number, number]; // prettier-ignore
        const sides = shape.flats.filter((f) => o.faces.includes(f.id) && near(f.looks[main], 0));
        return { sides, ids: o.faces, from, to, open: openOf(o), corner: o.radius };
      }),
    // One whose corners a round hole took away: its sides are all that is left of it.
    ...flatGroups
      .filter((group) => group[0].at - dot(group[0].looks, start) < -SAME)
      .map((group) => {
        const [from, to] = [group[0].min, group[0].max].map(stationOf).sort((a, b) => a - b) as [number, number]; // prettier-ignore
        return { sides: group, ids: group.map((f) => f.id), from, to, open: [true, true] as [boolean, boolean], corner: 0 }; // prettier-ignore
      }),
  ];
  for (const { sides, ids, from, to, open, corner } of sockets) {
    const offs = sides.map((f) => -(f.at - dot(f.looks, start)));
    const [off] = offs as [number];
    if ((sides.length !== 4 && sides.length !== 6) || offs.some((o) => !near(o, off))) continue;
    // The middle of each is right across from the middle line. A channel across a bore leaves four flats as far from
    // that, and three slits in a sleeve leave six: those lie beside it.
    const isBeside = (f: FlatFace) => {
      const middle = times(plus(f.min, f.max), 0.5);
      return !near(offOf(middle, cross(f.looks, right)), 0);
    };
    if (sides.some(isBeside)) continue;
    const isSeenFrom = (atEnd: boolean) =>
      open[atEnd ? 1 : 0] && isBare(atEnd ? to : from, atEnd, off, off);
    const atRight = isSeenFrom(true);
    if (!atRight && !isSeenFrom(false)) continue;
    const view: ViewKey = atRight ? 'end' : 'start';
    const opens = atRight ? to : from;
    // A bevel at its mouth is a part of it: it is as deep as from where that begins.
    const mouth = bands
      .filter(
        (b) =>
          !b.outside && b.kind === 'taper' && b.from.at < opens + SAME && b.to.at > opens - SAME,
      ) // prettier-ignore
      .reduce((at, b) => (atRight ? Math.max(at, b.to.at) : Math.min(at, b.from.at)), opens);
    const closed = !open[atRight ? 0 : 1];
    const after = closed ? ` X ${two(Math.abs((atRight ? from : to) - mouth))} DEEP` : '';
    // Somewhere inside it is told where it begins and where it ends, on the cut.
    const shoulders = [from, to].map((at): Spot | null => {
      const corners = shape.seams
        .filter((s) => s.of.some((id) => ids.includes(id)))
        .flatMap((s) => [s.from, s.to])
        .filter((p) => near(stationOf(p), at) && offOf(p, up) < SAME)
        .sort((a, b) => Math.abs(offOf(b, toViewer)) - Math.abs(offOf(a, toViewer)));
      const [p] = corners.filter((c) => offOf(c, toViewer) > 0);
      return p ? { at, pick: { corner: p } } : null;
    });
    const isAtEnd = near(mouth, atRight ? long : 0);
    const end = endFor(from, to);
    const lengths: { key: string; from: Spot; to: Spot; count: number }[] = [];
    if (!closed && !(isAtEnd && near(atRight ? from : to, atRight ? 0 : long))) {
      const [low, high] = shoulders;
      if (!hollow || !end || !low || !high) continue;
      const pick: Spot = { at: end.at, pick: edgeAt({ at: end.at, r: end.radius }, toViewer) };
      const [first, last] = near(end.at, 0) ? [low, high] : [high, low];
      // One that begins at that end itself has no place to say.
      if (!near(first.at, end.at))
        lengths.push({ key: next('socket place'), from: pick, to: first, count: 1 });
      lengths.push({ key: next('socket long'), from: first, to: last, count: 1 });
    } else if (!isAtEnd) continue;
    if (view === 'start') needs.start = true;
    for (const id of ids) told.add(id);
    for (const s of steps) if ([from, to].some((at) => near(stationOf(times(s.looks, s.at)), at))) told.add(s.id); // prettier-ignore
    const across = atRight ? times(toViewer, -1) : toViewer;
    const size = {
      key: next('socket'),
      value: 2 * off,
      what: sides.length === 6 ? ('hex' as const) : ('square' as const),
      count: 1,
      at: [boxAt(from, to, off)],
      ...(after && { after }),
    };
    const own = next('socket corner');
    const side = (way: Place3, by: number): DrawingPick => ({ line: plus(onLine(opens), times(way, by)) }); // prettier-ignore
    // Two sides level or upright, right across from each other: that can be measured.
    const axis = [across, endUp].findIndex((way) => sides.some((f) => isInLine(dot(f.looks, way)))); // prettier-ignore
    placers.push((rooms, k) => {
      if (lengths.length > 0) alongThePart(rooms.cut!, k, lengths);
      const room = rooms[view]!;
      if (axis < 0) {
        const spots = sides.map((f) => {
          const p = plus(onLine(opens), times(f.looks, -off));
          const at: SheetPoint = [offOf(p, across) * k, offOf(p, endUp) * k];
          return { at, ways: [{ as: 'note' as const, on: [{ line: p }] }] };
        });
        withLine(room, size, spots);
      } else {
        const way = [across, endUp][axis]!;
        acrossTheEnd(room, size, axis, [-off * k, off * k], [side(way, off), side(way, -off)]);
      }
      if (corner > SAME) {
        const by = off - corner * (1 - Math.SQRT1_2);
        const spots = [
          [1, 1],
          [-1, 1],
          [1, -1],
          [-1, -1],
        ].map(([a, b]) => {
          const p = plus(onLine(opens), plus(times(across, a! * by), times(endUp, b! * by)));
          return { at: [a! * by * k, b! * by * k] as SheetPoint, ways: [{ as: 'radius' as const, on: [{ line: p }] }] }; // prettier-ignore
        });
        withLine(room, { key: own, value: corner, what: 'radius', count: 4, at: size.at }, spots);
      }
    });
  }

  // By now it is known whether the view of the left end is drawn.
  for (const group of holeGroups) if (isFromLeft(group)) tellHoles(group);

  // ----- Threads, and what is left without a size

  /** The face a thread is on: it starts at one of its ends. A bevel there has the same edge. */
  const faceOf = (t: PartThread) => {
    const all = bands.filter((b) => [b.from, b.to].some((s) => near(s.at, stationOf(t.middle)) && near(s.r, t.radius))); // prettier-ignore
    return all.find((b) => b.kind === 'straight') ?? all[0];
  };
  // Where one stops on its shaft is measured as designers do: to a corner where its groove ends.
  const ended = new Set<Thread>();
  for (const t of onOutline) {
    const face = faceOf(t);
    if (!t.name || !t.cut?.stops.length || t.long !== null || !face?.outside) continue;
    const { cut } = t;
    const [stops, ends] = [cut.stops, [cut.from, cut.to]].map((all) => all.map(stationOf)) as [number[], number[]]; // prettier-ignore
    const lengths = stops.flatMap((at) => {
      // From the end that it comes out at: that is how long it is.
      const comesOut = stops.length > 1 ? null : ends.some((e) => e < at - SAME) ? left : far;
      const end = comesOut ?? endFor(at, at);
      const [corner] = cut.corners
        .filter((c) => near(stationOf(c), at) && offOf(c, toViewer) > 0.1 * t.radius)
        .sort((a, b) => dot(b, up) - dot(a, up));
      if (!end || !corner) return [];
      const from: Spot = { at: end.at, pick: edgeAt({ at: end.at, r: end.radius }, up) };
      return [{ key: next('thread end'), from, to: { at, pick: { corner } }, count: 1 }];
    });
    if (lengths.length < stops.length) continue;
    ended.add(t);
    placers.push((rooms, k) => alongThePart(rooms.side!, k, lengths));
  }
  const toldOf = (t: Thread) => {
    const [edge, face] = [stationOf(t.middle), faceOf(t)];
    const outside = face?.outside ?? true;
    const way = face && near(face.to.at, edge) ? -1 : 1;
    const own = fromItsEnd(shape, t);
    const begins = edge + way * (own.skip - own.tip);
    const from = way > 0 ? begins : long - begins;
    const words = threadWords({ ...own, name: t.name, skip: own.skip && from }, own.skip ? (way > 0 ? 'THE LEFT END' : 'THE RIGHT END') : undefined); // prettier-ignore
    const far = (way > 0 ? face?.to.at : face?.from.at) ?? edge;
    const [first, last] = t.cut
      ? [stationOf(t.cut.from), stationOf(t.cut.to)]
      : [begins, own.long === null ? far : begins + way * own.long];
    const said = { words, outside, box: boxAt(first, last, t.radius) };
    // On a ridge of it, on the side that is up in the view it is named in.
    if (t.cut) return { ...said, at: stationOf(t.cut.top(outside ? up : toViewer)) };
    // Half-way along what it has of the first face it is on: it can begin behind a collar or a ring.
    const ends = [begins, begins + way * (own.long ?? Infinity)].sort((a, b) => a - b) as [number, number]; // prettier-ignore
    const [on] = bands
      .filter((b) => b.kind === 'straight' && b.outside === outside && near(b.from.r, t.radius))
      .map((b) => [Math.max(b.from.at, ends[0]), Math.min(b.to.at, ends[1])] as const)
      .filter(([a, b]) => b - a > SAME)
      .sort(([a], [b]) => way * (a - b));
    return { ...said, at: on ? (on[0] + on[1]) / 2 : edge };
  };
  const threads =
    grouped(onOutline.filter((t) => t.name).map((t) => ({ ...toldOf(t), r: t.radius })), ({ words, r }) => alike(words, r)) // prettier-ignore
      .map((all) => ({
        words: all[0].words,
        at: all.map(({ at, r }): ProfileSpot => ({ at, r })),
        outside: all[0].outside,
        wide: 2 * all[0].r,
        boxes: all.map((t) => t.box),
      }));

  const lost = openings.filter((o) => o.faces.some((id) => !told.has(id)));
  const inLost = new Set(lost.flatMap((o) => [...o.faces, ...o.mouths.flatMap((m) => m.faces)]));
  const holes = lost.filter((o) => o.kind === 'hole');
  const isLost = (f: { id: number }) => !part.own.has(f.id) && !told.has(f.id) && !inLost.has(f.id);
  const angled = slantedOf([...shape.flats, ...shape.rounds].filter(isLost), isAskewTo(part.right)); // prettier-ignore
  const rest = [...shape.flats, ...shape.rounds, ...shape.others].filter((f) => isLost(f) && !angled.faces.has(f.id)); // prettier-ignore
  const isUnsized = lost.length > holes.length || rest.length > 0 || ownThreads.some((t) => !t.name); // prettier-ignore
  const gaps: DrawingGap[] = [
    ...grouped(holes, (o) => alike(o.radius)).map((all) => ({
      what: 'hole' as const,
      diameter: Math.round(all[0].radius * 2000) / 1000,
      count: all.length,
    })),
    ...angled.gaps,
    ...(isUnsized ? [{ what: 'cuts' as const }] : []),
    ...(ownThreads.some((t) => t.name && !named.has(t)) ? [{ what: 'threads' as const }] : []),
    ...threadGaps([...named], ended),
  ];
  return {
    up,
    needs,
    isClear,
    isWhole,
    clearAt(from, to, r, way) {
      const both = (at: number) => [1, -1].every((side) => isClear({ at, r }, times(way, side)));
      const middle = (from + to) / 2;
      if (both(middle)) return middle;
      // The middle of the longest piece that is left.
      const ends =
        [...flats, ...lengthwise, ...openings.map(({ middle: m, size }) => ({ min: plus(m, times(size, -0.5)), max: plus(m, times(size, 0.5)) }))] // prettier-ignore
          .flatMap((f) => [stationOf(f.min), stationOf(f.max)])
          .filter((at) => at > from && at < to);
      const cuts = [from, ...ends, to].sort((a, b) => a - b);
      const [best] = cuts
        .slice(1)
        .map((at, i) => ({ long: at - cuts[i]!, middle: (at + cuts[i]!) / 2 }))
        .filter((piece) => piece.long > 0.2 && both(piece.middle))
        .sort((a, b) => b.long - a.long);
      return best?.middle ?? null;
    },
    edgeAt,
    ridgesAt(at, r, way) {
      const cut = threadAt(at, r)?.cut;
      return cut ? [{ line: cut.top(way, onLine(at)) }, { line: cut.top(times(way, -1), onLine(at)) }] : null; // prettier-ignore
    },
    none:
      shape.flats.every((f: FlatFace) => part.own.has(f.id)) &&
      shape.rounds.every((f) => part.own.has(f.id)) &&
      shape.others.length === 0 &&
      // What a cut thread took away is told by its name, and not by how much it is.
      !ownThreads.some((t) => t.cut),
    gaps,
    threads,
    boxAt,
    put: (rooms, _, k) => {
      for (const place of placers) place(rooms, k);
    },
  };
}
