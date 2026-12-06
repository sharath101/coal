import { FINISHED_STATUSES, OPEN_STATUSES, type StepStatus } from '../process/engine';
import { addCalendarDays, calendarDaysBetween, maxDate, minDate, type DateKey } from './calendar';

/**
 * A project's Gantt chart (docs/dashboard.md#the-gantt-chart). Pure functions: they turn the dates
 * the schedule already worked out into what a chart draws, and work out no date of their own.
 */

/** What the chart needs to know about one step: the dates of `TimelineStep`. */
export interface GanttStep {
  status: StepStatus;
  plannedStart: DateKey | null;
  plannedEnd: DateKey | null;
  forecastStart: DateKey | null;
  forecastEnd: DateKey | null;
}

/**
 * One stretch of a step's bar, both days included.
 * - `late`: after the step's planned end.
 * - `ahead`: still to come (expected), as against days that have passed.
 */
export interface GanttPart {
  start: DateKey;
  end: DateKey;
  late: boolean;
  ahead: boolean;
}

export interface GanttBar {
  /** When the step was planned for, where it has planned dates. */
  plan: { start: DateKey; end: DateKey } | null;
  /** The time the step took, takes or is expected to take, in order. Empty for a step not done here. */
  parts: GanttPart[];
}

/**
 * A step's bar. It runs from the day the step started (or is expected to) to the day it ended (or
 * is expected to), and is cut in two places: after the planned end, where every day is late, and
 * after today, where every day is only expected. A finished step has no days to come; a step that
 * has not started has only days to come.
 */
export function ganttBar(step: GanttStep, today: DateKey): GanttBar {
  const plan =
    step.plannedStart && step.plannedEnd && step.status !== 'cancelled'
      ? { start: step.plannedStart, end: maxDate([step.plannedStart, step.plannedEnd]) as DateKey }
      : null;
  if (step.status === 'cancelled' || step.status === 'reset') return { plan: null, parts: [] };
  if (!step.forecastStart || !step.forecastEnd) return { plan, parts: [] };

  const start = step.forecastStart;
  const end = maxDate([start, step.forecastEnd]) as DateKey;
  const lateFrom = step.plannedEnd ? addCalendarDays(step.plannedEnd, 1) : null;
  const aheadFrom = FINISHED_STATUSES.includes(step.status)
    ? null
    : OPEN_STATUSES.includes(step.status)
      ? addCalendarDays(today, 1)
      : start;

  // The days where a new part begins: the bar's first day, and each cut that falls inside it.
  const cuts = [lateFrom, aheadFrom].filter((d): d is DateKey => !!d && d > start && d <= end);
  const starts = [...new Set([start, ...cuts])].sort();
  const parts = starts.map((from, i) => {
    const next = starts[i + 1];
    return {
      start: from,
      end: next ? addCalendarDays(next, -1) : end,
      late: lateFrom !== null && from >= lateFrom,
      ahead: aheadFrom !== null && from >= aheadFrom,
    };
  });
  return { plan, parts };
}

/** The days a chart shows: whole months, from `start` to `end`, both included. */
export interface GanttWindow {
  start: DateKey;
  end: DateKey;
  days: number;
}

const firstOfMonth = (date: DateKey): DateKey => `${date.slice(0, 7)}-01`;

const firstOfNextMonth = (date: DateKey): DateKey => {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  return month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
};

/** The whole months that hold every date given. Null when there is no date to show. */
export function ganttWindow(dates: readonly (DateKey | null | undefined)[]): GanttWindow | null {
  const known = dates.filter((d): d is DateKey => !!d);
  const first = minDate(known);
  const last = maxDate(known);
  if (!first || !last) return null;
  const start = firstOfMonth(first);
  const end = addCalendarDays(firstOfNextMonth(last), -1);
  return { start, end, days: calendarDaysBetween(start, end) + 1 };
}

/** Each month of a window, in order: its key (`YYYY-MM`), its first day and how many days it has. */
export function ganttMonths(
  window: GanttWindow,
): { month: string; start: DateKey; days: number }[] {
  const months = [];
  for (let start = window.start; start <= window.end; start = firstOfNextMonth(start)) {
    months.push({
      month: start.slice(0, 7),
      start,
      days: calendarDaysBetween(start, firstOfNextMonth(start)),
    });
  }
  return months;
}

/** Each Monday of a window, for a chart drawn large enough to show weeks. */
export function ganttWeeks(window: GanttWindow): DateKey[] {
  const [y, m, d] = window.start.split('-').map(Number) as [number, number, number];
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const weeks = [];
  for (
    let day = addCalendarDays(window.start, (8 - weekday) % 7);
    day <= window.end;
    day = addCalendarDays(day, 7)
  ) {
    weeks.push(day);
  }
  return weeks;
}

/**
 * Where a stretch of days sits in a window, as shares of its width (0 to 1): `left` is where its
 * first day begins and `width` covers through the end of its last day.
 */
export function ganttSpan(
  window: GanttWindow,
  start: DateKey,
  end: DateKey = start,
): { left: number; width: number } {
  return {
    left: calendarDaysBetween(window.start, start) / window.days,
    width: (calendarDaysBetween(start, end) + 1) / window.days,
  };
}
