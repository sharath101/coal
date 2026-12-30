export interface Dice {
  chance(share: number): boolean;
  one<T>(all: readonly T[]): T;
  half(from: number, to: number): number;
}
export function diceOf(start: number): Dice;

export interface MadeUpPart {
  pieces: { to: [number, number]; via?: [number, number] }[];
  /** What its drawing has to say. */
  says: {
    lengths: number[];
    depths: number[];
    diameters: number[];
    edges: { count: number; size: number; what: 'radius' | 'bevel' };
    hollow: boolean;
  };
}
export function madeUpPart(dice: Dice): MadeUpPart;
/** The CAD kernel's own shape. */
export function turned(part: MadeUpPart, how?: { halves?: boolean }): unknown;
export function throughFile(part: unknown): Promise<unknown>;
export function areaOf(loops: [number, number][][]): number;
export function cutCorner(): unknown;
export function hidden(): { shaft: unknown; plate: unknown };
/** One ball head on a shaft along X, written down in several ways: 35 long, its ball 10 wide and its shaft 6. */
export function ballHeads(): {
  /** Where the poles of its ball are. */
  name: string;
  whole: unknown;
  halves: unknown;
  /** With a hole across the middle of the ball. */
  crossed: unknown;
}[];
/** A shaft 8 long and so wide by half, with a dome at its right end. */
export function domed(r: number, high: number): { part: unknown; volume: number };
