import type { ThreadNumbers } from '@coal/shared';

/** The part with a thread cut into its shaft round X, with its faces made of arcs with weights or of plain curves. */
export function threadedLike(
  kind: 'arcs' | 'cubic',
  part: unknown,
  thread: ThreadNumbers & { from: number; to: number },
): unknown;
