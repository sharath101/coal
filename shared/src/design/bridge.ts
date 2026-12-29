import { z } from 'zod';
import { BuiltFacts } from './compare';
import type { DrawingPlan } from './drawing';
import { OpenPart } from './open-part';
import type { DesignSize, SolidStep } from './steps';

/**
 * What COAL's page in the SolidWorks panel may ask of the add-in, and what the add-in answers
 * (docs/solidworks.md#how-it-is-built). The add-in knows these actions and no others: it can build
 * shapes, read the open part, and move a design's files. Each question carries an id, and its
 * answer the same one: `{ id, ok: true, result }` or `{ id, ok: false, error }`.
 */

/**
 * Raised when an add-in can do more than the one before it: 2 ties sketches down, follows a bend
 * and marks threads; 3 makes 2D drawings. The page goes on with an older one as far as that one
 * reaches (`bridgeFor`, `DRAWS_FROM`).
 */
export const BRIDGE_VERSION = 3;
/** The first add-in that can make a drawing. */
export const DRAWS_FROM = 3;
/** The oldest add-in the page still talks to. */
export const OLDEST_BRIDGE = 1;

/** Which add-in these steps need: an older one refuses a kind of shape it has never heard of. */
export const bridgeFor = (steps: readonly SolidStep[]): number =>
  steps.some(
    (s) =>
      s.do === 'repeat_curve' ||
      s.do === 'thread' ||
      (s.do === 'hole' && s.thread) ||
      ((s.do === 'pull' || s.do === 'cut') && 'pieces' in s.outline),
  )
    ? 2
    : 1;

/** What the self-test's drawing is called among its results. */
export const SELF_TEST_DRAWING = 'drawing';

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
  /** `threads`: some are marked on the part, which its shape doesn't show. */
  shape: z.object({
    key: z.string(),
    name: z.string(),
    size: z.number().int(),
    threads: z.boolean(),
  }),
  /** `sizes`: how many of them SolidWorks took. */
  draw: z.object({ sizes: z.number().int(), notes: Notes }),
  collect: z.object({
    files: z
      .array(
        z.object({ key: z.string(), role: FileRole, name: z.string(), size: z.number().int() }),
      )
      .max(60),
  }),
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
  /** The open part as a STEP file, which `upload` then sends: COAL works its drawing out from it. */
  shape: object;
  /**
   * Makes the drawing of the open part, in a new window. A part that has no file yet is saved first:
   * SolidWorks draws only what has one.
   */
  draw: { project: string; design: string; plan: DrawingPlan };
  /**
   * Saves the open part, and makes its STEP and a picture, and the PDF of its drawing if it has one:
   * what `upload` then sends.
   */
  collect: { project: string; design: string };
  /** Sends one collected file to a one-time link the page was given. */
  upload: { key: string; url: string; headers: Record<string, string> };
  /** Puts a version's files in COAL's folder on this computer and opens the part. */
  open: {
    project: string;
    design: string;
    version: number;
    files: { name: string; url: string }[];
  };
  /**
   * Builds the sample parts, measures each and closes it without saving. `drawing`: what to draw of
   * one of them. It is answered as one more part, `SELF_TEST_DRAWING`.
   */
  selfTest: {
    parts: ({ key: string; name: string } & PartToBuild)[];
    drawing?: { of: string; plan: DrawingPlan };
  };
  log: object;
}
