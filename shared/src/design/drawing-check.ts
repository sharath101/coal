import { radiusByName } from './cut-threads';
import { sideOfArc, type DrawingPick, type DrawingPlan } from './drawing';
import { WAYS, type Way } from './openings';
import { arcOf, roundPartOf, type FlatFace, type PartShape, type RoundFace } from './shape';
import { dot, isInLine, near, type Place3 } from './vectors';

/**
 * COAL reads its own finished drawing back (docs/drawings.md#how-coal-knows-that-every-size-is-on-it):
 * is it known where every flat face and every hole, shaft and corner of the part is, from what stands
 * on the sheet alone? It knows nothing of how the sizes were chosen, so a mistake made there is
 * found here.
 */

const key = (n: number) => (Math.round(n * 1e3) / 1e3 || 0).toFixed(3);

/** Places along one direction of the part, and which of them the sizes tie to each other. */
class Levels {
  private readonly head = new Map<string, string>();

  private of(at: number): string {
    let name = key(at);
    if (!this.head.has(name)) this.head.set(name, name);
    while (this.head.get(name) !== name) name = this.head.get(name)!;
    return name;
  }

  tie(a: number, b: number): void {
    this.head.set(this.of(a), this.of(b));
  }

  areTied(a: number, b: number): boolean {
    return this.of(a) === this.of(b);
  }
}

/** Where a pick is along one direction. `to`: where the other end of the size is. */
function levelOf(pick: DrawingPick, way: Way, to: number): number {
  if ('ring' in pick) return pick.ring[way];
  if ('corner' in pick) return pick.corner[way];
  if ('line' in pick) return pick.line[way];
  const middle = pick.arc[way];
  if (pick.to === 'middle') return middle;
  return middle + sideOfArc(pick.to, { middle, by: pick.by[way], other: to }) * pick.radius;
}
const middleOf = (pick: DrawingPick, way: Way) =>
  levelOf('arc' in pick ? { ...pick, to: 'middle' } : pick, way, 0);

const isAlong = (p: Place3, way: Way) => isInLine(p[way]);
const wayOf = (p: Place3): Way | undefined => WAYS.find((k) => isAlong(p, k));
const numbersIn = (text: string | undefined, what: RegExp): number[] =>
  [...(text ?? '').matchAll(what)].map((m) => Number(m[1]));

/** The faces whose place, or how round they are, does not follow from the sizes on the sheet. */
export function untoldFaces(
  shape: PartShape,
  plan: Pick<DrawingPlan, 'views' | 'sizes'>,
): (FlatFace | RoundFace)[] {
  const round = roundPartOf(shape);
  const main = round ? wayOf(round.right)! : null;
  /** An end of the part, along a direction. Of a round part it is the one that has a wall to measure from. */
  const endOf = (way: Way): number => {
    const isWall = (at: number) => shape.flats.some((f) => isAlong(f.looks, way) && near(f.min[way], at)); // prettier-ignore
    const isAtFar = round && !isWall(shape.min[way]) && isWall(shape.max[way]);
    return isAtFar ? shape.max[way] : shape.min[way];
  };
  /** What everything is measured from in the end: the middle line of a round part, or one side of it. */
  const base = WAYS.map((k) => (round && k !== main ? round.start[k] : endOf(k))) as Place3;
  const levels = WAYS.map(() => new Levels()) as [Levels, Levels, Levels];
  const cylinders = shape.rounds.filter((f) => f.kind === 'cylinder' && wayOf(f.along) !== undefined); // prettier-ignore

  /** The places of the part along a direction, each with what is there: a wall and the way it looks, or a round face. */
  const placesAlong = (way: Way) => [
    ...shape.flats
      .filter((f) => isAlong(f.looks, way))
      .map((f) => ({ at: f.min[way], what: f.looks[way] > 0 ? 'up' : 'down' })),
    ...cylinders
      .filter((f) => !isAlong(f.along, way))
      .flatMap((f) =>
        [-1, 0, 1].map((side) => ({
          at: f.on[way] + side * f.middle[1],
          what: [wayOf(f.along), key(f.middle[1]), side].join(),
        })),
      ),
  ];
  /** Every two places that are to each other as these two are: what a size with a count holds for too. */
  const like = (way: Way, a: number, b: number) => {
    const all = placesAlong(way);
    const kinds = (at: number) => new Set(all.filter((p) => near(p.at, at)).map((p) => p.what));
    const [low, high] = [kinds(Math.min(a, b)), kinds(Math.max(a, b))];
    const from = all.filter((p) => low.has(p.what));
    return from.flatMap((p) =>
      all
        .filter((q) => high.has(q.what) && near(q.at - p.at, Math.abs(a - b)))
        .map((q) => [p.at, q.at] as const),
    );
  };

  /** A circle round the middle line of a round part, and not one beside it. */
  const isRoundMiddle = (pick: DrawingPick): boolean => {
    const middle = 'ring' in pick ? pick.ring : 'arc' in pick ? pick.arc : null;
    return middle !== null && WAYS.every((k) => k === main || near(middle[k], base[k]));
  };

  // ----- What the sheet says

  const [across, radii, depths, bevels]: [number[], number[], number[], number[]] = [[], [], [], []]; // prettier-ignore
  /** Every width as often as it is counted: `2x Ø4.00` says nothing of a third hole that is as wide. */
  const counted: number[] = [];
  /** How round or how slanted the edge of a hole is, and how round that of a floor: said after how wide it is. */
  const after: Record<'edges' | 'bevels' | 'floors', number[]> = { edges: [], bevels: [], floors: [] }; // prettier-ignore
  /** Both sides of something in the middle of a round part. */
  const tieAcross = (way: Way, wide: number) => {
    for (const side of [-1, 1]) levels[way].tie(base[way], base[way] + (side * wide) / 2);
  };
  for (const { value, what, count, after: behind, words, ways } of plan.sizes) {
    const [{ as, on, view: name }] = ways as [(typeof ways)[number]];
    depths.push(...numbersIn(behind, /X (\d+\.\d+) DEEP/g));
    const wide = [...(what === 'diameter' ? [value] : []), ...numbersIn(behind, /(?:BORE|SINK) Ø(\d+\.\d+)/g)]; // prettier-ignore
    across.push(...wide);
    for (let i = 0; i < count; i += 1) counted.push(...wide);
    after.bevels.push(...numbersIn(behind, /(\d+\.\d+) X 45°/g));
    after.edges.push(...numbersIn(behind, /EDGE R(\d+\.\d+)/g));
    after.floors.push(...numbersIn(behind, /FLOOR R(\d+\.\d+)/g));
    if (what === 'bevel') bevels.push(value);
    if (what === 'radius') radii.push(value);
    // The name of a thread says how wide its shaft is: M8 is 8.
    const byName = words === undefined ? null : radiusByName(words);
    if (byName !== null) {
      across.push(2 * byName);
      for (const k of WAYS) if (main !== null && k !== main) tieAcross(k, 2 * byName);
    }
    // A shaft is as far from the middle line on every side of it, and so are the sides of a square.
    if (
      main !== null &&
      (what === 'square' || (what === 'diameter' && (as === 'up' || isRoundMiddle(on[0]!))))
    ) {
      // prettier-ignore
      for (const k of WAYS) if (k !== main) tieAcross(k, value);
    }
    if (as !== 'across' && as !== 'up') continue;
    const view = plan.views.find((v) => v.key === name)!;
    const way = wayOf(as === 'across' ? view.right : view.up);
    const [p, q] = on;
    if (way === undefined || !p || !q) continue;
    const [a, b] = [levelOf(p, way, middleOf(q, way)), levelOf(q, way, middleOf(p, way))];
    levels[way].tie(a, b);
    // As far from the middle line on both sides of it: that says where it is.
    if (main !== null && way !== main && near(a + b, 2 * base[way])) tieAcross(way, value);
    if (count < 2) continue;
    for (const [c, d] of like(way, a, b)) levels[way].tie(c, d);
  }

  // Where the side of something round is the end of the part, its middle is half as far from there as it is wide.
  for (const f of cylinders.filter((c) => c.outside && c.turn > 359)) {
    const r = f.middle[1];
    if (!across.some((wide) => near(wide, 2 * r))) continue;
    for (const k of WAYS.filter((w) => !isAlong(f.along, w))) {
      const [low, high] = [f.on[k] - r, f.on[k] + r];
      if (near(low, shape.min[k])) levels[k].tie(f.on[k], low);
      if (near(high, shape.max[k])) levels[k].tie(f.on[k], high);
    }
  }

  // ----- Whether every face follows from it

  /** Known by itself, or by something that is as far from it as one of these. */
  const isKnown = (way: Way, at: number, by: readonly number[] = []) =>
    [0, ...by].some((n) => [at - n, at + n].some((to) => levels[way].areTied(base[way], to)));

  const isFlatTold = (f: FlatFace): boolean => {
    const way = wayOf(f.looks);
    if (way !== undefined) return isKnown(way, f.min[way], depths);
    const along = WAYS.find((k) => near(f.looks[k], 0));
    if (along === undefined) {
      // Slanted every way, as where three bevels meet: it is where its corners are.
      const corners = shape.seams.filter((s) => s.of.includes(f.id)).flatMap((s) => [s.from, s.to]);
      return corners.length > 2 && corners.every((p) => WAYS.every((k) => isKnown(k, p[k], bevels))); // prettier-ignore
    }
    // The sides of a hex or a square are all as far from the middle line as the two that are measured.
    if (round && along === main) {
      const off = Math.abs(f.at - dot(f.looks, round.start));
      return plan.sizes.some(
        (s) => (s.what === 'hex' || s.what === 'square') && near(s.value, 2 * off),
      );
    }
    // A slant is told by where both its ends are.
    const ends = shape.seams.filter(
      (s) =>
        s.of.includes(f.id) &&
        s.runs === 'line' &&
        WAYS.every((k) => k === along || near(s.from[k], s.to[k])),
    );
    return (
      ends.length > 1 &&
      ends.every((s) => WAYS.every((k) => k === along || isKnown(k, s.from[k], bevels)))
    );
  };

  /** A corner, or the round end of a slot, is as far from the walls it joins as it is round: from a floor too. */
  const isPlaced = (f: RoundFace): boolean => {
    const r = f.middle[1];
    const by = f.turn > 359 ? [] : [r, ...depths.map((deep) => Math.abs(deep - r))];
    return WAYS.every((k) => isAlong(f.along, k) || isKnown(k, f.on[k], by));
  };
  /** How far a face stands from the middle line of a round part, whichever way. */
  const offOf = (f: RoundFace) => Math.hypot(...WAYS.map((k) => (k === main ? 0 : f.on[k] - base[k]))); // prettier-ignore
  /** A shaft or a hole has a diameter, also where something is cut into it; a corner or a groove a radius. */
  const isShaft = (f: RoundFace) =>
    f.turn > 359 || (main !== null && isAlong(f.along, main) && near(offOf(f), 0));
  const isWide = (f: RoundFace): boolean =>
    (isShaft(f) ? across.map((n) => n / 2) : [...radii, ...after.floors]).some((r) => near(r, f.middle[1])) || // prettier-ignore
    // The round ends of a slot are as wide as the slot.
    (f.turn < 359 && WAYS.some((k) => !isAlong(f.along, k) && [-1, 1].every((side) => isKnown(k, f.on[k] + side * f.middle[1])))); // prettier-ignore
  const isRoundTold = (f: RoundFace): boolean => {
    if (!isWide(f)) return false;
    if (isPlaced(f)) return true;
    // One of several, evenly round the middle line: placed by those that are measured.
    const isOneOf = (g: RoundFace) =>
      wayOf(g.along) === main && near(g.middle[1], f.middle[1]) && near(offOf(g), offOf(f));
    return wayOf(f.along) === main && cylinders.some((g) => isOneOf(g) && isPlaced(g));
  };
  /** An edge that is rounded or slanted all along a round one: the outline of a round part has its own proof. */
  const isEdgeTold = (f: RoundFace): boolean => {
    if (round?.own.has(f.id)) return true;
    // Round a hole it is said with the hole, and round anything else with a size of its own.
    const isOfHole = f.turn > 359 && !f.outside;
    if (f.kind !== 'cone') {
      const own = arcOf(f)?.radius ?? 0;
      const said = f.turn > 359 && f.outside ? radii : [...(isOfHole ? after.edges : radii), ...after.floors]; // prettier-ignore
      return said.some((r) => near(r, own));
    }
    // Both its ends are as wide as something on the sheet, or a bevel away from it. The point a drill
    // leaves is no size of the part.
    const by = [0, ...(isOfHole ? after.bevels : bevels)];
    const wide = [...across.map((n) => n / 2), ...radii];
    return f.ends.every(([, r]) => r < 1e-3 || wide.some((n) => by.some((b) => near(Math.abs(r - n), b)))); // prettier-ignore
  };
  // Of a part that isn't round each hole and each boss is told, or counted with those that are like it. Two can
  // be as wide and not alike, as one that is tapped and one that isn't.
  const lines = new Map<string, RoundFace>();
  for (const f of round ? [] : cylinders.filter((c) => c.turn > 359)) {
    const place = WAYS.map((k) => (isAlong(f.along, k) ? '' : key(f.on[k])));
    lines.set([key(f.middle[1]), ...place].join(), f);
  }
  const alone = [...lines.values()].filter((f, i, all) => {
    const isAsWide = (n: number) => near(n, 2 * f.middle[1]);
    const before = all.slice(0, i).filter((g) => isAsWide(2 * g.middle[1])).length;
    return isRoundTold(f) && before >= counted.filter(isAsWide).length;
  });
  return [
    ...shape.flats.filter((f) => !isFlatTold(f)),
    ...cylinders.filter((f) => !isRoundTold(f)),
    ...alone,
    ...shape.rounds.filter((f) => f.kind !== 'cylinder' && !isEdgeTold(f)),
  ];
}
