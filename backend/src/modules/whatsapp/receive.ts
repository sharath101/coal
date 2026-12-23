import { cut, lateMessage, type WaMessage } from '@coal/shared';
import { and, asc, desc, eq, gt, inArray, isNull, lt, sql } from 'drizzle-orm';
import { newId } from '../../core/db/columns';
import type { AppDeps } from '../../core/deps';
import { retell, lateOf } from './alerts';
import { askAssistant, startFresh, tellMore } from './assistant';
import { sendBrief } from './brief';
import { answerCard, answerGiving, givingBy, givingTo, tapCard } from './cards';
import {
  codeIn,
  linkOfPhone,
  personOfLink,
  takeCode,
  updateLink,
  type LinkedPerson,
} from './links';
import { findMessage, queueMessage, sendWaiting, takeHeld, type MessageRow } from './messages';
import { findProjectBy, menuMessage, pauseUntil, showAlerts, stopAll, tapPage } from './pages';
import { buildSummary, summariesById } from './summaries';
import { whatsappBusy, whatsappMessages, type Inbound } from './tables';
import { noteFailure, sorry, talkOf, type Talk } from './talk';
import { answerTask, tapTask } from './tasks';
import { callAs, sayingOf } from './work';

const text = (body: string): WaMessage => ({ type: 'text', body });

/** One message being handled for a phone at a time; a process that stopped lets go after this. */
const HOLD_MS = 5 * 60_000;
/** What an unknown phone hears, at most once a day: nothing about COAL or Jayon. */
const STRANGER = 'This number does not take messages.';

/** What arrived from WhatsApp, or from a made-up phone. */
export interface Arrived {
  waUserId: string;
  phone: string | null;
  /** WhatsApp's id for the message: the same one twice is one message. */
  externalId: string;
  inbound: Inbound;
  /** The message of COAL's it answers, or whose button was pressed. */
  replyTo?: string | null;
}

/** Keeps a message that arrived. Returns false for one that arrived before. */
export async function keepArrived(deps: AppDeps, m: Arrived): Promise<boolean> {
  const { orgId } = deps.config;
  const link = await linkOfPhone(deps.db, orgId, m.waUserId);
  const rows = await deps.db
    .insert(whatsappMessages)
    .values({
      id: newId(),
      orgId,
      userId: link?.userId ?? null,
      waUserId: m.waUserId,
      direction: 'in',
      externalId: m.externalId,
      inbound: m.inbound,
      status: 'received',
      replyTo: m.replyTo ?? null,
      createdAt: deps.now(),
      phone: m.phone,
    })
    .onConflictDoNothing()
    .returning({ id: whatsappMessages.id });
  return rows.length > 0;
}

async function hold(deps: AppDeps, waUserId: string): Promise<boolean> {
  const { orgId } = deps.config;
  const until = new Date(Date.now() + HOLD_MS);
  const rows = await deps.db
    .insert(whatsappBusy)
    .values({ orgId, waUserId, until })
    .onConflictDoUpdate({
      target: [whatsappBusy.orgId, whatsappBusy.waUserId],
      set: { until },
      setWhere: lt(whatsappBusy.until, new Date()),
    })
    .returning({ waUserId: whatsappBusy.waUserId });
  return rows.length > 0;
}

const letGo = (deps: AppDeps, waUserId: string) =>
  deps.db
    .delete(whatsappBusy)
    .where(and(eq(whatsappBusy.orgId, deps.config.orgId), eq(whatsappBusy.waUserId, waUserId)));

export async function isTyping(deps: AppDeps, waUserId: string): Promise<boolean> {
  const [row] = await deps.db
    .select({ until: whatsappBusy.until })
    .from(whatsappBusy)
    .where(
      and(
        eq(whatsappBusy.orgId, deps.config.orgId),
        eq(whatsappBusy.waUserId, waUserId),
        gt(whatsappBusy.until, new Date()),
      ),
    );
  return !!row;
}

const unhandled = (deps: AppDeps, waUserId: string): Promise<MessageRow[]> =>
  deps.db
    .select()
    .from(whatsappMessages)
    .where(
      and(
        eq(whatsappMessages.orgId, deps.config.orgId),
        eq(whatsappMessages.waUserId, waUserId),
        eq(whatsappMessages.status, 'received'),
      ),
    )
    .orderBy(asc(whatsappMessages.createdAt), asc(whatsappMessages.id));

/** Words alone, which may go on in the next message: not a button, not a reply, not sent on. */
const isPlain = (m: MessageRow): boolean =>
  !!m.inbound?.text && !m.inbound.tap && !m.inbound.forwarded && !m.replyTo;

/**
 * Answers what a phone sent, one message at a time and in order. Lines that follow each other
 * closely are read together, so three short ones get one answer. Safe to call twice: whoever
 * holds the phone goes on until nothing is left.
 */
export async function handlePhone(deps: AppDeps, waUserId: string): Promise<void> {
  if (!deps.whatsapp || !(await hold(deps, waUserId))) return;
  try {
    for (;;) {
      let rows = await unhandled(deps, waUserId);
      if (rows.length === 0) break;
      const [first] = rows as [MessageRow];
      const waits =
        deps.config.whatsapp.gatherMs > 0 && isPlain(first) && !COMMANDS.test(first.inbound!.text!);
      if (waits) rows = await gather(deps, waUserId, rows);
      const other = rows.findIndex((m) => !isPlain(m));
      const batch = isPlain(first) ? rows.slice(0, other === -1 ? rows.length : other) : [first];
      // Taken before it is answered: a message that breaks something is not answered for ever.
      await deps.db
        .update(whatsappMessages)
        .set({ status: 'handled' })
        .where(
          inArray(
            whatsappMessages.id,
            batch.map((r) => r.id),
          ),
        );
      await answer(deps, waUserId, batch);
    }
  } finally {
    await letGo(deps, waUserId);
  }
  // One that arrived as the phone was let go.
  if ((await unhandled(deps, waUserId)).length > 0) await handlePhone(deps, waUserId);
}

/** Waits a moment for the person's next line, a few times at most. */
async function gather(deps: AppDeps, waUserId: string, rows: MessageRow[]): Promise<MessageRow[]> {
  let seen = rows;
  for (let i = 0; i < 4; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, deps.config.whatsapp.gatherMs));
    const now = await unhandled(deps, waUserId);
    if (now.length === seen.length) return now;
    seen = now;
  }
  return seen;
}

async function answer(deps: AppDeps, waUserId: string, batch: MessageRow[]): Promise<void> {
  const [first] = batch as [MessageRow];
  const link = await linkOfPhone(deps.db, deps.config.orgId, waUserId);
  const person = link ? await personOfLink(deps, link, first.id) : null;
  const words = batch
    .map((r) => r.inbound?.text ?? '')
    .join('\n')
    .trim();
  if (!person) return answerStranger(deps, { waUserId, phone: first.phone }, words);

  person.link.lastInAt = first.createdAt;
  await updateLink(deps.db, person.link.id, { lastInAt: batch.at(-1)!.createdAt });
  const talk = talkOf(deps, person, sayingOf(deps));
  try {
    const waited = await tellHeld(talk);
    await respond(talk, first, words, waited);
  } catch (error) {
    noteFailure('answering a message', error);
    await talk.ask(null);
    await talk.say(text(sorry(error)));
  }
}

/** A phone nobody has linked: a code is looked at, anything else gets one fixed sentence a day. */
async function answerStranger(
  deps: AppDeps,
  from: { waUserId: string; phone: string | null },
  words: string,
): Promise<void> {
  const { orgId } = deps.config;
  const { waUserId } = from;
  const say = async (body: string, dedupe = false) => {
    if (dedupe) {
      const [told] = await deps.db
        .select({ id: whatsappMessages.id })
        .from(whatsappMessages)
        .where(
          and(
            eq(whatsappMessages.orgId, orgId),
            eq(whatsappMessages.waUserId, waUserId),
            eq(whatsappMessages.direction, 'out'),
            isNull(whatsappMessages.userId),
            gt(whatsappMessages.createdAt, new Date(deps.now().getTime() - 24 * 3_600_000)),
          ),
        );
      if (told) return;
    }
    await queueMessage(deps.db, orgId, deps.now(), {
      userId: null,
      waUserId,
      message: text(body),
      purpose: 'answer',
    });
    await sendWaiting(deps, { waUserId });
  };
  const code = codeIn(words);
  const owner = code ? await takeCode(deps, from, code) : null;
  if (owner) {
    return say(
      `Is this you, ${owner.name.split(' ')[0]}? Go back to COAL on the website and press “Yes, this is my phone”.`,
    );
  }
  await say(STRANGER, true);
}

/**
 * Tells what waited for the person to write, as it stands now: work done or signed meanwhile is
 * left out. Returns how much there still was to say.
 */
async function tellHeld(talk: Talk): Promise<number> {
  const { deps, person } = talk;
  const held = await takeHeld(deps.db, deps.config.orgId, person.actor.userId);
  let told = 0;
  for (const row of held) {
    if (row.about.alertIds) {
      const built = await retell(deps, person, row.about.alertIds);
      if (!built) continue;
      await talk.say(built.message, built.about);
    } else if (row.about.summaryIds) {
      const summaries = await summariesById(deps, row.about.summaryIds);
      if (summaries.length === 0) continue;
      const built = await buildSummary(deps, person, summaries, { news: false });
      // What it told besides the numbers was closed with it, and is in the bell.
      if (!built.matters) continue;
      await talk.say(built.message, built.about);
    } else if (row.about.late) {
      const late = await lateOf(deps, person);
      if (late.length === 0) continue;
      await talk.say(lateMessage(late, talk.s));
    } else continue;
    told += 1;
  }
  return told;
}

const STOP = /^\s*(stop|unsubscribe|unlink)\s*[.!]?\s*$/i;
const MENU =
  /^\s*(hi|hii+|hello|hey|menu|start|options|good (morning|afternoon|evening))\s*[.!]?\s*$/i;
const NEW = /^\s*(new|new chat|start over|reset)\s*[.!]?\s*$/i;
const ALERTS = /^\s*(alerts?|messages|settings)\s*[.!]?\s*$/i;
const HELP = /^\s*(help|\?)\s*$/i;
const NEVER = /^\s*(never ?mind|cancel|forget it|no)\s*[.!]?\s*$/i;
/** Words that are answered at once: nobody types them in two lines. */
const COMMANDS = new RegExp(
  [STOP, MENU, NEW, ALERTS, HELP, NEVER].map((r) => r.source).join('|'),
  'i',
);

async function respond(
  talk: Talk,
  first: MessageRow,
  words: string,
  waited: number,
): Promise<void> {
  const inbound = first.inbound as Inbound;
  if (inbound.tap) return onTap(talk, inbound.tap, first, waited);
  if (inbound.other) {
    return talk.say(text(`I can't take ${inbound.other} here yet. Type it, or add it in COAL.`));
  }
  if (!words) return;
  if (STOP.test(words)) return stopAll(talk);
  if (MENU.test(words)) {
    await talk.ask(null);
    return talk.say(menuMessage(talk));
  }
  if (HELP.test(words)) {
    await tapPage(talk, 'page', ['help']);
    return;
  }
  if (ALERTS.test(words)) return showAlerts(talk);
  if (NEW.test(words)) {
    await talk.ask(null);
    return startFresh(talk.deps, talk);
  }

  const { flow } = talk.person.link;
  if (flow && !inbound.forwarded) {
    if (NEVER.test(words)) return never(talk);
    if (await answerFlow(talk, words)) return;
  }

  const answered = first.replyTo
    ? await findMessage(talk.deps.db, talk.deps.config.orgId, first.replyTo)
    : null;
  // An option typed instead of pressed: its number, or its words.
  const asked = answered ?? (await lastFromCoal(talk));
  if (asked && !inbound.forwarded) {
    const option = optionTyped(asked, words);
    if (option) return onTap(talk, option, { ...first, replyTo: asked.id }, waited);
  }
  await askAssistant(talk, {
    words,
    forwarded: inbound.forwarded,
    answering: answered?.message ? { words: answered.message.body, about: answered.about } : null,
  });
}

/** The last thing COAL said to this phone: what a bare "2" answers. */
async function lastFromCoal(talk: Talk): Promise<MessageRow | null> {
  const [row] = await talk.deps.db
    .select()
    .from(whatsappMessages)
    .where(
      and(
        eq(whatsappMessages.orgId, talk.deps.config.orgId),
        eq(whatsappMessages.waUserId, talk.person.link.waUserId),
        eq(whatsappMessages.direction, 'out'),
        eq(whatsappMessages.status, 'sent'),
      ),
    )
    .orderBy(desc(whatsappMessages.createdAt), desc(whatsappMessages.id))
    .limit(1);
  return row ?? null;
}

/** The button or row someone means who typed "2", or its words, in reply to a message with options. */
function optionTyped(message: MessageRow, words: string): string | null {
  const m = message.message;
  const options = m?.type === 'buttons' ? m.buttons : m?.type === 'list' ? m.rows : [];
  const said = words.trim().toLowerCase();
  const byNumber = /^\d{1,2}$/.test(said) ? options[Number(said) - 1] : undefined;
  const option = byNumber ?? options.find((o) => o.title.toLowerCase() === said);
  // What changes something shared is only ever pressed: words don't say which card they mean.
  if (!option || /^(card|giveyes|lateyes|doneyes|accept|reason|remind|stop)\b/.test(option.id)) {
    return null;
  }
  return option.id;
}

async function never(talk: Talk): Promise<void> {
  await talk.ask(null);
  await talk.say(text('Fine. Nothing was changed.'));
}

async function answerFlow(talk: Talk, words: string): Promise<boolean> {
  const { flow } = talk.person.link;
  if (!flow) return false;
  switch (flow.kind) {
    case 'give':
      await answerGiving(talk, flow, words);
      return true;
    case 'card':
      await answerCard(talk, flow, words);
      return true;
    case 'find_project':
      // Something else than a project was typed: it is a question.
      if (await findProjectBy(talk, words)) return true;
      await talk.ask(null);
      return false;
    default:
      return answerTask(talk, flow, words);
  }
}

/** Taps that go on with what COAL asked; any other tap ends it. */
const KEEPS_FLOW =
  /^(latewho|lateperson|lateday|lateyes|givewho|giveday|cardwho|cardday|cardset)\b/;

async function onTap(talk: Talk, id: string, row: MessageRow, waited: number): Promise<void> {
  const [verb = '', ...args] = id.split(':');
  if (!KEEPS_FLOW.test(verb)) await talk.ask(null);
  // The approved message that opened the 24 hours: what it announced has just been told.
  if (verb === 'show') {
    if (waited > 0) return;
    return talk.say(menuMessage(talk, 'All of that is done already. Nothing new waits for you.'));
  }
  if (verb === 'never') return talk.say(text('Fine. Nothing was changed.'));
  if (verb === 'menu') return talk.say(menuMessage(talk));
  if (verb === 'brief') return sendBrief(talk, args[0] ?? '', args[1] ?? '');
  if (verb === 'givewho') {
    const user = await callAs<{ id: string; name: string }>(talk.deps, talk.person, 'users.get', {
      params: { id: args[0] },
    });
    return givingTo(talk, user);
  }
  if (verb === 'giveday') return givingBy(talk, args[0] ?? '');
  if (verb === 'pause') return pauseUntil(talk, args[0] ?? '');
  if (verb === 'more' || verb === 'pick') {
    const source = row.replyTo
      ? await findMessage(talk.deps.db, talk.deps.config.orgId, row.replyTo)
      : null;
    if (verb === 'more') return tellMore(talk, source?.about ?? {});
    const said = source?.about.says?.[id];
    if (!said) return talk.say(menuMessage(talk, 'That question is no longer open.'));
    return askAssistant(talk, { words: said, forwarded: false });
  }
  if (await tapCard(talk, verb, args)) return;
  if (await tapTask(talk, verb, args)) return;
  if (await tapPage(talk, verb, args)) return;
  await talk.say(menuMessage(talk));
}

/** Greets a phone that has just been linked. */
export async function welcome(deps: AppDeps, person: LinkedPerson): Promise<void> {
  const talk = talkOf(deps, person, sayingOf(deps));
  const name = cut(person.user.name.split(' ')[0] ?? '', 40);
  await talk.say(
    menuMessage(
      talk,
      `Welcome, ${name}. This phone is now linked to your COAL account.\n\nYou hear from me when you are given work, and in your summary. Type *stop* to end it at any time.`,
    ),
  );
}

/** Phones with messages nobody answered: a process stopped, or a message was missed. */
export async function handleLeftOver(deps: AppDeps): Promise<number> {
  const rows = await deps.db
    .selectDistinct({ waUserId: whatsappMessages.waUserId })
    .from(whatsappMessages)
    .where(
      and(
        eq(whatsappMessages.orgId, deps.config.orgId),
        eq(whatsappMessages.status, 'received'),
        sql`${whatsappMessages.createdAt} < now() - interval '20 seconds'`,
      ),
    );
  for (const { waUserId } of rows) await handlePhone(deps, waUserId);
  return rows.length;
}
