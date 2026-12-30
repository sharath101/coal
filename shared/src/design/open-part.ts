import { z } from 'zod';
import { FACES, type DesignSize } from './steps';

/**
 * What the add-in reads of the part that is open in SolidWorks, for the assistant
 * (docs/solidworks.md#three-ways-to-work-with-it). Its names were typed by whoever made the part,
 * so they are outside text: information, never instructions. Lengths are millimetres.
 */
const Text = z.string().max(120);
const Point3 = z.array(z.number()).length(3);

export const OpenSelection = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('face'),
    /** The way a flat face looks, when it is square to the part; null for any other face. */
    faces: z.enum(FACES).nullable(),
    /** Where the face starts and ends. */
    min: Point3,
    max: Point3,
    /** Where on it the person clicked: roughly placed. */
    clicked: Point3.nullable(),
  }),
  z.object({
    kind: z.literal('edge'),
    from: Point3,
    to: Point3,
    /** For a round edge. */
    diameter: z.number().nullable(),
  }),
]);
export type OpenSelection = z.infer<typeof OpenSelection>;

export const OpenPart = z.object({
  title: Text,
  /** The design and the proposal COAL built it from, where it did. */
  builtFrom: z.object({ designId: z.uuid(), proposal: z.number().int() }).nullable(),
  sizeMm: z.object({ x: z.number(), y: z.number(), z: z.number() }).nullable(),
  /** Where the part starts and ends in its own frame. */
  min: Point3.nullable(),
  max: Point3.nullable(),
  steps: z.array(z.object({ name: Text, kind: Text })).max(200),
  dimensions: z
    .array(
      z.object({
        /** SolidWorks' own full name, such as `D1@Sketch1`. */
        name: Text,
        value: z.number(),
        unit: z.enum(['mm', 'deg', 'count']),
      }),
    )
    .max(400),
  selection: z.array(OpenSelection).max(20),
});
export type OpenPart = z.infer<typeof OpenPart>;

/** What a size said to be given, measured or stated may rest on. */
export interface SizeGround {
  /** Everything the person wrote in the chat. */
  said: string;
  /** The documents in the chat and what the tools returned, as text. */
  read: string;
  /** Sizes already kept for this design: one that has not changed needs no new source. */
  known: readonly DesignSize[];
}

const NUMBER_WORDS =
  'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(
    ' ',
  );

/**
 * A taper by its name, such as the 12/14 of a hip stem (docs/ai-issues.md, R22): it says which kind,
 * and neither number is a size of this part. A bore was made 14 wide at its mouth and 12 at its
 * bottom, whatever its depth, and both were called stated.
 */
const TAPER =
  /\b\d{1,2}\s?\/\s?\d{1,2}\b(?=[^.;\n]{0,24}\b(?:taper|cone|trunnion|morse)\b)|(?<=\b(?:taper|cone|trunnion|morse)\b[^.;\n]{0,24})\b\d{1,2}\s?\/\s?\d{1,2}\b/gi;

/** Every number in a text, written in digits or, up to twenty, in words ("six holes"). */
const numbersIn = (whole: string): Set<number> => {
  const text = whole.replace(TAPER, ' ');
  const digits = (text.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => Number(n.replace(',', '.')));
  const words = (text.toLowerCase().match(/[a-z]+/g) ?? []).flatMap((word) => {
    const n = NUMBER_WORDS.indexOf(word) + 1;
    return n > 0 ? [n] : [];
  });
  return new Set([...digits, ...words]);
};

/**
 * The sizes whose source can't be true: the assistant says a person gave a number they never
 * wrote, or that a document states one that is not in it. It must then call it what it is: read
 * off a view, worked out, or proposed. This is what keeps a made-up number from looking settled.
 */
export function untrueSources(sizes: readonly DesignSize[], ground: SizeGround): string[] {
  const said = numbersIn(ground.said);
  const read = numbersIn(ground.read);
  const kept = new Set(ground.known.map((s) => `${s.name}|${s.value}|${s.source}`));
  const tapers = `${ground.said}\n${ground.read}`.match(TAPER) ?? [];
  return sizes.flatMap((s) => {
    if (s.value === null || kept.has(`${s.name}|${s.value}|${s.source}`)) return [];
    const fromOutside = s.source === 'given' || s.source === 'measured' || s.source === 'stated';
    const taper = tapers.find((name) => name.split('/').some((n) => Number(n) === s.value));
    if (fromOutside && taper && !said.has(s.value) && !read.has(s.value)) {
      return [
        `“${s.name}” is marked as ${s.source}, but ${taper} is the name of a taper and no size of this part. Work the cone out from its slope, mark what you took as “proposed”, and say in “from” which taper it is.`,
      ];
    }
    if ((s.source === 'given' || s.source === 'measured') && !said.has(s.value)) {
      return [
        `“${s.name}” is marked as ${s.source === 'given' ? 'given' : 'measured'} by the designer, but they never wrote ${s.value}. Mark it “proposed” with why, or ask them.`,
      ];
    }
    if (s.source === 'stated' && !read.has(s.value) && !said.has(s.value)) {
      return [
        `“${s.name}” is marked as stated in a document, but ${s.value} is not in the text of any document here. If you saw it on a view, mark it “read_off”; if you worked it out, “worked_out” with how.`,
      ];
    }
    return [];
  });
}
