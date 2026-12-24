import { describe, expect, it } from 'vitest';
import {
  certaintyOf,
  numbersMissing,
  numbersStated,
  pickPapers,
  quoteFound,
  rankPapers,
  searchProblems,
  tallyOf,
  type RankedPaper,
} from './research';

/** Made-up papers: only what a test is about is said, the rest is an ordinary study. */
const paper = (id: string, over: Partial<RankedPaper> = {}): RankedPaper => ({
  id,
  fit: 'answers',
  study: 'comparative',
  direct: true,
  side: 'More',
  size: 100,
  year: 2022,
  citedBy: 10,
  retracted: false,
  ...over,
});
const SIDES = ['More', 'No difference', 'Less'];
const patients = { ground: 'patients', compares: true, now: 2026 } as const;
const asked = { ground: 'patients', compares: true, sides: SIDES } as const;
const about = { ...asked, sides: [...SIDES] };
const ids = (papers: RankedPaper[]) => papers.map((p) => p.id);
const times = (n: number, side: string, over: Partial<RankedPaper> = {}) =>
  Array.from({ length: n }, (_, i) => paper(`${side}-${i}`, { side, ...over }));

describe('what may leave COAL', () => {
  const names = ['SPN-26-001', 'Quokka cervical plate', 'Leela Example'];

  it('lets general words through, in any wording', () => {
    for (const search of [
      '"expandable cage" AND (static OR "non-expandable")',
      'cervical plates that loosen',
      'ISO 13485 titanium fatigue',
    ]) {
      expect(searchProblems(search, names), search).toEqual([]);
    }
  });

  it('refuses a project, a person, the company and an address', () => {
    for (const search of [
      'SPN-26-001 fatigue',
      'TRM-25-104 plate',
      'quokka, cervical plate',
      'plates by Leela Example',
      'Jayon cage',
      'https://example.com cage',
      'someone@example.com',
      '  ()  ',
    ]) {
      expect(searchProblems(search, names).length, search).toBeGreaterThan(0);
    }
  });
});

describe('the order of the papers', () => {
  it('puts how well a paper answers before how strong it is, and strength before size', () => {
    const ranked = rankPapers(
      [
        paper('partly-but-strong', { fit: 'partly', study: 'randomised', size: 5000 }),
        paper('one-group', { study: 'single_group', size: 5000 }),
        paper('small', { size: 40 }),
        paper('large', { size: 900 }),
        paper('trial', { study: 'randomised', size: 40 }),
        paper('not-direct', { study: 'pooled_review', direct: false, size: 9000 }),
      ],
      patients,
    );
    expect(ids(ranked)).toEqual([
      'trial',
      'large',
      'small',
      'one-group',
      'not-direct',
      'partly-but-strong',
    ]);
  });

  it('puts a preprint below the same study in a journal, however large', () => {
    const papers = [paper('preprint', { size: 9000, preprint: true }), paper('journal')];
    expect(ids(rankPapers(papers, patients))).toEqual(['journal', 'preprint']);
  });

  it('never lets in a retracted paper, or one only on the same topic', () => {
    const ranked = rankPapers(
      [
        paper('withdrawn', { study: 'randomised', size: 9000, retracted: true }),
        paper('same-topic', { fit: 'topic' }),
        paper('unrelated', { fit: 'no' }),
        paper('good'),
      ],
      patients,
    );
    expect(ids(ranked)).toEqual(['good']);
  });

  it('prefers a bench test when the question is about strength', () => {
    const papers = [
      paper('patients', { study: 'randomised' }),
      paper('bench', { study: 'bench', size: 12 }),
    ];
    expect(ids(rankPapers(papers, { ...patients, ground: 'bench' }))[0]).toBe('bench');
    expect(ids(rankPapers(papers, patients))[0]).toBe('patients');
  });
});

describe('the papers the report shows', () => {
  it('are the best five when good papers agree', () => {
    const ranked = rankPapers(times(12, 'More'), patients);
    expect(ids(pickPapers(ranked))).toEqual(ids(ranked.slice(0, 5)));
  });

  it('are up to eight when they disagree, with the best of each side, in rank order', () => {
    const ranked = rankPapers(
      [
        ...times(7, 'More', { size: 900 }),
        ...times(3, 'No difference', { size: 200 }),
        ...times(1, 'Less', { size: 50 }),
      ],
      patients,
    );
    const shown = pickPapers(ranked);
    expect(shown.length).toBe(8);
    expect(new Set(shown.map((p) => p.side))).toEqual(new Set(SIDES));
    expect(ids(shown)).toEqual(ids(ranked.filter((p) => shown.includes(p))));
  });

  it('hold no more than two reviews while there are studies of their own to show', () => {
    const reviews = times(5, 'More', { study: 'pooled_review' });
    const studies = Array.from({ length: 4 }, (_, i) => paper(`study-${i}`));
    const shown = pickPapers(rankPapers([...reviews, ...studies], patients));
    expect(shown.filter((p) => p.study === 'pooled_review').length).toBe(2);
    expect(shown.length).toBe(5);
    // With nothing else, reviews it is.
    expect(pickPapers(rankPapers(reviews, patients)).length).toBe(5);
  });

  it('fill up with papers that answer part of it when hardly any answer all of it', () => {
    const ranked = rankPapers(
      [paper('whole'), paper('part', { fit: 'partly' }), paper('part-2', { fit: 'partly' })],
      patients,
    );
    expect(pickPapers(ranked).length).toBe(3);
  });
});

describe('how many studies found what', () => {
  it('counts every study on the question, and leaves out reviews and retracted papers', () => {
    const tally = tallyOf(
      [
        ...times(7, 'More'),
        ...times(3, 'No difference'),
        ...times(1, 'Less'),
        paper('review', { study: 'pooled_review', side: 'Less' }),
        paper('withdrawn', { retracted: true, side: 'Less' }),
        paper('not-direct', { direct: false }),
        paper('says-nothing', { side: null }),
      ],
      about,
    );
    expect(tally).toEqual({
      of: 11,
      sides: [
        { side: 'More', count: 7 },
        { side: 'No difference', count: 3 },
        { side: 'Less', count: 1 },
      ],
      groups: [],
    });
  });

  it('is counted for each kind of case too, when two of them have enough studies', () => {
    const papers = [
      ...times(4, 'More', { group: 'From behind' }),
      ...times(3, 'Less', { group: 'From the side' }),
      paper('neck', { group: 'Neck' }),
    ];
    const groups = ['From behind', 'From the side', 'Neck'];
    const tally = tallyOf(papers, { ...about, groups });
    expect(tally?.of).toBe(8);
    expect(tally?.groups.map((g) => [g.group, g.of, g.sides.map((s) => s.count)])).toEqual([
      ['From behind', 4, [4, 0, 0]],
      ['From the side', 3, [0, 0, 3]],
    ]);
    // One kind of case alone explains no split.
    expect(tallyOf(papers.slice(0, 4), { ...about, groups })?.groups).toEqual([]);
  });

  it('is nothing for a question without a set of answers, or with hardly a study', () => {
    expect(tallyOf(times(4, 'More'), { ...about, sides: [] })).toBeNull();
    expect(tallyOf(times(2, 'More'), about)).toBeNull();
  });
});

describe('how sure the answer is', () => {
  const trial = paper('trial', { study: 'randomised' });
  it.each([
    ['none', []],
    ['none', [paper('part', { fit: 'partly' })]],
    ['weak', times(2, 'More')],
    // Many weak studies are still weak.
    ['weak', times(9, 'More', { study: 'single_group' })],
    ['mixed', [...times(7, 'More'), ...times(3, 'No difference'), ...times(1, 'Less')]],
    ['fair', [...times(6, 'More'), ...times(1, 'Less')]],
    // Nine in ten agree, but no trial and no review: not strong.
    ['fair', times(9, 'More')],
    ['strong', [...times(9, 'More'), trial]],
    // The studies agree and a pooled review says the opposite.
    ['fair', [...times(9, 'More'), trial, paper('r', { study: 'pooled_review', side: 'Less' })]],
    // Nobody found the opposite: some only found no difference.
    ['fair', [...times(9, 'More'), ...times(4, 'No difference')]],
    ['mixed', [...times(6, 'More'), ...times(4, 'No difference')]],
    // Most found no difference, and the rest did find one.
    ['mixed', [...times(9, 'No difference'), ...times(4, 'More')]],
  ] as const)('is %s', (certainty, papers) => {
    expect(certaintyOf(papers, about)).toBe(certainty);
  });
});

describe('numbers', () => {
  it('reads the figures of a text, and not the digits of a name', () => {
    expect(
      numbersStated(
        'At L4-5 and L5, a 3D-printed Ti-6Al-4V cage (ASTM F2077) held 1,250 N in 14.1%',
      ),
    ).toEqual(['1250', '14.1']);
    expect(numbersStated('Seven of the two groups, 12mm high, p<0.05')).toEqual([
      '12',
      '0.05',
      '7',
    ]);
  });

  it('finds the ones no source holds', () => {
    const source =
      'Subsidence was seen in 14·1% (59 of 417) against 6.6%. Four cages collapsed; load 1 250 N.';
    expect(numbersMissing('14.1% against 6.6% in 417 patients', [source])).toEqual([]);
    expect(numbersMissing('About 14% against 7%, and 4 collapsed at 1,250 N', [source])).toEqual(
      [],
    );
    // Worked out, or made up: not in the paper.
    expect(numbersMissing('More than twice as often: 7.5 points more, in 420', [source])).toEqual([
      '7.5',
      '420',
    ]);
  });
});

describe('a quoted sentence', () => {
  const text =
    'Results: The expandable group had more subsidence (19.7% vs. 5.4%, p = 0.01).\nNo patient was reoperated.';
  it('is found whatever its case, punctuation and spacing', () => {
    expect(quoteFound('the expandable group had more subsidence (19.7% vs 5.4%', text)).toBe(true);
    expect(quoteFound('The expandable group had more subsidence … p = 0.01', text)).toBe(true);
  });
  it('is refused when the paper does not say it, or it is too short to mean anything', () => {
    expect(quoteFound('the static group had more subsidence', text)).toBe(false);
    expect(quoteFound('more subsidence', text)).toBe(false);
  });
});
