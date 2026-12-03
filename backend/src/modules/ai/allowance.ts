import {
  AI_PERIODS,
  STARTING_LIMITS,
  aiUseOf,
  limitsFor,
  minDate,
  periodWindow,
  startOfDay,
  type AiLimitRow,
  type AiPeriod,
  type AiUse,
  type DateKey,
} from '@coal/shared';
import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import type { Executor } from '../../core/db/client';
import { AppError } from '../../core/http/errors';
import { aiExtraRequests, aiLimits, aiUseDays } from './tables';

/**
 * How much of the assistant a person may use (docs/ai-use.md): the admin's limits, what the
 * person used in each period, and the extra the admin gave. Only a person's own limit stops them.
 */

/** Every limit the admin set. */
export async function limitRows(ex: Executor, orgId: string): Promise<AiLimitRow[]> {
  const rows = await ex
    .select({ roleKey: aiLimits.roleKey, period: aiLimits.period, amountUsd: aiLimits.amountUsd })
    .from(aiLimits)
    .where(eq(aiLimits.orgId, orgId));
  return rows.map((row) => ({
    ...row,
    amountUsd: row.amountUsd === null ? null : Number(row.amountUsd),
  }));
}

/**
 * Puts in the starting limit (US$5 a day for everyone) when an organisation has none. Safe to run
 * on every deploy: once the admin has set limits, nothing here changes them.
 */
export async function loadAiLimits(ex: Executor, orgId: string): Promise<void> {
  const [any] = await ex
    .select({ id: aiLimits.id })
    .from(aiLimits)
    .where(eq(aiLimits.orgId, orgId))
    .limit(1);
  if (any) return;
  await ex
    .insert(aiLimits)
    .values(
      STARTING_LIMITS.map((row) => ({
        orgId,
        roleKey: row.roleKey,
        period: row.period,
        amountUsd: row.amountUsd === null ? null : row.amountUsd.toFixed(2),
      })),
    )
    .onConflictDoNothing();
}

/** Each period's first day, and the earliest of them. */
export function windowsAt(now: Date): { from: Record<AiPeriod, DateKey>; earliest: DateKey } {
  const from = Object.fromEntries(
    AI_PERIODS.map((period) => [period, periodWindow(period, now).from]),
  ) as Record<AiPeriod, DateKey>;
  // A week can start before the year does (the year starts on 1 April, any weekday).
  return { from, earliest: minDate(Object.values(from))! };
}

const spentSince = (since: DateKey) =>
  sql<string>`coalesce(sum(${aiUseDays.costUsd}) filter (where ${aiUseDays.day} >= ${since}), 0)`;

const givenSince = (since: DateKey) =>
  sql<string>`coalesce(sum(${aiExtraRequests.grantedUsd}) filter (where ${aiExtraRequests.decidedAt} >= ${startOfDay(since).toISOString()}), 0)`;

/** How a person stands against their own limits now. */
export async function loadUse(
  ex: Executor,
  orgId: string,
  person: { userId: string; roleKey: string },
  now: Date,
): Promise<AiUse> {
  const found = await useOfPeople(ex, orgId, [person], now);
  return found.get(person.userId)!.use;
}

const PERIOD_WORDS: Record<AiPeriod, string> = {
  day: 'today’s',
  week: 'this week’s',
  month: 'this month’s',
  year: 'this year’s',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `2026-12-07` → `7 Dec`. */
const dayAndMonth = (date: DateKey): string => {
  const [, month, day] = date.split('-').map(Number) as [number, number, number];
  return `${day} ${MONTHS[month - 1]}`;
};

/**
 * Refuses, before anything reaches a model, once the person has used one of their limits. The
 * message names the limit and when it starts again.
 */
export async function assertWithinAllowance(
  ex: Executor,
  orgId: string,
  person: { userId: string; roleKey: string },
  now: Date,
): Promise<void> {
  const { blockedBy } = await loadUse(ex, orgId, person, now);
  if (!blockedBy) return;
  const when = blockedBy.period === 'day' ? 'tomorrow' : `on ${dayAndMonth(blockedBy.resetsOn)}`;
  throw new AppError(
    429,
    'AI_BUDGET_REACHED',
    `You have used ${PERIOD_WORDS[blockedBy.period]} assistant allowance. It starts again ${when} (Indian time), or you can ask the admin for more.`,
  );
}

/** One person's use, spent and extra by period, as the admin's page counts it. */
export interface PersonUse {
  spent: Record<AiPeriod, number>;
  extras: Record<AiPeriod, number>;
  use: AiUse;
}

const NOTHING: Record<AiPeriod, number> = { day: 0, week: 0, month: 0, year: 0 };

const byPeriod = (row: Record<AiPeriod, string | number> | undefined): Record<AiPeriod, number> =>
  row
    ? {
        day: Number(row.day),
        week: Number(row.week),
        month: Number(row.month),
        year: Number(row.year),
      }
    : { ...NOTHING };

/** How each of these people stands: three queries, however many people. */
export async function useOfPeople(
  ex: Executor,
  orgId: string,
  people: readonly { userId: string; roleKey: string }[],
  now: Date,
  rows?: AiLimitRow[],
): Promise<Map<string, PersonUse>> {
  const result = new Map<string, PersonUse>();
  if (people.length === 0) return result;
  const limits = rows ?? (await limitRows(ex, orgId));
  const { from, earliest } = windowsAt(now);
  const ids = people.map((p) => p.userId);
  const spentRows = await ex
    .select({
      userId: aiUseDays.userId,
      day: spentSince(from.day),
      week: spentSince(from.week),
      month: spentSince(from.month),
      year: spentSince(from.year),
    })
    .from(aiUseDays)
    .where(
      and(eq(aiUseDays.orgId, orgId), inArray(aiUseDays.userId, ids), gte(aiUseDays.day, earliest)),
    )
    .groupBy(aiUseDays.userId);
  const extraRows = await ex
    .select({
      userId: aiExtraRequests.userId,
      day: givenSince(from.day),
      week: givenSince(from.week),
      month: givenSince(from.month),
      year: givenSince(from.year),
    })
    .from(aiExtraRequests)
    .where(
      and(
        eq(aiExtraRequests.orgId, orgId),
        inArray(aiExtraRequests.userId, ids),
        eq(aiExtraRequests.status, 'approved'),
        gte(aiExtraRequests.decidedAt, startOfDay(earliest)),
      ),
    )
    .groupBy(aiExtraRequests.userId);
  const spentOf = new Map(spentRows.map((row) => [row.userId, byPeriod(row)]));
  const extrasOf = new Map(extraRows.map((row) => [row.userId, byPeriod(row)]));
  for (const person of people) {
    const spent = spentOf.get(person.userId) ?? { ...NOTHING };
    const extras = extrasOf.get(person.userId) ?? { ...NOTHING };
    const use = aiUseOf({ limits: limitsFor(person.roleKey, limits), spent, extras, now });
    result.set(person.userId, { spent, extras, use });
  }
  return result;
}
