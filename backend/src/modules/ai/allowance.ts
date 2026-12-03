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
import { and, eq, gte, sql } from 'drizzle-orm';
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

/** What a person used in each period so far, in US dollars. */
export async function spentByPeriod(
  ex: Executor,
  orgId: string,
  userId: string,
  now: Date,
): Promise<Record<AiPeriod, number>> {
  const { from, earliest } = windowsAt(now);
  const [row] = await ex
    .select({
      day: spentSince(from.day),
      week: spentSince(from.week),
      month: spentSince(from.month),
      year: spentSince(from.year),
    })
    .from(aiUseDays)
    .where(
      and(eq(aiUseDays.orgId, orgId), eq(aiUseDays.userId, userId), gte(aiUseDays.day, earliest)),
    );
  return {
    day: Number(row?.day ?? 0),
    week: Number(row?.week ?? 0),
    month: Number(row?.month ?? 0),
    year: Number(row?.year ?? 0),
  };
}

/** The extra the admin gave a person in each period so far, in US dollars. */
export async function extrasByPeriod(
  ex: Executor,
  orgId: string,
  userId: string,
  now: Date,
): Promise<Record<AiPeriod, number>> {
  const { from, earliest } = windowsAt(now);
  const since = (day: DateKey) =>
    sql<string>`coalesce(sum(${aiExtraRequests.grantedUsd}) filter (where ${aiExtraRequests.decidedAt} >= ${startOfDay(day).toISOString()}), 0)`;
  const [row] = await ex
    .select({
      day: since(from.day),
      week: since(from.week),
      month: since(from.month),
      year: since(from.year),
    })
    .from(aiExtraRequests)
    .where(
      and(
        eq(aiExtraRequests.orgId, orgId),
        eq(aiExtraRequests.userId, userId),
        eq(aiExtraRequests.status, 'approved'),
        gte(aiExtraRequests.decidedAt, startOfDay(earliest)),
      ),
    );
  return {
    day: Number(row?.day ?? 0),
    week: Number(row?.week ?? 0),
    month: Number(row?.month ?? 0),
    year: Number(row?.year ?? 0),
  };
}

/** How a person stands against their own limits now. */
export async function loadUse(
  ex: Executor,
  orgId: string,
  person: { userId: string; roleKey: string },
  now: Date,
): Promise<AiUse> {
  // One after another: `ex` may be a transaction, which runs one query at a time.
  const rows = await limitRows(ex, orgId);
  const spent = await spentByPeriod(ex, orgId, person.userId, now);
  const extras = await extrasByPeriod(ex, orgId, person.userId, now);
  return aiUseOf({ limits: limitsFor(person.roleKey, rows), spent, extras, now });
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
