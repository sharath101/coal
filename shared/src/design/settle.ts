import { OWN_TOO, workOut } from './formula';
import type { Place } from './outline';
import type { DesignSize } from './steps';
import type { Sketch, Tie } from './ties';

/**
 * What SolidWorks does with a sketch, for the tests that need to know: whether its ties hold it, and
 * where its lines go when a size changes.
 */

/** What an equation comes to with these sizes. */
export const valueOf = (equation: string, sizes: readonly DesignSize[]): number => {
  const values = new Map(sizes.map((s) => [s.name, s.value]));
  const r = workOut(`=${equation.replace(/"/g, '')}`, values, undefined, undefined, OWN_TOO);
  if (!r.ok) throw new Error(`${equation}: ${r.reason}`);
  return r.value;
};

/**
 * What SolidWorks does with a sketch when a dimension changes: it moves the lines until every
 * relation and every dimension holds again. Newton's way, from where the lines were.
 */
export function settle(
  sketch: Sketch,
  valueFor: (tie: Tie & { value: number }) => number,
): Place[] {
  const { pieces, points, ties } = sketch;
  const circles = pieces.flatMap((p, i) => ('circle' in p ? [i] : []));
  const x = [
    ...points.flatMap((p) => p.at),
    ...circles.map((i) => (pieces[i] as { diameter: number }).diameter / 2),
  ];
  const find = (at: Place) => points.findIndex((p) => p.is === 'end' && Math.hypot(p.at[0] - at[0], p.at[1] - at[1]) < 1e-5); // prettier-ignore
  const ends = pieces.map((p) => ('line' in p ? p.line.map(find) : 'arc' in p ? [find(p.arc[0]), find(p.arc[2])] : [])); // prettier-ignore
  const middle = pieces.map((_, i) => points.findIndex((p) => p.is === 'middle' && p.of === i));
  const at = (v: number[], p: number | null): Place => (p === null ? [0, 0] : [v[2 * p]!, v[2 * p + 1]!]); // prettier-ignore
  const far = (a: Place, b: Place) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const radius = (v: number[], i: number) =>
    'circle' in pieces[i]!
      ? v[2 * points.length + circles.indexOf(i)]!
      : far(at(v, ends[i]![0]!), at(v, middle[i]!));
  /** Which way a piece runs at a point of it. */
  const way = (v: number[], i: number, p: number): Place => {
    if ('line' in pieces[i]!) {
      const [a, b] = ends[i]!.map((e) => at(v, e)) as [Place, Place];
      return [b[0] - a[0], b[1] - a[1]];
    }
    const [m, q] = [at(v, middle[i]!), at(v, p)];
    return [m[1] - q[1], q[0] - m[0]];
  };
  // Which side each distance was on stays as it was, as in SolidWorks.
  const side = (p: number, q: number | null, w: 0 | 1) => Math.sign(at(x, p)[w] - at(x, q)[w]);
  const rules: ((v: number[]) => number)[] = [];
  pieces.forEach((p, i) => {
    if ('arc' in p) rules.push((v) => far(at(v, ends[i]![0]!), at(v, middle[i]!)) - far(at(v, ends[i]![1]!), at(v, middle[i]!))); // prettier-ignore
  });
  for (const t of ties) {
    switch (t.tie) {
      case 'level': {
        const [a, b] = ends[t.piece] as [number, number];
        const w = Math.abs(at(x, a)[0] - at(x, b)[0]) < 1e-5 ? 0 : 1;
        rules.push((v) => at(v, a)[w] - at(v, b)[w]);
        break;
      }
      case 'concentric':
        for (const w of [0, 1] as const) rules.push((v) => at(v, middle[t.pieces[0]]!)[w] - at(v, middle[t.pieces[1]]!)[w]); // prettier-ignore
        break;
      case 'tangent': {
        const [i, j] = t.pieces;
        const shared = ends[i]!.find((e) => ends[j]!.includes(e))!;
        rules.push((v) => {
          const [a, b] = [way(v, i, shared), way(v, j, shared)];
          return (a[0] * b[1] - a[1] * b[0]) / (Math.hypot(...a) * Math.hypot(...b));
        });
        break;
      }
      case 'equal':
        rules.push((v) => radius(v, t.pieces[0]) - radius(v, t.pieces[1]));
        break;
      case 'on':
        rules.push((v) => {
          const p = at(v, t.point);
          if ('arc' in pieces[t.piece]!)
            return far(p, at(v, middle[t.piece]!)) - radius(v, t.piece);
          const [a, b] = ends[t.piece]!.map((e) => at(v, e)) as [Place, Place];
          return ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / far(a, b);
        });
        break;
      case 'origin':
        for (const w of [0, 1] as const) rules.push((v) => at(v, t.point)[w]);
        break;
      case 'aligned':
        rules.push((v) => at(v, t.points[0])[t.way] - at(v, t.points[1])[t.way]);
        break;
      case 'distance': {
        const [p, q] = t.points;
        const sign = side(p, q, t.way);
        rules.push((v) => (at(v, p)[t.way] - at(v, q)[t.way]) * sign - valueFor(t));
        break;
      }
      case 'radius':
      case 'diameter':
        rules.push((v) => radius(v, t.piece) * (t.tie === 'diameter' ? 2 : 1) - valueFor(t));
        break;
    }
  }
  // As many rules as there are free numbers: none missing, and none too many.
  if (rules.length !== x.length) throw new Error(`${rules.length} ties for ${x.length} numbers`);
  for (let turn = 0; turn < 40; turn += 1) {
    const off = rules.map((r) => r(x));
    if (Math.max(...off.map(Math.abs)) < 1e-10) break;
    const slope = rules.map((r) =>
      x.map((v, i) => {
        const [up, down] = [[...x], [...x]];
        up[i] = v + 1e-6;
        down[i] = v - 1e-6;
        return (r(up) - r(down)) / 2e-6;
      }),
    );
    // Gauss, with the largest number first.
    const m = slope.map((row, i) => [...row, -off[i]!]);
    for (let c = 0; c < x.length; c += 1) {
      const best = m.slice(c).reduce((b, row, i) => (Math.abs(row[c]!) > Math.abs(m[b]![c]!) ? c + i : b), c); // prettier-ignore
      [m[c], m[best]] = [m[best]!, m[c]!];
      if (Math.abs(m[c]![c]!) < 1e-9) throw new Error('something is still loose');
      for (let r = 0; r < x.length; r += 1) {
        if (r === c) continue;
        const f = m[r]![c]! / m[c]![c]!;
        for (let k = c; k <= x.length; k += 1) m[r]![k]! -= f * m[c]![k]!;
      }
    }
    m.forEach((row, i) => (x[i]! += row[x.length]! / row[i]!));
  }
  return points.map((_, i) => at(x, i));
}

/** How far the place that is furthest off is from where it should be. */
export const furthest = (places: Place[], { points }: Sketch): number =>
  Math.max(...points.flatMap(({ at }, i) => at.map((v, k) => Math.abs(v - places[i]![k]!))));
/** In millimetres: what is left of numbers that are worked out to a millionth. */
export const HAIR = 1e-5;
