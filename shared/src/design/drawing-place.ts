import {
  boxesMeet,
  crowdedMarks,
  grown,
  inTheWay,
  marksOfSize,
  NEXT_SIZE,
  partsOf,
  SHEET_ARROW,
  SHEET_TEXT,
  sheetMarks,
  textBox,
  viewBox,
  wideOf,
  type DrawingPlan,
  type DrawingSheet,
  type DrawingSize,
  type DrawingView,
  type SheetBox,
  type SheetMark,
  type SheetPoint,
  type SizeMark,
  type ViewKey,
} from './drawing';

/**
 * Where things go on a drawing (docs/drawings.md#how-it-is-laid-out): each size to the first free
 * place beside its view, the views clear of each other and of what is printed on the sheet, in the
 * largest scale that fits.
 */

/** Between what belongs to one view and what belongs to the next. */
export const APART = 8;
/** The room a text gets round it, where there is any. */
export const CLEAR = 0.7;

/** The scales of a quick drawing on a plain sheet, the largest first. */
const PLAIN_SCALES: readonly SheetPoint[] = [
  [10, 1],
  [5, 1],
  [2, 1],
  [1, 1],
  [1, 2],
  [1, 5],
  [1, 10],
  [1, 20],
];
/** On a company's sheet the drawing is made as large as it goes: small parts have small edges. */
const FINE_SCALES: readonly SheetPoint[] = [
  [20, 1],
  [15, 1],
  [10, 1],
  [8, 1],
  [7, 1],
  [6, 1],
  [5, 1],
  [4, 1],
  [3, 1],
  [2.5, 1],
  [2, 1],
  [1.5, 1],
  [1, 1],
  [1, 1.5],
  [1, 2],
  [1, 2.5],
  [1, 3],
  [1, 5],
  [1, 10],
  [1, 20],
];
const scalesOf = (sheet: DrawingSheet) => (sheet.form ? FINE_SCALES : PLAIN_SCALES);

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

const allOf = (boxes: readonly SheetBox[]): SheetBox => [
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
const grownBy = ([a, b, c, d]: SheetBox, n: number): SheetBox => [a - n, b - n, c + n, d + n];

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
export class Room {
  readonly sizes: DrawingSize[] = [];
  private taken: SheetMark[];
  /** How many places each of its sizes could stand at, and how it stands at one of them. */
  private readonly choices: { count: number; at: (i: number) => DrawingSize }[] = [];

  constructor(
    private readonly plan: DrawingPlan,
    readonly view: DrawingView,
    /** By the keys of this drawing (`marksOn`). */
    private readonly marks: readonly SizeMark[],
  ) {
    this.taken = sheetMarks(plan).filter(belongsTo(plan, view.key));
  }

  /** With what the designer said of it: its text is longer then, and needs more room. */
  private marked<S extends Omit<DrawingSize, 'ways'>>(size: S): S {
    const mark = this.marks.find((m) => m.key === size.key);
    const { tolerance, critical } = mark ?? {};
    return { ...size, ...(tolerance && { tolerance }), ...(critical && { critical }) };
  }

  /** Millimetres on the sheet, at the height of this sheet's texts. */
  mm(n: number): number {
    return grown(this.plan, n);
  }

  wide(size: Omit<DrawingSize, 'ways'>): number {
    return grown(this.plan, wideOf(this.marked(size)));
  }

  /** How far apart two sizes beside each other stand: further where the text is of two lines. */
  apart(size: Omit<DrawingSize, 'ways'>): number {
    return this.mm(partsOf(this.marked(size)).stack ? NEXT_SIZE + SHEET_TEXT + 1.6 : NEXT_SIZE);
  }

  /** How much a size is in the way of there: nothing, where the place is free. */
  private inWay(size: DrawingSize): number {
    let sum = 0;
    for (const m of marksOfSize(this.plan, size)) {
      if (m.kind === 'text' && boxesMeet(textBox(m), viewBox(this.view))) sum += 4;
      // To run into something is worse than to come close to it.
      for (const t of this.taken) if (inTheWay(m, t, CLEAR)) sum += inTheWay(m, t) ? 2 : 1;
    }
    return sum;
  }

  /**
   * Says which of the places it took: when none is free, the one where it is least in the way.
   * `spare`: places for when something that comes later runs through it.
   */
  put<P>(places: P[], sizeAt: (place: P) => DrawingSize, spare: P[] = []): number {
    const all = [...places, ...spare];
    const at = (i: number) => this.marked(sizeAt(all[i]!));
    const { which } = this.best(places.length, at);
    const size = at(which);
    this.sizes.push(size);
    this.choices.push({ count: all.length, at });
    this.taken.push(...marksOfSize(this.plan, size));
    return which;
  }

  /** The first of these places that is free, or the one where a size is least in the way. */
  private best(count: number, at: (i: number) => DrawingSize): { which: number; least: number } {
    let [which, least] = [0, Infinity];
    for (let i = 0; i < count && least > 0; i += 1) {
      const much = this.inWay(at(i));
      if (much < least) [which, least] = [i, much];
    }
    return { which, least };
  }

  /**
   * Once everything is there: a size that something was drawn through since goes to where it is clear
   * of it, if there is such a place.
   */
  settle(): void {
    for (let turn = 0; turn < 3; turn += 1) {
      let hasMoved = false;
      for (const [i, size] of this.sizes.entries()) {
        const now = this.inWay(size);
        if (now === 0) continue;
        const { count, at } = this.choices[i]!;
        const { which, least } = this.best(count, at);
        if (least >= now) continue;
        const better = at(which);
        this.sizes[i] = better;
        this.taken = [...this.taken.filter((m) => m.of !== size.key), ...marksOfSize(this.plan, better)]; // prettier-ignore
        hasMoved = true;
      }
      if (!hasMoved) return;
    }
  }

  /**
   * The same for a text with a line to one of several spots: to the one it can stand nearest to.
   * `at`: the middle of the text, `to`: where its line ends.
   */
  putNear<P extends { at: SheetPoint; to: SheetPoint }>(
    places: P[],
    sizeAt: (place: P) => DrawingSize,
  ): void {
    if (places.length === 0) return;
    const half = this.wide(sizeAt(places[0]!)) / 2;
    const far = ({ at, to }: P) =>
      Math.hypot(Math.max(0, Math.abs(at[0] - to[0]) - half), at[1] - to[1]);
    const ordered = places.map((place) => ({ place, far: far(place) })).sort((a, b) => a.far - b.far); // prettier-ignore
    this.put(ordered.map((p) => p.place), sizeAt); // prettier-ignore
  }
}

export type Rooms = Partial<Record<ViewKey, Room>>;

/** A room for each of these views, none of them placed yet. */
export function roomsFor(
  sheet: DrawingSheet,
  scale: SheetPoint,
  views: DrawingView[],
  marks: readonly SizeMark[],
): Rooms {
  const plan = { sheet, scale, views, sizes: [], gaps: [], proven: false, notes: [] };
  return Object.fromEntries(views.map((v) => [v.key, new Room(plan, v, marks)]));
}

/**
 * Where the text of a length can go: in its middle, or beside either end when it is too short for
 * it. `later`: where the thin lines of longer ones will come down past it.
 */
export function textsAlong(
  room: Room,
  from: number,
  to: number,
  size: Omit<DrawingSize, 'ways'>,
  later: number[] = [],
): number[] {
  const w = room.wide(size);
  if (Math.abs(to - from) >= w + room.mm(2)) return [(from + to) / 2];
  const beside = (2 * room.mm(SHEET_ARROW) + w / 2) * (from <= to ? 1 : -1);
  const passed = later.some((l) => Math.abs(l - to - beside) < w / 2 + CLEAR);
  return passed ? [from - beside] : [from - beside, to + beside];
}

/**
 * Where else the text of a length can go, when something runs through the middle of it: further along
 * its line, as far as there is room, or beside either end of it.
 */
export function moreAlong(
  room: Room,
  from: number,
  to: number,
  size: Omit<DrawingSize, 'ways'>,
): number[] {
  const w = room.wide(size);
  const free = (Math.abs(to - from) - w) / 2 - room.mm(SHEET_ARROW);
  const beside = (2 * room.mm(SHEET_ARROW) + w / 2) * (from <= to ? 1 : -1);
  return [
    ...(free > 0 ? [0.5, -0.5, 1, -1].map((share) => (from + to) / 2 + share * free) : []),
    from - beside,
    to + beside,
  ];
}

export const rows = (from: number, count = 8): number[] =>
  Array.from({ length: count }, (_, i) => from + i);

// ----- The views on the sheet

export type Reach = Partial<Record<ViewKey, SheetBox>>;

/** How finely the sheet is looked over for a free place. */
const STEP = 4;

/** Where these boxes can stand together, clear of what is taken: the place nearest to the middle of the room. */
function freePlace(
  boxes: readonly SheetBox[],
  { room }: Pick<DrawingSheet, 'room'>,
  taken: readonly SheetBox[],
  wish: SheetPoint,
): SheetPoint | null {
  const all = allOf(boxes);
  const [x0, x1] = [room[0] - all[0], room[2] - all[2]];
  const [y0, y1] = [room[1] - all[1], room[3] - all[3]];
  if (x0 > x1 + 1e-6 || y0 > y1 + 1e-6) return null;
  const between = (a: number, b: number, near: number) => {
    const at = Math.min(b, Math.max(a, near));
    const all = [at];
    for (let d = STEP; at - d >= a || at + d <= b; d += STEP) {
      if (at - d >= a) all.push(at - d);
      if (at + d <= b) all.push(at + d);
    }
    return all;
  };
  const middle: SheetPoint = [(all[0] + all[2]) / 2, (all[1] + all[3]) / 2];
  const [xs, ys] = [between(x0, x1, wish[0] - middle[0]), between(y0, y1, wish[1] - middle[1])];
  let best: { at: SheetPoint; off: number } | null = null;
  for (const x of xs) {
    for (const y of ys) {
      const off = Math.hypot(x + middle[0] - wish[0], y + middle[1] - wish[1]);
      if (best && off >= best.off) continue;
      if (boxes.some((b) => taken.some((t) => boxesMeet(movedBy(b, [x, y]), t)))) continue;
      best = { at: [x, y], off };
    }
  }
  return best && best.at;
}

export interface Arranged {
  plan: DrawingPlan;
  fits: boolean;
}

/**
 * Puts the views on the sheet, each clear of the others with all that belongs to it. `places` says
 * where each stands to the first, from how far each reaches round its own middle.
 */
export function onTheSheet(
  sheet: DrawingSheet,
  scale: SheetPoint,
  rooms: Rooms,
  places: (reach: Reach, apart: number) => Partial<Record<ViewKey, SheetPoint>>,
  rest: Pick<DrawingPlan, 'gaps' | 'proven'>,
): Arranged {
  const all = Object.values(rooms);
  for (const room of all) room.settle();
  const views = all.map((r) => r.view);
  const plan: DrawingPlan = {
    sheet,
    scale,
    views,
    sizes: all.flatMap((r) => r.sizes),
    notes: [],
    ...rest,
  };
  const marks = sheetMarks(plan);
  const reach: Reach = Object.fromEntries(
    views.map((v) => [
      v.key,
      allOf([viewBox(v), ...marks.filter(belongsTo(plan, v.key)).map(boxOf)]),
    ]),
  );
  const at = places(reach, grown(plan, APART));
  const boxes = views.map((v) => movedBy(reach[v.key]!, at[v.key]!));
  const { room } = sheet;
  const middle: SheetPoint = [(room[0] + room[2]) / 2, (room[1] + room[3]) / 2];
  const free = freePlace(boxes, sheet, sheet.taken, middle);
  const whole = allOf(boxes);
  const by: SheetPoint = free ?? [
    middle[0] - (whole[0] + whole[2]) / 2,
    middle[1] - (whole[1] + whole[3]) / 2,
  ];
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
    fits: free !== null,
  };
}

/**
 * The drawing at the largest scale that fits. A part with more sizes than the sheet has room for fits
 * at none: smaller views don't make its texts smaller. Then it is the one with least to put right.
 */
export function largest(sheet: DrawingSheet, make: (scale: SheetPoint) => Arranged): DrawingPlan {
  const tried: DrawingPlan[] = [];
  for (const scale of scalesOf(sheet)) {
    const { plan, fits } = make(scale);
    if (fits) return plan;
    tried.push(plan);
  }
  const trouble = tried.map((plan) => crowdedMarks(plan).length);
  return tried[trouble.indexOf(Math.min(...trouble))]!;
}

/** The smallest a picture of the whole part is worth its place, in millimetres on the sheet. */
const LEAST_PICTURE = 30;
/** Enough: larger than this it draws the eye from the drawing itself. */
const MOST_PICTURE = 190;

/**
 * Adds the whole part, seen from one corner, in the largest free place there is: at the lower right
 * by choice, where designers put it. Left out where there is no room worth it.
 */
export function withPicture(
  plan: DrawingPlan,
  picture: Omit<DrawingView, 'at' | 'size' | 'scale'>,
  /** How wide and how high the part is, seen from there. */
  size: SheetPoint,
): DrawingPlan {
  const { sheet } = plan;
  const marks = sheetMarks(plan);
  const taken = [
    ...sheet.taken,
    ...plan.views.map((v) =>
      grownBy(
        allOf([viewBox(v), ...marks.filter(belongsTo(plan, v.key)).map(boxOf)]),
        grown(plan, APART) / 2,
      ),
    ),
    ...marks.filter((m) => m.of.startsWith('note')).map(boxOf),
  ];
  for (const scale of scalesOf(sheet)) {
    const k = scale[0] / scale[1];
    const own: SheetPoint = [size[0] * k, size[1] * k];
    if (Math.max(...own) > MOST_PICTURE) continue;
    if (Math.max(...own) < LEAST_PICTURE) break;
    const box: SheetBox = [-own[0] / 2, -own[1] / 2, own[0] / 2, own[1] / 2];
    const at = freePlace([grownBy(box, 3)], sheet, taken, [sheet.room[2], sheet.room[1]]);
    if (at) return { ...plan, views: [...plan.views, { ...picture, at, size: own, scale }] };
  }
  return plan;
}
