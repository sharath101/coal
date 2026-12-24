import { researchWords } from '@coal/shared';
import { type OutsideClient, asArray, asObject, asText, cut, plainOf } from './client';

/**
 * The databases of published papers (docs/research.md#where-it-searches). Europe PMC is the main
 * one: it holds all of PubMed, how often each paper is cited, retractions, and the text of open
 * papers. What they send is never trusted to be the shape their docs promise.
 */
export interface Paper {
  /** COAL's own key for it: `pmid:…`, `doi:…`, or the source's own id. */
  id: string;
  pmid: string | null;
  doi: string | null;
  /** Its number in PubMed Central, where its text may be open to read. */
  openText: string | null;
  title: string;
  lead: string;
  authors: string;
  journal: string;
  year: number | null;
  abstract: string;
  citedBy: number;
  retracted: boolean;
  /** Not reviewed by other scientists yet. */
  preprint: boolean;
  /** Built from its own number, never taken from what the source sent. */
  url: string;
}

const ABSTRACT = 6000;
/** The longest text of one paper that is read: about 20,000 tokens. Few papers reach it. */
export const FULL_TEXT = 80_000;
/** What is published about a paper rather than being one. */
const NOT_A_PAPER =
  /erratum|corrigendum|retraction of publication|^comment$|^letter$|^editorial$|^news$/i;

const PMID = /^\d{1,9}$/;
const DOI = /^10\.\d{4,9}\/\S+$/;

const addressOf = (p: { pmid: string | null; doi: string | null; source: string; ext: string }) =>
  p.pmid
    ? `https://pubmed.ncbi.nlm.nih.gov/${p.pmid}/`
    : p.doi
      ? `https://doi.org/${encodeURI(p.doi)}`
      : `https://europepmc.org/article/${encodeURIComponent(p.source)}/${encodeURIComponent(p.ext)}`;

const yearIn = (value: unknown): number | null => {
  const year = Number(/\b(19|20)\d{2}\b/.exec(asText(value))?.[0]);
  return year || null;
};

const europePmc = (path: string, params: Record<string, string> = {}): URL => {
  const url = new URL(`https://www.ebi.ac.uk/europepmc/webservices/rest/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url;
};

function europePaper(raw: unknown): Paper | null {
  const r = asObject(raw);
  const ext = asText(r.id);
  const source = asText(r.source);
  const title = plainOf(asText(r.title)).replace(/\.$/, '');
  if (!ext || !source || !title) return null;
  const kinds = asArray(asObject(r.pubTypeList).pubType).map(asText);
  if (kinds.some((k) => NOT_A_PAPER.test(k))) return null;
  const pmid = PMID.test(asText(r.pmid)) ? asText(r.pmid) : null;
  const doi = DOI.test(asText(r.doi)) ? asText(r.doi) : null;
  const journal = asObject(asObject(r.journalInfo).journal);
  const authors = asText(r.authorString).replace(/\.$/, '');
  // A study group may stand first in the list: the first person is who people know a paper by.
  const people = asArray(asObject(r.authorList).author).map(asObject);
  const first = people.find((a) => asText(a.lastName)) ?? {};
  const pmcid = asText(r.pmcid);
  return {
    id: pmid ? `pmid:${pmid}` : doi ? `doi:${doi.toLowerCase()}` : `${source}:${ext}`,
    pmid,
    doi,
    openText: /^PMC\d+$/.test(pmcid) ? pmcid : null,
    title: cut(title, 400),
    lead: cut(asText(first.lastName) || authors.split(/[\s,]/)[0] || 'Unknown', 60),
    authors: cut(authors, 400),
    journal: cut(
      asText(journal.isoabbreviation) ||
        asText(journal.title) ||
        (source === 'PPR' ? 'Preprint' : ''),
      120,
    ),
    year: yearIn(r.pubYear),
    abstract: cut(plainOf(asText(r.abstractText)), ABSTRACT),
    citedBy: Math.max(0, Math.round(Number(asText(r.citedByCount)) || 0)),
    retracted: kinds.some((k) => /retracted publication/i.test(k)),
    preprint: source === 'PPR',
    url: addressOf({ pmid, doi, source, ext }),
  };
}

export interface PaperSearch {
  query: string;
  since: number | null;
  limit: number;
  signal: AbortSignal;
}

export interface PapersFound {
  /** How many the source holds, however many were sent back. */
  total: number;
  papers: Paper[];
}

export async function searchEuropePmc(
  client: OutsideClient,
  search: PaperSearch,
): Promise<PapersFound> {
  const query = search.since
    ? `(${search.query}) AND PUB_YEAR:[${search.since} TO 3000]`
    : search.query;
  const answer = asObject(
    await client.json(
      europePmc('search', {
        query,
        format: 'json',
        resultType: 'core',
        pageSize: String(search.limit),
      }),
      search.signal,
    ),
  );
  const list = asArray(asObject(answer.resultList).result);
  return {
    total: Number(asText(answer.hitCount)) || 0,
    papers: list.flatMap((r) => europePaper(r) ?? []),
  };
}

/** Papers by their PubMed numbers, with their abstracts. */
export async function papersByPmid(
  client: OutsideClient,
  pmids: string[],
  signal: AbortSignal,
): Promise<Paper[]> {
  const known = pmids.filter((id) => PMID.test(id));
  const found: Paper[] = [];
  for (let i = 0; i < known.length; i += 50) {
    const some = known.slice(i, i + 50);
    const { papers } = await searchEuropePmc(client, {
      query: `EXT_ID:(${some.join(' OR ')}) AND SRC:MED`,
      since: null,
      limit: some.length,
      signal,
    });
    found.push(...papers);
  }
  return found;
}

export interface Neighbour {
  pmid: string;
  /** Empty when the source gives only the number. */
  title: string;
}

/** The papers one paper cites, or is cited by. */
async function linked(
  client: OutsideClient,
  pmid: string,
  way: 'references' | 'citations',
  signal: AbortSignal,
): Promise<Neighbour[]> {
  const answer = asObject(
    await client.json(europePmc(`MED/${pmid}/${way}`, { format: 'json', pageSize: '200' }), signal),
  );
  const list =
    way === 'references'
      ? asObject(answer.referenceList).reference
      : asObject(answer.citationList).citation;
  return asArray(list).flatMap((raw): Neighbour[] => {
    const r = asObject(raw);
    const id = asText(r.id);
    return asText(r.source) === 'MED' && PMID.test(id)
      ? [{ pmid: id, title: plainOf(asText(r.title)) }]
      : [];
  });
}

/** NCBI, which keeps PubMed and PubMed Central, asks who is calling. */
const ncbi = (client: OutsideClient, path: string, params: Record<string, string>): URL => {
  const url = new URL(`https://eutils.ncbi.nlm.nih.gov/entrez/eutils/${path}`);
  const all = {
    ...params,
    tool: 'coal',
    ...(client.options.contactEmail && { email: client.options.contactEmail }),
    ...(client.options.ncbiApiKey && { api_key: client.options.ncbiApiKey }),
  };
  for (const [k, v] of Object.entries(all)) url.searchParams.set(k, v);
  return url;
};

/** What PubMed counts as the most similar papers, nearest first. */
async function similar(
  client: OutsideClient,
  pmid: string,
  signal: AbortSignal,
): Promise<Neighbour[]> {
  const url = ncbi(client, 'elink.fcgi', {
    dbfrom: 'pubmed',
    db: 'pubmed',
    cmd: 'neighbor_score',
    linkname: 'pubmed_pubmed',
    id: pmid,
    retmode: 'json',
  });
  const answer = asObject(await client.json(url, signal));
  const links = asArray(
    asObject(asArray(asObject(asArray(answer.linksets)[0]).linksetdbs)[0]).links,
  );
  return links
    .map((l) => asText(asObject(l).id) || asText(l))
    .filter((id) => PMID.test(id) && id !== pmid)
    .slice(0, 30)
    .map((id) => ({ pmid: id, title: '' }));
}

/** The papers around one paper: what it cites, what cites it, and what is most like it. */
export async function around(
  client: OutsideClient,
  pmid: string,
  signal: AbortSignal,
): Promise<{ linked: Neighbour[]; similar: Neighbour[] }> {
  const quiet = (p: Promise<Neighbour[]>) =>
    p.catch((error: unknown) => {
      if (signal.aborted) throw error;
      return [];
    });
  const [cites, citedBy, alike] = await Promise.all([
    quiet(linked(client, pmid, 'references', signal)),
    quiet(linked(client, pmid, 'citations', signal)),
    quiet(similar(client, pmid, signal)),
  ]);
  return { linked: [...cites, ...citedBy], similar: alike };
}

/** The words of an open paper's XML: its text and tables, without its list of references. */
export function wordsOfPaper(xml: string): string {
  return cut(
    xml
      .replace(/<ref-list[\s\S]*?<\/ref-list>/g, ' ')
      .replace(/<(journal-meta|contrib-group|permissions|object-id|self-uri)\b[\s\S]*?<\/\1>/g, ' ')
      // The little numbers that point to a reference are no figures of the paper.
      .replace(/<xref[^>]*ref-type="bibr"[^>]*>[\s\S]*?<\/xref>/g, '')
      .replace(/<\/(?:td|th)>/g, ' | ')
      .replace(/<\/(?:p|title|tr|sec|caption|label|abstract|article-title|fn|ack)>/g, '\n')
      .split('\n')
      .map(plainOf)
      .filter(Boolean)
      .join('\n'),
    FULL_TEXT,
  );
}

/**
 * The whole text of an open paper, or null when its publisher does not let it be read by a program.
 * PubMed Central sends it in a second or two; Europe PMC, which holds the same papers and was seen
 * to take half a minute for one, is asked only when PubMed Central does not answer.
 */
export async function readWholePaper(
  client: OutsideClient,
  openText: string,
  signal: AbortSignal,
): Promise<string | null> {
  if (!/^PMC\d+$/.test(openText)) return null;
  const read = async (url: URL) => {
    const xml = await client.text(url, signal, { keep: false });
    const words = /<body\b/.test(xml) ? wordsOfPaper(xml) : '';
    // A few lines are a notice, not a paper.
    return words.length > 4000 ? words : null;
  };
  try {
    return await read(ncbi(client, 'efetch.fcgi', { db: 'pmc', id: openText, retmode: 'xml' }));
  } catch {
    signal.throwIfAborted();
    return read(europePmc(`${openText}/fullTextXML`));
  }
}

/** A second look at whether a paper was retracted, at Crossref, which also holds Retraction Watch. */
export async function isRetracted(
  client: OutsideClient,
  doi: string,
  signal: AbortSignal,
): Promise<boolean> {
  if (!DOI.test(doi)) return false;
  const url = new URL(`https://api.crossref.org/works/${encodeURIComponent(doi)}`);
  if (client.options.contactEmail) url.searchParams.set('mailto', client.options.contactEmail);
  const work = asObject(asObject(await client.json(url, signal)).message);
  return asArray(work['updated-by']).some((u) =>
    /retraction|withdrawal|removal/i.test(asText(asObject(u).type)),
  );
}

/** OpenAlex keeps an abstract as each word with its places. */
function abstractOf(index: unknown): string {
  const words: string[] = [];
  for (const [word, places] of Object.entries(asObject(index))) {
    for (const at of asArray(places)) if (typeof at === 'number' && at < 2000) words[at] = word;
  }
  return words.filter(Boolean).join(' ');
}

/**
 * OpenAlex, for engineering and materials papers PubMed lacks. Searched only with a key: without
 * one, everyone at the same address shares a few searches a day.
 */
export async function searchOpenAlex(
  client: OutsideClient,
  search: PaperSearch,
): Promise<PapersFound> {
  const url = new URL('https://api.openalex.org/works');
  url.searchParams.set('search', search.query);
  url.searchParams.set('per-page', String(search.limit));
  url.searchParams.set(
    'filter',
    ['type:article|review', search.since && `from_publication_date:${search.since}-01-01`]
      .filter(Boolean)
      .join(','),
  );
  url.searchParams.set(
    'select',
    'id,doi,title,publication_year,is_retracted,cited_by_count,ids,primary_location,authorships,abstract_inverted_index',
  );
  if (client.options.openAlexApiKey) url.searchParams.set('api_key', client.options.openAlexApiKey);
  const answer = asObject(await client.json(url, search.signal));
  const papers = asArray(answer.results).flatMap((raw): Paper[] => {
    const r = asObject(raw);
    const doi = asText(r.doi).replace(/^https:\/\/doi\.org\//, '');
    const pmid = /(\d+)\/?$/.exec(asText(asObject(r.ids).pmid))?.[1] ?? null;
    const title = plainOf(asText(r.title));
    if (!title || (!pmid && !DOI.test(doi))) return [];
    const names = asArray(r.authorships).map((a) =>
      asText(asObject(asObject(a).author).display_name),
    );
    const own = { pmid, doi: DOI.test(doi) ? doi : null };
    return [
      {
        ...own,
        id: pmid ? `pmid:${pmid}` : `doi:${doi.toLowerCase()}`,
        openText: null,
        title: cut(title, 400),
        lead: cut(names[0]?.split(/\s+/).at(-1) || 'Unknown', 60),
        authors: cut(names.join(', '), 400),
        journal: cut(asText(asObject(asObject(r.primary_location).source).display_name), 120),
        year: yearIn(r.publication_year),
        abstract: cut(abstractOf(r.abstract_inverted_index), ABSTRACT),
        citedBy: Math.max(0, Math.round(Number(asText(r.cited_by_count)) || 0)),
        retracted: r.is_retracted === true,
        preprint: false,
        url: addressOf({ ...own, source: '', ext: '' }),
      },
    ];
  });
  return { total: Number(asText(asObject(answer.meta).count)) || 0, papers };
}

/** The same paper under two numbers, or as a preprint and in its journal, has the same title. */
const titleKey = (title: string) => researchWords(title).join(' ').slice(0, 120);

/**
 * Papers from several searches as one list, each once. A paper found by more searches, and nearer
 * the top of them, comes first. A preprint gives way to the same paper in its journal.
 */
export function joinPapers(lists: readonly (readonly Paper[])[]): Paper[] {
  const byKey = new Map<string, { paper: Paper; score: number }>();
  const keyOf = new Map<string, string>();
  for (const list of lists) {
    list.forEach((paper, place) => {
      const names = [
        paper.id,
        ...(paper.doi ? [`doi:${paper.doi.toLowerCase()}`] : []),
        `title:${titleKey(paper.title)}`,
      ];
      const key = names.map((n) => keyOf.get(n)).find((k) => k !== undefined) ?? paper.id;
      for (const n of names) keyOf.set(n, key);
      const held = byKey.get(key);
      const score = (held?.score ?? 0) + 1 / (20 + place);
      const better =
        held &&
        !(held.paper.preprint && !paper.preprint) &&
        !(!held.paper.abstract && paper.abstract)
          ? held.paper
          : paper;
      byKey.set(key, {
        paper: {
          ...better,
          openText: better.openText ?? held?.paper.openText ?? paper.openText,
          retracted: paper.retracted || !!held?.paper.retracted,
        },
        score,
      });
    });
  }
  return [...byKey.values()].sort((a, b) => b.score - a.score).map((e) => e.paper);
}
