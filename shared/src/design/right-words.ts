import { z } from 'zod';

/**
 * The words the assistant tells a step in, held to those there are. A schema drops what it doesn't know: a hole's
 * thread that was told with its “length” went to the bottom, a bevel with an “angle” of 30 was made at 45, and nobody
 * heard of it.
 */
type Words = Record<string, unknown>;
const isWords = (v: unknown): v is Words =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const LEFT = [/^(left_?hand(ed)?|hand(edness)?)$/i, 'left'] as const;
/** Words that the assistant takes for others: how long a thread is has one on a shaft and another in a hole. */
const TAKEN_FOR = {
  shaft: [[/^depth$/, 'length'], LEFT],
  hole: [[/^length$/, 'depth'], LEFT],
} as const;

/** Each word of a thread that is taken for another under that one, where it isn't there itself. */
const putRight = (told: unknown, where: keyof typeof TAKEN_FOR): unknown =>
  !isWords(told)
    ? told
    : Object.fromEntries(
        Object.entries(told).map(([word, value]) => {
          const own = TAKEN_FOR[where].find(([other]) => other.test(word))?.[1];
          if (!own || own in told) return [word, value];
          return [own, /^hand/i.test(word) ? /^l/i.test(String(value)) : value];
        }),
      );

/** A bevel is always at 45 degrees, so that angle is right, and says nothing. */
const IS_45 = /^=? ?45$/;

function putRightIn(step: unknown): unknown {
  if (!isWords(step)) return step;
  if (step.do === 'thread') return putRight(step, 'shaft');
  if (step.do === 'bevel' && IS_45.test(String(step.angle))) {
    const { angle: _, ...own } = step;
    return own;
  }
  // One angle is often told by itself, and not as a list of one.
  const own = isWords(step.tilt) ? { ...step, tilt: [step.tilt] } : step;
  return own.do === 'hole' && own.thread ? { ...own, thread: putRight(own.thread, 'hole') } : own;
}

/** What is told in these words, for whoever told it: by its kind, or by the word it stands under. */
function nameOf(told: Words, path: readonly PropertyKey[]): string {
  const under = path.at(-1);
  if (told.do === 'thread') return 'a thread on a shaft';
  if (under === 'thread') return 'a thread in a hole';
  if (under === 'form') return 'the form of a thread';
  if (path.at(-2) === 'tilt') return '“tilt”';
  const kind = told.do ?? told.shape ?? told.pick ?? under;
  return typeof kind === 'string' ? `“${kind}”` : 'a place of an outline';
}

/** The words of one thing, each with what may stand under it. */
const wordsOf = (schema: z.ZodObject) => schema.shape as Record<string, z.core.$ZodType>;

/** Which of several ways to tell something this is: the one of its kind, or else the one that has all the words it needs. */
function wayOf(schema: z.ZodUnion, told: Words): z.ZodObject | undefined {
  const ways = schema.options.filter((way) => way instanceof z.ZodObject);
  if (schema instanceof z.ZodDiscriminatedUnion) {
    const { discriminator } = schema.def;
    return ways.find((way) => (way.shape[discriminator] as z.ZodLiteral).value === told[discriminator]); // prettier-ignore
  }
  const isNeeded = (own: z.core.$ZodType) => !z.safeParse(own, undefined).success;
  return ways.find((way) => Object.entries(wordsOf(way)).every(([word, own]) => word in told || !isNeeded(own))); // prettier-ignore
}

/** Every word in what was sent that its schema doesn't know, with its place, and the words there are. */
function strangers(
  schema: z.core.$ZodType,
  sent: unknown,
  path: readonly PropertyKey[] = [],
): { path: PropertyKey[]; message: string }[] {
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodDefault) {
    return strangers(schema.unwrap(), sent, path);
  }
  if (schema instanceof z.ZodArray) {
    return Array.isArray(sent) ? sent.flatMap((one, i) => strangers(schema.element, one, [...path, i])) : []; // prettier-ignore
  }
  if (!isWords(sent)) return [];
  if (schema instanceof z.ZodUnion) {
    const way = wayOf(schema, sent);
    return way ? strangers(way, sent, path) : [];
  }
  if (!(schema instanceof z.ZodObject)) return [];
  const own = wordsOf(schema);
  const known = Object.keys(own);
  return Object.entries(sent).flatMap(([word, value]) => {
    if (known.includes(word)) return strangers(own[word]!, value, [...path, word]);
    const message = `“${word}” is no word of ${nameOf(sent, path)}. It is told by “${known.join('”, “')}”`; // prettier-ignore
    return [{ path: [...path], message }];
  });
}

/**
 * Steps as the assistant sends them, each in the words COAL knows, and any other word told by its name.
 * Only for what the assistant sends: a part that is kept is read whatever is in it.
 */
export const inRightWords = <T extends z.ZodType>(steps: T) =>
  z.preprocess((sent, ctx) => {
    const read = Array.isArray(sent) ? sent.map(putRightIn) : sent;
    for (const { path, message } of strangers(steps, read)) ctx.addIssue({ code: 'custom', path, message }); // prettier-ignore
    return read;
  }, steps);
