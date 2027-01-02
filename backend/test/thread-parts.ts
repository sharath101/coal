import {
  AXES,
  BONE_THREADS,
  BRIDGE_VERSION,
  circleOf,
  DesignRecipe,
  PLANE_AXES,
  PLANES,
  SAMPLE_DESIGNS,
  sizesToBuild,
  solveDesign,
  stepsForSolidWorks,
  threadsForSolidWorks,
  type Axis,
  type CutThread,
  type Groove,
  type Plane,
  type ThreadFacts,
  type ThreadToCut,
} from '@coal/shared';
import { barIn, rod, slab } from './round-bars';

/**
 * Made-up parts with threads, for the add-in's own tests (solidworks/tests/thread-samples.json): each way
 * along each axis with either hand, every way a thread can end, in holes, in rows, along a bend, with two
 * starts. What SolidWorks is told of them is worked out as for any part (`threadsForSolidWorks`). What each
 * thread takes is summed up here, from its groove and from what stands round its line: no CAD kernel is
 * asked, so both programs can be held to it. COAL's own samples are, in builder.test.ts and in the add-in's
 * rehearsal of the self-test, and with a size changed as well (`SAMPLES_BY_HAND`).
 *
 * The numbers are those of the standards (ISO 5835, ISO 261), or made up.
 */

type P2 = [number, number];
type P3 = [number, number, number];
/** A thread as its step tells it, before it is looked for on the part. */
type ToldThread = Extract<ThreadToCut, { do: 'cut' }>;

// ----- What a groove takes

/** What stands round a line of a part: its outline, closed, as places [along the axis, out from the line]. */
interface Around {
  axis: Axis;
  /** A place on the line, where it is 0 along. */
  on: P3;
  outline: P2[];
  /** Everything further out than this was cut off, on the side a winding begins on. */
  flat?: number;
}
type How = 'free' | 'shut' | 'flush';
/** Where a thread goes along its line, told by hand. */
interface Goes {
  /** Where it is counted from, as its axis counts: the end of its shaft, the mouth of its hole. */
  at: number;
  way: 1 | -1;
  /** From where to where, and how it ends at both. */
  goes: [number, How, number, How];
  /** From where to where its wall is plain, for a mark. Left out, all of the way. */
  wall?: P2;
  /** Where it is cut off flush: how wide what follows is. */
  necks?: [number | null, number | null];
  /** The hole it is in has a floor: a tap has to stop before that. */
  blind?: true;
}

const TURN = 2 * Math.PI;
/** A groove is summed up in so many rings, and each of them in so many places across. */
const [RINGS, ACROSS] = [3000, 40];

/** From where to where there is material along a line, so far from it. */
function crossed(outline: readonly P2[], r: number): P2[] {
  const at = outline.flatMap(([a, p], i) => {
    const [b, q] = outline[(i + 1) % outline.length]!;
    return p < r !== q < r ? [a + ((b - a) * (r - p)) / (q - p)] : [];
  });
  at.sort((a, b) => a - b);
  return Array.from({ length: at.length / 2 }, (_, i): P2 => [at[2 * i]!, at[2 * i + 1]!]);
}

/** From wall to wall of a groove, so far from its line. */
function wallsAt({ pieces }: Groove, r: number): P2 {
  const at = pieces.flatMap((p) => {
    if ('circle' in p) return [];
    const [[a, s], [b, t]] = 'line' in p ? p.line : [p.arc[0], p.arc[2]];
    if (s === t || (r - s) * (r - t) > 0) return [];
    if ('line' in p) return [a + ((b - a) * (r - s)) / (t - s)];
    // The rounding at the foot of a wall is on the side of its own middle where that wall is.
    const { middle, radius } = circleOf(p.arc);
    const off = Math.sqrt(Math.max(0, radius ** 2 - (r - middle[1]) ** 2));
    return [middle[0] + Math.sign(p.arc[1][0] - middle[0]) * off];
  });
  return [Math.min(...at), Math.max(...at)];
}

/** The parts of a winding, from one angle to another, that no flat side cut off. */
function besideFlat([from, to]: P2, r: number, flat: number): P2[] {
  if (to <= from) return [];
  if (r <= flat) return [[from, to]];
  const half = Math.acos(flat / r);
  const turns = Array.from({ length: Math.ceil(to / TURN) }, (_, i) => i * TURN);
  return turns
    .map((turn): P2 => [Math.max(from, turn + half), Math.min(to, turn + TURN - half)])
    .filter(([a, b]) => b > a);
}

/**
 * What a groove takes that begins to wind at one place of its line and goes so far on, and the middle of
 * that: how far along, to the side it begins on, and over. Every place across it is followed on its way
 * through the material. `square`: where it is cut off.
 */
function takes(
  { groove, pitch, starts, left }: ToldThread,
  { begins, long, square }: { begins: number; long: number; square: P2 },
  material: readonly P2[],
  flat = Infinity,
) {
  const [low, high] = [groove.surface, groove.bottom].sort((a, b) => a - b) as P2;
  const thick = (high - low) / RINGS;
  /** How far on it gets for each turn by 1, and how far it turns in all. */
  const by = (pitch * starts) / TURN;
  const whole = long / by;
  let [volume, along, side, over] = [0, 0, 0, 0];
  for (let i = 0; i < RINGS; i += 1) {
    const r = low + (i + 0.5) * thick;
    const walls = wallsAt(groove, r);
    const wide = (walls[1] - walls[0]) / ACROSS;
    const own = r * thick * wide;
    for (const [first, last] of crossed(material, r)) {
      const [from, to] = [Math.max(first, square[0]), Math.min(last, square[1])];
      for (let j = 0; j < ACROSS; j += 1) {
        const x = begins + walls[0] + (j + 0.5) * wide;
        const winding: P2 = [Math.max(0, (from - x) / by), Math.min(whole, (to - x) / by)];
        for (const [a, b] of besideFlat(winding, r, flat)) {
          volume += own * (b - a);
          along += own * (x * (b - a) + (by * (b ** 2 - a ** 2)) / 2);
          side += own * r * (Math.sin(b) - Math.sin(a));
          over += own * r * (Math.cos(a) - Math.cos(b));
        }
      }
    }
  }
  // Grooves side by side stand evenly round the line: the middle of all of them is on it.
  const off = starts > 1 ? [0, 0] : [side / volume, ((left ? -1 : 1) * over) / volume];
  return { volume: starts * volume, middle: [along / volume, ...off] as P3 };
}

/** What an outline holds once it is turned round its line, and how far along the middle of that is. */
function turned(outline: readonly P2[]) {
  let [volume, along] = [0, 0];
  outline.forEach(([a, r], i) => {
    const [b, s] = outline[(i + 1) % outline.length]!;
    const [at, wide, own] = [(a + b) / 2, (r + s) / 2, ((b - a) * Math.PI) / 6];
    volume += own * (r ** 2 + 4 * wide ** 2 + s ** 2);
    along += own * (a * r ** 2 + 4 * at * wide ** 2 + b * s ** 2);
  });
  return { volume: Math.abs(volume), along: along / volume };
}

const round = (n: number, digits = 6) => Math.round(n * 10 ** digits) / 10 ** digits + 0;
const unit = (axis: Axis, n = 1) => AXES.map((a) => (a === axis ? n : 0)) as P3;
const cross = ([a, b, c]: P3, [d, e, f]: P3): P3 => [b * f - c * e, c * d - a * f, a * e - b * d];
const plus = (at: P3, way: P3, far: number) => at.map((v, k) => v + far * way[k]!) as P3;

/**
 * What COAL's build should say of a thread that it cuts. How far a groove winds on where it runs out or is
 * cut off, and on which side of its line it begins, are the rules both programs go by (docs/threads.md).
 */
function cutFact(t: ToldThread, { axis, on, outline, flat }: Around, where: Goes): CutThread {
  const { at, way, goes, wall = [goes[0], goes[2]], necks = [null, null], blind } = where;
  const [from, starts, to, stops] = goes;
  const { mouth } = t.groove;
  const past = mouth + t.pitch / 20;
  const begins = starts === 'shut' ? from + mouth : from - past;
  const long = (stops === 'shut' ? to - mouth : to + past) - begins;
  const square: P2 = [starts === 'flush' ? from : -Infinity, stops === 'flush' ? to : Infinity];
  const material = outline.map(([a, r]): P2 => [way * (a - at), r]);
  const { volume, middle } = takes(t, { begins, long, square }, material, flat);
  const [zero, into, side] = [plus(on, unit(axis), at), unit(axis, way), unit(axis === 'X' ? 'Y' : 'X')]; // prettier-ignore
  const place = [into, side, cross(into, side)].reduce((p, one, k) => plus(p, one, middle[k]!), zero); // prettier-ignore
  return {
    name: t.name,
    of: t.name,
    step: t.step,
    mark: { at: plus(zero, into, wall[0]), long: round(wall[1] - wall[0]) },
    cut: true,
    volume: -round(volume, 4),
    middle: place.map((v) => round(v, 4)),
    at: { on: zero, way: into, side, from, to, ends: [starts, stops], necks, begins, long, ...(blind && { blind }) }, // prettier-ignore
  };
}

/** The two copies of a thread that a step makes, which are one more. `middle`: where theirs is, by its own. */
const twoMore = (first: CutThread, step: string, middle: (first: P3) => P3): CutThread => ({
  name: `${step} threads`,
  of: `${step} threads`,
  step,
  mark: null,
  cut: true,
  volume: round(2 * first.volume, 4),
  middle: middle(first.middle as P3).map((v) => round(v, 4)),
  at: null,
});

// ----- The parts

interface Part {
  /** What it is there for. */
  for: string;
  sizes: object[];
  /** Each step with what it does, by hand: how much it adds or takes away, and the middle of that. */
  steps: [object, [number, P3]?][];
  round: Around[];
  /** What becomes of the threads that its steps tell of. */
  threads: (told: ToldThread[], round: Around[]) => ThreadFacts[];
}

type Told = number | string;
const size = (name: string, value: number, own: 'mm' | 'deg' | 'count' = 'mm') => ({ name, value, unit: own, source: 'given' }); // prettier-ignore
const bar = (name: string, plane: Plane, diameter: string, [from, to]: Told[], at?: Told[]) => ({ do: 'pull', name, plane, outline: { shape: 'circle', ...(at && { at }), diameter }, from, to }); // prettier-ignore
const block = (name: string, high: string) => ({ do: 'pull', name, plane: 'XY', outline: { shape: 'rectangle', length: '=Length', width: '=Width' }, from: 0, to: high }); // prettier-ignore
const bevel = (name: string, face: string, by: string) => ({ do: 'bevel', name, edges: [{ pick: 'face', face, which: 'outside' }], size: by }); // prettier-ignore
/** A tapped hole, drilled as wide as its thread less the pitch. */
const tapped = (name: string, at: Told[], [from, to]: Told[], more: object = {}) => ({ do: 'hole', name, plane: 'XY', at: [at], from, to, diameter: '=Thread - Thread pitch', thread: { diameter: '=Thread', pitch: '=Thread pitch', ...more } }); // prettier-ignore
/** A metric thread on a shaft, which is as wide. */
const metric = (name: string, face: string, more: object) => ({ do: 'thread', name, face, diameter: '=Width', pitch: '=Pitch', length: '=Thread length', ...more }); // prettier-ignore

/** A bone thread of ISO 5835: its numbers, as sizes of the part too, and the step that cuts it. */
function bone(standard: string) {
  const t = BONE_THREADS.find((b) => b.name === standard)!;
  const form = { core: '=Core', crest: '=Crest', slanted: '=Slanted side', steep: '=Steep side', slantedRound: '=Root radius', steepRound: '=Steep root radius' }; // prettier-ignore
  return {
    wide: t.diameter,
    core: t.core,
    /** How far before a wall it stops. */
    short: t.pitch / 10,
    sizes: [
      size('Outside', t.diameter),
      size('Core', t.core),
      size('Pitch', t.pitch),
      size('Crest', t.crest),
      size('Slanted side', t.front, 'deg'),
      size('Steep side', t.back, 'deg'),
      size('Root radius', t.frontRound!),
      size('Steep root radius', t.backRound!),
    ],
    thread: (face: string, steepFaces: string, length: string, more: object = {}) => ({ do: 'thread', name: 'Bone thread', face, diameter: '=Outside', pitch: '=Pitch', length, ...more, form: { ...form, steepFaces } }), // prettier-ignore
  };
}

/** How much a round bar holds. */
const held = (wide: number, long: number) => Math.PI * (wide / 2) ** 2 * long;
/** Two things done in one step, or more: how much all of them do, and the middle of that. */
const together = (...all: [number, P3][]): [number, P3] => {
  const volume = all.reduce((sum, [own]) => sum + own, 0);
  const middle = [0, 1, 2].map(
    (k) => all.reduce((sum, [own, at]) => sum + own * at[k]!, 0) / volume,
  );
  return [volume, middle as P3];
};
/** What bevelling the end of one takes, and how far from that end the middle of it is. */
const bevelled = (wide: number, by: number) => turned([[0, wide / 2 - by], [0, wide / 2], [by, wide / 2]]); // prettier-ignore
/** What stands round a hole that goes right through, as far out as any thread reaches. */
const through = (wide: number, high: number): P2[] => [[0, wide / 2], [high, wide / 2], [high, wide], [0, wide]]; // prettier-ignore

function boneScrew(): Part {
  const [long, tip, head, high] = [12, 0.6, 8, 3];
  const { wide, short, sizes, thread } = bone('HA 4.5');
  const r = wide / 2;
  const waste = bevelled(wide, tip);
  return {
    for: 'A bone thread along X, some six turns: it runs out at a bevelled tip, and stops a tenth of a pitch before the head. Every way is tried on it. (In every part here `round` says what there is round the line of a thread, for a made-up SolidWorks: closed outlines of places [along, out], along as the axis points.)', // prettier-ignore
    sizes: [...sizes, size('Shaft length', long), size('Tip bevel', tip), size('Head width', head), size('Head height', high)], // prettier-ignore
    steps: [
      [bar('Shaft', 'YZ', '=Outside', [0, '=Shaft length']), [held(wide, long), [long / 2, 0, 0]]],
      [bar('Head', 'YZ', '=Head width', ['=Shaft length', '=Shaft length + Head height']), [held(head, high), [long + high / 2, 0, 0]]], // prettier-ignore
      [bevel('Tip', '-X', '=Tip bevel'), [-waste.volume, [waste.along, 0, 0]]],
      [thread('-X', '+X', '=Shaft length')],
    ],
    round: [{ axis: 'X', on: [0, 0, 0], outline: [[0, 0], [0, r - tip], [tip, r], [long, r], [long, head / 2], [long + high, head / 2], [long + high, 0]] }], // prettier-ignore
    threads: ([t], [line]) => [cutFact(t!, line!, { at: 0, way: 1, goes: [0, 'free', long - short, 'shut'], wall: [tip, long] })], // prettier-ignore
  };
}

function blindHole(): Part {
  const [length, width, high, deep, x, y, drill] = [18, 14, 10, 8, 4, -2, 3.3];
  return {
    for: 'An M4 in a hole from below, off the middle: it runs out at the mouth, and stops inside before the bottom. Every way is tried on it.', // prettier-ignore
    sizes: [size('Length', length), size('Width', width), size('Height', high), size('Thread', 4), size('Thread pitch', 0.7), size('Hole depth', deep), size('Thread depth', 6), size('Along', x), size('Aside', -y)], // prettier-ignore
    steps: [
      [block('Block', '=Height'), [length * width * high, [0, 0, high / 2]]],
      [tapped('Inserter', ['=Along', '=-Aside'], [0, '=Hole depth'], { depth: '=Thread depth' }), [-held(drill, deep), [x, y, deep / 2]]], // prettier-ignore
    ],
    round: [{ axis: 'Z', on: [x, y, 0], outline: [[0, drill / 2], [deep, drill / 2], [deep, 0], [high, 0], [high, 4], [0, 4]] }], // prettier-ignore
    threads: ([t], [line]) => [cutFact(t!, line!, { at: 0, way: 1, goes: [0, 'free', 6, 'shut'] })],
  };
}

function twoStarts(): Part {
  const [wide, long, plain, own] = [8, 30, 9, 12];
  return {
    for: 'A left-handed M8 thread of two starts along Y, told from the upper end: it stops inside at both ends.', // prettier-ignore
    sizes: [size('Width', wide), size('Length', long), size('Pitch', 1.25), size('Starts', 2, 'count'), size('Plain end', plain), size('Thread length', own)], // prettier-ignore
    steps: [
      [bar('Stud', 'XZ', '=Width', [0, '=Length']), [held(wide, long), [0, long / 2, 0]]],
      [metric('Lead thread', '+Y', { skip: '=Plain end', starts: '=Starts', left: true })],
    ],
    round: [{ axis: 'Y', on: [0, 0, 0], outline: [[0, 0], [0, wide / 2], [long, wide / 2], [long, 0]] }], // prettier-ignore
    threads: ([t], [line]) => [cutFact(t!, line!, { at: long, way: -1, goes: [plain, 'shut', plain + own, 'shut'], wall: [0, plain + own] })], // prettier-ignore
  };
}

function plateWithRows(): Part {
  const [length, width, high, x, y, by, drill] = [40, 14, 8, -9, 3, 9, 3.3];
  const hole = held(drill, high);
  return {
    for: 'Three M4 in a row right through a plate, and the same three on its other side. The threads of the mirror image are threads of their own, right-handed as well.', // prettier-ignore
    sizes: [size('Length', length), size('Width', width), size('Thickness', high), size('Thread', 4), size('Thread pitch', 0.7), size('Spacing', by), size('Holes', 3, 'count'), size('Aside', y)], // prettier-ignore
    steps: [
      [block('Body', '=Thickness'), [length * width * high, [0, 0, high / 2]]],
      [tapped('Inserter', ['=-Spacing', '=Aside'], ['=Thickness', 0]), [-hole, [x, y, high / 2]]],
      [{ do: 'repeat_row', name: 'Inserters', of: 'Inserter', axis: 'X', spacing: '=Spacing', count: '=Holes' }, [-2 * hole, [x + 1.5 * by, y, high / 2]]], // prettier-ignore
      [{ do: 'mirror', name: 'Other side', of: ['Inserters'], plane: 'XZ' }, [-3 * hole, [x + by, -y, high / 2]]], // prettier-ignore
    ],
    round: [y, -y].flatMap((side) => [0, 1, 2].map((i): Around => ({ axis: 'Z', on: [x + i * by, side, 0], outline: through(drill, high) }))), // prettier-ignore
    threads: (told, lines) =>
      ['Inserters', 'Other side'].flatMap((step, i) => {
        const first = cutFact(told[i]!, lines[3 * i]!, { at: high, way: -1, goes: [0, 'free', high, 'free'] }); // prettier-ignore
        return [first, twoMore(first, step, ([a, b, c]) => [a + 1.5 * by, b, c])];
      }),
  };
}

function partlyThreaded(): Part {
  const [neck, point, blunt, own, long, head, high] = [2.6, 2, 1.4, 14, 30, 6, 2.5];
  const { wide, core, sizes, thread } = bone('HB 4.0');
  const r = wide / 2;
  const outline: P2[] = [[-high, 0], [-high, head / 2], [0, head / 2], [0, neck / 2], [long - own, neck / 2], [long - own, r], [long - point, r], [long, blunt / 2], [long, 0]]; // prettier-ignore
  const all = turned(outline);
  // Where the cone of its tip is as wide as the core.
  const from = (point * (core - blunt)) / (wide - blunt);
  return {
    for: 'A bone thread that is cut off flush at a shank thinner than itself and thicker than its core. The groove winds on over the shank, and what it takes there is put back. Told from its tip at the right end, a blunt cone.', // prettier-ignore
    sizes: [...sizes, size('Shank width', neck), size('Tip length', point), size('Tip width', blunt), size('Thread length', own), size('Length', long), size('Head width', head), size('Head height', high)], // prettier-ignore
    steps: [
      [
        { do: 'spin', name: 'Screw', plane: 'XY', axis: 'X', points: [['=Length', 0], ['=Length', '=Tip width/2'], ['=Length - Tip length', '=Outside/2'], ['=Length - Thread length', '=Outside/2'], ['=Length - Thread length', '=Shank width/2'], [0, '=Shank width/2'], [0, '=Head width/2'], ['=-Head height', '=Head width/2'], ['=-Head height', 0]] }, // prettier-ignore
        [all.volume, [all.along, 0, 0]],
      ],
      [thread('+X', '-X', '=Thread length')],
    ],
    round: [{ axis: 'X', on: [0, 0, 0], outline }],
    threads: ([t], [line]) => [cutFact(t!, line!, { at: long, way: -1, goes: [from, 'free', own, 'flush'], wall: [point, own], necks: [null, neck] })], // prettier-ignore
  };
}

function pilotInFront(): Part {
  const [pilot, front, own, neck, long] = [3.4, 3, 20, 2.4, 30];
  const { wide, sizes, thread } = bone('HA 4.5');
  return {
    for: 'A bone thread that is cut off flush at its start: in front of it stands a pilot thicker than its core. There the circle that puts back what was taken is pulled the other way, against the thread. At its end it runs out over a neck thinner than its core.', // prettier-ignore
    sizes: [...sizes, size('Pilot width', pilot), size('Pilot length', front), size('Thread length', own), size('Neck width', neck), size('Length', long)], // prettier-ignore
    steps: [
      [bar('Pilot', 'YZ', '=Pilot width', ['=-Pilot length', 0]), [held(pilot, front), [-front / 2, 0, 0]]], // prettier-ignore
      [bar('Shaft', 'YZ', '=Outside', [0, '=Thread length']), [held(wide, own), [own / 2, 0, 0]]],
      [bar('Neck', 'YZ', '=Neck width', ['=Thread length', '=Length']), [held(neck, long - own), [(own + long) / 2, 0, 0]]], // prettier-ignore
      [thread('-X', '+X', '=Thread length')],
    ],
    round: [{ axis: 'X', on: [0, 0, 0], outline: [[-front, 0], [-front, pilot / 2], [0, pilot / 2], [0, wide / 2], [own, wide / 2], [own, neck / 2], [long, neck / 2], [long, 0]] }], // prettier-ignore
    threads: ([t], [line]) => [cutFact(t!, line!, { at: 0, way: 1, goes: [0, 'flush', own, 'free'], necks: [pilot, null] })], // prettier-ignore
  };
}

function alongABend(): Part {
  const [bend, wide, long, high, by, drill] = [40, 12, 50, 6, 14, 3.3];
  const [outer, inner, turn] = [bend + wide / 2, bend - wide / 2, by / bend];
  const half = Math.asin(long / 2 / outer);
  // The middle of the bend is at 0, -40: so far up from there is the middle of the bent plate.
  const far = ((2 / 3) * ((outer ** 3 - inner ** 3) / (outer ** 2 - inner ** 2)) * Math.sin(half)) / half; // prettier-ignore
  const hole = held(drill, high);
  return {
    for: 'An M4 right through a bent plate, and one to each side of it along the bend: the copies are turned round the middle of the bend, which is off the middle of the part.', // prettier-ignore
    sizes: [size('Bend radius', bend), size('Width', wide), size('Length', long), size('Thickness', high), size('Thread', 4), size('Thread pitch', 0.7), size('Spacing', by), size('Holes', 3, 'count')], // prettier-ignore
    steps: [
      [
        { do: 'pull', name: 'Bent plate', plane: 'XY', outline: { shape: 'band', radius: '=Bend radius', bulges: '+Y', width: '=Width', length: '=Length', ends: 'flat' }, from: 0, to: '=Thickness' }, // prettier-ignore
        [half * (outer ** 2 - inner ** 2) * high, [0, far - bend, high / 2]],
      ],
      [tapped('Middle hole', [0, 0], ['=Thickness', 0]), [-hole, [0, 0, high / 2]]],
      [
        { do: 'repeat_curve', name: 'Along the bend', of: 'Middle hole', plane: 'XY', at: [0, 0], radius: '=Bend radius', bulges: '+Y', spacing: '=Spacing', count: '=Holes' }, // prettier-ignore
        [-2 * hole, [0, bend * (Math.cos(turn) - 1), high / 2]],
      ],
    ],
    round: [0, turn, -turn].map((t): Around => ({ axis: 'Z', on: [bend * Math.sin(t), bend * (Math.cos(t) - 1), 0], outline: through(drill, high) })), // prettier-ignore
    threads: ([t], [line]) => {
      const first = cutFact(t!, line!, { at: high, way: -1, goes: [0, 'free', high, 'free'] });
      // One is turned to each side by as much: together their middle comes nearer to that of the bend.
      return [first, twoMore(first, 'Along the bend', ([x, y, z]) => [x * Math.cos(turn), (y + bend) * Math.cos(turn) - bend, z])]; // prettier-ignore
    },
  };
}

function cutAndMarked(): Part {
  const [wide, long, tip, own, drill, deep] = [6, 24, 0.5, 12, 2.5, 9];
  const r = wide / 2;
  const waste = bevelled(wide, tip);
  return {
    for: 'An M6 on a stud along Z is cut, and the M3 in its other end is only marked, as the designer asked.', // prettier-ignore
    sizes: [size('Width', wide), size('Pitch', 1), size('Length', long), size('End bevel', tip), size('Thread length', own), size('Thread', 3), size('Thread pitch', 0.5), size('Hole depth', deep), size('Inside length', 6)], // prettier-ignore
    steps: [
      [bar('Stud', 'XY', '=Width', [0, '=Length']), [held(wide, long), [0, 0, long / 2]]],
      [bevel('Lower end', '-Z', '=End bevel'), [-waste.volume, [0, 0, waste.along]]],
      [tapped('Inside hole', [0, 0], ['=Length', '=Length - Hole depth'], { depth: '=Inside length', onlyMark: true }), [-held(drill, deep), [0, 0, long - deep / 2]]], // prettier-ignore
      [metric('Outside', '-Z', {})],
    ],
    round: [{ axis: 'Z', on: [0, 0, 0], outline: [[0, 0], [0, r - tip], [tip, r], [long, r], [long, drill / 2], [long - deep, drill / 2], [long - deep, 0]] }], // prettier-ignore
    threads: (told, [line]) =>
      told.map((t) =>
        t.onlyMark
          ? { name: t.name, of: t.name, step: t.step, mark: { at: [0, 0, long], long: 6 }, cut: false, why: 'asked' } // prettier-ignore
          : cutFact(t, line!, { at: 0, way: 1, goes: [0, 'free', own, 'shut'], wall: [tip, own] }),
      ),
  };
}

/** A shaft beside the middle of the part, along this axis, that this thread starts on at one end or the other. */
function oneWay(axis: Axis, way: 1 | -1, left: boolean): Part {
  const [long, own, p, q] = [12, 7, 3, 2];
  const { wide, sizes, thread } = bone('HA 3.5');
  const plane = PLANES.find((one) => PLANE_AXES[one].out === axis)!;
  const { first } = PLANE_AXES[plane];
  const place = (along: number) => AXES.map((a) => (a === axis ? along : a === first ? p : -q)) as P3; // prettier-ignore
  const [starts, stops] = way > 0 ? ['-', '+'] : ['+', '-'];
  return {
    for: 'A short bone thread this way along this axis, with this hand, on a shaft beside the middle: free at its start, shut at its end.', // prettier-ignore
    sizes: [...sizes, size('Length', long), size('Thread length', own), size('Along', p), size('Aside', q)], // prettier-ignore
    steps: [
      [bar('Shaft', plane, '=Outside', [0, '=Length'], ['=Along', '=-Aside']), [held(wide, long), place(long / 2)]], // prettier-ignore
      [thread(`${starts}${axis}`, `${stops}${axis}`, '=Thread length', left ? { left } : {})],
    ],
    round: [{ axis, on: place(0), outline: [[0, 0], [0, wide / 2], [long, wide / 2], [long, 0]] }], // prettier-ignore
    threads: ([t], [line]) => [cutFact(t!, line!, { at: way > 0 ? 0 : long, way, goes: [0, 'free', own, 'shut'] })], // prettier-ignore
  };
}

function turnbuckle(): Part {
  const [wide, long, own] = [6, 24, 8];
  return {
    for: 'Right-handed at one end and left-handed at the other, alike in all else: neither may answer for the other.', // prettier-ignore
    sizes: [size('Width', wide), size('Pitch', 1), size('Length', long), size('Thread length', own)], // prettier-ignore
    steps: [
      [bar('Rod', 'YZ', '=Width', [0, '=Length']), [held(wide, long), [long / 2, 0, 0]]],
      [metric('Right thread', '+X', {})],
      [metric('Left thread', '-X', { left: true })],
    ],
    round: [{ axis: 'X', on: [0, 0, 0], outline: [[0, 0], [0, wide / 2], [long, wide / 2], [long, 0]] }], // prettier-ignore
    threads: ([right, left], [line]) => [
      cutFact(right!, line!, { at: long, way: -1, goes: [0, 'free', own, 'shut'] }),
      cutFact(left!, line!, { at: 0, way: 1, goes: [0, 'free', own, 'shut'] }),
    ],
  };
}

function longScrew(): Part {
  const [long, head, high] = [40, 8, 4];
  const { wide, short, sizes, thread } = bone('HA 4.5');
  return {
    for: 'Twenty-three turns up to a head. Half a percent of what it takes hides an end that runs a fifth of a millimetre too far, into the head.', // prettier-ignore
    sizes: [...sizes, size('Shaft length', long), size('Head width', head), size('Head height', high)], // prettier-ignore
    steps: [
      [bar('Shaft', 'YZ', '=Outside', [0, '=Shaft length']), [held(wide, long), [long / 2, 0, 0]]],
      [bar('Head', 'YZ', '=Head width', ['=Shaft length', '=Shaft length + Head height']), [held(head, high), [long + high / 2, 0, 0]]], // prettier-ignore
      [thread('-X', '+X', '=Shaft length')],
    ],
    round: [{ axis: 'X', on: [0, 0, 0], outline: [[0, 0], [0, wide / 2], [long, wide / 2], [long, head / 2], [long + high, head / 2], [long + high, 0]] }], // prettier-ignore
    threads: ([t], [line]) => [cutFact(t!, line!, { at: 0, way: 1, goes: [0, 'free', long - short, 'shut'], wall: [0, long] })], // prettier-ignore
  };
}

function twoStartsInAHole(): Part {
  const [length, width, high, x, y, drill] = [40, 20, 8, -9, 3, 7];
  return {
    for: 'M8 x 1 with two starts, right through a plate and beside its middle: the second groove is the first one turned round the hole’s own line.', // prettier-ignore
    sizes: [size('Length', length), size('Width', width), size('Thickness', high), size('Thread', 8), size('Thread pitch', 1), size('Starts', 2, 'count'), size('Along', -x), size('Aside', y)], // prettier-ignore
    steps: [
      [block('Body', '=Thickness'), [length * width * high, [0, 0, high / 2]]],
      [tapped('Hole', ['=-Along', '=Aside'], ['=Thickness', 0], { starts: '=Starts' }), [-held(drill, high), [x, y, high / 2]]], // prettier-ignore
    ],
    round: [{ axis: 'Z', on: [x, y, 0], outline: through(drill, high) }],
    threads: ([t], [line]) => [cutFact(t!, line!, { at: high, way: -1, goes: [0, 'free', high, 'free'] })], // prettier-ignore
  };
}

/** Both threads go round one line, in the same stretch of it: a face of the one is no face of the other. */
function rodWithTappedEnd(): Part {
  const [wide, long, outside, thread, pitch, deep, inside] = [10, 20, 12, 5, 0.8, 9, 8];
  const drill = thread - pitch;
  return {
    for: 'A rod that is threaded outside, and inside in the same end, the other way round: both threads go round one line, in the same stretch of it.', // prettier-ignore
    sizes: [size('Width', wide), size('Pitch', 1.5), size('Length', long), size('Thread length', outside), size('Thread', thread), size('Thread pitch', pitch), size('Hole depth', deep), size('Inside length', inside)], // prettier-ignore
    steps: [
      [bar('Rod', 'XY', '=Width', [0, '=Length']), [held(wide, long), [0, 0, long / 2]]],
      [tapped('Bore', [0, 0], ['=Length', '=Length - Hole depth'], { depth: '=Inside length', left: true }), [-held(drill, deep), [0, 0, long - deep / 2]]], // prettier-ignore
      [metric('Rod thread', '+Z', {})],
    ],
    round: [{ axis: 'Z', on: [0, 0, 0], outline: [[0, 0], [0, wide / 2], [long, wide / 2], [long, drill / 2], [long - deep, drill / 2], [long - deep, 0]] }], // prettier-ignore
    // COAL cuts the one on the shaft first.
    threads: ([bore, rod], [line]) => [
      cutFact(rod!, line!, { at: long, way: -1, goes: [0, 'free', outside, 'shut'] }),
      cutFact(bore!, line!, { at: long, way: -1, goes: [0, 'free', inside, 'shut'] }),
    ],
  };
}

const parts = (): [string, Part][] => [
  ['bone screw', boneScrew()],
  ['blind hole', blindHole()],
  ['two starts', twoStarts()],
  ['plate with rows', plateWithRows()],
  ['partly threaded screw', partlyThreaded()],
  ['pilot in front', pilotInFront()],
  ['along a bend', alongABend()],
  ['cut and marked', cutAndMarked()],
  ...AXES.flatMap((axis) =>
    ([1, -1] as const).flatMap((way) =>
      [false, true].map((left): [string, Part] => [
        `${way > 0 ? '+' : '-'}${axis} ${left ? 'left' : 'right'}`,
        oneWay(axis, way, left),
      ]),
    ),
  ),
  ['turnbuckle', turnbuckle()],
  ['long screw', longScrew()],
  ['two starts in a hole', twoStartsInAHole()],
  ['rod with a tapped end', rodWithTappedEnd()],
];

/** What each step does, as COAL's build says it: how much it adds or takes away, and the middle of that. A thread on a shaft does nothing yet. */
export const stepsDid = (did: readonly ([number, P3] | null | undefined)[]) => ({
  volumes: did.map((own) => (own ? round(own[0], 4) : 0)),
  centres: did.map((own) => own?.[1].map((v) => round(v, 4)) ?? null),
});
/** What stands round their lines, as the add-in's tests read it. */
const written = (all: readonly Around[]) =>
  all.map((one) => ({ ...one, outline: one.outline.map((p) => p.map((v) => round(v))) }));

/** One part on each line. */
const asLines = (all: readonly object[]) =>
  `[\n${all.map((one) => JSON.stringify(one)).join(',\n')}\n]\n`;

/** All of them as the add-in's tests read them. */
export function threadSamples(): string {
  const all = parts().map(([key, part]) => {
    const { sizes, steps } = DesignRecipe.parse({ sizes: part.sizes, steps: part.steps.map(([step]) => step) }); // prettier-ignore
    const design = solveDesign({ sizes, steps });
    if (!design.ok) throw new Error(`${key}: ${JSON.stringify(design.problems)}`);
    const told = design.threads.filter((t) => t.do === 'cut');
    const facts = { threads: part.threads(told, part.round) };
    return {
      key,
      for: part.for,
      steps: stepsForSolidWorks(design.steps, facts, BRIDGE_VERSION),
      ...stepsDid(part.steps.map(([, own]) => own)),
      sizes: sizesToBuild(sizes),
      threads: threadsForSolidWorks({ sizes, steps, solid: design.steps }, facts),
      round: written(part.round),
    };
  });
  return asLines(all);
}

// ----- COAL's own samples

/** The sizes of a part, by their names. */
type Sizes = (name: string) => number;
export const sizesOf =
  ({ sizes }: Pick<DesignRecipe, 'sizes'>): Sizes =>
  (name) =>
    sizes.find((s) => s.name === name)!.value!;
/** The same part with one of its sizes changed, as the self-test does it. */
export const withSize = (recipe: DesignRecipe, name: string, to: number): DesignRecipe => ({
  ...recipe,
  sizes: recipe.sizes.map((s) => (s.name === name ? { ...s, value: to } : s)),
});

/** What is known of a sample with these sizes. */
interface ByHand extends Pick<Part, 'round' | 'threads'> {
  /** For one whose sizes the self-test changes: how much each step adds or takes away, and the middle of that. */
  did?: ([number, P3] | null)[];
}
const NOWHERE: P3 = [0, 0, 0];
/** What is taken away. */
const less = ([volume, middle]: [number, P3]): [number, P3] => [-volume, middle];
/** The places of an arc, so many that the straight lines between them leave nothing out. Its last one is the next piece's. */
function bow(a: P2, by: P2, b: P2): P2[] {
  const { middle, radius } = circleOf([a, by, b]);
  const [from, through, to] = [a, by, b].map(([x, y]) => Math.atan2(y - middle[1], x - middle[0])) as [number, number, number]; // prettier-ignore
  const on = (angle: number) => ((angle % TURN) + TURN) % TURN;
  const turn = on(to - from) - (on(through - from) < on(to - from) ? 0 : TURN);
  return Array.from({ length: 2000 }, (_, i): P2 => {
    const at = from + (turn * i) / 2000;
    return [middle[0] + radius * Math.cos(at), middle[1] + radius * Math.sin(at)];
  });
}
/** How far something at this angle goes aside for each millimetre in. */
const slope = (degrees: number) => Math.tan((degrees * Math.PI) / 180);
const plainBar = (axis: Axis, from: number, to: number, wide: number): Around => ({ axis, on: NOWHERE, outline: [[from, 0], [from, wide / 2], [to, wide / 2], [to, 0]] }); // prettier-ignore

/**
 * COAL's samples that have threads, or a size that the self-test changes (samples.ts), by hand and by their sizes: what
 * COAL's own build of them is held to (builder.test.ts), and what the made-up SolidWorks goes by (`sampleRounds`).
 */
export const SAMPLES_BY_HAND: Readonly<Record<string, (v: Sizes) => ByHand>> = {
  'sunk-plate': (v) => {
    const [long, wide, high, corner, hole, sink, by] = [v('Length'), v('Width'), v('Thickness'), v('End radius'), v('Hole'), v('Countersink'), v('Edge round')]; // prettier-ignore
    const [x, slot, across] = [long / 2 - v('Edge distance'), v('Slot length'), v('Slot width')];
    const deep = (sink - hole) / 2 / Math.tan((v('Cone angle') * Math.PI) / 360);
    // What the cone takes round the hole.
    const cone = turned([[high, hole / 2], [high, sink / 2], [high - deep, hole / 2]]); // prettier-ignore
    const bored = (at: number) => less(together([held(hole, high), [at, 0, high / 2]], [cone.volume, [at, 0, cone.along]])); // prettier-ignore
    // The waste of a rounded edge, along each side and round each corner: how much of it there is, and how far in its middle.
    const [waste, off] = [(1 - Math.PI / 4) * by ** 2, (by * (10 - 3 * Math.PI)) / (12 - 3 * Math.PI)]; // prettier-ignore
    return {
      did: [
        [(long * wide - (4 - Math.PI) * corner ** 2) * high, [0, 0, high / 2]],
        bored(x),
        bored(-x),
        [-((slot - across) * across + held(across, 1)) * high, [0, 0, high / 2]],
        [-waste * (2 * (long + wide - 4 * corner) + TURN * (corner - off)), [0, 0, off]],
      ],
      round: [],
      threads: () => [],
    };
  },
  knob: (v) => {
    const [knob, high, hub, up, shaft] = [v('Knob'), v('Knob height'), v('Hub'), v('Hub height'), v('Shaft')]; // prettier-ignore
    const [head, deep, groove, broad] = [v('Bolt head'), v('Bolt head depth'), v('Groove depth'), v('Groove width')]; // prettier-ignore
    const edge = bevelled(hub, v('Bevel'));
    /** The holes of a ring, from one of them to another: the first is on this side, and they go round from there. */
    const ring = (wide: number, circle: number, first: number, turn: number, [from, to]: P2) =>
      less(
        together(
          ...Array.from({ length: to - from }, (_, i): [number, P3] => {
            const at = ((first + turn * (from + i)) * Math.PI) / 180;
            return [held(wide, high), [(circle / 2) * Math.cos(at), (circle / 2) * Math.sin(at), high / 2]]; // prettier-ignore
          }),
        ),
      );
    const rim = (own: P2) => ring(v('Rim hole'), v('Rim circle'), 0, 360 / v('Rim holes'), own);
    const stops = (own: P2) => ring(v('Stop hole'), v('Stop circle'), 90, v('Stop angle') / (v('Stops') - 1), own); // prettier-ignore
    return {
      did: [
        [held(knob, high), [0, 0, high / 2]],
        [held(hub, up), [0, 0, high + up / 2]],
        less(together([held(shaft, high + up), [0, 0, (high + up) / 2]], [held(head, deep) - held(shaft, deep), [0, 0, deep / 2]])), // prettier-ignore
        rim([0, 1]),
        rim([1, v('Rim holes')]),
        stops([0, 1]),
        stops([1, v('Stops')]),
        [held(knob - 2 * groove, broad) - held(knob, broad), [0, 0, high / 2]],
        [-edge.volume, [0, 0, high + up - edge.along]],
      ],
      round: [],
      threads: () => [],
    };
  },
  'ball-stud': (v) => {
    const [ball, r, thin, neck, long, by] = [v('Ball') / 2, v('Shaft') / 2, v('Neck') / 2, v('Neck length'), v('Length'), v('End round')]; // prettier-ignore
    // Where the ball is as wide as the shaft; and the corner that is rounded, on a circle of its own.
    const [end, bend] = [ball + Math.sqrt(ball ** 2 - r ** 2), by * Math.SQRT1_2];
    const all = turned([
      ...bow([0, 0], [ball, ball], [end, r]),
      ...bow([end, r], [end + neck / 2, thin], [end + neck, r]),
      [end + neck, r],
      ...bow([long - by, r], [long - by + bend, r - by + bend], [long, r - by]),
      [long, r - by],
      [long, 0],
    ]);
    // Half a circle, sunk into the shaft: it goes round it by its own middle.
    const half = v('Groove width') / 2;
    const ring = TURN * (r - (4 * half) / (3 * Math.PI)) * (Math.PI / 2) * half ** 2;
    return {
      did: [
        [all.volume, [all.along, 0, 0]],
        [-ring, [v('Groove place'), 0, 0]],
      ],
      round: [],
      threads: () => [],
    };
  },
  'angled-plate': (v) => {
    const [high, hole, sink, x] = [
      v('Thickness'),
      v('Screw hole'),
      v('Seat'),
      v('Seats apart') / 2,
    ];
    const narrows = Math.tan((v('Seat cone') * Math.PI) / 360);
    const bored = (side: number) => {
      // Far enough on and back that it goes right through. What the cone takes is all round that, from the face on.
      const way: P3 = [side * slope(v('Angle out')), slope(v('Angle up')), -1];
      const bar = { at: [side * x, 0, high] as P3, way, wide: hole, on: 3 * high, back: 3 * high };
      const seat = { ...bar, wide: sink, within: hole, narrows, on: (sink - hole) / 2 / narrows };
      return less(together(barIn(bar, slab([0, 0, 1], 0, high)), barIn(seat, slab([0, 0, 1], 0, high)))); // prettier-ignore
    };
    return {
      did: [[v('Length') * v('Width') * high, [0, 0, high / 2]], bored(1), bored(-1)],
      round: [],
      threads: () => [],
    };
  },
  'angled-nail': (v) => {
    const [long, nail, mark, deep] = [v('Length'), v('Nail'), v('Mark'), v('Mark depth')];
    const inNail = rod([1, 0, 0], nail);
    const bar = { at: [-long / 4, 0, 0] as P3, way: [-slope(v('Neck angle') - 90), -1, 0] as P3, wide: v('Screw hole'), on: nail, back: nail }; // prettier-ignore
    const marks = Array.from({ length: v('Marks') }, (_, i): [number, P3] => {
      const turn = (TURN * i) / v('Marks');
      // From the first, on its top, round as a right-handed screw goes in along X.
      const out: P3 = [0, -Math.sin(turn), Math.cos(turn)];
      const at = out.map((u, k) => (u * nail) / 2 + (k === 0 ? long / 4 : 0)) as P3;
      return less(barIn({ at, way: out.map((u) => -u) as P3, wide: mark, on: deep }, inNail));
    });
    return {
      did: [[held(nail, long), NOWHERE], less(barIn(bar, inNail)), marks[0]!, together(...marks.slice(1))], // prettier-ignore
      round: [],
      threads: () => [],
    };
  },
  'angled-barrel': (v) => {
    const [high, barrel, long, place] = [v('Thickness'), v('Barrel'), v('Barrel length'), v('Barrel place')]; // prettier-ignore
    const bar = { at: [high / 2, 0, place] as P3, way: [1, 0, slope(v('Barrel angle') - 90)] as P3, on: long }; // prettier-ignore
    const inPlate = slab([1, 0, 0], 0, high);
    // Through the plate, and on through what stands on it.
    const bore = { ...bar, wide: v('Bore') };
    return {
      did: [
        [v('Plate length') * v('Plate width') * high, [high / 2, 0, 0]],
        barIn({ ...bar, wide: barrel }, inPlate, true),
        less(together(barIn({ ...bore, back: 2 * high }, inPlate), barIn(bore, inPlate, true))),
      ],
      round: [],
      threads: () => [],
    };
  },
  stud: () => ({
    round: [{ axis: 'X', on: NOWHERE, outline: [[0, 1.25], [0, 5], [3, 5], [3, 3], [29.5, 3], [30, 2.5], [30, 0], [8, 0], [8, 1.25]] }], // prettier-ignore
    threads: ([outside, inside], [line]) => [
      cutFact(outside!, line!, { at: 30, way: -1, goes: [0, 'free', 18, 'shut'], wall: [0.5, 18] }),
      cutFact(inside!, line!, { at: 0, way: 1, goes: [0, 'free', 6, 'shut'], blind: true }),
    ],
  }),
  'bone-screw': (v) => {
    const [long, head, high, wide, tip, own] = [v('Length'), v('Head'), v('Head height'), v('Outside'), v('Tip bevel'), v('Thread length')]; // prettier-ignore
    const [r, waste] = [wide / 2, bevelled(wide, tip)];
    return {
      did: [
        [held(head, high), [high / 2, 0, 0]],
        [held(wide, long - high), [(high + long) / 2, 0, 0]],
        [-waste.volume, [long - waste.along, 0, 0]],
        null,
      ],
      round: [{ axis: 'X', on: NOWHERE, outline: [[0, 0], [0, head / 2], [high, head / 2], [high, r], [long - tip, r], [long, r - tip], [long, 0]] }], // prettier-ignore
      threads: ([t], [line]) => [cutFact(t!, line!, { at: long, way: -1, goes: [0, 'free', own, 'shut'], wall: [tip, own] })], // prettier-ignore
    };
  },
  'tapped-block': (v) => {
    const [high, drill, deep, own, place] = [v('Height'), v('Drill'), v('Hole depth'), v('Thread depth'), v('Hole place')]; // prettier-ignore
    return {
      did: [
        [v('Length') * v('Width') * high, [0, 0, high / 2]],
        [-held(drill, deep), [-place, place / 2, deep / 2]],
      ],
      round: [{ axis: 'Z', on: [-place, place / 2, 0], outline: [[0, drill / 2], [deep, drill / 2], [deep, 0], [high, 0], [high, 3], [0, 3]] }], // prettier-ignore
      threads: ([t], [line]) => [cutFact(t!, line!, { at: 0, way: 1, goes: [0, 'free', own, 'shut'], blind: true })], // prettier-ignore
    };
  },
  'lead-pin': () => ({
    round: [plainBar('Y', 0, 20, 6)],
    threads: ([t], [line]) => [cutFact(t!, line!, { at: 20, way: -1, goes: [5, 'shut', 14, 'shut'], wall: [0, 14] })], // prettier-ignore
  }),
  'tapped-plate': () => ({
    round: [5, -5].flatMap((y) => [-10, 0, 10].map((x): Around => ({ axis: 'Z', on: [x, y, 0], outline: [[0, 1.25], [4, 1.25], [4, 3], [0, 3]] }))), // prettier-ignore
    threads: (told, lines) =>
      ['Holes', 'Other side'].flatMap((step, i) => {
        const first = cutFact(told[i]!, lines[3 * i]!, { at: 0, way: 1, goes: [0, 'free', 4, 'free'] }); // prettier-ignore
        return [first, twoMore(first, step, ([x, y, z]) => [x + 15, y, z])];
      }),
  }),
  'lag-screw': (v) => {
    const [long, wide, shank, own, tip, bore] = [v('Length'), v('Outside'), v('Shank'), v('Thread length'), v('Tip bevel'), v('Bore')]; // prettier-ignore
    const [r, step, waste] = [wide / 2, long - own, bevelled(wide, tip)];
    return {
      did: [
        [held(shank, step), [0, 0, step / 2]],
        [held(wide, own), [0, 0, (step + long) / 2]],
        [-waste.volume, [0, 0, long - waste.along]],
        [-held(bore, long), [0, 0, long / 2]],
        null,
      ],
      round: [{ axis: 'Z', on: NOWHERE, outline: [[0, bore / 2], [0, shank / 2], [step, shank / 2], [step, r], [long - tip, r], [long, r - tip], [long, bore / 2]] }], // prettier-ignore
      threads: ([t], [line]) => [cutFact(t!, line!, { at: long, way: -1, goes: [0, 'free', own, 'flush'], wall: [tip, own], necks: [null, shank] })], // prettier-ignore
    };
  },
  'flat-pin': () => ({
    round: [{ ...plainBar('X', 0, 5.5, 8), flat: 1 }],
    threads: ([t], [line]) => [cutFact(t!, line!, { at: 5.5, way: -1, goes: [0, 'free', 5.5, 'free'] })], // prettier-ignore
  }),
  'tapped-cage': (v) => {
    const [long, wide, high, window, across, drill] = [v('Length'), v('Width'), v('Height'), v('Window length'), v('Window width'), v('Thread') - v('Thread pitch')]; // prettier-ignore
    const wall = (long - window) / 2;
    return {
      did: [
        [long * wide * high, NOWHERE],
        [-window * across * high, NOWHERE],
        [-held(drill, wall), [(long + window) / 4, 0, 0]],
      ],
      // The window is wider than the thread, so there is nothing round this line until where it ends.
      round: [{ axis: 'X', on: NOWHERE, outline: [[window / 2, drill / 2], [long / 2, drill / 2], [long / 2, across / 2], [window / 2, across / 2]] }], // prettier-ignore
      threads: ([t], [line]) => [cutFact(t!, line!, { at: long / 2, way: -1, goes: [0, 'free', wall, 'free'] })], // prettier-ignore
    };
  },
  'middle-rod': (v) => {
    const [long, wide, plain, own] = [v('Length'), v('Thread'), v('Plain end'), v('Thread length')];
    return {
      did: [[held(wide, long), NOWHERE], null],
      round: [plainBar('X', -long / 2, long / 2, wide)],
      threads: ([t], [line]) => [cutFact(t!, line!, { at: -long / 2, way: 1, goes: [plain, 'shut', plain + own, 'shut'], wall: [0, plain + own] })], // prettier-ignore
    };
  },
  'long-screw': () => ({
    round: [{ axis: 'X', on: NOWHERE, outline: [[0, 0], [0, 4.5], [3, 4.5], [3, 1.75], [7, 1.75], [7, 2.5], [42, 2.5], [45, 1.5], [45, 0]] }], // prettier-ignore
    // It runs out where its cone is as wide as the core, and stops a tenth of a pitch before its neck.
    threads: ([t], [line]) => [{ ...cutFact(t!, line!, { at: 45, way: -1, goes: [0.75, 'free', 37.825, 'shut'], wall: [3, 38] }), say: 'The last turn of “Long thread” stays solid where the shaft gets thinner: it is as wide as the core there. Make it 3.4 or 3.6 mm wide.' }], // prettier-ignore
  }),
};

/**
 * What the made-up SolidWorks of the add-in's tests has to know to make the samples of the self-test
 * (solidworks/tests/sample-rounds.json): what stands round the lines of their threads; and for each change of a
 * size what the steps do then, and what stands there.
 */
export function sampleRounds(): string {
  const all = SAMPLE_DESIGNS.flatMap(({ key, recipe, changes = [] }) => {
    const byHand = SAMPLES_BY_HAND[key];
    if (!byHand) return [];
    const changed = changes.map(({ size: name, to }) => {
      const own = byHand(sizesOf(withSize(recipe, name, to)));
      return { ...stepsDid(own.did!), round: written(own.round) };
    });
    return [{ key, round: written(byHand(sizesOf(recipe)).round), changes: changed }];
  });
  return asLines(all);
}
