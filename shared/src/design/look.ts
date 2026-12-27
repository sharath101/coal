import { z } from 'zod';
import { FACES, type Face } from './steps';

/**
 * From which side COAL draws a part as a picture (docs/designs.md#working-from-a-picture): the side
 * the designer's own picture shows it from, so that the two can be compared. It is told by what can
 * be seen there, in the directions of the part's own frame.
 */
export const DesignLook = z.object({
  /** The faces in view, the one seen most of first. */
  faces: z.array(z.enum(FACES)).min(1).max(3),
  /** The way that is up on the picture. */
  up: z.enum(FACES),
});
export type DesignLook = z.infer<typeof DesignLook>;

type Way = [number, number, number];
/** The way from the part to the viewer, and the way that is up on the picture. */
export interface ViewFrom {
  from: Way;
  up: Way;
}

/** How much the viewer stands towards each face in view, by how many there are. */
const TOWARDS: Readonly<Record<number, readonly number[]>> = {
  1: [1],
  2: [1, 0.6],
  3: [1, 0.7, 0.5],
};

const wayOf = (face: Face): Way => {
  const way: Way = [0, 0, 0];
  way['XYZ'.indexOf(face[1] as string)] = face[0] === '+' ? 1 : -1;
  return way;
};

/** Null when there is no such side: a face and its opposite in view, or up towards the viewer. */
export function viewFrom({ faces, up }: DesignLook): ViewFrom | null {
  if (new Set(faces.map((f) => f[1])).size < faces.length) return null;
  if (faces.length === 1 && faces[0]?.[1] === up[1]) return null;
  const from: Way = [0, 0, 0];
  faces.forEach((face, i) => {
    wayOf(face).forEach((v, k) => (from[k]! += v * TOWARDS[faces.length]![i]!));
  });
  return { from, up: wayOf(up) };
}
