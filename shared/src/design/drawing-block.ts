import { slantedOf } from './angled';
import type { Thread } from './cut-threads';
import {
  FIRST_SIZE,
  NEXT_SIZE,
  type DrawingGap,
  type DrawingPick,
  type DrawingPlan,
  type DrawingSheet,
  type DrawingSize,
  type DrawingView,
  type DrawingWay,
  type NAMED_VIEWS,
  type SheetPoint,
  type SizeMark,
  type ViewKey,
} from './drawing';
import { largest, moreAlong, onTheSheet, roomsFor, rows, textsAlong, type Room } from './drawing-place'; // prettier-ignore
import { edgeOf, isHoop, loopsOf, onHoop, type Edge } from './edges';
import { bossesOf, boxOf, depthOf, openingsOf, unit, WAYS, type Opening, type Way } from './openings'; // prettier-ignore
import { afterHole, kindOf, mouthsOf, threadGaps, threadsOn, wordsOn } from './round-cuts';
import { sightOf } from './seen';
import {
  arcOf,
  looksOf,
  type FlatFace,
  type PartShape,
  type RoundFace,
  type Seam,
  type SeenView,
  type ViewToDraw,
} from './shape';
import { boxRound, cross, dot, isInLine, near, plus, SAME, times, type Place3 } from './vectors';

/**
 * How a part that is not round becomes a drawing (docs/drawings.md#what-a-drawing-has): a plate, a
 * cage, a bracket. The view that shows most comes first, and what folds out of it to each side only
 * where it shows something new. Holes, windows, bosses, corners and steps get their sizes where they
 * are seen, as long as they are straight and square to the part; what is not is named as missing.
 */

/** One of the six sides a part can be looked at from. */
interface Side {
  /** From the part to the viewer. */
  to: Place3;
  way: Way;
  sign: 1 | -1;
}
const SIDES: readonly Side[] = WAYS.flatMap((way) =>
  ([1, -1] as const).map((sign) => ({ to: times(unit(way), sign), way, sign })),
);
const sideOf = (to: Place3): Side => SIDES.find((s) => s.to.every((v, k) => near(v, to[k]!)))!;

const NAMED: readonly { name: (typeof NAMED_VIEWS)[number]; right: Place3; up: Place3 }[] = [
  { name: '*Front', right: [1, 0, 0], up: [0, 1, 0] },
  { name: '*Top', right: [1, 0, 0], up: [0, 0, -1] },
  { name: '*Right', right: [0, 0, -1], up: [0, 1, 0] },
  { name: '*Back', right: [-1, 0, 0], up: [0, 1, 0] },
  { name: '*Bottom', right: [1, 0, 0], up: [0, 0, 1] },
  { name: '*Left', right: [0, 0, 1], up: [0, 1, 0] },
];

/** What is asked for to know what is seen of a part: which of its sides are drawn hangs on that. */
export const SIX_SIDES: readonly ViewToDraw[] = NAMED.map(({ right, up }) => ({ right, up }));

type Look = Pick<DrawingView, 'key' | 'make' | 'right' | 'up'> & { side: Side };

/** Something that needs saying: from which sides it can be seen, and how it is then said. */
interface Item {
  from: readonly Side[];
  /** How much a view gains by showing it. */
  worth: number;
  /**
   * How much there is to say of it, seen from a side: where several views show it, it is said in the one that
   * needs least.
   */
  wordy?(side: Side): number;
  say(look: Look): void;
}

type Ways = Omit<DrawingWay, 'at' | 'view'>[];
/** A size, before it has a place on the sheet. Places are in the part. */
interface Wish {
  view: ViewKey;
  size: Omit<DrawingSize, 'ways'>;
  /** A distance between two places, or a text with a line to one of these spots. */
  goes: { as: 'across' | 'up'; a: Spot; b: Spot } | { spots: { at: Place3; ways: Ways }[] };
}
/** Something to measure to: where it is, and what of it is picked. */
interface Spot {
  at: Place3;
  pick: DrawingPick;
}

/** A slant told by where it begins and ends; more of them than this are teeth, or a free form. */
const MOST_SLANTED = 4;

const key = (n: number) => n.toFixed(3);
const isStraight = (p: Place3): boolean => p.some((v) => isInLine(v));

/** The drawing's names for its views, and what is worked out of a part before it has a sheet. */
export function blockOf(shape: PartShape, threads: readonly Thread[], seen?: readonly SeenView[]) {
  const { min, max } = shape;
  const span: Place3 = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const middle = plus(min, times(span, 0.5));
  const canSee = sightOf(seen, Math.hypot(...span));
  const openings = openingsOf(shape);
  const bosses = bossesOf(shape);
  const inOpening = new Set(openings.flatMap((o) => [...o.faces, ...o.mouths.flatMap((m) => m.faces)])); // prettier-ignore
  const faces = new Map<number, FlatFace | RoundFace>(
    [...shape.flats, ...shape.rounds].map((f) => [f.id, f]),
  );
  const seamsOf = new Map<number, Seam[]>();
  for (const s of shape.seams)
    for (const id of s.of) seamsOf.set(id, [...(seamsOf.get(id) ?? []), s]);
  const besides = (id: number, s: Seam) => faces.get(s.of[0] === id ? s.of[1] : s.of[0]);
  const boxOfFaces = (...all: readonly (FlatFace | RoundFace)[]) =>
    boxRound(...all.flatMap((f) => [f.min, f.max]));
  /** Whether a face can be seen from a side: it looks that way, or its middle does. */
  const looksTo = (f: FlatFace | RoundFace | undefined, to: Place3): boolean =>
    !!f && dot('looks' in f ? f.looks : looksOf(f), to) > SAME;

  const told = new Set<number>();
  const wishes: Wish[] = [];
  let n = 0;
  const next = (what: string) => `${what} ${(n += 1)}`;

  // ----- How far along each direction something is, and which of those the drawing says already

  const same = WAYS.map(() => new Map<string, string>());
  const head = (way: Way, at: number): string => {
    const own = same[way]!;
    let name = key(at);
    if (!own.has(name)) own.set(name, name);
    while (own.get(name) !== name) name = own.get(name)!;
    return name;
  };
  /** Says how far two places are apart. False when that follows from what was said. */
  const say = (way: Way, a: number, b: number): boolean => {
    const [p, q] = [head(way, a), head(way, b)];
    if (p === q) return false;
    same[way]!.set(p, q);
    return true;
  };
  const isSaid = (way: Way, at: number) => head(way, at) === head(way, min[way]);

  /** The corners of a wall that are seen from a side, nearest to the viewer first. */
  const cornersFrom = (wall: FlatFace, { to, way, sign }: Side): Place3[] => {
    const edge = sign > 0 ? wall.max[way] : wall.min[way];
    return (seamsOf.get(wall.id) ?? [])
      .filter((s) => looksTo(besides(wall.id, s), to))
      .flatMap((s) => [s.from, s.to])
      .filter((p) => near(p[way], edge) && canSee(to, p));
  };
  const walls = shape.flats.filter((f) => isStraight(f.looks) && !inOpening.has(f.id));
  const wayOf = (f: FlatFace): Way => WAYS.find((k) => isInLine(f.looks[k]))!;
  const levelOf = (f: FlatFace): number => f.min[wayOf(f)];
  /** A wall whose outline is round, as the top of a boss: from its side that round edge is a line. */
  const rimFrom = (wall: FlatFace, side: Side): Spot | null => {
    const across = WAYS.filter((k) => k !== wayOf(wall));
    const rim = wall.rings.find((r) => across.every((k) => near(wall.max[k] - wall.min[k], 2 * r.radius))); // prettier-ignore
    if (!rim) return null;
    const along = cross(side.to, unit(wayOf(wall)));
    // Where a thread ran out through it, the line can be cut off at both its ends.
    const isCut = threads.some(
      (t) => t.cut && across.every((k) => near(t.middle[k], rim.middle[k])),
    );
    const isSeen = (isCut ? [1, -1, 0.5, -0.5] : [1, -1]).some((by) => canSee(side.to, plus(rim.middle, times(along, by * rim.radius)))); // prettier-ignore
    return isSeen ? { at: rim.middle, pick: { ring: rim.middle, radius: rim.radius } } : null;
  };

  /** Something to measure from at one end of the part, seen from a side: a corner, or the side of a round. */
  const endAt = (way: Way, high: boolean, side: Side): Spot | null => {
    const at = (high ? max : min)[way];
    const close = (p: Place3) => dot(p, side.to);
    const own = walls.filter((f) => wayOf(f) === way && near(levelOf(f), at));
    const [corner] = own.flatMap((f) => cornersFrom(f, side)).sort((a, b) => close(b) - close(a));
    if (corner) return { at: corner, pick: { corner } };
    const any = shape.corners
      .filter((c) => near(c[way], at) && canSee(side.to, c))
      .sort((a, b) => close(b) - close(a))[0];
    if (any) return { at: any, pick: { corner: any } };
    for (const f of shape.rounds) {
      if (f.kind !== 'cylinder' || !f.outside) continue;
      const radius = f.middle[1];
      if (!near(f.on[way] + (high ? radius : -radius), at)) continue;
      const centre = plus(f.on, times(f.along, dot(middle, f.along) - dot(f.on, f.along)));
      const place = plus(centre, times(unit(way), high ? radius : -radius));
      if (!canSee(side.to, place)) continue;
      // Seen face on it is an arc; from its side, a straight line.
      return isInLine(dot(f.along, side.to))
        ? { at: place, pick: { arc: centre, radius, by: place, to: 'far' } }
        : { at: place, pick: { line: place } };
    }
    return side.way === way ? null : (own.flatMap((f) => rimFrom(f, side) ?? [])[0] ?? null);
  };

  // ----- What there is to say

  const items: Item[] = [];
  /** Of an arc, the side that is meant: nearer to where the size comes from, or further. */
  const facing = ({ at, pick }: Spot, from: Spot, way: Way): DrawingPick => {
    if (!('arc' in pick) || pick.to === 'middle') return pick;
    const [own, other] = [at[way] - pick.arc[way], from.at[way] - pick.arc[way]];
    return { ...pick, to: own > 0 === other > 0 ? 'near' : 'far' };
  };
  /**
   * A distance along one of the part's directions, said in a view that shows both its ends. Where it is counts in
   * that direction alone, for it is said once for all that is so far apart: `more` says so where it isn't.
   */
  const wishAlong = (
    look: Look,
    way: Way,
    name: string,
    from: Spot,
    to: Spot,
    more: Partial<DrawingSize> = {},
  ) => {
    // prettier-ignore
    const [a, b] = [
      { ...from, pick: facing(from, to, way) },
      { ...to, pick: facing(to, from, way) },
    ];
    const value = Math.abs(b.at[way] - a.at[way]);
    const at = [boxRound(times(unit(way), a.at[way]), times(unit(way), b.at[way]))];
    wishes.push({
      view: look.key,
      size: { key: name, value, what: 'length', count: 1, at, ...more },
      goes: { as: isInLine(look.right[way]) ? 'across' : 'up', a, b },
    });
  };
  /** A text with a line to one of the places it is about. */
  const wishLine = (look: Look, size: Wish['size'], spots: { at: Place3; ways: Ways }[]) =>
    void wishes.push({ view: look.key, size, goes: { spots } });
  /** The ends of the part that are the side of a boss: from there its middle is half as far as it is wide. */
  const endsOf = (o: Opening, way: Way): number[] =>
    o.kind !== 'boss' || way === o.way
      ? []
      : [
          ...(near(o.middle[way] - o.radius, min[way]) ? [min[way]] : []),
          ...(near(o.middle[way] + o.radius, max[way]) ? [max[way]] : []),
        ];
  /** Whether a boss is itself how large the part is that way: a disc that everything stands on. */
  const spans = (o: Opening, way: Way): boolean => endsOf(o, way).length === 2;
  /** From the end of the part that is nearer; on a disc from its middle, as is done on anything round. */
  const nearest = (look: Look, way: Way, at: number): Spot | null => {
    const disc = bosses.find((o) => o.way === look.side.way && spans(o, way));
    if (disc) {
      const arc = [...disc.middle] as Place3;
      const by = plus(arc, times(look.up, disc.radius));
      if (canSee(look.side.to, by)) {
        return { at: arc, pick: { arc, radius: disc.radius, by, to: 'middle' } };
      }
    }
    const [low, high] = [endAt(way, false, look.side), endAt(way, true, look.side)];
    return at - min[way] <= max[way] - at + SAME ? (low ?? high) : (high ?? low);
  };

  // Openings and bosses, those that are the same in one group.
  const things = [...openings, ...bosses];
  const inside = (o: Opening) => threadsOn(o, threads, things);
  /** What is said of the threads in a hole or on a boss, behind how wide it is: seen from one of its ends. */
  const threadsIn = (o: Opening, end: 1 | -1): string =>
    wordsOn(o, inside(o), shape, end)
      .map((words) => `, ${words}`)
      .join('');
  const groups = new Map<string, Opening[]>();
  for (const o of things) {
    const [u, v] = WAYS.filter((k) => k !== o.way) as [Way, Way];
    // How high a boss is, is told where its top is.
    const deep = o.kind === 'boss' || o.open.every(Boolean) ? 'through' : key(o.size[o.way]);
    const name = [o.way, o.kind, key(o.radius), key(o.size[u]), key(o.size[v]), deep, o.open, mouthsOf(o), kindOf(o, inside(o), shape)].join('|'); // prettier-ignore
    groups.set(name, [...(groups.get(name) ?? []), o]);
  }
  for (const group of groups.values()) {
    const [o] = group as [Opening];
    const [u, v] = WAYS.filter((k) => k !== o.way) as [Way, Way];
    if (o.kind === 'socket') continue;
    /** Where it opens to a side: the middle of it, and the four ends of it there. */
    const mouthOf = (one: Opening, sign: number): Place3 =>
      WAYS.map((k) => (k === o.way ? (sign > 0 ? one.to : one.from) : one.middle[k])) as Place3;
    const isSeen = (one: Opening, { to, sign }: Side) =>
      [u, v].some((k) => [1, -1].some((by) => canSee(to, plus(mouthOf(one, sign), times(unit(k), (by * one.size[k]) / 2))))); // prettier-ignore
    const from = SIDES.filter(
      (s) => s.way === o.way && o.open[s.sign > 0 ? 1 : 0] && group.every((one) => isSeen(one, s)),
    );
    items.push({
      from,
      worth: 3,
      wordy: ({ sign }) => afterHole(o, null, sign).length + threadsIn(o, sign).length,
      say(look) {
        const { sign, to: viewer } = look.side;
        const centre = (one: Opening) => mouthOf(one, sign);
        const { radius } = o;
        const isRound = o.kind === 'hole' || o.kind === 'boss';
        /** One side of it along a direction, or its middle. */
        const at = (one: Opening, way: Way, by: -1 | 0 | 1): Spot => {
          const c = centre(one);
          const side = plus(c, times(unit(way), (by * one.size[way]) / 2));
          if (isRound || (o.kind === 'slot' && way === o.long && by !== 0)) {
            const own = isRound ? c : plus(c, times(unit(way), by * (one.size[way] / 2 - radius)));
            const place = plus(own, times(unit(way), (by || 1) * radius));
            return {
              at: by === 0 ? c : side,
              pick: { arc: own, radius, by: place, to: by === 0 ? 'middle' : 'near' },
            };
          }
          // Its straight side: in the middle of it, or where it is seen when something is cut into it there.
          const beside = way === u ? v : u;
          const reach = one.size[beside] / 2 - radius;
          const places = [0, 0.4, -0.4, 0.8, -0.8].map((share) => plus(side, times(unit(beside), share * reach))); // prettier-ignore
          const line = places.find((p) => canSee(viewer, p)) ?? side;
          return { at: line, pick: { line } };
        };
        for (const way of [u, v]) {
          // How wide it is says where its middle is, when its side is the end of the part.
          for (const one of group)
            for (const end of endsOf(one, way)) say(way, end, one.middle[way]);
          // From an end to the first, and on from each to the next.
          const line = [...new Map(group.map((one) => [key(one.middle[way]), one])).values()].sort(
            (a, b) => a.middle[way] - b.middle[way],
          );
          const [first, last] = [line[0]!, line.at(-1)!];
          const fromLow = first.middle[way] - min[way] <= max[way] - last.middle[way] + SAME;
          const ordered = fromLow ? line : [...line].reverse();
          const towards = fromLow ? -1 : 1;
          const start = ordered[0]!;
          const edge = isRound ? 0 : towards;
          const end = nearest(look, way, start.middle[way]);
          const own = at(start, way, edge);
          if (end && say(way, end.at[way], own.at[way])) wishAlong(look, way, next('place'), end, own); // prettier-ignore
          if (!isRound) {
            // How long it is, or how wide: said once for all of them.
            const [a, b] = [at(start, way, -1), at(start, way, 1)];
            const isWide = way !== (o.long ?? u);
            const after = isWide ? textAfter() : '';
            wishAlong(look, way, next(isWide ? 'wide' : 'long'), a, b, { count: group.length, at: group.map(boxOf), ...(after && { after }) }); // prettier-ignore
            for (const one of group) say(way, one.middle[way] - one.size[way] / 2, one.middle[way] + one.size[way] / 2); // prettier-ignore
          }
          const gaps = ordered.slice(1).map((one, i) => {
            const before = ordered[i]!;
            const [a, b] = isRound
              ? [at(before, way, 0), at(one, way, 0)]
              : [at(before, way, -towards as -1 | 1), at(one, way, towards)];
            return { a, b, wide: Math.abs(a.at[way] - b.at[way]) };
          });
          const even = gaps.length > 1 && gaps.every((g) => near(g.wide, gaps[0]!.wide));
          for (const [i, { a, b }] of gaps.entries()) {
            if (!say(way, a.at[way], b.at[way]) || (even && i > 0)) continue;
            wishAlong(look, way, next('gap'), a, b, { count: even ? gaps.length : 1 });
          }
        }
        function textAfter(): string {
          // As deep as from the face it is in, where its own edge is taken off all round.
          const walls = depthOf(o);
          const deep = walls === null ? null : walls + edgeAt(o);
          const after = o.kind === 'boss' ? '' : afterHole(o, deep, sign);
          return after + threadsIn(o, sign);
        }
        if (isRound) {
          const after = textAfter();
          const size = { key: next('hole'), value: 2 * radius, what: 'diameter' as const, count: group.length, at: group.map(boxOf) }; // prettier-ignore
          wishLine(
            look,
            { ...size, ...(after && { after }) },
            group.map((one) => {
              const c = centre(one);
              // Its edge where it opens: the wider mouth's, where it has one, is another circle.
              const pick: DrawingPick = { ring: c, radius };
              const by = plus(c, times(look.up, radius));
              return {
                at: c,
                ways: [
                  { as: 'circle', on: [pick] },
                  { as: 'circle', on: [{ arc: c, radius, by, to: 'middle' }] },
                  { as: 'note', on: [{ arc: c, radius, by, to: 'middle' }] },
                ],
              };
            }),
          );
        } else if (o.kind === 'window' && radius > SAME) {
          wishLine(
            look,
            { key: next('corner'), value: radius, what: 'radius', count: 4 * group.length, at: group.map(boxOf) }, // prettier-ignore
            group.flatMap((one) =>
              [1, -1].map((side) => {
                const c = centre(one);
                const by = 1 - Math.SQRT1_2;
                const place = plus(plus(c, times(unit(u), (side * one.size[u]) / 2 - side * radius * by)), times(unit(v), one.size[v] / 2 - radius * by)); // prettier-ignore
                return { at: place, ways: [{ as: 'radius' as const, on: [{ line: place }] }] };
              }),
            ),
          );
        }
        for (const one of group) for (const id of [...one.faces, ...one.mouths.flatMap((m) => m.faces)]) told.add(id); // prettier-ignore
      },
    });
  }

  // How large the part is, whatever else.
  for (const way of WAYS) {
    if (bosses.some((o) => spans(o, way))) continue;
    items.push({
      from: SIDES.filter((s) => s.way !== way && !!endAt(way, false, s) && !!endAt(way, true, s)),
      worth: 6,
      say(look) {
        const [a, b] = [endAt(way, false, look.side), endAt(way, true, look.side)];
        if (!a || !b) return;
        say(way, min[way], max[way]);
        wishAlong(look, way, `overall ${'XYZ'[way]}`, a, b);
      },
    });
  }

  // Small edges that go all the way round something, in one size: a face over its corners, or a boss.
  /** How round and how large the edges are that were told: what joins such edges is as round as they are. */
  const edgesTold: Pick<Edge, 'kind' | 'by'>[] = [];
  interface ToldEdge {
    edge: Edge;
    faces: readonly number[];
    /** Where it is seen from a side, and a place on the wall it leans on there, to measure it against. */
    places: (side: Side) => Place3[];
    wallAt: (p: Place3, side: Side) => Place3 | null;
  }
  /** Tells of edges that are alike, in a view that shows one of them. */
  const tellEdges = (all: readonly ToldEdge[], after: string) => {
    const from = SIDES.filter((s) => all.some((e) => e.places(s).length > 0));
    const [{ edge }] = all as [(typeof all)[number]];
    items.push({
      from,
      worth: 1,
      say(look) {
        const isBevel = edge.kind === 'bevel';
        const spots = all.flatMap(({ places, wallAt }) =>
          places(look.side).map((at) => {
            // A bevel is measured against the wall it leans on.
            const on = isBevel ? wallAt(at, look.side) : at;
            const measured = isBevel ? (on ? [{ line: at }, { line: on }] : null) : [{ line: at }];
            return {
              at,
              ways: [
                ...(measured ? [{ as: isBevel ? ('bevel' as const) : ('radius' as const), on: measured }] : []), // prettier-ignore
                { as: 'note' as const, on: [{ line: at }] },
              ],
            };
          }),
        );
        const at = all.map((e) => boxOfFaces(...e.faces.map((id) => faces.get(id)!)));
        const size = { key: next(isBevel ? 'edge' : 'round'), value: edge.by, count: all.length, at }; // prettier-ignore
        wishLine(
          look,
          {
            ...size,
            ...(isBevel ? { what: 'bevel' as const, angle: 45 } : { what: 'radius' as const }),
            ...(after && { after }),
          },
          spots,
        );
        for (const id of all.flatMap((e) => e.faces)) told.add(id);
        edgesTold.push(edge);
      },
    });
  };
  const alike = <T extends { edge: Edge }>(all: readonly T[], more: (one: T) => string) => {
    const found = new Map<string, T[]>();
    for (const one of all) {
      const name = [one.edge.kind, key(one.edge.by), more(one)].join('|');
      found.set(name, [...(found.get(name) ?? []), one]);
    }
    return [...found.values()];
  };
  const loops = loopsOf(shape, walls, inOpening).map(({ wall, pieces }) => {
    const [edge] = pieces as [Edge];
    const own = wayOf(wall);
    return {
      edge,
      wall,
      faces: pieces.map((e) => e.f.id),
      /** The ends of the straight pieces that run to there: over a corner, they are seen all the same. */
      places: (side: Side): Place3[] =>
        side.way === own
          ? []
          : pieces.flatMap(({ f, along }) => {
              if (along !== side.way) return [];
              const at = 'looks' in f ? times(plus(f.min, f.max), 0.5) : plus(f.on, times(f.side, f.middle[1])); // prettier-ignore
              at[side.way] = side.sign > 0 ? f.max[side.way] : f.min[side.way];
              return canSee(side.to, at) ? [at] : [];
            }),
      /** On the wall it goes round, well away from its end. */
      wallAt: (p: Place3, side: Side): Place3 | null => {
        const across = WAYS.find((k) => k !== own && k !== side.way)!;
        const on = [...p] as Place3;
        on[own] = levelOf(wall);
        on[across] = p[across] + 0.3 * ((wall.min[across] + wall.max[across]) / 2 - p[across]);
        return canSee(side.to, on) ? on : null;
      },
    };
  });
  const inLoop = new Set(loops.flatMap((l) => l.faces));
  /** How far the edge of a pocket goes down, where that is taken off all round. */
  function edgeAt(o: Opening): number {
    const own = new Set(o.faces);
    const isBeside = (id: number) =>
      (seamsOf.get(id) ?? []).some((s) => s.of.some((f) => own.has(f)));
    return loops.find((l) => l.faces.some(isBeside))?.edge.by ?? 0;
  }
  const seenIn = (l: (typeof loops)[number]) => SIDES.filter((s) => l.places(s).length > 0);
  for (const group of alike(loops, (l) =>
    seenIn(l)
      .map(({ to }) => to.join())
      .join(';'),
  )) {
    if (seenIn(group[0]!).length > 0) {
      tellEdges(group, ' ALL ROUND');
      continue;
    }
    // One that goes round a window is seen from where it opens only: there its edge is pointed at.
    const lines = group.map((l) => ({
      ...l,
      places: (side: Side) =>
        side.way !== wayOf(l.wall) || dot(l.wall.looks, side.to) < 0
          ? []
          : l.faces
              .flatMap((id) => seamsOf.get(id) ?? [])
              .filter((s) => s.runs === 'line' && !s.of.every((id) => l.faces.includes(id)))
              .map((s) => times(plus(s.from, s.to), 0.5))
              .filter((p) => canSee(side.to, p)),
      wallAt: () => null,
    }));
    tellEdges(lines, ' ALL ROUND');
  }
  const hoops = shape.rounds.flatMap((f) => {
    const edge = inOpening.has(f.id) || inLoop.has(f.id) ? null : edgeOf(f);
    if (!edge || !isHoop(edge)) return [];
    const { along } = edge;
    const sidesOf = (side: Side) => [1, -1].map((by) => times(cross(side.to, unit(along)), by));
    return [
      {
        edge,
        faces: [f.id],
        places: (side: Side) =>
          side.way === along ? [] : sidesOf(side).map((way) => onHoop(f, along, way)).filter((p) => canSee(side.to, p)), // prettier-ignore
        /** On the wall it runs into: the top of a boss inside it, or what the boss stands on outside it. */
        wallAt: (p: Place3, side: Side): Place3 | null => {
          const wall = walls.find((w) => wayOf(w) === along && (seamsOf.get(f.id) ?? []).some((s) => s.of.includes(w.id))); // prettier-ignore
          if (!wall) return null;
          const [across] = sidesOf(side).filter((way) => dot(way, plus(p, times(f.on, -1))) > 0);
          const level = levelOf(wall) * f.along[along];
          const places = [0.5, 1.4].map((share) => onHoop(f, along, across!, [level, share * f.middle[1]])); // prettier-ignore
          return places.find((q) => canSee(side.to, q)) ?? null;
        },
      },
    ];
  });
  for (const group of alike(hoops, () => '')) tellEdges(group, '');

  /** The faces that stand at a slant to the part, but along one of its directions: told by where they end. */
  const slanted = shape.flats.filter((f) => !isStraight(f.looks) && !inOpening.has(f.id));
  const slants = slanted.flatMap((f) => {
    if (inLoop.has(f.id)) return [];
    const along = WAYS.find((k) => near(f.looks[k], 0));
    return along === undefined ? [] : [{ f, along }];
  });
  const isBevel = ({ f, along }: (typeof slants)[number]) => {
    const [u, v] = WAYS.filter((k) => k !== along) as [Way, Way];
    const [by, up] = [f.max[u] - f.min[u], f.max[v] - f.min[v]];
    return near(by, up) && by <= 1.5 ? by : null;
  };
  const bevels = new Map<string, { f: FlatFace; along: Way; by: number }[]>();
  for (const s of slants) {
    const by = isBevel(s);
    if (by === null) continue;
    bevels.set(key(by), [...(bevels.get(key(by)) ?? []), { ...s, by }]);
  }
  const inBevel = new Set([...bevels.values()].flat().map(({ f }) => f.id));
  const endsOn = (id: number, side: Side) =>
    (seamsOf.get(id) ?? []).some((s) => looksTo(besides(id, s), side.to) && near(s.from[side.way], s.to[side.way])); // prettier-ignore
  for (const group of bevels.values()) {
    const [{ by }] = group as [(typeof group)[number]];
    /** Where they are seen end on, from a side. */
    const spotsFrom = (side: Side) =>
      group
        .filter((g) => g.along === side.way && endsOn(g.f.id, side))
        .map(({ f }) => {
          const at = times(plus(f.min, f.max), 0.5);
          at[side.way] = side.sign > 0 ? f.max[side.way] : f.min[side.way];
          return { f, at };
        })
        .filter(({ at }) => canSee(side.to, at));
    items.push({
      from: SIDES.filter((s) => spotsFrom(s).length > 0),
      worth: 1,
      say(look) {
        const { way } = look.side;
        const spots = spotsFrom(look.side).map(({ f, at }) => {
          // It is measured against the wall it leans on.
          const wall = (seamsOf.get(f.id) ?? []).find((s) => {
            const w = besides(f.id, s);
            return w && 'looks' in w && isStraight(w.looks) && near(w.looks[way], 0);
          });
          const beside = wall ? besides(f.id, wall)! : null;
          const on = beside ? times(plus(beside.min, beside.max), 0.5) : null;
          if (on) on[way] = at[way];
          return {
            at,
            ways: [
              ...(on ? [{ as: 'bevel' as const, on: [{ line: at }, { line: on }] }] : []),
              { as: 'note' as const, on: [{ line: at }] },
            ],
          };
        });
        const at = group.map(({ f }) => boxOfFaces(f));
        const size = { key: next('edge'), value: by, what: 'bevel' as const, angle: 45, count: group.length, at }; // prettier-ignore
        wishLine(look, size, spots);
        for (const { f } of group) told.add(f.id);
        edgesTold.push({ kind: 'bevel', by });
      },
    });
  }

  // Everything that is some way along the part and is no end of it: a step, the side of something cut
  // into it, where a slant or a round corner begins.
  interface Step {
    at: number;
    /** The walls there, and which way each looks along the part. */
    walls: { looks: 1 | -1; min: Place3; max: Place3 }[];
    /** What of it is picked, seen from a side; null from where it isn't seen. */
    seen: ((side: Side) => Spot | null)[];
  }
  const steps = WAYS.map(() => new Map<string, Step>());
  const stepAt = (way: Way, at: number): Step => {
    const own = steps[way]!.get(key(at)) ?? { at, walls: [], seen: [] };
    steps[way]!.set(key(at), own);
    return own;
  };
  const nearestTo = (side: Side, corners: Place3[]): Spot | null => {
    const [corner] = [...corners].sort((a, b) => dot(b, side.to) - dot(a, side.to));
    return corner ? { at: corner, pick: { corner } } : null;
  };
  for (const f of walls) {
    const way = wayOf(f);
    const step = stepAt(way, levelOf(f));
    step.walls.push({ looks: f.looks[way] > 0 ? 1 : -1, min: f.min, max: f.max });
    step.seen.push((side) =>
      side.way === way ? null : (nearestTo(side, cornersFrom(f, side)) ?? rimFrom(f, side)),
    );
  }
  const large = slants.filter(({ f }) => !inBevel.has(f.id));
  if (large.length <= MOST_SLANTED) {
    for (const { f, along } of large) {
      const others = WAYS.filter((k) => k !== along);
      const edges = (seamsOf.get(f.id) ?? []).filter(
        (s) => s.runs === 'line' && others.every((k) => near(s.from[k], s.to[k])),
      );
      // Where it meets a straight wall, that wall says one of the two: the other is the slant's own.
      // Each edge is seen by its end that is nearest: over a corner the two end in different places.
      for (const { from, to } of edges) {
        for (const way of others) {
          stepAt(way, from[way]).seen.push((side) => {
            const p = dot(from, side.to) > dot(to, side.to) ? from : to;
            return side.way === along && canSee(side.to, p) ? { at: p, pick: { corner: p } } : null;
          });
        }
      }
      told.add(f.id);
    }
  }

  // Rounded corners and edges: how round, and how many. Where they are follows from what they join.
  const corners = new Map<string, RoundFace[]>();
  const spareRounds = shape.rounds.filter((f) => !inOpening.has(f.id));
  const smoothSides = (f: RoundFace) =>
    (seamsOf.get(f.id) ?? [])
      .filter((s) => s.smooth && s.runs === 'line')
      .map((s) => besides(f.id, s));
  /** The faces whose place hangs on a step as well: they are told once that is. */
  const waiting: { id: number; way: Way; at: number }[] = [];
  for (const f of spareRounds) {
    const joins = smoothSides(f);
    if (f.kind !== 'cylinder' || !isStraight(f.along) || joins.length === 0 || inLoop.has(f.id)) continue; // prettier-ignore
    const along = WAYS.find((k) => isInLine(f.along[k]))!;
    if (joins.length === 1) {
      // It runs on into a wall at one end only: that says where it is one way, and a size says the other.
      const [wall] = joins;
      const held = wall && 'looks' in wall && isStraight(wall.looks) ? wayOf(wall) : null;
      const open = WAYS.find((k) => k !== along && k !== held);
      if (held === null || held === along || open === undefined) continue;
      const radius = f.middle[1];
      const sign = f.side[open] > 0 ? 1 : -1;
      const edge = f.on[open] + sign * radius;
      const whole = near(sign > 0 ? f.max[open] : f.min[open], edge);
      const at = whole ? edge : f.on[open];
      const step = stepAt(open, at);
      if (whole) step.walls.push({ looks: (f.outside ? sign : -sign) as 1 | -1, min: f.min, max: f.max }); // prettier-ignore
      step.seen.push((side) => {
        if (side.way !== along || !endsOn(f.id, side)) return null;
        const arc = [...f.on] as Place3;
        arc[along] = side.sign > 0 ? f.max[along] : f.min[along];
        const place = [...arc] as Place3;
        place[open] = at;
        const by = plus(arc, times(f.side, radius));
        if (!canSee(side.to, by)) return null;
        return { at: place, pick: { arc, radius, by, to: whole ? 'near' : 'middle' } };
      });
      waiting.push({ id: f.id, way: open, at });
    }
    const name = [along, key(f.middle[1])].join('|');
    corners.set(name, [...(corners.get(name) ?? []), f]);
  }

  const spotFrom = (step: Step, side: Side): Spot | null => {
    const seen = step.seen.flatMap((s) => s(side) ?? []);
    return seen.sort((a, b) => dot(b.at, side.to) - dot(a.at, side.to))[0] ?? null;
  };
  /** How unlike two walls are in how far they reach: two sides of one thing reach equally far. */
  const unlike = (a: Step, b: Step, way: Way) =>
    Math.min(
      ...a.walls.flatMap((w) =>
        b.walls
          .filter((o) => o.looks !== w.looks)
          .map(
            (o) =>
            WAYS.filter((k) => k !== way).reduce<number>((sum, k) => sum + Math.abs(w.min[k] - o.min[k]) + Math.abs(w.max[k] - o.max[k]), 0), // prettier-ignore
          ),
      ),
    );
  for (const way of WAYS) {
    const inner = [...steps[way]!.values()].filter((s) => !near(s.at, min[way]) && !near(s.at, max[way])); // prettier-ignore
    for (const step of inner) {
      items.push({
        from: SIDES.filter((s) => s.way !== way && !!spotFrom(step, s)),
        worth: 1,
        say(look) {
          if (isSaid(way, step.at)) return;
          const own = spotFrom(step, look.side)!;
          // The other side of the same thing: how wide the gap or the rib between them is.
          const [other] = inner
            .filter((o) => o !== step && Number.isFinite(unlike(step, o, way)) && !!spotFrom(o, look.side)) // prettier-ignore
            .sort((a, b) => unlike(step, a, way) - unlike(step, b, way) || Math.abs(a.at - step.at) - Math.abs(b.at - step.at)); // prettier-ignore
          if (other && say(way, step.at, other.at)) {
            wishAlong(look, way, next('between'), own, spotFrom(other, look.side)!);
          }
          const end = nearest(look, way, step.at);
          if (end && say(way, end.at[way], step.at)) wishAlong(look, way, next('step'), end, own);
        },
      });
    }
  }

  for (const group of corners.values()) {
    const [f] = group as [RoundFace];
    const way = WAYS.find((k) => isInLine(f.along[k]))!;
    const radius = f.middle[1];
    /** The middle of each, where it is seen end on from a side. */
    const spotsFrom = (side: Side) =>
      group
        .filter((g) => endsOn(g.id, side))
        .map((g) => {
          const at = plus(g.on, times(g.side, radius));
          at[way] = side.sign > 0 ? g.max[way] : g.min[way];
          return at;
        })
        .filter((at) => canSee(side.to, at));
    items.push({
      from: SIDES.filter((s) => s.way === way && spotsFrom(s).length > 0),
      worth: 1,
      say(look) {
        const spots = spotsFrom(look.side).map((at) => ({
          at,
          ways: [
            { as: 'radius' as const, on: [{ line: at }] },
            { as: 'note' as const, on: [{ line: at }] },
          ],
        }));
        // The same line in pieces, one behind the other, is one corner.
        const count = new Set(group.map((g) => WAYS.filter((k) => k !== way).map((k) => key(g.on[k])).join())).size; // prettier-ignore
        const at = group.map((g) => boxOfFaces(g));
        wishLine(look, { key: next('round'), value: radius, what: 'radius', count, at }, spots);
        for (const g of group) told.add(g.id);
        edgesTold.push({ kind: 'round', by: radius });
      },
    });
  }

  // ----- The views: the one that shows most, and then only what shows something more

  const shows = (item: Item, side: Side) => item.from.includes(side);
  const worthOf = (side: Side, all: readonly Item[]) =>
    all.reduce((sum, item) => sum + (shows(item, side) ? item.worth : 0), 0);
  const area = ({ way }: Side) => (span[0] * span[1] * span[2]) / (span[way] || 1);
  const widest = Math.max(...SIDES.map(area));
  const [base] = [...NAMED]
    .map((v) => ({ ...v, side: sideOf(cross(v.right, v.up)) }))
    .map((v) => ({ ...v, score: worthOf(v.side, items) + (8 * area(v.side)) / widest }))
    .sort((a, b) => b.score - a.score || NAMED.findIndex((v) => v.name === a.name) - NAMED.findIndex((v) => v.name === b.name)); // prettier-ignore
  const { name, side } = base!;
  // Its long side lies along the sheet.
  const tall = Math.abs(dot(span, base!.up)) > 1.2 * Math.abs(dot(span, base!.right));
  const [right, up] = tall ? [base!.up, times(base!.right, -1)] : [base!.right, base!.up];
  const main: Look = {
    key: 'main',
    make: { how: 'named', name, turned: tall ? -90 : 0 },
    right,
    up,
    side,
  };
  const beside = (own: ViewKey, r: Place3, u: Place3): Look => ({
    key: own,
    make: { how: 'beside', of: 'main' },
    right: r,
    up: u,
    side: sideOf(cross(r, u)),
  });
  const others = [
    beside('above', right, times(side.to, -1)),
    beside('right', times(side.to, -1), up),
    beside('below', right, side.to),
    beside('left', side.to, up),
  ];
  const looks = [main];
  let open = items.filter((item) => !shows(item, side));
  while (looks.length < 5) {
    const [best] = others
      .filter((o) => !looks.includes(o))
      .map((o) => ({ o, gain: worthOf(o.side, open) }))
      .sort((a, b) => b.gain - a.gain);
    if (!best || best.gain === 0) break;
    looks.push(best.o);
    open = open.filter((item) => !shows(item, best.o.side));
  }
  // Said in the first view that shows it. How large the part is comes first: the rest is measured from its ends.
  for (const item of [...items].sort((a, b) => Number(b.worth === 6) - Number(a.worth === 6))) {
    const wordy = ({ side }: Look) => item.wordy?.(side) ?? 0;
    const [look] = looks.filter((l) => shows(item, l.side)).sort((a, b) => wordy(a) - wordy(b));
    if (look) item.say(look);
  }

  // A boss on the far side of the part is not seen face on, nor is a waist between two wider steps. From
  // its side it is measured as a shaft is, when it is known already where it stands: on the line of
  // something that was told.
  for (const o of bosses.filter((b) => b.faces.some((id) => !told.has(id)))) {
    const across = WAYS.filter((k) => k !== o.way);
    if (!across.every((k) => isSaid(k, o.middle[k]))) continue;
    for (const look of looks.filter((l) => l.side.way !== o.way)) {
      const way = across.find((k) => k !== look.side.way)!;
      const [a, b] = [-1, 1].map((by): Spot => {
        const line = plus(o.middle, times(unit(way), by * o.radius));
        return { at: line, pick: { line } };
      }) as [Spot, Spot];
      if (![a, b].every(({ at }) => canSee(look.side.to, at))) continue;
      const after = threadsIn(o, 1);
      wishAlong(look, way, next('boss'), a, b, { what: 'diameter', at: [boxOf(o)], ...(after && { after }) }); // prettier-ignore
      for (const id of o.faces) told.add(id);
      break;
    }
  }

  // ----- What is left without a size

  for (const f of walls) if (isSaid(wayOf(f), levelOf(f))) told.add(f.id);
  for (const { id, way, at } of waiting) if (!isSaid(way, at)) told.delete(id);
  // What is left where told edges meet, over a corner: as round or as slanted as they are.
  for (const f of spareRounds) {
    if (f.kind === 'cylinder' || told.has(f.id)) continue;
    const joins = (seamsOf.get(f.id) ?? []).filter((s) => s.smooth).map((s) => besides(f.id, s));
    const isTold = (j: FlatFace | RoundFace | undefined) => !!j && told.has(j.id) && ('along' in j || !isStraight(j.looks)); // prettier-ignore
    const own = f.kind === 'cone' ? edgeOf(f)?.by : arcOf(f)?.radius;
    const isAlike = edgesTold.some((e) => e.kind === (f.kind === 'cone' ? 'bevel' : 'round') && near(e.by, own ?? 0)); // prettier-ignore
    if (joins.length >= 2 && joins.some(isTold) && isAlike) told.add(f.id);
  }
  for (const f of slanted) {
    const around = (seamsOf.get(f.id) ?? []).map((s) => (s.of[0] === f.id ? s.of[1] : s.of[0]));
    const isEveryWay = WAYS.every((k) => !near(f.looks[k], 0));
    if (isEveryWay && around.length > 2 && around.every((id) => slanted.some((g) => g.id === id && told.has(id)))) told.add(f.id); // prettier-ignore
  }
  const lost = openings.filter((o) => o.faces.some((id) => !told.has(id)));
  const inLost = new Set(lost.flatMap((o) => o.faces));
  const missing = <T extends { id: number }>(all: readonly T[]) =>
    all.filter((f) => !told.has(f.id) && !inLost.has(f.id));
  const count = (
    what: 'slanted' | 'walls' | 'rounds' | 'free',
    all: readonly unknown[],
  ): DrawingGap[] =>
    // prettier-ignore
    all.length > 0 ? [{ what, count: all.length }] : [];
  const holes = new Map<number, number>();
  for (const o of lost.filter((l) => l.kind === 'hole')) {
    const wide = Math.round(o.radius * 2000) / 1000;
    holes.set(wide, (holes.get(wide) ?? 0) + 1);
  }
  // It is said with the hole or the boss that it is on: where that has no size, it is missing too.
  const isTold = (o: Opening) => o.faces.some((id) => told.has(id));
  const threadsTold = things.filter(isTold).flatMap(inside);
  const threadLeft = threads.filter((t) => t.name && !threadsTold.includes(t));
  const isUnsized = lost.some((l) => l.kind !== 'hole') || threads.some((t) => !t.name);
  const angled = slantedOf([...missing(spareRounds), ...missing(slanted)], (way) => !isStraight(way)); // prettier-ignore
  const other = <T extends { id: number }>(all: readonly T[]) => missing(all).filter((f) => !angled.faces.has(f.id)); // prettier-ignore
  const gaps: DrawingGap[] = [
    ...WAYS.filter((way) => !isSaid(way, max[way])).map((way) => ({ what: 'overall' as const, along: (['X', 'Y', 'Z'] as const)[way], size: max[way] - min[way] })), // prettier-ignore
    ...[...holes].map(([diameter, many]) => ({ what: 'hole' as const, diameter, count: many })),
    ...(isUnsized ? [{ what: 'cuts' as const }] : []),
    ...count('walls', missing(walls)),
    ...angled.gaps,
    ...count('slanted', other(slanted)),
    ...count('rounds', other(spareRounds)),
    ...count('free', shape.others),
    ...(threadLeft.length > 0 ? [{ what: 'threads' as const }] : []),
    ...threadGaps(threads),
  ];
  return { middle, span, looks, wishes, gaps };
}

export function blockDrawing(
  { middle, span, looks, wishes, gaps }: ReturnType<typeof blockOf>,
  sheet: DrawingSheet,
  marks: readonly SizeMark[],
): DrawingPlan {
  return largest(sheet, (scale) => {
    const k = scale[0] / scale[1];
    const reach = (way: Place3) => Math.abs(dot(span, way)) * k;
    const views = looks.map(({ key: own, make, right, up }): DrawingView => ({
      key: own,
      make,
      right,
      up,
      middle,
      at: [0, 0],
      size: [reach(right), reach(up)],
    }));
    const rooms = roomsFor(sheet, scale, views, marks);
    // The shortest nearest the part, and how large it is outside them all. Texts with a line come last.
    const isOverall = ({ size }: Wish) => size.key.startsWith('overall');
    const rank = (w: Wish) => ('spots' in w.goes ? 2e9 : isOverall(w) ? 1e9 : w.size.value);
    for (const wish of [...wishes].sort((p, q) => rank(p) - rank(q))) {
      place(rooms[wish.view]!, wish, k, isOverall(wish));
    }
    return onTheSheet(
      sheet,
      scale,
      rooms,
      ({ main, right, left, above, below }, apart) => ({
        main: [0, 0],
        ...(right && { right: [main![2] + apart - right[0], 0] }),
        ...(left && { left: [main![0] - apart - left[2], 0] }),
        ...(above && { above: [0, main![3] + apart - above[1]] }),
        ...(below && { below: [0, main![1] - apart - below[3]] }),
      }),
      { gaps, proven: gaps.length === 0 },
    );
  });

  function place(room: Room, { size, goes }: Wish, k: number, outside: boolean) {
    const { view } = room;
    const on = (p: Place3): SheetPoint => {
      const from = plus(p, times(middle, -1));
      return [dot(from, view.right) * k, dot(from, view.up) * k];
    };
    const waysAt = (ways: Ways, at: SheetPoint) =>
      ways.map((way) => ({ ...way, view: view.key, at })) as [DrawingWay];
    const [w, h] = [view.size[0] / 2, view.size[1] / 2];
    /** The nearer side first, and then the one across from it. */
    const bothSides = (n: number, otherwise: 1 | -1) =>
      Math.abs(n) < SAME ? [otherwise, -otherwise] : [Math.sign(n), -Math.sign(n)];
    if ('spots' in goes) {
      const wide = room.wide(size);
      const places = goes.spots.flatMap((spot) => {
        const [x, y] = on(spot.at);
        return rows(0, 8).flatMap((row) =>
          [6, 14, 24].flatMap((off) =>
            // Out over the nearer edge first, away from the middle.
            bothSides(y, 1).flatMap((above) =>
              bothSides(x, 1).map((side) => ({
                spot,
                to: [x, y] as SheetPoint,
                at: [
                  x + side * (room.mm(off) + wide / 2),
                  above * (h + room.mm(6 + row * 6)) - (above < 0 ? room.mm(3) : 0),
                ] as SheetPoint,
              })),
            ),
          ),
        );
      });
      room.putNear(places, ({ spot, at }) => ({ ...size, ways: waysAt(spot.ways, at) }));
      return;
    }
    const { as, a, b } = goes;
    const [p, q] = [on(a.at), on(b.at)];
    const along = as === 'across' ? 0 : 1;
    const other = along === 0 ? 1 : 0;
    const ends = [p[along], q[along]].sort((m, n) => m - n) as [number, number];
    const outer = along === 0 ? h : w;
    const places = (texts: number[]) =>
      rows(0, 14).flatMap((row) =>
        // Below and to the left when it is all the same.
        bothSides(outside ? 0 : p[other] + q[other], -1).flatMap((side) =>
          texts.map((t): SheetPoint => {
            const level = side * (outer + room.mm(FIRST_SIZE + row * NEXT_SIZE));
            return along === 0 ? [t, level] : [level, t];
          }),
        ),
      );
    room.put(
      places(textsAlong(room, ...ends, size)),
      (at) => ({ ...size, ways: waysAt([{ as, on: [a.pick, b.pick] }], at) }),
      places(moreAlong(room, ...ends, size)),
    );
  }
}
