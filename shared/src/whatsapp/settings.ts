import { z } from 'zod';
import { addCalendarDays, type DateKey, type WorkCalendar } from '../rules/calendar';

/**
 * What the admin sets about WhatsApp (docs/whatsapp-messages.md#what-the-admin-sets): which
 * summaries each role gets and when, what is told at once, in a summary or only in the bell, and
 * how much COAL may send. Pure: the page, the backend and the sender ask the same rules.
 */

/** New work is a message each time it is given, and nobody can switch that off for others (D23). */
export const ALWAYS_NOW = [
  /** Work given to me, by a person or by the route. */
  'new_work',
  /** Something asked of me by someone who can't assign me work. */
  'request',
] as const;

/** What else a person is told of. The admin sets how, for each role. */
export const SETTABLE_TOPICS = [
  /** A document or a step to sign, and a reminder from its doers. */
  'to_sign',
  /** My work came back: returned, reopened, or given to someone else. */
  'returned',
  /** Work waits for me to give to one of my people. */
  'to_assign',
  /** Work I gave is done, or my request was answered. */
  'answered',
  /** Due soon, and due today. */
  'due',
  /** My own work or signature is late. */
  'late',
  /** Someone below me, or whom I gave work, is late. */
  'team_late',
  /** A delay names me, or its reason waits for me to confirm. */
  'delay',
  /** A checkpoint was decided; a project was held, resumed or dropped. */
  'project',
] as const;
export type SettableTopic = (typeof SETTABLE_TOPICS)[number];

/** What can happen that a person is told of, as WhatsApp sorts it. */
export const ALERT_TOPICS = [...ALWAYS_NOW, ...SETTABLE_TOPICS] as const;
export type AlertTopic = (typeof ALERT_TOPICS)[number];

/** What a notification is about: one of the above, or something that stays in the bell. */
export const NOTIFICATION_TOPICS = [...ALERT_TOPICS, 'other'] as const;
export type NotificationTopic = (typeof NOTIFICATION_TOPICS)[number];

export const isAlwaysNow = (topic: AlertTopic): boolean => !isSettable(topic);
const isSettable = (topic: AlertTopic): topic is SettableTopic =>
  (SETTABLE_TOPICS as readonly AlertTopic[]).includes(topic);

export const DELIVERIES = ['now', 'summary', 'bell'] as const;
export type Delivery = (typeof DELIVERIES)[number];

/** How often late work is brought up again, where it is told at once. */
export const LATE_REPEATS = ['once', 'every_day', 'every_second_day', 'every_week'] as const;
export type LateRepeat = (typeof LATE_REPEATS)[number];

/**
 * What a summary can hold: subjects the Dashboard counts, by the key of their widget, so the two
 * never disagree; and `given`, what I gave others.
 */
export const SUMMARY_PARTS = [
  'my-work',
  'team-workload',
  'pipeline',
  'my-projects',
  'delays-risks',
  'upcoming-checkpoints',
  'coming-up',
  'given',
  'how-its-going',
] as const;
export type SummaryPart = (typeof SUMMARY_PARTS)[number];

const TimeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
/** Monday is 1, Sunday is 7. */
const Weekday = z.number().int().min(1).max(7);

export const SummaryWhen = z.discriminatedUnion('every', [
  z.object({ every: z.literal('working_day') }),
  z.object({ every: z.literal('weekdays'), days: z.array(Weekday).min(1).max(7) }),
  z.object({ every: z.literal('month'), day: z.number().int().min(1).max(28) }),
]);
export type SummaryWhen = z.infer<typeof SummaryWhen>;

export const WhatsAppSummary = z.object({
  id: z.string().min(1).max(60),
  name: z.string().trim().min(2).max(40),
  roles: z.array(z.string().min(1).max(60)).max(200),
  parts: z.array(z.enum(SUMMARY_PARTS)).max(SUMMARY_PARTS.length),
  when: SummaryWhen,
  /** Indian time. */
  at: TimeOfDay,
});
export type WhatsAppSummary = z.infer<typeof WhatsAppSummary>;

/** One value for everyone, and others for the roles that differ. */
const byRole = <T extends z.ZodType>(value: T) =>
  z.object({ everyone: value, roles: z.record(z.string(), value) });

export const WhatsAppSettings = z.object({
  summaries: z.array(WhatsAppSummary).max(20),
  alerts: z.record(z.enum(SETTABLE_TOPICS), byRole(z.enum(DELIVERIES))),
  lateRepeat: byRole(z.enum(LATE_REPEATS)),
  /** When COAL may write, on working days, in Indian time. */
  hours: z.object({ from: TimeOfDay, to: TimeOfDay }),
  /** The most messages a day COAL starts for one person, besides new work and the summaries. */
  maxPerDay: z.number().int().min(0).max(20),
  /** More messages a day than this, for a person of a role, and the page warns. */
  tooMany: z.number().int().min(1).max(50),
});
export type WhatsAppSettings = z.infer<typeof WhatsAppSettings>;

const R_AND_D = [
  'rd_head',
  'rd_lead',
  'design_engineer',
  'aems',
  'pme',
  'rd_ops',
  'dard',
  'qc_inspector',
  'graphics_designer',
];
const OUTSIDE_R_AND_D = ['company_qa', 'quality_control', 'production', 'marketing'];

/** What COAL starts with ⚠ (AI23). Used until the admin saves, and never put back over what they saved. */
export const DEFAULT_WHATSAPP_SETTINGS: WhatsAppSettings = {
  summaries: [
    {
      id: 'my-day',
      name: 'My day',
      roles: ['vp', ...R_AND_D, ...OUTSIDE_R_AND_D],
      parts: ['my-work', 'team-workload'],
      when: { every: 'working_day' },
      at: '08:30',
    },
    {
      id: 'week-in-rnd',
      name: 'The week in R&D',
      roles: ['board', 'vp', 'rd_head'],
      parts: ['pipeline', 'delays-risks', 'upcoming-checkpoints'],
      when: { every: 'weekdays', days: [5] },
      at: '16:00',
    },
    {
      id: 'my-projects-week',
      name: "My projects' week",
      roles: ['rd_lead'],
      parts: ['my-projects', 'team-workload', 'coming-up'],
      when: { every: 'weekdays', days: [5] },
      at: '16:00',
    },
  ],
  alerts: {
    to_sign: { everyone: 'now', roles: {} },
    returned: { everyone: 'now', roles: {} },
    to_assign: { everyone: 'now', roles: {} },
    answered: { everyone: 'summary', roles: { board: 'now' } },
    due: { everyone: 'summary', roles: {} },
    late: { everyone: 'summary', roles: { board: 'now' } },
    team_late: { everyone: 'summary', roles: {} },
    delay: { everyone: 'summary', roles: {} },
    project: { everyone: 'summary', roles: {} },
  },
  lateRepeat: { everyone: 'every_day', roles: { board: 'every_second_day' } },
  hours: { from: '08:30', to: '19:00' },
  maxPerDay: 3,
  tooMany: 6,
};

/** How a role hears of something. */
export function deliveryOf(s: WhatsAppSettings, topic: AlertTopic, role: string): Delivery {
  if (!isSettable(topic)) return 'now';
  const set = s.alerts[topic];
  return set.roles[role] ?? set.everyone;
}

export const lateRepeatOf = (s: WhatsAppSettings, role: string): LateRepeat =>
  s.lateRepeat.roles[role] ?? s.lateRepeat.everyone;

/** Is late work brought up today? `daysLate` in working days, 1 on the first late day. */
export function repeatsToday(repeat: LateRepeat, daysLate: number): boolean {
  if (daysLate < 1) return false;
  if (repeat === 'once') return daysLate === 1;
  const every = repeat === 'every_day' ? 1 : repeat === 'every_second_day' ? 2 : 5;
  return (daysLate - 1) % every === 0;
}

export const summariesOf = (s: WhatsAppSettings, role: string): WhatsAppSummary[] =>
  s.summaries.filter((x) => x.roles.includes(role));

/** Monday is 1, Sunday is 7. */
export function weekdayOf(date: DateKey): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() || 7;
}

const chosen = (when: SummaryWhen, date: DateKey): boolean =>
  when.every === 'weekdays'
    ? when.days.includes(weekdayOf(date))
    : when.every === 'month' && Number(date.slice(8)) === when.day;

/**
 * Does a summary come on this day? Never on a day off: one whose day is a holiday comes on the
 * next working day instead, so a week's summary is late rather than lost.
 */
export function comesOn(when: SummaryWhen, date: DateKey, cal: WorkCalendar): boolean {
  if (!cal.isWorkingDay(date)) return false;
  if (when.every === 'working_day' || chosen(when, date)) return true;
  for (let d = addCalendarDays(date, -1), i = 0; i < 31 && !cal.isWorkingDay(d); i += 1) {
    if (chosen(when, d)) return true;
    d = addCalendarDays(d, -1);
  }
  return false;
}

/** The minute of the day in Indian time, as `08:30`. */
export const timeOfInstant = (instant: Date): string =>
  new Date(instant.getTime() + 5.5 * 3_600_000).toISOString().slice(11, 16);

/** May COAL write now? On working days, within the hours. */
export const mayWrite = (
  s: Pick<WhatsAppSettings, 'hours'>,
  date: DateKey,
  time: string,
  cal: WorkCalendar,
): boolean => cal.isWorkingDay(date) && time >= s.hours.from && time < s.hours.to;

export type WhatsAppProblem =
  | { code: 'hours_reversed' }
  | { code: 'summary_no_roles'; summary: string }
  | { code: 'summary_empty'; summary: string }
  | { code: 'summary_outside_hours'; summary: string }
  | { code: 'summary_same_name'; summary: string }
  | { code: 'unknown_role'; role: string };

/** Why these settings can't be saved. The page shows each reason; the backend checks again. */
export function settingsProblems(
  s: WhatsAppSettings,
  roles?: readonly string[],
): WhatsAppProblem[] {
  const problems: WhatsAppProblem[] = [];
  if (s.hours.from >= s.hours.to) problems.push({ code: 'hours_reversed' });
  const names = new Set<string>();
  for (const x of s.summaries) {
    if (x.roles.length === 0) problems.push({ code: 'summary_no_roles', summary: x.name });
    if (x.parts.length === 0) problems.push({ code: 'summary_empty', summary: x.name });
    if (x.at < s.hours.from || x.at >= s.hours.to)
      problems.push({ code: 'summary_outside_hours', summary: x.name });
    const name = x.name.trim().toLowerCase();
    if (names.has(name)) problems.push({ code: 'summary_same_name', summary: x.name });
    names.add(name);
  }
  if (roles) {
    const used = new Set([
      ...s.summaries.flatMap((x) => x.roles),
      ...Object.values(s.alerts).flatMap((a) => Object.keys(a.roles)),
      ...Object.keys(s.lateRepeat.roles),
    ]);
    for (const role of used)
      if (!roles.includes(role)) problems.push({ code: 'unknown_role', role });
  }
  return problems;
}

/**
 * How long something left "in the summary" can wait for a role: a day where a summary comes every
 * working day, days where none does, and `never` where the role has no summary at all. The page
 * says so beside the setting: the Board, with only a weekly summary, would hear days late.
 */
export function summaryWait(s: WhatsAppSettings, role: string): 'day' | 'days' | 'never' {
  const mine = summariesOf(s, role);
  if (mine.length === 0) return 'never';
  const daily = mine.some(
    (x) =>
      x.when.every === 'working_day' ||
      (x.when.every === 'weekdays' &&
        [1, 2, 3, 4, 5].every((d) => x.when.every === 'weekdays' && x.when.days.includes(d))),
  );
  return daily ? 'day' : 'days';
}

/** How often each thing happened to a person of a role, on an average working day. */
export type TopicRates = Partial<Record<AlertTopic, number>>;

/** Summaries a person of the role gets on an average working day, two at one time counted once. */
function summariesPerDay(s: WhatsAppSettings, role: string): number {
  const slots = new Map<string, number>();
  for (const x of summariesOf(s, role)) {
    const days =
      x.when.every === 'working_day'
        ? [1, 2, 3, 4, 5]
        : x.when.every === 'weekdays'
          ? x.when.days
          : [];
    for (const d of days) slots.set(`${d} ${x.at}`, 1 / 5);
    if (x.when.every === 'month') slots.set(`month ${x.when.day} ${x.at}`, 1 / 21);
  }
  return [...slots.values()].reduce((sum, n) => sum + n, 0);
}

/**
 * About how many messages a day these settings make for a person of a role, from what happened
 * lately: new work each time, then what is told at once up to the day's limit, then the summaries.
 */
export function messagesPerDay(s: WhatsAppSettings, role: string, rates: TopicRates): number {
  const rate = (t: AlertTopic) => rates[t] ?? 0;
  const always = ALWAYS_NOW.reduce((sum, t) => sum + rate(t), 0);
  const repeat = lateRepeatOf(s, role);
  // Late work comes up as one message a day at most, less often where it repeats less often.
  const lateShare = repeat === 'every_day' ? 1 : repeat === 'every_second_day' ? 0.5 : 0.2;
  const rest = SETTABLE_TOPICS.reduce((sum, t) => {
    if (deliveryOf(s, t, role) !== 'now') return sum;
    return sum + (t === 'late' ? Math.min(1, rate(t)) * lateShare : rate(t));
  }, 0);
  return always + Math.min(rest, s.maxPerDay) + summariesPerDay(s, role);
}

/** The roles for whom these changes make a difference: whose people a save touches. */
export function rolesTouched(
  before: WhatsAppSettings,
  after: WhatsAppSettings,
  roles: readonly string[],
): string[] {
  const forRole = (s: WhatsAppSettings, role: string) =>
    JSON.stringify([
      summariesOf(s, role).map(({ roles: _roles, ...x }) => x),
      SETTABLE_TOPICS.map((t) => deliveryOf(s, t, role)),
      lateRepeatOf(s, role),
      s.hours,
      s.maxPerDay,
    ]);
  return roles.filter((role) => forRole(before, role) !== forRole(after, role));
}
