import {
  addCalendarDays,
  bold,
  choice,
  dateOfInstant,
  dayName,
  dayWords,
  givenSection,
  loadWords,
  nextWorkingDay,
  safe,
  STATUS_MARKS,
  stepLabel,
  toSignMessage,
  WA_LIMITS,
  type EndpointOutput,
  type listProjects,
  type Option,
  type ProjectDetail,
  type ProjectSummary,
  type RouteView,
  type WaMessage,
  cutLines,
} from '@coal/shared';
import { leadsPeople } from '../org/chart';
import { loadCalendar } from '../schedule/calendar';
import { startGiving } from './cards';
import { chooseMessages, unlink } from './links';
import { buildSummary } from './summaries';
import { NEVER_MIND, opens, type Talk } from './talk';
import { showTask, showToAssign } from './tasks';
import { callAs, givenBy, myWorkOf, placeOf, widgetOf } from './work';

const text = (body: string): WaMessage => ({ type: 'text', body });

/** The menu, by role: everything in it is plain code, so it works without the assistant. */
export function menuMessage(
  talk: Talk,
  lead = 'What would you like to see?',
  /** The assistant can answer now, so the message may invite a question. */
  invite = talk.s.ask === true,
): WaMessage {
  const leads = leadsPeople(talk.person.actor.positionKey);
  const rows: Option[] =
    talk.s.level === 'nothing'
      ? [
          { id: 'page:day', title: 'My day', text: 'How much waits for you' },
          { id: 'page:alerts', title: 'Alerts', text: 'Fewer, pause or stop' },
          { id: 'page:help', title: 'Help' },
        ]
      : [
          { id: 'page:day', title: 'My day', text: 'Late, due today, to sign' },
          { id: 'page:sign', title: 'To sign' },
          ...(leads
            ? [
                { id: 'page:assign', title: 'Work to give out', text: 'Work that has nobody yet' },
                { id: 'page:give', title: 'Give someone work' },
                { id: 'page:team', title: 'My team', text: 'Who has what, and what is late' },
              ]
            : [{ id: 'page:give', title: 'Ask someone' }]),
          { id: 'page:projects', title: 'A project', text: 'Where it stands' },
          { id: 'page:week', title: 'The week in R&D', text: 'Every project in one message' },
          { id: 'page:given', title: 'What I gave others' },
          { id: 'page:alerts', title: 'Alerts', text: 'Fewer, pause or stop' },
          { id: 'page:help', title: 'Help' },
        ];
  return {
    type: 'list',
    body: invite ? `${lead}\n\nOr just type your question.` : lead,
    button: 'Open the menu',
    rows: rows.map((r) => ({ ...r })),
  };
}

const HELP = [
  '*COAL on WhatsApp*',
  '- Type *menu* to see what you can do here.',
  '- Answer a message of mine to talk about that one.',
  '- Type *new* to start a fresh conversation.',
  '- Type *alerts* to get fewer messages, or none for a while.',
  '- Type *stop* to unlink this phone.',
  '',
  'Signing and approving is done in COAL: I bring you to the right screen.',
  'For help from a person, ask whoever looks after COAL at Jayon.',
].join('\n');

const HEALTH = {
  green: `${STATUS_MARKS.on_track} On track`,
  amber: `${STATUS_MARKS.at_risk} At risk`,
  red: `${STATUS_MARKS.late} Off track`,
} as const;

async function showDay(talk: Talk): Promise<void> {
  const parts = leadsPeople(talk.person.actor.positionKey)
    ? (['my-work', 'team-workload'] as const)
    : (['my-work'] as const);
  const built = await buildSummary(
    talk.deps,
    talk.person,
    [{ id: 'my-day', name: 'My day', parts: [...parts] }],
    { news: false },
  );
  const { message } = built;
  // Nothing late, due or waiting: say so, rather than a heading with nothing under it.
  if (!message.body.includes('\n')) {
    return talk.say(text('Nothing is late, due today or waiting for you.'));
  }
  await talk.say(message);
}

async function showToSign(talk: Talk): Promise<void> {
  const { toSign } = await myWorkOf(talk.deps, talk.person);
  if (toSign.length === 0) return talk.say(text('Nothing waits for your signature.'));
  if (toSign.length === 1 && toSign[0]!.id.startsWith('task:')) {
    return showTask(talk, toSign[0]!.id.replace('task:', ''));
  }
  await talk.say(toSignMessage(toSign, talk.s));
}

async function showTeam(talk: Talk): Promise<void> {
  const data = await widgetOf(talk.deps, talk.person, 'team-workload');
  const lines = data.rows.map((r) => {
    const n = (key: string) => (typeof r.cells[key] === 'number' ? r.cells[key] : 0);
    const late = n('overdue');
    return `${late > 0 ? `${STATUS_MARKS.late} ` : ''}${safe(r.title)}: ${loadWords({ open: n('open'), late, dueThisWeek: n('thisWeek') })}`;
  });
  await talk.say(
    opens(
      cutLines([bold('Your team'), ...lines].join('\n'), WA_LIMITS.body),
      '/team',
      'Open My team',
    ),
  );
}

async function activeProjects(talk: Talk): Promise<ProjectSummary[]> {
  const out = await callAs<EndpointOutput<typeof listProjects>>(
    talk.deps,
    talk.person,
    'projects.list',
    { query: { 'filter[status]': 'active', limit: 100 } },
  );
  return out.items;
}

const projectRow = (talk: Talk, p: ProjectSummary): Option => ({
  id: `project:${p.id}`,
  title: p.code,
  text: [talk.s.level === 'everything' ? p.name : '', p.health ? HEALTH[p.health].slice(3) : '']
    .filter(Boolean)
    .join(' · '),
});

async function showProjects(talk: Talk): Promise<void> {
  const all = await activeProjects(talk);
  if (all.length === 0) return talk.say(text('No project is running now.'));
  const more = all.length > 10;
  if (more) await talk.ask({ kind: 'find_project' });
  await talk.say(
    choice(
      `Which project?${more ? ' Choose, or type its code.' : ''}`,
      all.map((p) => projectRow(talk, p)),
      {
        listButton: 'Choose a project',
        ...(more && { more: { id: 'page:find', title: 'Another one' } }),
      },
    ),
  );
}

/** Where a project stands: its health, the steps open now and who has them, and the launch. */
export async function showProject(talk: Talk, id: string): Promise<void> {
  const { deps, person, s } = talk;
  const [p, route] = await Promise.all([
    callAs<ProjectDetail>(deps, person, 'projects.get', { params: { id } }),
    callAs<RouteView>(deps, person, 'projects.route', { params: { id } }),
  ]);
  const open = route.steps.filter((st) =>
    ['in_progress', 'in_review', 'returned'].includes(st.status),
  );
  const line = (st: RouteView['steps'][number]) => {
    const who = st.withSigners
      ? `with the ${st.withSigners.signer.name} to sign`
      : [
          ...new Set(
            st.tasks.flatMap((t) =>
              t.kind === 'work' && t.assignee ? [safe(t.assignee.name)] : [],
            ),
          ),
        ].join(', ');
    const late = st.daysLate > 0 ? `${STATUS_MARKS.late} ${st.daysLate} working days late` : '';
    return `- Step ${stepLabel(st.key)}, ${safe(st.name)}${who ? `: ${who}` : ''}${late ? ` · ${late}` : st.forecastEnd ? ` · until ${dayName(st.forecastEnd, s.today)}` : ''}`;
  };
  const body = [
    `${bold(p.code)}${s.level === 'everything' ? ` ${safe(p.name)}` : ''}`,
    [p.health ? HEALTH[p.health] : safe(p.status.replace('_', ' ')), `stage ${p.stage} of 6`].join(
      ' · ',
    ),
    ...(open.length > 0 ? ['', bold('Now'), ...open.map(line)] : []),
    '',
    ...(p.forecastLaunch
      ? [
          `Launch expected ${dayName(p.forecastLaunch, s.today)}${
            p.plannedLaunch && p.plannedLaunch !== p.forecastLaunch
              ? `, planned ${dayName(p.plannedLaunch, s.today)}`
              : ''
          }`,
        ]
      : []),
  ].join('\n');
  await talk.say(opens(cutLines(body, WA_LIMITS.body), `/projects/${id}`, 'Open the project'), {
    projectId: id,
  });
}

/** Typed words after "which project?": its code, or a part of its name. */
export async function findProjectBy(talk: Talk, words: string): Promise<boolean> {
  const q = words.toLowerCase();
  const found = (await activeProjects(talk)).filter(
    (p) => p.code.toLowerCase().includes(q) || p.name.toLowerCase().includes(q),
  );
  if (found.length === 0) return false;
  await talk.ask(null);
  if (found.length === 1) await showProject(talk, found[0]!.id);
  else
    await talk.say(
      choice(
        'Which one?',
        found.map((p) => projectRow(talk, p)),
        { listButton: 'Choose a project' },
      ),
    );
  return true;
}

async function showWeek(talk: Talk): Promise<void> {
  const built = await buildSummary(
    talk.deps,
    talk.person,
    [
      {
        id: 'week-in-rnd',
        name: 'R&D today',
        parts: ['pipeline', 'delays-risks', 'upcoming-checkpoints'],
      },
    ],
    { news: false },
  );
  await talk.say(built.message);
}

async function showGiven(talk: Talk): Promise<void> {
  const items = await givenBy(talk.deps, talk.person);
  if (items.length === 0) return talk.say(text('Nothing you gave others is open.'));
  const { title, lines } = givenSection(items, talk.s);
  await talk.say(
    opens(cutLines([bold(title), ...lines].join('\n'), WA_LIMITS.body), '/tasks?scope=sent'),
  );
}

export async function showAlerts(talk: Talk): Promise<void> {
  const { choice: chosen, pausedUntil } = talk.person.link;
  const today = dateOfInstant(talk.deps.now());
  if (pausedUntil && pausedUntil > today) {
    return talk.say(
      choice(`Paused until ${dayWords(pausedUntil, today)}. Nothing is sent before then.`, [
        { id: 'alerts:resume', title: 'Start again now' },
        { id: 'alerts:stop', title: 'Stop for good' },
      ]),
    );
  }
  await talk.say(
    choice(
      chosen === 'fewer'
        ? 'You get new work the moment it is given, and your summaries. Nothing else.'
        : 'You get new work the moment it is given, what needs you, and your summaries.',
      [
        chosen === 'fewer'
          ? { id: 'alerts:all', title: 'Tell me more' }
          : { id: 'alerts:fewer', title: 'Fewer messages' },
        { id: 'alerts:pause', title: 'Pause for a while' },
        { id: 'alerts:stop', title: 'Stop for good' },
      ],
    ),
  );
}

/** Takes the person at their word: the phone is unlinked, and nothing more is sent. */
export async function stopAll(talk: Talk): Promise<void> {
  await unlink(talk.deps, talk.person.ctx, talk.person.actor, 'stop');
  await talk.say(
    text(
      'This phone is unlinked. You get nothing more from COAL here. To start again, link it from your profile in COAL.',
    ),
  );
}

async function setAlerts(talk: Talk, what: string): Promise<void> {
  const { deps, person } = talk;
  const set = (patch: Parameters<typeof chooseMessages>[3]) =>
    chooseMessages(deps, person.ctx, person.actor, patch);
  const today = dateOfInstant(deps.now());
  switch (what) {
    case 'fewer':
      await set({ choice: 'fewer' });
      return talk.say(text('Done. From now on: new work, and your summaries.'));
    case 'all':
      await set({ choice: 'all' });
      return talk.say(text('Done. From now on: also what needs you, as it happens.'));
    case 'resume':
      await set({ pausedUntil: null });
      return talk.say(text('Welcome back. You get messages again.'));
    case 'pause': {
      const cal = await loadCalendar(deps.db, deps.config.orgId);
      const days = [1, 7, 14].map((n) => nextWorkingDay(cal, addCalendarDays(today, n)));
      return talk.say(
        choice(
          'Until when?',
          [...new Set(days)].map((d) => ({ id: `pause:${d}`, title: dayName(d, today) })),
        ),
      );
    }
    case 'stop':
      return talk.say(
        choice('Unlink this phone? You get nothing more here. Your work stays in COAL.', [
          { id: 'stop', title: 'Yes, unlink it' },
          { id: 'never', title: 'No' },
        ]),
      );
  }
}

export async function pauseUntil(talk: Talk, day: string): Promise<void> {
  await chooseMessages(talk.deps, talk.person.ctx, talk.person.actor, { pausedUntil: day });
  await talk.say(
    text(
      `Paused. You hear from COAL again on ${dayName(day, talk.s.today)}. Type *alerts* to change it.`,
    ),
  );
}

/** What a document waiting for my signature is, and the way to its signing screen. */
async function showToSignOne(talk: Talk, id: string): Promise<void> {
  const { toSign } = await myWorkOf(talk.deps, talk.person);
  const item = toSign.find((w) => w.id === `sign:${id}`);
  if (!item) return talk.say(text('This does not wait for your signature any more.'));
  const projectId = /^\/projects\/([^?]+)/.exec(item.path)?.[1];
  const place = projectId ? await placeOf(talk.deps, projectId) : null;
  await talk.say(toSignMessage([{ ...item, project: place?.project ?? item.project }], talk.s));
}

/** Runs one tap of the menu and what it leads to. Returns false when it isn't one of these. */
export async function tapPage(talk: Talk, verb: string, args: string[]): Promise<boolean> {
  const [what = ''] = args;
  if (verb === 'project') await showProject(talk, what);
  else if (verb === 'sign') await showToSignOne(talk, what);
  else if (verb === 'alerts') await setAlerts(talk, what);
  else if (verb === 'pause') await pauseUntil(talk, what);
  else if (verb === 'stop') await stopAll(talk);
  else if (verb === 'open') {
    await talk.say(opens('Here it is in COAL.', args.join(':')));
  } else if (verb === 'page') await showPage(talk, what);
  else return false;
  return true;
}

async function showPage(talk: Talk, page: string): Promise<void> {
  switch (page) {
    case 'day':
      return showDay(talk);
    case 'sign':
      return showToSign(talk);
    case 'assign':
      return showToAssign(talk);
    case 'give':
      return startGiving(talk);
    case 'team':
      return showTeam(talk);
    case 'projects':
      return showProjects(talk);
    case 'find':
      await talk.ask({ kind: 'find_project' });
      return talk.say(choice('Type its code, or a part of its name.', [NEVER_MIND]));
    case 'week':
      return showWeek(talk);
    case 'given':
      return showGiven(talk);
    case 'alerts':
      return showAlerts(talk);
    case 'help':
      return talk.say(text(HELP));
    default:
      return talk.say(menuMessage(talk));
  }
}
