import type { PartShape } from '@coal/shared';

/** What a finished part is made of. `part` is the CAD kernel's own shape. */
export function shapeOf(part: unknown): PartShape;
