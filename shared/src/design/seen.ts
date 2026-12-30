import type { DrawingPick } from './drawing';
import type { SeenView } from './shape';
import { cross, dot, plus, times, type Place3 } from './vectors';

/**
 * What can be seen of a part from each side, told by the lines of its views: a size is only put on
 * what the view it stands in shows (docs/drawings.md#what-a-drawing-has).
 */

/** Whether a place of the part, looked at from a side, is on a line that is seen from there. */
export type CanSee = (to: Place3, p: Place3) => boolean;

/** `large`: how large the part is, from corner to corner. The lines are as fine as that asks for. */
export function sightOf(seen: readonly SeenView[] | undefined, large: number): CanSee {
  if (!seen) return () => true;
  const close = Math.max(0.02, large * 2e-3);
  const known = new Map<string, boolean>();
  return (to, p) => {
    const name = [...to, ...p].map((n) => n.toFixed(3)).join();
    const before = known.get(name);
    if (before !== undefined) return before;
    const own = seen.find((s) => !s.cut && dot(cross(s.right, s.up), to) > 1 - 1e-6);
    const [x, y] = own ? [dot(p, own.right), dot(p, own.up)] : [0, 0];
    const isOn = (line: [number, number][]) =>
      line.some(([a, b], i) => {
        const [c, d] = line[i + 1] ?? [a, b];
        const [u, v] = [c - a, d - b];
        const long = u * u + v * v;
        const t = long > 0 ? Math.min(1, Math.max(0, ((x - a) * u + (y - b) * v) / long)) : 0;
        return Math.hypot(x - a - t * u, y - b - t * v) < close;
      });
    const is = !!own && own.lines.some(isOn);
    known.set(name, is);
    return is;
  };
}

/** The places of a pick that a view has to show, seen with this way to the right. */
export const placesOf = (pick: DrawingPick, right: Place3, up: Place3): Place3[] =>
  'ring' in pick
    ? [right, up].flatMap((way) => [1, -1].map((side) => plus(pick.ring, times(way, side * pick.radius)))) // prettier-ignore
    : ['corner' in pick ? pick.corner : 'arc' in pick ? pick.by : pick.line];
