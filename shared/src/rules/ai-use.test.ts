import { describe, expect, it } from 'vitest';
import {
  aiUseOf,
  companyFigure,
  limitsFor,
  mayAsk,
  periodWindow,
  startOfDay,
  type AiLimitRow,
} from './ai-use';

/** An instant given in Indian time. */
const ist = (stamp: string) => new Date(`${stamp}+05:30`);

describe('the periods', () => {
  it('starts a day at midnight in Indian time', () => {
    expect(periodWindow('day', ist('2026-12-03T23:59:59'))).toEqual({
      from: '2026-12-03',
      until: '2026-12-04',
    });
    expect(periodWindow('day', ist('2026-12-04T00:00:00')).from).toBe('2026-12-04');
    // 20:00 in London on 3 Dec is already 4 Dec in India.
    expect(periodWindow('day', new Date('2026-12-03T20:00:00Z')).from).toBe('2026-12-04');
  });

  it('starts a week on Monday', () => {
    // 3 Dec 2026 is a Thursday; 6 Dec a Sunday; 7 Dec a Monday.
    expect(periodWindow('week', ist('2026-12-03T10:00:00'))).toEqual({
      from: '2026-11-30',
      until: '2026-12-07',
    });
    expect(periodWindow('week', ist('2026-12-06T23:00:00')).from).toBe('2026-11-30');
    expect(periodWindow('week', ist('2026-12-07T00:30:00')).from).toBe('2026-12-07');
  });

  it('starts a month on the first, and December runs into January', () => {
    expect(periodWindow('month', ist('2026-12-31T23:00:00'))).toEqual({
      from: '2026-12-01',
      until: '2027-01-01',
    });
    expect(periodWindow('month', ist('2027-02-14T09:00:00'))).toEqual({
      from: '2027-02-01',
      until: '2027-03-01',
    });
  });

  it('runs a year from April to March', () => {
    expect(periodWindow('year', ist('2027-03-31T23:59:00'))).toEqual({
      from: '2026-04-01',
      until: '2027-04-01',
    });
    expect(periodWindow('year', ist('2027-04-01T00:00:00'))).toEqual({
      from: '2027-04-01',
      until: '2028-04-01',
    });
  });

  it('gives the instant a day starts', () => {
    expect(startOfDay('2026-12-03').toISOString()).toBe('2026-12-02T18:30:00.000Z');
  });
});

describe('a person’s limits', () => {
  const rows: AiLimitRow[] = [
    { roleKey: null, period: 'day', amountUsd: 5 },
    { roleKey: null, period: 'year', amountUsd: 300 },
    { roleKey: 'rd_head', period: 'day', amountUsd: 10 },
    { roleKey: 'board', period: 'day', amountUsd: null },
  ];

  it('gives everyone the limits for everyone', () => {
    expect(limitsFor('design_engineer', rows)).toEqual({ day: 5, year: 300 });
  });

  it('gives each person in a role the role’s own limits instead', () => {
    expect(limitsFor('rd_head', rows)).toEqual({ day: 10 });
  });

  it('lets a role have no limit at all', () => {
    expect(limitsFor('board', rows)).toEqual({});
  });
});

describe('how a person stands', () => {
  const now = ist('2026-12-03T12:00:00');

  it('is never stopped without limits', () => {
    const use = aiUseOf({ limits: {}, spent: { day: 1000 }, extras: {}, now });
    expect(use).toEqual({ periods: [], closest: null, blockedBy: null });
    expect(mayAsk(use)).toBe(false);
  });

  it('is stopped once a limit is used, and says when it starts again', () => {
    const use = aiUseOf({
      limits: { day: 5, week: 20 },
      spent: { day: 5, week: 9 },
      extras: {},
      now,
    });
    expect(use.blockedBy).toMatchObject({ period: 'day', resetsOn: '2026-12-04' });
    expect(use.closest?.period).toBe('day');
    expect(mayAsk(use)).toBe(true);
  });

  it('names the reached period that lasts longest', () => {
    const use = aiUseOf({
      limits: { day: 5, week: 20 },
      spent: { day: 6, week: 21 },
      extras: {},
      now,
    });
    expect(use.blockedBy?.period).toBe('week');
  });

  it('counts extra towards the periods it was given in', () => {
    // Given today: it raises today and this week. Given yesterday: only this week.
    const today = aiUseOf({
      limits: { day: 5, week: 20 },
      spent: { day: 5, week: 20 },
      extras: { day: 5, week: 5 },
      now,
    });
    expect(today.blockedBy).toBeNull();
    const nextDay = aiUseOf({
      limits: { day: 5, week: 20 },
      spent: { day: 5, week: 20 },
      extras: { week: 5 },
      now,
    });
    expect(nextDay.blockedBy?.period).toBe('day');
  });

  it('may ask for more from 80% of a limit', () => {
    expect(mayAsk(aiUseOf({ limits: { day: 5 }, spent: { day: 3.9 }, extras: {}, now }))).toBe(
      false,
    );
    expect(mayAsk(aiUseOf({ limits: { day: 5 }, spent: { day: 4 }, extras: {}, now }))).toBe(true);
  });

  it('treats a limit of nothing as used', () => {
    expect(aiUseOf({ limits: { day: 0 }, spent: {}, extras: {}, now }).blockedBy?.period).toBe(
      'day',
    );
  });
});

describe('the company figure', () => {
  const rows: AiLimitRow[] = [
    { roleKey: null, period: 'day', amountUsd: 5 },
    { roleKey: 'rd_head', period: 'day', amountUsd: 10 },
    { roleKey: 'board', period: 'week', amountUsd: 50 },
  ];

  it('adds up every person’s own limit and the extra given', () => {
    expect(companyFigure(['design_engineer', 'design_engineer', 'rd_head'], rows, 'day', 2)).toBe(
      22,
    );
  });

  it('has no figure when anyone has no limit for the period', () => {
    expect(companyFigure(['design_engineer', 'board'], rows, 'day', 0)).toBeNull();
    expect(companyFigure(['design_engineer'], rows, 'week', 0)).toBeNull();
  });
});
