import { z } from 'zod';
import type { DateKey } from '../rules/calendar';
import { addCalendarDays, calendarDaysBetween } from '../rules/calendar';

/**
 * What COAL sends on WhatsApp, in a form of its own (docs/whatsapp-messages.md#how-a-message-looks):
 * Meta's API and the made-up phone each turn it into theirs. Pure: every message COAL can send is
 * built here or in `text.ts`, and checked against WhatsApp's limits by `messageProblems`.
 */

/** WhatsApp's limits, in characters unless it says otherwise (read on Meta's pages, 23 Dec 2026). */
export const WA_LIMITS = {
  text: 4096,
  /** The words of a message with buttons, with a link button, or of a template. */
  body: 1024,
  /** The words of a message with a list. */
  listBody: 4096,
  buttons: 3,
  buttonTitle: 20,
  /** What a button carries back, which nobody sees. */
  buttonId: 256,
  rows: 10,
  rowTitle: 24,
  rowText: 72,
  rowId: 200,
} as const;

/** One screen: a longer answer is sent in part, with a button for the rest. */
export const ONE_SCREEN = 900;

export const WaButton = z.object({ id: z.string(), title: z.string() });
export type WaButton = z.infer<typeof WaButton>;

export const WaRow = z.object({ id: z.string(), title: z.string(), text: z.string().optional() });
export type WaRow = z.infer<typeof WaRow>;

/** The messages Meta approves beforehand, for when the person has not written for 24 hours. */
export const WA_TEMPLATES = [
  'new_work',
  'request',
  'to_sign',
  'to_assign',
  'news',
  'my_day',
  'summary',
  'linked',
] as const;
export type WaTemplateKey = (typeof WA_TEMPLATES)[number];

export const WaMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), body: z.string() }),
  z.object({ type: z.literal('buttons'), body: z.string(), buttons: z.array(WaButton) }),
  z.object({
    type: z.literal('list'),
    body: z.string(),
    /** The words on the button that opens the list. */
    button: z.string(),
    rows: z.array(WaRow),
  }),
  /** A button that opens a page of COAL. A message has buttons or a link button, never both. */
  z.object({
    type: z.literal('link'),
    body: z.string(),
    button: z.string(),
    /** A path on the website. */
    path: z.string(),
  }),
  z.object({
    type: z.literal('template'),
    template: z.enum(WA_TEMPLATES),
    params: z.array(z.string()),
    /** Its words with the blanks filled, for the made-up phone and for the record. */
    body: z.string(),
    button: WaButton,
  }),
]);
export type WaMessage = z.infer<typeof WaMessage>;

/** What is wrong with a message, against WhatsApp's limits. Empty when it can be sent. */
export function messageProblems(m: WaMessage): string[] {
  const problems: string[] = [];
  const max = (what: string, text: string, limit: number) => {
    if (text.length > limit) problems.push(`${what} has ${text.length} characters, over ${limit}`);
    if (!text.trim()) problems.push(`${what} is empty`);
  };
  const unique = (what: string, values: string[]) => {
    if (new Set(values).size !== values.length) problems.push(`two ${what} are the same`);
  };
  switch (m.type) {
    case 'text':
      max('the text', m.body, WA_LIMITS.text);
      break;
    case 'buttons':
      max('the text', m.body, WA_LIMITS.body);
      if (m.buttons.length < 1 || m.buttons.length > WA_LIMITS.buttons)
        problems.push(`${m.buttons.length} buttons, not 1 to ${WA_LIMITS.buttons}`);
      for (const b of m.buttons) {
        max('a button', b.title, WA_LIMITS.buttonTitle);
        max('a button id', b.id, WA_LIMITS.buttonId);
      }
      unique(
        'buttons',
        m.buttons.map((b) => b.title),
      );
      unique(
        'button ids',
        m.buttons.map((b) => b.id),
      );
      break;
    case 'list':
      max('the text', m.body, WA_LIMITS.listBody);
      max('the list button', m.button, WA_LIMITS.buttonTitle);
      if (m.rows.length < 1 || m.rows.length > WA_LIMITS.rows)
        problems.push(`${m.rows.length} rows, not 1 to ${WA_LIMITS.rows}`);
      for (const r of m.rows) {
        max('a row', r.title, WA_LIMITS.rowTitle);
        max('a row id', r.id, WA_LIMITS.rowId);
        if (r.text !== undefined) max("a row's second line", r.text, WA_LIMITS.rowText);
      }
      unique(
        'row ids',
        m.rows.map((r) => r.id),
      );
      break;
    case 'link':
      max('the text', m.body, WA_LIMITS.body);
      max('the link button', m.button, WA_LIMITS.buttonTitle);
      if (!m.path.startsWith('/')) problems.push('the link is not a page of COAL');
      break;
    case 'template':
      max('the text', m.body, WA_LIMITS.body);
      max('the button', m.button.title, WA_LIMITS.buttonTitle);
      for (const p of m.params) {
        max('a blank', p, 120);
        if (/[\n\t]/.test(p)) problems.push('a blank holds a line break');
      }
      break;
  }
  return problems;
}

/** Cuts words to fit, at a space where there is one, ending in "…". */
export function cut(text: string, limit: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= limit) return clean;
  const short = clean.slice(0, limit - 1);
  const space = short.lastIndexOf(' ');
  return `${(space > limit * 0.6 ? short.slice(0, space) : short).trimEnd()}…`;
}

/**
 * Words people typed, made harmless: WhatsApp turns *stars*, _underscores_, ~waves~ and `ticks`
 * into bold, italic, struck out and code, so "FEA_v2_final" would change half a message. Look-alikes
 * that mean nothing to WhatsApp take their place. ⚠ To be looked at on real phones (Phase 2).
 */
export const safe = (text: string): string =>
  text
    .replace(/\*/g, '∗')
    .replace(/_/g, 'ˍ')
    .replace(/~/g, '∼')
    .replace(/`/g, 'ʼ')
    .replace(/\s+/g, ' ')
    .trim();

export const bold = (text: string): string => (safe(text) ? `*${safe(text)}*` : '');

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const parts = (date: DateKey) => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return { y, m, d, weekday: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
};

/** "Fri 27 Nov"; with the year when it isn't today's. Never 27/11. */
export function dayName(date: DateKey, today: DateKey): string {
  const p = parts(date);
  const year = p.y === parts(today).y ? '' : ` ${p.y}`;
  return `${WEEKDAYS[p.weekday]} ${p.d} ${MONTHS[p.m - 1]}${year}`;
}

/** "today", "tomorrow", "yesterday", else the day's name. */
export function dayWords(date: DateKey, today: DateKey): string {
  const away = calendarDaysBetween(today, date);
  if (away === 0) return 'today';
  if (away === 1) return 'tomorrow';
  if (away === -1) return 'yesterday';
  return dayName(date, today);
}

/** Three marks, each with its word, so it reads at a glance and also without telling colours apart. */
export const STATUS_MARKS = { late: '🔴', at_risk: '🟠', on_track: '🟢' } as const;

/** "1 step", "3 steps". */
export const countOf = (n: number, one: string, many = `${one}s`): string =>
  `${n} ${n === 1 ? one : many}`;

export interface Option {
  id: string;
  title: string;
  /** A line under it, where the name alone does not help to choose. */
  text?: string | undefined;
}

/**
 * The one way COAL shows something to pick (docs/whatsapp-messages.md#choices): up to three short
 * options are buttons, up to ten a list, and beyond that the first nine and a way to find the rest.
 * `more` is that last row; without it, options past ten are an error of ours, so they are cut.
 */
export function choice(
  body: string,
  options: readonly Option[],
  o: { listButton?: string; more?: Option } = {},
): WaMessage {
  const all = [...options];
  const fitsButtons =
    all.length > 0 &&
    all.length <= WA_LIMITS.buttons &&
    body.length <= WA_LIMITS.body &&
    all.every((x) => !x.text && x.title.length <= WA_LIMITS.buttonTitle) &&
    new Set(all.map((x) => x.title)).size === all.length;
  if (all.length === 0) return { type: 'text', body: cutLines(body, WA_LIMITS.text) };
  if (fitsButtons) {
    return { type: 'buttons', body, buttons: all.map(({ id, title }) => ({ id, title })) };
  }
  const shown =
    all.length > WA_LIMITS.rows || (o.more && all.length === WA_LIMITS.rows)
      ? [...all.slice(0, WA_LIMITS.rows - (o.more ? 1 : 0)), ...(o.more ? [o.more] : [])]
      : all;
  return {
    type: 'list',
    body: cutLines(body, WA_LIMITS.listBody),
    button: cut(o.listButton ?? 'Choose one', WA_LIMITS.buttonTitle),
    rows: shown.map((x) => ({
      id: x.id,
      title: cut(x.title, WA_LIMITS.rowTitle),
      ...(x.text && { text: cut(x.text, WA_LIMITS.rowText) }),
    })),
  };
}

/** Cuts a text of several lines at a line, so a cut never leaves half a sentence. */
export function cutLines(text: string, limit: number): string {
  const clean = text.trim();
  if (clean.length <= limit) return clean;
  // Two characters are kept for the line break and the "…".
  const short = clean.slice(0, limit - 2);
  const line = short.lastIndexOf('\n');
  return `${(line > limit * 0.5 ? short.slice(0, line) : short).trimEnd()}\n…`;
}

/**
 * The first screen of a long answer, and what is left for "Tell me more". It breaks between
 * paragraphs or lines, else after a sentence, and never leaves a stub behind.
 */
export function firstScreen(text: string, limit = ONE_SCREEN): { shown: string; rest: string } {
  const clean = text.trim();
  // A little over is sent whole: a button for two more lines helps nobody.
  if (clean.length <= limit * 1.25) return { shown: clean, rest: '' };
  const head = clean.slice(0, limit);
  const at = [head.lastIndexOf('\n\n'), head.lastIndexOf('\n'), head.lastIndexOf('. ') + 1].find(
    (n) => n > limit * 0.4,
  );
  const end = at ?? (head.lastIndexOf(' ') > 0 ? head.lastIndexOf(' ') : limit);
  return { shown: clean.slice(0, end).trim(), rest: clean.slice(end).trim() };
}

const WEEKDAY_WORDS: Record<string, number> = {
  sunday: 0,
  sun: 0,
  monday: 1,
  mon: 1,
  tuesday: 2,
  tue: 2,
  tues: 2,
  wednesday: 3,
  wed: 3,
  thursday: 4,
  thu: 4,
  thur: 4,
  thurs: 4,
  friday: 5,
  fri: 5,
  saturday: 6,
  sat: 6,
};
const MONTH_WORDS = new Map(
  [
    'january',
    'february',
    'march',
    'april',
    'may',
    'june',
    'july',
    'august',
    'september',
    'october',
    'november',
    'december',
  ].flatMap((name, i): [string, number][] => [
    [name, i + 1],
    [name.slice(0, 3), i + 1],
    ...(name === 'september' ? ([['sept', 9]] as [string, number][]) : []),
  ]),
);

const makeDate = (y: number, m: number, d: number): DateKey | null => {
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d)
    return null;
  return date.toISOString().slice(0, 10);
};

/**
 * A day as a person types it in a chat: "tomorrow", "Friday", "next Tuesday", "4 Dec", "Dec 4",
 * "4/12" (day first, as in India), "in 3 days", "2026-12-04". Null when it isn't one day for sure.
 * A weekday is the next one after today; "next Friday" said early in a week is next week's. A day
 * and month that have passed this year are next year's.
 */
export function readDay(text: string, today: DateKey): DateKey | null {
  const t = text
    .toLowerCase()
    .replace(/[.,!]/g, ' ')
    .replace(/\b(by|on|before|due|the|of|make it|say)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (t === 'today') return today;
  if (t === 'tomorrow' || t === 'tmrw' || t === 'tomo') return addCalendarDays(today, 1);
  if (t === 'day after tomorrow' || t === 'day after') return addCalendarDays(today, 2);
  const inDays = /^in (\d{1,3}) (day|days|week|weeks)$/.exec(t);
  if (inDays)
    return addCalendarDays(today, Number(inDays[1]) * (inDays[2]!.startsWith('week') ? 7 : 1));
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (iso) return makeDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const now = parts(today);
  const weekday = /^(this |next |coming )?([a-z]+)$/.exec(t);
  if (weekday && WEEKDAY_WORDS[weekday[2]!] !== undefined) {
    const ahead = (WEEKDAY_WORDS[weekday[2]!]! - now.weekday + 7) % 7 || 7;
    // Weeks start on Monday: "next Friday" is the Friday of the week that starts next Monday.
    if (weekday[1] === 'next ') {
      const toMonday = (8 - now.weekday) % 7 || 7;
      const fromMonday = (WEEKDAY_WORDS[weekday[2]!]! + 6) % 7;
      return addCalendarDays(today, toMonday + fromMonday);
    }
    return addCalendarDays(today, ahead);
  }

  const rolled = (m: number, d: number, y?: number): DateKey | null => {
    if (y !== undefined) return makeDate(y < 100 ? 2000 + y : y, m, d);
    const here = makeDate(now.y, m, d);
    return here && here < today ? makeDate(now.y + 1, m, d) : here;
  };
  // "Tue 1 Dec": the weekday is only believed when it is that day's.
  const named = /^([a-z]+) (.+)$/.exec(t);
  if (named && WEEKDAY_WORDS[named[1]!] !== undefined && /\d/.test(named[2]!)) {
    const date = readDay(named[2]!, today);
    return date && parts(date).weekday === WEEKDAY_WORDS[named[1]!] ? date : null;
  }
  const dayFirst = /^(\d{1,2})(?:st|nd|rd|th)? ([a-z]+)(?: (\d{4}))?$/.exec(t);
  if (dayFirst && MONTH_WORDS.has(dayFirst[2]!))
    return rolled(
      MONTH_WORDS.get(dayFirst[2]!)!,
      Number(dayFirst[1]),
      dayFirst[3] ? Number(dayFirst[3]) : undefined,
    );
  const monthFirst = /^([a-z]+) (\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/.exec(t);
  if (monthFirst && MONTH_WORDS.has(monthFirst[1]!))
    return rolled(
      MONTH_WORDS.get(monthFirst[1]!)!,
      Number(monthFirst[2]),
      monthFirst[3] ? Number(monthFirst[3]) : undefined,
    );
  const slashed = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2}|\d{4}))?$/.exec(t);
  if (slashed)
    return rolled(
      Number(slashed[2]),
      Number(slashed[1]),
      slashed[3] ? Number(slashed[3]) : undefined,
    );
  return null;
}
