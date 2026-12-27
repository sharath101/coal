import type { SolidStep } from '@coal/shared';

type P2 = [number, number];
type Piece = { circle: P2; diameter: number } | { from: P2; to: P2; through?: P2 };

/** One thing the add-in would ask SolidWorks for, as its own tests wrote it down. */
export type Made =
  | {
      what: 'pull' | 'cut' | 'spin' | 'groove';
      name: string;
      plane: 'XY' | 'XZ' | 'YZ';
      level: number;
      depth: number;
      narrows: number;
      up: boolean;
      axisPoint: P2;
      axis: 'X' | 'Y' | 'Z' | null;
      outlines: Piece[][];
    }
  /** A pattern of what was made before, by its place in the list. The rest is SolidWorks' own work. */
  | {
      what: 'row' | 'turn' | 'mirror' | 'round' | 'bevel' | 'thread';
      name: string;
      of: number[];
      plane: 'XY' | 'XZ' | 'YZ' | null;
      axis: 'X' | 'Y' | 'Z' | null;
      about: P2;
      by: number;
      count: number;
      bothWays: boolean;
      flipped: boolean;
    };

export function startKernel(): Promise<void>;
export function volumesOf(made: Made[], steps: SolidStep[]): number[];
