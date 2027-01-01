import type * as childProcess from 'node:child_process';
import {
  BONE_THREADS,
  DesignRecipe,
  grooveOf,
  MOST_TURNS,
  solveDesign,
  takenPerMm,
  threadsCut,
  threadsForSolidWorks,
  threadsToCut,
  walk,
  type CutThread,
  type DesignProblem,
  type MarkedWhy,
  type SeenView,
  type ThreadNumbers,
  type ThreadToCut,
} from '@coal/shared';
import { describe, expect, it, vi } from 'vitest';
import { toWorker, type BuildResult, type CadBuilder } from '../src/modules/designs/builder';
import { cutThreads, findThreads } from '../src/modules/designs/threads.mjs';
import { PATIENT, patientBuilder } from './patient-builder';
import { startKernel } from './planned-parts.mjs';

/**
 * The threads that COAL really cuts (docs/threads.md), for real, on small made-up parts. What each
 * should take is worked out here from its groove and from where there is material, ring by ring, and nothing
 * of the build is asked for it. Whatever volume can't tell is read off the finished shape: which way a thread
 * winds, and which side of it is steep.
 */

/** The processes the builds ran in, in the order they were started, and how many ran at once. */
const workers: { child: childProcess.ChildProcess; beside: number }[] = [];
/** What is done with each as it is started. */
let meet: ((child: childProcess.ChildProcess) => void) | null = null;
vi.mock('node:child_process', async (original) => {
  const real = await original<typeof childProcess>();
  const fork = (...args: Parameters<typeof real.fork>) => {
    const child = real.fork(...args);
    const running = workers.filter((w) => w.child.exitCode === null && !w.child.killed);
    workers.push({ child, beside: running.length });
    meet?.(child);
    return child;
  };
  return { ...real, fork };
});

/**
 * How the grooves cut in this process were asked for, and whether the first, the second and so on of them comes out too
 * short. And how many times as finely the place of a thread was looked at, where that was more than once.
 */
const asked = { most: [] as number[], isShort: (_nth: number) => false, finer: [] as number[] };
vi.mock('../src/modules/designs/thread-places.mjs', async (original) => {
  type Look = (pieces: unknown, place: object, finer?: number) => unknown;
  const real = await original<{ look: Look }>();
  const look: Look = (pieces, place, finer) => {
    if (finer) asked.finer.push(finer);
    return real.look(pieces, place, finer);
  };
  return { ...real, look };
});
vi.mock('../src/modules/designs/groove.mjs', async (original) => {
  type Body = (thread: object, course: { long: number }, most: number) => unknown;
  const real = await original<{ grooveBody: Body }>();
  const grooveBody: Body = (thread, course, most) => {
    asked.most.push(most);
    const long = asked.isShort(asked.most.length) ? course.long / 2 : course.long;
    return real.grooveBody(thread, { ...course, long }, most);
  };
  return { ...real, grooveBody };
});

/** Each of these builds a part or two, and cutting a few turns takes a second or two. */
vi.setConfig({ testTimeout: PATIENT });
const builder = patientBuilder();

/** Steps told with plain numbers, each of which gets a name: a design has no number without one. */
function named(steps: object[]): DesignRecipe {
  const names = new Map<number, string>();
  const tell = (value: unknown): unknown => {
    if (typeof value === 'number' && value !== 0) {
      const name = names.get(Math.abs(value)) ?? `Size ${names.size + 1}`;
      names.set(Math.abs(value), name);
      return `=${value < 0 ? '-' : ''}${name}`;
    }
    if (Array.isArray(value)) return value.map(tell);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([key, own]) => [key, tell(own)]));
  };
  const told = steps.map(tell);
  const sizes = [...names].map(([value, name]) => ({ name, value, unit: 'mm', source: 'given' }));
  return DesignRecipe.parse({ sizes, steps: told });
}
const solved = (steps: object[]) => {
  const design = solveDesign(named(steps));
  if (!design.ok) throw new Error(JSON.stringify(design.problems));
  return design;
};
const build = (steps: object[], own = builder): Promise<BuildResult> => {
  const design = solved(steps);
  return own.build(design.steps, undefined, design.reaches, design.threads);
};
type Built = Extract<BuildResult, { ok: true }>;
const built = async (steps: object[], own = builder): Promise<Built> => {
  const r = await build(steps, own);
  if (!r.ok) throw new Error(r.problem?.detail ?? (r as { detail: string }).detail);
  return r;
};
const refused = async (steps: object[]): Promise<DesignProblem | null> => {
  const r = await build(steps);
  return r.ok ? null : r.problem;
};
const threadsOf = ({ facts }: Built) => new Map(facts.threads!.map((t) => [t.name, t]));
/** Each thread with what became of it: that it is cut, or why not. */
const became = ({ facts }: Built): [string, true | MarkedWhy][] =>
  facts.threads!.map((t) => [t.name, t.cut || t.why]);
const cutOf = (part: Built, name: string): CutThread => {
  const own = threadsOf(part).get(name);
  if (!own?.cut) throw new Error(`${name}: ${JSON.stringify(own)}`);
  return own;
};

// ----- Threads, and what they take

const M3 = { diameter: 3, pitch: 0.5 };
const M4 = { diameter: 4, pitch: 0.7 };
const M3_IN = { ...M3, hole: 2.5 };
const bone = (name: string): ThreadNumbers => {
  const { diameter, pitch, ...form } = BONE_THREADS.find((t) => t.name === name)!;
  return { diameter, pitch, form };
};
/** A bone thread as a step tells it, with its steep side to the head. */
const told = (name: string, steepFaces: string) => {
  const { diameter, pitch, core, crest, front, back, frontRound, backRound } = BONE_THREADS.find((t) => t.name === name)!; // prettier-ignore
  return { diameter, pitch, form: { core, crest, slanted: front, steep: back, steepFaces, slantedRound: frontRound, steepRound: backRound } }; // prettier-ignore
};

type How = 'free' | 'shut' | 'flush';
/** The stretches of material along the thread's line, so far from it and at an angle round it. */
type Material = (r: number, angle: number) => [number, number][];
/**
 * What a groove takes: how much, and the middle of that, [along, to the side it begins on, over]. It goes from one
 * place to another along its line, and winds on where it runs out or is cut off, by half its width and a
 * twentieth of a pitch. `step`: how far from the line the material is another all at once.
 */
function taken(
  t: ThreadNumbers & { starts?: number; left?: boolean },
  [from, how, to, end]: [number, How, number, How],
  material: Material,
  step?: number,
) {
  const groove = grooveOf(t);
  const { mouth, surface, bottom } = groove;
  const outline = [...walk(groove.pieces, 200), [mouth, surface] as const];
  const lead = t.pitch * (t.starts ?? 1);
  const begins = how === 'shut' ? from + mouth : from - mouth - t.pitch / 20;
  const long = (end === 'shut' ? to - mouth : to + mouth + t.pitch / 20) - begins;
  const [low, high] = [how === 'flush' ? from : -Infinity, end === 'flush' ? to : Infinity];
  const [rings, around] = [60, 719];
  const share = (k: number) => (1 - Math.cos((Math.PI * k) / rings)) / 2;
  const edges = Array.from({ length: rings + 1 }, (_, i) => bottom + (surface - bottom) * share(i));
  if (step !== undefined) edges.push(step);
  edges.sort((a, b) => a - b);
  const sums = [0, 0, 0, 0];
  for (const [i, inner] of edges.slice(0, -1).entries()) {
    const [r, thick] = [(inner + edges[i + 1]!) / 2, edges[i + 1]! - inner];
    const sides = outline.slice(1).flatMap(([b, q], k) => {
      const [a, p] = outline[k]!;
      return (p - r) * (q - r) < 0 ? [a + ((b - a) * (r - p)) / (q - p)] : [];
    });
    const [left, right] = [Math.min(...sides), Math.max(...sides)];
    for (let j = 0; j < around; j += 1) {
      // Those of each ring stand further round: else all of them would miss the edge of a slot alike.
      const angle = ((j + ((i * 0.618) % 1)) * 2 * Math.PI) / around;
      const stretches = material(r, angle);
      for (let s = 0; s < (t.starts ?? 1); s += 1) {
        const turn = ((t.left ? -1 : 1) * angle) / (2 * Math.PI) - s / (t.starts ?? 1);
        for (let on = (turn - Math.floor(turn)) * lead; on <= long; on += lead) {
          for (const [a, b] of stretches) {
            const [p, q] = [Math.max(a, begins + on + left, low), Math.min(b, begins + on + right, high)]; // prettier-ignore
            if (q <= p) continue;
            const own = (q - p) * thick * r * ((2 * Math.PI) / around);
            const middle = [(p + q) / 2, r * Math.cos(angle), r * Math.sin(angle)];
            sums[0]! += own;
            middle.forEach((v, k) => (sums[k + 1]! += own * v));
          }
        }
      }
    }
  }
  return { volume: sums[0]!, middle: sums.slice(1).map((v) => v / sums[0]!), begins, long };
}
/** Material from one place to another, also where that hangs on how far from the line it is. */
const between =
  (from: number | ((r: number) => number), to: number | ((r: number) => number)): Material =>
  (r) => [[from, to].map((v) => (typeof v === 'number' ? v : v(r))) as [number, number]];

/** A thread that was cut, held to where it should go and to what it should take there. */
function expectCut(
  own: CutThread,
  t: Parameters<typeof taken>[0],
  goes: [number, How, number, How],
  material: Material,
  step?: number,
) {
  const { volume, begins, long } = taken(t, goes, material, step);
  expect(own.at).toMatchObject({ ends: [goes[1], goes[3]] });
  expect(own.at!.from).toBeCloseTo(goes[0], 5);
  expect(own.at!.to).toBeCloseTo(goes[2], 5);
  expect(own.at!.begins).toBeCloseTo(begins, 5);
  expect(own.at!.long).toBeCloseTo(long, 5);
  expect(Math.abs(-own.volume / volume - 1)).toBeLessThan(0.0015);
}

type P2 = readonly [number, number];
/**
 * How far the two sides of each ridge lean, in degrees, in a cut through a thread's line: first the one that looks
 * back along it. `seen`: how far along that line a place of the cut is, and how far from it. `top`: how far from it the
 * ridges are flat, and `crest`: how wide.
 */
function leansIn(
  { hatched }: SeenView,
  seen: (at: P2) => P2,
  { top, crest }: { top: number; crest: number },
): [number, number][] {
  const isTop = ([, r]: P2) => Math.abs(r - top) < 2e-3;
  const lean = ([a, b]: P2[]) => (Math.atan(Math.abs((b![0] - a![0]) / (b![1] - a![1]))) * 180) / Math.PI; // prettier-ignore
  return hatched.flat().flatMap((ring) => {
    const outline = ring.map(seen);
    return outline.flatMap((p, i): [number, number][] => {
      const [before, q, after] = [outline.at(i - 1)!, outline[(i + 1) % outline.length]!, outline[(i + 2) % outline.length]!]; // prettier-ignore
      const isRidge = isTop(p) && isTop(q) && Math.abs(Math.abs(q[0] - p[0]) - crest) < 0.01;
      if (!isRidge || isTop(before) || isTop(after)) return [];
      const [back, front] = q[0] > p[0] ? [[before, p], [q, after]] : [[after, q], [p, before]]; // prettier-ignore
      return [[lean(back), lean(front)]];
    });
  });
}

// ----- Parts

const spun = (name: string, points: unknown[]) => ({ do: 'spin', name, plane: 'XY', axis: 'X', points }); // prettier-ignore
const pulled = (name: string, plane: string, outline: object, from: number, to: number) => ({ do: 'pull', name, plane, outline, from, to }); // prettier-ignore
const block = (length: number, width: number, from: number, to: number) => pulled('Block', 'XY', { shape: 'rectangle', length, width }, from, to); // prettier-ignore
const thread = (name: string, face: string, t: object, length: number, more: object = {}) => ({ do: 'thread', name, face, ...t, length, ...more }); // prettier-ignore
/** An M3 hole along Z, from where it opens. */
const hole = (name: string, at: number[], from: number, to: number, more: object = {}) => ({ do: 'hole', name, plane: 'XY', at: [at], from, to, diameter: 2.5, thread: M3, ...more }); // prettier-ignore
const row = (name: string, of: string, axis: string, spacing: number, count: number) => ({ do: 'repeat_row', name, of, axis, spacing, count }); // prettier-ignore
const mirror = (name: string, of: string[], plane: string) => ({ do: 'mirror', name, of, plane });
/** A ring cut round a shaft along X, from one place to another, so wide at its bottom. */
const ring = (from: number, to: number, wide: number) => ({ do: 'groove', name: 'Ring', plane: 'XY', axis: 'X', points: [[from, wide / 2], [from, 9], [to, 9], [to, wide / 2]] }); // prettier-ignore
/** A cut along X, right through whatever is there: from the left end on, so far to the right. */
const slot = (name: string, to: number, width: number, from: number, up: number) => ({ do: 'cut', name, plane: 'XY', outline: { shape: 'rectangle', at: [to / 2 - 1, 0], length: to + 2, width }, from, to: up }); // prettier-ignore

/** What the tests ask of the library itself. Its own types would bring those of a browser with them. */
interface Library {
  getOC: () => { BRepAlgoAPI_Cut: { prototype: Cut }; BRepAlgoAPI_Common: { prototype: Cut } };
  draw: (from: number[]) => Pen;
  makeBox: (from: number[], to: number[]) => Solid;
  makeCylinder: (radius: number, height: number, at?: number[], way?: number[]) => Solid;
}
interface Cut {
  SetFuzzyValue: (same: number) => void;
  SetArguments: (parts: {
    First: () => { IsSame: (part: unknown) => boolean };
    Clear: () => void;
    Append: (part: unknown) => void;
  }) => void;
}
interface Pen {
  lineTo: (to: number[]) => Pen;
  threePointsArcTo: (to: number[], through: number[]) => Pen;
  close: () => { sketchOnPlane: (plane: string) => { revolve: (axis: number[]) => Solid } };
}
interface Solid {
  wrapped: unknown;
  fuse: (other: Solid) => Solid;
  cut: (other: Solid) => Solid;
}
/** Turned round X, by the corners of half its outline: made without the steps of a design. */
async function turnedRod(corners: number[][]): Promise<Solid> {
  const { draw } = await library();
  const [first, ...others] = corners;
  const pen = others.reduce((p, to) => p.lineTo(to), draw(first!));
  return pen.close().sketchOnPlane('XY').revolve([1, 0, 0]);
}
async function library(): Promise<Library> {
  await startKernel();
  return vi.importActual<Library>('replicad');
}
/** The threads of these steps, as the builder hands them to its worker. */
const toldBy = (steps: object[]) => threadsToCut(solved(steps).steps).map(toWorker);
const findOn = (part: Solid, steps: object[]) =>
  findThreads(part, toldBy(steps), { taken: [], mostTurns: MOST_TURNS }) as FoundThread[];
/** A thread that was found, and what the tests change of it: to have cut what COAL would leave. */
interface FoundThread {
  name: string;
  why?: MarkedWhy;
  say?: string;
  places: { why?: MarkedWhy; seen?: object; should?: { volume: number; isThin: boolean }; ends?: object[] }[]; // prettier-ignore
}
const allTheSame = (found: FoundThread[]) =>
  found.map((t) => ({ ...t, why: undefined, places: t.places.map((p) => ({ ...p, why: undefined })) })); // prettier-ignore

/** How far M4 is from its line at the bottom of its groove. */
const M4_CORE = grooveOf(M4).bottom;

/** A cancellous screw: 14 mm of HB 4.0 from its tip, and then a shank of 2.6, which is thicker than its core. */
const SCREW = [
  spun('Screw', [[0, 0], [0, 3], [2, 3], [2, 1.3], [8, 1.3], [8, 2], [20, 2], [22, 0.7], [22, 0]]), // prettier-ignore
  thread('Thread', '+X', told('HB 4.0', '-X'), 14),
];
let screw: Promise<Built> | undefined;

describe('COAL cuts the threads of a part', () => {
  const post = [
    spun('Post', [[0, 0], [0, 2], [10, 2], [10, 0]]), // prettier-ignore
    { do: 'bevel', name: 'End', edges: [{ pick: 'face', face: '-X' }], size: 0.5 },
    { do: 'hole', name: 'Socket', plane: 'YZ', at: [[0, 0]], from: 10, to: 6, diameter: 1.25, thread: { diameter: 1.6, pitch: 0.35, depth: 2 } }, // prettier-ignore
    thread('Outside', '-X', M4, 4),
  ];

  it('when all its steps are made, which stay as they are', async () => {
    const design = solved(post);
    const [part, plain] = await Promise.all([built(post), builder.build(design.steps)]);
    if (!plain.ok) throw new Error('not built');
    expect(plain).toMatchObject({ plain: null, facts: { threads: [] } });
    const { sizeMm, volumes, centres } = plain.facts;
    expect(part.facts).toMatchObject({ sizeMm, volumes, centres });
    // The bevel goes deeper than the thread, which runs out over it.
    const bevelled = between((r) => Math.max(0, r - 1.5), 10);
    expectCut(cutOf(part, 'Outside'), M4, [M4_CORE - 1.5, 'free', 4, 'shut'], bevelled);
    const small = { diameter: 1.6, pitch: 0.35, hole: 1.25 };
    expectCut(cutOf(part, 'Socket thread'), small, [0, 'free', 2, 'shut'], between(0, 10));
    const cut = threadsCut(part.facts).reduce((sum, t) => sum + t.volume, 0);
    expect(part.facts.volumeMm3).toBeCloseTo(plain.facts.volumeMm3 + cut, 1);
    // Its drawing is worked out from the part as it was before: that file is kept too.
    const [before, after] = await Promise.all([part.plain!, part.step].map((file) => builder.read(file, () => []))); // prettier-ignore
    expect(before!.shape.others).toEqual([]);
    expect(before!.shape.volumeMm3).toBeCloseTo(plain.facts.volumeMm3, 1);
    expect(after!.shape.volumeMm3).toBeCloseTo(part.facts.volumeMm3, 1);
  });

  it('as each end of a shaft wants it: out into the air, up to a head, flush with a neck', async () => {
    const [first, second, third, last, askew] = await Promise.all([
      built([
        spun('Shaft', [[0, 0], [0, 2], [5, 2], [5, 3.5], [6.5, 3.5], [6.5, 1.8], [9, 1.8], [9, 2], [13.5, 2], [14, 1.5], [14, 0]]), // prettier-ignore
        thread('Flat', '-X', M4, 5),
        thread('Bevel', '+X', M4, 5),
      ]),
      built([
        spun('Shaft', [[0, 0], [0, 0.6], [2, 2], [6, 2], [6, 1.3], [9, 1.3], [9, 2], [14, 2], { through: [14 + Math.SQRT2, Math.SQRT2] }, [16, 0]]), // prettier-ignore
        thread('Cone', '-X', M4, 6),
        thread('Ball', '+X', M4, 4, { starts: 2, left: true }),
      ]),
      built([
        spun('Shaft', [[0, 0], [2.5, 2], [6, 2], [6, 1.3], [6.5, 1.3], [6.5, 3.5], [8, 3.5], [8, 2.5], { through: [8.5 - Math.SQRT1_2 / 2, 2.5 - Math.SQRT1_2 / 2] }, [8.5, 2], [12.7, 2], [12.7, 1.8], [14.7, 1.8], [14.7, 0]]), // prettier-ignore
        thread('Point', '-X', M4, 6),
        thread('Pin', '+X', M4, 4.2),
      ]),
      built([
        spun('Shaft', [[0, 0], [0, 2], [5, 2], [5, 1.8], [8, 1.8], [8, 3.5], [10, 3.5], [10, 2], [15, 2], [15, 0]]), // prettier-ignore
        { do: 'cut', name: 'Pin hole', plane: 'XY', outline: { shape: 'circle', at: [6.1, 0], diameter: 0.8 }, from: -5, to: 5 }, // prettier-ignore
        { do: 'round', name: 'End', edges: [{ pick: 'face', face: '+X' }], radius: 0.6 },
        thread('Holed neck', '-X', M4, 5),
        thread('Rounded', '+X', M4, 4),
      ]),
      // A post on a slope, threaded down to where its middle meets that.
      built([
        pulled('Wedge', 'XZ', { shape: 'points', points: [[-5, 0], [5, 0], [5, 3], [-5, 1.6]] }, -4, 4), // prettier-ignore
        pulled('Post', 'XY', { shape: 'circle', diameter: 4 }, 1, 9),
        thread('Down', '+Z', M4, 6.7),
      ]),
    ]);
    // A tenth of a pitch before a head.
    expectCut(cutOf(first, 'Flat'), M4, [0, 'free', 5 - 0.07, 'shut'], between(0, 5));
    expectCut(cutOf(first, 'Bevel'), M4, [M4_CORE - 1.5, 'free', 5, 'flush'], between((r) => Math.max(0, r - 1.5), 6)); // prettier-ignore
    expect(cutOf(first, 'Bevel').at!.necks).toEqual([null, 3.6]);
    // Over a neck that is thinner than the core it runs out.
    const cone = (r: number) => ((r - 0.6) * 2) / 1.4;
    expectCut(cutOf(second, 'Cone'), M4, [cone(M4_CORE), 'free', 6, 'free'], between(cone, 6));
    const ball = (r: number) => 2 - Math.sqrt(4 - r * r);
    expectCut(cutOf(second, 'Ball'), { ...M4, starts: 2, left: true }, [ball(M4_CORE), 'free', 4, 'shut'], between(ball, 6)); // prettier-ignore
    // The relief before a head is too short to run out in: it goes on over it, as far as it can.
    const point = (r: number) => (r * 2.5) / 2;
    expectCut(cutOf(third, 'Point'), M4, [point(M4_CORE), 'free', 6.5 - 0.07, 'shut'], between(point, 6)); // prettier-ignore
    // And it stops before a rounded corner. A pin in front isn't counted, and stays as it is.
    expectCut(cutOf(third, 'Pin'), M4, [0, 'flush', 4.2 - 0.07, 'shut'], between(-2, 6));
    expect(cutOf(third, 'Pin').at!.necks).toEqual([3.6, null]);
    // SolidWorks puts a neck back that its groove wound over: only a plain one, with no hole in it.
    expectCut(cutOf(last, 'Holed neck'), M4, [0, 'free', 5 - 0.07, 'shut'], between(0, 5));
    const rounded = (r: number) => 0.6 - Math.sqrt(0.36 - Math.max(0, r - 1.4) ** 2);
    expectCut(cutOf(last, 'Rounded'), M4, [rounded(M4_CORE), 'free', 4, 'shut'], between(rounded, 5)); // prettier-ignore
    // It stops before the slope where that comes nearest: a little beyond the post, as far as its groove opens.
    const { surface, past } = grooveOf(M4);
    const stops = 9 - (2.3 + 0.14 * (surface + past)) - 0.07;
    const down = cutOf(askew, 'Down');
    expect(down.at!.to).toBeCloseTo(stops, 3);
    expectCut(down, M4, [0, 'free', down.at!.to, 'shut'], between(0, 9));
  });

  it('but for a turn that stays solid where the shaft gets thinner and nothing else is in the way, and says so', async () => {
    /** A bone screw with a core of 1.9, by what is between its head and its thread, and what is in front of that. */
    const screw = (shank: unknown[], tip = [[14, 0]], ...more: object[]) => [
      spun('Screw', [[0, 0], [0, 3], [2, 3], ...shank, [8, 2], [14, 2], ...tip]), // prettier-ignore
      ...more,
      thread('Thread', '+X', told('HB 4.0', '-X'), 6),
    ];
    const pilotOf = (wide: number) => [[14, wide / 2], [16, wide / 2], [16, 0]]; // prettier-ignore
    const round = (wide: number) => [[2, wide / 2], [8, wide / 2]]; // prettier-ignore
    const pin = { do: 'cut', name: 'Pin hole', plane: 'XY', outline: { shape: 'circle', at: [7, 0], diameter: 0.8 }, from: -2, to: 2 }; // prettier-ignore
    const flute = { do: 'cut', name: 'Flute', plane: 'YZ', outline: { shape: 'circle', at: [2.05, 0], diameter: 1.6 }, from: 4, to: 8 }; // prettier-ignore
    const corner = [[2, 1.3], [7.5, 1.3], { through: [7.5 + Math.SQRT1_2 / 2, 1.8 - Math.SQRT1_2 / 2] }, [8, 1.8]]; // prettier-ignore
    const cases: [object[], string | undefined, How][] = [
      [screw(round(1.9)), 'it is as wide as the core there. Make it 1.8 or 2 mm wide.', 'shut'],
      [screw(round(1.94)), 'it is nearly as wide as the core there. Make it 1.8 or 2 mm wide.', 'shut'], // prettier-ignore
      [screw(round(1.8)), undefined, 'free'],
      [screw(round(2)), undefined, 'flush'],
      [screw(corner), 'its corner is rounded there. Make it 1.8 mm wide or less, or the corner sharp.', 'shut'], // prettier-ignore
      [screw([[2, 1.7], [8, 1.3]]), 'it isn’t of one width there. Make it 1.8 mm wide or less, or of one width for 1.9 mm.', 'shut'], // prettier-ignore
      [screw(round(2.6), undefined, pin), 'a flute, a flat or a hole is cut into it there. Leave it plain for 1.9 mm, or make it 1.8 mm wide or less.', 'shut'], // prettier-ignore
      // Not deeper than a twentieth of a millimetre. SolidWorks would fill it when it puts the neck back.
      [screw(round(2.6), undefined, flute), 'a flute, a flat or a hole is cut into it there. Leave it plain for 1.9 mm, or make it 1.8 mm wide or less.', 'shut'], // prettier-ignore
      [screw([[7, 3], [7, 1.3], [8, 1.3]]), 'that part is only 1 mm long. Make it 1.9 mm long or more.', 'shut'], // prettier-ignore
      // A rounded edge before a neck as wide as the core: it gets thinner there all the same.
      [screw([[2, 0.95], [7.7, 0.95], [7.7, 1.7], { through: [8 - 0.3 * Math.SQRT1_2, 1.7 + 0.3 * Math.SQRT1_2] }]), 'it is as wide as the core there. Make it 1.8 or 2 mm wide.', 'shut'], // prettier-ignore
      // Up to its head it is as anybody would have it, whatever the corner of that is like: the shaft gets wider there.
      [screw([[8, 3]]), undefined, 'shut'],
      [screw([[7.5, 3], [7.5, 2.5], { through: [8 - Math.SQRT1_2 / 2, 2.5 - Math.SQRT1_2 / 2] }]), undefined, 'shut'], // prettier-ignore
      [screw([[7, 3]]), undefined, 'shut'],
      [[...[[6, 0, 2], [4.02, 2, 8], [4, 8, 14]].map(([wide, from, to]) => pulled(`To ${to}`, 'YZ', { shape: 'circle', diameter: wide }, from!, to!)), thread('Thread', '+X', told('HB 4.0', '-X'), 6)], undefined, 'shut'], // prettier-ignore
    ];
    const parts = await Promise.all(cases.map(([steps]) => built(steps)));
    parts.forEach((part, i) => {
      const own = cutOf(part, 'Thread');
      const [, why, how] = cases[i]!;
      expect(own.at!.ends).toEqual(['free', how]);
      expect(own.say).toBe(why && `The last turn of “Thread” stays solid where the shaft gets thinner: ${why}`); // prettier-ignore
    });

    const M4_HOLE = { diameter: 3.3, thread: M4 };
    const pins = [-3, 3].flatMap((x) => [pulled(`Neck ${x}`, 'XY', { shape: 'circle', at: [x, 0], diameter: 3.24 }, 2, 5), pulled(`Pin ${x}`, 'XY', { shape: 'circle', at: [x, 0], diameter: 4 }, 5, 8)]); // prettier-ignore
    const [pilot, slim, relief, mouth, pair] = await Promise.all([
      built(screw([[8, 3]], pilotOf(1.9))), // prettier-ignore
      built(screw([[8, 3]], pilotOf(1.8))), // prettier-ignore
      built([
        block(9, 9, 0, 6),
        hole('Hole', [0, 0], 6, 0, M4_HOLE),
        { do: 'cut', name: 'Relief', plane: 'XY', outline: { shape: 'circle', diameter: 4 }, from: 0, to: 2 }, // prettier-ignore
      ]),
      built([
        block(9, 9, 0, 6),
        hole('Hole', [0, 0], 6, 0, { ...M4_HOLE, counterbore: { diameter: 4, depth: 1 } }),
      ]),
      built([block(12, 6, 0, 2), ...pins, thread('Pins', '+Z', M4, 3, { at: [[-3, 0], [3, 0]] })]), // prettier-ignore
    ]);
    const { at, say } = cutOf(pilot, 'Thread');
    expect(at).toMatchObject({ from: 0.175, ends: ['shut', 'shut'] });
    expect(say).toBe('The first turn of “Thread” stays solid where the shaft gets thinner: it is as wide as the core there. Make it 1.8 or 2 mm wide.'); // prettier-ignore
    expect(cutOf(slim, 'Thread')).toMatchObject({ at: { from: 0, ends: ['free', 'shut'] } });
    expect(cutOf(slim, 'Thread')).not.toHaveProperty('say');
    expect(cutOf(relief, 'Hole thread').say).toBe('The last turn of the thread in “Hole” stays solid where the hole gets wider: it is as wide as the thread there. Make it 3.9 or 4.1 mm wide.'); // prettier-ignore
    // Two of one step say the same: a designer reads it once.
    const both = pair.facts.threads!.map((t) => t.cut && t.say);
    expect(both).toEqual(Array(2).fill('The last turn of “Pins” stays solid where the shaft gets thinner: it is nearly as wide as the core there. Make it 3.1 or 3.4 mm wide.')); // prettier-ignore
    // No screw would get into a hole whose first turn is solid.
    expect(threadsOf(mouth).get('Hole thread')).toMatchObject({ cut: false, why: 'close', say: 'In front of the thread the hole is 4 mm wide: as wide as the bottom of the thread. Make it 4.1 mm there, or more.' }); // prettier-ignore
  });

  it('flush with the shank of a partly threaded screw, its steep side to the head', async () => {
    const part = await (screw ??= built(SCREW));
    const cone = (r: number) => ((r - 0.7) * 2) / 1.3;
    const own = cutOf(part, 'Thread');
    expectCut(own, bone('HB 4.0'), [cone(0.95), 'free', 14, 'flush'], between(cone, 20));
    expect(own.at!.necks).toEqual([null, 2.6]);
    expect(own.mark).toEqual({ at: [20, 0, 0], long: 12 });
    // Cut through its middle. The head is to the left.
    const read = await builder.read(part.step, () => [{ right: [1, 0, 0], up: [0, 1, 0], cut: [0, 0, 0] }]); // prettier-ignore
    const leans = leansIn(read!.seen[0]!, (p) => p, { top: 2, crest: 0.1 });
    expect(leans.length).toBeGreaterThan(4);
    for (const [left, right] of leans) {
      expect(Math.abs(left - 5)).toBeLessThan(1);
      expect(Math.abs(right - 25)).toBeLessThan(1);
    }
  });

  it('also where the library takes nothing at first: a bevel just as deep as the thread', async () => {
    const form = { core: 4.6, crest: 0.16, slanted: 40, steep: 3, steepFaces: '+X', slantedRound: 0.26, steepRound: 0.16 }; // prettier-ignore
    const corners = [[0, 0], [0, 2.3], [0.7, 3], [4.59, 3], [4.59, 2.64], [6.59, 2.64], [6.59, 0]]; // prettier-ignore
    const pin = await turnedRod(corners);
    const found = findOn(pin, [spun('Pin', corners), thread('Thread', '-X', { diameter: 6, pitch: 1.31, form }, 4.59)]); // prettier-ignore
    Object.assign(asked, { most: [] });
    const [cut] = cutThreads(pin, found, PATIENT).facts as CutThread[];
    expect(asked.most).toEqual([0.9, 0.7]);
    const { core, crest, slanted: front, steep: back, slantedRound: frontRound, steepRound: backRound } = form; // prettier-ignore
    const own = { diameter: 6, pitch: 1.31, form: { core, crest, front, back, frontRound, backRound } }; // prettier-ignore
    expectCut(cut!, own, [0, 'free', 4.59, 'flush'], between((r) => Math.max(0, r - 2.3), 6.59)); // prettier-ignore
  });

  it('one outside and one inside a shaft, both from the part as it was before, each as if it were alone', async () => {
    const { getOC, makeCylinder } = await library();
    const steps = [
      pulled('Sleeve', 'YZ', { shape: 'circle', diameter: 5 }, 0, 12),
      { ...hole('Inside', [0, 0], 0, 12, { diameter: 3.3, thread: M4 }), plane: 'YZ' },
      thread('Outside', '+X', { diameter: 5, pitch: 0.8 }, 12),
    ];
    const [rod, drill] = [2.5, 1.65].map((radius) => makeCylinder(radius, 12, [0, 0, 0], [1, 0, 0])); // prettier-ignore
    const sleeve = rod!.cut(drill!);
    const found = findOn(sleeve, steps);
    const cutFrom = vi.spyOn(getOC().BRepAlgoAPI_Cut.prototype, 'SetArguments');
    const { facts } = cutThreads(sleeve, found, PATIENT);
    // Cut into what the first has left, the second would take ten times as long.
    expect(cutFrom.mock.calls.map(([parts]) => parts.First().IsSame(sleeve.wrapped))).toEqual([true, true]); // prettier-ignore
    cutFrom.mockRestore();
    expect(facts.map((t) => [t.name, t.cut])).toEqual([['Outside', true], ['Inside thread', true]]); // prettier-ignore
    const [outside, inside] = facts as CutThread[];
    const [M5, M4_IN] = [{ diameter: 5, pitch: 0.8 }, { ...M4, hole: 3.3 }]; // prettier-ignore
    const through = [0, 'free', 12, 'free'] as [number, How, number, How];
    expectCut(outside!, M5, through, between(0, 12));
    expectCut(inside!, M4_IN, through, between(0, 12));
    // What the second one took, and where, is told apart from what the first did.
    const [out, into] = [M5, M4_IN].map((t) => taken(t, through, between(0, 12)).middle);
    const middles = [[12 - out![0]!, out![1]!, -out![2]!], into!]; // prettier-ignore
    [outside!, inside!].forEach(({ middle }, i) =>
      middle.forEach((v, k) => expect(Math.abs(v - middles[i]![k]!)).toBeLessThan(0.004)),
    );
    // Less than a tenth of a millimetre is left between them. One of them says so, for both.
    expect([outside!.thin, inside!.thin]).toEqual([true, undefined]);
  });

  it('one inside a threaded shaft right after that, before others with fewer turns', async () => {
    const { makeBox, makeCylinder } = await library();
    const steps = [
      block(20, 8, 0, 3),
      ...[-6, 6].map((x) => pulled(`Post ${x}`, 'XY', { shape: 'circle', at: [x, 0], diameter: 5 }, 3, 9)), // prettier-ignore
      hole('Bore', [6, 0], 9, 0),
      hole('Beside', [0, 0], 3, 0),
      thread('Thread', '+Z', { diameter: 5, pitch: 0.8 }, 5, { at: [[6, 0], [-6, 0]] }), // prettier-ignore
    ];
    const posts = [-6, 6].map((x) => makeCylinder(2.5, 6, [x, 0, 3]));
    const drills = [makeCylinder(1.25, 9, [6, 0, 0]), makeCylinder(1.25, 9)];
    const whole = posts.reduce((part, post) => part.fuse(post), makeBox([-10, -4, 0], [10, 4, 3]));
    const part = drills.reduce((left, drill) => left.cut(drill), whole);
    expect(findOn(part, steps).map((t) => t.name)).toEqual(['Thread 1', 'Thread 2', 'Bore thread', 'Beside thread']); // prettier-ignore
  });

  it('the widest first of those round one line, and then the ones with fewer turns', async () => {
    // The wide one is cut off flush at both the others. SolidWorks winds on over those and puts them back, plain: a thread
    // that was there already would be filled.
    const corners = [[0, 0], [0, 1.25], [8, 1.25], [8, 2], [22, 2], [22, 1.5], [26, 1.5], [26, 0]]; // prettier-ignore
    const rod = await turnedRod(corners);
    const steps = [
      spun('Screw', corners),
      thread('Tip', '+X', M3, 2.5),
      thread('Shank', '-X', { diameter: 2.5, pitch: 0.45 }, 3, { skip: 4 }),
      thread('Wide', '-X', told('HB 4.0', '-X'), 14),
    ];
    const found = findOn(rod, steps);
    expect(found.map((t) => [t.name, t.why])).toEqual([['Wide', undefined], ['Tip', undefined], ['Shank', undefined]]); // prettier-ignore
    expect(found[0]!.places[0]).toMatchObject({ ends: [{ how: 'flush', neck: 2.5 }, { how: 'flush', neck: 3 }] }); // prettier-ignore
  });

  it('also where only the surface it is shown by has a hole: then as it comes back from its STEP file', async () => {
    const part = await built([
      spun('Shaft', [[0, 0], [0, 5], [14.54, 5], [16, 3.54], [16, 0]]), // prettier-ignore
      { do: 'cut', name: 'Keyway', plane: 'XZ', outline: { shape: 'slot', at: [11, 0], length: 6, width: 2, along: 'X' }, from: 4.1, to: 9 }, // prettier-ignore
      // The round end of the keyway just touches the side of the ring.
      ring(12.8, 14, 7.96),
      thread('Thread', '+X', { diameter: 10, pitch: 1.5 }, 10),
    ]);
    /** What is left of a stretch where another one is cut out of it. */
    const less = (all: [number, number][], [a, b]: [number, number]) => all.flatMap(([p, q]) => [[p, Math.min(q, a)], [Math.max(p, b), q]] as [number, number][]).filter(([p, q]) => q > p); // prettier-ignore
    const material: Material = (r, angle) => {
      const whole: [number, number][] = [[Math.max(0, r - 3.54), 16]];
      const shaft = r > 3.98 ? less(whole, [2, 3.2]) : whole;
      const [high, aside] = [r * Math.cos(angle), r * Math.sin(angle)];
      if (high < 4.1 || Math.abs(aside) > 1) return shaft;
      const half = 2 + Math.sqrt(1 - aside ** 2);
      return less(shaft, [5 - half, 5 + half]);
    };
    const core = grooveOf({ diameter: 10, pitch: 1.5 }).bottom;
    expectCut(cutOf(part, 'Thread'), { diameter: 10, pitch: 1.5 }, [core - 3.54, 'free', 10, 'shut'], material, 3.98); // prettier-ignore
  });

  it('also in a part whose rounded edges meet at corners that the library is less sure of than of any cut', async () => {
    /** A bent bar in fourteen straight pieces, by its two sides. */
    const side = (r: number) => Array.from({ length: 15 }, (_, i) => (i / 7 - 1) * 0.6).map((turn) => [r * Math.sin(turn), r * Math.cos(turn) - 22].map((v) => Number(v.toFixed(4)))); // prettier-ignore
    const part = await built([
      pulled('Bar', 'XY', { shape: 'points', points: [...side(18.5), ...side(25.5).reverse()] }, -5, 5), // prettier-ignore
      { do: 'round', name: 'Edges', edges: [{ pick: 'face', face: '+Z' }, { pick: 'face', face: '-Z' }], radius: 0.6 }, // prettier-ignore
      hole('Hole', [0, 0], 5, -5, { thread: { ...M3, depth: 2 } }),
    ]);
    expectCut(cutOf(part, 'Hole thread'), M3_IN, [0, 'free', 2, 'shut'], between(0, 10));
  });

  it('at the fifth try, if it takes that many: with other faces, and once with another tolerance', async () => {
    const { getOC, makeCylinder } = await library();
    const rod = makeCylinder(2, 6);
    const found = findOn(rod, [pulled('Rod', 'XY', { shape: 'circle', diameter: 4 }, 0, 6), thread('Thread', '-Z', M4, 2.5)]); // prettier-ignore
    const same = vi.spyOn(getOC().BRepAlgoAPI_Cut.prototype, 'SetFuzzyValue');
    Object.assign(asked, { most: [], isShort: (nth: number) => nth < 5 });
    const { facts, faults } = cutThreads(rod, found, PATIENT);
    asked.isShort = () => false;
    expect(facts).toMatchObject([{ cut: true }]);
    expect(faults).toEqual([]);
    expect(asked.most).toEqual([0.9, 0.7, 0.5, 0.8, 0.6]);
    expect(same.mock.calls).toEqual([[1e-4], [1e-4], [1e-4], [1e-5], [1e-4]]);
    same.mockRestore();
  });

  type Near = (
    part: Solid,
    places: object[],
  ) => (place: object) => { triangles: ArrayLike<number> };
  /** The surface that a thread is found by, near the only place it has. */
  const nearTo = async (part: Solid, [found]: FoundThread[]) => {
    const { surfaceNear } = await vi.importActual<{ surfaceNear: Near }>('../src/modules/designs/thread-places.mjs'); // prettier-ignore
    const [place] = found!.places;
    return surfaceNear(part, found!.places)(place!).triangles.length / 3;
  };

  it('also a square one with a hole across it, which the library gets wrong four times out of five', async () => {
    const { makeCylinder } = await library();
    const post = makeCylinder(2, 3.56, [0, 0, 0], [1, 0, 0]).cut(makeCylinder(0.54, 6, [1.08, 0, -3])); // prettier-ignore
    const form = { core: 3.5, crest: 0.24, slanted: 0, steep: 0 };
    const found = findOn(post, [
      pulled('Post', 'YZ', { shape: 'circle', diameter: 4 }, 0, 3.56),
      { do: 'cut', name: 'Wire hole', plane: 'XY', outline: { shape: 'circle', at: [1.08, 0], diameter: 1.08 }, from: -3, to: 3 }, // prettier-ignore
      thread('Thread', '-X', { diameter: 4, pitch: 0.6, form }, 2.56),
    ]);
    Object.assign(asked, { most: [] });
    const [cut] = cutThreads(post, found, PATIENT).facts as CutThread[];
    expect(cut).toMatchObject({ cut: true });
    expect(asked.most).toHaveLength(5);
    const own = { diameter: 4, pitch: 0.6, form: { core: 3.5, crest: 0.24, front: 0, back: 0 } };
    const besideTheHole: Material = (r, angle) => {
      const wide = Math.sqrt(Math.max(0, 0.54 ** 2 - (r * Math.cos(angle)) ** 2));
      return [[0, 1.08 - wide], [1.08 + wide, 3.56]]; // prettier-ignore
    };
    expectCut(cut!, own, [0, 'free', 2.56, 'shut'], besideTheHole);
  });

  it('without a close look at the barrel of a handle, which takes many seconds and tells nothing of it', async () => {
    const { draw, makeCylinder } = await library();
    const barrel = draw([0, 0]).lineTo([0, 9]).threePointsArcTo([60, 9], [30, 14]).lineTo([60, 0]);
    const drilled = makeCylinder(2.1, 14, [0, 0, 0], [1, 0, 0]);
    const part = barrel.close().sketchOnPlane('XY').revolve([1, 0, 0]).cut(drilled);
    const found = findOn(part, [
      spun('Handle', [[0, 0], [0, 9], { through: [30, 14] }, [60, 9], [60, 0]]), // prettier-ignore
      { ...hole('End', [0, 0], 0, 14, { diameter: 4.2, thread: { diameter: 5, pitch: 0.8, depth: 8 } }), plane: 'YZ' }, // prettier-ignore
    ]);
    // The barrel alone is some hundred thousand flat pieces.
    const near = await nearTo(part, found);
    expect(near).toBeGreaterThan(100);
    expect(near).toBeLessThan(5_000);
  });

  it('and with one at a piece round its line only, where that goes in through a large ball', async () => {
    const { draw, getOC, makeCylinder } = await library();
    /** A trial head, tapped from its side: a ball with a flat at one end. */
    const flat = [-14, Number(Math.sqrt(18 ** 2 - 14 ** 2).toFixed(4))];
    const head = draw([-14, 0]).lineTo(flat).threePointsArcTo([18, 0], [0, 18]).close().sketchOnPlane('XY').revolve([1, 0, 0]); // prettier-ignore
    const part = head.cut(makeCylinder(2.5, 11, [0, 0, 8]));
    const M6 = { diameter: 6, pitch: 1 };
    const found = findOn(part, [
      spun('Head', [[-14, 0], flat, { through: [0, 18] }, [18, 0]]), // prettier-ignore
      hole('Side', [0, 0], 19, 8, { diameter: 5, thread: { ...M6, depth: 6 } }),
    ]);
    expect(await nearTo(part, found)).toBeLessThan(40_000);
    const down = (r: number) => 19 - Math.sqrt(18 ** 2 - r ** 2);
    const [own] = cutThreads(part, found, PATIENT).facts as CutThread[];
    expect(own!.at!.from).toBeCloseTo(down(2.5), 2);
    expectCut(own!, { ...M6, hole: 5 }, [own!.at!.from, 'free', own!.at!.to, 'shut'], between(down, 40)); // prettier-ignore

    // The library can lose some of what it cuts out, and say nothing. Then the whole of the ball is looked at.
    const { prototype } = getOC().BRepAlgoAPI_Common;
    const setArguments = prototype.SetArguments;
    const less = part.cut(makeCylinder(20, 1, [-3, 0, 12], [1, 0, 0]));
    const cutOut = vi.spyOn(prototype, 'SetArguments').mockImplementation(function (
      this: Cut,
      parts,
    ) {
      parts.Clear();
      parts.Append(less.wrapped);
      setArguments.call(this, parts);
    });
    expect(await nearTo(part, found)).toBeGreaterThan(120_000);
    cutOut.mockRestore();
  });

  it('in every kind of hole, from the mouth or from the bottom of a counterbore', async () => {
    const [flat, tube, disc] = await Promise.all([
      built([
        block(40, 8, 0, 4),
        hole('Through', [-16, 0], 4, 0),
        hole('Short', [-8, 0], 4, 0.5, { thread: { ...M3, depth: 2.5 } }),
        hole('Blind', [0, 0], 4, 1),
        hole('Sunk', [8, 0], 4, 0, { countersink: { diameter: 4, angle: 90 } }),
        hole('Seat', [16, 0], 4, 0, { counterbore: { diameter: 5, depth: 1 }, thread: { ...M3, depth: 2 } }), // prettier-ignore
      ]),
      built([
        spun('Tube', [[-4, 4.4], [-4, 6], [4, 6], [4, 4.4]]), // prettier-ignore
        hole('Across', [0, 0], 8, -8),
      ]),
      // The stem stands beside the hole, and doesn't close it.
      built([
        pulled('Stem', 'XY', { shape: 'circle', diameter: 4 }, -9, 0),
        pulled('Disc', 'XY', { shape: 'circle', diameter: 14 }, 0, 4),
        hole('Hole', [4.5, 0], 4, 0, { thread: { ...M3, depth: 3 } }),
      ]),
    ]);
    const own = (name: string) => cutOf(flat, `${name} thread`);
    expectCut(own('Through'), M3_IN, [0, 'free', 4, 'free'], between(0, 4));
    expect(own('Through').volume).toBeCloseTo(-takenPerMm(M3_IN) * 4, 2);
    expect(own('Through').middle).toEqual([-16, 0, 2]);
    expect(own('Through').mark).toEqual({ at: [-16, 0, 4], long: 4 });
    expectCut(own('Short'), M3_IN, [0, 'free', 2.5, 'shut'], between(0, 4));
    expectCut(own('Blind'), M3_IN, [0, 'free', 2.95, 'shut'], between(0, 4));
    expectCut(own('Sunk'), M3_IN, [0.5, 'free', 4, 'free'], between((r) => Math.max(0, 2 - r), 4)); // prettier-ignore
    expectCut(own('Seat'), M3_IN, [1, 'free', 3, 'shut'], between(1, 4));
    // A tap has to stop before a floor, however far above it the thread ends.
    const isBlind = ({ at }: CutThread) => at!.blind;
    expect(['Short', 'Blind'].map((name) => isBlind(own(name)))).toEqual([true, true]);
    expect([...['Through', 'Seat'].map(own), cutOf(disc, 'Hole thread')].map(isBlind)).toEqual([undefined, undefined, undefined]); // prettier-ignore

    // Through both walls of a tube, and nothing between them. On a curved wall there is no edge for a mark.
    const across = cutOf(tube, 'Across thread');
    const walls = taken(M3_IN, [2, 'free', 14, 'free'], (r, angle) => {
      const [out, inner] = [6, 4.4].map((R) => Math.sqrt(R * R - (r * Math.sin(angle)) ** 2));
      return [[8 - out!, 8 - inner!], [8 + inner!, 8 + out!]]; // prettier-ignore
    });
    expect(across).toMatchObject({ mark: null, at: { ends: ['free', 'free'] } });
    expect(across.at!.from).toBeCloseTo(2, 3);
    expect(Math.abs(-across.volume / walls.volume - 1)).toBeLessThan(0.0015);
  });

  it('in a hole that only just doesn’t go through, and says how much is left at its rim', async () => {
    // Through the wall of a tube, 2.5 thick: as deep as that in its middle, the hole leaves 0.18 at its sides.
    const tube = (deep: number) => [
      { do: 'pull', name: 'Tube', plane: 'YZ', outline: { shape: 'circle', diameter: 20 }, from: 0, to: 12 }, // prettier-ignore
      { do: 'cut', name: 'Bore', plane: 'YZ', outline: { shape: 'circle', diameter: 15 }, from: 0, to: 12 }, // prettier-ignore
      { do: 'hole', name: 'Side hole', plane: 'XY', at: [[6, 0]], from: 10, to: 10 - deep, diameter: 3.3, thread: { diameter: 4, pitch: 0.7 } }, // prettier-ignore
    ];
    const [just, through, floored] = await Promise.all(
      [2.5, 3, 1.4].map(async (deep) => cutOf(await built(tube(deep)), 'Side hole thread').at!),
    );
    expect(just).toMatchObject({ blind: true, skin: expect.closeTo(0.176, 2), ends: ['free', 'shut'] }); // prettier-ignore
    expect(through).toMatchObject({ ends: ['free', 'free'] });
    expect([through!.blind, through!.skin]).toEqual([undefined, undefined]);
    // More than a millimetre is left here: a floor.
    expect([floored!.blind, floored!.skin]).toEqual([true, undefined]);
  });

  it('as one thread, where a hole is told to the middle of the part and mirrored', async () => {
    const corners = [0, 1, 2, 3, 4, 5].map((i) => [Math.cos, Math.sin].map((of) => Number(((10 / Math.sqrt(3)) * of((i * Math.PI) / 3)).toFixed(4)))); // prettier-ignore
    const [nut, tube, bar] = await Promise.all([
      built([
        pulled('Nut', 'XY', { shape: 'points', points: corners }, -2.5, 2.5),
        hole('Bore', [0, 0], 2.5, 0, { diameter: 5, thread: { diameter: 6, pitch: 1 }, countersink: { diameter: 6.4, angle: 120 } }), // prettier-ignore
        mirror('Other side', ['Bore'], 'XY'),
      ]),
      // Its two halves meet in the air.
      built([
        spun('Tube', [[-4, 4.4], [-4, 6], [4, 6], [4, 4.4]]), // prettier-ignore
        hole('Across', [0, 0], 8, 0),
        mirror('Other wall', ['Across'], 'XY'),
      ]),
      built([
        block(26, 14, -2, 2),
        hole('Half', [-8, 3], 2, 0),
        row('Halves', 'Half', 'X', 8, 3),
        mirror('Under', ['Halves'], 'XY'),
        // From the middle outwards.
        hole('Out', [0, -3], 0, 2),
        mirror('Down', ['Out'], 'XY'),
      ]),
    ]);
    expect(became(nut)).toEqual([['Bore thread', true]]);
    const sunk = (r: number) => Math.max(0, (3.2 - r) / Math.sqrt(3));
    const M6_IN = { diameter: 6, pitch: 1, hole: 5 };
    expectCut(cutOf(nut, 'Bore thread'), M6_IN, [sunk(3), 'free', 5 - sunk(3), 'free'], between(sunk, (r) => 5 - sunk(r))); // prettier-ignore

    expect(became(tube)).toEqual([['Across thread', true]]);
    const walls = taken(M3_IN, [2, 'free', 14, 'free'], (r, angle) => {
      const [out, inner] = [6, 4.4].map((R) => Math.sqrt(R * R - (r * Math.sin(angle)) ** 2));
      return [[8 - out!, 8 - inner!], [8 + inner!, 8 + out!]]; // prettier-ignore
    });
    expect(Math.abs(-cutOf(tube, 'Across thread').volume / walls.volume - 1)).toBeLessThan(0.0015);

    // The row stays a row: each of its holes is lengthened as the first is.
    expect(became(bar)).toEqual([['Out thread', true], ['Half thread', true], ['Halves threads', true]]); // prettier-ignore
    expectCut(cutOf(bar, 'Half thread'), M3_IN, [0, 'free', 4, 'free'], between(0, 4));
    expect(cutOf(bar, 'Halves threads').volume).toBeCloseTo(2 * cutOf(bar, 'Half thread').volume, 2); // prettier-ignore
    const out = cutOf(bar, 'Out thread');
    expectCut(out, M3_IN, [0, 'free', 4, 'free'], between(0, 4));
    expect(out).toMatchObject({ at: { on: [0, -3, -2], way: [0, 0, 1] }, mark: { at: [0, -3, -2], long: 4 } }); // prettier-ignore
  });

  it('from its open end, where a hole is told from its floor', async () => {
    const part = await built([
      block(40, 8, 0, 6),
      hole('Up', [-15, 0], 2, 6),
      // As long from there as it is told, and told to go on over the top.
      hole('Short', [-8, 0], 1, 8, { thread: { ...M3, depth: 2 } }),
      hole('Shut', [-1, 0], 1, 5),
      hole('Gone', [6, 0], 6, 0),
      { do: 'cut', name: 'Bore', plane: 'XY', outline: { shape: 'circle', at: [6, 0], diameter: 4 }, from: -1, to: 8 }, // prettier-ignore
    ]);
    expectCut(cutOf(part, 'Up thread'), M3_IN, [0, 'free', 3.95, 'shut'], between(0, 6));
    expect(cutOf(part, 'Up thread')).toMatchObject({ at: { on: [-15, 0, 6], way: [0, 0, -1] }, mark: { at: [-15, 0, 6], long: 4 } }); // prettier-ignore
    expectCut(cutOf(part, 'Short thread'), M3_IN, [2, 'free', 4, 'shut'], between(2, 8));
    const all = threadsOf(part);
    expect(all.get('Shut thread')).toMatchObject({ cut: false, why: 'no_room' });
    expect(all.get('Shut thread')).not.toHaveProperty('say');
    expect(all.get('Gone thread')).toMatchObject({ cut: false, why: 'no_room', mark: null, say: 'Nothing is left of this hole’s wall: another step took it away.' }); // prettier-ignore
  });

  it('with its steep side where that is told, from whichever end its hole is told', async () => {
    const form = { crest: 0.2, slanted: 30, steep: 4, steepFaces: '+Z', slantedRound: 0.2, steepRound: 0.1 }; // prettier-ignore
    const inHole = { diameter: 3.4, thread: { diameter: 5, pitch: 1.5, form } };
    const steps = [
      pulled('Low', 'XY', { shape: 'rectangle', at: [-6, 0], length: 12, width: 20 }, 0, 8),
      pulled('High', 'XY', { shape: 'rectangle', at: [6, 0], length: 12, width: 20 }, 3, 11),
      hole('Mouth', [-6, 5], 8, 3, inHole),
      hole('Floor', [-6, -5], 3, 8, inHole),
      // The part is higher here: so this one is open where it is told from.
      row('Row', 'Floor', 'X', 12, 2),
    ];
    const part = await built(steps);
    const [mouth, floor, copy] = ['Mouth thread', 'Floor thread', 'Row threads 1'].map((name) => cutOf(part, name)); // prettier-ignore
    expect(mouth!.at).not.toHaveProperty('fromFloor');
    expect(floor!.at).toMatchObject({ on: [-6, -5, 8], way: [0, 0, -1], fromFloor: true });
    expect(copy!.at).toMatchObject({ on: [6, -5, 3], way: [0, 0, 1] });
    expect(copy!.at).not.toHaveProperty('fromFloor');

    // From whichever end it is told, it is the same thread.
    expect(floor!.volume).toBeCloseTo(mouth!.volume, 2);
    floor!.middle.forEach((v, k) => expect(v + [0, 10, 0][k]!).toBeCloseTo(mouth!.middle[k]!, 2)); // prettier-ignore

    // On the finished part the upper side of each ridge is the steep one, and in what SolidWorks is told to draw.
    const { seen } = (await builder.read(part.step, () => [5, -5].map((y) => ({ right: [1, 0, 0], up: [0, 0, 1], cut: [0, y, 0] }))))!; // prettier-ignore
    const { sizes, steps: told } = named(steps);
    const list = threadsForSolidWorks({ sizes, steps: told, solid: solved(steps).steps }, part.facts); // prettier-ignore
    const all = [['Mouth thread', -6, seen[0]!], ['Floor thread', -6, seen[1]!], ['Row threads 1', 6, seen[1]!]] as const; // prettier-ignore
    for (const [name, x, view] of all) {
      const leans = leansIn(view, ([at, z]) => [z, Math.abs(at - x)], { top: 1.7, crest: 0.2 });
      expect(leans.length, name).toBeGreaterThan(2);
      for (const [under, over] of leans) {
        expect(Math.abs(under - 30), name).toBeLessThan(1);
        expect(Math.abs(over - 4), name).toBeLessThan(1);
      }
      const own = list.find((t) => t.name === name)!;
      if (own.do !== 'thread' || !own.cut) throw new Error(`${name} is not told`);
      const walls = own.cut.profile.pieces.flatMap((p) => {
        if (!('line' in p)) return [];
        const [[a, z], [b, w]] = p.line;
        const lean = (Math.atan(Math.abs((w - z) / (b - a))) * 180) / Math.PI;
        return lean > 1 && lean < 89 ? [{ high: (z + w) / 2, lean }] : [];
      });
      // Of a groove, the lower wall is the upper side of the ridge below it.
      const leaning = walls.sort((a, b) => a.high - b.high).map((w) => w.lean);
      expect(leaning, name).toEqual([expect.closeTo(4, 3), expect.closeTo(30, 3)]);
    }
  });

  it('each with its own groove, where a hole is told from its floor and its mirror image isn’t', async () => {
    const { makeBox, makeCylinder } = await library();
    // Only its two radii tell one side from the other: what the two threads take is the same to a thousandth.
    const form = { crest: 0.1, slanted: 30, steep: 30, steepFaces: '+Z', slantedRound: 0.08, steepRound: 0.04 }; // prettier-ignore
    // Two shelves on a wall, and each has a thread that goes down from its top.
    const steps = [
      block(8, 18, 0, 7.5),
      hole('Hole', [0, 5], 2.5, 7.5, { thread: { ...M3, depth: 2, form } }),
      mirror('Under', ['Hole'], 'XY'),
    ];
    const wall = makeBox([-4, -1, -12], [4, 0, 7.5]);
    const shelves = [[0, 7.5], [-12, -2.5]].map(([from, to]) => makeBox([-4, 0, from!], [4, 9, to!])); // prettier-ignore
    const drills = [2.5, -7.5].map((z) => makeCylinder(1.25, 5, [0, 5, z]));
    const part = drills.reduce((left, drill) => left.cut(drill), shelves.reduce((all, shelf) => all.fuse(shelf), wall)); // prettier-ignore
    Object.assign(asked, { most: [] });
    const { facts } = cutThreads(part, findOn(part, steps), PATIENT);
    expect(facts.map((t) => t.cut && [t.name, t.at!.on, t.at!.way, t.at!.fromFloor])).toEqual([
      ['Hole thread', [0, 5, 7.5], [0, 0, -1], true],
      ['Under thread', [0, 5, -2.5], [0, 0, -1], undefined],
    ]);
    expect(asked.most).toHaveLength(2);
  });

  it('on two widths of one line, each up to where the other begins', async () => {
    const M5 = { diameter: 5, pitch: 0.8 };
    const stud = (more: object = {}) => [
      spun('Stud', [[0, 0], [0, 2.5], [5, 2.5], [5, 2], [10, 2], [10, 0]]), // prettier-ignore
      thread('Wide', '-X', { ...M5, ...more }, 5),
      thread('Narrow', '+X', { ...M4, ...more }, 5),
    ];
    const [cut, marked, bore, screw] = await Promise.all([
      built(stud()),
      built(stud({ onlyMark: true })),
      built([
        block(9, 9, 0, 8),
        hole('Wide', [0, 0], 8, 4, { diameter: 4.2, thread: M5 }),
        hole('Narrow', [0, 0], 4, 0, { diameter: 3.3, thread: M4 }),
      ]),
      // A locking screw: a thread with two starts on its head, and a bone thread right up to that.
      built([
        spun('Screw', [[0, 0], [0, 2.4], [0.4, 2.75], [3, 2.75], [3, 1.75], [12, 1.75], [13, 0.8], [13, 0]]), // prettier-ignore
        thread('Head thread', '-X', { diameter: 5.5, pitch: 0.75, starts: 2 }, 3),
        thread('Thread', '+X', told('HA 3.5', '-X'), 10),
      ]),
    ]);
    // Over the narrow end the wide one runs out. The narrow one stops before the step.
    expectCut(cutOf(cut, 'Wide'), M5, [0, 'free', 5, 'free'], between(0, 5));
    expectCut(cutOf(cut, 'Narrow'), M4, [0, 'free', 4.93, 'shut'], between(0, 5));
    expect(became(marked)).toEqual([['Wide', 'asked'], ['Narrow', 'asked']]); // prettier-ignore
    expectCut(cutOf(bore, 'Wide thread'), { ...M5, hole: 4.2 }, [0, 'free', 3.92, 'shut'], between(0, 4)); // prettier-ignore
    expectCut(cutOf(bore, 'Narrow thread'), { ...M4, hole: 3.3 }, [0, 'free', 4, 'free'], between(0, 4)); // prettier-ignore
    expect(cutOf(screw, 'Head thread').at!.ends).toEqual(['free', 'free']);
    const cone = (r: number) => (r - 0.8) / 0.95;
    expectCut(cutOf(screw, 'Thread'), bone('HA 3.5'), [cone(1.2), 'free', 9.875, 'shut'], between(cone, 10)); // prettier-ignore
  });

  it('over a circlip’s ring and through a narrow counterbore, both less deep than the thread', async () => {
    const [shaft, plate] = await Promise.all([
      built([
        spun('Shaft', [[0, 0], [0, 3], [10, 3], [10, 0]]), // prettier-ignore
        ring(8.2, 9, 5.7),
        thread('Thread', '+X', { diameter: 6, pitch: 1 }, 6),
      ]),
      // The counterbore on the other side is as narrow.
      built([
        block(9, 9, -3, 3),
        hole('Hole', [0, 0], 3, 0, { diameter: 3.3, counterbore: { diameter: 3.8, depth: 1 }, thread: M4 }), // prettier-ignore
        mirror('Other side', ['Hole'], 'XY'),
      ]),
    ]);
    expectCut(cutOf(shaft, 'Thread'), { diameter: 6, pitch: 1 }, [0, 'free', 6, 'shut'], (r) => (r < 2.85 ? [[0, 10]] : [[0, 1], [1.8, 10]]), 2.85); // prettier-ignore
    expectCut(cutOf(plate, 'Hole thread'), { ...M4, hole: 3.3 }, [0, 'free', 6, 'free'], (r) => (r < 1.9 ? [[1, 5]] : [[0, 6]]), 1.9); // prettier-ignore
  });

  /** How far round the line it is from the nearest of so many alike, which stand evenly round it, the first of them at 0. */
  const besideNearest = (angle: number, count: number) => {
    const share = (angle * count) / (2 * Math.PI);
    return ((share - Math.round(share)) * 2 * Math.PI) / count;
  };

  it('where slots or flutes run along it, on what is left between them', async () => {
    const M20 = { diameter: 20, pitch: 1 };
    const [collet, reamer] = await Promise.all([
      built([
        spun('Collet', [[0, 6], [0, 10], [13, 10], [13, 6]]), // prettier-ignore
        { do: 'cut', name: 'Slot', plane: 'YZ', outline: { shape: 'rectangle', at: [8, 0], length: 8, width: 0.6 }, from: -1, to: 11 }, // prettier-ignore
        { do: 'repeat_circle', name: 'Slots', of: 'Slot', axis: 'X', count: 4, angle: 360 },
        thread('Thread', '-X', M20, 5),
      ]),
      built([
        spun('Reamer', [[0, 0], [0, 2], [9, 2], [9, 0]]), // prettier-ignore
        { do: 'cut', name: 'Flute', plane: 'YZ', outline: { shape: 'circle', at: [2.1, 0], diameter: 1.8 }, from: -1, to: 8 }, // prettier-ignore
        { do: 'repeat_circle', name: 'Flutes', of: 'Flute', axis: 'X', count: 3, angle: 360 },
        thread('Thread', '-X', M4, 5),
      ]),
    ]);
    const isSlot = (r: number, angle: number) => Math.abs(r * Math.sin(besideNearest(angle, 4))) < 0.3; // prettier-ignore
    expectCut(cutOf(collet, 'Thread'), M20, [0, 'free', 5, 'shut'], (r, angle) => (isSlot(r, angle) ? [] : [[0, 13]])); // prettier-ignore
    const isFlute = (r: number, angle: number) => {
      const beside = besideNearest(angle, 3);
      return Math.hypot(r * Math.cos(beside) - 2.1, r * Math.sin(beside)) < 0.9;
    };
    expectCut(cutOf(reamer, 'Thread'), M4, [0, 'free', 5, 'shut'], (r, angle) => (isFlute(r, angle) ? [] : [[0, 9]])); // prettier-ignore
  });

  it('on the lands of a tap, though less than a third of its wall is left', async () => {
    const M6 = { diameter: 6, pitch: 1 };
    const tap = await built([
      spun('Tap', [[0, 0], [0, 2], [2, 3], [9, 3], [9, 2.4], [14, 2.4], [14, 0]]), // prettier-ignore
      { do: 'cut', name: 'Flute', plane: 'YZ', outline: { shape: 'points', points: [[1.4, -0.8], [6, -3.6], [6, 3.6], [1.4, 0.8]] }, from: -1, to: 9 }, // prettier-ignore
      { do: 'repeat_circle', name: 'Flutes', of: 'Flute', axis: 'X', count: 4, angle: 360 },
      thread('Thread', '-X', M6, 6),
    ]);
    const isLand = (r: number, angle: number) => {
      const beside = besideNearest(angle, 4);
      const [high, aside] = [r * Math.cos(beside), r * Math.sin(beside)];
      return Math.abs(aside) > 0.8 + ((high - 1.4) * 2.8) / 4.6;
    };
    const point = (r: number) => Math.max(0, 2 * (r - 2));
    expectCut(cutOf(tap, 'Thread'), M6, [point(grooveOf(M6).bottom), 'free', 6, 'shut'], (r, angle) => (isLand(r, angle) ? [[point(r), 9]] : [])); // prettier-ignore
  });

  it('beside a saw cut or a keyway, where it breaks no wall: but where it does, that is seen beside them too', async () => {
    const [M6, M10] = [{ diameter: 6, pitch: 1 }, { diameter: 10, pitch: 1.5 }]; // prettier-ignore
    const rod = (wide: number, long: number) => pulled('Rod', 'YZ', { shape: 'circle', diameter: wide }, 0, long); // prettier-ignore
    const [split, keyed] = await Promise.all([
      built([rod(6, 13), slot('Saw cut', 10, 1, -4, 4), thread('Thread', '-X', M6, 6)]),
      built([rod(10, 18), slot('Keyway', 15, 3, 3.2, 6), thread('Thread', '-X', M10, 7)]),
    ]);
    expectCut(cutOf(split, 'Thread'), M6, [0, 'free', 6, 'shut'], (r, angle) => (Math.abs(r * Math.cos(angle)) < 0.5 ? [] : [[0, 13]])); // prettier-ignore
    expectCut(cutOf(keyed, 'Thread'), M10, [0, 'free', 7, 'shut'], (r, angle) => (r * Math.sin(angle) > 3.2 && Math.abs(r * Math.cos(angle)) < 1.5 ? [] : [[0, 18]])); // prettier-ignore
    for (const own of [split, keyed]) expect(cutOf(own, 'Thread')).not.toHaveProperty('thin');

    const { makeBox, makeCylinder } = await library();
    /** Such a rod with a saw cut, and a bore along it, so wide and so far from its middle. */
    const bored = (wide: number, aside: number) => {
      const bore = makeCylinder(wide / 2, 13, [0, 0, aside], [1, 0, 0]);
      const part = makeCylinder(3, 13, [0, 0, 0], [1, 0, 0]).cut(makeBox([-1, -4, -0.4], [10, 4, 0.4])).cut(bore); // prettier-ignore
      const steps = [rod(6, 13), slot('Saw cut', 10, 8, -0.4, 0.4), thread('Thread', '-X', M6, 6)];
      const [own] = findOn(part, steps);
      return own!.why ?? own!.places[0]!.should!.isThin;
    };
    expect(bored(1, 1.4)).toBe(false);
    expect(bored(1, 1.8)).toBe(true);
    expect(bored(1, 2.3)).toBe('wall');
  });

  it('beside a slot that isn’t cut towards the middle, and in a hole that is partly outside its plate: neither has a lip', async () => {
    const { makeBox, makeCylinder } = await library();
    const isWhole = [{ places: [{ should: { isBare: false, isThin: false } }] }];
    const M12 = { diameter: 12, pitch: 1.75 };
    const rod = makeCylinder(6, 20, [0, 0, 0], [1, 0, 0]).cut(makeBox([-1, 2, 2], [21, 4, 7]));
    expect(findOn(rod, [pulled('Rod', 'YZ', { shape: 'circle', diameter: 12 }, 0, 20), thread('Thread', '-X', M12, 9)])).toMatchObject(isWhole); // prettier-ignore
    const plate = makeBox([-7, -1, 0], [7, 13, 6]).cut(makeCylinder(1.65, 6));
    expect(findOn(plate, [block(14, 12, 0, 6), hole('Hole', [0, 0], 6, 0, { diameter: 3.3, thread: M4 })])).toMatchObject(isWhole); // prettier-ignore
  });

  it('without a crumb that comes loose beside a slot, and is no piece of the part', async () => {
    const back = { core: 4.52, crest: 0.22, slanted: 20, steep: -8, steepFaces: '-X' };
    const post = await built([
      pulled('Base', 'YZ', { shape: 'circle', diameter: 8 }, -2, 0),
      pulled('Post', 'YZ', { shape: 'circle', diameter: 5 }, 0, 4),
      { do: 'cut', name: 'Split', plane: 'YZ', outline: { shape: 'rectangle', length: 1, width: 6 }, from: 2, to: 5 }, // prettier-ignore
      thread('Thread', '+X', { diameter: 5, pitch: 0.55, form: back }, 3.4, { starts: 3 }),
    ]);
    const own = { diameter: 5, pitch: 0.55, starts: 3, form: { core: 4.52, crest: 0.22, front: 20, back: -8 } }; // prettier-ignore
    expectCut(cutOf(post, 'Thread'), own, [0, 'free', 3.4, 'shut'], (r, angle) => [[Math.abs(r * Math.cos(angle)) < 0.5 ? 2 : 0, 6]]); // prettier-ignore
  });

  it('though the first sum was off: it is made once more, and more finely, before a cut is thrown away', async () => {
    const { makeCylinder } = await library();
    const rod = makeCylinder(2, 6);
    const found = findOn(rod, [pulled('Rod', 'XY', { shape: 'circle', diameter: 4 }, 0, 6), thread('Thread', '-Z', M4, 2.5)]); // prettier-ignore
    const [own] = found[0]!.places;
    own!.should!.volume *= 1.01;
    Object.assign(asked, { most: [], finer: [] });
    expect(cutThreads(rod, found, PATIENT)).toMatchObject({ facts: [{ cut: true }], faults: [] });
    expect(asked).toMatchObject({ most: [0.9], finer: [3] });
  });

  it('each with its own middle, where two holes of one step are open to opposite sides', async () => {
    const open = (name: string, x: number) => ({ do: 'cut', name, plane: 'XY', outline: { shape: 'rectangle', at: [x, 0], length: 3, width: 1 }, from: 0, to: 4 }); // prettier-ignore
    const part = await built([
      block(20, 8, 0, 4),
      { ...hole('Pair', [0, 0], 4, 0), at: [[-6, 0], [6, 0]] }, // prettier-ignore
      open('Left slot', -8.5),
      open('Right slot', 8.5),
    ]);
    [-6, 6].forEach((x, i) => {
      const isOpen = (r: number, angle: number) => Math.abs(r * Math.sin(angle)) < 0.5 && x * Math.cos(angle) > 0; // prettier-ignore
      const material: Material = (r, angle) => (isOpen(r, angle) ? [] : [[0, 4]]);
      const own = cutOf(part, `Pair thread ${i + 1}`);
      expectCut(own, M3_IN, [0, 'free', 4, 'free'], material);
      const { middle } = taken(M3_IN, [0, 'free', 4, 'free'], material);
      const at = [x + middle[1]!, -middle[2]!, 4 - middle[0]!];
      own.middle.forEach((v, k) => expect(Math.abs(v - at[k]!)).toBeLessThan(0.004));
    });
  });

  it('on a shaft with a flat, where all hangs on the side it begins on', async () => {
    const part = await built([
      spun('Shaft', [[0, 0], [0, 2], [10, 2], [10, 0]]), // prettier-ignore
      { do: 'cut', name: 'Flat', plane: 'XY', outline: { shape: 'rectangle', length: 40, width: 40 }, from: 0.5, to: 5 }, // prettier-ignore
      thread('Left-handed', '-X', M4, 3.5, { left: true }),
      thread('Right-handed', '+X', M4, 3.5),
    ]);
    // It is counted round the line from +Y on, as a screw that goes in along it is turned.
    const flat = (way: number): Material => (r, angle) => (way * r * Math.sin(angle) < 0.5 ? [[0, 10]] : []); // prettier-ignore
    expectCut(cutOf(part, 'Left-handed'), { ...M4, left: true }, [0, 'free', 3.5, 'shut'], flat(1));
    expectCut(cutOf(part, 'Right-handed'), M4, [0, 'free', 3.5, 'shut'], flat(-1));
  });

  it('where two of them cross, over a groove, and right up to a neck as wide as the core', async () => {
    const [ring, pin] = await Promise.all([
      built([
        pulled('Ring', 'XY', { shape: 'circle', diameter: 12 }, 0, 4),
        hole('Bore', [0, 0], 4, 0, { diameter: 6.75, thread: { diameter: 8, pitch: 1.25 } }),
        { ...hole('Side', [0, 2], 6.5, 0), plane: 'YZ', diameter: 1.6, thread: { diameter: 2, pitch: 0.4 } }, // prettier-ignore
      ]),
      built([
        spun('Pin', [[0, 0], [0, 2], [5, 2], [5, 1.62], [8, 1.62], [8, 2], [10, 2], [10, 1.4], [10.5, 1.4], [10.5, 2], [14, 2], [14, 0]]), // prettier-ignore
        thread('Thread', '-X', M4, 5),
        thread('Over a groove', '+X', M4, 5.5),
      ]),
    ]);
    /** Along a line so far to the side of a hole's middle: how far that is wide. */
    const half = (r: number, beside: number) => Math.sqrt(Math.max(0, r * r - beside * beside));
    const besideTheHole: Material = (r, angle) => {
      const wide = r * Math.cos(angle) > 0 ? half(0.8, r * Math.sin(angle)) : 0;
      return [[0, 2 - wide], [2 + wide, 4]]; // prettier-ignore
    };
    const bore = { diameter: 8, pitch: 1.25, hole: 6.75 };
    expectCut(cutOf(ring, 'Bore thread'), bore, [0, 'free', 4, 'free'], besideTheHole);
    // The second finds less there than if the first weren't.
    const side = cutOf(ring, 'Side thread');
    const alone = taken({ diameter: 2, pitch: 0.4, hole: 1.6 }, [0.5, 'free', side.at!.to, 'free'], (r, angle) => {
      const beside = r * Math.sin(angle);
      return [[6.5 - half(6, beside), 6.5 - half(3.375, beside)]];
    }); // prettier-ignore
    expect(-side.volume / alone.volume).toBeGreaterThan(0.9);
    expect(-side.volume / alone.volume).toBeLessThan(0.98);
    // Its groove would lie along the neck, but for a hair: SolidWorks can hang on that.
    expectCut(cutOf(pin, 'Thread'), M4, [0, 'free', 5 - 0.07, 'shut'], between(0, 5));
    expectCut(cutOf(pin, 'Over a groove'), M4, [0, 'free', 5.5, 'shut'], () => [[0, 3.5], [4, 6]]); // prettier-ignore
  });

  it('the way they wind in every copy, also in a mirror image', async () => {
    const [flat, bent] = await Promise.all([
      built([
        block(24, 14, -1, 1),
        hole('Hole', [8, 3], 1, -1),
        row('Row', 'Hole', 'Y', -6, 2),
        mirror('Other', ['Row'], 'YZ'),
        hole('Left', [4, 0], 1, -1, { thread: { ...M3, left: true } }),
        { do: 'repeat_circle', name: 'Ring', of: 'Left', axis: 'Z', count: 3, angle: 180 },
        // Countersunk on the other side too: that is one hole, and gets one thread.
        hole('Sunk', [0, -4], 1, -1, { countersink: { diameter: 3, angle: 90 } }),
        mirror('Under', ['Sunk'], 'XY'),
      ]),
      built([
        pulled('Bar', 'XY', { shape: 'band', radius: 20, bulges: '+Y', width: 4, length: 24 }, -2.5, 2.5), // prettier-ignore
        hole('Hole', [0, 0], 3, -3, { plane: 'XZ' }),
        { do: 'repeat_curve', name: 'Along', of: 'Hole', plane: 'XY', radius: 20, bulges: '+Y', spacing: 6.5, count: 3 }, // prettier-ignore
      ]),
    ]);
    /** How far each thread gets in a turn, by where it stands: below nothing when it is left-handed. */
    const winds = async ({ step }: Built) => {
      const read = await builder.read(step, () => []);
      const all = read!.shape.others.map(({ winds: own }) => own!);
      return new Map(all.map(({ on, pitch }) => [on.map((v) => v.toFixed(2)).join(), pitch]));
    };
    const [own, along] = await Promise.all([flat, bent].map(winds));
    const right = [[8, 3], [8, -3], [-8, 3], [-8, -3], [0, -4]]; // prettier-ignore
    const left = [[4, 0], [0, 4], [-4, 0]]; // prettier-ignore
    const pitchAt = ([x, y]: number[]) => [...own!].filter(([at]) => at.startsWith(`${x!.toFixed(2)},${y!.toFixed(2)},`)).map(([, p]) => p); // prettier-ignore
    for (const at of right) expect(new Set(pitchAt(at))).toEqual(new Set([0.5]));
    for (const at of left) expect(new Set(pitchAt(at))).toEqual(new Set([-0.5]));
    expect(flat.facts.threads!.map((t) => [t.name, t.cut && t.at !== null])).toEqual([
      ['Sunk thread', true],
      ['Left thread', true],
      ['Ring threads', false],
      ['Hole thread', true],
      ['Row threads', false],
      ['Other thread', true],
      ['Other threads', false],
    ]);
    expect([...along!.values()].every((pitch) => pitch === 0.5)).toBe(true);
    expect(new Set([...along!.keys()].map((at) => at.split(',')[0])).size).toBe(3);
    // Each copy takes as much as the first: the bar is as thick everywhere.
    expect(cutOf(bent, 'Along threads').volume).toBeCloseTo(2 * cutOf(bent, 'Hole thread').volume, 1); // prettier-ignore
  });

  it('with one groove for a row where the part gets thicker, and one of its own where a copy ends in another way', async () => {
    const wedge = (x: number) => 4 + x / 14;
    const [sloped, stepped, turned] = await Promise.all([
      built([
        pulled('Wedge', 'XZ', { shape: 'points', points: [[-14, 0], [14, 0], [14, 5], [-14, 3]] }, -4, 4), // prettier-ignore
        hole('Hole', [-9, 0], 6, -1),
        row('Row', 'Hole', 'X', 9, 3),
      ]),
      built([
        block(24, 8, 0, 3),
        pulled('Boss', 'XY', { shape: 'rectangle', at: [8, 0], length: 8, width: 8 }, -3, 0),
        hole('Hole', [-8, 0], 3, -1),
        row('Row', 'Hole', 'X', 8, 3),
      ]),
      // The first is told from its floor. The part is lower there, so its copy is open at that end, and shut at the other.
      built([
        pulled('Low', 'XY', { shape: 'rectangle', at: [-4, 0], length: 8, width: 8 }, 0, 4),
        pulled('High', 'XY', { shape: 'rectangle', at: [4, 0], length: 8, width: 8 }, 2, 6),
        hole('Hole', [-4, 0], 2, 4),
        row('Row', 'Hole', 'X', 8, 2),
      ]),
    ]);
    // Its highest place is over the last hole. The first one's groove begins there too.
    const highest = 6 - wedge(9 + 1.5);
    const at = (x: number) => taken(M3_IN, [highest, 'free', 6, 'free'], (r, angle) => [[6 - wedge(x + r * Math.cos(angle)), 6]]).volume; // prettier-ignore
    const first = cutOf(sloped, 'Hole thread');
    expect(first.at!.from).toBeCloseTo(highest, 3);
    expect(Math.abs(-first.volume / at(-9) - 1)).toBeLessThan(0.0015);
    const others = cutOf(sloped, 'Row threads');
    expect(others.at).toBeNull();
    expect(Math.abs(-others.volume / (at(0) + at(9)) - 1)).toBeLessThan(0.0015);

    expect(stepped.facts.threads!.map((t) => t.name)).toEqual(['Hole thread', 'Row threads 1', 'Row threads 2']); // prettier-ignore
    expectCut(cutOf(stepped, 'Row threads 1'), M3_IN, [0, 'free', 3, 'free'], between(0, 3));
    expectCut(cutOf(stepped, 'Row threads 2'), M3_IN, [0, 'free', 3.95, 'shut'], between(0, 6));
    expect(cutOf(stepped, 'Row threads 2')).toMatchObject({ of: 'Row threads', step: 'Row', at: { on: [8, 0, 3] } }); // prettier-ignore

    for (const [name, on, way] of [
      ['Hole thread', [-4, 0, 4], [0, 0, -1]],
      ['Row threads 1', [4, 0, 2], [0, 0, 1]],
    ] as const) {
      // prettier-ignore
      expectCut(cutOf(turned, name), M3_IN, [0, 'free', 1.95, 'shut'], between(0, 4));
      expect(cutOf(turned, name).at).toMatchObject({ on, way });
    }
  });

  it('begins on the side of its line that SolidWorks draws it on, whichever way it goes', async () => {
    // A cube with a post on each side. A thread that stops at both ends inside has its middle beside the line.
    const posts = ['+X', '-X', '+Y', '-Y', '+Z', '-Z'].map((face, i) => {
      const plane = { X: 'YZ', Y: 'XZ', Z: 'XY' }[face[1] as 'X' | 'Y' | 'Z'];
      const sign = face[0] === '+' ? 1 : -1;
      return [
        pulled(`Post ${face}`, plane, { shape: 'circle', diameter: 4 }, 0, sign * 8),
        thread(`Thread ${face}`, face, M4, 3, { skip: 1, ...(i % 2 && { left: true }) }),
      ];
    });
    const part = await built([block(6, 6, -3, 3), ...posts.flat()]);
    posts.forEach(([, step], i) => {
      const { name, face } = step as { name: string; face: string };
      const k = 'XYZ'.indexOf(face[1]!);
      const way = [0, 1, 2].map((n) => (n === k ? (face[0] === '+' ? -1 : 1) : 0));
      const side = k === 0 ? [0, 1, 0] : [1, 0, 0];
      const over = [0, 1, 2].map((n) => way[(n + 1) % 3]! * side[(n + 2) % 3]! - way[(n + 2) % 3]! * side[(n + 1) % 3]!); // prettier-ignore
      const t = { ...M4, left: i % 2 === 1 };
      const { middle } = taken(t, [1, 'shut', 4, 'shut'], between(0, 11));
      const own = cutOf(part, name);
      expectCut(own, t, [1, 'shut', 4, 'shut'], between(0, 11));
      expect(own.at).toMatchObject({ on: way.map((v) => -8 * v || 0), way: way.map((v) => v || 0), side }); // prettier-ignore
      const at = [0, 1, 2].map((n) => (middle[0]! - 8) * way[n]! + middle[1]! * side[n]! + middle[2]! * over[n]!); // prettier-ignore
      own.middle.forEach((v, n) => expect(Math.abs(v - at[n]!)).toBeLessThan(0.004));
      expect(Math.hypot(middle[1]!, middle[2]!)).toBeGreaterThan(0.05);
    });
  });
});

describe('a thread that can’t be cut stays a mark, and the part stands', () => {
  it('says why, and what would help', async () => {
    const [part, tube] = await Promise.all([
      built([
        block(30, 12, 0, 3.9),
        // Drilled it is within the plate, and its thread is wider than that is thick.
        { ...hole('Side', [-10, 1.95], 6, 0), plane: 'XZ', diameter: 3.3, thread: M4 },
        hole('Near', [2, 0], 3.9, 0),
        row('Nearer', 'Near', 'X', 3, 2),
        hole('Drawn', [-3, 3], 3.9, 0, { thread: { ...M3, onlyMark: true } }),
        pulled('Post', 'XY', { shape: 'circle', at: [12, 0], diameter: 4 }, 0, 9),
        { do: 'bevel', name: 'End', edges: [{ pick: 'face', face: '+Z' }], size: 0.38 },
        thread('Post thread', '+Z', M4, 3),
        // A wall stands beside its mouth, nearer than the thread is wide.
        pulled('Wall', 'XY', { shape: 'rectangle', at: [-14, -4], length: 2, width: 4 }, 0, 9),
        hole('Corner', [-11.7, -4], 3.9, 0),
        hole('Good', [-3, -3], 3.9, 0),
      ]),
      // Its bore is narrower than the bottom of the thread, and then wider.
      built([
        spun('Tube', [[0, 1.5], [0, 2], [10, 2], [10, 1.65], [5, 1.65], [5, 1.5]]), // prettier-ignore
        thread('Thin', '-X', M4, 3.5),
        thread('Spring', '+X', M4, 3.5),
      ]),
    ]);
    const all = threadsOf(part);
    expect(all.get('Corner thread')).toMatchObject({ cut: false, why: 'no_room' });
    expect(all.get('Side thread')).toMatchObject({ cut: false, why: 'wall' });
    const say = 'Two threads 3 mm wide need 3.1 mm from middle to middle. These are 3 mm apart.';
    expect(all.get('Near thread')).toMatchObject({ cut: false, why: 'wall', say });
    expect(all.get('Nearer threads')).toMatchObject({ cut: false, why: 'wall', mark: null, say });
    expect(all.get('Drawn thread')).toMatchObject({ cut: false, why: 'asked', mark: { at: [-3, 3, 3.9], long: 3.9 } }); // prettier-ignore
    // SolidWorks can hang on two faces that are nearly one.
    expect(all.get('Post thread')).toMatchObject({ cut: false, why: 'close', say: 'The bevel ends as deep as the thread, but for a hair. Make it 0.45 mm deep.' }); // prettier-ignore
    expect(all.get('Good thread')).toMatchObject({ cut: true });
    expect(all.get('Good thread')).not.toHaveProperty('thin');
    // Cut, with little left behind it; and cut through, which would leave a spring.
    expect(threadsOf(tube).get('Thin')).toMatchObject({ cut: true, thin: true });
    expect(threadsOf(tube).get('Spring')).toMatchObject({ cut: false, why: 'wall' });
  });

  it('beside a ring as deep as itself, and where something stands out of its wall', async () => {
    const rod = (wide: number) => built([
      spun('Rod', [[0, 0], [0, 1.75], [12, 1.75], [12, 0]]), // prettier-ignore
      ring(5, 6, wide),
      thread('Thread', '+X', told('HA 3.5', '-X'), 9),
    ]); // prettier-ignore
    /** Behind a short relief its shank is as wide as the core. */
    const bolt = (tip: number[][]) => built([
      spun('Bolt', [[0, 0], [0, 1.62], [3, 1.62], [3, 1.4], [3.6, 1.4], [3.6, 2], ...tip]),
      thread('Thread', '+X', M4, 5.4),
    ]); // prettier-ignore
    const [as, less, more, pinned, shank, pilot] = await Promise.all([
      rod(2.4),
      rod(2.3),
      rod(2.5),
      built([
        pulled('Rod', 'YZ', { shape: 'circle', diameter: 4 }, 0, 12),
        pulled('Pin', 'XY', { shape: 'circle', at: [8, 0], diameter: 1 }, 0, 4),
        thread('Before it', '-X', M4, 5),
        thread('Over it', '+X', M4, 6),
      ]),
      bolt([[9, 2], [9, 0]]), // prettier-ignore
      bolt([[9, 2], [9, 1.4], [9.6, 1.4], [9.6, 1.62], [12, 1.62], [12, 0]]), // prettier-ignore
    ]);
    expect(threadsOf(as).get('Thread')).toMatchObject({ cut: false, why: 'close', say: 'In one place within the thread the shaft is 2.4 mm wide: as wide as the bottom of the thread. Make it 2.3 mm there or less, or 2.5 mm or more.' }); // prettier-ignore
    for (const helped of [less, more]) expect(became(helped)).toEqual([['Thread', true]]);
    // It goes on over the relief, and stops before the shank. In front of it a pilot is no other thing.
    expectCut(cutOf(shank, 'Thread'), M4, [0, 'free', 5.93, 'shut'], between(0, 5.4));
    expectCut(cutOf(pilot, 'Thread'), M4, [-0.53, 'shut', 5.93, 'shut'], between(0, 5.4));
    for (const whole of [shank, pilot]) expect(cutOf(whole, 'Thread')).not.toHaveProperty('say');
    // The groove opens a little beyond the shaft, and would nick the pin all round.
    expect(became(pinned)).toEqual([['Before it', true], ['Over it', 'no_room']]); // prettier-ignore
    expect(threadsOf(pinned).get('Over it')).toMatchObject({ say: 'Something stands out of the shaft 3.5 mm from its right end, in the way of the thread. End the thread before it, or take it away.' }); // prettier-ignore
  });

  it('over a bore as wide as its core, also where that has eaten the end of its shaft', async () => {
    const bored = (wide: number) => built([
      spun('Screw', [[0, 0], [0, 3], [3, 3], [3, 2], [11, 2], [12, 1], [12, 0]]), // prettier-ignore
      { do: 'hole', name: 'Bore', plane: 'YZ', at: [[0, 0]], from: 0, to: 12, diameter: wide },
      thread('Thread', '+X', told('HB 4.0', '-X'), 9),
    ]); // prettier-ignore
    const [as, wider] = await Promise.all([1.9, 2.8].map(bored));
    const say = (wide: string) => `Too little is left inside the thread: its core is 1.9 mm wide, and the bore ${wide} mm. Make the bore narrower or the core wider.`; // prettier-ignore
    expect(threadsOf(as!).get('Thread')).toMatchObject({ cut: false, why: 'wall', say: say('1.9') }); // prettier-ignore
    // Its shaft is only 8.6 long now. The length it was told with isn't what is wrong.
    expect(threadsOf(wider!).get('Thread')).toMatchObject({ cut: false, why: 'wall', say: say('2.8') }); // prettier-ignore
  });

  it('through the lips of a slot that is wider below, and where a bore breaks into what slots leave of its shaft', async () => {
    const { makeBox, makeCylinder } = await library();
    /** What becomes of M12 on a rod with a slot along it, 2 wide at its mouth and so wide below that, under lips of 0.6. */
    const slotted = (below: number) => {
      const rod = makeCylinder(6, 20, [0, 0, 0], [1, 0, 0]).cut(makeBox([-1, -1, 3], [21, 1, 7])).cut(makeBox([-1, -below / 2, 3], [21, below / 2, 5.4])); // prettier-ignore
      const [own] = findOn(rod, [pulled('Rod', 'YZ', { shape: 'circle', diameter: 12 }, 0, 20), thread('Thread', '-X', { diameter: 12, pitch: 1.75 }, 9)]); // prettier-ignore
      return own!.why ?? own!.places[0]!.should!.isThin;
    };
    expect(slotted(2)).toBe(false);
    expect(slotted(3.2)).toBe('wall');

    // A clamping sleeve. At its mouth its bore is wider than the core of the thread, and no place is far from a slot.
    const sleeve = await built([
      spun('Sleeve', [[0, 9.8], [0, 10], [22, 10], [22, 7], [14, 7]]), // prettier-ignore
      { do: 'cut', name: 'Slot', plane: 'YZ', outline: { shape: 'rectangle', at: [10, 0], length: 20, width: 1 }, from: -1, to: 16 }, // prettier-ignore
      { do: 'repeat_circle', name: 'Slots', of: 'Slot', axis: 'X', count: 12, angle: 360 },
      thread('Thread', '-X', { diameter: 20, pitch: 1 }, 12),
    ]);
    expect(became(sleeve)).toEqual([['Thread', 'wall']]);
  });

  it('that would cut the tips off what a saw cut leaves: after one try, for any other would do the same', async () => {
    const { makeBox } = await library();
    // An anchor: its bore is wider than the core of the thread for half a turn.
    const corners = [[0, 2.55], [0, 3], [12, 3], [12, 1.5], [6, 1.5]]; // prettier-ignore
    const anchor = (await turnedRod(corners)).cut(makeBox([-1, -4, -0.4], [8, 4, 0.4]));
    const found = findOn(anchor, [spun('Anchor', corners), slot('Saw cut', 8, 8, -0.4, 0.4), thread('Thread', '-X', { diameter: 6, pitch: 1 }, 4)]); // prettier-ignore
    expect(found[0]!.why).toBeUndefined();
    Object.assign(asked, { most: [] });
    const { part, facts, faults } = cutThreads(anchor, found, PATIENT);
    expect([facts, faults]).toMatchObject([[{ cut: false, why: 'wall' }], []]);
    expect(part).toBe(anchor);
    expect(asked.most).toEqual([0.9]);
  });

  it('beside another one that it would break into, though their holes don’t', async () => {
    const { makeBox, makeCylinder } = await library();
    /** What is said of two M3 that pass each other at a right angle, so far from line to line, and the first so long. */
    const passing = (apart: number, long = 12) => {
      const [down, across] = [makeCylinder(1.25, 12), makeCylinder(1.25, 12, [apart, -6, 6], [0, 1, 0])]; // prettier-ignore
      const found = findOn(makeBox([-6, -6, 0], [10, 6, 12]).cut(down).cut(across), [
        block(20, 12, 0, 12),
        hole('Down', [0, 0], 12, 0, { thread: { ...M3, depth: long } }),
        { ...hole('Across', [apart, 6], 6, -6), plane: 'XZ' },
      ]);
      return found.map((t) => t.say ?? t.why);
    };
    const near = (apart: string) => Array(2).fill(`Two threads 3 mm wide need 3.1 mm from middle to middle. These are ${apart} mm apart.`); // prettier-ignore
    expect(passing(2.8)).toEqual(near('2.8'));
    expect(passing(3.1)).toEqual([undefined, undefined]);
    // The first ends before it comes so far. A little further on it would come near enough.
    expect(passing(2.8, 5)).toEqual([undefined, undefined]);
    expect(passing(2.8, 5.3)).toEqual(near('2.8'));
    // They are meant to cross.
    expect(passing(0)).toEqual([undefined, undefined]);

    /** The same of a sleeve with a thread outside and one inside, that one so far beside its middle. */
    const sleeve = (
      outside: object,
      wide: number,
      inside: { diameter: number; pitch: number },
      aside = 0,
    ) => {
      // prettier-ignore
      const drill = inside.diameter - inside.pitch;
      const part = makeCylinder(wide / 2, 8, [0, 0, 0], [1, 0, 0]).cut(makeCylinder(drill / 2, 8, [0, aside, 0], [1, 0, 0])); // prettier-ignore
      const found = findOn(part, [
        pulled('Sleeve', 'YZ', { shape: 'circle', diameter: wide }, 0, 8),
        { ...hole('Inside', [aside, 0], 0, 8, { diameter: drill, thread: inside }), plane: 'YZ' },
        thread('Outside', '+X', outside, 8),
      ]);
      return found.map((t) => t.say ?? t.why ?? t.places[0]!.should!.isThin);
    };
    const [M5, M6, M8] = [{ diameter: 5, pitch: 0.8 }, { diameter: 6, pitch: 1 }, { diameter: 8, pitch: 1.25 }]; // prettier-ignore
    const little = (core: string, inside: string) => Array(2).fill(`Too little is left between the two threads: the one outside has a core of ${core} mm, and the one inside it is ${inside}. Make the one outside wider or the one inside narrower.`); // prettier-ignore
    expect(sleeve(M6, 6, M5)).toEqual(little('4.92', '5 mm wide'));
    expect(sleeve(M5, 5, M4)).toEqual([true, false]);
    expect(sleeve(M8, 8, M6)).toEqual([false, false]);
    expect(sleeve(M8, 8, M5, 0.8)).toEqual(little('6.65', '5 mm wide, 0.8 mm beside its middle'));

    // Round a post in a recess there is only air, and the recess is no bore in the post.
    const [recess, post] = [makeCylinder(4.5, 6, [0, 0, 3]), makeCylinder(2, 6, [0, 0, 2])];
    const found = findOn(makeBox([-7, -7, 0], [7, 7, 9]).cut(recess).fuse(post), [
      block(14, 14, 0, 9),
      hole('Recess', [0, 0], 9, 3, { diameter: 9, thread: { diameter: 10, pitch: 1 } }),
      pulled('Post', 'XY', { shape: 'circle', diameter: 4 }, 2, 8),
      thread('Post thread', '+Z', M4, 4),
    ]);
    expect(found.map((t) => [t.name, t.why])).toEqual([['Post thread', undefined], ['Recess thread', undefined]]); // prettier-ignore
  });

  it('with its place, where it is one of a row and the others would be right', async () => {
    const plate = (from: number, spacing: number, ...more: object[]) => built([
      block(40, 8, 0, 3),
      hole('Hole', [from, 0], 3, 0),
      row('Row', 'Hole', 'X', spacing, 6),
      ...more,
    ]); // prettier-ignore
    const key = pulled('Key', 'XY', { shape: 'rectangle', at: [6.1, 0], length: 1, width: 1 }, 0, 1); // prettier-ignore
    const [one, two, all, keyed] = await Promise.all([
      plate(-16, 6.9),
      plate(-18.5, 7.4),
      plate(-16, 3),
      plate(-15, 4, key),
    ]);
    const said = (part: Built) => part.facts.threads!.map((t) => !t.cut && [t.why, t.say]);
    const both = (why: MarkedWhy, say: string) => [[why, say], [why, say]]; // prettier-ignore
    expect(said(one)).toEqual(both('wall', 'The one at X 18.5, Y 0 would break through the wall. Move it, or leave it out.')); // prettier-ignore
    expect(said(two)).toEqual(both('wall', 'The ones at X -18.5, Y 0 and X 18.5, Y 0 would break through the wall. Move them, or leave them out.')); // prettier-ignore
    // Each of them is too near the next one.
    expect(said(all)).toEqual(both('wall', 'Two threads 3 mm wide need 3.1 mm from middle to middle. These are 3 mm apart.')); // prettier-ignore
    expect(said(keyed)).toEqual(both('no_room', 'Something stands in the hole 2 mm from its mouth, in the way of the thread. End the thread before it, or take it away. That is at X 5, Y 0.')); // prettier-ignore
  });

  it('when a part has more turns than COAL cuts: shafts first, and then the fewest', async () => {
    const steps = [
      block(40, 10, 0, 5),
      hole('Hole', [-16, 0], 5, 0),
      row('Row', 'Hole', 'X', 6, 4),
      hole('Single', [8, 0], 5, 0),
      pulled('Rod', 'XY', { shape: 'circle', at: [15, 0], diameter: 3 }, 0, 65),
      thread('Long', '+Z', M3, 60),
    ];
    // Through the bar that is one hole of 84 turns, though it is sunk from both sides.
    const bar = [
      block(10, 10, -21, 21),
      hole('Deep', [0, 0], 21, -21, { countersink: { diameter: 3.5, angle: 90 } }),
      mirror('Under', ['Deep'], 'XY'),
    ];
    // Two rows of ninety turns each. The first has a hole at the edge, and leaves its turns to the other.
    const rows = [
      block(50, 14, 0, 3),
      hole('At the edge', [-23.5, 0], 3, 0),
      row('Edge row', 'At the edge', 'X', 3.35, 15),
      hole('Inside', [-22, 5], 3, 0),
      row('Inner row', 'Inside', 'X', 3.1, 15),
    ];
    // Ten turns, forty and a hundred and twenty. No time is given to cut any.
    const hurried = patientBuilder(1);
    const all = [];
    for (const own of [steps, bar, rows]) all.push(await built(own, hurried));
    expect(120 + 10 + 40).toBeGreaterThan(MOST_TURNS);
    expect(2 * 84).toBeGreaterThan(MOST_TURNS);
    expect(all.map(became)).toEqual([
      [
        ['Long', 'late'],
        ['Single thread', 'late'],
        ['Hole thread', 'many'],
        ['Row threads', 'many'],
      ],
      [['Deep thread', 'late']],
      [
        ['At the edge thread', 'wall'],
        ['Edge row threads', 'wall'],
        ['Inside thread', 'late'],
        ['Inner row threads', 'late'],
      ],
    ]);
  });

  it('and holes that no turns are left for aren’t looked at closely, which takes longest', async () => {
    const { makeCylinder } = await library();
    const steps = [
      pulled('Disc', 'XY', { shape: 'circle', diameter: 9 }, 0, 60),
      hole('Deep', [0, 0], 60, 0),
      thread('Long', '+Z', { diameter: 9, pitch: 1 }, 50),
    ];
    const found = findOn(makeCylinder(4.5, 60).cut(makeCylinder(1.25, 60)), steps);
    expect(found.map((t) => [t.name, t.why, !!t.places[0]!.seen])).toEqual([
      ['Long', undefined, true],
      ['Deep thread', 'many', false],
    ]);
  });

  it('and one is marked while others are cut; heavy work runs alone', async () => {
    const long = [
      spun('Rod', [[0, 0], [0, 1.5], [82, 1.5], [82, 0]]), // prettier-ignore
      thread('Long', '+X', M3, 80),
      { do: 'hole', name: 'Socket', plane: 'YZ', at: [[0, 0]], from: 0, to: 3, diameter: 1.25, thread: { diameter: 1.6, pitch: 0.35, depth: 2 } }, // prettier-ignore
    ];
    expect(80 / M3.pitch).toBeGreaterThan(MOST_TURNS);
    // More than forty turns are heavy work, which runs alone; two light ones run beside each other.
    const light = [block(5, 5, 0, 2)];
    const from = workers.length;
    const [part] = await Promise.all([built(long), built(light)]);
    await Promise.all([built(light), built(light)]);
    expect(workers.slice(from).map((w) => w.beside)).toEqual([0, 0, 0, 1]);
    expect(threadsOf(part).get('Long')).toMatchObject({ cut: false, why: 'many' });
    expect(threadsOf(part).get('Socket thread')).toMatchObject({ cut: true });
  });

  it('when a cut takes another amount than it should, whatever the library says of it', async () => {
    const { makeCylinder } = await library();
    const [told] = toldBy([pulled('Rod', 'XY', { shape: 'circle', diameter: 4 }, 0, 6), thread('Thread', '-Z', M4, 2.5)]); // prettier-ignore
    const rod = makeCylinder(2, 6);
    /** The groove that is cut, where the one that was told is looked for. */
    const cutWith = (t: ThreadNumbers) => {
      const { outline } = toWorker({
        ...(told as ThreadToCut & { do: 'cut' }),
        groove: grooveOf(t),
      });
      const threads = findThreads(rod, [{ ...told!, outline }], { taken: [], mostTurns: MOST_TURNS }); // prettier-ignore
      return cutThreads(rod, threads, PATIENT);
    };
    expect(cutWith(M4)).toMatchObject({ facts: [{ cut: true }], faults: [] });
    const { facts, faults } = cutWith({ ...M4, pitch: 0.695 });
    expect(facts).toMatchObject([{ cut: false, why: 'failed' }]);
    expect(faults).toEqual([expect.stringMatching(/^3\.6 turns on a shaft: it took \d+\.\d+ mm³ where \d+\.\d+ are in its way$/)]); // prettier-ignore
  });

  it('when nothing is wrong with it but in its STEP file', async () => {
    // With a ring just as deep as the thread, which COAL doesn't cut, and here is made to. So the last try would be right.
    const rod = [[0, 0], [0, 0.75], [1.5, 0.75], [1.5, 0.55], [3, 0.55], [3, 0.75], [6, 0.75], [6, 0]]; // prettier-ignore
    const steps = [spun('Rod', rod), thread('Thread', '+X', told('HA 1.5', '-X'), 5)];
    const part = await turnedRod(rod);
    const found = findOn(part, steps);
    expect(found).toMatchObject([{ why: 'close' }]);
    Object.assign(asked, { most: [], isShort: (nth: number) => nth === 5 });
    const { facts, faults } = cutThreads(part, allTheSame(found), PATIENT);
    asked.isShort = () => false;
    expect(facts).toMatchObject([{ cut: false, why: 'failed' }]);
    expect(faults).toEqual([expect.stringMatching(/its STEP file comes back broken; it took/)]);
  });

  /** What happens after so many answers of the process. */
  const after = (answers: number, what: (child: childProcess.ChildProcess) => void) => {
    let left = answers;
    meet = (child) => child.on('message', () => (left -= 1) || what(child));
  };
  const itDies = (child: childProcess.ChildProcess) => child.kill('SIGKILL');

  it('when its time is up, or the process dies over it, also while COAL still looks where it is', async () => {
    const line = vi.spyOn(console, 'error').mockImplementation(() => {});
    const plain = await builder.build(solved(SCREW).steps);
    if (!plain.ok) throw new Error('not built');
    const mark = { at: [20, 0, 0], long: 12 };
    const said = (what: string) => new RegExp(`^threads of a part COAL built: 0 failed, 1 had no time left, after [\\d.]+ s, with \\d+ MB when it last answered: ${what}$`); // prettier-ignore
    const [slow, dead] = [said('It took too long\\.'), said('It stopped \\(killed\\)\\.')];
    const clock = vi.spyOn(performance, 'now');
    const cases: [CadBuilder, (() => void) | null, object | null, RegExp][] = [
      [patientBuilder(1), null, mark, slow],
      [builder, () => after(2, itDies), mark, dead],
      // It hasn't said yet where its mark goes.
      [builder, () => after(1, itDies), null, dead],
      // Nothing is left of the time for the part: the clock jumps when that is made.
      [patientBuilder(1, 1), () => after(1, () => clock.mockReturnValue(1e9)), null, slow],
    ];
    for (const [own, first, at, words] of cases) {
      line.mockClear();
      first?.();
      const part = await built(SCREW, own).finally(() => (meet = null));
      expect(part.plain).toBeNull();
      expect(part.facts.volumeMm3).toBe(plain.facts.volumeMm3);
      expect(part.facts.threads).toEqual([{ name: 'Thread', of: 'Thread', step: 'Thread', mark: at, cut: false, why: 'late' }]); // prettier-ignore
      expect(part.step.subarray(0, 12).toString('latin1')).toBe('ISO-10303-21');
      // Nobody could tell afterwards why. It names nothing of the part.
      expect(line.mock.calls).toEqual([[expect.stringMatching(words)]]);
    }
    clock.mockRestore();
    line.mockRestore();
  });

  it('but the one it runs into, which was cut before, stays cut', async () => {
    const line = vi.spyOn(console, 'error').mockImplementation(() => {});
    after(3, itDies);
    const part = await built([
      block(6, 6, 0, 6),
      hole('Down', [0, 0], 6, 0),
      { ...hole('Across', [0, 3], 3, -3), plane: 'XZ' },
    ]).finally(() => (meet = null));
    expect(became(part)).toEqual([['Down thread', true], ['Across thread', 'late']]); // prettier-ignore
    expect(line.mock.calls).toEqual([[expect.stringMatching(/ 0 failed, 1 had no time left, .* It stopped/)]]); // prettier-ignore
    line.mockRestore();
    // Its files are those of the part with that thread, and its drawing is still worked out from the one without.
    const [with_, without] = await Promise.all([part.step, part.plain!].map((file) => builder.read(file, () => []))); // prettier-ignore
    const { volume } = cutOf(part, 'Down thread');
    expect(with_!.shape.volumeMm3).toBeCloseTo(part.facts.volumeMm3, 1);
    expect(without!.shape.volumeMm3).toBeCloseTo(part.facts.volumeMm3 - volume, 1);
  });

  it('when its turn comes too late: those that come first are cut, and stay so', async () => {
    const { makeCylinder } = await library();
    const steps = [
      pulled('Base', 'XY', { shape: 'circle', diameter: 9 }, 0, 4),
      pulled('Post', 'XY', { shape: 'circle', diameter: 4 }, 4, 10),
      hole('Hole', [3, 0], 4, 0, { diameter: 1.25, thread: { diameter: 1.6, pitch: 0.35 } }),
      thread('Post thread', '+Z', M4, 3),
    ];
    const base = makeCylinder(4.5, 4).fuse(makeCylinder(2, 6, [0, 0, 4]));
    const part = base.cut(makeCylinder(0.625, 4, [3, 0, 0]));
    const found = findOn(part, steps);
    // The clock jumps when the first of them has begun.
    let looks = 0;
    const clock = vi
      .spyOn(performance, 'now')
      .mockImplementation(() => ((looks += 1) > 2 ? 1e9 : 0));
    const { facts } = cutThreads(part, found, 1_000);
    clock.mockRestore();
    expect(facts.map((t) => [t.name, t.cut || t.why])).toEqual([['Post thread', true], ['Hole thread', 'late']]); // prettier-ignore
  });
});

describe('numbers of a thread that contradict each other', () => {
  const rod = (long: number) => pulled('Rod', 'YZ', { shape: 'circle', diameter: 6 }, 0, long);
  const M6 = { diameter: 6, pitch: 1 };
  const posts = (more: object = {}, ...onFirst: object[]) => [
    block(20, 8, 0, 2),
    pulled('Post', 'XY', { shape: 'circle', at: [-6, 0], diameter: 4 }, 0, 8),
    ...onFirst,
    pulled('Other post', 'XY', { shape: 'circle', at: [6, 0], diameter: 4 }, 0, 8),
    thread('Thread', '+Z', M4, 4, more),
  ];

  it('are sent back in words', async () => {
    const [long, collar, short, head, ends, none, corners, two, elsewhere] = await Promise.all(
      [
        [rod(37), thread('Thread', '+X', M6, 40)],
        // As wide again behind a collar.
        [rod(20), pulled('Collar', 'YZ', { shape: 'circle', diameter: 9 }, 5, 6.5), thread('Thread', '-X', M6, 12)], // prettier-ignore
        [spun('Pin', [[0, 0], [4, 3], [20, 3], [20, 0]]), thread('Thread', '-X', M6, 3)], // prettier-ignore
        [...SCREW.slice(0, 1), thread('Thread', '-X', { diameter: 2.6, pitch: 0.45 }, 4)],
        [rod(40), thread('Left', '-X', M6, 25), thread('Right', '+X', M6, 20)],
        [rod(20), thread('Thread', '+X', M4, 5)],
        [pulled('Plate', 'XY', { shape: 'rectangle', length: 20, width: 10, corner: 2 }, 0, 3), thread('Thread', '+Z', M4, 2)], // prettier-ignore
        posts(),
        posts({ at: [[1, 0]] }), // prettier-ignore
      ].map(refused),
    );
    const [bevelled, pointed, sharp, halves, within] = await Promise.all(
      [
        // One of them has the bevel that a thread gets, or goes on in a point: the other may be meant all the same.
        posts({}, { do: 'bevel', name: 'End', edges: [{ pick: 'face', face: '+Z' }], size: 0.5 }),
        [spun('Pin', [[0, 0], [0, 3], [3, 3], [3, 2], [9, 2], [10, 1], [10, 0]]), pulled('Beside it', 'YZ', { shape: 'circle', at: [4.5, 0], diameter: 4 }, 0, 9), thread('Thread', '+X', M4, 4)], // prettier-ignore
        // A corner that is sharper than square goes further round.
        [pulled('Plate', 'XY', { shape: 'curve', places: [{ at: [10, 10], round: 2 }, { at: [-9.8, 7.4] }, { at: [-12, -12] }, { at: [7.4, -9.8] }] }, 0, 3), thread('Thread', '+Z', M4, 2)], // prettier-ignore
        // Drilled from both sides, and both threads told as deep as the plate.
        [block(9, 9, 0, 10), hole('Upper', [0, 0], 10, 4), hole('Lower', [0, 0], 0, 6)],
        [rod(20), thread('Long', '+X', M6, 15), thread('Short', '+X', M6, 3, { skip: 6 })],
      ].map(refused),
    );
    expect(long).toMatchObject({
      step: 'Thread',
      detail: 'The thread is 40 mm long, but the shaft is 6 mm wide for only 37 mm from its right end. Make the thread 37 mm long, or the shaft longer.', // prettier-ignore
    });
    expect(collar?.detail).toMatch(/12 mm long, but the shaft is 6 mm wide for only 5 mm/);
    expect(short?.detail).toBe('The thread is 3 mm long, and ends before its shaft is 6 mm wide: that begins 4 mm from its left end. Make the thread longer.'); // prettier-ignore
    expect(head?.detail).toMatch(/^At its left end the shaft runs into something wider/);
    expect(head?.help).toMatch(/“face”.*“skip”/);
    // As it says, it is taken.
    expect(ends).toMatchObject({ step: 'Right', detail: '“Left” and “Right” are on one shaft and meet: their threads are 25 and 20 mm long. Leave 0.1 mm or more between them: make “Right” 14.9 mm long.' }); // prettier-ignore
    expect(became(await built([rod(40), thread('Left', '-X', M6, 25), thread('Right', '+X', M6, 14.9)]))).toEqual([['Right', true], ['Left', true]]); // prettier-ignore
    expect(halves?.detail).toBe('“Upper” and “Lower” are in one hole and meet: their threads are 6 and 6 mm long. Leave 0.1 mm or more between them: make the thread of “Lower” 3.9 mm long.'); // prettier-ignore
    expect(within?.detail).toMatch(
      /15 and 3 mm long\. Leave 0\.1 mm or more between them: make “Long” 5\.9 mm long\.$/,
    );
    expect(none).toMatchObject({ code: 'no_edges' });
    // The round corners of a plate are no shaft.
    for (const own of [corners, sharp]) expect(own?.detail).toMatch(/^There is no round end 4 mm wide/); // prettier-ignore
    for (const own of [two, bevelled, pointed]) expect(own?.detail).toMatch(/^2 shafts are 4 mm wide at that end/); // prettier-ignore
    for (const own of [two, bevelled]) {
      expect(own?.help).toContain('[6, 0]');
      expect(own?.help).toContain('[-6, 0]');
    }
    expect(elsewhere).toMatchObject({ detail: 'No shaft 4 mm wide stands at 1, 0.' });
  });

  it('are told apart from a thread that is only told to begin too far on', async () => {
    /** Told from its head: the shaft it is cut into begins behind a thinner shank, 8 long. */
    const screw = (length: number, more: object = {}) => [
      spun('Screw', [[0, 0], [0, 3], [3, 3], [3, 1.3], [11, 1.3], [11, 2], [31, 2], [31, 0]]), // prettier-ignore
      thread('Thread', '-X', told('HB 4.0', '-X'), length, more),
    ];
    const [head, further, plain, beyond] = await Promise.all(
      [
        screw(20, { skip: 8 }),
        screw(15, { skip: 11 }),
        [rod(40), thread('Thread', '+X', M6, 30, { skip: 15 })],
        [rod(20), thread('Thread', '+X', M6, 30, { skip: 25 })],
      ].map(refused),
    );
    expect(head).toMatchObject({
      detail: 'The thread is 20 mm long and begins 8 mm from the left end of the 4 mm wide shaft, which is only 20 mm long. Let it begin there, or make it 12 mm long.', // prettier-ignore
      help: 'The shaft gets 4 mm wide only 8 mm further on, and “skip” counts from there: leave it out.', // prettier-ignore
    });
    expect(cutOf(await built(screw(20)), 'Thread').at!.ends).toEqual(['flush', 'free']);
    expect(further?.help).toMatch(/counts from there: make it 3\.$/);
    expect(plain).toMatchObject({ detail: 'The thread is 30 mm long and begins 15 mm from the right end of the 6 mm wide shaft, which is only 40 mm long. Let it begin no more than 10 mm from there, or make it 25 mm long.' }); // prettier-ignore
    expect(plain).not.toHaveProperty('help');
    expect(beyond?.detail).toBe('The thread is 30 mm long and begins 25 mm from its right end, but the shaft is 6 mm wide for only 20 mm from its right end. Make the shaft longer.'); // prettier-ignore
  });

  it('are none while they are off by less than a tenth of a pitch: it goes to the end of its shaft', async () => {
    const part = await built([rod(5), thread('Thread', '+X', M6, 5.08)]);
    expectCut(cutOf(part, 'Thread'), M6, [0, 'free', 5, 'free'], between(0, 5));
  });

  it('are none where the step says which shafts it means', async () => {
    const steps = posts({ at: [[-6, 0], [6, 0], [0, 0]] }); // prettier-ignore
    const part = await built([
      ...steps.slice(0, -1),
      pulled('Third post', 'XY', { shape: 'circle', diameter: 4 }, 0, 8),
      { do: 'cut', name: 'Flat', plane: 'XY', outline: { shape: 'rectangle', at: [2, 0], length: 2, width: 4 }, from: 2, to: 8 }, // prettier-ignore
      ...steps.slice(-1),
    ]);
    expect(part.facts.threads!.map((t) => [t.name, t.of, t.cut])).toEqual(
      [1, 2, 3].map((n) => [`Thread ${n}`, 'Thread', true]),
    );
    // Two are alike, and are cut in one go: each is told by itself. The third one has a flat.
    const flat: Material = (r, angle) => (r * Math.cos(angle) < 1 ? [[0, 8]] : []);
    const ends = [0, 'free', 4, 'shut'] as const;
    [-6, 6, 0].forEach((x, i) => {
      const own = cutOf(part, `Thread ${i + 1}`);
      const material = x === 0 ? flat : between(0, 8);
      expectCut(own, M4, [...ends], material);
      expect(own.at!.on).toEqual([x, 0, 8]);
      // Down from the top, counted from +X on: over is the side of -Y.
      const { middle } = taken(M4, [...ends], material);
      const at = [x + middle[1]!, -middle[2]!, 8 - middle[0]!];
      own.middle.forEach((v, k) => expect(Math.abs(v - at[k]!)).toBeLessThan(0.004));
    });
  });
});
