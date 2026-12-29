import { cross, dot, near, plus, SAME, times, type Place3 } from './vectors';

/**
 * What a finished part is made of, as COAL reads it from its STEP file (`read-shape.mjs` in the
 * backend), and how a round part is told from it. It is the shape alone, so a part drawn by hand in
 * SolidWorks is read as one that COAL built. Lengths are millimetres in the part's own frame.
 */
/** A face that turns round a line: a shaft or a hole, a taper, a rounded edge. */
export interface RoundFace {
  kind: 'cylinder' | 'cone' | 'ring' | 'ball';
  /** The material is on its inside, as on a shaft. A hole's face is not. */
  outside: boolean;
  /** A place on the line it turns round, and the way that line runs. */
  on: Place3;
  along: Place3;
  /** Its profile beside that line, end to end: how far along the line, and how far from it. */
  ends: [[number, number], [number, number]];
  middle: [number, number];
  /** How far round it goes, in degrees: a whole hole is 360, a groove is not. */
  turn: number;
}

export interface FlatFace {
  looks: Place3;
  /** How far it is from the part's own middle point, the way it looks. */
  at: number;
  /** Its round edges. */
  rings: { middle: Place3; radius: number }[];
}

export interface PartShape {
  min: Place3;
  max: Place3;
  volumeMm3: number;
  /** Bodies that don't touch. */
  pieces: number;
  rounds: RoundFace[];
  flats: FlatFace[];
  /** Faces that are neither: free forms. */
  others: number;
  /** Where straight edges end. */
  corners: Place3[];
}

/** One view to draw: which way of the part is to the right, and which is up. */
export interface ViewToDraw {
  right: Place3;
  up: Place3;
  /** A place on the cut: what is in front of it is taken away first. */
  cut?: Place3;
}

/** The exact lines of a view, in the part's own millimetres from its own middle point. */
export interface ViewLines {
  lines: [number, number][][];
  /** The faces the cut made, each as its outline and then its holes. */
  hatched: [number, number][][][];
}

/** A place on the profile of a round part: how far from its left end, and from its middle line. */
export interface ProfileSpot {
  at: number;
  r: number;
}

/** One face of a round part, from left to right on the sheet. */
export interface RoundBand {
  kind: 'straight' | 'taper' | 'arc';
  outside: boolean;
  from: ProfileSpot;
  to: ProfileSpot;
  /** Of an arc: a place half-way, and its own radius. */
  middle: ProfileSpot;
  radius?: number;
}

/** A round part: anything a lathe can make, whatever else is then cut into it. */
export interface RoundPart {
  /** The way it lies on the sheet: along its middle line to the right, and up. */
  right: Place3;
  up: Place3;
  /** Its left end, on the middle line. */
  start: Place3;
  long: number;
  /** How far its outside is from the middle line at most. */
  widest: number;
  bands: RoundBand[];
  /** Flat faces square to the middle line, with their round edges. */
  walls: { at: number; radii: number[] }[];
  /** The faces that don't turn round the middle line. */
  rest: { rounds: RoundFace[]; flats: FlatFace[]; others: number };
}

/** The ways a middle line can run, and how the part then lies on the sheet: as in SolidWorks' own front or right view, or the front one turned a quarter round. */
const LIES: readonly { along: Place3; right: Place3; up: Place3 }[] = [
  { along: [1, 0, 0], right: [1, 0, 0], up: [0, 1, 0] },
  { along: [0, 1, 0], right: [0, 1, 0], up: [-1, 0, 0] },
  { along: [0, 0, 1], right: [0, 0, -1], up: [0, 1, 0] },
];

/** The radius of the circle through three places of a profile. */
function radiusThrough(a: ProfileSpot, b: ProfileSpot, c: ProfileSpot): number {
  const far = (p: ProfileSpot, q: ProfileSpot) => Math.hypot(p.at - q.at, p.r - q.r);
  const [x, y, z] = [far(a, b), far(b, c), far(c, a)];
  const s = (x + y + z) / 2;
  const area = Math.sqrt(Math.max(s * (s - x) * (s - y) * (s - z), 0));
  return area < 1e-9 ? Infinity : (x * y * z) / (4 * area);
}

/** Bands that run on into each other, though something was cut into them half-way: one face again. */
function runOn(bands: RoundBand[], walls: RoundPart['walls']): RoundBand[] {
  const kept: RoundBand[] = [];
  const isWall = (s: ProfileSpot) =>
    walls.some((w) => near(w.at, s.at) && w.radii.some((r) => near(r, s.r)));
  for (const band of [...bands].sort((a, b) => a.from.at - b.from.at || a.to.at - b.to.at)) {
    const before = kept.findLast((k) => k.outside === band.outside);
    const goesOn =
      before?.kind === 'straight' &&
      band.kind === 'straight' &&
      near(before.to.r, band.from.r) &&
      (band.from.at <= before.to.at + SAME || !(isWall(before.to) || isWall(band.from)));
    if (goesOn) before.to = band.to.at > before.to.at ? band.to : before.to;
    else kept.push({ ...band });
  }
  return kept;
}

/**
 * The part as a round one, or null when it is none. It is round when its outside turns round one
 * line from end to end, as wide as the part itself: a plate with a hole in it is not, a handle with
 * grooves in it is.
 */
export function roundPartOf(shape: PartShape): RoundPart | null {
  if (shape.pieces !== 1) return null;
  for (const { along, right, up } of LIES) {
    const toViewer = cross(right, up);
    const [least, most] = [shape.min, shape.max];
    const middle: Place3 = [0, 1, 2].map((k) => (least[k]! + most[k]!) / 2) as Place3;
    const wide = [up, toViewer].map((way) => Math.abs(dot(most, way) - dot(least, way))) as [
      number,
      number,
    ];
    if (!near(wide[0], wide[1])) continue;
    const ends = [dot(least, right), dot(most, right)].sort((a, b) => a - b) as [number, number];
    const long = ends[1] - ends[0];
    const start = plus(middle, times(right, ends[0] - dot(middle, right)));
    /** How far a line is from the part's middle line. */
    const off = (p: Place3) =>
      Math.hypot(dot(p, up) - dot(middle, up), dot(p, toViewer) - dot(middle, toViewer));

    const turnsWith = (f: RoundFace) => off(f.on) < SAME && near(Math.abs(dot(f.along, along)), 1);
    const mine = shape.rounds.filter(turnsWith);
    const square = (f: FlatFace) => near(Math.abs(dot(f.looks, right)), 1);
    const walls = shape.flats.filter(square).map((f) => ({
      at: f.at * dot(f.looks, right) - ends[0],
      radii: f.rings.filter((r) => off(r.middle) < SAME).map((r) => r.radius),
    }));
    const bands = runOn(
      mine.map((f): RoundBand => {
        // Along its own line a face counts from the part's middle point; here from the left end.
        const way = dot(f.along, right);
        const spot = ([at, r]: [number, number]) => ({ at: at * way - ends[0], r });
        const [a, b] = [spot(f.ends[0]), spot(f.ends[1])];
        const [from, to] = a.at <= b.at ? [a, b] : [b, a];
        const half = spot(f.middle);
        const kind = f.kind === 'cylinder' ? 'straight' : f.kind === 'cone' ? 'taper' : 'arc';
        return {
          kind,
          outside: f.outside,
          from,
          to,
          middle: half,
          ...(kind === 'arc' && { radius: radiusThrough(from, half, to) }),
        };
      }),
      walls,
    );
    const outside = bands.filter((b) => b.outside);
    const widest = Math.max(0, ...outside.flatMap((b) => [b.from.r, b.to.r, b.middle.r]));
    if (!near(widest * 2, wide[0])) continue;
    // From end to end: where one face stops, the next starts, or a wall stands between them.
    const first = outside[0]!;
    const last = outside.reduce((a, b) => (b.to.at > a.to.at ? b : a));
    const whole =
      near(first.from.at, 0) &&
      near(last.to.at, long) &&
      outside.every((b, i) => i === 0 || near(outside[i - 1]!.to.at, b.from.at));
    if (!whole) continue;
    return {
      right,
      up,
      start,
      long,
      widest,
      bands,
      walls,
      rest: {
        rounds: shape.rounds.filter((f) => !turnsWith(f)),
        flats: shape.flats.filter((f) => !square(f)),
        others: shape.others,
      },
    };
  }
  return null;
}
