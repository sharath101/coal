import { describe, expect, it } from 'vitest';
import {
  eachOnce,
  endPast,
  nameOnSheet,
  radiusByName,
  withoutThreads,
  type MeasuredThread,
  type Thread,
} from './cut-threads';
import { textOf } from './drawing';
import { drawingOf } from './drawing-rules';
import {
  roundPartOf,
  type FlatFace,
  type MissingThread,
  type OtherFace,
  type PartShape,
  type PartThread,
  type RoundFace,
  type Seam,
} from './shape';
import type { SolidStep, SolidThread } from './steps';
import { grooveOf, type ThreadForm, type ThreadNumbers } from './thread-form';
import { BONE_THREADS } from './thread-standards';
import { threadsOf } from './threads';
import type { Place3 } from './vectors';

// ----- A made-up shaft along X with a thread really cut into it, as a program writes one: faces that wind
// for each groove, and what is left of the shaft on the ridges, in pieces of half a turn.

type Cut = ThreadNumbers & {
  starts?: number;
  leftHanded?: boolean;
  /** Where the thread goes, on a shaft from 0 to 20, and where in a turn the middle of its groove is. */
  from?: number;
  to?: number;
  begun?: number;
  /** How the bottom is written: line by line and arc by arc, all in one face, or as a piece of a plain cylinder. */
  bottom?: 'in pieces' | 'in one' | 'plain';
};
const LONG = 20;
const X: Place3 = [1, 0, 0];
const share = (n: number) => n - Math.floor(n);

let id = 0;
const next = () => (id += 1);
/** A face that turns round X, from one end to the other. */
function round(
  kind: RoundFace['kind'],
  [a, r]: number[],
  [b, s]: number[],
  more: Partial<RoundFace> = {},
): RoundFace {
  const wide = Math.max(r!, s!);
  return {
    id: next(),
    min: [a!, -wide, -wide],
    max: [b!, wide, wide],
    kind,
    outside: true,
    on: [a!, 0, 0],
    along: X,
    side: [0, 1, 0],
    ends: [[a!, r!], [b!, s!]],
    middle: [(a! + b!) / 2, (r! + s!) / 2],
    turn: 360,
    ...more,
  }; // prettier-ignore
}
const wall = (looks: Place3, at: number, min: Place3, max: Place3): FlatFace => ({ id: next(), min, max, looks, at, rings: [] }); // prettier-ignore
const seam = (a: { id: number }, b: { id: number }, from: Place3, to: Place3): Seam => ({ of: [a.id, b.id], runs: 'other', from, to, smooth: false, inner: false }); // prettier-ignore

function shaftWith(cut: Cut): PartShape {
  const { pitch, starts = 1, leftHanded = false, from = 0, to = LONG, begun = 0.1 } = cut;
  const lead = pitch * starts;
  const { pieces, mouth, bottom, surface: r } = grooveOf(cut);
  const outside = cut.hole === undefined;
  // Each piece of its outline makes a face, from one of its places to the other, and an arc is lowest between.
  const places = pieces.map((p) => ('line' in p ? p.line : 'arc' in p ? p.arc : []));
  const [first, last] = [places[0]!, places.at(-1)!];
  const below = places.slice(1, -1);
  const own = cut.bottom === 'in one' ? [[below[0]![0], [0, bottom], below.at(-1)!.at(-1)!]] : cut.bottom === 'plain' ? [] : below; // prettier-ignore
  const middles = Array.from({ length: starts }, (_, i) => i / starts + begun);
  const others = middles.flatMap((middle) =>
    [first, last, ...own].map((all): OtherFace => {
      const high = all.map(([, off]) => off!);
      const edges = [all[0]!, all.at(-1)!].map(([at, off]): [number, number] => [off!, share(middle + at! / lead)]); // prettier-ignore
      const reach: [number, number] = [from, to];
      const winds = { on: [0, 0, 0] as Place3, along: X, zero: [0, 1, 0] as Place3, pitch: leftHanded ? -lead : lead, reach, edges, off: [Math.min(...high), Math.max(...high)] as [number, number] }; // prettier-ignore
      return { id: next(), min: [from, -r, -r], max: [to, r, r], winds };
    }),
  );
  // On each ridge, half a turn after half a turn: where its middle is along X, and on which side.
  const strips = (phase: number, off: number, half: number) =>
    Array.from({ length: Math.ceil((2 * LONG) / lead) + 8 }, (_, i) => i - 4).flatMap((i) => {
      const turn = (leftHanded ? -1 : 1) * (i / 2 + 0.25);
      const at = (phase + i / 2 + 0.25) * lead;
      const [a, b] = [Math.max(from, at - lead / 4 - half), Math.min(to, at + lead / 4 + half)];
      const side: Place3 = [0, Math.cos(2 * Math.PI * turn), Math.sin(2 * Math.PI * turn)];
      return b - a > 0.1 * lead ? [round('cylinder', [a, off], [b, off], { side, turn: 180, outside })] : []; // prettier-ignore
    });
  const rounds = [
    ...middles.flatMap((middle) => strips(middle + 0.5 / starts, r, pitch / 2 - mouth)),
    ...(cut.bottom === 'plain' ? middles.flatMap((middle) => strips(middle, bottom, last[0][0])) : []), // prettier-ignore
    // What the thread leaves alone.
    ...(from > 0 ? [round('cylinder', [0, r], [from + pitch / 2, r], { outside })] : []),
    ...(to < LONG ? [round('cylinder', [to - pitch / 2, r], [LONG, r], { outside })] : []),
  ];
  return {
    min: [0, -r, -r],
    max: [LONG, r, r],
    volumeMm3: 0,
    pieces: 1,
    rounds,
    flats: [wall([-1, 0, 0], 0, [0, -r, -r], [0, r, r]), wall([1, 0, 0], LONG, [LONG, -r, -r], [LONG, r, r])], // prettier-ignore
    others,
    seams: rounds.map((f, i) => seam(f, others[i % 2]!, [f.ends[0][0], r, 0], [f.ends[1][0], -r, 0])), // prettier-ignore
    corners: [],
  };
}
const threadsOn = (cut: Cut) => withoutThreads(shaftWith(cut)).threads;
const nameOf = (cut: Cut) => threadsOn(cut).map((t) => t.name);
const M8 = { diameter: 8, pitch: 1.25 };
/** One of its own form, both of whose sides lean alike. */
const leaning = (lean: number, core: number, crest: number) => ({ form: { core, crest, front: lean, back: lean, frontRound: 0, backRound: 0 } }); // prettier-ignore
/** Its ridge is as wide as its groove. */
const SQUARE = { diameter: 12, pitch: 3, ...leaning(0, 9, 1.5) };

describe('a thread that is really cut into a part', () => {
  it('is taken off, and leaves the plain shaft it was cut into', () => {
    const { shape, threads } = withoutThreads(shaftWith(M8));
    expect(shape.others).toEqual([]);
    expect(shape.rounds).toMatchObject([{ turn: 360, ends: [[0, 4], [LONG, 4]], min: [0, -4, -4] }]); // prettier-ignore
    expect(roundPartOf(shape)).toMatchObject({ long: LONG, widest: 4 });
    expect(threads).toMatchObject([{ radius: 4, long: null, cut: { stops: [] } }]);
  });

  it('is called metric only when its width, its pitch and its sides are', () => {
    expect(nameOf(M8)).toEqual(['M8 × 1.25']);
    expect(nameOf({ ...M8, pitch: 1 })).toEqual(['M8 × 1']);
    // A shaft is turned a little small for its thread.
    expect(nameOf({ ...M8, diameter: 7.9 })).toEqual(['M8 × 1.25']);
    expect(nameOf({ ...M8, diameter: 8.3 })).toEqual(['Ø8.30 × 1.25 PITCH, CORE Ø6.95']);
    expect(nameOf({ ...M8, ...leaning(15, 6.65, 0.15) })).toEqual(['Ø8.00 × 1.25 PITCH, CORE Ø6.65']); // prettier-ignore
    expect(nameOf({ ...M8, ...leaning(30, 6.2, 0.15) })).toEqual(['M8 × 1.25, CORE Ø6.20']);
  });

  it('is called the same by its steps, whatever it is: on a shaft and in a hole, with either hand', () => {
    const own: SolidThread[] = [
      ...BONE_THREADS.map(({ frontRound = 0.1, backRound = 0.1, diameter, pitch, core, crest, front, back }) => ({ diameter, pitch, form: { core, crest, front, back, frontRound, backRound } })), // prettier-ignore
      { diameter: 12, pitch: 3, ...leaning(0, 9, 1.5) },
      { diameter: 8, pitch: 1.5, ...leaning(15, 6.2, 0.55) },
      ...[[2, 0.4], [6, 1], [10, 1.25], [6.35, 1.27], [4.5, 0.6]].map(([diameter, pitch]) => ({ diameter: diameter!, pitch: pitch! })), // prettier-ignore
    ];
    /** With one start or more, and those with two left-handed. */
    const namesOf = (inHole: boolean) =>
      own.flatMap((t) =>
        [1, 2, 3].map((starts) => {
          const hole = inHole ? (t.form?.core ?? t.diameter - 1.0825 * t.pitch) : undefined;
          const leftHanded = starts === 2;
          const { shape, threads } = withoutThreads(shaftWith({ ...t, hole, starts, leftHanded }));
          const told = { ...t, starts, ...(leftHanded && { left: true as const }) };
          const step: SolidStep = hole
            ? { do: 'hole', name: 'Hole', plane: 'YZ', at: [[0, 0]], from: 0, to: LONG, diameter: hole, thread: { ...told, depth: LONG }, names: {} } // prettier-ignore
            : { do: 'thread', name: 'Thread', face: '-X', length: LONG, ...told, names: {} };
          const said = (all: PartThread[]) => all.map(({ name, middle, radius, long }) => ({ name, middle, radius, long })); // prettier-ignore
          expect(said(threads)).toEqual(said(threadsOf([step], shape)));
          return threads[0]!.name;
        }),
      );
    const names = namesOf(false);
    expect(new Set(names).size).toBe(names.length);
    expect(names.slice(15, 18)).toEqual(['Ø4.50 × 1.75 PITCH, CORE Ø3.00', 'Ø4.50 × 1.75 PITCH LH, 2 STARTS, CORE Ø3.00', 'Ø4.50 × 1.75 PITCH, 3 STARTS, CORE Ø3.00']); // prettier-ignore
    expect(names.slice(-9, -6)).toEqual(['M10 × 1.25', 'M10 × 1.25 LH, 2 STARTS', 'M10 × 1.25, 3 STARTS']); // prettier-ignore
    // The last has no standard's name, and a hole for it is wider than its core on a shaft.
    expect(namesOf(true).slice(0, -3)).toEqual(names.slice(0, -3));
  });

  it.each([1, 2])('is the same however a program writes its bottom, with %i starts', (starts) => {
    const flat = { ...M8, ...leaning(20, 6.6, 0.2), starts };
    const [name] = nameOf(flat);
    // A flat one is a piece of a plain cylinder, and that is no neck of the shaft.
    const { shape, threads } = withoutThreads(shaftWith({ ...flat, bottom: 'plain' }));
    expect(threads.map((t) => t.name)).toEqual([name]);
    expect(shape.rounds).toHaveLength(1);
    // Of a round one in one face the deepest place is between its edges.
    const [bone] = BONE_THREADS.filter((t) => t.name === 'HA 4.5');
    const { diameter, pitch, name: _, standard: __, ...form } = bone!;
    const own = { diameter, pitch, form: form as ThreadForm, starts };
    expect(nameOf({ ...own, bottom: 'in one' })).toEqual(nameOf(own));
  });

  it('is one thread, whichever of its faces comes first', () => {
    const { name: _, standard: __, diameter, pitch, ...form } = BONE_THREADS.find((t) => t.name === 'HA 4.5')!; // prettier-ignore
    const shape = shaftWith({ diameter, pitch, form });
    // Its sides and its bottom are apart, until the round feet of the sides join them.
    const others = [3, 0, 1, 2, 4].map((i) => shape.others[i]!);
    const { shape: plain, threads } = withoutThreads({ ...shape, others });
    expect(threads.map((t) => t.name)).toEqual(['Ø4.50 × 1.75 PITCH, CORE Ø3.00']);
    expect(plain.others).toEqual([]);
  });

  it('has no more starts for the small pieces of it that are left where it comes out', () => {
    const shape = shaftWith(M8);
    const [side] = shape.others;
    const piece = (edges: [number, number][]): OtherFace => ({ ...side!, id: next(), winds: { ...side!.winds!, edges, off: [3.4, 4] } }); // prettier-ignore
    const others = [...shape.others, piece([[4, 0.4]]), piece([[4, 0.6]]), piece([])];
    expect(withoutThreads({ ...shape, others }).threads.map((t) => t.name)).toEqual(['M8 × 1.25']);
  });

  it('has as many starts as it has grooves, also where it is less than a turn long', () => {
    // On so short a piece one of the two sides of each groove is not there.
    const short = (cut: Cut) => {
      const starts = cut.starts ?? 1;
      const shape = shaftWith({ ...cut, to: 0.4 * cut.pitch * starts });
      const others = shape.others.filter((_, i) => i % (shape.others.length / starts) !== 1);
      const seams = shape.seams.map((s) => ({ ...s, of: [s.of[0], others[0]!.id] as [number, number] })); // prettier-ignore
      return withoutThreads({ ...shape, others, seams }).threads.map((t) => t.name);
    };
    expect(short(M8)).toEqual(['M8 × 1.25']);
    expect(short({ ...M8, starts: 2 })).toEqual(['M8 × 1.25, 2 STARTS']);
    expect(short({ ...M8, starts: 3, leftHanded: true })).toEqual(['M8 × 1.25 LH, 3 STARTS']);
  });

  it('is a square one though its sides are a little off, as a program writes them', () => {
    const shape = shaftWith({ ...SQUARE, to: 12 });
    // Each edge at its top somewhere else by some thousandths of a turn, to one side and the other.
    const others = shape.others.flatMap((f, i) =>
      [0, 3e-3, -3e-3].map((off): OtherFace => {
        const edges = f.winds!.edges.map(([r, at]): [number, number] => [r, r > 5 ? share(at + off) : at]); // prettier-ignore
        return { ...f, id: 1000 + 10 * i + 1e3 * off, winds: { ...f.winds!, edges } };
      }),
    );
    const seams = shape.seams.map((s) => ({
      ...s,
      of: [s.of[0], others[0]!.id] as [number, number],
    }));
    const { threads } = withoutThreads({ ...shape, others, seams });
    expect(threads.map((t) => t.name)).toEqual(['Ø12.00 × 3 PITCH, CORE Ø9.00']);
  });

  it.each([
    ['of the other hand, right behind it', 10, { ...M8, leftHanded: true, from: 10.5 }],
    ['alike, some way behind it', 8, { ...M8, from: 12 }],
    // From the other end of the shaft it begins elsewhere in its turn. Taken for one with this, the two would
    // have half the pitch.
    ['alike, less than a turn behind it', 10, { ...M8, from: 10.8, begun: 0.35 }],
    // Its edges can stand where those of the first would. There is plain shaft between them all the same.
    ['alike, that would go on as it', 10, { ...M8, from: 11 }],
  ])('is another than one %s on the same shaft', (_name, to, cut) => {
    const [a, b] = [shaftWith({ ...M8, to }), shaftWith(cut)];
    const both = { ...a, rounds: [...a.rounds, ...b.rounds], others: [...a.others, ...b.others], seams: [...a.seams, ...b.seams] }; // prettier-ignore
    const { shape, threads } = withoutThreads(both);
    expect(shape.rounds).toMatchObject([{ turn: 360, ends: [[0, 4], [LONG, 4]] }]); // prettier-ignore
    expect(threads).toMatchObject([
      { name: 'M8 × 1.25', middle: [0, 0, 0], cut: { stops: [[to, 0, 0]] } },
      { name: nameOf(cut)[0], middle: [LONG, 0, 0], cut: { stops: [[cut.from, 0, 0]] } },
    ]);
  });

  it('stops where it ends somewhere on its shaft', () => {
    const { shape, threads } = withoutThreads(shaftWith({ ...M8, from: 8 }));
    expect(shape.rounds).toMatchObject([{ ends: [[0, 4], [LONG, 4]] }]); // prettier-ignore
    expect(threads).toMatchObject([{ cut: { from: [8, 0, 0], to: [LONG, 0, 0], stops: [[8, 0, 0]] } }]); // prettier-ignore
    expect(threadsOn({ ...M8, from: 5, to: 14 })).toMatchObject([{ cut: { stops: [[5, 0, 0], [14, 0, 0]] } }]); // prettier-ignore
    // A tenth of a pitch before a wall it goes as far as that. Anything more stays plain, and is said.
    const [near, far] = [0.1 * M8.pitch, 0.4 * M8.pitch];
    for (const starts of [1, 2]) {
      expect(threadsOn({ ...M8, from: near, starts })).toMatchObject([{ cut: { stops: [] } }]);
      expect(threadsOn({ ...M8, from: far, starts })).toMatchObject([{ cut: { stops: [[far, 0, 0]] } }]); // prettier-ignore
    }
  });

  it.each([
    ['a metric thread', M8],
    ['a left-handed one', { ...M8, leftHanded: true }],
    ['one with three starts', { ...M8, starts: 3 }],
    ['a square thread', SQUARE],
    ['one that begins elsewhere', { ...SQUARE, begun: 0.6 }],
  ])('is pointed at on top of it, whichever side is asked for: %s', (_name, cut: Cut) => {
    const [thread] = threadsOn(cut);
    const { starts = 1, begun = 0.1 } = cut;
    for (const [way, turn] of [
      [[0, 1, 0], 0],
      [[0, 0, 1], 0.25],
      [[0, -1, 0], 0.5],
    ] as [Place3, number][]) {
      const [x, y, z] = thread!.cut!.top(way);
      expect([y, z]).toEqual([(cut.diameter / 2) * way[1], (cut.diameter / 2) * way[2]]);
      // Half a pitch from the middle of a groove there is a ridge.
      const grooves = x / cut.pitch - (begun + (cut.leftHanded ? -turn : turn)) * starts;
      expect(share(grooves)).toBeCloseTo(0.5, 6);
      expect(Math.abs(x - LONG / 2)).toBeLessThan(cut.pitch * starts);
    }
  });

  it('is nothing to a part without one', () => {
    const plain = { ...shaftWith(M8), others: [] };
    expect(withoutThreads(plain)).toEqual({ shape: plain, threads: [] });
  });
});

describe('what winds as a thread does and is none', () => {
  /** Shallow, and with most of the wall left between its turns, as an oil groove is. */
  const OIL = { diameter: 12, pitch: 10, ...leaning(40, 10.4, 8) };
  /** As the flutes of a drill go round it. */
  const flutes = (pitch: number, starts: number) => ({ diameter: 6, pitch, starts, ...leaning(30, 4, 0.5 * pitch) }); // prettier-ignore

  it('has no name: by one the workshop would cut a thread', () => {
    expect(nameOf(OIL)).toEqual(['']);
    expect(nameOf({ ...OIL, diameter: 13.6, hole: 12, ...leaning(40, 12, 8), leftHanded: true })).toEqual(['']); // prettier-ignore
    // It climbs steeper than 45 degrees, in however many grooves.
    for (const [pitch, starts] of [
      [20, 1],
      [10, 2],
      [5, 4],
    ] as const)
      // prettier-ignore
      expect(nameOf(flutes(pitch, starts)), `${starts}`).toEqual(['']);
  });

  it('is a thread as long as it climbs less, and its ridges are no wider than its grooves', () => {
    expect(nameOf(flutes(5, 3))).toEqual(['Ø6.00 × 5 PITCH, 3 STARTS, CORE Ø4.00']);
    expect(nameOf({ ...OIL, ...leaning(40, 10.4, 5) })).toEqual(['Ø12.00 × 10 PITCH, CORE Ø10.40']);
    // Sides that stand upright don't tell a ridge from a groove: the pieces of the shaft do.
    expect(nameOf({ ...SQUARE, ...leaning(0, 9, 1.6) })).toEqual(['Ø12.00 × 3 PITCH, CORE Ø9.00']);
    expect(nameOf({ ...SQUARE, ...leaning(0, 9, 0.9) })).toEqual(['Ø12.00 × 3 PITCH, CORE Ø9.00']);
    expect(nameOf({ ...SQUARE, ...leaning(0, 9, 2.4) })).toEqual(['']);
  });

  it('is a spring where it goes right through the wall of a tube', () => {
    const slit = shaftWith({ ...SQUARE, ...leaning(0, 9, 1.5) });
    const bore = round('cylinder', [0, 4.5], [LONG, 4.5], { outside: false });
    const tube = { ...slit, rounds: [...slit.rounds, bore], seams: [...slit.seams, seam(bore, slit.others[0]!, [0, 4.5, 0], [LONG, 4.5, 0])] }; // prettier-ignore
    expect(withoutThreads(tube).threads.map((t) => t.name)).toEqual(['']);
    // A bore that the groove leaves alone is nothing to its name.
    const whole = { ...slit, rounds: [...slit.rounds, { ...bore, ends: [[0, 3], [LONG, 3]] as RoundFace['ends'], middle: [10, 3] as [number, number] }] }; // prettier-ignore
    expect(withoutThreads(whole).threads.map((t) => t.name)).toEqual(['Ø12.00 × 3 PITCH, CORE Ø9.00']); // prettier-ignore
  });

  it('is listed as a cut that has no size, and what it is cut into has its own', () => {
    const shape = shaftWith(OIL);
    const { sizes, gaps, proven } = drawingOf(shape);
    expect(sizes.map(textOf)).toContain('Ø12.00');
    expect(sizes.map(textOf).filter((t) => t.includes('THREAD'))).toEqual([]);
    expect(gaps).toContainEqual({ what: 'cuts' });
    expect(gaps.filter((g) => g.what === 'threadForm' || g.what === 'threads')).toEqual([]);
    expect(proven).toBe(false);
    // A designer's own mark on the same shaft is no name for it.
    const mark = { name: 'M12x1.75', middle: [0, 0, 0] as Place3, radius: 6, long: 9 };
    const marked = drawingOf(shape, { threads: [mark] });
    expect(marked.sizes.map(textOf)).toContain('M12 X 1.75 THREAD X 9.00 LONG');
    expect(marked.gaps).toContainEqual({ what: 'cuts' });
  });
});

describe('what is beside a thread that is cut', () => {
  /** The same shaft with more faces, each beside the first side of the groove, with its corners there. */
  const beside = (
    cut: Cut,
    more: { flats?: FlatFace[]; rounds?: RoundFace[] },
    corners: Place3[],
  ) => {
    const shape = shaftWith(cut);
    const all = [...(more.flats ?? []), ...(more.rounds ?? [])];
    const seams = all.flatMap((f) => corners.map((p) => seam(f, shape.others[0]!, p, p)));
    const flats = [...shape.flats, ...(more.flats ?? [])];
    return { ...shape, flats, rounds: [...shape.rounds, ...(more.rounds ?? [])], seams: [...shape.seams, ...seams] }; // prettier-ignore
  };
  const left = (shape: PartShape) => {
    const { shape: plain } = withoutThreads(shape);
    return { flats: plain.flats.length - 2, rounds: plain.rounds.length - 1 };
  };

  it('is the wall it stops on, which goes away with it, and a flat side, which stays', () => {
    const cut = { ...M8, to: 12 };
    const corners: Place3[] = [[11, 3.4, 0], [12, 4, 0], [11, 4, 0]]; // prettier-ignore
    const across = wall([0, 0, 1], 0, [11, 3.4, 0], [12, 4, 0]);
    expect(left(beside(cut, { flats: [across] }, corners))).toEqual({ flats: 0, rounds: 0 });
    // As far from the line as the groove goes: nobody would hear of it, if it went away as well.
    const side = wall([0, 1, 0], 3.6, [11, 3.6, -1], [12, 3.6, 1]);
    expect(left(beside(cut, { flats: [side] }, corners))).toEqual({ flats: 1, rounds: 0 });
  });

  it('is the wall where it is cut off flush: it looks back into the groove, all under the surface', () => {
    const closing = wall([-1, 0, 0], -LONG, [LONG, -3.6, -3.6], [LONG, 3.6, 3.6]);
    const under: Place3[] = [[LONG, 3.4, 0], [LONG, 3.6, 0]]; // prettier-ignore
    expect(left(beside(M8, { flats: [closing] }, under))).toEqual({ flats: 0, rounds: 0 });
    // The end of a shaft with a bevel looks out, and a head stands out over the thread.
    const end = wall([1, 0, 0], LONG, [LONG, -3.6, -3.6], [LONG, 3.6, 3.6]);
    expect(left(beside(M8, { flats: [end] }, under))).toEqual({ flats: 1, rounds: 0 });
    expect(left(beside(M8, { flats: [closing] }, [...under, [LONG, 6, 0]]))).toEqual({ flats: 1, rounds: 0 }); // prettier-ignore
  });

  it('is a neck, which stays, and what runs along the shaft or right through it', () => {
    const neck = round('cylinder', [LONG, 3.5], [LONG + 2, 3.5]);
    const at: Place3[] = [[LONG, 3.5, 0]];
    expect(left(beside(M8, { rounds: [neck] }, at))).toEqual({ flats: 0, rounds: 1 });
    const groove = round('cylinder', [9, 0.4], [10, 0.4], { on: [9, 4, 0], outside: false, turn: 180 }); // prettier-ignore
    const low = { ...groove, min: [9, 3.6, -0.4] as Place3, max: [10, 4, 0.4] as Place3 };
    expect(left(beside(M8, { rounds: [low] }, [[9, 4, 0]]))).toEqual({ flats: 0, rounds: 1 });
    const hole = round('cylinder', [-4, 1], [4, 1], { on: [10, 0, 0], along: [0, 0, 1], outside: false, min: [9, -1, -4], max: [11, 1, 4] }); // prettier-ignore
    const steep = { ...M8, starts: 3 };
    expect(left(beside(steep, { rounds: [hole] }, [[9, 0, 4]]))).toEqual({ flats: 0, rounds: 1 });
    // A small one is no longer than the groove is wide, as through the wall of a tube. A program can write it
    // in halves, which don't end alike where the groove is.
    const small = [0, 1].map((i) => ({ ...hole, id: next(), turn: 180, min: [9.5, i - 1, 3] as Place3, max: [10.5, i, 4] as Place3 })); // prettier-ignore
    expect(left(beside(M8, { rounds: small }, [[9.5, 0, 3.6], [10.5, 0, 3.6]]))).toEqual({ flats: 0, rounds: 2 }); // prettier-ignore
    // A piece of the groove itself has no plain name: it only looks as if it turned round something.
    const piece = { ...small[0]!, kind: 'ring' as const, turn: 40 };
    expect(left(beside(M8, { rounds: [piece] }, [[9.5, 0, 3.6], [10.5, 0, 3.6]]))).toEqual({ flats: 0, rounds: 0 }); // prettier-ignore
  });

  it('is the flat end it runs out through, which is round again, unless something else was cut into it', () => {
    // Of its round edge a piece is left on the ridge, and it reaches no further than the groove left it.
    const end = { ...wall([1, 0, 0], LONG, [LONG, -3.4, -3.2], [LONG, 4, 3.1]), rings: [{ middle: [LONG, 0, 0] as Place3, radius: 4 }] }; // prettier-ignore
    const shape = beside(M8, { flats: [end] }, [[LONG, 4, 0], [LONG, 3.4, 1]]); // prettier-ignore
    const isIt = (f: { id: number }) => f.id === end.id;
    const box = (s: PartShape) => withoutThreads(s).shape.flats.find(isIt);
    expect(box(shape)).toMatchObject({ min: [LONG, -4, -4], max: [LONG, 4, 4] });
    const slot = wall([0, 1, 0], -1, [LONG - 2, -1, -4], [LONG, -1, 4]);
    const slotted = { ...shape, flats: [...shape.flats, slot], seams: [...shape.seams, seam(end, slot, [LONG, -1, -4], [LONG, -1, 4])] }; // prettier-ignore
    expect(box(slotted)).toMatchObject({ min: end.min, max: end.max });
  });

  /**
   * What is cut right through a thread from 8 to 12: its faces end there and go on behind it, and nothing is
   * left on the ridges between. `floor`: what a ring leaves of the shaft, or takes from round a hole.
   */
  const cutThrough = (cut: Cut, floor?: number): PartShape => {
    const [from, to] = [8, 12];
    const shape = shaftWith(cut);
    const sides = [[0, from], [to, LONG]] as const; // prettier-ignore
    const rounds = shape.rounds.flatMap((f) =>
      sides.flatMap(([a, b]) => {
        const [low, high] = [Math.max(a, f.ends[0][0]), Math.min(b, f.ends[1][0])];
        const r = f.middle[1];
        return high - low > 0.01 ? [{ ...f, id: next(), ends: [[low, r], [high, r]] as RoundFace['ends'], middle: [(low + high) / 2, r] as [number, number] }] : []; // prettier-ignore
      }),
    );
    const others = sides.flatMap(([a, b]) => {
      const upTo = (f: OtherFace): OtherFace => ({ ...f, id: next(), winds: { ...f.winds!, reach: [a, b] } }); // prettier-ignore
      return shape.others.map(upTo);
    });
    const half = others.length / 2;
    const seams = rounds.map((f, i) => seam(f, others[(f.middle[0] < from ? 0 : half) + (i % 2)]!, [f.ends[0][0], f.middle[1], 0], [f.ends[1][0], -f.middle[1], 0])); // prettier-ignore
    const ring = floor === undefined ? [] : [round('cylinder', [from, floor], [to, floor], { outside: cut.hole === undefined })]; // prettier-ignore
    return { ...shape, rounds: [...rounds, ...ring], others, seams };
  };

  it('is a ring cut into its shaft: that is two shafts then, with one thread, which says how long it is', () => {
    const { shape, threads } = withoutThreads(cutThrough(M8, 3));
    const ends = shape.rounds.map((f) => f.ends.map(([at]) => at)).sort((a, b) => a[0]! - b[0]!);
    expect(ends).toEqual([[0, 8], [8, 12], [12, 20]]); // prettier-ignore
    // Each shaft alone would look plain beside the name of a thread.
    const own = { from: [0, 0, 0], to: [20, 0, 0], stops: [] };
    expect(threads).toMatchObject([{ name: 'M8 × 1.25', long: 20, fromEnd: true, cut: own }]);
    // Its name points at what is there of it, and not into the ring.
    const [x] = threads[0]!.cut!.top([0, 1, 0]);
    expect(x < 8 || x > 12).toBe(true);
  });

  it('is one thread in a hole that a window or a bore interrupts, and one of each side where they differ', () => {
    const inHole = { ...M8, hole: 6.75 };
    expect(withoutThreads(cutThrough(inHole)).threads).toMatchObject([
      { name: 'M8 × 1.25', long: null, cut: { on: [[0, 0, 0], [20, 0, 0]], stops: [] } }, // prettier-ignore
    ]);
    // Cut from both sides, each with a start of its own.
    const [left, right] = [cutThrough(inHole), cutThrough({ ...inHole, begun: 0.4 })];
    const isLeft = (at: number) => at < 10;
    const both = {
      ...left,
      rounds: [...left.rounds.filter((f) => isLeft(f.middle[0])), ...right.rounds.filter((f) => !isLeft(f.middle[0]))], // prettier-ignore
      others: [...left.others.filter((f) => isLeft(f.winds!.reach[0])), ...right.others.filter((f) => !isLeft(f.winds!.reach[0]))], // prettier-ignore
      seams: [...left.seams, ...right.seams],
    };
    expect(withoutThreads(both).threads).toMatchObject([
      { name: 'M8 × 1.25', middle: [0, 0, 0], cut: { on: [[0, 0, 0], [8, 0, 0]] } }, // prettier-ignore
      { name: 'M8 × 1.25', middle: [12, 0, 0], cut: { on: [[12, 0, 0], [20, 0, 0]] } }, // prettier-ignore
    ]);
  });

  it('is what closes it: a floor or a collar between two threads, which are two though each would go on as the other', () => {
    const floors = [1, -1].map((looks, i) => ({ ...wall([looks as 1, 0, 0], 0, [8 + 4 * i, -3, -3], [8 + 4 * i, 3, 3]), rings: [{ middle: [8 + 4 * i, 0, 0] as Place3, radius: 3.375 }] })); // prettier-ignore
    const inHole = cutThrough({ ...M8, hole: 6.75 });
    // The sides of a window look into it, and the floors of two holes back at what is in them.
    expect(withoutThreads({ ...inHole, flats: floors }).threads).toHaveLength(1);
    const backwards = floors.map((f) => ({ ...f, looks: f.looks.map((v) => -v + 0) as Place3 }));
    expect(withoutThreads({ ...inHole, flats: backwards }).threads).toHaveLength(2);
    const collar = cutThrough(M8, 6);
    expect(withoutThreads(collar).threads).toMatchObject([{ long: null }, { long: null }]);
  });

  it.each([
    ['a bevel', 'cone', [1, 3], undefined],
    ['a ball', 'ball', [4, 0], [4 - 4 * Math.SQRT1_2, 4 * Math.SQRT1_2]],
  ] as const)('is %s at its end, whole again as well', (_name, kind, [long, off], half) => {
    const cut = { ...M8, from: 0 };
    const shape = shaftWith(cut);
    // The shaft begins behind it, and it is in two pieces: the tip, and what the groove left beside the shaft.
    const rounds = shape.rounds.flatMap((f) => (f.ends[1][0] < long + 0.1 ? [] : [f.ends[0][0] < long ? { ...f, ends: [[long, 4], f.ends[1]] as RoundFace['ends'] } : f])); // prettier-ignore
    const profile = (at: number) => (kind === 'cone' ? off + ((4 - off) * at) / long : Math.sqrt(16 - (4 - at) ** 2)); // prettier-ignore
    const piece = (a: number, b: number, turn: number) => round(kind, [a, profile(a)], [b, profile(b)], { middle: [(a + b) / 2, profile((a + b) / 2)], turn }); // prettier-ignore
    // And a sliver, too short to say which circle it is of.
    const tidy = (f: RoundFace) => ({ ...f, ends: f.ends.map((e) => e.map((v) => Math.round(v * 1e6) / 1e6)), middle: f.middle.map((v) => Math.round(v * 1e6) / 1e6) }) as RoundFace; // prettier-ignore
    const pieces = [tidy(piece(0.8 * long, 0.804 * long, 30)), piece(0, 0.8 * long, 360), piece(0.6 * long, long, 90)]; // prettier-ignore
    const seams = [...shape.seams, ...pieces.map((f) => seam(f, shape.others[0]!, [long, 4, 0], [long, 0, 4]))]; // prettier-ignore
    const { shape: plain } = withoutThreads({ ...shape, rounds: [...rounds, ...pieces], seams });
    const ends = plain.rounds.filter((f) => f.kind === kind);
    expect(ends).toHaveLength(1);
    expect(ends[0]).toMatchObject({ turn: 360, ends: [[0, off], [long, 4]] }); // prettier-ignore
    const middle = half ?? [long / 2, (4 + off) / 2];
    ends[0]!.middle.forEach((v, k) => expect(v).toBeCloseTo(middle[k]!, 6));
  });
});

describe('what a thread is called on a drawing', () => {
  const own = (more: Partial<MeasuredThread>): string =>
    nameOnSheet({ wide: 8, pitch: 1.25, starts: 1, left: false, inside: false, core: 6.65, sides: [0.577, 0.577], ...more }); // prettier-ignore

  it('is the name of a machine thread, metric or in inches', () => {
    expect(own({})).toBe('M8 × 1.25');
    expect(own({ wide: 6.35, pitch: 1.27, core: 4.98 })).toBe('1/4-20');
    expect(own({ wide: 6.35, pitch: 1.27, core: 5.1, inside: true, left: true })).toBe('1/4-20 LH');
    // From the core that a round bottom leaves to that of a flat one: the name says it.
    expect(own({ core: 6.47 })).toBe('M8 × 1.25');
    // Nobody would hear of a core that is another. Of a hole its own width is said before the name.
    expect(own({ core: 6.2 })).toBe('M8 × 1.25, CORE Ø6.20');
    expect(own({ core: 7, inside: true })).toBe('M8 × 1.25');
  });

  it('is its own numbers for any other, its core among them', () => {
    const bone = { wide: 4.5, pitch: 1.75, core: 3, sides: [0.7, 0.05] };
    expect(own(bone)).toBe('Ø4.50 × 1.75 PITCH, CORE Ø3.00');
    expect(own({ ...bone, left: true, starts: 2 })).toBe('Ø4.50 × 1.75 PITCH LH, 2 STARTS, CORE Ø3.00'); // prettier-ignore
    // One side of it alone is as a metric one.
    expect(own({ sides: [0.577, 0.05] })).toBe('Ø8.00 × 1.25 PITCH, CORE Ø6.65');
    // Nobody knows its form: then nobody knows how deep it is, or whether it is a machine thread.
    expect(own({ core: undefined, sides: [] })).toBe('Ø8.00 × 1.25 PITCH');
  });

  it('says how wide its shaft is', () => {
    const names = ['M8 × 1.25', 'M8 X 1.25 THREAD', 'Ø6.50 × 2.75 PITCH LH, 2 STARTS, CORE Ø4.40', '1/4-20 THREAD X 9.00 LONG', '10-24', 'G 1/4']; // prettier-ignore
    expect(names.map(radiusByName)).toEqual([4, 4, 3.25, 3.175, 2.413, null]);
  });
});

describe('a thread that is marked and cut as well', () => {
  const thread = (name: string, from: number, to: number): Thread => ({
    name,
    middle: [from, 0, 0],
    radius: 4,
    long: null,
    cut: { on: [[0, 0, 0], [60, 0, 0]], from: [from, 0, 0], to: [to, 0, 0], stops: [from, to].filter((at) => at > 0 && at < 60).map((at): Place3 => [at, 0, 0]), corners: [], top: () => [0, 4, 0] }, // prettier-ignore
  });
  const mark = (name: string, at: number, long: number | null, more: Partial<PartThread> = {}): PartThread => ({ name, middle: [at, 0, 0], radius: 4, long, ...more }); // prettier-ignore
  const said = (told: PartThread[], cut: Thread[]) =>
    eachOnce(told, cut).map((t) => [t.name, t.long, !!t.cut]);

  it('is named once, with the name and the length it was told with', () => {
    const cut = [thread('M8 × 1.25', 0, 20)];
    expect(said([mark('M8x1.25 - 6g', 0, 20)], cut)).toEqual([['M8x1.25 - 6g', 20, true]]);
    expect(said([mark('Tr 8 x 1.25', 0, 20)], cut)).toEqual([['Tr 8 x 1.25', 20, true]]);
    // A mark that says less than what is there.
    expect(said([mark('M8', 0, null)], cut)).toEqual([['M8 × 1.25', null, true]]);
    const bone = [thread('Ø8.00 × 2 PITCH, CORE Ø5.00', 0, 20)];
    expect(said([mark('Ø8 × 2 pitch', 0, 20)], bone)).toEqual([['Ø8.00 × 2 PITCH, CORE Ø5.00', 20, true]]); // prettier-ignore
  });

  it('has all that was cut in its name, whatever its mark leaves out', () => {
    const named = (cut: string, told: string) => said([mark(told, 0, 20)], [thread(cut, 0, 20)]);
    for (const [cut, told, name] of [
      ['M8 × 1.25 LH', 'M8x1.25', 'M8 × 1.25 LH'],
      ['M8 × 1.25 LH', 'M8x1.25-6g', 'M8x1.25-6g LH'],
      ['M8 × 1.25 LH', 'M8x1.25-6g left-handed', 'M8x1.25-6g left-handed'],
      ['M8 × 1.25 LH, 2 STARTS', 'M8x1.25-6g LH', 'M8x1.25-6g LH, 2 STARTS'],
      ['Ø8.00 × 2 PITCH LH, 2 STARTS, CORE Ø5.00', 'HA 8', 'HA 8 LH, 2 STARTS, CORE Ø5.00'],
    ] as const)
      expect(named(cut, told)).toEqual([[name, 20, true]]);
    // Cut with another pitch than it is marked with, or not left-handed, one is a mistake: both are said.
    for (const told of ['M8x1', 'M8x1.25 LH'])
      expect(named('M8 × 1.25', told)).toEqual([
        [told, 20, false],
        ['M8 × 1.25', null, true],
      ]);
  });

  it('is only the one in the same place', () => {
    const both = [thread('M8 × 1.25', 0, 20), thread('M8 × 1.25 LH', 40, 60)];
    expect(said([mark('M8', 60, 18), mark('M8', 0, 15)], both)).toEqual([
      ['M8 × 1.25', 15, true],
      ['M8 × 1.25 LH', 18, true],
    ]);
    // Its mark goes on from the edge over what is plain before the thread begins. A step tells of that.
    const late = { name: 'M8 × 1.25 LH', middle: [0, 0, 0], long: 20, skip: 40 };
    expect(eachOnce([mark('M8', 0, 60)], both.slice(1))).toMatchObject([late]);
    const step = mark('M8', 0, 20, { skip: 40, fromEnd: true });
    expect(eachOnce([step], both.slice(1))).toMatchObject([{ ...late, fromEnd: true }]);
    for (const other of [
      mark('M8', 0, 30),
      mark('M8', 60, 18, { radius: 3 }),
      { ...mark('M8', 60, 18), middle: [60, 5, 0] as Place3 },
      // On another shaft of the same line.
      mark('M8', 90, null),
    ]) {
      expect(said([other], both.slice(1))).toHaveLength(2);
    }
  });
});

describe('the drawing of a part of whose marks one can’t be read', () => {
  it('names what is cut all the same, and lists the threads as well', () => {
    const shape = shaftWith(M8);
    const [read, unread] = [[], true].map((threads) => drawingOf(shape, { threads }));
    expect(unread!.sizes.map(textOf)).toContain('M8 X 1.25 THREAD');
    expect(unread!.sizes).toEqual(read!.sizes);
    expect(unread).toMatchObject({ proven: false, gaps: [...read!.gaps, { what: 'threads' }] });
  });
});

describe('a thread that SolidWorks could neither cut nor mark', () => {
  const left: Place3 = [0, 0, 0];
  const right: Place3 = [LONG, 0, 0];
  const M8_THREAD = [{ what: 'thread', name: 'M8 X 1.25 THREAD' }];
  const gone = (middle: Place3 | null, name = 'M8 × 1.25'): MissingThread => ({ name, middle, radius: middle && 4 }); // prettier-ignore
  const mark = (name: string, middle: Place3, long: number | null = 6): PartThread => ({ name, middle, radius: 4, long }); // prettier-ignore
  const missingOn = (shape: PartShape, missing: MissingThread[], threads: PartThread[] = []) =>
    drawingOf(shape, { missing, threads }).gaps.filter((g) => g.what === 'thread');
  /** A rod with a thread cut on its left end. */
  const rod = shaftWith({ ...M8, to: 12 });

  it('is missing at the end it was for, though the other end has one of that name', () => {
    expect(missingOn(rod, [gone(right)])).toEqual(M8_THREAD);
    expect(missingOn(rod, [gone(left)])).toEqual([]);
    expect(missingOn(rod, [gone(left), gone(right)])).toEqual(M8_THREAD);
    // The designer made it since; or one that goes all along, from whichever end.
    expect(missingOn(rod, [gone(right)], [mark('M8x1.25', right)])).toEqual([]);
    expect(missingOn(shaftWith(M8), [gone(left), gone(right)])).toEqual([]);
    const plain = withoutThreads(rod).shape;
    expect(missingOn(plain, [gone(right)], [mark('M8x1.25', left)])).toEqual(M8_THREAD);
    expect(missingOn(plain, [gone(right)], [mark('M8x1.25', left, null)])).toEqual([]);
    // One of another width in its place isn't it.
    expect(missingOn(plain, [gone(right)], [mark('M7x1', right)])).toEqual(M8_THREAD);
  });

  it('goes by its name alone where the part has no such edge any more, or nobody knew of one', () => {
    for (const nowhere of [gone(null), gone([31, 0, 0])]) {
      expect(missingOn(rod, [nowhere])).toEqual([]);
      expect(missingOn(withoutThreads(rod).shape, [nowhere])).toEqual(M8_THREAD);
    }
  });

  it('is there when the designer made it, whatever SolidWorks or they call it', () => {
    const plain = withoutThreads(rod).shape;
    const isThere = (name: string, missing = 'M8 × 1.25') =>
      [right, null].map((at) => missingOn(plain, [gone(at, missing)], [mark(name, right)]).length === 0); // prettier-ignore
    for (const name of ['M8 × 1.25', 'M8x1.25', 'M8x1.250', 'M8x1.25 - 6g', 'M8', 'M8 x 1.25 LONG'])
      expect(isThere(name), name).toEqual([true, true]);
    // Finer than it was to be, or of the other hand, it is another.
    for (const name of ['M8x1.0', 'M8x1.25 LH', 'M10x1.5'])
      expect(isThere(name), name).toEqual([false, false]);
    // One with a name of its own is known by its place alone.
    expect(isThere('HA 8', 'Ø8.00 × 2.75 PITCH, CORE Ø5.20')).toEqual([true, false]);
    expect(isThere('M8x1.25 left', 'M8 × 1.25 LH')).toEqual([true, true]);
  });
});

describe('the form of a thread that its name doesn’t tell', () => {
  it('is missing on the drawing with its core, where the name has none', () => {
    const gapsOf = (name: string) => {
      const threads = [{ name, middle: [0, 0, 0] as Place3, radius: 4, long: 9 }];
      const { gaps } = drawingOf(withoutThreads(shaftWith(M8)).shape, { threads });
      return gaps.filter((g) => g.what === 'threadForm');
    };
    const [own, core] = ['Ø8.00 × 2.75 PITCH', ', CORE Ø5.20'];
    expect(gapsOf(own + core)).toEqual([{ what: 'threadForm', name: 'Ø8.00 X 2.75 PITCH, CORE Ø5.20 THREAD' }]); // prettier-ignore
    expect(gapsOf(own)).toEqual([{ what: 'threadForm', name: 'Ø8.00 X 2.75 PITCH THREAD', noCore: true }]); // prettier-ignore
    // Called as a machine thread that there is none of, its name tells as little.
    expect(gapsOf('M8 x 2.75')).toEqual([{ what: 'threadForm', name: 'M8 X 2.75 THREAD', noCore: true }]); // prettier-ignore
  });
});

describe('where a shaft ends', () => {
  const sides = [
    [[0, 0], [2, 1.5]],
    [[2, 1.5], [3, 3]],
    [[3, 3], [20, 3]],
    [[20, 3], [22, 5]],
  ] as const; // prettier-ignore

  it('is past its bevel and its point, and not over what gets wider', () => {
    expect(endPast(sides, [3, 3], -1, true)).toBe(0);
    expect(endPast(sides, [20, 3], 1, true)).toBe(20);
    // In a hole it is the other way round: a countersink gets wider.
    expect(endPast(sides, [20, 3], 1, false)).toBe(22);
    expect(endPast(sides, [3, 3], -1, false)).toBe(3);
  });
});
