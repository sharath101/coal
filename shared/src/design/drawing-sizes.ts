import type { DrawingGap } from './drawing';
import { plainness, solved, sum, Told, type Equation, type Terms } from './drawing-told';
import { circleOfProfile, type ProfileSpot, type RoundBand, type RoundPart } from './shape';
import { axisOf, near, SAME } from './vectors';

/**
 * What the outline of a round part needs said on its drawing: its lengths, its diameters, its small
 * edges and its curves. And the part made again from those sizes alone, which is how COAL knows
 * that they are all there (docs/drawings.md).
 */

/** A curved side of the outline that is no small edge: a barrel, a round end, a groove. */
export interface Curve {
  band: RoundBand;
  radius: number;
  /** The middle of its circle. */
  centre: ProfileSpot;
  /** It bulges away from the middle line, as a barrel does. A groove does not. */
  bulges: boolean;
}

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
  curves: Curve[];
}

const sameSpot = (a: ProfileSpot, b: ProfileSpot) => near(a.at, b.at) && near(a.r, b.r);
export const endsOf = (b: RoundBand) => [b.from, b.to];
const isOnWall = (walls: RoundPart['walls'], s: ProfileSpot) =>
  walls.some((w) => near(w.at, s.at) && w.radii.some((r) => near(r, s.r)));

/** Where an arc begins to go round the middle of its circle, and how far it goes, by way of a place half-way. */
function sweepOf(centre: ProfileSpot, a: ProfileSpot, middle: ProfileSpot, b: ProfileSpot) {
  const turnOf = (s: ProfileSpot) => Math.atan2(s.r - centre.r, s.at - centre.at);
  const from = turnOf(a);
  const round = (turn: number) => ((turn % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const [half, whole] = [round(turnOf(middle) - from), round(turnOf(b) - from)];
  return { from, by: half < whole ? whole : whole - 2 * Math.PI };
}

/** A place on a curved side, at this share of the way from its one end to the other. */
export function placeOn({ band, centre, radius }: Curve, share: number): ProfileSpot {
  if (share === 0.5) return band.middle;
  const { from, by } = sweepOf(centre, band.from, band.middle, band.to);
  const turn = from + share * by;
  return { at: centre.at + radius * Math.cos(turn), r: centre.r + radius * Math.sin(turn) };
}

/** ⚠ A taper this short beside its shaft is a bevel; a longer one is given as a taper. */
const isBevel = (by: number, up: number, shaft: number) =>
  Math.max(by, up) <= Math.max(1, shaft / 4);

function outlineOf({ bands: found, walls }: RoundPart): Outline {
  const onWall = (s: ProfileSpot) => isOnWall(walls, s);
  const bands: RoundBand[] = [];
  const edges: SmallEdge[] = [];
  /** Where a shaft ends, and the corner it runs on to. */
  const runsTo: { outside: boolean; end: ProfileSpot; corner: ProfileSpot }[] = [];
  const curves: Curve[] = [];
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
    const own = { ...band };
    if (kind === 'arc') {
      const circle = circleOfProfile(band.from, middle, band.to);
      if (circle) {
        const { radius, ...centre } = circle;
        curves.push({ band: own, radius, centre, bulges: middle.r > centre.r });
      }
    }
    bands.push(own);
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
  return { bands, edges, walls, rings, curves };
}

/** A diameter to give: of a round face from one place to another, or of the end of a taper. */
export interface Across {
  r: number;
  from: number;
  to: number;
  outside: boolean;
  count: number;
  /** The widest or the narrowest place of a curved side, and not one of its ends. */
  of?: Curve;
}

/** Which end of the part a face is nearer to: its diameter stands on that side. */
export const isLeft = ({ from, to }: Pick<Across, 'from' | 'to'>, long: number): boolean =>
  (from + to) / 2 < long / 2 + SAME;

function diametersOf(outline: Outline, long: number): Across[] {
  const { bands, rings, curves } = outline;
  const straight = bands.filter((b) => b.kind === 'straight');
  const faces: Omit<Across, 'count'>[] = [];
  for (const { from, to, outside } of [...straight].sort((a, b) => a.from.at - b.from.at)) {
    // A shaft with a round groove in it is one shaft.
    const before = faces.findLast((f) => f.outside === outside);
    const groove = before && curves.some((c) => c.band.outside === outside && !c.bulges && near(c.band.from.at, before.to) && near(c.band.to.at, from.at)); // prettier-ignore
    if (groove && near(before.r, from.r)) before.to = to.at;
    else faces.push({ r: from.r, from: from.at, to: to.at, outside });
  }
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
  /** To the middle of a curved side, and not to a step. */
  of?: Curve;
  /** To the very end of that side, on the middle line: the tip of a round end. */
  tip?: true;
}

const unique = (values: number[]) =>
  [...values].sort((a, b) => a - b).filter((v, i, all) => i === 0 || !near(v, all[i - 1]!));

/** Where a curved side begins or ends, but for a wall, is no number a designer types: it follows from the curve. */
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
      // Nothing to give at the ends of the part, nor where a drill's own point ends; and nothing to
      // measure to where no round edge is left, as where a bevel runs out on the sides of a hex.
      if (near(at, 0) || near(at, long) || here.some((s) => s.r < SAME)) return [];
      if (!outline.rings.some((r) => near(r.at, at))) return [];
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

/** How much is inside a side turned round the middle line: a straight one, or an arc through a place half-way. */
function swept(a: ProfileSpot, b: ProfileSpot, middle?: ProfileSpot): number {
  const circle = middle && circleOfProfile(a, middle, b);
  if (!circle) return (Math.PI * (b.at - a.at) * (a.r * a.r + a.r * b.r + b.r * b.r)) / 3;
  const { from, by } = sweepOf(circle, a, middle, b);
  const pieces = 64;
  let total = 0;
  for (let i = 0; i <= pieces; i += 1) {
    const turn = from + (by * i) / pieces;
    const r = circle.r + circle.radius * Math.sin(turn);
    const weight = i === 0 || i === pieces ? 1 : i % 2 === 1 ? 4 : 2;
    total += weight * r * r * -circle.radius * Math.sin(turn);
  }
  return (Math.PI * total * by) / pieces / 3;
}

export interface Given {
  /** The end the outside lengths start from. */
  base: number;
  lengths: Along[];
  depths: Along[];
  diameters: Across[];
  /** Those that the name of a thread says: M8 is 8 wide. They get no size of their own. */
  named: Across[];
  notes: EdgeNote[];
  /** The curved sides one radius is given for. */
  radii: [Curve, ...Curve[]][];
}

/** Which way a side runs at one of its ends, as a place beside it. */
function runsAt(b: RoundBand, s: ProfileSpot, curve: Curve | undefined): [number, number] {
  const [x, y] = curve
    ? [curve.centre.r - s.r, s.at - curve.centre.at]
    : [b.to.at - b.from.at, b.to.r - b.from.r];
  const long = Math.hypot(x, y) || 1;
  return [x / long, y / long];
}

/**
 * The numbers of an outline, each by its name, and what is plain to see of how they hang together:
 * that a shaft is as wide at both its ends, or that a curve runs on into it without a corner.
 */
class Numbers {
  readonly start = new Map<string, number>();
  readonly seen: Equation[] = [];
  private readonly joints: { outside: boolean; spot: ProfileSpot; name: string }[] = [];

  constructor(private readonly outline: Outline) {
    const { bands, curves, walls } = outline;
    for (const b of bands) for (const s of endsOf(b)) this.joint(b.outside, s);
    for (const [i, c] of curves.entries()) {
      this.start.set(`cx${i}`, c.centre.at);
      this.start.set(`cy${i}`, c.centre.r);
      this.start.set(`R${i}`, c.radius);
      // The middle of a ball is on the middle line, and its view shows it there: nobody writes that down.
      if (near(c.centre.r, 0)) this.seen.push(sum({ [`cy${i}`]: 1 }, c.centre.r));
    }
    for (const b of bands) {
      const [from, to] = [this.joint(b.outside, b.from), this.joint(b.outside, b.to)];
      if (b.kind === 'straight') this.seen.push(sum({ [from.y]: 1, [to.y]: -1 }, 0));
      const own = curves.findIndex((c) => c.band === b);
      if (own < 0) continue;
      for (const [end, spot] of [
        [from, b.from],
        [to, b.to],
      ] as const) {
        this.seen.push(this.onCircle(end, own));
        const [run, rise] = runsAt(b, spot, curves[own]);
        // Into a wall without a corner: the middle of its circle is level with where it ends.
        if (isOnWall(walls, spot) && Math.abs(run) < 2e-3) {
          this.seen.push(sum({ [end.y]: 1, [`cy${own}`]: -1 }, 0));
        }
        for (const next of bands) {
          if (next === b || next.outside !== b.outside) continue;
          if (!endsOf(next).some((e) => sameSpot(e, spot))) continue;
          const other = curves.findIndex((c) => c.band === next);
          const [x, y] = runsAt(next, spot, curves[other]);
          if (Math.abs(run * y - rise * x) > 2e-3) continue;
          this.seen.push(this.runsOn(end, own, next, other));
        }
      }
    }
  }

  /** The names of a place on the outline: how far along it is, and how far from the middle line. */
  joint(outside: boolean, spot: ProfileSpot): { x: string; y: string } {
    const x = this.station(spot.at);
    let known = this.joints.find((j) => j.outside === outside && sameSpot(j.spot, spot));
    if (!known) {
      known = { outside, spot, name: `y${this.joints.length}` };
      // Where a hole runs out through a ball there is no wall between them: it is one edge of both.
      const other = this.joints.find((j) => sameSpot(j.spot, spot));
      this.joints.push(known);
      this.start.set(known.name, spot.r);
      if (other) this.seen.push(sum({ [known.name]: 1, [other.name]: -1 }, 0));
      // On the middle line itself: there is nothing to tell.
      if (spot.r < SAME) this.seen.push(sum({ [known.name]: 1 }, spot.r));
    }
    return { x, y: known.name };
  }

  /** The name of a place along the part. What is level with it is at the same place. */
  station(at: number): string {
    const name = [...this.start.keys()].find((k) => k.startsWith('x') && near(this.start.get(k)!, at)); // prettier-ignore
    if (name) return name;
    const own = `x${this.start.size}`;
    this.start.set(own, at);
    return own;
  }

  private onCircle(p: { x: string; y: string }, i: number): Equation {
    const [cx, cy, R] = [`cx${i}`, `cy${i}`, `R${i}`];
    const apart = (at: ReadonlyMap<string, number>) =>
      [at.get(p.x)! - at.get(cx)!, at.get(p.y)! - at.get(cy)!] as const;
    return {
      off: (at) => {
        const [dx, dy] = apart(at);
        return (dx * dx + dy * dy - at.get(R)! ** 2) / (2 * at.get(R)!);
      },
      terms: (at) => {
        const [dx, dy] = apart(at).map((v) => v / at.get(R)!) as [number, number];
        return { [p.x]: dx, [p.y]: dy, [cx]: -dx, [cy]: -dy, [R]: -1 };
      },
    };
  }

  /** A curve that runs on into the next side: at that place both go the same way. */
  private runsOn(p: { x: string; y: string }, i: number, next: RoundBand, other: number): Equation {
    const [cx, cy] = [`cx${i}`, `cy${i}`];
    if (next.kind === 'straight') return sum({ [p.x]: 1, [cx]: -1 }, 0);
    // The line from the middle of its circle is square to a taper, or goes through the other middle.
    const [a, b] =
      other >= 0
        ? [
            { x: cx, y: cy },
            { x: `cx${other}`, y: `cy${other}` },
          ]
        : [this.joint(next.outside, next.from), this.joint(next.outside, next.to)];
    const long = Math.hypot(this.start.get(b.x)! - this.start.get(a.x)!, this.start.get(b.y)! - this.start.get(a.y)!) || 1; // prettier-ignore
    const parts = (at: ReadonlyMap<string, number>) =>
      [at.get(p.x)! - at.get(cx)!, at.get(p.y)! - at.get(cy)!, at.get(b.x)! - at.get(a.x)!, at.get(b.y)! - at.get(a.y)!].map((v) => v / long) as [number, number, number, number]; // prettier-ignore
    const add = (...all: [string, number][]): Terms => {
      const terms: Record<string, number> = {};
      for (const [k, v] of all) terms[k] = (terms[k] ?? 0) + v;
      return terms;
    };
    return other >= 0
      ? {
          off: (at) => {
            const [u, v, s, t] = parts(at);
            return (u * t - v * s) * long;
          },
          terms: (at) => {
            const [u, v, s, t] = parts(at);
            return add([p.x, t], [cx, -t], [p.y, -s], [cy, s], [b.y, u], [a.y, -u], [b.x, -v], [a.x, v]); // prettier-ignore
          },
        }
      : {
          off: (at) => {
            const [u, v, s, t] = parts(at);
            return (u * s + v * t) * long;
          },
          terms: (at) => {
            const [u, v, s, t] = parts(at);
            return add([p.x, s], [cx, -s], [p.y, t], [cy, -t], [b.x, u], [a.x, -u], [b.y, v], [a.y, -v]); // prettier-ignore
          },
        };
  }

  length(l: Along): Equation {
    const to = l.of && !l.tip ? `cx${this.outline.curves.indexOf(l.of)}` : this.station(l.to);
    return sum({ [to]: 1, [this.station(l.from)]: -1 }, l.to - l.from);
  }

  /** A diameter says how far every place of its faces is from the middle line. */
  across(d: Across): Equation[] {
    if (d.of) {
      const i = this.outline.curves.indexOf(d.of);
      return [sum({ [`cy${i}`]: 1, [`R${i}`]: d.of.bulges ? 1 : -1 }, d.r)];
    }
    return this.joints
      .filter(
        (j) =>
          j.outside === d.outside &&
          near(j.spot.r, d.r) &&
          (d.count > 1 || (j.spot.at > d.from - SAME && j.spot.at < d.to + SAME)),
      )
      .map((j) => sum({ [j.name]: 1 }, d.r));
  }

  radius(curves: readonly Curve[]): Equation[] {
    return curves.map((c) => sum({ [`R${this.outline.curves.indexOf(c)}`]: 1 }, c.radius));
  }

  /** What says the end it all starts from: the drawing of a part doesn't say where in the world it is. */
  from(base: number): Equation {
    return sum({ [this.station(base)]: 1 }, base);
  }

  all(given: Given): Equation[] {
    return [
      this.from(given.base),
      ...this.seen,
      ...[...given.lengths, ...given.depths].map((l) => this.length(l)),
      ...[...given.diameters, ...given.named].flatMap((d) => this.across(d)),
      ...given.radii.flatMap((r) => this.radius(r)),
    ];
  }

  /** The names of a curve's own numbers. */
  ofCurve(c: Curve): string[] {
    const i = this.outline.curves.indexOf(c);
    const ends = endsOf(c.band).map((s) => this.joint(c.band.outside, s));
    return [`cx${i}`, `cy${i}`, `R${i}`, ...ends.flatMap(({ x, y }) => [x, y])];
  }
}

/** Every curve one radius is given for: of the same size, and on the same side of the part. */
const radiiOf = (curves: readonly Curve[]): [Curve, ...Curve[]][] =>
  curves
    .filter((c, i) => i === curves.findIndex((d) => alikeCurves(c, d)))
    .map((c) => [c, ...curves.filter((d) => d !== c && alikeCurves(c, d))]);
const alikeCurves = (a: Curve, b: Curve) =>
  near(a.radius, b.radius) && a.bulges === b.bulges && a.band.outside === b.band.outside;

/** The place of a curve that is furthest from the middle line, or nearest to it, if it gets there. */
const peakOf = ({ band, centre, radius, bulges }: Curve): ProfileSpot | null => {
  const r = centre.r + (bulges ? radius : -radius);
  const inside = centre.at > band.from.at + SAME && centre.at < band.to.at - SAME;
  return inside && r > SAME ? { at: centre.at, r } : null;
};

/**
 * What is still to be given of the curved sides, once their radii are: the fewest sizes that leave
 * nothing open, and of those the ones a designer would have typed, which are round numbers.
 */
function forCurves(
  outline: Outline,
  given: Given,
  { long, widest }: RoundPart,
): Pick<Given, 'lengths' | 'depths' | 'diameters'> {
  const more: Pick<Given, 'lengths' | 'depths' | 'diameters'> = {
    lengths: [],
    depths: [],
    diameters: [],
  };
  if (outline.curves.length === 0) return more;
  const numbers = new Numbers(outline);
  const at = numbers.start;
  const told = new Told();
  for (const e of numbers.all(given)) told.tell(e.terms(at));
  const isOpen = (c: Curve) => numbers.ofCurve(c).some((name) => !told.knows(name));
  const wishes = outline.curves.flatMap((c) => {
    const peak = peakOf(c);
    const to = (spot: number, of?: Curve): Along => ({
      from: given.base,
      to: spot,
      ...(of && { of }),
    });
    const across = (s: ProfileSpot, of?: Curve): Across => ({
      r: s.r,
      from: s.at,
      to: s.at,
      outside: c.band.outside,
      count: 1,
      ...(of && { of }),
    });
    const ends = endsOf(c.band).filter((s) => s.r > SAME);
    const tips = endsOf(c.band).filter((s) => s.r < SAME && !near(s.at, given.base));
    const wanted: (({ along: Along } | { across: Across }) & { by: number })[] = [
      // How long the part is, where it ends in a tip: nobody leaves that to be worked out.
      ...tips.map((s) => ({ along: { ...to(s.at, c), tip: true as const }, by: -9 })),
      // By choice how wide it is in its middle, which can be measured on the part, and where that is;
      // then where it begins and ends. The middle of a flat curve is far beside the part: nobody
      // measures to that who can help it.
      ...(peak ? [{ across: across(peak, c), by: 0 }] : []),
      ...(c.centre.at > SAME && c.centre.at < long - SAME ? [{ along: to(c.centre.at, c), by: Math.abs(c.centre.r) > 1.5 * widest ? 6 : 0 }] : []), // prettier-ignore
      ...ends.filter((s) => !near(s.at, given.base)).map((s) => ({ along: to(s.at), by: 0.5 })),
      ...ends.map((s) => ({ across: across(s), by: 0.6 })),
    ];
    return wanted.map((w) => ({
      ...w,
      curve: c,
      rank: w.by + plainness('along' in w ? w.along.to - w.along.from : 2 * w.across.r),
    }));
  });
  // The best of all of them first, and not one curve after the other: where a ball ends in its neck
  // is no size anybody wants, once the neck has its own.
  for (const w of wishes.sort((a, b) => a.rank - b.rank)) {
    if (!isOpen(w.curve)) continue;
    const says = 'along' in w ? [numbers.length(w.along)] : numbers.across(w.across);
    if (!says.map((e) => told.tell(e.terms(at))).some(Boolean)) continue;
    // What is inside is measured on the cut.
    if ('along' in w) (w.curve.band.outside ? more.lengths : more.depths).push(w.along);
    else more.diameters.push(w.across);
  }
  return more;
}

/** Never the same share twice, and always the same ones. */
const nudge = (i: number) => (((i + 1) * 0.6180339887) % 1) - 0.5;

/**
 * How far off the outline is that the part is made again from, as a share of how large it is. Far off
 * first. Beside a long part a short neck is small: from there its sizes can lead to the other place
 * where it crosses its ball, which the view shows not to be the one. Then it is tried from nearer by.
 */
const OFF = [0.02, 0.005, 0.001];

/** The volume of the part made again from its sizes, from the furthest start that leads to the part itself; else from the first. */
function madeAgain(outline: Outline, given: Given): number | null {
  const itself = madeFrom(outline, given, 0);
  if (itself === null) return null;
  const tries = OFF.map((off) => () => madeFrom(outline, given, off));
  for (const from of tries) if (isSamePart(from(), itself)) return itself;
  return tries[0]!();
}

/**
 * The volume of the part as somebody would make it who has the drawing and nothing else: the shape
 * of its outline from the views, and every number from a size. It starts from an outline that is
 * `off` everywhere, and only the sizes put it right. Null when a number is missing, for then there is
 * more than one such part.
 */
function madeFrom(outline: Outline, given: Given, off: number): number | null {
  const numbers = new Numbers(outline);
  const equations = numbers.all(given);
  const told = new Told();
  for (const e of equations) told.tell(e.terms(numbers.start));
  if ([...numbers.start.keys()].some((name) => !told.knows(name))) return null;
  const large = Math.max(...outline.bands.flatMap(endsOf).map((s) => Math.max(s.at, s.r)));
  const roughly = new Map(
    [...numbers.start].map(([name, v], i) => [name, v + nudge(i) * off * large]),
  );
  const at = solved(equations, roughly);
  if (!at) return null;
  const spot = (outside: boolean, s: ProfileSpot): ProfileSpot => {
    const { x, y } = numbers.joint(outside, s);
    return { at: at.get(x)!, r: at.get(y)! };
  };
  let volume = 0;
  for (const b of outline.bands) {
    const [from, to] = [spot(b.outside, b.from), spot(b.outside, b.to)];
    const i = outline.curves.findIndex((c) => c.band === b);
    let half: ProfileSpot | undefined;
    if (i >= 0) {
      // Half-way on its own circle, on the side it bulges to.
      const [x, y, radius] = [at.get(`cx${i}`)!, at.get(`cy${i}`)!, at.get(`R${i}`)!];
      const was = outline.curves[i]!;
      const turn = Math.atan2(was.band.middle.r - was.centre.r, was.band.middle.at - was.centre.at);
      half = { at: x + radius * Math.cos(turn), r: y + radius * Math.sin(turn) };
    }
    volume += swept(from, to, half) * (b.outside ? 1 : -1);
  }
  for (const e of outline.edges) {
    const by = given.notes.find(([one]) => alike(one, e))?.[0];
    if (!by) return null;
    // From its corner the edge goes along the shaft one way, and along the wall another.
    const [along, across] = [
      Math.sign(e.middle.at - e.corner.at),
      Math.sign(e.onWall.r - e.corner.r),
    ];
    const place = (share: { by: number; up: number }): ProfileSpot => ({
      at: e.corner.at + along * by.by * share.by,
      r: e.corner.r + across * by.up * share.up,
    });
    const half = 1 - Math.SQRT1_2;
    const ends = [place({ by: 1, up: 0 }), place({ by: 0, up: 1 })].sort((a, b) => a.at - b.at);
    const [a, b] = ends as [ProfileSpot, ProfileSpot];
    const left = swept(a, b, e.kind === 'round' ? place({ by: half, up: half }) : undefined);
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

/** What is said of a round part's outline, what of it is left without a size, and whether it can be made from that. */
export interface Said {
  outline: Outline;
  given: Given;
  gaps: DrawingGap[];
  /** The outline made again from its sizes alone, by how much is in it. Null when a number is missing. */
  again: number | null;
}

/** `threads`: those on the outline that go all along the face they are on, by how wide their names say they are. */
export function saidOf(
  part: RoundPart,
  threads: readonly { at: number; radius: number }[] = [],
): Said {
  const { long } = part;
  const outline = outlineOf(part);
  const steps = stepsOf(
    outline.bands.filter((b) => b.outside),
    outline,
  ).filter((at) => ringsAt(part, outline, at).length > 0);
  // From the left end; from the right one when the left has no wall to measure from.
  const base = [0, long].find((end) => steps.some((at) => near(at, end))) ?? steps[0] ?? 0;
  const inOrder = (a: Along, b: Along) => Math.abs(a.to - a.from) - Math.abs(b.to - b.from);
  const measured = steps
    .filter((at) => !near(at, base))
    .map((at): Along => ({ from: base, to: at }))
    .sort(inOrder);
  // The longest is given whatever else there is no room for, and so are the widest.
  const lengths = measured.filter((_, i) => i < MOST_LENGTHS - 1 || i === measured.length - 1);
  const isNamed = (a: Across) =>
    a.count === 1 &&
    threads.some((t) => near(t.radius, a.r) && t.at > a.from - SAME && t.at < a.to + SAME);
  const all = diametersOf(outline, long).sort((a, b) => a.r - b.r);
  const [named, across] = [all.filter(isNamed), all.filter((a) => !isNamed(a))];
  const diameters = across.slice(-MOST_DIAMETERS);
  const depths = depthsOf(outline, long);
  const [notes, radii] = [notesOf(outline.edges), radiiOf(outline.curves)];
  const given: Given = { base, lengths, depths, diameters, named, notes, radii };
  const more = forCurves(outline, given, part);
  given.lengths = [...lengths, ...more.lengths].sort(inOrder);
  given.depths = [...depths, ...more.depths].sort(inOrder);
  given.diameters = [...diameters, ...more.diameters].sort((a, b) => a.r - b.r);

  const noRoom = measured.length - lengths.length + across.length - diameters.length;
  const again = noRoom > 0 ? null : madeAgain(outline, given);
  const reachesOver = given.lengths.some((l) => near(Math.abs(l.to - l.from), long));
  const gaps: DrawingGap[] = [
    // A part that is round at both ends has nothing to measure its length from.
    ...(reachesOver || again !== null
      ? []
      : [{ what: 'overall' as const, along: axisOf(part.right), size: long }]),
    ...(noRoom > 0 ? [{ what: 'steps' as const, count: noRoom }] : []),
    ...(again === null && noRoom === 0 && outline.curves.length > 0
      ? [{ what: 'blend' as const, count: outline.curves.length }]
      : []),
  ];
  return { outline, given, gaps, again };
}

/** The same part, as far as its volume can tell. */
export const isSamePart = (again: number | null, volumeMm3: number): boolean =>
  again !== null && Math.abs(again - volumeMm3) < Math.max(0.01, volumeMm3 * 1e-6);
