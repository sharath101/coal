import { z } from 'zod';
import { SIZE_NAME } from './formula';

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
  from: z.string().trim().max(300).default(''),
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
const StepName = z.string().trim().min(1).max(40);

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
]);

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
  }),
  z.object({
    do: z.literal('cut'),
    name: StepName,
    plane: z.enum(PLANES),
    outline: Outline,
    from: Amount,
    to: Amount,
  }),
  z.object({
    do: z.literal('spin'),
    name: StepName,
    plane: z.enum(PLANES),
    axis: z.enum(AXES),
    points: z.array(Point).min(3).max(80),
  }),
  z.object({
    do: z.literal('groove'),
    name: StepName,
    plane: z.enum(PLANES),
    axis: z.enum(AXES),
    points: z.array(Point).min(3).max(80),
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
    do: z.literal('mirror'),
    name: StepName,
    of: z.array(StepName).min(1).max(20),
    plane: z.enum(PLANES),
  }),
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
    size: Amount,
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

export type SolidOutline =
  | { shape: 'rectangle'; at: Point2; length: number; width: number; corner: number }
  | { shape: 'circle'; at: Point2; diameter: number }
  | { shape: 'slot'; at: Point2; length: number; width: number; along: Axis }
  | { shape: 'points'; points: Point2[] };

export type SolidEdgePick =
  | { pick: 'face'; face: Face; which: 'outside' | 'all' }
  | { pick: 'along'; axis: Axis }
  | { pick: 'circles'; diameter: number }
  | { pick: 'selected' };

/** A step with every formula worked out: what COAL's own build and the add-in are given. */
export type SolidStep = {
  /** Which of its numbers are a named size, by where they are (`outline.length` → `Length`): the add-in gives them that name. */
  names: Record<string, string>;
} & (
  | {
      do: 'pull' | 'cut';
      name: string;
      plane: Plane;
      outline: SolidOutline;
      from: number;
      to: number;
    }
  | { do: 'spin' | 'groove'; name: string; plane: Plane; axis: Axis; points: Point2[] }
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
    }
  | { do: 'repeat_row'; name: string; of: string; axis: Axis; spacing: number; count: number }
  | { do: 'repeat_circle'; name: string; of: string; axis: Axis; count: number; angle: number }
  | { do: 'mirror'; name: string; of: string[]; plane: Plane }
  | { do: 'round'; name: string; edges: SolidEdgePick[]; radius: number }
  | { do: 'bevel'; name: string; edges: SolidEdgePick[]; size: number }
);
