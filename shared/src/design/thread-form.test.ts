import { describe, expect, it } from 'vitest';
import { circleOf, walk } from './outline';
import type { OutlinePiece } from './steps';
import {
  closedGroove,
  grooveOf,
  otherWayRound,
  solvedForm,
  takenPerMm,
  threadFault,
  type Groove,
  type ThreadNumbers,
} from './thread-form';
import {
  BONE_THREADS,
  boneThread,
  boneThreadsInWords,
  coarsestPitch,
  drillsFor,
  INCH,
  inchThreadsIn,
  isMetric,
  machineThread,
  METRIC,
  needsForm,
  trapezoidCore,
} from './thread-standards';

/** Made-up numbers: a deep thread on a shaft 6 wide, its slanted side towards the tip. */
const OWN: ThreadNumbers = {
  diameter: 6,
  pitch: 2,
  form: { core: 4, crest: 0.2, front: 40, back: 6, frontRound: 0.5 },
};
const placesOf = (piece: OutlinePiece) => ('line' in piece ? piece.line : 'arc' in piece ? piece.arc : []); // prettier-ignore
const lean = (piece: OutlinePiece) => {
  const [[a, r], [b, s]] = (piece as { line: [[number, number], [number, number]] }).line;
  return (Math.atan(Math.abs((b - a) / (s - r))) * 180) / Math.PI;
};

/** What an outline takes when it is turned once round the axis, added up from thin slices of it. */
function turnedOnce(pieces: OutlinePiece[]): number {
  const at = walk(pieces, 4000);
  return at.reduce((sum, [x, r], i) => {
    const [x2, r2] = at[(i + 1) % at.length]!;
    // Green's theorem for the area times how far out it is, a straight side at a time.
    return sum - (((x2 - x) * (r * r + r * r2 + r2 * r2)) / 6) * 2 * Math.PI;
  }, 0);
}

describe('the groove of a thread', () => {
  it('is the standard’s for a machine thread: sides at 30 degrees, a flat bottom, and its own depth', () => {
    const { pieces, mouth, surface, bottom } = grooveOf({ diameter: 8, pitch: 1.25 });
    expect(pieces).toHaveLength(3);
    expect([lean(pieces[0]!), lean(pieces[2]!)].map((v) => v.toFixed(6))).toEqual(['30.000000', '30.000000']); // prettier-ignore
    expect(surface).toBe(4);
    expect(2 * bottom).toBeCloseTo(6.6468, 4);
    // The ridge is an eighth of the pitch wide, and the bottom a quarter.
    expect(2 * mouth).toBeCloseTo(1.25 * (7 / 8), 9);
    const [[from], [to]] = placesOf(pieces[1]!) as [[number, number], [number, number]];
    expect(to - from).toBeCloseTo(1.25 / 4, 9);
  });

  it('goes outwards in a hole, from the wall that is drilled to the width of the thread', () => {
    const { pieces, surface, bottom } = grooveOf({ diameter: 4, pitch: 0.7, hole: 3.3 });
    expect([surface, bottom]).toEqual([1.65, 2]);
    const [[from], [to]] = placesOf(pieces[1]!) as [[number, number], [number, number]];
    expect(to - from).toBeCloseTo(0.7 / 8, 9);
  });

  it('has the steep side of its ridge where the head is, and the slanted one where the tip is', () => {
    const { pieces } = grooveOf(OWN);
    // It starts at the wall nearer the tip: that is the back of the ridge before it.
    expect(lean(pieces[0]!)).toBeCloseTo(6, 9);
    expect(lean(pieces.at(-1)!)).toBeCloseTo(40, 9);
  });

  it('gives a radius that is not told the size of the other, or the largest that fits beside it', () => {
    const roomy = solvedForm({ ...OWN, form: { ...OWN.form!, frontRound: 0.2 } });
    expect([roomy.frontRound, roomy.backRound]).toEqual([0.2, 0.2]);
    const tight = solvedForm({ ...OWN, form: { ...OWN.form!, frontRound: 0.9 } });
    expect(tight.frontRound).toBe(0.9);
    expect(tight.backRound).toBeGreaterThan(0.3);
    expect(tight.backRound).toBeLessThan(0.9);
    // Then the two arcs meet, with no sliver of a flat between them.
    expect(grooveOf({ ...OWN, form: tight }).pieces.map((p) => Object.keys(p)[0])).toEqual([
      'line',
      'arc',
      'arc',
      'line',
    ]);
  });

  it('stays the same lines and arcs while a size changes a little', () => {
    const drawn = (t: ThreadNumbers, like?: ThreadNumbers) => {
      const { pieces } = grooveOf(t, like);
      const radii = pieces.flatMap((p) => ('arc' in p ? [circleOf(p.arc).radius] : []));
      return { kinds: pieces.map((p) => Object.keys(p)[0]), last: radii.at(-1) ?? 0 };
    };
    const form = OWN.form!;
    // The one that isn't told has all the room, or just not; both give way, or only the one at the steep side; two walls meet.
    const tight: ThreadNumbers[] = [
      { ...OWN, form: { ...form, frontRound: 0.9 } },
      { ...OWN, form: { ...form, frontRound: 0.6196 } },
      { ...OWN, form: { ...form, frontRound: 0.9, backRound: 0.52 } },
      { ...OWN, form: { ...form, frontRound: 0.9, backRound: 0.4865 } },
      { diameter: 6, pitch: 2, form: { core: 2.8824, crest: 0.2, front: 30, back: 30 } },
    ];
    for (const t of tight) {
      expect(threadFault(t)).toBeNull();
      expect(grooveOf(t, t)).toEqual(grooveOf(t));
      for (const pitch of [1.98, 2.02]) {
        const { kinds, last } = drawn({ ...t, pitch }, t);
        expect(kinds).toEqual(drawn(t).kinds);
        // The radius of the slanted side stays as it is told, but where both give way.
        const isKept = Math.abs(last - (t.form!.frontRound ?? 0)) < 1e-9;
        expect(isKept).toBe(t !== tight[2]);
      }
    }
    // By themselves three of them would be others.
    const isSame = (t: ThreadNumbers) =>
      [1.98, 2.02].every((pitch) => {
        const own = { ...t, pitch };
        return JSON.stringify(drawn(own)) === JSON.stringify(drawn(own, t));
      });
    expect(tight.map(isSame)).toEqual([true, false, true, false, false]);
  });

  it('has no arc that is hardly there: then the other radius gives way', () => {
    const t = { diameter: 3.76, pitch: 0.59, hole: 3, form: { core: 3, crest: 0.21, front: 16, back: 25, frontRound: 0.12 } }; // prettier-ignore
    const { frontRound, backRound } = solvedForm(t);
    expect(backRound).toBe(0);
    expect(frontRound).toBeCloseTo(0.1245, 4);
    expect(grooveOf(t).pieces.map((p) => Object.keys(p)[0])).toEqual(['line', 'arc', 'line']);
  });

  it('can have a side that leans back over it, as the loaded side of a set screw does', () => {
    const { pieces, mouth, beyond, past } = grooveOf({
      diameter: 9,
      pitch: 1.5,
      form: { core: 7.8, crest: 0.6, front: 30, back: -5, frontRound: 0.1, backRound: 0.1 },
    });
    const [[a], [b]] = (pieces[0] as { line: [[number, number], [number, number]] }).line;
    // Its wall goes further in under the ridge the deeper it gets.
    expect(b).toBeLessThan(a);
    expect(beyond[0]).toBeGreaterThan(-mouth);
    expect(past).toBeCloseTo(0.15, 9);
  });

  it('is the other way round where it goes in from the other end: its two sides have changed places', () => {
    const near = (groove: Groove): unknown => JSON.parse(JSON.stringify(groove), (_, v: unknown) => (typeof v === 'number' ? Math.round(v * 1e9) / 1e9 || 0 : v)); // prettier-ignore
    const all: ThreadNumbers[] = [
      { diameter: 5, pitch: 1.5, hole: 3.4, form: { core: 3.4, crest: 0.2, front: 30, back: 5, frontRound: 0.3, backRound: 0.1 } }, // prettier-ignore
      // One side leans back over it, and so it reaches further that way at its bottom than at its mouth.
      { diameter: 9, pitch: 1.5, hole: 7.8, form: { core: 7.8, crest: 0.6, front: 30, back: -5, frontRound: 0.1, backRound: 0.1 } }, // prettier-ignore
      ...BONE_THREADS.map((t) => ({ diameter: t.diameter, pitch: t.pitch, form: t })),
      { diameter: 4, pitch: 0.7, hole: 3.3 },
    ];
    for (const t of all) {
      const { front, back, frontRound, backRound } = t.form ?? { front: 30, back: 30 };
      const form = t.form && { ...t.form, front: back, back: front, frontRound: backRound, backRound: frontRound }; // prettier-ignore
      expect(near(otherWayRound(grooveOf(t)))).toEqual(near(grooveOf({ ...t, form })));
      expect(otherWayRound(otherWayRound(grooveOf(t)))).toEqual(grooveOf(t));
    }
  });

  it('is one unbroken line, and closes over its mouth without touching the next turn', () => {
    const all: ThreadNumbers[] = [
      OWN,
      { diameter: 8, pitch: 1.25 },
      { diameter: 4, pitch: 0.7, hole: 3.3 },
      ...BONE_THREADS.map((t) => ({ diameter: t.diameter, pitch: t.pitch, form: t })),
    ];
    for (const t of all) {
      const groove = grooveOf(t);
      const closed = closedGroove(groove);
      closed.forEach((piece, i) => {
        const [end, next] = [placesOf(piece).at(-1)!, placesOf(closed[(i + 1) % closed.length]!)[0]]; // prettier-ignore
        expect(Math.hypot(end[0] - next[0], end[1] - next[1])).toBeLessThan(1e-9);
      });
      expect(groove.beyond[1] - groove.beyond[0]).toBeLessThan(t.pitch - 0.01);
      expect(groove.past).toBeGreaterThan(0.02);
    }
  });

  it('takes away what its slices add up to', () => {
    for (const t of [OWN, { diameter: 8, pitch: 1.25 }, { diameter: 4, pitch: 0.7, hole: 3.3 }]) {
      const { pieces, mouth, surface } = grooveOf(t);
      const whole = [...pieces, { line: [[mouth, surface], [-mouth, surface]] }] as OutlinePiece[]; // prettier-ignore
      expect(Math.abs(turnedOnce(whole)) / t.pitch).toBeCloseTo(takenPerMm(t), 4);
    }
    // By hand: M10 x 1.5 over 20 mm. SolidWorks' own Thread took 267.969 of it, as somebody measured.
    expect(20 * takenPerMm({ diameter: 10, pitch: 1.5 })).toBeCloseTo(267.966, 3);
  });
});

describe('a thread that can’t be made', () => {
  const own = (more: Partial<NonNullable<ThreadNumbers['form']>>, t: Partial<ThreadNumbers> = {}) =>
    threadFault({ ...OWN, ...t, form: { ...OWN.form!, ...more } });

  it('is told with its numbers, and with others that can be made', () => {
    const cases: [ReturnType<typeof own>, RegExp][] = [
      [own({}, { pitch: 1.1 }), /doesn't fit into its pitch: its two sides take 0.94 and its crest 0.2, together 1.14, and the pitch is 1.1/], // prettier-ignore
      [
        own({ frontRound: 0.9, backRound: 0.9 }),
        /too narrow for its rounding: the two root radii need/,
      ],
      [own({ crest: 0.01 }), /knife's edge/],
      [own({ core: 6 }), /must be narrower than the thread/],
      [own({ front: 70 }), /can't lean by 70/],
      [own({ core: 5.4, frontRound: 1, backRound: 0 }), /too large for a groove 0.3 deep/],
    ];
    for (const [fault, says] of cases) {
      expect(fault?.say).toMatch(says);
      for (const { numbers } of fault!.instead) expect(threadFault(numbers)).toBeNull();
    }
    expect(cases[0]![0]!.instead.map((w) => w.say)).toContain('a pitch of 1.38 or more');
    // Where two radii have to give way, each is told by its side.
    const both = own({ crest: 1.2, front: 30, back: 5, frontRound: 0.6, backRound: 0.3 });
    expect(both?.instead.map((w) => w.say)).toContain('a core of 5.47 or more and R0.53 or less at the foot of the slanted side and R0.29 or less at the foot of the steep side'); // prettier-ignore
  });

  it('is a machine thread that is too fine, by its pitch: its crest is nobody’s number', () => {
    expect(threadFault({ diameter: 4, pitch: 0.1 })?.say).toBe(
      'A pitch of 0.1 is too fine for a thread: its ridges would come to an edge. It needs 0.16 or more.',
    );
    expect(threadFault({ diameter: 4, pitch: 0.16 })).toBeNull();
  });

  it('is a machine thread in a hole it would jam in, or one as wide as itself', () => {
    expect(threadFault({ diameter: 4, pitch: 0.7, hole: 3.1 })?.say).toMatch(/would jam/);
    expect(threadFault({ diameter: 4, pitch: 0.7, hole: 4 })?.say).toMatch(/nothing would be cut/);
    expect(threadFault({ diameter: 4, pitch: 0.7, hole: 3.3 })).toBeNull();
  });
});

/** The standards' rows once more, copied out of them by hand: a slip in the list would be in every such thread. */
const ISO_261 = [
  [1, 0.25], [1.1, 0.25], [1.2, 0.25], [1.4, 0.3], [1.6, 0.35], [1.8, 0.35], [2, 0.4], [2.2, 0.45], [2.5, 0.45],
  [3, 0.5], [3.5, 0.6], [4, 0.7], [4.5, 0.75], [5, 0.8], [5.5, 0.5], [6, 1], [7, 1], [8, 1.25], [9, 1.25], [10, 1.5],
  [11, 1.5], [12, 1.75], [14, 2], [15, 1.5], [16, 2], [17, 1.5], [18, 2.5], [20, 2.5], [22, 2.5], [24, 3], [25, 2],
  [26, 1.5], [27, 3], [28, 2], [30, 3.5], [32, 2], [33, 3.5], [35, 1.5], [36, 4], [38, 1.5], [39, 4], [40, 3],
  [42, 4.5], [45, 4.5], [48, 5], [50, 3], [52, 5], [55, 4], [56, 5.5], [58, 4], [60, 5.5], [62, 4], [64, 6],
]; // prettier-ignore
/** ASME B1.1: the size, how wide it is in inches, and how many turns one inch has, coarse and fine. */
const ASME_B1_1: [string, number, ...number[]][] = [
  ['0', 0.06, 80], ['1', 0.073, 64, 72], ['2', 0.086, 56, 64], ['3', 0.099, 48, 56], ['4', 0.112, 40, 48],
  ['5', 0.125, 40, 44], ['6', 0.138, 32, 40], ['8', 0.164, 32, 36], ['10', 0.19, 24, 32], ['12', 0.216, 24, 28],
  ['1/4', 0.25, 20, 28], ['5/16', 0.3125, 18, 24], ['3/8', 0.375, 16, 24], ['7/16', 0.4375, 14, 20],
  ['1/2', 0.5, 13, 20], ['9/16', 0.5625, 12, 18], ['5/8', 0.625, 11, 18], ['3/4', 0.75, 10, 16],
  ['7/8', 0.875, 9, 14], ['1', 1, 8, 12],
]; // prettier-ignore
/** ISO 5835, tables 2 and 4, and ISO 9268, tables 3 and 5: width, pitch, core, crest, how far the sides lean, and the radii at their feet. */
const BONES: Record<string, number[]> = {
  'HA 1.5': [1.5, 0.5, 1.1, 0.1, 35, 3, 0.3, 0.1],
  'HA 2.0': [2, 0.6, 1.3, 0.1, 35, 3, 0.4, 0.1],
  'HA 2.7': [2.7, 1, 1.9, 0.1, 35, 3, 0.6, 0.2],
  'HA 3.5': [3.5, 1.25, 2.4, 0.1, 35, 3, 0.8, 0.2],
  'HA 4.0': [4, 1.5, 2.9, 0.1, 35, 3, 0.8, 0.2],
  'HA 4.5': [4.5, 1.75, 3, 0.1, 35, 3, 1, 0.3],
  'HA 5.0': [5, 1.75, 3.5, 0.1, 35, 3, 1, 0.3],
  'HB 4.0': [4, 1.75, 1.9, 0.1, 25, 5, 0.8, 0.3],
  'HB 6.5': [6.5, 2.75, 3, 0.2, 25, 5, 1.2, 0.8],
  'HC 2.9': [2.9, 1.06, 2.18, 0.1, 30, 30],
  'HC 3.5': [3.53, 1.27, 2.64, 0.1, 30, 30],
  'HC 3.9': [3.91, 1.27, 2.92, 0.1, 30, 30],
  'HC 4.2': [4.22, 1.27, 3.25, 0.1, 30, 30],
  'HD 4.0': [4, 1.59, 2.92, 0.1, 45, 10],
  'HD 4.5': [4.5, 2.18, 2.92, 0.1, 45, 10],
};
/** ISO 965-1, table 3: how much wider than its narrowest the hole of each pitch may be (6H). */
const HOLES_6H = [
  [0.35, 0.1], [0.4, 0.112], [0.45, 0.125], [0.5, 0.14], [0.6, 0.16], [0.7, 0.18], [0.75, 0.19], [0.8, 0.2], [1, 0.236],
  [1.25, 0.265], [1.5, 0.3], [1.75, 0.335], [2, 0.375], [2.5, 0.45], [3, 0.5], [3.5, 0.56], [4, 0.6], [4.5, 0.67],
  [5, 0.71], [5.5, 0.75], [6, 0.8],
]; // prettier-ignore

describe('the standards', () => {
  it('have the numbers that stand in them', () => {
    expect(METRIC).toEqual(ISO_261);
    const inches = ASME_B1_1.flatMap(([size, wide, ...turns]) => turns.map((n) => [`${size}-${n}`, wide * 25.4, 25.4 / n] as const)); // prettier-ignore
    expect(INCH.map(([name]) => name)).toEqual(inches.map(([name]) => name));
    for (const [i, [name, diameter, pitch]] of INCH.entries()) {
      expect(Math.abs(diameter - inches[i]![1]), name).toBeLessThan(0.00051);
      expect(pitch, name).toBeCloseTo(inches[i]![2], 9);
    }
    const bones = BONE_THREADS.map(({ name, diameter, pitch, core, crest, front, back, frontRound, backRound }) => [name, [diameter, pitch, core, crest, front, back, ...(frontRound ? [frontRound, backRound] : [])]]); // prettier-ignore
    expect(Object.fromEntries(bones)).toEqual(BONES);
    expect(BONE_THREADS.map((t) => t.standard)).toEqual(Object.keys(BONES).map((name) => (/^H[AB]/.test(name) ? 'ISO 5835' : 'ISO 9268'))); // prettier-ignore
    for (const [pitch, by] of HOLES_6H) {
      const { least, most } = drillsFor(4 * pitch!, pitch!);
      expect(most - least, String(pitch)).toBeCloseTo(by!, 9);
    }
  });

  it('tell the assistant each bone thread in its own family, number by number', () => {
    const words = boneThreadsInWords();
    // The order in which its numbers stand.
    expect(words).toMatch(/^width: pitch, core, crest, radius at the foot of the slanted and of the steep side\. /); // prettier-ignore
    const [, hard, spongy, small] = words.split('. ');
    expect(hard).toMatch(/^HA \(cortical screws\), slanted 35 and steep 3: /);
    expect(hard).toContain('; 4.5: 1.75, 3, 0.1, 1, 0.3; ');
    expect(spongy).toMatch(/^HB \(cancellous screws\), slanted 25 and steep 5: /);
    expect(spongy).toMatch(/; 6.5: 2.75, 3, 0.2, 1.2, 0.8$/);
    expect(small).toMatch(/^HC, slanted 30 and steep 30: /);
    expect(small).toContain('; 3.53: 1.27, 2.64, 0.1; ');
  });

  it('make every one of their threads', () => {
    for (const t of BONE_THREADS) expect(threadFault({ ...t, form: t })).toBeNull();
    for (const [diameter, pitch] of METRIC) {
      expect(threadFault({ diameter, pitch })).toBeNull();
      expect(threadFault({ diameter, pitch, hole: diameter - pitch })).toBeNull();
    }
  });

  it('tell a machine thread from one that needs a form of its own', () => {
    expect(isMetric({ diameter: 4, pitch: 0.7 })).toBe(true);
    expect(isMetric({ diameter: 4, pitch: 0.75 })).toBe(false);
    expect(isMetric({ diameter: 6.5, pitch: 1 })).toBe(false);
    // Bone screws are coarser than any machine thread of their width; nothing else is.
    for (const t of BONE_THREADS) expect(needsForm(t), t.name).toBe(true);
    for (const [diameter, pitch] of METRIC) expect(needsForm({ diameter, pitch })).toBe(false);
    // An inch thread is told in rounded millimetres: 8-32 with a pitch of 0.794, which is a hair more than it has.
    for (const [name, diameter, pitch] of INCH) {
      for (const digits of [2, 3]) {
        const told = { diameter: Number(diameter.toFixed(digits)), pitch: Number(pitch.toFixed(digits)) }; // prettier-ignore
        expect(needsForm(told), `${name} in ${digits} digits`).toBe(false);
      }
    }
    expect(needsForm({ diameter: 4.166, pitch: 0.82 })).toBe(true);
    expect(coarsestPitch(100)).toBe(6);
    expect(boneThread(4.5, 1.75)?.name).toBe('HA 4.5');
    expect(boneThread(3.5, 1.25)?.name).toBe('HA 3.5');
    expect(boneThread(3.53, 1.27)?.name).toBe('HC 3.5');
    expect(boneThread(6, 2)).toBeUndefined();
  });

  it('say how wide a hole is drilled', () => {
    const m4 = drillsFor(4, 0.7);
    expect([m4.usual, m4.least, m4.most].map((v) => v.toFixed(3))).toEqual(['3.300', '3.242', '3.422']); // prettier-ignore
    const m8 = drillsFor(8, 1.25);
    expect([m8.usual, m8.least, m8.most].map((v) => v.toFixed(3))).toEqual(['6.750', '6.647', '6.912']); // prettier-ignore
  });

  it('say how deep a trapezoid thread is, so that its nut goes on', () => {
    // The rows of ISO 2904, table 1: width, pitch, the core of the screw and the hole of its nut.
    for (const [diameter, pitch, core, hole] of [
      [8, 1.5, 6.2, 6.5], [9, 1.5, 7.2, 7.5], [9, 2, 6.5, 7], [10, 1.5, 8.2, 8.5], [10, 2, 7.5, 8], [11, 2, 8.5, 9], [11, 3, 7.5, 8],
    ] as const) {
      expect(trapezoidCore(diameter, pitch), `Tr ${diameter} × ${pitch}`).toBeCloseTo(core, 9);
      expect(diameter - pitch).toBe(hole);
    } // prettier-ignore
    // And the clearance of coarser ones (ISO 2901, table 2).
    expect(trapezoidCore(28, 5)).toBeCloseTo(22.5, 9);
    expect(trapezoidCore(36, 6)).toBeCloseTo(29, 9);
    expect(trapezoidCore(80, 14)).toBeCloseTo(64, 9);
  });
});

describe('the name of a machine thread', () => {
  const nameOf = (diameter: number, pitch: number) => machineThread({ diameter, pitch })?.name;
  const measured = (diameter: number, pitch: number, inside = false) =>
    machineThread({ diameter, pitch }, { inside, within: 0.025 })?.name;

  it('is its own for each there is, told or measured', () => {
    // M2.2 x 0.45 was called 2-56, and the workshop would have cut that.
    for (const [diameter, pitch] of METRIC) {
      expect(nameOf(diameter, pitch)).toBe(`M${diameter} × ${pitch}`);
      expect(measured(diameter, pitch)).toBe(`M${diameter} × ${pitch}`);
    }
    for (const [name, diameter, pitch] of INCH) {
      expect(nameOf(diameter, pitch)).toBe(name);
      expect(measured(diameter, pitch)).toBe(name);
      // As people round it.
      expect(nameOf(Number(diameter.toFixed(2)), Number(pitch.toFixed(2)))).toBe(name);
    }
    expect(nameOf(4, 0.5)).toBe('M4 × 0.5');
  });

  it('is no other’s: one that is told goes by its own numbers', () => {
    for (const [diameter, pitch] of [[16.4, 1], [4.4, 0.75], [3.05, 0.5], [6, 1.05], [6.5, 1]] as const) {
      expect(nameOf(diameter, pitch), `${diameter} × ${pitch}`).toBeUndefined();
    } // prettier-ignore
  });

  it('is that of the nearest for one that is measured: a shaft may be a little small, a hole a little large', () => {
    expect(measured(7.85, 1.25)).toBe('M8 × 1.25');
    expect(measured(8.15, 1.25, true)).toBe('M8 × 1.25');
    expect(measured(2.2, 0.45)).toBe('M2.2 × 0.45');
    expect(measured(2.184, 0.4536)).toBe('2-56');
    // Never the other way: a shaft that is wider than the thread is none of these.
    expect(measured(16.4, 1)).toBeUndefined();
    expect(measured(7.85, 1.25, true)).toBeUndefined();
    expect(measured(7.7, 1.25)).toBeUndefined();
  });
});

describe('the inch threads a text names', () => {
  const named = (text: string) => inchThreadsIn(text).map(([name]) => name);

  it('are found however they are written', () => {
    for (const [text, name] of [
      ['set screw #8-32', '8-32'],
      ['8-32 set screw', '8-32'],
      ['1/4"-20 UNC', '1/4-20'],
      ['handle with a 5/8-11 thread', '5/8-11'],
      ['a 10-32 hole', '10-32'],
      ['1/4-28 UNF', '1/4-28'],
      ['3/4 - 10', '3/4-10'],
      ['stud 1"-8', '1-8'],
      ['1-8 UNC', '1-8'],
      ['1 inch-12 thread', '1-12'],
      ['screw #0-80', '0-80'],
      ['No. 1-72', '1-72'],
    ] as const) {
      expect(named(text), text).toEqual([name]);
    }
  });

  it('are none in ordinary words', () => {
    for (const text of [
      'holes 1-8 are tapped',
      'holes 1-8 under the plate',
      'there are no 1-8 holes',
      'holes 1-12',
      'tilt it 0-80 degrees',
      'M8-32',
      'm6-32 screw',
      'M4-40 and M10-24',
      'M 8-32',
      'length 10-32 mm',
      'an angle of 5-40°',
      'steps of 12-24mm',
      'DIN 912-8-32',
      'lot 3.8-32',
      '1/8-32',
      '8-320',
      '8-32.5',
      'a hole 1/4 of the way along',
    ]) {
      expect(named(text), text).toEqual([]);
    }
  });
});
