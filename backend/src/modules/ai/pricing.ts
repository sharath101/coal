import type { TurnUsage } from './provider';

/**
 * What a model call costs, in US dollars per million tokens: Anthropic's list prices on
 * 24 Dec 2026 (AI11). They set each person's daily budget and are never shown as a bill. A model
 * not listed is priced as the dearest of its family, so the budget errs on the safe side.
 *
 * `cacheRead`, `cacheWrite` and `cacheWriteHour` are the share of the input price paid for tokens
 * read from the provider's cache, written to it for minutes, and written to it for an hour
 * (docs/workstation-and-ai.md#what-a-reply-costs).
 */
interface Price {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cacheWriteHour: number;
}

const price = (input: number, output: number, cacheRead = 0.1): Price => ({
  input,
  output,
  cacheRead,
  cacheWrite: 1.25,
  cacheWriteHour: 2,
});

/** The first entry whose pattern matches the model's name is used. */
const PRICES: [RegExp, Price][] = [
  [/haiku-5[-.]5/i, price(0.1, 0.5)],
  [/haiku/i, price(1, 5)],
  [/sonnet-5[-.][56]/i, price(2, 10, 0.05)],
  [/sonnet-5\b/i, price(2, 10)],
  [/sonnet/i, price(3, 15)],
  [/opus-5[-.][56]/i, price(4, 20, 0.05)],
  [/opus/i, price(5, 25)],
];
/** A model of no known family: priced as a Sonnet was before. */
const UNKNOWN = price(3, 15);
/** Claude Haiku 5.5 costs five times as much for a call that reads more than this many tokens. */
const HAIKU_LONG_PROMPT = 100_000;

export function costOf(
  model: string,
  inputTokens: number,
  outputTokens: number,
  cache: Partial<Omit<TurnUsage, 'inputTokens' | 'outputTokens'>> = {},
): number {
  const found = PRICES.find(([pattern]) => pattern.test(model))?.[1] ?? UNKNOWN;
  // A long prompt on Haiku 5.5 is priced per call, which the totals of a reply do not show: when
  // its calls average more than the limit, the whole reply is priced at the higher rate.
  const long =
    /haiku-5[-.]5/i.test(model) && inputTokens / Math.max(1, cache.calls ?? 1) > HAIKU_LONG_PROMPT;
  const p = long ? { ...found, input: found.input * 5, output: found.output * 5 } : found;
  const read = Math.min(cache.cacheReadTokens ?? 0, inputTokens);
  const write = Math.min(cache.cacheWriteTokens ?? 0, inputTokens - read);
  const hour = Math.min(cache.cacheWriteHourTokens ?? 0, write);
  const plain = inputTokens - read - write;
  const cached = read * p.cacheRead + (write - hour) * p.cacheWrite + hour * p.cacheWriteHour;
  return ((plain + cached) * p.input + outputTokens * p.output) / 1_000_000;
}

/** What one web search costs on top of the tokens, in US dollars (AI11): Anthropic's list price. */
export const WEB_SEARCH_USD = 0.01;
