import { z } from 'zod';
import { cross, dot, isInLine, near, plus, SAME, times, type Place3 } from './vectors';

/**
 * What a finished part is made of, as COAL reads it from its STEP file (`read-shape.mjs` in the
 * backend), and how a round part is told from it. It is the shape alone, so a part drawn by hand in
 * SolidWorks is read as one that COAL built. Lengths are millimetres in the part's own frame.
 */
const Place = z.tuple([z.number(), z.number(), z.number()]);
/** The number a face goes by, and the box it lies in. */
const Reach = { id: z.number().int(), min: Place, max: Place };

/** A face that turns round a line: a shaft or a hole, a taper, a rounded edge, a barrel. */
export const RoundFace = z.object({
  ...Reach,
  kind: z.enum(['cylinder', 'cone', 'ring', 'ball']),
  /** The material is on its inside, as on a shaft. A hole's face is not. */
  outside: z.boolean(),
  /** A place on the line it turns round, and the way that line runs. */
  on: Place,
  along: Place,
  /** From that line to the face's own middle: which corner a face is that goes only part of the way round. */
  side: Place,
  /** Its profile beside that line, end to end: how far along the line, and how far from it. */
  ends: z.tuple([z.tuple([z.number(), z.number()]), z.tuple([z.number(), z.number()])]),
  middle: z.tuple([z.number(), z.number()]),
  /** How far round it goes, in degrees: a whole hole is 360, a groove is not. */
  turn: z.number(),
});
export type RoundFace = z.infer<typeof RoundFace>;

export const FlatFace = z.object({
  ...Reach,
  looks: Place,
  /** How far it is from the part's own middle point, the way it looks. */
  at: z.number(),
  /** Its round edges. */
  rings: z.array(z.object({ middle: Place, radius: z.number() })),
});
export type FlatFace = z.infer<typeof FlatFace>;

/** Where two faces meet. */
export const Seam = z.object({
  of: z.tuple([z.number().int(), z.number().int()]),
  runs: z.enum(['line', 'ring', 'other']),
  from: Place,
  to: Place,
  /** One runs on into the other without a corner. */
  smooth: z.boolean(),
  /** They stand in front of each other there, as two walls of a pocket do. */
  inner: z.boolean(),
});
export type Seam = z.infer<typeof Seam>;

/** A face that is neither flat nor turned. One of a thread that is really cut winds round a line. */
export const OtherFace = z.object({
  ...Reach,
  winds: z
    .object({
      on: Place,
      along: Place,
      /** The way its turns are counted from, square to the line. */
      zero: Place,
      /** How far along the line it gets in one turn; below nothing when it is left-handed. */
      pitch: z.number(),
      /** From where to where along the line it goes. */
      reach: z.tuple([z.number(), z.number()]),
      /**
       * Its edges that wind: how far from the line each is, and where in a turn it stands beside the
       * others, as a share of the pitch. A small piece of a thread may have none.
       */
      edges: z.array(z.tuple([z.number(), z.number()])),
      /**
       * How near to the line it gets, and how far from it. Its edges alone don't tell: a groove with a
       * round bottom is deepest between them.
       */
      off: z.tuple([z.number(), z.number()]).optional(),
    })
    .optional(),
});
export type OtherFace = z.infer<typeof OtherFace>;

export const PartShape = z.object({
  min: Place,
  max: Place,
  volumeMm3: z.number(),
  /** Bodies that don't touch. */
  pieces: z.number().int(),
  rounds: z.array(RoundFace),
  flats: z.array(FlatFace),
  /** Faces that are neither: free forms, and the sides of a cut thread. */
  others: z.array(OtherFace),
  seams: z.array(Seam),
  /** Where straight edges end. */
  corners: z.array(Place),
});
export type PartShape = z.infer<typeof PartShape>;

/**
 * A thread on the part: a mark, which the shape itself doesn't show. The add-in reads it from
 * SolidWorks, and of a part COAL built it is known.
 */
export const PartThread = z.object({
  /** As it is written: M8 x 1.25. A mark that also says how much stays plain has the longest. */
  name: z.string().trim().min(1).max(80),
  /** The round edge it is told from: where its shaft or its hole has the full width, behind a point or a bevel. */
  middle: Place,
  radius: z.number(),
  /** How long it is; null when it goes as far as what it is on. */
  long: z.number().nullable(),
  /** How much stays plain before it begins. */
  skip: z.number().optional(),
  /** Both count from the end of its shaft, over a point or a bevel there. Those of a mark count from that edge. */
  fromEnd: z.literal(true).optional(),
  /** The ends of the wall that its steps cut its hole into: on its line there can be another, which stays plain. */
  on: z.tuple([Place, Place]).optional(),
});
export type PartThread = z.infer<typeof PartThread>;

/**
 * A thread that COAL built the part with, and that SolidWorks has neither cut nor marked there: what a drawing calls it,
 * and the round edge it would start at. Null where it starts at none, as on a round side.
 */
export const MissingThread = PartThread.pick({ name: true }).extend({
  middle: Place.nullable(),
  radius: z.number().nullable(),
});
export type MissingThread = z.infer<typeof MissingThread>;

const Flat = z.tuple([z.number(), z.number()]);
/**
 * How the part looks from one side: which way of it is to the right and which is up, and the lines
 * that are seen, in the part's own millimetres from its own middle point.
 */
export const SeenView = z.object({
  right: Place,
  up: Place,
  /** A place on the cut: what is in front of it is taken away first. */
  cut: Place.optional(),
  lines: z.array(z.array(Flat)),
  /** The faces the cut made, each as its outline and then its holes. */
  hatched: z.array(z.array(z.array(Flat))),
});
export type SeenView = z.infer<typeof SeenView>;
export type ViewToDraw = Pick<SeenView, 'right' | 'up' | 'cut'>;
export type ViewLines = Pick<SeenView, 'lines' | 'hatched'>;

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

/** One of the ways a round part can lie on the sheet, and SolidWorks' own view that shows it so. */
export interface Lie {
  up: Place3;
  name: '*Front' | '*Right' | '*Top';
  turned: number;
}

/** A round part: anything a lathe can make, whatever else is then cut into it. */
export interface RoundPart {
  /** The way it lies on the sheet: along its middle line to the right, and up. */
  right: Place3;
  up: Place3;
  /** The two ways it can lie, a quarter round from each other: the first is SolidWorks' own front. */
  lies: readonly [Lie, Lie];
  /** Its left end, on the middle line. */
  start: Place3;
  long: number;
  /** How far its outside is from the middle line at most. */
  widest: number;
  bands: RoundBand[];
  /** Flat faces square to the middle line, with their round edges. */
  walls: { at: number; radii: number[] }[];
  /** The faces that turn round the middle line, and the walls that end on them. */
  own: ReadonlySet<number>;
}

/** The ways a middle line can run, and how the part then lies on the sheet. */
const LIES: readonly { right: Place3; lies: readonly [Lie, Lie] }[] = [
  {
    right: [1, 0, 0],
    lies: [
      { up: [0, 1, 0], name: '*Front', turned: 0 },
      { up: [0, 0, -1], name: '*Top', turned: 0 },
    ],
  },
  {
    right: [0, 1, 0],
    lies: [
      { up: [-1, 0, 0], name: '*Front', turned: -90 },
      { up: [0, 0, 1], name: '*Right', turned: -90 },
    ],
  },
  {
    right: [0, 0, -1],
    lies: [
      { up: [0, 1, 0], name: '*Right', turned: 0 },
      { up: [-1, 0, 0], name: '*Top', turned: -90 },
    ],
  },
];

/** The middle and the radius of the circle through three places of a profile; null when they lie on a line. */
export function circleOfProfile(
  a: ProfileSpot,
  b: ProfileSpot,
  c: ProfileSpot,
): { at: number; r: number; radius: number } | null {
  const [x1, y1] = [b.at - a.at, b.r - a.r];
  const [x2, y2] = [c.at - a.at, c.r - a.r];
  const d = 2 * (x1 * y2 - y1 * x2);
  if (Math.abs(d) < 1e-9) return null;
  const [p, q] = [x1 * x1 + y1 * y1, x2 * x2 + y2 * y2];
  const [x, y] = [(y2 * p - y1 * q) / d, (x1 * q - x2 * p) / d];
  return { at: a.at + x, r: a.r + y, radius: Math.hypot(x, y) };
}

const spotOf = ([at, r]: readonly [number, number]): ProfileSpot => ({ at, r });
const kindOf = (f: RoundFace): RoundBand['kind'] =>
  f.kind === 'cylinder' ? 'straight' : f.kind === 'cone' ? 'taper' : 'arc';
/** The circle a round face's profile is a piece of; null when it is straight. */
export const arcOf = ({ ends: [a, b], middle }: RoundFace) =>
  circleOfProfile(spotOf(a), spotOf(middle), spotOf(b));

type Side = Pick<RoundBand, 'kind' | 'from' | 'to' | 'middle'>;
const circleOfSide = (b: Side) =>
  b.kind === 'arc' ? circleOfProfile(b.from, b.middle, b.to) : null;

/**
 * How near to the middle line a side of the outline gets, and how far from it. An arc is widest, or
 * narrowest, where it is level with the middle of its own circle: a ball head is that well before or
 * after its half-way.
 */
export function reachOf(b: Side): { least: number; most: number } {
  const all = [b.from.r, b.to.r, b.middle.r];
  const circle = circleOfSide(b);
  if (circle && circle.at > b.from.at + SAME && circle.at < b.to.at - SAME) {
    all.push(circle.r + (b.middle.r > circle.r ? circle.radius : -circle.radius));
  }
  return { least: Math.min(...all), most: Math.max(...all) };
}

/** How far from the middle line a side of the outline is, at a place along the part. */
export function radiusAt(b: Side, at: number): number {
  const circle = circleOfSide(b);
  if (!circle) {
    return b.from.r + ((at - b.from.at) / (b.to.at - b.from.at || 1)) * (b.to.r - b.from.r);
  }
  const off = Math.sqrt(Math.max(0, circle.radius ** 2 - (at - circle.at) ** 2));
  return circle.r + (b.middle.r > circle.r ? off : -off);
}

/** The way a round face looks, at its own middle: away from its line or towards it, and along it when it is slanted. */
export function looksOf(f: RoundFace): Place3 {
  const [[a, r], [b, s]] = f.ends;
  const arc = f.kind === 'cylinder' || f.kind === 'cone' ? null : arcOf(f);
  // Square to its profile: of an arc that is straight away from the middle of its circle.
  const [along, out] = arc ? [f.middle[0] - arc.at, f.middle[1] - arc.r] : [r - s, b - a];
  const sign = out >= 0 === f.outside ? 1 : -1;
  const long = Math.hypot(along, out) || 1;
  return plus(times(f.along, (sign * along) / long), times(f.side, (sign * out) / long));
}

/** Two pieces of one arc, the second going on where the first ends. */
function isOneArc(a: RoundBand, b: RoundBand): boolean {
  if (a.kind !== 'arc' || b.kind !== 'arc') return false;
  if (!near(a.to.at, b.from.at) || !near(a.to.r, b.from.r)) return false;
  const [p, q] = [a, b].map((o) => circleOfProfile(o.from, o.middle, o.to));
  return !!p && !!q && near(p.at, q.at) && near(p.r, q.r) && near(p.radius, q.radius);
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
    // The same face in pieces, one beside the other round the part.
    const again = kept.some(
      (k) =>
        k.outside === band.outside &&
        k.kind === band.kind &&
        near(k.from.at, band.from.at) &&
        near(k.to.at, band.to.at) &&
        near(k.from.r, band.from.r) &&
        near(k.to.r, band.to.r),
    );
    if (again) continue;
    if (goesOn) before.to = band.to.at > before.to.at ? band.to : before.to;
    else if (before && isOneArc(before, band)) {
      // A groove that is written as two halves: half-way is where they meet, or as good as that.
      const half = before.to;
      Object.assign(before, { to: band.to, middle: half });
    } else kept.push({ ...band });
  }
  return kept;
}

/**
 * The part as a round one, or null when it is none. It is round when its outside turns round one
 * line from end to end, that line goes through it, and nothing stands out further than that: a plate
 * with a hole in it is not, nor is a curved cage, a handle with grooves and flats in it is.
 */
export function roundPartOf(shape: PartShape): RoundPart | null {
  if (shape.pieces !== 1) return null;
  for (const { right, lies } of LIES) {
    const [{ up }] = lies;
    const toViewer = cross(right, up);
    const turnsAlong = shape.rounds.filter((f) => isInLine(dot(f.along, right)));
    // Its middle line is the one its widest outside face turns round.
    const widthOf = (f: RoundFace) => {
      const [from, to] = [spotOf(f.ends[0]), spotOf(f.ends[1])];
      return reachOf({ kind: kindOf(f), from, to, middle: spotOf(f.middle) }).most;
    };
    const [widestFace] = turnsAlong
      .filter((f) => f.outside)
      .sort((a, b) => widthOf(b) - widthOf(a));
    if (!widestFace) continue;
    const { on } = widestFace;
    /** How far a line is from the part's middle line. */
    const off = (p: Place3) => Math.hypot(dot(p, up) - dot(on, up), dot(p, toViewer) - dot(on, toViewer)); // prettier-ignore

    const ends = [dot(shape.min, right), dot(shape.max, right)].sort((a, b) => a - b) as [
      number,
      number,
    ];
    const long = ends[1] - ends[0];
    const start = plus(on, times(right, ends[0] - dot(on, right)));
    const all = turnsAlong.filter((f) => off(f.on) < SAME);
    /** Whether something of the part stands round this face, further out: it is in a groove cut into an end. */
    const isUnder = (f: RoundFace, g: RoundFace) =>
      g.ends[0][0] < f.middle[0] + SAME &&
      g.ends[1][0] > f.middle[0] - SAME &&
      Math.min(g.ends[0][1], g.ends[1][1]) > Math.max(f.ends[0][1], f.ends[1][1]) + SAME;
    const inGroove = all.filter(
      (f) => f.outside && all.some((g) => g.outside && g !== f && isUnder(f, g)),
    );
    const mine = all.filter(
      (f) => !inGroove.includes(f) && (f.outside || !inGroove.some((g) => isUnder(g, f))),
    );
    const square = shape.flats.filter((f) => isInLine(dot(f.looks, right)));
    const round = square
      .map((f) => ({
        looks: f.looks,
        at: f.at * dot(f.looks, right) - ends[0],
        radii: f.rings.filter((r) => off(r.middle) < SAME).map((r) => r.radius),
      }))
      .filter((w) => w.radii.length > 0);
    // A wall in pieces, with flats or grooves cut through it, is one wall.
    const upright = [...new Set(round.map((w) => Math.round(w.at * 1e4)))].map((at) => {
      const own = round.filter((w) => Math.round(w.at * 1e4) === at);
      const radii = [...new Set(own.flatMap((w) => w.radii.map((r) => Math.round(r * 1e4) / 1e4)))];
      return { at: own[0]!.at, radii: radii.sort((a, b) => a - b) };
    });
    const bands = runOn(
      mine.map((f): RoundBand => {
        // Along its own line a face counts from the part's middle point; here from the left end.
        const way = dot(f.along, right);
        const spot = ([at, r]: [number, number]) => ({ at: at * way - ends[0], r });
        const [a, b] = [spot(f.ends[0]), spot(f.ends[1])];
        const [from, to] = a.at <= b.at ? [a, b] : [b, a];
        const middle = spot(f.middle);
        const kind = kindOf(f);
        const radius = kind === 'arc' ? circleOfProfile(from, middle, to)?.radius : undefined;
        return { kind, outside: f.outside, from, to, middle, ...(radius && { radius }) };
      }),
      upright,
    );
    // The end of a flat stands square to the line too, and its edge is round: but no face of the
    // outline begins or ends there, so nothing about the outline says where it is.
    const isOutline = (w: { at: number; radii: number[] }) =>
      bands.some((b) =>
        [b.from, b.to].some((s) => near(s.at, w.at) && w.radii.some((r) => near(r, s.r))),
      );
    const walls = upright.filter(isOutline);
    const outside = bands.filter((b) => b.outside);
    const widest = Math.max(0, ...outside.map((b) => reachOf(b).most));
    const beyond = [up, toViewer].flatMap((way) => {
      const sides = [shape.min, shape.max].map((p) => dot(p, way) - dot(on, way));
      return [-Math.min(...sides), Math.max(...sides)];
    });
    const sticksOut = beyond.some((far) => far > widest + SAME);
    // A bent part is only a piece of a round one: its middle line lies outside it.
    const isPiece = beyond.some((far) => far < SAME);
    if (sticksOut || isPiece || outside.length === 0) continue;
    // From end to end: where one face stops, the next starts, or a wall stands between them.
    const whole = outside.every((b, i) => near(b.from.at, outside[i - 1]?.to.at ?? 0));
    if (!whole || !near(outside.at(-1)!.to.at, long)) continue;
    const ended = round.filter(isOutline);
    // A piece of such a wall can be without a round edge of its own: what a thread ran out through.
    const pieces = square.filter((f) =>
      ended.some(
        (w) => near(w.at, f.at * dot(f.looks, right) - ends[0]) && dot(w.looks, f.looks) > 0,
      ),
    );
    const own = new Set([...mine, ...pieces].map((f) => f.id));
    return { right, up, lies, start, long, widest, bands, walls, own };
  }
  return null;
}
