import { createHash, randomInt } from 'node:crypto';
import type { MyWhatsApp, WhatsAppChoice } from '@coal/shared';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { change } from '../../core/db/change';
import type { Executor, Tx } from '../../core/db/client';
import type { AppDeps } from '../../core/deps';
import type { Actor, RequestContext } from '../../core/http/context';
import { AppError, notFound, validationFailed } from '../../core/http/errors';
import { actorOf, findUser, type UserRow } from '../users/service';
import type { WhatsAppProvider } from './provider';
import { whatsappCodes, whatsappLinks } from './tables';

export type LinkRow = typeof whatsappLinks.$inferSelect;

/** A code works once, for this long. */
const CODE_MINUTES = 10;
/** No letters or digits that look alike. */
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
const newCode = () =>
  Array.from({ length: CODE_LENGTH }, () => LETTERS[randomInt(LETTERS.length)]).join('');
const hashCode = (code: string) => createHash('sha256').update(code.toUpperCase()).digest('hex');

/** The words the phone sends, and how COAL finds the code in what arrives. */
export const linkText = (code: string) => `LINK ${code}`;
export const codeIn = (text: string): string | null =>
  new RegExp(`^\\s*(?:link\\s+)?([${LETTERS}]{${CODE_LENGTH}})\\s*$`, 'i').exec(text)?.[1] ?? null;

export function requireWhatsApp(deps: AppDeps): WhatsAppProvider {
  if (!deps.whatsapp) {
    throw new AppError(503, 'WHATSAPP_OFF', 'COAL is not set up for WhatsApp here.');
  }
  return deps.whatsapp;
}

const live = isNull(whatsappLinks.endedAt);

export async function linkOfUser(
  ex: Executor,
  orgId: string,
  userId: string,
): Promise<LinkRow | null> {
  const [row] = await ex
    .select()
    .from(whatsappLinks)
    .where(and(eq(whatsappLinks.orgId, orgId), eq(whatsappLinks.userId, userId), live));
  return row ?? null;
}

export async function linkOfPhone(
  ex: Executor,
  orgId: string,
  waUserId: string,
): Promise<LinkRow | null> {
  const [row] = await ex
    .select()
    .from(whatsappLinks)
    .where(and(eq(whatsappLinks.orgId, orgId), eq(whatsappLinks.waUserId, waUserId), live));
  return row ?? null;
}

export async function liveLinks(ex: Executor, orgId: string): Promise<LinkRow[]> {
  return ex
    .select()
    .from(whatsappLinks)
    .where(and(eq(whatsappLinks.orgId, orgId), live));
}

export async function updateLink(
  ex: Executor,
  id: string,
  set: Partial<Pick<LinkRow, 'choice' | 'pausedUntil' | 'lastInAt' | 'chatId' | 'flow'>>,
): Promise<void> {
  await ex.update(whatsappLinks).set(set).where(eq(whatsappLinks.id, id));
}

/** The person behind a linked phone, and the request everything they do from it runs as. */
export interface LinkedPerson {
  link: LinkRow;
  user: UserRow;
  actor: Actor;
  ctx: RequestContext;
}

/** Who a linked phone belongs to now. A phone whose person's account is off is unlinked at once. */
export async function personOfLink(
  deps: AppDeps,
  link: LinkRow,
  requestId: string,
): Promise<LinkedPerson | null> {
  const { orgId } = deps.config;
  const user = await findUser(deps.db, orgId, link.userId);
  if (!user || user.status !== 'active' || user.roleKey === 'admin') {
    await endLink(deps.db, link.id, 'account', deps.now());
    return null;
  }
  const actor = actorOf(user);
  return {
    link,
    user,
    actor,
    ctx: { orgId, requestId: `whatsapp:${requestId}`, actor, sessionId: null, viaAi: false },
  };
}

export async function endLink(
  ex: Executor,
  id: string,
  by: NonNullable<LinkRow['endedBy']>,
  now: Date,
): Promise<void> {
  await ex
    .update(whatsappLinks)
    .set({ endedAt: now, endedBy: by, flow: null })
    .where(and(eq(whatsappLinks.id, id), live));
}

async function openCode(ex: Executor, orgId: string, userId: string, now: Date) {
  const [row] = await ex
    .select()
    .from(whatsappCodes)
    .where(
      and(
        eq(whatsappCodes.orgId, orgId),
        eq(whatsappCodes.userId, userId),
        isNull(whatsappCodes.closedAt),
        gt(whatsappCodes.expiresAt, now),
      ),
    );
  return row ?? null;
}

/** "the phone ending 43 21": enough to know it by. */
const lastDigits = (phone: string | null): string | null => {
  const digits = phone?.replace(/\D/g, '') ?? '';
  return digits.length >= 4 ? digits.slice(-4) : null;
};

export async function myWhatsApp(deps: AppDeps, ex: Executor, userId: string): Promise<MyWhatsApp> {
  const { orgId } = deps.config;
  const now = deps.now();
  const link = deps.whatsapp ? await linkOfUser(ex, orgId, userId) : null;
  const code = deps.whatsapp && !link ? await openCode(ex, orgId, userId, now) : null;
  return {
    available: deps.whatsapp !== null,
    madeUp: deps.whatsapp?.name === 'made_up',
    number: deps.whatsapp?.number ?? null,
    detail: deps.config.whatsapp.detail,
    state: link ? 'linked' : code ? (code.waUserId ? 'answered' : 'code') : 'none',
    phone: lastDigits(link?.phone ?? code?.phone ?? null),
    linkedAt: link?.linkedAt.toISOString() ?? null,
    choice: link?.choice ?? 'all',
    pausedUntil: link?.pausedUntil ?? null,
  };
}

/** A code for the person's phone to send. An earlier one stops working. */
export async function startLink(deps: AppDeps, ctx: RequestContext, actor: Actor) {
  const provider = requireWhatsApp(deps);
  const now = deps.now();
  const code = newCode();
  const expiresAt = new Date(now.getTime() + CODE_MINUTES * 60_000);
  await change(deps.db, ctx, async (tx, log) => {
    if (await linkOfUser(tx, ctx.orgId, actor.userId)) {
      throw new AppError(409, 'ALREADY_DONE', 'A phone is already linked. Unlink it first.');
    }
    await closeCodes(tx, ctx.orgId, actor.userId, now);
    const [row] = await tx
      .insert(whatsappCodes)
      .values({ orgId: ctx.orgId, userId: actor.userId, codeHash: hashCode(code), expiresAt })
      .returning({ id: whatsappCodes.id });
    log.audit({
      action: 'whatsapp.link_started',
      recordType: 'whatsapp_link',
      recordId: row!.id,
      after: { expiresAt: expiresAt.toISOString() },
    });
  });
  const text = linkText(code);
  return { text, opens: provider.opens(text), expiresAt: expiresAt.toISOString() };
}

async function closeCodes(tx: Tx, orgId: string, userId: string, now: Date) {
  await tx
    .update(whatsappCodes)
    .set({ closedAt: now })
    .where(
      and(
        eq(whatsappCodes.orgId, orgId),
        eq(whatsappCodes.userId, userId),
        isNull(whatsappCodes.closedAt),
      ),
    );
}

/**
 * A phone sent a code. It is not linked yet: the person has to say on the website, where they are
 * signed in, that the phone is theirs. Returns whose code it was, or null when it is nobody's.
 */
export async function takeCode(
  deps: AppDeps,
  from: { waUserId: string; phone: string | null },
  code: string,
): Promise<{ name: string } | null> {
  const { orgId } = deps.config;
  const [row] = await deps.db
    .update(whatsappCodes)
    .set({ waUserId: from.waUserId, phone: from.phone })
    .where(
      and(
        eq(whatsappCodes.orgId, orgId),
        eq(whatsappCodes.codeHash, hashCode(code)),
        isNull(whatsappCodes.closedAt),
        // The first phone that sends it: a second one can't take its place.
        isNull(whatsappCodes.waUserId),
        gt(whatsappCodes.expiresAt, deps.now()),
      ),
    )
    .returning();
  if (!row) return null;
  const user = await findUser(deps.db, orgId, row.userId);
  return user ? { name: user.name } : null;
}

/** The person says the phone that sent their code is theirs. */
export async function confirmLink(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
): Promise<LinkRow> {
  requireWhatsApp(deps);
  const now = deps.now();
  return change(deps.db, ctx, async (tx, log) => {
    const code = await openCode(tx, ctx.orgId, actor.userId, now);
    if (!code?.waUserId) {
      throw validationFailed('No phone has sent your code yet, or the code has run out.');
    }
    if (await linkOfPhone(tx, ctx.orgId, code.waUserId)) {
      throw new AppError(
        409,
        'ALREADY_DONE',
        'This phone is linked to another account. Type STOP on it first, then try again.',
      );
    }
    await closeCodes(tx, ctx.orgId, actor.userId, now);
    const [link] = await tx
      .insert(whatsappLinks)
      .values({
        orgId: ctx.orgId,
        userId: actor.userId,
        waUserId: code.waUserId,
        phone: code.phone,
        // The phone wrote a moment ago, so COAL may answer it freely.
        lastInAt: now,
        linkedAt: now,
      })
      .returning();
    log.audit({
      action: 'whatsapp.linked',
      recordType: 'whatsapp_link',
      recordId: link!.id,
      after: { phone: lastDigits(code.phone) },
    });
    return link as LinkRow;
  });
}

export async function unlink(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  by: 'person' | 'stop',
): Promise<void> {
  await change(deps.db, ctx, async (tx, log) => {
    const link = await linkOfUser(tx, ctx.orgId, actor.userId);
    await closeCodes(tx, ctx.orgId, actor.userId, deps.now());
    if (!link) return;
    await endLink(tx, link.id, by, deps.now());
    log.audit({
      action: 'whatsapp.unlinked',
      recordType: 'whatsapp_link',
      recordId: link.id,
      after: { by },
    });
  });
}

export async function chooseMessages(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  patch: { choice?: WhatsAppChoice | undefined; pausedUntil?: string | null | undefined },
): Promise<void> {
  await change(deps.db, ctx, async (tx, log) => {
    const link = await linkOfUser(tx, ctx.orgId, actor.userId);
    if (!link) throw notFound('linked phone');
    const set = {
      ...(patch.choice && { choice: patch.choice }),
      ...(patch.pausedUntil !== undefined && { pausedUntil: patch.pausedUntil }),
    };
    if (Object.keys(set).length === 0) return;
    await updateLink(tx, link.id, set);
    log.audit({
      action: 'whatsapp.choice_changed',
      recordType: 'whatsapp_link',
      recordId: link.id,
      before: { choice: link.choice, pausedUntil: link.pausedUntil },
      after: set,
    });
  });
}
