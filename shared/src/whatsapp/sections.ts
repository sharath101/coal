import { stepLabel } from '../process/definition';
import type { DateKey } from '../rules/calendar';
import type { WidgetData, WidgetRow } from '../schemas/widgets';
import { bold, countOf, dayWords, safe, STATUS_MARKS, type Option } from './message';
import { workLine, workRow, type Saying, type SummarySection, type WorkFacts } from './text';

/**
 * The parts of a summary (docs/whatsapp-messages.md#summaries), from the numbers and rows the
 * Dashboard's widgets already count for the person, so the two never disagree. Pure.
 */

/** How many lines a part shows before it says how many more there are. */
const MOST = 5;
/** The same for the parts of a week's summary that only list: one screen holds all of them. */
const FEW = 3;

const text = (row: WidgetRow, key: string): string => {
  const value = row.cells[key];
  return typeof value === 'string' ? value : '';
};
const number = (row: WidgetRow, key: string): number => {
  const value = row.cells[key];
  return typeof value === 'number' ? value : 0;
};
const countIn = (data: WidgetData, key: string): number =>
  data.counts.find((c) => c.key === key)?.value ?? 0;

const withMore = (lines: string[], total: number, what = 'more in COAL', most = MOST): string[] => {
  const shown = lines.slice(0, most);
  const more = total - shown.length;
  return more > 0 ? [...shown, `and ${more} ${what}`] : shown;
};

/** What waits for the person: late and due today, to sign, to give out, and reasons to confirm. */
export interface MyWork {
  tasks: WorkFacts[];
  toSign: WorkFacts[];
  toAssign: WorkFacts[];
  /** Delays whose reason waits for the person to confirm. */
  toConfirm: number;
  /** Tasks due later this week. */
  laterThisWeek: number;
}

/** What needs the person today, in the order it is listed: the part of My work a message is sent for. */
export const needsToday = (w: MyWork, today: DateKey): WorkFacts[] => [
  ...w.tasks.filter((t) => t.daysLate > 0),
  ...w.tasks.filter((t) => t.daysLate <= 0 && t.due !== null && t.due <= today),
  ...w.toSign,
  ...w.toAssign,
];

export function myWorkSection(
  w: MyWork,
  s: Saying,
): { section: SummarySection; options: Option[] } {
  const needs = needsToday(w, s.today);
  const verb = (x: WorkFacts) =>
    w.toAssign.includes(x) ? 'Give out: ' : w.toSign.includes(x) ? 'Sign: ' : '';
  // "Sign: Sign off step 7" says it twice.
  const said = (x: WorkFacts) => {
    const words = workLine(x, s);
    return /^Sign off/.test(words) ? words : `${verb(x)}${words}`;
  };
  const most = 7;
  const lines = needs.slice(0, most).map((x, i) => `${i + 1}. ${said(x)}`);
  if (needs.length > most) lines.push(`and ${needs.length - most} more in COAL`);
  if (w.toConfirm > 0) {
    lines.push(`${countOf(w.toConfirm, 'delay')} to confirm the reason of`);
  }
  if (w.laterThisWeek > 0) lines.push(`${w.laterThisWeek} more due this week`);
  return {
    section: { title: 'Needs you', lines, matters: needs.length > 0 || w.toConfirm > 0 },
    options: needs.map((x) => workRow(x, s)),
  };
}

/** Who below me is late: names and numbers, which their managers see on My team. */
export function teamSection(data: WidgetData): SummarySection {
  const late = data.rows.filter((r) => number(r, 'overdue') > 0);
  const lines = late.map(
    (r) => `${safe(r.title)}: ${number(r, 'overdue')} late of ${number(r, 'open')} open`,
  );
  const people = countIn(data, 'people');
  return {
    title: 'Your team',
    lines:
      people === 0
        ? []
        : late.length === 0
          ? ['Everyone is on time.']
          : [
              ...withMore(lines, late.length, 'people with late work'),
              ...(late.length < people ? ['Everyone else is on time.'] : []),
            ],
    matters: late.length > 0,
  };
}

/** Why a project is off track, as the website says it. */
function reasonWords(row: WidgetRow): string {
  const step = text(row, 'reasonStep');
  const at = step ? `step ${stepLabel(step)}` : 'a step';
  const days = number(row, 'reasonDays');
  switch (text(row, 'reason')) {
    case 'checkpoint_overdue':
      return `the checkpoint at ${at} is overdue`;
    case 'launch_slipped':
      return days > 0 ? `the launch has slipped ${countOf(days, 'day')}` : 'the launch has slipped';
    case 'step_far_overdue':
    case 'step_overdue':
      return days > 0 ? `${at} is ${countOf(days, 'working day')} late` : `${at} is late`;
    case 'step_at_risk':
      return `${at} is at risk`;
    case 'milestone_far_late':
    case 'milestone_late':
      return 'a milestone is late';
    case 'milestone_at_risk':
      return 'a milestone is at risk';
    default:
      return '';
  }
}

const HEALTH: Record<string, { mark: string; words: string }> = {
  red: { mark: STATUS_MARKS.late, words: 'off track' },
  amber: { mark: STATUS_MARKS.at_risk, words: 'at risk' },
  green: { mark: STATUS_MARKS.on_track, words: 'on track' },
};

/** "🔴 *SPN-26-006* Locking plate: off track, step 13 is 6 working days late. Launch expected Fri 12 Mar." */
export function projectLine(row: WidgetRow, s: Saying): string {
  const code = text(row, 'code') || (row.title.split(' · ')[0] ?? '');
  const name = row.title.split(' · ').slice(1).join(' · ');
  const health = HEALTH[text(row, 'health')];
  const launch = text(row, 'launch');
  const words = [health?.words, reasonWords(row)].filter(Boolean).join(', ');
  return [
    `${health ? `${health.mark} ` : ''}${bold(code)}${s.level === 'everything' && name ? ` ${safe(name)}` : ''}${words ? `: ${words}` : ''}.`,
    ...(launch ? [`Launch expected ${dayWords(launch, s.today)}.`] : []),
  ].join(' ');
}

const projectOption = (row: WidgetRow, s: Saying): Option => ({
  id: `project:${row.id}`,
  title: text(row, 'code') || row.title,
  text:
    [
      s.level === 'everything' ? row.title.split(' · ').slice(1).join(' · ') : '',
      HEALTH[text(row, 'health')]?.words ?? '',
    ]
      .filter(Boolean)
      .join(' · ') || undefined,
});

/** Every project: how many are on track, and the ones that are not. */
export function projectsSection(
  data: WidgetData,
  s: Saying,
): { section: SummarySection; options: Option[] } {
  const total = countIn(data, 'projects');
  const off = data.rows.filter((r) => ['red', 'amber'].includes(text(r, 'health')));
  const lines =
    total === 0
      ? []
      : [
          `${countOf(total, 'project')}: ${countIn(data, 'onTrack')} on track, ${countIn(data, 'atRisk')} at risk, ${countIn(data, 'offTrack')} off track`,
          ...withMore(
            off.map((r) => projectLine(r, s)),
            off.length,
          ),
        ];
  return {
    section: { title: 'Projects', lines, matters: total > 0 },
    options: (off.length > 0 ? off : data.rows).map((r) => projectOption(r, s)),
  };
}

/** The projects I am on, or lead. */
export function myProjectsSection(
  data: WidgetData,
  s: Saying,
): { section: SummarySection; options: Option[] } {
  return {
    section: {
      title: 'Your projects',
      lines: withMore(
        data.rows.map((r) => projectLine(r, s)),
        data.total,
      ),
      matters: data.total > 0,
    },
    options: data.rows.map((r) => projectOption(r, s)),
  };
}

/** The late and at-risk steps and milestones, the latest first, with who has them. */
export function delaysSection(data: WidgetData, s: Saying): SummarySection {
  const lines = data.rows.map((r) => {
    const step = text(r, 'step');
    const typed = r.title.startsWith('Milestone: ');
    const what = typed
      ? s.level === 'everything'
        ? safe(r.title.replace(/^Milestone: /, 'milestone '))
        : 'a milestone'
      : `step ${stepLabel(step)}, ${safe(r.title.replace(/^Step [^:]+: /, ''))}`;
    const late = number(r, 'daysLate');
    // "Board sign-off: Mira, Chet": it is with its signers.
    const [, signers] = /^.+ sign-off: (.+)$/.exec(text(r, 'owner')) ?? [];
    const owner = text(r, 'owner');
    return `${late > 0 ? STATUS_MARKS.late : STATUS_MARKS.at_risk} ${text(r, 'project')}, ${what}: ${
      late > 0 ? `${countOf(late, 'working day')} late` : 'at risk'
    }${signers ? `, waits for ${safe(signers)} to sign` : owner ? `, with ${safe(owner)}` : ''}`;
  });
  return {
    title: 'Late or at risk',
    lines: withMore(lines, data.total, undefined, FEW),
    matters: data.total > 0,
  };
}

/** A date worked out from the plan: "about Thu 3 Dec", and "today" as it is. */
const aboutDay = (date: DateKey, s: Saying): string => {
  const words = dayWords(date, s.today);
  return /^\w+$/.test(words) ? words : `about ${words}`;
};

/** The next checkpoints, with whether what they wait for is ready. */
export function checkpointsSection(data: WidgetData, s: Saying): SummarySection {
  // The widget puts the rows of one product line together; here the nearest comes first.
  const rows = [...data.rows].sort((a, b) =>
    (text(a, 'date') || '9999').localeCompare(text(b, 'date') || '9999'),
  );
  const lines = rows.map((r) => {
    const date = text(r, 'date');
    const step = text(r, 'step');
    const signer = text(r, 'signer');
    return [
      `${text(r, 'project')}, step ${stepLabel(step)}, ${safe(r.title.replace(/^Step [^:]+: /, ''))}`,
      date ? aboutDay(date, s) : '',
      text(r, 'inputs') === 'Ready' ? 'ready' : '',
      signer ? `${safe(signer)} signs` : '',
    ]
      .filter(Boolean)
      .join(' · ');
  });
  return {
    title: 'Next checkpoints',
    lines: withMore(lines, data.total, undefined, FEW),
    matters: countIn(data, 'within14Days') > 0 || countIn(data, 'overdue') > 0,
  };
}

/** The steps of mine that open next. */
export function comingUpSection(data: WidgetData, s: Saying): SummarySection {
  const lines = data.rows.map((r) => {
    const starts = text(r, 'starts');
    return [
      `${text(r, 'project')}, ${safe(r.title.replace(/^Step /, 'step ').replace(': ', ', '))}`,
      starts ? aboutDay(starts, s) : '',
    ]
      .filter(Boolean)
      .join(' · ');
  });
  return { title: 'Coming up', lines: withMore(lines, data.total), matters: false };
}

/** What I gave others and is still open, the late first. */
export function givenSection(
  items: (WorkFacts & { to: string | null })[],
  s: Saying,
): SummarySection {
  const sorted = [...items].sort((a, b) => b.daysLate - a.daysLate);
  return {
    title: 'What you gave others',
    lines: withMore(
      sorted.map((w) => `${w.to ? `${safe(w.to)}: ` : ''}${workLine(w, s)}`),
      items.length,
    ),
    matters: sorted.some((w) => w.daysLate > 0),
  };
}

/** The share of work done on time, over the last 90 days. */
export function measuresSection(data: WidgetData): SummarySection {
  const mine = data.counts.find((c) => c.key === 'myOnTime')?.value ?? null;
  const team = data.counts.find((c) => c.key === 'teamOnTime')?.value ?? null;
  const bits = [
    ...(mine === null ? [] : [`you ${mine}%`]),
    ...(team === null ? [] : [`your team ${team}%`]),
  ];
  return {
    title: 'Done on time, last 90 days',
    lines: bits.length > 0 ? [bits.join(' · ')] : [],
    matters: false,
  };
}

/** What happened since the last summary and was not told at once. */
export function newsSection(
  items: { title: string; code: string | null; stepKey: string | null }[],
  s: Saying,
): SummarySection {
  const lines =
    s.level === 'everything'
      ? items.map((n) => `- ${safe(n.title)}`)
      : [
          ...new Set(
            items.map((n) => {
              const where = [n.code, n.stepKey ? `step ${stepLabel(n.stepKey)}` : '']
                .filter(Boolean)
                .join(', ');
              return where ? `- News on ${where}` : '- News on your work';
            }),
          ),
        ];
  return {
    title: 'What happened',
    lines: withMore(lines, lines.length),
    matters: items.length > 0,
  };
}
