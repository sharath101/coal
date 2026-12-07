import {
  addCalendarDays,
  calendarDaysBetween,
  workingDaysBetween,
  type DateKey,
  type WorkCalendar,
} from './calendar';

/**
 * The measures of people (docs/my-team.md#the-measures). They count the flow of work, never
 * activity. Pure functions: the backend loads the records and calls these, for the Dashboard's
 * cards and for My team alike, so a number has one definition.
 */

/** Tasks closed within this many days count (the last 90 days). */
export const MEASURE_WINDOW_DAYS = 90;

export interface ClosedTask {
  kind: string;
  createdOn: DateKey;
  /** The first due date: moving a date never improves the rate. */
  firstDueOn: DateKey | null;
  doneOn: DateKey;
}

const average = (values: number[]): number | null =>
  values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length;

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Share of finished tasks done by their first due date, 0 to 1. Signatures are measured separately. */
export function onTimeRate(tasks: readonly ClosedTask[]): number | null {
  const counted = tasks.filter((t) => t.kind !== 'sign' && t.firstDueOn);
  if (counted.length === 0) return null;
  const onTime = counted.filter((t) => t.doneOn <= (t.firstDueOn as DateKey)).length;
  return onTime / counted.length;
}

/** Working days from opening to done, and the days planned, on average. */
export function daysPerTask(
  cal: WorkCalendar,
  tasks: readonly ClosedTask[],
): { actual: number; planned: number } | null {
  const counted = tasks.filter((t) => t.kind !== 'sign' && t.firstDueOn);
  if (counted.length === 0) return null;
  const actual = average(
    counted.map((t) => Math.max(0, workingDaysBetween(cal, t.createdOn, t.doneOn))),
  );
  const planned = average(
    counted.map((t) => Math.max(0, workingDaysBetween(cal, t.createdOn, t.firstDueOn as DateKey))),
  );
  return { actual: round1(actual as number), planned: round1(planned as number) };
}

/** A signature someone was asked for and answered: signed, or sent back with a comment. */
export interface AnsweredSignature {
  requestedOn: DateKey;
  answeredOn: DateKey;
}

/** A share with what it is counted from: 9 of 11. */
export interface Rate {
  n: number;
  of: number;
}

/**
 * Under this many, a share is shown as its count ("2 of 3") and not as a percentage, which would
 * say more than so few can ⚠ (docs/open-questions.md, A14).
 */
export const SMALL_SAMPLE = 5;

/** The share as a whole percentage, or null when it is counted from too few to say. */
export const percentOf = (rate: Rate): number | null =>
  rate.of < SMALL_SAMPLE ? null : Math.round((rate.n / rate.of) * 100);

/**
 * How someone answers the signatures asked of them: how many, the working days each waited on
 * average, and how many were answered inside the signature window. Sending work back is an answer.
 */
export function signingMeasures(
  cal: WorkCalendar,
  answered: readonly AnsweredSignature[],
  windowWorkingDays: number,
): { answered: number; averageDays: number | null; inWindow: Rate } {
  const waits = answered.map((s) =>
    Math.max(0, workingDaysBetween(cal, s.requestedOn, s.answeredOn)),
  );
  const days = average(waits);
  return {
    answered: answered.length,
    averageDays: days === null ? null : round1(days),
    inWindow: { n: waits.filter((d) => d <= windowWorkingDays).length, of: waits.length },
  };
}

/** What someone finished in a period: how much, how much of it on time, and how late the rest was. */
export interface WorkMeasures {
  /** Tasks finished, signatures apart. */
  finished: number;
  /** Finished by the first due date, of those that had one. */
  onTime: Rate;
  /** Working days past the first due date, over the late ones: the average and the worst. */
  lateDays: { average: number; worst: number } | null;
  daysPerTask: { actual: number; planned: number } | null;
}

/** Working days a finished task ran past its first due date; 0 when on time or with no date. */
export const daysLate = (cal: WorkCalendar, task: ClosedTask): number =>
  task.firstDueOn && task.doneOn > task.firstDueOn
    ? workingDaysBetween(cal, task.firstDueOn, task.doneOn)
    : 0;

export function workMeasures(cal: WorkCalendar, tasks: readonly ClosedTask[]): WorkMeasures {
  const work = tasks.filter((t) => t.kind !== 'sign');
  const dated = work.filter((t) => t.firstDueOn);
  const late = dated.filter((t) => t.doneOn > (t.firstDueOn as DateKey));
  const lateBy = late.map((t) => daysLate(cal, t));
  return {
    finished: work.length,
    onTime: { n: dated.length - late.length, of: dated.length },
    lateDays:
      late.length === 0
        ? null
        : { average: round1(average(lateBy) as number), worst: Math.max(...lateBy) },
    daysPerTask: daysPerTask(cal, work),
  };
}

/** An open task, as the load counts it. */
export interface OpenTask {
  kind: string;
  status: string;
  dueOn: DateKey | null;
}

/**
 * What someone has open now, signatures apart: how much, how much is late and by how many working
 * days at worst, and what falls due by the end of the week. Work that waits for its signer is
 * with the signer: never late, and counted on its own.
 */
export function loadNow(
  cal: WorkCalendar,
  tasks: readonly OpenTask[],
  today: DateKey,
  weekEnd: DateKey,
): { open: number; late: number; oldestLateDays: number; dueThisWeek: number; withSigner: number } {
  const work = tasks.filter((t) => t.kind !== 'sign');
  const running = work.filter((t) => t.status !== 'waiting');
  const late = running.filter((t) => t.dueOn !== null && t.dueOn < today);
  return {
    open: work.length,
    late: late.length,
    oldestLateDays: Math.max(
      0,
      ...late.map((t) => workingDaysBetween(cal, t.dueOn as DateKey, today)),
    ),
    dueThisWeek: running.filter((t) => t.dueOn !== null && t.dueOn >= today && t.dueOn <= weekEnd)
      .length,
    withSigner: work.length - running.length,
  };
}

/**
 * The signatures waiting for someone now: how many, how many are past their date, and how many
 * days the oldest has waited. A document row and a step sign-off are counted alike.
 */
export function signatureLoad(
  waiting: readonly { askedOn: DateKey; dueOn: DateKey | null }[],
  today: DateKey,
): { waiting: number; late: number; oldestDays: number } {
  return {
    waiting: waiting.length,
    late: waiting.filter((s) => s.dueOn !== null && s.dueOn < today).length,
    oldestDays: Math.max(0, ...waiting.map((s) => calendarDaysBetween(s.askedOn, today))),
  };
}

/** The periods My team can look over, in days back from today ⚠ (docs/open-questions.md, A14). */
export const PERIOD_DAYS = { '3m': MEASURE_WINDOW_DAYS, '6m': 180, '12m': 365 } as const;
export type MeasurePeriod = keyof typeof PERIOD_DAYS;
export const MEASURE_PERIODS = ['3m', '6m', '12m'] as const satisfies readonly MeasurePeriod[];

/** A stretch of days, both ends included. */
export interface DateWindow {
  from: DateKey;
  to: DateKey;
}

/** The period that ends today, and the one of the same length just before it, to compare with. */
export function periodWindows(
  period: MeasurePeriod,
  today: DateKey,
): { current: DateWindow; previous: DateWindow } {
  const days = PERIOD_DAYS[period];
  const from = addCalendarDays(today, -days);
  return {
    current: { from, to: today },
    previous: { from: addCalendarDays(from, -days), to: addCalendarDays(from, -1) },
  };
}

export const inWindow = (date: DateKey, window: DateWindow): boolean =>
  date >= window.from && date <= window.to;

/** One calendar month of finished work. */
export interface MonthOfWork {
  /** `YYYY-MM`. */
  month: string;
  onTime: number;
  late: number;
  /** Finished with no due date: neither on time nor late. */
  undated: number;
}

/** The last `months` calendar months, the current one last, each with what was finished in it. */
export function monthlySeries(
  tasks: readonly ClosedTask[],
  today: DateKey,
  months: number,
): MonthOfWork[] {
  const [year, month] = today.split('-').map(Number) as [number, number];
  const keys = Array.from({ length: months }, (_, i) => {
    const d = new Date(Date.UTC(year, month - 1 - (months - 1 - i), 1));
    return d.toISOString().slice(0, 7);
  });
  const work = tasks.filter((t) => t.kind !== 'sign');
  return keys.map((key) => {
    const done = work.filter((t) => t.doneOn.startsWith(key));
    const dated = done.filter((t) => t.firstDueOn);
    const late = dated.filter((t) => t.doneOn > (t.firstDueOn as DateKey)).length;
    return { month: key, onTime: dated.length - late, late, undated: done.length - dated.length };
  });
}

/** Share of submitted work that was returned, 0 to 1. */
export function reworkRate(submitted: number, returned: number): number | null {
  return submitted === 0 ? null : returned / submitted;
}

/** Open tasks now, and how many are overdue. */
export function openLoad(
  tasks: readonly { dueOn: DateKey | null }[],
  today: DateKey,
): { open: number; overdue: number } {
  return {
    open: tasks.length,
    overdue: tasks.filter((t) => t.dueOn !== null && t.dueOn < today).length,
  };
}

/**
 * The step work waiting for someone to give to one of their people (P164): how much, how much is
 * past its date, and how many days the oldest has waited. Work nobody has is late for nobody
 * else, so a lead's record says it.
 */
export function toAssignLoad(
  waiting: readonly { since: DateKey; dueOn: DateKey | null }[],
  today: DateKey,
): { waiting: number; late: number; oldestDays: number } {
  return {
    waiting: waiting.length,
    late: waiting.filter((t) => t.dueOn !== null && t.dueOn < today).length,
    oldestDays: Math.max(0, ...waiting.map((t) => calendarDaysBetween(t.since, today))),
  };
}

/** What a person, or several people together, did in a period (docs/my-team.md#the-measures). */
export interface PeriodMeasures extends WorkMeasures {
  /** Versions submitted, how many a signer sent back, and given work that was reopened. */
  sentBack: { submitted: number; returned: number; reopened: number };
  signing: ReturnType<typeof signingMeasures>;
}

/** Where a person, or several people together, stand today. */
export interface NowMeasures extends ReturnType<typeof loadNow> {
  signatures: ReturnType<typeof signatureLoad>;
  toAssign: ReturnType<typeof toAssignLoad>;
}
