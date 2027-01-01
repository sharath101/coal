/**
 * The formulas a design's steps may hold (docs/solidworks.md#three-ways-to-work-with-it): named
 * sizes, numbers, + - * / and brackets, such as `=Length/2 - Edge`, and two things by a name:
 * `sqr( )` for a square root, which is what SolidWorks calls it too, and `tan( )` of an angle in
 * degrees. Nothing else is understood, so a formula can only ever be a number: it is read here,
 * never run as code.
 */

/** What a size may be called: words and digits, starting with a letter. */
export const SIZE_NAME = /^[A-Za-z][A-Za-z0-9]*(?: [A-Za-z0-9]+)*$/;

export type Formula =
  | {
      ok: true;
      value: number;
      uses: string[];
      /** Lengths written straight into it, such as the 10 of `=Length/2 - 10`: they have no name and no source. */
      bare: number[];
    }
  | {
      ok: false;
      reason: 'unreadable' | 'unknown_size' | 'no_value' | 'not_a_number';
      what: string;
    };

type Token = { kind: 'number'; value: number } | { kind: 'name' | 'sign'; text: string };

const TOKEN = /\s*(?:(\d+(?:\.\d+)?|\.\d+)|([A-Za-z][A-Za-z0-9]*(?: +[A-Za-z0-9]+)*)|([-+*/()]))/y;

function tokensOf(text: string): Token[] | null {
  const out: Token[] = [];
  TOKEN.lastIndex = 0;
  const end = text.trimEnd().length;
  while (TOKEN.lastIndex < end) {
    const m = TOKEN.exec(text);
    if (!m) return null;
    if (m[1] !== undefined) out.push({ kind: 'number', value: Number(m[1]) });
    else if (m[2] !== undefined) out.push({ kind: 'name', text: m[2].replace(/ +/g, ' ') });
    else out.push({ kind: 'sign', text: m[3] as string });
  }
  return out;
}

/** The formula with some of its sizes put another way, such as `(-Edge)` for `Edge`. Null when it can't be read. */
export function withSizes(text: string, put: ReadonlyMap<string, string>): string | null {
  const tokens = tokensOf(text.trim().replace(/^=/, ''));
  if (!tokens) return null;
  const words = tokens.map((t) =>
    t.kind === 'number'
      ? String(t.value)
      : t.kind === 'name'
        ? (put.get(t.text) ?? t.text)
        : t.text,
  );
  return `=${words.join(' ')}`;
}

/** What can be asked for by a name, as SolidWorks has it: the angle of a tangent is in degrees. */
const WORKED: Readonly<Record<string, (v: number) => number>> = {
  sqr: Math.sqrt,
  tan: (degrees) => Math.tan((degrees * Math.PI) / 180),
};
/**
 * And what only COAL itself writes, for the root of a thread (`above` in sums.ts). A step that asks for one of them is refused,
 * as for any other name. SolidWorks' `log` is the natural one too.
 */
export const OWN_TOO: typeof WORKED = { ...WORKED, exp: Math.exp, log: Math.log };
/** What this works out of the bracket behind it; undefined for a size, which is never followed by one. */
const workedBy = (tokens: readonly Token[], i: number, all = OWN_TOO) => {
  const [t, next] = [tokens[i], tokens[i + 1]];
  const isAsked = t?.kind === 'name' && next?.kind === 'sign' && next.text === '(';
  return isAsked && Object.hasOwn(all, t.text) ? all[t.text] : undefined;
};

/** The sizes a formula names, each once. */
export function sizesIn(text: string): string[] {
  const tokens = tokensOf(text.trim().replace(/^=/, '')) ?? [];
  const names = tokens.flatMap((t, i) => (t.kind === 'name' && !workedBy(tokens, i) ? [t.text] : [])); // prettier-ignore
  return [...new Set(names)];
}

/** The formula as SolidWorks reads one: each size's name in quotes, as it is among the part's own variables. */
export function asEquation(text: string): string {
  const tokens = tokensOf(text.trim().replace(/^=/, '')) ?? [];
  return tokens
    .map((t, i) =>
      t.kind === 'number'
        ? String(t.value)
        : t.kind === 'name' && !workedBy(tokens, i)
          ? `"${t.text}"`
          : t.text,
    )
    .join(' ');
}

class Unreadable extends Error {}
class Missing extends Error {
  constructor(
    readonly reason: 'unknown_size' | 'no_value',
    readonly size: string,
  ) {
    super(size);
  }
}

/**
 * Works a formula out. `sizes` holds every named size; one with no value yet is `null`. `counts`
 * names the ones that count something, such as how many holes. `share`: the lengths nobody named are
 * taken as this much of themselves, to see whether anything hangs on them. `named`: what it may ask
 * for by a name.
 */
export function workOut(
  text: string,
  sizes: ReadonlyMap<string, number | null>,
  counts: ReadonlySet<string> = new Set(),
  share = 1,
  named = WORKED,
): Formula {
  const body = text.trim().replace(/^=/, '');
  const tokens = tokensOf(body);
  if (!tokens || tokens.length === 0) return { ok: false, reason: 'unreadable', what: text };
  const uses = new Set<string>();
  const bare: number[] = [];
  let i = 0;
  const sign = (...texts: string[]): string | null => {
    const t = tokens[i];
    if (t?.kind !== 'sign' || !texts.includes(t.text)) return null;
    i += 1;
    return t.text;
  };
  /** The sizes named between two places, `sqr` and `tan` not being any. */
  const namesIn = (from: number, to: number): string[] =>
    tokens.slice(from, to).flatMap((t, k) => (t.kind === 'name' && !workedBy(tokens, from + k, named) ? [t.text] : [])); // prettier-ignore
  /** Where the bracket that was just opened is closed again. */
  const closing = (): number => {
    let deep = 1;
    for (let k = i; k < tokens.length; k += 1) {
      const t = tokens[k]!;
      if (t.kind === 'sign') deep += t.text === '(' ? 1 : t.text === ')' ? -1 : 0;
      if (deep === 0) return k;
    }
    return tokens.length;
  };
  /**
   * Inside a bracket that names no size. It is one plain number, as in `Width/2*sqr(3)/2`: whether it
   * scales a size or is a length nobody named is told by what stands around it.
   */
  let plain = 0;
  const one = (): number => {
    if (sign('-')) return -one();
    if (sign('+')) return one();
    if (sign('(')) {
      const isPlain = namesIn(i, closing()).length === 0;
      if (isPlain) plain += 1;
      const v = sum();
      if (isPlain) plain -= 1;
      if (!sign(')')) throw new Unreadable();
      return v;
    }
    const worked = workedBy(tokens, i, named);
    if (worked) {
      i += 1;
      return worked(one());
    }
    const t = tokens[i];
    if (!t || t.kind === 'sign') throw new Unreadable();
    i += 1;
    if (t.kind === 'number') return t.value;
    const value = sizes.get(t.text);
    if (value === undefined) throw new Missing('unknown_size', t.text);
    uses.add(t.text);
    if (value === null) throw new Missing('no_value', t.text);
    return value;
  };
  /** One product: its value, and whether it is a plain number, or only counts. */
  const product = (): { v: number; plain: boolean; count: boolean } => {
    const first = i;
    let v = one();
    for (let s = sign('*', '/'); s; s = sign('*', '/')) v = s === '*' ? v * one() : v / one();
    const names = namesIn(first, i);
    return {
      v,
      plain: names.length === 0,
      count: names.length > 0 && names.every((n) => counts.has(n)),
    };
  };
  function sum(): number {
    const parts = [{ ...product(), way: 1 }];
    for (let s = sign('+', '-'); s; s = sign('+', '-')) {
      parts.push({ ...product(), way: s === '+' ? 1 : -1 });
    }
    // A number may scale a size (`Length/2`), and a whole number may be added to a count (four
    // holes have `Holes - 1` gaps). One that stands alone otherwise is a length nobody named.
    const counting = parts.some((p) => p.count);
    let v = 0;
    for (const p of parts) {
      const unnamed = plain === 0 && p.plain && p.v !== 0 && !(counting && Number.isInteger(p.v)); // prettier-ignore
      if (unnamed) bare.push(p.v);
      v += p.way * p.v * (unnamed ? share : 1);
    }
    return v;
  }
  try {
    const value = sum();
    if (i < tokens.length) return { ok: false, reason: 'unreadable', what: text };
    if (!Number.isFinite(value)) return { ok: false, reason: 'not_a_number', what: text };
    // Tidy the last digits a computer adds (0.1 + 0.2), far below what anyone can make.
    return { ok: true, value: Math.round(value * 1e6) / 1e6, uses: [...uses], bare };
  } catch (error) {
    if (error instanceof Missing) return { ok: false, reason: error.reason, what: error.size };
    return { ok: false, reason: 'unreadable', what: text };
  }
}
