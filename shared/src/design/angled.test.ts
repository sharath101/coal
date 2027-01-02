import { describe, expect, it } from 'vitest';
import { isAskewTo, slantedOf } from './angled';
import type { FlatFace, RoundFace } from './shape';
import { isInLine, plus, times, type Place3 } from './vectors';

/** Holes and barrels at an angle, by the faces that they leave (backend/test/tilted.test.ts has them from real parts). */
const TILT = Math.PI / 6;
const slope: Place3 = [Math.sin(TILT), 0, Math.cos(TILT)];
let id = 0;
const box = () => ({ id: (id += 1), min: [0, 0, 0] as Place3, max: [1, 1, 1] as Place3 });
const round = (wide: number, more: Partial<RoundFace> = {}): RoundFace => ({
  ...box(),
  kind: 'cylinder',
  outside: false,
  on: [5, 0, 0],
  along: slope,
  side: [0, 1, 0],
  ends: [[0, wide / 2], [9, wide / 2]],
  middle: [4, wide / 2],
  turn: 360,
  ...more,
}); // prettier-ignore
const flat = (looks: Place3, ...rings: Place3[]): FlatFace => ({ ...box(), looks, at: 0, rings: rings.map((middle) => ({ middle, radius: 2 })) }); // prettier-ignore
const isAskew = (along: Place3) => !along.some((v) => isInLine(v));
const ids = (...faces: { id: number }[]) => new Set(faces.map((f) => f.id));

describe('what goes round a slanted line', () => {
  it('is one hole with its seat, whatever faces it is read as', () => {
    // Two halves, a cone, and the floor of a seat, each told from another place of the line and either way along it.
    const back = times(slope, -1);
    const hole = [round(4, { turn: 180 }), round(4, { turn: 180, on: plus([5, 0, 0], times(slope, 7)), along: back }), round(8, { kind: 'cone' }), round(7), flat(back, plus([5, 0, 0], times(slope, 2)))]; // prettier-ignore
    const { gaps, faces } = slantedOf(hole, isAskew);
    expect(gaps).toEqual([{ what: 'angled', diameter: 4, count: 1 }]);
    expect(faces).toEqual(ids(...hole));
  });

  it('is counted by how wide its bore is, and a body by where it is widest', () => {
    const two = [round(4), round(4, { on: [-5, 0, 0], along: [-slope[0], 0, slope[2]] })];
    const barrel = [round(12, { outside: true, on: [0, 20, 0] }), round(8, { on: [0, 20, 0] })];
    const { gaps } = slantedOf([...barrel, ...two], isAskew);
    expect(gaps).toEqual([
      { what: 'angled', diameter: 4, count: 2 },
      { what: 'angled', diameter: 8, count: 1 },
      { what: 'angled', diameter: 12, count: 1, isBody: true },
    ]);
  });

  it('is no rounded corner, no hole that goes straight in, and no slanted face beside it', () => {
    const corner = round(2, { turn: 60 });
    const straight = round(4, { along: [0, 0, 1] });
    const [face, beside] = [flat([0, slope[0], slope[2]]), flat(slope, [9, 9, 9])];
    const { gaps, faces } = slantedOf([corner, straight, face, beside, round(4)], isAskew);
    expect(gaps).toEqual([{ what: 'angled', diameter: 4, count: 1 }]);
    expect(faces.size).toBe(1);
    // A cone alone may be anything: it is left to be counted as the round face that it is.
    expect(slantedOf([round(6, { kind: 'cone' })], isAskew)).toEqual({ gaps: [], faces: new Set() }); // prettier-ignore
  });

  it('goes by its own length on a round part: what is square to that is a cross hole', () => {
    const isOff = isAskewTo([1, 0, 0]);
    expect([[1, 0, 0], [0, 1, 0], [0, Math.SQRT1_2, -Math.SQRT1_2], slope].map((v) => isOff(v as Place3))).toEqual([false, false, false, true]); // prettier-ignore
  });
});
