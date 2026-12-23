import type { NotificationTopic } from '@coal/shared';
import { sql } from 'drizzle-orm';
import { index, jsonb, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { idColumn, orgIdColumn, timestamptz } from '../../core/db/columns';

/** The records a notification is about, for a channel that shows more than its words. */
export interface NotificationAbout {
  taskId?: string | undefined;
  documentId?: string | undefined;
  deviationId?: string | undefined;
  /** Who reminded the signers. */
  remindedBy?: string | undefined;
}

/** Work messages and alerts (docs/data-model.md#notifications-and-platform). In-app for now. */
export const notifications = pgTable(
  'notifications',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    userId: uuid('user_id').notNull(),
    kind: text('kind', { enum: ['work_message', 'reminder', 'escalation', 'alert'] }).notNull(),
    eventType: text('event_type').notNull(),
    /** What it is about, as a channel outside COAL sorts it (docs/whatsapp-messages.md). */
    topic: text('topic').$type<NotificationTopic>().notNull().default('other'),
    about: jsonb('about').$type<NotificationAbout>().notNull().default({}),
    title: text('title').notNull(),
    body: text('body').notNull(),
    /** A path on the website. */
    link: text('link'),
    projectId: uuid('project_id'),
    stepKey: text('step_key'),
    channels: jsonb('channels').$type<string[]>().notNull().default(['in_app']),
    /** Stops the same reminder going to the same person twice. */
    dedupeKey: text('dedupe_key'),
    sentAt: timestamptz('sent_at').notNull().defaultNow(),
    readAt: timestamptz('read_at'),
  },
  (t) => [
    index('notifications_user').on(t.userId, t.sentAt),
    uniqueIndex('notifications_dedupe')
      .on(t.userId, t.dedupeKey)
      .where(sql`${t.dedupeKey} is not null`),
  ],
);
