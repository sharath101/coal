import {
  bold,
  choice,
  cut,
  cutLines,
  dayName,
  safe,
  stepLabel,
  WA_LIMITS,
  type ActionPreview,
  type CreateTaskBody,
  type Proposal,
  type ProposalAction,
  type WaMessage,
} from '@coal/shared';
import { AppError } from '../../core/http/errors';
import type { Flow } from './flow';
import { dayFrom, likelyPeople, peopleCalled, whichDay, whichPerson, type Picked } from './people';
import { NEVER_MIND, opens, type Talk } from './talk';
import { callAs, placeOf } from './work';

const text = (body: string): WaMessage => ({ type: 'text', body });

/** The card's one action, when it gives someone work: the kind that can be changed here. */
const givingOf = (p: Proposal): (Partial<CreateTaskBody> & { title: string }) | null => {
  const [only] = p.actions;
  return p.actions.length === 1 && only?.endpoint === 'tasks.create'
    ? ((only.body ?? {}) as Partial<CreateTaskBody> & { title: string })
    : null;
};

const told = (preview: ActionPreview): string =>
  preview.notified.length > 0
    ? `${preview.notified.map((p) => safe(p.name)).join(', ')} will be told.`
    : '';

/** What a card would do, in full: never cut, because what is confirmed is always seen whole. */
async function cardWords(talk: Talk, p: Proposal): Promise<string> {
  const giving = givingOf(p);
  const [preview] = p.preview.actions;
  if (giving && preview) {
    const task = preview.effects.tasks[0];
    const place = giving.projectId ? await placeOf(talk.deps, giving.projectId) : null;
    const who = task?.assignee?.name;
    const verb = task?.kind === 'request' ? 'Ask' : task?.kind === 'own' ? '' : 'Give work to';
    const name = giving.stepKey ? place?.stepName(giving.stepKey) : null;
    return [
      bold(who && verb ? `${verb} ${who}` : 'Add to your own list'),
      safe(giving.title),
      ...(giving.body ? [safe(giving.body)] : []),
      '',
      ...(place
        ? [
            `Project: ${place.project.code} ${safe(place.project.name)}${
              giving.stepKey
                ? `, step ${stepLabel(giving.stepKey)}${name ? `, ${safe(name)}` : ''}`
                : ''
            }`,
          ]
        : []),
      ...(giving.dueOn ? [`Due: ${dayName(giving.dueOn, talk.s.today)}`] : []),
      ...(giving.wants === 'document' ? ['Comes back: a document'] : []),
      ...(giving.wants === 'entries' ? ['Comes back: entries in the step’s document'] : []),
      ...preview.effects.warnings.map((w) => `\n${safe(w)}`),
      '',
      told(preview),
    ]
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  return [
    bold(p.title),
    ...p.preview.actions.flatMap((a, i) => [
      `${p.preview.actions.length > 1 ? `${i + 1}. ` : ''}${safe(a.summary)}`,
      ...a.effects.warnings.map((w) => safe(w)),
    ]),
    '',
    [...new Set(p.preview.actions.map(told).filter(Boolean))].join(' '),
  ]
    .join('\n')
    .trim();
}

/** Where a card is confirmed on the website: in the chat that prepared it. */
const pathOf = (p: Proposal) => (p.chatId ? `/workstation?chat=${p.chatId}` : '/workstation');

/**
 * An action card (docs/whatsapp-messages.md#action-cards): what will happen, who is told, and three
 * buttons that name this card in this version, so an old message can't confirm a changed one. A
 * card too long for one message, or one that needs a real screen, is confirmed on the website.
 */
export async function cardMessage(talk: Talk, p: Proposal, lead = ''): Promise<WaMessage> {
  const words = await cardWords(talk, p);
  const body = lead ? `${lead}\n\n${words}` : words;
  const needsScreen = p.preview.actions.some((a) => a.detail) || body.length > WA_LIMITS.body;
  if (needsScreen) {
    return opens(
      cutLines(
        `${lead ? `${lead}\n\n` : ''}${bold(p.title)}\nThis card is too long to show whole here. Read it and confirm it in COAL.`,
        WA_LIMITS.body,
      ),
      pathOf(p),
      'Open the card',
    );
  }
  return choice(body, [
    { id: `card:${p.id}:${p.version}:yes`, title: 'Confirm' },
    { id: `card:${p.id}:${p.version}:change`, title: 'Change' },
    { id: `card:${p.id}:${p.version}:no`, title: 'Cancel' },
  ]);
}

const readCard = (talk: Talk, id: string): Promise<Proposal> =>
  callAs<Proposal>(talk.deps, talk.person, 'proposals.get', { params: { id } });

/** Says a card again when it is still open; else what became of it. */
export async function sayCard(talk: Talk, id: string, lead = ''): Promise<void> {
  const p = await readCard(talk, id);
  if (p.status === 'pending') return talk.say(await cardMessage(talk, p, lead));
  await talk.say(
    text(
      p.status === 'confirmed'
        ? 'This card was confirmed.'
        : `This card has ${p.status === 'expired' ? 'run out' : 'been cancelled'}. Nothing was done.`,
    ),
  );
}

/** The words after a card was carried out: what is true now. */
function doneWords(talk: Talk, p: Proposal): string {
  const giving = givingOf(p);
  const task = p.preview.actions[0]?.effects.tasks[0];
  if (giving && task) {
    const due = giving.dueOn ? `, due ${dayName(giving.dueOn, talk.s.today)}` : '';
    if (task.kind === 'own') return `Done. It is on your list${due}.`;
    const who = safe(task.assignee?.name ?? 'They');
    return task.kind === 'request' ? `Done. ${who} is asked${due}.` : `Done. ${who} has it${due}.`;
  }
  return `Done. ${p.preview.actions.map((a) => safe(a.summary)).join('. ')}.`.slice(0, 1500);
}

async function confirm(talk: Talk, id: string, version: string): Promise<void> {
  try {
    const p = await callAs<Proposal>(talk.deps, talk.person, 'proposals.confirm', {
      params: { id },
      ifMatch: version,
    });
    await talk.say(text(doneWords(talk, p)));
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    // Nothing was done: the person sees what it would do now, and decides again.
    if (error.code === 'PREVIEW_CHANGED') {
      return sayCard(
        talk,
        id,
        'Something changed meanwhile, so nothing was done. Now it would be:',
      );
    }
    if (error.code === 'VERSION_CONFLICT') {
      return sayCard(talk, id, 'This card was changed after that message. It is now:');
    }
    throw error;
  }
}

/** Puts one changed detail into the card, which becomes its next version: the old buttons stop working. */
async function changeCard(
  talk: Talk,
  id: string,
  change: Partial<Pick<CreateTaskBody, 'assigneeId' | 'dueOn' | 'title'>>,
): Promise<void> {
  const p = await readCard(talk, id);
  const [action] = p.actions as [ProposalAction];
  if (p.status !== 'pending' || !givingOf(p)) return sayCard(talk, id);
  const next = await callAs<Proposal>(talk.deps, talk.person, 'proposals.update', {
    params: { id },
    ifMatch: String(p.version),
    body: { actions: [{ ...action, body: { ...(action.body as object), ...change } }] },
  });
  await talk.ask(null);
  await talk.say(await cardMessage(talk, next));
}

/** Runs one tap about a card. Returns false when it isn't one of these. */
export async function tapCard(talk: Talk, verb: string, args: string[]): Promise<boolean> {
  const [id = '', second = '', third = ''] = args;
  switch (verb) {
    case 'card': {
      if (third === 'yes') await confirm(talk, id, second);
      else if (third === 'no') {
        await callAs(talk.deps, talk.person, 'proposals.reject', { params: { id } });
        await talk.say(text('Cancelled. Nothing was done.'));
      } else await askWhatToChange(talk, id);
      return true;
    }
    case 'cardset':
      if (second === 'who') {
        await talk.ask({ kind: 'card', proposalId: id, asks: 'who' });
        const people = await likelyPeople(talk);
        await talk.say(
          people.length > 0
            ? whichPerson(
                'Who should it be? Choose, or type a name.',
                people,
                (u) => `cardwho:${id}:${u}`,
              )
            : choice('Who should it be? Type the name.', [NEVER_MIND]),
        );
      } else if (second === 'when') {
        await talk.ask({ kind: 'card', proposalId: id, asks: 'when' });
        await talk.say(await whichDay(talk, 'By when?', (d) => `cardday:${id}:${d}`));
      } else {
        await talk.ask({ kind: 'card', proposalId: id, asks: 'words' });
        await talk.say(choice('Type the work in your words, as it should read.', [NEVER_MIND]));
      }
      return true;
    case 'cardwho':
      await changeCard(talk, id, { assigneeId: second });
      return true;
    case 'cardday':
      await changeCard(talk, id, { dueOn: second });
      return true;
    default:
      return false;
  }
}

async function askWhatToChange(talk: Talk, id: string): Promise<void> {
  const p = await readCard(talk, id);
  if (p.status !== 'pending') return sayCard(talk, id);
  if (!givingOf(p)) {
    return talk.say(
      talk.s.ask
        ? text('What should be different? Type it, such as “make it Friday”.')
        : opens('Change it in COAL.', pathOf(p)),
    );
  }
  await talk.say(
    choice('What should be different?', [
      { id: `cardset:${id}:who`, title: 'The person' },
      { id: `cardset:${id}:when`, title: 'The date' },
      { id: `cardset:${id}:words`, title: 'The words' },
    ]),
  );
}

/** Typed words that answer what COAL asked about a card. */
export async function answerCard(
  talk: Talk,
  flow: Extract<Flow, { kind: 'card' }>,
  words: string,
): Promise<void> {
  const id = flow.proposalId;
  if (flow.asks === 'words') {
    if (words.length < 3) return talk.say(text('A few words more, please.'));
    return changeCard(talk, id, { title: words.slice(0, 200) });
  }
  if (flow.asks === 'when') {
    const read = dayFrom(talk, words);
    return 'problem' in read
      ? talk.say(text(read.problem))
      : changeCard(talk, id, { dueOn: read.day });
  }
  const people = await peopleCalled(talk, words);
  if (people.length === 1) return changeCard(talk, id, { assigneeId: people[0]!.id });
  await talk.say(
    people.length === 0
      ? text(`I know nobody called “${safe(cut(words, 40))}”. Type another name.`)
      : whichPerson('Which one?', people, (u) => `cardwho:${id}:${u}`),
  );
}

// Give someone work, without the assistant: who, what, by when, then the same card

type GiveFlow = Extract<Flow, { kind: 'give' }>;

export async function startGiving(talk: Talk): Promise<void> {
  await talk.ask({ kind: 'give', asks: 'who' });
  const people = await likelyPeople(talk);
  await talk.say(
    people.length > 0
      ? whichPerson('Who is it for? Choose, or type a name.', people, (u) => `givewho:${u}`)
      : choice('Who is it for? Type the name.', [NEVER_MIND]),
  );
}

export async function givingTo(talk: Talk, to: Picked): Promise<void> {
  await talk.ask({ kind: 'give', asks: 'what', personId: to.id, personName: to.name });
  await talk.say(
    choice(`What should ${safe(to.name)} do? Type it, such as “Rerun the FEA with 3 mm walls”.`, [
      NEVER_MIND,
    ]),
  );
}

export async function givingBy(talk: Talk, dueOn: string): Promise<void> {
  const flow = talk.person.link.flow;
  if (flow?.kind !== 'give' || !flow.personId || !flow.title) {
    return talk.say(text('I have lost the thread of that. Type *menu* and start again.'));
  }
  const card = await callAs<Proposal>(talk.deps, talk.person, 'proposals.create', {
    body: {
      title: `Give work to ${flow.personName ?? 'someone'}`.slice(0, 200),
      actions: [
        {
          endpoint: 'tasks.create',
          body: { title: flow.title, assigneeId: flow.personId, dueOn },
        },
      ],
    },
  });
  await talk.ask(null);
  await talk.say(await cardMessage(talk, card));
}

export async function answerGiving(talk: Talk, flow: GiveFlow, words: string): Promise<void> {
  if (flow.asks === 'who') {
    const people = await peopleCalled(talk, words);
    if (people.length === 1) return givingTo(talk, people[0]!);
    return talk.say(
      people.length === 0
        ? text(`I know nobody called “${safe(cut(words, 40))}”. Type another name.`)
        : whichPerson('Which one?', people, (u) => `givewho:${u}`),
    );
  }
  if (flow.asks === 'what') {
    if (words.length < 3) return talk.say(text('A few words more, please.'));
    await talk.ask({ ...flow, title: cut(words, 200), asks: 'when' });
    return talk.say(await whichDay(talk, 'By when?', (d) => `giveday:${d}`));
  }
  const read = dayFrom(talk, words);
  return 'problem' in read ? talk.say(text(read.problem)) : givingBy(talk, read.day);
}
