import { stepLabel } from '../process/definition';
import type { DateKey } from '../rules/calendar';
import {
  bold,
  choice,
  countOf,
  cut,
  cutLines,
  dayWords,
  safe,
  STATUS_MARKS,
  WA_LIMITS,
  type Option,
  type WaMessage,
  type WaTemplateKey,
} from './message';

/**
 * The words of what COAL sends on WhatsApp (docs/whatsapp-messages.md). Pure: each takes facts the
 * backend read as the person, and how much may be shown, and returns the message. What may not be
 * shown at a level is left out here, in one place, and never reaches the sender.
 */

/**
 * How much a message may show (docs/whatsapp.md#what-may-be-shown). `nothing`: that there is
 * something, and a link. `status`: codes, steps, dates and people, which everyone at Jayon can
 * see. `everything`: also names, titles and what documents say, as far as the person may see it.
 */
export const DETAIL_LEVELS = ['nothing', 'status', 'everything'] as const;
export type DetailLevel = (typeof DETAIL_LEVELS)[number];

export interface Saying {
  level: DetailLevel;
  today: DateKey;
  /** The assistant answers here, so a message may invite a question. */
  ask?: boolean;
}

/** A task, or something to sign, as a message needs it. */
export interface WorkFacts {
  /** What its button carries: `task:<id>`, `sign:<request id>`. */
  id: string;
  /** The route's words ("Work on step 7: Implant design"), or what a person typed. */
  title: string;
  /** A person typed the title: content, so it is shown only at `everything`. */
  typed: boolean;
  /** What to call it when the title may not be shown, such as a document's number. */
  plain?: string;
  project: { code: string; name: string } | null;
  step: { key: string; name: string | null } | null;
  due: DateKey | null;
  /** Working days past its date. */
  daysLate: number;
  /** Who gave it or asked for it. */
  by: string | null;
  wants?: 'nothing' | 'document' | 'entries';
  /** The page of COAL it opens on. */
  path: string;
}

const HANDING_IN = { nothing: '', document: 'hand in a document', entries: 'fill in entries' };

/** "SPN-26-004 Interbody cage, step 7"; without the name below `everything`. */
function whereWords(
  w: Pick<WorkFacts, 'project' | 'step'>,
  s: Saying,
  o: { stepName?: boolean; bare?: boolean } = {},
): string {
  const project = w.project
    ? `${w.project.code}${s.level === 'everything' && !o.bare && w.project.name ? ` ${safe(w.project.name)}` : ''}`
    : '';
  const step = w.step
    ? `step ${stepLabel(w.step.key)}${o.stepName && w.step.name ? `, ${safe(w.step.name)}` : ''}`
    : '';
  return [project, step].filter(Boolean).join(', ');
}

export function dueWords(w: Pick<WorkFacts, 'due' | 'daysLate'>, today: DateKey): string {
  if (!w.due) return '';
  if (w.daysLate > 0) return `${STATUS_MARKS.late} ${countOf(w.daysLate, 'working day')} late`;
  return `due ${dayWords(w.due, today)}`;
}

/** Facts on one line; one that starts it is a sentence of its own: "Due Wed 30 Dec". */
const line = (...bits: (string | null | undefined)[]) =>
  bits
    .filter(Boolean)
    .join(' · ')
    .replace(/^(due|by|hand|fill|asked) /, (w) => w.charAt(0).toUpperCase() + w.slice(1));
const block = (...lines: (string | null | undefined | false)[]) =>
  lines
    .filter((l): l is string => typeof l === 'string')
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/** The route's own titles, short enough for a phone: "Work on step 7: Implant design" is "Step 7, Implant design". */
const routeName = (title: string): string =>
  safe(title)
    .replace(/^Work on step ([^:]+): /, 'Step $1, ')
    .replace(/^(Take part in|Sign off) step ([^:]+): /, '$1 step $2, ');

/** What a piece of work is called at this level: its title, or where it is when a person typed it. */
export const workName = (w: WorkFacts, s: Saying): string =>
  !w.typed ? routeName(w.title) : s.level === 'everything' ? safe(w.title) : (w.plain ?? 'A task');

/** Where it is, in a list: a title of the route names its step already. */
const whereInList = (w: WorkFacts, s: Saying): string =>
  whereWords({ project: w.project, step: w.typed ? w.step : null }, s, { bare: true });

/** One line of a list of work: "Rerun the FEA · SPN-26-004, step 7 · due tomorrow". */
export const workLine = (w: WorkFacts, s: Saying): string =>
  line(workName(w, s), whereInList(w, s), dueWords(w, s.today));

/** The same as a row of a list: its name, and where and when under it. */
export const workRow = (w: WorkFacts, s: Saying): Option => ({
  id: w.id,
  title: workName(w, s),
  text:
    line(
      whereInList(w, s),
      w.daysLate > 0 ? `${countOf(w.daysLate, 'day')} late` : dueWords(w, s.today),
    ) || undefined,
});

const openLink = (body: string, path: string, button = 'Open COAL'): WaMessage => ({
  type: 'link',
  body: cutLines(body, WA_LIMITS.body),
  button,
  path,
});

/** "1. …" for each, at most `most`, then how many more. */
export function numbered(lines: string[], most = 8): string {
  const shown = lines.slice(0, most).map((l, i) => `${i + 1}. ${l}`);
  const more = lines.length - shown.length;
  return [...shown, ...(more > 0 ? [`and ${more} more in COAL`] : [])].join('\n');
}

/**
 * Work that is mine now: one message for one thing that happened, so two steps that opened
 * together are one message naming both.
 */
export function newWorkMessage(items: WorkFacts[], s: Saying): WaMessage {
  const [first] = items as [WorkFacts, ...WorkFacts[]];
  if (s.level === 'nothing') {
    const due = items.length === 1 && first.due ? `, due ${dayWords(first.due, s.today)}` : '';
    return openLink(
      items.length === 1
        ? `You have a new task in COAL${due}.`
        : `You have ${items.length} new tasks in COAL.`,
      '/tasks',
    );
  }
  if (items.length > 1) {
    const body = block(
      bold(`${items.length} new tasks`),
      numbered(items.map((w) => workLine(w, s))),
      '',
      'They are on your list now.',
    );
    return choice(
      body,
      items.slice(0, WA_LIMITS.rows).map((w) => workRow(w, s)),
      { listButton: 'Show one' },
    );
  }
  const body = block(
    bold(first.by ? `New task from ${first.by}` : 'New work for you'),
    workName(first, s),
    line(
      whereWords({ project: first.project, step: first.typed ? first.step : null }, s, {
        stepName: true,
      }),
      dueWords(first, s.today),
      HANDING_IN[first.wants ?? 'nothing'],
    ),
    '',
    s.level === 'status' && first.typed
      ? 'It is on your list now. Open COAL to read it.'
      : `It is on your list now.${s.ask ? ' Reply to ask about it.' : ''}`,
  );
  return s.level === 'status' && first.typed
    ? openLink(body, first.path)
    : choice(cutLines(body, WA_LIMITS.body), [{ id: first.id, title: 'Show details' }]);
}

/** Something asked of me by someone who can't assign me work: mine once I accept. */
export function requestMessage(w: WorkFacts, s: Saying): WaMessage {
  const by = w.by ?? 'Someone';
  if (s.level === 'nothing') return openLink('A colleague asks something of you in COAL.', w.path);
  const head = [bold(`${by} asks you`), workName(w, s)];
  const where = line(
    whereWords(w, s, { stepName: true }),
    w.due ? `by ${dayWords(w.due, s.today)}` : '',
    HANDING_IN[w.wants ?? 'nothing'],
  );
  if (s.level === 'status') {
    return openLink(block(...head, where, '', 'Open COAL to read it and answer.'), w.path);
  }
  const taskId = w.id.replace(/^task:/, '');
  return choice(
    cutLines(
      block(...head, where, '', `Accept: it becomes your task, and ${safe(by)} is told.`),
      WA_LIMITS.body,
    ),
    [
      { id: `accept:${taskId}`, title: 'Accept' },
      { id: `decline:${taskId}`, title: 'Decline' },
      { id: w.id, title: 'Show details' },
    ],
  );
}

/** Someone a piece of work can be given to, with the load the website shows. */
export interface Candidate {
  id: string;
  name: string;
  open: number;
  late: number;
  dueThisWeek: number;
}

/** "3 open, 1 late, 2 due this week"; "nothing open". */
export function loadWords(p: Pick<Candidate, 'open' | 'late' | 'dueThisWeek'>): string {
  if (p.open === 0) return 'nothing open';
  return [
    `${p.open} open`,
    p.late > 0 ? `${p.late} late` : 'none late',
    ...(p.dueThisWeek > 0 ? [`${p.dueThisWeek} due this week`] : []),
  ].join(', ');
}

/** Work with nobody on it, and the people it can go to: a person is one tap, the yes the next. */
export function toAssignMessage(w: WorkFacts, people: Candidate[], s: Saying): WaMessage {
  if (s.level === 'nothing') {
    return openLink('Work in COAL waits for you to give to one of your people.', w.path);
  }
  const taskId = w.id.replace(/^task:/, '');
  const head = block(
    bold(
      w.step?.name
        ? `Step ${stepLabel(w.step.key)}, ${w.step.name}, has nobody yet`
        : `${workName(w, s)}: nobody has it yet`,
    ),
    line(w.project ? whereWords({ project: w.project, step: null }, s) : '', dueWords(w, s.today)),
  );
  if (people.length === 0) {
    return openLink(block(head, '', 'There is nobody it can go to. Look at it in COAL.'), w.path);
  }
  const notNow = { id: `later:${taskId}`, title: 'Not now' };
  if (people.length <= 2) {
    const body = block(
      head,
      '',
      ...people.map((p) => `${safe(p.name)}: ${loadWords(p)}`),
      '',
      people.length === 1 ? `Give it to ${safe(people[0]!.name)}?` : 'Who should do it?',
    );
    return choice(cutLines(body, WA_LIMITS.body), [
      ...people.map((p) => ({ id: `give:${taskId}:${p.id}`, title: p.name })),
      notNow,
    ]);
  }
  return choice(
    block(head, '', 'Who should do it?'),
    people.map((p) => ({ id: `give:${taskId}:${p.id}`, title: p.name, text: loadWords(p) })),
    { listButton: 'Choose a person', more: { id: `givemore:${taskId}`, title: 'Someone else' } },
  );
}

/** A document or a step that waits for my signature. A checkpoint offers its brief as well. */
export function toSignMessage(
  items: (WorkFacts & { briefId?: string | null })[],
  s: Saying,
  o: { remindedBy?: string | null } = {},
): WaMessage {
  const [first] = items as [WorkFacts & { briefId?: string | null }];
  if (s.level === 'nothing') {
    return openLink(
      items.length === 1
        ? 'Something waits for your signature in COAL.'
        : `${items.length} things wait for your signature in COAL.`,
      '/tasks',
    );
  }
  if (items.length > 1) {
    return choice(
      block(bold(`${items.length} things to sign`), numbered(items.map((w) => workLine(w, s)))),
      items.slice(0, WA_LIMITS.rows).map((w) => workRow(w, s)),
      { listButton: 'Open one' },
    );
  }
  const body = block(
    bold(o.remindedBy ? `${o.remindedBy} reminds you to sign` : 'To sign'),
    workName(first, s),
    line(
      whereWords({ project: first.project, step: first.typed ? first.step : null }, s, {
        stepName: true,
      }),
      dueWords(first, s.today),
      first.by ? `asked by ${safe(first.by)}` : '',
    ),
  );
  if (first.briefId) {
    return choice(cutLines(body, WA_LIMITS.body), [
      { id: `brief:${first.briefId}`, title: 'Read the brief' },
      { id: `open:${first.path}`.slice(0, WA_LIMITS.buttonId), title: 'Open and sign' },
    ]);
  }
  return openLink(body, first.path, 'Open and sign');
}

/** Anything else COAL tells: the notification's own words, or only where it is. */
export function noticeMessage(
  n: {
    title: string;
    body: string;
    path: string | null;
    code: string | null;
    stepKey: string | null;
  },
  s: Saying,
): WaMessage {
  const path = n.path ?? '/dashboard';
  if (s.level === 'nothing') return openLink('There is news for you in COAL.', path);
  if (s.level === 'status') {
    const where = [n.code, n.stepKey ? `step ${stepLabel(n.stepKey)}` : '']
      .filter(Boolean)
      .join(', ');
    return openLink(
      where ? `There is news on ${where}. Open COAL to read it.` : 'There is news for you in COAL.',
      path,
    );
  }
  return openLink(block(bold(cut(n.title, 200)), safe(n.body)), path);
}

/** Several pieces of work under one heading, each a tap away. */
export const workListMessage = (
  heading: string,
  items: WorkFacts[],
  s: Saying,
  listButton = 'Choose one',
): WaMessage =>
  choice(
    `${bold(heading)}\n${numbered(items.map((w) => workLine(w, s)))}`,
    items.slice(0, WA_LIMITS.rows).map((w) => workRow(w, s)),
    { listButton },
  );

/** Late work brought up again, in one message however many there are. */
export function lateMessage(items: WorkFacts[], s: Saying): WaMessage {
  if (s.level === 'nothing') {
    return openLink(
      items.length === 1
        ? 'One of your tasks in COAL is late.'
        : `${items.length} of your tasks in COAL are late.`,
      '/tasks',
    );
  }
  return choice(
    block(
      bold(items.length === 1 ? 'Late' : `${items.length} things are late`),
      numbered(items.map((w) => workLine(w, s))),
    ),
    items.slice(0, WA_LIMITS.rows).map((w) => workRow(w, s)),
    { listButton: 'Choose one' },
  );
}

/** One part of a summary: a heading, its lines, and whether it gives a reason to send the summary. */
export interface SummarySection {
  title: string;
  lines: string[];
  /** Something in it needs the person or is worth telling. A summary with nothing such isn't sent. */
  matters: boolean;
}

/** One summary, or several that come at the same time, as one message. */
export function summaryMessage(
  summaries: { name: string; sections: SummarySection[] }[],
  options: Option[],
  s: Saying,
): WaMessage {
  if (s.level === 'nothing') {
    return openLink(
      `Your ${safe(summaries[0]?.name ?? 'summary')} is ready in COAL.`,
      '/dashboard',
    );
  }
  const seen = new Set<string>();
  const text = summaries
    .map((x) => {
      const sections = x.sections.filter((sec) => {
        // Two summaries at one time may hold the same subject: it is told once.
        if (sec.lines.length === 0 || seen.has(sec.title)) return false;
        seen.add(sec.title);
        return true;
      });
      if (sections.length === 0) return '';
      return block(
        `${bold(x.name)} · ${dayWordsFull(s.today)}`,
        ...sections.flatMap((sec) => ['', bold(sec.title), ...sec.lines]),
      );
    })
    .filter(Boolean)
    .join('\n\n');
  return choice(text, options.slice(0, WA_LIMITS.rows), { listButton: 'Choose one' });
}

const FULL_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const FULL_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
/** "Friday 27 November". */
export function dayWordsFull(date: DateKey): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return `${FULL_DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} ${FULL_MONTHS[m - 1]}`;
}

/**
 * The words of each approved message, and its one button. The blanks are short and hold no project
 * detail. Meta refuses one that starts or ends with a blank.
 */
export const TEMPLATE_WORDS: Record<
  WaTemplateKey,
  { body: string; button: { id: string; title: string } }
> = {
  new_work: {
    body: 'Hello {1}, you have a new task in COAL, due {2}. It is on your list now.',
    button: { id: 'show', title: 'Show me' },
  },
  request: {
    body: 'Hello {1}, a colleague asks something of you in COAL, by {2}. Please accept or decline it.',
    button: { id: 'show', title: 'Show me' },
  },
  to_sign: {
    body: 'Hello {1}, {2} in COAL for your signature.',
    button: { id: 'show', title: 'Show me' },
  },
  to_assign: {
    body: 'Hello {1}, {2} in COAL for you to give to one of your people.',
    button: { id: 'show', title: 'Show me' },
  },
  news: {
    body: 'Hello {1}, there is an update on your work in COAL.',
    button: { id: 'show', title: 'Show me' },
  },
  my_day: {
    body: 'Hello {1}, you have {2} to do in COAL today, {3} of them late.',
    button: { id: 'show', title: 'Show my day' },
  },
  summary: {
    body: 'Hello {1}, your COAL summary for {2} is ready.',
    button: { id: 'show', title: 'Show me' },
  },
  linked: {
    body: 'This phone is now linked to your COAL account, {1}. Reply STOP to end it at any time.',
    button: { id: 'menu', title: 'Show the menu' },
  },
};

/** An approved message with its blanks filled. */
export function templateMessage(template: WaTemplateKey, params: string[]): WaMessage {
  const { body, button } = TEMPLATE_WORDS[template];
  const clean = params.map((p) => cut(safe(p), 60));
  return {
    type: 'template',
    template,
    params: clean,
    body: body.replace(/\{(\d)\}/g, (_, n: string) => clean[Number(n) - 1] ?? ''),
    button,
  };
}

/** An answer of the assistant: its words without source tags, and what they rest on in one last line. */
export function answerText(
  text: string,
  citations: readonly { label: string; type: string }[],
  s: Saying,
): string {
  const words = text
    .replace(/[ \t]*\[S\d+\]/g, '')
    .replace(/^[•*]\s+/gm, '- ')
    .replace(/\*\*(.+?)\*\*/g, '*$1*')
    .replace(/^#+\s*(.+)$/gm, '*$1*')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  // A person or a list of tasks is not a source anyone looks up.
  const labels = [
    ...new Set(
      citations
        .filter((c) => !['person', 'widget', 'task'].includes(c.type))
        .map((c) => (s.level === 'everything' ? c.label : (c.label.split(' · ')[0] ?? ''))),
    ),
  ].filter(Boolean);
  if (labels.length === 0) return words;
  const from = labels.slice(0, 3).map((l) => cut(safe(l), 60));
  const more = labels.length - from.length;
  return `${words}\n\nFrom: ${from.join(' · ')}${more > 0 ? ` and ${more} more` : ''}`;
}
