import type { ThreadFacts } from './compare';
import { sizesIn } from './formula';
import { circleOf } from './outline';
import { isAskew, placesIn, seenAlong, together, type Met, type Place, type Shaft } from './step-places'; // prettier-ignore
import { AXES, PLANE_AXES, type Axis, type DesignSize, type DesignStep } from './steps';
import { above, divided, less, nowBy, plain, product, root, scaled, sine, smaller, sum, sumOf, tangent, written, type Now, type Sum } from './sums'; // prettier-ignore
import { grooveOf, PAST_THE_RIDGE, threadFault, type Groove, type ThreadNumbers } from './thread-form'; // prettier-ignore
import { formulasIn, isTooLong, worthOf } from './ties';
import { isInLine, near, SAME } from './vectors';

/**
 * A thread in formulas over the designer's sizes (docs/threads.md): where its line stands,
 * where its groove begins, how far it goes, and the corners of the groove. COAL's build has read these
 * places off the finished part, as numbers. Which sizes they come from is looked up here, among the
 * places that the steps name (`step-places.ts`): then a thread in SolidWorks goes along when its shaft
 * grows. Where no formula says it, a number stays as it is, and the sizes that should move it are told by name.
 *
 * What a groove looks like, and how it ends, both programs have from `grooveOf` in thread-form.ts, in numbers.
 * Here the same stands in formulas. Where the two part, a test finds a number that no size drives.
 */

/** Where a thread is on the part, as COAL's build found it. */
export type Where = NonNullable<Extract<ThreadFacts, { cut: true }>['at']>;
export type ThreadedStep = Extract<DesignStep, { do: 'thread' | 'hole' }>;
type Edge = Extract<DesignStep, { do: 'round' }>['edges'][number];

// ----- The groove

export interface GrooveInFormulas {
  /** By its numbers. */
  numbers: (value: Now) => ThreadNumbers;
  /** What these come from. */
  from: Sum[];
  /**
   * Whether these formulas still give the groove with other sizes. Each radius at its root goes by the rule that gives it
   * today, as it is told or made to fit: a size can turn one into the other, or have the bottom run back into itself.
   */
  isKept: (value: Now) => boolean;
  /**
   * The radii as told, each no larger than the bottom has room for, and whether a groove with these is kept. Only where
   * both are told, or one for both, and leave a flat between them: with less than that they are made to fit already.
   */
  capped?: { radii: Sum[]; isKept: (value: Now) => boolean };
  /** The radii as told, where with other sizes the groove would not have them so, or not have what fits. */
  stuck: Sum[];
  pitch: Sum;
  /** How far one turn takes it, and how many wind side by side. */
  lead: Sum;
  starts: Sum;
  /** From its line to the surface, to the bottom of the groove, and how deep that is. */
  surface: Sum;
  bottom: Sum;
  deep: Sum;
  /** From the middle of the groove to its mouth, and to where each wall meets the bottom: first the wall nearer the start. */
  mouth: Sum;
  feet: readonly [Sum, Sum];
  /** What its radii may come from. */
  rounds: Sum[];
  /** How far before a wall it stops, and how far it winds on where nothing stops it. */
  clear: Sum;
  runsOn: Sum;
}

/** The radii at the root of a groove, first that of the wall nearer the start; 0 for a sharp corner. */
const radiiOf = ({ pieces }: Groove) => [pieces[1]!, pieces.at(-2)!].map((p) => ('arc' in p ? circleOf(p.arc).radius : 0)); // prettier-ignore

/** `fromFloor`: it goes in from the other end of its hole than the one that is told first. */
function grooveIn(own: ThreadedStep, now: Now, fromFloor = false): GrooveInFormulas {
  const thread = own.do === 'hole' ? own.thread! : own;
  const { form } = thread;
  // Which side comes first goes by the end it starts at, as in `solveThread` and `otherWayRound`.
  const startsAt = own.do === 'thread' ? own.face : `${now(sumOf(own.from)) > now(sumOf(own.to)) ? '+' : '-'}${PLANE_AXES[own.plane].out}`; // prettier-ignore
  const [slanted, steep] = [[form?.slanted, form?.slantedRound], [form?.steep, form?.steepRound]] as const; // prettier-ignore
  const isSteepFirst = (form?.steepFaces === startsAt) !== fromFloor;
  const [front, back] = isSteepFirst ? [steep, slanted] : [slanted, steep];
  const core = own.do === 'hole' ? own.diameter : form?.core;
  const numbers = (value: Now): ThreadNumbers => {
    const of = (raw: number | string | undefined) => value(sumOf(raw));
    return {
      diameter: of(thread.diameter),
      pitch: of(thread.pitch),
      ...(own.do === 'hole' && { hole: of(own.diameter) }),
      ...(form && {
        form: {
          core: of(core),
          crest: of(form.crest),
          front: of(front[0]),
          back: of(back[0]),
          ...(front[1] !== undefined && { frontRound: of(front[1]) }),
          ...(back[1] !== undefined && { backRound: of(back[1]) }),
        },
      }),
    };
  };

  // A machine thread has the corners of the standard (ISO 68-1), as in thread-form.ts.
  const pitch = sumOf(thread.pitch);
  const starts = sumOf(thread.starts ?? 1);
  const outer = scaled(sumOf(thread.diameter), 1 / 2);
  const inner = core === undefined ? less(outer, scaled(pitch, (5 / 16) * Math.sqrt(3))) : scaled(sumOf(core), 1 / 2); // prettier-ignore
  const deep = less(outer, inner);
  const leans = [back[0] ?? 30, front[0] ?? 30].map(sumOf);
  const slopes = leans.map(tangent);
  /** How far each wall gets along on its way down to the bottom. */
  const reaches = slopes.map((slope) => product(deep, slope));
  const today = grooveOf(numbers(now));
  // Where its walls meet in a point the crest gives way.
  const isPoint = today.pieces.length === 2;
  const mouth = isPoint ? scaled(sum(...reaches), 1 / 2)
    : form ? scaled(less(pitch, sumOf(form.crest)), 1 / 2)
    : own.do === 'hole' ? sum(scaled(pitch, 1 / 16), reaches[0]!)
    : scaled(pitch, 7 / 16); // prettier-ignore
  const feet = reaches.map((reach) => less(mouth, reach)) as [Sum, Sum];

  // Its radii are as they are told, or as thread-form.ts makes them fit: both a little smaller; as large as
  // the groove is deep; or so large that a flat is left that can be seen.
  const told = [back[1], front[1]].map(sumOf);
  const flat = less(scaled(mouth, 2), product(deep, sum(...slopes)));
  const uses = leans.map((lean) => tangent(less(plain(45), scaled(lean, 1 / 2))));
  const rounds = told.every((r) => r.length === 0)
    ? []
    : [
        ...told,
        ...told.map((r) =>
          divided(product(r, flat), sum(...told.map((q, i) => product(q, uses[i]!)))),
        ),
        ...leans.map((lean) => divided(scaled(deep, 0.9), less(plain(1), sine(lean)))),
        ...[0, 1].map((i) => divided(less(flat, sum(product(told[1 - i]!, uses[1 - i]!), plain(0.01001))), uses[i]!)), // prettier-ignore
      ];

  /**
   * Whether a groove with such a mouth and such radii is still right with other sizes. Its bottom must not run back into
   * itself, and no rounding may be higher than the groove is deep. And it is the one that is worked out anew, but for as
   * much as that itself moves to make a radius fit. Numbers that make no thread at all have no other to be held to.
   */
  const isRight = (value: Now, wide: number, radii: readonly number[]) => {
    const use = uses.map(value);
    const taken = radii.reduce((all, r, i) => all + r * use[i]!, 0);
    // How high a rounding goes, and how far it stands off its corner, both by how much of the bottom it takes.
    const isHigher = (r: number, u: number) => (2 * r * u ** 2) / (1 + u ** 2) > value(deep);
    if (taken > value(flat) + 1e-6 || radii.some((r, i) => isHigher(r, use[i]!))) return false;
    if (threadFault(numbers(value))) return true;
    const anew = grooveOf(numbers(value));
    const moved = radiiOf(anew).map((r, i) => (r - radii[i]!) * (Math.hypot(1, use[i]!) - 1));
    return [anew.mouth - wide, ...moved].every((by) => Math.abs(by) < 0.02);
  };
  const isKept = (value: Now) => {
    const kept = grooveOf(numbers(value), numbers(now));
    return isRight(value, kept.mouth, radiiOf(kept));
  };
  const isRound = told.some((r) => now(r) > 0);
  const hasFlat = today.pieces.slice(1, -1).some((p) => 'line' in p);
  /** One that isn't told is as large as the other, where there is room for that: it stands for both then. */
  const isBoth = told.map(
    (r, i) => [back[1], front[1]][i] === undefined && near(radiiOf(today)[i]!, now(told[1 - i]!)),
  );
  const asked = told.map((r, i) => (isBoth[i] ? told[1 - i]! : r));
  const isTold =
    isRound && hasFlat && [back[1], front[1]].every((r, i) => r !== undefined || isBoth[i]);
  /**
   * As told, and should the two ever take more of the bottom than there is, each smaller by its share of that: so that a
   * flat of 0.02 stays between them. What the angles take of it follows them too. Where that is too long for one equation
   * only the side that leans more does, which takes most, and the rest is as it is today.
   */
  const cappedRadii = () => {
    const need = asked.reduce((all, r, i) => all + now(r) * now(uses[i]!), 0);
    const leansMore = now(leans[0]!) > now(leans[1]!) ? 0 : 1;
    for (const isWhole of [true, false]) {
      const asToday = (of: Sum) => (isWhole ? of : plain(Math.ceil(now(of) * 1e3) / 1e3));
      const sides = sum(...slopes.map((slope, i) => (i === leansMore ? slope : asToday(slope))));
      const taken = sum(
        ...asked.map((r, i) => product(r, asToday(uses[i]!))),
        product(deep, sides),
      );
      const over = less(sum(taken, sumOf(form?.crest), plain(0.02)), pitch);
      const tooMuch = above(over, Math.round(500 / now(pitch)));
      const short = (of: Sum): Sum =>
        of.map(([text, times]) => [text, Number(times.toPrecision(3))]);
      const radii = asked.map((r) => less(r, short(scaled(tooMuch, now(r) / need))));
      if (radii.every((r, i) => now(r) === now(asked[i]!) && !isTooLong(written(r))))
        return { radii, isKept: (value: Now) => isRight(value, value(mouth), radii.map(value)) };
    }
    return undefined;
  };
  const capped = isTold ? cappedRadii() : undefined;

  // How far before a wall it stops: a tenth of a pitch, or more where a side leans on beyond the surface.
  const tenth = scaled(pitch, 1 / 10);
  const most = divided(scaled(less(pitch, scaled(mouth, 2)), PAST_THE_RIDGE), sum(...slopes));
  const past = now(most) < now(tenth) ? most : tenth;
  const clear = slopes
    .map((slope) => sum(product(past, slope), plain(0.02)))
    .reduce((a, b) => (now(b) > now(a) ? b : a), tenth);
  return {
    numbers,
    from: formulasIn([own.diameter, thread.diameter, thread.pitch, form]).map(sumOf),
    isKept,
    capped,
    // Where they meet today the sketch has no flat, and with more room there would have to be one. And where no equation
    // holds that they give way, they are as told also when there is no room for that.
    stuck: isRound && (!hasFlat || (isTold && !capped)) ? told : [],
    pitch,
    // Only a thread of several has another beside its first groove: one of a single start stays one.
    lead: now(starts) > 1 ? product(pitch, starts) : pitch,
    starts: now(starts) > 1 ? starts : plain(1),
    surface: own.do === 'hole' ? inner : outer,
    bottom: own.do === 'hole' ? outer : inner,
    deep,
    mouth,
    feet,
    rounds,
    clear,
    // A share of the pitch.
    runsOn: scaled(pitch, today.runsOn / now(pitch)),
  };
}

// ----- The thread

interface EndInFormulas {
  /** Where in the part it is. */
  place: Sum;
  /** How far beyond it the groove winds on; less than nothing where it stops before. */
  aside: Sum;
  /**
   * Where the thread is cut off at a neck: what is put back of that. A ring as wide as the neck, and so far on. It begins
   * a little inside the groove's bottom, in solid material: what is bored through the shaft stays open.
   */
  ring?: { wide: Sum; inner: Sum; far: Sum };
}

export interface ThreadInFormulas extends GrooveInFormulas {
  axis: Axis;
  /** 1 when it goes the way its axis points, -1 when it goes back. */
  sign: 1 | -1;
  /** Where its line stands; along itself that is nothing. */
  stands: Place;
  /** Where on its line the winding begins, how far on from there it ends, and how many degrees it turns until then. */
  begins: Sum;
  long: Sum;
  turn: Sum;
  /** The corners of the groove along that line, where its winding begins: its mouth, where each wall meets the bottom, and its mouth again. */
  corners: readonly Sum[];
  ends: readonly [EndInFormulas, EndInFormulas];
  /** The designer's sizes it should go by, where nobody can tell how. */
  loose: string[];
}

/**
 * How far inside the groove's bottom that ring begins. A bore comes no nearer to it than twice as far (`ALONG` in the
 * build's thread-places.mjs): the ring lies clear of both.
 */
const INSIDE = 0.025;

export function threadFormulas(sizes: readonly DesignSize[], steps: readonly DesignStep[]) {
  const worth = worthOf(sizes);
  const now = nowBy(worth);
  const { standing, metBy, shaftsOf, boresOf, formulasOf } = placesIn(steps, now);
  /** Whether two formulas give the same whatever the sizes are. */
  const isOne = (f: Sum, g: Sum) => {
    const [a, b] = [f, g].map((of) => worth(written(of))!);
    return a!.every((v, i) => Math.abs(v - b![i]!) < 1e-5);
  };

  const changed = new Map<string, Now[]>();
  /** What formulas come to with a tenth less of one size, and with a tenth more. */
  const changedBy = (name: string): Now[] => {
    const value = sizes.find((s) => s.name === name)?.value ?? null;
    if (value !== null && !changed.has(name)) {
      changed.set(name, [0.9, 1.1].map((share) => nowBy(worthOf(sizes.map((s) => (s.name === name ? { ...s, value: value * share } : s)))))); // prettier-ignore
    }
    return changed.get(name) ?? [];
  };
  /** The sizes in these formulas that a tenth more or less of is too much for this. */
  const tooMuchOf = (of: readonly Sum[], isKept: (value: Now) => boolean) =>
    [...new Set(of.flatMap((f) => sizesIn(written(f))))].filter((name) => !changedBy(name).every(isKept)); // prettier-ignore

  /**
   * `own`: the step that tells the thread. `step`: the one that put it where it is, that one or a mirror
   * or a row of it. Null where its line runs along none of the part's directions. `apart`: the ends that only keep
   * their distance from the end of the part, where they run out over what narrows or bends.
   */
  const formulas = (
    own: ThreadedStep,
    step: string,
    at: Where,
    apart: readonly number[],
  ): ThreadInFormulas | null => {
    const k = at.way.findIndex(isInLine);
    const axis = AXES[k];
    if (!axis) return null;
    const sign = at.way[k]! > 0 ? 1 : -1;
    /** That far on from a place, or back. */
    const on = (from: Sum, far: Sum, way = 1) => sum(from, scaled(far, sign * way));
    const groove = grooveIn(own, now, at.fromFloor);
    const { pitch, surface, bottom, deep, mouth, feet, clear, runsOn } = groove;

    const loose = new Set<string>();
    const isLoose = (of: Sum[]) => of.flatMap((f) => sizesIn(written(f))).forEach((name) => loose.add(name)); // prettier-ignore
    const isTight = (of: Sum[], isKept: (value: Now) => boolean) => tooMuchOf(of, isKept).forEach((name) => loose.add(name)); // prettier-ignore
    /**
     * The formula that gives a number, from the first list that has one. Where two of a list fit today and
     * part when a size changes, nobody can tell which it is: then all but what they share stays the number it is.
     * `within`: how far off it may be, for a number that is read off the part less sharply: then it is the nearest. Two that
     * give the same today are as far from it.
     */
    const match = (value: number, lists: Sum[][], within = SAME): Sum | null => {
      const off = (f: Sum) => Math.abs(now(f) - value);
      const all = lists.map((own) => own.filter((f) => off(f) < within)).find((own) => own.length > 0); // prettier-ignore
      if (!all) return null;
      const least = Math.min(...all.map(off));
      const fits = all.filter((f) => off(f) < least + SAME);
      const [first] = fits as [Sum];
      if (fits.every((f) => isOne(f, first))) return first;
      const shared = first.filter(([text, times]) => fits.every((f) => f.some(([own, many]) => own === text && near(many, times)))); // prettier-ignore
      isLoose(fits.map((f) => less(f, shared)));
      return sum(shared, plain(value - now(shared)));
    };
    /** `made`: what it is made by, to be told where no formula gives it. */
    const find = (value: number, lists: Sum[][], made: Sum[]): Sum => {
      const found = match(value, lists);
      if (!found) isLoose(made);
      return found ?? plain(value);
    };

    // Its line, and where on it the thread is counted from. What stands on the same line comes first.
    const isHere = (p: Place) => p.every((v, i) => i === k || near(now(v), at.on[i]!));
    const today = at.on.map((v) => plain(v)) as unknown as Place;
    const there = steps.filter((s) => metBy(s.name, axis, today, bottom).flat.length > 0);
    const here = there.filter((s) => standing(s.name).some(isHere));
    const mouths = standing(step);
    const lines = [mouths.filter(isHere), here.flatMap((s) => standing(s.name)).filter(isHere)];
    const bends = steps.filter((s) => s.do === 'repeat_curve').flatMap(formulasIn).map(sumOf); // prettier-ignore
    const stands = AXES.map((_, i) => {
      const across = (all: Place[]) => all.map((p) => p[i]!);
      return i === k ? [] : find(at.on[i]!, lines.map(across), [...across(mouths), ...bends]);
    }) as unknown as Place;
    /** What of these steps is that near to its line. */
    const metAt = (all: readonly DesignStep[], far: Sum): Met => together(all.map((s) => metBy(s.name, axis, stands, far))); // prettier-ignore
    const [onLine, onWay] = [metAt(here, bottom), metAt(steps, bottom)];
    // A row of holes has one groove, long enough for each of them: it can end where another one of them does.
    const isRepeated = mouths.length > 1 || steps.some((s) => 'of' in s && [s.of].flat().includes(step)); // prettier-ignore
    const places = [onLine.flat, onWay.flat, isRepeated ? onWay.elsewhere : []];
    /** All that is on its way: for where no formula tells anything. What stands at an angle may be in its way anywhere. */
    const everything = () =>
      steps.filter((s) => there.length === 0 || there.includes(s) || isAskew(s, now)).flatMap((s) => formulasOf(s.name)); // prettier-ignore
    const opens = own.do === 'hole' ? [mouths.filter(isHere), mouths] : [];

    const sides = here.flatMap((s) => seenAlong(s, axis, now).sides);
    /** How much of a wall a rounded or bevelled edge takes, and how far from the end it is so `deep` under the surface. */
    const rounded = (r: Sum) => ({ takes: r, meets: (deep: Sum) => less(r, root(product(deep, less(scaled(r, 2), deep)))) }); // prettier-ignore
    const bevelled = (size: Sum) => ({ takes: size, meets: (deep: Sum) => less(size, deep) });
    const softened = (
      isMeant: (edge: Edge) => boolean,
      isCorner = (_on: Sum, _out: Sum) => true,
    ) => [
      ...sides.flatMap(([{ at, bent }]) => (bent && isCorner(...at) ? [rounded(bent)] : [])),
      ...steps.flatMap((s) => {
        if ((s.do !== 'round' && s.do !== 'bevel') || !s.edges.some(isMeant)) return [];
        return [s.do === 'round' ? rounded(sumOf(s.radius)) : bevelled(sumOf(s.size))];
      }),
    ];
    /** Whether an edge is one of the part's own end that this end of the thread looks to. */
    const isOfFace = (i: 0 | 1) => (e: Edge) => e.pick === 'face' && e.face === `${(i === 0) === sign > 0 ? '-' : '+'}${axis}`; // prettier-ignore

    // Where the very end of a point, a bevel or a round tip is bored away, the shaft begins where that is as wide as the bore.
    const bored = here
      .flatMap((s) => boresOf(s.name, axis))
      .flatMap((wide) => {
        const half = scaled(wide, 1 / 2);
        const fars = softened(isOfFace(0)).map(({ meets }) => meets(less(surface, half)));
        return [...metAt(here, half).sloped, ...onLine.flat.flatMap((end) => fars.map((far) => on(end, far)))]; // prettier-ignore
      });
    const zero = find(at.on[k]!, [...opens.map((all) => all.map((p) => p[k]!)), ...places, bored], everything()); // prettier-ignore

    // Drawn by one size, and threaded by another that is as large today: when either changes, the groove ends under
    // the skin of its shaft, or beside it.
    const [wide, core] = [scaled(surface, 2), scaled(bottom, 2)];
    const shafts = own.do === 'thread' ? here.flatMap((s) => shaftsOf(s.name, axis)) : [];
    const alike = shafts.map((s) => s.wide).filter((w) => near(now(w), now(wide)));
    if (alike.length > 0 && !alike.some((w) => isOne(w, wide))) isLoose([...alike, wide]);
    /** How far along its line a place of the part is, as the thread itself is told. */
    const along = (of: Sum) => sign * (now(of) - at.on[k]!);
    // What follows right behind either end and is thinner than its core is out of its way today. Thicker, the groove would
    // cut into it. What stands elsewhere on the same line has nothing to do with it.
    const passes = [[at.begins - now(mouth), at.from], [at.to, at.begins + at.long + now(mouth)]] as const; // prettier-ignore
    const isBehind = ({ ends }: Shaft) =>
      passes.some(([from, to]) => Math.min(...ends.map(along)) < to - SAME && Math.max(...ends.map(along)) > from + SAME); // prettier-ignore
    const thinner = shafts.filter(isBehind).map((s) => less(s.wide, core)).filter((by) => now(by) < 0); // prettier-ignore
    isTight(thinner, (value) => thinner.every((by) => value(by) < 0));
    const { capped, stuck } = groove;
    const rounds = [...(capped?.radii ?? []), ...groove.rounds];
    isTight(groove.from, (capped ?? groove).isKept);
    isLoose(stuck);

    /** How far the groove gets to that side of its middle. A wall that leans back reaches further at the bottom. */
    const furthest = (i: 0 | 1) => (now(feet[i]) > now(mouth) ? feet[i] : mouth);
    /** How far it winds on where it runs out or is cut off. */
    const goesOn = (i: 0 | 1) => sum(furthest(i === 0 ? 1 : 0), runsOn);

    /** Where the wall of its own hole begins in something round: before the bottom of its groove does. */
    const atWall = own.do === 'hole' ? metAt(steps, surface).sloped : [];
    /** For a place that no equation holds: it keeps its distance from the end of the part, or from what is nearest to it there. */
    const keptAt = (value: number) => {
      const off = (e: Sum) => Math.abs(now(e) - value);
      const end = off(zero) < now(pitch) ? zero : onWay.flat.reduce((a, b) => (off(b) < off(a) ? b : a), zero); // prettier-ignore
      return { end, kept: sum(end, plain(value - now(end))) };
    };
    /** Where it runs out over what narrows or bends towards an end: there that is as wide as the groove's bottom. */
    const tapered = (value: number, i: 0 | 1): Sum => {
      const ends = [zero, ...onWay.flat];
      const isAtEnd = (e: Edge) => isOfFace(i)(e) || (e.pick === 'circles' && near(now(sumOf(e.diameter)), now(sumOf(own.diameter)))); // prettier-ignore
      const fars = softened(isAtEnd).map(({ meets }) => meets(deep));
      const sink = own.do === 'hole' ? own.countersink : undefined;
      if (sink) fars.push(divided(less(scaled(sumOf(sink.diameter), 1 / 2), bottom), tangent(scaled(sumOf(sink.angle), 1 / 2)))); // prettier-ignore
      const meets = [...onWay.sloped, ...onWay.flat, ...ends.flatMap((end) => fars.map((far) => on(end, far, i === 0 ? 1 : -1)))]; // prettier-ignore
      const found = match(value, [[...meets, ...atWall]], 0.005);
      if (found && !apart.includes(i) && !isTooLong(written(found))) return found;
      const { end, kept } = keptAt(value);
      // With no formula at all it can only be told by what it goes: a free end by what it runs out over.
      const over = at.ends[i] === 'free' ? there.filter((s) => metAt([s], bottom).flat.some((p) => isOne(p, end))) : []; // prettier-ignore
      if (!found)
        isLoose(over.length > 0 ? over.flatMap((s) => formulasOf(s.name)) : everything()); // prettier-ignore
      else if (at.ends[i] !== 'free') isLoose([less(found, end)]);
      else {
        // It winds on far enough for its foot to be out in the air. With a size changed it may do so by less, or by more: only
        // how it is turned is another then. When its foot no longer gets there it ends with a step, and that is told.
        const spare = less(goesOn(i), feet[i === 0 ? 1 : 0]);
        const short = scaled(less(found, kept), i === 0 ? -sign : sign);
        isTight([less(found, end)], (value) => value(short) < value(spare));
      }
      return kept;
    };

    /**
     * So far on from where its wall begins in something round. Where no equation says that, what moves it by more than a tenth of
     * a pitch is told: less than that COAL leaves to any thread.
     */
    const fromWall = (value: number, fars: readonly Sum[]): Sum | null => {
      for (const far of fars) {
        const begins = match(value - sign * now(far), [atWall], 0.005);
        if (!begins) continue;
        if (!isTooLong(written(begins))) return on(begins, far);
        const { end, kept } = keptAt(now(begins));
        isTight([less(begins, end)], (value) => Math.abs(value(begins) - value(kept)) < value(pitch) / 10); // prettier-ignore
        return on(kept, far);
      }
      return null;
    };
    /** The smaller of two. Where no equation holds that, it is the one that is so today, and the sizes that would change that are told. */
    const smallerOf = (...two: [Sum, Sum]): Sum => {
      const both = smaller(...two);
      if (!isTooLong(written(both))) return both;
      const [first, other] = [...two].sort((a, b) => now(a) - now(b)) as [Sum, Sum];
      isTight(two, (value) => value(first) <= value(other));
      return first;
    };
    /**
     * Where it ends that the part goes on from a step, as wide as the neck there or wider: where nothing is any more, or where
     * a later step takes some of it away. `taken`: so far on the neck is whole today, for COAL's build has seen it. Null where
     * no step tells.
     */
    const solidTo = (i: 0 | 1, step: Sum, neck: number, taken: Sum): Sum | null => {
      const far = (of: Sum) => (i === 0 ? -1 : 1) * (along(of) - along(step));
      let solid: [Sum, Sum][] = [];
      for (const s of steps) {
        const { solid: more, gone } = metBy(s.name, axis, stands, plain(neck / 2), bottom);
        const [first] = gone
          .filter((p) => far(p) > now(taken) - SAME)
          .sort((a, b) => far(a) - far(b));
        if (first) solid = solid.map(([from, to]) => [from, far(from) < far(first) && far(first) < far(to) ? first : to]); // prettier-ignore
        for (let n = 0; n < more.length; n += 2) solid.push([more[n]!, more[n + 1]!].sort((a, b) => far(a) - far(b)) as [Sum, Sum]); // prettier-ignore
      }
      let end = step;
      for (;;) {
        const next = solid.filter(([from, to]) => far(from) < far(end) + SAME && far(to) > far(end) + SAME); // prettier-ignore
        if (next.length === 0) break;
        end = next.reduce((a, [, to]) => (far(to) > far(a) ? to : a), end);
      }
      if (end === step) return null;
      // Where its end is rounded or bevelled down into the neck, it is as wide only so much sooner.
      const isEnd = (p: Sum) => near(now(p), now(end));
      const isLast = onWay.flat.every((p) => far(p) < far(end) + SAME);
      const edges = softened((e) => isLast && isOfFace(i)(e), (at, out) => isEnd(at) && near(2 * now(out), neck)); // prettier-ignore
      const most = Math.max(neck, ...shafts.filter((s) => s.ends.some(isEnd)).map((s) => now(s.wide))); // prettier-ignore
      const edge = edges.find(({ takes }) => most - 2 * now(takes) < neck - SAME);
      return on(end, edge?.takes ?? [], i === 0 ? 1 : -1);
    };
    /** What is put back of a neck: over all that the groove took of it and a little more, and no further than it goes on. */
    const ringOf = (i: 0 | 1, step: Sum, aside: Sum, neck: number): EndInFormulas['ring'] => {
      const widths = shafts.map((s) => s.wide);
      const wide = find(neck, [widths], widths.length > 0 ? widths : everything());
      const taken = sum(aside, furthest(i), scaled(pitch, 1 / 20));
      const end = solidTo(i, step, neck, taken);
      if (!end) isLoose(everything());
      return {
        wide,
        // Of a neck that a size makes thinner than the core nothing was taken, and nothing is put back.
        inner: less(smallerOf(core, wide), plain(2 * INSIDE)),
        far: end ? smallerOf(taken, scaled(less(end, step), i === 0 ? -sign : sign)) : taken,
      };
    };

    const skip = sumOf(own.do === 'hole' ? own.counterbore?.depth : own.skip);
    const length = own.do === 'hole' ? own.thread!.depth : own.length;
    const ends = ([0, 1] as const).map((i): EndInFormulas => {
      const isShut = at.ends[i] === 'shut';
      const value = at.on[k]! + sign * (i === 0 ? at.from : at.to);
      const fars = i === 0 ? [[], skip] : length === undefined ? [] : [sumOf(length), sum(skip, sumOf(length))]; // prettier-ignore
      const toldFrom = (all: Sum[]) => all.flatMap((p) => fars.map((far) => on(p, far)));
      const told = toldFrom([zero]);
      // It stops as far along as it is told, or a little before a wall, or before what is rounded or
      // bevelled in front of one. Else the part ends there.
      const before = (all: Sum[], far = clear) => all.map((p) => on(p, far, i === 0 ? 1 : -1));
      const walls = isShut ? places.map((all) => before(all)) : places;
      const takes = softened(() => true).map((edge) => sum(edge.takes, clear));
      const corners = isShut ? places.map((all) => takes.flatMap((far) => before(all, far))) : [];
      // The mouth of a hole can be told outside the part: its depth counts from where the part begins.
      const first = isShut || i === 0 ? [told, ...walls] : [...walls, told];
      const place = match(value, [...first, ...corners, ...places.map(toldFrom)]) ?? fromWall(value, fars); // prettier-ignore
      const aside = isShut ? scaled(furthest(i), -1) : goesOn(i);
      const rest = (i === 0 ? at.from - at.begins : at.begins + at.long - at.to) - now(aside);
      const [neck, stops] = [at.necks[i] ?? null, place ?? tapered(value, i)];
      const goesTo = near(rest, 0) ? aside : sum(aside, plain(rest));
      return { place: stops, aside: goesTo, ...(neck !== null && { ring: ringOf(i, stops, goesTo, neck) }) }; // prettier-ignore
    }) as [EndInFormulas, EndInFormulas];
    const begins = on(ends[0].place, ends[0].aside, -1);
    const long = scaled(less(on(ends[1].place, ends[1].aside), begins), sign);
    const turn = scaled(divided(long, groove.lead), 360);
    const corners = [scaled(mouth, -1), scaled(feet[0], -1), feet[1], mouth].map((far) => on(begins, far)); // prettier-ignore

    // SolidWorks has no number for what lies on the part's own middle today, and so none that could follow.
    const flush = ends.filter((_, i) => at.ends[i] === 'flush').map(({ place }) => place);
    isLoose([begins, ...stands, ...flush].filter((of) => Math.abs(now(of)) < 1e-6));
    return { ...groove, rounds, axis, sign, stands, begins, long, turn, corners, ends, loose: [...loose] }; // prettier-ignore
  };
  return (own: ThreadedStep, step: string, at: Where): ThreadInFormulas | null => {
    // Both its ends together can be too much for one equation. Then it follows the end of the part at one of them, or at both.
    const tooLong = (f: ThreadInFormulas) => [f.turn, ...f.corners].map(written).filter(isTooLong);
    for (const apart of [[], [1], [0]]) {
      const f = formulas(own, step, at, apart);
      if (!f || tooLong(f).length === 0) return f;
    }
    const f = formulas(own, step, at, [0, 1])!;
    return { ...f, loose: [...f.loose, ...tooLong(f).flatMap(sizesIn)] };
  };
}
