/**
 * What a round hole at an angle takes out of a part, and a round bar at an angle adds to it, summed up line by line along
 * it. It owes nothing to COAL's own build, which is held to it (builder.test.ts), nor to the made-up SolidWorks, which
 * does the same in its own way.
 */
type P3 = [number, number, number];
type Stretch = [from: number, to: number];

const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const along = (at: P3, way: P3, far: number): P3 => [at[0] + way[0] * far, at[1] + way[1] * far, at[2] + way[2] * far]; // prettier-ignore
const crossOf = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; // prettier-ignore
const unit = (v: P3): P3 => along([0, 0, 0], v, 1 / Math.hypot(...v));

/** A round bar, or the ring that is left of one round another: from a place on its own middle, this far on along it and this far back. */
export interface RoundBar {
  at: P3;
  /** The way it goes, as long as it may be. */
  way: P3;
  wide: number;
  on: number;
  back?: number;
  /** How much its radius shrinks with each millimetre on: a cone. And how wide what is in it is, that doesn't count. */
  narrows?: number;
  within?: number;
}
/** From where to where a line goes through something, counted from a place of it along its way. */
export type Solid = (at: P3, way: P3) => Stretch | null;

const both = (a: Stretch | null, b: Stretch | null): Stretch | null => {
  if (!a || !b) return null;
  const [from, to] = [Math.max(a[0], b[0]), Math.min(a[1], b[1])];
  return to > from ? [from, to] : null;
};
/** Between two flat faces that look this way. */
export const slab =
  (looks: P3, low: number, high: number): Solid =>
  (at, way) => {
    const ends = [low, high].map((v) => (v - dot(at, looks)) / dot(way, looks));
    return [Math.min(...ends), Math.max(...ends)];
  };
/** Inside a round bar that goes on for ever along this direction, its middle on the part's own. */
export const rod =
  (runs: P3, wide: number): Solid =>
  (at, way) => {
    const [p, w] = [at, way].map((v) => along(v, runs, -dot(v, runs))) as [P3, P3];
    const [a, b, c] = [dot(w, w), dot(p, w), dot(p, p) - (wide / 2) ** 2];
    const root = b * b - a * c;
    return root > 0 ? [(-b - Math.sqrt(root)) / a, (-b + Math.sqrt(root)) / a] : null;
  };

/** How much of a bar is in something, or outside of it, and the middle of that. */
export function barIn(
  bar: RoundBar,
  solid: Solid,
  isOutside = false,
): [volume: number, middle: P3] {
  const RINGS = 1000;
  const ROUND = 240;
  const way = unit(bar.way);
  const side = unit(crossOf(way, Math.abs(way[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
  const up = crossOf(way, side);
  const [inner, outer] = [(bar.within ?? 0) / 2, bar.wide / 2];
  let volume = 0;
  let middle: P3 = [0, 0, 0];
  for (let i = 0; i < RINGS; i += 1) {
    const thick = (outer - inner) / RINGS;
    const r = inner + (i + 0.5) * thick;
    const own: Stretch = [-(bar.back ?? 0), bar.narrows ? Math.min(bar.on, (outer - r) / bar.narrows) : bar.on]; // prettier-ignore
    for (let j = 0; j < ROUND; j += 1) {
      const turn = (2 * Math.PI * (j + 0.5)) / ROUND;
      const at = along(along(bar.at, side, r * Math.cos(turn)), up, r * Math.sin(turn));
      const inside = both(own, solid(at, way));
      const left: (Stretch | null)[] = !isOutside ? [inside] : !inside ? [own] : [both(own, [own[0], inside[0]]), both(own, [inside[1], own[1]])]; // prettier-ignore
      for (const s of left) {
        if (!s) continue;
        const of = ((s[1] - s[0]) * r * thick * 2 * Math.PI) / ROUND;
        volume += of;
        middle = along(middle, along(at, way, (s[0] + s[1]) / 2), of);
      }
    }
  }
  return [volume, along([0, 0, 0], middle, 1 / volume)];
}
