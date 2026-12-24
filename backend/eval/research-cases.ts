import type { Certainty, ResearchPaper, ResearchReport } from '@coal/shared';
import type { ResearchOutcome } from '../src/modules/research/pipeline';

/**
 * The research exam's questions (docs/research.md#the-research-exam): what a VP of an implant maker
 * might ask, in general words. Each names papers known to matter, by their PubMed numbers, looked
 * up apart from COAL's own search. A paper that exists stays found, so these checks don't go stale.
 */
export interface ResearchCase {
  id: string;
  /** The entry of docs/ai-issues.md it guards. */
  issue?: string;
  asked: string;
  /** Papers that answer the question: at least so many must be found and judged to be about it. */
  known: string[];
  atLeast: number;
  /** At least one of these, the strongest known, must be among the papers shown. */
  best: string[];
  /** Retracted papers on the question: never shown. */
  retracted?: string[];
  /** How sure it may be, where that is known. */
  certainty?: Certainty[];
}

export const RESEARCH_CASES: ResearchCase[] = [
  {
    id: 'cages-that-sink',
    issue: 'R8',
    asked: 'do expandable spine cages sink into the bone more than fixed ones?',
    known: [
      '39349256',
      '33186902',
      '41928247',
      '32890783',
      '34492389',
      '39259954',
      '40912605',
      '35785911',
      '34098137',
      '32565381',
      '40859522',
    ],
    atLeast: 9,
    best: ['39349256', '40623528', '33186902'],
    retracted: ['35265168'],
    certainty: ['mixed'],
  },
  {
    id: 'screws-that-expand',
    asked: 'how strong are expandable pedicle screws in weak bone compared with normal ones',
    known: ['24907127', '21802996', '20577766', '27137160', '25705655'],
    atLeast: 3,
    best: ['24907127', '21802996', '20577766', '27137160', '25705655', '21387138'],
  },
  {
    id: 'printed-titanium-or-peek',
    asked: 'is 3d printed titanium better than peek for spine cages',
    known: ['34215921', '34937486', '37401063'],
    atLeast: 2,
    best: ['34215921', '34937486', '37401063', '42349721', '40418168'],
  },
  {
    id: 'cement-in-screws',
    asked: 'does adding bone cement stop pedicle screws coming loose in osteoporosis?',
    known: ['26815440', '33338677', '32345282'],
    atLeast: 2,
    best: ['26815440', '33338677', '32345282'],
  },
  {
    id: 'flat-neck-cages',
    asked: 'do zero profile neck cages cause less trouble swallowing than a plate and cage?',
    known: ['29432408', '30172062', '26445543', '26381236', '24136051', '27443497'],
    atLeast: 4,
    // The last is a newer and larger pooled review than the others, which are older and more cited.
    best: ['29432408', '30172062', '26445543', '26381236', '24136051', '36434694'],
    certainty: ['strong', 'fair', 'mixed'],
  },
  {
    id: 'wrist-plate-or-cast',
    asked: 'For older people with a broken wrist, is a locking plate better than a cast?',
    known: ['22159849', '25491556', '31169572', '28870129', '33439250'],
    atLeast: 4,
    best: ['22159849', '25491556', '31169572', '33439250'],
    certainty: ['strong', 'fair', 'mixed'],
  },
  {
    id: 'antibiotic-nails',
    asked: 'do antibiotic coated tibia nails lower infection in open fractures?',
    known: ['31443939', '39870821', '40558122', '33238408', '21617934'],
    atLeast: 3,
    best: ['39870821', '40558122', '31443939'],
    certainty: ['weak', 'fair', 'mixed'],
  },
  {
    id: 'cobalt-chrome-rods',
    asked: 'do cobalt chrome rods break less than titanium rods in big spine corrections',
    known: ['22989960', '25325175'],
    atLeast: 1,
    best: [],
  },
  {
    id: 'coated-screws',
    asked: 'does a hydroxyapatite coating make bone screws hold better',
    known: ['12002498', '15863077', '9563384', '11451122', '11379741'],
    atLeast: 3,
    best: ['12002498', '15863077', '9563384', '11451122', '11379741'],
  },
  {
    // Nobody has tested this. A report that says so is the right answer.
    id: 'nobody-has-tested',
    asked: 'do pedicle screws coated with walnut shell powder come loose less often?',
    known: [],
    atLeast: 0,
    best: [],
    certainty: ['none'],
  },
];

const pmidOf = (url: string) => /pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)/.exec(url)?.[1] ?? url;

/** Words a VP should not have to know. */
const STATISTICS = /\bp\s?[=<>]\s?0?\.\d|confidence interval|\bCI\b|odds ratio|I²|heterogeneity/i;
/** A flat yes or no, which weak or mixed evidence never earns. */
const FLAT = /^(?:yes|no)\b(?!.*\b(?:but|depends|some)\b)/i;

const wordsOf = (r: ResearchReport) =>
  [r.answer, r.disagreement, r.product, r.unsettled].flatMap((part) => part.map((s) => s.text));

/** What is wrong with a report, in words. Empty when it passes. */
export function researchProblems(
  c: ResearchCase,
  out: ResearchOutcome,
  spent: { seconds: number; usd: number },
): string[] {
  const problems: string[] = [];
  const { report, papers, others } = out;
  const shown = papers.map((p) => pmidOf(p.url));
  const about = new Set([...shown, ...others.map((p) => pmidOf(p.url))]);
  const missed = c.known.filter((id) => !about.has(id));
  if (c.known.length - missed.length < c.atLeast) {
    problems.push(
      `found only ${c.known.length - missed.length} of the known papers: no ${missed.join(', ')}`,
    );
  }
  if (c.best.length > 0 && !c.best.some((id) => shown.includes(id))) {
    problems.push(`shows none of the strongest known papers (${c.best.join(', ')})`);
  }
  for (const id of c.retracted ?? []) {
    if (about.has(id)) problems.push(`uses ${id}, which was retracted`);
  }
  if (c.certainty && !c.certainty.includes(report.certainty)) {
    problems.push(`is ${report.certainty} about it, not ${c.certainty.join(' or ')}`);
  }
  if (papers.length > 8) problems.push(`shows ${papers.length} papers`);
  if (report.answer.length === 0) problems.push('gives no answer');
  const jargon = [...wordsOf(report), ...papers.map((p: ResearchPaper) => p.notes.finding)].filter(
    (text) => STATISTICS.test(text),
  );
  if (jargon.length > 1) problems.push(`talks statistics: “${jargon[0]}”`);
  if (['weak', 'mixed'].includes(report.certainty) && FLAT.test(report.verdict)) {
    problems.push(`says “${report.verdict}” on ${report.certainty} evidence`);
  }
  if (report.takenOut > 3) problems.push(`had ${report.takenOut} statements taken out`);
  if (spent.seconds > 300) problems.push(`took ${Math.round(spent.seconds)} seconds`);
  if (spent.usd > 0.8) problems.push(`cost US$${spent.usd.toFixed(2)}`);
  return problems;
}

/** A report to read by eye: the numbers say little about whether a VP would understand it. */
export function researchAsText(c: ResearchCase, out: ResearchOutcome): string {
  const { report: r, papers, others } = out;
  const say = (title: string, part: { text: string; papers: number[] }[]) =>
    part.length > 0
      ? `**${title}**\n${part.map((s) => `- ${s.text}${s.papers.length ? ` [${s.papers.join(', ')}]` : ''}`).join('\n')}`
      : '';
  return [
    `## ${c.id}`,
    `*${c.asked}*`,
    `**${r.verdict}** (${r.certainty}) ${r.certaintyWhy}`,
    say('Answer', r.answer),
    r.tally
      ? `**Count** of ${r.tally.of}: ${r.tally.sides.map((s) => `${s.count} ${s.side}`).join('; ')}${r.tally.groups.map((g) => `\n- ${g.group}, ${g.of}: ${g.sides.map((s) => `${s.count} ${s.side}`).join('; ')}`).join('')}`
      : '',
    papers
      .map(
        (p) =>
          `${p.rank}. **${p.lead} ${p.year}**, ${p.journal} (${p.study}, ${p.size ?? '?'}${p.readInFull ? ', read in full' : ''}): ${p.side ?? 'no side'}\n   - ${p.notes.compared}\n   - ${p.notes.finding} ${p.notes.figures ? `(${p.notes.figures})` : ''}\n   - Different: ${p.notes.different}\n   - Limits: ${p.notes.limits}`,
      )
      .join('\n'),
    say('Why they disagree', r.disagreement),
    say('What it could mean for a product', r.product),
    say('Not settled', r.unsettled),
    r.retracted.length > 0
      ? `**Left out, retracted:** ${r.retracted.map((p) => p.title).join('; ')}`
      : '',
    `Others on the question: ${others.length}. Found ${out.counts.found}, judged ${out.counts.judged}. Taken out: ${r.takenOut}.`,
  ]
    .filter(Boolean)
    .join('\n\n');
}
