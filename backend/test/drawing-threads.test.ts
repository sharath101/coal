import {
  drawingOf,
  linesIn,
  lostMarks,
  SizeMark,
  textOf,
  threadsOf,
  threadsToCut,
  viewsToDraw,
  withoutThreads,
  type DrawingSize,
  type PartShape,
  type PartThread,
  type SolidStep,
  type ThreadNumbers,
} from '@coal/shared';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { shapeOf } from '../src/modules/designs/read-shape.mjs';
import {
  COAL_THREADED,
  finerAtOtherEnd,
  NOT_ALL_SIZED,
  oneTapped,
  OTHER_PARTS,
  plainShaft,
  ROUND_PARTS,
  shortThread,
  TAPPED_FROM,
  THREADED_OTHER_PARTS,
  THREADED_ROUND_PARTS,
  heldByEngine,
} from './cut-parts.mjs';
import { saysEveryNumber, viewsOf } from './drawing-checks';
import { threadedLike } from './other-faces.mjs';
import { PATIENT, patientBuilder } from './patient-builder';
import { startKernel } from './planned-parts.mjs';
import { throughFile } from './round-parts.mjs';

/**
 * The drawings of made-up parts whose threads are really cut, as designers model them and as COAL cuts
 * them itself: a groove that winds, and a shaft or a hole left in many small pieces
 * (docs/drawings.md#threads).
 */

beforeAll(startKernel);

// Each is made anew for every number of it, and the kernel takes a second or two over a thread.
vi.setConfig({ testTimeout: PATIENT });

/** The thread that a size names, without how long that is. */
const threadIn = (s: DrawingSize) => /(?:M\d|Ø[\d.]+ X [\d.]+ PITCH).*?(?= THREAD)/.exec(textOf(s))?.[0] ?? ''; // prettier-ignore

describe('the drawing of a part with a thread really cut into it', () => {
  it.each([
    ['a screw with a hex socket, its thread really cut', 'M12 X 1.75 THREAD'],
    ['a shaft whose thread ends half-way', 'M8 X 1.25 THREAD'],
    ['a collar with a threaded hole across it', 'Ø4.13, M5 X 0.8 THREAD'],
    ['a ring with a thread really cut inside it', 'M12 X 1.5 THREAD'],
    ['a cap with three threaded holes in its recess', '3x Ø3.24 X 4.00 DEEP, M4 X 0.7 THREAD'],
  ])('says every number of %s, and names the thread', (name, thread) => {
    const plan = saysEveryNumber(THREADED_ROUND_PARTS[name]!, true);
    expect(plan.sizes.map(textOf)).toContain(thread);
  });

  it.each([['a plate with a threaded hole', 'Ø4.13, M5 X 0.8 THREAD']])(
    'says every number of %s, and names the thread',
    (name, thread) => {
      const plan = saysEveryNumber(THREADED_OTHER_PARTS[name]!, false);
      expect(plan.sizes.map(textOf)).toContain(thread);
    },
  );
});

/**
 * What each part's drawing says of its threads: `cut` as it is read off the part, `told` as its steps have it, and
 * `beside` a size of what else there is when it is cut. `ends`: how far it goes is then listed as missing, for in a
 * hole or on a post no corner of it can be measured to. `crossed`: the groove goes through another hole's wall,
 * and that stays as it is cut.
 */
interface CoalCut {
  name: string;
  cut: string[];
  told: string[];
  beside: string;
  ends?: true;
  crossed?: true;
}
const COAL_CUT: CoalCut[] = [
  { name: 'a bone screw with a cone end', cut: ['Ø4.50 X 1.75 PITCH, CORE Ø3.00 THREAD'], told: ['Ø4.50 X 1.75 PITCH, CORE Ø3.00 THREAD X 16.00 LONG'], beside: '16.00' }, // prettier-ignore
  { name: 'a bone screw with a thinner shank', cut: ['Ø6.50 X 2.75 PITCH, CORE Ø3.00 THREAD'], told: ['Ø6.50 X 2.75 PITCH, CORE Ø3.00 THREAD'], beside: '17.00' }, // prettier-ignore
  { name: 'a stud with a left-handed thread of two starts', cut: ['M6 X 1 LH, 2 STARTS THREAD'], told: ['M6 X 1 LH, 2 STARTS THREAD X 12.40 LONG'], beside: '12.40' }, // prettier-ignore
  { name: 'a plate with four tapped holes', cut: ['4x Ø3.30, M4 X 0.7 THREAD'], told: ['4x Ø3.30, M4 X 0.7 THREAD'], beside: '5.00' }, // prettier-ignore
  // It has no flat end on its left: so it is measured from the right.
  { name: 'a bone screw with a round nose', cut: ['Ø4.50 X 1.75 PITCH, CORE Ø3.00 THREAD'], told: ['Ø4.50 X 1.75 PITCH, CORE Ø3.00 THREAD X 17.00 LONG'], beside: '10.00' }, // prettier-ignore
  { name: 'a threaded sleeve with a small hole across it', cut: ['M10 X 1.5 THREAD'], told: ['M10 X 1.5 THREAD'], beside: 'Ø1.20', crossed: true }, // prettier-ignore
  { name: 'a block with a tapped hole and a small one across it', cut: ['Ø5.00, M6 X 1 THREAD'], told: ['Ø5.00, M6 X 1 THREAD'], beside: 'Ø1.20', crossed: true }, // prettier-ignore
  { name: 'a shaft with two threads that nearly meet', cut: ['2x M8 X 1.25 THREAD'], told: ['M8 X 1.25 THREAD X 10.30 LONG', 'M8 X 1.25 THREAD X 14.80 LONG'], beside: '14.80' }, // prettier-ignore
  { name: 'a screw whose thread stops short of its head', cut: ['M12 X 1.75 THREAD'], told: ['M12 X 1.75 THREAD X 14.40 LONG'], beside: '14.40' }, // prettier-ignore
  { name: 'a shaft whose thread goes on over a ring', cut: ['M8 X 1.25 THREAD X 20.00 LONG'], told: ['M8 X 1.25 THREAD X 20.00 LONG'], beside: 'Ø8.00' }, // prettier-ignore
  { name: 'a plate with a tapped hole and a plain one as wide', cut: ['Ø3.30, M4 X 0.7 THREAD'], told: ['Ø3.30, M4 X 0.7 THREAD'], beside: 'Ø3.30' }, // prettier-ignore
  { name: 'a plate with a post that is threaded up to its flat end', cut: ['Ø6.00, M6 X 1 THREAD'], told: ['Ø6.00, M6 X 1 THREAD X 10.00 LONG'], beside: '24.00', ends: true }, // prettier-ignore
  { name: 'a plate with two holes tapped from below', cut: ['2x Ø3.30, M4 X 0.7 THREAD FROM THE OTHER SIDE'], told: ['2x Ø3.30, M4 X 0.7 THREAD X 5.00 LONG FROM THE OTHER SIDE'], beside: '10.00', ends: true }, // prettier-ignore
  { name: 'a block with one hole tapped from both sides', cut: ['Ø5.00, M6 X 1 THREAD BOTH SIDES'], told: ['Ø5.00, M6 X 1 THREAD X 7.10 LONG BOTH SIDES'], beside: '15.00', ends: true }, // prettier-ignore
  { name: 'a block with a way through it, tapped in one of its walls', cut: ['Ø3.30, M4 X 0.7 THREAD X 5.00 LONG'], told: ['Ø3.30, M4 X 0.7 THREAD X 5.00 LONG'], beside: '20.00' }, // prettier-ignore
];

describe('a part whose threads COAL cuts itself', () => {
  const isRound = (name: string) => !/^a (plate|block)/.test(name);
  /** A bone thread is told by its numbers alone: how its sides lean is for the designer to draw. */
  const gapsOf = (thread: string) => (thread.startsWith('Ø') && thread.includes('PITCH') ? [{ what: 'threadForm' as const, name: thread }] : []); // prettier-ignore
  /** With their own numbers, each made once. */
  const parts = new Map<string, unknown>();
  const partOf = (name: string) => {
    const { make, numbers } = COAL_THREADED[name]!;
    if (!parts.has(name)) parts.set(name, make(numbers));
    return parts.get(name)!;
  };
  const threadsIn = (texts: string[]) => texts.filter((t) => t.includes('THREAD')).sort();
  /** Coarser than its standard a machine thread is none, and nobody knows its form. */
  const finer = (numbers: Record<string, number>) => (numbers.core ? {} : { by: { pitch: -0.35 } });

  it.each(COAL_CUT)(
    'says every number of the thread of $name, the core too',
    ({ name, cut, beside, ends }) => {
      const { make, numbers, ofThread } = COAL_THREADED[name]!;
      const own = Object.fromEntries(ofThread.map((key) => [key, numbers[key]!]));
      const part = { numbers: own, make: (n: typeof own) => (n === own ? partOf(name) : make({ ...numbers, ...n })) }; // prettier-ignore
      const thread = /M\d.* THREAD/.exec(cut[0]!)?.[0] ?? '';
      const gaps = ends ? [{ what: 'threadEnd' as const, name: thread }] : gapsOf(cut[0]!);
      const also = { gaps, ...finer(numbers) };
      const texts = saysEveryNumber(part, isRound(name), also).sizes.map(textOf);
      expect(threadsIn(texts)).toEqual(cut);
      expect(texts).toContain(beside);
    },
  );

  // Of a part that COAL built the drawing is worked out from what it was before its threads were cut.
  it.each(COAL_CUT)(
    'says every number of $name with its thread only told, and calls that the same',
    ({ name, cut, told }) => {
      const { numbers, before, steps } = COAL_THREADED[name]!;
      const threads = (n: typeof numbers, shape: PartShape) => threadsOf(steps(n), shape);
      const plan = saysEveryNumber({ numbers, make: before }, isRound(name), { gaps: gapsOf(cut[0]!), ...finer(numbers), threads }); // prettier-ignore
      expect(threadsIn(plan.sizes.map(textOf))).toEqual(told);
    },
  );

  it.each([
    ['+Z', 'ITS END'],
    ['-Z', 'ITS FOOT'],
  ] as const)('says how far a thread on a stud is from where it is told, %s: %s', (face, end) => {
    const studs = OTHER_PARTS['a plate with two studs, and a pin right through it']!;
    const { left, along, low } = studs.numbers;
    const at = [0, 1].map((i): [number, number] => [left! + i * along!, low!]);
    const numbers = { stud: 6, tall: 9, plain: 2, thread: 5, pitch: 1.5, core: 4 };
    const threads = (n: Record<string, number>, shape: PartShape) => {
      const form = { core: n.core!, crest: 0.2, front: 15, back: 15, frontRound: 0.1, backRound: 0.1 }; // prettier-ignore
      return threadsOf([{ do: 'thread', name: 'Thread', face, at, skip: n.plain!, diameter: n.stud!, pitch: n.pitch!, length: n.thread!, form, names: {} }], shape); // prettier-ignore
    };
    const name = 'Ø6.00 X 1.5 PITCH, CORE Ø4.00 THREAD';
    const part = { numbers, make: (n: Record<string, number>) => studs.make({ ...studs.numbers, ...n }) }; // prettier-ignore
    const plan = saysEveryNumber(part, false, { gaps: gapsOf(name), threads });
    expect(plan.sizes.map(textOf)).toContain(`2x Ø6.00, ${name} X 5.00 LONG, 2.00 FROM ${end}`);
  });

  /** What a plain part is made of, however its faces are numbered. */
  const facesOf = ({ rounds, flats, others }: PartShape) => {
    const text = (all: (number | string | boolean)[]) =>
      all.map((v) => (typeof v === 'number' ? (Math.round(v * 500) / 500 || 0).toFixed(3) : v)).join(' '); // prettier-ignore
    return {
      rounds: rounds.map((f) => text([f.kind, f.outside, ...f.ends.flat(), ...f.middle, f.turn, ...f.min, ...f.max])).sort(), // prettier-ignore
      // A wall in pieces is one wall.
      flats: [...new Set(flats.map((f) => text([...f.looks, f.at])))].sort(),
      others: others.length,
    };
  };

  it.each(COAL_CUT.filter((p) => !p.crossed))(
    'is $name again once its threads are taken off',
    ({ name }) => {
      const { numbers, before } = COAL_THREADED[name]!;
      const read = shapeOf(partOf(name));
      // The small pieces too that are left of a groove where it comes out are known as pieces of it.
      expect(read.others.filter((f) => !f.winds)).toEqual([]);
      expect(facesOf(withoutThreads(read).shape)).toEqual(facesOf(shapeOf(before(numbers))));
    },
  );

  it('is read without keeping what the engine makes for that', () => {
    const part = partOf('a plate with four tapped holes');
    shapeOf(part);
    const before = heldByEngine();
    for (let i = 0; i < 3; i += 1) shapeOf(part);
    // It was half a gigabyte for each once.
    expect(heldByEngine() - before).toBeLessThan(100e6);
  });

  it.each(COAL_CUT)(
    'has the same drawing with its threads marked too, as SolidWorks has it: $name',
    ({ name }) => {
      const { numbers, before, steps } = COAL_THREADED[name]!;
      const plain = shapeOf(before(numbers));
      const threads = threadsOf(steps(numbers), plain);
      const drawn = (shape: PartShape) => {
        const { sizes, gaps } = drawingOf(shape, { threads });
        return { texts: sizes.map(textOf).sort(), gaps };
      };
      expect(drawn(shapeOf(partOf(name)))).toEqual(drawn(plain));
    },
  );

  it.each(COAL_CUT)(
    'keeps what was said of each size of $name when its thread is cut, or says that the size is gone',
    ({ name }) => {
      const { numbers, before, steps } = COAL_THREADED[name]!;
      const [plain, cut] = [shapeOf(before(numbers)), shapeOf(partOf(name))];
      const told = drawingOf(plain, { threads: threadsOf(steps(numbers), plain) });
      const there = drawingOf(cut).sizes.map(textOf);
      for (const s of told.sizes) {
        const marks = [SizeMark.parse({ ...s, critical: true })];
        const plan = drawingOf(cut, { marks });
        const own = plan.sizes.filter((o) => o.critical);
        // How long a thread is, is no part of its name when it is measured.
        const isOf = (o: DrawingSize) => [o.what, o.value.toFixed(3), threadIn(o)].join();
        expect(own.map(isOf), textOf(s)).toEqual(own.length > 0 ? [isOf(s)] : []);
        expect(lostMarks(plan, marks), textOf(s)).toEqual(own.length > 0 ? [] : marks);
        if (own.length === 0) expect(there).not.toContain(textOf(s));
      }
    },
  );

  it('is named once where a designer marked it otherwise, with what that name leaves out', () => {
    const name = 'a stud with a left-handed thread of two starts';
    const { numbers } = COAL_THREADED[name]!;
    const mark: PartThread = { name: 'M6x1 - 6g', middle: [numbers.edge!, 0, 0], radius: numbers.wide! / 2, long: 11.6 }; // prettier-ignore
    const plan = drawingOf(shapeOf(partOf(name)), { threads: [mark] });
    // How long it is, is said with its name, and is not measured as well.
    const texts = plan.sizes.map(textOf).filter((t) => t.includes('THREAD') || t === '12.40');
    expect(texts).toEqual(['M6 X 1 - 6g LH, 2 STARTS THREAD X 12.40 LONG']);
  });
});

describe('a part with two threads round one line that are not alike', () => {
  const { make, before, numbers, steps } =
    COAL_THREADED['a bush with a thread outside and another in its bore']!;

  it.each([
    ['one outside a bush and one in its bore', () => make(numbers), ['M14 × 1.5', 'M8 × 1.25']],
    ['a finer one that a designer cut into the other end of a rod', finerAtOtherEnd, ['M10 × 1', 'M10 × 1.5']], // prettier-ignore
  ])('has these two and no third, and nothing of them is left: %s', async (_name, part, own) => {
    const { shape, threads } = withoutThreads(shapeOf(await throughFile(part())));
    expect(threads.map((t) => t.name).sort()).toEqual(own);
    expect(shape.others).toEqual([]);
  });

  it('has what was said of each on that one still, once they are cut', async () => {
    const [plain, cut] = [shapeOf(before(numbers)), shapeOf(await throughFile(make(numbers)))];
    const threads = threadsOf(steps(numbers), plain);
    const told = drawingOf(plain, { threads }).sizes.filter((s) => threadIn(s));
    expect(told.map(threadIn).sort()).toEqual(['M14 X 1.5', 'M8 X 1.25']);
    for (const s of told) {
      const marks = [SizeMark.parse({ ...s, critical: true })];
      for (const drawn of [{ marks }, { marks, threads }]) {
        const plan = drawingOf(cut, drawn);
        expect(plan.sizes.filter((o) => o.critical).map(threadIn)).toEqual([threadIn(s)]);
        expect(lostMarks(plan, marks)).toEqual([]);
      }
    }
  });
});

describe('a row of holes of which an older COAL in SolidWorks tells the first mark alone', () => {
  const drawn = (shape: PartShape, mark: PartThread, isOneForAll: boolean) =>
    drawingOf(shape, { threads: [mark], isOneForAll }).sizes.map(textOf);

  it('is threaded in all of them', () => {
    const { before, numbers, steps } = COAL_THREADED['a plate with four tapped holes']!;
    const plate = shapeOf(before(numbers));
    const [first] = threadsOf(steps(numbers), plate);
    // It called every thread so.
    const mark = { ...first!, name: 'M4 x 0.7' };
    expect(drawn(plate, mark, true)).toContain('4x Ø3.30, M4 X 0.7 THREAD');
    // One from now tells every mark: there a hole without one is plain.
    expect(drawn(plate, mark, false)).toEqual(expect.arrayContaining(['3x Ø3.30', 'Ø3.30, M4 X 0.7 THREAD'])); // prettier-ignore
  });

  it('is threaded in all of them in the end of a round part too', () => {
    const { make, numbers } = ROUND_PARTS['a flange with a ring of blind holes']!;
    const mark: PartThread = { name: 'M5 x 0.8', middle: [36, 14, 0], radius: 2, long: null };
    const said = '4x Ø4.00 X 6.00 DEEP, M5 X 0.8 THREAD';
    expect(drawn(shapeOf(make(numbers)), mark, true)).toContain(said);
  });
});

describe('the end of a round part that is drawn only because of a thread', () => {
  it('has its lines, though the part is read before anybody asks for its threads', () => {
    const { part, steps } = oneTapped();
    const shape = shapeOf(part);
    const seen = viewsOf(part, shape);
    const plan = drawingOf(shape, { seen, threads: threadsOf(steps, shape) });
    expect(plan).toMatchObject({ proven: true, gaps: [] });
    expect(plan.views.map((v) => v.key)).toEqual(['side', 'end', 'start']);
    for (const v of plan.views) expect(linesIn(v, seen).lines.length, v.key).toBeGreaterThan(0);
    expect(drawingOf(shape, { seen }).views.map((v) => v.key)).toEqual(['side', 'end']);
  });
});

describe('a through hole that is tapped from one side', () => {
  it.each([
    ['a flange with a socket in its left end', '2x Ø3.30, M4 X 0.7 THREAD X 5.00 LONG', 'end', 'start'], // prettier-ignore
    ['a block with holes in its front, its top and its bottom', 'Ø3.30, M4 X 0.7 THREAD X 9.00 LONG', 'above', 'below'], // prettier-ignore
  ] as const)(
    'is told in the view of that side, where there is one: %s',
    (name, said, front, back) => {
      for (const behind of [false, true]) {
        const { part, steps } = TAPPED_FROM[name]!(behind);
        const shape = shapeOf(part);
        const plan = drawingOf(shape, {
          seen: viewsOf(part, shape),
          threads: threadsOf(steps, shape),
        });
        expect(plan).toMatchObject({ proven: true, gaps: [] });
        const own = plan.sizes.filter((s) => s.after?.includes('THREAD'));
        expect(own.map((s) => [textOf(s), s.ways[0]!.view])).toEqual([
          [said, behind ? back : front],
        ]);
      }
    },
  );
});

describe('the thread of a post that stands in a pocket', () => {
  it('is on the post, where the build cut it, though the rounded corners of the part are as wide and higher', async () => {
    const steps: SolidStep[] = [
      { do: 'pull', name: 'Tray', plane: 'XY', outline: { shape: 'rectangle', at: [0, 0], length: 30, width: 20, corner: 2 }, from: 0, to: 10, names: {} }, // prettier-ignore
      { do: 'cut', name: 'Pocket', plane: 'XY', outline: { shape: 'rectangle', at: [0, 0], length: 24, width: 14, corner: 0 }, from: 3, to: 20, names: {} }, // prettier-ignore
      { do: 'pull', name: 'Post', plane: 'XY', outline: { shape: 'circle', at: [0, 0], diameter: 4 }, from: 2, to: 8, names: {} }, // prettier-ignore
      { do: 'thread', name: 'Thread', face: '+Z', diameter: 4, pitch: 0.7, length: 4, names: {} },
    ];
    const builder = patientBuilder();
    const built = await builder.build(steps, undefined, undefined, threadsToCut(steps));
    if (!built.ok) throw new Error('not built');
    const { shape, seen } = (await builder.read(built.plain ?? built.step, viewsToDraw))!;
    // A part from before threads were cut has no word of where: the same is found on the shape.
    for (const found of [built.facts.threads, undefined]) {
      const plan = drawingOf(shape, { seen, threads: threadsOf(steps, shape, found) });
      expect(plan.sizes.map(textOf)).toContain('Ø4.00, M4 X 0.7 THREAD X 4.00 LONG');
      // How high the post is has no size: its end is out of sight from every side.
      expect(plan.gaps).toEqual([{ what: 'walls', count: 1 }]);
    }
  });
});

describe('a thread whose faces another program wrote', () => {
  const HC35 = { diameter: 3.53, pitch: 1.27, form: { core: 2.64, crest: 0.1, front: 30, back: 30, frontRound: 0, backRound: 0 } }; // prettier-ignore
  type Shaft = Parameters<typeof plainShaft>;
  const shafts: [string, string, ThreadNumbers & { from: number; to: number }, Shaft][] = [
    ['a bone screw', 'Ø3.53 × 1.27 PITCH, CORE Ø2.64', { ...HC35, from: -1.5, to: 12.4 }, [20, 3.53, 6]], // prettier-ignore
    ['the far end of a stud', 'M8 × 1.25', { diameter: 8, pitch: 1.25, from: 25, to: 42 }, [40, 8]],
    ['the far end of a long rod', 'M6 × 1', { diameter: 6, pitch: 1, from: 238.2, to: 252 }, [250, 6]], // prettier-ignore
  ];
  it.each(shafts)('is the same one, though they waver: %s', (_name, called, thread, shaft) => {
    for (const kind of ['arcs', 'cubic'] as const) {
      const { shape, threads } = withoutThreads(shapeOf(threadedLike(kind, plainShaft(...shaft), thread))); // prettier-ignore
      expect(threads.map((t) => t.name), kind).toEqual([called]); // prettier-ignore
      expect(shape.others, kind).toEqual([]);
    }
  });

  it('has as many starts as it has, though it is less than a turn long', () => {
    const { threads } = withoutThreads(shapeOf(shortThread()));
    expect(threads.map((t) => t.name)).toEqual(['M6 × 0.75, 2 STARTS']);
  });

  it('makes the part no longer than it is, where its end cuts such faces off', () => {
    const { make, before, numbers, steps } = COAL_THREADED['a screw with a bore and a flat tip']!;
    const [cut, plain] = [make(numbers), before(numbers)].map(shapeOf) as [PartShape, PartShape];
    for (const end of ['min', 'max'] as const)
      for (const [k, v] of plain[end].entries()) expect(cut[end][k]).toBeCloseTo(v, 4);
    const threads = threadsOf(steps(numbers), plain);
    const texts = (shape: PartShape) => drawingOf(shape, { threads }).sizes.map(textOf).sort();
    expect(texts(cut)).toEqual(texts(plain));
    expect(texts(cut)).toEqual(expect.arrayContaining(['36.00', 'Ø2.40', 'Ø4.80']));
  });
});

describe('what a drawing has no size for', () => {
  const gapsOf = (name: string) => {
    const part = NOT_ALL_SIZED[name]!();
    const shape = shapeOf(part);
    const plan = drawingOf(shape, { seen: viewsOf(part, shape) });
    expect(plan.proven).toBe(false);
    return { gaps: plan.gaps, texts: plan.sizes.map(textOf) };
  };

  it('is how far a thread goes whose end is out of sight', () => {
    const { gaps, texts } = gapsOf('a shaft whose thread ends out of sight');
    expect(gaps).toEqual([{ what: 'threadEnd', name: 'M8 X 1.25 THREAD' }]);
    // The rest of the shaft is plain, so it gets its width too.
    expect(texts.sort()).toEqual(['24.00', 'M8 X 1.25 THREAD', 'Ø8.00']);
  });

  it('is the form of a thread, though how deep it is can be measured where no edge is', () => {
    const { gaps, texts } = gapsOf('a rod with a thread that is round at its foot');
    const name = 'Ø6.50 X 2.5 PITCH, CORE Ø4.90 THREAD';
    expect(gaps).toContainEqual({ what: 'threadForm', name });
    expect(texts.sort()).toEqual(['20.00', 'Ø6.50', name]);
  });

  it('is a flat side of a threaded shaft, which its thread cut in pieces', () => {
    const { gaps, texts } = gapsOf('a threaded rod with one flat side');
    expect(gaps).toEqual([{ what: 'cuts' }]);
    expect(texts.sort()).toEqual(['16.00', 'M8 X 1.25 THREAD']);
  });

  it.each([
    ['a bush with an oil groove in its bore', ['24.00', 'Ø12.00', 'Ø20.00']],
    ['a drill with two flutes', ['60.00', 'Ø6.00']],
  ])('is what winds as a thread does and is none: %s', (name, said) => {
    const { gaps, texts } = gapsOf(name);
    expect(gaps).toEqual([{ what: 'cuts' }]);
    expect(texts.sort()).toEqual(said);
  });

  it('is what is behind a missing face: the part is no solid', () => {
    const { gaps, texts } = gapsOf('a block with one face missing');
    expect(gaps).toEqual([{ what: 'open' }]);
    expect(texts.sort()).toEqual(['10.00', '20.00', '5.00']);
  });

  it('is a groove cut into an end, and the part is a round one all the same', () => {
    const { gaps, texts } = gapsOf('a cap with a groove in its end');
    expect(gaps).toContainEqual({ what: 'cuts' });
    expect(texts.sort()).toEqual(['10.00', 'Ø12.00', 'Ø36.00']);
  });
});
