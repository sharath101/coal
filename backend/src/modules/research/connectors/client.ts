import { AppError } from '../../../core/http/errors';

/**
 * How research reaches the public sources (docs/research.md#where-it-searches). Only these hosts
 * can be called. Each is sent its requests with a gap between, as the sources ask, and only so many
 * at once; recent answers are kept for a while so the same search isn't sent twice.
 */
const HOSTS: Record<string, { gapMs: number; atOnce: number }> = {
  'www.ebi.ac.uk': { gapMs: 200, atOnce: 3 },
  'eutils.ncbi.nlm.nih.gov': { gapMs: 350, atOnce: 2 },
  'api.openalex.org': { gapMs: 200, atOnce: 2 },
  'api.crossref.org': { gapMs: 200, atOnce: 2 },
  // For phase 2: products and problems.
  'api.fda.gov': { gapMs: 250, atOnce: 1 },
};

const CACHE_MS = 10 * 60 * 1000;
const CACHE_SIZE = 300;
const TIMEOUT_MS = 20_000;

const cache = new Map<string, { at: number; status: number; body: string }>();
/** Each host's lanes: the last request in each, so a new one waits for the lane that frees first. */
const lanes = new Map<string, Promise<unknown>[]>();
const nextLane = new Map<string, number>();
/** When each host may be sent its next request. */
const nextCall = new Map<string, number>();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Forgets the kept answers, between tests. */
export function clearOutsideCache(): void {
  cache.clear();
  nextCall.clear();
}

export class OutsideClient {
  constructor(
    private readonly fetchImpl: typeof fetch,
    /** NCBI's key, when there is one, lets PubMed be asked more often. */
    readonly options: {
      ncbiApiKey?: string;
      openAlexApiKey?: string;
      openFdaApiKey?: string;
      contactEmail?: string;
      /** Off only in tests, whose sources are stand-ins that need no patience. */
      gaps?: boolean;
    } = {},
  ) {}

  /**
   * A GET to an allowed host. A 404 is an empty answer (some sources say "nothing found" that way).
   * `keep: false` for a long answer read once, such as a whole paper.
   */
  async get(
    url: URL,
    signal: AbortSignal,
    { keep = true }: { keep?: boolean } = {},
  ): Promise<{ status: number; body: string }> {
    const host = HOSTS[url.hostname];
    if (url.protocol !== 'https:' || !host) {
      throw new Error(`Research may not call ${url.hostname}.`);
    }
    const key = url.toString();
    const kept = cache.get(key);
    if (kept && Date.now() - kept.at < CACHE_MS) return kept;

    const own = lanes.get(url.hostname) ?? Array.from({ length: host.atOnce }, async () => {});
    lanes.set(url.hostname, own);
    const lane = (nextLane.get(url.hostname) ?? 0) % host.atOnce;
    nextLane.set(url.hostname, lane + 1);
    const turn = own[lane]!.then(async () => {
      const at = Math.max(Date.now(), nextCall.get(url.hostname) ?? 0);
      nextCall.set(url.hostname, at + (this.options.gaps === false ? 0 : host.gapMs));
      if (at > Date.now()) await sleep(at - Date.now());
      signal.throwIfAborted();
      const timeout = AbortSignal.timeout(TIMEOUT_MS);
      const response = await this.fetchImpl(key, {
        headers: {
          accept: 'application/json, text/xml;q=0.9, */*;q=0.5',
          'user-agent': `COAL research${this.options.contactEmail ? ` (mailto:${this.options.contactEmail})` : ''}`,
        },
        signal: AbortSignal.any([signal, timeout]),
      });
      return { status: response.status, body: await response.text() };
    });
    own[lane] = turn.catch(() => undefined);
    const answer = await turn;
    if (answer.status >= 500 || answer.status === 429) {
      throw new AppError(
        502,
        'SOURCE_UNAVAILABLE',
        `${url.hostname} did not answer (${answer.status}). Try again later.`,
      );
    }
    if (answer.status >= 400 && answer.status !== 404) {
      throw new AppError(
        502,
        'SOURCE_UNAVAILABLE',
        `${url.hostname} refused the search (${answer.status}).`,
      );
    }
    if (keep) {
      if (cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value as string);
      cache.set(key, { at: Date.now(), ...answer });
    }
    return answer;
  }

  async json(url: URL, signal: AbortSignal): Promise<unknown> {
    const { status, body } = await this.get(url, signal);
    if (status === 404 || !body) return null;
    try {
      return JSON.parse(body) as unknown;
    } catch {
      throw new AppError(
        502,
        'SOURCE_UNAVAILABLE',
        `${url.hostname} sent an answer COAL can't read.`,
      );
    }
  }

  async text(url: URL, signal: AbortSignal, options: { keep?: boolean } = {}): Promise<string> {
    const { status, body } = await this.get(url, signal, options);
    return status === 404 ? '' : body;
  }
}

// Reading what the sources send: never trusted to be the shape the docs promise.

export const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

export const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

export const asText = (value: unknown): string =>
  typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';

/** Plain words from a fragment of HTML or XML. */
export function plainOf(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

export const cut = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
