import type { Face, Plane, SolidStep } from '@coal/shared';

type P2 = [number, number];
type Piece = { circle: P2; diameter: number } | { from: P2; to: P2; through?: P2 };

/** One thing the add-in would ask SolidWorks for, as its own tests wrote it down. */
export type Made =
  | {
      what: 'pull' | 'cut' | 'spin' | 'groove';
      name: string;
      plane: Plane;
      level: number;
      depth: number;
      narrows: number;
      up: boolean;
      axisPoint: P2;
      axis: 'X' | 'Y' | 'Z' | null;
      outlines: Piece[][];
    }
  /** The groove of a thread, as `ThreadCut` in shared/ tells it: drawn on a plane through its line, and wound round that. */
  | {
      what: 'thread cut';
      name: string;
      plane: Plane;
      level: number;
      way: Face;
      about: number;
      from: number;
      lead: number;
      long: number;
      left: boolean;
      outlines: Piece[][];
    }
  /** A pattern of what was made before, by its place in the list. The rest is SolidWorks' own work. */
  | {
      what: 'row' | 'turn' | 'mirror' | 'round' | 'bevel' | 'thread';
      name: string;
      of: number[];
      plane: Plane | null;
      axis: 'X' | 'Y' | 'Z' | null;
      about: P2;
      by: number;
      count: number;
      bothWays: boolean;
      flipped: boolean;
    };

/** How much a step or a thread added or took away, and the middle of that: no place where it is nothing. */
export interface Did {
  volume: number;
  middle: number[];
}

export function startKernel(): Promise<void>;
/** `part`: the CAD kernel's own shape. */
export function makePlanned(
  made: Made[],
  steps: SolidStep[],
  threads: readonly { name: string }[],
): { steps: Did[]; threads: Did[]; part: unknown };
