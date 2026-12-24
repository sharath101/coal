import {
  RESEARCH_LIMITS,
  certaintyOf,
  isCounted,
  pickPapers,
  rankPapers,
  tallyOf,
  type Certainty,
  type OtherPaper,
  type RankedPaper,
  type ResearchPaper,
  type ResearchProgress,
  type ResearchReport,
} from '@coal/shared';
import { AppError } from '../../core/http/errors';
import type { PaperForWriter } from '../ai/prompts/research';
import type { OutsideClient } from './connectors/client';
import { isRetracted, readWholePaper, type Paper } from './connectors/papers';
import { lookAround, searchWide, searchesFor, withoutNames, type SentSearch } from './find';
import {
  judge,
  pool,
  readPaper,
  writeReport,
  type Asker,
  type Judgement,
  type ReadPaper,
  type Understood,
} from './stages';

/**
 * One research, from the understood question to the report (docs/research.md): find, judge, rank,
 * read, write and check. It knows no database and no person: what it is given is all it knows, so
 * nothing of COAL's records can reach a model or a source from here.
 */
export interface ResearchArgs {
  asker: Asker;
  client: OutsideClient;
  understood: Understood;
  /** What must never leave COAL: the names of projects and people. */
  names: string[];
  /** The year it is now. */
  year: number;
  maxSearches: number;
  onProgress?: (progress: ResearchProgress) => Promise<void>;
  /** Told as searches are sent, so that what left COAL is on record even if the rest fails. */
  onSent?: (sent: SentSearch[]) => Promise<void>;
}

export interface ResearchOutcome {
  report: ResearchReport;
  papers: ResearchPaper[];
  others: OtherPaper[];
  counts: { found: number; judged: number };
}

/** A paper with what was judged of it. */
interface Candidate extends RankedPaper {
  paper: Paper;
  says: string;
}

/** Of the papers that may be judged, those kept for the ones found around the best. */
const FOR_AROUND = 100;
/** Papers the strong model looks at again: what the count and the ranking rest on. */
const LOOKED_AT_AGAIN = 60;
/** Papers read in place of ones that turned out not to answer the question. */
const REPLACEMENTS = 3;
const OTHERS_SHOWN = 100;
/** Said when the model's own reason did not hold up. */
const WHY: Record<Certainty, string> = {
  strong: 'Good studies agree.',
  fair: 'Most good studies agree.',
  mixed: 'Good studies disagree.',
  weak: 'Few good studies answer it.',
  none: 'No paper found answers it.',
};

const candidateOf = (paper: Paper, j: Judgement): Candidate => ({
  id: paper.id,
  paper,
  fit: j.fit,
  study: j.study,
  direct: j.direct,
  side: j.side,
  group: j.group,
  size: j.size,
  year: paper.year,
  citedBy: paper.citedBy,
  retracted: paper.retracted,
  preprint: paper.preprint,
  open: paper.openText !== null,
  says: j.says,
});

const forWriter = (n: number, c: Candidate, read: ReadPaper, whole: boolean): PaperForWriter => ({
  n,
  title: c.paper.title,
  lead: c.paper.lead,
  year: c.paper.year,
  journal: c.paper.journal,
  kind: c.study,
  direct: c.direct,
  readInFull: whole,
  side: c.side,
  notes: { size: c.size, ...read.notes },
});

const nothingFound = (retracted: ResearchReport['retracted']): ResearchReport => ({
  verdict: 'No paper answers this',
  answer: [
    {
      text: 'COAL found no published paper on this question. It may be new, or papers may use other words for it: asking it another way can help.',
      papers: [],
    },
  ],
  certainty: 'none',
  certaintyWhy: '',
  tally: null,
  disagreement: [],
  product: [],
  unsettled: [],
  retracted,
  takenOut: 0,
});

export async function research(args: ResearchArgs): Promise<ResearchOutcome> {
  const { asker, client } = args;
  const { signal } = asker;
  const progress: ResearchProgress = {
    stage: 'searching',
    found: null,
    relevant: null,
    reading: null,
  };
  const step = async (now: Partial<ResearchProgress>) => {
    signal.throwIfAborted();
    Object.assign(progress, now);
    await args.onProgress?.({ ...progress });
  };

  // Search wide.
  await step({});
  const { understood: q, refused } = withoutNames(args.understood, args.names);
  if (q.thing.length === 0) {
    throw new AppError(
      400,
      'VALIDATION_FAILED',
      `Nothing was searched, because the words may not leave COAL. ${refused.join(' ')} Ask in general words, such as the kind of implant.`,
    );
  }
  const searches = searchesFor(q, { openAlex: !!client.options.openAlexApiKey }).slice(
    0,
    args.maxSearches,
  );
  const wide = await searchWide(client, searches, { names: args.names, since: q.since, signal });
  await args.onSent?.(wide.sent);
  const byId = new Map(wide.papers.map((p) => [p.id, p]));

  // Judge, then look around the best ones and judge those too.
  await step({ stage: 'judging', found: byId.size });
  const judged = new Map<string, Judgement>();
  const judgeNew = async (papers: Paper[]) => {
    for (const [id, j] of await judge(asker, q, papers)) judged.set(id, j);
  };
  await judgeNew(wide.papers.slice(0, RESEARCH_LIMITS.judged - FOR_AROUND));
  const candidates = () =>
    [...judged].flatMap(([id, j]) => {
      const paper = byId.get(id);
      return paper ? [candidateOf(paper, j)] : [];
    });
  const rankFor = { ground: q.ground, compares: q.compares, now: args.year };
  const seeds = rankPapers(candidates(), rankFor).map((c) => c.paper);
  if (seeds.length > 0) {
    const near = await lookAround(client, seeds, new Set(byId.keys()), q, {
      most: FOR_AROUND,
      signal,
    });
    await args.onSent?.(near.sent);
    const fresh = near.papers.filter((p) => !q.since || (p.year ?? 0) >= q.since);
    for (const p of fresh) byId.set(p.id, p);
    await step({ found: byId.size });
    await judgeNew(fresh);
  }
  // A closer look at the papers the answer is counted from.
  const closest = rankPapers(candidates(), rankFor).slice(0, LOOKED_AT_AGAIN);
  const again = await judge(
    asker,
    q,
    closest.map((c) => c.paper),
    true,
  );
  for (const [id, j] of again) judged.set(id, j);

  const retracted = candidates()
    .filter((c) => c.retracted && c.fit === 'answers')
    .map((c) => ({ title: c.paper.title, year: c.year }));
  let ranked = rankPapers(candidates(), rankFor);
  if (ranked.length === 0) {
    return {
      report: nothingFound(retracted),
      papers: [],
      others: [],
      counts: { found: byId.size, judged: judged.size },
    };
  }

  // Read the ones the report will show, and the next best in place of any that fall away.
  const notes = new Map<string, { read: ReadPaper; text: string; whole: boolean }>();
  const dropped = new Set<string>();
  await step({
    stage: 'reading',
    relevant: ranked.filter((c) => c.fit === 'answers').length || ranked.length,
    reading: pickPapers(ranked).length,
  });
  for (let round = 0; round <= REPLACEMENTS; round++) {
    const wanted = pickPapers(ranked.filter((c) => !dropped.has(c.id)));
    const unread = wanted.filter((c) => !notes.has(c.id));
    if (unread.length === 0) break;
    await pool(unread, RESEARCH_LIMITS.most, async (c) => {
      const quiet = <T>(p: Promise<T>, other: T) =>
        p.catch((error: unknown) => {
          signal.throwIfAborted();
          void error;
          return other;
        });
      const [gone, whole] = await Promise.all([
        c.paper.doi ? quiet(isRetracted(client, c.paper.doi, signal), false) : false,
        c.paper.openText ? quiet(readWholePaper(client, c.paper.openText, signal), null) : null,
      ]);
      if (gone) {
        byId.set(c.id, { ...c.paper, retracted: true });
        dropped.add(c.id);
        retracted.push({ title: c.paper.title, year: c.year });
        return;
      }
      const text = whole ? `${c.paper.abstract}\n${whole}` : c.paper.abstract;
      const read = text
        ? await readPaper(asker, q, { ...c.paper, text, whole: whole !== null }).catch(
            (error: unknown) => {
              signal.throwIfAborted();
              void error;
              return null;
            },
          )
        : null;
      if (!read) {
        dropped.add(c.id);
        return;
      }
      const held = judged.get(c.id)!;
      // Read closely, it may say something else than its summary seemed to.
      judged.set(c.id, {
        ...held,
        fit: read.fit,
        study: read.study,
        direct: read.direct,
        side: read.side,
        size: read.size ?? held.size,
      });
      if (read.fit === 'no') dropped.add(c.id);
      else notes.set(c.id, { read, text: `${c.paper.title}\n${text}`, whole: whole !== null });
    });
    ranked = rankPapers(candidates(), rankFor);
  }

  const shown = pickPapers(ranked.filter((c) => !dropped.has(c.id)))
    .filter((c) => notes.has(c.id))
    .slice(0, RESEARCH_LIMITS.most);
  const about = { ground: q.ground, compares: q.compares, sides: q.sides, groups: q.groups };
  const tally = tallyOf(ranked, about);
  const certainty = certaintyOf(ranked, about);
  if (shown.length === 0) {
    throw new AppError(
      502,
      'AI_UNAVAILABLE',
      'COAL found papers on this question, but could not read any of them just now.',
    );
  }

  // Write, and check every statement.
  await step({ stage: 'writing', reading: shown.length });
  const forReport = shown.map((c, i) => {
    const n = notes.get(c.id)!;
    return forWriter(i + 1, c, n.read, n.whole);
  });
  const reviews = ranked.filter((c) => c.study === 'pooled_review' && c.fit === 'answers');
  const rest = ranked.filter((c) => !shown.includes(c));
  const written = await writeReport(
    asker,
    {
      asked: q,
      papers: forReport,
      texts: new Map(shown.map((c, i) => [i + 1, notes.get(c.id)!.text])),
      tally,
      certainty,
      others: rest
        .filter((c) => c.fit === 'answers')
        .slice(0, 25)
        .map((c) => ({ title: c.paper.title, year: c.year, side: c.side, says: c.says })),
      reviews: {
        of: q.sides.length > 0 ? reviews.length : 0,
        sides: q.sides.map((side) => ({
          side,
          count: reviews.filter((r) => r.side === side).length,
        })),
      },
    },
    () => step({ stage: 'checking' }),
  );
  if (!written) {
    throw new AppError(
      502,
      'AI_UNAVAILABLE',
      'COAL read the papers, but could not write the report.',
    );
  }

  return {
    report: {
      verdict: written.verdict || (certainty === 'none' ? 'No paper answers this' : 'See below'),
      answer:
        written.answer.length > 0
          ? written.answer
          : [
              {
                text: 'COAL could not word an answer that held up against the papers. What each paper found is below.',
                papers: [],
              },
            ],
      certainty,
      certaintyWhy: written.certaintyWhy || WHY[certainty],
      tally,
      disagreement: written.disagreement,
      product: written.product,
      unsettled: written.unsettled,
      retracted: retracted.slice(0, 10),
      takenOut: written.takenOut,
    },
    papers: shown.map((c, i): ResearchPaper => {
      const n = notes.get(c.id)!;
      return {
        rank: i + 1,
        title: c.paper.title,
        lead: c.paper.lead,
        authors: c.paper.authors,
        journal: c.paper.journal,
        year: c.year,
        url: c.paper.url,
        study: c.study,
        size: c.size,
        citedBy: c.citedBy,
        side: c.side,
        readInFull: n.whole,
        notes: { ...n.read.notes, different: written.different.get(i + 1) ?? '' },
        abstract: c.paper.abstract,
      };
    }),
    others: rest.slice(0, OTHERS_SHOWN).map((c) => ({
      title: c.paper.title,
      lead: c.paper.lead,
      journal: c.paper.journal,
      year: c.year,
      url: c.paper.url,
      side: c.side,
      says: c.says,
      counted: isCounted(c, about),
    })),
    counts: { found: byId.size, judged: judged.size },
  };
}
