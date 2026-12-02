import {
  DEFAULT_VIEWS,
  DEFAULT_VIEW_KEY,
  PRESET_FILTERS,
  VIEW_OF_ROLE,
  WIDGETS,
  defaultViewOf,
  viewProblem,
  type CreateDashboardBody,
  type DashboardSetup,
  type DashboardView,
  type PlacedCard,
  type PresetFilter,
  type UpdateDashboardBody,
  type ViewProblem,
} from '@coal/shared';
import { and, asc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { change } from '../../core/db/change';
import type { Executor, Tx } from '../../core/db/client';
import type { AppDeps } from '../../core/deps';
import type { RequestContext } from '../../core/http/context';
import { notFound, validationFailed } from '../../core/http/errors';
import { listRoles } from '../org/service';
import { listProductLines } from '../rnd/service';
import { listActiveUsers } from '../users/service';
import { dashboardViewRoles, dashboardViews } from './tables';

type ViewRow = typeof dashboardViews.$inferSelect;

/**
 * Loads the views COAL starts with, and the roles that start with each. Safe to run on every
 * deploy: a starting view is put in only if it was never there, and a role is given a view only
 * with the view it starts with, so what the Dashboards page holds is never overwritten.
 */
export async function loadDashboardViews(ex: Executor, orgId: string): Promise<void> {
  const added = await ex
    .insert(dashboardViews)
    .values(
      DEFAULT_VIEWS.map((view) => ({
        orgId,
        name: view.name,
        cards: view.cards.map((card) => ({ ...card })),
        isDefault: view.key === DEFAULT_VIEW_KEY,
        seedKey: view.key,
      })),
    )
    .onConflictDoNothing()
    .returning({ id: dashboardViews.id, seedKey: dashboardViews.seedKey });
  const idOf = new Map(added.map((row) => [row.seedKey, row.id]));
  const rows = Object.entries(VIEW_OF_ROLE).flatMap(([roleKey, viewKey]) => {
    const viewId = idOf.get(viewKey);
    // The default view needs no row: it is what a role without one gets.
    return viewId && viewKey !== DEFAULT_VIEW_KEY ? [{ orgId, roleKey, viewId }] : [];
  });
  if (rows.length > 0) await ex.insert(dashboardViewRoles).values(rows).onConflictDoNothing();
}

/**
 * The cards of the view a role gets: its own, or the default view. Before any view is loaded (a
 * database that was never seeded), the views in code stand in.
 */
export async function cardsOfRole(
  ex: Executor,
  orgId: string,
  roleKey: string,
): Promise<readonly PlacedCard[]> {
  const [own] = await ex
    .select({ cards: dashboardViews.cards })
    .from(dashboardViewRoles)
    .innerJoin(dashboardViews, eq(dashboardViews.id, dashboardViewRoles.viewId))
    .where(
      and(
        eq(dashboardViewRoles.orgId, orgId),
        eq(dashboardViewRoles.roleKey, roleKey),
        isNull(dashboardViews.retiredAt),
      ),
    );
  if (own) return own.cards;
  const [fallback] = await ex
    .select({ cards: dashboardViews.cards })
    .from(dashboardViews)
    .where(and(eq(dashboardViews.orgId, orgId), eq(dashboardViews.isDefault, true)));
  return fallback?.cards ?? defaultViewOf(roleKey).cards;
}

/** The roles a view can be given to, with how many people hold each. The admin is nobody's colleague. */
async function rolesWithPeople(ex: Executor, orgId: string) {
  const [roles, people] = await Promise.all([listRoles(ex, orgId), listActiveUsers(ex, orgId)]);
  return roles
    .filter((role) => role.key !== 'admin')
    .map((role) => ({
      key: role.key,
      name: role.name,
      people: people.filter((person) => person.roleKey === role.key).length,
    }));
}

async function presentViews(
  ex: Executor,
  orgId: string,
  rows: ViewRow[],
): Promise<DashboardView[]> {
  const [roles, assigned] = await Promise.all([
    rolesWithPeople(ex, orgId),
    ex
      .select({ roleKey: dashboardViewRoles.roleKey, viewId: dashboardViewRoles.viewId })
      .from(dashboardViewRoles)
      .where(eq(dashboardViewRoles.orgId, orgId)),
  ]);
  const viewOf = new Map(assigned.map((row) => [row.roleKey, row.viewId]));
  return rows.map((row) => {
    const mine = row.retiredAt
      ? []
      : roles.filter((role) =>
          row.isDefault ? !viewOf.has(role.key) : viewOf.get(role.key) === row.id,
        );
    return {
      id: row.id,
      name: row.name,
      cards: row.cards,
      isDefault: row.isDefault,
      retired: row.retiredAt !== null,
      roles: mine.map((role) => role.key),
      people: mine.reduce((sum, role) => sum + role.people, 0),
    };
  });
}

const allViews = (ex: Executor, orgId: string): Promise<ViewRow[]> =>
  ex
    .select()
    .from(dashboardViews)
    .where(eq(dashboardViews.orgId, orgId))
    // The default view last: it is "everyone else".
    .orderBy(asc(dashboardViews.isDefault), asc(dashboardViews.createdAt), asc(dashboardViews.id));

/** Everything the Dashboards page shows: the views, the roles, and what a card can be made of. */
export async function dashboardSetup(ex: Executor, orgId: string): Promise<DashboardSetup> {
  const rows = await allViews(ex, orgId);
  return {
    views: await presentViews(ex, orgId, rows),
    roles: await rolesWithPeople(ex, orgId),
    widgets: WIDGETS.map((widget) => ({
      key: widget.key,
      title: widget.title,
      band: widget.band,
      audience: widget.audience,
      sizes: [...widget.sizes],
      pinned: widget.pinned ?? false,
      tabs: [...widget.tabs],
      filters: PRESET_FILTERS.filter((filter: PresetFilter) => widget.filters.includes(filter)),
    })),
  };
}

const PROBLEM_TEXT: Record<ViewProblem, string> = {
  unknown_widget: "One of the cards is of a widget COAL doesn't have.",
  size_not_offered: "One of the cards has a size its widget doesn't come in.",
  tab_not_offered: "One of the cards shows a tab its widget doesn't have.",
  filter_not_offered: "One of the cards is narrowed by something its widget doesn't offer.",
  filter_value_unknown: "One of the cards is narrowed to something that doesn't exist.",
  narrowed_needs_name:
    'A card that shows only part of a widget needs a name that says what it shows.',
  pinned_as_it_is: "My work is the same for everyone: it keeps its name and isn't narrowed.",
  duplicate_card: 'Two of the cards are the same card.',
  pinned_missing: "My work comes first on every Dashboard and can't be taken off.",
};

async function checkCards(tx: Tx, orgId: string, cards: PlacedCard[]) {
  const problem = viewProblem(cards);
  if (problem) throw validationFailed(PROBLEM_TEXT[problem], 'cards');
  // A card for one product line names one of Jayon's, by its code.
  const lines = cards.flatMap((card) => (card.filters?.line ? [card.filters.line] : []));
  if (lines.length === 0) return;
  const known = new Set((await listProductLines(tx, orgId)).map((line) => line.code));
  if (!lines.every((code) => known.has(code))) {
    throw validationFailed(PROBLEM_TEXT.filter_value_unknown, 'cards');
  }
}

async function checkName(tx: Tx, orgId: string, name: string, exceptId: string | null) {
  const others = await tx
    .select({ id: dashboardViews.id })
    .from(dashboardViews)
    .where(
      and(
        eq(dashboardViews.orgId, orgId),
        isNull(dashboardViews.retiredAt),
        sql`lower(${dashboardViews.name}) = lower(${name})`,
      ),
    );
  if (others.some((other) => other.id !== exceptId)) {
    throw validationFailed(`Another Dashboard is already called "${name}".`, 'name');
  }
}

async function checkRoles(tx: Tx, orgId: string, keys: string[]) {
  const known = new Set((await rolesWithPeople(tx, orgId)).map((role) => role.key));
  const unknown = keys.filter((key) => !known.has(key));
  if (unknown.length > 0) {
    throw validationFailed(`There is no such role: ${unknown.join(', ')}.`, 'roles');
  }
}

/**
 * Gives a view to exactly these roles. Each role leaves the view it had; a role this view had and
 * is no longer given goes back to the default view. Giving a role to the default view is taking
 * away its own.
 */
async function giveToRoles(tx: Tx, orgId: string, view: ViewRow, keys: string[]) {
  const roles = [...new Set(keys)];
  if (view.isDefault) {
    if (roles.length > 0) {
      await tx
        .delete(dashboardViewRoles)
        .where(
          and(eq(dashboardViewRoles.orgId, orgId), inArray(dashboardViewRoles.roleKey, roles)),
        );
    }
    return;
  }
  await tx
    .delete(dashboardViewRoles)
    .where(
      and(
        eq(dashboardViewRoles.orgId, orgId),
        eq(dashboardViewRoles.viewId, view.id),
        ...(roles.length > 0 ? [notInArray(dashboardViewRoles.roleKey, roles)] : []),
      ),
    );
  if (roles.length === 0) return;
  await tx
    .insert(dashboardViewRoles)
    .values(roles.map((roleKey) => ({ orgId, roleKey, viewId: view.id })))
    .onConflictDoUpdate({
      target: [dashboardViewRoles.orgId, dashboardViewRoles.roleKey],
      set: { viewId: view.id },
    });
}

const rolesOf = async (tx: Tx, orgId: string, view: ViewRow) =>
  (await presentViews(tx, orgId, [view]))[0] as DashboardView;

const factsOf = (view: DashboardView) => ({
  name: view.name,
  cards: view.cards,
  roles: view.roles,
  retired: view.retired,
});

export async function createView(
  deps: AppDeps,
  ctx: RequestContext,
  body: CreateDashboardBody,
): Promise<DashboardView> {
  const { orgId } = ctx;
  return change(deps.db, ctx, async (tx, log) => {
    await checkCards(tx, orgId, body.cards);
    await checkName(tx, orgId, body.name, null);
    await checkRoles(tx, orgId, body.roles);
    const [row] = await tx
      .insert(dashboardViews)
      .values({ orgId, name: body.name, cards: body.cards })
      .returning();
    const view = row as ViewRow;
    await giveToRoles(tx, orgId, view, body.roles);
    const after = await rolesOf(tx, orgId, view);
    log.audit({
      action: 'dashboard_view.added',
      recordType: 'dashboard_view',
      recordId: view.id,
      after: factsOf(after),
    });
    log.event({ type: 'dashboard_view.changed', payload: { viewId: view.id } });
    return after;
  });
}

/**
 * Changes a view. Everyone who has it sees the change at once: open Dashboards are told to fetch
 * their cards again. A view is never deleted, only taken off the list, and the default view can't
 * be, since every role without a view of its own gets it.
 */
export async function updateView(
  deps: AppDeps,
  ctx: RequestContext,
  id: string,
  body: UpdateDashboardBody,
): Promise<DashboardView> {
  const { orgId } = ctx;
  return change(deps.db, ctx, async (tx, log) => {
    const [found] = await tx
      .select()
      .from(dashboardViews)
      .where(and(eq(dashboardViews.orgId, orgId), eq(dashboardViews.id, id)))
      .for('update');
    if (!found) throw notFound('Dashboard');
    const before = await rolesOf(tx, orgId, found);

    if (body.retired && found.isDefault) {
      throw validationFailed(
        "Every role without a Dashboard of its own gets this one, so it can't be taken off.",
        'retired',
      );
    }
    const retiredAt =
      body.retired === undefined
        ? found.retiredAt
        : body.retired
          ? (found.retiredAt ?? new Date())
          : null;
    const name = body.name ?? found.name;
    const cards = body.cards ?? found.cards;
    // A view being taken off the list is not checked: whatever is wrong with it no longer matters.
    if (!retiredAt) {
      await checkCards(tx, orgId, cards);
      await checkName(tx, orgId, name, id);
    }
    const [updated] = await tx
      .update(dashboardViews)
      .set({ name, cards, retiredAt })
      .where(eq(dashboardViews.id, id))
      .returning();
    const view = updated as ViewRow;
    if (retiredAt) {
      // Its roles go back to the default view.
      await giveToRoles(tx, orgId, view, []);
    } else if (body.roles) {
      await checkRoles(tx, orgId, body.roles);
      await giveToRoles(tx, orgId, view, body.roles);
    }
    const after = await rolesOf(tx, orgId, view);
    log.audit({
      action: 'dashboard_view.changed',
      recordType: 'dashboard_view',
      recordId: id,
      before: factsOf(before),
      after: factsOf(after),
    });
    log.event({ type: 'dashboard_view.changed', payload: { viewId: id } });
    return after;
  });
}
