import type { ViewLines, ViewToDraw } from '@coal/shared';

/** The lines of one view of a finished part. `part` is the CAD kernel's own shape. */
export function viewLines(part: unknown, view: ViewToDraw): ViewLines;
