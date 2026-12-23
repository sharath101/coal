import { describe, expect, it } from 'vitest';
import {
  bold,
  choice,
  cut,
  cutLines,
  dayName,
  dayWords,
  firstScreen,
  messageProblems,
  ONE_SCREEN,
  readDay,
  safe,
  WA_LIMITS,
  type Option,
} from './message';

const FRIDAY = '2026-11-27';
const options = (n: number, text?: string): Option[] =>
  Array.from({ length: n }, (_, i) => ({ id: `o:${i}`, title: `Option ${i + 1}`, text }));

describe('a choice', () => {
  it('is buttons up to three short options', () => {
    const m = choice('Who should do it?', options(3));
    expect(m.type).toBe('buttons');
    expect(messageProblems(m)).toEqual([]);
  });

  it('is a list from four options, or when they need a line of explanation', () => {
    expect(choice('Which?', options(4)).type).toBe('list');
    expect(choice('Which?', options(2, '3 open, 1 late')).type).toBe('list');
    expect(choice('Which?', [{ id: 'a', title: 'A name that is too long for it' }]).type).toBe(
      'list',
    );
  });

  it('shows two options with the same words as a list, since buttons may not repeat', () => {
    const same = [
      { id: 'a', title: 'Dev' },
      { id: 'b', title: 'Dev' },
    ];
    expect(choice('Which Dev?', same).type).toBe('list');
  });

  it('shows nine and a way to find the rest beyond ten', () => {
    const more = { id: 'more', title: 'Someone else' };
    const m = choice('Who?', options(25), { more });
    if (m.type !== 'list') throw new Error('not a list');
    expect(m.rows).toHaveLength(10);
    expect(m.rows.at(-1)?.title).toBe('Someone else');
    expect(messageProblems(m)).toEqual([]);
  });

  it('keeps every option within the limits, whatever the names', () => {
    const long = Array.from({ length: 10 }, (_, i) => ({
      id: `x:${i}`,
      title: `Venkataraman Subramanian Iyer ${i}`,
      text: 'word '.repeat(40),
    }));
    expect(messageProblems(choice('b'.repeat(5000), long))).toEqual([]);
  });

  it('is a list when the words are too long for buttons', () => {
    const m = choice('line\n'.repeat(400), options(2));
    expect(m.type).toBe('list');
    expect(messageProblems(m)).toEqual([]);
  });
});

describe('the limits', () => {
  it('names what is wrong', () => {
    expect(messageProblems({ type: 'text', body: '' })).toEqual(['the text is empty']);
    expect(
      messageProblems({
        type: 'buttons',
        body: 'x',
        buttons: [
          { id: 'a', title: 'Yes' },
          { id: 'b', title: 'Yes' },
        ],
      }),
    ).toEqual(['two buttons are the same']);
    expect(
      messageProblems({ type: 'link', body: 'x', button: 'Open', path: 'https://x.test' }),
    ).toEqual(['the link is not a page of COAL']);
    expect(messageProblems({ type: 'text', body: 'x'.repeat(WA_LIMITS.text + 1) })).toHaveLength(1);
  });
});

describe('words', () => {
  it('makes typed marks harmless', () => {
    expect(safe('FEA_v2_final *draft* ~old~ `x`')).not.toMatch(/[*_~`]/);
    expect(bold('a*b')).toBe('*a∗b*');
    expect(bold('  ')).toBe('');
  });

  it('cuts at a word', () => {
    expect(cut('Rerun the finite element analysis', 20)).toBe('Rerun the finite…');
    expect(cut('short', 20)).toBe('short');
    expect(cut('x'.repeat(50), 24)).toHaveLength(24);
  });

  it('cuts a text of lines at a line', () => {
    const out = cutLines('one line here\n'.repeat(20), 100);
    expect(out.endsWith('one line here\n…')).toBe(true);
    expect(out.length).toBeLessThanOrEqual(100);
  });

  it('says a day the way people do', () => {
    expect(dayWords(FRIDAY, FRIDAY)).toBe('today');
    expect(dayWords('2026-11-28', FRIDAY)).toBe('tomorrow');
    expect(dayWords('2026-11-26', FRIDAY)).toBe('yesterday');
    expect(dayWords('2026-12-01', FRIDAY)).toBe('Tue 1 Dec');
    expect(dayName('2027-01-04', FRIDAY)).toBe('Mon 4 Jan 2027');
  });
});

describe('the first screen', () => {
  it('sends a short answer whole', () => {
    expect(firstScreen('Hello.')).toEqual({ shown: 'Hello.', rest: '' });
  });

  it('breaks a long one between paragraphs and loses nothing', () => {
    const text = Array.from({ length: 12 }, (_, i) => `Paragraph ${i} ${'word '.repeat(30)}`).join(
      '\n\n',
    );
    const { shown, rest } = firstScreen(text);
    expect(shown.length).toBeLessThanOrEqual(ONE_SCREEN);
    expect(`${shown}\n\n${rest}`.replace(/\s+/g, ' ')).toBe(text.trim().replace(/\s+/g, ' '));
  });
});

describe('a typed day', () => {
  it.each([
    ['today', FRIDAY],
    ['Tomorrow', '2026-11-28'],
    ['by Tuesday', '2026-12-01'],
    ['Friday', '2026-12-04'],
    ['next tuesday', '2026-12-01'],
    ['4 Dec', '2026-12-04'],
    ['Dec 4th', '2026-12-04'],
    ['the 4th of December', '2026-12-04'],
    ['4/12', '2026-12-04'],
    ['4/12/27', '2027-12-04'],
    ['5 jan', '2027-01-05'],
    ['in 3 days', '2026-11-30'],
    ['in 2 weeks', '2026-12-11'],
    ['2026-12-01', '2026-12-01'],
    ['Tue 1 Dec', '2026-12-01'],
  ])('%s', (text, date) => {
    expect(readDay(text, FRIDAY)).toBe(date);
  });

  it('takes "next Friday" said on a Monday as next week', () => {
    expect(readDay('next friday', '2026-11-23')).toBe('2026-12-04');
    expect(readDay('friday', '2026-11-23')).toBe('2026-11-27');
  });

  it.each(['soon', '31 Feb', 'Wed 1 Dec', '12', 'rerun it by then', '45/2'])(
    'is not sure about "%s"',
    (text) => {
      expect(readDay(text, FRIDAY)).toBeNull();
    },
  );
});
