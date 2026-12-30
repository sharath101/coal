/** A made-up part: its numbers, and the CAD kernel's own shape of it for any others like them. */
export interface CutPart {
  numbers: Record<string, number>;
  make: (numbers: Record<string, number>) => unknown;
}
export const ROUND_PARTS: Record<string, CutPart>;
export const OTHER_PARTS: Record<string, CutPart>;
/** Those whose threads are really cut, as designers model them. */
export const THREADED_ROUND_PARTS: Record<string, CutPart>;
export const THREADED_OTHER_PARTS: Record<string, CutPart>;
/** Parts with something in them that the drawing has no size for. */
export const NOT_ALL_SIZED: Record<string, () => unknown>;
