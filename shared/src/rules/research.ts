/**
 * The rules of research (docs/research.md): what may leave COAL in a search, how the papers found
 * are ranked, which of them the report shows, how sure it may say it is, and whether a number or a
 * quoted sentence is really in a paper. They are pure, so none of it is left to a model's good
 * behaviour, and the tests run the same code as the server.
 */

export const RESEARCH_LIMITS = {
  /** Characters of the person's question. */
  question: 500,
  /** Papers judged against the question in one research. */
  judged: 500,
  /** Papers the report shows: the best ones, and more only when good papers disagree. */
  best: 5,
  most: 8,
  /** Reviews among them, while there are studies of their own to show: reviews repeat each other. */
  reviews: 2,
  /** Papers whose own references and citing papers are looked at. */
  seeds: 5,
} as const;

// What may leave COAL

/** Project codes such as SPN-26-001, whatever the product line. */
export const PROJECT_CODE = /\b[A-Z]{2,4}-\d{2}-\d{3}\b/i;

/** Names that point at the company itself. */
export const COMPANY_NAMES = ['jayon', 'coal'];

const normalise = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** The words of a text, as the checks count them. */
export const researchWords = (text: string): string[] =>
  normalise(text)
    .split(' ')
    .filter((w) => w.length > 0);

/** Whether the text holds the phrase as whole words, ignoring case and punctuation. */
export const containsPhrase = (text: string, phrase: string) =>
  ` ${normalise(text)} `.includes(` ${normalise(phrase)} `);

/**
 * What is wrong with a search before it is sent, in words a person can act on. Empty when it may
 * leave. `names` holds what must never leave COAL: every project's code and name, and every
 * person's name, matched as whole words.
 */
export function searchProblems(search: string, names: string[]): string[] {
  const problems: string[] = [];
  if (researchWords(search).length === 0) problems.push('It has no words to search for.');
  if (/https?:|www\.|\S@\S/i.test(search)) problems.push('It holds a web or email address.');
  if (PROJECT_CODE.test(search)) {
    problems.push('It holds a project code. Project codes never leave COAL.');
  }
  if (COMPANY_NAMES.some((name) => containsPhrase(search, name))) {
    problems.push('It names the company.');
  }
  const named = names.find((n) => researchWords(n).length > 0 && containsPhrase(search, n));
  if (named) {
    problems.push(`It holds “${named}”, the name of a project or a person in COAL.`);
  }
  return problems;
}

// The papers

/** What kind of study a paper is, as its abstract says. */
export const STUDY_KINDS = [
  'pooled_review',
  'randomised',
  'comparative',
  'single_group',
  'case_report',
  'bench',
  'cadaver',
  'simulation',
  'animal',
  'lab',
  'overview',
  'other',
] as const;
export type StudyKind = (typeof STUDY_KINDS)[number];

/**
 * What would settle a question: results in patients, tests on a bench, or how a material behaves
 * with bone and tissue. It decides which kinds of study count as strong.
 */
export const RESEARCH_GROUNDS = ['patients', 'bench', 'biology'] as const;
export type ResearchGround = (typeof RESEARCH_GROUNDS)[number];

/** How well a paper answers the question asked. Papers on the same topic only are left out. */
export const PAPER_FITS = ['answers', 'partly', 'topic', 'no'] as const;
export type PaperFit = (typeof PAPER_FITS)[number];

/** ⚠ How strong each kind of study is, by what would settle the question, from 0 to 5. */
const STRENGTH: Record<ResearchGround, Record<StudyKind, number>> = {
  patients: {
    pooled_review: 5,
    randomised: 5,
    comparative: 4,
    single_group: 3,
    cadaver: 2,
    bench: 2,
    simulation: 1,
    animal: 1,
    lab: 1,
    case_report: 1,
    overview: 1,
    other: 0,
  },
  bench: {
    bench: 5,
    cadaver: 5,
    pooled_review: 4,
    simulation: 3,
    animal: 2,
    randomised: 2,
    comparative: 2,
    single_group: 1,
    lab: 1,
    case_report: 0,
    overview: 1,
    other: 0,
  },
  biology: {
    pooled_review: 5,
    animal: 5,
    randomised: 4,
    comparative: 4,
    lab: 3,
    cadaver: 2,
    bench: 2,
    single_group: 2,
    simulation: 1,
    case_report: 1,
    overview: 1,
    other: 0,
  },
};

export const strengthOf = (study: StudyKind, ground: ResearchGround): number =>
  STRENGTH[ground][study];

/** A study good enough to count when saying how sure the answer is. */
const GOOD = 4;

/** What ranking needs to know about a paper. */
export interface RankedPaper {
  id: string;
  fit: PaperFit;
  study: StudyKind;
  /** It compares the two things asked about in one study (or pools studies that do). */
  direct: boolean;
  /** Which of the question's possible answers it supports, or null when it does not say. */
  side: string | null;
  /** Patients, specimens or samples, when the paper says. */
  size: number | null;
  year: number | null;
  /** How often other papers cite it. */
  citedBy: number;
  retracted: boolean;
  /** No other scientist has reviewed it yet. */
  preprint?: boolean;
  /** Its whole text can be read, not only its summary. */
  open?: boolean;
  /** Which kind of case it is about, of those the answer may differ between. */
  group?: string | null;
}

export interface RankFor {
  ground: ResearchGround;
  /** The question sets two things side by side. */
  compares: boolean;
  /** This year. */
  now: number;
}

/** Size, age, use by others and an open text, as one number: it only orders papers that are otherwise equal. */
const weight = (p: RankedPaper, now: number): number => {
  const size = p.size && p.size > 0 ? Math.min(Math.log10(p.size), 4) / 4 : 0;
  const age = p.year ? Math.max(0, 1 - Math.max(0, now - p.year) / 15) : 0;
  const cited = Math.min(Math.log10(p.citedBy + 1), 3) / 3;
  return size * 2 + age + cited + (p.open ? 0.25 : 0);
};

/**
 * The papers in the order the report uses: how well each answers the question, whether it compares
 * the two things directly, how strong the study is, then its size, age and use. A retracted paper
 * never enters, and neither does one that is only on the same topic.
 */
export function rankPapers<P extends RankedPaper>(papers: readonly P[], q: RankFor): P[] {
  const fit = (p: P) => (p.fit === 'answers' ? 1 : 0);
  const direct = (p: P) => (q.compares && p.direct ? 1 : 0);
  // A preprint counts as one step weaker than the same study in a journal.
  const strength = (p: P) => strengthOf(p.study, q.ground) - (p.preprint ? 1 : 0);
  return papers
    .filter((p) => !p.retracted && (p.fit === 'answers' || p.fit === 'partly'))
    .sort(
      (a, b) =>
        fit(b) - fit(a) ||
        direct(b) - direct(a) ||
        strength(b) - strength(a) ||
        weight(b, q.now) - weight(a, q.now) ||
        a.id.localeCompare(b.id),
    );
}

/**
 * The papers the report shows, in rank order: the best ones and, when papers that answer the
 * question disagree, up to two of the best for each answer, within the most a report may hold.
 */
export function pickPapers<P extends RankedPaper>(
  ranked: readonly P[],
  limits: { best: number; most: number; reviews: number } = RESEARCH_LIMITS,
): P[] {
  const answering = ranked.filter((p) => p.fit === 'answers');
  // Papers that answer only part of it fill up the list when too few answer all of it.
  const from = answering.length >= 3 ? answering : ranked;
  const isReview = (p: P) => p.study === 'pooled_review';
  const firstReviews = from.filter(isReview).slice(0, limits.reviews);
  const best = from.filter((p) => !isReview(p) || firstReviews.includes(p)).slice(0, limits.best);
  // More reviews only when there is nothing else to show.
  for (const p of from) if (best.length < limits.best && !best.includes(p)) best.push(p);
  const chosen = new Set(best);
  const sides = [...new Set(answering.flatMap((p) => (p.side ? [p.side] : [])))];
  if (sides.length > 1) {
    for (const wanted of [1, 2]) {
      for (const side of sides) {
        if (chosen.size >= limits.most) break;
        const shown = [...chosen].filter((p) => p.side === side && p.fit === 'answers').length;
        const others = answering.filter((p) => p.side === side && !chosen.has(p));
        const next = others.find((p) => !isReview(p)) ?? others[0];
        if (shown < wanted && next) chosen.add(next);
      }
    }
  }
  return ranked.filter((p) => chosen.has(p));
}

/** How many studies found each answer. */
export interface ResearchTally {
  /** The studies counted. */
  of: number;
  sides: { side: string; count: number }[];
  /** The same count for each kind of case, when the answer may differ between them. */
  groups: { group: string; of: number; sides: { side: string; count: number }[] }[];
}

/** Fewer studies than this are no count: the report speaks of them one by one. */
const COUNT_OF = 3;

export interface CountFor {
  ground: ResearchGround;
  compares: boolean;
  /** The possible answers. */
  sides: string[];
  /** The kinds of case between which the answer may differ. */
  groups?: string[];
}

/** A study of its own, not a review of others: what the count is made of. */
const isPrimary = (study: StudyKind) =>
  study !== 'pooled_review' && study !== 'overview' && study !== 'case_report' && study !== 'other';

/** Whether a paper is one of the studies counted: one of its own that answers with one of the sides. */
export const isCounted = (p: RankedPaper, q: CountFor): boolean =>
  q.sides.length >= 2 &&
  !p.retracted &&
  p.fit === 'answers' &&
  isPrimary(p.study) &&
  (!q.compares || p.direct) &&
  p.side !== null &&
  q.sides.includes(p.side);

/**
 * How many studies found what, over every paper that answers the question, not only the ones
 * shown. Reviews are left out, because they count the same studies again. Null when the question
 * has no set of possible answers, or too few studies answer it. When two or more kinds of case have
 * enough studies, each is counted on its own too: a split often has its reason there.
 */
export function tallyOf(papers: readonly RankedPaper[], q: CountFor): ResearchTally | null {
  const counted = papers.filter((p) => isCounted(p, q));
  if (counted.length < COUNT_OF) return null;
  const count = (some: RankedPaper[]) => ({
    of: some.length,
    sides: q.sides.map((side) => ({ side, count: some.filter((p) => p.side === side).length })),
  });
  const groups = (q.groups ?? [])
    .map((group) => ({ group, ...count(counted.filter((p) => p.group === group)) }))
    .filter((g) => g.of >= COUNT_OF);
  return { ...count(counted), groups: groups.length >= 2 ? groups : [] };
}

/** How sure the report may say it is. */
export const CERTAINTIES = ['strong', 'fair', 'mixed', 'weak', 'none'] as const;
export type Certainty = (typeof CERTAINTIES)[number];

/** The answer that there is no difference: a study that finds none does not say the opposite. */
const NO_DIFFERENCE = /\bno\b.*\bdifferen|\bsame\b|\bsimilar\b/i;

/**
 * How sure the answer is ⚠, worked out from the studies so that a model can't talk itself up:
 * - `none`: no paper answers the question.
 * - `weak`: fewer than three good studies answer it.
 * - `mixed`: good studies disagree.
 * - `fair`: at least three in four agree; or two in three do, and the rest only found no difference.
 * - `strong`: nine in ten agree, over five studies or more, with a randomised trial or a pooled
 *   review among them where the question is about patients. A review that says the opposite takes
 *   it down a step.
 */
export function certaintyOf(papers: readonly RankedPaper[], q: CountFor): Certainty {
  const answering = papers.filter((p) => !p.retracted && p.fit === 'answers');
  if (answering.length === 0) return 'none';
  const good = answering.filter(
    (p) => isPrimary(p.study) && strengthOf(p.study, q.ground) >= GOOD && (!q.compares || p.direct),
  );
  if (good.length < 3) return 'weak';
  if (q.sides.length < 2) return 'fair';
  const tally = tallyOf(good, q);
  if (!tally) return 'weak';
  const top = [...tally.sides].sort((a, b) => b.count - a.count)[0]!;
  const share = top.count / tally.of;
  const opposes = (side: string | null) =>
    side !== null &&
    side !== top.side &&
    (NO_DIFFERENCE.test(top.side) || !NO_DIFFERENCE.test(side));
  const opposed = tally.sides.some((s) => s.count > 0 && opposes(s.side));
  if (share < 0.75 && (opposed || share < 2 / 3)) return 'mixed';
  const reviews = answering.filter((p) => p.study === 'pooled_review');
  if (reviews.some((r) => opposes(r.side))) return share >= 0.9 ? 'fair' : 'mixed';
  const settled =
    q.ground !== 'patients' || reviews.length > 0 || good.some((p) => p.study === 'randomised');
  return share >= 0.9 && tally.of >= 5 && settled ? 'strong' : 'fair';
}

// Is it really in the paper?

const NUMBER_WORDS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
  'twenty',
];

/** Numbers written the many ways papers write them, written one way. */
const plainNumbers = (text: string) =>
  text
    .replace(/(\d)[\u00b7\u2219\u22c5](\d)/g, '$1.$2')
    .replace(/(\d)[\u2009\u202f\u00a0](?=\d{3}(?!\d))/g, '$1')
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1');

/** What may be glued to a figure: a unit. Anything else glued to it makes it part of a name (3D, 6Al). */
const GLUED_UNIT = /^(?:mm|cm|µm|m|kN|N|MPa|GPa|Nm|kg|mg|g|x|h)(?![\p{L}\p{N}])/u;

/**
 * The numbers a text states. A digit that is part of a name (L4, L4-5, F2077, Ti-6Al-4V, 3D) is not
 * a figure, nor are the words for one and two, which are mostly no count at all ("the two cages").
 */
export function numbersStated(text: string): string[] {
  const plain = plainNumbers(text);
  const found = new Set<string>();
  for (const match of plain.matchAll(/\d+(?:\.\d+)?/g)) {
    const before = plain.slice(0, match.index);
    const after = plain.slice(match.index + match[0].length);
    if (/[\p{L}_]$|\p{L}[-–]$|\p{L}\d+[-–/]$/u.test(before)) continue;
    if (/^\p{L}/u.test(after) && !GLUED_UNIT.test(after)) continue;
    found.add(match[0]);
  }
  NUMBER_WORDS.forEach((word, n) => {
    if (n >= 3 && new RegExp(`\\b${word}\\b`, 'i').test(text)) found.add(String(n));
  });
  return [...found];
}

/** Every number anywhere in a source, digits and words. */
function numbersHeld(text: string): Set<number> {
  const plain = plainNumbers(text);
  const held = new Set((plain.match(/\d+(?:\.\d+)?/g) ?? []).map(Number));
  // An ordinary space may part the thousands ("1 250 N") or part two numbers: both are held.
  for (const joined of plain.match(/(?<!\d)\d{1,3}(?: \d{3})+(?!\d)/g) ?? []) {
    held.add(Number(joined.replaceAll(' ', '')));
  }
  const lower = text.toLowerCase();
  NUMBER_WORDS.forEach((word, n) => {
    if (new RegExp(`\\b${word}\\b`).test(lower)) held.add(n);
  });
  return held;
}

/**
 * The numbers a statement gives that its sources do not. A number may be rounded (14 for 14.1),
 * never worked out: a percentage nobody printed is not in the paper.
 */
export function numbersMissing(statement: string, sources: string[]): string[] {
  const held = [...numbersHeld(sources.join('\n'))];
  return numbersStated(statement).filter((n) => {
    const decimals = n.split('.')[1]?.length ?? 0;
    const value = Number(n);
    return !held.some((h) => h === value || Number(h.toFixed(decimals)) === value);
  });
}

/**
 * Whether a quoted sentence is in the paper, ignoring case, punctuation and spacing. A quote with
 * a gap ("…") is checked part by part; a part of a word or two proves nothing.
 */
export function quoteFound(quote: string, text: string): boolean {
  const held = ` ${normalise(plainNumbers(text))} `;
  const parts = quote
    .split(/…|\.\.\.|\[[^\]]*\]/)
    .map((part) => normalise(plainNumbers(part)))
    .filter(Boolean);
  return (
    parts.length > 0 &&
    parts.some((part) => part.split(' ').length >= 4) &&
    parts.every((part) => held.includes(` ${part} `) || held.includes(` ${part}`))
  );
}
