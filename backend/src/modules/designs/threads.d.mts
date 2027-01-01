import type { Groove, OutlinePiece, ThreadFacts, ThreadToCut } from '@coal/shared';

/** A groove with its outline closed over its mouth, and the same place by place. */
export interface GrooveForWorker {
  groove: Groove;
  outline: OutlinePiece[];
  sides: (readonly [number, number])[];
}
/**
 * A thread as the builder hands it over (`toWorker`). `fromFloor`: its groove the other way round, for where its hole
 * is told from its floor.
 */
export type ThreadForWorker = ThreadToCut &
  Partial<GrooveForWorker> & { fromFloor?: GrooveForWorker };

/** Every thread that is told, where it is on the finished part, in the order they are cut. */
export function findThreads(
  part: unknown,
  told: ThreadForWorker[],
  more: { taken: string[]; mostTurns: number },
): object[];

/** The part with these threads cut, what became of each, and what was wrong with those that failed. */
export function cutThreads(
  part: unknown,
  threads: object[],
  withinMs: number,
): { part: unknown; facts: ThreadFacts[]; faults: string[] };
