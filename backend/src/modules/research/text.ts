import type { ResearchRun, ResearchTally } from '@coal/shared';

/** A count in words, such as "Of 11 studies: 7 more sinking, 3 no clear difference". */
const countLine = (tally: Pick<ResearchTally, 'of' | 'sides'>, about = '') =>
  `${about ? `${about}: of` : 'Of'} ${tally.of} studies: ${tally.sides.map((s) => `${s.count} ${s.side}`).join(', ')}.`;

/**
 * A report as words: what the assistant may carry from it onto a card, and what COAL compares a
 * card with. Outside material all the same.
 */
export function reportWords(
  run: Pick<ResearchRun, 'question' | 'report' | 'papers' | 'others'>,
): string {
  const { report } = run;
  if (!report) return '';
  return [
    run.question,
    `${report.verdict}. ${report.certaintyWhy}`,
    ...[report.answer, report.disagreement, report.product, report.unsettled].flatMap((part) =>
      part.map((s) => s.text),
    ),
    ...(report.tally
      ? [countLine(report.tally), ...report.tally.groups.map((g) => countLine(g, g.group))]
      : []),
    ...run.papers.map((p) =>
      [
        `${p.authors} (${p.year ?? ''}). ${p.title}. ${p.journal}.`,
        ...Object.values(p.notes).flat(),
        p.abstract,
      ].join(' '),
    ),
    ...run.others.map((p) => `${p.lead} (${p.year ?? ''}). ${p.title}. ${p.says}`),
  ].join('\n');
}
