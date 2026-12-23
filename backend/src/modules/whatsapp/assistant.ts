import {
  answerText,
  choice,
  cut,
  firstScreen,
  type ChatMessage,
  type Option,
  type Proposal,
  type WaMessage,
} from '@coal/shared';
import type { AppDeps } from '../../core/deps';
import { AppError } from '../../core/http/errors';
import { findChat, insertChat, markOutsideText, type ChatRow } from '../ai/service';
import { answerMessage } from '../ai/turn';
import { findProject } from '../rnd/projects';
import { cardMessage } from './cards';
import { updateLink } from './links';
import { menuMessage } from './pages';
import type { MessageAbout } from './tables';
import { opens, type Talk } from './talk';
import { callAs } from './work';

const text = (body: string): WaMessage => ({ type: 'text', body });

/** After this long without a word, the next message starts a fresh conversation ⚠. */
const QUIET_MS = 4 * 3_600_000;
/** An answer that takes longer than this says what it is doing. */
const SAY_BUSY_MS = 20_000;

/** What the person's message came with, besides its words. */
export interface Asked {
  words: string;
  /** Sent on from another chat: someone else's words. */
  forwarded: boolean;
  /** The message of COAL's it answers. */
  answering?: { words: string; about: MessageAbout } | null;
}

/** The conversation going on, or a fresh one: WhatsApp has one endless chat, COAL has one for each subject. */
async function chatOf(talk: Talk, about: MessageAbout | null): Promise<ChatRow> {
  const { deps, person } = talk;
  const { orgId } = deps.config;
  const current = person.link.chatId ? await findChat(deps.db, orgId, person.link.chatId) : null;
  const fresh = !current || deps.now().getTime() - current.updatedAt.getTime() > QUIET_MS;
  const project = about?.projectId ? await findProject(deps.db, orgId, about.projectId) : null;
  // Another project than the one being talked about is another conversation.
  const elsewhere =
    !!project && !!current?.context.projectId && current.context.projectId !== project.id;
  if (current && !fresh && !elsewhere) return current;
  const chat = await deps.db.transaction((tx) =>
    insertChat(tx, {
      orgId,
      userId: person.actor.userId,
      runId: project?.processRunId ?? null,
      context: project
        ? {
            projectId: project.id,
            ...(about?.stepKey && { stepKey: about.stepKey }),
            ...(about?.taskId && { taskId: about.taskId }),
          }
        : {},
      channel: 'whatsapp',
      webOn: false,
    }),
  );
  await updateLink(deps.db, person.link.id, { chatId: chat.id });
  person.link.chatId = chat.id;
  return chat;
}

/** The assistant's part of a reply, as WhatsApp messages: its words and choices in one, then each card. */
export async function replyMessages(
  talk: Talk,
  reply: ChatMessage,
): Promise<{ message: WaMessage; about?: MessageAbout }[]> {
  const out: { message: WaMessage; about?: MessageAbout }[] = [];
  const said = reply.parts.find((p) => p.type === 'text');
  const offered = reply.parts.find((p) => p.type === 'choices');
  const words = said ? answerText(said.text, said.citations, talk.s) : '';
  if (offered) {
    // A pick is said back in the option's own words, whatever had to be cut to fit the button.
    const options: Option[] = offered.options.map((o, i) => ({
      id: `pick:${i}`,
      title: o.label,
      ...(o.detail && { text: o.detail }),
    }));
    out.push({
      message: choice(words || 'Which one?', options),
      about: { says: Object.fromEntries(offered.options.map((o, i) => [`pick:${i}`, o.label])) },
    });
  } else if (words) {
    const { shown, rest } = firstScreen(words);
    out.push(
      rest
        ? {
            message: choice(shown, [{ id: 'more', title: 'Tell me more' }]),
            about: { rest },
          }
        : { message: text(shown) },
    );
  }
  for (const part of reply.parts) {
    if (part.type !== 'card') continue;
    const card = await callAs<Proposal>(talk.deps, talk.person, 'proposals.get', {
      params: { id: part.proposalId },
    });
    if (card.status === 'pending') out.push({ message: await cardMessage(talk, card) });
  }
  return out;
}

/** What to say when the assistant can't answer: the menu still works, and says so. */
const instead = (talk: Talk, why: string): WaMessage =>
  menuMessage(talk, `${why}\n\nThe menu works all the same.`, false);

/**
 * Asks the assistant, as the person, in their chat on WhatsApp: the same assistant as the
 * Workstation, with their access and their limits (docs/whatsapp-messages.md#the-assistant-here).
 */
export async function askAssistant(talk: Talk, asked: Asked): Promise<void> {
  const { deps, person, s } = talk;
  if (s.level === 'nothing') {
    return talk.say(
      opens('Questions are answered in COAL. The assistant is not on here yet.', '/workstation'),
    );
  }
  if (!deps.ai)
    return talk.say(menuMessage(talk, 'The assistant is not set up. Here is the menu.', false));
  const chat = await chatOf(talk, asked.answering?.about ?? null);
  if (asked.forwarded && !chat.hasOutsideText) {
    // Someone else's words are in the chat now, for good: from here on it only prepares cards.
    await markOutsideText(deps.db, chat.id);
    chat.hasOutsideText = true;
  }
  const words = [
    ...(asked.answering ? [`[Answering: "${cut(asked.answering.words, 300)}"]`] : []),
    asked.forwarded ? `[Forwarded] ${asked.words}` : asked.words,
  ]
    .join('\n')
    .slice(0, 4000);

  let doing = '';
  let told = false;
  const busy = setTimeout(() => {
    told = true;
    void talk.say(text(doing ? `${doing}…` : 'Still looking…')).catch(() => undefined);
  }, SAY_BUSY_MS);
  try {
    const { message } = await answerMessage({
      deps,
      provider: deps.ai,
      ctx: person.ctx,
      actor: person.actor,
      chat,
      text: words,
      files: [],
      controller: new AbortController(),
      emit: (event) => {
        if (!told && event.type === 'activity' && event.state === 'start') doing = event.label;
      },
    });
    clearTimeout(busy);
    for (const { message: m, about } of await replyMessages(talk, message))
      await talk.say(m, about);
  } catch (error) {
    if (error instanceof AppError && error.code === 'CHAT_BUSY') {
      return talk.say(text('I am still answering your last message.'));
    }
    if (error instanceof AppError && ['AI_BUDGET_REACHED', 'AI_UNAVAILABLE'].includes(error.code)) {
      return talk.say(instead(talk, error.message));
    }
    throw error;
  } finally {
    clearTimeout(busy);
  }
}

/** The rest of a long answer, a screen at a time. */
export async function tellMore(talk: Talk, about: MessageAbout): Promise<void> {
  if (!about.rest) return talk.say(text('That was all of it.'));
  const { shown, rest } = firstScreen(about.rest);
  await talk.say(
    rest ? choice(shown, [{ id: 'more', title: 'Tell me more' }]) : text(shown),
    rest ? { rest } : undefined,
  );
}

/** Forgets the conversation: the next message starts a new one. */
export async function startFresh(deps: AppDeps, talk: Talk): Promise<void> {
  await updateLink(deps.db, talk.person.link.id, { chatId: null });
  talk.person.link.chatId = null;
  await talk.say(text('A fresh start. What would you like to know?'));
}
