import { drawingOf } from './drawing-rules';
import { SAMPLE_SHAPES } from './sample-shapes';

/** The part the tests read when they need any round one. */
export const SAMPLE_SHAPE = SAMPLE_SHAPES.grip;

/** The drawings the add-in's self-test makes: of a round part, and of one that is not. */
export const sampleDrawings = () =>
  (['grip', 'sunk-plate'] as const).map((of) => ({ of, plan: drawingOf(SAMPLE_SHAPES[of]) }));
