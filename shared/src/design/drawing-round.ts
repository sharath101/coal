import { radiusByName, type Thread } from './cut-threads';
import {
  FIRST_SIZE,
  NEXT_SIZE,
  SHEET_ARROW,
  type DrawingGap,
  type DrawingPick,
  type DrawingPlan,
  type DrawingSheet,
  type DrawingSize,
  type DrawingView,
  type DrawingWay,
  type SheetPoint,
  type SizeMark,
  type ViewKey,
} from './drawing';
import { largest, moreAlong, onTheSheet, roomsFor, rows, textsAlong, type Room } from './drawing-place'; // prettier-ignore
import {
  endsOf,
  isLeft,
  isSamePart,
  placeOn,
  ringsAt,
  saidOf,
  type Across,
  type Along,
  type Curve,
} from './drawing-sizes';
import { cutsOf } from './round-cuts';
import { reachOf, type PartShape, type ProfileSpot, type RoundPart } from './shape';
import { boxRound, cross, dot, near, plus, SAME, times, type Place3 } from './vectors';

/**
 * How a round part becomes a drawing (docs/drawings.md#what-a-drawing-has). It is what a designer
 * does by hand: the side view, the round end beside it, and a cut through the middle below when it
 * is hollow; every length from one end, the shortest nearest the part; every diameter once; small
 * edges in a note; and what is cut across it in the view that shows it face on.
 */

export interface DrawingOptions {
  sheet: DrawingSheet;
  /** What the designer said of its sizes. */
  marks: readonly SizeMark[];
}

/** Whether a round face's edge is seen when the part is looked at from its right end, or from its left. */
function seenFrom({ bands, long }: RoundPart, a: Across, view: 'end' | 'start'): boolean {
  const isRight = view === 'end';
  const beyond = bands.filter(
    (b) => b.outside === a.outside && (isRight ? b.to.at > a.to + SAME : b.from.at < a.from - SAME),
  );
  if (a.outside) return beyond.every((b) => reachOf(b).most < a.r + SAME);
  const open = bands.some((b) => !b.outside && (isRight ? near(b.to.at, long) : near(b.from.at, 0))); // prettier-ignore
  return open && beyond.every((b) => reachOf(b).least > a.r - SAME);
}

/**
 * The middle of the wall on one side of a round edge: a place to pick it by, well away from where
 * other lines begin. Null where no wall stands there.
 */
function wallBeside({ walls }: RoundPart, edge: ProfileSpot, inwards: boolean): ProfileSpot | null {
  const wall = walls.find((w) => near(w.at, edge.at) && w.radii.some((r) => near(r, edge.r)));
  // A flat end without a hole goes on to the middle line.
  const radii = wall ? [...(wall.radii.length % 2 === 1 ? [0] : []), ...wall.radii] : [];
  const others = radii.filter((r) => (inwards ? r < edge.r - SAME : r > edge.r + SAME));
  if (others.length === 0) return null;
  const next = inwards ? Math.max(...others) : Math.min(...others);
  return { at: edge.at, r: (edge.r + next) / 2 };
}

/** The views of a round part, each in the middle of the sheet's own count until it is placed. */
export function roundViews(
  { right, up, lies, start, long, widest }: RoundPart,
  needs: { cut: boolean; over: boolean; start: boolean },
  k = 1,
): DrawingView[] {
  const toViewer = cross(right, up);
  const along = (at: number) => plus(start, times(right, at));
  const lie = lies.find((l) => l.up.every((v, i) => near(v, up[i]!))) ?? lies[0];
  const at: SheetPoint = [0, 0];
  const size: SheetPoint = [long * k, 2 * widest * k];
  const side: DrawingView = {
    key: 'side',
    make: { how: 'named', name: lie.name, turned: lie.turned },
    right,
    up,
    middle: along(long / 2),
    at,
    size,
  };
  const end: DrawingView = {
    ...side,
    key: 'end',
    make: { how: 'beside', of: 'side' },
    right: times(toViewer, -1),
    size: [size[1], size[1]],
  };
  return [
    side,
    end,
    ...(needs.start ? [{ ...end, key: 'start' as const, right: toViewer }] : []),
    ...(needs.over
      ? [{ ...side, key: 'over' as const, make: end.make, up: times(toViewer, -1) }]
      : []),
    ...(needs.cut
      ? [
          {
            ...side,
            key: 'cut' as const,
            make: {
              how: 'cut' as const,
              of: 'side' as const,
              from: along(-widest / 2),
              to: along(long + widest / 2),
              letter: 'A',
            },
            // Looked at from below: what faced the viewer is up.
            up: toViewer,
          },
        ]
      : []),
  ];
}

/**
 * Where along a curve it is pointed at or picked, as a share of the way from end to end: half-way by
 * choice, and nearer to its ends where a flat took that away, as on a ball that a spanner goes on.
 */
const ALONG_A_CURVE = [0.5, 0.3, 0.7, 0.15, 0.85, 0.05, 0.95];

/** A part longer than this, by how wide it is, has its diameters on its shafts and not beside its ends. */
const SLENDER = 4;

/** Everything about a round part's drawing that doesn't hang on the sheet or the scale. */
export function roundOf(found: RoundPart, shape: PartShape, threads: readonly Thread[]) {
  const cuts = cutsOf(found, shape, threads);
  const part: RoundPart = { ...found, up: cuts.up };
  // One that goes all along its shaft says how wide that is.
  const named = threads.flatMap((t) => {
    const radius = radiusByName(t.name);
    const { right, start } = part;
    return radius !== null && t.long === null && !t.cut?.stops.length
      ? [{ at: dot(t.middle, right) - dot(start, right), radius }]
      : [];
  });
  const said = saidOf(part, named);
  const hollow = said.outline.bands.some((b) => !b.outside);
  /**
   * The views that show the outline, and the way it lies from the middle line there: the cut first,
   * which shows the inside too.
   */
  const toViewer = cross(part.right, part.up);
  const outlines: readonly [ViewKey, Place3][] = hollow
    ? [
        ['cut', toViewer],
        ['side', part.up],
      ]
    : [['side', part.up]];
  /** The first of them that shows a face whole somewhere from one place to another, and where. */
  const shownIn = ({ from, to, r, outside }: Pick<Across, 'from' | 'to' | 'r' | 'outside'>) => {
    for (const [view, away] of outside ? outlines : outlines.slice(0, 1)) {
      const at = cuts.clearAt(from, to, r, away);
      if (at !== null) return { view, away, at };
    }
    return null;
  };
  /** What is left of a round edge, looked at from that end: the ways round it that nothing was cut from. */
  const leftOn = (a: Across, view: 'end' | 'start') => {
    if (!seenFrom(part, a, view)) return [];
    const across = view === 'end' ? times(toViewer, -1) : toViewer;
    return Array.from({ length: 16 }, (_, i) => ((i * 2 + 1) * Math.PI) / 16).flatMap((turn) => {
      const way = plus(times(across, Math.cos(turn)), times(part.up, Math.sin(turn)));
      const at = (view === 'end' ? [a.to, a.from] : [a.from, a.to]).find((s) => cuts.isClear({ at: s, r: a.r }, way)); // prettier-ignore
      return at === undefined ? [] : [{ turn, way, at }];
    });
  };
  /** Nothing of a face is whole from its side, and it is no thread, which has its ridges: then it is measured there. */
  const onItsEnd = (a: Across) =>
    !shownIn(a) && !cuts.ridgesAt((a.from + a.to) / 2, a.r, part.up)
      ? (['end', 'start'] as const).find((view) => leftOn(a, view).length > 0)
      : undefined;
  const onlyLeft = said.given.diameters.some((a) => onItsEnd(a) === 'start');
  const needs = { ...cuts.needs, start: cuts.needs.start || onlyLeft, cut: hollow };
  return { part, cuts, said, outlines, shownIn, leftOn, views: roundViews(part, needs) };
}

export function roundDrawing(
  { part, cuts, said, outlines, shownIn, leftOn, views }: ReturnType<typeof roundOf>,
  shape: PartShape,
  sheet: DrawingSheet,
  marks: readonly SizeMark[],
): DrawingPlan {
  const { right, up, start, long, widest } = part;
  const toViewer = cross(right, up);
  const { outline, given } = said;
  const gaps: DrawingGap[] = [...said.gaps, ...cuts.gaps];
  // A part with nothing cut across it is also made again, and is then the same in all it holds.
  const proven =
    gaps.length === 0 &&
    said.again !== null &&
    (cuts.none ? isSamePart(said.again, shape.volumeMm3) : true);
  /** The first of them that shows one of these places of the outline, and those it shows; null when none does. */
  const shown = (spots: readonly ProfileSpot[], outside: boolean) => {
    for (const [view, away] of outside ? outlines : outlines.slice(0, 1)) {
      const seen = spots.filter((s) => cuts.isClear(s, away));
      if (seen.length > 0) return { view, away, seen };
    }
    return null;
  };
  /** The same; and all of them in the first view where none shows any. */
  const showing = (spots: readonly ProfileSpot[], outside: boolean) =>
    shown(spots, outside) ?? { view: outlines[0]![0], away: outlines[0]![1], seen: spots };

  const placeOf = ({ at, r }: ProfileSpot, way: Place3): Place3 =>
    plus(plus(start, times(right, at)), times(way, r));
  const ring = ({ at, r }: ProfileSpot): DrawingPick => ({
    ring: placeOf({ at, r: 0 }, up),
    radius: r,
  });
  const line = (s: ProfileSpot, way: Place3): DrawingPick => ({ line: placeOf(s, way) });
  /** The box of some places of the outline, on one side of the part that is always the same one, however it lies. */
  const boxOnTop = (spots: readonly ProfileSpot[]) =>
    boxRound(...spots.map((s) => placeOf(s, part.lies[0].up)));
  /** A place on a curve that nothing was cut from, on the side that lies `way`: that is what it is picked by. */
  const placeLeftOn = (c: Curve, way: Place3): ProfileSpot =>
    ALONG_A_CURVE.map((share) => placeOn(c, share)).find((s) => cuts.isClear(s, way)) ??
    c.band.middle;
  const curve = (c: Curve, way: Place3, to: 'middle' | 'near' | 'far'): DrawingPick => ({
    arc: placeOf(c.centre, way),
    radius: c.radius,
    by: placeOf(placeLeftOn(c, way), way),
    to,
  });

  return largest(sheet, (scale) => {
    const k = scale[0] / scale[1];
    const [reach, half] = [(long * k) / 2, widest * k];
    const x = (at: number) => (at - long / 2) * k;
    const sized = views.map((v) => ({ ...v, size: [v.size[0] * k, v.size[1] * k] as SheetPoint }));
    const rooms = roomsFor(sheet, scale, sized, marks);
    const side = rooms.side!;
    const mm = (n: number) => side.mm(n);
    const slender = long / (2 * widest) > SLENDER;
    /** The sizes that found nothing on the part to be put on. */
    let homeless = 0;

    /** Where flats or grooves took a shaft's outline away in every view of it: on what is left of its circle. */
    const putOnEnd = (a: Across, size: Omit<DrawingSize, 'ways'>): boolean => {
      const view = (['end', 'start'] as const).find((v) => rooms[v] && leftOn(a, v).length > 0);
      if (!view) return false;
      const room = rooms[view]!;
      const spots = leftOn(a, view).map((s) => ({
        ...s,
        by: placeOf({ at: s.at, r: a.r }, s.way),
      }));
      const w = room.wide(size);
      const reachOf = room.view.size[0] / 2;
      const places = spots.flatMap(({ turn, by, at }) => {
        const to: SheetPoint = [Math.cos(turn) * a.r * k, Math.sin(turn) * a.r * k];
        const [side, above] = [Math.sign(to[0]), Math.sign(to[1])];
        return rows(0, 6).map((n) => ({
          to,
          at: [side * (reachOf + mm(4) + w / 2), above * (reachOf * 0.6 + mm(n * 6))] as SheetPoint,
          pick: { arc: placeOf({ at, r: 0 }, up), radius: a.r, by, to: 'middle' as const },
        }));
      });
      room.putNear(places, ({ at, pick }) => ({
        ...size,
        ways: [{ view, as: 'circle', on: [pick], at }],
      }));
      return true;
    };

    // The diameters. Of a short part they stand beside it, on the side their face is, the smallest
    // nearest: the widest is put in first, for its thin lines pass all the others. A long one has
    // them on its shafts.
    const across = (a: Across, key: string) => ({ key, value: a.r * 2, what: 'diameter' as const, count: a.count, at: [cuts.boxAt(a.from, a.to, a.r)] }); // prettier-ignore
    const putAcross = (a: Across, key: string, column: number | null) => {
      const size = across(a, key);
      const shown = shownIn(a);
      // The rim of an end, where flats cut it in pieces, is measured on one of the pieces: from the end.
      const inPieces = !a.of && a.to - a.from < SAME && !cuts.isWhole({ at: a.from, r: a.r });
      if ((!shown || (inPieces && a.outside)) && putOnEnd(a, size)) return;
      const {
        view: drawnOn,
        away,
        at: clear,
      } = shown ?? {
        view: outlines[0]![0],
        away: outlines[0]![1],
        at: (a.from + a.to) / 2,
      };
      const drawn = rooms[drawnOn]!;
      const w = drawn.wide(size);
      const own = a.r * k;
      const sign = isLeft(a, long) ? -1 : 1;
      // The round edge of its own face that is nearest to where the size stands.
      const edge = a.of
        ? undefined
        : outline.rings
            .filter((r) => near(r.r, a.r) && r.at > a.from - SAME && r.at < a.to + SAME)
            .filter((r) => cuts.isWhole(r))
            .sort((p, q) => sign * (q.at - p.at))[0];
      const middle = { at: clear, r: a.r };
      const slanted = own * Math.SQRT1_2 + mm(4);
      // With no room between its arrows the text stands above or below them, or beyond the part.
      const [beside, beyond] = [own + 2 * mm(SHEET_ARROW) + w / 2, half + mm(3) + w / 2];
      const heights =
        column !== null && 2 * own >= w + mm(2) ? [0] : [beside, -beside, beyond, -beyond];
      const onShaft = [0, 0.5, -0.5, 0.8, -0.8].flatMap((share) => {
        const free = Math.max(0, ((a.to - a.from) * k) / 2 - mm(3));
        const at = x((a.from + a.to) / 2) + share * free;
        const own = at / k + long / 2;
        const isClear = cuts.clearAt(own, own, a.r, away) !== null;
        if (share !== 0 && !isClear) return [];
        return [beyond, -beyond].map((y): SheetPoint => [isClear ? at : x(clear), y]);
      });
      const waysAt = (at: SheetPoint): DrawingWay[] => {
        // Measured where the size stands, when it stands on its own shaft.
        const on =
          column === null && a.to - a.from > SAME ? { at: at[0] / k + long / 2, r: a.r } : middle;
        // Where nothing of it is whole there are the ridges of a thread, or nothing to measure to.
        const sides = shown
          ? [line(on, away), line(on, times(away, -1))]
          : cuts.ridgesAt((a.from + a.to) / 2, a.r, away);
        const ways: (DrawingWay | false)[] = [
          !!a.of && {
            view: drawnOn,
            as: 'up',
            // Of a flat curve the middle lies past the middle line: its near side is the one to measure.
            on: [away, times(away, -1)].map((way) =>
              curve(a.of!, way, a.of!.bulges && a.of!.centre.r > 0 ? 'far' : 'near'),
            ),
            at,
          },
          !!sides && column === null && a.to - a.from > SAME && { view: drawnOn, as: 'up', on: sides, at }, // prettier-ignore
          !!edge && { view: drawnOn, as: 'up', on: [ring(edge)], at },
          !!sides && column !== null && a.to - a.from > SAME && { view: drawnOn, as: 'up', on: sides, at }, // prettier-ignore
          // Where the cut won't take it: on the side view, past the letters of the cut.
          !!edge &&
            drawnOn === 'cut' &&
            a.outside && {
              view: 'side',
              as: 'up',
              on: [ring(edge)],
              at: [
                (column ?? sign * (reach + mm(FIRST_SIZE))) + sign * mm(FIRST_SIZE + NEXT_SIZE),
                column === null ? 0 : at[1],
              ],
            },
          // Or on its circle, as seen from the end.
          !!edge &&
            seenFrom(part, a, 'end') && {
              view: 'end',
              as: 'circle',
              on: [ring(edge)],
              at: [slanted + w / 2, -slanted - mm(6)],
            },
        ];
        return ways.filter((way) => way !== false);
      };
      const places = column === null ? onShaft : heights.map((y): SheetPoint => [column, y]);
      // Nothing of it is left whole that a size could be put on.
      if (waysAt(places[0]!).length === 0) return void (homeless += 1);
      drawn.put(places, (at) => ({ ...size, ways: waysAt(at) }));
    };
    const onShafts: (() => void)[] = [];
    for (const sign of [-1, 1] as const) {
      const mine = given.diameters.filter((a) => isLeft(a, long) === sign < 0);
      const name = sign < 0 ? 'left' : 'right';
      // On its own shaft, where that is wide enough on the sheet for the arrows; else beside the part.
      const onShaft = (a: Across) =>
        slender && (!!a.of || ((a.to - a.from) * k > mm(7) && a.from > SAME && a.to < long - SAME));
      const keyOf = (a: Across) => `diameter ${name} ${mine.indexOf(a) + 1}`;
      const beside = mine.filter((a) => !onShaft(a));
      const columns: number[] = [];
      for (const [i, a] of beside.entries()) {
        // A text stands to the left of its own line: on the right that is nearer to the one before.
        const next = sign > 0 ? a : beside[i - 1];
        const wide = next ? side.apart(across(next, keyOf(next))) : 0;
        const first = reach + mm(FIRST_SIZE) + (sign > 0 ? wide - mm(NEXT_SIZE) : 0);
        columns.push(i === 0 ? first : columns[i - 1]! + wide);
      }
      for (const [i, a] of [...beside.entries()].reverse()) {
        putAcross(a, keyOf(a), sign * columns[i]!);
      }
      // These can stand anywhere along their shaft: they come after what has only one place.
      for (const a of mine.filter(onShaft)) onShafts.push(() => putAcross(a, keyOf(a), null));
    }

    // The lengths under the side view, and the depths above the cut: the shortest nearest the part.
    const putAlong = (all: Along[], room: Room, inside: boolean) => {
      let row = 0;
      for (const [i, a] of all.entries()) {
        const size = {
          key: `${inside ? 'depth' : 'length'} ${i + 1}`,
          value: Math.abs(a.to - a.from),
          what: 'length' as const,
          count: 1,
          at: [cuts.boxAt(a.from, a.to)],
        };
        const from = ringsAt(part, outline, a.from)[0] ?? ringsAt(part, outline, a.from, true)[0];
        const to = a.of ? null : ringsAt(part, outline, a.to, inside)[0]!;
        // From its side a round edge is a line across the part. A place on its near half: 3, 4 and 5.
        const across = (s: ProfileSpot): DrawingPick => ({
          line: plus(placeOf({ at: s.at, r: -0.6 * s.r }, up), times(toViewer, 0.8 * s.r)),
        });
        // In a cut it is the end of a wall, and the wall is the line.
        const seen = [from, to].map((s) => {
          if (!s) return null;
          const beside = inside ? wallBeside(part, s, true) : null;
          return beside ? line(beside, toViewer) : inside ? null : across(s);
        });
        const byPlace = seen.filter((p) => p !== null);
        const below = inside ? toViewer : times(up, -1);
        // A part that is round at both ends has no edge to begin at: there it is the tip of that end.
        const tip = from
          ? undefined
          : outline.curves.find((c) =>
              endsOf(c.band).some((s) => s.r < SAME && near(s.at, a.from)),
            );
        // Nothing can be measured from one side of an arc to another side of the same.
        if (!from && (!tip || tip === a.of)) {
          homeless += 1;
          continue;
        }
        /**
         * The tip of a round end: the side of its circle that is far from what the size begins or ends
         * at. The middle of a shallow one lies beyond that, and then its tip is the near side.
         */
        const tipOf = (c: Curve, at: number, other: number): DrawingPick => {
          const middle = c.centre.at;
          return curve(c, below, (at - middle) * (other - middle) > 0 ? 'near' : 'far');
        };
        const start = tip ? tipOf(tip, a.from, a.of?.centre.at ?? a.to) : cuts.edgeAt(from!, below);
        const end = to
          ? cuts.edgeAt(to, below)
          : a.tip
            ? tipOf(a.of!, a.to, tip?.centre.at ?? a.from)
            : curve(a.of!, below, 'middle');
        const later = all.slice(i + 1).map((l) => x(l.to));
        const texts = textsAlong(room, x(a.from), x(a.to), size, later);
        const places = (all: number[]) =>
          rows(row).flatMap((n) =>
            all.map((t): SheetPoint => [
              t,
              (half + mm(FIRST_SIZE + n * NEXT_SIZE)) * (inside ? 1 : -1),
            ]),
          );
        const taken = room.put(
          places(texts),
          (at) => ({
            ...size,
            ways: [
              { view: room.view.key, as: 'across', on: [start, end], at },
              ...(byPlace.length === 2
                ? [{ view: room.view.key, as: 'across' as const, on: byPlace, at }]
                : []),
            ],
          }),
          places(moreAlong(room, x(a.from), x(a.to), size)),
        );
        row += Math.floor(taken / texts.length) + 1;
      }
    };
    putAlong(given.lengths, side, false);
    if (rooms.cut) putAlong(given.depths, rooms.cut, true);

    cuts.put(rooms, part, k);
    for (const put of onShafts) put();

    // The notes come last, above the view: beside one of the edges they are about, or over the part.
    const putNote = (
      room: Room,
      size: Omit<DrawingSize, 'ways'>,
      spots: readonly ProfileSpot[],
      waysAt: (spot: ProfileSpot, at: SheetPoint) => DrawingWay[],
    ) => {
      const w = room.wide(size);
      const places = spots.flatMap((spot) => {
        const tip = x(spot.at);
        const outwards = tip <= 0 ? -1 : 1;
        return rows(0, 10).flatMap((n) =>
          [4, 14].flatMap((off) =>
            [outwards, -outwards].map((way) => ({
              spot,
              at: [tip + way * (mm(off) + w / 2), half + mm(6 + n * 6)] as SheetPoint,
              to: [tip, spot.r * k] as SheetPoint,
            })),
          ),
        );
      });
      room.putNear(places, ({ spot, at }) => ({ ...size, ways: waysAt(spot, at) }));
    };
    for (const [i, edges] of given.notes.entries()) {
      const [{ kind, by, up: high }] = edges;
      const size = {
        key: `edge ${i + 1}`,
        value: by,
        count: edges.length,
        at: edges.map((e) => boxOnTop([e.corner, e.middle, e.onWall])),
        ...(kind === 'round'
          ? { what: 'radius' as const }
          : { what: 'bevel' as const, angle: (Math.atan2(high, by) * 180) / Math.PI }),
      };
      const outside = edges.some((e) => e.outside);
      const middles = edges.map((e) => e.middle);
      const { view: drawnOn, away, seen } = showing(middles, outside);
      putNote(rooms[drawnOn]!, size, seen, (spot, at) => {
        const { middle, onWall, corner } = edges.find((e) => e.middle === spot)!;
        const wall = wallBeside(part, onWall, onWall.r < corner.r);
        // A bevel is measured against the wall it leans on.
        const measured = kind === 'round' ? [middle] : wall ? [middle, wall] : null;
        return [
          ...(measured
            ? [{ view: drawnOn, as: size.what, on: measured.map((s) => line(s, away)), at }]
            : []),
          { view: drawnOn, as: 'note' as const, on: [ring(onWall)], at },
        ];
      });
    }
    for (const [i, curves] of given.radii.entries()) {
      const size = {
        key: `curve ${i + 1}`,
        value: curves[0].radius,
        what: 'radius' as const,
        count: curves.length,
        at: curves.map(({ band }) => boxOnTop([band.from, band.middle, band.to])),
      };
      // Pointed at where the curve is whole: half-way along it, if any view shows one of them there.
      const { outside } = curves[0].band;
      const places = ALONG_A_CURVE.map((share) => curves.map((c) => placeOn(c, share)));
      const {
        view: drawnOn,
        away,
        seen,
      } = places.map((spots) => shown(spots, outside)).find((s) => s !== null) ??
      showing(places[0]!, outside);
      putNote(rooms[drawnOn]!, size, seen, (spot, at) => [
        { view: drawnOn, as: 'radius', on: [line(spot, away)], at },
        { view: drawnOn, as: 'note', on: [line(spot, away)], at },
      ]);
    }
    for (const [i, t] of cuts.threads.entries()) {
      const size = {
        key: `thread ${i + 1}`,
        value: t.wide,
        what: 'words' as const,
        words: t.words,
        count: t.at.length,
        at: t.boxes,
      };
      // Its name goes on the shaft or in the hole it is on, and that is what the line points at.
      const [view, away] = t.outside ? (['side', up] as const) : outlines[0]!;
      putNote(rooms[view]!, size, t.at, (spot, at) => [
        { view, as: 'note', on: [line(spot, away)], at },
        { view, as: 'note', on: [ring(spot)], at },
      ]);
    }

    return onTheSheet(
      sheet,
      scale,
      rooms,
      ({ side: s, end, start: left, over, cut }, apart) => ({
        side: [0, 0],
        end: [s![2] + apart - end![0], 0],
        ...(left && { start: [s![0] - apart - left[2], 0] }),
        ...(over && { over: [0, s![3] + apart - over[1]] }),
        ...(cut && { cut: [0, s![1] - apart - cut[3]] }),
      }),
      homeless === 0
        ? { gaps, proven }
        : { gaps: [...gaps, { what: 'steps', count: homeless }], proven: false },
    );
  });
}
