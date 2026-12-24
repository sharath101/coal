import { RESEARCH_LIMITS, researchWords, searchProblems } from '@coal/shared';
import { AppError } from '../../core/http/errors';
import type { OutsideClient } from './connectors/client';
import {
  around,
  joinPapers,
  papersByPmid,
  searchEuropePmc,
  searchOpenAlex,
  type Neighbour,
  type Paper,
} from './connectors/papers';
import { pool, type Understood } from './stages';

/**
 * Finding the papers (docs/research.md#how-coal-finds-the-best-papers): many searches with every
 * name for the same thing, then the papers around the best ones. COAL writes the searches from the
 * names, and checks each one before it leaves.
 */
export interface WordSearch {
  source: 'europepmc' | 'openalex';
  query: string;
  limit: number;
}

export const SOURCE_NAMES: Record<WordSearch['source'], string> = {
  europepmc: 'Europe PMC',
  openalex: 'OpenAlex',
};

/** A name as the databases take it: plain words, a phrase in quotes. */
const quoted = (name: string) => {
  const words = name
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return words.includes(' ') || words.includes('-') ? `"${words}"` : words;
};
const anyOf = (names: string[]) => `(${names.map(quoted).filter(Boolean).join(' OR ')})`;
const inSummary = (names: string[]) => `TITLE_ABS:${anyOf(names)}`;
const plain = (search: string) =>
  search
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const REVIEWS =
  '(PUB_TYPE:"systematic review" OR PUB_TYPE:"meta-analysis" OR TITLE:"systematic review" OR TITLE:"meta-analysis")';

const TRIALS = '(PUB_TYPE:"Randomized Controlled Trial" OR TITLE_ABS:(randomized OR randomised))';

/** The searches for a question, the sharpest first. */
export function searchesFor(q: Understood, options: { openAlex: boolean }): WordSearch[] {
  const thing = inSummary(q.thing);
  const against = q.against.length > 0 ? inSummary(q.against) : null;
  const result = q.result.length > 0 ? inSummary(q.result) : null;
  const setting = q.setting.length > 0 ? inSummary(q.setting) : null;
  const all = (...parts: (string | null)[]) => [...parts, setting].filter(Boolean).join(' AND ');
  const asks: [string, number][] = [
    ...((against && result ? [[all(thing, against, result), 100]] : []) as [string, number][]),
    ...((result ? [[all(thing, result), 100]] : []) as [string, number][]),
    [all(thing, result ?? against, REVIEWS), 40],
    // The strongest studies on their own, so that they are never crowded out by the many others.
    ...((q.ground === 'patients' ? [[all(thing, against ?? result, TRIALS), 60]] : []) as [
      string,
      number,
    ][]),
    ...((against ? [[all(thing, against), 60]] : []) as [string, number][]),
    ...((!result && !against ? [[all(thing), 100]] : []) as [string, number][]),
    ...q.searches.map((s): [string, number] => [plain(s), 30]),
  ];
  const searches: WordSearch[] = asks.map(([query, limit]) => ({
    source: 'europepmc',
    query,
    limit,
  }));
  if (options.openAlex) {
    const first = [q.thing[0], q.against[0], q.result[0], q.setting[0]].filter(Boolean).join(' ');
    for (const query of [plain(first), ...q.searches.map(plain)].slice(0, 3)) {
      searches.push({ source: 'openalex', query, limit: 50 });
    }
  }
  const seen = new Set<string>();
  return searches.filter((s) => {
    const key = `${s.source} ${s.query}`;
    if (!s.query || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The question without the names that may not leave COAL, and what was wrong with each: a name
 * is taken out of the searches, and the rest of them still go.
 */
export function withoutNames(
  q: Understood,
  names: string[],
): { understood: Understood; refused: string[] } {
  const refused: string[] = [];
  const clean = (all: string[]) =>
    all.filter((text) => {
      const problems = searchProblems(text, names);
      refused.push(...problems);
      return problems.length === 0;
    });
  const understood = {
    ...q,
    thing: clean(q.thing),
    against: clean(q.against),
    result: clean(q.result),
    setting: clean(q.setting),
    searches: clean(q.searches),
  };
  return { understood, refused: [...new Set(refused)] };
}

export interface SentSearch {
  source: string;
  query: string;
  found: number;
}

/**
 * Sends the searches and joins what comes back. Every search is checked once more, whole, as it
 * leaves: words that are harmless apart may be a project's name together. A source that does not
 * answer is passed over; when none answers, the research can't go on.
 */
export async function searchWide(
  client: OutsideClient,
  searches: WordSearch[],
  args: { names: string[]; since: number | null; signal: AbortSignal },
): Promise<{ papers: Paper[]; sent: SentSearch[] }> {
  const allowed = searches.filter((s) => searchProblems(s.query, args.names).length === 0);
  let problem: unknown = null;
  let answered = 0;
  const lists = await pool(allowed, 4, async (s) => {
    const ask = { query: s.query, limit: s.limit, since: args.since, signal: args.signal };
    try {
      const found =
        s.source === 'europepmc'
          ? await searchEuropePmc(client, ask)
          : await searchOpenAlex(client, ask);
      answered += 1;
      return found;
    } catch (error) {
      args.signal.throwIfAborted();
      problem = error;
      return null;
    }
  });
  if (allowed.length > 0 && answered === 0) {
    throw problem instanceof AppError
      ? problem
      : new AppError(502, 'SOURCE_UNAVAILABLE', 'The paper databases did not answer.');
  }
  return {
    papers: joinPapers(lists.map((l) => l?.papers ?? [])),
    sent: allowed.flatMap((s, i) => {
      const found = lists[i];
      return found ? [{ source: SOURCE_NAMES[s.source], query: s.query, found: found.total }] : [];
    }),
  };
}

/** Words that say nothing about which paper is meant. */
const EVERYDAY = new Set(
  'with from that this than versus after before using based study studies analysis results clinical patients patient surgery surgical treatment comparison comparative effect effects outcome outcomes between among during following their review systematic meta trial randomized randomised'.split(
    ' ',
  ),
);

/**
 * The papers around the best ones: what they cite, what cites them, and what PubMed finds most
 * like them. Only numbers of public papers are sent. Those around several of the best come first,
 * and one that is only linked must share the question's words in its title.
 */
export async function lookAround(
  client: OutsideClient,
  seeds: Paper[],
  known: ReadonlySet<string>,
  q: Understood,
  args: { most: number; signal: AbortSignal },
): Promise<{ papers: Paper[]; sent: SentSearch[] }> {
  const from = seeds.filter((p) => p.pmid).slice(0, RESEARCH_LIMITS.seeds);
  const topic = new Set(
    [...q.thing, ...q.result, ...q.against, ...q.setting]
      .flatMap(researchWords)
      .filter((w) => w.length > 3 && !EVERYDAY.has(w)),
  );
  const shares = (title: string) => researchWords(title).filter((w) => topic.has(w)).length;
  const score = new Map<string, number>();
  const add = (n: Neighbour, points: number) => {
    if (known.has(`pmid:${n.pmid}`)) return;
    score.set(n.pmid, (score.get(n.pmid) ?? 0) + points);
  };
  const sent: SentSearch[] = [];
  await pool(from, 3, async (seed) => {
    const near = await around(client, seed.pmid!, args.signal);
    near.similar.forEach((n, place) => add(n, 2 - place / 30));
    for (const n of near.linked) {
      const words = shares(n.title);
      if (words >= 2) add(n, 1 + Math.min(words, 4) / 4);
    }
    sent.push({
      source: 'PubMed and Europe PMC',
      query: `Papers around ${seed.lead} ${seed.year ?? ''}`.trim(),
      found: near.similar.length + near.linked.length,
    });
  });
  const best = [...score]
    .sort((a, b) => b[1] - a[1])
    .slice(0, args.most)
    .map(([pmid]) => pmid);
  const papers = best.length > 0 ? await papersByPmid(client, best, args.signal) : [];
  return { papers: papers.filter((p) => !known.has(p.id)), sent };
}
