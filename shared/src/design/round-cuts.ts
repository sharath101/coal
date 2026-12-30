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
import { rows, textsAlong, type Room, type Rooms } from './drawing-place';
import { openThreads, type Thread } from './cut-threads';
import { depthOf, openingsOf, unit, WAYS, type Mouth, type Opening, type Way } from './openings';
import type { FlatFace, PartShape, PartThread, ProfileSpot, RoundFace, RoundPart } from './shape';
import { cross, dot, near, plus, SAME, times, type Place3 } from './vectors';

/**
 * What is cut into a round part besides its own outline (docs/drawings.md#what-a-drawing-has):
 * holes and slots across it, flats, grooves along it, and what goes into its ends. Each is told in
 * the view that shows it face on: how wide, how long, where, and how many.
 */

type Placer = (rooms: Rooms, k: number) => void;

export interface RoundCuts {
  /** How the part lies, so that most of what is cut across it is seen face on. */
  up: Place3;
  needs: { over: boolean; start: boolean };
  /** There is nothing but the outline. */
  none: boolean;
  gaps: DrawingGap[];
  threads: { words: string; at: ProfileSpot[]; outside: boolean }[];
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
  if (m.kind === 'step') return `C’BORE Ø${two(2 * m.radius)} X ${two(by)} DEEP`;
  const steep = Math.round((2 * Math.atan2(up, by) * 1800) / Math.PI) / 10;
  return Math.max(by, up) <= 1 + SAME && near(by, up)
    ? `${two(by)} X 45°`
    : `C’SINK Ø${two(2 * m.radius)} X ${steep}°`;
}

/** What is said after a hole's width: how deep it goes, and the wider mouths it has. */
export function afterHole(o: Pick<Opening, 'mouths' | 'radius'>, deep: number | null): string {
  const mouths = o.mouths.map((m) => mouthWords(m, o.radius));
  const said = [...new Set(mouths)].map((words) =>
    mouths.filter((w) => w === words).length > 1 ? `, ${words} BOTH SIDES` : `, ${words}`,
  );
  return [...(deep === null ? [] : [` X ${two(deep)} DEEP`]), ...said].join('');
}

/** How a thread is written on a drawing. */
export const threadWords = (t: Pick<PartThread, 'name' | 'long'>): string =>
  `${t.name.replace(/\s*[x×]\s*/i, ' X ')} THREAD${t.long === null ? '' : ` X ${two(t.long)} LONG`}`;

/** Whether a thread is in this hole: it winds round the hole's own line. */
export const isIn = (t: Pick<PartThread, 'middle'>, o: Opening): boolean =>
  o.kind === 'hole' && WAYS.every((k) => k === o.way || near(t.middle[k], o.middle[k]));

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
  marked: boolean | readonly Thread[],
): RoundCuts {
  const { right, start, long, bands, walls } = part;
  const main = wayOf(right);
  const stationOf = (p: Place3) => dot(p, right) - dot(start, right);
  const onLine = (at: number) => plus(start, times(right, at));
  /** How far a place is from the middle line, the way `way` goes. */
  const offOf = (p: Place3, way: Place3) => dot(p, way) - dot(start, way);
  /** How far out the outside is, at a place along the part. */
  const outsideAt = (at: number) => {
    const b = bands.find((o) => o.outside && o.from.at < at + SAME && o.to.at > at - SAME);
    if (!b) return part.widest;
    if (b.kind !== 'taper') return b.kind === 'straight' ? b.from.r : b.middle.r;
    return b.from.r + ((at - b.from.at) / (b.to.at - b.from.at || 1)) * (b.to.r - b.from.r);
  };
  /** How far out the hollow goes there; nothing where the part is solid. */
  const insideAt = (at: number) => {
    const b = bands.find((o) => !o.outside && o.from.at < at + SAME && o.to.at > at - SAME);
    if (!b) return 0;
    return b.from.r + ((at - b.from.at) / (b.to.at - b.from.at || 1)) * (b.to.r - b.from.r);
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
  const ownThreads = Array.isArray(marked) ? (marked as readonly Thread[]) : [];
  /** Those of the part's own outline, and not of a hole across it. */
  const onOutline = ownThreads.filter((t) =>
    near(Math.hypot(...WAYS.map((k) => (k === main ? 0 : t.middle[k] - start[k]))), 0),
  );

  const openings = openingsOf(shape, part.own);
  const inOpening = new Set(openings.flatMap((o) => [...o.faces, ...o.mouths.flatMap((m) => m.faces)])); // prettier-ignore
  const spare = <T extends { id: number }>(faces: readonly T[]) =>
    faces.filter((f) => !part.own.has(f.id) && !inOpening.has(f.id));
  const flats = spare(shape.flats).filter((f) => near(f.looks[main], 0));
  const steps = spare(shape.flats).filter((f) => near(Math.abs(f.looks[main]), 1));
  const lengthwise = spare(shape.rounds).filter(
    (f) => f.kind === 'cylinder' && !f.outside && near(Math.abs(f.along[main]), 1),
  );

  // The part lies so that flats are seen from their edge, and what is cut across it looks at the
  // viewer. A hollow part has a cut too, which shows what goes the other way.
  const worth = (up: Place3) => {
    const viewer = wayOf(cross(right, up));
    return (
      openings.filter((o) => o.way === viewer).length * (hollow ? 0.2 : 1) +
      flats.filter((f) => near(Math.abs(dot(f.looks, up)), 1)).length / 2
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
      flats.some(
        (f) => beside(f.min, f.max) && dot(p, f.looks) > f.at + SAME && dot(start, f.looks) < f.at,
      ) || // prettier-ignore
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
      const viewer = near(Math.abs(dot(way, up)), 1) ? toViewer : times(up, -1);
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
  /** What is said of the thread in some of these holes, after how wide they are. */
  const threadIn = (holes: readonly Opening[]): string => {
    const mine = ownThreads.filter((t) => holes.some((o) => isIn(t, o)));
    for (const t of mine) named.add(t);
    return mine[0] ? `, ${threadWords(mine[0])}` : '';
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

  /** Distances along the part, above the view they are seen in: one after the other where they fit. */
  const alongThePart = (
    room: Room,
    k: number,
    all: { key: string; from: Spot; to: Spot; count: number }[],
  ) => {
    const sized = all.map((one) => {
      const { key, from, to, count } = one;
      const size = { key, value: Math.abs(to.at - from.at), what: 'length' as const, count };
      return { ...one, size, texts: textsAlong(room, x(from.at, k), x(to.at, k), size) };
    });
    // Those with room for their text between their ends come first: the others can stand beside them.
    for (const { from, to, size, texts } of sized.sort((a, b) => a.texts.length - b.texts.length)) {
      room.put(
        rows(0, 12).flatMap((row) =>
          texts.map((t): SheetPoint => [t, halfOf(room) + room.mm(FIRST_SIZE + row * NEXT_SIZE)]),
        ),
        (at) => ({
          ...size,
          ways: [{ view: room.view.key, as: 'across', on: [from.pick, to.pick], at }],
        }),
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
        [0, 1, 2, 3].flatMap((far) =>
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
    const floor = Math.abs(offOf(times(unit(o.way), closed === 0 ? o.from : o.to), unit(o.way)));
    return outsideAt(stationOf(o.middle)) - floor;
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
        near(deepOf(p) ?? 0, deepOf(o) ?? 0),
    );
  const seen = openings.flatMap((o) => {
    if (o.way === main) return [];
    const twin = twinOf(o);
    const view = viewOf(o) ?? (twin ? viewOf(twin) : null);
    return view && near(offOf(o.middle, view.up), 0) ? [{ o, ...view }] : [];
  });
  const groups = grouped(seen, ({ o, view }) => {
    const mouths = o.mouths.map((m) => alike(m.kind, m.radius, Math.abs(m.from - m.to)));
    return [alike(view, o.kind, o.radius, o.size[main], deepOf(o) ?? 'through'), ...mouths].join();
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
    for (const { o } of group) for (const id of [...o.faces, ...o.mouths.flatMap((m) => m.faces)]) told.add(id); // prettier-ignore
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
    const after = afterHole(o, deep) + threadIn(group.map((g) => g.o));
    placers.push((rooms, k) => {
      const room = rooms[view]!;
      alongThePart(room, k, lengths);
      if (isHole) {
        const size = { key: name, value: 2 * radius, what: 'diameter' as const, count, ...(after && { after }) }; // prettier-ignore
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
      const size = { key: name, value: 2 * halfWide, what: 'length' as const, count, ...(after && { after }) }; // prettier-ignore
      acrossThePart(
        room,
        k,
        size,
        line.map((one) => ({ at: one.at, on: [across(one.at, halfWide), across(one.at, -halfWide)] })), // prettier-ignore
      );
      if (kind === 'window' && radius > SAME) {
        const corner = { key: `${name} corner`, value: radius, what: 'radius' as const, count: 4 * count }; // prettier-ignore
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
  for (const group of flatGroups) {
    const [one] = group;
    const reach = [one.min, one.max].map((p) => stationOf(p)).sort((a, b) => a - b) as [number, number]; // prettier-ignore
    /** How far it is from the middle line, the way it looks: less than nothing for the side of a slot. */
    const off = one.at - dot(one.looks, start);
    const facing = (way: Place3) => group.filter((f) => near(Math.abs(dot(f.looks, way)), 1));
    const sides = group.length;
    const views: [ViewKey, Place3][] = [['side', up], ...(hollow ? [['cut', toViewer] as [ViewKey, Place3]] : [])]; // prettier-ignore
    const shown = views.find(([, way]) => facing(way).length > 0);
    if (!shown) continue;
    const [view, way] = shown;
    const opposite = facing(way);
    // A square or a hex is told by one pair of its sides; two pairs that are not are told by neither.
    const isSquare = sides === 4 && facing(up).length === 2 && facing(toViewer).length === 2 && off > 0; // prettier-ignore
    if (opposite.length !== 2 || (sides !== 2 && !isSquare && !(sides === 6 && off > 0))) continue;
    const middle = (reach[0] + reach[1]) / 2;
    const seams = shape.seams.filter((s) => s.of.includes(opposite[0]!.id));
    const cornerAt = (at: number): Spot | null => {
      const ends = seams
        .filter((s) => [s.from, s.to].every((p) => near(stationOf(p), at)))
        .flatMap((s) => [s.from, s.to])
        .sort((a, b) => dot(b, toViewer) - dot(a, toViewer));
      return ends[0] ? { at, pick: { corner: ends[0] } } : null;
    };
    /** Whether it ends there only because the outline does: at a shoulder, or where a curve runs out of it. */
    const endsByItself = (at: number) =>
      seams.some((s) => {
        const next = s.of[0] === opposite[0]!.id ? s.of[1] : s.of[0];
        const [from, to] = [s.from, s.to].map(stationOf) as [number, number];
        return part.own.has(next) && (near(from, at) || near(to, at) || !near(from, to));
      }) && !steps.some((s) => near(stationOf(times(s.looks, s.at)), at) && seams.some((m) => m.of.includes(s.id))); // prettier-ignore
    const end = endFor(...reach);
    const [freeLow, freeHigh] = reach.map((at) => near(at, 0) || near(at, long) || (cornerAt(at) === null && endsByItself(at)) || walls.some((w) => near(w.at, at))) as [boolean, boolean]; // prettier-ignore
    const endPick: Spot | null = end && { at: end.at, pick: edgeAt({ at: end.at, r: end.radius }, way) }; // prettier-ignore
    const [low, high] = [cornerAt(reach[0]), cornerAt(reach[1])];
    const lengths: { key: string; from: Spot; to: Spot; count: number }[] = [];
    if ((!freeLow && !low) || (!freeHigh && !high) || (!endPick && !(freeLow && freeHigh)))
      continue;
    if (!freeLow && !freeHigh) {
      const nearer = near(endPick!.at, 0) ? low! : high!;
      lengths.push(
        { key: next('flat'), from: endPick!, to: nearer, count: 1 },
        { key: next('flat'), from: low!, to: high!, count: 1 },
      );
    } else if (!freeLow || !freeHigh) {
      lengths.push({ key: next('flat'), from: endPick!, to: (freeLow ? high : low)!, count: 1 });
    }
    for (const f of group) told.add(f.id);
    // The walls it ends on are where it begins and ends.
    for (const s of steps) if (reach.some((at) => near(stationOf(times(s.looks, s.at)), at))) told.add(s.id); // prettier-ignore
    const size = {
      key: next('across'),
      value: 2 * Math.abs(off),
      what: isSquare ? ('square' as const) : sides === 6 ? ('hex' as const) : ('length' as const),
      count: 1,
    };
    placers.push((rooms, k) => {
      const room = rooms[view]!;
      alongThePart(room, k, lengths);
      const spots = [0, 0.3, -0.3].map((share) => {
        const at = middle + share * (reach[1] - reach[0]);
        const side = (by: number): DrawingPick => ({ line: plus(onLine(at), times(way, by)) });
        return {
          at,
          on: [side(Math.abs(off)), side(-Math.abs(off))] as [DrawingPick, DrawingPick],
        };
      });
      acrossThePart(room, k, size, spots);
    });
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
  /** Told in the view of an end: how many there are round the part, how wide, and how far apart. */
  const roundTheEnd = (
    group: readonly Along[],
    what: 'groove' | 'hole',
    after: string,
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
    const atRight = comesOut(true);
    if (!atRight && !comesOut(false)) return false;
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
    placers.push((rooms, k) => {
      const room = rooms[view]!;
      const size = { key: between, value: apart, what: 'length' as const, count: 1 };
      const reach = room.view.size[0] / 2;
      // From one to the other, or to the middle of the part; of grooves it is what is between them.
      const ends = pair.map((a) => (place(a)[axis]! - (isGroove ? Math.sign(place(a)[axis]!) * a.radius : 0)) * k); // prettier-ignore
      const texts = textsAlong(room, ends[0]!, isPair ? ends[1]! : 0, size);
      room.put(
        rows(0, 8).flatMap((row) =>
          texts.flatMap((t) =>
            [1, -1].map((side): SheetPoint => {
              const off = side * (reach + room.mm(FIRST_SIZE + row * NEXT_SIZE));
              return axis === 0 ? [t, -off] : [off, t];
            }),
          ),
        ),
        (at) => ({
          ...size,
          ways: [
            {
              view,
              as: axis === 0 ? 'across' : 'up',
              on: [...middleOfPart(), ...pair.map((a) => pickOf(a, isGroove ? 'near' : 'middle'))],
              at,
            },
          ],
        }),
      );
      const wide = {
        key: own,
        value: isGroove ? one.radius : 2 * one.radius,
        what: isGroove ? ('radius' as const) : ('diameter' as const),
        count: group.length,
        ...(after && { after }),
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
      '',
    );
  }
  /** Where along the part an opening is open, its left end first. */
  const openOf = ({ open: [a, b] }: Opening): [boolean, boolean] =>
    right[main] > 0 ? [a, b] : [b, a];
  const lengthHoles = openings.filter((o) => o.way === main && o.kind === 'hole');
  for (const group of grouped(lengthHoles, (o) => alike(o.radius, o.size[main], o.open.join()))) {
    const ends = (o: Opening) =>
      [o.from, o.to].map((at) => stationOf(times(unit(main), at))).sort((a, b) => a - b) as [number, number]; // prettier-ignore
    const deep = depthOf(group[0]);
    roundTheEnd(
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
      afterHole(group[0], deep) + threadIn(group),
    );
  }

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
      ...(after && { after }),
    };
    const own = next('socket corner');
    const side = (way: Place3, by: number): DrawingPick => ({ line: plus(onLine(opens), times(way, by)) }); // prettier-ignore
    // Two sides level or upright, right across from each other: that can be measured.
    const axis = [across, endUp].findIndex((way) => sides.some((f) => near(Math.abs(dot(f.looks, way)), 1))); // prettier-ignore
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
        const reach = room.view.size[0] / 2;
        const texts = textsAlong(room, -off * k, off * k, size);
        room.put(
          rows(0, 8).flatMap((row) =>
            texts.flatMap((t) =>
              [1, -1].map((s): SheetPoint => {
                const level = s * (reach + room.mm(FIRST_SIZE + row * NEXT_SIZE));
                return axis === 0 ? [t, -level] : [level, t];
              }),
            ),
          ),
          (at) => ({
            ...size,
            ways: [{ view, as: axis === 0 ? 'across' : 'up', on: [side(way, off), side(way, -off)], at }], // prettier-ignore
          }),
        );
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
        withLine(room, { key: own, value: corner, what: 'radius', count: 4 }, spots);
      }
    });
  }

  // ----- Threads, and what is left without a size

  /** The face a thread is on: it starts at one of its ends. */
  const faceOf = (t: PartThread) =>
    bands.find((b) => [b.from, b.to].some((s) => near(s.at, stationOf(t.middle)) && near(s.r, t.radius))); // prettier-ignore
  // Where one stops on its shaft is measured as designers do: to a corner where its groove ends.
  const ended = new Set<Thread>();
  for (const t of onOutline) {
    const face = faceOf(t);
    if (!t.cut || t.cut.whole || !face?.outside) continue;
    const { cut } = t;
    const stops = [cut.from, cut.to]
      .map(stationOf)
      .filter((at) => Math.abs(at - face.from.at) > cut.lead && Math.abs(at - face.to.at) > cut.lead); // prettier-ignore
    const lengths = stops.flatMap((at) => {
      const end = endFor(at, at);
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
  const threads = grouped(onOutline, (t) => alike(threadWords(t), t.radius)).map((all) => {
    const at = all.map((t): ProfileSpot => {
      const [from, face] = [stationOf(t.middle), faceOf(t)];
      // On a ridge of it, on the side that is up in the view it is named in.
      if (t.cut) return { at: stationOf(t.cut.top(face?.outside === false ? toViewer : up)), r: t.radius }; // prettier-ignore
      if (!face) return { at: from, r: t.radius };
      const whole = face.to.at - face.from.at;
      const half = Math.min(t.long ?? whole, whole) / 2;
      return { at: from + (near(face.from.at, from) ? half : -half), r: t.radius };
    });
    return { words: threadWords(all[0]), at, outside: faceOf(all[0])?.outside ?? true };
  });

  const lost = openings.filter((o) => o.faces.some((id) => !told.has(id)));
  const inLost = new Set(lost.flatMap((o) => [...o.faces, ...o.mouths.flatMap((m) => m.faces)]));
  const holes = lost.filter((o) => o.kind === 'hole');
  const isLost = (f: { id: number }) => !part.own.has(f.id) && !told.has(f.id) && !inLost.has(f.id);
  const rest = [...shape.flats, ...shape.rounds, ...shape.others].filter(isLost);
  const gaps: DrawingGap[] = [
    ...grouped(holes, (o) => alike(o.radius)).map((all) => ({
      what: 'hole' as const,
      diameter: Math.round(all[0].radius * 2000) / 1000,
      count: all.length,
    })),
    ...(lost.length > holes.length || rest.length > 0 ? [{ what: 'cuts' as const }] : []),
    ...(marked === true || ownThreads.some((t) => !named.has(t))
      ? [{ what: 'threads' as const }]
      : []),
    ...openThreads([...named].filter((t) => !ended.has(t))).map((t) => ({
      what: 'threadEnd' as const,
      name: threadWords(t),
    })),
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
      return cut ? [{ line: cut.top(way) }, { line: cut.top(times(way, -1)) }] : null;
    },
    none:
      shape.flats.every((f: FlatFace) => part.own.has(f.id)) &&
      shape.rounds.every((f) => part.own.has(f.id)) &&
      shape.others.length === 0 &&
      // What a cut thread took away is told by its name, and not by how much it is.
      !ownThreads.some((t) => t.cut),
    gaps,
    threads,
    put: (rooms, _, k) => {
      for (const place of placers) place(rooms, k);
    },
  };
}
