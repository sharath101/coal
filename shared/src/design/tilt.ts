import { walk } from './outline';
import {
  opposite,
  PLANE_AXES,
  PLANES,
  type Axis,
  type Face,
  type Plane,
  type SolidOutline,
  type SolidTilt,
} from './steps';
import { dot, plus, times, type Place3 } from './vectors';

/**
 * A hole, a cut or a pull at an angle (docs/designs.md#at-an-angle). It is told as if it went straight in from its plane,
 * and then turned about one place: how that is done is worked out here once, for COAL's own build and for the add-in alike.
 *
 * Two angles are those that somebody sees from either side, as they stand on a drawing: its way goes by the tangent of
 * each. So it is the same whichever is told first. To get there its plane is turned twice, the second time about a line of
 * its own, and that turn is a little less than the angle that is seen.
 */
const RADIANS = Math.PI / 180;

/** The steepest a step can be tilted, in degrees ⚠. Beyond that it hardly goes in, and is drawn on another plane. */
export const MOST_TILT = 80;
/** One that is less than this goes straight in. */
export const LEAST_TILT = 0.005;

type Way = { toward: Face; by: number };

const axisOfFace = (face: Face) => face.slice(1) as Axis;
const unit = (axis: Axis): Place3 => [Number(axis === 'X'), Number(axis === 'Y'), Number(axis === 'Z')]; // prettier-ignore
const facing = (face: Face): Place3 => times(unit(axisOfFace(face)), face.startsWith('+') ? 1 : -1);

/** One below nothing goes toward the other side; one of nothing is none. */
export const waysOf = (told: readonly Way[]): Way[] =>
  told
    .filter(({ by }) => Math.abs(by) >= LEAST_TILT)
    .map(({ toward, by }) => (by < 0 ? { toward: opposite(toward), by: -by } : { toward, by }));

/** How far the plane is turned for the second of two angles, in degrees. */
export const secondTurn = (first: number, second: number): number =>
  Math.atan(Math.tan(second * RADIANS) * Math.cos(first * RADIANS)) / RADIANS;

/** How steep it is in all: how far it goes aside for each millimetre in. */
export const steepness = (ways: readonly Pick<Way, 'by'>[]): number =>
  Math.hypot(...ways.map(({ by }) => Math.tan(by * RADIANS)));

/** The directions of a plane that is tilted `ways`, one after the other. `sign`: which way along its third direction the step goes. */
export function tiltedWays(
  plane: Plane,
  sign: number,
  ways: readonly Way[],
): Pick<SolidTilt, 'ways' | 'first' | 'second' | 'way'> {
  const { first, second, out } = PLANE_AXES[plane];
  const own = { [first]: unit(first), [second]: unit(second) } as Partial<Record<Axis, Place3>>;
  let way = times(unit(out), sign);
  const turned = ways.map(({ toward, by }, i) => {
    const turn = i === 0 ? by : secondTurn(ways[0]!.by, by);
    const [cos, sin] = [Math.cos(turn * RADIANS), Math.sin(turn * RADIANS)];
    const axis = axisOfFace(toward);
    const side = dot(facing(toward), unit(axis));
    const to = times(own[axis]!, side);
    own[axis] = times(plus(times(to, cos), times(way, -sin)), side);
    way = plus(times(way, cos), times(to, sin));
    return { toward, by, turn };
  });
  return { ways: turned, first: own[first]!, second: own[second]!, way };
}

/** An angle as somebody would write it: SolidWorks rounds one that a size gives to as much. */
const hundredths = (degrees: number) => Math.round(degrees * 100) / 100;

/**
 * How what goes this way is told: on the plane that it goes most nearly square to, toward this side of it, and tilted so. For
 * what goes straight into a slanted face, whose own way is `normal`: `square to it` is what a designer says.
 */
export function intoFace(normal: Place3): { plane: Plane; goes: Face; tilt: Way[] } {
  const way = times(normal, -1);
  const plane = PLANES.reduce((best, p) => (Math.abs(dot(way, unit(PLANE_AXES[p].out))) > Math.abs(dot(way, unit(PLANE_AXES[best].out))) + 1e-9 ? p : best)); // prettier-ignore
  const { first, second, out } = PLANE_AXES[plane];
  const into = dot(way, unit(out));
  const tilt = [first, second].flatMap((axis): Way[] => {
    const aside = dot(way, unit(axis));
    const by = hundredths(Math.atan(Math.abs(aside / into)) / RADIANS);
    return by < LEAST_TILT ? [] : [{ toward: `${aside < 0 ? '-' : '+'}${axis}`, by }];
  });
  return { plane, goes: `${into < 0 ? '-' : '+'}${out}`, tilt };
}

/** How far an outline that lies evenly about its middle goes in all, along each direction of its plane. Null for one that is told place by place. */
function extentOf(plane: Plane, o: SolidOutline): [number, number] | null {
  if (o.shape === 'rectangle') return [o.length, o.width];
  if (o.shape !== 'slot') return null;
  return o.along === PLANE_AXES[plane].first ? [o.length, o.width] : [o.width, o.length];
}
/** Its corners and the places where it bends, counted from the one that it is turned about. */
function cornersOf(plane: Plane, o: SolidOutline): [number, number][] {
  if ('pieces' in o) return walk(o.pieces);
  if (o.shape === 'points') return o.points;
  const [a, b] = extentOf(plane, o) ?? [0, 0];
  return [-1, 1].flatMap((i) => [-1, 1].map((j): [number, number] => [(i * a) / 2, (j * b) / 2]));
}

/**
 * How far back a cut that opens on a face has to begin. Right at the face it would leave a wedge standing there: its plane
 * is tilted, and dips into the part on one side. This is about twice what a flat face needs, for one that is curved or
 * slopes itself ⚠. A drill has to get there too, so whatever stands over its mouth would be in the way.
 */
export function clearing(
  plane: Plane,
  o: SolidOutline,
  { ways, first, second, way }: Pick<SolidTilt, 'ways' | 'first' | 'second' | 'way'>,
): number {
  if (o.shape === 'circle') return o.diameter * steepness(ways);
  const axes = PLANE_AXES[plane];
  const straight = times(unit(axes.out), Math.sign(dot(way, unit(axes.out))));
  const dips = cornersOf(plane, o).map(([a, b]) => dot(plus(times(first, a), times(second, b)), straight) / dot(way, straight)); // prettier-ignore
  const needed = Math.max(0, ...dips);
  const [along, across] = extentOf(plane, o) ?? [0, 0];
  // Each side by its own angle: that is what a formula can say, and for one angle it is the same.
  const sides = ways.map(({ toward, by }) => (axisOfFace(toward) === axes.first ? along : across) * Math.tan(by * RADIANS)); // prettier-ignore
  const bySides = sides.reduce((sum, side) => sum + side, 0);
  return bySides > 1.2 * needed ? bySides : 2 * needed;
}
