import type { DrawingGap } from './drawing';
import type { PartShape, ProfileSpot, RoundBand, RoundPart } from './shape';
import { axisOf, dot, near, plus, SAME, times } from './vectors';

/**
 * What a round part needs said on its drawing: its lengths, its diameters, its small edges and its
 * holes, told from its outline. And the part made again from those sizes alone, which is how COAL
 * knows that a drawing is complete (docs/drawings.md).
 */

/** A bevel or a rounding where a round face meets a wall. */
export interface SmallEdge {
  kind: 'bevel' | 'round';
  outside: boolean;
  /** How far it goes along the part, and across. */
  by: number;
  up: number;
  /** The corner that would be there without it, the middle of the edge, and where it meets the wall. */
  corner: ProfileSpot;
  middle: ProfileSpot;
  onWall: ProfileSpot;
}

export interface Outline {
  /** The faces, run on to the corners the small edges took away. */
  bands: RoundBand[];
  edges: SmallEdge[];
  walls: RoundPart['walls'];
  /** Every round edge there is. */
  rings: ProfileSpot[];
  /** How many faces run into another without an edge, round ends among them. */
  blends: number;
}

const sameSpot = (a: ProfileSpot, b: ProfileSpot) => near(a.at, b.at) && near(a.r, b.r);
export const endsOf = (b: RoundBand) => [b.from, b.to];
const isOnWall = (walls: RoundPart['walls'], s: ProfileSpot) =>
  walls.some((w) => near(w.at, s.at) && w.radii.some((r) => near(r, s.r)));

/** ⚠ A taper this short beside its shaft is a bevel; a longer one is given as a taper. */
const isBevel = (by: number, up: number, shaft: number) =>
  Math.max(by, up) <= Math.max(1, shaft / 4);

function outlineOf({ bands: found, walls }: RoundPart): Outline {
  const onWall = (s: ProfileSpot) => isOnWall(walls, s);
  const bands: RoundBand[] = [];
  const edges: SmallEdge[] = [];
  /** Where a shaft ends, and the corner it runs on to. */
  const runsTo: { outside: boolean; end: ProfileSpot; corner: ProfileSpot }[] = [];
  let blends = 0;
  for (const band of found) {
    const { kind, outside, middle } = band;
    const [wall, end] = onWall(band.from) ? [band.from, band.to] : [band.to, band.from];
    const shaft = found.find(
      (b) =>
        b.kind === 'straight' && b.outside === outside && endsOf(b).some((e) => sameSpot(e, end)),
    );
    const [by, up] = [Math.abs(end.at - wall.at), Math.abs(end.r - wall.r)];
    // A quarter of a circle from the wall to the shaft, and no more.
    const quarter = kind === 'arc' && near(by, band.radius!) && near(up, band.radius!);
    const small = quarter || (kind === 'taper' && isBevel(by, up, end.r));
    if (small && shaft && onWall(wall) && !onWall(end)) {
      const corner = { at: wall.at, r: end.r };
      runsTo.push({ outside, end, corner });
      edges.push({
        kind: quarter ? 'round' : 'bevel',
        outside,
        by,
        up,
        corner,
        middle,
        onWall: wall,
      });
      continue;
    }
    if (kind === 'arc') blends += 1;
    bands.push({ ...band });
  }
  for (const { outside, end, corner } of runsTo) {
    for (const b of bands) {
      if (b.kind !== 'straight' || b.outside !== outside) continue;
      if (sameSpot(b.from, end)) b.from = corner;
      else if (sameSpot(b.to, end)) b.to = corner;
    }
  }
  const ends = found.flatMap(endsOf);
  const rings = [
    ...walls.flatMap((w) => w.radii.map((r) => ({ at: w.at, r }))),
    ...ends.filter((e, i) => ends.some((o, j) => i !== j && sameSpot(o, e))),
  ].filter((s) => s.r > SAME);
  return { bands, edges, walls, rings, blends };
}

/** A diameter to give: of a round face from one place to another, or of the end of a taper. */
export interface Across {
  r: number;
  from: number;
  to: number;
  outside: boolean;
  count: number;
}

/** Which end of the part a face is nearer to: its diameter stands on that side. */
export const isLeft = ({ from, to }: Pick<Across, 'from' | 'to'>, long: number): boolean =>
  (from + to) / 2 < long / 2 + SAME;

function diametersOf(outline: Outline, long: number): Across[] {
  const { bands, rings } = outline;
  const straight = bands.filter((b) => b.kind === 'straight');
  const faces = straight.map(({ from, to, outside }) => ({
    r: from.r,
    from: from.at,
    to: to.at,
    outside,
  }));
  const tapers = bands
    .filter((b) => b.kind === 'taper')
    .flatMap((b) => endsOf(b).map((s) => ({ s, outside: b.outside })))
    .filter(
      ({ s, outside }) =>
        rings.some((r) => sameSpot(r, s)) &&
        !isSoft(s, outline) &&
        // Where a taper meets a shaft, the shaft's own diameter says it.
        !straight.some((b) => b.outside === outside && endsOf(b).some((e) => sameSpot(e, s))),
    )
    .map(({ s, outside }) => ({ r: s.r, from: s.at, to: s.at, outside }));
  const all = [...faces, ...tapers].filter(
    (a, i, list) =>
      i ===
      list.findIndex((b) => b.outside === a.outside && near(b.r, a.r) && near(b.from, a.from)),
  );
  // The same diameter twice is given at either end of the part. Side by side, or more often than
  // that, it is given once, with how many there are.
  return all.flatMap((a) => {
    const twins = all.filter((b) => b.outside === a.outside && near(b.r, a.r));
    const apart = twins.length === 2 && isLeft(twins[0]!, long) !== isLeft(twins[1]!, long);
    if (twins.length === 1 || apart) return [{ ...a, count: 1 }];
    return twins[0] === a ? [{ ...a, count: twins.length }] : [];
  });
}

/** The edges one note is for, all of one size. */
export type EdgeNote = [SmallEdge, ...SmallEdge[]];

/** A length to give: from an end of the part to a step in it. */
export interface Along {
  from: number;
  to: number;
}

const unique = (values: number[]) =>
  [...values].sort((a, b) => a - b).filter((v, i, all) => i === 0 || !near(v, all[i - 1]!));

/** A rounding that is no small edge leaves nothing to measure from where it begins or ends, but for a wall. */
const isSoft = (s: ProfileSpot, { bands, walls }: Outline) =>
  !isOnWall(walls, s) &&
  bands.some((b) => b.kind === 'arc' && endsOf(b).some((e) => sameSpot(e, s)));

/** Where faces begin and end: what a length can be measured to. */
const stepsOf = (bands: RoundBand[], outline: Outline): number[] =>
  unique(
    bands
      .flatMap(endsOf)
      .filter((s) => !isSoft(s, outline))
      .map((s) => s.at),
  );

/** The depths inside, each from the end its tool came in by. */
function depthsOf(outline: Outline, long: number): Along[] {
  const chains: RoundBand[][] = [];
  const inside = outline.bands.filter((b) => !b.outside);
  for (const b of inside.sort((p, q) => p.from.at - q.from.at)) {
    const chain = chains.at(-1);
    if (chain && near(chain.at(-1)!.to.at, b.from.at)) chain.push(b);
    else chains.push([b]);
  }
  return chains.flatMap((chain) => {
    const left = near(chain[0]!.from.at, 0);
    const right = near(chain.at(-1)!.to.at, long);
    return stepsOf(chain, outline).flatMap((at): Along[] => {
      const here = chain.flatMap(endsOf).filter((s) => near(s.at, at));
      // Nothing to give at the ends of the part, nor where a drill's own point ends.
      if (near(at, 0) || near(at, long) || here.some((s) => s.r < SAME)) return [];
      const before = chain.find((b) => near(b.to.at, at))?.to.r ?? 0;
      const after = chain.find((b) => near(b.from.at, at))?.from.r ?? 0;
      return [{ from: right && (!left || before < after - SAME) ? long : 0, to: at }];
    });
  });
}

const alike = (a: SmallEdge, b: SmallEdge) =>
  a.kind === b.kind && near(a.by, b.by) && near(a.up, b.up);

/** Edges of the same size share one note. It points at one of them: outside, if any is. */
const notesOf = (edges: SmallEdge[]): EdgeNote[] =>
  edges
    .filter((e, i) => i === edges.findIndex((x) => alike(x, e)))
    .map((e) => {
      const all = edges.filter((x) => alike(x, e));
      return [...all.filter((x) => x.outside), ...all.filter((x) => !x.outside)] as EdgeNote;
    });

// ----- The same part, made again from the sizes alone

/** How much is inside a side turned round the middle line: a straight one, or an arc by its middle. */
function swept(a: ProfileSpot, b: ProfileSpot, middle?: ProfileSpot): number {
  if (!middle) return (Math.PI * (b.at - a.at) * (a.r * a.r + a.r * b.r + b.r * b.r)) / 3;
  const [x1, y1] = [middle.at - a.at, middle.r - a.r];
  const [x2, y2] = [b.at - a.at, b.r - a.r];
  const d = 2 * (x1 * y2 - y1 * x2);
  const [p, q] = [x1 * x1 + y1 * y1, x2 * x2 + y2 * y2];
  const centre = { at: a.at + (y2 * p - y1 * q) / d, r: a.r + (x1 * q - x2 * p) / d };
  const radius = Math.hypot(a.at - centre.at, a.r - centre.r);
  const turnOf = (s: ProfileSpot) => Math.atan2(s.r - centre.r, s.at - centre.at);
  const from = turnOf(a);
  // An edge is a quarter round at most, so the short way from end to end is the way it goes.
  const by = Math.atan2(Math.sin(turnOf(b) - from), Math.cos(turnOf(b) - from));
  const pieces = 64;
  let sum = 0;
  for (let i = 0; i <= pieces; i += 1) {
    const turn = from + (by * i) / pieces;
    const r = centre.r + radius * Math.sin(turn);
    const weight = i === 0 || i === pieces ? 1 : i % 2 === 1 ? 4 : 2;
    sum += weight * r * r * -radius * Math.sin(turn);
  }
  return (Math.PI * sum * by) / pieces / 3;
}

export interface Given {
  /** The end the outside lengths start from. */
  base: number;
  lengths: Along[];
  depths: Along[];
  diameters: Across[];
  notes: EdgeNote[];
}

/**
 * The volume of the part as somebody would make it who has the drawing and nothing else: the shape
 * of its outline from the views, and every number from a size. Null when a number is missing.
 */
function madeAgain({ bands, edges, blends }: Outline, given: Given): number | null {
  if (blends > 0) return null;
  // From the end it starts at, each length says where another place is.
  const known = [given.base];
  const open = [...given.lengths, ...given.depths];
  for (let i = 0; i >= 0;) {
    i = open.findIndex((l) => known.some((k) => near(k, l.from)));
    if (i >= 0) known.push(...open.splice(i, 1).map((l) => l.to));
  }
  const spot = (s: ProfileSpot, outside: boolean): ProfileSpot | null => {
    // A drill's point: where it ends is the drill's own.
    if (!outside && s.r < SAME) return s;
    const at = known.find((k) => near(k, s.at));
    const across = given.diameters.find(
      (d) =>
        d.outside === outside &&
        near(d.r, s.r) &&
        (d.count > 1 || (s.at > d.from - SAME && s.at < d.to + SAME)),
    );
    if (at === undefined || (!across && s.r > SAME)) return null;
    return { at, r: across?.r ?? 0 };
  };
  let volume = 0;
  for (const b of bands) {
    const [from, to] = [spot(b.from, b.outside), spot(b.to, b.outside)];
    if (!from || !to) return null;
    volume += swept(from, to) * (b.outside ? 1 : -1);
  }
  for (const e of edges) {
    const by = given.notes.find(([one]) => alike(one, e))?.[0];
    if (!by) return null;
    // From its corner the edge goes along the shaft one way, and along the wall another.
    const [along, across] = [
      Math.sign(e.middle.at - e.corner.at),
      Math.sign(e.onWall.r - e.corner.r),
    ];
    const at = (share: { by: number; up: number }): ProfileSpot => ({
      at: e.corner.at + along * by.by * share.by,
      r: e.corner.r + across * by.up * share.up,
    });
    const half = 1 - Math.SQRT1_2;
    const ends = [at({ by: 1, up: 0 }), at({ by: 0, up: 1 })].sort((a, b) => a.at - b.at);
    const [a, b] = ends as [ProfileSpot, ProfileSpot];
    const left = swept(a, b, e.kind === 'round' ? at({ by: half, up: half }) : undefined);
    const full = Math.PI * (b.at - a.at) * e.corner.r ** 2;
    volume += (left - full) * (e.outside ? 1 : -1);
  }
  return volume;
}

// ----- What a round part's drawing says

/** ⚠ More sizes than this in one row can no longer be read. */
const MOST_LENGTHS = 12;
const MOST_DIAMETERS = 12;

/** A step's round edges, the widest first: outside, or with `inside` whichever there are. */
export function ringsAt(
  { bands }: RoundPart,
  { rings }: Outline,
  at: number,
  inside = false,
): ProfileSpot[] {
  const edges = bands.filter((b) => b.outside).flatMap(endsOf);
  const least = Math.min(...edges.filter((s) => near(s.at, at)).map((s) => s.r));
  return rings
    .filter((r) => near(r.at, at) && (inside || r.r > least - SAME))
    .sort((a, b) => b.r - a.r);
}

/**
 * Everything a round part's drawing gives a size, what it shows without one, and whether the part
 * can be made from it. `threads`: some are marked on the part, which its shape doesn't show.
 */
export function saidOf(
  part: RoundPart,
  volumeMm3: number,
  threads: boolean,
): { outline: Outline; given: Given; gaps: DrawingGap[]; proven: boolean } {
  const { long, rest } = part;
  const outline = outlineOf(part);
  const steps = stepsOf(
    outline.bands.filter((b) => b.outside),
    outline,
  ).filter((at) => ringsAt(part, outline, at).length > 0);
  // From the left end; from the right one when the left has no wall to measure from.
  const base = [0, long].find((end) => steps.some((at) => near(at, end))) ?? steps[0] ?? 0;
  const measured = steps
    .filter((at) => !near(at, base))
    .map((at): Along => ({ from: base, to: at }))
    .sort((a, b) => Math.abs(a.to - a.from) - Math.abs(b.to - b.from));
  // The longest is given whatever else there is no room for, and so are the widest.
  const lengths = measured.filter((_, i) => i < MOST_LENGTHS - 1 || i === measured.length - 1);
  const across = diametersOf(outline, long).sort((a, b) => a.r - b.r);
  const diameters = across.slice(-MOST_DIAMETERS);
  const depths = depthsOf(outline, long);
  const given: Given = { base, lengths, depths, diameters, notes: notesOf(outline.edges) };

  const noRoom = measured.length - lengths.length + across.length - diameters.length;
  const bores = boresOf(rest.rounds);
  const cut =
    rest.others > 0 ||
    rest.flats.length > 0 ||
    rest.rounds.some((f) => f.outside || f.kind !== 'cylinder') ||
    bores.some((b) => !b.whole);
  const gaps: DrawingGap[] = [
    ...(lengths.some((l) => near(Math.abs(l.to - l.from), long))
      ? []
      : [{ what: 'overall' as const, along: axisOf(part.right) }]),
    ...(noRoom > 0 ? [{ what: 'steps' as const, count: noRoom }] : []),
    ...(outline.blends > 0 ? [{ what: 'blend' as const, count: outline.blends }] : []),
    ...holesOf(bores),
    ...(cut ? [{ what: 'cuts' as const }] : []),
    ...(threads ? [{ what: 'threads' as const }] : []),
  ];
  const again = gaps.length === 0 ? madeAgain(outline, given) : null;
  const proven = again !== null && Math.abs(again - volumeMm3) < Math.max(0.01, volumeMm3 * 1e-6);
  return { outline, given, gaps, proven };
}

// ----- Holes and grooves

/** One line that round faces look in to: a hole, or a groove when they don't go all the way round. */
interface Bore {
  diameter: number;
  whole: boolean;
}

export function boresOf(rounds: PartShape['rounds']): Bore[] {
  const lines = new Map<string, PartShape['rounds']>();
  for (const f of rounds) {
    if (f.kind !== 'cylinder' || f.outside) continue;
    // A hole through both walls of a tube is one hole: its faces turn round one line.
    const foot = plus(f.on, times(f.along, -dot(f.on, f.along)));
    const key = [...f.along, ...foot, f.middle[1]].map((v) => Math.round(v * 100)).join();
    lines.set(key, [...(lines.get(key) ?? []), f]);
  }
  return [...lines.values()].map((faces) => ({
    diameter: Math.round(faces[0]!.middle[1] * 2000) / 1000,
    // The halves of a hole can end in different places: together they go round half-way along each.
    whole: faces.some(({ middle: [at] }) => {
      const beside = faces.filter((f) => f.ends[0][0] < at && f.ends[1][0] > at);
      return beside.reduce((turn, f) => turn + f.turn, 0) > 359;
    }),
  }));
}

/** Whole holes, by how wide they are. */
export const holesOf = (bores: Bore[]): DrawingGap[] =>
  [...new Set(bores.filter((b) => b.whole).map((b) => b.diameter))]
    .sort((a, b) => a - b)
    .map((diameter) => ({
      what: 'hole',
      diameter,
      count: bores.filter((b) => b.whole && b.diameter === diameter).length,
    }));
