import { withSizes, workOut } from './formula';
import {
  PLANE_AXES,
  type Axis,
  type DesignRecipe,
  type DesignSize,
  type DesignStep,
  type Plane,
  type SolidEdgePick,
  type SolidOutline,
  type SolidStep,
} from './steps';

/**
 * Every check a design passes before anything is built from it (docs/solidworks.md#the-loop). Each
 * problem says what is wrong in words the assistant can act on and a designer can read.
 */
export interface DesignProblem {
  /** The step it is about, or null for the sizes and the whole part. */
  step: string | null;
  code: string;
  detail: string;
}

export type SolvedDesign =
  { ok: true; steps: SolidStep[] } | { ok: false; problems: DesignProblem[] };

/** The smallest length a step may have and the largest a part may be, in millimetres ⚠. */
export const MIN_LENGTH = 0.05;
export const MAX_LENGTH = 2000;
export const MAX_COUNT = 200;

const NEAR = 1e-6;
const REPEATABLE: readonly DesignStep['do'][] = ['pull', 'cut', 'spin', 'groove', 'hole'];
/** What was mirrored may be mirrored again: the way to four corners alike. */
const MIRRORABLE: readonly DesignStep['do'][] = [
  ...REPEATABLE,
  'repeat_row',
  'repeat_circle',
  'mirror',
];

type P2 = [number, number];

/** Do two pieces of an outline cross or touch? Neighbours share a corner and are not asked. */
function crosses(a: P2, b: P2, c: P2, d: P2): boolean {
  const side = (p: P2, q: P2, r: P2) => {
    const v = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    return Math.abs(v) < NEAR ? 0 : Math.sign(v);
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

function outlineFault(points: P2[]): string | null {
  const n = points.length;
  const at = (i: number) => points[i % n] as P2;
  for (let i = 0; i < n; i += 1) {
    const [a, b] = [at(i), at(i + 1)];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < MIN_LENGTH) {
      return `points ${i + 1} and ${((i + 1) % n) + 1} are in the same place`;
    }
  }
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 2; j < n; j += 1) {
      if (i === 0 && j === n - 1) continue;
      if (crosses(at(i), at(i + 1), at(j), at(j + 1))) return 'the outline crosses itself';
    }
  }
  return null;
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
    if (s.value === null) continue;
    if (s.unit === 'mm' && (s.value <= 0 || s.value > MAX_LENGTH)) {
      add(
        'size_range',
        `“${s.name}” is ${s.value} mm. A size is above 0 and at most ${MAX_LENGTH} mm.`,
      );
    }
    if (s.unit === 'deg' && (s.value <= 0 || s.value > 360)) {
      add('size_range', `“${s.name}” is ${s.value}°. An angle is above 0 and at most 360.`);
    }
    if (s.unit === 'count' && (!Number.isInteger(s.value) || s.value < 1 || s.value > MAX_COUNT)) {
      add(
        'size_range',
        `“${s.name}” is ${s.value}. A count is a whole number from 1 to ${MAX_COUNT}.`,
      );
    }
  }
  return out;
}

/**
 * Works out every formula and checks every step. `onOpenPart`: the steps are added to the part the
 * designer has open, so they need not start with material, and may use what is selected in it.
 */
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

export function solveDesign(
  recipe: DesignRecipe,
  { onOpenPart = false }: { onOpenPart?: boolean } = {},
): SolvedDesign {
  const problems = sizeProblems(recipe.sizes);
  const sizes = new Map(recipe.sizes.map((s) => [s.name, s.value]));
  const counts = new Set(recipe.sizes.filter((s) => s.unit === 'count').map((s) => s.name));
  const solved: SolidStep[] = [];
  const kinds = new Map<string, DesignStep['do']>();
  /** The plane each step that can be repeated is drawn on. */
  const planes = new Map<string, Plane>();

  for (const step of recipe.steps) {
    const names: Record<string, string> = {};
    const fault = (code: string, detail: string) =>
      problems.push({ step: step.name, code, detail });

    /** A number of the step. A length or a count must come from a named size, so it has a source. */
    const num = (raw: number | string, where: string, free = false): number => {
      if (typeof raw === 'number') {
        if (raw !== 0 && !free) {
          fault(
            'unnamed_number',
            `${raw} (${where}) has no name. Add it to the sizes with where it comes from, and use it as “=Its name”.`,
          );
        }
        return raw;
      }
      if (!raw.trim().startsWith('=')) {
        fault('formula', `“${raw}” (${where}) is not a number. A formula starts with “=”.`);
        return NaN;
      }
      const r = workOut(raw, sizes, counts);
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
      if (!free) {
        for (const b of r.bare) {
          fault(
            'unnamed_number',
            `${b} in “${raw}” (${where}) has no name. Add it to the sizes with where it comes from.`,
          );
        }
      }
      const only = raw.trim().slice(1).trim().replace(/ +/g, ' ');
      if (sizes.has(only)) names[where] = only;
      return r.value;
    };
    const length = (raw: number | string, where: string): number => {
      const v = num(raw, where);
      if (Number.isNaN(v)) return v;
      if (v < MIN_LENGTH)
        fault('too_small', `The ${where} is ${v} mm. It must be at least ${MIN_LENGTH}.`);
      if (v > MAX_LENGTH)
        fault('too_large', `The ${where} is ${v} mm. It can be at most ${MAX_LENGTH}.`);
      return v;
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
    const inPlane = (plane: Plane, axis: Axis) => {
      const p = PLANE_AXES[plane];
      if (axis === p.out) fault('axis', `${axis} is not a direction of the plane ${plane}.`);
    };
    const outline = (
      plane: Plane,
      o: Extract<DesignStep, { do: 'pull' }>['outline'],
    ): SolidOutline => {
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
      }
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
      else if (!allowed.includes(kind))
        fault('cannot_repeat', `“${name}” can't be repeated or mirrored.`);
    };

    if (kinds.has(step.name)) fault('step_twice', `Two steps are called “${step.name}”.`);
    if (kinds.size === 0 && !onOpenPart && step.do !== 'pull' && step.do !== 'spin') {
      fault('no_material', 'The first step must make material: pull or spin.');
    }

    switch (step.do) {
      case 'pull':
      case 'cut':
        solved.push({
          do: step.do,
          name: step.name,
          plane: step.plane,
          outline: outline(step.plane, step.outline),
          ...span(step),
          names,
        });
        break;
      case 'spin':
      case 'groove': {
        inPlane(step.plane, step.axis);
        const points = step.points.map((p, i) => point(p, `points[${i}]`));
        if (!points.flat().some(Number.isNaN)) {
          const bad = outlineFault(points);
          if (bad) fault('outline', `The outline can't be used: ${bad}.`);
          // How far each point is from the axis it spins round.
          const away = points.map((p) =>
            step.axis === PLANE_AXES[step.plane].first ? p[1] : p[0],
          );
          if (away.some((d) => d > NEAR) && away.some((d) => d < -NEAR)) {
            fault('across_axis', `The outline crosses the ${step.axis} axis. Keep it on one side.`);
          }
        }
        solved.push({
          do: step.do,
          name: step.name,
          plane: step.plane,
          axis: step.axis,
          points,
          names,
        });
        break;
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
        solved.push({
          do: 'hole',
          name: step.name,
          plane: step.plane,
          at,
          ...reach,
          diameter,
          ...(sink && { countersink: sink }),
          ...(bore && { counterbore: bore }),
          names,
        });
        break;
      }
      case 'repeat_row': {
        earlier(step.of, REPEATABLE);
        const spacing = num(step.spacing, 'spacing');
        if (Math.abs(spacing) < MIN_LENGTH)
          fault('spacing', 'The copies would sit on top of each other.');
        solved.push({
          do: 'repeat_row',
          name: step.name,
          of: step.of,
          axis: step.axis,
          spacing,
          count: count(step.count),
          names,
        });
        break;
      }
      case 'repeat_circle': {
        earlier(step.of, REPEATABLE);
        const plane = planes.get(step.of);
        if (plane && PLANE_AXES[plane].out !== step.axis) {
          fault(
            'turn',
            `“${step.of}” is drawn on ${plane}, so it can only be repeated round the ${PLANE_AXES[plane].out} axis.`,
          );
        }
        if (['spin', 'groove'].includes(kinds.get(step.of) ?? '')) {
          fault('turn', `“${step.of}” is round already, so it can't be repeated round an axis.`);
        }
        const angle = num(step.angle, 'angle', true);
        if (angle <= 0 || angle > 360)
          fault('angle', 'Spread them over more than 0 and at most 360 degrees.');
        solved.push({
          do: 'repeat_circle',
          name: step.name,
          of: step.of,
          axis: step.axis,
          count: count(step.count),
          angle,
          names,
        });
        break;
      }
      case 'mirror': {
        for (const name of step.of) earlier(name, MIRRORABLE);
        // A row is mirrored whole, the step it repeats included: naming that step beside its row
        // would mirror it twice, and the second time it takes nothing away.
        const inRows = solved.flatMap((s) =>
          (s.do === 'repeat_row' || s.do === 'repeat_circle') && step.of.includes(s.name)
            ? [s.of]
            : [],
        );
        const of = [...new Set(step.of)].filter((name) => !inRows.includes(name));
        solved.push({ do: 'mirror', name: step.name, of, plane: step.plane, names });
        break;
      }
      case 'round':
        solved.push({
          do: 'round',
          name: step.name,
          edges: edges(step.edges),
          radius: length(step.radius, 'radius'),
          names,
        });
        break;
      case 'bevel':
        solved.push({
          do: 'bevel',
          name: step.name,
          edges: edges(step.edges),
          size: length(step.size, 'size'),
          names,
        });
        break;
    }
    kinds.set(step.name, step.do);
    if ('plane' in step && step.do !== 'mirror') planes.set(step.name, step.plane);
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, steps: solved };
}
