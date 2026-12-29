import type { PartShape, ViewLines, ViewToDraw } from '@coal/shared';

/** What a finished part is made of. `part` is the CAD kernel's own shape. */
export function shapeOf(part: unknown): PartShape;
/** The exact lines of one view of it. */
export function viewLines(part: unknown, view: ViewToDraw): ViewLines;
