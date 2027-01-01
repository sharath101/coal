import { z } from 'zod';

/** What was measured on a built part, by COAL or by SolidWorks. */
export const BuiltFacts = z.object({
  sizeMm: z.object({ x: z.number(), y: z.number(), z: z.number() }),
  volumeMm3: z.number(),
});
export type BuiltFacts = z.infer<typeof BuiltFacts>;

const Place3 = z.array(z.number()).length(3);

/**
 * Why a thread is only marked, and not cut: the designer wants it so, or COAL doesn't know its form;
 * there are too many turns in the part already, the groove has no room to get in, or it would break
 * through a wall; a neck or a bevel is as wide as its core but for a hair (`close`), which SolidWorks can
 * hang on; COAL's own cut of it was not right (`failed`); or the time was up, or the build ended, before
 * COAL got to it (`late`): nothing is wrong with that one, and the next try may cut it. A part is never
 * refused because of a thread.
 */
export const MARKED_WHY = [
  'asked',
  'no_form',
  'many',
  'no_room',
  'wall',
  'close',
  'failed',
  'late',
] as const;
export type MarkedWhy = (typeof MARKED_WHY)[number];

/**
 * What became of each thread of the part (`threadsToCut`), read off the part itself. There can be more of
 * them than were told: two shafts of one width each get the thread, and where the material is another at
 * each copy of a hole, each is a thread of its own.
 */
const EveryThread = {
  /** What it goes by, in COAL and in SolidWorks. */
  name: z.string(),
  /** Which of the threads that were told it is, by its name, and the step that told it. */
  of: z.string(),
  step: z.string(),
  /** Where a mark in place of it goes: the middle of the round edge it starts at, and how far on from there it ends. */
  mark: z.object({ at: Place3, long: z.number() }).nullable(),
};
export const ThreadFacts = z.discriminatedUnion('cut', [
  z.object({
    ...EveryThread,
    cut: z.literal(true),
    /** What it takes away, so below 0, and the middle of that. */
    volume: z.number(),
    middle: Place3,
    /** Where its groove is. None for copies, which are where the first one is, moved. */
    at: z
      .object({
        /** On the line it winds round, where it is counted from: the end of its shaft, the mouth of its hole. */
        on: Place3,
        /** The way it goes, into the part. */
        way: Place3,
        /** The side of its line that it is drawn on: its winding begins there, in both programs. */
        side: Place3,
        /** From where to where it reaches, that far along. */
        from: z.number(),
        to: z.number(),
        /**
         * How it ends there, at its start and at its end: it runs out into the air (`free`); it stops inside
         * (`shut`); or it is cut off flush at a step, where what follows is thinner than the thread and
         * thicker than its core, as the shank of a bone screw is (`flush`). `necks`: how wide that is there, null at an
         * end of another kind.
         */
        ends: z.array(z.enum(['free', 'shut', 'flush'])).length(2),
        necks: z.array(z.number().nullable()).length(2),
        /** The groove itself: how far along its middle is where its winding begins, and how far on from there it ends. */
        begins: z.number(),
        long: z.number(),
        /** The hole it is in has a floor, and doesn't go through: a tap has to stop before that. */
        blind: z.literal(true).optional(),
        /** So little is left under that floor, at the most, that the hole was surely meant to go through: behind it the part is open again ⚠. */
        skin: z.number().optional(),
        /**
         * Its hole is told from its floor, and a thread goes in from where a hole opens: so `way` is the other way than
         * the hole is told, and the two sides of the groove have changed places (`otherWayRound`).
         */
        fromFloor: z.literal(true).optional(),
      })
      .nullable(),
    /** Somewhere behind its groove less than a quarter of a millimetre is left ⚠: a bore, or the edge of the part. */
    thin: z.literal(true).optional(),
    /** What a designer should know of it though it is cut, with its numbers, in a sentence: that its last turn stays solid before a shank as wide as its core. */
    say: z.string().optional(),
  }),
  z.object({
    ...EveryThread,
    cut: z.literal(false),
    why: z.enum(MARKED_WHY),
    /** What would help, with its numbers, in a sentence that a designer reads: the bevel to make deeper, how far apart two holes have to be. */
    say: z.string().optional(),
  }),
]);
export type ThreadFacts = z.infer<typeof ThreadFacts>;
export type CutThread = Extract<ThreadFacts, { cut: true }>;

/**
 * What COAL measures on its own build. `volumes` is how much each step added or took away, in
 * order: the add-in holds SolidWorks to it step by step, so a cut that went the wrong way is
 * noticed, and put right, at the step where it happened. The threads are cut when all steps are
 * made, and are told apart from them: `volumes` is of the part with its threads marked, and
 * `volumeMm3` of the finished one, which is those and the threads together.
 */
export const DesignFacts = BuiltFacts.extend({
  volumes: z.array(z.number()),
  /**
   * The middle of what each step added or took away. A row or a mirror that goes the wrong way takes
   * as much, but elsewhere. Null for a step that moves no material; left out in older proposals.
   */
  centres: z.array(Place3.nullable()).optional(),
  /**
   * Its STEP file was read back, and is the part. Left out in proposals from before that was looked at: a pointed
   * nose could be missing there.
   */
  isFileSound: z.literal(true).optional(),
  /** Every thread of the part, in the order they are cut. Left out in proposals from before threads were cut. */
  threads: z.array(ThreadFacts).optional(),
  triangles: z.number().int(),
});
export type DesignFacts = z.infer<typeof DesignFacts>;

/** The threads that COAL cut, and no others. */
export const threadsCut = ({ threads = [] }: Pick<DesignFacts, 'threads'>): CutThread[] =>
  threads.filter((t): t is CutThread => t.cut);

/** A part to hold SolidWorks' to: what it measures, and how much of it are threads that were cut. */
export type ExpectedPart = BuiltFacts & { threadsMm3?: number };

/**
 * COAL's part as it is with only these threads cut and the others marked: what SolidWorks' part is held
 * to. There one may stay a mark, and an add-in from before threads were cut marks them all.
 */
export function partWith(
  facts: Pick<DesignFacts, 'sizeMm' | 'volumeMm3' | 'threads'>,
  names: readonly string[],
): ExpectedPart {
  const sum = (all: readonly CutThread[]) => all.reduce((n, t) => n - t.volume, 0);
  const cut = threadsCut(facts);
  const there = cut.filter((t) => names.includes(t.name));
  return {
    sizeMm: facts.sizeMm,
    volumeMm3: facts.volumeMm3 + sum(cut) - sum(there),
    threadsMm3: sum(there),
  };
}

/**
 * Two independent builds of the same steps must give the same part (docs/solidworks.md#the-loop).
 * ⚠ The margins: a hundredth of a millimetre on the outside, a thousandth of the volume.
 */
export const SAME_SIZE_MM = 0.01;
export const SAME_VOLUME = 0.001;
/** How much a thread may be off by itself, of what it takes ⚠: the add-in holds each to the same. */
export const SAME_THREAD = 0.005;

/** What differs between COAL's build and SolidWorks', in words that a designer reads; empty when they agree. */
export function buildDifferences(coal: ExpectedPart, solidworks: BuiltFacts): string[] {
  const out: string[] = [];
  for (const axis of ['x', 'y', 'z'] as const) {
    const [a, b] = [coal.sizeMm[axis], solidworks.sizeMm[axis]];
    if (Math.abs(a - b) > SAME_SIZE_MM) {
      out.push(
        `Along ${axis.toUpperCase()} it is ${round(b)} mm in SolidWorks, and ${round(a)} mm in COAL.`,
      );
    }
  }
  const [a, b] = [coal.volumeMm3, solidworks.volumeMm3];
  if (Math.abs(a - b) > SAME_VOLUME * Math.max(a, b) + SAME_THREAD * (coal.threadsMm3 ?? 0)) {
    out.push(`Its volume is ${round(b)} mm³ in SolidWorks, and ${round(a)} mm³ in COAL.`);
  }
  return out;
}

const round = (n: number) => Math.round(n * 100) / 100;
