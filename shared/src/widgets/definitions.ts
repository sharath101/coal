/**
 * The widgets (docs/dashboard.md#widgets). Each is defined here, so the website, and later the
 * mobile app, draw the same thing. Each department's module adds its own the same way.
 */

/**
 * The detail widgets: each opens as a panel with its own tabs, filters and table, and each can be
 * placed on a page as a card. The assistant reads these.
 */
export const DETAIL_WIDGET_KEYS = [
  'my-tasks',
  'waiting-signature',
  'coming-up',
  'upcoming-checkpoints',
  'my-projects',
  'pipeline',
  'delays-risks',
  'team-workload',
  'how-its-going',
  'messages',
] as const;

/** Every widget: My work, which opens every page, and the detail widgets behind its numbers. */
export const WIDGET_KEYS = ['my-work', ...DETAIL_WIDGET_KEYS] as const;
export type WidgetKey = (typeof WIDGET_KEYS)[number];

/**
 * Where a card sits on the page (docs/dashboard.md#the-page): the work that waits for me, what I
 * oversee, and the quiet row under them.
 */
export const BANDS = ['work', 'oversee', 'more'] as const;
export type Band = (typeof BANDS)[number];

/**
 * Who a widget has something to say to. A card whose widget does not match the viewer is left off
 * their page. It is not access: every widget counts only what the viewer may see.
 */
export const AUDIENCES = ['everyone', 'has_people_below'] as const;
export type Audience = (typeof AUDIENCES)[number];

/**
 * How much of a widget a card shows: its numbers and one line (`number`), its numbers and a few
 * rows (`list`), or a wide card with a bar and every row of each group (`board`).
 */
export const CARD_SIZES = ['number', 'list', 'board'] as const;
export type CardSize = (typeof CARD_SIZES)[number];

/** What can be done to a row in an expanded view. The website shows the ones it has. */
export type WidgetAction =
  'done' | 'more_time' | 'remind' | 'sign' | 'return' | 'open' | 'mark_read' | 'reassign';

export interface WidgetDefinition {
  key: WidgetKey;
  title: string;
  band: Band;
  audience: Audience;
  /** The sizes a card of it may take; the first is the usual one. */
  sizes: readonly CardSize[];
  /** Always first on every page, and never taken off it: nobody's own work can be hidden. */
  pinned?: true;
  /** Its numbers are percentages. */
  unit?: 'percent';
  tabs: readonly string[];
  filters: readonly string[];
  /**
   * The parts of it a person can ask to see alone, each named after the number that counts it
   * (`overdue`, `atRisk`): the values of its `show` filter. Pressing that number shows that part.
   */
  shows?: readonly string[];
  /** The expanded table's columns, as keys of each row's `cells`. */
  columns: readonly string[];
  /** The cells a card shows under a row: the date or number that matters most. */
  compactCells: readonly string[];
  actions: readonly WidgetAction[];
  /** Events that make the widget refresh itself. */
  refreshOn: readonly string[];
}

const TASK_EVENTS = [
  'task.created',
  'task.assigned',
  'task.done',
  'task.cancelled',
  'task.updated',
  'task.accepted',
  'task.declined',
] as const;
const STEP_EVENTS = [
  'step.ready',
  'step.submitted',
  'step.signed',
  'step.approved',
  'step.done',
  'step.returned',
  'step.reset',
  'step.cancelled',
] as const;
const SCHEDULE_EVENTS = [
  'forecast.changed',
  'timeline.changed',
  'project.health_changed',
  'deviation.recorded',
  'deviation.reviewed',
] as const;
const MILESTONE_EVENTS = [
  'project_milestone.added',
  'project_milestone.changed',
  'project_milestone.removed',
  'project_milestone.reached',
  'project_milestone.unreached',
] as const;

export const WIDGETS: readonly WidgetDefinition[] = [
  {
    key: 'my-work',
    title: 'My work',
    band: 'work',
    audience: 'everyone',
    sizes: ['list'],
    pinned: true,
    tabs: [],
    filters: [],
    columns: ['what', 'project', 'due'],
    compactCells: ['due'],
    actions: ['open'],
    // Everything that moves a task, a signature or a delay reason waiting for me.
    refreshOn: [
      ...TASK_EVENTS,
      ...STEP_EVENTS,
      'timeline.changed',
      'deviation.recorded',
      'deviation.reviewed',
      'signature.requested',
      'signature.signed',
      'signature.returned',
      'signature.reminded',
      'document.submitted',
      'document.approved',
      'document.returned',
    ],
  },
  {
    key: 'my-tasks',
    title: 'My tasks',
    band: 'work',
    audience: 'everyone',
    sizes: ['list', 'number'],
    // `toAssign`: the work waiting for me to give to one of my people (P164), shown only to
    // someone who has any.
    tabs: ['todo', 'waiting', 'toAssign', 'done'],
    filters: ['project', 'step', 'kind', 'due'],
    columns: ['project', 'step', 'kind', 'due', 'status', 'waitingOn'],
    compactCells: ['due', 'waitingOn'],
    actions: ['done', 'more_time', 'remind', 'reassign', 'open'],
    refreshOn: [
      ...TASK_EVENTS,
      'timeline.changed',
      'deviation.recorded',
      'step.signed',
      'signature.reminded',
    ],
  },
  {
    key: 'waiting-signature',
    title: 'Waiting for my signature',
    band: 'work',
    audience: 'everyone',
    sizes: ['list', 'number'],
    tabs: [],
    filters: ['project', 'show'],
    shows: ['overdue'],
    columns: ['project', 'what', 'row', 'waiting', 'due'],
    compactCells: ['row', 'waiting'],
    actions: ['sign', 'return', 'open'],
    refreshOn: [
      ...STEP_EVENTS,
      'signature.requested',
      'signature.signed',
      'signature.returned',
      'document.submitted',
      'document.approved',
      'document.returned',
    ],
  },
  {
    key: 'coming-up',
    title: 'Coming up',
    band: 'more',
    audience: 'everyone',
    sizes: ['number', 'list'],
    tabs: [],
    filters: ['project', 'show'],
    shows: ['startingSoon'],
    columns: ['project', 'step', 'starts', 'waitsFor'],
    compactCells: ['starts'],
    actions: ['open'],
    refreshOn: [...STEP_EVENTS, ...SCHEDULE_EVENTS],
  },
  {
    key: 'upcoming-checkpoints',
    title: 'Upcoming checkpoints',
    band: 'more',
    audience: 'everyone',
    sizes: ['number', 'list'],
    tabs: [],
    filters: ['project', 'show'],
    shows: ['within14Days', 'overdue'],
    columns: ['project', 'step', 'date', 'inputs', 'signer'],
    compactCells: ['date'],
    actions: ['open'],
    refreshOn: [...STEP_EVENTS, ...SCHEDULE_EVENTS],
  },
  {
    key: 'my-projects',
    title: 'My projects',
    band: 'oversee',
    audience: 'everyone',
    sizes: ['list', 'number'],
    tabs: [],
    filters: ['show'],
    shows: ['red', 'amber'],
    columns: ['line', 'stage', 'health', 'next', 'milestone', 'milestoneDue'],
    compactCells: ['next', 'milestone', 'milestoneDue'],
    actions: ['open'],
    refreshOn: [...STEP_EVENTS, ...SCHEDULE_EVENTS, ...MILESTONE_EVENTS, 'project.created'],
  },
  {
    key: 'pipeline',
    title: 'R&D today',
    band: 'oversee',
    audience: 'everyone',
    sizes: ['list', 'board', 'number'],
    tabs: [],
    filters: ['line', 'stage', 'health'],
    columns: ['line', 'stage', 'steps', 'lead', 'daysInStage', 'health', 'launch'],
    compactCells: ['launch'],
    actions: ['open'],
    refreshOn: [...STEP_EVENTS, ...SCHEDULE_EVENTS, 'project.created', 'project.held'],
  },
  {
    key: 'delays-risks',
    title: 'Delays and risks',
    band: 'oversee',
    audience: 'everyone',
    sizes: ['list', 'number'],
    tabs: ['delays', 'deviations'],
    filters: ['project', 'line', 'show'],
    shows: ['overdue', 'atRisk', 'lateMilestones'],
    columns: ['project', 'step', 'owner', 'planned', 'forecast', 'daysLate', 'reason', 'cause'],
    compactCells: ['forecast'],
    actions: ['open'],
    refreshOn: [...SCHEDULE_EVENTS, ...STEP_EVENTS, ...MILESTONE_EVENTS],
  },
  {
    key: 'team-workload',
    title: 'My team',
    band: 'oversee',
    audience: 'has_people_below',
    sizes: ['number', 'list'],
    tabs: [],
    filters: ['project', 'show'],
    shows: ['overdue'],
    columns: ['role', 'open', 'overdue', 'thisWeek', 'nextWeek', 'later'],
    compactCells: ['open', 'overdue'],
    actions: ['open'],
    refreshOn: [...TASK_EVENTS, 'timeline.changed'],
  },
  {
    key: 'how-its-going',
    title: "How it's going",
    band: 'more',
    audience: 'everyone',
    sizes: ['number', 'list'],
    unit: 'percent',
    tabs: [],
    filters: [],
    columns: ['role', 'onTime', 'daysPerTask', 'signTurnaround', 'rework', 'openLoad', 'overdue'],
    compactCells: ['onTime'],
    actions: ['open'],
    refreshOn: [...TASK_EVENTS, ...STEP_EVENTS, 'deviation.recorded'],
  },
  {
    key: 'messages',
    title: 'Messages and activity',
    band: 'work',
    audience: 'everyone',
    sizes: ['list', 'number'],
    tabs: ['all', 'unread'],
    filters: [],
    columns: ['when', 'kind'],
    compactCells: ['when'],
    actions: ['mark_read', 'open'],
    refreshOn: ['notification'],
  },
];

export const widgetByKey = (key: string): WidgetDefinition | undefined =>
  WIDGETS.find((w) => w.key === key);
