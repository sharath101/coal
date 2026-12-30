/**
 * What a drawing tells of a part's numbers (docs/drawings.md#how-coal-knows-that-every-size-is-on-it).
 * Each number of the part has a name: how far a wall is, how wide a shaft, how round an edge. A size
 * on the drawing, or a thing plain to see on it, such as that a rounding runs on into a shaft,
 * says how some of them hang together. When enough is said, none of them can be anything else.
 */

/** How much each number counts in what is said: the length from `a` to `b` is `{ a: -1, b: 1 }`. */
export type Terms = Readonly<Record<string, number>>;

const NOTHING = 1e-7;

export class Told {
  private readonly rows: { lead: string; terms: Map<string, number> }[] = [];

  /** What is left of it that is not said yet. */
  private rest(terms: Terms): Map<string, number> {
    const left = new Map(Object.entries(terms));
    for (const { lead, terms: row } of this.rows) {
      const share = left.get(lead) ?? 0;
      if (Math.abs(share) < NOTHING) continue;
      for (const [name, n] of row) left.set(name, (left.get(name) ?? 0) - share * n);
      left.delete(lead);
    }
    for (const [name, n] of left) if (Math.abs(n) < NOTHING) left.delete(name);
    return left;
  }

  /** Takes in one more thing. False when it follows from what was said already. */
  tell(terms: Terms): boolean {
    const left = this.rest(terms);
    if (left.size === 0) return false;
    const [lead, most] = [...left].reduce((a, b) => (Math.abs(b[1]) > Math.abs(a[1]) ? b : a));
    for (const [name, n] of left) left.set(name, n / most);
    this.rows.push({ lead, terms: left });
    return true;
  }

  /** Whether it would tell something new. */
  isNews(terms: Terms): boolean {
    return this.rest(terms).size > 0;
  }

  knows(name: string): boolean {
    return !this.isNews({ [name]: 1 });
  }
}

/** One thing said, as an equation: how far the numbers are from it, and how much each counts there. */
export interface Equation {
  off(at: ReadonlyMap<string, number>): number;
  terms(at: ReadonlyMap<string, number>): Terms;
}

/** Something said that is a plain sum of numbers. */
export const sum = (terms: Terms, value: number): Equation => ({
  off: (at) => Object.entries(terms).reduce((s, [k, n]) => s + n * at.get(k)!, -value),
  terms: () => terms,
});

/**
 * The numbers that fit everything said, found from a start that is only roughly right: the part as
 * somebody would work it out who has the drawing and nothing else. Null when nothing fits.
 */
export function solved(
  equations: readonly Equation[],
  start: ReadonlyMap<string, number>,
): Map<string, number> | null {
  const names = [...start.keys()];
  const index = new Map(names.map((name, i) => [name, i]));
  const n = names.length;
  const at = new Map(start);
  for (let turn = 0; turn < 60; turn += 1) {
    // Each step goes to where the equations, taken as straight, would all be met.
    const rows = Array.from({ length: n }, () => new Float64Array(n + 1));
    let worst = 0;
    for (const e of equations) {
      const off = e.off(at);
      worst = Math.max(worst, Math.abs(off));
      const terms = Object.entries(e.terms(at)).map(([k, v]) => [index.get(k)!, v] as const);
      for (const [i, a] of terms) {
        for (const [j, b] of terms) rows[i]![j]! += a * b;
        rows[i]![n]! -= a * off;
      }
    }
    if (worst < 1e-10) return at;
    for (let i = 0; i < n; i += 1) rows[i]![i]! += 1e-12;
    for (let i = 0; i < n; i += 1) {
      let pivot = i;
      for (let j = i + 1; j < n; j += 1)
        if (Math.abs(rows[j]![i]!) > Math.abs(rows[pivot]![i]!)) pivot = j;
      [rows[i], rows[pivot]] = [rows[pivot]!, rows[i]!];
      const lead = rows[i]![i]!;
      if (Math.abs(lead) < 1e-14) continue;
      for (let j = i + 1; j < n; j += 1) {
        const share = rows[j]![i]! / lead;
        if (share !== 0) for (let k = i; k <= n; k += 1) rows[j]![k]! -= share * rows[i]![k]!;
      }
    }
    const by = new Float64Array(n);
    for (let i = n - 1; i >= 0; i -= 1) {
      let left = rows[i]![n]!;
      for (let k = i + 1; k < n; k += 1) left -= rows[i]![k]! * by[k]!;
      by[i] = Math.abs(rows[i]![i]!) < 1e-14 ? 0 : left / rows[i]![i]!;
    }
    for (const [i, name] of names.entries()) at.set(name, at.get(name)! + by[i]!);
    if ([...at.values()].some((v) => !Number.isFinite(v))) return null;
  }
  return null;
}

/** How round a number is: a designer types 12.00 or 6.5, and hardly ever 10.76. */
export function plainness(value: number): number {
  const steps = [0.5, 0.1, 0.05, 0.01];
  const i = steps.findIndex((s) => Math.abs(value / s - Math.round(value / s)) < 1e-3 / s);
  return i < 0 ? steps.length : i;
}
