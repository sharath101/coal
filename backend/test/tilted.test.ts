import { DesignRecipe, drawingOf, SAMPLE_DESIGNS, solveDesign, throughInWords, viewsToDraw, type DesignFacts } from '@coal/shared'; // prettier-ignore
import { describe, expect, it } from 'vitest';
import { patientBuilder, PATIENT } from './patient-builder';

/**
 * Holes, cuts and bodies at an angle in COAL's own build (docs/designs.md#at-an-angle), each held to a sum that owes it nothing.
 * Made-up parts.
 */
const builder = patientBuilder();
const size = (name: string, value: number, unit = 'mm') => ({ name, value, unit, source: 'given' });
const built = async (sizes: unknown[], steps: unknown[]) => {
  const solved = solveDesign(DesignRecipe.parse({ sizes, steps }));
  if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
  const r = await builder.build(solved.steps, undefined, solved.reaches, solved.threads);
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r;
};
const volumesOf = ({ facts }: { facts: DesignFacts }) => facts.volumes;
const RADIANS = Math.PI / 180;
const tan = (degrees: number) => Math.tan(degrees * RADIANS);

/** A plate 60 by 40, as thick as 5, its back at 0. */
const PLATE = [size('Long', 60), size('Wide', 40), size('Thick', 5)];
const plate = { do: 'pull', name: 'Plate', plane: 'XY', outline: { shape: 'rectangle', length: '=Long', width: '=Wide' }, from: 0, to: '=Thick' }; // prettier-ignore

describe('a hole at an angle', () => {
  const HOLE = [...PLATE, size('Hole', 4), size('Up', 35, 'deg'), size('In', 10, 'deg'), size('Seat', 7), size('Deep', 3), size('Aside', 12), size('Over', 6)]; // prettier-ignore
  const hole = (more: object) => ({ do: 'hole', name: 'Hole', plane: 'XY', at: [['=Aside', '=Over']], from: '=Thick', to: -50, diameter: '=Hole', ...more }); // prettier-ignore

  it(
    'takes as much out of a plate as a straight one, longer by how steep it is',
    async () => {
      for (const [tilt, steep] of [
        [[{ toward: '+Y', by: '=Up' }], tan(35)],
        [[{ toward: '-Y', by: '=Up' }, { toward: '+X', by: '=In' }], Math.hypot(tan(35), tan(10))], // prettier-ignore
      ] as const) {
        const { facts, through } = await built(HOLE, [plate, hole({ tilt })]);
        // A slanted bar between two level faces: as wide as it is, as long as the way through.
        const long = 5 * Math.hypot(1, steep);
        expect(facts.volumes[1]).toBeCloseTo(-Math.PI * 4 * long, 2);
        // Its middle is half way through, on its own line.
        const [dx, dy] = tilt.length === 1 ? [0, 2.5 * tan(35)] : [2.5 * tan(10), -2.5 * tan(35)];
        [12 + dx, 6 + dy, 2.5].forEach((v, i) => expect(facts.centres![1]![i]).toBeCloseTo(v, 2));
        // And it comes out where its line does.
        const wall = through[0]!.at[0]![0]!;
        expect([wall.from.looks, wall.to.looks]).toEqual(['+Z', '-Z']);
        [12, 6, 5].forEach((v, i) => expect(wall.from.at[i]).toBeCloseTo(v, 2));
        [12 + 2 * dx, 6 + 2 * dy, 0].forEach((v, i) => expect(wall.to.at[i]).toBeCloseTo(v, 1.5));
      }
    },
    PATIENT,
  );

  it(
    'leaves no wedge over its seat: that is a slanted bar down to its floor, and the hole goes on from there',
    async () => {
      const tilt = [{ toward: '+Y', by: '=Up' }];
      const { facts } = await built(HOLE, [plate, hole({ tilt, counterbore: { diameter: '=Seat', depth: '=Deep' } })]); // prettier-ignore
      // Cut off level by the face, a slanted bar is as long as its own middle, where its floor lies under all of the face. Of
      // the hole the rest is left, from the floor on.
      const long = 5 / Math.cos(35 * RADIANS);
      const seat = Math.PI * 3.5 ** 2 * 3;
      const rest = Math.PI * 4 * (long - 3);
      expect(facts.volumes[1]).toBeCloseTo(-(seat + rest), 2);
    },
    PATIENT,
  );

  it(
    'has its thread cut from face to face, whichever way it leans, and on its deeper side too',
    async () => {
      const own = { diameter: '=Hole - Pitch', thread: { diameter: '=Hole', pitch: '=Pitch' } };
      const block = { ...plate, to: '=2*Thick' };
      const sizes = [...HOLE, size('Pitch', 0.7), size('Lean', 31, 'deg')];
      const cut = async (...tilt: [toward: string, by: string][]) => {
        const at = [['=Aside', '=Over']];
        const step = hole({ ...own, at, from: '=2*Thick', ...(tilt.length > 0 && { tilt: tilt.map(([toward, by]) => ({ toward, by })) }) }); // prettier-ignore
        const { facts } = await built(sizes, [block, step]);
        const [thread] = facts.threads!;
        if (!thread!.cut) throw new Error(`${thread!.why}: ${thread!.say}`);
        return { ...thread!, steep: Math.hypot(1, ...tilt.map(([, by]) => tan(by === '=Lean' ? 31 : 10))) }; // prettier-ignore
      };
      const straight = await cut();
      // Line by line along it a slanted hole is longer by how steep it is, and its groove takes the same share of each.
      for (const ways of [
        [['+Y', '=Lean']],
        [['-X', '=Lean']],
        [
          ['+X', '=Lean'],
          ['-Y', '=In'],
        ],
        [
          ['-Y', '=Lean'],
          ['+X', '=In'],
        ],
      ] as [string, string][][]) {
        // prettier-ignore
        const { volume, at, steep } = await cut(...ways);
        expect(volume / straight.volume / steep, JSON.stringify(ways)).toBeCloseTo(1, 1.6);
        expect(at!.ends).toEqual(['free', 'free']);
        // Its turns are counted from a side that is square to it.
        expect(at!.side.reduce((sum, v, i) => sum + v * at!.way[i]!, 0)).toBeCloseTo(0, 5);
      }
      // One that stops inside is as deep as it is told, counted from the middle of its mouth.
      const blind = await built(sizes, [block, hole({ ...own, from: '=2*Thick', to: '=Thick - Deep', thread: { ...own.thread, depth: '=Thick' }, tilt: [{ toward: '+Y', by: '=Lean' }] })]); // prettier-ignore
      const [thread] = blind.facts.threads!;
      expect(thread).toMatchObject({ cut: true, at: { to: 5, ends: ['free', 'shut'] } });
    },
    PATIENT,
  );

  it(
    'goes right through a nail at 130 degrees, turned about its middle',
    async () => {
      const NAIL = [size('Nail', 11), size('Length', 120), size('Screw', 6.5), size('Place', 90), size('Tilt', 40, 'deg')]; // prettier-ignore
      const nail = { do: 'pull', name: 'Nail', plane: 'YZ', outline: { shape: 'circle', diameter: '=Nail' }, from: 0, to: '=Length' }; // prettier-ignore
      const cross = { do: 'hole', name: 'Recon hole', plane: 'XY', at: [['=Place', 0]], from: 50, to: -50, hinge: 0, diameter: '=Screw', tilt: [{ toward: '+X', by: '=Tilt' }] }; // prettier-ignore
      const { facts, through } = await built(NAIL, [nail, cross]);
      // Two bars that cross: slice by slice along Y each is a parallelogram, as wide as the hole there and as high as the nail.
      let volume = 0;
      const n = 20_000;
      for (let i = 0; i < n; i += 1) {
        const y = -3.25 + (6.5 * (i + 0.5)) / n;
        volume += ((4 * Math.sqrt(3.25 ** 2 - y ** 2) * Math.sqrt(5.5 ** 2 - y ** 2)) / Math.cos(40 * RADIANS)) * (6.5 / n); // prettier-ignore
      }
      // The library measures a part of 11400 mm3 to about a hundred-thousandth.
      expect(Math.abs(facts.volumes[1]! + volume)).toBeLessThan(0.15);
      // Its middle crosses that of the nail just where it was told to.
      [90, 0, 0].forEach((v, i) => expect(facts.centres![1]![i]).toBeCloseTo(v, 2));
      expect(throughInWords(through)).toEqual({ 'Recon hole': ['in at X 85.38, Y 0, Z 5.5 of the side that looks +Z; out at X 94.62, Y 0, Z -5.5 of the side that looks -Z'] }); // prettier-ignore
    },
    PATIENT,
  );

  it(
    'says where it goes on into a second wall, where it ends inside, and where its middle goes past',
    async () => {
      const U = [...HOLE, size('Gap', 20), size('Floor', 8)];
      const block = { ...plate, to: '=Gap + Floor' };
      const gap = { do: 'cut', name: 'Gap', plane: 'XY', outline: { shape: 'rectangle', length: '=Long - 2*Thick', width: '=Wide - 2*Thick' }, from: '=Gap + Floor', to: '=Floor' }; // prettier-ignore
      const side = { do: 'hole', name: 'Side hole', plane: 'XZ', at: [[0, '=Gap']], from: '=Wide/2', to: '=-Long', diameter: '=Hole', tilt: [{ toward: '-Z', by: '=In' }] }; // prettier-ignore
      const blind = { ...side, name: 'Short hole', to: '=Wide/2 - Deep' };
      const past = { ...side, name: 'Notch', at: [['=Long/2 + Hole/4', '=Gap']] };
      const words = throughInWords((await built(U, [block, gap, side])).through)['Side hole']![0]!; // prettier-ignore
      expect(words).toMatch(/^in at X 0, Y 20, Z 20 .*\+Y; out at .*-Y; in again at .*\+Y; out at .*-Y$/); // prettier-ignore
      expect(throughInWords((await built(U, [block, blind])).through)['Short hole']![0]).toMatch(/\+Y; ends inside the part at/); // prettier-ignore
      expect(throughInWords((await built(U, [block, past])).through)['Notch']).toEqual(['its middle goes past the part: only its edge cuts into it']); // prettier-ignore
    },
    PATIENT,
  );
});

describe('a cut and a body at an angle', () => {
  it(
    'takes a slanted slab out of a plate, in two ways at once as well',
    async () => {
      const sizes = [...PLATE, size('Pocket', 9), size('Slot', 3), size('Up', 25, 'deg'), size('In', 12, 'deg')]; // prettier-ignore
      const cut = { do: 'cut', name: 'Slot', plane: 'XY', outline: { shape: 'rectangle', at: ['=Pocket', 0], length: '=Pocket', width: '=Slot' }, from: '=Thick', to: -50 }; // prettier-ignore
      for (const [tilt, steep] of [
        [[{ toward: '+X', by: '=Up' }], tan(25)],
        [
          [
            { toward: '+X', by: '=Up' },
            { toward: '-Y', by: '=In' },
          ],
          Math.hypot(tan(25), tan(12)),
        ],
      ] as const) {
        // prettier-ignore
        const { facts } = await built(sizes, [plate, { ...cut, tilt }]);
        expect(facts.volumes[1]).toBeCloseTo(-9 * 3 * 5 * Math.hypot(1, steep), 2);
      }
    },
    PATIENT,
  );

  it(
    'stands a barrel on a plate at 135 degrees, bored right through, with its foot cut off level',
    async () => {
      const sizes = [size('Plate length', 80), size('Plate width', 19), size('Plate thickness', 6), size('Barrel', 12.6), size('Bore', 8), size('Barrel length', 38), size('Barrel tilt', 45, 'deg')]; // prettier-ignore
      const tilt = [{ toward: '-X', by: '=Barrel tilt' }];
      const barrel = { do: 'pull', name: 'Barrel', plane: 'XY', outline: { shape: 'circle', diameter: '=Barrel' }, from: '=-Barrel', to: '=Barrel length', hinge: 0, tilt }; // prettier-ignore
      const foot = { do: 'cut', name: 'Foot', plane: 'XY', outline: { shape: 'rectangle', length: '=Plate length', width: '=Plate length' }, from: 0, to: -50 }; // prettier-ignore
      const side = { do: 'pull', name: 'Side plate', plane: 'XY', outline: { shape: 'rectangle', length: '=Plate length', width: '=Plate width' }, from: 0, to: '=Plate thickness' }; // prettier-ignore
      const bore = { do: 'hole', name: 'Bore', plane: 'XY', at: [[0, 0]], from: 60, to: -60, hinge: 0, diameter: '=Bore', tilt: [{ toward: '+X', by: '=Barrel tilt' }] }; // prettier-ignore
      const { facts } = await built(sizes, [barrel, foot, side, bore]);
      const [whole, off, added, bored] = facts.volumes as [number, number, number, number];
      const area = Math.PI * 6.3 ** 2;
      expect(whole).toBeCloseTo(area * (38 + 12.6), 2);
      // What is left stands on the plate's underside, as long as its own middle from there: 38.
      expect(whole + off).toBeCloseTo(area * 38, 2);
      // Of the plate the barrel has as much already as it takes to get through: 6 mm at 45 degrees.
      expect(added).toBeCloseTo(80 * 19 * 6 - area * 6 * Math.SQRT2, 2);
      expect(bored).toBeCloseTo(-Math.PI * 16 * 38, 2);
      // The top of the barrel stands furthest out: 38 along 45 degrees, and half its width more.
      expect(facts.sizeMm.z).toBeCloseTo((38 + 6.3) * Math.SQRT1_2, 2);
    },
    PATIENT,
  );
});

describe('copies round another direction of the part', () => {
  it(
    'points three holes at the middle of a cup',
    async () => {
      const sizes = [size('Cup', 52), size('Wall', 4), size('Screw', 6.5), size('Tilt', 30, 'deg'), size('Screws', 3, 'count')]; // prettier-ignore
      const half = (r: string) => ({ through: [`=(${r})*cos(45)`, `=(${r})*sin(45)`] });
      const shell = { do: 'spin', name: 'Shell', plane: 'XY', axis: 'Y', points: [['=Cup/2 - Wall', 0], ['=Cup/2', 0], half('Cup/2'), [0, '=Cup/2'], [0, '=Cup/2 - Wall'], half('Cup/2 - Wall')] }; // prettier-ignore
      const hole = { do: 'hole', name: 'Screw hole', plane: 'XZ', at: [[0, 0]], from: '=Cup', to: '=-Wall', hinge: 0, diameter: '=Screw', tilt: [{ toward: '-X', by: '=Tilt' }] }; // prettier-ignore
      const ring = { do: 'repeat_circle', name: 'Screw holes', of: 'Screw hole', axis: 'Y', count: '=Screws' }; // prettier-ignore
      const { facts, through } = await built(sizes, [shell, hole, ring]);
      // Out of a wall between two balls a hole that points at their middle takes the difference of two caps with a bar under each.
      const upTo = (r: number) => (2 / 3) * Math.PI * (r ** 3 - (r ** 2 - 3.25 ** 2) ** 1.5);
      const one = upTo(26) - upTo(22);
      expect(facts.volumes[1]! / -one).toBeCloseTo(1, 3);
      expect(facts.volumes[2]! / (-2 * one)).toBeCloseTo(1, 3);
      // In where it was asked for: 30 degrees from the top, on the side it doesn't lean to.
      const wall = through[0]!.at[0]![0]!;
      [26 * 0.5, 26 * Math.cos(30 * RADIANS), 0].forEach((v, i) => expect(wall.from.at[i]).toBeCloseTo(v, 1)); // prettier-ignore
    },
    PATIENT,
  );

  it(
    'grinds the three faces of a trocar tip',
    async () => {
      const sizes = [size('Pin', 4), size('Length', 60), size('Tip angle', 15, 'deg'), size('Faces', 3, 'count')]; // prettier-ignore
      const pin = { do: 'pull', name: 'Pin', plane: 'YZ', outline: { shape: 'circle', diameter: '=Pin' }, from: 0, to: '=Length' }; // prettier-ignore
      const face = { do: 'cut', name: 'Tip face', plane: 'XY', outline: { shape: 'points', points: [['=Length', 0], ['=Length - Pin*3', '=Pin*3*tan(Tip angle)'], ['=Length', '=Pin*3*tan(Tip angle)']] }, from: 50, to: -50 }; // prettier-ignore
      const ring = { do: 'repeat_circle', name: 'Tip faces', of: 'Tip face', axis: 'X', count: '=Faces' }; // prettier-ignore
      const volumes = volumesOf(await built(sizes, [pin, face, ring]));
      // Slice by slice along the pin: a triangle that grows from the tip on, until the round of the pin cuts its corners off.
      const areaAt = (x: number) => {
        const a = x * tan(15);
        const corner = 2 * a;
        if (corner <= 2) return 3 * Math.sqrt(3) * a ** 2;
        const over = Math.acos(Math.min(1, a / 2));
        return Math.max(0, Math.PI * 4 - 3 * (4 * over - a * Math.sqrt(Math.max(0, 4 - a ** 2))));
      };
      const n = 40_000;
      const deep = 2 / tan(15);
      let left = 0;
      for (let i = 0; i < n; i += 1) left += areaAt((deep * (i + 0.5)) / n) * (deep / n);
      const ground = -(volumes[1]! + volumes[2]!);
      expect(ground / (Math.PI * 4 * deep - left)).toBeCloseTo(1, 3);
    },
    PATIENT,
  );
});

it(
  'makes what the first designer asked for: a neck cage with two screws, one up and one down, that come out of its top and its underside',
  async () => {
    const sizes = [size('Width', 16), size('Depth', 13), size('Height', 7), size('Wall', 3), size('Screw', 3.5), size('Seat', 5.5), size('Seat depth', 2), size('Screw place', 4), size('Screw height', 0.8), size('Screw length', 9), size('Screw angle', 35, 'deg'), size('Inward angle', 8, 'deg'), size('Corner', 2.5)]; // prettier-ignore
    const body = { do: 'pull', name: 'Body', plane: 'XZ', outline: { shape: 'rectangle', length: '=Width', width: '=Depth', corner: '=Corner' }, from: '=-Height/2', to: '=Height/2' }; // prettier-ignore
    const window = { do: 'cut', name: 'Window', plane: 'XZ', outline: { shape: 'rectangle', length: '=Width - 2*Wall', width: '=Depth - 3*Wall', corner: '=Corner/2' }, from: 50, to: -50 }; // prettier-ignore
    const screw = (name: string, x: string, y: string, tilt: object[]) => ({ do: 'hole', name, plane: 'XY', at: [[x, y]], from: '=Depth/2', to: '=Depth/2 - Screw length', diameter: '=Screw', counterbore: { diameter: '=Seat', depth: '=Seat depth' }, tilt }); // prettier-ignore
    const { facts, through } = await built(sizes, [
      body,
      window,
      screw('Upper screw hole', '=Screw place', '=-Screw height', [{ toward: '+Y', by: '=Screw angle' }, { toward: '-X', by: '=Inward angle' }]), // prettier-ignore
      screw('Lower screw hole', '=-Screw place', '=Screw height', [{ toward: '-Y', by: '=Screw angle' }, { toward: '+X', by: '=Inward angle' }]), // prettier-ignore
    ]);
    // The one is the other turned half round, so each takes as much; and no bit of the front is left standing in a seat.
    expect(facts.volumes[2]).toBeCloseTo(facts.volumes[3]!, 2);
    const words = throughInWords(through);
    expect(words['Upper screw hole']![0]).toMatch(/^in at X 4, Y -0\.8, Z 6\.5 of the side that looks \+Z; out at .* of the side that looks (\+Y|-Z)/); // prettier-ignore
    expect(words['Lower screw hole']![0]).toMatch(/^in at X -4, Y 0\.8, Z 6\.5 of the side that looks \+Z; out at .* of the side that looks (-Y|-Z)/); // prettier-ignore
  },
  PATIENT,
);

it(
  'names what stands at an angle on a drawing, which can’t size it yet',
  async () => {
    const drawn = async (key: string) => {
      const { sizes, steps } = SAMPLE_DESIGNS.find((s) => s.key === key)!.recipe;
      // The small marks round the nail are none of this.
      const { step } = await built(sizes, steps.filter((s) => !/mark/.test(s.name))); // prettier-ignore
      const { shape, seen } = (await builder.read(step, viewsToDraw))!;
      return drawingOf(shape, { seen });
    };
    const [plate, nail, barrel] = await Promise.all(['angled-plate', 'angled-nail', 'angled-barrel'].map(drawn)); // prettier-ignore
    expect(plate!.gaps).toEqual([{ what: 'angled', diameter: 4, count: 2 }]);
    expect(nail!.gaps).toEqual([{ what: 'angled', diameter: 5, count: 1 }]);
    expect(barrel!.gaps.filter((g) => g.what !== 'overall')).toEqual([{ what: 'angled', diameter: 8, count: 1 }, { what: 'angled', diameter: 12, count: 1, isBody: true }]); // prettier-ignore
    for (const plan of [plate!, nail!, barrel!]) {
      expect(plan.proven).toBe(false);
      // Nothing is measured across it as if it went straight in.
      expect(plan.sizes.filter((s) => [4, 5, 8, 12].includes(s.value) && s.what === 'diameter')).toEqual([]); // prettier-ignore
    }
  },
  PATIENT,
);
