import { describe, expect, it } from 'vitest';
import { bridgeFor, TILTS_FROM } from './bridge';
import { solveDesign } from './check';
import { crossedTilts } from './noticed';
import {
  DesignRecipe,
  FACES,
  PLANE_AXES,
  PLANES,
  type Face,
  type Plane,
  type SolidStep,
  type SolidTilt,
} from './steps';
import { clearing, intoFace, tiltedWays } from './tilt';
import { cross, dot, plus, times, type Place3 } from './vectors';
import { stepsInWords } from './words';

const unit = (face: string): Place3 => {
  const sign = face.startsWith('-') ? -1 : 1;
  return [0, 1, 2].map((i) => ('XYZ'[i] === face.at(-1) ? sign : 0)) as Place3;
};
const sidesOf = (plane: Plane): Face[] => FACES.filter((f) => f.slice(1) !== PLANE_AXES[plane].out);
/** Every plane, both ways, toward each side and toward two at once. */
const ALL = PLANES.flatMap((plane) =>
  [1, -1].flatMap((sign) =>
    sidesOf(plane).flatMap((one) => [
      { plane, sign, ways: [{ toward: one, by: 35 }] },
      ...sidesOf(plane)
        .filter((other) => other.slice(1) !== one.slice(1))
        .map((other) => ({
          plane,
          sign,
          ways: [
            { toward: one, by: 35 },
            { toward: other, by: 12 },
          ],
        })),
    ]),
  ),
);

const size = (name: string, value: number, unit = 'mm') => ({ name, value, unit, source: 'given' });
const SIZES = [size('Long', 40), size('Wide', 24), size('Thick', 6), size('Hole', 4), size('Sink', 8), size('Cone', 90, 'deg'), size('Seat', 7), size('Seat deep', 2), size('Aside', 11), size('Over', 5), size('Deep', 12), size('Up', 30, 'deg'), size('In', 10, 'deg'), size('None', 0, 'deg'), size('Flat', 85, 'deg'), size('Bar', 10)]; // prettier-ignore
const plate = { do: 'pull', name: 'Plate', plane: 'XY', outline: { shape: 'rectangle', length: '=Long', width: '=Wide' }, from: 0, to: '=Thick' }; // prettier-ignore
const hole = (more: object = {}) => ({ do: 'hole', name: 'Hole', plane: 'XY', at: [['=Aside', '=Over']], from: '=Thick', to: '=Thick - Deep', diameter: '=Hole', tilt: [{ toward: '+Y', by: '=Up' }], ...more }); // prettier-ignore
const cut = (outline: object, more: object = {}) => ({ do: 'cut', name: 'Cut', plane: 'XY', outline, from: '=Thick', to: '=Thick - Deep', tilt: [{ toward: '+X', by: '=Up' }], ...more }); // prettier-ignore
const solve = (...steps: object[]) => solveDesign(DesignRecipe.parse({ sizes: SIZES, steps: [plate, ...steps] })); // prettier-ignore
const last = (...steps: object[]) => {
  const r = solve(...steps);
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r.steps.at(-1)! as Extract<SolidStep, { do: 'hole' | 'cut' | 'pull' }>;
};
const saidOf = (...steps: object[]) => {
  const r = solve(...steps);
  return r.ok ? [] : r.problems.map((p) => p.detail);
};

describe('a step that is tilted', () => {
  it('goes toward each side by the angle that is seen from there', () => {
    for (const { plane, sign, ways } of ALL) {
      const { way } = tiltedWays(plane, sign, ways);
      const straight = times(unit(PLANE_AXES[plane].out), sign);
      expect(dot(way, way)).toBeCloseTo(1, 12);
      for (const { toward, by } of ways) {
        const seen = (Math.atan2(dot(way, unit(toward)), dot(way, straight)) * 180) / Math.PI;
        expect(seen, JSON.stringify({ plane, sign, ways })).toBeCloseTo(by, 9);
      }
    }
  });

  it('is the same whichever of its two angles is told first', () => {
    for (const { plane, sign, ways } of ALL) {
      const [a, b] = [ways, [...ways].reverse()].map((w) => tiltedWays(plane, sign, w).way);
      a!.forEach((v, i) => expect(v).toBeCloseTo(b![i]!, 12));
    }
  });

  it('goes straight into a slanted face, told on the plane that it goes most nearly square to', () => {
    for (const { plane, sign, ways } of ALL) {
      const { way } = tiltedWays(plane, sign, ways);
      const told = intoFace(times(way, -1));
      expect(told).toMatchObject({
        plane,
        goes: `${sign > 0 ? '+' : '-'}${PLANE_AXES[plane].out}`,
      });
      expect(new Map(told.tilt.map((t) => [t.toward, t.by]))).toEqual(new Map(ways.map((w) => [w.toward, w.by]))); // prettier-ignore
    }
    // One that is as far from two planes, and one that is square to the part all the same.
    expect(intoFace([Math.SQRT1_2, 0, Math.SQRT1_2])).toEqual({ plane: 'XY', goes: '-Z', tilt: [{ toward: '-X', by: 45 }] }); // prettier-ignore
    expect(intoFace([0, -1, 0])).toEqual({ plane: 'XZ', goes: '+Y', tilt: [] });
  });

  it('is turned and never mirrored: its own directions stay square to each other, on the same hand', () => {
    for (const { plane, sign, ways } of ALL) {
      const { first, second, way } = tiltedWays(plane, sign, ways);
      for (const [p, q, is] of [[first, first, 1], [second, second, 1], [first, second, 0], [first, way, 0], [second, way, 0]] as const) expect(dot(p, q)).toBeCloseTo(is, 12); // prettier-ignore
      const axes = PLANE_AXES[plane];
      const hand = dot(cross(unit(axes.first), unit(axes.second)), times(unit(axes.out), sign));
      expect(dot(cross(first, second), way)).toBeCloseTo(hand, 12);
    }
    // The one that the plane is turned about first stays where it is. By hand: 30 up, going back.
    const { first, second, way } = tiltedWays('XY', -1, [{ toward: '+Y', by: 30 }]);
    expect(first).toEqual([1, 0, 0]);
    [0, Math.cos(Math.PI / 6), 0.5].forEach((v, i) => expect(second[i]).toBeCloseTo(v, 12));
    [0, 0.5, -Math.cos(Math.PI / 6)].forEach((v, i) => expect(way[i]).toBeCloseTo(v, 12));
  });

  it('begins so far back that nothing of its mouth is left standing on the face, with room to spare', () => {
    const outlines = [
      { shape: 'circle', at: [0, 0], diameter: 6 },
      { shape: 'rectangle', at: [0, 0], length: 9, width: 4, corner: 1 },
      { shape: 'slot', at: [0, 0], length: 9, width: 4, along: 'X' },
      { shape: 'slot', at: [0, 0], length: 9, width: 4, along: 'Y' },
      { shape: 'slot', at: [0, 0], length: 9, width: 4, along: 'Z' },
      { shape: 'points', points: [[-2, -3], [7, 0], [1, 5]] }, // prettier-ignore
    ] as const;
    const placesOf = (o: (typeof outlines)[number], plane: Plane): [number, number][] => {
      if (o.shape === 'points') return o.points.map(([a, b]) => [a, b]);
      if (o.shape === 'circle') return Array.from({ length: 48 }, (_, i) => [3 * Math.cos((i * Math.PI) / 24), 3 * Math.sin((i * Math.PI) / 24)]); // prettier-ignore
      const isAcross = o.shape === 'slot' && o.along !== PLANE_AXES[plane].first;
      const [a, b] = isAcross ? [2, 4.5] : [4.5, 2];
      return [[-a, -b], [a, -b], [a, b], [-a, b]]; // prettier-ignore
    };
    for (const { plane, sign, ways } of ALL) {
      const tilt = tiltedWays(plane, sign, ways);
      const straight = times(unit(PLANE_AXES[plane].out), sign);
      for (const o of outlines) {
        if (o.shape === 'slot' && o.along === PLANE_AXES[plane].out) continue;
        const back = clearing(plane, o as never, tilt);
        /** How deep under the face the lowest place of its beginning lies, when it begins so far back. */
        const deepest = (by: number) => Math.max(...placesOf(o, plane).map(([a, b]) => dot(plus(plus(times(tilt.first, a), times(tilt.second, b)), times(tilt.way, -by)), straight))); // prettier-ignore
        const what = `${o.shape} ${JSON.stringify({ plane, sign, ways })}`;
        expect(deepest(back / 1.2), what).toBeLessThan(1e-9);
        expect(deepest(back / 2.5), what).toBeGreaterThan(0);
        // For one angle it is twice what it takes.
        if (ways.length === 1 && o.shape !== 'circle') expect(deepest(back / 2)).toBeCloseTo(0, 9);
      }
    }
  });
});

describe('a tilt as it is told', () => {
  it('turns a hole about the place where it opens, and counts its depth along itself', () => {
    const { at, from, to, tilt, names } = last(hole({ at: [['=Aside', '=Over'], ['=-Aside', 0]] })) as Extract<SolidStep, { do: 'hole' }>; // prettier-ignore
    expect({ at, from, to }).toEqual({ at: [[11, 5], [-11, 0]], from: 6, to: -6 }); // prettier-ignore
    expect(tilt).toMatchObject({ level: 6, on: 12, ways: [{ toward: '+Y', by: 30, turn: 30 }] });
    expect(tilt!.about).toBeUndefined();
    expect(tilt!.back).toBeCloseTo(4 * Math.tan(Math.PI / 6), 9);
    expect(names['tilt[0].by']).toBe('Up');
  });

  it('clears the whole of a wider mouth', () => {
    for (const [more, wide] of [
      [{ countersink: { diameter: '=Sink', angle: '=Cone' } }, 8],
      [{ counterbore: { diameter: '=Seat', depth: '=Seat deep' } }, 7],
    ] as const) {
      // prettier-ignore
      expect(last(hole(more)).tilt!.back).toBeCloseTo(wide * Math.tan(Math.PI / 6), 9);
    }
  });

  it('turns one that goes right through a bar about its middle, and begins where it is told to', () => {
    const through = last(hole({ from: 20, to: -20, hinge: 0 }));
    expect(through.tilt).toMatchObject({ level: 0, on: 20, back: 20 });
  });

  it('draws a cut about its own middle, and keeps where that is', () => {
    const pocket = last(cut({ shape: 'rectangle', at: ['=Aside', '=-Over'], length: '=Sink', width: '=Hole' })); // prettier-ignore
    expect(pocket).toMatchObject({ outline: { at: [0, 0], length: 8, width: 4 }, tilt: { about: [11, -5], level: 6 } }); // prettier-ignore
    expect(pocket.tilt!.back).toBeCloseTo(8 * Math.tan(Math.PI / 6), 9);
    // Told place by place it is turned about the middle of its plane, and a bend about its own.
    const corners = last(
      cut({
        shape: 'points',
        points: [
          [0, 0],
          ['=Sink', 0],
          ['=Sink', '=Hole'],
        ],
      }),
    );
    expect(corners).toMatchObject({ outline: { points: [[0, 0], [8, 0], [8, 4]] }, tilt: { about: [0, 0] } }); // prettier-ignore
    const bend = last(cut({ shape: 'band', at: ['=Aside', 0], radius: '=Long', bulges: '+Y', width: '=Hole', length: '=Seat' })); // prettier-ignore
    expect(bend.tilt!.about).toEqual([11, 0]);
  });

  it('leaves no wedge behind a cut, and adds nothing behind a pull', () => {
    const post = { do: 'pull', name: 'Post', plane: 'XY', outline: { shape: 'circle', diameter: '=Bar' }, from: 0, to: '=Long', tilt: [{ toward: '-X', by: '=Up' }] }; // prettier-ignore
    expect(last(post).tilt).toMatchObject({ on: 40, back: 0 });
    expect(last({ ...post, from: '=-Deep', hinge: 0 }).tilt).toMatchObject({ on: 40, back: 12 });
  });

  it('takes an angle below nothing for one toward the other side, and one of nothing for none', () => {
    expect(last(hole({ tilt: [{ toward: '+Y', by: '=-Up' }] })).tilt!.ways).toEqual([{ toward: '-Y', by: 30, turn: 30 }]); // prettier-ignore
    const straight = last(hole({ tilt: [{ toward: '+Y', by: '=None' }] }));
    expect(straight).toEqual(expect.objectContaining({ at: [[11, 5]], from: 6, to: -6 }));
    expect('tilt' in straight).toBe(false);
    expect(last(hole({ tilt: [{ toward: '+Y', by: '=None' }, { toward: '+X', by: '=In' }] })).tilt!.ways).toHaveLength(1); // prettier-ignore
    // A cut is where it was told to be then.
    const at = cut({ shape: 'points', points: [[0, 0], ['=Sink', 0], ['=Sink', '=Hole']] }, { tilt: [{ toward: '+X', by: '=None' }] }); // prettier-ignore
    expect(last(at)).toMatchObject({
      outline: {
        points: [
          [0, 0],
          [8, 0],
          [8, 4],
        ],
      },
    });
    expect(last(cut({ shape: 'circle', at: ['=Aside', 0], diameter: '=Hole' }, { tilt: [{ toward: '+X', by: '=None' }] }))).toMatchObject({ outline: { at: [11, 0] } }); // prettier-ignore
  });

  it.each<[string, object, string]>([
    ['toward the way it goes', { tilt: [{ toward: '-Z', by: '=Up' }] }, 'It can’t be tilted toward -Z: it is drawn on XY, and goes along Z already. Tilt it toward X or Y.'], // prettier-ignore
    ['twice along one direction', { tilt: [{ toward: '+Y', by: '=Up' }, { toward: '-Y', by: '=In' }] }, 'It is tilted twice along Y: tell one angle for each direction.'], // prettier-ignore
    ['until it lies flat', { tilt: [{ toward: '+Y', by: '=Flat' }] }, '“Flat” is 85°. 80° is the most that something can be tilted here, and 0 goes straight in.'], // prettier-ignore
    ['by a sum that is too much', { tilt: [{ toward: '+Y', by: '=Up + 2*Up' }] }, 'It is tilted by 90°. 80° is the most'], // prettier-ignore
    ['by a number that nobody named', { tilt: [{ toward: '+Y', by: 30 }] }, '30 (tilt[0].by) has no name.'], // prettier-ignore
    ['about a place beside it', { hinge: '=Long' }, 'It is turned about 40, and that is not between 6, where it begins, and -6, where it ends.'], // prettier-ignore
    ['about its own end', { hinge: '=Thick - Deep' }, 'It is turned about -6, and that is not between'], // prettier-ignore
    ['about a place inside, with a seat at its mouth', { from: 20, hinge: 0, counterbore: { diameter: '=Seat', depth: '=Seat deep' } }, 'A countersink or a counterbore sits where the hole opens'], // prettier-ignore
    ['about a place, and by no angle', { tilt: undefined, hinge: 0 }, 'It goes straight in, so there is nothing that it is turned about.'], // prettier-ignore
  ])('is refused %s', (_what, more, words) => {
    expect(saidOf(hole(more))).toEqual([expect.stringContaining(words)]);
  });

  it('needs a name for the place that it is turned about: with another number it would take as much elsewhere', () => {
    const places = (step: object) => {
      const r = solve(step);
      return r.ok ? r.reaches.flatMap((x) => x.each.map((e) => e.what)) : r.problems.map((p) => p.detail.split('. ')[0]); // prettier-ignore
    };
    expect(places(hole({ from: 7 }))).toEqual(['7 (from) has no name']);
    // An angle is often told from a right one, as that of a nail for the neck of a hip. Any other number in it needs its name.
    const by = (told: string) => places(hole({ tilt: [{ toward: '+Y', by: told }] }));
    expect([by('=Up + 90 - 90'), by('=90 - Cone/2')]).toEqual([[], []]);
    expect(by('=Up - 5')).toEqual(['5 in “=Up - 5” (tilt[0].by) has no name']);
    expect(places(cut({ shape: 'circle', at: [3, 0], diameter: '=Hole' }))).toEqual(['3 (outline.at[0]) has no name']); // prettier-ignore
    // How far it goes, and where it begins when it is turned about another place, only reaches past the part.
    expect(places(hole({ to: -50 }))).toEqual(['-50 (to)']);
    expect(places(hole({ from: 50, to: -50, hinge: 0 }))).toEqual(['50 (from)', '-50 (to)']);
    expect(places({ ...hole({ from: 7 }), tilt: undefined })).toEqual(['7 (from)']);
    // COAL looks whether anything hangs on such a number by taking it a tenth smaller. The right angle that the tilt is counted from stays what it is.
    const nail = solve(hole({ from: 50, to: -50, hinge: 0, tilt: [{ toward: '+Y', by: '=90 - Cone/2' }] })); // prettier-ignore
    const [reach] = nail.ok ? nail.reaches : [];
    expect([reach!.smaller, ...reach!.each.map((e) => e.smaller)].map((s) => (s.do === 'hole' ? [s.tilt!.ways[0]!.by, s.from, s.to] : []))).toEqual([[45, 45, -45], [45, 45, -50], [45, 50, -45]]); // prettier-ignore
  });
});

describe('copies round another direction of the part', () => {
  const ring = (of: string, axis: string) => ({ do: 'repeat_circle', name: 'Ring', of, axis, count: 3 }); // prettier-ignore
  const counted = (of: object, axis: string) => {
    const r = solveDesign(DesignRecipe.parse({ sizes: [...SIZES, size('Three', 3, 'count')], steps: [plate, of, { ...ring((of as { name: string }).name, axis), count: '=Three' }] })); // prettier-ignore
    return r.ok ? [] : r.problems.map((p) => p.detail);
  };

  it('are made of a hole, a cut or a body, whichever plane it is drawn on', () => {
    for (const axis of ['X', 'Y', 'Z']) expect(counted(hole({ tilt: undefined }), axis), axis).toEqual([]); // prettier-ignore
    const knob = { do: 'spin', name: 'Arm', plane: 'XY', axis: 'X', points: [[0, 0], [0, '=Hole'], ['=Long', '=Hole'], ['=Long', 0]] }; // prettier-ignore
    expect(counted(knob, 'Z')).toEqual([]);
    // Round its own line every copy would be where the first one is.
    expect(counted(knob, 'X')).toEqual(['“Arm” is round about the X axis already, so every copy of it round that axis would be where it is.']); // prettier-ignore
  });

  it('and whatever is tilted need the add-in that knows them', () => {
    const needs = (...steps: object[]) => {
      const r = solveDesign(DesignRecipe.parse({ sizes: [...SIZES, size('Three', 3, 'count')], steps: [plate, ...steps] })); // prettier-ignore
      if (!r.ok) throw new Error(JSON.stringify(r.problems));
      return bridgeFor(r.steps);
    };
    const straight = hole({ tilt: undefined });
    const three = (axis: string) => ({ ...ring('Hole', axis), count: '=Three' });
    expect(needs(straight, three('Z'))).toBe(1);
    expect(needs(straight, three('X'))).toBe(TILTS_FROM);
    expect(needs(hole())).toBe(TILTS_FROM);
    expect(needs(hole({ tilt: [{ toward: '+Y', by: '=None' }] }))).toBe(1);
  });
});

it('is noticed where two of them cross that were meant to run along each other', () => {
  const tilt = [{ toward: '-X', by: '=Up' }];
  const barrel = { do: 'pull', name: 'Barrel', plane: 'XY', outline: { shape: 'circle', at: ['=Aside', 0], diameter: '=Bar' }, from: '=-Deep', to: '=Long', hinge: 0, tilt }; // prettier-ignore
  const bore = (more: object) => hole({ name: 'Bore', at: [['=Aside', 0]], from: '=Long', to: '=-Long', hinge: 0, tilt, ...more }); // prettier-ignore
  const noticed = (...steps: object[]) => {
    const r = solve(...steps);
    if (!r.ok) throw new Error(JSON.stringify(r.problems));
    return crossedTilts(r.steps);
  };
  expect(noticed(barrel, bore({}))).toEqual(['“Bore” and “Barrel” are tilted toward the same side, but go opposite ways, so they cross. If the one is to run along the other, tilt “Bore” toward +X.']); // prettier-ignore
  // Told the same way, or toward the other side, they are one line. And two screws that cross on purpose stand in two places.
  expect(noticed(barrel, bore({ from: '=-Long', to: '=Long' }))).toEqual([]);
  expect(noticed(barrel, bore({ tilt: [{ toward: '+X', by: '=Up' }] }))).toEqual([]);
  expect(noticed(barrel, bore({ at: [['=Over', 0]] }))).toEqual([]);
  expect(noticed(barrel, bore({ tilt: [{ toward: '-X', by: '=In' }] }))).toEqual([]);
});

it('is said in words, with each angle and its side', () => {
  const words = (step: object) => stepsInWords([last(step)])[0];
  const two = [{ toward: '+Y', by: '=Up' }, { toward: '-X', by: '=In' }]; // prettier-ignore
  expect(words(hole({ tilt: two }))).toBe('A hole of 4, 12 mm deep at X 11, Y 5, tilted 30° to the upper side and 10° to the left side'); // prettier-ignore
  expect(words(cut({ shape: 'circle', diameter: '=Hole' }))).toBe('Cut a 4 circle, 12 mm deep, tilted 30° to the right side'); // prettier-ignore
  const post = { do: 'pull', name: 'Post', plane: 'XZ', outline: { shape: 'circle', diameter: '=Bar' }, from: 0, to: '=Long', tilt: [{ toward: '-Z', by: '=Up' }] }; // prettier-ignore
  expect(words(post)).toBe('Pull a 10 circle into 40 mm of material, tilted 30° to the back side');
});

it('keeps the numbers that SolidWorks is given to those that COAL builds with', () => {
  // One home for every number: the add-in and the worker read these and work out none of them.
  const { tilt } = last(hole({ tilt: [{ toward: '+Y', by: '=Up' }, { toward: '-X', by: '=In' }] })); // prettier-ignore
  const { ways, on, back, first, second, way, level } = tilt as SolidTilt;
  expect(Object.keys(tilt!).sort()).toEqual(['back', 'first', 'level', 'on', 'second', 'way', 'ways']); // prettier-ignore
  expect(ways[1]!.turn).toBeCloseTo((Math.atan(Math.tan((10 * Math.PI) / 180) * Math.cos(Math.PI / 6)) * 180) / Math.PI, 9); // prettier-ignore
  expect([on, back, level, ...first, ...second, ...way].every(Number.isFinite)).toBe(true);
});
