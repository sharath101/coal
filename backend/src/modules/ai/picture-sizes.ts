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
/** How many there are of it (`4x Ø3.5`) is not the size. */
const HOW_MANY = /^\s*\d+\s*[x×]\s*(?=\D{0,2}\d)/i;

/** The sizes that the reader found written in the picture. A drawing has them, a photo doesn't. */
export const writtenSizes = (reading: string): WrittenSize[] =>
  [...reading.matchAll(SIZE_LINE)].flatMap(([, number, what]) => {
    const found = /\d+(?:[.,]\d+)?/.exec(number!.replace(HOW_MANY, ''))?.[0];
    return found
      ? [{ value: Number(found.replace(',', '.')), what: what!.trim().replace(/\.$/, '') }]
      : [];
  });

/** Two ways to write one number: 6.8 and 6.80. */
const SAME_SIZE = 0.006;

/** The numbers a size of the part stands for in a drawing: a radius is also half of a width there. */
const standsFor = ({ name, value }: { name: string; value: number | null }): number[] =>
  value === null
    ? []
    : /radius/i.test(name)
      ? [value, value * 2]
      : /diam/i.test(name)
        ? [value, value / 2]
        : [value];

/**
 * The written sizes that a part neither has nor names as part of what it leaves out. No model decides
 * it: the one that made the part had taken two of them for one, and asked which was right
 * (docs/ai-issues.md, R14).
 */
export const unusedSizes = (
  written: readonly WrittenSize[],
  sizes: readonly { name: string; value: number | null }[],
  leftOut: readonly { sizes?: number[] | undefined }[],
): WrittenSize[] => {
  const used = [...sizes.flatMap(standsFor), ...leftOut.flatMap((x) => x.sizes ?? [])];
  return written.filter((w) => !used.some((v) => Math.abs(v - w.value) < SAME_SIZE));
};
