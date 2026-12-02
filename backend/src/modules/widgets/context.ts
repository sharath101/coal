import {
  addCalendarDays,
  groupByLine,
  type CardSize,
  type DateKey,
  type ScheduleSettings,
  type Tone,
  type WidgetBreakdown,
  type WidgetData,
  type WidgetOpens,
  type WidgetRow,
  type WorkCalendar,
} from '@coal/shared';
import type { AppDeps } from '../../core/deps';
import type { Actor, RequestContext } from '../../core/http/context';

/** What a widget needs to know about who is looking, and when. */
export interface WidgetContext {
  deps: AppDeps;
  ctx: RequestContext;
  actor: Actor;
  now: Date;
  today: DateKey;
  cal: WorkCalendar;
  settings: ScheduleSettings;
  view: 'compact' | 'expanded';
  /** The size of the card that asks, in the compact view; null where none is given. */
  size: CardSize | null;
  tab: string | null;
  filters: {
    project?: string | undefined;
    step?: string | undefined;
    kind?: string | undefined;
    due?: string | undefined;
    line?: string | undefined;
    stage?: string | undefined;
    health?: string | undefined;
    /** One part of the widget alone, named after the number that counts it. */
    show?: string | undefined;
  };
}

export type WidgetBody = Omit<WidgetData, 'key' | 'view' | 'asOf' | 'breakdown'> & {
  breakdown?: WidgetBreakdown | null;
};
export type WidgetHandler = (w: WidgetContext) => Promise<WidgetBody>;

/**
 * How many rows a card shows, and the most an expanded view returns. A card of numbers carries one
 * row, the line under its numbers; a board carries every row it can, since it draws them small.
 */
export const COMPACT_ROWS = 5;
export const BOARD_ROWS = 60;
export const EXPANDED_ROWS = 100;
export const rowLimit = (w: WidgetContext, compact = COMPACT_ROWS) =>
  w.view === 'expanded'
    ? EXPANDED_ROWS
    : w.size === 'number'
      ? 1
      : w.size === 'board'
        ? BOARD_ROWS
        : compact;

export function row(r: Partial<WidgetRow> & { id: string; title: string }): WidgetRow {
  return {
    subtitle: null,
    link: null,
    tone: 'neutral',
    badges: [],
    group: null,
    cells: {},
    actions: [],
    ref: {},
    ...r,
  };
}

/** The group a row sits under when it belongs to a project of this product line. */
export const lineGroup = (line: { id: string; name: string }): WidgetRow['group'] => ({
  key: line.id,
  name: line.name,
});

/** Puts the rows of one product line next to each other (`groupByLine`); each line's rows keep the widget's order, the most urgent first. */
export const groupedByLine = (rows: WidgetRow[]): WidgetRow[] =>
  groupByLine(rows, (r) => r.group && { id: r.group.key, name: r.group.name }).flatMap(
    (g) => g.items,
  );

/** A headline number. `opens` is the panel it leads to when it is not the widget's own, unfiltered. */
export const count = (
  key: string,
  value: number | null,
  tone: Tone = 'neutral',
  opens: WidgetOpens | null = null,
) => ({ key, value, tone, opens });

/** The Sunday that ends this week (a Sunday is its own week's end). */
export function weekEnd(today: DateKey): DateKey {
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  return addCalendarDays(today, (7 - weekday) % 7);
}

export const projectLink = (projectId: string, stepKey?: string | null) =>
  stepKey ? `/projects/${projectId}?step=${encodeURIComponent(stepKey)}` : `/projects/${projectId}`;

/** Red when late, amber when due within a couple of working days. */
export function dueTone(w: WidgetContext, dueOn: DateKey | null): Tone {
  if (!dueOn) return 'neutral';
  if (dueOn < w.today) return 'danger';
  return dueOn <= addCalendarDays(w.today, 2) ? 'warning' : 'neutral';
}

export const healthTone = (health: string | null): Tone =>
  health === 'red' || health === 'overdue'
    ? 'danger'
    : health === 'amber' || health === 'at_risk'
      ? 'warning'
      : health === 'green'
        ? 'good'
        : 'neutral';

export const percent = (fraction: number | null): number | null =>
  fraction === null ? null : Math.round(fraction * 100);

/** The first part of a task's subject label (`SPN-26-002 · Name`): the project code. */
export const codeOf = (label: string | null): string => (label ?? '').split(' · ')[0] ?? '';
