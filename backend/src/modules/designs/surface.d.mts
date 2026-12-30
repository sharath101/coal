/** A surface in small flat pieces: three numbers a corner, three corners a piece. */
export interface FlatPieces {
  vertices: ArrayLike<number>;
  triangles: ArrayLike<number>;
}

/** Whether the surface that is shown is the part's own: closed, and holding as much as the part. */
export function shownWhole(mesh: FlatPieces, volume: number): boolean;
