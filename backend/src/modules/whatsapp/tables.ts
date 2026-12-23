import type { AlertTopic, WaMessage, WaTemplateKey, WHATSAPP_CHOICES } from '@coal/shared';
import { sql } from 'drizzle-orm';
import { date, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { idColumn, orgIdColumn, timestamps, timestamptz } from '../../core/db/columns';
import { users } from '../users/tables';
import type { Flow } from './flow';

/**
 * COAL on WhatsApp (docs/data-model.md#whatsapp). A linked phone, by WhatsApp's hidden id for the
 * person. An ended link keeps its row, so it is known who had which phone when.
 */
export const whatsappLinks = pgTable(
  'whatsapp_links',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    waUserId: text('wa_user_id').notNull(),
    /** Left out by WhatsApp for a person with a username. */
    phone: text('phone'),
    choice: text('choice').$type<(typeof WHATSAPP_CHOICES)[number]>().notNull().default('all'),
    /** Nothing is sent before this day. */
    pausedUntil: date('paused_until', { mode: 'string' }),
    /** The person's last message: COAL may write freely for 24 hours after it. */
    lastInAt: timestamptz('last_in_at'),
    /** The conversation with the assistant that is going on. */
    chatId: uuid('chat_id'),
    /** What COAL has asked and waits to hear: a reason, a date, a name. */
    flow: jsonb('flow').$type<Flow>(),
    linkedAt: timestamptz('linked_at').notNull(),
    endedAt: timestamptz('ended_at'),
    endedBy: text('ended_by', { enum: ['person', 'stop', 'account', 'replaced'] }),
    ...timestamps(),
  },
  (t) => [
    // One phone for a person, and one person for a phone.
    uniqueIndex('whatsapp_links_user')
      .on(t.orgId, t.userId)
      .where(sql`${t.endedAt} is null`),
    uniqueIndex('whatsapp_links_phone')
      .on(t.orgId, t.waUserId)
      .where(sql`${t.endedAt} is null`),
  ],
);

/** A one-time code that links a phone: made on the website, sent by the phone, confirmed on the website. */
export const whatsappCodes = pgTable(
  'whatsapp_codes',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    codeHash: text('code_hash').notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
    /** The phone that sent it, waiting for the person to say it is theirs. */
    waUserId: text('wa_user_id'),
    phone: text('phone'),
    /** Confirmed, replaced by a newer code, or given up. */
    closedAt: timestamptz('closed_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('whatsapp_codes_hash').on(t.orgId, t.codeHash),
    uniqueIndex('whatsapp_codes_open')
      .on(t.orgId, t.userId)
      .where(sql`${t.closedAt} is null`),
  ],
);

/** What the person sent, as COAL needs it. */
export interface Inbound {
  /** Typed, or the words of the button pressed. */
  text: string | null;
  /** The button or row pressed. */
  tap: string | null;
  /** Sent on from another chat: words that aren't the person's own. */
  forwarded: boolean;
  /** Anything else: a sticker, a photo, a voice note. */
  other: string | null;
}

/** What a message was about, so a reply to it is understood. */
export interface MessageAbout {
  projectId?: string | null;
  stepKey?: string | null;
  taskId?: string | null;
  /** What it told: when it had to wait, it is made again from these, as things stand then. */
  alertIds?: string[];
  summaryIds?: string[];
  late?: true;
  /** The approved message to send in its place when COAL may not write freely. */
  knock?: { template: WaTemplateKey; params: string[] };
  /** The rest of a long answer, behind "Tell me more". */
  rest?: string;
  /** The words of each option, by its id, where the option stands for something said. */
  says?: Record<string, string>;
}

/**
 * Every message, both ways. A message to a person is kept first and sent after, so none is lost
 * when WhatsApp can't be reached; one from a person counts once however often it arrives.
 */
export const whatsappMessages = pgTable(
  'whatsapp_messages',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    /** Empty for a phone nobody has linked. */
    userId: uuid('user_id').references(() => users.id),
    waUserId: text('wa_user_id').notNull(),
    /** The number it came from, when WhatsApp gives it: kept with a code until the phone is linked. */
    phone: text('phone'),
    direction: text('direction', { enum: ['in', 'out'] }).notNull(),
    /** WhatsApp's id for it. */
    externalId: text('external_id'),
    message: jsonb('message').$type<WaMessage>(),
    inbound: jsonb('inbound').$type<Inbound>(),
    /** Why COAL sent it: an answer, or something COAL started. `knock`: the approved message that opens the 24 hours. */
    purpose: text('purpose', { enum: ['answer', 'new_work', 'alert', 'summary', 'knock'] }),
    /**
     * Out: `waiting` to be sent, `sending`, `held` until the person writes (24 hours have passed),
     * `sent`, `failed`, or `dropped`. In: `received`, then `handled`.
     */
    status: text('status', {
      enum: ['waiting', 'sending', 'held', 'sent', 'failed', 'dropped', 'received', 'handled'],
    }).notNull(),
    about: jsonb('about').$type<MessageAbout>().notNull().default({}),
    /** The message it answers. */
    replyTo: uuid('reply_to'),
    /** Stops the same summary or reminder going twice. */
    dedupeKey: text('dedupe_key'),
    attempts: integer('attempts').notNull().default(0),
    error: text('error'),
    createdAt: timestamptz('created_at').notNull(),
    sentAt: timestamptz('sent_at'),
  },
  (t) => [
    index('whatsapp_messages_phone').on(t.orgId, t.waUserId, t.createdAt),
    index('whatsapp_messages_to_do')
      .on(t.orgId, t.status)
      .where(sql`${t.status} in ('waiting', 'sending', 'held', 'received')`),
    uniqueIndex('whatsapp_messages_external')
      .on(t.orgId, t.externalId)
      .where(sql`${t.externalId} is not null`),
    uniqueIndex('whatsapp_messages_dedupe')
      .on(t.userId, t.dedupeKey)
      .where(sql`${t.dedupeKey} is not null`),
  ],
);

/** One message is being handled for a phone at a time: that it is, and until when at most. */
export const whatsappBusy = pgTable(
  'whatsapp_busy',
  {
    orgId: orgIdColumn(),
    waUserId: text('wa_user_id').notNull(),
    until: timestamptz('until').notNull(),
  },
  (t) => [uniqueIndex('whatsapp_busy_phone').on(t.orgId, t.waUserId)],
);

/**
 * A notification on its way to a linked phone: told at once, or in the next summary. What stays in
 * the bell has no row.
 */
export const whatsappAlerts = pgTable(
  'whatsapp_alerts',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    notificationId: uuid('notification_id').notNull(),
    topic: text('topic').$type<AlertTopic>().notNull(),
    /** Things that happened together, which are told as one. */
    together: text('together').notNull(),
    delivery: text('delivery', { enum: ['now', 'summary'] }).notNull(),
    /** `dropped`: no longer true when its turn came, or the person paused. */
    status: text('status', { enum: ['waiting', 'told', 'dropped'] })
      .notNull()
      .default('waiting'),
    createdAt: timestamptz('created_at').notNull(),
    closedAt: timestamptz('closed_at'),
  },
  (t) => [
    uniqueIndex('whatsapp_alerts_notification').on(t.notificationId),
    index('whatsapp_alerts_waiting')
      .on(t.orgId, t.userId)
      .where(sql`${t.status} = 'waiting'`),
  ],
);
