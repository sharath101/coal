import { messageProblems, templateMessage, type WaMessage } from '@coal/shared';
import { and, asc, desc, eq, gt, inArray, lt, sql } from 'drizzle-orm';
import type { Executor } from '../../core/db/client';
import { newId } from '../../core/db/columns';
import type { AppDeps } from '../../core/deps';
import { whatsappLinks, whatsappMessages, type MessageAbout } from './tables';

export type MessageRow = typeof whatsappMessages.$inferSelect;
export type Purpose = NonNullable<MessageRow['purpose']>;

/** COAL may write freely for this long after the person's last message. */
export const WINDOW_MS = 24 * 3_600_000;
/** A message still "sending" after this was left behind by a process that stopped. */
const LEFT_BEHIND_MS = 5 * 60_000;
const MAX_ATTEMPTS = 3;

export interface Outgoing {
  /** Empty for a phone nobody has linked. */
  userId: string | null;
  waUserId: string;
  message: WaMessage;
  purpose: Purpose;
  about?: MessageAbout;
  replyTo?: string | null;
  dedupeKey?: string;
}

/**
 * Keeps a message to be sent. Nothing is sent any other way, so everything COAL says on WhatsApp
 * is on record first. Returns its id, or null when the same thing was already told (`dedupeKey`).
 */
export async function queueMessage(
  ex: Executor,
  orgId: string,
  now: Date,
  out: Outgoing,
): Promise<string | null> {
  const problems = messageProblems(out.message);
  // A message WhatsApp would refuse is a mistake of ours: found by the tests, never sent.
  if (problems.length > 0) throw new Error(`Not a WhatsApp message: ${problems.join('; ')}`);
  const [row] = await ex
    .insert(whatsappMessages)
    .values({
      id: newId(),
      orgId,
      userId: out.userId,
      waUserId: out.waUserId,
      direction: 'out',
      message: out.message,
      purpose: out.purpose,
      status: 'waiting',
      about: out.about ?? {},
      replyTo: out.replyTo ?? null,
      dedupeKey: out.dedupeKey ?? null,
      createdAt: now,
    })
    .onConflictDoNothing()
    .returning({ id: whatsappMessages.id });
  return row?.id ?? null;
}

/** Is COAL inside the 24 hours after the person's last message? */
export const windowOpen = (lastInAt: Date | null, now: Date): boolean =>
  !!lastInAt && now.getTime() - lastInAt.getTime() < WINDOW_MS;

const STARTED_BY_COAL: readonly Purpose[] = ['new_work', 'alert', 'summary'];

/**
 * Sends what waits, one phone's messages in order. Something COAL started, outside the 24 hours,
 * is held, and the approved message goes in its place: it says little and has a button; pressing
 * it opens the 24 hours (docs/whatsapp.md#what-whatsapps-rules-mean-for-the-design).
 */
export async function sendWaiting(
  deps: AppDeps,
  options: { waUserId?: string } = {},
): Promise<number> {
  const provider = deps.whatsapp;
  if (!provider) return 0;
  const { orgId } = deps.config;
  await deps.db
    .update(whatsappMessages)
    .set({ status: 'waiting' })
    .where(
      and(
        eq(whatsappMessages.orgId, orgId),
        eq(whatsappMessages.status, 'sending'),
        lt(whatsappMessages.sentAt, new Date(Date.now() - LEFT_BEHIND_MS)),
      ),
    );
  // Taken by one sender at a time; `sentAt` says since when, until it is really sent.
  const taken = await deps.db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: whatsappMessages.id })
      .from(whatsappMessages)
      .where(
        and(
          eq(whatsappMessages.orgId, orgId),
          eq(whatsappMessages.status, 'waiting'),
          options.waUserId ? eq(whatsappMessages.waUserId, options.waUserId) : undefined,
        ),
      )
      .orderBy(asc(whatsappMessages.createdAt), asc(whatsappMessages.id))
      .limit(100)
      .for('update', { skipLocked: true });
    if (rows.length === 0) return [];
    return tx
      .update(whatsappMessages)
      .set({ status: 'sending', sentAt: new Date() })
      .where(
        inArray(
          whatsappMessages.id,
          rows.map((r) => r.id),
        ),
      )
      .returning();
  });
  taken.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : 1));
  let sent = 0;
  for (const row of taken) {
    const [link] = await deps.db
      .select()
      .from(whatsappLinks)
      .where(
        and(
          eq(whatsappLinks.orgId, orgId),
          eq(whatsappLinks.waUserId, row.waUserId),
          sql`${whatsappLinks.endedAt} is null`,
        ),
      );
    const started = !!row.purpose && STARTED_BY_COAL.includes(row.purpose);
    // Unlinked while it waited: COAL starts nothing with that phone any more.
    if (started && link?.userId !== row.userId) {
      await settle(deps, row.id, { status: 'dropped' });
      continue;
    }
    const to = { waUserId: row.waUserId, phone: link?.phone ?? null };
    let message = row.message as WaMessage;
    if (started && !windowOpen(link?.lastInAt ?? null, deps.now())) {
      const knock = row.about.knock ?? { template: 'news' as const, params: [''] };
      message = templateMessage(knock.template, knock.params);
      await settle(deps, row.id, { status: 'held' });
      const id = await queueMessage(deps.db, orgId, deps.now(), {
        userId: row.userId,
        waUserId: row.waUserId,
        message,
        purpose: 'knock',
      });
      if (id) sent += (await hand(deps, to, id, message, null, 1)) ? 1 : 0;
      continue;
    }
    if (
      await hand(deps, to, row.id, message, await externalIdOf(deps, row.replyTo), row.attempts + 1)
    )
      sent += 1;
  }
  return sent;
}

async function hand(
  deps: AppDeps,
  to: { waUserId: string; phone: string | null },
  id: string,
  message: WaMessage,
  replyTo: string | null,
  attempts: number,
): Promise<boolean> {
  try {
    const { externalId } = await deps.whatsapp!.send(to, message, { id, replyTo });
    await settle(deps, id, { status: 'sent', externalId, sentAt: deps.now(), attempts });
    return true;
  } catch (error) {
    // The reason, never the words of the message.
    const reason = error instanceof Error ? error.message.slice(0, 300) : 'unknown';
    await settle(deps, id, {
      status: attempts >= MAX_ATTEMPTS ? 'failed' : 'waiting',
      error: reason,
      attempts,
    });
    return false;
  }
}

async function settle(
  deps: AppDeps,
  id: string,
  set: Partial<Pick<MessageRow, 'status' | 'externalId' | 'sentAt' | 'attempts' | 'error'>>,
): Promise<void> {
  await deps.db.update(whatsappMessages).set(set).where(eq(whatsappMessages.id, id));
}

async function externalIdOf(deps: AppDeps, id: string | null): Promise<string | null> {
  if (!id) return null;
  return (await findMessage(deps.db, deps.config.orgId, id))?.externalId ?? null;
}

export async function findMessage(
  ex: Executor,
  orgId: string,
  id: string,
): Promise<MessageRow | null> {
  const [row] = await ex
    .select()
    .from(whatsappMessages)
    .where(and(eq(whatsappMessages.orgId, orgId), eq(whatsappMessages.id, id)));
  return row ?? null;
}

/** What was held for a person until they wrote, taken off the pile: it is told again as things stand now. */
export async function takeHeld(ex: Executor, orgId: string, userId: string): Promise<MessageRow[]> {
  const rows = await ex
    .update(whatsappMessages)
    .set({ status: 'dropped' })
    .where(
      and(
        eq(whatsappMessages.orgId, orgId),
        eq(whatsappMessages.userId, userId),
        eq(whatsappMessages.status, 'held'),
      ),
    )
    .returning();
  return rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}

/** A summary that still waits for the person to write is out of date once a newer one comes. */
export async function dropHeldSummaries(
  ex: Executor,
  orgId: string,
  userId: string,
): Promise<void> {
  await ex
    .update(whatsappMessages)
    .set({ status: 'dropped' })
    .where(
      and(
        eq(whatsappMessages.orgId, orgId),
        eq(whatsappMessages.userId, userId),
        eq(whatsappMessages.status, 'held'),
        eq(whatsappMessages.purpose, 'summary'),
      ),
    );
}

/** How many messages COAL has started for a person since a moment, besides new work and summaries. */
export async function alertsSince(
  ex: Executor,
  orgId: string,
  userId: string,
  since: Date,
): Promise<number> {
  const [row] = await ex
    .select({ n: sql<number>`count(*)::int` })
    .from(whatsappMessages)
    .where(
      and(
        eq(whatsappMessages.orgId, orgId),
        eq(whatsappMessages.userId, userId),
        eq(whatsappMessages.purpose, 'alert'),
        inArray(whatsappMessages.status, ['waiting', 'sending', 'sent', 'held']),
        gt(whatsappMessages.createdAt, since),
      ),
    );
  return row?.n ?? 0;
}

/** A phone's chat with COAL, oldest first: what was sent, both ways. */
export async function chatOfPhone(
  ex: Executor,
  orgId: string,
  waUserId: string,
  limit = 100,
): Promise<MessageRow[]> {
  const rows = await ex
    .select()
    .from(whatsappMessages)
    .where(
      and(
        eq(whatsappMessages.orgId, orgId),
        eq(whatsappMessages.waUserId, waUserId),
        inArray(whatsappMessages.status, ['sent', 'received', 'handled']),
      ),
    )
    .orderBy(desc(whatsappMessages.createdAt), desc(whatsappMessages.id))
    .limit(limit);
  return rows.reverse();
}

/** Looked at, and there was nothing to say: kept, so the day's look is not made again every minute. */
export async function nothingToSay(
  ex: Executor,
  orgId: string,
  now: Date,
  to: { userId: string; waUserId: string; dedupeKey: string },
): Promise<void> {
  await ex
    .insert(whatsappMessages)
    .values({ ...to, orgId, direction: 'out', status: 'dropped', createdAt: now })
    .onConflictDoNothing();
}

/** Was this told to the person already, or looked at with nothing to say? */
export async function toldBefore(
  ex: Executor,
  orgId: string,
  userId: string,
  dedupeKey: string,
): Promise<boolean> {
  const [row] = await ex
    .select({ id: whatsappMessages.id })
    .from(whatsappMessages)
    .where(
      and(
        eq(whatsappMessages.orgId, orgId),
        eq(whatsappMessages.userId, userId),
        eq(whatsappMessages.dedupeKey, dedupeKey),
      ),
    );
  return !!row;
}
