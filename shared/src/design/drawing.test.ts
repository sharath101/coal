import { describe, expect, it } from 'vitest';
import {
  crowdedMarks,
  DrawingPlan,
  isOffPaper,
  marksOfSize,
  misdrawnSizes,
  onSheet,
  scaleIn,
  sheetMarks,
  sideOfArc,
  textOf,
  textBox,
  viewBox,
  boxesMeet,
  SizeMark,
  type DrawingSize,
  type ViewKey,
} from './drawing';
import { forOlderAddIn } from './bridge';
import { untoldFaces } from './drawing-check';
import { drawingOf, lostMarks, viewsToDraw, withMark, withoutLost } from './drawing-rules';
import { sum, solved, Told } from './drawing-told';
import type { ThreadFacts } from './compare';
import { SAMPLE_SHAPE, sampleDrawings } from './sample-shape';
import { SAMPLE_SHAPES } from './sample-shapes';
import { SAMPLE_DESIGNS } from './samples';
import { solveDesign } from './check';
import { sightOf } from './seen';
import {
  looksOf,
  radiusAt,
  reachOf,
  roundPartOf,
  type FlatFace,
  type PartShape,
  type PartThread,
  type RoundFace,
  type Seam,
} from './shape';
import {
  fieldsMissing,
  fieldsOn,
  followsScale,
  frameOf,
  SAMPLE_FORM,
  SheetForm,
  sheetFrom,
} from './sheet';
import type { SolidStep } from './steps';
import { threadsForSolidWorks } from './thread-cuts';
import { marksFromBefore, threadsOf } from './threads';
import { cross, dot, type Place3 } from './vectors';

// ----- Made-up faces, as COAL reads them, of parts that are turned round X

let faces = 0;
type Spot = [at: number, r: number];
function roundFace(
  kind: RoundFace['kind'],
  outside: boolean,
  from: Spot,
  to: Spot,
  middle: Spot = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2],
): RoundFace {
  const wide = Math.max(from[1], to[1], middle[1]);
  return {
    id: (faces += 1),
    min: [from[0], -wide, -wide],
    max: [to[0], wide, wide],
    kind,
    outside,
    on: [middle[0], 0, 0],
    along: [1, 0, 0],
    side: [0, 1, 0],
    ends: [from, to],
    middle,
    turn: 360,
  };
}
/** A flat face square to X, with its round edges. */
function wall(looks: 1 | -1, at: number, ...radii: number[]): FlatFace {
  const wide = Math.max(...radii);
  return {
    id: (faces += 1),
    min: [at, -wide, -wide],
    max: [at, wide, wide],
    looks: [looks, 0, 0],
    at: looks * at,
    rings: radii.map((radius) => ({ middle: [at, 0, 0], radius })),
  };
}
/** A hole across, along Z, from one height to another. */
const across = (at: number, r: number, from = -20, to = 20): RoundFace => ({
  id: (faces += 1),
  min: [at - r, -r, from],
  max: [at + r, r, to],
  kind: 'cylinder',
  outside: false,
  on: [at, 0, 0],
  along: [0, 0, 1],
  side: [1, 0, 0],
  ends: [
    [from, r],
    [to, r],
  ],
  middle: [(from + to) / 2, r],
  turn: 360,
});

/** A made-up part as in a designer's own drawing: a rim, a taper, a neck, a body, a hole through. */
const TUBE: PartShape = {
  min: [0, -20, -20],
  max: [50, 20, 20],
  volumeMm3: 0,
  pieces: 1,
  rounds: [
    roundFace('cylinder', true, [0, 20], [6, 20]),
    roundFace('cone', true, [6, 20], [12, 15]),
    roundFace('cylinder', true, [12, 15], [22, 15]),
    roundFace('cylinder', true, [22, 20], [50, 20]),
    roundFace('cylinder', false, [0, 7.5], [50, 7.5]),
  ],
  flats: [wall(-1, 0, 7.5, 20), wall(-1, 22, 15, 20), wall(1, 50, 7.5, 20)],
  others: [],
  seams: [],
  corners: [],
};
const cone = (a: number, b: number, h: number) => (Math.PI * h * (a * a + a * b + b * b)) / 3;
const volume = cone(20, 20, 6) + cone(20, 15, 6) + cone(15, 15, 10) + cone(20, 20, 28) - cone(7.5, 7.5, 50); // prettier-ignore
const tube = (change: Partial<PartShape> = {}): PartShape => ({
  ...TUBE,
  volumeMm3: volume,
  ...change,
});

const view = (plan: DrawingPlan, key: ViewKey) => plan.views.find((v) => v.key === key)!;
const on = (plan: DrawingPlan, key: ViewKey, what?: DrawingSize['what']) =>
  plan.sizes.filter((s) => s.ways[0]!.view === key && (!what || s.what === what));
const said = (sizes: DrawingSize[]) => sizes.map(textOf);
/** How far apart a size's two arrows are, in millimetres of the part. */
const between = (plan: DrawingPlan, size: DrawingSize) => {
  const [a, b] = marksOfSize(plan, size).flatMap((m) => (m.kind === 'arrow' ? [m.tip] : []));
  const [way] = size.ways;
  const along = way!.as === 'across' ? 0 : 1;
  return Math.abs(a![along] - b![along]) / scaleIn(plan, view(plan, way!.view));
};
const isDistance = (s: DrawingSize) => ['across', 'up'].includes(s.ways[0]!.as);

describe('the drawing of a round part', () => {
  const plan = drawingOf(tube());

  it('has the views a designer places: the side, the round end beside it, and a cut below', () => {
    expect(plan.views.map((v) => v.key)).toEqual(['side', 'end', 'cut']);
    const [side, end, cut] = plan.views as [DrawingPlan['views'][0], ...DrawingPlan['views']];
    expect(side.make).toEqual({ how: 'named', name: '*Front', turned: 0 });
    expect(end!.at[1]).toBe(side.at[1]);
    expect(end!.at[0]).toBeGreaterThan(side.at[0]);
    expect(cut!.at[0]).toBe(side.at[0]);
    expect(cut!.at[1]).toBeLessThan(side.at[1]);
    expect(plan.scale).toEqual([1, 1]);
  });

  it('gives every length from the left end, the shortest nearest the part', () => {
    const lengths = on(plan, 'side');
    expect(said(lengths)).toEqual(['6.00', '12.00', '22.00', '50.00']);
    const levels = lengths.map((s) => s.ways[0]!.at[1]);
    expect(levels).toEqual([...levels].sort((a, b) => b - a));
    const left = onSheet(plan, view(plan, 'side'), [0, 0, 0])[0];
    for (const s of lengths) {
      const feet = marksOfSize(plan, s).filter((m) => m.kind === 'line');
      expect(Math.min(feet[0]!.from[0], feet[1]!.from[0])).toBeCloseTo(left, 6);
    }
  });

  it('gives each diameter once on the cut, on the side its face is, the smallest nearest', () => {
    const middle = view(plan, 'cut').at[0];
    const mine = on(plan, 'cut', 'diameter');
    const left = mine.filter((s) => s.ways[0]!.at[0] < middle);
    const right = mine.filter((s) => s.ways[0]!.at[0] > middle);
    const byNearness = (sizes: DrawingSize[]) =>
      [...sizes].sort(
        (a, b) => Math.abs(a.ways[0]!.at[0] - middle) - Math.abs(b.ways[0]!.at[0] - middle),
      );
    expect(said(byNearness(left))).toEqual(['Ø15.00', 'Ø30.00', 'Ø40.00']);
    expect(said(byNearness(right))).toEqual(['Ø40.00']);
  });

  it('is proven when the part can be made again from its sizes, and only then', () => {
    expect(plan).toMatchObject({ proven: true, gaps: [] });
    // Another part than its outline says: something was not seen.
    expect(drawingOf(tube({ volumeMm3: volume - 0.5 })).proven).toBe(false);
  });

  it('puts nothing in the way of a text', () => {
    expect(crowdedMarks(plan)).toEqual([]);
    // Two sizes dragged onto each other are noticed.
    const [a, b, ...others] = plan.sizes;
    const onto = { ...b!, ways: [{ ...b!.ways[0]!, at: a!.ways[0]!.at }] };
    expect(crowdedMarks({ ...plan, sizes: [a!, onto, ...others] })).not.toEqual([]);
  });

  it('says whether something stands outside the paper, where a larger sheet would do', () => {
    expect(isOffPaper(plan)).toBe(false);
    /** The drawing with its first size at another place. */
    const drawnAt = (x: number) => {
      const [size, ...others] = plan.sizes;
      const moved = { ...size!, ways: [{ ...size!.ways[0]!, at: [x, 150] as [number, number] }] };
      return { ...plan, sizes: [moved, ...others] };
    };
    const [first] = sheetMarks(drawnAt(100)).flatMap((m) =>
      m.kind === 'text' && m.of === plan.sizes[0]!.key ? [textBox(m)] : [],
    );
    // Half a millimetre within its left edge, and as much beyond it.
    expect(isOffPaper(drawnAt(100 - first![0] + 0.5))).toBe(false);
    expect(isOffPaper(drawnAt(100 - first![0] - 0.5))).toBe(true);
    // A view can be too large for it as well.
    const [view, ...views] = plan.views;
    const aside = { ...view!, at: [plan.sheet.width, view!.at[1]] as [number, number] };
    expect(isOffPaper({ ...plan, views: [aside, ...views] })).toBe(true);
  });

  it('gives small edges in one note for each size, and says how many there are', () => {
    const grip = drawingOf(SAMPLE_SHAPE);
    expect(said(on(grip, 'cut', 'bevel'))).toEqual(['2x 0.50 X 45°']);
    expect(said(on(grip, 'cut', 'radius'))).toEqual(['R1.00']);
    // The lengths run on to the corner the small edge took away: 48, not 47.5.
    expect(said(on(grip, 'side'))).toEqual(['4.00', '9.00', '20.00', '48.00']);
    // The hole is measured from the end it opens at.
    expect(said(on(grip, 'cut', 'length'))).toEqual(['15.00']);
    expect(grip).toMatchObject({ proven: true, gaps: [] });
  });

  it('needs no cut for a solid part: the diameters are on the side view then', () => {
    const rounds = TUBE.rounds.filter((f) => f.outside);
    const flats = [wall(-1, 0, 20), wall(-1, 22, 15, 20), wall(1, 50, 20)];
    const solid = drawingOf(tube({ rounds, flats, volumeMm3: volume + cone(7.5, 7.5, 50) }));
    expect(solid.views.map((v) => v.key)).toEqual(['side', 'end']);
    expect(said(on(solid, 'side', 'diameter')).sort()).toEqual(['Ø30.00', 'Ø40.00', 'Ø40.00']);
    expect(solid.proven).toBe(true);
  });

  it('gives a diameter once when it stands there twice on the same side', () => {
    const rounds = [
      roundFace('cylinder', true, [0, 10], [30, 10]),
      roundFace('cylinder', true, [30, 20], [36, 20]),
      roundFace('cylinder', true, [36, 18], [44, 18]),
      roundFace('cylinder', true, [44, 20], [50, 20]),
    ];
    const flats = [wall(-1, 0, 10), wall(-1, 30, 10, 20), wall(1, 36, 18, 20), wall(-1, 44, 18, 20), wall(1, 50, 20)]; // prettier-ignore
    const v = cone(10, 10, 30) + 2 * cone(20, 20, 6) + cone(18, 18, 8);
    const twice = drawingOf(tube({ rounds, flats, volumeMm3: v }));
    expect(said(on(twice, 'side', 'diameter')).sort()).toEqual(['2x Ø40.00', 'Ø20.00', 'Ø36.00']);
    expect(twice.proven).toBe(true);
  });

  it('is the same whichever way the part lies in SolidWorks', () => {
    const turned = (to: (p: Place3) => Place3): PartShape => {
      const boxed = <T extends { min: Place3; max: Place3 }>(f: T): T => {
        const ends = [to(f.min), to(f.max)] as const;
        return {
          ...f,
          min: [0, 1, 2].map((k) => Math.min(ends[0][k]!, ends[1][k]!)) as Place3,
          max: [0, 1, 2].map((k) => Math.max(ends[0][k]!, ends[1][k]!)) as Place3,
        };
      };
      return boxed(
        tube({
          rounds: TUBE.rounds.map((f) =>
            boxed({ ...f, on: to(f.on), along: to(f.along), side: to(f.side) }),
          ),
          flats: TUBE.flats.map((f) =>
            boxed({
              ...f,
              looks: to(f.looks),
              rings: f.rings.map((r) => ({ ...r, middle: to(r.middle) })),
            }),
          ),
        }),
      );
    };
    const alongY = drawingOf(turned(([x, y, z]) => [-y, x, z]));
    const alongZ = drawingOf(turned(([x, y, z]) => [z, y, -x]));
    expect(view(alongY, 'side').make).toEqual({ how: 'named', name: '*Front', turned: -90 });
    expect(view(alongZ, 'side').make).toEqual({ how: 'named', name: '*Right', turned: 0 });
    for (const p of [alongY, alongZ]) {
      expect(p.proven).toBe(true);
      expect(sheetMarks(p)).toEqual(sheetMarks(plan));
      for (const v of p.views) {
        expect(dot(v.right, v.up)).toBeCloseTo(0, 9);
        // The end is looked at from the right, and the cut from below.
        const viewer = cross(v.right, v.up);
        const { right, up } = view(p, 'side');
        const from = v.key === 'side' ? cross(right, up) : v.key === 'end' ? right : up;
        expect(dot(viewer, from)).toBeCloseTo(v.key === 'cut' ? -1 : 1, 9);
      }
    }
  });

  it('gives a round end its radius and its tip, and measures from the other end', () => {
    const s = 20 * (1 - Math.SQRT1_2);
    const rounds = [
      roundFace('ball', true, [0, 0], [20, 20], [s, 20 * Math.SQRT1_2]),
      roundFace('cylinder', true, [20, 20], [30, 20]),
      roundFace('cylinder', true, [30, 12], [50, 12]),
    ];
    const flats = [wall(1, 30, 12, 20), wall(1, 50, 12)];
    const v = (2 / 3) * Math.PI * 20 ** 3 + cone(20, 20, 10) + cone(12, 12, 20);
    const ball = drawingOf(tube({ rounds, flats, volumeMm3: v }));
    expect(said(on(ball, 'side')).sort()).toEqual(['20.00', '50.00', 'R20.00', 'Ø24.00', 'Ø40.00']);
    expect(ball).toMatchObject({ proven: true, gaps: [] });
    expect(drawingOf(tube({ rounds, flats, volumeMm3: v + 1 })).proven).toBe(false);
  });
});

describe('a ball head', () => {
  /** From its tip to where it is 6 wide, 4 past its middle; and a shaft as wide as that. */
  const at = (turn: number): Spot => [5 - 5 * Math.cos(turn), 5 * Math.sin(turn)];
  const end = Math.PI - Math.asin(3 / 5);
  const ball = roundFace('ball', true, [0, 0], [9, 3], at(end / 2));
  const PIN: PartShape = {
    ...TUBE,
    min: [0, -5, -5],
    max: [40, 5, 5],
    volumeMm3: Math.PI * (162 + 9 * 31),
    rounds: [ball, roundFace('cylinder', true, [9, 3], [40, 3])],
    flats: [wall(1, 40, 3)],
  };

  it('is as wide as its ball where that is level with its middle, and not half-way along it', () => {
    const [from, to, middle] = [[0, 0], [9, 3], at(end / 2)].map(([a, r]) => ({ at: a!, r: r! }));
    const side = { kind: 'arc', from: from!, to: to!, middle: middle! } as const;
    expect(middle!.r).toBeLessThan(4.8);
    expect(reachOf(side)).toEqual({ least: 0, most: expect.closeTo(5, 9) });
    for (const [a, r] of [[1, 3], [5, 5], [8, 4]] as const) expect(radiusAt(side, a)).toBeCloseTo(r, 9); // prettier-ignore
    expect(roundPartOf(PIN)?.widest).toBeCloseTo(5, 9);
  });

  it('gets one radius and no diameter: its middle is on the middle line, as anybody can see', () => {
    const plan = drawingOf(PIN);
    expect(plan).toMatchObject({ proven: true, gaps: [] });
    expect(plan.sizes.map(textOf).sort()).toEqual(['40.00', 'R5.00', 'Ø6.00']);
    expect(crowdedMarks(plan)).toEqual([]);
  });
});

describe('the side of an arc that a size goes to', () => {
  it('is the one towards the other end of the size, or away from there', () => {
    expect(sideOfArc('near', { middle: 5, by: 0, other: 30 })).toBe(1);
    expect(sideOfArc('far', { middle: 5, by: 0, other: 30 })).toBe(-1);
    // Level with it, as on half a ball, it is the side that the arc itself is on.
    for (const to of ['near', 'far'] as const) {
      expect(sideOfArc(to, { middle: 5, by: 0, other: 5 })).toBe(-1);
      expect(sideOfArc(to, { middle: 5, by: 9, other: 5 })).toBe(1);
    }
  });

  it('is found out when it is the wrong one, though the number is right', () => {
    const plan = structuredClone(drawingOf(SAMPLE_SHAPE));
    expect(misdrawnSizes(plan)).toEqual([]);
    const [size] = plan.sizes.filter((s) => s.ways[0]!.as === 'across');
    const [{ on }] = size!.ways as [(typeof plan.sizes)[number]['ways'][number]];
    // As if the size began at the far side of a round end 10 wide.
    const [first] = on as [{ ring: Place3; radius: number }];
    on[0] = { arc: first.ring, radius: 5, by: first.ring, to: 'far' };
    expect(misdrawnSizes(plan)).toEqual([size]);
  });
});

describe('a groove that a program wrote as two halves', () => {
  it('is one groove, with one radius and one place', () => {
    // A quarter of a circle of 3 to its deepest place, and a quarter back.
    const half = 3 * Math.SQRT1_2;
    const rounds = [
      roundFace('cylinder', true, [0, 12], [10, 12]),
      roundFace('ring', true, [10, 12], [13, 9], [13 - half, 12 - half]),
      roundFace('ring', true, [13, 9], [16, 12], [13 + half, 12 - half]),
      roundFace('cylinder', true, [16, 12], [50, 12]),
    ];
    const shape = tube({
      min: [0, -12, -12],
      max: [50, 12, 12],
      rounds,
      flats: [wall(-1, 0, 12), wall(1, 50, 12)],
    });
    const kinds = roundPartOf(shape)?.bands.map((b) => b.kind);
    expect(kinds).toEqual(['straight', 'arc', 'straight']);
    const plan = drawingOf(shape);
    expect(said(on(plan, 'side', 'radius'))).toEqual(['R3.00']);
  });
});

describe('what is cut into a round part', () => {
  const gapsOf = (...more: RoundFace[]) => drawingOf(tube({ rounds: [...TUBE.rounds, ...more] })).gaps; // prettier-ignore

  it('is sized where it is seen face on: how wide, where, and how many', () => {
    const rounds = TUBE.rounds.filter((f) => f.outside);
    const flats = [wall(-1, 0, 20), wall(-1, 22, 15, 20), wall(1, 50, 20)];
    const holes = [across(30, 2), across(40, 2)];
    const plan = drawingOf(tube({ rounds: [...rounds, ...holes], flats }));
    expect(said(on(plan, 'side')).filter((t) => t.startsWith('2x'))).toEqual(['2x Ø4.00']);
    // From the nearer end to the first, and on from it to the next.
    expect(said(on(plan, 'side')).filter((t) => t === '10.00')).toHaveLength(2);
    expect(plan).toMatchObject({ proven: true, gaps: [] });
  });

  it('is named as missing when COAL can’t size it', () => {
    // A hole at a slant.
    const slanted: RoundFace = { ...across(35, 2), along: [0.6, 0, 0.8] };
    expect(gapsOf(slanted)).toEqual([{ what: 'angled', diameter: 4, count: 1 }]);
    // A groove across it, which doesn't go all the way round, and a free form.
    expect(gapsOf({ ...across(35, 2), turn: 140 })).toEqual([{ what: 'cuts' }]);
    const free = { id: 999, min: [0, 0, 0] as Place3, max: [1, 1, 1] as Place3 };
    expect(drawingOf(tube({ others: [free] })).gaps).toEqual([{ what: 'cuts' }]);
  });

  it('knows a thread by its name, and says when there is one it doesn’t know', () => {
    const known = drawingOf(tube(), {
      threads: [{ name: 'M40 × 1.5', middle: [50, 0, 0], radius: 20, long: 12 }],
    });
    expect(said(on(known, 'side', 'words'))).toEqual(['M40 X 1.5 THREAD X 12.00 LONG']);
    expect(known).toMatchObject({ proven: true, gaps: [] });
    // The line from its name ends in the middle of the thread, and not at its very end.
    expect(on(known, 'side', 'words')[0]!.ways[0]!.on).toEqual([{ line: [44, 20, 0] }]);
    expect(drawingOf(tube(), { threads: true })).toMatchObject({
      proven: false,
      gaps: [{ what: 'threads' }],
    });
  });

  /** A shaft with two flats from 20 to 32, as COAL reads it: each flat between two walls of its own. */
  const flatShaft = (): PartShape => {
    const shaft = roundFace('cylinder', true, [0, 10], [50, 10]);
    const half = Math.sqrt(100 - 64);
    const flats = [1, -1].flatMap((side): { face: FlatFace; seams: Seam[] }[] => {
      const flat: FlatFace = {
        id: (faces += 1),
        min: [20, side * 8, -half],
        max: [32, side * 8, half],
        looks: [0, side, 0],
        at: 8,
        rings: [],
      };
      const ends = [20, 32].map((at): { face: FlatFace; seams: Seam[] } => {
        const face: FlatFace = {
          ...wall(at === 20 ? 1 : -1, at, 10),
          min: [at, side > 0 ? 8 : -10, -half],
          max: [at, side > 0 ? 10 : -8, half],
        };
        const seam: Seam = {
          of: [flat.id, face.id],
          runs: 'line',
          from: [at, side * 8, -half],
          to: [at, side * 8, half],
          smooth: false,
          inner: true,
        };
        return { face, seams: [seam] };
      });
      return [{ face: flat, seams: [] }, ...ends];
    });
    return {
      ...TUBE,
      min: [0, -10, -10],
      max: [50, 10, 10],
      volumeMm3: 1,
      rounds: [shaft],
      flats: [wall(-1, 0, 10), wall(1, 50, 10), ...flats.map((f) => f.face)],
      seams: flats.flatMap((f) => f.seams),
      corners: flats.flatMap((f) => f.seams.flatMap((s) => [s.from, s.to])),
    };
  };

  it('says where flats begin and end: their ends are no steps of the outline', () => {
    const plan = drawingOf(flatShaft());
    expect(said(on(plan, 'side')).sort()).toEqual(['12.00', '16.00', '18.00', '50.00', 'Ø20.00']);
    expect(plan).toMatchObject({ proven: true, gaps: [] });
    // The shaft is measured where it is whole, and not across the flats.
    const [wide] = on(plan, 'side', 'diameter');
    expect(between(plan, wide!)).toBeCloseTo(20, 6);
    const at = onSheet(plan, view(plan, 'side'), [26, 0, 0])[0];
    expect(Math.abs(wide!.ways[0]!.at[0] - at)).toBeGreaterThan(6);
  });

  it('is found out when a size is missing, whatever the rules thought', () => {
    const shape = flatShaft();
    const plan = drawingOf(shape);
    expect(untoldFaces(shape, plan)).toEqual([]);
    for (const s of plan.sizes) {
      const without = { ...plan, sizes: plan.sizes.filter((o) => o !== s) };
      expect(untoldFaces(shape, without), textOf(s)).not.toEqual([]);
    }
  });
});

describe('which way a round face looks', () => {
  const face = (more: Partial<RoundFace>): RoundFace => ({
    id: 0,
    kind: 'cylinder',
    outside: true,
    on: [0, 0, 0],
    along: [0, 0, 1],
    side: [1, 0, 0],
    ends: [[0, 5], [4, 5]], // prettier-ignore
    middle: [2, 5],
    turn: 360,
    min: [-5, -5, 0],
    max: [5, 5, 4],
    ...more,
  });
  const looks = (f: RoundFace) => looksOf(f).map((n) => Math.round(n * 1000) / 1000 + 0);
  const half = Math.round(Math.SQRT1_2 * 1000) / 1000;

  it('is away from its line on a shaft, and towards it in a hole', () => {
    expect(looks(face({}))).toEqual([1, 0, 0]);
    expect(looks(face({ outside: false }))).toEqual([-1, 0, 0]);
  });

  it('is upwards too where it is slanted or rounded that way', () => {
    // The slanted top of a boss, and a countersink.
    expect(looks(face({ kind: 'cone', ends: [[3, 5], [4, 4]], middle: [3.5, 4.5] }))).toEqual([half, 0, half]); // prettier-ignore
    expect(looks(face({ kind: 'cone', outside: false, ends: [[3, 5], [4, 6]], middle: [3.5, 5.5] }))).toEqual([-half, 0, half]); // prettier-ignore
    // The rounded top of a boss, and the rounded edge of a hole.
    const by = Math.SQRT1_2;
    expect(looks(face({ kind: 'ring', ends: [[3, 5], [4, 4]], middle: [3 + by, 4 + by] }))).toEqual([half, 0, half]); // prettier-ignore
    expect(looks(face({ kind: 'ring', outside: false, ends: [[3, 5], [4, 6]], middle: [3 + by, 6 - by] }))).toEqual([-half, 0, half]); // prettier-ignore
  });
});

describe('the drawing of a part that is not round', () => {
  const plate = SAMPLE_SHAPES['sunk-plate'];
  const plan = drawingOf(plate);

  it('is none of a lathe because it has a hole in it', () => {
    expect(roundPartOf(plate)).toBeNull();
    expect(roundPartOf(SAMPLE_SHAPE)).not.toBeNull();
    // Two bodies are no part a lathe makes.
    expect(roundPartOf({ ...SAMPLE_SHAPE, pieces: 2 })).toBeNull();
    // Nor is a piece of a round one, such as a curved cage: the line it bends round lies outside it.
    const [x, , z] = SAMPLE_SHAPE.min;
    expect(roundPartOf({ ...SAMPLE_SHAPE, min: [x, 1, z] })).toBeNull();
  });

  it('starts with the view that shows most, and adds only those that show more', () => {
    expect(plan.views.map((v) => v.key)).toEqual(['main', 'above', 'whole']);
    expect(view(plan, 'main').make).toEqual({ how: 'named', name: '*Front', turned: 0 });
    expect(view(plan, 'above').at[0]).toBe(view(plan, 'main').at[0]);
    // Every side is looked at first: which of them are drawn hangs on what is seen.
    expect(viewsToDraw(plate)).toHaveLength(7);
    // Of a round part both ends and the view from above, though this one is drawn with neither the left end nor that:
    // a thread that is only marked can ask for them.
    expect(viewsToDraw(tube())).toHaveLength(6);
  });

  it('is never complete when the part is no closed solid', () => {
    for (const own of [plate, tube()])
      expect(drawingOf({ ...own, pieces: 0 })).toMatchObject({
        proven: false,
        gaps: expect.arrayContaining([{ what: 'open' }]),
      });
  });

  it('gives its holes, slots, corners and edges their sizes, and where they are', () => {
    expect(said(on(plan, 'main')).sort()).toEqual([
      '12.00',
      '14.00',
      '19.00',
      '2x Ø4.00, C’SINK Ø7.00 X 90°',
      '34.00',
      '4.00',
      '4x R5.00',
      '5.00',
      '50.00',
      '7.00',
      '8.00',
    ]);
    // An edge that goes all round is one size, though it is made of a piece for each side and corner.
    expect(said(on(plan, 'above')).sort()).toEqual(['4.00', 'R0.50 ALL ROUND']);
    expect(plan).toMatchObject({ proven: true, gaps: [] });
    expect(crowdedMarks(plan)).toEqual([]);
  });

  it('is found out when a size is missing', () => {
    const missed = plan.sizes.filter((s) => {
      const without = { ...plan, sizes: plan.sizes.filter((o) => o !== s) };
      return untoldFaces(plate, without).length > 0;
    });
    expect(said(plan.sizes.filter((s) => !missed.includes(s)))).toEqual([]);
  });

  it('is found out when a size counts fewer holes than there are: the others may be another thing', () => {
    const [holes] = plan.sizes.filter((s) => s.what === 'diameter' && s.count === 2);
    const only = (count: number) => plan.sizes.map((s) => (s === holes ? { ...s, count } : s));
    expect(untoldFaces(plate, { ...plan, sizes: only(2) })).toEqual([]);
    expect(untoldFaces(plate, { ...plan, sizes: only(1) })).toMatchObject([{ kind: 'cylinder', outside: false }]); // prettier-ignore
  });

  it('puts a size only on what is seen in its view', () => {
    // From above and below there is nothing to see: what those showed goes to another side, or is missing.
    const seen = viewsToDraw(plate).map((v) => ({ ...v, lines: [], hatched: [] }));
    const blind = drawingOf(plate, { seen });
    expect(blind.sizes).toEqual([]);
    expect(blind.proven).toBe(false);
    // What the designer adds by hand is told with its number.
    expect(blind.gaps.filter((g) => g.what === 'overall')).toEqual(
      (['X', 'Y', 'Z'] as const).map((along, way) => ({ what: 'overall', along, size: plate.max[way]! - plate.min[way]! })), // prettier-ignore
    );
    const sight = sightOf([{ right: [1, 0, 0], up: [0, 1, 0], lines: [[[0, 0], [10, 0]]], hatched: [] }], 10); // prettier-ignore
    expect(sight([0, 0, 1], [4, 0, 99])).toBe(true);
    expect(sight([0, 0, 1], [4, 1, 0])).toBe(false);
    expect(sight([0, 1, 0], [4, 0, 0])).toBe(false);
  });
});

describe('the drawing of a pin with a sharp point', () => {
  it('says how long it is, though there is nothing at its point to measure from', () => {
    const rounds = [
      roundFace('cone', true, [0, 0], [6, 3]),
      roundFace('cylinder', true, [6, 3], [40, 3]),
    ];
    const pin: PartShape = { ...TUBE, min: [0, -3, -3], max: [40, 3, 3], rounds, flats: [wall(1, 40, 3)] }; // prettier-ignore
    const plan = drawingOf(pin);
    expect(plan.proven).toBe(false);
    expect(plan.gaps).toContainEqual({ what: 'overall', along: 'X', size: 40 });
  });
});

describe('any drawing', () => {
  const plans = [drawingOf(tube()), ...sampleDrawings().map((s) => s.plan)];

  it('writes the true size everywhere', () => {
    for (const p of plans) {
      for (const s of p.sizes.filter(isDistance)) {
        expect(between(p, s), textOf(s)).toBeCloseTo(s.value, 6);
      }
    }
  });

  it('is one the bridge and the page can carry', () => {
    for (const p of plans) expect(DrawingPlan.parse(JSON.parse(JSON.stringify(p)))).toEqual(p);
  });
});

describe('a drawing for an add-in from before the company’s sheets', () => {
  it('leaves out what that one would write wrong or only half, and names it', () => {
    const [grip, plate] = sampleDrawings().map((s) => s.plan);
    const { plan, left } = forOlderAddIn(plate!);
    // How wide the countersink is, that an edge goes all round, and what is measured over the round
    // ends of the slot.
    expect(said(left).sort()).toEqual(['12.00', '19.00', '2x Ø4.00, C’SINK Ø7.00 X 90°', 'R0.50 ALL ROUND']); // prettier-ignore
    expect(plan.sizes.length + left.length).toBe(plate!.sizes.length);
    // Its picture has a scale of its own, which that one doesn't know.
    expect(plan.views.map((v) => v.key)).toEqual(['main', 'above']);
    // A plain round part it draws whole.
    expect(forOlderAddIn(grip!)).toEqual({ plan: grip, left: [] });
  });
});

describe('what the designer says of a size', () => {
  const plain = drawingOf(tube());
  const size = plain.sizes.find((s) => textOf(s) === '22.00')!;
  const mark = (more: Partial<SizeMark>): SizeMark => ({
    key: size.key,
    what: size.what,
    value: size.value,
    ...more,
  });
  const textWith = (...marks: SizeMark[]) =>
    textOf(drawingOf(tube(), { marks }).sizes.find((s) => s.key === size.key)!);

  it('stands behind its number, as it was typed', () => {
    expect(textWith(mark({ tolerance: { upper: 0.2, lower: -0.2 } }))).toBe('22.00 ±0.20');
    expect(textWith(mark({ tolerance: { upper: 0.05, lower: 0 } }))).toBe('22.00 +0.05/0.00');
    expect(textWith(mark({ critical: true }))).toBe('● 22.00');
    expect(textWith()).toBe('22.00');
  });

  it('gets the room it needs, and what the dot means stands on the sheet', () => {
    const marks = plain.sizes.map((s): SizeMark => ({
      key: s.key,
      what: s.what,
      value: s.value,
      tolerance: { upper: 0.05, lower: -0.02 },
      critical: true,
    }));
    const plan = drawingOf(tube(), { marks, sheet: sheetFrom(SAMPLE_FORM, {}) });
    expect(plan.sizes.every((s) => s.critical)).toBe(true);
    expect(crowdedMarks(plan)).toEqual([]);
    expect(plan.notes.map((n) => n.text)).toEqual(['● CRITICAL DIMENSIONS FOR QC INSPECTION']);
    expect(plain.notes).toEqual([]);
  });

  it('is never put on another size when the part changes', () => {
    const marks = [mark({ value: 23, critical: true })];
    const plan = drawingOf(tube(), { marks });
    expect(plan.sizes.some((s) => s.critical)).toBe(false);
    expect(lostMarks(plan, marks)).toEqual(marks);
    expect(lostMarks(plan, [mark({ critical: true })])).toEqual([]);
  });

  /** 50 long, with two holes of 4 at 17 to either side; and those with a thread each. */
  const plate = SAMPLE_SHAPES['sunk-plate'];
  const M5 = (x: number, pitch: number): PartThread => ({ name: `M5 × ${pitch}`, middle: [x, 0, 2.5], radius: 2, long: null, fromEnd: true }); // prettier-ignore
  /** What the page keeps of a size that QC is to inspect. */
  const forQc = ({ key, what, value, words, at, hasTwin }: DrawingSize): SizeMark => ({ key, what, value, ...(words && { words }), at, ...(hasTwin && { hasTwin }), critical: true }); // prettier-ignore
  /** The sizes that are marked on a drawing of this part, and how many marks are told as lost. */
  const marked = (shape: PartShape, threads: PartThread[], ...marks: SizeMark[]) => {
    const plan = drawingOf(shape, { threads, marks });
    const own = plan.sizes.filter((s) => s.critical);
    return { on: own.map((s) => textOf(s).replace('● ', '')), lost: lostMarks(plan, marks).length };
  };
  const sizeWith = (text: string, threads: PartThread[], shape: PartShape = plate) =>
    drawingOf(shape, { threads }).sizes.find((s) => textOf(s).includes(text))!;
  /** The same part, longer: all that lies further along X than this is moved on. */
  const longer = (shape: PartShape, from: number, by: number): PartShape => {
    const moved = (p: Place3): Place3 => (p[0] > from ? [p[0] + by, p[1], p[2]] : p);
    const box = <F extends { min: Place3; max: Place3 }>(f: F): F => ({ ...f, min: moved(f.min), max: moved(f.max) }); // prettier-ignore
    return {
      ...box(shape),
      rounds: shape.rounds.map((f) => ({ ...box(f), on: moved(f.on) })),
      flats: shape.flats.map((f) => ({ ...box(f), at: f.at + (f.min[0] > from ? by * f.looks[0] : 0), rings: f.rings.map((r) => ({ ...r, middle: moved(r.middle) })) })), // prettier-ignore
      seams: shape.seams.map((s) => ({ ...s, from: moved(s.from), to: moved(s.to) })),
      corners: shape.corners.map(moved),
    };
  };

  it('stays on its own hole, in whatever order a program writes the faces', () => {
    const threads = [M5(17, 0.8), M5(-17, 0.5)];
    const [rounds, flats] = [[...plate.rounds].reverse(), [...plate.flats].reverse()];
    for (const s of drawingOf(plate, { threads }).sizes)
      expect(marked({ ...plate, rounds, flats }, threads, forQc(s))).toEqual({ on: [textOf(s)], lost: 0 }); // prettier-ignore
  });

  it('goes along with a hole that moves, when no other is like it', () => {
    const [both, own] = [[M5(17, 0.8), M5(-17, 0.8)], [M5(17, 0.8), M5(-17, 0.5)]]; // prettier-ignore
    const long = longer(plate, 5, 6);
    const moved = (all: PartThread[]) => all.map((t) => (t.middle[0] > 5 ? { ...t, middle: [23, 0, 2.5] as Place3 } : t)); // prettier-ignore
    expect(marked(long, moved(both), forQc(sizeWith('M5', both)))).toMatchObject({ lost: 0, on: [expect.stringMatching(/^2x Ø4.00/)] }); // prettier-ignore
    // Of two as wide the one that stayed is known. Which one the other was nobody can say: so that is told.
    expect(marked(long, moved(own), forQc(sizeWith('X 0.5', own)))).toMatchObject({ lost: 0, on: [expect.stringContaining('X 0.5')] }); // prettier-ignore
    const lost = forQc(sizeWith('X 0.8', own));
    expect(marked(long, moved(own), lost)).toEqual({ lost: 1, on: [] });
    // Once the designer says something of either of them, that is answered: one for each. Of another size it isn't.
    const plan = drawingOf(long, { threads: moved(own), marks: [lost] });
    const [again, other] = [sizeWith('X 0.8', moved(own), long), sizeWith('R5.00', moved(own), long)]; // prettier-ignore
    const kept = (s: DrawingSize) => ({ ...forQc(s), among: plan.sizes.length });
    expect(withMark(plan, [lost], again, forQc(again))).toEqual([kept(again)]);
    expect(withMark(plan, [lost, { ...lost }], again, forQc(again))).toEqual([lost, kept(again)]);
    expect(withMark(plan, [lost, forQc(again)], again, null)).toEqual([lost]);
    expect(withMark(plan, [lost], other, forQc(other))).toEqual([lost, kept(other)]);
  });

  it('is not taken over by another hole as wide, when its own is gone', () => {
    const own = [M5(17, 0.8), M5(-17, 0.5)];
    const gone = new Set(plate.rounds.filter((f) => f.on[0] > 16 && f.on[0] < 18 && f.turn > 359).map((f) => f.id)); // prettier-ignore
    const without: PartShape = {
      ...plate,
      rounds: plate.rounds.filter((f) => !gone.has(f.id)),
      seams: plate.seams.filter((s) => !s.of.some((id) => gone.has(id))),
    };
    const [left] = own.slice(1);
    expect(said(drawingOf(without, { threads: [left!] }).sizes).filter((t) => t.includes('Ø4.00'))).toHaveLength(1); // prettier-ignore
    expect(marked(without, [left!], forQc(sizeWith('X 0.8', own)))).toEqual({ lost: 1, on: [] });
  });

  it('is lost where its size is one with another now, and that is marked otherwise', () => {
    const [a, b] = ['X 0.8', 'X 0.5'].map((t) => forQc(sizeWith(t, [M5(17, 0.8), M5(-17, 0.5)])));
    const alike = [M5(17, 0.8), M5(-17, 0.8)];
    expect(marked(plate, alike, a!, b!)).toMatchObject({ on: [expect.stringMatching(/^2x/)], lost: 0 }); // prettier-ignore
    const other: SizeMark = { ...b!, tolerance: { upper: 0.1, lower: 0 } };
    expect(marked(plate, alike, a!, other)).toMatchObject({ on: [expect.stringMatching(/^2x/)], lost: 1 }); // prettier-ignore
  });

  describe('when the number of its size has changed', () => {
    /** The tube, so long: each of its lengths begins at the left end. */
    const tubeOf = (long: number): PartShape =>
      tube({
        max: [long, 20, 20],
        rounds: [...TUBE.rounds.slice(0, 3), roundFace('cylinder', true, [22, 20], [long, 20]), roundFace('cylinder', false, [0, 7.5], [long, 7.5])], // prettier-ignore
        flats: [...TUBE.flats.slice(0, 2), wall(1, long, 7.5, 20)],
      });
    const planOf = (long: number) => drawingOf(tubeOf(long));
    const tolerated = (s: DrawingSize) => SizeMark.parse({ ...s, tolerance: { upper: 0.1, lower: -0.1 } }); // prettier-ignore
    /** The marks after the size that reads so was given a tolerance, as they are kept with the design. */
    const given = (plan: DrawingPlan, text: string, marks: SizeMark[] = []) => {
      const own = plan.sizes.find((s) => textOf(s) === text)!;
      return withMark(plan, marks, own, tolerated(own)).map((m) => SizeMark.parse(m));
    };

    it('is answered once the same size is given its own, whatever it reads now', () => {
      let marks = given(planOf(50), '50.00');
      // The last is so much longer that the neck, at 22, comes nearer to what it was.
      for (const long of [56, 60, 120]) {
        const plan = planOf(long);
        expect(lostMarks(plan, marks)).toHaveLength(1);
        marks = given(plan, `${long}.00`, marks);
        expect(marks.map((m) => m.value)).toEqual([long]);
        expect(lostMarks(plan, marks)).toEqual([]);
      }
      // So are all that were lost one after the other. And to say that it has none is an answer too.
      const kept = [50, 56, 60].flatMap((long) => given(planOf(long), `${long}.00`));
      expect(lostMarks(planOf(70), kept)).toEqual(kept);
      expect(given(planOf(70), '70.00', kept).map((m) => m.value)).toEqual([70]);
      const own = planOf(56).sizes.find((s) => textOf(s) === '56.00')!;
      expect(withMark(planOf(56), kept.slice(0, 1), own, null)).toEqual([]);
    });

    it('is not answered by another size that begins at the same end, or goes round the same line', () => {
      const marks = given(planOf(50), '50.00');
      for (const other of ['6.00', '12.00', '22.00'])
        expect(lostMarks(planOf(56), given(planOf(56), other, marks)), other).toEqual(marks);
      // A wider hole through it, with the outside as it was.
      const bored = (r: number) => drawingOf(tube({ rounds: [...TUBE.rounds.slice(0, 4), roundFace('cylinder', false, [0, r], [50, r])], flats: [wall(-1, 0, r, 20), wall(-1, 22, 15, 20), wall(1, 50, r, 20)] })); // prettier-ignore
      const hole = given(bored(7.5), 'Ø15.00');
      expect(lostMarks(bored(8), given(bored(8), 'Ø40.00', hole))).toEqual(hole);
      expect(given(bored(8), 'Ø16.00', hole).map((m) => m.value)).toEqual([16]);
    });

    it('goes on being told where the part has a step more, for nobody can tell which size it was of', () => {
      const marks = given(planOf(50), '50.00');
      const stepped = drawingOf(
        tube({
          max: [56, 20, 20],
          rounds: [roundFace('cylinder', true, [0, 18], [2, 18]), roundFace('cylinder', true, [2, 20], [6, 20]), ...TUBE.rounds.slice(1, 3), roundFace('cylinder', true, [22, 20], [56, 20]), roundFace('cylinder', false, [0, 7.5], [56, 7.5])], // prettier-ignore
          flats: [wall(-1, 0, 7.5, 18), wall(-1, 2, 18, 20), wall(-1, 22, 15, 20), wall(1, 56, 7.5, 20)], // prettier-ignore
        }),
      );
      // The neck, at 22 from the same end, has the name now that the whole length had.
      expect(given(stepped, '22.00')[0]!.key).toBe(marks[0]!.key);
      for (const text of ['22.00', '56.00'])
        expect(lostMarks(stepped, given(stepped, text, marks)), text).toEqual(marks);
      // Nor of one that was kept before COAL knew how many sizes there were.
      const { among: _, ...before } = marks[0]!;
      expect(lostMarks(planOf(56), given(planOf(56), '56.00', [before]))).toEqual([before]);
    });

    it('is of a size that is where that was: the middle of a plate stays, and both its ends move', () => {
      const [first] = plain.sizes as [DrawingSize];
      type At = [from: number, to: number];
      const long = ([from, to]: At, key = 'length 2', way: 0 | 1 = 0): DrawingSize => {
        const end = (n: number): Place3 => (way === 0 ? [n, 0, 0] : [0, n, 0]);
        return { ...first, key, value: to - from, at: [[end(from), end(to)]] };
      };
      const answers = (was: DrawingSize, now: DrawingSize) => {
        const [before, after] = [was, now].map((s) => ({ ...plain, sizes: [s] })) as [DrawingPlan, DrawingPlan]; // prettier-ignore
        return withMark(after, withMark(before, [], was, tolerated(was)), now, null).length === 0;
      };
      expect(answers(long([-25, 25]), long([-28, 28]))).toBe(true);
      expect(answers(long([6, 18]), long([5, 16]))).toBe(true);
      expect(answers(long([30, 40]), long([0, 20]))).toBe(false);
      expect(answers(long([0, 34]), long([0, 40], 'length 3'))).toBe(false);
      expect(answers(long([0, 34]), long([0, 40], 'length 2', 1))).toBe(false);
    });

    it('is forgotten once the designer has seen it, and what is on a size stays', () => {
      const marks = [...given(planOf(50), '50.00'), ...given(planOf(56), '12.00')];
      expect(withoutLost(planOf(56), marks)).toEqual(marks.slice(1));
      expect(withoutLost(planOf(50), marks)).toEqual(marks);
    });
  });

  it('is of a thread by its place too, and says which one it was when that is gone', () => {
    const thread = { name: 'M8 × 1.25', middle: [0, 0, 0] as Place3, radius: 20, long: 5 };
    const name = drawingOf(tube(), { threads: [thread] }).sizes.find((s) => s.what === 'words')!;
    const own = SizeMark.parse(forQc(name));
    expect(marked(tube(), [thread], own)).toEqual({
      on: ['M8 X 1.25 THREAD X 5.00 LONG'],
      lost: 0,
    });
    // One that was kept before it said where it is goes by its key.
    const before = { key: name.key, what: name.what, value: 0, critical: true };
    expect(marked(tube(), [thread], before)).toEqual({ on: ['M8 X 1.25 THREAD X 5.00 LONG'], lost: 0 }); // prettier-ignore
    expect(marked(tube(), [], own)).toEqual({ on: [], lost: 1 });
    expect(textOf({ ...own, count: 1 })).toBe('● M8 X 1.25 THREAD X 5.00 LONG');
  });
});

describe('a company’s own sheet', () => {
  it('is one the bridge can carry, with its frame and its title block found', () => {
    expect(SheetForm.parse(JSON.parse(JSON.stringify(SAMPLE_FORM)))).toEqual(SAMPLE_FORM);
    expect(frameOf(SAMPLE_FORM)).toEqual([12, 12, 582, 408]);
    // It has no cell for a group of products.
    expect(fieldsMissing(SAMPLE_FORM)).toEqual(['group']);
    const { taken } = sheetFrom(SAMPLE_FORM, {});
    expect(taken).toHaveLength(2);
    expect(taken).toContainEqual([402, 12, 582, 72]);
  });

  it('gets its values where they belong: beside a name, under it, or in a property the text follows', () => {
    const cells = Object.fromEntries(fieldsOn(SAMPLE_FORM).map((f) => [f.field, f.into]));
    expect(cells.material).toMatchObject({ at: [expect.any(Number), expect.any(Number)] });
    const follows: SheetForm = {
      ...SAMPLE_FORM,
      words: [
        ...SAMPLE_FORM.words,
        { id: 'Value 1', text: 'Steel', linked: '$PRPSHEET:"Material"', box: [404, 60, 420, 63] },
        { id: 'Value 2', text: 'Plate', linked: '$PRP:"Drawing name"', box: [404, 44, 420, 47] },
        { id: 'Value 3', text: 'Old', linked: 'Old', box: [502, 44, 520, 47] },
        // A mark beside the name of a cell is none of its value.
        { id: 'Mark', text: 'A', linked: 'A', box: [530, 51.5, 532, 54.5] },
      ],
    };
    const { fill } = sheetFrom(follows, { material: 'Ti-6Al-4V', name: 'Cage', set: 'New' });
    expect(fill).toEqual([
      { text: 'Cage', into: { property: 'Drawing name', of: 'drawing' } },
      { text: 'New', into: { note: 'Value 3' } },
      { text: 'Ti-6Al-4V', into: { property: 'Material', of: 'part' } },
    ]);
  });

  it('gets a value beside its name where the cell has only one line', () => {
    const [name] = SAMPLE_FORM.words.filter((w) => w.text === 'SCALE');
    const box: [number, number, number, number] = [403.5, 13, 410, 16];
    const low: SheetForm = {
      ...SAMPLE_FORM,
      lines: [...SAMPLE_FORM.lines, [402, 17, 582, 17]],
      words: SAMPLE_FORM.words.map((w) => (w === name ? { ...w, box } : w)),
    };
    const into = (form: SheetForm) => fieldsOn(form).find((f) => f.field === 'scale')!.into;
    expect(into(low)).toEqual({ at: [411.5, 13], high: 2.25 });
    // With room under it, there.
    const { at } = into(SAMPLE_FORM) as { at: [number, number] };
    expect(at[0]).toBeLessThan(name!.box[2]);
    expect(at[1]).toBeLessThan(name!.box[1]);
  });

  it('is read whichever of the usual names its cells have', () => {
    const call = (from: string, to: string): SheetForm => ({
      ...SAMPLE_FORM,
      words: SAMPLE_FORM.words.map((w) => (w.text === from ? { ...w, text: to, linked: to } : w)),
    });
    for (const [from, to, field] of [
      ['SET NAME', 'Set name / Project name:', 'set'],
      ['PRODUCT NAME', 'MODEL / PRODUCT NAME:', 'name'],
      ['PRODUCT NAME', 'Title', 'name'],
      ['DRAWING NO', 'DWG NO.', 'number'],
      ['DATE:', 'DT:', 'drawnOn'],
      ['SCALE', 'Sheet scale:', 'scale'],
    ] as const) {
      expect(
        fieldsOn(call(from, to)).map((f) => f.field),
        to,
      ).toContain(field);
      expect(
        fieldsOn(call(from, 'CHECKED')).map((f) => f.field),
        from,
      ).not.toContain(field);
    }
  });

  it('is left to fill in what SolidWorks fills in by itself', () => {
    const follows: SheetForm = {
      ...SAMPLE_FORM,
      words: [
        ...SAMPLE_FORM.words,
        { id: 'S', text: '1:1', linked: '$PRP:"SW-Sheet Scale"', box: [404, 14, 420, 17] },
        { id: 'D', text: '30-12-2026', linked: '$PRP:"SW-Short Date"', box: [556, 57.5, 575, 60] },
      ],
    };
    expect(fieldsMissing(follows)).toEqual(['group', 'drawnOn', 'scale']);
    const plan = drawingOf(tube(), { sheet: sheetFrom(follows, { drawnOn: '1-1-2027' }) });
    expect(plan.sheet.fill).toEqual([]);
    expect(follows.words.filter((w) => followsScale(w.linked)).map((w) => w.id)).toEqual(['S']);
  });

  it('is drawn on as large as it goes, clear of what is printed on it, with the scale filled in', () => {
    const sheet = sheetFrom(SAMPLE_FORM, { number: 'MU 1000/00' });
    const plan = drawingOf(tube(), { sheet });
    expect(plan.scale[0]).toBeGreaterThan(plan.scale[1]);
    expect(crowdedMarks(plan)).toEqual([]);
    const texts = sheetMarks(plan).flatMap((m) => (m.kind === 'text' ? [textBox(m)] : []));
    for (const box of [...plan.views.map(viewBox), ...texts]) {
      for (const t of sheet.taken) expect(boxesMeet(box, t)).toBe(false);
    }
    // The whole part stands beside it, as designers do.
    expect(plan.views.at(-1)).toMatchObject({ key: 'whole', shaded: true });
    const scale = plan.sheet.fill.find((f) => f.text === `${plan.scale[0]} : ${plan.scale[1]}`);
    expect(scale).toBeDefined();
    expect(plan.sheet.fill.map((f) => f.text)).toContain('MU 1000/00');
  });
});

describe('the threads of a part COAL built', () => {
  /** A thread of ISO 5835, on a shaft along X from its left end. */
  const HA45 = { core: 3, crest: 0.1, front: 35, back: 3, frontRound: 1, backRound: 0.3 };
  type Own = Partial<Extract<SolidStep, { do: 'thread' }>>;
  const thread = (more: Own = {}): SolidStep => ({ do: 'thread', name: 'Thread', face: '-X', diameter: 4.5, pitch: 1.75, length: 30, form: HA45, names: {}, ...more }); // prettier-ignore
  const shaftOf = (...rounds: RoundFace[]): PartShape => {
    const long = Math.max(...rounds.map((f) => f.max[0]));
    const wide = Math.max(...rounds.map((f) => f.max[1]));
    return { ...TUBE, min: [0, -wide, -wide], max: [long, wide, wide], rounds, flats: [wall(-1, 0, rounds[0]!.ends[0][1]), wall(1, long, rounds.at(-1)!.ends[1][1])] }; // prettier-ignore
  };
  /** A screw: its point, its shaft and its head. */
  const screw = () =>
    shaftOf(
      roundFace('cone', true, [0, 0.6], [4, 2.25]),
      roundFace('cylinder', true, [4, 2.25], [34, 2.25]),
      roundFace('cylinder', true, [34, 4], [37, 4]),
    );
  const told = (steps: SolidStep[], shape: PartShape) =>
    threadsOf(steps, shape).map(({ middle, long, skip }) => [middle, long, skip]);

  it('are as long as they were told, from the end of their shaft with its point', () => {
    const [own] = threadsOf([thread()], screw());
    expect(own).toEqual({ name: 'Ø4.50 × 1.75 PITCH, CORE Ø3.00', middle: [4, 0, 0], radius: 2.25, long: 30, fromEnd: true }); // prettier-ignore
    // As far as its shaft goes, the point counted in, it is all along.
    expect(told([thread({ length: 34 })], screw())).toEqual([[[4, 0, 0], null, undefined]]);
    expect(told([thread({ length: 33.9 })], screw())).toEqual([[[4, 0, 0], 33.9, undefined]]);
    expect(told([thread({ skip: 10, length: 24 })], screw())).toEqual([[[4, 0, 0], 24, 10]]);
  });

  it('end at both bevels of a rod, and go on over a ring cut into it', () => {
    const rod = shaftOf(
      roundFace('cone', true, [0, 2], [1, 3]),
      roundFace('cylinder', true, [1, 3], [9, 3]),
      roundFace('cylinder', true, [9, 2], [10, 2]),
      roundFace('cylinder', true, [10, 3], [19, 3]),
      roundFace('ring', true, [19, 3], [20, 2], [19.7071, 2.7071]),
    );
    const M6: Own = { diameter: 6, pitch: 1, form: undefined };
    // All along both shafts, the ring between them has it say how far it goes: each side of that looks plain.
    expect(told([thread({ ...M6, length: 20 })], rod)).toEqual([[[1, 0, 0], 20, undefined]]);
    expect(told([thread({ ...M6, face: '+X', length: 20 })], rod)).toEqual([[[19, 0, 0], 20, undefined]]); // prettier-ignore
    expect(told([thread({ ...M6, length: 19 })], rod)).toEqual([[[1, 0, 0], 19, undefined]]);
    const plan = drawingOf(rod, { threads: threadsOf([thread({ ...M6, length: 20 })], rod) });
    expect(said(on(plan, 'side', 'words'))).toEqual(['M6 X 1 THREAD X 20.00 LONG']);
    expect(said(plan.sizes).filter((t) => t === 'Ø6.00')).toHaveLength(2);
    // To the ring only: the same shaft goes on behind it, and that has no thread.
    expect(told([thread({ ...M6, length: 9 })], rod)).toEqual([[[1, 0, 0], 9, undefined]]);
    // Behind something wider it is another shaft.
    const ends = shaftOf(
      roundFace('cylinder', true, [0, 3], [9, 3]),
      roundFace('cylinder', true, [9, 5], [12, 5]),
      roundFace('cylinder', true, [12, 3], [20, 3]),
    );
    expect(told([thread({ ...M6, length: 9 })], ends)).toEqual([[[0, 0, 0], null, undefined]]);
  });

  it('are on the shafts they were told to be on', () => {
    const post = (y: number): RoundFace => ({
      ...roundFace('cylinder', true, [6, 2.25], [20, 2.25]),
      on: [6, y, 0],
    });
    const steps = [thread({ face: '+X', length: 10, at: [[8, 0], [-8, 0]] })]; // prettier-ignore
    const shape = shaftOf(post(-8), post(0), post(8));
    expect(told(steps, shape)).toEqual([
      [[20, 8, 0], 10, undefined],
      [[20, -8, 0], 10, undefined],
    ]);
  });

  /** A plate from 0 to 10 along Z with an M4 hole at [6, 2], and what its mouth is made of. */
  const plate = (from: number, to: number, ...mouth: RoundFace[]): PartShape => ({
    ...TUBE,
    min: [-20, -10, 0],
    max: [20, 10, 10],
    rounds: [{ ...across(6, 1.65, from, to), on: [6, 2, 0] }, ...mouth],
  });
  type Hole = Extract<SolidStep, { do: 'hole' }>;
  const hole = (more: Partial<Hole> = {}, depth = 10): SolidStep => ({ do: 'hole', name: 'Hole', plane: 'XY', at: [[6, 2]], from: 10, to: 0, diameter: 3.3, thread: { diameter: 4, pitch: 0.7, depth }, names: {}, ...more }); // prettier-ignore

  it('are in a hole from its mouth, or from the bottom of its counterbore', () => {
    expect(told([hole()], plate(0, 10))).toEqual([[[6, 2, 10], null, undefined]]);
    expect(told([hole({}, 6)], plate(0, 10))).toEqual([[[6, 2, 10], 6, undefined]]);
    // Told from beyond the plate to beyond it, it is all there is of the hole.
    expect(told([hole({ from: 50, to: -50 }, 100)], plate(0, 10))).toEqual([[[6, 2, 10], null, undefined]]); // prettier-ignore
    // A countersink is a part of the hole, and counts.
    const sink = { ...across(6, 1.65, 8, 10), kind: 'cone' as const, on: [6, 2, 0] as Place3, ends: [[8, 1.65], [10, 3.65]] as RoundFace['ends'] }; // prettier-ignore
    expect(told([hole({}, 10)], plate(0, 8, sink))).toEqual([[[6, 2, 8], null, undefined]]);
    expect(told([hole({}, 7)], plate(0, 8, sink))).toEqual([[[6, 2, 8], 7, undefined]]);
    const bore = { ...across(6, 4, 7, 10), on: [6, 2, 0] as Place3 };
    const bored = { counterbore: { diameter: 8, depth: 3 } };
    expect(told([hole(bored, 7)], plate(0, 7, bore))).toEqual([[[6, 2, 7], null, undefined]]);
    expect(told([hole(bored, 5)], plate(0, 7, bore))).toEqual([[[6, 2, 7], 5, undefined]]);
  });

  it('are one in a hole that two steps reach, and two where they don’t meet', () => {
    const below: SolidStep = { do: 'mirror', name: 'Below', of: ['Hole'], plane: 'XY', names: {} };
    const through = { ...plate(-10, 10), min: [-20, -10, -10] as Place3 };
    expect(told([hole({ to: -10 }, 20), below], through)).toEqual([[[6, 2, 10], null, undefined]]);
    // From both ends of one hole they are one where they meet, as long as both: told as the first of them alone,
    // half of the hole would look plain. A program can write such a hole as one wall or as two.
    const halves = { ...through, rounds: [[0, 10], [-10, 0]].map(([from, to]) => ({ ...across(6, 1.65, from, to), on: [6, 2, 0] as Place3 })) }; // prettier-ignore
    for (const shape of [through, halves]) {
      expect(told([hole({ to: 0 }, 10), below], shape)).toEqual([[[6, 2, 10], null, undefined]]);
      expect(told([hole({ to: -10 }, 12), below], shape)).toEqual([[[6, 2, 10], null, undefined]]);
      // And it is in both of them, so neither is taken for a plain one.
      expect(threadsOf([hole({ to: 0 }, 10), below], shape)).toMatchObject([{ on: [[6, 2, 10], [6, 2, -10]] }]); // prettier-ignore
    }
    expect(told([hole({ to: -10 }, 6), below], through)).toEqual([
      [[6, 2, 10], 6, undefined],
      [[6, 2, -10], 6, undefined],
    ]);
    const blind = { ...plate(4, 10, { ...across(6, 1.65, -10, -4), on: [6, 2, 0] }), min: [-20, -10, -10] as Place3 }; // prettier-ignore
    expect(told([hole({ to: 4 }, 6), below], blind)).toEqual([
      [[6, 2, 10], null, undefined],
      [[6, 2, -10], null, undefined],
    ]);
  });

  it('are on a shaft that goes round, and not on a corner of the part that is as wide and higher', () => {
    const post = { ...roundFace('cylinder', true, [2, 2.25], [15, 2.25]), on: [2, 0, 5] as Place3 };
    const corner = { ...roundFace('cylinder', true, [0, 2.25], [20, 2.25]), on: [0, 9, 0] as Place3, turn: 90 }; // prettier-ignore
    const tray = shaftOf(roundFace('cylinder', true, [0, 12], [20, 12]), corner, post);
    const step = thread({ face: '+X', length: 6 });
    expect(told([step], tray)).toEqual([[[15, 0, 5], 6, undefined]]);
    // Written in halves it is a shaft all the same.
    const halves = { ...tray, rounds: [corner, { ...post, turn: 180 }, { ...post, id: 999, turn: 180 }] }; // prettier-ignore
    expect(told([step], halves)).toEqual([[[15, 0, 5], 6, undefined]]);
    // Where the build has cut it, it is there, whatever else is as wide.
    const twin = { ...post, id: 998, on: [2, 0, -5] as Place3 };
    const found: ThreadFacts[] = [{ name: 'Thread', of: 'Thread', step: 'Thread', mark: { at: [15, 0, -5], long: 6 }, cut: false, why: 'asked' }]; // prettier-ignore
    const both = { ...tray, rounds: [...tray.rounds, twin] };
    expect(threadsOf([step], both, found).map((t) => t.middle)).toEqual([[15, 0, -5]]);
  });

  it('go through both walls of a tube, or of a frame, without a word of how long they are', () => {
    const walls = { ...plate(7, 10, { ...across(6, 1.65, -10, -7), on: [6, 2, 0] }), min: [-20, -10, -10] as Place3 }; // prettier-ignore
    expect(told([hole({ to: -10 }, 20)], walls)).toEqual([[[6, 2, 10], null, undefined]]);
    // Only through the first of them it says so.
    expect(told([hole({ to: -10 }, 3)], walls)).toEqual([[[6, 2, 10], 3, undefined]]);
    // And over a ring that is cut into its wall, as on a shaft: each side of that would look plain by itself.
    const ring = { ...across(6, 2.4, -2, 3), on: [6, 2, 0] as Place3 };
    const ringed = { ...plate(3, 10, { ...across(6, 1.65, -10, -2), on: [6, 2, 0] }, ring), min: [-20, -10, -10] as Place3 }; // prettier-ignore
    expect(told([hole({ to: -10 }, 20)], ringed)).toEqual([[[6, 2, 10], 20, undefined]]);
  });

  it('are called what they are, whether they are told by their steps or measured', () => {
    const nameOf = (more: Own) => threadsOf([thread(more)], screw())[0]?.name;
    const wide = { diameter: 4.5, form: undefined };
    expect(nameOf({ left: true, starts: 2 })).toBe('Ø4.50 × 1.75 PITCH LH, 2 STARTS, CORE Ø3.00');
    // An ordinary thread that stands in no standard has the form of all of them, and so a core.
    expect(nameOf({ ...wide, pitch: 0.55 })).toBe('Ø4.50 × 0.55 PITCH, CORE Ø3.90');
    // Nobody told the form of this one, for it is only to be marked: its core is not made up.
    expect(nameOf({ ...wide, onlyMark: 'asked' })).toBe('Ø4.50 × 1.75 PITCH');
    const drilled = (diameter: number, t: Partial<NonNullable<Hole['thread']>>) => threadsOf([hole({ diameter, thread: { diameter: 4, pitch: 0.7, depth: 10, ...t } })], plate(0, 10))[0]?.name; // prettier-ignore
    expect(drilled(3.3, {})).toBe('M4 × 0.7');
    expect(drilled(5.1, { diameter: 6.35, pitch: 1.27 })).toBe('1/4-20');
    const square = { core: 6.5, crest: 0.75, front: 0, back: 0, frontRound: 0, backRound: 0 };
    expect(drilled(6.5, { diameter: 8, pitch: 1.5, form: square })).toBe('Ø8.00 × 1.5 PITCH, CORE Ø6.50'); // prettier-ignore
  });

  it('are said on the drawing with where they begin, and their form is missing', () => {
    const drawn = (more: Own, shape = screw()) => {
      const plan = drawingOf(shape, { threads: threadsOf([thread(more)], shape) });
      const [words] = plan.sizes.filter((s) => s.what === 'words');
      return { said: textOf(words!), at: words!.ways[0]!.on, gaps: plan.gaps };
    };
    const name = 'Ø4.50 X 1.75 PITCH, CORE Ø3.00 THREAD';
    const gaps = [{ what: 'threadForm', name }];
    // The line from its name ends in the middle of what is on the shaft, and not on the point.
    expect(drawn({})).toEqual({
      said: `${name} X 30.00 LONG`,
      at: [{ line: [17, 2.25, 0] }],
      gaps,
    });
    expect(drawn({ skip: 10, length: 20 })).toEqual({ said: `${name} X 20.00 LONG, 10.00 FROM THE LEFT END`, at: [{ line: [20, 2.25, 0] }], gaps }); // prettier-ignore
    // SolidWorks tells of a mark from the edge behind the point: the drawing says the same of it.
    const mark = { name: 'Ø4.5 × 1.75 pitch', middle: [4, 0, 0] as Place3, radius: 2.25 };
    const saidOf = (more: { long: number; skip?: number }) => {
      const plan = drawingOf(screw(), { threads: [{ ...mark, ...more }] });
      return plan.sizes.filter((s) => s.what === 'words').map(textOf);
    };
    expect(saidOf({ long: 26 })).toEqual(['Ø4.5 X 1.75 pitch THREAD X 30.00 LONG']);
    expect(saidOf({ long: 20, skip: 6 })).toEqual(['Ø4.5 X 1.75 pitch THREAD X 20.00 LONG, 10.00 FROM THE LEFT END']); // prettier-ignore
    // From its other end, which is the head's side: the end of the part is what can be measured from.
    expect(drawn({ face: '+X', skip: 10, length: 20 }).said).toBe(`${name} X 20.00 LONG, 13.00 FROM THE RIGHT END`); // prettier-ignore
    // A machine thread that isn't as deep as its name says has a form of its own too.
    const M8: Own = { diameter: 8, pitch: 1.25, length: 20 };
    const rod = shaftOf(roundFace('cylinder', true, [0, 4], [20, 4]));
    const form = { core: 6.2, crest: 0.15, front: 30, back: 30, frontRound: 0, backRound: 0 };
    expect(drawn({ ...M8, form }, rod).gaps).toEqual([{ what: 'threadForm', name: 'M8 X 1.25, CORE Ø6.20 THREAD' }]); // prettier-ignore
    expect(drawn({ ...M8, form: undefined }, rod).gaps).toEqual([]);
  });

  it('are pointed at where they are: behind a collar or a ring too', () => {
    const M6: Own = { diameter: 6, pitch: 1, form: undefined };
    const at = (more: Own, shape: PartShape) => {
      const plan = drawingOf(shape, { threads: threadsOf([thread({ ...M6, ...more })], shape) });
      const [words] = plan.sizes.filter((s) => s.what === 'words');
      return [textOf(words!), words!.ways[0]!.on];
    };
    const collar = (wide: number) =>
      shaftOf(
        roundFace('cylinder', true, [0, 3], [20, 3]),
        roundFace('cylinder', true, [20, wide], [24, wide]),
        roundFace('cylinder', true, [24, 3], [34, 3]),
      );
    const text = 'M6 X 1 THREAD X 8.00 LONG, 16.00 FROM THE RIGHT END';
    for (const wide of [5, 2])
      expect(at({ face: '+X', skip: 16, length: 8 }, collar(wide))).toEqual([text, [{ line: [14, 3, 0] }]]); // prettier-ignore
  });

  it('are read from a mark in SolidWorks with what stays plain before them', () => {
    const rod = shaftOf(roundFace('cone', true, [0, 2.5], [0.5, 3]), roundFace('cylinder', true, [0.5, 3], [30, 3])); // prettier-ignore
    /** The marks that COAL in SolidWorks makes of a thread told by its steps, as it reads them back from the part. */
    const marksOf = (more: Own) => {
      const M6 = thread({ diameter: 6, pitch: 1, form: undefined, ...more }) as Extract<SolidStep, { do: 'thread' }>; // prettier-ignore
      const long = M6.length + (M6.skip ?? 0) - 0.5;
      const facts: ThreadFacts[] = [{ name: 'Thread', of: 'Thread', step: 'Thread', mark: { at: [0.5, 0, 0], long }, cut: false, why: 'asked' }]; // prettier-ignore
      return threadsForSolidWorks({ sizes: [], steps: [], solid: [M6] }, { threads: facts }).flatMap((t) => t.marks.map((m) => ({ name: m.words, middle: m.at, radius: m.edge / 2, long: m.long }))); // prettier-ignore
    };
    const textsOf = (threads: PartThread[]) => {
      const plan = drawingOf(rod, { threads });
      return { said: plan.sizes.filter((s) => s.what === 'words').map(textOf), gaps: plan.gaps };
    };
    const said = ['M6 X 1 THREAD X 12.00 LONG, 8.00 FROM THE LEFT END'];
    expect(textsOf(marksOf({ skip: 8, length: 12 }))).toEqual({ said, gaps: [] });
    expect(textsOf(marksOf({ length: 12 }))).toEqual({ said: ['M6 X 1 THREAD X 12.00 LONG'], gaps: [] }); // prettier-ignore
    // Made shorter by hand than what its words say is plain, nobody knows what is meant.
    const [mark] = marksOf({ skip: 8, length: 12 });
    expect(textsOf([{ ...mark!, long: 6 }])).toEqual({ said: [], gaps: [{ what: 'threads' }] });
  });

  it('are as long as was told on a part from before threads were cut, whose marks begin behind the bevel', () => {
    const rod = shaftOf(roundFace('cone', true, [0, 2.5], [0.5, 3]), roundFace('cylinder', true, [0.5, 3], [30, 3])); // prettier-ignore
    const steps = [thread({ diameter: 6, pitch: 1, form: undefined, length: 18 })];
    const mark: PartThread = { name: 'M6 x 1', middle: [0.5, 0, 0], radius: 3, long: 18 };
    const saidOf = (threads: PartThread[]) =>
      drawingOf(rod, { threads }).sizes.filter((s) => s.what === 'words').map(textOf); // prettier-ignore
    expect(saidOf(marksFromBefore([mark], steps))).toEqual(['M6 X 1 THREAD X 18.00 LONG']);
    expect(saidOf(threadsOf(steps, rod))).toEqual(['M6 X 1 THREAD X 18.00 LONG']);
    // Any other counts from its own edge: one that the designer made longer or shorter, and one of theirs.
    for (const own of [
      { ...mark, long: 15 },
      { ...mark, name: 'M6x0.75' },
      { ...mark, long: null },
    ])
      expect(marksFromBefore([own], steps)).toEqual([own]);
    expect(saidOf(marksFromBefore([{ ...mark, long: 15 }], steps))).toEqual(['M6 X 1 THREAD X 15.50 LONG']); // prettier-ignore
    // It is so in a hole under a countersink too.
    const drilled: SolidStep[] = [hole({}, 7)];
    const [sunk] = marksFromBefore([{ name: 'M4 x 0.7', middle: [6, 2, 8], radius: 1.65, long: 7 }], drilled); // prettier-ignore
    expect(sunk).toMatchObject({ long: 7, fromEnd: true });
  });

  it('are found from its steps, those of the copies of a hole too', () => {
    const steps: SolidStep[] = [
      {
        do: 'hole',
        name: 'Hole',
        plane: 'XY',
        at: [[-20, 4]],
        from: 10,
        to: 0,
        diameter: 3.3,
        thread: { diameter: 4, pitch: 0.7, depth: 6 },
        names: {},
      },
      { do: 'repeat_row', name: 'Row', of: 'Hole', axis: 'X', spacing: 15, count: 2, names: {} },
      { do: 'mirror', name: 'Other side', of: ['Row'], plane: 'XZ', names: {} },
    ];
    const threads = threadsOf(steps, SAMPLE_SHAPES['sunk-plate']);
    expect(threads.map((t) => t.middle)).toEqual([
      [-20, 4, 10],
      [-5, 4, 10],
      [-20, -4, 10],
      [-5, -4, 10],
    ]);
    expect(threads[0]).toMatchObject({ name: 'M4 × 0.7', radius: 1.65, long: 6 });
  });

  it('are none where none is marked', () => {
    for (const s of SAMPLE_DESIGNS.filter((d) => !d.facts.threads)) {
      const steps = solveDesign(s.recipe);
      if (steps.ok) expect(threadsOf(steps.steps, SAMPLE_SHAPE), s.key).toEqual([]);
    }
  });
});

describe('the threads in the holes of a plate', () => {
  /** 4 thick, with two holes of 4 at 17 to either side, countersunk from above: each is plain from 2.5 down. */
  const plate = SAMPLE_SHAPES['sunk-plate'];
  type Told = Partial<PartThread> & { x?: number; above?: boolean };
  const M5 = ({ x = 17, above = true, ...more }: Told = {}): PartThread => ({ name: 'M5 × 0.8', middle: [x, 0, above ? 2.5 : 0], radius: 2, long: null, fromEnd: true, ...more }); // prettier-ignore
  const drawn = (...threads: PartThread[]) => {
    const plan = drawingOf(plate, { threads });
    const holes = said(plan.sizes).filter((t) => t.includes('Ø4.00')).map((t) => t.replace(', C’SINK Ø7.00 X 90°', '')); // prettier-ignore
    return { holes: holes.sort(), plan };
  };
  const inBoth = (more: Told) => [-17, 17].map((x) => M5({ ...more, x }));

  it('are said of the hole they are in: one that is plain, or has another, is another hole', () => {
    expect(drawn(...inBoth({})).holes).toEqual(['2x Ø4.00, M5 X 0.8 THREAD']);
    const { holes, plan } = drawn(M5());
    expect(holes).toEqual(['Ø4.00', 'Ø4.00, M5 X 0.8 THREAD']);
    expect(plan).toMatchObject({ proven: true, gaps: [] });
    // And the line from its name goes to that one.
    const own = plan.sizes.find((s) => s.after?.includes('THREAD'));
    expect(own!.ways[0]!.on).toEqual([{ ring: [17, 0, 2.5], radius: 2 }]);
    for (const [other, said] of [
      [{ long: 2 }, 'M5 X 0.8 THREAD X 2.00 LONG'],
      [{ name: 'M5 × 0.8 LH' }, 'M5 X 0.8 LH THREAD'],
      [{ name: 'M5 × 0.5' }, 'M5 X 0.5 THREAD'],
    ] as const)
      expect(drawn(M5(), M5({ ...other, x: -17 })).holes).toEqual(['Ø4.00, M5 X 0.8 THREAD', `Ø4.00, ${said}`].sort()); // prettier-ignore
  });

  it('say from which side they go, where that isn’t the one that is looked at', () => {
    // The plate is looked at from above. All the way through it makes no difference where they begin.
    expect(drawn(...inBoth({ above: false })).holes).toEqual(['2x Ø4.00, M5 X 0.8 THREAD']);
    expect(drawn(...inBoth({ above: false, long: 4 })).holes).toEqual(['2x Ø4.00, M5 X 0.8 THREAD X 4.00 LONG']); // prettier-ignore
    expect(drawn(...inBoth({ long: 3 })).holes).toEqual(['2x Ø4.00, M5 X 0.8 THREAD X 3.00 LONG']);
    expect(drawn(...inBoth({ above: false, long: 2 })).holes).toEqual(['2x Ø4.00, M5 X 0.8 THREAD X 2.00 LONG FROM THE OTHER SIDE']); // prettier-ignore
    // One hole from above and one from below, as long, are not alike.
    expect(drawn(M5({ long: 2 }), M5({ x: -17, above: false, long: 2 })).holes).toEqual([
      'Ø4.00, M5 X 0.8 THREAD X 2.00 LONG',
      'Ø4.00, M5 X 0.8 THREAD X 2.00 LONG FROM THE OTHER SIDE',
    ]);
  });

  it('are in every hole alike where an older COAL in SolidWorks tells of the first in a row alone', () => {
    const holesOf = (...threads: PartThread[]) =>
      said(drawingOf(plate, { threads, isOneForAll: true }).sizes)
        .filter((t) => t.includes('Ø4.00'))
        .map((t) => t.replace(', C’SINK Ø7.00 X 90°', ''));
    expect(holesOf(M5())).toEqual(['2x Ø4.00, M5 X 0.8 THREAD']);
    expect(holesOf(M5({ x: -17, long: 2 }))).toEqual(['2x Ø4.00, M5 X 0.8 THREAD X 2.00 LONG']);
    // One that has a mark of its own keeps that, and without any none is made up.
    expect(holesOf(M5(), M5({ x: -17, name: 'M5 × 0.5' })).sort()).toEqual(['Ø4.00, M5 X 0.5 THREAD', 'Ø4.00, M5 X 0.8 THREAD']); // prettier-ignore
    expect(holesOf()).toEqual(['2x Ø4.00']);
  });

  it('are all said of one hole, together where they are the same from both sides', () => {
    const two = (long: number) => [M5({ long: 1.8 }), M5({ above: false, long })];
    expect(drawn(...two(1.8)).holes).toEqual(['Ø4.00', 'Ø4.00, M5 X 0.8 THREAD X 1.80 LONG BOTH SIDES']); // prettier-ignore
    expect(drawn(...two(1.5)).holes).toEqual(['Ø4.00', 'Ø4.00, M5 X 0.8 THREAD X 1.80 LONG, M5 X 0.8 THREAD X 1.50 LONG FROM THE OTHER SIDE']); // prettier-ignore
  });

  it('are listed where SolidWorks has nothing of them, until every hole that fits has one', () => {
    const gone = (name: string) => ({ name, middle: null, radius: null });
    const missing = [gone('M5 × 0.8'), gone('M5 × 0.8')];
    const own = [{ what: 'thread', name: 'M5 X 0.8 THREAD' }];
    const drawn = (threads: PartThread[]) => drawingOf(plate, { threads, missing });
    expect(drawn([])).toMatchObject({ proven: false, gaps: own });
    // One like it is no sign that the other was made: that one's hole is still plain.
    expect(drawn([M5()])).toMatchObject({ proven: false, gaps: own });
    expect(drawn([M5({ name: 'M5 x 0.8' }), M5({ x: -17 })])).toMatchObject({ proven: true, gaps: [] }); // prettier-ignore
    // A thread that was added goes by what its mark would have said.
    const added = { threads: [], missing: [gone('M5 × 0.8, FIRST 2.00 PLAIN'), gone('M5 × 0.8')] };
    expect(drawingOf(plate, added)).toMatchObject({ proven: false, gaps: own });
    // A hole of 4 is none for an M8.
    const M8 = [{ what: 'thread', name: 'M8 X 1.25 THREAD' }];
    expect(drawingOf(plate, { threads: inBoth({}), missing: [gone('M8 × 1.25')] })).toMatchObject({ proven: false, gaps: M8 }); // prettier-ignore
  });
});

describe('a thread that is marked with a name of its own', () => {
  const rod = { ...TUBE, max: [20, 3, 3] as Place3, min: [0, -3, -3] as Place3, volumeMm3: 180 * Math.PI, rounds: [roundFace('cylinder', true, [0, 3], [20, 3])], flats: [wall(-1, 0, 3), wall(1, 20, 3)] }; // prettier-ignore
  const gapsOf = (name: string) => drawingOf(rod, { threads: [{ name, middle: [0, 0, 0], radius: 3, long: 9 }] }).gaps; // prettier-ignore

  it('has no known form when it is called as a machine thread that there is none of', () => {
    for (const name of ['M6x1', 'M6 × 1 LH, 2 STARTS', 'M6x0.75 - 6g', 'M6', '1/4-20'])
      expect(gapsOf(name), name).toEqual([]);
    // So the ones of COAL in SolidWorks from before threads were cut called a bone screw's.
    for (const name of ['M4.5 x 1.75', 'M6.5 x 2.75', 'M6 x 1.75'])
      expect(gapsOf(name), name).toMatchObject([{ what: 'threadForm' }]);
  });
});

describe('what a drawing tells of a part’s numbers', () => {
  it('is known once it follows from what was said, and not before', () => {
    const told = new Told();
    expect(told.tell({ a: 1 })).toBe(true);
    expect(told.tell({ b: 1, a: -1 })).toBe(true);
    expect(told.knows('b')).toBe(true);
    expect(told.knows('c')).toBe(false);
    // Said again another way, it is no news.
    expect(told.isNews({ b: 2, a: 5 })).toBe(false);
    expect(told.tell({ b: 1 })).toBe(false);
  });

  it('gives the numbers back from a start that is only roughly right', () => {
    const at = solved([sum({ a: 1 }, 0), sum({ b: 1, a: -1 }, 12)], new Map([['a', 0.4], ['b', 9]])); // prettier-ignore
    expect(at!.get('b')).toBeCloseTo(12, 9);
    // Two things that can't both be true.
    expect(solved([sum({ a: 1 }, 0), sum({ a: 1 }, 1)], new Map([['a', 0]]))).toBeNull();
  });
});
