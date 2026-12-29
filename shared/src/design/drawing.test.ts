import { describe, expect, it } from 'vitest';
import {
  crowdedMarks,
  DrawingPlan,
  marksOfSize,
  onSheet,
  sheetMarks,
  textOf,
  type DrawingSize,
  type ViewKey,
} from './drawing';
import { drawingOf } from './drawing-rules';
import { roundFace, SAMPLE_DRAWING, SAMPLE_SHAPE, wall } from './sample-shape';
import { roundPartOf, type PartShape, type RoundFace } from './shape';
import { cross, dot, type Place3 } from './vectors';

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
  others: 0,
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
/** How far apart a size's two thin lines are, in millimetres of the part. */
const between = (plan: DrawingPlan, size: DrawingSize) => {
  const lines = marksOfSize(plan, size).filter((m) => m.kind === 'line');
  const along = size.ways[0]!.as === 'across' ? 0 : 1;
  return (Math.abs(lines[1]!.to[along] - lines[0]!.to[along]) * plan.scale[1]) / plan.scale[0];
};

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

  it('writes the true size everywhere', () => {
    for (const p of [plan, SAMPLE_DRAWING.plan]) {
      for (const s of p.sizes.filter((x) => ['across', 'up'].includes(x.ways[0]!.as))) {
        expect(between(p, s), s.key).toBeCloseTo(s.value, 6);
      }
    }
  });

  it('is proven when the part can be made again from its sizes, and only then', () => {
    expect(plan).toMatchObject({ proven: true, gaps: [] });
    // Another part than its outline says: something was not seen.
    expect(drawingOf(tube({ volumeMm3: volume - 0.5 })).proven).toBe(false);
  });

  it('is a drawing the bridge and the page can carry', () => {
    expect(DrawingPlan.parse(JSON.parse(JSON.stringify(plan)))).toEqual(plan);
  });

  it('puts nothing in the way of a text', () => {
    expect(crowdedMarks(plan)).toEqual([]);
    // Two sizes dragged onto each other are noticed.
    const [a, b, ...others] = plan.sizes;
    const onto = { ...b!, ways: [{ ...b!.ways[0]!, at: a!.ways[0]!.at }] };
    expect(crowdedMarks({ ...plan, sizes: [a!, onto, ...others] })).not.toEqual([]);
  });

  it('gives small edges in one note for each size, and says how many there are', () => {
    const { plan: grip } = SAMPLE_DRAWING;
    expect(said(on(grip, 'cut', 'bevel'))).toEqual(['2 × 0.50 × 45°']);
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
    const plan = drawingOf(tube({ rounds, flats, volumeMm3: v }));
    expect(said(on(plan, 'side', 'diameter')).sort()).toEqual(['2 × Ø40.00', 'Ø20.00', 'Ø36.00']);
    expect(plan.proven).toBe(true);
  });

  it('is the same whichever way the part lies in SolidWorks', () => {
    const turned = (to: (p: Place3) => Place3): PartShape => {
      const ends = [to(TUBE.min), to(TUBE.max)];
      const face = (f: RoundFace): RoundFace => ({ ...f, on: to(f.on), along: to(f.along) });
      return tube({
        min: [0, 1, 2].map((k) => Math.min(ends[0]![k]!, ends[1]![k]!)) as Place3,
        max: [0, 1, 2].map((k) => Math.max(ends[0]![k]!, ends[1]![k]!)) as Place3,
        rounds: TUBE.rounds.map(face),
        flats: TUBE.flats.map((f) => ({
          ...f,
          looks: to(f.looks),
          rings: f.rings.map((r) => ({ ...r, middle: to(r.middle) })),
        })),
      });
    };
    const alongY = drawingOf(turned(([x, y, z]) => [-y, x, z]));
    const alongZ = drawingOf(turned(([x, y, z]) => [z, y, -x]));
    expect(view(alongY, 'side').make).toEqual({ how: 'named', name: '*Front', turned: -90 });
    expect(view(alongZ, 'side').make).toEqual({ how: 'named', name: '*Right', turned: 0 });
    for (const p of [alongY, alongZ]) {
      expect(p.proven).toBe(true);
      expect(sheetMarks(p)).toEqual(plan.sizes.length > 0 ? sheetMarks(plan) : []);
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

  it('measures from the other end when the left one has no wall', () => {
    const rounds = [
      roundFace('ball', true, [0, 0], [20, 20], [5.857864, 14.142136]),
      roundFace('cylinder', true, [20, 20], [30, 20]),
      roundFace('cylinder', true, [30, 12], [50, 12]),
    ];
    const plan = drawingOf(tube({ rounds, flats: [wall(1, 30, 12, 20), wall(1, 50, 12)] }));
    expect(said(on(plan, 'side', 'length'))).toEqual(['20.00']);
    expect(plan.gaps).toEqual([
      { what: 'overall', along: 'X' },
      { what: 'blend', count: 1 },
    ]);
    expect(plan.proven).toBe(false);
  });

  it('says what else is on the part and has no size', () => {
    const across = (at: number, r: number, turn = 360): RoundFace => ({
      kind: 'cylinder',
      outside: false,
      on: [at, 0, 0],
      along: [0, 0, 1],
      ends: [
        [-20, r],
        [20, r],
      ],
      middle: [0, r],
      turn,
    });
    const gapsOf = (...more: RoundFace[]) =>
      drawingOf(tube({ rounds: [...TUBE.rounds, ...more] })).gaps;
    // A hole through both walls of the tube is one hole, in two halves each.
    const halves = [0, 1].flatMap((): RoundFace[] => [
      { ...across(35, 2, 180), ends: [[7, 2], [20, 2]], middle: [13.5, 2] }, // prettier-ignore
      { ...across(35, 2, 180), ends: [[-20, 2], [-7, 2]], middle: [-13.5, 2] }, // prettier-ignore
    ]);
    expect(gapsOf(...halves, across(28, 3))).toEqual([
      { what: 'hole', diameter: 4, count: 1 },
      { what: 'hole', diameter: 6, count: 1 },
    ]);
    // Something round that doesn't go all the way round is a groove.
    expect(gapsOf(across(35, 2, 140))).toEqual([{ what: 'cuts' }]);
    expect(drawingOf(tube(), true)).toMatchObject({ proven: false, gaps: [{ what: 'threads' }] });
  });
});

describe('a part that is not round', () => {
  const PLATE: PartShape = {
    min: [-20, -5, 0],
    max: [20, 5, 3],
    volumeMm3: 1000,
    pieces: 1,
    rounds: [-10, 10].map((x) => ({
      kind: 'cylinder',
      outside: false,
      on: [x, 0, 1.5],
      along: [0, 0, 1],
      ends: [
        [0, 2],
        [3, 2],
      ],
      middle: [1.5, 2],
      turn: 360,
    })),
    flats: [],
    others: 0,
    corners: [-20, 20].flatMap((x) => [-5, 5].flatMap((y) => [0, 3].map((z): Place3 => [x, y, z]))),
  };

  it('is none because it has a hole in it', () => {
    expect(roundPartOf(PLATE)).toBeNull();
    expect(roundPartOf(SAMPLE_SHAPE)).not.toBeNull();
    // Two bodies are no part a lathe makes.
    expect(roundPartOf({ ...SAMPLE_SHAPE, pieces: 2 })).toBeNull();
  });

  it('gets its views, its overall size, and a list of what is still to be sized', () => {
    const plan = drawingOf(PLATE);
    expect(plan.views.map((v) => v.key)).toEqual(['front', 'top', 'right', 'whole']);
    expect(plan.sizes.map((s) => [s.key, textOf(s), s.ways[0]!.view])).toEqual([
      ['overall X', '40.00', 'front'],
      ['overall Y', '10.00', 'front'],
      ['overall Z', '3.00', 'right'],
    ]);
    expect(plan).toMatchObject({
      proven: false,
      gaps: [{ what: 'hole', diameter: 4, count: 2 }, { what: 'rest' }],
    });
    expect(crowdedMarks(plan)).toEqual([]);
    for (const s of plan.sizes) expect(between(plan, s), s.key).toBeCloseTo(s.value, 6);
  });

  it('is measured across its round ends too, where they are seen as straight lines', () => {
    const end = (x: number): RoundFace => ({
      kind: 'cylinder',
      outside: true,
      on: [x, 0, 1.5],
      along: [0, 1, 0],
      ends: [
        [-5, 5],
        [5, 5],
      ],
      middle: [0, 5],
      turn: 180,
    });
    const plan = drawingOf({ ...PLATE, corners: [], rounds: [end(-15), end(15)] });
    expect(plan.sizes.map((s) => [s.key, textOf(s)])).toEqual([['overall X', '40.00']]);
    expect(plan.gaps).toEqual([
      { what: 'overall', along: 'Y' },
      { what: 'overall', along: 'Z' },
      { what: 'rest' },
    ]);
  });
});
