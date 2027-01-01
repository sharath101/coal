import { describe, expect, it } from 'vitest';
import { bridgeFor, CUTS_FROM } from './bridge';
import { solveDesign } from './check';
import type { ThreadFacts } from './compare';
import { circleOf, walk, type Place } from './outline';
import { SAMPLE_DESIGNS } from './samples';
import { furthest, HAIR, settle, valueOf } from './settle';
import {
  AXES,
  PLANE_AXES,
  type Axis,
  type DesignSize,
  type DesignStep,
  type Face,
  type SolidStep,
} from './steps';
import {
  stepsForSolidWorks,
  threadsForSolidWorks,
  type ThreadCut,
  type ThreadForSolidWorks,
} from './thread-cuts';
import { placesIn, SQUARE } from './step-places';
import { plain, sum, written, type Sum } from './sums';
import { otherWayRound } from './thread-form';
import { BONE_THREADS, INCH, METRIC, PITCHES, type BoneThread } from './thread-standards';
import { calledOnSheet, threadsToCut, type ThreadToCut } from './threads';
import type { Sketch } from './ties';
import { axisOf, cross, dot, plus, times, type Place3 } from './vectors';

const size = (name: string, value: number, unit: DesignSize['unit'] = 'mm'): DesignSize => ({
  name,
  value,
  unit,
  source: 'given',
  from: '',
  confirmed: true,
});
/** The side of its line that COAL's build begins a groove on, and the other one that it could begin on. */
const SIDE: Record<Axis, Place3> = { X: [0, 1, 0], Y: [1, 0, 0], Z: [1, 0, 0] };
const OTHER_SIDE: Record<Axis, Place3> = { X: [0, 0, 1], Y: [0, 0, 1], Z: [0, 1, 0] };

type Cut = Extract<ThreadToCut, { do: 'cut' }>;
type Sizes = (name: string) => number;
/** Where COAL's build finds a thread on the finished part. */
interface Where {
  on: Place3;
  way: Place3;
  from?: number;
  to: number;
  ends: ['free' | 'shut' | 'flush', 'free' | 'shut' | 'flush'];
  necks?: [number | null, number | null];
  side?: Place3;
  /** Its hole is told from its floor, and it goes in from the other end. */
  fromFloor?: true;
}
interface Part {
  sizes: DesignSize[];
  steps: DesignStep[];
  /** For each thread that is told: where it is with these sizes. */
  where: ((v: Sizes, clear: number) => Where)[];
  /** How much a size is changed to try it: a form that only just fits stands no tenth. */
  by?: number;
  /** The sizes that nothing of it goes by. */
  loose?: string[];
  /** Those it goes along with only for a little: they are told as well, for a tenth is too much. */
  tight?: string[];
  /**
   * The radii of a groove whose two roundings meet today. For a tenth of anything it goes along; but with room for a flat
   * between them it can't have them as told, for its sketch has none.
   */
  radii?: string[];
}

/**
 * What COAL's build says of it (`courseOf` in the backend's threads.mjs). A groove winds on by half its
 * width and a twentieth of a pitch where it runs out or is cut off, and stops with its furthest edge where
 * it is told to.
 */
function found(t: ThreadToCut, { groove: told }: Cut, w: Where): ThreadFacts {
  const { on, way, from = 0, to, ends, necks = [null, null], side = SIDE[axisOf(way)], fromFloor } = w; // prettier-ignore
  const { reach, runsOn } = fromFloor ? otherWayRound(told) : told;
  const [before, after] = reach;
  const begins = ends[0] === 'shut' ? from + before : from - after - runsOn;
  const long = (ends[1] === 'shut' ? to - after : to + before + runsOn) - begins;
  const at = {
    on,
    way,
    side,
    from,
    to,
    ends,
    necks,
    begins,
    long,
    ...(fromFloor && { fromFloor }),
  };
  const own = { name: t.name, of: t.name, step: t.step, mark: { at: on, long: to } };
  return { ...own, cut: true, volume: -10, middle: [1, 2, 3], at };
}
function solve({ sizes, steps }: Pick<Part, 'sizes' | 'steps'>) {
  const solved = solveDesign({ sizes, steps });
  if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
  return solved;
}
function told(part: Part) {
  const { sizes, steps, where } = part;
  const solved = solve(part);
  const v: Sizes = (name) => sizes.find((s) => s.name === name)!.value!;
  // One step can tell the thread of several shafts.
  const cuts = where.map((_, i) => (solved.threads[i] ?? solved.threads[0]) as Cut);
  const threads = where.map((at, i) => {
    const t = cuts[i]!;
    return { ...found(t, t, at(v, t.groove.clear)), name: `${t.name} ${i + 1}` };
  });
  const list = threadsForSolidWorks({ sizes, steps, solid: solved.steps }, { threads });
  return { list, threads, cuts };
}
type OneCut = Extract<ThreadForSolidWorks, { do: 'thread' }> & { cut: ThreadCut };
const oneOf = (part: Part, i = 0): OneCut => {
  const one = told(part).list[i]!;
  if (one.do !== 'thread' || !one.cut) throw new Error(`${one.name} is not cut`);
  return { ...one, cut: one.cut };
};

// ----- Made-up parts: every way in which a thread can begin and end, each with where COAL's build finds it

const FORM = [size('Core', 4), size('Crest', 0.2), size('Slanted side', 40, 'deg'), size('Steep side', 6, 'deg'), size('Root radius', 0.5), size('Steep radius', 0.3)]; // prettier-ignore
const form = (steepFaces: string) => ({ core: '=Core', crest: '=Crest', slanted: '=Slanted side', steep: '=Steep side', steepFaces, slantedRound: '=Root radius', steepRound: '=Steep radius' }); // prettier-ignore
const SHAFT = [size('Width', 6), size('Pitch', 2), size('Begin', 3), size('Length', 40), size('Side', 5), size('Height', 8), size('Plain end', 6), size('Thread length', 18)]; // prettier-ignore

/** A round shaft along any direction, off the middle, whose thread stops inside at both ends. */
function shaft(
  face: Face,
  { left, form: other, values = {}, ...tried }: { left?: true; form?: object; values?: Record<string, number> } & Pick<Part, 'by' | 'loose' | 'tight' | 'radii'> = {}, // prettier-ignore
): Part {
  const [isFront, axis] = [face[0] === '+', face[1] as 'X' | 'Y' | 'Z'];
  const plane = SQUARE[axis];
  const { first, second, out } = PLANE_AXES[plane];
  const steps = [
    { do: 'pull', name: 'Shaft', plane, outline: { shape: 'circle', at: ['=Side', '=-Height'], diameter: '=Width' }, from: '=Begin', to: '=Begin + Length' }, // prettier-ignore
    { do: 'thread', name: 'Bone thread', face, skip: '=Plain end', diameter: '=Width', pitch: '=Pitch', length: '=Thread length', left, form: { ...form(`${isFront ? '-' : '+'}${axis}`), ...other } }, // prettier-ignore
  ] as DesignStep[];
  const sizes = [...SHAFT, ...FORM].map((s) => ({ ...s, value: values[s.name] ?? s.value }));
  const where = (v: Sizes): Where => {
    const at = { [first]: v('Side'), [second]: -v('Height'), [out]: v('Begin') + (isFront ? v('Length') : 0) }; // prettier-ignore
    const way = AXES.map((a) => (a !== axis ? 0 : isFront ? -1 : 1));
    return { on: [at.X!, at.Y!, at.Z!], way: way as Place3, from: v('Plain end'), to: v('Plain end') + v('Thread length'), ends: ['shut', 'shut'] }; // prettier-ignore
  };
  return { sizes, steps, where: [where], ...tried };
}

const BONE = [size('Outside', 4.5), size('Pitch', 1.75), size('Core', 3), size('Crest', 0.1), size('Slanted side', 35, 'deg'), size('Steep side', 3, 'deg'), size('Root radius', 1), size('Steep radius', 0.3), size('Length', 40), size('Thread length', 16)]; // prettier-ignore
const bone = (face: '+X' | '-X', more: object = {}) => ({ do: 'thread', name: 'Bone thread', face, diameter: '=Outside', pitch: '=Pitch', length: '=Thread length', form: form(face === '-X' ? '+X' : '-X'), ...more }) as DesignStep; // prettier-ignore
const rod = (from: string | number, to: string, diameter = '=Outside', name = 'Shaft'): DesignStep => ({ do: 'pull', name, plane: 'YZ', outline: { shape: 'circle', diameter }, from, to }); // prettier-ignore

const PLATE = [size('Long', 60), size('Wide', 30), size('Thick', 8), size('Thread', 4), size('Fine', 0.7), size('Aside', 9), size('Up', 5), size('Deep', 6), size('Hole deep', 7.5), size('Sink', 6), size('Seat', 8), size('Seat deep', 1.5), size('Spacing', 11), size('Holes', 3, 'count')]; // prettier-ignore
const plate: DesignStep = { do: 'pull', name: 'Plate', plane: 'XY', outline: { shape: 'rectangle', length: '=Long', width: '=Wide' }, from: 0, to: '=Thick' }; // prettier-ignore
const hole = (more: object = {}, thread: object = {}) => ({ do: 'hole', name: 'Hole', plane: 'XY', at: [['=Aside', '=-Up']], from: '=Thick', to: 0, diameter: '=Thread - Fine', ...more, thread: { diameter: '=Thread', pitch: '=Fine', ...thread } }) as DesignStep; // prettier-ignore
const down: Place3 = [0, 0, -1];
/** Made up: one side of it leans, and the other leans back. That one looks to the front of the plate. */
const SAWTOOTH = [...PLATE.map((s) => ({ ...s, value: { Thread: 5, Fine: 1.5 }[s.name] ?? s.value })), size('Drill', 3.4), size('Ridge', 0.2), size('Slanted side', 35, 'deg'), size('Undercut', 3, 'deg'), size('Root radius', 0.3), size('Steep radius', 0.1)]; // prettier-ignore
const sawtooth = (more: object) => hole({ diameter: '=Drill', ...more }, { depth: '=Deep', form: { crest: '=Ridge', slanted: '=Slanted side', steep: '=-Undercut', steepFaces: '+Z', slantedRound: '=Root radius', steepRound: '=Steep radius' } }); // prettier-ignore

const CAGE = [size('Length', 26), size('Width', 10), size('Height', 8), size('Window long', 14), size('Window wide', 5), size('Thread', 4), size('Fine', 0.7)]; // prettier-ignore
const body = (outline: object = { shape: 'rectangle', length: '=Length', width: '=Width' }) => ({ do: 'pull', name: 'Body', plane: 'XY', outline, from: '=-Height/2', to: '=Height/2' }) as DesignStep; // prettier-ignore
const windowOf = (outline: object) => ({ do: 'cut', name: 'Window', plane: 'XY', outline, from: 50, to: -50 }) as DesignStep; // prettier-ignore
const inserter = (more: object = {}, thread: object = {}) => hole({ name: 'Inserter hole', plane: 'YZ', at: [[0, 0]], from: '=Length/2', to: 0, ...more }, thread); // prettier-ignore
/** HA 2.0 of ISO 5835: both of its radii are a hair too large. */
const SMALL: Record<string, number> = { Outside: 2, Pitch: 0.6, Core: 1.3, Crest: 0.1, 'Slanted side': 35, 'Steep side': 3, 'Root radius': 0.4, 'Steep radius': 0.1 }; // prettier-ignore

const PARTS: Record<string, Part> = {
  'on a shaft, along X': shaft('-X'),
  'on a shaft, down Y, left-handed': shaft('+Y', { left: true }),
  'on a shaft, up Z': shaft('-Z'),
  // So far from the middle of the part two places that have nothing to do with a third can add up to it.
  'at the end of a very long shaft': shaft('+Z', { values: { Length: 900 } }),
  'with a radius that is made to meet the other': shaft('-X', {
    form: { steepRound: undefined },
    values: { 'Root radius': 0.9 },
    tight: ['Width'],
    radii: ['Root radius'],
  }),
  'with a radius that only just leaves a flat beside the other': shaft('-X', {
    form: { steepRound: undefined },
    values: { 'Root radius': 0.6225 },
    by: 0.001,
    tight: ['Width', 'Pitch', 'Core', 'Slanted side', 'Root radius'],
  }),
  'with a radius as large as so shallow a groove lets it be': shaft('+X', {
    form: { steepRound: undefined },
    values: { Core: 5.2, 'Root radius': 0.9 },
    by: 0.03,
    tight: ['Width', 'Core'],
  }),
  'with a side that leans back over it': shaft('-X', { form: { steep: '=-Steep side' } }),
  'with a side at its start that leans back over it': shaft('+X', {
    form: { steep: '=-Steep side', steepFaces: '+X' },
  }),
  'of the standard, with radii that both give way': shaft('-Y', {
    values: { ...SMALL, Width: 2 },
    by: 0.005,
    radii: ['Root radius', 'Steep radius'],
  }),
  'whose walls meet in a point': shaft('+Z', {
    form: { slanted: 30, steep: 30, steepFaces: undefined, slantedRound: undefined, steepRound: undefined }, // prettier-ignore
    values: { Core: 2.8824 },
    by: 0.001,
    // The crest gives way so that they meet. With more than a hair of difference they would not.
    loose: ['Crest'],
    tight: ['Width', 'Pitch', 'Core'],
  }),
  'out of a deep bevel, up to a head': {
    sizes: [...BONE, size('Head', 8), size('Head height', 3), size('Bevel', 1)],
    steps: [
      rod(0, '=Length'),
      rod('=Length', '=Length + Head height', '=Head', 'Head'),
      { do: 'bevel', name: 'Tip', edges: [{ pick: 'face', face: '-X', which: 'outside' }], size: '=Bevel' }, // prettier-ignore
      bone('-X', { length: '=Length' }),
    ],
    where: [(v, clear) => ({ on: [0, 0, 0], way: [1, 0, 0], from: v('Bevel') - (v('Outside') - v('Core')) / 2, to: v('Length') - clear, ends: ['free', 'shut'] })], // prettier-ignore
  },
  'over a rounded tip': {
    sizes: [...BONE, size('Nose', 1.5)],
    steps: [
      rod(0, '=Length'),
      { do: 'round', name: 'Tip', edges: [{ pick: 'face', face: '-X', which: 'outside' }], radius: '=Nose' }, // prettier-ignore
      bone('-X'),
    ],
    where: [(v) => ({ on: [0, 0, 0], way: [1, 0, 0], from: v('Nose') - Math.sqrt(v('Nose') ** 2 - (v('Nose') - (v('Outside') - v('Core')) / 2) ** 2), to: v('Thread length'), ends: ['free', 'shut'] })], // prettier-ignore
  },
  'up to a rounding under its head': {
    sizes: [...BONE, size('Head', 8), size('Head height', 3), size('Under head', 0.8)],
    steps: [
      { do: 'spin', name: 'Screw', plane: 'XY', axis: 'X', points: [[0, 0], [0, '=Outside/2'], { at: ['=Length', '=Outside/2'], round: '=Under head' }, ['=Length', '=Head/2'], ['=Length + Head height', '=Head/2'], ['=Length + Head height', 0]] }, // prettier-ignore
      bone('-X', { length: '=Length - Under head' }),
    ],
    where: [(v, clear) => ({ on: [0, 0, 0], way: [1, 0, 0], to: v('Length') - v('Under head') - clear, ends: ['free', 'shut'] })], // prettier-ignore
  },
  // A side of a small one leans on further beyond the surface than a tenth of the pitch.
  'up to the head of a small one': {
    sizes: [...BONE.map((s) => ({ ...s, value: { ...SMALL, Length: 14 }[s.name] ?? s.value })), size('Head', 4), size('Head height', 1.2)], // prettier-ignore
    steps: [
      rod(0, '=Length'),
      rod('=Length', '=Length + Head height', '=Head', 'Head'),
      bone('-X', { length: '=Length' }),
    ],
    where: [(v, clear) => ({ on: [0, 0, 0], way: [1, 0, 0], to: v('Length') - clear, ends: ['free', 'shut'] })], // prettier-ignore
    by: 0.005,
    radii: ['Root radius', 'Steep radius'],
  },
  'up to the head of a small machine screw': {
    sizes: [size('Outside', 2.5), size('Fine', 0.4), size('Length', 14), size('Head', 4), size('Head height', 1.2)], // prettier-ignore
    steps: [
      rod(0, '=Length'),
      rod('=Length', '=Length + Head height', '=Head', 'Head'),
      { do: 'thread', name: 'Fine thread', face: '-X', diameter: '=Outside', pitch: '=Fine', length: '=Length' }, // prettier-ignore
    ],
    where: [(v, clear) => ({ on: [0, 0, 0], way: [1, 0, 0], to: v('Length') - clear, ends: ['free', 'shut'] })], // prettier-ignore
  },
  'over a cone at the tip, cut off flush at a shank': {
    sizes: [...BONE, size('Tip', 3), size('Tip width', 1.6), size('Shank', 3.6)],
    steps: [
      { do: 'spin', name: 'Screw', plane: 'XY', axis: 'X', points: [[0, 0], [0, '=Shank/2'], ['=Length - Thread length', '=Shank/2'], ['=Length - Thread length', '=Outside/2'], ['=Length - Tip', '=Outside/2'], ['=Length', '=Tip width/2'], ['=Length', 0]] }, // prettier-ignore
      bone('+X'),
    ],
    where: [(v) => ({ on: [v('Length'), 0, 0], way: [-1, 0, 0], from: (v('Tip') * (v('Core') - v('Tip width'))) / (v('Outside') - v('Tip width')), to: v('Thread length'), ends: ['free', 'flush'], necks: [null, v('Shank')] })], // prettier-ignore
  },
  // The shaft begins where its point is as wide as the bore, and everything on it is counted from there.
  'out of a point whose very end is bored away': {
    sizes: [...BONE, size('Tip', 3), size('Tip width', 0.8), size('Bore', 1.4)],
    steps: [
      { do: 'spin', name: 'Screw', plane: 'XY', axis: 'X', points: [[0, 0], [0, '=Tip width/2'], ['=Tip', '=Outside/2'], ['=Length', '=Outside/2'], ['=Length', 0]] }, // prettier-ignore
      { do: 'hole', name: 'Bore', plane: 'YZ', at: [[0, 0]], from: '=Length', to: 0, diameter: '=Bore' }, // prettier-ignore
      bone('-X'),
    ],
    where: [(v) => {
      const at = (wide: string) => (v('Tip') * (v(wide) - v('Tip width'))) / (v('Outside') - v('Tip width')); // prettier-ignore
      return { on: [at('Bore'), 0, 0], way: [1, 0, 0], from: at('Core') - at('Bore'), to: v('Thread length'), ends: ['free', 'shut'] }; // prettier-ignore
    }], // prettier-ignore
  },
  'out of a bevel whose end is bored away': {
    sizes: [...BONE, size('Bevel', 1), size('Bore', 2.7)],
    steps: [
      rod(0, '=Length'),
      { do: 'bevel', name: 'Tip', edges: [{ pick: 'face', face: '-X', which: 'outside' }], size: '=Bevel' }, // prettier-ignore
      { do: 'hole', name: 'Bore', plane: 'YZ', at: [[0, 0]], from: '=Length', to: 0, diameter: '=Bore' }, // prettier-ignore
      bone('-X'),
    ],
    where: [(v) => ({ on: [v('Bevel') - (v('Outside') - v('Bore')) / 2, 0, 0], way: [1, 0, 0], from: (v('Core') - v('Bore')) / 2, to: v('Thread length'), ends: ['free', 'shut'] })], // prettier-ignore
    // With a narrower bore it is no longer the bore that ends it.
    by: 0.01,
  },
  'behind a pilot that is thicker than its core': {
    sizes: [...BONE, size('Pilot', 3.6), size('Pilot length', 5)],
    steps: [rod('=-Pilot length', '=Length', '=Pilot', 'Pilot'), rod(0, '=Length'), bone('-X')],
    where: [(v) => ({ on: [0, 0, 0], way: [1, 0, 0], to: v('Thread length'), ends: ['flush', 'shut'], necks: [v('Pilot'), null] })], // prettier-ignore
  },
  // A little longer than COAL asks for. With a tenth less it ends before what is put back of it would.
  'cut off flush at a short shank that ends the part, with a bore through all of it': {
    sizes: [...BONE, size('Shank', 3.6), size('Plain', 1.9), size('Bore', 1.4)],
    steps: [
      rod(0, '=Thread length', '=Outside', 'Threaded part'),
      rod('=Thread length', '=Thread length + Plain', '=Shank', 'Shank'),
      { do: 'hole', name: 'Bore', plane: 'YZ', at: [[0, 0]], from: '=Thread length + Plain', to: 0, diameter: '=Bore' }, // prettier-ignore
      bone('-X'),
    ],
    where: [(v) => ({ on: [0, 0, 0], way: [1, 0, 0], to: v('Thread length'), ends: ['free', 'flush'], necks: [null, v('Shank')] })], // prettier-ignore
  },
  'on a post beside the middle, cut off flush at its thinner foot': {
    sizes: [...BONE, size('Foot', 3.6), size('Foot long', 9), size('Aside', 12), size('Up', 8)],
    steps: [
      ...([['Low', '=Foot', 0, '=Foot long'], ['Post', '=Outside', '=Foot long', '=Length']] as const).map(([name, diameter, from, to]) => ({ do: 'pull', name, plane: 'XY', outline: { shape: 'circle', at: ['=Aside', '=-Up'], diameter }, from, to })), // prettier-ignore
      { ...bone('-X'), face: '+Z', length: '=Length - Foot long', form: form('-Z') },
    ] as DesignStep[],
    where: [(v) => ({ on: [v('Aside'), -v('Up'), v('Length')], way: down, to: v('Length') - v('Foot long'), ends: ['free', 'flush'], necks: [null, v('Foot')] })], // prettier-ignore
  },
  // Its other end is a mirror image, and its shank goes on into that.
  'at the mirrored end of a stud, cut off flush at its shank': {
    sizes: [...BONE.filter((s) => s.name !== 'Length'), size('Half', 24), size('Shank', 3.6)],
    steps: [
      rod(0, '=Half - Thread length', '=Shank', 'Shank'),
      rod('=Half - Thread length', '=Half', '=Outside', 'End'),
      { do: 'mirror', name: 'Other half', of: ['Shank', 'End'], plane: 'YZ' },
      bone('-X'),
    ],
    where: [(v) => ({ on: [-v('Half'), 0, 0], way: [1, 0, 0], to: v('Thread length'), ends: ['free', 'flush'], necks: [null, v('Shank')] })], // prettier-ignore
  },
  'of two starts, right to the end of its shaft': {
    sizes: [...SHAFT, size('Fine', 0.75), size('Starts', 2, 'count')],
    steps: [
      { do: 'pull', name: 'Stud', plane: 'XZ', outline: { shape: 'circle', diameter: '=Width' }, from: '=-Length/2', to: '=Length/2' }, // prettier-ignore
      { do: 'thread', name: 'Lead thread', face: '+Y', diameter: '=Width', pitch: '=Fine', length: '=Length', starts: '=Starts' }, // prettier-ignore
    ],
    where: [(v) => ({ on: [0, v('Length') / 2, 0], way: [0, -1, 0], to: v('Length'), ends: ['free', 'free'] })], // prettier-ignore
  },
  // Today a corner of its groove is at the very middle of the part, along it here and across it in the next two.
  'whose thread begins at its middle': {
    sizes: [size('Outside', 8), size('Fine', 1.25), size('Length', 40), size('Plain end', 20), size('Thread length', 15)], // prettier-ignore
    steps: [
      rod('=-Length/2', '=Length/2'),
      { do: 'thread', name: 'Half thread', face: '-X', skip: '=Plain end', diameter: '=Outside', pitch: '=Fine', length: '=Thread length' }, // prettier-ignore
    ],
    where: [(v) => ({ on: [-v('Length') / 2, 0, 0], way: [1, 0, 0], from: v('Plain end'), to: v('Plain end') + v('Thread length'), ends: ['shut', 'shut'] })], // prettier-ignore
    // With much more of either of them the plane it begins on is on the other side of the part's own.
    by: 0.01,
  },
  'that stands half its width beside the middle': {
    sizes: [size('Outside', 6), size('Fine', 1), size('Length', 14), size('Aside', 3), size('Thread length', 9)], // prettier-ignore
    steps: [
      { do: 'pull', name: 'Post', plane: 'XY', outline: { shape: 'circle', at: ['=-Aside', 0], diameter: '=Outside' }, from: 0, to: '=Length' }, // prettier-ignore
      { do: 'thread', name: 'Post thread', face: '+Z', diameter: '=Outside', pitch: '=Fine', length: '=Thread length' }, // prettier-ignore
    ],
    where: [(v) => ({ on: [-v('Aside'), 0, v('Length')], way: down, to: v('Thread length'), ends: ['free', 'shut'] })], // prettier-ignore
  },
  'in a hole that is half its width beside the middle': {
    sizes: PLATE.map((s) => ({ ...s, value: { Thread: 5, Fine: 0.8, Aside: 2.1 }[s.name] ?? s.value })), // prettier-ignore
    steps: [plate, hole()],
    where: [(v) => ({ on: [v('Aside'), -v('Up'), v('Thick')], way: down, to: v('Thick'), ends: ['free', 'free'] })], // prettier-ignore
  },
  'in a hole from below, less deep than that': {
    sizes: PLATE,
    steps: [plate, hole({ from: 0, to: '=Hole deep' }, { depth: '=Deep' })],
    where: [(v) => ({ on: [v('Aside'), -v('Up'), 0], way: [0, 0, 1], to: v('Deep'), ends: ['free', 'shut'] })], // prettier-ignore
  },
  'down to the bottom of a hole, under a seat': {
    sizes: PLATE,
    steps: [plate, hole({ to: '=Thick - Hole deep', counterbore: { diameter: '=Seat', depth: '=Seat deep' } })], // prettier-ignore
    where: [(v, clear) => ({ on: [v('Aside'), -v('Up'), v('Thick')], way: down, from: v('Seat deep'), to: v('Hole deep') - clear, ends: ['free', 'shut'] })], // prettier-ignore
  },
  // COAL threads it from its open end, as a tap goes in.
  'in a hole that is told from its floor': {
    sizes: PLATE,
    steps: [plate, hole({ from: '=Thick - Hole deep', to: '=Thick' }, { depth: '=Deep' })],
    where: [(v) => ({ on: [v('Aside'), -v('Up'), v('Thick')], way: down, to: v('Deep'), ends: ['free', 'shut'], fromFloor: true })], // prettier-ignore
  },
  // The steep side of its ridge looks up, as it is told, and leans back.
  'with one steep side, in a hole that is told from its floor': {
    sizes: SAWTOOTH,
    steps: [plate, sawtooth({ from: '=Thick - Hole deep', to: '=Thick' })],
    where: [(v) => ({ on: [v('Aside'), -v('Up'), v('Thick')], way: down, to: v('Deep'), ends: ['free', 'shut'], fromFloor: true })], // prettier-ignore
  },
  'down to the bottom of a small hole': {
    sizes: PLATE.map((s) => ({ ...s, value: { Thread: 2.5, Fine: 0.4 }[s.name] ?? s.value })),
    steps: [plate, hole({ to: '=Thick - Hole deep' })],
    where: [(v, clear) => ({ on: [v('Aside'), -v('Up'), v('Thick')], way: down, to: v('Hole deep') - clear, ends: ['free', 'shut'] })], // prettier-ignore
  },
  'through a hole that is told to reach past its plate, and its mirror image': {
    sizes: PLATE,
    steps: [plate, hole({ from: 50, to: -50 }), { do: 'mirror', name: 'Other', of: ['Hole'], plane: 'YZ' }], // prettier-ignore
    where: [1, -1].map((side) => (v: Sizes): Where => ({ on: [side * v('Aside'), -v('Up'), 50], way: down, from: 50 - v('Thick'), to: 50, ends: ['free', 'free'] })), // prettier-ignore
  },
  'less deep than its plate, in a hole that is told from outside it': {
    sizes: PLATE,
    steps: [plate, hole({ from: 50, to: -50 }, { depth: '=Deep' })],
    where: [(v) => ({ on: [v('Aside'), -v('Up'), 50], way: down, from: 50 - v('Thick'), to: 50 - v('Thick') + v('Deep'), ends: ['free', 'shut'] })], // prettier-ignore
  },
  // Made up: a square thread, whose walls stand square to its line.
  'square, in a hole': {
    sizes: [...PLATE, size('Ridge', 0.9), size('Wall', 1.8)],
    steps: [plate, hole({ diameter: '=Thread - Fine' }, { pitch: '=Wall', form: { crest: '=Ridge', slanted: 0, steep: 0 } })], // prettier-ignore
    where: [(v) => ({ on: [v('Aside'), -v('Up'), v('Thick')], way: down, to: v('Thick'), ends: ['free', 'free'] })], // prettier-ignore
  },
  // How far each of these goes is told by an outline on a plane that the hole runs along.
  'in the end of a cage, into its window': {
    sizes: CAGE,
    steps: [body(), windowOf({ shape: 'rectangle', length: '=Window long', width: '=Window wide' }), inserter()], // prettier-ignore
    where: [(v) => ({ on: [v('Length') / 2, 0, 0], way: [-1, 0, 0], to: (v('Length') - v('Window long')) / 2, ends: ['free', 'free'] })], // prettier-ignore
  },
  'in the other end of a cage, into the mirror image of its window': {
    sizes: [
      ...CAGE.filter((s) => s.name !== 'Window long'),
      size('Window long', 6),
      size('Apart', 5),
    ],
    steps: [
      body(),
      windowOf({ shape: 'rectangle', at: ['=Apart', 0], length: '=Window long', width: '=Window wide' }), // prettier-ignore
      { do: 'mirror', name: 'Other window', of: ['Window'], plane: 'YZ' },
      inserter({ from: '=-Length/2' }),
    ],
    where: [(v) => ({ on: [-v('Length') / 2, 0, 0], way: [1, 0, 0], to: (v('Length') - v('Window long')) / 2 - v('Apart'), ends: ['free', 'free'] })], // prettier-ignore
  },
  'in the end of a cage, into the last of a row of windows': {
    sizes: [...CAGE.map((s) => ({ ...s, value: { Length: 40, 'Window long': 6 }[s.name] ?? s.value })), size('Apart', 8), size('Windows', 3, 'count')], // prettier-ignore
    steps: [
      body(),
      windowOf({ shape: 'rectangle', at: ['=-1.5*Apart', 0], length: '=Window long', width: '=Window wide' }), // prettier-ignore
      { do: 'repeat_row', name: 'Windows', of: 'Window', axis: 'X', spacing: '=Apart', count: '=Windows' }, // prettier-ignore
      inserter(),
    ],
    where: [(v) => ({ on: [v('Length') / 2, 0, 0], way: [-1, 0, 0], to: (v('Length') - v('Window long')) / 2 - (v('Windows') - 2.5) * v('Apart'), ends: ['free', 'free'] })], // prettier-ignore
  },
  'on each of a ring of posts': {
    sizes: [size('Outside', 5), size('Fine', 0.8), size('Length', 14), size('Aside', 11), size('Posts', 4, 'count'), size('Thread length', 9)], // prettier-ignore
    steps: [
      { do: 'pull', name: 'Post', plane: 'XY', outline: { shape: 'circle', at: ['=Aside', 0], diameter: '=Outside' }, from: 0, to: '=Length' }, // prettier-ignore
      { do: 'repeat_circle', name: 'Posts', of: 'Post', axis: 'Z', count: '=Posts', angle: 360 },
      { do: 'thread', name: 'Post threads', face: '+Z', at: [['=Aside', 0], [0, '=-Aside']], diameter: '=Outside', pitch: '=Fine', length: '=Thread length' }, // prettier-ignore
    ],
    where: [1, 0].map((x) => (v: Sizes): Where => ({ on: [x * v('Aside'), (x - 1) * v('Aside'), v('Length')], way: down, to: v('Thread length'), ends: ['free', 'shut'] })), // prettier-ignore
  },
  'in the end of a bent cage, into a window with round ends': {
    sizes: [...CAGE, size('Bend', 30)],
    steps: [
      body({ shape: 'band', radius: '=Bend', bulges: '+Y', width: '=Width', length: '=Length', ends: 'flat' }), // prettier-ignore
      windowOf({ shape: 'slot', length: '=Window long', width: '=Window wide', along: 'X' }),
      inserter(),
    ],
    // It is cut as far as anything of its end is there, on the side to which that leans, and of the round one beside its window.
    where: [(v) => ({ on: [v('Length') / 2, 0, 0], way: [-1, 0, 0], from: (v('Length') / 2) * (1 - (v('Bend') + v('Thread') / 2) / Math.sqrt((v('Bend') + v('Width') / 2) ** 2 - v('Length') ** 2 / 4)), to: (v('Length') - v('Window long') + v('Window wide') - Math.sqrt(v('Window wide') ** 2 - v('Thread') ** 2)) / 2, ends: ['free', 'free'] })], // prettier-ignore
  },
  'right through a block that is drawn on another plane': {
    sizes: [
      size('Long', 30),
      size('Wide', 12),
      size('High', 10),
      size('Thread', 4),
      size('Fine', 0.7),
    ],
    steps: [
      { do: 'pull', name: 'Block', plane: 'XY', outline: { shape: 'points', points: [['=-Long/2', '=-Wide/2'], ['=Long/2', '=-Wide/2'], ['=Long/2', '=Wide/2'], ['=-Long/2', '=Wide/2']] }, from: 0, to: '=High' }, // prettier-ignore
      hole({ plane: 'XZ', at: [[0, '=High/2']], from: 50, to: -50 }),
    ],
    where: [(v) => ({ on: [0, 50, v('High') / 2], way: [0, -1, 0], from: 50 - v('Wide') / 2, to: 50 + v('Wide') / 2, ends: ['free', 'free'] })], // prettier-ignore
  },
  'through the wall of a collar, into its bore': {
    sizes: [
      size('Wide', 16),
      size('Bore', 8),
      size('Long', 9),
      size('Thread', 4),
      size('Fine', 0.7),
    ],
    steps: [
      { do: 'pull', name: 'Collar', plane: 'YZ', outline: { shape: 'circle', diameter: '=Wide' }, from: '=-Long/2', to: '=Long/2' }, // prettier-ignore
      { do: 'hole', name: 'Bore', plane: 'YZ', at: [[0, 0]], from: 50, to: -50, diameter: '=Bore' },
      hole({ at: [[0, 0]], from: 50, to: 0 }),
    ],
    where: [(v) => ({ on: [0, 0, 50], way: down, from: 50 - v('Wide') / 2, to: 50 - Math.sqrt(v('Bore') ** 2 - v('Thread') ** 2) / 2, ends: ['free', 'free'] })], // prettier-ignore
  },
  'across a grip that is turned': {
    sizes: [
      size('Grip', 18),
      size('High', 30),
      size('Up', 8),
      size('Thread', 5),
      size('Fine', 0.8),
    ],
    steps: [
      { do: 'spin', name: 'Grip', plane: 'XZ', axis: 'Z', points: [[0, 0], ['=Grip/2', 0], ['=Grip/2', '=High'], [0, '=High']] }, // prettier-ignore
      hole({ plane: 'YZ', at: [[0, '=Up']], from: 50, to: -50 }),
    ],
    where: [(v) => ({ on: [50, 0, v('Up')], way: [-1, 0, 0], from: 50 - v('Grip') / 2, to: 50 + v('Grip') / 2, ends: ['free', 'free'] })], // prettier-ignore
  },
  // Its own wall ends sooner there than the bottom of its groove does.
  'through a ball': {
    sizes: [size('Ball', 24), size('Thread', 5), size('Fine', 0.8)],
    steps: [
      { do: 'spin', name: 'Ball', plane: 'XY', axis: 'X', points: [['=-Ball/2', 0], { through: [0, '=Ball/2'] }, ['=Ball/2', 0]] }, // prettier-ignore
      hole({ at: [[0, 0]], from: 50, to: -50 }),
    ],
    where: [(v) => {
      const high = Math.sqrt(v('Ball') ** 2 - (v('Thread') - v('Fine')) ** 2) / 2;
      return { on: [0, 0, 50], way: down, from: 50 - high, to: 50 + high, ends: ['free', 'free'] }; // prettier-ignore
    }], // prettier-ignore
  },
  'out of a countersink': {
    sizes: PLATE,
    steps: [plate, hole({ countersink: { diameter: '=Sink', angle: 90 } })],
    where: [(v) => ({ on: [v('Aside'), -v('Up'), v('Thick')], way: down, from: (v('Sink') - v('Thread')) / 2, to: v('Thick'), ends: ['free', 'free'] })], // prettier-ignore
  },
};

describe('what SolidWorks draws of a thread', () => {
  const faces = ['+X', '-X', '+Y', '-Y', '+Z', '-Z'] as const;
  const begunBeside = (part: Part): Part => ({
    ...part,
    where: part.where.map((at) => (v, clear) => {
      const own = at(v, clear);
      return { ...own, side: OTHER_SIDE[axisOf(own.way)] };
    }),
  });
  const all: [string, Part][] = [
    ...faces.flatMap((face): [string, Part][] => [
      [`on a shaft from ${face}`, shaft(face)],
      [`on a shaft from ${face}, left-handed`, shaft(face, { left: true })],
      // Where COAL's build begins, SolidWorks does: nothing else says which side that is.
      [`on a shaft from ${face}, begun on its other side`, begunBeside(shaft(face))],
    ]),
    ...Object.entries(PARTS),
  ];

  it.each(all)('is the groove, where its winding begins: %s', (_name, part) => {
    const { list, threads, cuts } = told(part);
    list.forEach((_, i) => {
      const { cut } = oneOf(part, i);
      const fact = threads[i]!;
      if (!fact.cut || !fact.at) throw new Error('it is not cut');
      const { begins, long } = fact.at;
      const [on, way, side] = [fact.at.on, fact.at.way, fact.at.side] as Place3[] as [Place3, Place3, Place3]; // prettier-ignore
      const { pitch, starts, left } = cuts[i]!;
      const groove = fact.at.fromFloor ? otherWayRound(cuts[i]!.groove) : cuts[i]!.groove;
      const { first, second, out } = PLANE_AXES[cut.plane];
      /** A place of its plane as the groove has it: how far along from where the winding begins, and how far from its line. */
      const seen = ([a, b]: readonly [number, number]) => {
        const at = { [first]: a, [second]: b, [out]: cut.level };
        const p = plus([at.X!, at.Y!, at.Z!], times(on, -1));
        expect(dot(p, cross(way, side)), 'beside its line').toBeCloseTo(0, 5);
        return [dot(p, way) - begins, dot(p, side)] as const;
      };
      const placesOf = (all: Sketch['pieces']) =>
        all.flatMap((p) => ('line' in p ? p.line : 'arc' in p ? p.arc : []));
      // Its walls go straight on by 0.05 from the surface: outwards on a shaft, inwards in a hole.
      const own = placesOf(groove.pieces);
      const wide = groove.surface + 0.05 * Math.sign(groove.surface - groove.bottom);
      const [a, b] = [own[0]!, own.at(-1)!];
      const should = [[a[0], wide], a, ...own, b, [b[0], wide], [b[0], wide], [a[0], wide]];
      const drawn = placesOf(cut.profile.pieces).map(seen);
      expect(drawn).toHaveLength(should.length);
      const off = drawn.map((p, n) => Math.hypot(p[0] - should[n]![0]!, p[1] - should[n]![1]!));
      expect(Math.max(...off)).toBeLessThan(HAIR);

      // And how it goes on from there: along its line, on a circle through the middle of the groove.
      expect([cut.left, cut.starts, cut.way[1]]).toEqual([left, starts, axisOf(way)]);
      expect(cut.way[0]).toBe(dot(way, [1, 1, 1]) > 0 ? '+' : '-');
      expect(cut.lead).toBeCloseTo(pitch * starts, 5);
      const [from, to] = placesOf(cut.line.pieces).map(seen);
      const onPlane = (along: number, across: number) =>
        seen(first === axisOf(way) ? [along, across] : [across, along]);
      const helix = onPlane(cut.from, cut.about + cut.diameter / 2);
      const mid = (groove.surface + groove.bottom) / 2;
      const measured = [cut.long, ...from!, ...to!, ...helix];
      [long, 0, 0, long, 0, 0, mid].forEach((v, n) => expect(measured[n]).toBeCloseTo(v, 4));
      cut.ends.forEach((end, n) => {
        const far = [fact.at!.from, fact.at!.to][n]!;
        expect(onPlane(end.at, cut.about)[0]).toBeCloseTo(far - begins, 4);
        if (end.how !== 'flush') return;
        // What is put back there is a ring, as wide as the shank and further than the groove gets, but no further than the
        // plain stretch that COAL asks for (`room` in the build's thread-places.mjs).
        const furthest = n === 0 ? groove.mouth - begins : begins + long + groove.mouth;
        expect(end.far).toBeGreaterThan(n === 0 ? furthest + far : furthest - far);
        const room = groove.beyond[1] - groove.beyond[0] + 2 * groove.runsOn;
        expect(end.far).toBeLessThan(room + HAIR);
        // It begins in solid material: within the groove's bottom, and outside any bore that COAL cuts a thread over, which
        // comes no nearer to that than 0.05.
        const [outer, inner] = end.circle.pieces as { circle: Place; diameter: number }[];
        const middle = (cut.circle.pieces[0] as { circle: Place }).circle;
        expect([outer, inner]).toMatchObject([{ circle: middle, diameter: fact.at!.necks[n] }, { circle: middle }]); // prettier-ignore
        const within = groove.bottom - inner!.diameter / 2;
        expect(Math.abs(within - 0.025)).toBeLessThan(0.02);
        expect(end.circle.pieces).toHaveLength(2);
      });
    });
  });
});

describe('a turned body with a thread', () => {
  /** The same outlines on the other side of the axis they are turned round. */
  const otherSide = (steps: readonly DesignStep[]): DesignStep[] =>
    steps.map((s) => {
      if (s.do !== 'spin' && s.do !== 'groove') return s;
      const out = s.axis === PLANE_AXES[s.plane].first ? 1 : 0;
      const flipped = (p: (number | string)[]) => p.map((v, i) => (i !== out || v === 0 ? v : typeof v === 'number' ? -v : v.replace(/^=/, '=-'))); // prettier-ignore
      return { ...s, points: s.points.map((p) => (Array.isArray(p) ? flipped(p) : 'through' in p ? { through: flipped(p.through) } : { ...p, at: flipped(p.at) })) }; // prettier-ignore
    });
  const isTurned = (steps: readonly DesignStep[]) => steps.some((s) => s.do === 'spin' || s.do === 'groove'); // prettier-ignore
  const listOf = (part: Part) => told(part).list;
  const stud = (thread: string): Part => ({
    sizes: [size('Shaft', 6), size('Thread', 6), size('Fine', 1), size('Length', 20), size('Head', 10), size('High', 4)], // prettier-ignore
    steps: [
      { do: 'spin', name: 'Body', plane: 'XY', axis: 'X', points: [[0, 0], [0, '=Shaft/2'], ['=Length', '=Shaft/2'], ['=Length', '=Head/2'], ['=Length + High', '=Head/2'], ['=Length + High', 0]] }, // prettier-ignore
      { do: 'thread', name: 'Stud thread', face: '-X', diameter: thread, pitch: '=Fine', length: '=Length' }, // prettier-ignore
    ] as DesignStep[],
    where: [(v, clear) => ({ on: [0, 0, 0], way: [1, 0, 0], to: v('Length') - clear, ends: ['free', 'shut'] })], // prettier-ignore
  });

  // Below its axis every width was less than nothing. Of a stud whose shaft and thread have a size each nothing was told, and of
  // a bone screw eight sizes that it follows.
  it('is the same on whichever side of its axis it is drawn', () => {
    const parts = [...Object.entries(PARTS), ['a stud with a size for its shaft and one for its thread', stud('=Thread')] as const].filter(([, { steps }]) => isTurned(steps)); // prettier-ignore
    expect(parts.length).toBeGreaterThan(3);
    for (const [name, part] of parts) {
      expect(listOf({ ...part, steps: otherSide(part.steps) }), name).toEqual(listOf(part));
    }
    expect(oneOf(stud('=Thread')).loose).toEqual(['Shaft', 'Thread']);
    expect(oneOf(stud('=Shaft')).loose).toBeUndefined();
  });

  it('is so for COAL’s own samples too', () => {
    const own = SAMPLE_DESIGNS.filter((s) => s.facts.threads?.length && isTurned(s.recipe.steps));
    expect(own.length).toBeGreaterThan(0);
    for (const { key, recipe, facts } of own) {
      const listed = (steps: DesignStep[]) => {
        const solid = solve({ sizes: recipe.sizes, steps }).steps;
        return threadsForSolidWorks({ sizes: recipe.sizes, steps, solid }, facts);
      };
      expect(listed(otherSide(recipe.steps)), key).toEqual(listed(recipe.steps));
    }
  });
});

describe('two threads round one line in SolidWorks', () => {
  it('are made as COAL cut them, the wide one first: what is put back behind that would fill the other', () => {
    const sizes = [...BONE, size('Shank', 3.6), size('Fine', 0.5), size('Fine length', 23)];
    const steps = [
      rod(0, '=Length - Thread length', '=Shank'),
      rod('=Length - Thread length', '=Length', '=Outside', 'Tip'),
      { do: 'thread', name: 'Shank thread', face: '-X', diameter: '=Shank', pitch: '=Fine', length: '=Fine length' } as DesignStep, // prettier-ignore
      bone('+X'),
    ];
    const solved = solve({ sizes, steps });
    const [shank, wide] = solved.threads as [Cut, Cut];
    const threads = [
      found(wide, wide, { on: [40, 0, 0], way: [-1, 0, 0], to: 16, ends: ['free', 'flush'], necks: [null, 3.6] }), // prettier-ignore
      found(shank, shank, { on: [0, 0, 0], way: [1, 0, 0], to: 23, ends: ['free', 'shut'] }),
    ];
    const list = threadsForSolidWorks({ sizes, steps, solid: solved.steps }, { threads }) as [OneCut, OneCut]; // prettier-ignore
    expect(list.map((t) => t.name)).toEqual(['Bone thread', 'Shank thread']);
    // From the step at 24 on, back over the shank: further than where the other one ends.
    const [, step] = list[0].cut.ends;
    if (step.how !== 'flush') throw new Error('it is not cut off there');
    expect(step.at).toBe(24);
    expect(step.at - step.far).toBeLessThan(list[1].cut.ends[1].at);
  });
});

describe('the steep side of a thread in SolidWorks', () => {
  const goesIn = (more: Partial<Where> = {}): Where => ({ on: [9, -5, 8], way: down, to: 6, ends: ['free', 'shut'], ...more }); // prettier-ignore

  it('looks the way it is told, from whichever end its hole is told', () => {
    const inHole = (told: object, where: Where) =>
      oneOf({ sizes: SAWTOOTH, steps: [plate, sawtooth(told)], where: [() => where] });
    const mouth = inHole({ to: '=Thick - Hole deep' }, goesIn());
    const floor = inHole({ from: '=Thick - Hole deep', to: '=Thick' }, goesIn({ fromFloor: true }));
    // How much each wall of the groove rises towards the hole, first the upper one. That is the underside of a ridge. The
    // lower one is the upper side of the next ridge, and leans back.
    const rises = [1, -3].map((i) => {
      const [[x, z], [y, w]] = (floor.cut.profile.pieces.at(i) as { line: [Place, Place] }).line;
      return (Math.atan((z - w) / (y - x)) * 180) / Math.PI;
    });
    expect(rises).toEqual([expect.closeTo(35, 4), expect.closeTo(3, 4)]);
    expect(floor).toEqual(mouth);
  });
});

describe('a thread in SolidWorks', () => {
  /** Holds what each number and each sketch comes to with these sizes to what is worked out for them anew. */
  function compare(was: ReturnType<typeof told>, part: Part) {
    const { sizes } = part;
    const comes = (links: ThreadForSolidWorks['links'], key: string, was: number, is: number) => {
      const link = links[key];
      // What nothing drives must be the same for every size.
      const value = link ? valueOf(link.equation, sizes) : Math.abs(was);
      expect(value, key).toBeCloseTo(Math.abs(is), key === 'turn' ? 2 : 4);
    };
    was.list.forEach((one, i) => {
      if (one.do !== 'thread' || !one.cut) throw new Error('it is not cut');
      const [cut, is] = [one.cut, oneOf(part, i).cut];
      for (const key of ['lead', 'long', 'from', 'level', 'starts'] as const) comes(one.links, key, cut[key], is[key]); // prettier-ignore
      comes(one.links, 'turn', 0, (360 * is.long) / is.lead);
      const sketches = [[cut.profile, is.profile], [cut.circle, is.circle], [cut.line, is.line]]; // prettier-ignore
      cut.ends.forEach((end, n) => {
        const other = is.ends[n]!;
        if (end.how !== 'flush' || other.how !== 'flush') return;
        comes(end.links, 'at', end.at, other.at);
        comes(end.links, 'far', end.far, other.far);
        sketches.push([end.circle, other.circle]);
      });
      for (const [before, after] of sketches as [Sketch, Sketch][]) {
        expect(before.ties.length).toBeGreaterThan(0);
        const places = settle(before, (t) => ('equation' in t && t.equation ? valueOf(t.equation, sizes) : t.value)); // prettier-ignore
        expect(furthest(places, after)).toBeLessThan(10 * HAIR);
      }
    });
  }

  it.each(Object.entries(PARTS))(
    'goes along with every size, held by exactly enough: %s',
    (_name, part) => {
      const was = told(part);
      compare(was, part);
      const { loose = [], tight = [], radii = [] } = part;
      const named = was.list.flatMap((t) => t.loose ?? []);
      expect(named.sort()).toEqual([...loose, ...tight, ...radii].sort());
      // The add-in is held to an equation for every number of a thread: one without stays what it is today.
      if (loose.length === 0) {
        const ties = (was.list as OneCut[]).flatMap(({ cut }) => [cut.profile, cut.circle, cut.line].flatMap((s) => s.ties)); // prettier-ignore
        expect(ties.filter((t) => 'value' in t && !t.equation)).toEqual([]);
      }
      part.sizes.forEach((s, i) => {
        if (loose.includes(s.name)) return;
        const by = part.by ?? (tight.includes(s.name) ? 0.01 : 0.1);
        const value = s.unit === 'count' ? s.value! + 1 : s.value! * (i % 2 ? 1 - by : 1 + by);
        compare(was, { ...part, sizes: part.sizes.map((o) => (o === s ? { ...s, value } : o)) });
      });
    },
  );
});

describe('what holds the groove of a bone screw', () => {
  /** As the assistant tells one: from its tip at the middle of the part up to its head, with a bevel at the tip. */
  const screw = (t: BoneThread): Part => ({
    sizes: [size('Outside', t.diameter), size('Core', t.core), size('Pitch', t.pitch), size('Crest', t.crest), size('Slanted side', t.front, 'deg'), size('Steep side', t.back, 'deg'), size('Bevel', 0.7 * t.pitch), size('Length', 30), size('Head', 2 * t.diameter), ...(t.frontRound ? [size('Root radius', t.frontRound), size('Steep radius', t.backRound!)] : [])], // prettier-ignore
    steps: [
      rod(0, '=Length'),
      rod('=Length', '=Length + Head', '=Head', 'Head'),
      { do: 'bevel', name: 'Tip', edges: [{ pick: 'face', face: '-X', which: 'outside' }], size: '=Bevel' }, // prettier-ignore
      bone('-X', { length: '=Length', form: { ...form('+X'), ...(!t.frontRound && { slantedRound: undefined, steepRound: undefined }) } }), // prettier-ignore
    ],
    where: [(v, clear) => ({ on: [0, 0, 0], way: [1, 0, 0], from: v('Bevel') - (v('Outside') - v('Core')) / 2, to: v('Length') - clear, ends: ['free', 'shut'] })], // prettier-ignore
  });

  // Below nothing a corner is on the other side of what it is measured from, and nobody knows what SolidWorks makes of that.
  it.each(BONE_THREADS.map((t) => [t.name, screw(t)] as const))(
    'has no measure that a size would take below nothing: %s',
    (_name, part) => {
      const { cut } = oneOf(part);
      const equations = [cut.profile, cut.circle, cut.line].flatMap(({ ties }) => ties.flatMap((t) => ('equation' in t && t.equation ? [t.equation] : []))); // prettier-ignore
      for (const { name } of part.sizes) {
        for (const share of [0.95, 1.05]) {
          const sizes = part.sizes.map((s) => (s.name === name ? { ...s, value: s.value! * share } : s)); // prettier-ignore
          const below = equations.filter((e) => valueOf(e, sizes) < 0);
          expect(below, `${name} x ${share}`).toEqual([]);
        }
      }
    },
  );

  /** Where its corners are with these sizes, and the straight sides that run the other way then: the groove crosses itself. */
  function goesTo({ profile }: ThreadCut, sizes: readonly DesignSize[]) {
    const { pieces, points } = profile;
    const lines = pieces.flatMap((p) => ('line' in p ? [p.line.map((at) => points.findIndex((q) => q.is === 'end' && Math.hypot(q.at[0] - at[0], q.at[1] - at[1]) < HAIR)) as [number, number]] : [])); // prettier-ignore
    const ways = (at: readonly Place[]) => lines.map(([a, b]) => [at[b]![0] - at[a]![0], at[b]![1] - at[a]![1]] as const); // prettier-ignore
    const was = ways(points.map((p) => p.at));
    const places = settle(profile, (tie) => ('equation' in tie && tie.equation ? valueOf(tie.equation, sizes) : tie.value)); // prettier-ignore
    return { places, turned: ways(places).filter(([x, y], i) => x * was[i]![0] + y * was[i]![1] <= 0) }; // prettier-ignore
  }
  /**
   * Those whose radii are a hair too large in the standard itself: COAL makes them fit, and then the two roundings meet. With more
   * room there would be a flat between them, which that sketch doesn't have.
   */
  const FITTED: Record<string, string[]> = {
    // Its groove is hardly deeper than its root radius: narrower it can't have that any more.
    'HA 1.5': ['Outside', 'Root radius', 'Steep radius'],
    'HA 2.0': ['Root radius', 'Steep radius'],
  };

  // The two roundings of some nearly fill the bottom of their groove. A little wider, or with a little less of a pitch, they
  // would have it run back into itself.
  it('never lets it cross itself, for a tenth more or less of any size', () => {
    for (const t of BONE_THREADS) {
      const part = screw(t);
      const { cut, loose = [] } = oneOf(part);
      for (const { name } of part.sizes) {
        for (const share of [0.9, 1.1]) {
          const sizes = part.sizes.map((s) => (s.name === name ? { ...s, value: s.value! * share } : s)); // prettier-ignore
          const { turned } = goesTo(cut, sizes);
          expect(turned.length > 0 && !loose.includes(name), `${t.name}: ${name} x ${share}`).toBe(false); // prettier-ignore
        }
      }
      expect(loose.sort(), t.name).toEqual(FITTED[t.name] ?? []);
    }
  });

  // One root radius may be told for both sides. With a third more of its width the two roundings of such a one once ran over each
  // other, and nobody was told.
  it('never lets it cross itself where one radius is told for both sides, however much is changed', () => {
    const { sizes, steps, where } = screw({ ...BONE_THREADS[0]!, diameter: 5.5, core: 4, pitch: 2, crest: 0.2, front: 30, back: 8, frontRound: 0.4, backRound: 0.4 }); // prettier-ignore
    const one: Part = {
      sizes: sizes.filter((s) => s.name !== 'Steep radius'),
      steps: steps.map((s) => (s.do === 'thread' ? { ...s, form: { ...s.form!, steepRound: undefined } } : s)), // prettier-ignore
      where,
    };
    const { cut, loose } = oneOf(one);
    expect(loose).toBeUndefined();
    for (const [name, to] of [
      ['Outside', 7.5],
      ['Outside', 7.7],
      ['Core', 1.9],
      ['Pitch', 1.3],
      ['Root radius', 0.62],
      ['Slanted side', 45],
    ] as const) {
      // prettier-ignore
      const changed = one.sizes.map((s) => (s.name === name ? { ...s, value: to } : s));
      const { places, turned } = goesTo(cut, changed);
      expect(turned, `${name} ${to}`).toEqual([]);
      const pieces = drawnAgain(cut.profile, places);
      const should = oneOf({ ...one, sizes: changed }).cut.profile.pieces;
      expect(Math.max(offFrom(pieces, should), offFrom(should, pieces)), `${name} ${to}`).toBeLessThan(0.02); // prettier-ignore
    }
  });

  // Changing its sizes in Equations is how one screw becomes the next of its family. A 2.0 made a 4.0 once kept root radii of
  // 1.30 and 0.33 where 0.8 and 0.2 were told, and a 3.5 made a 6.5 got 0.43 for 0.8.
  it.each(BONE_THREADS.map((t) => [t.name, t] as const))(
    'is that of every other screw of its kind, with the sizes of that one: %s',
    (_name, t) => {
      // prettier-ignore
      const { cut, loose } = oneOf(screw(t));
      // They are told, and can't be held to it.
      expect(loose?.sort()).toEqual(FITTED[t.name]);
      if (loose) return;
      const isOneKind = (o: BoneThread) => !o.frontRound === !t.frontRound && (o.front === o.back) === (t.front === t.back); // prettier-ignore
      for (const o of BONE_THREADS.filter(isOneKind)) {
        const other = screw(o);
        const { places, turned } = goesTo(cut, other.sizes);
        expect(turned, `${o.name} crosses itself`).toEqual([]);
        const pieces = drawnAgain(cut.profile, places);
        const should = oneOf(other).cut.profile.pieces;
        expect(Math.max(offFrom(pieces, should), offFrom(should, pieces)), o.name).toBeLessThan(
          0.02,
        );
      }
    },
  );
});

/** A sketch with its corners and its middles somewhere else: its lines and arcs there. */
function drawnAgain({ pieces, points }: Sketch, at: readonly Place[]): Sketch['pieces'] {
  const isAt = (p: Place, q: Place) => Math.hypot(p[0] - q[0], p[1] - q[1]) < HAIR;
  const moved = (p: Place) => at[points.findIndex((q) => q.is === 'end' && isAt(q.at, p))]!;
  return pieces.map((p, i) => {
    if ('line' in p) return { line: [moved(p.line[0]), moved(p.line[1])] };
    if (!('arc' in p)) return p;
    const [from, to] = [moved(p.arc[0]), moved(p.arc[2])];
    const middle = at[points.findIndex((q) => q.is === 'middle' && q.of === i)]!;
    // None of them goes half way round.
    const way = [(from[0] + to[0]) / 2 - middle[0], (from[1] + to[1]) / 2 - middle[1]] as const;
    const share = Math.hypot(from[0] - middle[0], from[1] - middle[1]) / Math.hypot(...way);
    return { arc: [from, [middle[0] + way[0] * share, middle[1] + way[1] * share], to] };
  });
}
/** How far the place of one outline that is furthest from another one is from that. */
function offFrom(one: Sketch['pieces'], other: Sketch['pieces']): number {
  const [places, all] = [walk(one, 40), walk(other, 40)];
  const off = (p: Place) =>
    Math.min(...all.map((a, i) => {
        const b = all[(i + 1) % all.length]!;
        const [x, y] = [b[0] - a[0], b[1] - a[1]];
        const along = ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / (x * x + y * y || 1);
        const t = Math.max(0, Math.min(1, along));
        return Math.hypot(p[0] - a[0] - t * x, p[1] - a[1] - t * y);
      })); // prettier-ignore
  return Math.max(...places.map(off));
}

describe('what is put back of a neck behind a thread', () => {
  const hollow = PARTS['cut off flush at a short shank that ends the part, with a bore through all of it']!; // prettier-ignore
  /** The ring with some of the sizes changed: how wide it is outside and inside, and how far it goes. */
  const ringOf = (part: Part, changed: Record<string, number>) => {
    const end = oneOf(part).cut.ends.find((e) => e.how === 'flush');
    if (end?.how !== 'flush') throw new Error('it is not cut off');
    const sizes = part.sizes.map((s) => ({ ...s, value: changed[s.name] ?? s.value }));
    const wide = end.circle.ties.flatMap((t) => (t.tie === 'diameter' ? [valueOf(t.equation!, sizes)] : [])); // prettier-ignore
    return { outer: wide[0]!, inner: wide[1]!, far: valueOf(end.links.far!.equation, sizes) };
  };

  // As a full round piece it shut the bore of a spindle over 1.3 mm, and nobody was told. A wider one was refused each time.
  it('is a ring round the bore, whatever is changed', () => {
    for (const s of hollow.sizes) {
      for (const share of [0.8, 1, 1.25]) {
        const { outer, inner } = ringOf(hollow, { [s.name]: s.value! * share });
        expect(inner, `${s.name} x ${share}`).toBeGreaterThan(1.8);
        expect(outer).toBeGreaterThan(inner);
      }
    }
    expect(ringOf(hollow, { Core: 2.5, Shank: 3.1 })).toMatchObject({ outer: 3.1, inner: 2.45 });
  });

  it('is nothing at all where a size makes the shank thinner than the core', () => {
    const { outer, inner } = ringOf(hollow, { Shank: 2.8 });
    expect([outer, inner]).toEqual([2.8, expect.closeTo(2.75, 6)]);
  });

  // A pin of 40 mm made 17.5 long was 17.91 long in SolidWorks.
  it('goes no further than the shank does, however short that gets', () => {
    for (const plain of [30, 2, 1.8, 1.5, 0.4]) {
      expect(ringOf(hollow, { Plain: plain }).far).toBeCloseTo(Math.min(plain, 1.825), 6);
    }
  });

  it('goes on into what is wider behind the shank, and stops where the part gets thinner', () => {
    const behind = (diameter: string): Part => ({
      ...hollow,
      sizes: [...hollow.sizes, size('Head', 8), size('Pin', 3.1), size('More', 5)],
      steps: [...hollow.steps.slice(0, 2), rod('=Thread length + Plain', '=Thread length + Plain + More', diameter, 'Behind'), hollow.steps[3]!], // prettier-ignore
    });
    expect(ringOf(behind('=Head'), { Plain: 0.5 }).far).toBeCloseTo(1.825, 6);
    expect(ringOf(behind('=Pin'), { Plain: 0.5 }).far).toBeCloseTo(0.5, 6);
  });

  // Only what a step adds was looked at: round a pin that was turned down from a bar a collar stood for 0.7 mm beyond its shank.
  it('goes no further than later steps leave the shank as wide', () => {
    const end = '=Thread length + Plain';
    const [thread, whole] = [rod(0, '=Thread length', '=Outside', 'Threaded part'), rod('=Thread length', '=Whole', '=Shank', 'Rest')]; // prettier-ignore
    const turned = (points: unknown[]) => ({ do: 'groove', name: 'Turned down', plane: 'XY', axis: 'X', points }) as DesignStep; // prettier-ignore
    const cut = (plane: string, outline: object, from: string | number, to: string | number) => ({ do: 'cut', name: 'Cut', plane, outline, from, to }) as DesignStep; // prettier-ignore
    const behind = [[end, '=Pin/2'], ['=Whole', '=Pin/2'], ['=Whole', '=Bar/2']]; // prettier-ignore
    const flat = cut('YZ', { shape: 'rectangle', at: [0, '=Pin/2 + Bar/2'], length: '=Bar', width: '=Bar' }, end, '=Whole'); // prettier-ignore
    const ways: Record<string, [DesignStep[], sooner?: number]> = {
      'from a bar': [[rod(0, '=Whole', '=Bar', 'Bar'), turned([[0, '=Outside/2'], ['=Thread length', '=Outside/2'], ['=Thread length', '=Shank/2'], [end, '=Shank/2'], ...behind, [0, '=Bar/2']])]], // prettier-ignore
      'its thinner end': [[thread, whole, turned([...behind, [end, '=Bar/2']])]],
      'cut off': [[thread, whole, cut('YZ', { shape: 'circle', diameter: '=Bar' }, end, '=Whole')]],
      'a hole across': [[thread, whole, cut('XY', { shape: 'circle', at: [`${end} + Pin/2`, 0], diameter: '=Pin' }, 50, -50)]], // prettier-ignore
      'two flats': [[thread, whole, flat, { do: 'mirror', name: 'Other flat', of: ['Cut'], plane: 'XY' }]], // prettier-ignore
      'a wider bore': [[thread, whole, cut('YZ', { shape: 'circle', diameter: '=Wider' }, end, '=Whole')]], // prettier-ignore
      'a bevel': [[thread, rod('=Thread length', end, '=Shank', 'Shank'), { do: 'bevel', name: 'End', edges: [{ pick: 'face', face: '+X', which: 'outside' }], size: '=Bevel' }], 0.6], // prettier-ignore
      // None of these takes anything of it: a bore that is narrower than its core, and a flat that was there before the collar.
      'a narrow bore': [[thread, whole, cut('YZ', { shape: 'circle', diameter: '=Bore' }, end, '=Whole')], -30], // prettier-ignore
      'a collar over it': [[thread, whole, flat, rod(end, '=Whole', '=Bar', 'Collar')], -30],
    };
    for (const [name, [body, sooner = 0]] of Object.entries(ways)) {
      const part: Part = {
        ...hollow,
        sizes: [...hollow.sizes.map((s) => (s.name === 'Plain' ? { ...s, value: 4 } : s)), size('Whole', 30), size('Bar', 8), size('Pin', 2), size('Wider', 3.2), size('Bevel', 0.6)], // prettier-ignore
        steps: [...body, bone('-X')],
      };
      for (const plain of [30, 2.5, 1.9, 1.5, 0.8]) {
        expect(ringOf(part, { Plain: plain, Whole: 60 }).far, `${name}, ${plain}`).toBeCloseTo(Math.min(plain - sooner, 1.825), 6); // prettier-ignore
      }
      expect(oneOf(part).loose, name).toBeUndefined();
    }
    // A neck that none of its steps tells of: nobody knows where it ends, so what it may go by is named.
    const unknown = { ...hollow, steps: [hollow.steps[0]!, bone('-X')] };
    expect(oneOf(unknown).loose).toEqual(expect.arrayContaining(['Outside', 'Thread length']));
  });

  it('goes by the first of two lengths where no equation holds the smaller, and the sizes that would change that are told', () => {
    const long = (name: string) => `${name} of the pin as it is on the first drawing`.slice(0, 40).trim(); // prettier-ignore
    const names = ['Thread length', 'Plain', 'Pitch', 'Crest'];
    const steps = names.reduce((all, name) => all.replace(new RegExp(`(?<=["=] ?|[-+*/] )${name}(?=["\\s])`, 'g'), long(name)), JSON.stringify(hollow.steps)); // prettier-ignore
    const part: Part = {
      ...hollow,
      sizes: hollow.sizes.map((s) => ({ ...s, name: names.includes(s.name) ? long(s.name) : s.name })), // prettier-ignore
      steps: JSON.parse(steps) as DesignStep[],
      where: [(v) => ({ on: [0, 0, 0], way: [1, 0, 0], to: v(long('Thread length')), ends: ['free', 'flush'], necks: [null, 3.6] })], // prettier-ignore
    };
    const { cut, loose } = oneOf(part);
    const [, end] = cut.ends;
    if (end.how !== 'flush') throw new Error('it is not cut off');
    expect(end.links.far!.equation).not.toContain('sqr');
    expect(end.far).toBeCloseTo(1.825, 6);
    // A tenth less of the plain end, or a tenth more of the pitch, is too much.
    expect(loose).toEqual(expect.arrayContaining([long('Plain'), long('Pitch')]));
  });
});

describe('the round shafts of a part', () => {
  it('are where their steps put them, mirrored and in a row', () => {
    const sizes = [size('Wide', 9), size('Long', 3), size('Begin', 4), size('Apart', 10)];
    const collar = rod('=Begin', '=Begin + Long', '=Wide', 'Collar');
    const row = (axis: string): DesignStep => ({ do: 'repeat_row', name: 'Row', of: 'Collar', axis, spacing: '=-Apart', count: 3 }) as DesignStep; // prettier-ignore
    const steps = [collar, row('X'), { do: 'mirror', name: 'Other', of: ['Collar'], plane: 'YZ' } as DesignStep, { do: 'mirror', name: 'Beside', of: ['Collar'], plane: 'XY' } as DesignStep]; // prettier-ignore
    const now = (of: Sum) => valueOf(written(of), sizes);
    const { shaftsOf } = placesIn(steps, now);
    const seen = (name: string) => shaftsOf(name, 'X').map(({ wide, ends }) => [now(wide), ...ends.map(now)]); // prettier-ignore
    expect(seen('Collar')).toEqual([[9, 4, 7]]);
    expect(seen('Row')).toEqual([[9, 4, 7], [9, -6, -3], [9, -16, -13]]); // prettier-ignore
    expect(seen('Other')).toEqual([[9, -4, -7]]);
    expect(seen('Beside')).toEqual([[9, 4, 7]]);
    expect(shaftsOf('Collar', 'Y')).toEqual([]);
    // One beside the other they are no shafts of the first one's line, and as far along.
    expect(placesIn([collar, row('Y')], now).shaftsOf('Row', 'X').map(({ ends }) => ends.map(now))).toEqual([[4, 7]]); // prettier-ignore
  });
});

/** Where an arc through three places, told along a screw and out from its middle, is so far out: on the side of its tip. */
function onArc(arc: [[number, number], [number, number], [number, number]], out: number): number {
  const { middle, radius } = circleOf(arc);
  return middle[0] - Math.sqrt(radius ** 2 - (out - middle[1]) ** 2);
}

describe('where a thread comes from', () => {
  const linksOf = (part: Part) => {
    const { links, loose } = oneOf(part);
    const equations = Object.entries(links).map(([key, l]) => [key, l.equation]);
    return { ...Object.fromEntries(equations), loose };
  };
  const tip = { on: [0, 0, 0] as Place3, way: [1, 0, 0] as Place3 };
  /** A screw that is threaded from its tip up to its head, and more steps. */
  const screw = (sizes: DesignSize[], steps: DesignStep[], more: Partial<Where> = {}): Part => ({
    sizes: [...BONE, size('Head', 8), size('Shank', 25), size('Neck', 15), ...sizes],
    steps,
    where: [(v, clear) => ({ ...tip, to: v('Length') - clear, ends: ['free', 'shut'], ...more })],
  });

  it('is said as short as it can be', () => {
    expect(linksOf(PARTS['in a hole from below, less deep than that']!)).toEqual({
      lead: '"Fine"',
      long: '"Deep" + 0.05 * "Fine"',
      turn: '360 * ( "Deep" + 0.05 * "Fine" ) / "Fine"',
      from: '0.401175135 * "Fine"',
      level: '"Up"',
      loose: undefined,
    });
  });

  it('is what stands on its own line, before anything else that is as far along today', () => {
    const bar = { ...rod('=Shank + Neck', '=Length + Head', '=Head', 'Bar'), outline: { shape: 'circle', at: ['=Head', '=Head'], diameter: '=Head' } } as DesignStep; // prettier-ignore
    const part = screw([], [rod(0, '=Length'), rod('=Length', '=Length + Neck', '=Head', 'Head'), bar, bone('-X', { length: '=Length' })]); // prettier-ignore
    expect(linksOf(part)).toMatchObject({ long: '"Length" - 0.05 * "Pitch"', loose: undefined });
  });

  it('is the place its step tells, where several shafts are alike', () => {
    // Each stands at a size of its own, and goes along with that one and no other.
    const at = [['=-Left', 0], ['=Right', '=Back'], [0, '=-Back']]; // prettier-ignore
    const posts = at.map((p, i) => ({ ...rod(0, '=Length'), name: `Post ${i}`, outline: { shape: 'circle', at: p, diameter: '=Outside' } }) as DesignStep); // prettier-ignore
    const steps = [...posts, bone('-X', { at })];
    const sizes = [...BONE, size('Left', 15), size('Right', 12), size('Back', 9)];
    const solved = solve({ sizes, steps });
    const cut = solved.threads[0] as Cut;
    const threads = [[-15, 0], [12, 9], [0, -9]].map(([y, z], i) => ({ ...found(cut, cut, { ...tip, on: [0, y!, z!], to: 16, ends: ['free', 'shut'] }), name: `Bone thread ${i + 1}` })); // prettier-ignore
    const list = threadsForSolidWorks({ sizes, steps, solid: solved.steps }, { threads });
    const by = list.map((t) => (t as OneCut).cut.circle.ties.flatMap((tie) => ('value' in tie && tie.tie === 'distance' ? [tie.equation] : []))); // prettier-ignore
    expect(by).toEqual([['"Left"'], ['"Right"', '"Back"'], ['"Back"']]);
    expect(list.map((t) => t.loose)).toEqual([undefined, undefined, undefined]);
  });

  it('stays where it is when two of the sizes give it today, and both are told', () => {
    // The head begins at `Shank + Neck`, and that is 40 today, as the length of the shaft is. The whole
    // screw stands at `Neck` too, and there the thread goes along with it.
    const off = (step: DesignStep) => ({ ...step, outline: { shape: 'circle', at: ['=Neck', 0], diameter: step.name === 'Head' ? '=Head' : '=Outside' } }) as DesignStep; // prettier-ignore
    const steps = [off(rod(0, '=Length')), off(rod('=Shank + Neck', '=Shank + Neck + Head', '=Head', 'Head')), bone('-X', { length: '=Length' })]; // prettier-ignore
    const part = screw([], steps, { on: [0, 15, 0] });
    const { long, loose } = linksOf(part);
    // It stops as far before the head as its pitch says, wherever that is.
    expect(long).toBe('40 - 0.05 * "Pitch"');
    expect(loose).toEqual(['Length', 'Shank', 'Neck']);
    const across = oneOf(part).cut.circle.ties.find((t) => 'value' in t && t.value === 15);
    expect(across).toMatchObject({ name: 'Neck' });
  });

  it('is where the shaft ends, or a wall, before the length it was given: then that size is told', () => {
    const [shank, head] = [rod(0, '=Length'), rod('=Length', '=Length + Neck', '=Head', 'Head')];
    const steps = [shank, bone('-X', { length: '=Long' })];
    const open = linksOf(screw([size('Long', 40)], steps, { to: 40, ends: ['free', 'free'] }));
    expect(open).toMatchObject({ long: '"Length" + 1.1 * "Pitch" - "Crest"', loose: ['Long'] });
    const shut = linksOf(screw([size('Long', 40)], [...steps, head]));
    expect(shut).toMatchObject({ long: '"Length" - 0.05 * "Pitch"', loose: ['Long'] });
  });

  it('has no number so small that a formula can’t hold it', () => {
    expect(written(sum([['Length', 1]], [['Length', -1 + 4e-7]], plain(2)))).toBe('2');
  });

  it('is a corner of a turned outline that is rounded, but no other arc: that is told', () => {
    const pin = (nose: unknown[]) => ({ do: 'spin', name: 'Pin', plane: 'XY', axis: 'X', points: [[0, 0], ...nose, ['=Length', '=Outside/2'], ['=Length', 0]] }) as DesignStep; // prettier-ignore
    const round = pin([{ at: [0, '=Outside/2'], round: '=Nose' }]);
    const from = 1.5 - Math.sqrt(1.5 ** 2 - 0.75 ** 2);
    const ball = linksOf(screw([size('Nose', 1.5)], [round, bone('-X')], { from, to: 16 }));
    expect(ball).toMatchObject({ from: expect.stringContaining('"Nose"'), loose: undefined });
    // A flatter dome, from its tip through a place beside it: there it keeps its distance from the end.
    const flat = pin([{ through: ['=Bulge', '=Beside'] }, ['=Dome', '=Outside/2']]);
    const sizes = [size('Dome', 0.9), size('Bulge', 0.2), size('Beside', 1.1)];
    const dome = linksOf(screw(sizes, [flat, bone('-X')], { from: onArc([[0, 0], [0.2, 1.1], [0.9, 2.25]], 1.5), to: 16 })); // prettier-ignore
    // With a tenth more or less of anything it still begins out in the air, and only how it is turned is another.
    expect(dome).toMatchObject({ from: '0.55 * "Pitch" - 0.374219 - 0.5 * "Crest"', loose: undefined }); // prettier-ignore
  });
});

describe('the sizes that a thread in SolidWorks doesn’t follow', () => {
  const looseOf = (part: Part) => oneOf(part).loose?.sort();

  it('are none that bend its tip, as long as the groove still begins in the air', () => {
    // A half ball that is told by the width of its screw. With a tenth more or less of its core, or of its width, the groove's
    // foot still begins outside it.
    const nose = { do: 'spin', name: 'Screw', plane: 'XY', axis: 'X', points: [[0, 0], { through: ['=Outside/2 - Outside/2*sqr(2)/2', '=Outside/2*sqr(2)/2'] }, ['=Outside/2', '=Outside/2'], ['=Length', '=Outside/2'], ['=Length', 0]] } as DesignStep; // prettier-ignore
    const from = 2.25 - Math.sqrt(2.25 ** 2 - 1.5 ** 2);
    expect(looseOf({ sizes: BONE, steps: [nose, bone('-X')], where: [() => ({ on: [0, 0, 0], way: [1, 0, 0], from, to: 16, ends: ['free', 'shut'] })] })).toBeUndefined(); // prettier-ignore

    // A dome with sizes of its own, on a machine screw that lies about the middle. Its length it follows.
    const sizes = [size('Wide', 6), size('Fine', 1), size('Length', 30), size('Thread length', 12), size('Ball in', 0.8), size('Ball out', 2)]; // prettier-ignore
    const dome = { do: 'spin', name: 'Screw', plane: 'XY', axis: 'X', points: [['=-Length/2', 0], { through: ['=Ball in - Length/2', '=Ball out'] }, ['=Wide/2 - Length/2', '=Wide/2'], ['=Length/2', '=Wide/2'], ['=Length/2', 0]] } as DesignStep; // prettier-ignore
    const thread = { do: 'thread', name: 'Screw thread', face: '-X', diameter: '=Wide', pitch: '=Fine', length: '=Thread length' } as DesignStep; // prettier-ignore
    const bottom = 3 - (5 / 16) * Math.sqrt(3);
    const part: Part = { sizes, steps: [dome, thread], where: [() => ({ on: [-15, 0, 0], way: [1, 0, 0], from: onArc([[0, 0], [0.8, 2], [3, 3]], bottom), to: 12, ends: ['free', 'shut'] })] }; // prettier-ignore
    expect(looseOf(part)).toBeUndefined();
    expect(oneOf(part).links.from!.equation).toContain('0.5 * "Length"');
  });

  // Half of all the names a designer read were of sizes that the thread does follow.
  it('are none of another thread on the same screw, and none of a neck that it runs out over', () => {
    const form = (n: string) => ({ core: `=${n} core`, crest: '=Crest', slanted: '=Slanted side', steep: '=Steep side', steepFaces: '+X' }); // prettier-ignore
    const headless: Part = {
      sizes: [size('Tip outside', 4), size('Tip core', 3), size('Tip pitch', 1.4), size('Tail outside', 5), size('Tail core', 4.1), size('Tail pitch', 1.05), size('Crest', 0.1), size('Slanted side', 25, 'deg'), size('Steep side', 6, 'deg'), size('Length', 22), size('Tip thread', 8), size('Tail thread', 5), size('Shaft', 2.4)], // prettier-ignore
      steps: [
        rod(0, '=Tip thread', '=Tip outside', 'Tip part'),
        rod('=Tip thread', '=Length - Tail thread', '=Shaft', 'Middle'),
        rod('=Length - Tail thread', '=Length', '=Tail outside', 'Tail part'),
        { do: 'thread', name: 'Tip threads', face: '-X', diameter: '=Tip outside', pitch: '=Tip pitch', length: '=Tip thread', form: form('Tip') }, // prettier-ignore
        { do: 'thread', name: 'Tail threads', face: '+X', diameter: '=Tail outside', pitch: '=Tail pitch', length: '=Tail thread', form: form('Tail') }, // prettier-ignore
      ] as DesignStep[],
      where: [
        () => ({ on: [0, 0, 0], way: [1, 0, 0], to: 8, ends: ['free', 'free'] }),
        () => ({ on: [22, 0, 0], way: [-1, 0, 0], to: 5, ends: ['free', 'free'] }),
      ],
    };
    // The core of the tail is hardly wider than the tip, but that is at the other end of the screw.
    expect([0, 1].map((i) => oneOf(headless, i).loose)).toEqual([undefined, undefined]);
    // What is right behind a thread counts: with a tenth more of this one the tip's groove would cut into it.
    const thick = headless.sizes.map((s) => (s.name === 'Shaft' ? { ...s, value: 2.8 } : s));
    expect([0, 1].map((i) => oneOf({ ...headless, sizes: thick }, i).loose)).toEqual([['Shaft', 'Tip core'], undefined]); // prettier-ignore

    // A nail with a hollow neck behind its thread, told as people write it: where that is as wide as the groove's bottom is
    // longer than one equation, so it keeps its distance from the end of the thread. `long`: how long its neck is.
    const nail = (long: number): Part => ({
      sizes: [size('Outside', 6), size('Fine', 1), size('Total length', 65), size('Thread length', 10.5), size('Neck wide', 3.7), size('Body wide', 4.6), size('Neck long', long), size('Beginning', 11), size('Bevel', 0.7)], // prettier-ignore
      steps: [
        { do: 'spin', name: 'Nail', plane: 'XY', axis: 'X', points: [['=(Total length + 2*Beginning)/2', 0], ['=(2*Beginning + Total length)/2', '=Outside/2'], ['=(Total length - 2*Thread length + 2*Beginning)/2', '=Outside/2'], ['=(2*Beginning + Total length - 2*Thread length - Neck long)/2', '=Neck wide/2'], ['=(-2*Thread length - 2*Neck long + Total length + 2*Beginning)/2', '=Body wide/2'], ['=(2*Beginning - Total length)/2', '=Body wide/2'], ['=(2*Beginning - Total length)/2', 0]] }, // prettier-ignore
        { do: 'bevel', name: 'End', edges: [{ pick: 'face', face: '+X', which: 'outside' }], size: '=Bevel' }, // prettier-ignore
        { do: 'thread', name: 'Nail thread', face: '+X', diameter: '=Outside', pitch: '=Fine', length: '=Thread length' }, // prettier-ignore
      ] as DesignStep[],
      where: [() => ({ on: [43.5, 0, 0], way: [-1, 0, 0], from: 0.7 - (5 / 16) * Math.sqrt(3), to: 10.5 + ((long / 2) * (5 / 16) * Math.sqrt(3)) / 1.15, ends: ['free', 'free'] })], // prettier-ignore
    });
    const { links, loose } = oneOf(nail(4));
    expect(links.long!.equation).not.toContain('Neck');
    expect(loose).toBeUndefined();
    // One that narrows slowly gets as thin as the groove's bottom so much further on that the groove ends with a step. That is
    // told, and none of the sizes that only move all of it.
    expect(looseOf(nail(20))).toEqual(['Fine', 'Neck long', 'Neck wide', 'Outside']);
  });

  it('are those of a window that no formula tells the side of, and never none', () => {
    const sizes = [...CAGE, size('Bulge', 2), size('Corner', 2.4)];
    const into = (outline: object, end: number) => looseOf({ sizes, steps: [body(), windowOf(outline), inserter()], where: [() => ({ on: [13, 0, 0], way: [-1, 0, 0], to: 13 - end, ends: ['free', 'free'] })] }); // prettier-ignore
    const [far, side] = ['Window long/2', 'Window wide/2'];
    const curved = { shape: 'curve', places: [{ at: [`=-${far}`, `=-${side}`] }, { at: [`=${far}`, `=-${side}`] }, { through: [`=${far} + Bulge`, 0] }, { at: [`=${far}`, `=${side}`] }, { at: [`=-${far}`, `=${side}`] }] }; // prettier-ignore
    const { middle, radius } = circleOf([
      [7, -2.5],
      [9, 0],
      [7, 2.5],
    ]);
    // Its middle bulges, and the thread keeps its distance from there: so it goes along with that.
    expect(into(curved, middle[0] + Math.sqrt(radius ** 2 - 4))).toEqual(['Thread', 'Window wide']); // prettier-ignore
    // In a rounded corner it is told of all that window goes by, and of nothing else that is on its way.
    const rounded = { shape: 'rectangle', length: '=Window long', width: '=Window wide', corner: '=Corner' }; // prettier-ignore
    expect(into(rounded, 6.4)).toEqual(['Corner', 'Window long', 'Window wide']);
  });

  // The pin hole of a handle named eight sizes, and followed all of them.
  it('are none of a barrel or a ball that it goes through, but for what really moves it', () => {
    const across = (sizes: DesignSize[], steps: DesignStep[], where: Where) => oneOf({ sizes: [...sizes, size('Thread', 5), size('Fine', 0.8), size('Deep', 9)], steps, where: [() => where] }); // prettier-ignore
    const barrel = { do: 'spin', name: 'Handle', plane: 'XY', axis: 'X', points: [[0, 0], [0, '=Ends/2'], { through: ['=Long/2', '=Belly/2'] }, ['=Long', '=Ends/2'], ['=Long', 0]] } as DesignStep; // prettier-ignore
    const pinned = (up: number) => {
      const { middle, radius } = circleOf([[0, 12], [55, 17], [110, 12]]); // prettier-ignore
      // It enters on the side of the belly, where the handle is widest within the thread.
      const wide = middle[1] + Math.sqrt(radius ** 2 - (up + 2.5 - middle[0]) ** 2);
      const sizes = [size('Long', 110), size('Ends', 24), size('Belly', 34), size('Up', up)];
      return across(sizes, [barrel, hole({ at: [['=Up', 0]], from: 50, to: -50 })], { on: [up, 0, 50], way: down, from: 50 - wide, to: 50 + wide, ends: ['free', 'free'] }).loose; // prettier-ignore
    };
    expect(pinned(45)).toBeUndefined();
    // Near its end it slopes more, and goes by both.
    expect(pinned(15)).toEqual(['Ends', 'Belly']);

    // Its depth counts from where its wall begins on the ball. What moves that by next to nothing is not told.
    const ball = { do: 'spin', name: 'Ball', plane: 'XY', axis: 'X', points: [['=-Ball/2', 0], { through: ['=-Ball/2*sqr(2)/2', '=Ball/2*sqr(2)/2'] }, ['=Ball/2', 0]] } as DesignStep; // prettier-ignore
    const blind = (aside: number) => {
      const at = (near: number) => Math.sqrt(15 ** 2 - Math.max(0, aside - near) ** 2);
      const down = hole({ plane: 'YZ', at: [['=Aside', 0]], from: '=Ball/2', to: 0 }, { depth: '=Deep' }); // prettier-ignore
      return across([size('Ball', 30), size('Aside', aside)], [ball, down], { on: [15, aside, 0], way: [-1, 0, 0], from: 15 - at(2.5), to: 15 - at(2.1) + 9, ends: ['free', 'shut'] }); // prettier-ignore
    };
    expect(blind(6).loose).toEqual(['Aside']);
    expect(blind(6).links.long!.equation).toContain('"Deep"');
  });

  it('are how deep its hole is told, where that opens into a window before', () => {
    // The wall is 6 thick. When it gets thicker than the hole is deep, the hole ends in it, and its thread would not.
    const sizes = [...CAGE, size('Hole deep', 6.5), size('Thread deep', 4)];
    const window = windowOf({ shape: 'rectangle', length: '=Window long', width: '=Window wide' });
    const looseWith = (thread: object, to: number, end: 'free' | 'shut') => looseOf({ sizes, steps: [body(), window, inserter({ to: '=Length/2 - Hole deep' }, thread)], where: [() => ({ on: [13, 0, 0], way: [-1, 0, 0], to, ends: ['free', end] })] }); // prettier-ignore
    expect(looseWith({}, 6, 'free')).toEqual(['Hole deep']);
    // One that is told how deep it goes itself doesn't go by its hole.
    expect(looseWith({ depth: '=Thread deep' }, 4, 'shut')).toBeUndefined();
  });

  it('are both, where a shaft is drawn by one size and threaded by another that is as large today', () => {
    const sizes = [size('Shaft', 6), size('Thread', 6), size('Fine', 1), size('Length', 20), size('Thread length', 8)]; // prettier-ignore
    const steps = [rod(0, '=Length', '=Shaft'), { do: 'thread', name: 'Stud thread', face: '-X', diameter: '=Thread', pitch: '=Fine', length: '=Thread length' } as DesignStep]; // prettier-ignore
    expect(looseOf({ sizes, steps, where: [() => ({ on: [0, 0, 0], way: [1, 0, 0], to: 8, ends: ['free', 'shut'] })] })).toEqual(['Shaft', 'Thread']); // prettier-ignore
  });

  it('are those that would make a neck behind it thicker than its core', () => {
    const neck = (wide: number) => {
      const sizes = [...BONE, size('Neck', wide), size('Neck length', 5)];
      const steps = [rod(0, '=Length'), rod('=Length', '=Length + Neck length', '=Neck', 'Neck'), bone('-X', { length: '=Length' })]; // prettier-ignore
      return looseOf({ sizes, steps, where: [() => ({ on: [0, 0, 0], way: [1, 0, 0], to: 40, ends: ['free', 'free'] })] }); // prettier-ignore
    };
    expect(neck(2.8)).toEqual(['Core', 'Neck']);
    expect(neck(2)).toBeUndefined();
  });

  it('are how many starts it has, as long as that is one', () => {
    const { sizes, steps, where } = PARTS['of two starts, right to the end of its shaft']!;
    const single = oneOf({ sizes: sizes.map((s) => (s.name === 'Starts' ? { ...s, value: 1 } : s)), steps, where }); // prettier-ignore
    // A second groove is only there when there are two of them, so one turn goes no further by itself.
    expect(single.links.lead!.equation).toBe('"Fine"');
    expect(single.loose).toEqual(['Starts']);
  });

  it('are those of a place that is at the very middle of the part today: SolidWorks has no number there', () => {
    // Both are 9.
    const sizes = PLATE.map((s) => (s.name === 'Up' ? { ...s, value: 9 } : s));
    const steps = [plate, hole({ at: [['=Aside - Up', '=Up']] })];
    expect(looseOf({ sizes, steps, where: [() => ({ on: [0, 9, 8], way: down, to: 8, ends: ['free', 'free'] })] })).toEqual(['Aside', 'Up']); // prettier-ignore
  });

  it('are those of an equation that is longer than SolidWorks takes', () => {
    /** The same part with names for its sizes that are as long as they may be. */
    const looseWithLongNames = ({ sizes, steps, where }: Part) => {
      const names = new Map(sizes.map(({ name }) => [name, `${name} of the bone thread of this screw`.slice(0, 40).trim()])); // prettier-ignore
      const told = [...names].reduce((all, [short, long]) => all.replaceAll(`"=${short}"`, `"=${long}"`), JSON.stringify(steps)); // prettier-ignore
      const part: Part = {
        // Those that stand in a longer formula keep their own beside it.
        sizes: sizes.flatMap((s) => [s, { ...s, name: names.get(s.name)! }]),
        steps: JSON.parse(told) as DesignStep[],
        where,
      };
      const { cut, links, loose = [] } = oneOf(part);
      const ties = [cut.profile, cut.circle, cut.line].flatMap((s) => s.ties);
      const equations = [...Object.values(links), ...ties].flatMap((t) => ('equation' in t && t.equation ? [t.equation] : [])); // prettier-ignore
      expect(Math.max(...equations.map((e) => e.length))).toBeLessThanOrEqual(250);
      return loose.map((name) => name.replace(/ of the .*$/, '')).sort();
    };
    // Where it runs out of its bevel it keeps its distance from the tip, and that does for a tenth of anything. But its radii
    // are as told whether there is room for them or not.
    expect(looseWithLongNames(PARTS['out of a deep bevel, up to a head']!)).toEqual(['Root radius', 'Steep radius']); // prettier-ignore
    // Both its radii are made to fit, by all that says how wide the bottom of its groove is.
    const fitted = looseWithLongNames(PARTS['of the standard, with radii that both give way']!);
    expect(fitted).toEqual(expect.arrayContaining(['Core', 'Crest', 'Pitch', 'Root radius', 'Slanted side', 'Steep radius', 'Steep side', 'Width'])); // prettier-ignore
  });
});

describe('the copies of a thread', () => {
  const row: DesignStep = { do: 'repeat_row', name: 'Row', of: 'Hole', axis: 'X', spacing: '=Spacing', count: '=Holes' }; // prettier-ignore
  const through = (x: number, y = -5): Where => ({ on: [x, y, 8], way: down, to: 8, ends: ['free', 'free'] }); // prettier-ignore
  /** The whole list, for facts told by the name of each thread: where one of its own is, or how much copies take. */
  function listOf(steps: DesignStep[], facts: Record<string, Where | number | [string, Where][]>) {
    const solved = solve({ sizes: PLATE, steps });
    const first = solved.threads[0] as Cut;
    const threads = solved.threads.flatMap((t): ThreadFacts[] => {
      const own = facts[t.name]!;
      if (Array.isArray(own)) return own.map(([name, at]) => ({ ...found(t, first, at), name }));
      if (typeof own === 'object') return [found(t, first, own)];
      return [{ name: t.name, of: t.name, step: t.step, mark: null, cut: true, volume: own, middle: [0, 0, 0], at: null }]; // prettier-ignore
    });
    return threadsForSolidWorks({ sizes: PLATE, steps, solid: solved.steps }, { threads });
  }

  it('are the row again, by the same sizes, and go the other way in a mirror image', () => {
    const steps = [plate, hole(), row, { do: 'mirror', name: 'Other', of: ['Row'], plane: 'YZ' } as DesignStep]; // prettier-ignore
    const list = listOf(steps, { 'Hole thread': through(9), 'Row threads': -26, 'Other thread': through(-9), 'Other threads': -26 }); // prettier-ignore
    expect(list.map((t) => t.do)).toEqual(['thread', 'repeat_row', 'thread', 'repeat_row']);
    expect(list.flatMap((t) => t.loose ?? [])).toEqual([]);
    const links = { spacing: { name: 'Spacing', equation: '"Spacing"' }, count: { name: 'Holes', equation: '"Holes"' } }; // prettier-ignore
    const repeat = {
      axis: 'X',
      count: 3,
      words: 'M4 × 0.7',
      volume: -26,
      middle: [0, 0, 0],
      links,
    };
    expect(list[1]).toEqual({ do: 'repeat_row', name: 'Row threads', of: ['Hole thread'], spacing: 11, marks: expect.anything(), ...repeat }); // prettier-ignore
    expect(list[3]).toEqual({ do: 'repeat_row', name: 'Other threads', of: ['Other thread'], spacing: -11, marks: expect.anything(), ...repeat }); // prettier-ignore
    expect(list.map((t) => t.marks.map((m) => m.at[0]))).toEqual([[9], [20, 31], [-9], [-20, -31]]);
  });

  it('are turned round the middle of a bend, and so are their marks', () => {
    // In the side of a plate, square to a bend that bulges to +Y.
    const side = hole({ plane: 'XZ', at: [[0, '=Thick/2']], from: '=Wide/2', to: 0 });
    const bend: DesignStep = { do: 'repeat_curve', name: 'Along', of: 'Hole', plane: 'XY', at: [0, '=Wide/2'], radius: '=Long', bulges: '+Y', spacing: '=Spacing', count: '=Holes' }; // prettier-ignore
    const first: Where = { on: [0, 15, 4], way: [0, -1, 0], to: 15, ends: ['free', 'shut'] };
    const [, copies] = listOf([plate, side, bend], { 'Hole thread': first, 'Along threads': -40 });
    const turn = (11 / 60) * (180 / Math.PI);
    expect(copies).toMatchObject({ do: 'repeat_curve', of: ['Hole thread'], plane: 'XY', centre: [0, -45], count: 3 }); // prettier-ignore
    expect(copies!.links.turn!.equation).toMatch(/^\( "Spacing" \) \/ \( "Long" \)/);
    const by = (turn * Math.PI) / 180;
    const places = copies!.marks.map((m) => m.at.map((v) => v.toFixed(4)).join(' '));
    const should = [-1, 1].map((way) => [way * 60 * Math.sin(by), -45 + 60 * Math.cos(by), 4]);
    expect(places).toEqual(should.map((p) => p.map((v) => v.toFixed(4)).join(' ')));

    // Where the part is another at each of them they are threads of their own. These lean: SolidWorks has no plane for them.
    const leaning = [-1, 1].map((way, i): [string, Where] => [`Along threads ${i + 1}`, { ...first, on: should[i] as Place3, way: [-way * Math.sin(by), -Math.cos(by), 0] }]); // prettier-ignore
    const apart = listOf([plate, side, bend], { 'Hole thread': first, 'Along threads': leaning });
    expect(apart.map((t) => t.name)).toEqual(['Hole thread', 'Along threads 1', 'Along threads 2']);
    expect(apart[1]).toMatchObject({ do: 'thread', volume: 0, middle: null, links: {}, marks: [{ words: 'M4 × 0.7' }] }); // prettier-ignore
    expect(apart[1]).not.toHaveProperty('cut');
  });

  it('have a mark each where they are told by themselves and not cut', () => {
    const solved = solve({ sizes: PLATE, steps: [plate, hole(), row] });
    const [t, copies] = solved.threads as [ThreadToCut, ThreadToCut];
    const marked = (of: ThreadToCut, name: string, x: number | null): ThreadFacts => ({ name, of: of.name, step: of.step, mark: x === null ? null : { at: [x, -5, 8], long: 8 }, cut: false, why: 'many' }); // prettier-ignore
    const marksOf = (threads: ThreadFacts[]) =>
      threadsForSolidWorks({ sizes: PLATE, steps: [plate, hole(), row], solid: solved.steps }, { threads }) // prettier-ignore
        .map((one) => [one.name, ...one.marks.map((m) => m.at[0])]);
    const own = marked(t, t.name, 9);
    expect(marksOf([own, marked(copies, copies.name, null)])).toEqual([['Hole thread', 9], ['Row threads', 20, 31]]); // prettier-ignore
    const apart = [20, 31].map((x, i) => marked(copies, `Row threads ${i + 1}`, x));
    expect(marksOf([own, ...apart])).toEqual([['Hole thread', 9], ['Row threads 1', 20], ['Row threads 2', 31]]); // prettier-ignore
  });

  it('are cut one by one where the part is another at each, and still go by their sizes', () => {
    /** What drives the place of the last one, across its line. */
    const lastOf = (repeat: DesignStep, places: [number, number][]) => {
      const own = places.map(([x, y], i): [string, Where] => [`Copy ${i + 1}`, { ...through(x, y), to: 6, ends: ['free', 'shut'] }]); // prettier-ignore
      const facts = { 'Hole thread': through(9), [`${repeat.name} threads`]: own };
      // A second plate is as thick as the first today, by another size.
      const other = { ...plate, name: 'Other plate', to: '=2*Thread' } as DesignStep;
      const steps = [plate, other, hole({}, { depth: '=Deep' }), repeat];
      const last = listOf(steps, facts).at(-1) as OneCut;
      expect(last).toMatchObject({ do: 'thread', name: 'Copy 2', cut: { about: places[1]![0], level: places[1]![1] } }); // prettier-ignore
      const { ties } = last.cut.circle;
      return { by: ties.flatMap((t) => ('value' in t && t.tie === 'distance' ? [t.equation] : [])), loose: last.loose }; // prettier-ignore
    };
    // With one more of them the last hole has no thread, or all the others stand elsewhere: that is told.
    expect(lastOf(row, [[20, -5], [31, -5]])).toEqual({ by: ['"Aside" + 2 * "Spacing"', '"Up"'], loose: ['Holes'] }); // prettier-ignore
    const ring = { do: 'repeat_circle', name: 'Ring', of: 'Hole', axis: 'Z', count: '=Holes', angle: 180 } as DesignStep; // prettier-ignore
    expect(lastOf(ring, [[5, 9], [-9, 5]])).toEqual({ by: ['"Aside"', '"Up"'], loose: ['Holes'] }); // prettier-ignore
    // A bend turns them by an angle that no formula of these gives: the place stays, and that is told.
    const bend = { do: 'repeat_curve', name: 'Along', of: 'Hole', plane: 'XY', at: ['=Aside', '=-Up'], radius: '=Long', bulges: '+Y', spacing: '=Spacing', count: '=Holes' } as DesignStep; // prettier-ignore
    const by = 11 / 60;
    const beside = [-1, 1].map((way) => [9 + way * 60 * Math.sin(by), -65 + 60 * Math.cos(by)] as [number, number]); // prettier-ignore
    const { by: driven, loose } = lastOf(bend, beside.map((p) => p.map((v) => Math.round(v * 1e6) / 1e6) as [number, number])); // prettier-ignore
    expect(driven).toEqual([undefined, undefined]);
    expect(loose).toEqual(['Aside', 'Up', 'Long', 'Spacing', 'Holes']);

    // Its first one stays where it is, and so does the mirror image of that.
    const list = listOf([plate, hole(), bend, { do: 'mirror', name: 'Other', of: ['Along'], plane: 'YZ' }], { 'Hole thread': through(9), 'Along threads': -26, 'Other thread': through(-9), 'Other threads': -26 }); // prettier-ignore
    const { ties } = (list[2] as OneCut).cut.circle;
    expect(ties.flatMap((t) => ('equation' in t && t.tie === 'distance' ? [t.equation] : []))).toEqual(['"Aside"', '"Up"']); // prettier-ignore
    // The middle of a bend that stands aside goes by no size, and so neither do the copies.
    const bent = ['Long', 'Aside', 'Up'];
    expect(list.map((t) => t.loose)).toEqual([undefined, bent, undefined, bent]);
  });
});

describe('a thread that is not cut in SolidWorks', () => {
  const steps = [rod(0, '=Length'), bone('-X')];
  const solved = solve({ sizes: BONE, steps });
  const mark = { at: [0.5, 0, 0], long: 15.5 };
  const own = { name: 'Bone thread', of: 'Bone thread', step: 'Bone thread', mark };
  const telling = (f: ThreadFacts) =>
    threadsForSolidWorks({ sizes: BONE, steps, solid: solved.steps }, { threads: [f] });

  it('is in the list with what stands for it: as wide as its core, and never an M', () => {
    expect(telling({ ...own, cut: false, why: 'many' })).toEqual([
      { do: 'thread', name: 'Bone thread', words: 'Ø4.50 × 1.75 PITCH, CORE Ø3.00', volume: 0, middle: null, links: {}, marks: [{ ...mark, edge: 4.5, width: 3, words: 'Ø4.50 × 1.75 PITCH, CORE Ø3.00' }] }, // prettier-ignore
    ]);
  });

  it('is marked too should it ever fail to be told: no part is refused because of a thread', () => {
    const at = { on: [0, 0, 0], way: [1, 0, 0], side: [0, 1, 0], from: 0, to: 16, ends: ['free', 'shut'], necks: [null, null], begins: -1, long: 17 }; // prettier-ignore
    const fact = { ...own, cut: true, volume: -70, middle: [8, 0, 0], at } as ThreadFacts;
    expect(telling(fact)[0]).toHaveProperty('cut');
    // Without its sizes no formula comes to anything.
    const [one] = threadsForSolidWorks({ sizes: [], steps, solid: solved.steps }, { threads: [fact] }); // prettier-ignore
    expect(one).toMatchObject({ volume: 0, middle: null, marks: [{ long: 15.5 }] });
    expect(one).not.toHaveProperty('cut');
  });

  it('says what a drawing calls it also where it starts on no round edge, and so gets no mark', () => {
    const one = telling({ ...own, mark: null, cut: false, why: 'no_room' });
    expect(one).toMatchObject([{ words: 'Ø4.50 × 1.75 PITCH, CORE Ø3.00', marks: [] }]);
  });

  it('is in no list of a part from before', () => {
    expect(threadsForSolidWorks({ sizes: BONE, steps, solid: solved.steps }, {})).toEqual([]);
  });
});

describe('a step with a thread, for the COAL that is in SolidWorks', () => {
  const sizes = [...BONE, size('Skip', 2), size('Bolt', 4), size('Fine', 0.7), size('Tap', 6.35), size('Tap pitch', 1.27), size('Drill', 5.1), size('Deep', 9)]; // prettier-ignore
  const steps = [
    rod(0, '=Length'),
    bone('-X', { skip: '=Skip', left: true }),
    rod('=Length', '=Length + Deep', '=Bolt', 'Bolt'),
    { do: 'thread', name: 'Bolt thread', face: '+X', diameter: '=Bolt', pitch: '=Fine', length: '=Deep' }, // prettier-ignore
    hole({ plane: 'XY', at: [['=Deep', '=Deep']], from: 0, to: '=Deep', diameter: '=Drill' }, { diameter: '=Tap', pitch: '=Tap pitch' }), // prettier-ignore
  ] as DesignStep[];
  const solved = solve({ sizes, steps });

  it('has what its mark says and how wide that is drawn, as a drawing calls it and not as it is told', () => {
    const marks = stepsForSolidWorks(solved.steps, null, CUTS_FROM).map((s) => s.mark);
    const [bones, bolt, tapped] = [
      { words: 'Ø4.50 × 1.75 PITCH LH, CORE Ø3.00, FIRST 2.00 PLAIN', width: 3 },
      { words: 'M4 × 0.7', width: expect.closeTo(3.242, 3) },
      { words: '1/4-20', width: 6.35 },
    ];
    expect(marks).toEqual([undefined, bones, undefined, bolt, tapped]);
  });

  it('has the same mark as in the list of a whole part', () => {
    const at: Where = { on: [0, 0, 0], way: [1, 0, 0], to: 9, ends: ['free', 'shut'] };
    const threads = (solved.threads as Cut[]).map((t) => found(t, t, at));
    const list = threadsForSolidWorks({ sizes, steps, solid: solved.steps }, { threads });
    const own = stepsForSolidWorks(solved.steps, { threads }, CUTS_FROM).flatMap(
      (s) => s.mark ?? [],
    );
    expect(list.map(({ marks: [mark] }) => ({ words: mark!.words, width: mark!.width }))).toEqual(own); // prettier-ignore
  });
});

describe('a step that follows not all of its sizes in SolidWorks', () => {
  it('says so in a whole part, and not in a change to the open one, which has none of the sizes', () => {
    const sizes = [...PLATE, size('Whole', 360, 'deg')];
    const steps = [plate, hole(), { do: 'repeat_circle', name: 'Ring', of: 'Hole', axis: 'Z', count: '=Holes', angle: '=Whole' }] as DesignStep[]; // prettier-ignore
    const looseIn = (facts: { threads: ThreadFacts[] } | null) => stepsForSolidWorks(solve({ sizes, steps }).steps, facts, CUTS_FROM).map((s) => s.loose); // prettier-ignore
    expect(looseIn({ threads: [] })).toEqual([undefined, undefined, ['Whole']]);
    expect(looseIn(null)).toEqual([undefined, undefined, undefined]);
  });
});

describe('SolidWorks’ own thread', () => {
  it('is told by the name its file has it by, and the edge it starts at', () => {
    const { cut } = oneOf(PARTS['in a hole from below, less deep than that']!);
    expect(cut.standard).toMatchObject({ size: 'M4x0.7', inside: true, at: [9, -5, 0], edge: 3.3, long: 6 }); // prettier-ignore
    expect(cut.standard!.core).toBeCloseTo(3.242, 3);
    // Its file has 1 as 1.0. Where it runs out the thread goes on by a pitch.
    const wide = PLATE.map((s) => ({ ...s, value: { Thread: 6, Fine: 1 }[s.name] ?? s.value }));
    const { standard } = oneOf({ ...PARTS['out of a countersink']!, sizes: wide }).cut;
    expect(standard).toMatchObject({ size: 'M6x1.0', edge: 5, long: 9 });
    // Its file has none of two starts, and no bone thread.
    expect(oneOf(PARTS['of two starts, right to the end of its shaft']!).cut.standard).toBeUndefined(); // prettier-ignore
    expect(oneOf(PARTS['on a shaft, along X']!).cut.standard).toBeUndefined();
  });
});

/**
 * What the add-ins from before `CUTS_FROM` read of a step, by the name of each field: `Steps.cs` as it was at
 * bridge 1 (339fdc2), and from bridge 2 (fd80de1) to bridge 5. They read past a name they don't know. One they
 * know with another kind of value they can't read at all, and then nothing of the part.
 */
const OLD_STEP = { do: 'text', name: 'text', plane: 'text', outline: 'object', from: 'number', to: 'number', axis: 'text', points: 'places', at: 'places', diameter: 'number', countersink: 'object', counterbore: 'object', of: 'any', spacing: 'number', count: 'number', angle: 'number', edges: 'list', radius: 'number', size: 'number' }; // prettier-ignore
const OLD_FIELDS: Record<string, Record<string, string>> = {
  'bridge 1': { ...OLD_STEP, names: 'object' },
  'bridges 2 to 5': { ...OLD_STEP, centre: 'numbers', turn: 'number', thread: 'object', face: 'text', pitch: 'number', length: 'number', sketch: 'object', top: 'object', links: 'object' }, // prettier-ignore
};
const OLD_THREAD = { diameter: 'number', pitch: 'number', depth: 'number' };
const isList = (v: unknown, of: (one: unknown) => boolean) => Array.isArray(v) && v.every(of);
const isNumber = (v: unknown) => typeof v === 'number';
const KINDS: Record<string, (v: unknown) => boolean> = {
  text: (v) => typeof v === 'string',
  number: isNumber,
  numbers: (v) => isList(v, isNumber),
  places: (v) => isList(v, (p) => isList(p, isNumber)),
  list: (v) => isList(v, () => true),
  object: (v) => typeof v === 'object' && !Array.isArray(v),
  any: () => true,
};

/** What they call a thread, whatever else it says: `PartBuilder.cs` at bridge 5 (7d0f45c). They mark it on the furthest round edge of its width. */
const oldName = ({ diameter, pitch }: { diameter: number; pitch: number }) => {
  const short = (v: number) => String(Math.round(v * 1000) / 1000);
  return `M${short(diameter)} x ${short(pitch)}`;
};

describe('the steps for an add-in from before threads were cut', () => {
  it('are only sent there when it calls each thread what a drawing calls it', () => {
    type Thread = { diameter: number; pitch: number; form?: object };
    const metric = METRIC.flatMap(([diameter, coarse]): Thread[] => PITCHES.filter((p) => p <= coarse).map((pitch) => ({ diameter, pitch }))); // prettier-ignore
    const inch = INCH.map(([, diameter, pitch]): Thread => ({ diameter, pitch: Math.round(pitch * 1000) / 1000 })); // prettier-ignore
    const bones = BONE_THREADS.map((t): Thread => ({ diameter: t.diameter, pitch: t.pitch, form: { core: t.core, crest: t.crest, front: t.front, back: t.back, frontRound: 0, backRound: 0 } })); // prettier-ignore
    // One that only looks like a metric thread, and a pitch that none of them has.
    const others: Thread[] = [{ diameter: 5.98, pitch: 1 }, { diameter: 6, pitch: 0.9 }, { diameter: 4.6, pitch: 0.7 }]; // prettier-ignore
    const more = [{}, { left: true }, { starts: 2 }, { at: [[3, 0]] }, { skip: 8 }, { onlyMark: 'asked' }]; // prettier-ignore
    const needs = [...metric, ...inch, ...bones, ...others].flatMap((t) =>
      more.flatMap((m) => {
        const onShaft = { do: 'thread', name: 'T', names: {}, face: '+X', length: 9, ...t, ...m } as SolidStep; // prettier-ignore
        const { skip: _, ...inside } = { skip: 0, ...m };
        const inHole = { do: 'hole', name: 'H', names: {}, plane: 'XY', at: [[0, 0]], from: 0, to: 9, diameter: t.diameter - t.pitch, thread: { ...t, ...inside, depth: 9 } } as SolidStep; // prettier-ignore
        return [onShaft, inHole].map((step) => {
          const [cut] = threadsToCut([step]) as [Cut];
          const isAlike = oldName(t).replace('x', '×') === calledOnSheet(cut);
          const isPlaced = !('at' in m && step.do === 'thread') && !cut.shaft?.skip;
          return { what: `${JSON.stringify(step)}: ${calledOnSheet(cut)}`, isKnown: isAlike && isPlaced, needs: bridgeFor([step]) }; // prettier-ignore
        });
      }),
    );
    expect(needs.filter((n) => n.isKnown !== n.needs < CUTS_FROM)).toEqual([]);
    expect(needs.filter((n) => n.isKnown).length).toBeGreaterThan(metric.length);
  });

  const sizes = [...BONE, ...PLATE.filter((s) => !BONE.some((b) => b.name === s.name)), size('Skip', 2), size('Starts', 2, 'count')]; // prettier-ignore
  const steps = [
    rod(0, '=Length'),
    bone('-X', { at: [[0, 0]], skip: '=Skip', starts: '=Starts', left: true }),
    hole({ plane: 'YZ', at: [[0, 0]], from: '=Length', to: '=Length - Hole deep', diameter: '=Thread/2' }, { left: true, depth: '=Deep', form: { crest: '=Crest', slanted: 30, steep: 30 }, pitch: '=Pitch' }), // prettier-ignore
    { do: 'repeat_row', name: 'Row', of: 'Hole', axis: 'Y', spacing: '=Aside', count: '=Holes' },
  ] as DesignStep[];
  const solved = solve({ sizes, steps });
  const own = { name: 'Bone thread', of: 'Bone thread', step: 'Bone thread', mark: { at: [3, 0, 0], long: 15 } }; // prettier-ignore
  const threads: ThreadFacts[] = [{ ...own, cut: false, why: 'many' }];

  it.each(Object.entries(OLD_FIELDS))('say nothing that %s misreads', (_name, known) => {
    for (const step of [...solved.steps, ...stepsForSolidWorks(solved.steps, { threads }, 5)]) {
      const told = [[step, known], ...('thread' in step ? [[step.thread, OLD_THREAD]] : [])];
      for (const [what, fields] of told as [object, Record<string, string>][]) {
        for (const [name, value] of Object.entries(what)) {
          const kind = value === undefined ? undefined : fields[name];
          if (kind) expect(KINDS[kind]!(value), `${step.name}: ${name}`).toBe(true);
        }
      }
    }
  });

  it('count a thread from where its shaft has its full width, and leave out what is new', () => {
    const [, thread, tapped, row] = stepsForSolidWorks(solved.steps, { threads }, 5);
    expect(thread).toEqual({ do: 'thread', name: 'Bone thread', names: expect.anything(), face: '-X', diameter: 4.5, pitch: 1.75, length: 15 }); // prettier-ignore
    expect(tapped).toMatchObject({ thread: { diameter: 4, pitch: 1.75, depth: 6 }, sketch: solved.steps[2]!.sketch }); // prettier-ignore
    expect(Object.keys((tapped as { thread: object }).thread)).toEqual(Object.keys(OLD_THREAD));
    expect(row).toBe(solved.steps[3]);
    // COAL has built nothing of what is only added to an open part: there a thread is as long as it is told.
    expect(stepsForSolidWorks(solved.steps, null, 5)[1]).toMatchObject({ length: 16 });
  });

  // Of a countersink it takes how deep that goes, and has no number for its angle: half of it would leave a step in the hole.
  it('have nothing to drive the cone of a countersink by where a size drives its angle', () => {
    const sunk = (angle: string | number) => solve({ sizes: [...PLATE, size('Cone', 82, 'deg')], steps: [plate, hole({ countersink: { diameter: '=Sink', angle } })] }).steps; // prettier-ignore
    const linksOf = (angle: string | number, bridge: number) =>
      Object.keys(stepsForSolidWorks(sunk(angle), null, bridge)[1]!.links!).sort();
    expect(linksOf('=Cone', CUTS_FROM)).toEqual(['depth', 'level', 'topAngle', 'topDepth']);
    expect(linksOf('=Cone', 5)).toEqual(['depth', 'level']);
    // With a plain angle it follows as a newer one does.
    expect(linksOf(90, 5)).toEqual(['depth', 'level', 'topDepth']);
  });
});
