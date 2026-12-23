import { z } from 'zod';
import { BuiltFacts } from './compare';
import { OpenPart } from './open-part';
import type { SolidStep } from './steps';

/**
 * What COAL's page in the SolidWorks panel may ask of the add-in, and what the add-in answers
 * (docs/solidworks.md#how-it-is-built). The add-in knows these actions and no others: it can build
 * shapes, read the open part, and move a design's files. Each question carries an id, and its
 * answer the same one: `{ id, ok: true, result }` or `{ id, ok: false, error }`.
 */

/** Raised when a question or an answer changes, so an old add-in can say it must be updated. */
export const BRIDGE_VERSION = 1;

/** Where a part in no project is kept on the designer's computer, in place of a project's code. */
export const TEST_PARTS_FOLDER = 'Test parts';

const FileRole = z.enum(['native', 'step', 'drawing', 'picture']);

export const BRIDGE_ANSWERS = {
  hello: z.object({ bridge: z.number().int(), addIn: z.string(), solidworks: z.string() }),
  openPart: z.object({ part: OpenPart.nullable() }),
  build: z.object({ facts: BuiltFacts }),
  change: z.object({ steps: z.number().int() }),
  undo: z.object({ steps: z.number().int() }),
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
      z.object({ key: z.string(), facts: BuiltFacts.nullable(), error: z.string().nullable() }),
    ),
  }),
  log: z.object({ text: z.string() }),
} as const;

export type BridgeAction = keyof typeof BRIDGE_ANSWERS;
export type BridgeAnswer<A extends BridgeAction> = z.infer<(typeof BRIDGE_ANSWERS)[A]>;

export interface BridgeQuestions {
  hello: object;
  openPart: object;
  /** A new part, in a new window. `designId` and `proposal` are kept in the part, so it is known again. */
  build: {
    name: string;
    designId: string;
    proposal: number;
    steps: SolidStep[];
    /** How much each step should add or take away, from COAL's own build. */
    volumes: number[];
  };
  /** Onto the open part: all of it, or none if a step fails. */
  change: { steps: SolidStep[]; dimensions: { dimension: string; to: number }[] };
  /** Takes the last change back at once. */
  undo: object;
  /** Saves the open part, and makes its STEP and a picture: what `upload` then sends. */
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
  /** Builds the sample parts, measures each and closes it without saving. */
  selfTest: { parts: { key: string; name: string; steps: SolidStep[]; volumes: number[] }[] };
  log: object;
}
