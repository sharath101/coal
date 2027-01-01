import type { SolidStep } from '@coal/shared';

/** A made-up part: its numbers, and the CAD kernel's own shape of it for any others like them. */
export interface CutPart {
  numbers: Record<string, number>;
  make: (numbers: Record<string, number>) => unknown;
}
export const ROUND_PARTS: Record<string, CutPart>;
export const OTHER_PARTS: Record<string, CutPart>;
/** A head with a channel across its bore: no square goes in there. */
export const CHANNELLED: CutPart;
/** Those whose threads are really cut, as designers model them. */
export const THREADED_ROUND_PARTS: Record<string, CutPart>;
export const THREADED_OTHER_PARTS: Record<string, CutPart>;
/** Those whose threads COAL cuts itself: the part before that, and the steps that tell of them. */
export interface ThreadedPart extends CutPart {
  before: (numbers: Record<string, number>) => unknown;
  steps: (numbers: Record<string, number>) => SolidStep[];
  /** The numbers that its thread hangs on. */
  ofThread: string[];
}
export const COAL_THREADED: Record<string, ThreadedPart>;
/** Parts with through holes that are tapped from one of two sides, each of which has a view anyway. */
export const TAPPED_FROM: Record<
  string,
  (behind: boolean) => { part: unknown; steps: SolidStep[] }
>;
/** A disc with three blind holes in its left end, alike but that one of them is tapped. */
export function oneTapped(): { part: unknown; steps: SolidStep[] };
/** A shaft with nothing cut into it yet, along X from its left end. */
export function plainShaft(long: number, wide: number, head?: number): unknown;
/** A rod with a coarse thread at one end that COAL cut, and a finer one that a designer has cut into the other since. */
export function finerAtOtherEnd(): unknown;
/** A knob with a stub that has a thread of two starts, each of which goes round it by about half a turn. */
export function shortThread(): unknown;
/** How much memory the engine holds, in bytes. */
export function heldByEngine(): number;
/** Parts with something in them that the drawing has no size for. */
export const NOT_ALL_SIZED: Record<string, () => unknown>;
