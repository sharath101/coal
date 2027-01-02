import { inchThreadsIn, threadOf, workOut, type DesignStep } from '@coal/shared';

/**
 * The sizes that are written in a designer's picture (docs/designs.md#working-from-a-picture). The
 * reader of the picture gives each one a line with what it measures; whether a part uses them all is
 * worked out here, and never by a model.
 */

/** A size that is written in the designer's picture, and what it measures there. */
export interface WrittenSize {
  value: number;
  what: string;
}

/** One line of the reading: `SIZE Ø14.00 ±0.02: across the head where it is widest`. */
const SIZE_LINE = /^[\s\d.*-]*SIZE\b[\s*:]*([^:\n]*):[\s*]*(\S.*)$/gm;
/**
 * How many there are of it is not the size: `4x Ø3.5`, `4-Ø3.5` or `2-1/4-20`. In `4-40`, an inch thread, neither a
 * sign nor a fraction follows.
 */
const HOW_MANY = /^\s*\d+\s*(?:[x×]\s*(?=\D{0,2}\d)|[-–]\s*(?=[Ø⌀∅ΦMRC#]\s?\d|\d+\/\d))/i;

const ANGLE = '\\d+(?:[.,]\\d+)?\\s*(?:°|º|deg)';
const STANDARD = '\\b(?:ISO|DIN|ASTM|ASME|ANSI)[\\s-]*[A-Z]?\\d[\\d.-]*';
/**
 * What stands beside a size and is none: the angle of a bevel, for `1x45°` is a bevel of 1, and the number of a
 * standard, for `ISO 5835 HA 3.5` is 3.5 wide.
 */
const BESIDE_IT = new RegExp(`\\s*[x×]\\s*${ANGLE}|${ANGLE}\\s*[x×]|${STANDARD}`, 'gi');

/** Numbers that are only part of a name, such as 12/14 for a taper, or an inch thread that isn't known here. */
const IN_A_NAME = /(?<![.,\d])\d+\s?\/\s?\d+(?![.,\d])|#\s?\d|\bUN[CEFJR]/i;

/** The size that is told there. Of an inch thread it is how wide that is: 1 is no size of a 1/4-20 one. */
function sizeIn(told: string): number | undefined {
  const [inch] = inchThreadsIn(told);
  if (inch) return inch[1];
  const found = IN_A_NAME.test(told) ? undefined : /\d+(?:[.,]\d+)?/.exec(told)?.[0];
  return found === undefined ? undefined : Number(found.replace(',', '.'));
}

/** The sizes that the reader found written in the picture. A drawing has them, a photo doesn't. */
export const writtenSizes = (reading: string): WrittenSize[] =>
  [...reading.matchAll(SIZE_LINE)].flatMap(([, number, what]) => {
    const value = sizeIn(number!.replace(BESIDE_IT, '').replace(HOW_MANY, ''));
    return value === undefined ? [] : [{ value, what: what!.trim().replace(/\.$/, '') }];
  });

/** Two ways to write one number: 6.8 and 6.80. */
const SAME_SIZE = 0.006;

/** A size of the part. One without a unit is a length. */
type PartSize = { name: string; value: number | null; unit?: string };

/**
 * The numbers a size of the part stands for in a drawing: a radius is also half of a width there, and
 * how far one side of a thread leans half of the angle between both.
 */
const standsFor = ({ name, value, unit }: PartSize): number[] =>
  value === null
    ? []
    : unit === 'deg' || /radius/i.test(name)
      ? [value, value * 2]
      : /diam/i.test(name)
        ? [value, value / 2]
        : [value];

/** An angle may stand in a step as a plain number: a countersink's, or that of a thread's sides. */
const PLAIN_ANGLE = /"(?:angle|slanted|steep)":(\d+(?:\.\d+)?)/g;

/**
 * What a drawing may say of a thread in one number: how far one turn takes it where it has several starts, in
 * place of its pitch, and the angle between its two sides, such as 38 for 35 and 3.
 */
function saidOfThreads(steps: readonly DesignStep[], sizes: readonly PartSize[]): number[] {
  const values = new Map(sizes.map((s) => [s.name, s.value]));
  const valueOf = (raw: number | string) => {
    const worked = workOut(String(raw), values);
    return worked.ok ? worked.value : NaN;
  };
  return steps.flatMap((s) => {
    const thread = threadOf(s);
    const { form, starts } = thread ?? {};
    return [
      ...(thread && starts !== undefined ? [valueOf(thread.pitch) * valueOf(starts)] : []),
      ...(form ? [valueOf(form.slanted) + valueOf(form.steep)] : []),
    ];
  });
}

/**
 * What a drawing may say of something at an angle. The part tells how far off straight it goes, and a drawing often the angle
 * to the face or to the length: 130 or 50 of a nail's hole that is tilted by 40.
 */
function saidOfTilts(steps: readonly DesignStep[], sizes: readonly PartSize[]): number[] {
  const values = new Map(sizes.map((s) => [s.name, s.value]));
  return steps.flatMap((s) =>
    ('tilt' in s && s.tilt ? s.tilt : []).flatMap(({ by }) => {
      const worked = workOut(String(by), values);
      return worked.ok ? [worked.value, 90 - worked.value, 90 + worked.value] : [];
    }),
  );
}

/**
 * The written sizes that a part neither has nor names as part of what it leaves out. No model decides
 * it: the one that made the part had taken two of them for one, and asked which was right
 * (docs/ai-issues.md, R14).
 */
export const unusedSizes = (
  written: readonly WrittenSize[],
  sizes: readonly PartSize[],
  leftOut: readonly { sizes?: number[] | undefined }[],
  steps: readonly DesignStep[] = [],
): WrittenSize[] => {
  const angles = [...JSON.stringify(steps).matchAll(PLAIN_ANGLE)].map(([, n]) => Number(n));
  const used = [
    ...sizes.flatMap(standsFor),
    ...angles.flatMap((v) => [v, 2 * v]),
    ...saidOfThreads(steps, sizes),
    ...saidOfTilts(steps, sizes),
    ...leftOut.flatMap((x) => x.sizes ?? []),
  ];
  return written.filter((w) => !used.some((v) => Math.abs(v - w.value) < SAME_SIZE));
};
