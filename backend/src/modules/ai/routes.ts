import {
  createChat,
  getChat,
  listChats as listChatsEndpoint,
  lookUpWeb as lookUpWebEndpoint,
  offerChoices as offerChoicesEndpoint,
  readAttachment as readAttachmentEndpoint,
  sendFeedback,
  sendMessage,
  stopReply as stopReplyEndpoint,
  type ChatContext,
  type ChatStreamEvent,
} from '@coal/shared';
import { callEndpoint } from '../../core/http/call';
import type { AppDeps } from '../../core/deps';
import type { Actor, RequestContext } from '../../core/http/context';
import { implement, implementationOf } from '../../core/http/endpoint';
import { AppError, notFound, validationFailed } from '../../core/http/errors';
import { assertCanAccess } from '../permissions';
import { proposalsOfChat } from '../proposals/service';
import { findProject } from '../rnd/projects';
import { findTask } from '../tasks/service';
import { checkChatFiles, readChatDocument } from './attachments';
import { choicesOf } from './choices';
import {
  feedbackFor,
  findMessage,
  insertChat,
  listChats,
  presentChat,
  presentMessage,
  recentMessages,
  requireChat,
  saveFeedback,
  setWebOn,
} from './service';
import { AI_UNAVAILABLE, answerMessage, assertCanReply, stopReply } from './turn';
import { lookUpWeb } from './web';

/** What the chat is pinned to must exist, and be something the person may open. */
async function checkContext(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  context: ChatContext,
): Promise<{ runId: string | null }> {
  if (context.stepKey && !context.projectId) {
    throw validationFailed('A step needs its project.', 'context.stepKey');
  }
  let runId: string | null = null;
  if (context.projectId) {
    const project = await findProject(deps.db, ctx.orgId, context.projectId);
    if (!project) throw notFound('project');
    runId = project.processRunId;
  }
  if (context.designId) {
    const impl = implementationOf('designs.get');
    if (!impl) throw notFound('design');
    const { output } = await callEndpoint(impl, deps, ctx, actor, {
      params: { id: context.designId },
    });
    // A test part has no project, and then none may be named.
    const { projectId } = output as { projectId: string | null };
    if (projectId !== (context.projectId ?? null)) {
      throw validationFailed('A design needs its project.', 'context.projectId');
    }
  }
  if (context.taskId) {
    const task = await findTask(deps.db, ctx.orgId, context.taskId);
    if (!task) throw notFound('task');
    assertCanAccess('tasks.readOne', actor, task);
  }
  if (context.documentId) {
    // Opening it as the person is the check: the document's own rule decides.
    const impl = implementationOf('documents.get');
    if (impl) await callEndpoint(impl, deps, ctx, actor, { params: { id: context.documentId } });
  }
  return { runId };
}

const sse = (raw: NodeJS.WritableStream & { writableEnded: boolean }, event: ChatStreamEvent) => {
  if (!raw.writableEnded) raw.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
};

export const aiRoutes = [
  implement(createChat, async ({ deps, ctx, actor, body }) => {
    // First whether this person may have such a chat at all: the admin's are only about test parts.
    assertCanAccess('ai.chats.create', actor, body);
    const { runId } = await checkContext(deps, ctx, actor, body.context);
    const row = await deps.db.transaction((tx) =>
      insertChat(tx, { orgId: ctx.orgId, userId: actor.userId, runId, context: body.context }),
    );
    return presentChat(row);
  }),

  implement(listChatsEndpoint, async ({ deps, ctx, actor, query }) => {
    let runId: string | undefined;
    if (query['filter[project]']) {
      const project = await findProject(deps.db, ctx.orgId, query['filter[project]']);
      if (!project) return { items: [], nextCursor: null };
      runId = project.processRunId;
    }
    return listChats(deps.db, ctx.orgId, actor.userId, {
      limit: query.limit,
      cursor: query.cursor,
      runId,
      designId: query['filter[design]'],
      onlyTestParts: actor.roleKey === 'admin',
    });
  }),

  implement(getChat, async ({ deps, ctx, actor, params }) => {
    const chat = await requireChat(deps.db, ctx.orgId, params.id);
    assertCanAccess('ai.chats.read', actor, chat);
    const rows = await recentMessages(deps.db, chat.id, 200);
    const ratings = await feedbackFor(
      deps.db,
      actor.userId,
      rows.map((r) => r.id),
    );
    return {
      ...presentChat(chat),
      messages: rows.map((r) => presentMessage(r, ratings.get(r.id) ?? null)),
      proposals: await proposalsOfChat(deps.db, ctx.orgId, actor.userId, chat.id, deps.now()),
    };
  }),

  implement(
    sendMessage,
    async ({ deps, ctx, actor, params, body, http }) => {
      const provider = deps.ai;
      if (!provider) throw AI_UNAVAILABLE();
      let chat = await requireChat(deps.db, ctx.orgId, params.id);
      assertCanAccess('ai.chats.write', actor, chat);
      const controller = new AbortController();
      const { files, images } = await checkChatFiles(deps, ctx, actor, body.fileIds);
      // The person's Web switch goes with the message, and the chat keeps it.
      if (body.web !== undefined && body.web !== chat.webOn) {
        await setWebOn(deps.db, chat.id, body.web);
        chat = { ...chat, webOn: body.web };
      }
      if (body.openPart && !chat.context.designId) {
        throw validationFailed('Only a chat about a design takes the open part.', 'openPart');
      }
      if (body.bridge !== undefined && !chat.context.designId) {
        throw validationFailed('Only a chat about a design is written from SolidWorks.', 'bridge');
      }
      const args = {
        deps,
        provider,
        ctx,
        actor,
        chat,
        text: body.text,
        files,
        images,
        openPart: body.openPart,
        bridge: body.bridge,
        controller,
      };

      if (!http.request.headers.accept?.includes('text/event-stream')) {
        return answerMessage({ ...args, emit: () => undefined });
      }

      // Refusals come back as a normal problem response, before the stream starts.
      await assertCanReply(deps, ctx, actor, chat);
      const { reply } = http;
      reply.hijack();
      const raw = reply.raw;
      raw.writeHead(201, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      let failed = false;
      const emit = (event: ChatStreamEvent) => {
        if (event.type === 'error') failed = true;
        sse(raw, event);
      };
      // A person who closes the page no longer wants the reply.
      raw.on('close', () => {
        if (!raw.writableFinished) controller.abort();
      });
      // A reply can be silent for a while (the model thinking, a page being read). A proxy in
      // between drops a connection that says nothing: the website's own does after 30 seconds, and
      // that would stop the reply. A comment line now and then keeps it open, and clients skip it.
      const ping = setInterval(() => {
        if (!raw.writableEnded) raw.write(': ping\n\n');
      }, deps.config.ai.streamPingMs);
      try {
        await answerMessage({ ...args, emit });
      } catch (error) {
        if (!failed) {
          if (error instanceof AppError)
            emit({ type: 'error', code: error.code, detail: error.message });
          else {
            http.request.log.error({ err: error }, 'the AI reply failed');
            emit({ type: 'error', code: 'INTERNAL', detail: 'Something went wrong.' });
          }
        }
      } finally {
        clearInterval(ping);
        raw.end();
      }
      return undefined as never;
    },
    { rateLimit: () => ({ max: 30, timeWindow: '1 minute' }) },
  ),

  implement(readAttachmentEndpoint, async ({ deps, ctx, actor, params }) => {
    const chat = await requireChat(deps.db, ctx.orgId, params.id);
    assertCanAccess('ai.attachments.read', actor, chat);
    return readChatDocument(deps, ctx, actor, chat, params.fileId);
  }),

  implement(lookUpWebEndpoint, ({ deps, ctx, actor, params, body }) =>
    lookUpWeb(deps, ctx, actor, params.id, body),
  ),

  implement(offerChoicesEndpoint, async ({ deps, ctx, actor, params, body }) => {
    assertCanAccess('ai.choices', actor, await requireChat(deps.db, ctx.orgId, params.id));
    return { options: await choicesOf(deps, ctx, body) };
  }),

  implement(stopReplyEndpoint, async ({ deps, ctx, actor, params }) => {
    const chat = await requireChat(deps.db, ctx.orgId, params.id);
    assertCanAccess('ai.chats.write', actor, chat);
    return { stopped: stopReply(chat.id) };
  }),

  implement(sendFeedback, async ({ deps, ctx, actor, body }) => {
    const message = await findMessage(deps.db, ctx.orgId, body.messageId);
    if (!message) throw notFound('message');
    const chat = await requireChat(deps.db, ctx.orgId, message.chatId);
    assertCanAccess('ai.feedback', actor, chat);
    if (message.sender !== 'assistant') {
      throw validationFailed('Only a reply can be rated.', 'messageId');
    }
    await deps.db.transaction((tx) =>
      saveFeedback(tx, {
        orgId: ctx.orgId,
        messageId: message.id,
        userId: actor.userId,
        rating: body.rating,
        comment: body.comment ?? null,
      }),
    );
    return presentMessage(message, body.rating);
  }),
];
