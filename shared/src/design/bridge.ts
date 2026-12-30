import { z } from 'zod';
import { BuiltFacts } from './compare';
import type { DrawingPick, DrawingPlan, DrawingSize } from './drawing';
import { OpenPart } from './open-part';
import { PartThread } from './shape';
import { SheetForm } from './sheet';
import type { DesignSize, SolidStep } from './steps';

/**
 * What COAL's page in the SolidWorks panel may ask of the add-in, and what the add-in answers
 * (docs/solidworks.md#how-it-is-built). The add-in knows these actions and no others: it can build
 * shapes, read the open part, and move a design's files. Each question carries an id, and its
 * answer the same one: `{ id, ok: true, result }` or `{ id, ok: false, error }`.
 */

/**
 * Raised when an add-in can do more than the one before it: 2 ties sketches down, follows a bend
 * and marks threads; 3 makes 2D drawings; 4 makes them on the company's own sheet, with tolerances,
 * and says how far it is; 5 hands its files to the page, which sends them. The page goes on with an
 * older one as far as that one reaches (`bridgeFor`, `DRAWS_FROM`, `SHEETS_FROM`, `FILES_FROM`).
 */
export const BRIDGE_VERSION = 5;
/** The first add-in that can make a drawing. */
export const DRAWS_FROM = 3;
/** The first that knows the company's own sheets, and everything a drawing on one can say. */
export const SHEETS_FROM = 4;
/**
 * The first that hands files over in pieces (`pieces.ts`). One from before sends and fetches them by
 * itself, and in SolidWorks it can't: what it offers as a secure connection is refused.
 */
export const FILES_FROM = 5;
/** The oldest add-in the page still talks to. */
export const OLDEST_BRIDGE = 1;

/** Which add-in these steps need: an older one refuses a kind of shape it has never heard of. */
export const bridgeFor = (steps: readonly SolidStep[]): number =>
  steps.some(
    (s) =>
      s.do === 'repeat_curve' ||
      s.do === 'thread' ||
      (s.do === 'hole' && s.thread) ||
      ((s.do === 'pull' || s.do === 'cut') && 'pieces' in s.outline) ||
      // One that ties sketches down draws a turned outline from its sketch, arcs and all.
      ((s.do === 'spin' || s.do === 'groove') && s.pieces),
  )
    ? 2
    : 1;

/**
 * A drawing as an add-in of before `SHEETS_FROM` can make it. What that one would write wrong, or only
 * half, is left out of it and named: how deep a hole goes, a thread, a square, what is measured to the
 * side of an arc.
 */
export function forOlderAddIn(plan: DrawingPlan): { plan: DrawingPlan; left: DrawingSize[] } {
  // To the middle of a hole it can measure: that is what SolidWorks does by itself.
  const older = (pick: DrawingPick): DrawingPick =>
    'arc' in pick && pick.to === 'middle' ? { ring: pick.arc, radius: pick.radius } : pick;
  const waysOf = (s: DrawingSize) =>
    s.ways
      .map((w) => ({ ...w, on: w.on.map(older) }))
      .filter((w) => w.on.every((pick) => !('arc' in pick)));
  const isKnown = (s: DrawingSize) =>
    !s.after &&
    !s.tolerance &&
    !s.critical &&
    !['words', 'square', 'hex'].includes(s.what) &&
    waysOf(s).length > 0;
  return {
    // It has one scale for every view, so a picture of the part with its own would be in the way.
    plan: {
      ...plan,
      views: plan.views.filter((v) => !v.scale),
      sizes: plan.sizes.filter(isKnown).map((s) => ({ ...s, ways: waysOf(s) })),
      notes: [],
    },
    left: plan.sizes.filter((s) => !isKnown(s)),
  };
}

/** What the self-test's drawing is called among its results, and one of several of them. */
export const SELF_TEST_DRAWING = 'drawing';
export const selfTestDrawing = (of: string): string => `${SELF_TEST_DRAWING} ${of}`;

/** Where a part in no project is kept on the designer's computer, in place of a project's code. */
export const TEST_PARTS_FOLDER = 'Test parts';

const FileRole = z.enum(['native', 'step', 'drawing', 'picture']);
/** An older add-in has none to tell. */
const Notes = z.array(z.string()).default([]);

export const BRIDGE_ANSWERS = {
  hello: z.object({ bridge: z.number().int(), addIn: z.string(), solidworks: z.string() }),
  openPart: z.object({ part: OpenPart.nullable() }),
  /** `notes`: what the designer should know though the part is right, such as a line still loose. */
  build: z.object({ facts: BuiltFacts, notes: Notes }),
  change: z.object({ steps: z.number().int() }),
  undo: z.object({ steps: z.number().int() }),
  /**
   * `same`: nothing changed on the part since the `stamp` that was asked with, so nothing is made
   * again. `threads`: those marked on the part, which its shape doesn't show; an older add-in only
   * says whether there are any.
   */
  shape: z.union([
    z.object({ same: z.literal(true) }),
    z.object({
      key: z.string(),
      name: z.string(),
      size: z.number().int(),
      threads: z.union([z.boolean(), z.array(PartThread).max(200)]),
      stamp: z.string().default(''),
    }),
  ]),
  /** The company's own sheets on this computer, and when each was changed last. */
  sheets: z.object({
    sheets: z.array(z.object({ name: z.string(), changed: z.string() })).max(200),
  }),
  sheet: z.object({ form: SheetForm }),
  /** `sizes`: how many of them SolidWorks took. */
  draw: z.object({ sizes: z.number().int(), notes: Notes }),
  collect: z.object({
    files: z
      .array(
        z.object({ key: z.string(), role: FileRole, name: z.string(), size: z.number().int() }),
      )
      .max(60),
  }),
  /** `end`: there is no more of it, and the add-in has thrown its copy away. */
  piece: z.object({ data: z.string(), end: z.boolean() }),
  give: z.object({ key: z.string() }),
  upload: z.object({}),
  open: z.object({ folder: z.string() }),
  selfTest: z.object({
    results: z.array(
      z.object({
        key: z.string(),
        facts: BuiltFacts.nullable(),
        error: z.string().nullable(),
        notes: Notes,
      }),
    ),
  }),
  log: z.object({ text: z.string() }),
} as const;

/** What the add-in says while it is still at it: how far it is. It has the question's id and no `ok`. */
export const BridgeProgress = z.object({
  id: z.string(),
  doing: z.enum(['sheet', 'views', 'sizes', 'title']),
  done: z.number().int(),
  of: z.number().int(),
});
export type BridgeProgress = z.infer<typeof BridgeProgress>;

export type BridgeAction = keyof typeof BRIDGE_ANSWERS;
export type BridgeAnswer<A extends BridgeAction> = z.infer<(typeof BRIDGE_ANSWERS)[A]>;

/** A whole part to build, and what COAL's own build of it says of each step. */
export interface PartToBuild {
  steps: SolidStep[];
  /** How much each step should add or take away. */
  volumes: number[];
  /** The middle of what it adds or takes away; none when the part was built before COAL kept it. */
  centres: (number[] | null)[];
  /** The designer's sizes: they become the part's own variables, which drive its numbers. */
  sizes: { name: string; value: number; unit: DesignSize['unit'] }[];
}

/** The sizes of a part as the add-in takes them: one without a value drives nothing yet. */
export const sizesToBuild = (sizes: readonly DesignSize[]): PartToBuild['sizes'] =>
  sizes.flatMap(({ name, value, unit }) => (value === null ? [] : [{ name, value, unit }]));

export interface BridgeQuestions {
  hello: object;
  openPart: object;
  /** A new part, in a new window. `designId` and `proposal` are kept in the part, so it is known again. */
  build: { name: string; designId: string; proposal: number } & PartToBuild;
  /** Onto the open part: all of it, or none if a step fails. */
  change: { steps: SolidStep[]; dimensions: { dimension: string; to: number }[] };
  /** Takes the last change back at once. */
  undo: object;
  /** The open part as a STEP file, which `piece` then gives: COAL works its drawing out from it. */
  shape: { known?: string };
  sheets: object;
  /** What is printed on one of them, and what its title block follows. */
  sheet: { name: string };
  /**
   * Makes the drawing of the open part, in a new window. A part that has no file yet is saved first:
   * SolidWorks draws only what has one.
   */
  draw: { project: string; design: string; plan: DrawingPlan };
  /**
   * Saves the open part, and makes its STEP and a picture, and the PDF of its drawing if it has one:
   * what `piece` then gives.
   */
  collect: { project: string; design: string };
  /** A piece of a file that was made ready, from this byte on, as text. */
  piece: { key: string; from: number };
  /** The other way: a piece of a file for `open`. Without a key it is the first of a new one. */
  give: { key: string | null; data: string };
  /** Sends one collected file to a one-time link the page was given: for an add-in from before `FILES_FROM`. */
  upload: { key: string; url: string; headers: Record<string, string> };
  /** Puts a version's files in COAL's folder on this computer and opens the part. */
  open: {
    project: string;
    design: string;
    version: number;
    /** By the key each was given under, or for an older add-in by a link to fetch it from. */
    files: ({ name: string; key: string } | { name: string; url: string })[];
  };
  /**
   * Builds the sample parts, measures each and closes it without saving. `drawings`: what to draw of
   * some of them, each answered as one more part (`selfTestDrawing`). An older add-in draws one,
   * `drawing`, and answers it as `SELF_TEST_DRAWING`.
   */
  selfTest: {
    parts: ({ key: string; name: string } & PartToBuild)[];
    drawings?: { of: string; plan: DrawingPlan }[];
    drawing?: { of: string; plan: DrawingPlan };
  };
  log: object;
}
