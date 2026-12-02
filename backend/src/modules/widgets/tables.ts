import { sql } from 'drizzle-orm';
import {
  boolean,
  jsonb,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { PlacedCard } from '@coal/shared';
import { idColumn, orgIdColumn, timestamps, timestamptz } from '../../core/db/columns';

/**
 * A Dashboard view: a named, ordered list of cards (docs/dashboard-views.md#views). The admin
 * keeps them on the Dashboards page. A view says what is shown, never what a person may see.
 */
export const dashboardViews = pgTable(
  'dashboard_views',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    name: text('name').notNull(),
    cards: jsonb('cards').$type<PlacedCard[]>().notNull(),
    /** The view of every role that has no row in `dashboard_view_roles`. Exactly one per organisation. */
    isDefault: boolean('is_default').notNull().default(false),
    /**
     * Set for a view COAL started with. It is put in once: a view that was changed or taken off
     * the list is never put back or overwritten by a deploy.
     */
    seedKey: text('seed_key'),
    /** Taken off the list. Nobody gets it; it can be put back. */
    retiredAt: timestamptz('retired_at'),
    ...timestamps(),
  },
  (t) => [
    unique('dashboard_views_org_seed').on(t.orgId, t.seedKey),
    uniqueIndex('dashboard_views_one_default')
      .on(t.orgId)
      .where(sql`${t.isDefault}`),
  ],
);

/** The view a role gets. A role with no row gets the default view. */
export const dashboardViewRoles = pgTable(
  'dashboard_view_roles',
  {
    orgId: orgIdColumn(),
    roleKey: text('role_key').notNull(),
    viewId: uuid('view_id')
      .notNull()
      .references(() => dashboardViews.id),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.roleKey] })],
);
