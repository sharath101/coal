import { addCalendarDays, dateOfInstant, type DateKey } from './calendar';

/**
 * How much of the assistant each person may use (docs/ai-use.md). Every limit is a person's own:
 * the admin sets one for everyone and, for a role, one that each person in it gets instead. Only
 * a person's own limit ever stops them. Periods follow the calendar in Indian time: the week
 * starts on Monday and the year on 1 April, India's financial year.
 */

export const AI_PERIODS = ['day', 'week', 'month', 'year'] as const;
export type AiPeriod = (typeof AI_PERIODS)[number];

/** One limit the admin set: for everyone (`roleKey` null) or a role. No amount: no limit. */
export interface AiLimitRow {
  roleKey: string | null;
  period: AiPeriod;
  amountUsd: number | null;
}

/** A person's limits, by period. A period that is missing has no limit. */
export type AiLimits = Partial<Record<AiPeriod, number>>;

/** What a new organisation starts with, until the admin first sets limits: D18's US$5 a day. */
export const STARTING_LIMITS: readonly AiLimitRow[] = [
  { roleKey: null, period: 'day', amountUsd: 5 },
];

/** From this share of a limit, the bar warns and a person may ask for more. */
export const ASK_AT = 0.8;

/** The most a limit or an extra may be, in US dollars: a guard against a slip of the keyboard. */
export const MAX_LIMIT_USD = 100_000;

/** The first day of a period and the day it starts again (Indian time). */
export interface PeriodWindow {
  from: DateKey;
  /** The first day of the next period. */
  until: DateKey;
}

const parts = (date: DateKey) => date.split('-').map(Number) as [number, number, number];
const pad = (n: number) => String(n).padStart(2, '0');

export function periodWindow(period: AiPeriod, now: Date): PeriodWindow {
  const today = dateOfInstant(now);
  const [y, m] = parts(today);
  switch (period) {
    case 'day':
      return { from: today, until: addCalendarDays(today, 1) };
    case 'week': {
      const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
      const from = addCalendarDays(today, -((weekday + 6) % 7));
      return { from, until: addCalendarDays(from, 7) };
    }
    case 'month':
      return {
        from: `${y}-${pad(m)}-01`,
        until: m === 12 ? `${y + 1}-01-01` : `${y}-${pad(m + 1)}-01`,
      };
    case 'year': {
      const start = m >= 4 ? y : y - 1;
      return { from: `${start}-04-01`, until: `${start + 1}-04-01` };
    }
  }
}

/** The instant a day starts in Indian time. */
export const startOfDay = (date: DateKey): Date => new Date(`${date}T00:00:00+05:30`);

/** A role's own limits when it has any, or everyone's. */
export function limitsFor(roleKey: string, rows: readonly AiLimitRow[]): AiLimits {
  const own = rows.filter((row) => row.roleKey === roleKey);
  const chosen = own.length > 0 ? own : rows.filter((row) => row.roleKey === null);
  const limits: AiLimits = {};
  for (const row of chosen) if (row.amountUsd !== null) limits[row.period] = row.amountUsd;
  return limits;
}

/** How one period stands for a person. */
export interface AiPeriodUse {
  period: AiPeriod;
  limitUsd: number;
  /** Extra the admin gave in this period. */
  extraUsd: number;
  spentUsd: number;
  /** Spent over the limit and its extra; 1 or more when reached. */
  share: number;
  reached: boolean;
  from: DateKey;
  /** The day it starts again. */
  resetsOn: DateKey;
}

export interface AiUse {
  /** Only the periods that have a limit, day first. */
  periods: AiPeriodUse[];
  /** The period nearest its limit, if any has one. */
  closest: AiPeriodUse | null;
  /** The period that stops the person now: of those reached, the one that starts again last. */
  blockedBy: AiPeriodUse | null;
}

/**
 * How a person stands. `spent` and `extras` are what was used and given since the start of each
 * period. Extra counts towards every period that holds the moment it was given.
 */
export function aiUseOf(input: {
  limits: AiLimits;
  spent: Partial<Record<AiPeriod, number>>;
  extras: Partial<Record<AiPeriod, number>>;
  now: Date;
}): AiUse {
  const periods: AiPeriodUse[] = [];
  for (const period of AI_PERIODS) {
    const limitUsd = input.limits[period];
    if (limitUsd === undefined) continue;
    const extraUsd = input.extras[period] ?? 0;
    const spentUsd = input.spent[period] ?? 0;
    const allowed = limitUsd + extraUsd;
    const share = allowed > 0 ? spentUsd / allowed : 1;
    const window = periodWindow(period, input.now);
    periods.push({
      period,
      limitUsd,
      extraUsd,
      spentUsd,
      share,
      reached: spentUsd >= allowed,
      from: window.from,
      resetsOn: window.until,
    });
  }
  // Ties go to the longer period: it is the one that lasts.
  const closest = periods.reduce<AiPeriodUse | null>(
    (best, p) => (!best || p.share >= best.share ? p : best),
    null,
  );
  const blockedBy = periods.filter((p) => p.reached).at(-1) ?? null;
  return { periods, closest, blockedBy };
}

/** Whether the person may ask for more: some limit is at least `ASK_AT` used. */
export const mayAsk = (use: AiUse): boolean => (use.closest?.share ?? 0) >= ASK_AT;

/**
 * The company's figure for a period: every person's own limit added up, with the extra given in
 * it. Shown to the admin, never enforced. Null when anyone has no limit for the period.
 */
export function companyFigure(
  roleKeys: readonly string[],
  rows: readonly AiLimitRow[],
  period: AiPeriod,
  extraUsd: number,
): number | null {
  let total = extraUsd;
  for (const roleKey of roleKeys) {
    const limit = limitsFor(roleKey, rows)[period];
    if (limit === undefined) return null;
    total += limit;
  }
  return total;
}
