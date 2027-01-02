import { z } from 'zod';
import type { SeenView, ViewLines } from './shape';
import { cross, dot, near, type Place3 } from './vectors';

/**
 * A part's 2D drawing as data (docs/drawings.md): the sheet, the views, the sizes and where
 * each goes. COAL works all of it out (`drawing-rules.ts`), the page draws it as a picture, and the
 * add-in makes it in SolidWorks. Places on the sheet are millimetres from its lower left corner, as
 * SolidWorks counts; places in the part are in the part's own frame.
 */
const OnSheet = z.tuple([z.number(), z.number()]);
const InPart = z.tuple([z.number(), z.number(), z.number()]);
/** A box in the part, from its lowest corner to its highest. */
const PartBox = z.tuple([InPart, InPart]);
type PartBox = z.infer<typeof PartBox>;
/** A rectangle on the sheet: from its lower left to its upper right. */
export const SheetBox = z.tuple([z.number(), z.number(), z.number(), z.number()]);
export type SheetBox = z.infer<typeof SheetBox>;

/**
 * Of a round part: from the side, its ends, a cut through the middle, and from above. Of any other:
 * the view that shows most, and what folds out of it to each side. Of either: the whole part, from
 * one corner.
 */
export const VIEW_KEYS = [
  'side',
  'end',
  'start',
  'cut',
  'over',
  'main',
  'right',
  'left',
  'above',
  'below',
  'whole',
] as const;
export type ViewKey = (typeof VIEW_KEYS)[number];

export const NAMED_VIEWS = [
  '*Front',
  '*Back',
  '*Right',
  '*Left',
  '*Top',
  '*Bottom',
  '*Isometric',
] as const;

export const DrawingView = z.object({
  key: z.enum(VIEW_KEYS),
  /** How SolidWorks makes it: from a view of the part it has a name for, beside another, or by a cut. */
  make: z.discriminatedUnion('how', [
    z.object({
      how: z.literal('named'),
      name: z.enum(NAMED_VIEWS),
      /** Turned on the sheet, in degrees, the way a clock's hands don't go. */
      turned: z.number(),
    }),
    z.object({ how: z.literal('beside'), of: z.enum(VIEW_KEYS) }),
    z.object({
      how: z.literal('cut'),
      of: z.enum(VIEW_KEYS),
      /** The line of the cut, in the part, from one end to the other. */
      from: InPart,
      to: InPart,
      letter: z.string().length(1),
    }),
  ]),
  /** Which way of the part is to the right in it, and which is up. */
  right: InPart,
  up: InPart,
  /** The place in the part that is the middle of the view, and where on the sheet that is. */
  middle: InPart,
  at: OnSheet,
  /** How wide and how high the part is in it, on the sheet. */
  size: OnSheet,
  /** Its own scale, where that is not the sheet's. */
  scale: OnSheet.optional(),
  /** Shaded, as a picture of the part. */
  shaded: z.boolean().optional(),
});
export type DrawingView = z.infer<typeof DrawingView>;

/** What a size is put on, told by where it is in the part. */
export const DrawingPick = z.union([
  /** A round edge: its middle and radius. */
  z.object({ ring: InPart, radius: z.number() }),
  /** The end of a straight edge. */
  z.object({ corner: InPart }),
  /**
   * An arc, by its middle, its radius and a place on it, and what of it is measured to: its middle,
   * or its side that is nearest to what the size goes to, or furthest from it.
   */
  z.object({
    arc: InPart,
    radius: z.number(),
    by: InPart,
    to: z.enum(['middle', 'near', 'far']),
  }),
  /** The line the view shows there: the edge of a cut, or the side of a round face. */
  z.object({ line: InPart }),
]);
export type DrawingPick = z.infer<typeof DrawingPick>;

export const DrawingWay = z.object({
  view: z.enum(VIEW_KEYS),
  /**
   * `across` and `up`: a distance along the sheet. `circle`: a diameter on a circle seen face on.
   * `radius` and `bevel`: with a line to the edge. `note`: the text alone, on an edge.
   */
  as: z.enum(['across', 'up', 'circle', 'radius', 'bevel', 'note']),
  on: z.array(DrawingPick).min(1).max(2),
  /** The middle of its text, on the size's own line. */
  at: OnSheet,
});
export type DrawingWay = z.infer<typeof DrawingWay>;

/** How far a size may be off, as the designer says: above and below. ±0.20 is 0.2 and -0.2. */
export const Tolerance = z.object({ upper: z.number(), lower: z.number() });
export type Tolerance = z.infer<typeof Tolerance>;

export const DrawingSize = z.object({
  key: z.string(),
  /** What it must read, in millimetres. Of `words`, how wide the thread is. */
  value: z.number(),
  what: z.enum(['length', 'diameter', 'radius', 'bevel', 'square', 'hex', 'words']),
  /**
   * Where in the part it is: the box of what it is about, one for each where it is for several. The number in a
   * key only counts, in the order the faces of the part come in, and every program writes those in its own.
   */
  at: z.array(PartBox),
  /** Another size of the drawing is of the same kind and reads the same: only their places tell them apart. */
  hasTwin: z.literal(true).optional(),
  /** Of a bevel: how steep it is, in degrees. */
  angle: z.number().optional(),
  /** Of `words`, all there is to say: the name of a thread. */
  words: z.string().max(160).optional(),
  /** What comes after the number: how deep a hole goes. */
  after: z.string().max(200).optional(),
  /** How many places on the part it is for. */
  count: z.number().int(),
  tolerance: Tolerance.optional(),
  /** For QC to inspect. */
  critical: z.boolean().optional(),
  /** The first way is where it belongs. The others are for when SolidWorks refuses that. */
  ways: z.array(DrawingWay).min(1),
});
export type DrawingSize = z.infer<typeof DrawingSize>;

/**
 * What the designer said of a size: how far it may be off, and whether QC inspects it. It is told by
 * what the size is and by where it is, so that it is never put on another one: not when the part changes, and
 * not when another program writes its faces in another order. One from before that was kept has no place.
 * `among`: how many sizes the drawing had then (`withMark`).
 */
export const SizeMark = DrawingSize.pick({
  key: true,
  what: true,
  value: true,
  words: true,
  at: true,
  hasTwin: true,
  tolerance: true,
  critical: true,
})
  .partial({ at: true })
  .extend({ among: z.number().int().optional() });
export type SizeMark = z.infer<typeof SizeMark>;
type Placed = Pick<DrawingSize, 'key' | 'what' | 'value' | 'at' | 'hasTwin'>;

/** How far a place may be off and still be the same: programs differ by less, and a designer moves things by more. */
export const HAIR = 0.02;
/**
 * In how many directions of the part something is as large as its size says: what is round or square in two. A small
 * edge in none, for its size says how far it goes over a corner.
 */
const MEASURED: Record<DrawingSize['what'], number> = { length: 1, diameter: 2, square: 2, hex: 2, words: 2, radius: 0, bevel: 0 }; // prettier-ignore
const ways = [0, 1, 2] as const;
/** Whether something is as large in a direction as its size says: across a hole, or along a length. */
const isMeasured = ([min, max]: PartBox, value: number, k: 0 | 1 | 2): boolean =>
  Math.abs(max[k] - min[k] - value) < HAIR;

/**
 * Whether what a size is about is at the place of another. In the directions that are measured it is there exactly. In
 * the others it can have grown, as a hole does in a thicker plate: there the middle of each lies within the other.
 */
function isThere(a: PartBox, b: PartBox, { what, value }: Placed): boolean {
  const isOver = (k: 0 | 1 | 2) => {
    const [[p, q], [r, s]] = [[a[0][k], a[1][k]], [b[0][k], b[1][k]]] as const; // prettier-ignore
    return Math.abs(p + q - r - s) / 2 < Math.min(q - p, s - r) / 2 + HAIR;
  };
  const isExact = (k: 0 | 1 | 2) =>
    isMeasured(a, value, k) && isMeasured(b, value, k) && Math.abs(a[0][k] - b[0][k]) < HAIR;
  return ways.every(isOver) && ways.filter(isExact).length >= MEASURED[what];
}
const isAtPlaceOf = (m: SizeMark, s: Placed): boolean =>
  !!m.at?.some((a) => s.at.some((b) => isThere(a, b, s)));

/** Whether two sizes are of one kind, read the same and go the same way. One that is kept with no place is like none. */
export function isLike(a: SizeMark, b: SizeMark): boolean {
  const [box, other] = [a.at?.[0], b.at?.[0]];
  if (!box || !other || a.key.split(' ')[0] !== b.key.split(' ')[0]) return false;
  const both = ways.filter((k) => isMeasured(box, a.value, k) && isMeasured(other, b.value, k));
  return a.what === b.what && Math.abs(a.value - b.value) < 5e-4 && both.length >= MEASURED[a.what];
}

/**
 * Whether a mark is of this size. It is the one at its place. Where nothing is there any more it is still the same one
 * if no other was like it then, and none is now: it moved with the part. One that is kept with no place goes by its key.
 */
export function isMarkOf(m: SizeMark, s: Placed): boolean {
  if (m.at) return isLike(m, s) && (isAtPlaceOf(m, s) || (!m.hasTwin && !s.hasTwin));
  // Of a thread there was nothing in the value then.
  const readsSame = m.what === 'words' || Math.abs(m.value - s.value) < 5e-4;
  return m.key === s.key && m.what === s.what && readsSame;
}

/** The mark of each size, by the size's key. One that is at its very place comes before one that moved there. */
export function marksOn(
  sizes: readonly DrawingSize[],
  marks: readonly SizeMark[],
): Map<string, SizeMark> {
  return new Map(
    sizes.flatMap((s) => {
      const mine = marks.filter((m) => isMarkOf(m, s));
      const own = mine.find((m) => isAtPlaceOf(m, s)) ?? mine[0];
      return own ? [[s.key, own] as const] : [];
    }),
  );
}

/** The sizes of a drawing, each with whether another one is like it. */
export const withTwins = (sizes: readonly DrawingSize[]): DrawingSize[] =>
  sizes.map((s) => (sizes.some((o) => o !== s && isLike(o, s)) ? { ...s, hasTwin: true } : s));

/** What a drawing shows and gives no size: for the designer to add. */
export const DrawingGap = z.discriminatedUnion('what', [
  z.object({ what: z.literal('hole'), diameter: z.number(), count: z.number().int() }),
  /** The part is no closed solid: a face of it is missing, or it is a surface alone. */
  z.object({ what: z.literal('open') }),
  /** Threads the shape doesn't show, and nothing is known of. */
  z.object({ what: z.literal('threads') }),
  /** One that COAL built the part with, and that SolidWorks has neither cut nor marked. */
  z.object({ what: z.literal('thread'), name: z.string().max(120) }),
  /** A cut thread that ends somewhere on its shaft or in its hole: how far it goes. */
  z.object({ what: z.literal('threadEnd'), name: z.string().max(120) }),
  /**
   * A thread that no name tells the form of: how its sides lean, how wide its ridge is, and how round the foot
   * of it. `noCore`: and how wide it is over the bottom of its groove, which its name doesn't say either.
   */
  z.object({
    what: z.literal('threadForm'),
    name: z.string().max(120),
    noCore: z.literal(true).optional(),
  }),
  /** How large the part is one way, where one of its ends has no straight edge or flat face to measure from. */
  z.object({ what: z.literal('overall'), along: z.enum(['X', 'Y', 'Z']), size: z.number() }),
  /** Steps of the part that there was no room for. */
  z.object({ what: z.literal('steps'), count: z.number().int() }),
  /** A round face that runs into another without an edge, or a round end. */
  z.object({ what: z.literal('blend'), count: z.number().int() }),
  /** Whatever else is cut into a round part. */
  z.object({ what: z.literal('cuts') }),
  /** A hole at an angle, by how wide its bore is; `isBody`: or something round that stands at one. */
  z.object({
    what: z.literal('angled'),
    diameter: z.number(),
    count: z.number().int(),
    isBody: z.literal(true).optional(),
  }),
  /** Flat faces that stand at a slant. */
  z.object({ what: z.literal('slanted'), count: z.number().int() }),
  /** Straight and square faces that no view shows where they are. */
  z.object({ what: z.literal('walls'), count: z.number().int() }),
  /** Round faces that are no hole, slot or corner. */
  z.object({ what: z.literal('rounds'), count: z.number().int() }),
  /** Free forms. */
  z.object({ what: z.literal('free'), count: z.number().int() }),
]);
export type DrawingGap = z.infer<typeof DrawingGap>;

/** Something to write in the title block: into a property its text follows, over a note, or as a new note. */
export const SheetFill = z.object({
  text: z.string().max(200),
  into: z.union([
    z.object({ property: z.string().max(120), of: z.enum(['part', 'drawing']) }),
    z.object({ note: z.string().max(120) }),
    z.object({ at: OnSheet, high: z.number() }),
  ]),
});
export type SheetFill = z.infer<typeof SheetFill>;

export const DrawingSheet = z.object({
  width: z.number(),
  height: z.number(),
  /** The company's own sheet it is drawn on, by the name of its file. None: a plain one. */
  form: z.string().max(120).optional(),
  /** How high the text of a size is on it. */
  text: z.number(),
  /** Where there is room for the drawing, and what in it is printed on the sheet already. */
  room: SheetBox,
  taken: z.array(SheetBox),
  fill: z.array(SheetFill),
  /** Where the drawing's scale is written, and what stands before it. It is known last. */
  scale: SheetFill.optional(),
});
export type DrawingSheet = z.infer<typeof DrawingSheet>;

export const DrawingPlan = z.object({
  sheet: DrawingSheet,
  /** 2 to 1 is twice as large as the part. */
  scale: OnSheet,
  /** The first is the one the others hang on. */
  views: z.array(DrawingView).min(1),
  sizes: z.array(DrawingSize),
  gaps: z.array(DrawingGap),
  /** Every number of every face of the part is on it. */
  proven: z.boolean(),
  /** What stands beside the drawing itself, such as what the critical marks mean. */
  notes: z.array(z.object({ text: z.string().max(200), at: OnSheet })),
});
export type DrawingPlan = z.infer<typeof DrawingPlan>;

/** The lines of a view, the way it lies on the sheet: a side is looked at once, however it is turned. */
export function linesIn({ right, up, make }: DrawingView, seen: readonly SeenView[]): ViewLines {
  const to = cross(right, up);
  const own = seen.find((s) => !!s.cut === (make.how === 'cut') && dot(cross(s.right, s.up), to) > 1 - 1e-6); // prettier-ignore
  if (!own) return { lines: [], hatched: [] };
  const turned = ([a, b]: SheetPoint): SheetPoint => [
    a * dot(own.right, right) + b * dot(own.up, right),
    a * dot(own.right, up) + b * dot(own.up, up),
  ];
  return {
    lines: own.lines.map((line) => line.map(turned)),
    hatched: own.hatched.map((face) => face.map((loop) => loop.map(turned))),
  };
}

/** How sizes look on a plain sheet, in millimetres: SolidWorks' own settings. */
export const SHEET_TEXT = 3.5;
export const SHEET_ARROW = 3.5;
/** How far the first size stands from the part, and each next one from the one before. */
export const FIRST_SIZE = 10;
export const NEXT_SIZE = 8;
/** How far a size's thin lines go past it, and the gap between them and the part. */
const PAST = 1.5;
const OFF = 1;

type OnThis = { sheet: Pick<DrawingSheet, 'text'> };
/** Everything about a size grows with the height of its text. */
export const grown = ({ sheet }: OnThis, mm: number): number => (mm * sheet.text) / SHEET_TEXT;

const WIDE: Record<string, number> = {
  '.': 1.3,
  ' ': 1.3,
  Ø: 3.3,
  '●': 3.3,
  M: 3.3,
  W: 3.6,
  I: 1.2,
};
/** How wide a text is at 3.5 mm. Measured on a drawing made with SolidWorks' own font for sizes. */
export const textWidth = (text: string): number =>
  [...text].reduce((sum, c) => sum + (WIDE[c] ?? 2.6), 0);

type Said = Pick<
  DrawingSize,
  'what' | 'value' | 'count' | 'angle' | 'words' | 'after' | 'tolerance' | 'critical'
>;
const degrees = (n: number) => String(Math.round(n * 100) / 100);
const signed = (n: number) =>
  Math.abs(n) < 5e-4 ? '0.00' : `${n > 0 ? '+' : '-'}${Math.abs(n).toFixed(2)}`;
const isEven = ({ upper, lower }: Tolerance) => Math.abs(upper + lower) < 5e-4 && upper > 0;

const SYMBOLS = { diameter: 'Ø', radius: 'R', square: '□', hex: 'HEX ' } as const;

/**
 * What a size says on the sheet: its text, a tolerance in two lines where it is not the same both
 * ways, and what comes after it.
 */
export function partsOf(s: Said): { text: string; stack?: [string, string]; tail?: string } {
  const own =
    s.what === 'words'
      ? (s.words ?? 'THREAD')
      : [
          s.what in SYMBOLS ? SYMBOLS[s.what as keyof typeof SYMBOLS] : '',
          s.value.toFixed(2),
          s.what === 'bevel' ? ` X ${degrees(s.angle ?? 45)}°` : '',
        ].join('');
  const text = `${s.critical ? '● ' : ''}${s.count > 1 ? `${s.count}x ` : ''}${own}`;
  const tail = s.after ?? '';
  if (!s.tolerance) return { text: text + tail };
  if (isEven(s.tolerance)) return { text: `${text} ±${s.tolerance.upper.toFixed(2)}${tail}` };
  return {
    text,
    stack: [signed(s.tolerance.upper), signed(s.tolerance.lower)],
    ...(tail && { tail }),
  };
}

/** The same in one line, for a list or a message. */
export function textOf(s: Said): string {
  const { text, stack, tail } = partsOf(s);
  return [text, stack && ` ${stack.join('/')}`, tail].filter(Boolean).join('');
}

/** How wide it is on the sheet, at 3.5 mm: the two lines of a tolerance stand over each other. */
export function wideOf(s: Said): number {
  const { text, stack, tail } = partsOf(s);
  const beside = stack ? 1.3 + Math.max(...stack.map(textWidth)) : 0;
  return textWidth(text) + beside + textWidth(tail ?? '');
}

export type SheetPoint = [number, number];

/** Something drawn on the sheet besides the views' own lines. */
export type SheetMark =
  | { kind: 'line'; from: SheetPoint; to: SheetPoint; thick?: boolean; of: string }
  | { kind: 'middle'; from: SheetPoint; to: SheetPoint; of: string }
  | { kind: 'arrow'; tip: SheetPoint; way: SheetPoint; long: number; of: string }
  /** `at` is the middle of the text's foot. `turned`: it reads upwards. */
  | {
      kind: 'text';
      at: SheetPoint;
      text: string;
      stack?: [string, string];
      tail?: string;
      turned: boolean;
      high: number;
      of: string;
    };
type TextMark = Extract<SheetMark, { kind: 'text' }>;

type Scaled = Pick<DrawingPlan, 'scale'>;
/** How large the part is in a view. */
export const scaleIn = (plan: Scaled, view: Pick<DrawingView, 'scale'>): number => {
  const [n, of] = view.scale ?? plan.scale;
  return n / of;
};

/** Where a place in the part is on the sheet, in this view. */
export function onSheet(plan: Scaled, view: DrawingView, p: Place3): SheetPoint {
  const k = scaleIn(plan, view);
  const from: Place3 = [p[0] - view.middle[0], p[1] - view.middle[1], p[2] - view.middle[2]];
  return [view.at[0] + dot(from, view.right) * k, view.at[1] + dot(from, view.up) * k];
}

/** The place a pick is about, before it is known what is measured to it. */
const spotOf = (plan: Scaled, view: DrawingView, pick: DrawingPick): SheetPoint =>
  onSheet(
    plan,
    view,
    'ring' in pick
      ? pick.ring
      : 'corner' in pick
        ? pick.corner
        : 'arc' in pick
          ? pick.arc
          : pick.line,
  );

/**
 * Which way from the middle of an arc the side of it lies that a size goes to: towards the middle of
 * what is at its other end, or away from there. Where the two are level, as on half a ball, it is the
 * side the arc itself is on. All of them are places along one direction.
 */
export function sideOfArc(
  to: 'near' | 'far',
  { middle, by, other }: { middle: number; by: number; other: number },
): number {
  if (Math.abs(other - middle) < 1e-6) return Math.sign(by - middle) || 1;
  return Math.sign(other - middle) * (to === 'near' ? 1 : -1);
}

/** Where the two thin lines of a distance start. `along`: 0 across the sheet, 1 up it. */
function feetOf(
  plan: DrawingPlan,
  view: DrawingView,
  way: DrawingWay,
  along: 0 | 1,
): [SheetPoint, SheetPoint] {
  const k = scaleIn(plan, view);
  const other = along === 0 ? 1 : 0;
  const [a, b] = way.on;
  const p = spotOf(plan, view, a!);
  if (!b) {
    // One round edge, seen from its side: its two ends are its diameter.
    const r = 'ring' in a! ? a.radius * k : 0;
    const feet: [SheetPoint, SheetPoint] = [[...p], [...p]];
    feet[0][along] -= r;
    feet[1][along] += r;
    return feet;
  }
  const spots = [p, spotOf(plan, view, b)] as const;
  const foot = (i: 0 | 1): SheetPoint => {
    const pick = way.on[i]!;
    const at: SheetPoint = [...spots[i]];
    if ('arc' in pick && pick.to !== 'middle') {
      const by = onSheet(plan, view, pick.by)[along];
      const other = spots[i === 0 ? 1 : 0][along];
      at[along] += sideOfArc(pick.to, { middle: at[along], by, other }) * pick.radius * k;
    }
    // A round edge seen from its side is a line: the end of it that is nearer to the size.
    if ('ring' in pick) at[other] += Math.sign(way.at[other] - at[other]) * pick.radius * k;
    return at;
  };
  return [foot(0), foot(1)];
}

/**
 * The sizes whose two ends don't stand as far apart on the sheet as they say. There may be none: the
 * number would be right and the picture wrong, and it is the picture that shows what is meant.
 */
export function misdrawnSizes(plan: DrawingPlan): DrawingSize[] {
  return plan.sizes.filter((size) => {
    const [way] = size.ways;
    if (way?.as !== 'across' && way?.as !== 'up') return false;
    const along = way.as === 'across' ? 0 : 1;
    const view = plan.views.find((v) => v.key === way.view)!;
    const [a, b] = feetOf(plan, view, way, along);
    return !near(Math.abs(a[along] - b[along]) / scaleIn(plan, view), size.value);
  });
}

/** A size's text, in the middle of its foot. */
const textMark = (plan: OnThis, size: DrawingSize, at: SheetPoint, turned: boolean): TextMark => ({
  kind: 'text',
  at,
  ...partsOf(size),
  turned,
  high: plan.sheet.text,
  of: size.key,
});

function distance(plan: DrawingPlan, size: DrawingSize, way: DrawingWay): SheetMark[] {
  const view = plan.views.find((v) => v.key === way.view)!;
  const of = size.key;
  const along = way.as === 'across' ? 0 : 1;
  const other = along === 0 ? 1 : 0;
  const arrow = grown(plan, SHEET_ARROW);
  const feet = feetOf(plan, view, way, along).sort((p, q) => p[along] - q[along]);
  const level = way.at[other];
  const [low, high] = [feet[0][along], feet[1][along]];
  const spot = (u: number, v: number): SheetPoint => (along === 0 ? [u, v] : [v, u]);
  const half = grown(plan, wideOf(size)) / 2;
  const at = way.at[along];
  const inside = at - half > low && at + half < high;
  // With no room for both, the arrows go outside and point in.
  const pointsOut = inside && high - low >= 2 * half + 2 * arrow;
  const ends = [
    Math.min(low - (pointsOut ? 0 : arrow * 2), at - half),
    Math.max(high + (pointsOut ? 0 : arrow * 2), at + half),
  ] as const;
  const [past, off] = [grown(plan, PAST), grown(plan, OFF)];
  return [
    ...feet.flatMap((f): SheetMark[] => {
      // A size that stands on the part itself, across the very edges it is about.
      if (Math.abs(level - f[other]) < 1e-6) return [];
      const away = Math.sign(level - f[other]);
      return [
        {
          kind: 'line',
          from: spot(f[along], f[other] + away * off),
          to: spot(f[along], level + away * past),
          of,
        },
      ];
    }),
    { kind: 'line', from: spot(ends[0], level), to: spot(ends[1], level), of },
    { kind: 'arrow', tip: spot(low, level), way: spot(pointsOut ? -1 : 1, 0), long: arrow, of },
    { kind: 'arrow', tip: spot(high, level), way: spot(pointsOut ? 1 : -1, 0), long: arrow, of },
    textMark(plan, size, spot(at, level), along === 1),
  ];
}

/** The place on an edge that a line from this text ends on. */
function tipOf(plan: Scaled, view: DrawingView, pick: DrawingPick, from: SheetPoint): SheetPoint {
  if ('arc' in pick) return onSheet(plan, view, pick.by);
  const p = spotOf(plan, view, pick);
  if (!('ring' in pick)) return p;
  // Seen face on: the side of the circle that looks at the text. The same holds near enough from its side.
  const far = Math.hypot(from[0] - p[0], from[1] - p[1]) || 1;
  const r = pick.radius * scaleIn(plan, view);
  return [p[0] + ((from[0] - p[0]) / far) * r, p[1] + ((from[1] - p[1]) / far) * r];
}

/** A text with a line from it to the edge it is about. */
function leader(plan: DrawingPlan, size: DrawingSize, way: DrawingWay): SheetMark[] {
  const view = plan.views.find((v) => v.key === way.view)!;
  const of = size.key;
  const half = grown(plan, wideOf(size)) / 2;
  const [pick] = way.on as [DrawingPick];
  const side = spotOf(plan, view, pick)[0] < way.at[0] ? -half : half;
  const end: SheetPoint = [way.at[0] + side, way.at[1]];
  const seenFromItsSide = 'ring' in pick && way.as !== 'circle';
  const tip: SheetPoint = seenFromItsSide
    ? [
        spotOf(plan, view, pick)[0],
        spotOf(plan, view, pick)[1] +
          Math.sign(way.at[1] - spotOf(plan, view, pick)[1]) * pick.radius * scaleIn(plan, view),
      ]
    : tipOf(plan, view, pick, end);
  const far = Math.hypot(tip[0] - end[0], tip[1] - end[1]) || 1;
  const long = grown(plan, SHEET_ARROW);
  return [
    { kind: 'line', from: end, to: [2 * way.at[0] - end[0], end[1]], of },
    { kind: 'line', from: tip, to: end, of },
    { kind: 'arrow', tip, way: [(tip[0] - end[0]) / far, (tip[1] - end[1]) / far], long, of },
    textMark(plan, size, way.at, false),
  ];
}

export const marksOfSize = (plan: DrawingPlan, size: DrawingSize): SheetMark[] => {
  const way = size.ways[0]!;
  return way.as === 'across' || way.as === 'up'
    ? distance(plan, size, way)
    : leader(plan, size, way);
};

/** How far the line of a cut goes past the part, where its arrow stands, and how long that is. */
const CUT = { off: 5, long: 9, arrow: 7, shaft: 11 };
/** How far below a cut its name stands: past the arrows of a diameter that stands on the part itself. */
const NAME_OFF = 13;

/** The line of a cut in the view it goes through, with its arrows and letters, and the cut's name. */
function marksOfCut(plan: DrawingPlan, view: DrawingView): SheetMark[] {
  if (view.make.how !== 'cut') return [];
  const { of: through, letter } = view.make;
  const side = plan.views.find((v) => v.key === through)!;
  // The viewer of the cut looks the way its arrows point.
  const looks = dot(cross(view.right, view.up), side.up) > 0 ? -1 : 1;
  const y = onSheet(plan, side, view.make.from)[1];
  const of = `cut ${letter}`;
  const [high, long] = [plan.sheet.text, grown(plan, SHEET_ARROW)];
  return [
    ...[-1, 1].flatMap((way): SheetMark[] => {
      const x = side.at[0] + way * (side.size[0] / 2 + grown(plan, CUT.off));
      const arrow = x + way * grown(plan, CUT.arrow);
      const foot = y - looks * grown(plan, CUT.shaft);
      return [
        { kind: 'line', from: [x, y], to: [x + way * grown(plan, CUT.long), y], thick: true, of },
        { kind: 'line', from: [arrow, foot], to: [arrow, y], thick: true, of },
        { kind: 'arrow', tip: [arrow, y], way: [0, looks], long, of },
        {
          kind: 'text',
          at: [arrow + way * grown(plan, 4), foot],
          text: letter,
          turned: false,
          high,
          of,
        },
      ];
    }),
    {
      kind: 'text',
      at: [view.at[0], view.at[1] - view.size[1] / 2 - grown(plan, NAME_OFF)],
      text: `SECTION ${letter}-${letter}`,
      turned: false,
      high,
      of: `name ${letter}`,
    },
  ];
}

/** The thin lines through the middle of a round part. */
function middleLines({ views }: DrawingPlan): SheetMark[] {
  const middle = (v: DrawingView, along: 0 | 1): SheetMark => {
    const [from, to]: [SheetPoint, SheetPoint] = [[...v.at], [...v.at]];
    from[along] -= v.size[along] / 2 + 3;
    to[along] += v.size[along] / 2 + 3;
    return { kind: 'middle', from, to, of: `middle of ${v.key}` };
  };
  return views.flatMap((v) =>
    v.key === 'side' || v.key === 'cut' || v.key === 'over'
      ? [middle(v, 0)]
      : v.key === 'end' || v.key === 'start'
        ? [middle(v, 0), middle(v, 1)]
        : [],
  );
}

/** Everything on the sheet besides the views' own lines, where COAL wants it. */
export const sheetMarks = (plan: DrawingPlan): SheetMark[] => [
  ...middleLines(plan),
  ...plan.views.flatMap((v) => marksOfCut(plan, v)),
  ...plan.sizes.flatMap((s) => marksOfSize(plan, s)),
  ...plan.notes.map(({ text, at }, i): SheetMark => ({
    kind: 'text',
    at,
    text,
    turned: false,
    high: plan.sheet.text,
    of: `note ${i}`,
  })),
];

/** What a text covers: it stands on its line. */
export function textBox({ at: [x, y], text, stack, tail, turned, high }: TextMark): SheetBox {
  const k = high / SHEET_TEXT;
  const beside = stack ? 1.3 + Math.max(...stack.map(textWidth)) : 0;
  const half = ((textWidth(text) + beside + textWidth(tail ?? '')) * k) / 2;
  const [low, top] = [0.3 * k, (stack ? 2 * SHEET_TEXT + 1.6 : SHEET_TEXT + 1) * k];
  // Above its line, or to the left of it when it reads upwards.
  return turned ? [x - top, y - half, x - low, y + half] : [x - half, y + low, x + half, y + top];
}

export const viewBox = (v: DrawingView): SheetBox => [
  v.at[0] - v.size[0] / 2,
  v.at[1] - v.size[1] / 2,
  v.at[0] + v.size[0] / 2,
  v.at[1] + v.size[1] / 2,
];

export const boxesMeet = (a: SheetBox, b: SheetBox): boolean =>
  a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/** Whether a straight line goes through a box. */
function goesThrough([x0, y0]: SheetPoint, [x1, y1]: SheetPoint, box: SheetBox): boolean {
  let [from, to] = [0, 1];
  for (const [p, d, low, high] of [
    [x0, x1 - x0, box[0], box[2]],
    [y0, y1 - y0, box[1], box[3]],
  ] as const) {
    if (Math.abs(d) < 1e-9) {
      if (p <= low || p >= high) return false;
      continue;
    }
    const [a, b] = [(low - p) / d, (high - p) / d];
    from = Math.max(from, Math.min(a, b));
    to = Math.min(to, Math.max(a, b));
  }
  return from < to;
}

/**
 * Whether of two marks one can't be read for the other. Only a text can be in the way or be run
 * through: thin lines may cross. Marks of one size are never in each other's way. `clear`: how much
 * room a text wants round it.
 */
export function inTheWay(a: SheetMark, b: SheetMark, clear = 0): boolean {
  if (a.of === b.of) return false;
  if (a.kind !== 'text') return b.kind === 'text' && inTheWay(b, a, clear);
  const own = textBox(a);
  const box: SheetBox = [own[0] - clear, own[1] - clear, own[2] + clear, own[3] + clear];
  if (b.kind === 'text') return boxesMeet(box, textBox(b));
  return b.kind === 'arrow' ? boxesMeet(box, [...b.tip, ...b.tip]) : goesThrough(b.from, b.to, box);
}

const nameOf = (m: SheetMark) => (m.kind === 'text' ? `“${m.text}”` : `a line of ${m.of}`);

/** What can't be read on a drawing because something is in its way, and what leaves the sheet. */
export function crowdedMarks(plan: DrawingPlan, border = 5): string[] {
  const { width, height, taken } = plan.sheet;
  const leaves = ([a, b, c, d]: SheetBox) =>
    a < border || b < border || c > width - border || d > height - border;
  const marks = sheetMarks(plan);
  const views = plan.views.map((v) => ({ name: `the ${v.key} view`, box: viewBox(v) }));
  const texts = marks.flatMap((m) =>
    m.kind === 'text' ? [{ name: nameOf(m), box: textBox(m), of: m.of }] : [],
  );
  return [
    ...[...views, ...texts].filter((x) => leaves(x.box)).map((x) => `${x.name} leaves the sheet`),
    ...[...views, ...texts]
      .filter((x) => taken.some((t) => boxesMeet(t, x.box)))
      .map((x) => `${x.name} is on what is printed on the sheet`),
    ...views.flatMap((v, i) =>
      [...views.slice(i + 1), ...texts]
        .filter((x) => boxesMeet(v.box, x.box))
        .map((x) => `${x.name} is on ${v.name}`),
    ),
    ...marks.flatMap((a, i) =>
      marks
        .slice(i + 1)
        .flatMap((b) => (inTheWay(a, b) ? [`${nameOf(a)} meets ${nameOf(b)}`] : [])),
    ),
  ];
}

/** Whether something of a drawing stands outside the paper: a larger sheet has room for it. */
export function isOffPaper(plan: DrawingPlan): boolean {
  const { width, height } = plan.sheet;
  const texts = sheetMarks(plan).flatMap((m) => (m.kind === 'text' ? [textBox(m)] : []));
  return [...plan.views.map(viewBox), ...texts].some(
    ([a, b, c, d]) => a < 0 || b < 0 || c > width || d > height,
  );
}
