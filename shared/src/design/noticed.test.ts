import { describe, expect, it } from 'vitest';
import { solveDesign } from './check';
import type { CutThread, ThreadFacts } from './compare';
import { threadNotices } from './noticed';
import type { DesignSize, DesignStep } from './steps';
import { BONE_THREADS } from './thread-standards';

const size = (name: string, value: number, unit: DesignSize['unit'] = 'mm'): DesignSize => ({
  name,
  value,
  unit,
  source: 'given',
  from: '',
  confirmed: false,
});
type At = NonNullable<CutThread['at']>;
type Ends = At['ends'];
/** A thread that was cut from the right end of a shaft, or from the mouth of a hole, inwards. */
const cut = (step: string, at: Partial<At>, more: Partial<CutThread>): ThreadFacts => ({
  name: `${step} thread`,
  of: `${step} thread`,
  step,
  mark: null,
  cut: true,
  volume: -1,
  middle: [0, 0, 0],
  at: { on: [40, 0, 0], way: [-1, 0, 0], side: [0, 1, 0], from: 0, to: 30, ends: ['free', 'shut'], necks: [null, null], begins: 0, long: 30, ...at }, // prettier-ignore
  ...more,
});
/** What is said of these steps when each thread in them was cut as `at` says, for all of them or by their steps. */
const said = (
  sizes: Record<string, number>,
  steps: DesignStep[],
  at: Partial<At> | ((step: string) => Partial<At>) = {},
  more: Partial<CutThread> = {},
) => {
  const all = Object.entries(sizes).map(([name, value]) => size(name, value, name === 'Starts' ? 'count' : /side/.test(name) ? 'deg' : 'mm')); // prettier-ignore
  const solved = solveDesign({ sizes: all, steps });
  if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
  const threads = solved.threads.map((t): ThreadFacts => t.onlyMark ? { name: t.name, of: t.name, step: t.step, mark: null, cut: false, why: t.onlyMark } : cut(t.step, typeof at === 'function' ? at(t.step) : at, more)); // prettier-ignore
  return threadNotices(all, solved.steps, { threads });
};

const shaft: DesignStep = { do: 'pull', name: 'Shaft', plane: 'YZ', outline: { shape: 'circle', diameter: '=Width' }, from: 0, to: '=Length' }; // prettier-ignore
const form = {
  core: '=Core',
  crest: '=Crest',
  slanted: '=Slanted side',
  steep: '=Steep side',
  steepFaces: '-X',
  slantedRound: '=Root radius',
  steepRound: '=Steep radius',
};
const thread = (more: object = {}, own: object = {}) =>
  ({ do: 'thread', name: 'Bone thread', face: '+X', diameter: '=Width', pitch: '=Pitch', length: '=Thread length', form: { ...form, ...own }, ...more }) as unknown as DesignStep; // prettier-ignore
/** Made up: 6 wide with a core of 4, its tip at the right end and its head at the left. */
const SCREW = {
  Length: 40, 'Thread length': 30, Width: 6, Pitch: 2, Core: 4, Crest: 0.2,
  'Slanted side': 30, 'Steep side': 5, 'Root radius': 0.6, 'Steep radius': 0.3,
}; // prettier-ignore
const screw = (sizes: object = {}, steps: DesignStep[] = [], at: object = {}) =>
  said({ ...SCREW, ...sizes }, [shaft, ...steps, thread()], at);

describe('what is worth saying of a bone thread', () => {
  it('is nothing where it is as bone threads are, the standard’s own among them', () => {
    expect(screw()).toEqual([]);
    for (const t of BONE_THREADS.filter((b) => b.frontRound)) {
      const own = {
        Width: t.diameter, Pitch: t.pitch, Core: t.core, Crest: t.crest, 'Slanted side': t.front, 'Steep side': t.back,
        'Root radius': t.frontRound!, 'Steep radius': t.backRound!,
      }; // prettier-ignore
      // The two smallest have radii that are a hair too large for their pitch.
      expect(
        screw(own).filter((x) => !x.includes('there is room')),
        t.name,
      ).toEqual([]);
    }
  });

  it('is a thin core, a sharp bottom, a thin crest', () => {
    expect(screw({ Core: 2.6, Pitch: 2.6, 'Steep radius': 0.4 })).toEqual([
      'The core of “Bone thread” is thin: 2.6 of 6 mm. No standard bone thread has one so thin, and it decides how strong the screw is.',
    ]);
    const sharp = said(SCREW, [shaft, thread({}, { slantedRound: undefined, steepRound: undefined })]); // prettier-ignore
    expect(sharp).toEqual([
      'The bottom of “Bone thread” is sharp (no radius): a screw breaks there first. R0.24 or more is better, and fits.',
    ]);
    // An eighth of its pitch is the least there is in a strong bolt, or 0.23 of how deep that is. This one is 1 deep.
    for (const r of [0.1, 0.22]) {
      expect(screw({ 'Steep radius': r }).join(), String(r)).toContain(`is sharp (R${r})`);
    }
    expect(screw({ 'Steep radius': 0.24 })).toEqual([]);
    // With two starts the grooves are twice as far apart, and no deeper: the same radius does.
    expect(screw({ Pitch: 5, 'Steep radius': 0.3 })).toEqual([]);
    expect(screw({ Pitch: 1.5, Core: 4.4, 'Steep radius': 0.1 }).join()).toContain('R0.19 or more is better, and fits.'); // prettier-ignore
    // Its two sides all but meet at the bottom: to ask for a larger one there would only go round in circles.
    const narrow = said({ ...SCREW, Pitch: 1.8, 'Slanted side': 45, 'Steep side': 30 }, [shaft, thread({}, { slantedRound: undefined, steepRound: undefined })]); // prettier-ignore
    expect(narrow).toEqual([
      'The bottom of “Bone thread” is sharp (no radius): a screw breaks there first. There is no room for a larger one in a groove as narrow as this.',
    ]);
    expect(screw({ Crest: 0.06 })).toEqual([
      'The crest of “Bone thread” is 0.06 mm wide. No standard bone thread has less than 0.1.',
    ]);
  });

  it('is a steep side that looks to the tip, whichever end it is told from', () => {
    const facing = (more: object, steepFaces: string, ends: Ends) =>
      said(SCREW, [shaft, thread(more, { steepFaces })], { ends });
    const TURNED = 'The steep side of “Bone thread” faces the tip. On most bone screws it faces the head, and holds against pulling out.'; // prettier-ignore
    expect(facing({ face: '+X' }, '-X', ['free', 'shut'])).toEqual([]);
    expect(facing({ face: '+X' }, '+X', ['free', 'shut'])).toEqual([TURNED]);
    // Told from the head, where it stops: the tip is at the other end.
    expect(facing({ face: '-X' }, '-X', ['flush', 'free'])).toEqual([]);
    expect(facing({ face: '-X' }, '+X', ['flush', 'free'])).toEqual([TURNED]);
    // Where it runs out at both ends nobody knows which is the head.
    expect(facing({ face: '+X' }, '+X', ['free', 'free'])).toEqual([]);
  });

  it('is none about the steep side at the head end of a screw without a head', () => {
    // Two threads that run out away from each other: at which of their ends the head is can't be seen there.
    const headless = (tipSteep: string, headSteep: string, headWide = '=Width') =>
      said({ ...SCREW, Wide: 6.8, 'Head length': 8 }, [
        shaft,
        ...(headWide === '=Wide' ? [{ ...shaft, name: 'Head part', from: 0, to: '=Head length', outline: { shape: 'circle', diameter: headWide } } as DesignStep] : []), // prettier-ignore
        thread({ name: 'Tip thread' }, { steepFaces: tipSteep }),
        thread({ name: 'Head thread', face: '-X', diameter: headWide, length: '=Head length' }, { steepFaces: headSteep }), // prettier-ignore
      ], (step) => (step === 'Tip thread' ? { ends: ['free', 'flush'] } : { on: [0, 0, 0], way: [1, 0, 0], to: 8, ends: ['free', 'flush'] })); // prettier-ignore
    expect(headless('-X', '-X')).toEqual([]);
    expect(headless('+X', '+X')).toEqual([]);
    // Where one of them is only marked, nobody knows it of the other either.
    const solved = solveDesign({ sizes: Object.entries({ ...SCREW, 'Head length': 8 }).map(([n, v]) => size(n, v, /side/.test(n) ? 'deg' : 'mm')), steps: [shaft, thread({ name: 'Tip thread' }), thread({ name: 'Head thread', face: '-X', length: '=Head length' })] }); // prettier-ignore
    if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
    const head = cut('Head thread', { on: [0, 0, 0], way: [1, 0, 0], ends: ['free', 'flush'] }, {});
    expect(threadNotices([], solved.steps, { threads: [head] })).toEqual([]);
    // The wider one is at the head, so the other end is the tip.
    expect(headless('-X', '-X', '=Wide')).toEqual([]);
    expect(headless('+X', '-X', '=Wide').join()).toMatch(/^The steep side of “Tip thread” faces the tip\. [^“]*$/); // prettier-ignore
  });

  it('is said of one with two sides alike too, as the smaller standard has them', () => {
    const t = BONE_THREADS.find((b) => b.name === 'HC 3.5')!;
    const own = { ...SCREW, Width: t.diameter, Pitch: t.pitch, Core: t.core, Crest: t.crest, 'Slanted side': t.front }; // prettier-ignore
    const alike = { steep: '=Slanted side', steepFaces: undefined, slantedRound: undefined, steepRound: undefined }; // prettier-ignore
    expect(said(own, [shaft, thread({}, alike)])).toEqual([
      'The bottom of “Bone thread” is sharp (no radius): a screw breaks there first. R0.11 or more is better, and fits.',
    ]);
  });

  it('is a radius that was made smaller, by its name', () => {
    // The radii of HA 2.0, the standard's own, are too large for its pitch, by what nobody sees.
    const own = { Width: 2, Pitch: 0.6, Core: 1.3, Crest: 0.1, 'Slanted side': 35, 'Steep side': 3, 'Root radius': 0.4, 'Steep radius': 0.1 }; // prettier-ignore
    expect(screw(own)).toEqual([
      '“Root radius” is 0.4, and there is room for 0.31: that is what is cut.',
      '“Steep radius” is 0.1, and there is room for 0.08: that is what is cut.',
    ]);
    // In a hole its numbers stand one step further in.
    const { core: _, ...inHole } = form;
    const hole = { do: 'hole', name: 'Hole', plane: 'YZ', at: [[0, 0]], from: '=Length', to: 0, diameter: '=Core', thread: { diameter: '=Width', pitch: '=Pitch', form: inHole } } as DesignStep; // prettier-ignore
    const block = { ...shaft, outline: { shape: 'circle', diameter: '=Block' } } as DesignStep;
    expect(said({ ...SCREW, ...own, Block: 12 }, [block, hole])).toEqual([
      '“Root radius” is 0.4, and there is room for 0.31: that is what is cut.',
      '“Steep radius” is 0.1, and there is room for 0.08: that is what is cut.',
    ]);
  });

  it('says nothing of the corners of a square or a trapezoid thread', () => {
    const plain = { slantedRound: undefined, steepRound: undefined, steepFaces: undefined };
    const square = { ...plain, slanted: 0, steep: 0 };
    expect(said({ ...SCREW, Crest: 1 }, [shaft, thread({}, square)])).toEqual([]);
    expect(said({ ...SCREW, Core: 5, Crest: 0.7 }, [shaft, thread({}, { ...plain, slanted: 15, steep: 15 })])).toEqual([]); // prettier-ignore
  });
});

describe('what is worth saying of a thread that only looks like a bone thread', () => {
  const set = { slantedRound: undefined, steepRound: undefined };

  it('is nothing of a set screw: its thread is shallow, or leans back to lock', () => {
    // 9 wide with a core of 7.8, one side leaning back by 5 degrees. Sharp as it is, no bone breaks it.
    const locks = { ...SCREW, Width: 9, Pitch: 1.5, Core: 7.8, Crest: 0.6, 'Slanted side': 10 };
    expect(said(locks, [shaft, thread({}, { ...set, steep: '=-Steep side' })])).toEqual([]);
    expect(said({ ...locks, 'Steep side': 2 }, [shaft, thread({}, set)])).toEqual([]);
    expect(said({ ...SCREW, 'Steep side': 5 }, [shaft, thread({}, { ...set, steep: '=-Steep side' })])).toEqual([]); // prettier-ignore
  });
});

describe('what is worth saying of any thread', () => {
  const metric = thread({ name: 'Thread', form: undefined });

  it('is how far one turn goes, where a pitch was told that is most likely meant for one', () => {
    const lead = (pitch: number, starts: number) =>
      said({ ...SCREW, Pitch: pitch, Starts: starts, 'Steep radius': 0.5 }, [shaft, thread({ starts: '=Starts' })]); // prettier-ignore
    expect(lead(4, 2)).toEqual([
      'One turn takes “Bone thread” 8 mm on: 2 starts of 4. If 4 is meant for one turn, its pitch is 2.',
    ]);
    expect(lead(2.5, 2)).toEqual([]);
    expect(lead(4, 1)).toEqual([]);
  });

  it('is the wall between its groove and a bore along the shaft, where little of it is left', () => {
    const bore = (wide: number, more: object = {}): DesignStep =>
      ({ do: 'hole', name: 'Wire hole', plane: 'YZ', at: [[0, 0]], from: '=Length', to: 0, diameter: '=Bore', ...more }); // prettier-ignore
    const wall = (wide: number, more: object = {}) =>
      said({ ...SCREW, Bore: wide, Aside: 1 }, [shaft, bore(wide, more), thread()]);
    expect(wall(3)).toEqual([
      'Only 0.5 mm of wall is left between “Wire hole” and the groove of “Bone thread”.',
    ]);
    // The thread is 1 deep: with as much wall there is nothing to say.
    expect(wall(2)).toEqual([]);
    expect(wall(1.2, { at: [['=Aside', 0]] }).join()).toContain('Only 0.4 mm');
    // Not where the bore ends before the thread begins, nor across the shaft.
    expect(wall(3, { from: 0, to: '=Length - Thread length' })).toEqual([]);
    const across = bore(1, { plane: 'XY', from: '=Width/2', to: '=-Width/2', at: [['=Aside', 0]] });
    expect(said({ ...SCREW, Bore: 1, Aside: 1 }, [shaft, across, thread()], { on: [0, 0, 0], way: [1, 0, 0] })).toEqual([]); // prettier-ignore
    const round = { do: 'cut', name: 'Bore', plane: 'YZ', outline: { shape: 'circle', diameter: '=Bore' }, from: 0, to: '=Length' }; // prettier-ignore
    expect(said({ ...SCREW, Bore: 3 }, [shaft, round as DesignStep, thread()])).toHaveLength(1);
    // An M6 x 1 has a core of 4.92.
    expect(said({ ...SCREW, Pitch: 1, Bore: 4 }, [shaft, bore(4), metric]).join()).toContain('Only 0.459 mm'); // prettier-ignore
  });

  it('counts a thread inside by its own width, as far as it goes, and not by its drill', () => {
    // An M8 in a sleeve with an M10 x 1 outside, whose core is 8.92: the drill alone would leave 1.08.
    const sleeve = (to: number, told: object = {}) => {
      const inside: DesignStep = { do: 'hole', name: 'Inside', plane: 'YZ', at: [[0, 0]], from: 0, to: '=Length', diameter: '=Drill', thread: { diameter: '=Inner', pitch: '=Inner pitch', ...told } }; // prettier-ignore
      return said({ ...SCREW, Width: 10, Pitch: 1, Inner: 8, 'Inner pitch': 1.25, Drill: 6.75 }, [shaft, inside, metric], // prettier-ignore
        (step) => (step === 'Inside' ? { on: [0, 0, 0], way: [1, 0, 0], to, ends: ['free', 'free'] } : {})); // prettier-ignore
    };
    expect(sleeve(40)).toEqual([
      'Only 0.459 mm of wall is left between “Inside” and the groove of “Thread”.',
    ]);
    // It ends before the one outside begins, 10 from this end. Or it is only marked, and nothing of it is cut.
    expect(sleeve(10)).toEqual([]);
    expect(sleeve(40, { onlyMark: true })).toEqual([]);
  });

  it('is hardly any wall behind its groove, once', () => {
    const thin = (steps: DesignStep[]) =>
      said({ ...SCREW, Bore: 3.6 }, [shaft, ...steps, thread()], {}, { thin: true });
    expect(thin([])).toEqual([
      'Hardly any wall is left behind the groove of “Bone thread”: less than 0.25 mm, to a bore or to the edge of the part.',
    ]);
    const bore = { do: 'hole', name: 'Wire hole', plane: 'YZ', at: [[0, 0]], from: '=Length', to: 0, diameter: '=Bore' }; // prettier-ignore
    expect(thin([bore as DesignStep])).toEqual([
      'Only 0.2 mm of wall is left between “Wire hole” and the groove of “Bone thread”.',
    ]);
  });

  it('is said of every thread of a step, and not only of its first', () => {
    // Two posts in one step, with a bore in the second.
    const posts = [shaft, { ...shaft, name: 'Other', outline: { shape: 'circle', at: ['=Apart', 0], diameter: '=Width' } }, { do: 'hole', name: 'Bore', plane: 'YZ', at: [['=Apart', 0]], from: '=Length', to: 0, diameter: '=Drill' }, thread({ at: [[0, 0], ['=Apart', 0]] })] as DesignStep[]; // prettier-ignore
    const all = Object.entries({ ...SCREW, Apart: 12, Drill: 3 }).map(([name, value]) => size(name, value, /side/.test(name) ? 'deg' : 'mm')); // prettier-ignore
    const solved = solveDesign({ sizes: all, steps: posts });
    if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
    const both = [cut('Bone thread', {}, {}), cut('Bone thread', { on: [40, 12, 0] }, {})];
    expect(threadNotices(all, solved.steps, { threads: both })).toEqual([
      'Only 0.5 mm of wall is left between “Bore” and the groove of “Bone thread”.',
    ]);
    expect(threadNotices(all, solved.steps, { threads: both.slice(0, 1) })).toEqual([]);
    // Two holes in one step, of which the second has a floor.
    const holes: DesignStep[] = [
      { do: 'pull', name: 'Body', plane: 'XY', outline: { shape: 'rectangle', length: '=Side', width: '=Side' }, from: 0, to: '=Side' }, // prettier-ignore
      { do: 'hole', name: 'Tapped holes', plane: 'XY', at: [[0, 0], ['=Apart', 0]], from: '=Side', to: '=Side - Deep', diameter: '=Drill', thread: { diameter: '=Thread', pitch: '=Fine' } }, // prettier-ignore
    ];
    const plate = solveDesign({ sizes: [size('Side', 40), size('Apart', 12), size('Deep', 12), size('Drill', 3.3), size('Thread', 4), size('Fine', 0.7)], steps: holes }); // prettier-ignore
    if (!plate.ok) throw new Error(JSON.stringify(plate.problems));
    const [through, floored] = [cut('Tapped holes', {}, {}), cut('Tapped holes', { blind: true }, {})]; // prettier-ignore
    expect(threadNotices([], plate.steps, { threads: [through, floored] }).join()).toContain('No tap gets so near the bottom of “Tapped holes”'); // prettier-ignore
    expect(threadNotices([], plate.steps, { threads: [through] })).toEqual([]);
    // As deep as a curved wall is thick in its middle, it leaves a skin at its rim: to drill it deeper by some
    // millimetres, as for a tap, would go into the wall behind.
    const skin = cut('Tapped holes', { blind: true, skin: 0.176 }, {});
    expect(threadNotices([], plate.steps, { threads: [through, skin] })).toEqual([
      '“Tapped holes” does not go all the way through: up to 0.2 mm is left at its end. Make it a little deeper if it should open there.',
    ]);
    expect(threadNotices([], plate.steps, { threads: [skin, floored] })).toHaveLength(2);
  });

  it('is what the build says of one that it cut, once, also of a copy', () => {
    const solid = 'The last turn of “Thread” stays solid in front of the shank, which is as wide as its core. Make it 3.6 or 4.2 mm wide.'; // prettier-ignore
    expect(said(SCREW, [shaft, thread()], {}, { say: solid })).toEqual([solid]);
    const solved = solveDesign({ sizes: [size('Width', 6), size('Pitch', 1), size('Length', 40)], steps: [shaft, thread({ form: undefined, length: '=Length' })] }); // prettier-ignore
    if (!solved.ok) throw new Error('It is a right screw.');
    const rows = [cut('Row', {}, { say: solid, at: null }), cut('Row', {}, { say: solid, at: null })]; // prettier-ignore
    expect(threadNotices([], solved.steps, { threads: rows })).toEqual([solid]);
  });

  it('is a tapped hole that no tap gets to the bottom of, or that is too wide', () => {
    const body: DesignStep = { do: 'pull', name: 'Body', plane: 'XY', outline: { shape: 'rectangle', length: '=Length', width: '=Width' }, from: 0, to: '=Thickness' }; // prettier-ignore
    const hole = (more: object, at: Partial<At> = { blind: true }, form?: object) =>
      said(
        { Length: 40, Width: 20, Thickness: 20, Thread: 4, Pitch: 0.7, Drill: 3.3, Deep: 12, 'Thread depth': 12, Seat: 8, 'Seat depth': 2, ...more }, // prettier-ignore
        [
          body,
          {
            do: 'hole', name: 'Tapped hole', plane: 'XY', at: [[0, 0]], from: '=Thickness', to: '=Thickness - Deep', diameter: '=Drill',
            ...('Seat' in more && { counterbore: { diameter: '=Seat', depth: '=Seat depth' } }),
            thread: { diameter: '=Thread', pitch: '=Pitch', depth: '=Thread depth', ...(form && { form }) },
          },
        ] as DesignStep[], // prettier-ignore
        { ends: ['free', 'shut'], ...at },
      );
    expect(hole({})).toEqual([
      'No tap gets so near the bottom of “Tapped hole”: nothing is left under its thread. Drill it about 3.5 mm deeper than the thread, or make the thread shorter.',
    ]);
    expect(hole({ 'Thread depth': 11 }).join()).toContain('1 mm is left');
    expect(hole({ Deep: 15.5 })).toEqual([]);
    // Under a seat the thread begins lower.
    expect(hole({ Deep: 15.5, Seat: 8 }).join()).toContain('1.5 mm is left');
    // It goes through, or opens into a window, though its thread stops before: a tap comes out there.
    expect(hole({ 'Thread depth': 11 }, {})).toEqual([]);
    // One with a form of its own is made by no tap, and is as wide as its core.
    const nut = { Thread: 8, Pitch: 1.5, Drill: 6.8, Crest: 0.75, 'Square side': 0 };
    const square = { crest: '=Crest', slanted: '=Square side', steep: '=Square side' };
    expect(hole({ ...nut, 'Thread depth': 12 }, undefined, square)).toEqual([]);
    expect(hole({ Drill: 3.5, 'Thread depth': 8 })).toEqual([
      '“Tapped hole” is 3.5 mm wide, too much for its thread to hold well: 3.3 is usual, and 3.42 the most.',
    ]);
  });

  it('is nothing for a thread that was not cut, or in a part from before', () => {
    const solved = solveDesign({ sizes: Object.entries(SCREW).map(([n, v]) => size(n, v, /side/.test(n) ? 'deg' : 'mm')), steps: [shaft, thread({}, { slantedRound: undefined, steepRound: undefined })] }); // prettier-ignore
    if (!solved.ok) throw new Error('It is a right screw.');
    const failed = { name: 'Bone thread', of: 'Bone thread', step: 'Bone thread', mark: null, cut: false, why: 'failed' } as const; // prettier-ignore
    expect(threadNotices([], solved.steps, { threads: [failed] })).toEqual([]);
    expect(threadNotices([], solved.steps, {})).toEqual([]);
  });
});
