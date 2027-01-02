import type { worthOf } from './ties';

/**
 * Formulas over the designer's sizes, added up and taken apart like numbers. So what a thread goes by can
 * be worked out as it is for a number, and stays short: SolidWorks takes no long equation.
 */

/** Formulas, each so many times. A plain number is that many times 1. */
export type Sum = readonly (readonly [text: string, times: number])[];
/** What a formula comes to. */
export type Now = (of: Sum) => number;
export const nowBy = (worth: ReturnType<typeof worthOf>): Now => (of) => worth(written(of))?.[0] ?? NaN; // prettier-ignore

/** What is added and taken away again is gone: so a formula stays as short as it can be. */
export function sum(...parts: Sum[]): Sum {
  const all = new Map<string, number>();
  for (const [text, times] of parts.flat()) all.set(text, (all.get(text) ?? 0) + times);
  return [...all].filter(([, times]) => Math.abs(times) >= 1e-6);
}
export const scaled = (of: Sum, by: number): Sum => of.map(([text, times]) => [text, times * by]);
export const less = (a: Sum, b: Sum): Sum => sum(a, scaled(b, -1));
export const plain = (value: number): Sum => sum([['1', Math.round(value * 1e6) / 1e6]]);

/** One part of a sum as a designer writes it: `Length`, `Length/2`, `3`. */
const PART = /^([-+]?)\s*(?:([A-Za-z][\w ]*?)|(\d*\.?\d+))\s*(?:\/\s*(\d*\.?\d+))?\s*$/;
/** A number or a formula of a step as a sum, taken apart where it is one itself. */
export function sumOf(raw: number | string | undefined): Sum {
  const text = String(raw ?? 0).trim().replace(/^=/, ''); // prettier-ignore
  // Brackets round a name alone say nothing, but for those of `sqr`, `tan` and the like.
  const parts = text.replace(/(?<![a-z] *)\(([\w ]+)\)/g, '$1').split(/(?=[-+])/);
  const read = parts.map((part) => PART.exec(part.trim()));
  if (read.some((m) => !m)) return [[text, 1]];
  return sum(
    read.map((m) => {
      const [, sign, name, number = '1', by = '1'] = m!;
      return [name ?? '1', ((sign === '-' ? -1 : 1) * Number(number)) / Number(by)];
    }),
  );
}
export const half = (raw: number | string): Sum => scaled(sumOf(raw), 1 / 2);

/** What stands outside every bracket of a formula. */
function outside(text: string): string {
  let deep = 0;
  return [...text].filter((c) => (c === ')' ? (deep -= 1) : c === '(' ? (deep += 1) - 1 : deep) === 0).join(''); // prettier-ignore
}
/** As a part of a sum or a product, and as what something is divided by. */
const asPart = (text: string) => (/[-+]/.test(outside(text)) ? `(${text})` : text);
const asDivisor = (text: string) => (/[-+*/]/.test(outside(text)) ? `(${text})` : text);
export function written(of: Sum): string {
  if (of.length === 1 && of[0]![0] !== '1' && of[0]![1] === 1) return of[0]![0];
  // What is taken away comes last.
  const parts = [...of].sort((a, b) => Number(a[1] < 0) - Number(b[1] < 0));
  const words = parts.map(([text, times], i) => {
    const many = String(Math.round(Math.abs(times) * 1e9) / 1e9);
    const part = text === '1' ? many : many === '1' ? asPart(text) : `${many}*${asPart(text)}`;
    return `${times < 0 ? '- ' : i > 0 ? '+ ' : ''}${part}`;
  });
  return words.join(' ') || '0';
}

/** The number that it is, where no size is in it. */
const numberOf = (of: Sum): number | null => of.length === 0 ? 0 : of.length === 1 && of[0]![0] === '1' ? of[0]![1] : null; // prettier-ignore
export function product(a: Sum, b: Sum): Sum {
  const [p, q] = [numberOf(a), numberOf(b)];
  if (p !== null) return scaled(b, p);
  if (q !== null) return scaled(a, q);
  const [[own, many], [other, times]] = [a, b].map((of) => (of.length === 1 ? of[0]! : [written(of), 1])) as [[string, number], [string, number]]; // prettier-ignore
  return [[`${asPart(own)}*${asPart(other)}`, many * times]];
}
export function divided(a: Sum, b: Sum): Sum {
  const by = numberOf(b);
  return by ? scaled(a, 1 / by) : [[`${asPart(written(a))}/${asDivisor(written(b))}`, 1]];
}
export function tangent(degrees: Sum): Sum {
  const angle = numberOf(degrees);
  return angle === null ? [[`tan(${written(degrees)})`, 1]] : [['1', Math.tan((angle * Math.PI) / 180)]]; // prettier-ignore
}
export const root = (of: Sum): Sum => [[`sqr(${written(of)})`, 1]];
/** By its tangent, as the equations of a thread had it before a formula could ask for a sine. */
export function sine(degrees: Sum): Sum {
  const angle = numberOf(degrees);
  const slope = tangent(degrees);
  return angle === null ? divided(slope, root(sum(plain(1), product(slope, slope)))) : [['1', Math.sin((angle * Math.PI) / 180)]]; // prettier-ignore
}
/** The smaller of two numbers: under the root stands how far they are apart, whichever is the larger. */
export function smaller(a: Sum, b: Sum): Sum {
  const apart = written(less(a, b));
  return [[`(${written(sum(a, b))} - sqr((${apart})*(${apart})))`, 1 / 2]];
}
/**
 * How much this is above 0, and 0 where it is below: rounded off where it turns, the less the sharper. The smaller of two
 * numbers has each of them three times, and this has it once: for what would be too long for one equation.
 */
export const above = (of: Sum, sharp: number): Sum => [[`log(1 + exp(${sharp}*${asPart(written(of))}))`, 1 / sharp]]; // prettier-ignore
