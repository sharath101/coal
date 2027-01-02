import { z } from 'zod';
import { SIZE_NAME } from './formula';
import type { ThreadForm } from './thread-form';
import type { Link, Sketch, Stands } from './ties';
import type { Place3 } from './vectors';

/**
 * How a design is told (docs/solidworks.md#three-ways-to-work-with-it): named sizes, and a list of
 * building steps that use them. It is data and never code: a step can only build a shape. The
 * assistant writes it, COAL builds it by itself, a person reads it, and the add-in builds it in
 * SolidWorks, all from this one definition.
 *
 * Lengths are millimetres and angles degrees. The part sits in one frame, the same in COAL and in
 * SolidWorks: `XY` is SolidWorks' Front plane, `XZ` its Top plane, `YZ` its Right plane.
 */

export const PLANES = ['XY', 'XZ', 'YZ'] as const;
export type Plane = (typeof PLANES)[number];
export const AXES = ['X', 'Y', 'Z'] as const;
export type Axis = (typeof AXES)[number];
export const FACES = ['+X', '-X', '+Y', '-Y', '+Z', '-Z'] as const;
export type Face = (typeof FACES)[number];
/** The way the other end looks. */
export const opposite = (face: Face): Face =>
  `${face.startsWith('+') ? '-' : '+'}${face.slice(1) as Axis}`;

/** The two directions a drawing on a plane runs in, and the one it is pulled along. */
export const PLANE_AXES: Readonly<Record<Plane, { first: Axis; second: Axis; out: Axis }>> = {
  XY: { first: 'X', second: 'Y', out: 'Z' },
  XZ: { first: 'X', second: 'Z', out: 'Y' },
  YZ: { first: 'Y', second: 'Z', out: 'X' },
};

/** Where a size comes from. A person must confirm the last two before they count as settled. */
export const SIZE_SOURCES = [
  'given',
  'stated',
  'worked_out',
  'measured',
  'read_off',
  'proposed',
] as const;
export type SizeSource = (typeof SIZE_SOURCES)[number];

export const SIZE_UNITS = ['mm', 'deg', 'count'] as const;

/**
 * Words in one line, such as a name. A sign that nobody can see becomes a space: the database doesn't take every one of
 * them, and a part with such a name could not be kept.
 */
export const OneLine = z
  .string()
  .overwrite((words) => words.replace(/\p{Cc}+/gu, ' '))
  .trim();

export const DesignSize = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(SIZE_NAME, 'Letters, digits and single spaces, starting with a letter'),
  /** Null while nobody knows it: it is asked for, never made up. */
  value: z.number().finite().nullable(),
  unit: z.enum(SIZE_UNITS).default('mm'),
  source: z.enum(SIZE_SOURCES),
  /** The document and page, how it was worked out, or why it is proposed. */
  from: OneLine.max(300).default(''),
  confirmed: z.boolean().default(false),
});
export type DesignSize = z.infer<typeof DesignSize>;

/** A size nobody has stood behind yet: read off a picture, or the assistant's own proposal. */
export const needsConfirming = (size: DesignSize): boolean =>
  size.value !== null &&
  !size.confirmed &&
  (size.source === 'read_off' || size.source === 'proposed');

/** A number, or a formula over the named sizes that starts with `=`. */
const Amount = z.union([z.number().finite(), z.string().max(160)]);
const Point = z.array(Amount).length(2);
const StepName = OneLine.min(1).max(40);

/** A corner of an outline that may curve: sharp, or rounded by `round`. */
const Corner = z.object({ at: Point, round: Amount.optional() });
/** A place on a curved side: the outline goes from the corner before it to the one after it in one arc that passes there. */
const Through = z.object({ through: Point });
/**
 * The outline of what is turned round an axis, place after place: corners, each by its two numbers,
 * with straight sides between them. Where it curves, as for a ball, a rounded nose or a hollow neck,
 * a place is told as in a `curve`.
 */
const TurnedOutline = z
  .array(z.union([Point, Corner, Through]))
  .min(3)
  .max(80)
  .describe(
    'Corner after corner round the outline, on one side of the axis. Between two corners {"through"} makes the side one arc, as for a ball head, a dome or a hollow neck; {"at", "round"} is a rounded corner',
  );

const Outline = z.discriminatedUnion('shape', [
  z.object({
    shape: z.literal('rectangle'),
    at: Point.optional(),
    /** Along the plane's first direction. */
    length: Amount,
    /** Along the plane's second direction. */
    width: Amount,
    /** The radius of its four corners. */
    corner: Amount.optional(),
  }),
  z.object({ shape: z.literal('circle'), at: Point.optional(), diameter: Amount }),
  z.object({
    shape: z.literal('slot'),
    at: Point.optional(),
    /** End to end, its round ends included. */
    length: Amount,
    width: Amount,
    /** The direction it is long in. */
    along: z.enum(AXES),
  }),
  z.object({ shape: z.literal('points'), points: z.array(Point).min(3).max(80) }),
  /** A closed outline with straight and curved sides, place after place. */
  z.object({
    shape: z.literal('curve'),
    places: z
      .array(z.union([Corner, Through]))
      .min(2)
      .max(80),
  }),
  /** A bar that bends along a circle: the body of a banana cage, or a window that follows it. */
  z.object({
    shape: z.literal('band'),
    /** The middle of the bend, on the bar's own middle line. A window has the same as its body. */
    at: Point.optional(),
    /** The radius of the bar's middle line. */
    radius: Amount,
    /** The way its outer, bulging side looks. */
    bulges: z.enum(FACES),
    width: Amount,
    /** End to end, measured straight across, its round ends included. */
    length: Amount,
    /** Half circles, or cut off square. */
    ends: z.enum(['round', 'flat']).default('round'),
    /** How far to the side of `at` its own middle is, measured straight across: for one of two windows side by side. */
    along: Amount.optional(),
  }),
]);

/**
 * The form of a thread that is no machine thread, such as a bone screw's: its ridge, as a cut through the
 * axis shows it. Its two sides are told by how they lean and by the way of the part the steep one looks,
 * like everything else that has a direction: told by the end where the thread starts, a screw told from
 * its head came out turned round, and nothing could see it.
 */
const ToldThreadForm = z
  .object({
    core: Amount.optional().describe(
      'How wide the shaft is at the bottom of the groove. Not in a hole: there it is the width of the hole itself',
    ),
    crest: Amount.describe('How wide the flat top of the ridge is'),
    slanted: Amount.describe(
      'How far the side that leans more leans, in degrees from square to the axis: 35 of “35 and 3”. A 60 degree thread leans 30 on each side',
    ),
    steep: Amount.describe('The same for the other side: 3 of “35 and 3”'),
    steepFaces: z
      .enum(FACES)
      .optional()
      .describe(
        'The way of the part the steep side looks: on nearly every bone screw to the head, so that it holds against pulling out. Left out only where both sides lean alike',
      ),
    slantedRound: Amount.optional().describe(
      'The radius at the foot of the slanted side. One radius that is told goes here',
    ),
    steepRound: Amount.optional().describe(
      'The radius at the foot of the steep side; left out, it is as large as the other, or the largest that fits',
    ),
  })
  .describe(
    'Only for a thread that is no machine thread: a bone thread, a trapezoid, square or sawtooth one',
  );

/**
 * What tilts a hole, a cut or a pull (docs/designs.md#at-an-angle). It is told by the side it goes toward and never by the
 * way it is turned: which way is clockwise about an axis is easily taken for the other, and “toward the top” is not.
 */
const tilting = {
  tilt: z
    .array(
      z.object({
        toward: z
          .enum(FACES)
          .describe(
            'The side it goes toward on its way from “from” to “to”: one of the two directions of its plane',
          ),
        by: Amount.describe(
          'By how many degrees, as somebody sees it who looks at the part from the side: 0 goes straight in. An angle that is told from the surface, or from the length of a bar, is 90 less or more',
        ),
      }),
    )
    .min(1)
    .max(2)
    .optional()
    .describe(
      'Only for one that is at an angle to the part. Everything else is told as if it went straight in from its plane, and then it is turned about the place where it begins. Two entries, one along each direction of the plane, are the angles that the two side views show. What it is deep counts along itself',
    ),
  hinge: Amount.optional().describe(
    'Only with “tilt”: the place between “from” and “to”, told as those are, that it is turned about. Left out, it is “from”: where a hole opens. For one right through a round bar it is the middle of the bar, such as 0',
  ),
};

/** What any thread can say beside its width and its pitch. */
const threadMore = {
  starts: Amount.optional().describe(
    'How many ridges run side by side, such as 2 for a double, dual or twin lead; left out, one. The pitch is from one ridge to the next, not how far one turn takes it',
  ),
  left: z.boolean().optional().describe('Left-handed. Left out, right-handed'),
  form: ToldThreadForm.optional(),
  onlyMark: z
    .boolean()
    .optional()
    .describe('Mark it as on a drawing and don’t cut it: only when the designer asks for that'),
};

const Thread = z.object({
  diameter: Amount,
  pitch: Amount,
  depth: Amount.optional().describe(
    'How long the thread is, from the mouth of the hole or from the bottom of its counterbore. Left out, all the way',
  ),
  ...threadMore,
});

/** A thread on a round shaft, from its end. The shaft is drawn as wide as the thread. */
const ThreadOnShaft = z.object({
  do: z.literal('thread'),
  name: StepName,
  /** The end of the shaft it starts at. */
  face: z.enum(FACES),
  /** Which shaft, where there are several of this width. */
  at: z
    .array(Point)
    .min(1)
    .max(20)
    .optional()
    .describe(
      'Where the shaft stands, on the plane square to it; several places for several shafts alike. Left out when only one is this wide',
    ),
  skip: Amount.optional().describe(
    'How much of the shaft stays plain before the thread begins. Counted from where the shaft gets as wide as the thread, a point or bevel there included, and never from the head or from a thinner shank before it. Left out, the thread begins there',
  ),
  diameter: Amount,
  pitch: Amount,
  length: Amount.describe(
    'How long it is, from where it begins to the furthest place it reaches, the shaft’s point or bevel counted in',
  ),
  ...threadMore,
});

const EdgePick = z.discriminatedUnion('pick', [
  z.object({
    pick: z.literal('face'),
    /** The flat face furthest out in this direction. */
    face: z.enum(FACES),
    /** Its outside edge only, or the edges of its holes too. */
    which: z.enum(['outside', 'all']).default('outside'),
  }),
  z.object({ pick: z.literal('along'), axis: z.enum(AXES) }),
  z.object({ pick: z.literal('circles'), diameter: Amount }),
  /** What the designer has selected in SolidWorks. Only for a change to the open part. */
  z.object({ pick: z.literal('selected') }),
]);

export const DesignStep = z.discriminatedUnion('do', [
  z.object({
    do: z.literal('pull'),
    name: StepName,
    plane: z.enum(PLANES),
    outline: Outline,
    from: Amount,
    to: Amount,
    ...tilting,
  }),
  z.object({
    do: z.literal('cut'),
    name: StepName,
    plane: z.enum(PLANES),
    outline: Outline,
    from: Amount,
    to: Amount,
    ...tilting,
  }),
  z.object({
    do: z.literal('spin'),
    name: StepName,
    plane: z.enum(PLANES),
    axis: z.enum(AXES),
    points: TurnedOutline,
  }),
  z.object({
    do: z.literal('groove'),
    name: StepName,
    plane: z.enum(PLANES),
    axis: z.enum(AXES),
    points: TurnedOutline,
  }),
  z.object({
    do: z.literal('hole'),
    name: StepName,
    plane: z.enum(PLANES),
    at: z.array(Point).min(1).max(100),
    /** Where the hole opens; a countersink or counterbore sits here. */
    from: Amount,
    to: Amount,
    diameter: Amount,
    countersink: z.object({ diameter: Amount, angle: Amount }).optional(),
    counterbore: z.object({ diameter: Amount, depth: Amount }).optional(),
    /** A thread in it, such as M4 x 0.7. The hole itself is as wide as its drill. */
    thread: Thread.optional(),
    ...tilting,
  }),
  z.object({
    do: z.literal('repeat_row'),
    name: StepName,
    of: StepName,
    axis: z.enum(AXES),
    spacing: Amount,
    /** How many in all, the first one included. */
    count: Amount,
  }),
  z.object({
    do: z.literal('repeat_circle'),
    name: StepName,
    of: StepName,
    axis: z.enum(AXES),
    count: Amount,
    /** The part of the circle they are spread over. */
    angle: Amount.default(360),
  }),
  z.object({
    /** Along a bend, such as teeth square to a curved body: the first one is drawn at `at`, and the others go evenly to both sides of it. */
    do: z.literal('repeat_curve'),
    name: StepName,
    of: StepName,
    /** The plane the bend lies on, and the bend itself, as its band has them. */
    plane: z.enum(PLANES),
    at: Point.optional(),
    radius: Amount,
    bulges: z.enum(FACES),
    /** From one to the next, along the bend. */
    spacing: Amount,
    /** How many in all: an odd number, since the first is in the middle. */
    count: Amount,
  }),
  z.object({
    do: z.literal('mirror'),
    name: StepName,
    of: z.array(StepName).min(1).max(20),
    plane: z.enum(PLANES),
  }),
  ThreadOnShaft,
  z.object({
    do: z.literal('round'),
    name: StepName,
    edges: z.array(EdgePick).min(1).max(10),
    radius: Amount,
  }),
  z.object({
    do: z.literal('bevel'),
    name: StepName,
    edges: z.array(EdgePick).min(1).max(10),
    size: Amount.describe(
      'How far it goes back from the edge on both sides: it is always at 45 degrees. A slope at another angle is drawn in the outline of a spin or a pull, or cut off',
    ),
  }),
]);
export type DesignStep = z.infer<typeof DesignStep>;
export type StepKind = DesignStep['do'];

export const MAX_DESIGN_STEPS = 60;
export const MAX_DESIGN_SIZES = 120;

export const DesignSizes = z.array(DesignSize).max(MAX_DESIGN_SIZES);
export const DesignSteps = z.array(DesignStep).min(1).max(MAX_DESIGN_STEPS);

/** A whole part, as its sizes and the steps that use them. */
export const DesignRecipe = z.object({ sizes: DesignSizes, steps: DesignSteps });
export type DesignRecipe = z.infer<typeof DesignRecipe>;

type Point2 = [number, number];

/** One piece of an outline: a straight side, an arc through three places, or a whole circle. */
export type OutlinePiece =
  | { line: [Point2, Point2] }
  | { arc: [from: Point2, through: Point2, to: Point2] }
  | { circle: Point2; diameter: number };

export type SolidOutline =
  | { shape: 'rectangle'; at: Point2; length: number; width: number; corner: number }
  | { shape: 'circle'; at: Point2; diameter: number }
  | { shape: 'slot'; at: Point2; length: number; width: number; along: Axis }
  | { shape: 'points'; points: Point2[] }
  | { shape: 'curve'; pieces: OutlinePiece[] }
  | { shape: 'band'; pieces: OutlinePiece[]; length: number; width: number; radius: number };

export type SolidEdgePick =
  | { pick: 'face'; face: Face; which: 'outside' | 'all' }
  | { pick: 'along'; axis: Axis }
  | { pick: 'circles'; diameter: number }
  | { pick: 'selected' };

/** How a step is tilted, with every number worked out (`tilt.ts`). Its outline is told about the place that it is turned about. */
export interface SolidTilt {
  /** That place on its plane, and how far from the part's own plane it is. Each of a hole's places (`at`) is one of its own. */
  about?: Point2;
  level: number;
  /** The sides it goes toward, and by how many degrees as they are seen from the side. `turn`: how far its plane is turned for that, the second time out of the first. */
  ways: { toward: Face; by: number; turn: number }[];
  /** How far it goes on from there along itself, and how far back. */
  on: number;
  back: number;
  /** Its own directions in the part: the two its outline is drawn along, and the way it goes. Each is as long as 1. */
  first: Place3;
  second: Place3;
  way: Place3;
}

/** What a thread says beside its width and its pitch, with every number worked out. */
export interface SolidThread {
  diameter: number;
  pitch: number;
  /** Left out for one. */
  starts?: number;
  left?: true;
  /** Left out for a machine thread. */
  form?: ThreadForm;
  /** It is only marked: the designer wants it so, or it is no machine thread and nobody told its form. */
  onlyMark?: 'asked' | 'no_form';
}

/** A step with every formula worked out: what COAL's own build and the add-in are given. */
export type SolidStep = {
  /** Which of its numbers are a named size, by where they are (`outline.length` → `Length`): what is said of one goes by that name. */
  names: Record<string, string>;
  /** What it draws and what ties that down, for the add-in (`ties.ts`). COAL's own build needs none of it. */
  sketch?: Sketch;
  /** The wider mouth of a hole, which is a sketch of its own. */
  top?: Sketch;
  /** Of one that is tilted: the sketches that its plane is turned about, which the others stand on. */
  stands?: Stands;
  /** What drives the numbers of the feature itself, such as its `depth`. */
  links?: Record<string, Link>;
  /** The designer's sizes that something of it should follow in SolidWorks and doesn't: they are told so. */
  loose?: string[];
} & (
  | {
      do: 'pull' | 'cut';
      name: string;
      plane: Plane;
      outline: SolidOutline;
      from: number;
      to: number;
      tilt?: SolidTilt;
    }
  | {
      do: 'spin' | 'groove';
      name: string;
      plane: Plane;
      axis: Axis;
      /** Its corners, or where its pieces meet when it curves. */
      points: Point2[];
      /** Its lines and arcs, when it isn't straight all round. The add-in has them in its `sketch`. */
      pieces?: OutlinePiece[];
    }
  | {
      do: 'hole';
      name: string;
      plane: Plane;
      at: Point2[];
      from: number;
      to: number;
      diameter: number;
      countersink?: { diameter: number; angle: number };
      counterbore?: { diameter: number; depth: number };
      thread?: SolidThread & { depth: number };
      tilt?: SolidTilt;
    }
  | { do: 'repeat_row'; name: string; of: string; axis: Axis; spacing: number; count: number }
  | { do: 'repeat_circle'; name: string; of: string; axis: Axis; count: number; angle: number }
  | {
      do: 'repeat_curve';
      name: string;
      of: string;
      plane: Plane;
      /** The middle of the circle the bend is part of, on that plane. */
      centre: Point2;
      /** From one to the next, in degrees round it. */
      turn: number;
      count: number;
      spacing: number;
    }
  | { do: 'mirror'; name: string; of: string[]; plane: Plane }
  | ({
      do: 'thread';
      name: string;
      face: Face;
      /** Left out where only one shaft is this wide. */
      at?: Point2[];
      /** How much stays plain before it begins, from where the shaft gets so wide; left out when it begins there. */
      skip?: number;
      length: number;
    } & SolidThread)
  | { do: 'round'; name: string; edges: SolidEdgePick[]; radius: number }
  | { do: 'bevel'; name: string; edges: SolidEdgePick[]; size: number }
);

type ThreadIn<S> = S extends { do: 'thread' }
  ? S
  : S extends { do: 'hole'; thread?: infer T }
    ? T
    : undefined;
/** The thread a step tells of: on a shaft it is the step itself, in a hole it belongs to that. */
export const threadOf = <S extends DesignStep | SolidStep>(s: S): ThreadIn<S> | undefined =>
  (s.do === 'thread' ? s : s.do === 'hole' ? s.thread : undefined) as ThreadIn<S> | undefined;
