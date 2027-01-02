import { AXES, PLANE_AXES, type Axis, type DesignStep, type Plane } from './steps';
import { divided, half, less, plain, product, root, scaled, sum, sumOf, type Now, type Sum } from './sums'; // prettier-ignore
import { formulasIn } from './ties';
import { LEAST_TILT } from './tilt';
import { near, SAME } from './vectors';

/**
 * Where the things a part is made of are, in formulas over the designer's sizes (docs/threads.md): where
 * each step stands, how far it goes, and where its outline ends a thread that runs into it or across it. A
 * place that COAL's build reads off the finished part is looked up among them (`thread-formulas.ts`).
 */

/** The plane that a line along an axis stands square on. */
export const SQUARE: Readonly<Record<Axis, Plane>> = { X: 'YZ', Y: 'XZ', Z: 'XY' };

/** A place in the part. */
export type Place = readonly [Sum, Sum, Sum];
const onPlane = (
  plane: Plane,
  at: readonly (number | string)[] = [0, 0],
  out: number | string,
): Place => {
  const { first, second } = PLANE_AXES[plane];
  const told = (a: Axis) => (a === first ? at[0] : a === second ? at[1] : out);
  return AXES.map((a) => sumOf(told(a))) as unknown as Place;
};

/** Turned round an axis of the part, as a right-handed screw goes in along it. */
function turned(p: Place, axis: Axis, degrees: number): Place {
  const [u, v] = [1, 2].map((k) => (AXES.indexOf(axis) + k) % 3) as [number, number];
  const [cos, sin] = [Math.cos, Math.sin].map((of) => of((degrees * Math.PI) / 180)) as [number, number]; // prettier-ignore
  const at = [...p];
  at[u] = less(scaled(p[u]!, cos), scaled(p[v]!, sin));
  at[v] = sum(scaled(p[u]!, sin), scaled(p[v]!, cos));
  return at as unknown as Place;
}

/** A place of an outline on its plane, as formulas. Where a thread goes along that plane it is told as [along, out]. */
type Spot = readonly [Sum, Sum];
/** A corner, and what bends it there. */
interface Corner {
  at: Spot;
  bent?: Sum;
}
type Side = readonly [Corner, Corner];
/** A circle, or what is part of one. */
interface Round {
  at: Spot;
  radius: Sum;
}
interface Drawn {
  sides: Side[];
  rounds: Round[];
}
/** A round shaft, or a stretch of one that is all of one width: how wide, and where along its line it ends on either side. */
export interface Shaft {
  wide: Sum;
  ends: readonly [Sum, Sum];
}

/** Where a straight side that slopes is so far out. */
function crossing([p, q]: Side, out: Sum, now: Now): Sum[] {
  const [run, rise] = [less(q.at[0], p.at[0]), less(q.at[1], p.at[1])];
  if (p.bent || q.bent || run.length === 0 || near(now(rise), 0)) return [];
  const way = Math.sign(now(run));
  return [sum(p.at[0], scaled(divided(product(scaled(run, way), less(out, p.at[1])), rise), way))];
}
/** And where a circle is. */
function around({ at, radius }: Round, out: Sum): Sum[] {
  const off = less(out, at[1]);
  const far = root(less(product(radius, radius), product(off, off)));
  return [sum(at[0], far), less(at[0], far)];
}
/** Both, for all of an outline. */
const slopesAt = ({ sides, rounds }: Drawn, out: Sum, now: Now): Sum[] => [...sides.flatMap((s) => crossing(s, out, now)), ...rounds.flatMap((r) => around(r, out))]; // prettier-ignore
/** From where to where along it a side is at least as far out as `low`, and no further than `high`: two places, or none. */
function between([p, q]: Side, low: Sum, high: Sum | null, now: Now): Sum[] {
  const [a, b] = [p, q].map(({ at }) => now(at[1])) as [number, number];
  const [least, most] = [now(low), high ? now(high) : Infinity];
  if (Math.max(a, b) < least + (high ? SAME : -SAME) || Math.min(a, b) > most - SAME) return [];
  // Straight down it is as far along everywhere.
  const at = (out: Sum) => crossing([{ at: p.at }, { at: q.at }], out, now)[0] ?? p.at[0];
  return [p, q].map((corner, i) => {
    const out = [a, b][i]!;
    return out < least - SAME ? at(low) : high && out > most + SAME ? at(high) : corner.at[0];
  });
}
/** The same outline told as [out, along]. */
function turnedOver({ sides, rounds }: Drawn): Drawn {
  const over = <T extends Corner | Round>(p: T): T => ({ ...p, at: [p.at[1], p.at[0]] });
  return { sides: sides.map(([p, q]) => [over(p), over(q)]), rounds: rounds.map(over) };
}
/** How far from an axis a place is that stands so far to one side of it and so far to the other. */
function awayFrom(far: readonly Sum[], now: Now): Sum {
  const beside = far.filter((of) => Math.abs(now(of)) > SAME);
  if (beside.length > 1) return root(sum(...beside.map((of) => product(of, of))));
  const [only = []] = beside;
  return now(only) < 0 ? scaled(only, -1) : only;
}
/** The circle through three places, as `circleOf` has it. No equation holds a formula so long: it only says which sizes move the arc. */
function throughThree([a, b, c]: [Corner, Corner, Corner]): Round {
  const [[bx, by], [cx, cy]] = [b, c].map(({ at }) => at.map((v, i) => less(v, a.at[i]!))) as unknown as [Spot, Spot]; // prettier-ignore
  const twice = scaled(less(product(bx, cy), product(by, cx)), 2);
  const [bb, cc] = [sum(product(bx, bx), product(by, by)), sum(product(cx, cx), product(cy, cy))];
  const x = divided(less(product(cy, bb), product(by, cc)), twice);
  const y = divided(less(product(bx, cc), product(cx, bb)), twice);
  return { at: [sum(a.at[0], x), sum(a.at[1], y)], radius: root(sum(product(x, x), product(y, y))) }; // prettier-ignore
}

type Amount = number | string;
/**
 * Whether a step stands at an angle to the part. No formula here says where one like that meets a line, or how far it goes:
 * so it has no place of its own among those a thread can end at, and its sizes are told by name (`thread-formulas.ts`).
 */
export const isAskew = (step: DesignStep, now: Now): boolean =>
  'tilt' in step && !!step.tilt?.some(({ by }) => Math.abs(now(sumOf(by))) >= LEAST_TILT);
const spotOf = (p: readonly Amount[] = [0, 0]): Spot => [sumOf(p[0]), sumOf(p[1])];
const closed = (all: Corner[]) => all.map((p, i): Side => [p, all[(i + 1) % all.length]!]);

/** An outline that is told place after place. */
function placeByPlace(places: Extract<DesignStep, { do: 'spin' }>['points']): Drawn {
  const corners = places.map((p): Corner => {
    if (Array.isArray(p)) return { at: spotOf(p) };
    if ('through' in p) return { at: spotOf(p.through), bent: [] };
    return p.round === undefined
      ? { at: spotOf(p.at) }
      : { at: spotOf(p.at), bent: sumOf(p.round) };
  });
  const next = (i: number) => corners[(i + corners.length) % corners.length]!;
  const arcs = corners.flatMap((p, i) => ('through' in places[i]! ? [throughThree([next(i - 1), p, next(i + 1)])] : [])); // prettier-ignore
  return { sides: closed(corners), rounds: arcs };
}

/** What a step draws on its plane, in the plane's own order. */
function drawnBy(step: DesignStep): Drawn {
  if (step.do === 'spin' || step.do === 'groove') return placeByPlace(step.points);
  if (step.do === 'hole') return { sides: [], rounds: step.at.map((p) => ({ at: spotOf(p), radius: half(step.diameter) })) }; // prettier-ignore
  if (!('outline' in step)) return { sides: [], rounds: [] };
  const o = step.outline;
  if (o.shape === 'points') return placeByPlace(o.points);
  if (o.shape === 'curve') return placeByPlace(o.places);
  const [u, v] = spotOf(o.at);
  if (o.shape === 'circle')
    return { sides: [], rounds: [{ at: [u, v], radius: half(o.diameter) }] };

  const { first } = PLANE_AXES[step.plane];
  const liesAlong = o.shape === 'rectangle' || (o.shape === 'slot' ? o.along === first : o.bulges[1] !== first); // prettier-ignore
  const place = (along: Sum, beside: Sum): Spot => liesAlong ? [sum(u, along), sum(v, beside)] : [sum(u, beside), sum(v, along)]; // prettier-ignore
  const [long, wide] = [half(o.length), half(o.width)];
  const atEnds = (radius: Sum, far: Sum, up: Sum = []) => [1, -1].map((way): Round => ({ at: place(scaled(far, way), up), radius })); // prettier-ignore
  if (o.shape !== 'band') {
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => ({ at: place(scaled(long, a!), scaled(wide, b!)) })); // prettier-ignore
    return { sides: closed(corners), rounds: o.shape === 'slot' ? atEnds(wide, less(long, wide)) : [] }; // prettier-ignore
  }
  // Both sides of a bend are round one middle. Its flat ends point at that, its round ones stand on its middle line.
  const [bend, sign] = [sumOf(o.radius), o.bulges[0] === '+' ? 1 : -1];
  const middle: Corner = { at: place([], scaled(bend, -sign)) };
  const rounds = [sum(bend, wide), less(bend, wide)].map((radius) => ({ ...middle, radius }));
  if (o.along !== undefined) return { sides: [], rounds };
  const [from, far] = o.ends === 'flat' ? [sum(bend, wide), long] : [bend, less(long, wide)];
  const up = less(root(less(product(from, from), product(far, far))), bend);
  const ends = atEnds(wide, far, scaled(up, sign));
  return o.ends === 'flat' ? { sides: ends.map((p) => [middle, { at: p.at }]), rounds } : { sides: [], rounds: [...rounds, ...ends] }; // prettier-ignore
}

/**
 * The same for a thread that goes along an axis of the part, as [along, out]. `across`: the axis that `out` is
 * counted along. What is turned round the thread's own axis has none: there `out` is how far from it, on whichever
 * side of it the outline is drawn.
 */
export function seenAlong(step: DesignStep, axis: Axis, now: Now): Drawn & { across?: Axis } {
  if (!('plane' in step)) return { sides: [], rounds: [] };
  const { first, second, out } = PLANE_AXES[step.plane];
  const { sides, rounds } = drawnBy(step);
  if ((step.do === 'spin' || step.do === 'groove') && step.axis !== axis) {
    // From its side it is as round as it is turned.
    const across = AXES.find((a) => a !== axis && a !== step.axis)!;
    return { across, sides: [], rounds: sides.map(([p]) => ({ at: [[], []], radius: p.at[step.axis === first ? 1 : 0] })) }; // prettier-ignore
  }
  if (out === axis) return { sides: [], rounds: [] };
  const across = 'axis' in step ? undefined : axis === first ? second : first;
  const [along, beside] = axis === first ? ([0, 1] as const) : ([1, 0] as const);
  const isBelow = !across && sides.some(([p]) => now(p.at[beside]) < -SAME);
  const seen = <T extends Corner | Round>(p: T): T => ({ ...p, at: [p.at[along], scaled(p.at[beside], isBelow ? -1 : 1)] }); // prettier-ignore
  return { ...(across && { across }), sides: sides.map(([p, q]) => [seen(p), seen(q)]), rounds: rounds.map(seen) }; // prettier-ignore
}

/** How far a step goes along an axis of the part: its flat ends, its corners, and where what is round is widest. */
function endsOf(step: DesignStep, axis: Axis, now: Now): Sum[] {
  if ('from' in step && PLANE_AXES[step.plane].out === axis) return [sumOf(step.from), sumOf(step.to)]; // prettier-ignore
  const { across, sides, rounds } = seenAlong(step, axis, now);
  const widest = across ? rounds.flatMap(({ at, radius }) => [sum(at[0], radius), less(at[0], radius)]) : []; // prettier-ignore
  return [...sides.map(([, q]) => q.at[0]), ...widest];
}

/**
 * Where what steps draw can end a groove: `flat`, at their ends and their corners; `sloped`, where a side slopes or
 * bends past the groove's bottom. `elsewhere`: the ends and corners of what is not on its way at all. And what they leave
 * round its line, as far out as is asked: `solid`, from where to where they put material all round it, two by two; `gone`,
 * where they begin or end to take some of that away.
 */
export type Met = Record<'flat' | 'sloped' | 'elsewhere' | 'solid' | 'gone', Sum[]>;
const met = (of: (key: keyof Met) => Sum[]): Met => ({ flat: of('flat'), sloped: of('sloped'), elsewhere: of('elsewhere'), solid: of('solid'), gone: of('gone') }); // prettier-ignore
export const together = (all: readonly Met[]) => met((key) => all.flatMap((m) => m[key]));
/** The same place with one of its numbers changed. */
const withOne = (p: Place, axis: Axis, by: (at: Sum) => Sum) => p.map((at, i) => (AXES[i] === axis ? by(at) : at)) as unknown as Place; // prettier-ignore

/** Where the steps of a part are, each by its name. */
export function placesIn(steps: readonly DesignStep[], now: Now) {
  const byName = new Map(steps.map((s) => [s.name, s]));
  const eachOf = (count: Amount) => Array.from({ length: Math.round(now(sumOf(count))) }, (_, i) => i); // prettier-ignore
  /** How far each copy of a ring is turned from the first. */
  const anglesOf = ({ count, angle }: Extract<DesignStep, { do: 'repeat_circle' }>) => {
    const [many, whole] = [now(sumOf(count)), now(sumOf(angle))];
    return eachOf(count).map((i) => (i * whole) / (whole === 360 ? many : many - 1));
  };
  /** Where what a step draws stands: the middle of its outline, or each of its holes where it opens. */
  const standing = (name: string): Place[] => {
    const step = byName.get(name);
    switch (step?.do) {
      case 'pull':
      case 'cut':
        return [onPlane(step.plane, 'at' in step.outline ? step.outline.at : undefined, step.from)];
      case 'hole':
        return step.at.map((p) => onPlane(step.plane, p, step.from));
      case 'thread':
        return (step.at ?? []).map((p) => onPlane(SQUARE[step.face[1] as Axis], p, 0));
      case 'spin':
      case 'groove':
        return [[[], [], []]];
      case 'mirror':
        return step.of.flatMap(standing).map((p) => withOne(p, PLANE_AXES[step.plane].out, (at) => scaled(at, -1))); // prettier-ignore
      case 'repeat_row':
        return standing(step.of).flatMap((p) => eachOf(step.count).map((i) => withOne(p, step.axis, (at) => sum(at, scaled(sumOf(step.spacing), i))))); // prettier-ignore
      case 'repeat_circle':
        return standing(step.of).flatMap((p) => anglesOf(step).map((degrees) => turned(p, step.axis, degrees))); // prettier-ignore
      // The first one, and no formula says where a bend takes the others.
      case 'repeat_curve':
        return standing(step.of);
      default:
        return [];
    }
  };
  /**
   * Where a step can end a groove that winds along an axis of the part round `line`, its bottom so `far` from it.
   * A copy sees the line where the first one would see it from there. `inner`: what it takes away nearer to the line than that
   * is a bore, and counts for nothing.
   */
  const metBy = (name: string, axis: Axis, line: Place, far: Sum, inner = far): Met => {
    const step = byName.get(name)!;
    const copy = (of: string, on: Axis, there: (at: Sum) => Sum, back: (at: Sum) => Sum): Met => {
      const all = metBy(of, axis, withOne(line, on, there), far, inner);
      return on === axis ? met((key) => all[key].map(back)) : all;
    };
    if (step.do === 'mirror') {
      const other = (at: Sum) => scaled(at, -1);
      return together(step.of.map((of) => copy(of, PLANE_AXES[step.plane].out, other, other)));
    }
    if (step.do === 'repeat_row') {
      const [count, spacing] = [sumOf(step.count), sumOf(step.spacing)];
      // The last one is the last, however many there are.
      const by = eachOf(step.count).map((i) => i > 0 && i === now(count) - 1 ? product(spacing, less(count, plain(1))) : scaled(spacing, i)); // prettier-ignore
      return together(by.map((far) => copy(step.of, step.axis, (at) => less(at, far), (at) => sum(at, far)))); // prettier-ignore
    }
    if (step.do === 'repeat_circle' && step.axis === axis) {
      const back = anglesOf(step).map((degrees) => turned(line, axis, -degrees));
      return together(back.map((from) => metBy(step.of, axis, from, far, inner)));
    }
    if ('of' in step) return metBy(step.of, axis, line, far, inner);
    if (isAskew(step, now)) return { flat: [], sloped: [], elsewhere: [], solid: [], gone: [] };

    /** From where to where it goes beside the line, one way across and the other. */
    const besides = AXES.flatMap((a, i) => {
      if (a === axis) return [];
      const ends = endsOf(step, a, now).map((end) => now(end) - now(line[i]!));
      return [[Math.min(...ends), Math.max(...ends)] as const];
    });
    const isThere = besides.every(([from, to]) => from < now(far) && to > -now(far));
    const ends = endsOf(step, axis, now);
    if (!isThere) return { flat: [], sloped: [], elsewhere: ends, solid: [], gone: [] };
    const seen = seenAlong(step, axis, now);
    const at = (a: Axis) => line[AXES.indexOf(a)]!;
    // What is turned round this axis is as far from the line on one side as on the other, where that runs along the middle.
    const aside = seen.across ? at(seen.across) : awayFrom(AXES.filter((a) => a !== axis).map(at), now); // prettier-ignore
    const outs = seen.across || aside.length > 0 ? [sum(aside, far), less(aside, far)] : [far];
    const sloped = outs.flatMap((out) => slopesAt(seen, out, now));
    if ('points' in step && step.axis !== axis) {
      // Across a turned body it runs out where that is as wide as it is there, a little to either side.
      const profile = turnedOver(seenAlong(step, step.axis, now));
      const wide = [sum(at(step.axis), far), less(at(step.axis), far)].flatMap((along) => slopesAt(profile, along, now)); // prettier-ignore
      sloped.push(...wide.flatMap((radius) => aside.length > 0 ? around({ at: [[], []], radius }, aside) : [radius, scaled(radius, -1)])); // prettier-ignore
    }

    // What is turned round this very line comes as near to it as it is drawn, and anything else as near as it goes across.
    const isAdding = step.do === 'pull' || step.do === 'spin';
    const isTurned = 'points' in step && step.axis === axis && aside.length === 0;
    const isAllRound = besides.every(([from, to]) => from < SAME - now(far) && to > now(far) - SAME); // prettier-ignore
    const isBore = besides.every(([from, to]) => from > -now(inner) - SAME && to < now(inner) + SAME); // prettier-ignore
    const inOrder = [...ends].sort((a, b) => now(a) - now(b));
    const whole = (isAdding ? isAllRound : !isBore) ? [inOrder[0]!, inOrder.at(-1)!] : [];
    const [low, high] = isAdding ? [far, null] : [inner, far];
    const left = isTurned ? seen.sides.flatMap((s) => between(s, low, high, now)) : whole;
    return { flat: ends, sloped, elsewhere: [], solid: isAdding ? left : [], gone: isAdding ? [] : left }; // prettier-ignore
  };
  /** The round shafts that a step makes along an axis of the part. */
  const shaftsOf = (name: string, axis: Axis): Shaft[] => {
    const step = byName.get(name)!;
    const moved = (all: Shaft[], by: (at: Sum) => Sum) =>
      all.map(({ wide, ends }): Shaft => ({ wide, ends: [by(ends[0]), by(ends[1])] }));
    if (step.do === 'mirror') {
      const all = step.of.flatMap((of) => shaftsOf(of, axis));
      return PLANE_AXES[step.plane].out === axis ? moved(all, (at) => scaled(at, -1)) : all;
    }
    if (step.do === 'repeat_row' && step.axis === axis) {
      const all = shaftsOf(step.of, axis);
      return eachOf(step.count).flatMap((i) => moved(all, (at) => sum(at, scaled(sumOf(step.spacing), i)))); // prettier-ignore
    }
    if ('of' in step) return shaftsOf(step.of, axis);
    if (isAskew(step, now)) return [];
    if (step.do === 'pull') {
      const { outline, plane, from, to } = step;
      const isShaft = outline.shape === 'circle' && PLANE_AXES[plane].out === axis;
      return isShaft ? [{ wide: sumOf(outline.diameter), ends: [sumOf(from), sumOf(to)] }] : [];
    }
    if (!('points' in step) || step.axis !== axis) return [];
    const walls = seenAlong(step, axis, now).sides.filter(([p, q]) => near(now(p.at[1]), now(q.at[1]))); // prettier-ignore
    return walls.map(([p, q]) => ({ wide: scaled(p.at[1], 2), ends: [p.at[0], q.at[0]] }));
  };
  /** How wide the round bores are that a step makes along an axis of the part. */
  const boresOf = (name: string, axis: Axis): Sum[] => {
    const step = byName.get(name)!;
    if ('of' in step) return [step.of].flat().flatMap((of) => boresOf(of, axis));
    if (!('from' in step) || PLANE_AXES[step.plane].out !== axis || isAskew(step, now)) return [];
    if (step.do === 'hole') return [sumOf(step.diameter)];
    return step.do === 'cut' && step.outline.shape === 'circle'
      ? [sumOf(step.outline.diameter)]
      : [];
  };
  /** Every formula of a step, and of what it repeats or mirrors. */
  const formulasOf = (name: string): Sum[] => {
    const step = byName.get(name)!;
    const from = 'of' in step ? [step.of].flat().flatMap(formulasOf) : [];
    return [...formulasIn(step).map(sumOf), ...from];
  };
  return { standing, metBy, shaftsOf, boresOf, formulasOf };
}
