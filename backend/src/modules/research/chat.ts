import { dateOfInstant, type ChatMessage, type MessagePart } from '@coal/shared';
import { and, count, desc, eq, inArray } from 'drizzle-orm';
import { change } from '../../core/db/change';
import type { Executor } from '../../core/db/client';
import { newId } from '../../core/db/columns';
import type { AppDeps } from '../../core/deps';
import type { Actor, RequestContext } from '../../core/http/context';
import { AppError, validationFailed } from '../../core/http/errors';
import { AI_UNAVAILABLE, assertCanReply, holdChat } from '../ai/turn';
import {
  insertMessage,
  markUsedWeb,
  presentMessage,
  recentMessages,
  requireChat,
  touchChat,
  type MessageRow,
} from '../ai/service';
import { assertCanAccess } from '../permissions';
import { cut } from './connectors/client';
import { withoutNames } from './find';
import { logAsker } from './run';
import { privatePhrases } from './service';
import { Asker, canShape, understand, type Understood, type Understanding } from './stages';
import { researchRuns } from './tables';

/** Research a person may have under way at once. */
const AT_ONCE = 2;
/** Earlier questions of the chat that a new one may lean on. */
const EARLIER = 3;

const textOf = (row: MessageRow | undefined) =>
  row?.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join(' ') ?? '';

/** What the person asked to have researched in this chat before, oldest first. */
async function askedBefore(ex: Executor, chatId: string): Promise<string[]> {
  const runs = await ex
    .select({ understood: researchRuns.understood, question: researchRuns.question })
    .from(researchRuns)
    .where(eq(researchRuns.chatId, chatId))
    .orderBy(desc(researchRuns.createdAt))
    .limit(EARLIER);
  const earlier = runs.reverse().map((r) => r.understood?.question ?? r.question);
  // COAL asked back: what it asked about belongs with the answer.
  const recent = await recentMessages(ex, chatId, 2);
  const last = recent.at(-1);
  if (last?.parts.some((p) => p.type === 'choices' && p.research)) {
    earlier.push(textOf(recent.at(-2)), `COAL asked back: ${textOf(last)}`);
  }
  return earlier.filter(Boolean).map((q) => cut(q, 400));
}

const say = (text: string): MessagePart => ({ type: 'text', text, citations: [] });

const NOT_FOR_PAPERS: Record<'products' | 'problems' | 'other', string> = {
  products:
    'Research reads published papers, and this asks which products exist. Turn Research off and ask it with Web on, and I will look it up.',
  problems:
    'Research reads published papers, and this asks about recalls or complaints. Turn Research off and ask it with Web on, and I will look it up.',
  other:
    'Research reads published papers, and I could not see what to look for there. Ask about an implant, a material or a technique and what you want to know about it, such as whether it fails less often than another. For anything else, turn Research off and ask again.',
};

/**
 * A question asked with the Research switch on (docs/research.md#how-it-works-for-the-person). COAL
 * works out what is asked while the person waits a few seconds: then it either starts the research,
 * asks one question back, or says where the question belongs. Only a person gets here: the endpoint
 * is closed to the assistant.
 */
export async function startResearch(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  body: { chatId: string; question: string },
): Promise<{ userMessage: ChatMessage; message: ChatMessage }> {
  const chat = await requireChat(deps.db, ctx.orgId, body.chatId);
  assertCanAccess('ai.chats.write', actor, chat);
  if (chat.context.designId || chat.channel !== 'website') {
    throw validationFailed('Research is asked in the Workstation.', 'chatId');
  }
  const provider = deps.ai;
  if (!canShape(provider)) throw AI_UNAVAILABLE();
  await assertCanReply(deps, ctx, actor, chat);
  const [busy] = await deps.db
    .select({ n: count() })
    .from(researchRuns)
    .where(
      and(
        eq(researchRuns.orgId, ctx.orgId),
        eq(researchRuns.userId, actor.userId),
        inArray(researchRuns.status, ['queued', 'running']),
      ),
    );
  if ((busy?.n ?? 0) >= AT_ONCE) {
    throw new AppError(
      409,
      'RESEARCH_BUSY',
      `You already have ${AT_ONCE} researches under way. Wait for one to finish, or stop it.`,
    );
  }

  const controller = new AbortController();
  return holdChat(chat.id, controller, async () => {
    const started = Date.now();
    const asker = new Asker(provider, deps.config.ai.models, controller.signal, 60_000);
    let read: Understanding | null = null;
    try {
      read = await understand(asker, {
        today: dateOfInstant(deps.now()),
        asked: body.question,
        earlier: await askedBefore(deps.db, chat.id),
      });
    } catch {
      read = null;
    }

    let toStart: Understood | null = null;
    const parts: MessagePart[] = [];
    if (read?.kind === 'papers') {
      const { understood, refused } = withoutNames(
        read.understood,
        await privatePhrases(deps.db, ctx.orgId),
      );
      if (understood.thing.length > 0) toStart = read.understood;
      else {
        parts.push(
          say(
            `Nothing was searched, because the words may not leave COAL. ${refused.join(' ')} Ask it in general words, such as the kind of implant.`,
          ),
        );
      }
    } else if (read?.kind === 'tooWide') {
      parts.push(say(read.askBack), {
        type: 'choices',
        research: true,
        options: read.options.map((label) => ({ label, detail: null })),
      });
    } else if (read) parts.push(say(NOT_FOR_PAPERS[read.kind]));

    const requestId = newId();
    const saved = await change(deps.db, ctx, async (tx, log) => {
      await logAsker(
        tx,
        asker,
        {
          orgId: ctx.orgId,
          chatId: chat.id,
          userId: actor.userId,
          provider: provider.name,
          outcome: controller.signal.aborted ? 'stopped' : read ? 'completed' : 'error',
          durationMs: Date.now() - started,
          requestId,
          strong: deps.config.ai.models.research,
        },
        deps.now(),
      );
      // Not understood, or stopped: the words go back into the person's box, and nothing is kept.
      if (!read) return null;
      if (toStart) {
        const [run] = await tx
          .insert(researchRuns)
          .values({
            orgId: ctx.orgId,
            userId: actor.userId,
            question: body.question,
            understood: toStart,
            chatId: chat.id,
          })
          .returning({ id: researchRuns.id });
        const researchId = run!.id;
        parts.push({ type: 'research', researchId, question: toStart.question });
        // What it brings back is from outside: from now on the assistant only prepares cards here.
        await markUsedWeb(tx, chat.id);
        log.audit({
          action: 'research.started',
          recordType: 'research_run',
          recordId: researchId,
          after: { chatId: chat.id, question: toStart.question },
        });
        log.event({ type: 'research.requested', payload: { runId: researchId } });
      }
      const mine = await insertMessage(tx, {
        orgId: ctx.orgId,
        chatId: chat.id,
        sender: 'user',
        parts: [say(body.question)],
      });
      const reply = await insertMessage(tx, {
        orgId: ctx.orgId,
        chatId: chat.id,
        sender: 'assistant',
        parts,
        requestId,
      });
      await touchChat(
        tx,
        chat.id,
        chat.title ? undefined : cut(toStart?.question ?? body.question, 60),
      );
      return { mine, reply };
    });
    if (!saved) {
      if (controller.signal.aborted) {
        throw new AppError(409, 'RESEARCH_STOPPED', 'You stopped it before it started.');
      }
      throw new AppError(
        502,
        'AI_UNAVAILABLE',
        'COAL could not start the research just now. Try again in a moment.',
      );
    }
    return { userMessage: presentMessage(saved.mine), message: presentMessage(saved.reply) };
  });
}
