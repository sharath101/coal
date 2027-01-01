/** Places and ways in the part's own frame: X, Y and Z, in millimetres. */
export type Place3 = [number, number, number];

export const dot = (p: Place3, q: Place3): number => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
// The zeros are added so that nothing is ever minus zero: it is the same, and is not written so.
export const cross = ([a, b, c]: Place3, [d, e, f]: Place3): Place3 => [
  b * f - c * e + 0,
  c * d - a * f + 0,
  a * e - b * d + 0,
];
export const times = (p: Place3, n: number): Place3 => [p[0] * n + 0, p[1] * n + 0, p[2] * n + 0];
export const plus = (p: Place3, q: Place3): Place3 => [p[0] + q[0], p[1] + q[1], p[2] + q[2]];

/** The box that some places lie in, from its lowest corner to its highest, to a thousandth of a millimetre. */
export function boxRound(...places: readonly Place3[]): [Place3, Place3] {
  const of = (pick: (...values: number[]) => number) =>
    [0, 1, 2].map((k) => Math.round(pick(...places.map((p) => p[k]!)) * 1e3) / 1e3 + 0) as Place3;
  return [of(Math.min), of(Math.max)];
}

/** As good as the same, for sizes read off a finished shape. */
export const SAME = 1e-3;
export const near = (a: number, b: number): boolean => Math.abs(a - b) < SAME;

/**
 * Whether two ways run along one line, by the cosine between them. That hardly changes where they lean
 * a little: held as loosely as a length, two degrees and a half would pass for straight. A cage's
 * faces lean by less. This is a twelfth of a degree.
 */
export const isInLine = (cosine: number): boolean => Math.abs(cosine) > 1 - 1e-6;

/** Which axis a way runs along: for one that is square to the part. */
export const axisOf = (way: Place3): 'X' | 'Y' | 'Z' =>
  (['X', 'Y', 'Z'] as const)[way.findIndex((n) => Math.abs(n) > 0.5)]!;
