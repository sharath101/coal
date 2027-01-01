import { solveDesign } from './check';
import { drawingOf } from './drawing-rules';
import { SAMPLE_DESIGNS } from './samples';
import { SAMPLE_SHAPES } from './sample-shapes';
import type { PartShape } from './shape';
import { threadsOf } from './threads';

/** The part the tests read when they need any round one. */
export const SAMPLE_SHAPE = SAMPLE_SHAPES.grip;

/**
 * The drawings the add-in's self-test makes: of a round part, of one that is not, and of one with threads. Its
 * threads are only told here, and really cut where it is drawn: the drawing is the same (backend/test/add-in.test.ts).
 * `shapes`: these parts as they were read just now, for whoever writes them anew.
 */
export const sampleDrawings = (
  shapes: Readonly<Record<keyof typeof SAMPLE_SHAPES, PartShape>> = SAMPLE_SHAPES,
) =>
  (['grip', 'sunk-plate', 'tapped-plate'] as const).map((of) => {
    const { recipe, facts } = SAMPLE_DESIGNS.find((s) => s.key === of)!;
    const solved = solveDesign(recipe);
    const threads = solved.ok ? threadsOf(solved.steps, shapes[of], facts.threads) : [];
    return { of, plan: drawingOf(shapes[of], { threads }) };
  });
