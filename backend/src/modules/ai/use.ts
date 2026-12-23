import {
  AI_PERIODS,
  companyFigure,
  limitsFor,
  mayAsk,
  type AiExtraRequest,
  type AiLimitRow,
  type AiLimitSet,
  type AiPeriod,
  type AiPersonUse,
  type AiUseSetup,
  type AskForMoreBody,
  type DecideAiRequestBody,
  type MyAiUse,
  type PutAiLimitsBody,
} from '@coal/shared';
import { and, desc, eq, gte, or } from 'drizzle-orm';
import { change } from '../../core/db/change';
import type { Executor } from '../../core/db/client';
import type { AppDeps } from '../../core/deps';
import type { Actor, RequestContext } from '../../core/http/context';
import { AppError, notFound, validationFailed } from '../../core/http/errors';
import { notify } from '../notifications/service';
import { listRoles } from '../org/service';
import { assertCanAccess } from '../permissions';
import {
  findUsersByIds,
  listActiveUsers,
  listAdmins,
  listPeople,
  type UserRow,
} from '../users/service';
import { limitRows, loadUse, useOfPeople, type PersonUse } from './allowance';
import { aiExtraRequests, aiLimits } from './tables';

/**
 * A person's own use of the assistant, and the admin's page: the limits, everyone's use and the
 * requests for more (docs/ai-use.md). A person sees shares, never money.
 */

type RequestRow = typeof aiExtraRequests.$inferSelect;

/** Requests answered or withdrawn this long ago still show on the admin's page. */
const DECIDED_DAYS = 90;
const DAY_MS = 86_400_000;

const usd = (amount: number | null): string | null => (amount === null ? null : amount.toFixed(2));

// A person's own

async function waitingOf(ex: Executor, orgId: string, userId: string): Promise<RequestRow | null> {
  const [row] = await ex
    .select()
    .from(aiExtraRequests)
    .where(
      and(
        eq(aiExtraRequests.orgId, orgId),
        eq(aiExtraRequests.userId, userId),
        eq(aiExtraRequests.status, 'pending'),
      ),
    );
  return row ?? null;
}

export async function myAiUse(
  ex: Executor,
  orgId: string,
  actor: Actor,
  now: Date,
): Promise<MyAiUse> {
  const use = await loadUse(ex, orgId, actor, now);
  const waiting = await waitingOf(ex, orgId, actor.userId);
  return {
    periods: use.periods.map((p) => ({
      period: p.period,
      share: p.share,
      reached: p.reached,
      resetsOn: p.resetsOn,
    })),
    closest: use.closest?.period ?? null,
    blockedBy: use.blockedBy?.period ?? null,
    mayAsk: mayAsk(use) && !waiting,
    waiting: waiting
      ? {
          id: waiting.id,
          period: waiting.period,
          reason: waiting.reason,
          createdAt: waiting.createdAt.toISOString(),
        }
      : null,
  };
}

export async function askForMore(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  body: AskForMoreBody,
): Promise<MyAiUse> {
  const now = deps.now();
  const use = await loadUse(deps.db, ctx.orgId, actor, now);
  if (!mayAsk(use) || !use.closest) {
    throw validationFailed('You can ask for more once you have used 80% of a limit.', 'reason');
  }
  if (await waitingOf(deps.db, ctx.orgId, actor.userId)) {
    throw new AppError(409, 'ALREADY_DONE', 'You have already asked. The admin will answer soon.');
  }
  const period = use.closest.period;
  await change(deps.db, ctx, async (tx, log) => {
    const [row] = await tx
      .insert(aiExtraRequests)
      .values({ orgId: ctx.orgId, userId: actor.userId, period, reason: body.reason })
      .onConflictDoNothing()
      .returning();
    if (!row) {
      throw new AppError(
        409,
        'ALREADY_DONE',
        'You have already asked. The admin will answer soon.',
      );
    }
    log.audit({
      action: 'ai.use.asked',
      recordType: 'ai_extra_request',
      recordId: row.id,
      after: { period },
    });
  });
  return myAiUse(deps.db, ctx.orgId, actor, now);
}

export async function withdrawRequest(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  id: string,
): Promise<MyAiUse> {
  await change(deps.db, ctx, async (tx, log) => {
    const [row] = await tx
      .select()
      .from(aiExtraRequests)
      .where(and(eq(aiExtraRequests.orgId, ctx.orgId), eq(aiExtraRequests.id, id)))
      .for('update');
    if (!row) throw notFound('request');
    assertCanAccess('ai.use.withdraw', actor, row);
    if (row.status !== 'pending') {
      throw new AppError(409, 'ALREADY_DONE', 'The admin has already answered it.');
    }
    await tx
      .update(aiExtraRequests)
      .set({ status: 'withdrawn', updatedAt: deps.now() })
      .where(eq(aiExtraRequests.id, id));
    log.audit({
      action: 'ai.use.withdrawn',
      recordType: 'ai_extra_request',
      recordId: id,
      before: { status: 'pending' },
      after: { status: 'withdrawn' },
    });
  });
  return myAiUse(deps.db, ctx.orgId, actor, deps.now());
}

// The admin's page

const setOf = (rows: AiLimitRow[]): AiLimitSet => {
  const set: AiLimitSet = { day: null, week: null, month: null, year: null };
  for (const row of rows) set[row.period] = row.amountUsd;
  return set;
};

/** The limit with any extra; null when the period has none. */
const allowedOf = (person: PersonUse, period: AiPeriod): number | null => {
  const found = person.use.periods.find((p) => p.period === period);
  return found ? found.limitUsd + found.extraUsd : null;
};

async function presentRequests(
  ex: Executor,
  orgId: string,
  rows: RequestRow[],
  people: Map<string, UserRow>,
  roleNames: Map<string, string>,
  limits: AiLimitRow[],
  now: Date,
): Promise<AiExtraRequest[]> {
  const askers = [...new Set(rows.map((r) => r.userId))].flatMap((id) => {
    const person = people.get(id);
    return person ? [{ userId: id, roleKey: person.roleKey }] : [];
  });
  const uses = await useOfPeople(ex, orgId, askers, now, limits);
  const deciderIds = rows.flatMap((r) => (r.decidedById ? [r.decidedById] : []));
  const deciders = new Map(
    (await findUsersByIds(ex, orgId, deciderIds)).map((user) => [user.id, user.name]),
  );
  return rows.flatMap((request) => {
    const asker = people.get(request.userId);
    const person = uses.get(request.userId);
    if (!asker || !person) return [];
    return [
      {
        id: request.id,
        person: {
          id: asker.id,
          name: asker.name,
          roleName: roleNames.get(asker.roleKey) ?? asker.roleKey,
        },
        period: request.period,
        reason: request.reason,
        status: request.status,
        createdAt: request.createdAt.toISOString(),
        usedUsd: person.spent[request.period],
        limitUsd: allowedOf(person, request.period),
        // Offered: one more of the limit that was nearly used, or US$5 where there is none now.
        suggestedUsd: limitsFor(asker.roleKey, limits)[request.period] || 5,
        grantedUsd: request.grantedUsd === null ? null : Number(request.grantedUsd),
        decidedAt: request.decidedAt?.toISOString() ?? null,
        decidedBy: request.decidedById ? (deciders.get(request.decidedById) ?? null) : null,
        note: request.note,
      },
    ];
  });
}

export async function aiUseSetup(ex: Executor, orgId: string, now: Date): Promise<AiUseSetup> {
  const limits = await limitRows(ex, orgId);
  const allRoles = await listRoles(ex, orgId);
  const roleNames = new Map(allRoles.map((role) => [role.key, role.name]));
  // Nobody sets a limit for the admin alone: the admin has everyone's.
  const roles = allRoles.filter((role) => role.key !== 'admin');
  // Use counts everyone who used the assistant, active or not, by the role they hold now; limits
  // and the company figure count the people who are active. The admin is counted with them: trying
  // parts out costs what any other use does (P170).
  const everyone = [...(await listPeople(ex, orgId)), ...(await listAdmins(ex, orgId))];
  const active = everyone.filter((person) => person.status === 'active');
  const peopleIn = new Map<string, number>();
  for (const person of active) {
    peopleIn.set(person.roleKey, (peopleIn.get(person.roleKey) ?? 0) + 1);
  }
  const option = (key: string) => ({
    key,
    name: roleNames.get(key) ?? key,
    people: peopleIn.get(key) ?? 0,
  });

  const uses = await useOfPeople(
    ex,
    orgId,
    everyone.map((person) => ({ userId: person.id, roleKey: person.roleKey })),
    now,
    limits,
  );
  const periods = AI_PERIODS.map((period) => {
    const byRole = new Map<string, number>();
    let usedUsd = 0;
    let extraUsd = 0;
    for (const person of everyone) {
      const use = uses.get(person.id)!;
      usedUsd += use.spent[period];
      byRole.set(person.roleKey, (byRole.get(person.roleKey) ?? 0) + use.spent[period]);
      if (person.status === 'active') extraUsd += use.extras[period];
    }
    return {
      period,
      usedUsd,
      figureUsd: companyFigure(
        active.map((person) => person.roleKey),
        limits,
        period,
        extraUsd,
      ),
      byRole: [...byRole.entries()]
        .filter(([key, used]) => used > 0 || (peopleIn.get(key) ?? 0) > 0)
        .map(([key, used]) => ({ ...option(key), usedUsd: used }))
        .sort((a, b) => b.usedUsd - a.usedUsd || a.name.localeCompare(b.name)),
    };
  });

  const requestRows = await ex
    .select()
    .from(aiExtraRequests)
    .where(
      and(
        eq(aiExtraRequests.orgId, orgId),
        or(
          eq(aiExtraRequests.status, 'pending'),
          gte(aiExtraRequests.updatedAt, new Date(now.getTime() - DECIDED_DAYS * DAY_MS)),
        ),
      ),
    )
    .orderBy(desc(aiExtraRequests.updatedAt), desc(aiExtraRequests.createdAt));
  const requests = await presentRequests(
    ex,
    orgId,
    requestRows,
    new Map(everyone.map((person) => [person.id, person])),
    roleNames,
    limits,
    now,
  );

  const roleKeysWithOwn = [...new Set(limits.flatMap((row) => (row.roleKey ? [row.roleKey] : [])))];
  return {
    everyone: setOf(limits.filter((row) => row.roleKey === null)),
    roles: roleKeysWithOwn
      .map((key) => ({
        ...option(key),
        limits: setOf(limits.filter((row) => row.roleKey === key)),
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    roleOptions: roles.map((role) => option(role.key)),
    periods,
    // The oldest waiting first: it has waited longest.
    waiting: requests.filter((r) => r.status === 'pending').reverse(),
    decided: requests.filter((r) => r.status !== 'pending'),
  };
}

export async function aiUsePeople(
  ex: Executor,
  orgId: string,
  period: AiPeriod,
  now: Date,
): Promise<{ period: AiPeriod; people: AiPersonUse[] }> {
  const roleNames = new Map((await listRoles(ex, orgId)).map((role) => [role.key, role.name]));
  const admins = (await listAdmins(ex, orgId)).filter((person) => person.status === 'active');
  const active = [...(await listActiveUsers(ex, orgId)), ...admins];
  const uses = await useOfPeople(
    ex,
    orgId,
    active.map((person) => ({ userId: person.id, roleKey: person.roleKey })),
    now,
  );
  const people = active.map((person) => {
    const use = uses.get(person.id)!;
    const limitUsd = allowedOf(use, period);
    const usedUsd = use.spent[period];
    return {
      id: person.id,
      name: person.name,
      roleName: roleNames.get(person.roleKey) ?? person.roleKey,
      usedUsd,
      limitUsd,
      share: limitUsd === null ? null : limitUsd > 0 ? usedUsd / limitUsd : 1,
    };
  });
  people.sort((a, b) => b.usedUsd - a.usedUsd || a.name.localeCompare(b.name));
  return { period, people };
}

export async function putLimits(
  deps: AppDeps,
  ctx: RequestContext,
  body: PutAiLimitsBody,
): Promise<AiUseSetup> {
  const keys = body.roles.map((role) => role.roleKey);
  if (new Set(keys).size !== keys.length) {
    throw validationFailed('Each role can have only one set of limits.', 'roles');
  }
  const known = new Set((await listRoles(deps.db, ctx.orgId)).map((role) => role.key));
  if (keys.some((key) => !known.has(key) || key === 'admin')) {
    throw validationFailed('One of the roles is not one COAL has.', 'roles');
  }
  const rowsOf = (roleKey: string | null, set: AiLimitSet) =>
    AI_PERIODS.map((period) => ({
      orgId: ctx.orgId,
      roleKey,
      period,
      amountUsd: usd(set[period]),
    }));
  await change(deps.db, ctx, async (tx, log) => {
    const before = await limitRows(tx, ctx.orgId);
    await tx.delete(aiLimits).where(eq(aiLimits.orgId, ctx.orgId));
    // Everyone's four rows are always kept, even when empty, so the starting limit never comes back.
    await tx
      .insert(aiLimits)
      .values([
        ...rowsOf(null, body.everyone),
        ...body.roles.flatMap((role) => rowsOf(role.roleKey, role.limits)),
      ]);
    log.audit({
      action: 'ai.limits.changed',
      recordType: 'ai_limits',
      recordId: ctx.orgId,
      before,
      after: body,
    });
  });
  return aiUseSetup(deps.db, ctx.orgId, deps.now());
}

const PERIOD_NAMES: Record<AiPeriod, string> = {
  day: 'today',
  week: 'this week',
  month: 'this month',
  year: 'this year',
};

export async function decideRequest(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  id: string,
  body: DecideAiRequestBody,
): Promise<AiUseSetup> {
  const now = deps.now();
  await change(deps.db, ctx, async (tx, log) => {
    const [row] = await tx
      .select()
      .from(aiExtraRequests)
      .where(and(eq(aiExtraRequests.orgId, ctx.orgId), eq(aiExtraRequests.id, id)))
      .for('update');
    if (!row) throw notFound('request');
    if (row.status !== 'pending') {
      throw new AppError(
        409,
        'ALREADY_DONE',
        row.status === 'withdrawn' ? 'They withdrew it.' : 'It has already been answered.',
      );
    }
    const status = body.approve ? 'approved' : 'declined';
    const note = body.note?.trim() || null;
    await tx
      .update(aiExtraRequests)
      .set({
        status,
        grantedUsd: body.approve ? usd(body.grantUsd!) : null,
        decidedById: actor.userId,
        decidedAt: now,
        note,
        updatedAt: now,
      })
      .where(eq(aiExtraRequests.id, id));
    log.audit({
      action: `ai.use.${status}`,
      recordType: 'ai_extra_request',
      recordId: id,
      before: { status: 'pending' },
      after: { status, grantedUsd: body.approve ? body.grantUsd : null },
    });
    // The person hears in plain words, with no amounts (docs/ai-use.md#what-people-see).
    await notify(tx, ctx.orgId, [
      {
        userId: row.userId,
        kind: 'alert',
        eventType: `ai.use.${status}`,
        topic: 'other',
        title: body.approve
          ? 'You can use the assistant more'
          : 'Your request for more assistant use was declined',
        body: [
          body.approve
            ? `The admin gave you more for ${PERIOD_NAMES[row.period]}.`
            : 'Your limits stay as they are.',
          note ? `The admin wrote: “${note}”` : '',
        ]
          .filter(Boolean)
          .join(' '),
        link: '/workstation',
      },
    ]);
  });
  return aiUseSetup(deps.db, ctx.orgId, now);
}
