import {
  crowdedMarks,
  FIRST_SIZE,
  inTheWay,
  marksOfSize,
  NEXT_SIZE,
  SHEET_ARROW,
  sheetMarks,
  textBox,
  textOf,
  textWidth,
  viewBox,
  boxesMeet,
  type DrawingGap,
  type DrawingPick,
  type DrawingPlan,
  type DrawingSize,
  type DrawingView,
  type DrawingWay,
  type SheetBox,
  type SheetMark,
  type SheetPoint,
  type ViewKey,
} from './drawing';
import {
  boresOf,
  holesOf,
  isLeft,
  ringsAt,
  saidOf,
  type Across,
  type Along,
} from './drawing-sizes';
import { roundPartOf, type PartShape, type ProfileSpot, type RoundPart } from './shape';
import { axisOf, cross, dot, near, plus, SAME, times, type Place3 } from './vectors';

/**
 * How a finished part becomes a drawing (docs/drawings.md). For a round part it is what a
 * designer does by hand: the side view, the round end view beside it, and a cut through the middle
 * below when it is hollow; every length from one end, the shortest nearest the part; every diameter
 * once, on the cut, the smallest nearest; small edges in a note. Any other part gets its views, its
 * overall size, and a list of what is still to be given a size.
 */

/** ⚠ A4 lying down and plain, as the designers use for a quick drawing. Jayon's own sheets come later. */
const SHEET = { width: 297, height: 210 };
const BORDER = 10;
/** Between what belongs to one view and what belongs to the next. */
const APART = 8;
/** The room a text gets round it, where there is any. */
const CLEAR = 0.7;
/** The scales drawings are made in, the largest first. */
const SCALES: readonly SheetPoint[] = [
  [10, 1],
  [5, 1],
  [2, 1],
  [1, 1],
  [1, 2],
  [1, 5],
  [1, 10],
  [1, 20],
];

// ----- Where things go on the sheet

type Rest = Pick<DrawingPlan, 'gaps' | 'proven'>;

const boxOf = (m: SheetMark): SheetBox =>
  m.kind === 'text'
    ? textBox(m)
    : m.kind === 'arrow'
      ? [...m.tip, ...m.tip]
      : [
          Math.min(m.from[0], m.to[0]),
          Math.min(m.from[1], m.to[1]),
          Math.max(m.from[0], m.to[0]),
          Math.max(m.from[1], m.to[1]),
        ];

const allOf = (boxes: SheetBox[]): SheetBox => [
  Math.min(...boxes.map((b) => b[0])),
  Math.min(...boxes.map((b) => b[1])),
  Math.max(...boxes.map((b) => b[2])),
  Math.max(...boxes.map((b) => b[3])),
];

const movedBy = ([a, b, c, d]: SheetBox, [x, y]: SheetPoint): SheetBox => [
  a + x,
  b + y,
  c + x,
  d + y,
];

/** What belongs to a view: its sizes, the line of a cut through it, and a cut's own name. */
function belongsTo(plan: DrawingPlan, key: ViewKey): (mark: SheetMark) => boolean {
  const own = new Set([
    `middle of ${key}`,
    ...plan.sizes.filter((s) => s.ways[0]!.view === key).map((s) => s.key),
    ...plan.views.flatMap(({ key: cut, make }) =>
      make.how !== 'cut'
        ? []
        : [
            ...(make.of === key ? [`cut ${make.letter}`] : []),
            ...(cut === key ? [`name ${make.letter}`] : []),
          ],
    ),
  ]);
  return (mark) => own.has(mark.of);
}

/**
 * The sizes of one view, put in one after the other: each goes to the first of its places where it
 * is in nothing's way. The view stands at the middle of the sheet's own count until it is placed.
 */
class Room {
  readonly sizes: DrawingSize[] = [];
  private readonly taken: SheetMark[];

  constructor(
    private readonly sheet: DrawingPlan,
    readonly view: DrawingView,
  ) {
    this.taken = sheetMarks(sheet).filter(belongsTo(sheet, view.key));
  }

  /** Says which of the places it took: the first, when none is free. */
  put<P>(places: P[], sizeAt: (place: P) => DrawingSize): number {
    const made = places.map(sizeAt);
    const free = made.findIndex((size) => {
      const marks = marksOfSize(this.sheet, size);
      return !marks.some(
        (m) =>
          (m.kind === 'text' && boxesMeet(textBox(m), viewBox(this.view))) ||
          this.taken.some((t) => inTheWay(m, t, CLEAR)),
      );
    });
    const which = Math.max(free, 0);
    this.sizes.push(made[which]!);
    this.taken.push(...marksOfSize(this.sheet, made[which]!));
    return which;
  }
}

/** A room for each of these views, none of them placed yet. */
function roomsFor(scale: SheetPoint, views: DrawingView[]): Partial<Record<ViewKey, Room>> {
  const sheet = { sheet: SHEET, scale, views, sizes: [], gaps: [], proven: false };
  return Object.fromEntries(views.map((v) => [v.key, new Room(sheet, v)]));
}

type Reach = Partial<Record<ViewKey, SheetBox>>;

/**
 * Puts the views on the sheet, each clear of the others with all that belongs to it, and all of
 * them together in its middle. `places` says where each stands to the first, from how far each
 * reaches round its own middle.
 */
function onTheSheet(
  scale: SheetPoint,
  rooms: Partial<Record<ViewKey, Room>>,
  places: (reach: Reach) => Partial<Record<ViewKey, SheetPoint>>,
  rest: Rest,
): { plan: DrawingPlan; fits: boolean } {
  const all = Object.values(rooms);
  const views = all.map((r) => r.view);
  const plan: DrawingPlan = {
    sheet: SHEET,
    scale,
    views,
    sizes: all.flatMap((r) => r.sizes),
    ...rest,
  };
  const marks = sheetMarks(plan);
  const reach: Reach = Object.fromEntries(
    views.map((v) => [
      v.key,
      allOf([viewBox(v), ...marks.filter(belongsTo(plan, v.key)).map(boxOf)]),
    ]),
  );
  const at = places(reach);
  const [left, low, right, high] = allOf(views.map((v) => movedBy(reach[v.key]!, at[v.key]!)));
  const by: SheetPoint = [(SHEET.width - left - right) / 2, (SHEET.height - low - high) / 2];
  const placed = (key: ViewKey): SheetPoint => [at[key]![0] + by[0], at[key]![1] + by[1]];
  return {
    plan: {
      ...plan,
      views: views.map((v) => ({ ...v, at: placed(v.key) })),
      sizes: plan.sizes.map((s) => ({
        ...s,
        ways: s.ways.map((w) => {
          const [x, y] = placed(w.view);
          return { ...w, at: [w.at[0] + x, w.at[1] + y] };
        }),
      })),
    },
    fits: right - left <= SHEET.width - 2 * BORDER && high - low <= SHEET.height - 2 * BORDER,
  };
}

/** The drawing at the largest scale that fits; at the smallest there is when none does. */
function largest(make: (scale: SheetPoint) => { plan: DrawingPlan; fits: boolean }): DrawingPlan {
  const [first, ...others] = SCALES as [SheetPoint, ...SheetPoint[]];
  let made = make(first);
  for (const scale of others) {
    if (made.fits) break;
    made = make(scale);
  }
  return made.plan;
}

/**
 * Where the text of a length can go: in its middle, or beside either end when it is too short for
 * it. `later`: where the thin lines of longer ones will come down past it.
 */
function textsAlong(from: number, to: number, text: string, later: number[] = []): number[] {
  const w = textWidth(text);
  if (Math.abs(to - from) >= w + 2) return [(from + to) / 2];
  const beside = (2 * SHEET_ARROW + w / 2) * (from <= to ? 1 : -1);
  const passed = later.some((l) => Math.abs(l - to - beside) < w / 2 + CLEAR);
  return passed ? [from - beside] : [from - beside, to + beside];
}

const rows = (from: number, count = 8) => Array.from({ length: count }, (_, i) => from + i);

// ----- A round part, drawn

/** Whether a round face's edge is seen when the part is looked at from its right end. */
function seenFromRight({ bands, long }: RoundPart, a: Across): boolean {
  const beyond = bands.filter((b) => b.outside === a.outside && b.to.at > a.to + SAME);
  if (a.outside) return beyond.every((b) => Math.max(b.from.r, b.to.r) < a.r + SAME);
  const open = bands.some((b) => !b.outside && near(b.to.at, long));
  return open && beyond.every((b) => Math.min(b.from.r, b.to.r) > a.r - SAME);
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

function roundViews({ right, up, start, long, widest }: RoundPart, k: number, hollow: boolean) {
  const toViewer = cross(right, up);
  const along = (at: number) => plus(start, times(right, at));
  const at: SheetPoint = [0, 0];
  const size: SheetPoint = [long * k, 2 * widest * k];
  const axis = axisOf(right);
  const side: DrawingView = {
    key: 'side',
    make: {
      how: 'named',
      name: axis === 'Z' ? '*Right' : '*Front',
      turned: axis === 'Y' ? -90 : 0,
    },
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
  const cut: DrawingView = {
    ...side,
    key: 'cut',
    make: {
      how: 'cut',
      of: 'side',
      from: along(-widest / 2),
      to: along(long + widest / 2),
      letter: 'A',
    },
    // Looked at from below: what faced the viewer is up.
    up: toViewer,
  };
  return hollow ? [side, end, cut] : [side, end];
}

function roundDrawing(part: RoundPart, shape: PartShape, threads: boolean): DrawingPlan {
  const { right, up, start, long, widest } = part;
  const toViewer = cross(right, up);
  const { outline, given, gaps, proven } = saidOf(part, shape.volumeMm3, threads);
  const hollow = outline.bands.some((b) => !b.outside);
  /** The view that shows the diameters, and the way its outline lies from the middle line there. */
  const [drawnOn, away]: [ViewKey, Place3] = hollow ? ['cut', toViewer] : ['side', up];

  const placeOf = ({ at, r }: ProfileSpot, way: Place3): Place3 =>
    plus(plus(start, times(right, at)), times(way, r));
  const ring = ({ at, r }: ProfileSpot): DrawingPick => ({
    ring: placeOf({ at, r: 0 }, up),
    radius: r,
  });
  const line = (s: ProfileSpot, way: Place3): DrawingPick => ({ line: placeOf(s, way) });

  return largest((scale) => {
    const k = scale[0] / scale[1];
    const [reach, half] = [(long * k) / 2, widest * k];
    const x = (at: number) => (at - long / 2) * k;
    const rooms = roomsFor(scale, roundViews(part, k, hollow));
    const [side, drawn] = [rooms.side!, rooms[drawnOn]!];

    // The diameters: the smallest nearest the part, on the side their face is. The widest is put in
    // first, for its thin lines pass all the others.
    for (const sign of [-1, 1] as const) {
      const mine = given.diameters.filter((a) => isLeft(a, long) === sign < 0);
      for (const [i, a] of [...mine.entries()].reverse()) {
        const size = {
          key: `diameter ${sign < 0 ? 'left' : 'right'} ${i + 1}`,
          value: a.r * 2,
          what: 'diameter' as const,
          count: a.count,
        };
        const w = textWidth(textOf(size));
        const own = a.r * k;
        // The round edge of its own face that is nearest to where the size stands.
        const edge = outline.rings
          .filter((r) => near(r.r, a.r) && r.at > a.from - SAME && r.at < a.to + SAME)
          .sort((p, q) => sign * (q.at - p.at))[0];
        const middle = { at: (a.from + a.to) / 2, r: a.r };
        const slanted = own * Math.SQRT1_2 + 4;
        // With no room between its arrows the text stands above or below them, or beyond the part.
        const [beside, beyond] = [own + 2 * SHEET_ARROW + w / 2, half + 3 + w / 2];
        const heights = 2 * own >= w + 2 ? [0] : [beside, -beside, beyond, -beyond];
        const column = sign * (reach + FIRST_SIZE + i * NEXT_SIZE);
        drawn.put(
          heights.map((y): SheetPoint => [column, y]),
          (at) => {
            const ways: (DrawingWay | false)[] = [
              !!edge && { view: drawnOn, as: 'up', on: [ring(edge)], at },
              a.to - a.from > SAME && {
                view: drawnOn,
                as: 'up',
                on: [line(middle, away), line(middle, times(away, -1))],
                at,
              },
              // Where the cut won't take it: on the side view, past the letters of the cut.
              !!edge &&
                hollow &&
                a.outside && {
                  view: 'side',
                  as: 'up',
                  on: [ring(edge)],
                  at: [column + sign * (FIRST_SIZE + NEXT_SIZE), at[1]],
                },
              // Or on its circle, as seen from the end.
              !!edge &&
                seenFromRight(part, a) && {
                  view: 'end',
                  as: 'circle',
                  on: [ring(edge)],
                  at: [slanted + w / 2, -slanted - i * 6],
                },
            ];
            return { ...size, ways: ways.filter((way) => way !== false) };
          },
        );
      }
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
        };
        const from = ringsAt(part, outline, a.from)[0] ?? ringsAt(part, outline, a.from, true)[0]!;
        const to = ringsAt(part, outline, a.to, inside)[0]!;
        // From its side a round edge is a line across the part. A place on its near half: 3, 4 and 5.
        const across = (s: ProfileSpot): DrawingPick => ({
          line: plus(placeOf({ at: s.at, r: -0.6 * s.r }, up), times(toViewer, 0.8 * s.r)),
        });
        // In a cut it is the end of a wall, and the wall is the line.
        const seen = [from, to].map((s) => {
          const beside = inside ? wallBeside(part, s, true) : null;
          return beside ? line(beside, toViewer) : inside ? null : across(s);
        });
        const byPlace = seen.filter((p) => p !== null);
        const later = all.slice(i + 1).map((l) => x(l.to));
        const texts = textsAlong(x(a.from), x(a.to), textOf(size), later);
        const taken = room.put(
          rows(row).flatMap((n) =>
            texts.map((t): SheetPoint => [
              t,
              (half + FIRST_SIZE + n * NEXT_SIZE) * (inside ? 1 : -1),
            ]),
          ),
          (at) => ({
            ...size,
            ways: [
              { view: room.view.key, as: 'across', on: [ring(from), ring(to)], at },
              ...(byPlace.length === 2
                ? [{ view: room.view.key, as: 'across' as const, on: byPlace, at }]
                : []),
            ],
          }),
        );
        row += Math.floor(taken / texts.length) + 1;
      }
    };
    putAlong(given.lengths, side, false);
    if (rooms.cut) putAlong(given.depths, rooms.cut, true);

    // The notes come last, above the view: beside one of the edges they are about, or over the part.
    for (const [i, edges] of given.notes.entries()) {
      const [{ kind, by, up: high }] = edges;
      const size = {
        key: `edge ${i + 1}`,
        value: by,
        count: edges.length,
        ...(kind === 'round'
          ? { what: 'radius' as const }
          : { what: 'bevel' as const, angle: (Math.atan2(high, by) * 180) / Math.PI }),
      };
      const w = textWidth(textOf(size));
      const places = edges.flatMap((edge) => {
        const tip = x(edge.middle.at);
        const outwards = tip <= 0 ? -1 : 1;
        return rows(0, 10).flatMap((n) =>
          [4, 14].flatMap((off) =>
            [outwards, -outwards].map((way) => ({
              edge,
              at: [tip + way * (off + w / 2), half + 6 + n * 6] as SheetPoint,
            })),
          ),
        );
      });
      drawn.put(places, ({ edge, at }) => {
        const { middle, onWall, corner } = edge;
        const wall = wallBeside(part, onWall, onWall.r < corner.r);
        // A bevel is measured against the wall it leans on.
        const measured = kind === 'round' ? [middle] : wall ? [middle, wall] : null;
        return {
          ...size,
          ways: [
            ...(measured
              ? [{ view: drawnOn, as: size.what, on: measured.map((s) => line(s, away)), at }]
              : []),
            { view: drawnOn, as: 'note', on: [ring(onWall)], at },
          ],
        };
      });
    }

    return onTheSheet(
      scale,
      rooms,
      ({ side: s, end, cut }) => ({
        side: [0, 0],
        end: [s![2] + APART - end![0], 0],
        ...(cut && { cut: [0, s![1] - APART - cut[3]] }),
      }),
      { gaps, proven },
    );
  });
}

// ----- Any other part

/** The views of any other part. The last is SolidWorks' own look at a whole part, from one corner. */
const VIEWS: readonly Pick<DrawingView, 'key' | 'make' | 'right' | 'up'>[] = [
  {
    key: 'front',
    make: { how: 'named', name: '*Front', turned: 0 },
    right: [1, 0, 0],
    up: [0, 1, 0],
  },
  { key: 'top', make: { how: 'beside', of: 'front' }, right: [1, 0, 0], up: [0, 0, -1] },
  { key: 'right', make: { how: 'beside', of: 'front' }, right: [0, 0, -1], up: [0, 1, 0] },
  {
    key: 'whole',
    make: { how: 'named', name: '*Isometric', turned: 0 },
    right: [Math.SQRT1_2, 0, -Math.SQRT1_2],
    up: [-1 / Math.sqrt(6), 2 / Math.sqrt(6), -1 / Math.sqrt(6)],
  },
];

/**
 * The overall sizes, along X, Y and Z: the view each is on, the side of it the size stands at, and
 * the way a round face must run there to be seen as a straight line.
 */
const OVERALL: readonly { view: ViewKey; as: 'across' | 'up'; close: Place3; runs: Place3 }[] = [
  { view: 'front', as: 'across', close: [0, -1, 0.01], runs: [0, 1, 0] },
  { view: 'front', as: 'up', close: [-1, 0, 0.01], runs: [1, 0, 0] },
  { view: 'right', as: 'across', close: [0.01, -1, 0], runs: [0, 1, 0] },
];

function otherDrawing(shape: PartShape, threads: boolean): DrawingPlan {
  const { min, max, corners, flats } = shape;
  const span: Place3 = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const middle = plus(min, times(span, 0.5));

  /**
   * Something to measure from at one end of the part: a corner, a round edge square to the way, or
   * the side of a round face.
   */
  const endAt = (axis: number, far: 1 | -1, { close, runs }: (typeof OVERALL)[number]) => {
    const at = (far > 0 ? max : min)[axis]!;
    const [corner] = corners
      .filter((c) => near(c[axis]!, at))
      .sort((a, b) => dot(b, close) - dot(a, close));
    if (corner) return { corner };
    const [edge] = flats
      .filter((f) => near(Math.abs(f.looks[axis]!), 1))
      .flatMap((f) => f.rings)
      .filter((r) => near(r.middle[axis]!, at))
      .sort((a, b) => b.radius - a.radius);
    if (edge) return { ring: edge.middle, radius: edge.radius };
    const face = shape.rounds.find(
      (f) =>
        f.kind === 'cylinder' &&
        f.outside &&
        near(Math.abs(dot(f.along, runs)), 1) &&
        near(f.on[axis]! + far * f.middle[1], at),
    );
    if (!face) return null;
    const half = times(face.along, face.middle[0] - dot(face.on, face.along));
    const line = plus(face.on, half);
    line[axis] = at;
    return { line };
  };
  const overall = OVERALL.map((o, i) => ({
    ...o,
    along: (['X', 'Y', 'Z'] as const)[i]!,
    value: span[i]!,
    ends: [endAt(i, -1, o), endAt(i, 1, o)].filter((e) => e !== null),
  }));
  const given = overall.filter((o) => o.ends.length === 2);
  const gaps: DrawingGap[] = [
    ...overall
      .filter((o) => !given.includes(o))
      .map(({ along }) => ({ what: 'overall' as const, along })),
    ...holesOf(boresOf(shape.rounds)),
    { what: 'rest' },
    ...(threads ? [{ what: 'threads' as const }] : []),
  ];

  return largest((scale) => {
    const k = scale[0] / scale[1];
    const wide = (way: Place3) => dot(span, way.map(Math.abs) as Place3) * k;
    const rooms = roomsFor(
      scale,
      VIEWS.map((v) => ({ ...v, middle, at: [0, 0], size: [wide(v.right), wide(v.up)] })),
    );
    for (const { view, as, along, value, ends } of given) {
      const room = rooms[view]!;
      const size = { key: `overall ${along}`, value, what: 'length' as const, count: 1 };
      const [w, h] = [room.view.size[0] / 2, room.view.size[1] / 2];
      const own = as === 'across' ? w : h;
      const texts = textsAlong(-own, own, textOf(size));
      room.put(
        rows(0).flatMap((n) => {
          const off = FIRST_SIZE + n * NEXT_SIZE;
          return texts.map((t): SheetPoint => (as === 'across' ? [t, -h - off] : [-w - off, t]));
        }),
        (at) => ({ ...size, ways: [{ view, as, on: ends, at }] }),
      );
    }
    return onTheSheet(
      scale,
      rooms,
      ({ front, top, right, whole }) => {
        const next = Math.max(front![2], top![2]) + APART - Math.min(right![0], whole![0]);
        return {
          front: [0, 0],
          top: [0, front![3] + APART - top![1]],
          right: [next, 0],
          whole: [next, right![3] + APART - whole![1]],
        };
      },
      { gaps, proven: false },
    );
  });
}

/** The drawing of a finished part. `threads`: some are marked on it, which its shape doesn't show. */
export function drawingOf(shape: PartShape, threads = false): DrawingPlan {
  const part = roundPartOf(shape);
  return part ? roundDrawing(part, shape, threads) : otherDrawing(shape, threads);
}

/** Sizes that ended up too close together to read: the designer has to drag them apart. */
export const isCrowded = (plan: DrawingPlan): boolean => crowdedMarks(plan).length > 0;
