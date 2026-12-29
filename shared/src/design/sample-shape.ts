import { drawingOf } from './drawing-rules';
import type { FlatFace, PartShape, RoundFace } from './shape';

/** A round face of a made-up part that lies along X: from one end of its profile to the other. */
export const roundFace = (
  kind: RoundFace['kind'],
  outside: boolean,
  from: [number, number],
  to: [number, number],
  middle: [number, number] = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2],
): RoundFace => ({
  kind,
  outside,
  on: [middle[0], 0, 0],
  along: [1, 0, 0],
  ends: [from, to],
  middle,
  turn: 360,
});

/** A flat face of such a part, square to X, with its round edges. */
export const wall = (looks: 1 | -1, at: number, ...radii: number[]): FlatFace => ({
  looks: [looks, 0, 0],
  at: at * looks + 0,
  rings: radii.map((radius) => ({ middle: [at, 0, 0], radius })),
});

/**
 * What COAL reads of the turned grip in samples.ts once it is built (`drawing.test.ts` in the
 * backend holds the two together), so that the panel can work out its drawing by itself.
 */
export const SAMPLE_SHAPE: PartShape = {
  min: [0, -14, -14],
  max: [48, 14, 14],
  volumeMm3: 19254.047554,
  pieces: 1,
  rounds: [
    roundFace('ring', true, [0, 13], [1, 14], [0.292893, 13.707107]),
    roundFace('cylinder', true, [1, 14], [4, 14]),
    roundFace('cone', true, [4, 14], [9, 9]),
    roundFace('cylinder', true, [9, 9], [20, 9]),
    roundFace('cylinder', true, [20, 12], [47.5, 12]),
    roundFace('cone', true, [47.5, 12], [48, 11.5]),
    roundFace('cylinder', false, [33, 4], [47.5, 4]),
    roundFace('cone', false, [47.5, 4], [48, 4.5]),
  ],
  flats: [wall(-1, 0, 13), wall(-1, 20, 9, 12), wall(1, 33, 4), wall(1, 48, 4.5, 11.5)],
  others: 0,
  corners: [],
};

/** The drawing the add-in's self-test makes of the grip. */
export const SAMPLE_DRAWING = { of: 'grip', plan: drawingOf(SAMPLE_SHAPE) } as const;
