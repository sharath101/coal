import { z } from 'zod';
import type { ViewToDraw } from './shape';
import { cross, dot, type Place3 } from './vectors';

/**
 * A part's 2D drawing as data (docs/drawings.md): the sheet, the views, the sizes and where
 * each goes. COAL works all of it out (`drawing-rules.ts`), the page draws it as a picture, and the
 * add-in makes it in SolidWorks. Places on the sheet are millimetres from its lower left corner, as
 * SolidWorks counts; places in the part are in the part's own frame.
 */
const OnSheet = z.tuple([z.number(), z.number()]);
const InPart = z.tuple([z.number(), z.number(), z.number()]);

export const VIEW_KEYS = ['side', 'end', 'cut', 'front', 'top', 'right', 'whole'] as const;
export type ViewKey = (typeof VIEW_KEYS)[number];

export const DrawingView = z.object({
  key: z.enum(VIEW_KEYS),
  /** How SolidWorks makes it: from a view of the part it has a name for, beside another, or by a cut. */
  make: z.discriminatedUnion('how', [
    z.object({
      how: z.literal('named'),
      name: z.enum(['*Front', '*Right', '*Top', '*Isometric']),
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
});
export type DrawingView = z.infer<typeof DrawingView>;

/** What a size is put on, told by where it is in the part. */
export const DrawingPick = z.union([
  /** A round edge: its middle and radius. */
  z.object({ ring: InPart, radius: z.number() }),
  /** The end of a straight edge. */
  z.object({ corner: InPart }),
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

export const DrawingSize = z.object({
  key: z.string(),
  /** What it must read, in millimetres. */
  value: z.number(),
  what: z.enum(['length', 'diameter', 'radius', 'bevel']),
  /** Of a bevel: how steep it is, in degrees. */
  angle: z.number().optional(),
  /** How many places on the part it is for. */
  count: z.number().int(),
  /** The first way is where it belongs. The others are for when SolidWorks refuses that. */
  ways: z.array(DrawingWay).min(1),
});
export type DrawingSize = z.infer<typeof DrawingSize>;

/** What a drawing shows and gives no size: for the designer to add. */
export const DrawingGap = z.discriminatedUnion('what', [
  z.object({ what: z.literal('hole'), diameter: z.number(), count: z.number().int() }),
  /** Threads are marks: a part's shape doesn't show them. */
  z.object({ what: z.literal('threads') }),
  /** A length that has no straight edge or flat face at one of its ends. */
  z.object({ what: z.literal('overall'), along: z.enum(['X', 'Y', 'Z']) }),
  /** Steps of the part that there was no room for. */
  z.object({ what: z.literal('steps'), count: z.number().int() }),
  /** A round face that runs into another without an edge, or a round end. */
  z.object({ what: z.literal('blend'), count: z.number().int() }),
  /** Whatever else is cut into a round part. */
  z.object({ what: z.literal('cuts') }),
  /** Every size but the overall ones. */
  z.object({ what: z.literal('rest') }),
]);
export type DrawingGap = z.infer<typeof DrawingGap>;

export const DrawingPlan = z.object({
  sheet: z.object({ width: z.number(), height: z.number() }),
  /** 2 to 1 is twice as large as the part. */
  scale: OnSheet,
  /** The first is the one the others hang on. */
  views: z.array(DrawingView).min(1),
  sizes: z.array(DrawingSize),
  gaps: z.array(DrawingGap),
  /** COAL made the part again from the sizes alone, and it is the same part. */
  proven: z.boolean(),
});
export type DrawingPlan = z.infer<typeof DrawingPlan>;

/** What there is to draw of a view: its lines are asked for with this. */
export const viewToDraw = ({ right, up, make }: DrawingView): ViewToDraw => ({
  right,
  up,
  ...(make.how === 'cut' && { cut: make.from }),
});

/** What the page draws in each view: `ViewLines` in shape.ts, by view. */
export const DrawingLines = z.array(
  z.object({
    view: z.enum(VIEW_KEYS),
    lines: z.array(z.array(OnSheet)),
    hatched: z.array(z.array(z.array(OnSheet))),
  }),
);
export type DrawingLines = z.infer<typeof DrawingLines>;

// How sizes look on the sheet, in millimetres: SolidWorks' own settings on a plain sheet.
export const SHEET_TEXT = 3.5;
export const SHEET_ARROW = 3.5;
/** How far the first size stands from the part, and each next one from the one before. */
export const FIRST_SIZE = 10;
export const NEXT_SIZE = 8;
/** How far a size's thin lines go past it, and the gap between them and the part. */
const PAST = 1.5;
const OFF = 1;

/** How wide a text is. Measured on a drawing made with SolidWorks' own font for sizes. */
export const textWidth = (text: string): number =>
  [...text].reduce((sum, c) => sum + (c === '.' || c === ' ' ? 1.3 : c === 'Ø' ? 3.3 : 2.6), 0);

export const textOf = (s: Pick<DrawingSize, 'what' | 'value' | 'count' | 'angle'>): string =>
  [
    s.count > 1 ? `${s.count} × ` : '',
    s.what === 'diameter' ? 'Ø' : s.what === 'radius' ? 'R' : '',
    s.value.toFixed(2),
    s.what === 'bevel' ? ` × ${Math.round((s.angle ?? 45) * 100) / 100}°` : '',
  ].join('');

export type SheetPoint = [number, number];

/** Something drawn on the sheet besides the views' own lines. */
export type SheetMark =
  | { kind: 'line'; from: SheetPoint; to: SheetPoint; thick?: boolean; of: string }
  | { kind: 'middle'; from: SheetPoint; to: SheetPoint; of: string }
  | { kind: 'arrow'; tip: SheetPoint; way: SheetPoint; of: string }
  /** `at` is the middle of the text's foot. `turned`: it reads upwards. */
  | { kind: 'text'; at: SheetPoint; text: string; turned: boolean; of: string };

/** Where a place in the part is on the sheet, in this view. */
export function onSheet(
  plan: Pick<DrawingPlan, 'scale'>,
  view: DrawingView,
  p: Place3,
): SheetPoint {
  const k = plan.scale[0] / plan.scale[1];
  const from: Place3 = [p[0] - view.middle[0], p[1] - view.middle[1], p[2] - view.middle[2]];
  return [view.at[0] + dot(from, view.right) * k, view.at[1] + dot(from, view.up) * k];
}

/** Where a size's thin line starts: on a round edge seen from its side, the end nearer to the size. */
function foot(
  plan: Pick<DrawingPlan, 'scale'>,
  view: DrawingView,
  pick: DrawingPick,
  along: 0 | 1,
  towards: SheetPoint,
): SheetPoint {
  if (!('ring' in pick)) return onSheet(plan, view, 'corner' in pick ? pick.corner : pick.line);
  const p = onSheet(plan, view, pick.ring);
  const r = (pick.radius * plan.scale[0]) / plan.scale[1];
  const other = along === 0 ? 1 : 0;
  p[other] += Math.sign(towards[other] - p[other]) * r;
  return p;
}

function distance(plan: DrawingPlan, size: DrawingSize, way: DrawingWay): SheetMark[] {
  const view = plan.views.find((v) => v.key === way.view)!;
  const of = size.key;
  const along = way.as === 'across' ? 0 : 1;
  const other = along === 0 ? 1 : 0;
  const k = plan.scale[0] / plan.scale[1];
  let feet: [SheetPoint, SheetPoint];
  const [a, b] = way.on;
  if (b) feet = [foot(plan, view, a!, along, way.at), foot(plan, view, b, along, way.at)];
  else {
    // One round edge, seen from its side: its two ends are its diameter.
    const p = onSheet(plan, view, 'ring' in a! ? a.ring : view.middle);
    const r = 'ring' in a! ? a.radius * k : 0;
    feet = [[...p], [...p]];
    feet[0][along] -= r;
    feet[1][along] += r;
  }
  feet.sort((p, q) => p[along] - q[along]);
  const level = way.at[other];
  const [low, high] = [feet[0][along], feet[1][along]];
  const spot = (u: number, v: number): SheetPoint => (along === 0 ? [u, v] : [v, u]);
  const text = textOf(size);
  const half = textWidth(text) / 2;
  const at = way.at[along];
  const inside = at - half > low && at + half < high;
  // With no room for both, the arrows go outside and point in.
  const pointsOut = inside && high - low >= 2 * half + 2 * SHEET_ARROW;
  const ends = [
    Math.min(low - (pointsOut ? 0 : SHEET_ARROW * 2), at - half),
    Math.max(high + (pointsOut ? 0 : SHEET_ARROW * 2), at + half),
  ] as const;
  return [
    ...feet.map((f): SheetMark => {
      const away = Math.sign(level - f[other]) || 1;
      return {
        kind: 'line',
        from: spot(f[along], f[other] + away * OFF),
        to: spot(f[along], level + away * PAST),
        of,
      };
    }),
    { kind: 'line', from: spot(ends[0], level), to: spot(ends[1], level), of },
    { kind: 'arrow', tip: spot(low, level), way: spot(pointsOut ? -1 : 1, 0), of },
    { kind: 'arrow', tip: spot(high, level), way: spot(pointsOut ? 1 : -1, 0), of },
    { kind: 'text', at: spot(at, level), text, turned: along === 1, of },
  ];
}

/** A text with a line from it to the edge it is about. */
function leader(plan: DrawingPlan, size: DrawingSize, way: DrawingWay): SheetMark[] {
  const view = plan.views.find((v) => v.key === way.view)!;
  const of = size.key;
  const text = textOf(size);
  const half = textWidth(text) / 2;
  const tip = foot(plan, view, way.on[0]!, 0, way.at);
  const end: SheetPoint = [way.at[0] + (tip[0] < way.at[0] ? -half : half), way.at[1]];
  const far = Math.hypot(tip[0] - end[0], tip[1] - end[1]) || 1;
  return [
    { kind: 'line', from: end, to: [2 * way.at[0] - end[0], end[1]], of },
    { kind: 'line', from: tip, to: end, of },
    { kind: 'arrow', tip, way: [(tip[0] - end[0]) / far, (tip[1] - end[1]) / far], of },
    { kind: 'text', at: way.at, text, turned: false, of },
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
/** How far below a cut its name stands. */
const NAME_OFF = 9;

/** The line of a cut in the view it goes through, with its arrows and letters, and the cut's name. */
function marksOfCut(plan: DrawingPlan, view: DrawingView): SheetMark[] {
  if (view.make.how !== 'cut') return [];
  const { of: through, letter } = view.make;
  const side = plan.views.find((v) => v.key === through)!;
  // The viewer of the cut looks the way its arrows point.
  const looks = dot(cross(view.right, view.up), side.up) > 0 ? -1 : 1;
  const y = onSheet(plan, side, view.make.from)[1];
  const of = `cut ${letter}`;
  return [
    ...[-1, 1].flatMap((way): SheetMark[] => {
      const x = side.at[0] + way * (side.size[0] / 2 + CUT.off);
      const arrow = x + way * CUT.arrow;
      return [
        { kind: 'line', from: [x, y], to: [x + way * CUT.long, y], thick: true, of },
        { kind: 'line', from: [arrow, y - looks * CUT.shaft], to: [arrow, y], thick: true, of },
        { kind: 'arrow', tip: [arrow, y], way: [0, looks], of },
        {
          kind: 'text',
          at: [arrow + way * 4, y - looks * CUT.shaft],
          text: letter,
          turned: false,
          of,
        },
      ];
    }),
    {
      kind: 'text',
      at: [view.at[0], view.at[1] - view.size[1] / 2 - NAME_OFF],
      text: `SECTION ${letter}-${letter}`,
      turned: false,
      of: `name ${letter}`,
    },
  ];
}

/** The thin lines through the middle of a round part. */
function middleLines({ views }: DrawingPlan): SheetMark[] {
  const cross = (v: DrawingView, along: 0 | 1): SheetMark => {
    const [from, to]: [SheetPoint, SheetPoint] = [[...v.at], [...v.at]];
    from[along] -= v.size[along] / 2 + 3;
    to[along] += v.size[along] / 2 + 3;
    return { kind: 'middle', from, to, of: `middle of ${v.key}` };
  };
  return views.flatMap((v) =>
    v.key === 'side' || v.key === 'cut'
      ? [cross(v, 0)]
      : v.key === 'end'
        ? [cross(v, 0), cross(v, 1)]
        : [],
  );
}

/** Everything on the sheet besides the views' own lines, where COAL wants it. */
export const sheetMarks = (plan: DrawingPlan): SheetMark[] => [
  ...middleLines(plan),
  ...plan.views.flatMap((v) => marksOfCut(plan, v)),
  ...plan.sizes.flatMap((s) => marksOfSize(plan, s)),
];

/** A rectangle on the sheet: from its lower left to its upper right. */
export type SheetBox = [number, number, number, number];

/** What a text covers: it stands on its line. */
export function textBox(mark: Extract<SheetMark, { kind: 'text' }>): SheetBox {
  const half = textWidth(mark.text) / 2;
  const [x, y] = mark.at;
  // Above its line, or to the left of it when it reads upwards.
  return mark.turned
    ? [x - SHEET_TEXT - 1, y - half, x - 0.3, y + half]
    : [x - half, y + 0.3, x + half, y + SHEET_TEXT + 1];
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
  const { width, height } = plan.sheet;
  const leaves = ([a, b, c, d]: SheetBox) =>
    a < border || b < border || c > width - border || d > height - border;
  const marks = sheetMarks(plan);
  const views = plan.views.map((v) => ({ name: `the ${v.key} view`, box: viewBox(v) }));
  const texts = marks.flatMap((m) =>
    m.kind === 'text' ? [{ name: nameOf(m), box: textBox(m) }] : [],
  );
  return [
    ...[...views, ...texts].filter((x) => leaves(x.box)).map((x) => `${x.name} leaves the sheet`),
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
