import {
  bold,
  choice,
  cut,
  cutLines,
  dayName,
  dayWords,
  dueWords,
  DEVIATION_REASONS,
  numbered,
  safe,
  stepLabel,
  toAssignMessage,
  WA_LIMITS,
  workListMessage,
  type Deviation,
  type Option,
  type Task,
  type WaMessage,
} from '@coal/shared';
import { AppError } from '../../core/http/errors';
import type { Flow } from './flow';
import { dayFrom, peopleCalled, whichDay, whichPerson } from './people';
import { NEVER_MIND, opens, type Talk } from './talk';
import { callAs, candidatesFor, factsOfTask, myWorkOf, placeOf, readTask } from './work';

type Reason = (typeof DEVIATION_REASONS)[number];

/** Why work is late, in the words of the website's form. */
const REASONS: Record<Reason, string> = {
  waiting_for_step: 'Waiting for another step',
  vendor_delay: 'Vendor delay',
  test_lab_delay: 'Test lab delay',
  rework: 'Rework',
  person_unavailable: 'Person unavailable',
  scope_change: 'Scope change',
  other: 'Something else',
};
const isReason = (x: string): x is Reason => (DEVIATION_REASONS as readonly string[]).includes(x);

const text = (body: string): WaMessage => ({ type: 'text', body });
const GONE = 'This is not on your list any more. It was done, or given to someone else.';

const isMine = (talk: Talk, task: Task) => task.assignee?.id === talk.person.actor.userId;
const isOpen = (task: Task) => ['open', 'waiting'].includes(task.status);

/** One piece of work: what it is, and what the person can do with it now, one tap each. */
export async function showTask(talk: Talk, id: string): Promise<void> {
  const { deps, person, s } = talk;
  const task = await readTask(deps, person, id);
  if (!task) return talk.say(text(GONE));
  const facts = await factsOfTask(deps, task);
  if (!task.assignee && isOpen(task) && task.assigners.some((a) => a.id === person.actor.userId)) {
    return talk.say(toAssignMessage(facts, await candidatesFor(deps, person, id), s), {
      taskId: id,
    });
  }
  const shown = s.level === 'everything' || !facts.typed;
  const where = facts.project
    ? `${facts.project.code}${s.level === 'everything' ? ` ${safe(facts.project.name)}` : ''}${
        facts.step
          ? `, step ${stepLabel(facts.step.key)}${facts.step.name ? `, ${safe(facts.step.name)}` : ''}`
          : ''
      }`
    : '';
  const last = task.notes.at(-1);
  const state =
    task.status === 'done'
      ? `Done by ${safe(task.assignee?.name ?? 'someone')}`
      : task.waitingOn
        ? `With ${safe(task.waitingOn.signer.name)} for signing: ${
            task.waitingOn.pending.map((p) => safe(p.name)).join(', ') || 'waiting'
          }`
        : dueWords(facts, s.today).replace(/^due/, 'Due');
  const body = cutLines(
    [
      bold(shown ? cut(task.title, 200) : 'A task'),
      where,
      state,
      ...(task.assignedBy && isMine(talk, task) ? [`From ${safe(task.assignedBy.name)}`] : []),
      ...(task.assignee && !isMine(talk, task) ? [`With ${safe(task.assignee.name)}`] : []),
      ...(shown && task.wants === 'document' ? ['Comes back with a document'] : []),
      ...(shown && task.body ? ['', safe(cut(task.body, 500))] : []),
      ...(shown && last ? ['', `${safe(last.by.name)}: “${safe(cut(last.body, 200))}”`] : []),
    ]
      .filter((l, i, all) => l !== '' || all[i - 1] !== '')
      .join('\n'),
    WA_LIMITS.body,
  );
  const open: Option = { id: `open:${facts.path}`, title: 'Open in COAL' };
  const buttons: Option[] = [];
  if (isMine(talk, task) && isOpen(task)) {
    if (task.request?.state === 'pending') {
      buttons.push(
        { id: `accept:${id}`, title: 'Accept' },
        { id: `decline:${id}`, title: 'Decline' },
      );
    } else if (task.kind === 'sign') {
      const projectId = task.subject?.id;
      const place = projectId ? await placeOf(deps, projectId) : null;
      if (projectId && task.stepKey && place?.isCheckpoint(task.stepKey)) {
        buttons.push({ id: `brief:${projectId}:${task.stepKey}`, title: 'Read the brief' });
      }
      open.title = 'Open and sign';
    } else if (task.waitingOn) {
      if (!task.waitingOn.remindedToday && task.subject && task.stepKey) {
        buttons.push({ id: `remind:${task.subject.id}:${task.stepKey}`, title: 'Remind them' });
      }
    } else {
      if (!task.followsStep) buttons.push({ id: `done:${id}`, title: 'Mark it done' });
      if (task.onPlan && facts.daysLate > 0) {
        buttons.push({ id: `late:${id}`, title: 'Say why it is late' });
      }
    }
  }
  if (buttons.length === 0) return talk.say(opens(body, facts.path, open.title), { taskId: id });
  await talk.say(choice(body, [...buttons, open]), {
    taskId: id,
    projectId: task.subject?.id ?? null,
    stepKey: task.stepKey,
  });
}

/** What waits for the person to give to one of their people. */
export async function showToAssign(talk: Talk): Promise<void> {
  const { toAssign } = await myWorkOf(talk.deps, talk.person);
  if (toAssign.length === 0) return talk.say(text('No work waits for you to give out.'));
  if (toAssign.length === 1) return showTask(talk, toAssign[0]!.id.replace('task:', ''));
  await talk.say(
    workListMessage(`${toAssign.length} pieces of work have nobody yet`, toAssign, talk.s),
  );
}

/** Runs one tap about a task. Returns false when it isn't one of these. */
export async function tapTask(talk: Talk, verb: string, args: string[]): Promise<boolean> {
  const { deps, person, s } = talk;
  const [id = '', second = ''] = args;
  switch (verb) {
    case 'task':
    case 'assign':
      await showTask(talk, id);
      return true;

    case 'accept': {
      const task = await callAs<Task>(deps, person, 'tasks.accept', { params: { id } });
      await talk.say(
        text(
          `It is your task now${task.dueOn ? `, due ${dayWords(task.dueOn, s.today)}` : ''}. ${safe(task.assignedBy?.name ?? 'The person who asked')} is told.`,
        ),
        { taskId: id },
      );
      return true;
    }

    case 'decline': {
      const task = await readTask(deps, person, id);
      if (task?.request?.state !== 'pending') {
        await talk.say(text('This request has already been answered.'));
        return true;
      }
      await talk.ask({ kind: 'decline', taskId: id });
      await talk.say(
        choice(
          `Why not? Type a few words. ${safe(task.assignedBy?.name ?? 'The person who asked')} sees them, and the request is declined.`,
          [NEVER_MIND],
        ),
      );
      return true;
    }

    case 'done': {
      const task = await readTask(deps, person, id);
      if (!task || !isMine(talk, task) || !isOpen(task)) {
        await talk.say(text(GONE));
        return true;
      }
      const facts = await factsOfTask(deps, task);
      if (task.wants === 'document') {
        await talk.say(
          opens('This asks for a document back. Add the file in COAL, and it is done.', facts.path),
        );
        return true;
      }
      const told =
        task.assignedBy && task.assignedBy.id !== person.actor.userId
          ? ` ${safe(task.assignedBy.name)} is told.`
          : '';
      await talk.say(
        choice(`Mark “${safe(cut(task.title, 200))}” as done?${told}`, [
          { id: `doneyes:${id}`, title: 'Yes, done' },
          { id: `donenote:${id}`, title: 'Add a note' },
          { id: 'never', title: 'Not yet' },
        ]),
        { taskId: id },
      );
      return true;
    }
    case 'doneyes':
      await finish(talk, id, {});
      return true;
    case 'donenote':
      await talk.ask({ kind: 'done_note', taskId: id });
      await talk.say(
        choice('Type the note. It is kept on the task, and the task is done.', [NEVER_MIND]),
      );
      return true;

    case 'give': {
      const people = await candidatesFor(deps, person, id);
      const to = people.find((p) => p.id === second);
      if (!to) {
        await showTask(talk, id);
        return true;
      }
      await confirmGiving(talk, id, to);
      return true;
    }
    case 'giveyes': {
      const task = await callAs<Task>(deps, person, 'tasks.assign', {
        params: { id },
        body: { assigneeId: second },
      });
      await talk.say(
        text(
          `Done. ${safe(task.assignee?.name ?? 'They')} has it${task.dueOn ? `, due ${dayWords(task.dueOn, s.today)}` : ''}.`,
        ),
        { taskId: id },
      );
      return true;
    }
    case 'givemore':
      await talk.ask({ kind: 'assign_who', taskId: id });
      await talk.say(choice('Type the name of the person.', [NEVER_MIND]));
      return true;
    case 'later':
      await talk.say(text('Fine. It waits for you in the menu, under *Work to give out*.'));
      return true;

    case 'remind': {
      const out = await callAs<{ reminded: { name: string }[] }>(deps, person, 'steps.remind', {
        params: { id, key: second },
      });
      await talk.say(
        text(`Reminded: ${out.reminded.map((p) => safe(p.name)).join(', ') || 'the signers'}.`),
      );
      return true;
    }

    case 'reason': {
      const d = await callAs<Deviation>(deps, person, 'deviations.review', {
        params: { id },
        body: { outcome: 'confirmed' },
      });
      await talk.say(
        text(`Confirmed${d.newDate ? `: the new date is ${dayName(d.newDate, s.today)}` : ''}.`),
      );
      return true;
    }

    case 'late':
      await startLate(talk, id);
      return true;
    case 'latewhy':
      if (isReason(second)) await lateReason(talk, id, second);
      return true;
    case 'latewho':
      await lateWho(talk, id);
      return true;
    case 'lateperson':
      await lateCause(talk, { causeUserId: id, causeName: await nameOf(talk, id) });
      return true;
    case 'lateday':
      await lateDay(talk, id);
      return true;
    case 'lateyes':
      await recordLate(talk);
      return true;
    default:
      return false;
  }
}

async function confirmGiving(
  talk: Talk,
  taskId: string,
  to: { id: string; name: string },
): Promise<void> {
  const task = await readTask(talk.deps, talk.person, taskId);
  if (!task || task.assignee) return talk.say(text('Someone has this work already.'));
  const facts = await factsOfTask(talk.deps, task);
  const what = facts.step?.name
    ? `step ${stepLabel(facts.step.key)}, ${safe(facts.step.name)}, on ${facts.project?.code ?? 'the project'}`
    : `“${safe(cut(task.title, 200))}”`;
  const yes = `Give it to ${to.name}`;
  await talk.say(
    choice(
      [
        `Give ${what} to ${bold(to.name)}${facts.due ? `, due ${dayWords(facts.due, talk.s.today)}` : ''}?`,
        '',
        `${safe(to.name)} joins the project's team and is told now.`,
      ].join('\n'),
      [
        {
          id: `giveyes:${taskId}:${to.id}`,
          title: yes.length <= WA_LIMITS.buttonTitle ? yes : 'Yes, give it',
        },
        { id: `assign:${taskId}`, title: 'Someone else' },
        { id: 'never', title: 'Cancel' },
      ],
    ),
    { taskId },
  );
}

/** Marks a task done; asks why when it is late, since given work is finished late with a reason. */
async function finish(
  talk: Talk,
  id: string,
  body: { note?: string; lateReason?: string },
): Promise<void> {
  try {
    const task = await callAs<Task>(talk.deps, talk.person, 'tasks.update', {
      params: { id },
      body: { status: 'done', ...body },
    });
    const giver =
      task.assignedBy && task.assignedBy.id !== talk.person.actor.userId
        ? ` ${safe(task.assignedBy.name)} is told.`
        : '';
    await talk.say(text(`Done.${giver}`), { taskId: id });
  } catch (error) {
    if (error instanceof AppError && error.code === 'REASON_NEEDED') {
      await talk.ask({ kind: 'done_late', taskId: id, ...(body.note && { note: body.note }) });
      await talk.say(choice('It was late. Say in a few words why, and it is done.', [NEVER_MIND]));
      return;
    }
    if (error instanceof AppError && error.code === 'DEVIATION_REQUIRED') {
      await startLate(talk, id);
      return;
    }
    throw error;
  }
}

// Why work is late: the website's form, one question at a time

async function startLate(talk: Talk, taskId: string): Promise<void> {
  const task = await readTask(talk.deps, talk.person, taskId);
  if (!task || !isMine(talk, task) || !isOpen(task)) return talk.say(text(GONE));
  await talk.ask(null);
  await talk.say(
    choice(
      [
        bold(cut(task.title, 200)),
        task.dueOn ? `It was due ${dayWords(task.dueOn, talk.s.today)}.` : '',
        '',
        'What held it up?',
      ].join('\n'),
      DEVIATION_REASONS.map((r) => ({ id: `latewhy:${taskId}:${r}`, title: REASONS[r] })),
      { listButton: 'Choose a reason' },
    ),
    { taskId },
  );
}

async function lateReason(talk: Talk, taskId: string, reason: Reason): Promise<void> {
  const base = { kind: 'late', taskId, reason } as const;
  if (reason === 'vendor_delay' || reason === 'test_lab_delay') {
    await talk.ask({ ...base, asks: 'cause_party' });
    return talk.say(
      choice(
        reason === 'vendor_delay' ? 'Which vendor? Type the name.' : 'Which lab? Type the name.',
        [NEVER_MIND],
      ),
    );
  }
  await talk.ask({ ...base, asks: 'cause_who' });
  await talk.say(
    choice('Who or what caused it?', [
      { id: 'latewho:me', title: 'I did' },
      { id: 'latewho:person', title: 'Someone else' },
      { id: 'latewho:outside', title: 'An outside company' },
    ]),
  );
}

type LateFlow = Extract<Flow, { kind: 'late' }>;
const lateFlow = (talk: Talk): LateFlow | null =>
  talk.person.link.flow?.kind === 'late' ? talk.person.link.flow : null;
const LOST = 'I have lost the thread of that. Open the task again and choose *Say why it is late*.';

async function lateWho(talk: Talk, who: string): Promise<void> {
  const flow = lateFlow(talk);
  if (!flow) return talk.say(text(LOST));
  if (who === 'me') {
    return lateCause(talk, {
      causeUserId: talk.person.actor.userId,
      causeName: talk.person.actor.name,
    });
  }
  if (who === 'outside') {
    await talk.ask({ ...flow, asks: 'cause_party' });
    return talk.say(choice('Which company? Type the name.', [NEVER_MIND]));
  }
  await talk.ask({ ...flow, asks: 'cause_who' });
  await talk.say(choice('Who? Type the name.', [NEVER_MIND]));
}

async function lateCause(
  talk: Talk,
  cause: { causeUserId?: string; causeName?: string; causeParty?: string },
): Promise<void> {
  const flow = lateFlow(talk);
  if (!flow) return talk.say(text(LOST));
  await talk.ask({ ...flow, ...cause, asks: 'text' });
  await talk.say(choice('Say in a sentence what happened.', [NEVER_MIND]));
}

async function lateDay(talk: Talk, day: string): Promise<void> {
  const flow = lateFlow(talk);
  if (!flow?.text) return talk.say(text(LOST));
  await talk.ask({ ...flow, newDate: day, asks: 'yes' });
  await talk.say(
    choice(
      cutLines(
        [
          bold('Record why it is late'),
          `${REASONS[flow.reason]}, caused by ${safe(flow.causeParty ?? flow.causeName ?? '')}`,
          `“${safe(cut(flow.text, 500))}”`,
          `New date: ${dayName(day, talk.s.today)}`,
          '',
          'The person you report to is asked to confirm it.',
        ].join('\n'),
        WA_LIMITS.body,
      ),
      [
        { id: 'lateyes', title: 'Record it' },
        { id: `late:${flow.taskId}`, title: 'Start again' },
        { id: 'never', title: 'Cancel' },
      ],
    ),
    { taskId: flow.taskId },
  );
}

async function recordLate(talk: Talk): Promise<void> {
  const flow = lateFlow(talk);
  if (!flow?.text || !flow.newDate) return talk.say(text(LOST));
  await callAs(talk.deps, talk.person, 'deviations.record', {
    body: {
      taskId: flow.taskId,
      reasonCode: flow.reason,
      reasonText: flow.text,
      ...(flow.causeParty
        ? { causeType: 'outside', causeParty: flow.causeParty }
        : { causeType: 'person', causeUserId: flow.causeUserId }),
      newDate: flow.newDate,
    },
  });
  await talk.ask(null);
  await talk.say(text(`Recorded. The new date is ${dayName(flow.newDate, talk.s.today)}.`), {
    taskId: flow.taskId,
  });
}

async function nameOf(talk: Talk, userId: string): Promise<string> {
  const user = await callAs<{ name: string }>(talk.deps, talk.person, 'users.get', {
    params: { id: userId },
  });
  return user.name;
}

/** Typed words that answer what COAL asked about a task. Returns false when it isn't one of these. */
export async function answerTask(talk: Talk, flow: Flow, words: string): Promise<boolean> {
  const { deps, person } = talk;
  switch (flow.kind) {
    case 'decline': {
      if (words.length < 3) {
        await talk.say(text('A few words more, please: the person who asked sees them.'));
        return true;
      }
      const task = await callAs<Task>(deps, person, 'tasks.decline', {
        params: { id: flow.taskId },
        body: { reason: words.slice(0, 500) },
      });
      await talk.ask(null);
      await talk.say(text(`Declined. ${safe(task.assignedBy?.name ?? 'They')} is told why.`));
      return true;
    }
    case 'done_note':
      await talk.ask(null);
      await finish(talk, flow.taskId, { note: words.slice(0, 1000) });
      return true;
    case 'done_late':
      if (words.length < 3) {
        await talk.say(text('A few words more, please.'));
        return true;
      }
      await talk.ask(null);
      await finish(talk, flow.taskId, {
        lateReason: words.slice(0, 500),
        ...(flow.note && { note: flow.note }),
      });
      return true;
    case 'assign_who': {
      const all = await candidatesFor(deps, person, flow.taskId);
      const q = words.toLowerCase();
      const found = all.filter((p) => p.name.toLowerCase().includes(q));
      if (found.length === 1) {
        await talk.ask(null);
        await confirmGiving(talk, flow.taskId, found[0]!);
        return true;
      }
      await talk.say(
        found.length === 0
          ? choice(
              `Nobody this work can go to is called “${safe(cut(words, 40))}”. It can go to:\n${numbered(all.map((p) => safe(p.name)))}`,
              [NEVER_MIND],
            )
          : whichPerson(
              'Which one?',
              found.map((p) => ({ ...p, text: '' })),
              (u) => `give:${flow.taskId}:${u}`,
            ),
      );
      return true;
    }
    case 'late':
      return answerLate(talk, flow, words);
    default:
      return false;
  }
}

async function answerLate(talk: Talk, flow: LateFlow, words: string): Promise<boolean> {
  switch (flow.asks) {
    case 'cause_party':
      await lateCause(talk, { causeParty: cut(words, 120) });
      return true;
    case 'cause_who': {
      const people = await peopleCalled(talk, words);
      if (people.length === 1) {
        await lateCause(talk, { causeUserId: people[0]!.id, causeName: people[0]!.name });
        return true;
      }
      await talk.say(
        people.length === 0
          ? text(`I know nobody called “${safe(cut(words, 40))}”. Type another name.`)
          : whichPerson('Which one?', people, (id) => `lateperson:${id}`),
      );
      return true;
    }
    case 'text':
      if (words.length < 3) {
        await talk.say(text('A few words more, please.'));
        return true;
      }
      await talk.ask({ ...flow, text: words.slice(0, 1000), asks: 'when' });
      await talk.say(await whichDay(talk, 'When will it be done now?', (d) => `lateday:${d}`));
      return true;
    case 'when': {
      const read = dayFrom(talk, words);
      if ('problem' in read) await talk.say(text(read.problem));
      else await lateDay(talk, read.day);
      return true;
    }
    case 'yes':
      // Only a tap records it: the words would not say which record they mean.
      await lateDay(talk, flow.newDate as string);
      return true;
  }
}
