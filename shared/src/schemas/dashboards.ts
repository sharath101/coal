import { z } from 'zod';
import { defineEndpoint } from '../api/contract';
import { AUDIENCES, BANDS, CARD_SIZES, WIDGET_KEYS } from '../widgets/definitions';
import { Id, IdParams } from './common';
import { PRESET_FILTERS, PlacedCard } from './widgets';

/**
 * Setting up Dashboards (docs/dashboard-views.md#the-dashboards-page): the views, the roles that
 * get each, and the widgets a card can be made of. The admin's, and never the assistant's.
 */
export const ViewName = z.string().trim().min(2).max(60);
const ViewCards = z.array(PlacedCard).min(1).max(24);
const RoleKeys = z.array(z.string().min(1).max(60)).max(200);

export const DashboardView = z.object({
  id: Id,
  name: z.string(),
  cards: z.array(PlacedCard),
  /** The view of every role that has no other. There is always one, and it can't be taken off. */
  isDefault: z.boolean(),
  /** Taken off the list: nobody gets it, and it can be put back. */
  retired: z.boolean(),
  /** The roles that get it now. For the default view: every role with no view of its own. */
  roles: z.array(z.string()),
  /** How many people that is. */
  people: z.number().int(),
});
export type DashboardView = z.infer<typeof DashboardView>;

/** A role, with how many people hold it: what a change to its view touches. */
export const DashboardRole = z.object({
  key: z.string(),
  name: z.string(),
  people: z.number().int(),
});
export type DashboardRole = z.infer<typeof DashboardRole>;

/** A widget as the Dashboards page offers it: what a card of it can be. */
export const CatalogueWidget = z.object({
  key: z.enum(WIDGET_KEYS),
  title: z.string(),
  band: z.enum(BANDS),
  audience: z.enum(AUDIENCES),
  sizes: z.array(z.enum(CARD_SIZES)),
  pinned: z.boolean(),
  tabs: z.array(z.string()),
  /** The filters a card of it may be narrowed by. */
  filters: z.array(z.enum(PRESET_FILTERS)),
});
export type CatalogueWidget = z.infer<typeof CatalogueWidget>;

export const DashboardSetup = z.object({
  views: z.array(DashboardView),
  roles: z.array(DashboardRole),
  widgets: z.array(CatalogueWidget),
});
export type DashboardSetup = z.infer<typeof DashboardSetup>;

export const listDashboards = defineEndpoint({
  id: 'dashboards.list',
  method: 'GET',
  path: '/dashboards',
  summary:
    'The Dashboards as they are set up: each view with its cards and the roles that get it, every role with how many people hold it, and the widgets a card can be made of',
  auth: 'session',
  permission: 'dashboards.read',
  aiTier: 'none',
  response: DashboardSetup,
});

export const CreateDashboardBody = z.object({
  name: ViewName,
  cards: ViewCards,
  /** The roles that get it from now on. Each leaves the view it had. */
  roles: RoleKeys.default([]),
});
export type CreateDashboardBody = z.infer<typeof CreateDashboardBody>;

export const createDashboard = defineEndpoint({
  id: 'dashboards.create',
  method: 'POST',
  path: '/dashboards',
  summary: 'Add a Dashboard: a named, ordered list of cards, and the roles that get it',
  auth: 'session',
  permission: 'dashboards.write',
  // What people see when they open COAL is for the admin to set, on the page.
  aiTier: 'never',
  body: CreateDashboardBody,
  response: DashboardView,
  status: 201,
});

/** Only what is sent changes. */
export const UpdateDashboardBody = z.object({
  name: ViewName.optional(),
  cards: ViewCards.optional(),
  /** The roles that get it from now on: a role left out goes back to the default view. */
  roles: RoleKeys.optional(),
  /** `true` takes it off the list (its roles go back to the default view); `false` puts it back. */
  retired: z.boolean().optional(),
});
export type UpdateDashboardBody = z.infer<typeof UpdateDashboardBody>;

export const updateDashboard = defineEndpoint({
  id: 'dashboards.update',
  method: 'PATCH',
  path: '/dashboards/{id}',
  summary:
    'Change a Dashboard: its name, its cards, the roles that get it, or take it off the list. Everyone who has it sees the change at once',
  auth: 'session',
  permission: 'dashboards.write',
  aiTier: 'never',
  params: IdParams,
  body: UpdateDashboardBody,
  response: DashboardView,
});
