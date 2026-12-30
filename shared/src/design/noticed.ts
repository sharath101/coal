import type { BuiltFacts } from './compare';
import type { DesignSize, SolidStep } from './steps';

/** A size somebody gave, and a part that nearly has it from end to end, and not quite. */
export interface JustMissed {
  /** The name of the size, and what it says. */
  name: string;
  value: number;
  /** Along which direction of the part, and what it really measures there. */
  axis: 'x' | 'y' | 'z';
  is: number;
}

/**
 * ⚠ What still counts as the same size, and what as another one altogether. Less than a tenth of a
 * millimetre is what a row of teeth takes off a round body; more than three hundredths of the size
 * is a part that was never meant to be so long.
 */
const SAME_WITHIN_MM = 0.1;
const NEAR_WITHIN = 0.03;
const EXACTLY = 0.01;

/** Whose sizes a part is held to: not what the assistant proposed or worked out itself. */
const FROM_OUTSIDE: readonly DesignSize['source'][] = ['given', 'measured', 'stated', 'read_off'];

/**
 * The sizes a finished part just misses (docs/ai-issues.md, R21): an arc of its outline bulges past
 * the corners it goes through, or a cut takes a little off an end. Nobody sees seven tenths of a
 * millimetre on a picture, so it is told: to the assistant, which puts it right, and beside the part.
 */
export function justMissed(
  sizes: readonly DesignSize[],
  { sizeMm }: Pick<BuiltFacts, 'sizeMm'>,
): JustMissed[] {
  const lengths = sizes.filter((s) => s.unit === 'mm' && s.value !== null);
  const isA = (n: number) => lengths.some((s) => Math.abs(s.value! - n) <= EXACTLY);
  const axes = (['x', 'y', 'z'] as const).map((axis) => ({ axis, is: sizeMm[axis] }));
  return axes.flatMap(({ axis, is }) => {
    // It is as long as some size says: then it is as it was drawn.
    if (isA(is)) return [];
    const near = lengths
      .filter((s) => FROM_OUTSIDE.includes(s.source) || s.confirmed)
      // Another side of the part has it: this one is something else.
      .filter((s) => axes.every((a) => Math.abs(a.is - s.value!) > EXACTLY))
      .map((s) => ({ name: s.name, value: s.value!, off: Math.abs(s.value! - is) }))
      .filter((s) => s.off > SAME_WITHIN_MM && s.off <= NEAR_WITHIN * s.value)
      .sort((a, b) => a.off - b.off)[0];
    return near ? [{ name: near.name, value: near.value, axis, is }] : [];
  });
}

/** Where a rounding or a bevel went: the middle of each edge it took. */
export interface RoundedAt {
  step: string;
  at: [number, number, number][];
}

/** How many places of one step are told: more are a pattern, and nobody misplaces a pattern unseen. */
const MOST_PLACES = 6;

/**
 * Where the round edges a step picked by their width are (R20). “Every round edge 14 wide” may be
 * another one than was meant: a rounding asked for where a stem meets a bar went to the stem's free
 * end, for where two round bodies meet there is no round edge at all.
 */
export function roundedPlaces(
  steps: readonly SolidStep[],
  rounded: readonly RoundedAt[],
): RoundedAt[] {
  const byWidth = new Set(
    steps.flatMap((s) =>
      (s.do === 'round' || s.do === 'bevel') && s.edges.some((e) => e.pick === 'circles')
        ? [s.name]
        : [],
    ),
  );
  return rounded.flatMap(({ step, at }) => {
    if (!byWidth.has(step)) return [];
    const places = new Map(at.map((p) => [p.map((v) => v.toFixed(2)).join(), p]));
    return places.size > MOST_PLACES ? [] : [{ step, at: [...places.values()] }];
  });
}
