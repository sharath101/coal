import { unit, WAYS, type Way } from './openings';
import { arcOf, type FlatFace, type PartShape, type RoundFace, type Seam } from './shape';
import { isInLine, near, plus, times, type Place3 } from './vectors';

/**
 * The small faces that take the sharpness off an edge (docs/drawings.md#what-a-drawing-has): a bevel
 * at 45 degrees, or a rounding. Designers press on a face and take its whole edge, so they often go all
 * the way round it, over its corners too: that is one size on a drawing, and not one for each piece.
 */
export interface Edge {
  f: FlatFace | RoundFace;
  kind: 'bevel' | 'round';
  /** How far a bevel goes each way, or how round a rounding is. */
  by: number;
  /** The way it runs; of a piece that goes round a corner, the way of the line it goes round. */
  along: Way;
}

const wayOf = (p: Place3): Way | undefined => WAYS.find((k) => isInLine(p[k]));
const isQuarter = (turn: number) => Math.abs(turn - 90) < 1;

/** What a face is as an edge; null when it is none. */
export function edgeOf(f: FlatFace | RoundFace): Edge | null {
  if ('looks' in f) {
    const along = WAYS.find((k) => near(f.looks[k], 0));
    if (along === undefined || wayOf(f.looks) !== undefined) return null;
    const [by, up] = WAYS.filter((k) => k !== along).map((k) => f.max[k] - f.min[k]) as [number, number]; // prettier-ignore
    return near(by, up) ? { f, kind: 'bevel', by, along } : null;
  }
  const along = wayOf(f.along);
  if (along === undefined) return null;
  if (f.kind === 'cylinder') {
    return isQuarter(f.turn) ? { f, kind: 'round', by: f.middle[1], along } : null;
  }
  const [[a, r], [b, s]] = f.ends;
  const [by, up] = [Math.abs(b - a), Math.abs(s - r)];
  if (!near(by, up)) return null;
  if (f.kind === 'cone') return { f, kind: 'bevel', by, along };
  return near(arcOf(f)?.radius ?? 0, by) ? { f, kind: 'round', by, along } : null;
}

export const isSameEdge = (a: Edge, b: Edge): boolean => a.kind === b.kind && near(a.by, b.by);

/** An edge that goes all the way round a face, in pieces that hang together. */
export interface Loop {
  wall: FlatFace;
  pieces: Edge[];
}

/** The edges that go all the way round one of these walls: its outline, or that of something in it or on it. */
export function loopsOf(
  shape: PartShape,
  walls: readonly FlatFace[],
  but: ReadonlySet<number>,
): Loop[] {
  const faces = new Map([...shape.flats, ...shape.rounds].map((f) => [f.id, f]));
  const seamsOf = new Map<number, Seam[]>();
  for (const s of shape.seams)
    for (const id of s.of) seamsOf.set(id, [...(seamsOf.get(id) ?? []), s]);
  const other = (id: number, s: Seam) => (s.of[0] === id ? s.of[1] : s.of[0]);
  const used = new Set<number>(but);
  return walls.flatMap((wall): Loop[] => {
    const way = wayOf(wall.looks);
    /** The edges that lean on this wall: the straight ones run beside it, and the others go round its corners. */
    const mine = new Map<number, Edge>();
    for (const s of seamsOf.get(wall.id) ?? []) {
      const face = faces.get(other(wall.id, s));
      const edge = face && !used.has(face.id) ? edgeOf(face) : null;
      const goesRound = !!face && 'along' in face && face.kind !== 'cylinder';
      if (edge && (edge.along === way) === goesRound) mine.set(edge.f.id, edge);
    }
    /** The pieces beside one, once for each line they meet in. */
    const beside = (e: Edge) =>
      (seamsOf.get(e.f.id) ?? []).flatMap((s) => {
        const next = mine.get(other(e.f.id, s));
        return next && isSameEdge(next, e) ? [next] : [];
      });
    const left = new Set(mine.values());
    return [...left].flatMap((first): Loop[] => {
      if (!left.delete(first)) return [];
      const pieces = [first];
      for (const e of pieces)
        for (const next of beside(e)) if (left.delete(next)) pieces.push(next);
      // It closes when each piece goes on into another at both its ends.
      if (pieces.length < 2 || pieces.some((e) => beside(e).length < 2)) return [];
      for (const e of pieces) used.add(e.f.id);
      return [{ wall, pieces }];
    });
  });
}

/** An edge that goes round something round in one piece: at the top of a boss, or at its foot. */
export const isHoop = (e: Edge): boolean =>
  'turn' in e.f && e.f.kind !== 'cylinder' && e.f.turn > 359;

/** Where on a hoop its profile is seen from a side: half-way up it, on one side of the line it goes round. */
export function onHoop(f: RoundFace, along: Way, across: Place3, [at, r] = f.middle): Place3 {
  const foot = plus(f.on, times(unit(along), -f.on[along]));
  return plus(plus(foot, times(unit(along), at * f.along[along])), times(across, r));
}
