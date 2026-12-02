/**
 * Dashboard views (docs/dashboard-views.md#views): a view is a named, ordered list of cards, and each
 * role has one. A view says what is shown; it never decides what a person may see, which every
 * widget works out for itself.
 */
import { TASK_KINDS } from '../rules/tasks';
import { PRESET_FILTERS, type PlacedCard, type PresetFilter } from '../schemas/widgets';
import { WIDGETS, widgetByKey, type CardSize, type WidgetKey } from './definitions';

export interface DashboardViewSeed {
  key: string;
  name: string;
  cards: readonly PlacedCard[];
}

const card = (widget: WidgetKey, size: CardSize): PlacedCard => ({ id: widget, widget, size });

/** The views COAL starts with. The admin changes them on the Dashboards page. */
export const DEFAULT_VIEWS = [
  {
    key: 'leadership',
    name: 'Leadership',
    cards: [
      card('my-work', 'list'),
      card('pipeline', 'list'),
      card('delays-risks', 'number'),
      card('upcoming-checkpoints', 'number'),
      card('how-its-going', 'number'),
    ],
  },
  {
    key: 'department-head',
    name: 'Department head',
    cards: [
      card('my-work', 'list'),
      card('pipeline', 'board'),
      card('team-workload', 'number'),
      card('delays-risks', 'number'),
      card('upcoming-checkpoints', 'number'),
      card('coming-up', 'number'),
      card('how-its-going', 'number'),
    ],
  },
  {
    key: 'lead',
    name: 'Lead',
    cards: [
      card('my-work', 'list'),
      card('my-projects', 'list'),
      card('team-workload', 'number'),
      card('upcoming-checkpoints', 'number'),
      card('coming-up', 'number'),
      card('how-its-going', 'number'),
    ],
  },
  {
    key: 'team-member',
    name: 'Team member',
    cards: [
      card('my-work', 'list'),
      card('my-projects', 'list'),
      // Left off the page of anyone with nobody below them (the widget's audience).
      card('team-workload', 'number'),
      card('coming-up', 'number'),
      card('how-its-going', 'number'),
    ],
  },
  {
    key: 'outside',
    name: 'Outside R&D',
    cards: [card('my-work', 'list')],
  },
] as const satisfies readonly DashboardViewSeed[];

export type DefaultViewKey = (typeof DEFAULT_VIEWS)[number]['key'];

/** The view of anyone whose role is not listed below. */
export const DEFAULT_VIEW_KEY: DefaultViewKey = 'team-member';

/** Which view each role starts with. */
export const VIEW_OF_ROLE: Readonly<Record<string, DefaultViewKey>> = {
  board: 'leadership',
  vp: 'leadership',
  rd_head: 'department-head',
  rd_lead: 'lead',
  company_qa: 'outside',
  quality_control: 'outside',
  production: 'outside',
  marketing: 'outside',
};

export function defaultViewOf(roleKey: string): DashboardViewSeed {
  const key = VIEW_OF_ROLE[roleKey] ?? DEFAULT_VIEW_KEY;
  return DEFAULT_VIEWS.find((v) => v.key === key) as DashboardViewSeed;
}

export type CardProblem =
  | 'unknown_widget'
  | 'size_not_offered'
  | 'tab_not_offered'
  | 'filter_not_offered'
  | 'filter_value_unknown'
  | 'narrowed_needs_name'
  | 'pinned_as_it_is';

/**
 * What a card's filter may be set to. A product line is one of Jayon's, which only the backend
 * knows, so it is checked there.
 */
export const PRESET_VALUES: Readonly<Partial<Record<PresetFilter, readonly string[]>>> = {
  stage: ['1', '2', '3', '4', '5', '6'],
  health: ['green', 'amber', 'red'],
  due: ['overdue', 'week', 'later', 'none'],
  kind: TASK_KINDS,
};

/** Does the card show only part of its widget: one tab, or what its filters leave? */
export const isNarrowed = (c: Pick<PlacedCard, 'tab' | 'filters'>): boolean =>
  c.tab !== undefined || Object.keys(c.filters ?? {}).length > 0;

/**
 * What is wrong with a card, or null. A card may only use what its widget offers: one of its
 * sizes, one of its tabs, and those of its filters that narrow without naming a project. A card
 * that shows only part of its widget has a name of its own, so its name says what it shows.
 */
export function cardProblem(c: PlacedCard): CardProblem | null {
  const widget = widgetByKey(c.widget);
  if (!widget) return 'unknown_widget';
  if (!widget.sizes.includes(c.size)) return 'size_not_offered';
  const filters = Object.keys(c.filters ?? {});
  // The pinned widget is the same for everyone: it has no other name and is never narrowed.
  if (widget.pinned && (c.title !== undefined || c.tab !== undefined || filters.length > 0)) {
    return 'pinned_as_it_is';
  }
  if (c.tab !== undefined && !widget.tabs.includes(c.tab)) return 'tab_not_offered';
  const offered = (f: string) =>
    widget.filters.includes(f) && PRESET_FILTERS.includes(f as PresetFilter);
  if (!filters.every(offered)) return 'filter_not_offered';
  for (const [name, value] of Object.entries(c.filters ?? {})) {
    const values = PRESET_VALUES[name as PresetFilter];
    if (values && !values.includes(value)) return 'filter_value_unknown';
  }
  if (isNarrowed(c) && !c.title) return 'narrowed_needs_name';
  return null;
}

export type ViewProblem = CardProblem | 'duplicate_card' | 'pinned_missing';

/** What is wrong with a view's cards as a whole, or null. */
export function viewProblem(cards: readonly PlacedCard[]): ViewProblem | null {
  for (const c of cards) {
    const problem = cardProblem(c);
    if (problem) return problem;
  }
  if (new Set(cards.map((c) => c.id)).size !== cards.length) return 'duplicate_card';
  const pinned = WIDGETS.filter((w) => w.pinned);
  for (const [index, widget] of pinned.entries()) {
    const at = cards.filter((c) => c.widget === widget.key);
    if (at.length !== 1 || cards[index]?.widget !== widget.key) return 'pinned_missing';
  }
  return null;
}

/**
 * The cards of a view as one person sees them: the cards whose widget has something for them
 * (`matches`), in order, with the pinned widgets first whatever the view says. A card that is no
 * longer valid, because a widget changed after the view was saved, is left out instead of failing.
 */
export function resolveCards(
  cards: readonly PlacedCard[],
  matches: (widget: WidgetKey) => boolean,
): PlacedCard[] {
  const pinned = WIDGETS.filter((w) => w.pinned && matches(w.key));
  const shown = cards.filter(
    (c) => !cardProblem(c) && !widgetByKey(c.widget)?.pinned && matches(c.widget),
  );
  return [
    ...pinned.map((w) => ({ id: w.key, widget: w.key, size: w.sizes[0] as CardSize })),
    ...shown.map((c) => ({ ...c })),
  ];
}
