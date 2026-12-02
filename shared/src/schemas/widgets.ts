import { z } from 'zod';
import { defineEndpoint } from '../api/contract';
import { BANDS, CARD_SIZES, WIDGET_KEYS, WIDGETS } from '../widgets/definitions';
import { Id, Timestamp } from './common';

export const Tone = z.enum(['neutral', 'good', 'warning', 'danger']);
export type Tone = z.infer<typeof Tone>;

const Cell = z.union([z.string(), z.number(), z.boolean(), z.null()]);

/** One line of a widget: a task, a project, a person, a notification. */
export const WidgetRow = z.object({
  id: z.string(),
  title: z.string(),
  subtitle: z.string().nullable(),
  /** A path on the website that the row opens. */
  link: z.string().nullable(),
  tone: Tone,
  badges: z.array(z.object({ label: z.string(), tone: Tone })),
  /**
   * The heading the row sits under: the product line of its project. Rows of one group come next
   * to each other, the groups in order; null where the row belongs to no project.
   */
  group: z.object({ key: z.string(), name: z.string() }).nullable(),
  /** The values of the expanded table's columns, by column key. */
  cells: z.record(z.string(), Cell),
  /** What the viewer may do with the row now (action keys of the widget). */
  actions: z.array(z.string()),
  ref: z.object({
    taskId: Id.optional(),
    requestId: Id.optional(),
    projectId: Id.optional(),
    stepKey: z.string().optional(),
    notificationId: Id.optional(),
    userId: Id.optional(),
  }),
});
export type WidgetRow = z.infer<typeof WidgetRow>;

/** Where a number leads: a widget's panel, on a tab and with filters already set. */
export const WidgetOpens = z.object({
  widget: z.enum(WIDGET_KEYS),
  tab: z.string().optional(),
  filters: z.record(z.string(), z.string()).optional(),
});
export type WidgetOpens = z.infer<typeof WidgetOpens>;

export const WidgetCount = z.object({
  key: z.string(),
  /** Null where there is nothing to measure yet, such as a rate with no finished tasks. */
  value: z.number().nullable(),
  tone: Tone,
  /** The panel this number opens when pressed; null where it opens its own widget, unfiltered. */
  opens: WidgetOpens.nullable(),
});

/**
 * A widget's rows counted by group and by part, for a bar: the projects of each product line by
 * health. Null where the widget has none.
 */
export const WidgetBreakdown = z.array(
  z.object({
    key: z.string(),
    name: z.string(),
    parts: z.array(z.object({ key: z.string(), value: z.number().int(), tone: Tone })),
  }),
);
export type WidgetBreakdown = z.infer<typeof WidgetBreakdown>;

export const WidgetData = z.object({
  key: z.enum(WIDGET_KEYS),
  view: z.enum(['compact', 'expanded']),
  asOf: Timestamp,
  /** The headline numbers of the compact card. */
  counts: z.array(WidgetCount),
  /** The top few rows in the compact view; the whole tab in the expanded view. */
  rows: z.array(WidgetRow),
  tabs: z.array(z.object({ key: z.string(), count: z.number().int() })),
  tab: z.string().nullable(),
  /** Rows in the tab before the limit. */
  total: z.number().int(),
  breakdown: WidgetBreakdown.nullable(),
});
export type WidgetData = z.infer<typeof WidgetData>;

export const WidgetInfo = z.object({
  key: z.enum(WIDGET_KEYS),
  title: z.string(),
  band: z.enum(BANDS),
  sizes: z.array(z.enum(CARD_SIZES)),
  pinned: z.boolean(),
  unit: z.enum(['percent']).nullable(),
  tabs: z.array(z.string()),
  filters: z.array(z.string()),
  /** The values of its `show` filter: the parts a person can ask to see alone. */
  shows: z.array(z.string()),
  columns: z.array(z.string()),
  compactCells: z.array(z.string()),
  actions: z.array(z.string()),
  refreshOn: z.array(z.string()),
});

/** The filters a card can carry: the ones that narrow a subject without naming a project. */
export const PRESET_FILTERS = ['line', 'stage', 'health', 'due', 'kind'] as const;
export type PresetFilter = (typeof PRESET_FILTERS)[number];

/**
 * A card on a Dashboard: one widget at a size, under its own name where it has one, and narrowed
 * to a tab and filters where it shows only part of the widget (docs/dashboard-views.md#views).
 */
export const PlacedCard = z.object({
  id: z.string().min(1).max(60),
  widget: z.enum(WIDGET_KEYS),
  size: z.enum(CARD_SIZES),
  title: z.string().trim().min(1).max(60).optional(),
  tab: z.string().max(40).optional(),
  filters: z.partialRecord(z.enum(PRESET_FILTERS), z.string().max(80)).optional(),
});
export type PlacedCard = z.infer<typeof PlacedCard>;

export const WidgetKeyParams = z.object({ key: z.enum(WIDGET_KEYS) });

export const WidgetQuery = z.object({
  view: z.enum(['compact', 'expanded']).default('compact'),
  /** The size of the card that asks, in the compact view: it sets how many rows come back. */
  size: z.enum(CARD_SIZES).optional(),
  tab: z.string().max(40).optional(),
  'filter[project]': z.string().max(80).optional(),
  'filter[step]': z.string().max(10).optional(),
  'filter[kind]': z.string().max(40).optional(),
  'filter[due]': z.string().max(20).optional(),
  'filter[line]': z.string().max(80).optional(),
  'filter[stage]': z.string().max(10).optional(),
  'filter[health]': z.string().max(10).optional(),
  /** One part of the widget alone, named after the number that counts it. */
  'filter[show]': z.string().max(40).optional(),
});

export const listWidgets = defineEndpoint({
  id: 'widgets.list',
  method: 'GET',
  path: '/widgets',
  summary: 'My Dashboard: its cards in order, and the widgets I can open',
  auth: 'session',
  permission: 'widgets.read',
  aiTier: 'read',
  response: z.object({ cards: z.array(PlacedCard), widgets: z.array(WidgetInfo) }),
});

export const getWidget = defineEndpoint({
  id: 'widgets.get',
  method: 'GET',
  path: '/widgets/{key}',
  summary:
    "One widget's data, counting only what I may see. Compact for the card, expanded for the panel",
  auth: 'session',
  permission: 'widgets.read',
  aiTier: 'read',
  params: WidgetKeyParams,
  query: WidgetQuery,
  response: WidgetData,
});

/** The definitions as the API lists them. */
export const WIDGET_INFOS = WIDGETS.map((w) => ({
  key: w.key,
  title: w.title,
  band: w.band,
  sizes: [...w.sizes],
  pinned: w.pinned ?? false,
  unit: w.unit ?? null,
  tabs: [...w.tabs],
  filters: [...w.filters],
  shows: [...(w.shows ?? [])],
  columns: [...w.columns],
  compactCells: [...w.compactCells],
  actions: [...w.actions],
  refreshOn: [...w.refreshOn],
}));
