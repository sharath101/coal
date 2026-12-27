import type { ViewFrom } from '@coal/shared';

/** A part's surface in triangles, as the CAD kernel gives it. */
export interface PartMesh {
  vertices: ArrayLike<number>;
  normals: ArrayLike<number>;
  triangles: ArrayLike<number>;
}

/** The part as a picture (a PNG file). `axes: false` leaves out the X, Y and Z in its corner. */
export function drawPart(mesh: PartMesh, look: ViewFrom, options?: { axes?: boolean }): Buffer;
