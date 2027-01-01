import { describe, expect, it } from 'vitest';
import { solveDesign, understood } from './check';
import { inRightWords } from './right-words';
import { DesignSteps, type DesignSize, type DesignStep, type SolidStep } from './steps';
import { proposedCore } from './thread-told';
import type { ThreadFacts } from './compare';
import type { PartShape, RoundFace } from './shape';
import {
  calledOnSheet,
  threadsOf as threadsOnPart,
  threadsToCut,
  type ThreadToCut,
} from './threads';
import type { Place3 } from './vectors';
import { INCH, METRIC } from './thread-standards';
import { stepsInWords, threadName } from './words';

const size = (name: string, value: number, unit: DesignSize['unit'] = 'mm'): DesignSize => ({
  name,
  value,
  unit,
  source: 'given',
  from: '',
  confirmed: true,
});
const solve = (sizes: DesignSize[], steps: DesignStep[]) => solveDesign({ sizes, steps });
const threadsOf = (sizes: DesignSize[], steps: DesignStep[]): ThreadToCut[] => {
  const solved = solve(sizes, steps);
  if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
  return solved.threads;
};
const wrong = (sizes: DesignSize[], steps: DesignStep[]) => {
  const solved = solve(sizes, steps);
  return solved.ok ? [] : solved.problems.map((p) => p.detail);
};

const PLATE = [
  size('Length', 60),
  size('Width', 30),
  size('Thickness', 8),
  size('Thread', 4),
  size('Pitch', 0.7),
  size('Spacing', 9),
  size('Holes', 3, 'count'),
  size('Side', 5),
];
const body: DesignStep = {
  do: 'pull',
  name: 'Body',
  plane: 'XY',
  outline: { shape: 'rectangle', length: '=Length', width: '=Width' },
  from: 0,
  to: '=Thickness',
};
const hole = (
  more: Partial<Extract<DesignStep, { do: 'hole' }>> = {},
  thread: object = {},
): DesignStep => ({
  do: 'hole',
  name: 'Holes',
  plane: 'XY',
  at: [['=-Spacing', '=Side']],
  from: '=Thickness',
  to: 0,
  diameter: '=Thread - Pitch',
  thread: { diameter: '=Thread', pitch: '=Pitch', ...thread },
  ...more,
});

const turned = (p: Place3, axis: 'X' | 'Y' | 'Z', at: Place3, degrees: number): Place3 => {
  const [u, v] = { X: [1, 2], Y: [2, 0], Z: [0, 1] }[axis] as [number, number];
  const by = (degrees * Math.PI) / 180;
  const [a, b] = [p[u]! - at[u]!, p[v]! - at[v]!];
  const out: Place3 = [...p];
  out[u] = at[u]! + a * Math.cos(by) - b * Math.sin(by);
  out[v] = at[v]! + a * Math.sin(by) + b * Math.cos(by);
  return out;
};
/** Where every thread of a list opens, and the way it goes, the copies moved as the list says. */
const mouthsOf = (threads: ThreadToCut[]) => {
  const known = new Map<string, { on: Place3; way: Place3 }[]>();
  for (const t of threads) {
    if (t.do === 'cut') known.set(t.name, t.hole ? [t.hole] : []);
    else {
      const first = t.of.flatMap((name) => known.get(name)!);
      const moved = t.moves.flatMap((m) =>
        first.map(({ on, way }) => {
          if ('by' in m) return { on: on.map((x, k) => x + m.by[k]!) as Place3, way };
          return { on: turned(on, m.round, m.at, m.degrees), way: turned(way, m.round, [0, 0, 0], m.degrees) }; // prettier-ignore
        }),
      );
      known.set(t.name, moved);
    }
  }
  const told = (p: Place3) => p.map((v) => (Math.round(v * 1e6) / 1e6 || 0).toFixed(3)).join(' ');
  return [...known.values()].flat().map(({ on, way }) => `${told(on)} | ${told(way)}`).sort(); // prettier-ignore
};
const at = (places: [number, number, number][], way: Place3) =>
  places.map((p) => [p, way].map((q) => q.map((v) => v.toFixed(3)).join(' ')).join(' | ')).sort();

describe('the threads of a part', () => {
  it('are one for each hole, from where it opens and the way it goes', () => {
    const threads = threadsOf(PLATE, [
      body,
      hole({ at: [['=-Spacing', '=Side'], ['=Spacing', '=Side']] }, { depth: '=Side' }), // prettier-ignore
    ]);
    expect(threads.map((t) => t.name)).toEqual(['Holes thread 1', 'Holes thread 2']);
    expect(threads[1]).toMatchObject({
      do: 'cut',
      step: 'Holes',
      diameter: 4,
      pitch: 0.7,
      starts: 1,
      left: false,
      hole: { on: [9, 5, 8], way: [0, 0, -1], deep: 8, depth: 5 },
    });
  });

  it('are copied with the hole they are in, in a row and round a circle', () => {
    const row: DesignStep = { do: 'repeat_row', name: 'Row', of: 'Holes', axis: 'X', spacing: '=Spacing', count: '=Holes' }; // prettier-ignore
    const threads = threadsOf(PLATE, [body, hole(), row]);
    expect(threads.map((t) => [t.do, t.name])).toEqual([
      ['cut', 'Holes thread'],
      ['copy', 'Row threads'],
    ]);
    expect(mouthsOf(threads)).toEqual(at([[-9, 5, 8], [0, 5, 8], [9, 5, 8]], [0, 0, -1])); // prettier-ignore

    const ring: DesignStep = { do: 'repeat_circle', name: 'Ring', of: 'Holes', axis: 'Z', count: '=Holes', angle: 180 }; // prettier-ignore
    const round = threadsOf(PLATE, [body, hole({ at: [['=Spacing', 0]] }), ring]);
    expect(mouthsOf(round)).toEqual(at([[9, 0, 8], [0, 9, 8], [-9, 0, 8]], [0, 0, -1])); // prettier-ignore
    // All the way round the last one doesn't come to stand on the first.
    const whole = threadsOf([...PLATE, size('Four', 4, 'count')], [body, hole({ at: [['=Spacing', 0]] }), { ...ring, count: '=Four', angle: 360 }]); // prettier-ignore
    expect(mouthsOf(whole)).toEqual(at([[9, 0, 8], [0, 9, 8], [-9, 0, 8], [0, -9, 8]], [0, 0, -1])); // prettier-ignore
  });

  it('turn with a bend that their holes follow', () => {
    // Holes in the side of a bent body, each square to it.
    const steps: DesignStep[] = [
      body,
      hole({ plane: 'XZ', at: [[0, '=Thickness/2']], from: '=Width/2', to: 0 }),
      { do: 'repeat_curve', name: 'Along', of: 'Holes', plane: 'XY', at: [0, '=Width/2'], radius: '=Length', bulges: '+Y', spacing: '=Spacing', count: '=Holes' }, // prettier-ignore
    ];
    const mouths = mouthsOf(threadsOf(PLATE, steps));
    const by = 9 / 60;
    const [x, y] = [60 * Math.sin(by), 15 - 60 + 60 * Math.cos(by)];
    expect(mouths).toEqual(
      [
        [0, 15, 4, 0, -1, 0],
        [x, y, 4, -Math.sin(by), -Math.cos(by), 0],
        [-x, y, 4, Math.sin(by), -Math.cos(by), 0],
      ]
        .map(([a, b, c, d, e, f]) =>
          at([[a!, b!, c!]], [d!, e!, f!])[0]!.replaceAll('-0.000', '0.000'),
        ) // prettier-ignore
        .sort(),
    );
  });

  it('turn round the mirrored middle where a row along a bend is mirrored', () => {
    // The bend is 60 round a middle that lies at X 6, 45 below: mirrored to both sides it lies at -6 and above.
    const across = hole({ plane: 'XZ', at: [['=Aside', '=Thickness/2']], from: '=Width/2', to: 0 });
    const along: DesignStep = { do: 'repeat_curve', name: 'Along', of: 'Holes', plane: 'XY', at: ['=Aside', '=Width/2'], radius: '=Length', bulges: '+Y', spacing: '=Spacing', count: '=Holes' }; // prettier-ignore
    const mirror = (name: string, plane: 'XZ' | 'YZ'): DesignStep => ({ do: 'mirror', name, of: ['Along'], plane }); // prettier-ignore
    const mouths = mouthsOf(threadsOf([...PLATE, size('Aside', 6)], [body, across, along, mirror('Below', 'XZ'), mirror('Left', 'YZ')])); // prettier-ignore
    const by = 9 / 60;
    const [x, y, sin, cos] = [60 * Math.sin(by), 60 * Math.cos(by) - 45, Math.sin(by), Math.cos(by)]; // prettier-ignore
    const own = [[6, 15, 0, -1], [6 + x, y, -sin, -cos], [6 - x, y, sin, -cos]] as const; // prettier-ignore
    const all = own.flatMap(([a, b, u, v]) => [[a, b, u, v], [a, -b, u, -v], [-a, b, -u, v]] as const); // prettier-ignore
    expect(mouths).toEqual(all.map(([a, b, u, v]) => at([[a, b, 4]], [u, v, 0])[0]!.replaceAll('-0.000', '0.000')).sort()); // prettier-ignore
  });

  it('are cut anew where a hole is mirrored, with rows of their own: a mirror image is left-handed', () => {
    const row: DesignStep = { do: 'repeat_row', name: 'Row', of: 'Holes', axis: 'X', spacing: '=Spacing', count: '=Holes' }; // prettier-ignore
    const steps: DesignStep[] = [
      body,
      hole({ at: [['=Spacing', '=Side']] }),
      { ...row, spacing: '=Side', count: 2 },
    ];
    const sizes = [...PLATE, size('Pair', 2, 'count')];
    const pair = { ...steps[2], count: '=Pair' } as DesignStep;
    const threads = threadsOf(sizes, [
      steps[0]!,
      steps[1]!,
      pair,
      { do: 'mirror', name: 'Left', of: ['Row'], plane: 'YZ' },
      { do: 'mirror', name: 'Below', of: ['Row', 'Left'], plane: 'XZ' },
    ]);
    expect(threads.map((t) => t.name)).toEqual([
      'Holes thread',
      'Row threads',
      'Left thread',
      'Left threads',
      'Below thread',
      'Below threads',
      'Below thread 2',
      'Below threads 2',
    ]);
    expect(threads.every((t) => t.do === 'copy' || !t.left)).toBe(true);
    const places = [9, 14, -9, -14].flatMap((a) => [5, -5].map((b): Place3 => [a, b, 8]));
    expect(mouthsOf(threads)).toEqual(at(places, [0, 0, -1]));
  });

  it('are refused at once where a mirror of mirrors makes thousands of them', () => {
    // Each doubles them, and 14 took the server seven seconds, in which it answered nobody.
    const mirrors = (count: number, first: DesignStep) =>
      Array.from({ length: count }, (_, i): DesignStep => ({ do: 'mirror', name: `Mirror ${i + 1}`, of: [first.name, ...Array.from({ length: i }, (_u, k) => `Mirror ${k + 1}`)], plane: i % 2 ? 'XZ' : 'YZ' })); // prettier-ignore
    const from = performance.now();
    const solved = solve(PLATE, [body, hole(), ...mirrors(14, hole())]);
    expect(performance.now() - from).toBeLessThan(1000);
    expect(solved.ok ? [] : solved.problems).toEqual([
      { step: 'Mirror 10', code: 'count', detail: 'With this mirror the part has 1023 mirrored holes. It can have 1000 at most: mirror fewer of them.' }, // prettier-ignore
    ]);
    // Four corners alike, each with a row of its own, are what it is for.
    const row: DesignStep = { do: 'repeat_row', name: 'Row', of: 'Holes', axis: 'X', spacing: '=Spacing', count: '=Holes' }; // prettier-ignore
    expect(wrong(PLATE, [body, hole(), row, ...mirrors(2, row)])).toEqual([]);
  });

  it('go the other way round where a part of a circle is mirrored', () => {
    const ring: DesignStep = { do: 'repeat_circle', name: 'Ring', of: 'Holes', axis: 'Z', count: '=Holes', angle: 90 }; // prettier-ignore
    const threads = threadsOf(PLATE, [
      body,
      hole({ at: [['=Spacing', 0]] }),
      ring,
      { do: 'mirror', name: 'Other', of: ['Ring'], plane: 'YZ' },
    ]);
    const h = 9 * Math.SQRT1_2;
    expect(mouthsOf(threads)).toEqual(
      at([[9, 0, 8], [h, h, 8], [0, 9, 8], [-9, 0, 8], [-h, h, 8], [0, 9, 8]], [0, 0, -1]), // prettier-ignore
    );
  });

  it('begin under the counterbore of their hole, and are so long from there', () => {
    const seat = { diameter: '=Width/3', depth: '=Side' };
    const [all] = threadsOf(PLATE, [body, hole({ counterbore: seat })]);
    expect(all).toMatchObject({ hole: { deep: 8, depth: 3 } });
    const deep = hole({ counterbore: seat }, { depth: '=Side' });
    expect(wrong(PLATE, [body, deep])).toEqual([
      'The thread is 5 mm long, and under its counterbore there are 3 mm. Make it 3 mm at most, or the hole deeper.',
    ]);
    const through = hole({}, { depth: '=Width' });
    expect(wrong(PLATE, [body, through])).toEqual([
      'The thread is 30 mm long, and its hole 8 mm deep. Make it 8 mm at most, or the hole deeper.',
    ]);
    // One from before they were cut was told from the mouth on. A person who changes a size can't put that right.
    const own = solveDesign({ sizes: PLATE, steps: [body, deep] }, { byPerson: true }); // prettier-ignore
    expect(own.ok && own.threads[0]).toMatchObject({ hole: { deep: 8, depth: 3 } });
  });

  it('are one with several starts, and stand where they are told to', () => {
    const shaft: DesignStep = { do: 'pull', name: 'Post', plane: 'YZ', outline: { shape: 'circle', at: ['=Spacing', 0], diameter: '=Thread' }, from: 0, to: '=Length' }; // prettier-ignore
    const thread: DesignStep = { do: 'thread', name: 'Lead screw', face: '+X', at: [['=Spacing', 0]], skip: '=Side', diameter: '=Thread', pitch: '=Pitch', length: '=Width', starts: '=Starts', left: true }; // prettier-ignore
    const threads = threadsOf([...PLATE, size('Starts', 2, 'count')], [shaft, thread]);
    expect(threads).toMatchObject([
      { do: 'cut', name: 'Lead screw', starts: 2, left: true, shaft: { face: '+X', at: [[9, 0]], skip: 5, length: 30 } }, // prettier-ignore
    ]);
  });

  it('have one to four starts, and begin on their shaft', () => {
    const post: DesignStep = { do: 'pull', name: 'Post', plane: 'YZ', outline: { shape: 'circle', diameter: '=Thread' }, from: 0, to: '=Length' }; // prettier-ignore
    const lead = (more: object): DesignStep => ({ do: 'thread', name: 'Lead screw', face: '+X', diameter: '=Thread', pitch: '=Pitch', length: '=Width', ...more }); // prettier-ignore
    const told = (starts: number) => wrong([...PLATE, size('Starts', starts, 'count')], [post, lead({ starts: '=Starts' })]); // prettier-ignore
    expect([1, 2, 4].map(told)).toEqual([[], [], []]);
    expect(told(5)).toEqual(['A thread has 1 to 4 starts, not 5.']);
    expect(wrong(PLATE, [post, lead({ skip: '=-Side' })])).toEqual(['A thread can’t begin before the end of its shaft.']); // prettier-ignore
  });

  it('are told in one step for all the shafts alike, and not mirrored with one of them', () => {
    const posts: DesignStep[] = [
      { do: 'pull', name: 'Post', plane: 'XY', outline: { shape: 'circle', at: ['=Spacing', 0], diameter: '=Thread' }, from: 0, to: '=Length' }, // prettier-ignore
      {
        do: 'thread',
        name: 'Post thread',
        face: '+Z',
        diameter: '=Thread',
        pitch: '=Pitch',
        length: '=Side',
      },
      { do: 'mirror', name: 'Other post', of: ['Post', 'Post thread'], plane: 'YZ' },
    ];
    const solved = solve(PLATE, posts);
    expect(solved.ok ? [] : solved.problems).toEqual([
      { step: 'Other post', code: 'cannot_repeat', detail: '“Post thread” can\'t be repeated or mirrored.', help: 'Leave it out here. One thread step does for all the shafts alike: list where each of them stands in its “at”.' }, // prettier-ignore
    ]);
  });

  it('are told apart where the designer wants them only marked, and are none on a part that is open', () => {
    const row: DesignStep = { do: 'repeat_row', name: 'Row', of: 'Holes', axis: 'X', spacing: '=Spacing', count: '=Holes' }; // prettier-ignore
    const marked = threadsOf(PLATE, [body, hole({}, { onlyMark: true }), row]);
    expect(marked.map((t) => [t.name, t.family, t.onlyMark])).toEqual([
      ['Holes thread', 'Holes', 'asked'],
      ['Row threads', 'Holes', 'asked'],
    ]);
    expect(threadsOf(PLATE, [body, hole(), row]).map((t) => t.onlyMark)).toEqual([undefined, undefined]); // prettier-ignore
    const added = solveDesign({ sizes: PLATE, steps: [hole()] }, { onOpenPart: true });
    expect(added.ok && added.threads).toEqual([]);
  });
});

describe('the threads of a part for its drawing', () => {
  /** A round wall along Z, from so high to so high. */
  const wall = (r: number, [x, y]: [number, number], from: number, to: number, more: Partial<RoundFace> = {}): RoundFace => ({ id: r * 100 + x + from, min: [x - r, y - r, from], max: [x + r, y + r, to], kind: 'cylinder', outside: true, on: [x, y, from], along: [0, 0, 1], side: [1, 0, 0], ends: [[from, r], [to, r]], middle: [(from + to) / 2, r], turn: 360, ...more }); // prettier-ignore
  const shape = (...rounds: RoundFace[]): PartShape => ({ min: [-15, -10, 0], max: [15, 10, 10], volumeMm3: 1000, pieces: 1, rounds, flats: [], others: [], seams: [], corners: [] }); // prettier-ignore
  /** What the build says of a thread: where the round edge is that it starts at, and which way it goes from there. */
  const found = (of: string, on: Place3, at: { way?: Place3; fromFloor?: true } = {}): ThreadFacts[] => [{ name: of, of, step: of, mark: { at: on, long: 4 }, cut: true, volume: -1, middle: on, at: { on, way: [0, 0, -1], side: [1, 0, 0], from: 0, to: 4, ends: ['free', 'shut'], necks: [null, null], begins: 0, long: 4, ...at } }]; // prettier-ignore

  it('are where the build found them, for only that saw the part', () => {
    // An M4 post in the pocket of a tray, and beside it a rim as wide that reaches higher.
    const post: SolidStep = { do: 'thread', name: 'Post thread', face: '+Z', diameter: 4, pitch: 0.7, length: 4, names: {} }; // prettier-ignore
    const tray = shape(wall(2, [13, 8], 0, 10), wall(2, [0, 0], 3, 8));
    expect(threadsOnPart([post], tray, found('Post thread', [0, 0, 8]))).toMatchObject([
      { name: 'M4 × 0.7', middle: [0, 0, 8], long: 4 },
    ]);
    // A hole that is told from its floor up is threaded from where it opens, as any machinist would.
    const upwards: SolidStep = { do: 'hole', name: 'Hole', plane: 'XY', at: [[0, 0]], from: 3, to: 10, diameter: 3.3, thread: { diameter: 4, pitch: 0.7, depth: 4 }, names: {} }; // prettier-ignore
    const plate = shape(wall(1.65, [0, 0], 3, 10, { outside: false }));
    const turned = found('Hole thread', [0, 0, 10], { fromFloor: true });
    expect(threadsOnPart([upwards], plate, turned)).toMatchObject([
      {
        name: 'M4 × 0.7',
        middle: [0, 0, 10],
        long: 4,
        on: [
          [0, 0, 10],
          [0, 0, 3],
        ],
      },
    ]);
    // Told from the middle outwards and mirrored it is one thread, that begins where its mirror image ends.
    const halves = [
      { ...upwards, from: 0, thread: { diameter: 4, pitch: 0.7, depth: 10 } } as SolidStep,
      { do: 'mirror', name: 'Down', of: ['Hole'], plane: 'XY', names: {} } satisfies SolidStep,
    ];
    const bar = shape(wall(1.65, [0, 0], -10, 0, { outside: false }), wall(1.65, [0, 0], 0, 10, { outside: false })); // prettier-ignore
    const outwards = found('Hole thread', [0, 0, -10], { way: [0, 0, 1] });
    expect(threadsOnPart(halves, bar, outwards)).toMatchObject([
      {
        name: 'M4 × 0.7',
        long: null,
        on: [
          [0, 0, -10],
          [0, 0, 10],
        ],
      },
    ]);
  });

  it('are on a shaft that flutes left little of, as of a tap, and on no rounded corner', () => {
    const tap: SolidStep = { do: 'thread', name: 'Thread', face: '+Z', diameter: 6, pitch: 1, length: 9, names: {} }; // prettier-ignore
    /** What is left of a shaft 6 wide between its flutes: pieces of its wall, so many degrees wide and that far round. */
    const lands = (wide: number, ...middles: number[]) =>
      middles.map((middle, i) => {
        const turns = [-0.5, -0.25, 0, 0.25, 0.5].map((share) => ((middle + share * wide) * Math.PI) / 180); // prettier-ignore
        const [xs, ys] = [turns.map((t) => 3 * Math.cos(t)), turns.map((t) => 3 * Math.sin(t))];
        const [min, max]: Place3[] = [[Math.min(...xs), Math.min(...ys), 0], [Math.max(...xs), Math.max(...ys), 9]]; // prettier-ignore
        return wall(3, [0, 0], 0, 9, { id: i + 1, turn: wide, min: min!, max: max! });
      });
    const threads = (...rounds: RoundFace[]) => threadsOnPart([tap], shape(...rounds)).length;
    expect(threads(...lands(28, 45, 135, 225, 315))).toBe(1);
    expect(threads(...lands(38, 90, 210, 330))).toBe(1);
    expect(threads(...lands(35, 0, 180))).toBe(1);
    expect(threads(...lands(90, 45))).toBe(0);
    expect(threads(...lands(20, 30, 60))).toBe(0);
  });

  it('are each where the build found that one, where a row goes on into a thinner place', () => {
    // Told from its floor. The first is blind and opens at the top; the second goes right through, from below.
    const hole: SolidStep = { do: 'hole', name: 'Hole', plane: 'XY', at: [[-6, 0]], from: 3, to: 8, diameter: 2.5, thread: { diameter: 3, pitch: 0.5, depth: 2.5 }, names: {} }; // prettier-ignore
    const row = (count: number): SolidStep => ({ do: 'repeat_row', name: 'Row', of: 'Hole', axis: 'X', spacing: 12, count, names: {} }); // prettier-ignore
    const block = shape(...[-6, 6, 18].map((x) => wall(1.25, [x, 0], 3, 8, { outside: false })));
    const [first] = found('Hole thread', [-6, 0, 8], { fromFloor: true });
    const copy = (n: number, on: Place3, at: object) => ({ ...found('Row threads', on, at)[0]!, name: `Row threads ${n}` }); // prettier-ignore
    const through = copy(1, [6, 0, 3], { way: [0, 0, 1] });
    const middles = (count: number, ...facts: ThreadFacts[]) =>
      threadsOnPart([hole, row(count)], block, [first!, ...facts]).map((t) => t.on);
    const [down, up] = [[8, 3], [3, 8]].map((ends) => (x: number) => ends.map((z) => [x, 0, z])) as [(x: number) => number[][], (x: number) => number[][]]; // prettier-ignore
    expect(middles(2, through)).toEqual([down(-6), up(6)]);
    // The third is blind again: of the two copies each has its own end, in whatever order they are told.
    const blind = copy(2, [18, 0, 8], { fromFloor: true });
    expect(middles(3, through, blind)).toEqual([down(-6), up(6), down(18)]);
    expect(middles(3, blind, through)).toEqual([down(-6), up(6), down(18)]);
    // Copies that are all like the first one are one thread, and the build tells no place of it.
    const alike = { ...found('Row threads', [0, 0, 0])[0]!, at: null } as ThreadFacts;
    expect(middles(3, alike)).toEqual([down(-6), down(6), down(18)]);
  });
});

describe('what a thread is called on a drawing', () => {
  const onSheet = (diameter: number, pitch: number, drill?: number) => {
    const step: SolidStep = drill === undefined
      ? { do: 'thread', name: 'Thread', face: '+Z', diameter, pitch, length: 20, names: {} }
      : { do: 'hole', name: 'Hole', plane: 'XY', at: [[0, 0]], from: 9, to: 0, diameter: drill, thread: { diameter, pitch, depth: 9 }, names: {} }; // prettier-ignore
    const [t] = threadsToCut([step]);
    return t?.do === 'cut' ? calledOnSheet(t) : null;
  };

  it('is the name that its steps give it in words, for every machine thread there is', () => {
    // M2.2 x 0.45 was called 2-56 on its drawing and on its mark, and COAL called that drawing complete.
    const all = [...METRIC, ...INCH.map(([, diameter, pitch]) => [diameter, pitch] as const)];
    const names = all.map(([diameter, pitch]) => threadName({ diameter, pitch }));
    expect(all.map(([diameter, pitch]) => onSheet(diameter, pitch))).toEqual(names);
    expect(all.map(([diameter, pitch]) => onSheet(diameter, pitch, diameter - pitch))).toEqual(names); // prettier-ignore
    expect(new Set(names).size).toBe(all.length);
    expect(names.filter((name) => name.startsWith('Ø'))).toEqual([]);
  });

  it('is no other’s name for one that is only nearly as wide: its own numbers say what it is', () => {
    expect(threadName({ diameter: 16.4, pitch: 1 })).toBe('Ø16.4 × 1 pitch');
    expect(onSheet(16.4, 1)).toBe('Ø16.40 × 1 PITCH, CORE Ø15.32');
    expect(onSheet(16.4, 1, 15.4)).toBe('Ø16.40 × 1 PITCH, CORE Ø15.40');
  });
});

describe('a thread from before threads were cut', () => {
  it('has no core where nobody told its form, on a drawing or anywhere', () => {
    // It is kept as it was told then: too coarse for a machine thread, and with nothing that says it is only a mark.
    const kept = (diameter: number, pitch: number): SolidStep => ({ do: 'thread', name: 'Thread', face: '+Z', diameter, pitch, length: 20, names: {} }); // prettier-ignore
    const nameOf = (diameter: number, pitch: number) => {
      const [t] = threadsToCut([kept(diameter, pitch)]);
      return t?.do === 'cut' ? [t.onlyMark, calledOnSheet(t)] : [];
    };
    expect(nameOf(6.5, 2)).toEqual(['no_form', 'Ø6.50 × 2 PITCH']);
    expect(nameOf(5, 1.5)).toEqual(['no_form', 'Ø5.00 × 1.5 PITCH']);
    // A machine thread has the form of all of them.
    expect(nameOf(6, 1)).toEqual([undefined, 'M6 × 1']);
    expect(nameOf(4.6, 0.5)).toEqual([undefined, 'Ø4.60 × 0.5 PITCH, CORE Ø4.06']);
    const inRow: SolidStep[] = [
      { do: 'hole', name: 'Hole', plane: 'XY', at: [[0, 0]], from: 9, to: 0, diameter: 4, thread: { diameter: 5, pitch: 1.5, depth: 9 }, names: {} }, // prettier-ignore
      { do: 'repeat_row', name: 'Row', of: 'Hole', axis: 'X', spacing: 9, count: 3, names: {} },
    ];
    expect(threadsToCut(inRow).map((t) => t.onlyMark)).toEqual(['no_form', 'no_form']);
  });
});

describe('a thread in words', () => {
  /** What the build says of a thread: it is cut or not, and there is an edge for a mark in its place, or none. */
  const became = ({ name, step, onlyMark }: ThreadToCut, isCut: boolean, hasEdge: boolean): ThreadFacts => ({ name, of: name, step, mark: hasEdge ? { at: [0, 0, 0], long: 5 } : null, ...(isCut && !onlyMark ? { cut: true, volume: -1, middle: [0, 0, 0], at: null } : { cut: false, why: onlyMark ?? 'wall' }) }); // prettier-ignore
  const words = (sizes: DesignSize[], steps: DesignStep[], isCut = true, hasEdge = true) => {
    const solved = solve(sizes, steps);
    if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
    return stepsInWords(
      solved.steps,
      solved.threads.map((t) => became(t, isCut, hasEdge)),
    )[1];
  };
  const shaft = (wide: string): DesignStep => ({ do: 'pull', name: 'Shaft', plane: 'YZ', outline: { shape: 'circle', diameter: wide }, from: 0, to: '=Length' }); // prettier-ignore
  const all = [
    ...[size('Length', 60), size('Six', 6), size('One', 1), size('Eighteen', 18), size('Two', 2, 'count')], // prettier-ignore
    ...[size('Width', 6.5), size('Pitch', 2.5), size('Core', 4.4), size('Crest', 0.2)],
    ...[size('Root', 1.2), size('Steep root', 0.6), size('Slanted side', 25, 'deg'), size('Steep side', 5, 'deg')], // prettier-ignore
  ];

  it('is said as a designer says it', () => {
    const metric: DesignStep = { do: 'thread', name: 'T', face: '+X', diameter: '=Six', pitch: '=One', length: '=Eighteen' }; // prettier-ignore
    expect(words(all, [shaft('=Six'), metric])).toBe(
      'Cut an M6 × 1 thread, 18 mm long from the right end of the 6 mm wide shaft',
    );
    expect(words(all, [shaft('=Six'), { ...metric, onlyMark: true }])).toMatch(/^Mark an M6 × 1 thread/); // prettier-ignore
    const form = { core: '=Core', crest: '=Crest', slanted: '=Slanted side', steep: '=Steep side', steepFaces: '-X', slantedRound: '=Root', steepRound: '=Steep root' } as const; // prettier-ignore
    const bone: DesignStep = { do: 'thread', name: 'T', face: '+X', diameter: '=Width', pitch: '=Pitch', length: '=Eighteen', starts: '=Two', left: true, form }; // prettier-ignore
    expect(words(all, [shaft('=Width'), bone])).toBe(
      'Cut a left-handed Ø6.5 thread with 2 starts, 2.5 mm from ridge to ridge and 5 mm in one turn, 18 mm long from the right end of the 6.5 mm wide shaft. Core 4.4, crest 0.2. Its slanted side leans 25° with a root radius of 1.2, its steep side 5° with a root radius of 0.6. The steep side faces the left end',
    );
    expect(words(PLATE, [body, hole({}, { depth: '=Side' })])).toBe(
      'A hole of 3.3, 8 mm deep at X -9, Y 5, with an M4 × 0.7 thread, 5 mm long',
    );
    expect(words(PLATE, [body, hole()])).toMatch(/with an M4 × 0.7 thread all the way$/);
  });

  it('begins where its shaft is as wide as it is, and that is not always at the head', () => {
    // The shank under the head is thinner: 20 from there on are 40 from the head.
    const sizes = [size('Length', 50), size('Shank length', 20), size('Shank', 4.8), size('Width', 6), size('Pitch', 1), size('Ten', 10), size('Rest', 30)]; // prettier-ignore
    const round = (name: string, wide: string, from: string | number, to: string): DesignStep => ({ do: 'pull', name, plane: 'YZ', outline: { shape: 'circle', diameter: wide }, from, to }); // prettier-ignore
    const told = (more: { skip?: string; length: string }) => {
      const thread: DesignStep = { do: 'thread', name: 'T', face: '-X', diameter: '=Width', pitch: '=Pitch', ...more }; // prettier-ignore
      const solved = solve(sizes, [round('Shank', '=Shank', 0, '=Shank length'), round('Thread part', '=Width', '=Shank length', '=Length'), thread]); // prettier-ignore
      return solved.ok && stepsInWords(solved.steps).at(-1);
    };
    expect(told({ skip: '=Shank length', length: '=Ten' })).toBe(
      'Mark an M6 × 1 thread, 10 mm long, beginning 20 mm from the left end of the 6 mm wide shaft',
    );
    expect(told({ length: '=Rest' })).toBe(
      'Mark an M6 × 1 thread, 30 mm long from the left end of the 6 mm wide shaft',
    );
  });

  it('has its steep side at the mouth of its hole, also where that is told from its floor', () => {
    // In the left end of a shaft, from 18 deep in it outwards. COAL threads it from where it opens.
    const form = { crest: '=Crest', slanted: '=Slanted side', steep: '=Steep side', steepFaces: '-X' } as const; // prettier-ignore
    const up: DesignStep = { do: 'hole', name: 'Hole', plane: 'YZ', at: [[0, 0]], from: '=Eighteen', to: 0, diameter: '=Core', thread: { diameter: '=Width', pitch: '=Pitch', form } }; // prettier-ignore
    const solved = solve(all, [shaft('=Eighteen'), up]);
    if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
    const at = { on: [0, 0, 0], way: [1, 0, 0], side: [0, 1, 0], from: 0, to: 17, ends: ['free' as const, 'shut' as const], necks: [null, null], begins: -1, long: 17 }; // prettier-ignore
    const facts = (more: object): ThreadFacts[] => [{ name: 'Hole thread', of: 'Hole thread', step: 'Hole', mark: null, cut: true, volume: -1, middle: [9, 0, 0], at: { ...at, ...more } }]; // prettier-ignore
    const [, words] = stepsInWords(solved.steps, facts({ fromFloor: true }));
    expect(words).toMatch(/The steep side faces its mouth\./);
    // Told from its mouth it is the same.
    const down = solve(all, [shaft('=Eighteen'), { ...up, from: 0, to: '=Eighteen' }]);
    expect(down.ok && stepsInWords(down.steps, facts({}))[1]).toBe(words);
  });

  it('is never said to be cut where it is not', () => {
    const solved = solve(PLATE, [body, hole()]);
    expect(solved.ok && stepsInWords(solved.steps)[1]).toMatch(/thread all the way, only marked$/);
    expect(words(PLATE, [body, hole()], false)).toMatch(/thread all the way, only marked$/);
  });

  it('is never said to be marked where it can’t be: a thread that starts on a round side has no edge for a mark', () => {
    expect(words(PLATE, [body, hole({}, { depth: '=Side' })], false, false)).toBe(
      'A hole of 3.3, 8 mm deep at X -9, Y 5, with an M4 × 0.7 thread, 5 mm long, neither cut nor marked',
    );
    const thread: DesignStep = { do: 'thread', name: 'T', face: '+X', diameter: '=Six', pitch: '=One', length: '=Eighteen' }; // prettier-ignore
    const NEITHER =
      'Neither cut nor marked: an M6 × 1 thread, 18 mm long from the right end of the 6 mm wide shaft';
    expect(words(all, [shaft('=Six'), thread], false, false)).toBe(NEITHER);
    // They asked for a mark, and can't have it.
    expect(words(all, [shaft('=Six'), { ...thread, onlyMark: true }], true, false)).toBe(NEITHER);
    // One that is cut needs none.
    expect(words(all, [shaft('=Six'), thread], true, false)).toMatch(/^Cut an M6/);
  });
});

describe('what a thread is told by', () => {
  const sizes = [
    size('Width', 4.5),
    size('Pitch', 1.75),
    size('Core', 3),
    size('Crest', 0.1),
    size('Slanted side', 35, 'deg'),
    size('Steep side', 3, 'deg'),
    size('Root radius', 1),
    size('Steep radius', 0.3),
    size('Length', 40),
    size('Thread length', 30),
  ];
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
  const thread = (more: object = {}): DesignStep =>
    ({ do: 'thread', name: 'Thread', face: '+X', diameter: '=Width', pitch: '=Pitch', length: '=Thread length', form, ...more }) as DesignStep; // prettier-ignore

  const problems = (all: DesignSize[], steps: DesignStep[]) => {
    const solved = solve(all, steps);
    return solved.ok ? [] : solved.problems;
  };
  const without = (name: string) => ({ ...form, [name]: undefined });

  it('is a form of its own, for one that is coarser than a machine thread', () => {
    expect(wrong(sizes, [shaft, thread()])).toEqual([]);
    const [asked] = problems(sizes, [shaft, thread({ form: undefined })]);
    // The designer reads what is wrong, and the assistant what to do about it.
    expect(asked?.detail).toBe('1.75 mm from ridge to ridge is too much for an ordinary thread 4.5 mm wide: it has 0.794 mm at most. Ask the assistant to make this thread.'); // prettier-ignore
    expect(asked?.help).toMatch(/HA 4.5 of ISO 5835, for hard bone: core 3, crest 0.1, sides of 35 and 3 degrees, root radius 1 and 0.3. Take these only where the designer named that thread or its kind/); // prettier-ignore
    expect(asked?.help).toMatch(/For any other screw: Take the core from the designer's words/);
    // One that is only marked needs none.
    expect(wrong(sizes, [shaft, thread({ form: undefined, onlyMark: true })])).toEqual([]);
  });

  it('is an ordinary thread in inches too', () => {
    const inch = [size('Width', 6.35), size('Pitch', 1.27), ...sizes.slice(2)];
    expect(wrong(inch, [shaft, thread({ form: undefined })])).toEqual([]);
  });

  it('is its core above all: it is asked for, and never proposed thin', () => {
    const [asked] = problems(sizes, [shaft, thread({ form: without('core') })]);
    expect(asked?.detail).toMatch(/^This thread has no core/);
    expect(asked?.help).toMatch(/propose 3, and ask for it in one sentence/);
    expect(proposedCore(6.5, 2.75)).toBe(4.3);
    expect(proposedCore(4, 1.75)).toBe(2.7);
    // Where two thirds of its width would be a thin one for its pitch.
    expect(proposedCore(6, 1.5)).toBe(4.7);
  });

  it('has the core of its own kind: a nut doesn’t go on a trapezoid screw with that of a bone screw', () => {
    const rod = (diameter: number, pitch: number, told?: object) => {
      const own = [size('Width', diameter), size('Pitch', pitch), size('Crest', pitch / 2), ...sizes.slice(4)]; // prettier-ignore
      const [asked] = problems(own, [
        shaft,
        thread({ form: told && { crest: '=Crest', ...told } }),
      ]);
      return asked?.help;
    };
    // Tr 8 x 1.5 has 6.2, and the hole of its nut 6.5. It was told 6.7, which is that of a bone screw.
    expect(rod(8, 1.5)).toMatch(/A trapezoid one, such as Tr 8 x 1.5, [^.]* a crest of 0.366 of its pitch and a core of 6.2\./); // prettier-ignore
    expect(rod(10, 2.5)).toMatch(/A square one [^.]* a crest of half its pitch and a core of 7.5\. For a bone thread: Take the core from the designer's words/); // prettier-ignore
    const alike = (lean: number) => ({ slanted: lean, steep: lean });
    expect(rod(8, 1.5, alike(15))).toBe('A trapezoid thread this wide has a core of 6.2, or its nut doesn’t go on. Where the designer gave another, take theirs.'); // prettier-ignore
    expect(rod(10, 2.5, alike(0))).toMatch(/^A square thread this wide has a core of 7.5, /);
    expect(rod(8, 1.5, alike(30))).toMatch(/propose 6.7, and ask for it in one sentence/);
    // In a hole it is how wide that is drilled.
    const nut = problems([...PLATE.slice(0, 3), size('Thread', 8), size('Pitch', 1.5), size('Side', 5)], [body, hole({ at: [[0, 0]] })]); // prettier-ignore
    expect(nut[0]?.help).toMatch(/In a hole the core is the width of the hole: 6.5 for a trapezoid or a square one\.$/); // prettier-ignore
    expect(nut[0]?.help).not.toContain('a core of');
  });

  it('needs no form where it is an ordinary thread, metric or in inches', () => {
    // 5/8-11 was taken for one that has to tell its form, and got a core that no nut goes on.
    for (const [name, diameter, pitch] of INCH) {
      const own = [size('Width', diameter), size('Pitch', pitch), ...sizes.slice(2)];
      expect(wrong(own, [shaft, thread({ form: undefined })]), name).toEqual([]);
    }
  });

  it('is the way its steep side looks, by the part and not by the end it is told from', () => {
    const told = (face: '+X' | '-X', steepFaces: string) => {
      const [t] = threadsOf(sizes, [shaft, thread({ face, form: { ...form, steepFaces } })]);
      return t?.do === 'cut' ? t.groove.pieces[0] : null;
    };
    const lean = (piece: ReturnType<typeof told>) => {
      const [[a, r], [b, s]] = (piece as { line: [[number, number], [number, number]] }).line;
      return Math.round((Math.atan(Math.abs((b - a) / (s - r))) * 180) / Math.PI);
    };
    // The groove's first wall is the back of the ridge before it: it looks away from where the thread starts.
    expect(lean(told('+X', '-X'))).toBe(3);
    expect(lean(told('-X', '-X'))).toBe(35);
    expect(lean(told('+X', '+X'))).toBe(35);
    // Swapped, the steep side is the other one, and it may have to look the other way.
    const [swapped] = problems(sizes, [shaft, thread({ form: { ...form, slanted: '=Steep side', steep: '=Slanted side' } })]); // prettier-ignore
    expect(swapped?.help).toBe('Swap them, and see that “steepFaces” is still the way the steeper one looks.'); // prettier-ignore
    const [unsaid] = problems(sizes, [shaft, thread({ form: without('steepFaces') })]);
    expect(unsaid?.help).toMatch(/“steepFaces” is \+X or -X here/);
    expect(problems(sizes, [shaft, thread({ form: { ...form, steepFaces: '+Y' } })])).toHaveLength(
      1,
    );
  });

  it('stays a mark where a person changed the sizes of a part from before threads were cut', () => {
    const steps = [shaft, thread({ form: undefined })];
    const solved = solveDesign({ sizes, steps }, { byPerson: true });
    expect(solved.ok && solved.threads.map((t) => t.onlyMark)).toEqual(['no_form']);
    // One that is a machine thread is cut from now on.
    const metric = sizes.map((s) => (s.name === 'Pitch' ? size('Pitch', 0.5) : s));
    const own = solveDesign({ sizes: metric, steps }, { byPerson: true });
    expect(own.ok && own.threads.map((t) => t.onlyMark)).toEqual([undefined]);
  });

  it('is refused once for each wrong number, by the name of its size', () => {
    // A person typed it into the box of that size, and reads nothing else.
    const refused = (all: DesignSize[], steps: DesignStep[], name: string, value: number) => {
      const own = all.map((s) => (s.name === name ? { ...s, value } : s));
      const solved = solveDesign({ sizes: own, steps }, { byPerson: true });
      return solved.ok ? [] : solved.problems.map((p) => p.detail);
    };
    const tapped = [...PLATE, size('Drill', 3.3), size('Deep', 6)];
    const parts: [DesignSize[], DesignStep[], string[]][] = [
      [sizes, [shaft, thread()], ['Width', 'Pitch', 'Core', 'Crest', 'Thread length']],
      [tapped, [body, hole({ diameter: '=Drill' }, { depth: '=Deep' })], ['Thread', 'Pitch', 'Drill', 'Deep']], // prettier-ignore
    ];
    for (const [all, steps, names] of parts) {
      for (const name of names) {
        expect(refused(all, steps, name, 0.02), name).toEqual([`“${name}” is 0.02 mm. It must be at least 0.05.`]); // prettier-ignore
        expect(refused(all, steps, name, 0), name).toEqual([`“${name}” is 0 mm. A size is above 0 and at most 2000 mm.`]); // prettier-ignore
      }
    }
    // One that is worked out has no name, and is told by the last word of its place.
    const worked = thread({ form: { ...form, crest: '=Crest/10' } });
    expect(wrong(sizes, [shaft, worked])).toEqual(['The crest is 0.01 mm. It must be at least 0.05.']); // prettier-ignore
  });

  it('takes a plain number for an angle, and a side that is square or leans back', () => {
    const square = { core: '=Core', crest: '=Half', slanted: 0, steep: 0 };
    const all = [
      ...sizes.filter((s) => s.name !== 'Pitch'),
      size('Pitch', 1.5),
      size('Half', 0.75),
    ];
    expect(wrong(all, [shaft, thread({ form: square })])).toEqual([]);
    const back = { ...square, crest: '=Crest', slanted: 30, steep: '=-Undercut', steepFaces: '-X' };
    const leaning = [...sizes, size('Undercut', 5)];
    const told = understood({ sizes: leaning, steps: [shaft, thread({ form: back })] });
    expect(told.sizes.find((s) => s.name === 'Undercut')?.unit).toBe('deg');
    expect(wrong(told.sizes, told.steps)).toEqual([]);
  });

  it('is taken where the assistant tells it in other words, and no word is lost without a sound', () => {
    const sent = inRightWords(DesignSteps);
    const inHole = (told: object) => sent.parse([hole({ thread: { diameter: '=Thread', pitch: '=Pitch', ...told } })])[0]; // prettier-ignore
    const onShaft = (told: object) => sent.parse([{ do: 'thread', name: 'T', face: '+X', diameter: '=Width', pitch: '=Pitch', ...told }])[0]; // prettier-ignore
    // Its length is “depth” in a hole and “length” on a shaft: dropped, the thread went to the bottom.
    expect(inHole({ length: '=Side' })).toMatchObject({ thread: { depth: '=Side' } });
    expect(onShaft({ depth: '=Thread length' })).toMatchObject({ length: '=Thread length' });
    const left: [string, unknown][] = [['leftHanded', true], ['left_hand', true], ['leftHand', true], ['hand', 'left'], ['hand', 'LH']]; // prettier-ignore
    for (const [word, value] of left) {
      expect(inHole({ [word]: value }), word).toMatchObject({ thread: { left: true } });
      expect(onShaft({ length: '=Length', [word]: value }), word).toMatchObject({ left: true });
    }
    expect(inHole({ hand: 'right' })).toMatchObject({ thread: { left: false } });

    const refused = (step: unknown) => sent.safeParse([body, step]).error?.issues.map((i) => `${i.path.join('.')}: ${i.message}`); // prettier-ignore
    expect(refused(hole({}, { length: '=Side', depth: '=Side' }))).toEqual([
      '1.thread: “length” is no word of a thread in a hole. It is told by “diameter”, “pitch”, “depth”, “starts”, “left”, “form”, “onlyMark”',
    ]);
    expect(
      refused(hole({}, { core: 3, form: { crest: 1, slanted: 0, steep: 0, radius: 1 } })),
    ).toEqual([
      expect.stringMatching(/^1\.thread: “core” is no word of a thread in a hole/),
      expect.stringMatching(
        /^1\.thread\.form: “radius” is no word of the form of a thread. .*“slantedRound”/,
      ),
    ]);
    expect(refused({ ...thread(), depth: 1 })).toEqual([
      expect.stringMatching(/^1: “depth” is no word of a thread on a shaft\. .*“length”/),
    ]);
    // A part that is kept is read on, whatever is in it.
    const kept = DesignSteps.parse([body, hole({}, { length: '=Side' })]);
    expect(kept[1]).toEqual(hole());
  });

  it('is told with what would fit when it can’t be made, and what they gave stays as long as it can', () => {
    const tight = sizes.map((s) => (s.name === 'Steep radius' ? size('Steep radius', 1) : s));
    const mine = tight.map((s): DesignSize => (s.name === 'Core' ? s : { ...s, source: 'proposed', from: 'my own' })); // prettier-ignore
    const [first] = problems(tight, [shaft, thread()]);
    expect(first?.detail).toMatch(/too narrow for its rounding/);
    expect(first?.help).toMatch(/^What would fit: R1 at the foot of the slanted side and R0\.\d+ or less at the other; or/); // prettier-ignore
    const [second] = problems(mine, [shaft, thread()]);
    expect(second?.help).toMatch(/; or a core of [\d.]+ or more and [^;]*\.$/);
    // What they gave or measured comes last, and what is the assistant's own first, whichever end the steep side looks to.
    const askedFor = (name: string, source: DesignSize['source'], rest: DesignSize['source'], steepFaces: string) => {
      const all = sizes.map((s): DesignSize => ({ ...s, value: s.name === 'Pitch' ? 0.6 : s.value, source: s.name === name ? source : rest, from: 'a made-up source' })); // prettier-ignore
      const own = { ...form, slantedRound: undefined, steepRound: undefined, steepFaces };
      return problems(all, [shaft, thread({ form: own })])[0]?.help;
    }; // prettier-ignore
    for (const steepFaces of ['+X', '-X']) {
      for (const source of ['given', 'measured', 'stated'] as const) {
        expect(askedFor('Core', source, 'proposed', steepFaces), source).toMatch(/or a core of [\d.]+ or more\.$/); // prettier-ignore
      }
      expect(askedFor('Slanted side', 'proposed', 'given', steepFaces)).toMatch(/^What would fit: the slanted side at [\d.]+° or less; or/); // prettier-ignore
      expect(askedFor('Steep side', 'proposed', 'given', steepFaces)).not.toMatch(/^What would fit: the slanted side/); // prettier-ignore
    }
    const wide = { ...form, slanted: 60, steep: 60, steepFaces: undefined };
    expect(problems(sizes, [shaft, thread({ form: wide })])[0]?.help).toMatch(/^An angle such as 60° is most often that of both sides together: 30 each/); // prettier-ignore
  });

  it('goes by the whole name of a size for what they gave: “Thread pitch” is not the “Thread” they gave', () => {
    // Both in the words of the same part. With these names COAL offered to change the core first, which they gave.
    const offered = (names: {
      width: string;
      core: string;
      pitch: string;
      crest: string;
      side: string;
    }) => {
      const own = (name: string, value: number, unit?: DesignSize['unit']): DesignSize => ({ ...size(name, value, unit), source: 'proposed', from: 'my own' }); // prettier-ignore
      const all = [size('Length', 40), size(names.width, 6), size(names.core, 3), own(names.pitch, 1.5), own(names.crest, 0.2), own(names.side, 40, 'deg')]; // prettier-ignore
      const told = { core: `=${names.core}`, crest: `=${names.crest}`, slanted: `=${names.side}`, steep: 4, steepFaces: '-X' }; // prettier-ignore
      const steps = [
        { ...shaft, outline: { shape: 'circle', diameter: `=${names.width}` } },
        { do: 'thread', name: 'Thread', face: '+X', diameter: `=${names.width}`, pitch: `=${names.pitch}`, length: '=Length', form: told }, // prettier-ignore
      ] as DesignStep[];
      return problems(all, steps)[0]?.help;
    };
    const apart = offered({ width: 'Outside', core: 'Core', pitch: 'Pitch', crest: 'Crest', side: 'Slanted side' }); // prettier-ignore
    expect(apart).toMatch(/^What would fit: a pitch of [\d.]+ or more; .*; or a core of [\d.]+ or more\.$/); // prettier-ignore
    expect(offered({ width: 'Thread', core: 'Thread core', pitch: 'Thread pitch', crest: 'Thread crest', side: 'Thread side' })).toBe(apart); // prettier-ignore
  });

  it('is as wide as the standard lets it in a hole', () => {
    const drilled = (diameter: number) =>
      wrong([...PLATE, size('Drill', diameter)], [body, hole({ diameter: '=Drill' })]);
    expect(drilled(3.3)).toEqual([]);
    expect(drilled(3.24)).toEqual([]);
    for (const wide of [3.2, 3.1, 3.6]) {
      expect(drilled(wide), String(wide)).toEqual([expect.stringMatching(/drilled 3.3 mm wide/)]);
    }
    // One that is only marked is cut by nobody: it may be as narrow as before threads were cut.
    const marked = (diameter: number) =>
      wrong([...PLATE, size('Drill', diameter)], [body, hole({ diameter: '=Drill' }, { onlyMark: true })]); // prettier-ignore
    expect(marked(3.1)).toEqual([]);
    expect(marked(3)).toEqual([expect.stringMatching(/drilled 3.3 mm wide/)]);
  });

  it('is in a hole as deep as that is wide: a core that is told there is sent back', () => {
    const own = { crest: '=Crest', slanted: 0, steep: 0 };
    const nut = (more: object) => problems([...PLATE.slice(0, 3), size('Side', 5), size('Thread', 8), size('Pitch', 1.5), size('Crest', 0.75), size('Core', 6)], [body, hole({ at: [[0, 0]] }, { form: { ...own, ...more } })]); // prettier-ignore
    expect(nut({})).toEqual([]);
    expect(nut({ core: '=Core' })).toEqual([{ step: 'Holes', code: 'thread', detail: 'In a hole the core of a thread is the width of the hole itself.', help: 'Leave “core” out.' }]); // prettier-ignore
  });

  it('leans by an angle there is', () => {
    const turned = sizes.map((s) => (s.name === 'Slanted side' ? size('Slanted side', 400, 'deg') : s)); // prettier-ignore
    expect(wrong(turned, [shaft, thread()])).toEqual(['“Slanted side” is 400°. An angle is 0 to 360.']); // prettier-ignore
  });
});
