import { anglesIn, isQuarterTurn, sizesIn, withSizes, workOut } from './formula';
import {
  aboutItself,
  isCurved,
  middleOfBend,
  OutlineFault,
  piecesOf,
  spanOf,
  turnedOutline,
  walk,
  waysOfBend,
  type ValueOf,
} from './outline';
import { looseSketch, sizesNamedIn, tiesOf } from './ties';
import {
  PLANE_AXES,
  threadOf,
  type Axis,
  type DesignRecipe,
  type DesignSize,
  type DesignStep,
  type Face,
  type OutlinePiece,
  type Plane,
  type SolidEdgePick,
  type SolidOutline,
  type SolidStep,
  type SolidTilt,
} from './steps';
import { drillsFor } from './thread-standards';
import { solveThread, type ToldThread } from './thread-told';
import { threadsToCut, type ThreadToCut } from './threads';
import { clearing, MOST_TILT, tiltedWays, waysOf } from './tilt';
import { mm } from './words';

/**
 * Every check a design passes before anything is built from it (docs/solidworks.md#the-loop). Each
 * problem says what is wrong in words the assistant can act on and a designer can read.
 */
export interface DesignProblem {
  /** The step it is about, or null for the sizes and the whole part. */
  step: string | null;
  code: string;
  detail: string;
  /** What to do about it, for the assistant alone: a designer who changed a size reads only `detail`. */
  help?: string;
}

/**
 * A cut told with numbers nobody named. That is fine as long as they only reach past the part, as in
 * a cut from -50 to 50: the build tells, since the same cut with each of them a tenth smaller then
 * takes away just as much. One that shapes the part needs a name and a source like any other.
 */
export interface UnnamedReach {
  step: string;
  /** With all of them smaller. */
  smaller: SolidStep;
  /** With one of them smaller, and what to call it: to tell which one the part hangs on. */
  each: { what: string; smaller: SolidStep }[];
}

export type SolvedDesign =
  | {
      ok: true;
      steps: SolidStep[];
      reaches: UnnamedReach[];
      /** What is cut once all the steps are made. None on an open part: COAL can't see where they would be. */
      threads: ThreadToCut[];
    }
  | { ok: false; problems: DesignProblem[] };

/** The smallest length a step may have and the largest a part may be, in millimetres ⚠. */
export const MIN_LENGTH = 0.05;
export const MAX_LENGTH = 2000;
export const MAX_COUNT = 200;
/** How many mirrored holes a part may have in all ⚠. Each mirror of mirrors doubles them, and each has a thread of its own. */
const MAX_MIRRORED = 1000;

const NEAR = 1e-6;
const REPEATABLE: readonly DesignStep['do'][] = ['pull', 'cut', 'spin', 'groove', 'hole'];
/** What was mirrored may be mirrored again: the way to four corners alike. */
const MIRRORABLE: readonly DesignStep['do'][] = [
  ...REPEATABLE,
  'repeat_row',
  'repeat_circle',
  'repeat_curve',
  'mirror',
];
/** What can be turned to stand square to a bend. A round body looks the same whichever way it stands. */
const TURNABLE: readonly DesignStep['do'][] = ['pull', 'cut', 'hole'];
type Tiltable = Extract<DesignStep, { do: 'pull' | 'cut' | 'hole' }>;

type P2 = [number, number];
type Outline = Extract<DesignStep, { do: 'pull' }>['outline'];
const startOf = (p: OutlinePiece): P2 =>
  'line' in p ? p.line[0] : 'arc' in p ? p.arc[0] : p.circle;

/** Do two pieces of an outline cross or touch? Neighbours share a corner and are not asked. */
function crosses(a: P2, b: P2, c: P2, d: P2): boolean {
  /** On which side of p-q a place is; 0 when it is as good as on it, however short that piece is. */
  const side = (p: P2, q: P2, r: P2) => {
    const v = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    return Math.abs(v) < NEAR * Math.hypot(q[0] - p[0], q[1] - p[1]) ? 0 : Math.sign(v);
  };
  const within = (p: P2, q: P2, r: P2) =>
    Math.min(p[0], q[0]) - NEAR <= r[0] &&
    r[0] <= Math.max(p[0], q[0]) + NEAR &&
    Math.min(p[1], q[1]) - NEAR <= r[1] &&
    r[1] <= Math.max(p[1], q[1]) + NEAR;
  const [s1, s2, s3, s4] = [side(a, b, c), side(a, b, d), side(c, d, a), side(c, d, b)];
  if (s1 !== s2 && s3 !== s4) return true;
  return (
    (s1 === 0 && within(a, b, c)) ||
    (s2 === 0 && within(a, b, d)) ||
    (s3 === 0 && within(c, d, a)) ||
    (s4 === 0 && within(c, d, b))
  );
}

/** An outline that was worked out about its own middle, where that stands on its plane. */
function putAt(o: SolidOutline, [a, b]: P2): SolidOutline {
  const on = ([x, y]: P2): P2 => [x + a, y + b];
  if ('at' in o) return { ...o, at: on(o.at) };
  if (o.shape === 'points') return { ...o, points: o.points.map(on) };
  const moved = (p: OutlinePiece): OutlinePiece =>
    'line' in p
      ? { line: [on(p.line[0]), on(p.line[1])] }
      : 'arc' in p
        ? { arc: [on(p.arc[0]), on(p.arc[1]), on(p.arc[2])] }
        : { ...p, circle: on(p.circle) };
  return { ...o, pieces: o.pieces.map(moved) };
}

/** Whether a hole is wider where it opens. */
const hasTop = (step: DesignStep): boolean =>
  step.do === 'hole' && !!(step.countersink ?? step.counterbore);

/** Two places of an outline, one after the other, that are as good as one. */
function samePlace(points: P2[]): string | null {
  const n = points.length;
  const at = (i: number) => points[i % n] as P2;
  for (let i = 0; i < n; i += 1) {
    const [a, b] = [at(i), at(i + 1)];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < MIN_LENGTH) {
      return `points ${i + 1} and ${((i + 1) % n) + 1} are in the same place`;
    }
  }
  return null;
}

const outlineFault = (points: P2[]): string | null =>
  samePlace(points) ?? (crossesItself(points) ? 'the outline crosses itself' : null);

function crossesItself(points: P2[]): boolean {
  const n = points.length;
  const at = (i: number) => points[i % n] as P2;
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 2; j < n; j += 1) {
      if (i === 0 && j === n - 1) continue;
      if (crosses(at(i), at(i + 1), at(j), at(j + 1))) return true;
    }
  }
  return false;
}

/**
 * How wide the plain round end is that a part reaches furthest with in one direction. Null where its steps so
 * far leave a doubt, for only the build knows the edges of a part: anything but bodies pulled or turned along
 * that direction, or two of them that end alike.
 */
function roundEnd(steps: readonly SolidStep[], face: Face): number | null {
  const [sign, axis] = [face.startsWith('+') ? 1 : -1, face.slice(1)];
  const ends: { at: number; wide: number | null }[] = [];
  for (const s of steps) {
    // A thread is only a mark while the steps are made, and an edge at another face is not this one.
    if (s.do === 'thread') continue;
    if ('edges' in s && s.edges.every((e) => e.pick === 'face' && e.face !== face)) continue;
    if (s.do === 'pull' && !s.tilt && PLANE_AXES[s.plane].out === axis) {
      const wide = s.outline.shape === 'circle' ? s.outline.diameter : null;
      ends.push({ at: Math.max(sign * s.from, sign * s.to), wide });
    } else if (s.do === 'spin' && s.axis === axis && !s.pieces) {
      const k = axis === PLANE_AXES[s.plane].first ? 0 : 1;
      const at = Math.max(...s.points.map((p) => sign * p[k]));
      const rim = s.points.filter((p) => sign * p[k] > at - NEAR).map((p) => Math.abs(p[1 - k]!));
      // One side of the outline, from the axis out: with fewer it is a point there, with more no plain end.
      const isPlain = rim.length === 2 && Math.min(...rim) === 0;
      ends.push({ at, wide: isPlain ? 2 * Math.max(...rim) : null });
    } else return null;
  }
  const furthest = Math.max(...ends.map(({ at }) => at));
  const last = ends.filter(({ at }) => at > furthest - NEAR);
  return last.length === 1 ? last[0]!.wide : null;
}

/** New numbers for sizes the open part already has, each worked out from the named sizes. */
export function solveDimensions(
  sizes: readonly DesignSize[],
  changes: readonly { dimension: string; to: number | string }[],
): { dimensions: { dimension: string; to: number }[]; problems: DesignProblem[] } {
  const values = new Map(sizes.map((s) => [s.name, s.value]));
  const problems: DesignProblem[] = [];
  const dimensions = changes.map(({ dimension, to }) => {
    const r = typeof to === 'string' && to.trim().startsWith('=') ? workOut(to, values) : null;
    if (!r?.ok || r.bare.length > 0) {
      problems.push({
        step: null,
        code: 'dimension',
        detail: `The new value of ${dimension} (${to}) must be a named size, such as “=Length”, that has a value and a source.`,
      });
    }
    return { dimension, to: r?.ok ? r.value : NaN };
  });
  return { dimensions, problems };
}

/** What is wrong with the number of a size, whatever it is used for. */
function outOfRange({ name, value, unit }: DesignSize): string | null {
  if (value === null) return null;
  if (unit === 'mm' && (value <= 0 || value > MAX_LENGTH)) {
    return `“${name}” is ${value} mm. A size is above 0 and at most ${MAX_LENGTH} mm.`;
  }
  // A side of a thread that stands square to it leans by 0.
  if (unit === 'deg' && (value < 0 || value > 360)) {
    return `“${name}” is ${value}°. An angle is 0 to 360.`;
  }
  if (unit === 'count' && (!Number.isInteger(value) || value < 1 || value > MAX_COUNT)) {
    return `“${name}” is ${value}. A count is a whole number from 1 to ${MAX_COUNT}.`;
  }
  return null;
}

function sizeProblems(sizes: DesignSize[]): DesignProblem[] {
  const out: DesignProblem[] = [];
  const add = (code: string, detail: string) => out.push({ step: null, code, detail });
  const seen = new Set<string>();
  for (const s of sizes) {
    const key = s.name.toLowerCase();
    if (seen.has(key)) add('size_twice', `The size “${s.name}” is listed twice.`);
    seen.add(key);
    if (['stated', 'worked_out', 'read_off', 'proposed'].includes(s.source) && !s.from) {
      add(
        'no_source',
        s.source === 'proposed'
          ? `Say why “${s.name}” is proposed at that value.`
          : `Say where “${s.name}” comes from: the document and page, or how it was worked out.`,
      );
    }
    const off = outOfRange(s);
    if (off) add('size_range', off);
  }
  return out;
}

/** Every formula in some steps, wherever it stands. */
const formulasIn = (part: unknown): string[] =>
  typeof part === 'string'
    ? part.trim().startsWith('=') ? [part] : []
    : part && typeof part === 'object' ? Object.values(part).flatMap(formulasIn) : []; // prettier-ignore

/**
 * The same design with every size that says how many there are told as a count, and every one that says how
 * far something leans or opens as an angle: the side of a thread, a hole, the cone of a seat, and whatever a
 * tangent is taken of. "Teeth" is no length, also when nobody said so, and `Teeth - 1` is then the number of gaps
 * between them. A "Seat angle" of 90 mm would drive nothing in SolidWorks.
 */
export function withUnits<R extends { sizes: DesignSize[]; steps: DesignStep[] }>(recipe: R): R {
  const nameIn = (raw: unknown) =>
    typeof raw === 'string' ? [raw.trim().replace(/^=/, '').replace(/^-/, '').trim()] : [];
  const threads = recipe.steps.flatMap((s) => threadOf(s) ?? []);
  const many = new Set([
    ...recipe.steps.flatMap((s) => ('count' in s ? nameIn(s.count) : [])),
    ...threads.flatMap((t) => nameIn(t.starts)),
  ]);
  const leans = new Set(threads.flatMap((t) => [...nameIn(t.form?.slanted), ...nameIn(t.form?.steep)])); // prettier-ignore
  const turned = recipe.steps.flatMap((s) => [
    ...('tilt' in s && s.tilt ? s.tilt.map((t) => t.by) : []),
    ...(s.do === 'hole' && s.countersink ? [s.countersink.angle] : []),
    ...(s.do === 'repeat_circle' ? [s.angle] : []),
  ]);
  const angles = new Set([...turned.flatMap((raw) => sizesIn(String(raw))), ...formulasIn(recipe.steps).flatMap(anglesIn)]); // prettier-ignore
  const unitOf = ({ name, unit, value }: DesignSize): DesignSize['unit'] => {
    if (leans.has(name)) return 'deg';
    if (unit !== 'mm') return unit;
    return many.has(name) && Number.isInteger(value) ? 'count' : angles.has(name) ? 'deg' : unit;
  };
  if (recipe.sizes.every((s) => unitOf(s) === s.unit)) return recipe;
  return { ...recipe, sizes: recipe.sizes.map((s) => ({ ...s, unit: unitOf(s) })) };
}

/**
 * The same design with every threaded hole as wide as its drill. "An M4 hole, 4 wide" is how people
 * say it, and what is drilled is the thread's diameter less its pitch.
 */
export function withDrills<R extends { sizes: DesignSize[]; steps: DesignStep[] }>(recipe: R): R {
  const said = (v: number | string) =>
    String(v).trim().replace(/^=/, '').replace(/\s+/g, ' ').trim();
  const asWide = (s: DesignStep) =>
    s.do === 'hole' && !!s.thread && !s.thread.form && said(s.diameter) === said(s.thread.diameter);
  if (!recipe.steps.some(asWide)) return recipe;
  const steps = recipe.steps.map((s) =>
    s.do === 'hole' && s.thread && asWide(s)
      ? { ...s, diameter: `=(${said(s.thread.diameter)}) - (${said(s.thread.pitch)})` }
      : s,
  );
  return { ...recipe, steps };
}

/** What the assistant writes again and again in a way of its own, as COAL tells it. */
export const understood = <R extends { sizes: DesignSize[]; steps: DesignStep[] }>(recipe: R): R =>
  withPlaces(withDrills(withUnits(recipe)));

/**
 * The same design with every place on the other side of the middle told as a size and a minus. A
 * size is above 0, but a place is easily written as one below it ("Opening centre" is -1.5): here it
 * becomes 1.5, and `(-Opening centre)` wherever it is used. One that is 0 is the middle itself.
 */
export function withPlaces<R extends { sizes: DesignSize[]; steps: DesignStep[] }>(recipe: R): R {
  const put = new Map<string, string>();
  const sizes = recipe.sizes.flatMap((size) => {
    if (size.unit !== 'mm' || size.value === null || size.value > 0) return [size];
    put.set(size.name, size.value === 0 ? '0' : `(-${size.name})`);
    return size.value === 0 ? [] : [{ ...size, value: -size.value }];
  });
  if (put.size === 0) return recipe;
  const told = (part: unknown): unknown => {
    if (typeof part === 'string') {
      return part.trim().startsWith('=') ? (withSizes(part, put) ?? part) : part;
    }
    if (Array.isArray(part)) return part.map(told);
    if (part && typeof part === 'object') {
      return Object.fromEntries(Object.entries(part).map(([key, value]) => [key, told(value)]));
    }
    return part;
  };
  return { ...recipe, sizes, steps: told(recipe.steps) as DesignStep[] };
}

/** The numbers of a cut that may only reach past the part: how far it goes, and where its outline runs. */
const REACHES: Partial<Record<DesignStep['do'], RegExp>> = {
  cut: /^(from|to|outline\.(points|places|at|length|width))/,
  groove: /^points/,
  hole: /^(from|to)/,
};
/** And those that never do in a step that is tilted: where it is turned about. Elsewhere it would take away just as much, in another place. */
const turnsAbout = (step: DesignStep, where: string): boolean =>
  'tilt' in step &&
  !!step.tilt &&
  (where.startsWith('outline.at') || (where === 'from' && step.hinge === undefined));

/**
 * Works out every formula and checks every step. `onOpenPart`: the steps are added to the part the
 * designer has open, so they need not start with material, and may use what is selected in it.
 * `byPerson`: a person changed the sizes of a part that stands. They can't tell a thread its form, so one
 * from before threads were cut stays marked, where the assistant is asked for it.
 */
export function solveDesign(
  recipe: DesignRecipe,
  { onOpenPart = false, byPerson = false }: { onOpenPart?: boolean; byPerson?: boolean } = {},
): SolvedDesign {
  const mayStayMarked = onOpenPart || byPerson;
  const problems = sizeProblems(recipe.sizes);
  const sizes = new Map(recipe.sizes.map((s) => [s.name, s.value]));
  const counts = new Set(recipe.sizes.filter((s) => s.unit === 'count').map((s) => s.name));
  /**
   * The sizes that are told to be wrong by themselves. What hangs on one of them is not worked out: a person who
   * typed one wrong number read three lines about it.
   */
  const wrongSizes = new Set(recipe.sizes.filter(outOfRange).map((s) => s.name));
  const isToldAlready = (uses: string[]) => uses.some((name) => wrongSizes.has(name));
  /** The sizes the designer gave, or that stand in a document: what is put right is put right elsewhere first. */
  const theirs = recipe.sizes
    .filter((s) => ['given', 'stated', 'measured'].includes(s.source))
    .map((s) => s.name);
  const solved: SolidStep[] = [];
  const reaches: UnnamedReach[] = [];
  const kinds = new Map<string, DesignStep['do']>();
  /** The axis that each body is turned round that is round itself. */
  const roundAbout = new Map<string, Axis>();
  /** How many holes each step stands for: a row those of its first, a mirror those of all it mirrors. */
  const holes = new Map<string, number>();
  const holesOf = (of: string[]) => of.reduce((sum, name) => sum + (holes.get(name) ?? 0), 0);
  let mirrored = 0;

  /** One step with every number worked out. `share`: how much is taken of what nobody named in a number or a formula. */
  const solve = (
    step: DesignStep,
    fault: (code: string, detail: string, help?: string) => void,
    unnamed: Map<number | string, string>,
    share: (raw: number | string) => number = () => 1,
  ): SolidStep => {
    const names: Record<string, string> = {};
    const mayReach = (where: string) =>
      !onOpenPart && !!REACHES[step.do]?.test(where) && !turnsAbout(step, where);

    /** A number of the step. A length or a count must come from a named size, so it has a source. */
    const num = (raw: number | string, where: string, free = false): number => {
      if (typeof raw === 'number') {
        if (raw !== 0 && !free && mayReach(where)) {
          if (!unnamed.has(raw)) unnamed.set(raw, `${raw} (${where})`);
          return raw * share(raw);
        }
        if (raw !== 0 && !free) {
          fault(
            'unnamed_number',
            `${raw} (${where}) has no name. Add it to the sizes with where it comes from, and use it as “=Its name”.`,
          );
        }
        return raw;
      }
      // A number between quotes is that number, and needs a name as any other.
      if (/^\s*-?\d+(\.\d+)?\s*$/.test(raw)) return num(Number(raw), where, free);
      if (!raw.trim().startsWith('=')) {
        fault('formula', `“${raw}” (${where}) is not a number. A formula starts with “=”.`);
        return NaN;
      }
      // Only what may just reach past the part is taken smaller: the 90 of an angle is no reach, and would turn the step.
      const r = workOut(raw, sizes, counts, !free && mayReach(where) ? share(raw) : 1);
      if (!r.ok) {
        const why = {
          unreadable: `“${raw}” (${where}) can't be read. Use named sizes, numbers, + - * / and brackets.`,
          unknown_size: `“${r.what}” (${where}) is not in the sizes.`,
          no_value: `“${r.what}” (${where}) has no value yet. Ask the designer for it, or propose one and say so.`,
          not_a_number: `“${raw}” (${where}) doesn't give a number.`,
        }[r.reason];
        fault(r.reason, why);
        return NaN;
      }
      if (!free && mayReach(where)) {
        const what = `${r.bare.join(' and ')} in “${raw}” (${where})`;
        if (r.bare.length > 0 && !unnamed.has(raw)) unnamed.set(raw, what);
      } else if (!free) {
        for (const b of r.bare) {
          // An angle is counted from a right one.
          if (/^tilt\[\d\]\.by$/.test(where) && isQuarterTurn(b)) continue;
          fault(
            'unnamed_number',
            `${b} in “${raw}” (${where}) has no name. Add it to the sizes with where it comes from.`,
          );
        }
      }
      const only = raw.trim().slice(1).trim().replace(/ +/g, ' ');
      if (sizes.has(only)) names[where] = only;
      return isToldAlready(r.uses) ? NaN : r.value;
    };
    const length = (raw: number | string, where: string): number => {
      const v = num(raw, where);
      if (!(v < MIN_LENGTH || v > MAX_LENGTH)) return v;
      const size = names[where];
      const what = size ? `“${size}”` : `The ${where.split('.').at(-1)}`;
      if (v < MIN_LENGTH) {
        fault('too_small', `${what} is ${v} mm. It must be at least ${MIN_LENGTH}.`);
      } else {
        fault('too_large', `${what} is ${v} mm. It can be at most ${MAX_LENGTH}.`);
      }
      if (size) wrongSizes.add(size);
      return NaN;
    };
    const point = (p: (number | string)[], where: string): P2 => [
      num(p[0] as number | string, `${where}[0]`),
      num(p[1] as number | string, `${where}[1]`),
    ];
    const span = (s: { from: number | string; to: number | string }) => {
      const from = num(s.from, 'from');
      const to = num(s.to, 'to');
      if (Math.abs(to - from) < MIN_LENGTH) {
        fault('no_depth', '“from” and “to” are the same, so nothing would be made.');
        return { from: NaN, to: NaN };
      }
      return { from, to };
    };
    const count = (raw: number | string): number => {
      const v = num(raw, 'count');
      if (Number.isNaN(v)) return v;
      if (!Number.isInteger(v) || v < 2 || v > MAX_COUNT) {
        fault(
          'count',
          `It is repeated ${v} times. Use a whole number from 2 to ${MAX_COUNT}, the first one included.`,
        );
      }
      return v;
    };
    const threaded = (t: Omit<ToldThread, 'depth'>, startsAt: Face, hole?: number) =>
      solveThread(t, { num, length, fault }, { startsAt, ...(hole !== undefined && { hole }), mayStayMarked, theirs }); // prettier-ignore
    const inPlane = (plane: Plane, axis: Axis) => {
      const p = PLANE_AXES[plane];
      if (axis === p.out) fault('axis', `${axis} is not a direction of the plane ${plane}.`);
    };
    const outline = (plane: Plane, o: Outline): SolidOutline => {
      const at: P2 = 'at' in o && o.at ? point(o.at, 'outline.at') : [0, 0];
      switch (o.shape) {
        case 'circle':
          return { shape: 'circle', at, diameter: length(o.diameter, 'outline.diameter') };
        case 'rectangle': {
          const l = length(o.length, 'outline.length');
          const w = length(o.width, 'outline.width');
          const corner = o.corner === undefined ? 0 : num(o.corner, 'outline.corner');
          if (corner < 0 || corner * 2 > Math.min(l, w) + NEAR) {
            fault('corner', `A corner of ${corner} mm doesn't fit a rectangle of ${l} × ${w} mm.`);
          }
          return { shape: 'rectangle', at, length: l, width: w, corner };
        }
        case 'slot': {
          inPlane(plane, o.along);
          const l = length(o.length, 'outline.length');
          const w = length(o.width, 'outline.width');
          if (l <= w + NEAR)
            fault('slot', `A slot is longer than it is wide; this one is ${l} × ${w} mm.`);
          return { shape: 'slot', at, length: l, width: w, along: o.along };
        }
        case 'points': {
          const points = o.points.map((p, i) => point(p, `outline.points[${i}]`));
          const bad = points.flat().some(Number.isNaN) ? null : outlineFault(points);
          if (bad) fault('outline', `The outline can't be used: ${bad}.`);
          return { shape: 'points', points };
        }
        case 'curve': {
          o.places.forEach((p, i) => {
            if ('through' in p) point(p.through, `outline.places[${i}].through`);
            else {
              point(p.at, `outline.places[${i}].at`);
              if (p.round) length(p.round, `outline.places[${i}].round`);
            }
          });
          return { shape: 'curve', pieces: drawn((value) => piecesOf(plane, o, value)) };
        }
        case 'band': {
          const [l, w, radius] = [
            length(o.length, 'outline.length'),
            length(o.width, 'outline.width'),
            length(o.radius, 'outline.radius'),
          ];
          if (o.along !== undefined) num(o.along, 'outline.along');
          const pieces = drawn((value) => piecesOf(plane, o, value));
          return { shape: 'band', pieces, length: l, width: w, radius };
        }
      }
    };
    /** The lines and arcs of a smooth outline. None when a number or the shape is at fault, which is then told. */
    const drawn = (draw: (value: ValueOf) => OutlinePiece[]): OutlinePiece[] => {
      try {
        const pieces = draw((raw) => {
          if (typeof raw === 'number') return raw * share(raw);
          const r = workOut(raw, sizes, counts, share(raw));
          if (!r.ok || isToldAlready(r.uses)) throw new Error('It is told already.');
          return r.value;
        });
        if (crossesItself(walk(pieces))) fault('outline', 'The outline crosses itself.');
        return pieces;
      } catch (error) {
        // Any other error is of a formula that was told already.
        if (error instanceof OutlineFault) fault('outline', `The outline can't be used: ${error.message}.`); // prettier-ignore
        return [];
      }
    };
    /**
     * How a step is tilted that is told at an angle. `o`: what it draws about the place that it is turned about, which for
     * a hole is its mouth. None where it goes straight in, or one of its numbers is wrong.
     */
    const tilted = (
      { do: kind, plane, tilt, hinge }: Tiltable,
      { from, to }: { from: number; to: number },
      o: SolidOutline,
    ): SolidTilt | undefined => {
      if (!tilt) {
        if (hinge !== undefined) {
          const help = 'Leave “hinge” out, or tell in “tilt” which way it goes and by how much.';
          fault('tilt', 'It goes straight in, so there is nothing that it is turned about.', help);
        }
        return undefined;
      }
      const { first, second, out } = PLANE_AXES[plane];
      const axes = tilt.map(({ toward }) => toward.slice(1));
      const along = tilt.find(({ toward }) => toward.slice(1) === out);
      if (along) {
        fault('tilt', `It can’t be tilted toward ${along.toward}: it is drawn on ${plane}, and goes along ${out} already. Tilt it toward ${first} or ${second}.`); // prettier-ignore
      } else if (new Set(axes).size < axes.length) {
        fault('tilt', `It is tilted twice along ${axes[0]}: tell one angle for each direction.`);
      }
      const ways = tilt.map(({ toward, by }, i) => {
        const where = `tilt[${i}].by`;
        const angle = num(by, where);
        if (!(Math.abs(angle) > MOST_TILT)) return { toward, by: angle };
        const size = names[where];
        fault(
          'tilt',
          `${size ? `“${size}” is` : 'It is tilted by'} ${mm(angle)}°. ${MOST_TILT}° is the most that something can be tilted here, and 0 goes straight in.`,
          'An angle that is told from the surface, or from the length of a bar, is 90 less here: a hole at 130 to its nail is tilted by 40. What lies nearly flat is drawn on the plane that it runs along.',
        );
        if (size) wrongSizes.add(size);
        return { toward, by: NaN };
      });
      const level = hinge === undefined ? from : num(hinge, 'hinge');
      const isWrong = along || new Set(axes).size < axes.length;
      if (isWrong || [from, to, level, ...ways.map(({ by }) => by)].some(Number.isNaN)) return undefined; // prettier-ignore
      const [low, high] = [Math.min(from, to), Math.max(from, to)];
      if (level < low - NEAR || level > high + NEAR || Math.abs(to - level) < MIN_LENGTH) {
        fault('tilt', `It is turned about ${mm(level)}, and that is not between ${mm(from)}, where it begins, and ${mm(to)}, where it ends.`); // prettier-ignore
        return undefined;
      }
      const isAtItsMouth = Math.abs(level - from) < NEAR;
      if (!isAtItsMouth && hasTop(step)) {
        fault('tilt', 'A countersink or a counterbore sits where the hole opens, so this hole has to be turned about that place.', 'Leave “hinge” out.'); // prettier-ignore
        return undefined;
      }
      const own = waysOf(ways);
      if (own.length === 0) return undefined;
      const turned = tiltedWays(plane, Math.sign(to - from), own);
      const back = !isAtItsMouth ? Math.abs(from - level) : kind === 'pull' ? 0 : clearing(plane, o, turned); // prettier-ignore
      return { level, ...turned, on: Math.abs(to - level), back };
    };
    const edges = (list: Extract<DesignStep, { do: 'round' }>['edges']): SolidEdgePick[] =>
      list.map((e, i) => {
        if (e.pick === 'selected' && !onOpenPart) {
          fault('selected', 'Only a change to the open part can use what is selected.');
        }
        return e.pick === 'circles'
          ? { pick: 'circles', diameter: length(e.diameter, `edges[${i}].diameter`) }
          : e;
      });
    const earlier = (name: string, allowed: readonly DesignStep['do'][]) => {
      const kind = kinds.get(name);
      if (!kind) fault('no_such_step', `There is no earlier step called “${name}”.`);
      else if (!allowed.includes(kind)) {
        const help = 'Leave it out here. One thread step does for all the shafts alike: list where each of them stands in its “at”.'; // prettier-ignore
        fault('cannot_repeat', `“${name}” can't be repeated or mirrored.`, kind === 'thread' ? help : undefined); // prettier-ignore
      }
    };

    if (kinds.has(step.name)) fault('step_twice', `Two steps are called “${step.name}”.`);
    if (kinds.size === 0 && !onOpenPart && step.do !== 'pull' && step.do !== 'spin') {
      fault('no_material', 'The first step must make material: pull or spin.');
    }

    switch (step.do) {
      case 'pull':
      case 'cut': {
        // One that is tilted is drawn about its own middle, for there it is turned.
        const own = outline(step.plane, step.tilt ? aboutItself(step.outline) : step.outline);
        const at = step.tilt && 'at' in step.outline ? step.outline.at : undefined;
        const about: P2 = at ? point(at, 'outline.at') : [0, 0];
        const reach = span(step);
        const tilt = tilted(step, reach, own);
        return {
          do: step.do,
          name: step.name,
          plane: step.plane,
          outline: tilt || !step.tilt ? own : putAt(own, about),
          ...reach,
          ...(tilt && { tilt: { about, ...tilt } }),
          names,
        };
      }
      case 'spin':
      case 'groove': {
        inPlane(step.plane, step.axis);
        const along = step.axis === PLANE_AXES[step.plane].first ? 0 : 1;
        const places = step.points.map((p, i) => {
          const where = `points[${i}]`;
          if (Array.isArray(p)) return point(p, where);
          if ('through' in p) return point(p.through, `${where}.through`);
          if (p.round) length(p.round, `${where}.round`);
          return point(p.at, `${where}.at`);
        });
        const bad = places.flat().some(Number.isNaN) ? null : samePlace(places);
        if (bad) fault('outline', `The outline can't be used: ${bad}.`);
        const pieces = bad ? [] : drawn((value) => turnedOutline(step.points, along, value).pieces);
        if (pieces.length > 0) {
          // How far the outline is from the axis it is turned round, on both sides of it.
          const [least, most] = spanOf(pieces, along === 0 ? 1 : 0);
          if (most > NEAR && least < -NEAR) {
            fault('across_axis', `The outline crosses the ${step.axis} axis. Keep it on one side.`);
          }
        }
        return {
          do: step.do,
          name: step.name,
          plane: step.plane,
          axis: step.axis,
          ...(isCurved(step.points) ? { points: pieces.map(startOf), pieces } : { points: places }),
          names,
        };
      }
      case 'hole': {
        const reach = span(step);
        const deep = Math.abs(reach.to - reach.from);
        const diameter = length(step.diameter, 'diameter');
        const at = step.at.map((p, i) => point(p, `at[${i}]`));
        if (new Set(at.map((p) => p.join())).size < at.length && !at.flat().some(Number.isNaN)) {
          fault('hole_twice', 'Two of its holes are in the same place.');
        }
        const sink = step.countersink && {
          diameter: length(step.countersink.diameter, 'countersink.diameter'),
          angle: num(step.countersink.angle, 'countersink.angle', true),
        };
        const bore = step.counterbore && {
          diameter: length(step.counterbore.diameter, 'counterbore.diameter'),
          depth: length(step.counterbore.depth, 'counterbore.depth'),
        };
        if (sink && bore) fault('two_tops', 'A hole has a countersink or a counterbore, not both.');
        if (sink && sink.diameter <= diameter)
          fault('countersink', 'The countersink must be wider than the hole.');
        const sunk =
          sink && (sink.diameter - diameter) / 2 / Math.tan((sink.angle * Math.PI) / 360);
        if (sunk && sunk > deep + NEAR) {
          fault('countersink', 'The countersink is deeper than the hole.');
        }
        if (sink && (sink.angle < 30 || sink.angle > 150)) {
          fault(
            'countersink',
            `A countersink of ${sink.angle}° can't be made here. Use 30 to 150.`,
          );
        }
        if (bore && bore.diameter <= diameter)
          fault('counterbore', 'The counterbore must be wider than the hole.');
        if (bore && bore.depth >= deep)
          fault('counterbore', 'The counterbore is as deep as the hole.');
        const { out } = PLANE_AXES[step.plane];
        const mouth = Math.max(diameter, sink?.diameter ?? 0, bore?.diameter ?? 0);
        const tilt = tilted(step, reach, { shape: 'circle', at: [0, 0], diameter: mouth });
        /** A thread is as long as it says from the bottom of a counterbore on. */
        const room = deep - (bore?.depth ?? 0);
        const told =
          step.thread?.depth === undefined ? room : length(step.thread.depth, 'thread.depth');
        const thread = step.thread && {
          ...threaded(step.thread, `${reach.from > reach.to ? '+' : '-'}${out}`, diameter),
          // Until threads were cut they were told from the mouth on, also under a counterbore.
          depth: byPerson && told <= deep + NEAR ? Math.min(told, room) : told,
        };
        if (thread && thread.depth > room + NEAR) {
          const [long, left] = [mm(thread.depth), mm(room)];
          fault('thread', `The thread is ${long} mm long, and ${bore ? `under its counterbore there are ${left} mm` : `its hole ${left} mm deep`}. Make it ${left} mm at most, or the hole deeper.`); // prettier-ignore
        }
        // The drill for a machine thread is as wide as the thread less its pitch. Narrower than the
        // standard's narrowest a screw jams in it.
        const drills = thread && !step.thread?.form && drillsFor(thread.diameter, thread.pitch);
        if (drills && !Number.isNaN(diameter + drills.usual)) {
          const isMark = mayStayMarked || step.thread?.onlyMark;
          const least = isMark ? drills.usual - 0.35 * thread.pitch : drills.least - 0.01;
          if (diameter < least || diameter > drills.usual + 0.35 * thread.pitch) {
            fault(
              'thread',
              `A hole for this thread is drilled ${Math.round(drills.usual * 100) / 100} mm wide (the thread's diameter less its pitch), not ${diameter}.`,
            );
          }
        }
        return {
          do: 'hole',
          name: step.name,
          plane: step.plane,
          at,
          ...reach,
          diameter,
          ...(sink && { countersink: sink }),
          ...(bore && { counterbore: bore }),
          ...(thread && { thread }),
          ...(tilt && { tilt }),
          names,
        };
      }
      case 'thread': {
        const skip = step.skip === undefined ? 0 : num(step.skip, 'skip');
        if (skip < 0) fault('thread', 'A thread can’t begin before the end of its shaft.');
        const at = step.at?.map((p, i) => point(p, `at[${i}]`));
        if (
          at &&
          new Set(at.map((p) => p.join())).size < at.length &&
          !at.flat().some(Number.isNaN)
        ) {
          // prettier-ignore
          fault('thread', 'Two of its shafts are in the same place.');
        }
        return {
          do: 'thread',
          name: step.name,
          face: step.face,
          ...(at && { at }),
          ...(skip > 0 && { skip }),
          ...threaded(step, step.face),
          length: length(step.length, 'length'),
          names,
        };
      }
      case 'repeat_curve': {
        earlier(step.of, TURNABLE);
        const at: P2 = step.at ? point(step.at, 'at') : [0, 0];
        const radius = length(step.radius, 'radius');
        const spacing = length(step.spacing, 'spacing');
        const many = count(step.count);
        const ways = waysOfBend(step.plane, step.bulges);
        if (!ways) fault('axis', `${step.bulges} is not a direction of the plane ${step.plane}.`);
        if (many % 2 === 0) {
          fault(
            'count',
            `The first one is in the middle and the others go evenly to both sides, so there is an odd number of them: ${many - 1} or ${many + 1}, not ${many}.`,
          );
        }
        const turn = (spacing / radius) * (180 / Math.PI);
        if (turn * (many - 1) >= 360) {
          fault('count', 'They go all the way round and meet: use fewer, or put them closer.');
        }
        return {
          do: 'repeat_curve',
          name: step.name,
          of: step.of,
          plane: step.plane,
          centre: middleOfBend(at, radius, ways?.out ?? [0, 0]),
          turn,
          count: many,
          spacing,
          names,
        };
      }
      case 'repeat_row': {
        earlier(step.of, REPEATABLE);
        const spacing = num(step.spacing, 'spacing');
        if (Math.abs(spacing) < MIN_LENGTH)
          fault('spacing', 'The copies would sit on top of each other.');
        return {
          do: 'repeat_row',
          name: step.name,
          of: step.of,
          axis: step.axis,
          spacing,
          count: count(step.count),
          names,
        };
      }
      case 'repeat_circle': {
        earlier(step.of, REPEATABLE);
        if (roundAbout.get(step.of) === step.axis) {
          fault('turn', `“${step.of}” is round about the ${step.axis} axis already, so every copy of it round that axis would be where it is.`); // prettier-ignore
        }
        const angle = num(step.angle, 'angle', true);
        if (angle <= 0 || angle > 360)
          fault('angle', 'Spread them over more than 0 and at most 360 degrees.');
        return {
          do: 'repeat_circle',
          name: step.name,
          of: step.of,
          axis: step.axis,
          count: count(step.count),
          angle,
          names,
        };
      }
      case 'mirror': {
        for (const name of step.of) earlier(name, MIRRORABLE);
        // A row is mirrored whole, the step it repeats included: naming that step beside its row
        // would mirror it twice, and the second time it takes nothing away.
        const inRows = solved.flatMap((s) =>
          (s.do === 'repeat_row' || s.do === 'repeat_circle' || s.do === 'repeat_curve') &&
          step.of.includes(s.name)
            ? [s.of]
            : [],
        );
        const of = [...new Set(step.of)].filter((name) => !inRows.includes(name));
        return { do: 'mirror', name: step.name, of, plane: step.plane, names };
      }
      case 'round':
        return {
          do: 'round',
          name: step.name,
          edges: edges(step.edges),
          radius: length(step.radius, 'radius'),
          names,
        };
      case 'bevel': {
        const size = length(step.size, 'size');
        for (const e of onOpenPart ? [] : step.edges) {
          const wide = e.pick === 'face' && roundEnd(solved, e.face);
          if (!wide || !(size > wide / 2 + NEAR)) continue;
          fault(
            'bevel',
            `A bevel of ${mm(size)} mm is too large for a round end ${mm(wide)} mm wide: ${mm(wide / 2)} mm is the most, and makes a point of it.`,
            'In front of a thread it is a little deeper than the thread, whatever the pitch.',
          );
        }
        return { do: 'bevel', name: step.name, edges: edges(step.edges), size, names };
      }
    }
  };

  for (const step of recipe.steps) {
    const unnamed = new Map<number | string, string>();
    solved.push(
      solve(
        step,
        (code, detail, help) =>
          problems.push({ step: step.name, code, detail, ...(help && { help }) }),
        unnamed,
      ),
    );
    if (unnamed.size > 0) {
      const tenthOff = (smaller: (raw: number | string) => boolean) =>
        solve(
          step,
          () => undefined,
          new Map(),
          (raw) => (smaller(raw) ? 0.9 : 1),
        );
      reaches.push({
        step: step.name,
        smaller: tenthOff(() => true),
        each: [...unnamed].map(([own, what]) => ({
          what,
          smaller: tenthOff((raw) => raw === own),
        })),
      });
    }
    kinds.set(step.name, step.do);
    const made = solved.at(-1)!;
    const own = made.do === 'hole' ? made.at.length : 'of' in made ? holesOf([made.of].flat()) : 0;
    holes.set(step.name, own);
    if (made.do === 'mirror') {
      // Told once, by the first that is too many.
      if (mirrored <= MAX_MIRRORED && mirrored + own > MAX_MIRRORED) {
        problems.push({ step: step.name, code: 'count', detail: `With this mirror the part has ${mirrored + own} mirrored holes. It can have ${MAX_MIRRORED} at most: mirror fewer of them.` }); // prettier-ignore
      }
      mirrored += own;
    }
    if (step.do === 'spin' || step.do === 'groove') roundAbout.set(step.name, step.axis);
  }
  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    steps: solved.map((s, i) => ({ ...s, ...tiedDown(recipe.steps[i]!, recipe.sizes) })),
    reaches,
    threads: onOpenPart ? [] : threadsToCut(solved),
  };
}

/** What ties a step's sketch down. Should it ever fail, the add-in still draws the right shape, only loose. */
function tiedDown(step: DesignStep, sizes: readonly DesignSize[]): ReturnType<typeof tiesOf> {
  try {
    return tiesOf(step, sizes);
  } catch {
    const turned = step.do === 'spin' || step.do === 'groove';
    const loose = sizesNamedIn(step);
    return { links: {}, ...(loose.length > 0 && { loose }), ...(turned && { sketch: looseSketch(step, sizes) }) }; // prettier-ignore
  }
}
