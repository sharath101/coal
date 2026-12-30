import type { PartShape, PartThread } from './shape';
import { PLANE_AXES, type Axis, type Plane, type SolidStep } from './steps';
import { isInLine, near, type Place3 } from './vectors';
import { threadName } from './words';

/**
 * The threads of a part COAL built, from its steps: a thread is a mark, which the finished shape
 * doesn't show. Those of a part from SolidWorks are read there by the add-in.
 */

const INDEX: Readonly<Record<Axis, 0 | 1 | 2>> = { X: 0, Y: 1, Z: 2 };

/** A place on a plane, at a height over it. */
function placeOn(plane: Plane, [a, b]: readonly [number, number], out: number): Place3 {
  const axes = PLANE_AXES[plane];
  const at: Place3 = [0, 0, 0];
  [at[INDEX[axes.first]], at[INDEX[axes.second]], at[INDEX[axes.out]]] = [a, b, out];
  return at;
}

/** Turned round a line along one direction of the part, the way a screw goes in along it. */
function turned(p: Place3, axis: Axis, about: readonly [number, number], degrees: number): Place3 {
  const [u, v] = ([0, 1, 2] as const).filter((k) => k !== INDEX[axis]) as [0 | 1 | 2, 0 | 1 | 2];
  // Round Y that is from Z to X, and round the other two from the first to the second.
  const turn = ((axis === 'Y' ? -degrees : degrees) * Math.PI) / 180;
  const [x, y] = [p[u] - about[0], p[v] - about[1]];
  const at: Place3 = [...p];
  at[u] = about[0] + x * Math.cos(turn) - y * Math.sin(turn);
  at[v] = about[1] + x * Math.sin(turn) + y * Math.cos(turn);
  return at;
}

/** Where every hole of a step ends up, by the name of the step or of what repeats it. */
function placesOf(steps: readonly SolidStep[]): Map<string, { hole: string; at: Place3 }[]> {
  const places = new Map<string, { hole: string; at: Place3 }[]>();
  for (const s of steps) {
    const copies = (from: readonly string[], move: (p: Place3) => Place3[]) =>
      places.set(s.name, from.flatMap((name) => (places.get(name) ?? []).flatMap(({ hole, at }) => move(at).map((to) => ({ hole, at: to }))))); // prettier-ignore
    const each = (count: number) => Array.from({ length: count }, (_, i) => i);
    if (s.do === 'hole') {
      places.set(s.name, s.at.map((p) => ({ hole: s.name, at: placeOn(s.plane, p, s.from) }))); // prettier-ignore
    } else if (s.do === 'repeat_row') {
      const k = INDEX[s.axis];
      copies([s.of], (p) =>
        each(s.count).map((i) => p.map((v, j) => (j === k ? v + i * s.spacing : v)) as Place3),
      );
    } else if (s.do === 'repeat_circle') {
      const step = s.angle === 360 ? 360 / s.count : s.angle / (s.count - 1);
      copies([s.of], (p) => each(s.count).map((i) => turned(p, s.axis, [0, 0], i * step)));
    } else if (s.do === 'repeat_curve') {
      const half = (s.count - 1) / 2;
      const { out } = PLANE_AXES[s.plane];
      copies([s.of], (p) => each(s.count).map((i) => turned(p, out, s.centre, (i - half) * s.turn))); // prettier-ignore
    } else if (s.do === 'mirror') {
      const k = INDEX[PLANE_AXES[s.plane].out];
      copies(s.of, (p) => [p.map((v, j) => (j === k ? -v : v)) as Place3]);
    }
  }
  return places;
}

/** The threads these steps mark on the finished part. */
export function threadsOf(steps: readonly SolidStep[], shape: PartShape): PartThread[] {
  const all = [...placesOf(steps).values()].flat();
  return steps.flatMap((s): PartThread[] => {
    if (s.do === 'hole' && s.thread) {
      const { depth } = s.thread;
      const long = near(depth, Math.abs(s.to - s.from)) ? null : depth;
      const own = new Map(
        all
          .filter((p) => p.hole === s.name)
          .map(({ at }) => [at.map((v) => (Math.round(v * 1e4) / 1e4 || 0).toFixed(4)).join(), at]),
      );
      return [...own.values()].map((middle) => ({
        name: threadName(s.thread!),
        middle,
        radius: s.diameter / 2,
        long,
      }));
    }
    if (s.do !== 'thread') return [];
    const [k, high] = [INDEX[s.face.slice(1) as Axis], s.face.startsWith('+')];
    // The shaft it is on: as wide as the thread, and the one that reaches furthest that way.
    const [shaft] = shape.rounds
      .filter(
        (f) =>
          f.kind === 'cylinder' &&
          f.outside &&
          isInLine(f.along[k]) &&
          near(f.middle[1], s.diameter / 2),
      )
      .sort((a, b) => (high ? b.max[k] - a.max[k] : a.min[k] - b.min[k]));
    if (!shaft) return [];
    const middle: Place3 = [...shaft.on];
    middle[k] = high ? shaft.max[k] : shaft.min[k];
    const whole = near(s.length, shaft.max[k] - shaft.min[k]);
    return [{ name: threadName(s), middle, radius: s.diameter / 2, long: whole ? null : s.length }]; // prettier-ignore
  });
}
