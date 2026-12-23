import type { Phone, PhoneMessage, PhoneSendBody } from '@coal/shared';
import type { AppDeps } from '../../core/deps';
import type { Actor } from '../../core/http/context';
import { AppError, notFound, validationFailed } from '../../core/http/errors';
import { newId } from '../../core/db/columns';
import { linkOfPhone, updateLink } from './links';
import { chatOfPhone, findMessage, windowOpen, WINDOW_MS, type MessageRow } from './messages';
import { madeUpPhoneOf, type WhatsAppProvider } from './provider';
import { handlePhone, isTyping, keepArrived } from './receive';
import { noteFailure } from './talk';

/**
 * The made-up phone (docs/whatsapp.md#phase-1-build-it): a page of COAL that stands in for a
 * person's WhatsApp. What it sends goes in where WhatsApp's own messages will, so what is tried
 * here is what a real phone will do. Only where COAL is set to use made-up phones.
 */
function madeUp(deps: AppDeps): WhatsAppProvider {
  if (deps.whatsapp?.name !== 'made_up') throw notFound('made-up phone');
  return deps.whatsapp;
}

const shown = (row: MessageRow): PhoneMessage => ({
  id: row.id,
  direction: row.direction,
  message: row.message,
  text: row.inbound?.text ?? null,
  forwarded: row.inbound?.forwarded ?? false,
  replyTo: row.replyTo,
  at: (row.sentAt ?? row.createdAt).toISOString(),
});

export async function phoneOf(deps: AppDeps, actor: Actor): Promise<Phone> {
  const provider = madeUp(deps);
  const { orgId } = deps.config;
  const waUserId = madeUpPhoneOf(actor.userId);
  const [link, rows, typing] = await Promise.all([
    linkOfPhone(deps.db, orgId, waUserId),
    chatOfPhone(deps.db, orgId, waUserId),
    isTyping(deps, waUserId),
  ]);
  return {
    number: provider.number,
    linked: link !== null,
    typing,
    windowOpen: windowOpen(link?.lastInAt ?? null, deps.now()),
    messages: rows.map(shown),
  };
}

/** What a button of a message says, so that pressing it reads as an answer. Only a button that is on it. */
function titleOf(row: MessageRow | null, buttonId: string): string {
  const m = row?.direction === 'out' ? row.message : null;
  const options =
    m?.type === 'buttons'
      ? m.buttons
      : m?.type === 'list'
        ? m.rows
        : m?.type === 'template'
          ? [m.button]
          : [];
  const option = options.find((o) => o.id === buttonId);
  if (!option) throw validationFailed('That message has no such button.', 'tap.buttonId');
  return option.title;
}

/** Sends from the made-up phone. The answer is made in the background and read with the phone. */
export async function sendFromMadeUpPhone(
  deps: AppDeps,
  actor: Actor,
  body: PhoneSendBody,
): Promise<Phone> {
  madeUp(deps);
  const { orgId } = deps.config;
  const waUserId = madeUpPhoneOf(actor.userId);
  const onPhone = async (id: string) => {
    const row = await findMessage(deps.db, orgId, id);
    if (row?.waUserId !== waUserId) throw notFound('message on this phone');
    return row;
  };
  if ('tap' in body) {
    const row = await onPhone(body.tap.messageId);
    await keepArrived(deps, {
      waUserId,
      phone: null,
      externalId: `made-up:${newId()}`,
      inbound: {
        text: titleOf(row, body.tap.buttonId),
        tap: body.tap.buttonId,
        forwarded: false,
        other: null,
      },
      replyTo: row.id,
    });
  } else {
    const replyTo = body.replyTo ? (await onPhone(body.replyTo)).id : null;
    await keepArrived(deps, {
      waUserId,
      phone: null,
      externalId: `made-up:${newId()}`,
      inbound: { text: body.text, tap: null, forwarded: body.forwarded, other: null },
      replyTo,
    });
  }
  void handlePhone(deps, waUserId).catch((error: unknown) =>
    noteFailure('handling a phone', error),
  );
  return phoneOf(deps, actor);
}

/** Pretends that a day passed since the person last wrote: COAL may then send only its approved messages. */
export async function passADay(deps: AppDeps, actor: Actor): Promise<Phone> {
  madeUp(deps);
  const link = await linkOfPhone(deps.db, deps.config.orgId, madeUpPhoneOf(actor.userId));
  if (!link) throw new AppError(409, 'ALREADY_DONE', 'Link the phone first.');
  await updateLink(deps.db, link.id, {
    lastInAt: new Date(deps.now().getTime() - WINDOW_MS - 60_000),
  });
  return phoneOf(deps, actor);
}
