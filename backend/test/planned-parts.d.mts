type P2 = [number, number];
type Piece = { circle: P2; diameter: number } | { from: P2; to: P2; through?: P2 };

/** One thing the add-in would ask SolidWorks for, as its own tests wrote it down. */
export interface Made {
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

export function startKernel(): Promise<void>;
export function volumesOf(groups: Made[][]): number[];
