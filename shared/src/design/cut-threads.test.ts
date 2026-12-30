import { describe, expect, it } from 'vitest';
import { openThreads, radiusByName, withoutThreads } from './cut-threads';
import { roundPartOf, type OtherFace, type PartShape, type RoundFace, type Seam } from './shape';
import type { Place3 } from './vectors';

// ----- A made-up shaft along X with a thread really cut into it, as a program writes one: three faces
// that wind for each groove, and the shaft in pieces of half a turn between them.

interface Cut {
  /** How wide the shaft is, half of it, and how deep the groove. */
  r: number;
  deep: number;
  pitch: number;
  /** How far the sides of the groove lean, in degrees. */
  lean?: number;
  starts?: number;
  leftHanded?: boolean;
  /** Where the thread goes, on a shaft from 0 to 20. */
  from?: number;
  to?: number;
}
const LONG = 20;
const share = (n: number) => n - Math.floor(n);

function shaftWith({
  r,
  deep,
  pitch,
  lean = 30,
  starts = 1,
  leftHanded = false,
  from = 0,
  to = LONG,
}: Cut): PartShape {
  // prettier-ignore
  let id = 0;
  const next = () => (id += 1);
  const lead = pitch * starts;
  const box = { min: [from, -r, -r] as Place3, max: [to, r, r] as Place3 };
  const [low, narrow] = [r - deep, pitch / 8 / lead];
  const wide = narrow + (deep * Math.tan((lean * Math.PI) / 180)) / lead;
  const others = Array.from({ length: starts }, (_, i) => i / starts + 0.1).flatMap((middle) =>
    [
      [[low, middle - narrow], [low, middle + narrow]],
      [[low, middle - narrow], [r, middle - wide]],
      [[low, middle + narrow], [r, middle + wide]],
    ].map((edges): OtherFace => ({
      id: next(),
      ...box,
      winds: {
        on: [0, 0, 0],
        along: [1, 0, 0],
        zero: [0, 1, 0],
        pitch: leftHanded ? -lead : lead,
        reach: [from, to],
        edges: edges.map(([at, phase]): [number, number] => [at!, share(phase!)]),
      },
    })),
  ); // prettier-ignore
  const piece = (a: number, b: number, turn: number): RoundFace => ({
    id: next(),
    min: [a, -r, -r],
    max: [b, r, r],
    kind: 'cylinder',
    outside: true,
    on: [a, 0, 0],
    along: [1, 0, 0],
    side: [0, 1, 0],
    ends: [
      [a, r],
      [b, r],
    ],
    middle: [(a + b) / 2, r],
    turn,
  });
  const rounds: RoundFace[] = [];
  for (let at = from; at < to; at += pitch / 2)
    rounds.push(piece(at, Math.min(at + pitch, LONG), 180));
  // What the thread leaves alone.
  if (from > 0) rounds.push(piece(0, from + pitch / 2, 360));
  if (to < LONG) rounds.push(piece(to - pitch / 2, LONG, 360));
  const flats = ([-1, 1] as const).map((looks) => {
    const at = looks < 0 ? 0 : LONG;
    return {
      id: next(),
      min: [at, -r, -r] as Place3,
      max: [at, r, r] as Place3,
      looks: [looks, 0, 0] as Place3,
      at: looks * at,
      rings: [{ middle: [at, 0, 0] as Place3, radius: r }],
    };
  });
  const seams = rounds.map((f, i): Seam => ({
    of: [f.id, others[(i % 2) + 1]!.id],
    runs: 'other',
    from: [0, r, 0],
    to: [0, -r, 0],
    smooth: false,
    inner: false,
  })); // prettier-ignore
  return {
    min: [0, -r, -r],
    max: [LONG, r, r],
    volumeMm3: 0,
    pieces: 1,
    rounds,
    flats,
    others,
    seams,
    corners: [],
  };
}
const metric = (pitch: number) => 0.5413 * pitch;
const nameOf = (cut: Cut) => withoutThreads(shaftWith(cut)).threads.map((t) => t.name);

describe('a thread that is really cut into a part', () => {
  it('is taken off, and leaves the plain shaft it was cut into', () => {
    const { shape, threads } = withoutThreads(shaftWith({ r: 4, deep: metric(1.25), pitch: 1.25 }));
    expect(shape.others).toEqual([]);
    expect(shape.rounds).toMatchObject([{ turn: 360, ends: [[0, 4], [LONG, 4]], min: [0, -4, -4] }]); // prettier-ignore
    expect(roundPartOf(shape)).toMatchObject({ long: LONG, widest: 4 });
    expect(threads).toMatchObject([{ radius: 4, long: null, cut: { whole: true } }]);
    expect(openThreads(threads)).toEqual([]);
  });

  it('is called metric only when its width, its pitch and its sides are', () => {
    expect(nameOf({ r: 4, deep: metric(1.25), pitch: 1.25 })).toEqual(['M8 × 1.25']);
    expect(nameOf({ r: 4, deep: metric(1), pitch: 1 })).toEqual(['M8 × 1']);
    // A shaft is turned a little small for its thread.
    expect(nameOf({ r: 3.95, deep: metric(1.25), pitch: 1.25 })).toEqual(['M8 × 1.25']);
    expect(nameOf({ r: 4.15, deep: metric(1.25), pitch: 1.25 })).toEqual(['Ø8.30 × 1.25 PITCH']);
    expect(nameOf({ r: 4, deep: metric(1.25), pitch: 1.25, lean: 15 })).toEqual(['Ø8.00 × 1.25 PITCH']); // prettier-ignore
    // As steep as no metric thread of that width: a bone screw.
    expect(nameOf({ r: 3.25, deep: 1, pitch: 2.75 })).toEqual(['Ø6.50 × 2.75 PITCH']);
  });

  it('says how many wind beside each other, and which way', () => {
    expect(nameOf({ r: 3.25, deep: 0.8, pitch: 2.5, starts: 2 })).toEqual(['Ø6.50 × 2.5 PITCH, 2 STARTS']); // prettier-ignore
    expect(nameOf({ r: 4, deep: metric(1.25), pitch: 1.25, leftHanded: true })).toEqual(['M8 × 1.25 LH']); // prettier-ignore
  });

  it('is left open where it ends somewhere on its shaft', () => {
    const cut = { r: 4, deep: metric(1.25), pitch: 1.25, from: 8 };
    const { shape, threads } = withoutThreads(shaftWith(cut));
    expect(shape.rounds).toMatchObject([{ ends: [[0, 4], [LONG, 4]] }]); // prettier-ignore
    expect(threads).toMatchObject([{ cut: { whole: false, from: [8, 0, 0], to: [LONG, 0, 0] } }]);
    expect(openThreads(threads)).toHaveLength(1);
  });

  it('is pointed at on top of it, whichever side is asked for', () => {
    const [thread] = withoutThreads(shaftWith({ r: 4, deep: metric(1.25), pitch: 1.25 })).threads;
    // The middle of its groove is a tenth of a turn on, so half a turn from there is a ridge.
    const ridge = (turn: number) => share(0.6 + turn);
    for (const [way, turn] of [
      [[0, 1, 0], 0],
      [[0, 0, 1], 0.25],
      [[0, -1, 0], 0.5],
    ] as [Place3, number][]) {
      const [x, y, z] = thread!.cut!.top(way);
      expect([y, z]).toEqual([4 * way[1], 4 * way[2]]);
      expect(share(x / 1.25)).toBeCloseTo(ridge(turn), 6);
      expect(Math.abs(x - LONG / 2)).toBeLessThan(1.25);
    }
  });

  it('is nothing to a part without one', () => {
    const plain = { ...shaftWith({ r: 4, deep: 1, pitch: 1 }), others: [] };
    expect(withoutThreads(plain)).toEqual({ shape: plain, threads: [] });
  });
});

describe('the name of a thread', () => {
  it('says how wide its shaft is', () => {
    expect(['M8 × 1.25', 'M8 X 1.25 THREAD', 'Ø6.50 × 2.75 PITCH', 'G 1/4'].map(radiusByName)).toEqual([4, 4, 3.25, null]); // prettier-ignore
  });
});
