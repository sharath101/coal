import {
  dateOfInstant,
  type ChatMessage,
  type ChatStreamEvent,
  type Citation,
  type MessagePart,
  type OpenPart,
  stepLabel,
} from '@coal/shared';
import type { AppDeps } from '../../core/deps';
import type { Actor, RequestContext } from '../../core/http/context';
import { AppError } from '../../core/http/errors';
import { newId } from '../../core/db/columns';
import { lastProposed, nameDesign } from '../designs/service';
import { getRole } from '../org/service';
import { canUse } from '../permissions';
import { isTestPartChat } from '../permissions/rules';
import { reportsOfChat } from '../research/service';
import { proposalsOfChat } from '../proposals/service';
import type { FileRow } from '../files/service';
import { listLatestVersions, loadRun } from '../process/service';
import { findProject } from '../rnd/projects';
import { getProductLine } from '../rnd/service';
import { documentNamesByStep } from '../templates/service';
import { AiProviderError, type AiProvider, type ModelImage, type TurnOutcome } from './provider';
import { costOf } from './pricing';
import { buildInstructions, PROMPT_VERSION } from './prompts';
import { DESIGN_PROMPT_VERSION, MAX_CORRECTIONS, openPartText, whereText } from './prompts/design';
import { designDocuments, earlierImages, MAX_IMAGES_SHOWN } from './attachments';
import { assertWithinAllowance } from './allowance';
import { writtenSizes } from './picture-sizes';
import { pictureInHand, pictureText, reviewPart } from './pictures';
import {
  attachedLine,
  insertMessage,
  logRequest,
  markOutsideText,
  ownWords,
  plainText,
  presentMessage,
  recentMessages,
  researchAvailable,
  setTitle,
  touchChat,
  webAvailable,
  webFoundInChat,
  type ChatRow,
  type MessageRow,
} from './service';
import { buildToolbox } from './toolbox';

/** The replies being written, so a person can stop one. One per chat. */
const running = new Map<string, AbortController>();

export const isReplying = (chatId: string) => running.has(chatId);

export function stopReply(chatId: string): boolean {
  const controller = running.get(chatId);
  controller?.abort();
  return !!controller;
}

export const AI_UNAVAILABLE = () =>
  new AppError(
    503,
    'AI_UNAVAILABLE',
    'The assistant is not set up here. Ask the person who runs COAL.',
  );

/**
 * Where `[S3]` tags in a reply are matched to the records read, and tags the AI invented are
 * dropped. The survivors are numbered 1, 2, 3 in the order the reply first uses them, so a reader
 * sees a tidy list however many records the AI looked at.
 */
export function withCitations(
  raw: string,
  records: Map<string, Citation>,
): { text: string; citations: Citation[] } {
  const numbered = new Map<string, Citation>();
  const text = raw
    .replace(/\[S(\d+)\]/g, (_tag: string, n: string) => {
      const record = records.get(`S${n}`);
      if (!record) return '';
      let citation = numbered.get(record.ref);
      if (!citation) {
        citation = { ...record, ref: `S${numbered.size + 1}` };
        numbered.set(record.ref, citation);
      }
      return `[${citation.ref}]`;
    })
    .replace(/[ \t]+\n/g, '\n')
    .trim();
  return { text, citations: [...numbered.values()] };
}

async function contextLines(
  deps: AppDeps,
  orgId: string,
  context: ChatRow['context'],
  /** Only a project's code may be told here, not its name. */
  codeOnly = false,
): Promise<string[]> {
  const lines: string[] = [];
  const project = context.projectId ? await findProject(deps.db, orgId, context.projectId) : null;
  if (project) {
    lines.push(`Project ${project.code}${codeOnly ? '' : ` · ${project.name}`} (id ${project.id})`);
  }
  if (context.stepKey) {
    // As a person reads it (step C is step 0, P118), with the key the tools take.
    const name = project
      ? (await loadRun(deps.db, orgId, project.processRunId)).route.steps.find(
          (s) => s.key === context.stepKey,
        )?.name
      : undefined;
    lines.push(
      `Step ${stepLabel(context.stepKey)}${name ? ` · ${name}` : ''} of that project (stepKey "${context.stepKey}")`,
    );
  }
  if (context.documentId) lines.push(`Document (id ${context.documentId})`);
  if (context.taskId) lines.push(`Task (id ${context.taskId})`);
  if (context.widgetKey) lines.push(`Dashboard widget ${context.widgetKey}`);
  if (context.designId) {
    lines.push(
      context.projectId
        ? 'One design of that project: read_design shows it'
        : 'A test part, in no project: read_design shows it',
    );
  }
  return lines;
}

/** How many of the last messages the model reads whole, and how much of an older one. */
const WHOLE_MESSAGES = 4;
const OLDER_LETTERS = 4_000;
/**
 * A long paste is read again with every later message, and paid for each time: once the chat has
 * moved on, its beginning is enough.
 */
const remembered = (text: string, ago: number): string =>
  ago <= WHOLE_MESSAGES || text.length <= OLDER_LETTERS
    ? text
    : `${text.slice(0, OLDER_LETTERS)}\n[…the rest of this older message is left out here. Ask for it again if you need it.]`;

/** What one more try at a part made from a picture may take: the comparison, the steps and the build. */
const CORRECTION_MS = 90_000;
/**
 * A part is worked out, built and put right within one reply, so a chat about a design gets this
 * long whether or not the Web switch is on: a cage told in a page of words took five and a half
 * minutes (docs/designs.md#what-a-request-costs).
 */
const DESIGN_MS = 480_000;

/**
 * What the person reads when the time for a reply ran out (docs/ai-issues.md, R10). The model can't
 * say it any more, so COAL does, as the rest of the reply speaks. `drew`: a part or a change of this
 * reply stands.
 */
const outOfTimeText = (design: boolean, drew: boolean): string =>
  !design
    ? 'I ran out of time before I could finish this. Ask me again, for a little less at once.'
    : drew
      ? 'I ran out of time before I could finish this. The last one I drew stands: look at it, and ask me for what is still missing.'
      : 'I ran out of time before I had a part that can be built, so there is nothing new to look at. Ask me for it in steps: the body and its windows first, then the teeth, the holes and the rounded edges.';

/** A chat on WhatsApp where only status may be shown (docs/whatsapp.md#what-may-be-shown). */
const statusOnlyIn = (deps: AppDeps, chat: ChatRow): boolean =>
  chat.channel === 'whatsapp' && deps.config.whatsapp.detail !== 'everything';

/** What came from outside in a chat so far: what the web returned, and what its research reports say. */
const outsideFound = async (deps: AppDeps, chatId: string): Promise<string> =>
  (await Promise.all([webFoundInChat(deps.db, chatId), reportsOfChat(deps.db, chatId)])).join('\n');

export interface TurnArgs {
  deps: AppDeps;
  provider: AiProvider;
  ctx: RequestContext;
  actor: Actor;
  chat: ChatRow;
  text: string;
  /** Files the person attached to this message, already checked. */
  files: FileRow[];
  /** The pictures among them, for the model to look at with the message. */
  images?: ModelImage[];
  /** What is open in SolidWorks, in a chat about a design. */
  openPart?: OpenPart | undefined;
  /** The version of COAL in the SolidWorks they write from, 0 in an ordinary browser. */
  bridge?: number | undefined;
  emit: (event: ChatStreamEvent) => void;
  /** Aborts the reply, when the person stops it or goes away. */
  controller: AbortController;
}

/**
 * Answers one message: checks the person's limits, saves it, runs the model with the person's tools,
 * streams the words, then saves the reply with its citations and action cards, and logs the
 * request and every tool call (docs/workstation-and-ai.md).
 */
export async function assertCanReply(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  chat: ChatRow,
): Promise<void> {
  if (running.has(chat.id)) {
    throw new AppError(409, 'CHAT_BUSY', 'Wait for the reply to finish, or stop it first.');
  }
  await assertWithinAllowance(deps.db, ctx.orgId, actor, deps.now());
}

export async function answerMessage(
  args: TurnArgs,
): Promise<{ userMessage: ChatMessage; message: ChatMessage }> {
  const { deps, ctx, actor, chat, controller } = args;
  const { ai } = deps.config;
  await assertCanReply(deps, ctx, actor, chat);
  return holdChat(chat.id, controller, () => run(args, ai));
}

/** Holds a chat while something is written in it: one thing at a time, which the person can stop. */
export async function holdChat<T>(
  chatId: string,
  controller: AbortController,
  work: () => Promise<T>,
): Promise<T> {
  running.set(chatId, controller);
  try {
    return await work();
  } finally {
    running.delete(chatId);
  }
}

async function run(args: TurnArgs, ai: AppDeps['config']['ai']) {
  const { deps, provider, ctx, actor, chat, controller, emit } = args;
  const started = Date.now();
  const requestId = newId();

  const recent = await recentMessages(deps.db, chat.id, ai.historyMessages);
  const history = recent
    .map((m, i) => ({
      role: m.sender,
      text: remembered(plainText(m.parts), recent.length - i),
    }))
    .filter((m) => m.text);
  // A file from outside makes the whole chat "outside" for good (docs/workstation-and-ai.md#safety-basics).
  const { designId } = chat.context;
  // A part the admin is trying out: the chat gets the design tools, and nothing of what COAL holds.
  const testPart = isTestPartChat(chat.context);
  // The names in the open part were typed by whoever made it, so it is outside text too.
  const hasFile = chat.hasOutsideText || args.files.length > 0 || !!args.openPart;
  if (hasFile && !chat.hasOutsideText) await markOutsideText(deps.db, chat.id);
  const userRow = await insertMessage(deps.db, {
    orgId: ctx.orgId,
    chatId: chat.id,
    sender: 'user',
    parts: [
      { type: 'text', text: args.text, citations: [] },
      ...args.files.map((f) => ({ type: 'file' as const, fileId: f.id, name: f.name })),
    ],
  });
  const papers = designId
    ? await designDocuments(deps, ctx, actor, chat, args.files)
    : { shown: [], words: '', notes: [] };
  const open = args.openPart ? openPartText(args.openPart, designId) : '';
  const standing = designId ? await lastProposed(deps.db, designId) : null;
  const where = designId ? whereText(standing, args.bridge) : '';
  const said = [
    args.text,
    ...args.files.map((f) => attachedLine(f.name, f.id)),
    ...papers.notes,
    ...(open ? [open] : []),
    ...(where ? [where] : []),
  ];
  // The pictures of the chat, newest last: this message's, and recent ones the model saw before.
  const images = [...(await earlierImages(deps, ctx, actor, recent)), ...(args.images ?? [])].slice(
    -MAX_IMAGES_SHOWN,
  );
  const userMessage = presentMessage(userRow);
  emit({ type: 'start', userMessage });
  // The picture the part is to look like is read before anything is drawn (P173).
  const looker = { deps, provider, ctx, actor, chatId: chat.id, signal: controller.signal };
  const picture = designId
    ? await pictureInHand(looker, recent, { text: args.text, pictures: args.images ?? [] }, emit)
    : null;

  const [role, line, versions, produces, context, waiting, webFound] = await Promise.all([
    getRole(deps.db, ctx.orgId, actor.roleKey),
    actor.productLineId ? getProductLine(deps.db, ctx.orgId, actor.productLineId) : null,
    listLatestVersions(deps.db, ctx.orgId),
    documentNamesByStep(deps.db, ctx.orgId),
    contextLines(deps, ctx.orgId, chat.context, statusOnlyIn(deps, chat)),
    proposalsOfChat(deps.db, ctx.orgId, actor.userId, chat.id, deps.now()),
    chat.usedWeb ? outsideFound(deps, chat.id) : '',
  ]);
  // The web can be reached here, and the person's switch for this chat is on.
  const canReachWeb = webAvailable(deps);
  // On WhatsApp the assistant is Jayon's own, for Jayon's work: it never looks on the web there.
  const whatsapp = chat.channel === 'whatsapp' ? deps.config.whatsapp.detail : null;
  const web = canReachWeb && chat.webOn && !whatsapp;
  // It may offer research to someone who may do it: the person starts it, never the assistant.
  const mayResearch =
    !whatsapp && !designId && researchAvailable(deps) && canUse('research.run', actor).allowed;
  const today = dateOfInstant(deps.now());
  const system = buildInstructions({
    today,
    user: {
      name: actor.name,
      roleKey: actor.roleKey,
      roleName: role?.name ?? actor.roleKey,
      productLine: line?.name ?? null,
    },
    routes: versions.map((v) => v.route),
    produces,
    context,
    cards: waiting
      .filter((p) => p.status === 'pending')
      .map(
        (p) =>
          `Card ${p.id} (version ${p.version}): ${p.title}. It would: ${p.preview.actions.map((a) => a.summary).join('; ')}.`,
      ),
    hasFile,
    templateFilling: deps.config.templateFilling,
    web: web ? 'on' : canReachWeb ? 'off' : 'unavailable',
    webLookups: ai.web.lookupsPerReply,
    research: mayResearch,
    usedWeb: chat.usedWeb,
    whatsapp,
    design: !!designId && !whatsapp,
    testPart,
  });

  // A reply that may look on the web gets the time its lookups may take, on top of its own, and one
  // that makes a part from a picture the time to correct it.
  const timeoutMs = designId
    ? Math.max(ai.turnTimeoutMs, DESIGN_MS) +
      (images.length > 0 ? MAX_CORRECTIONS * CORRECTION_MS : 0)
    : ai.turnTimeoutMs + (web ? ai.web.lookupsPerReply * ai.web.timeoutMs : 0);

  /** What they wrote in this chat, or only since then. */
  const wordsOf = (since = new Date(0)) =>
    [
      ...recent
        .filter((m) => m.sender === 'user' && m.createdAt > since)
        .map((m) => ownWords(m.parts)),
      args.text,
    ].join('\n');
  const lastPart = standing?.part;
  const toolbox = buildToolbox({
    until: Date.now() + timeoutMs,
    deps,
    ctx,
    actor,
    chatId: chat.id,
    requestId,
    maxToolCalls: ai.maxToolCalls,
    signal: controller.signal,
    outsideText: hasFile,
    whatsapp,
    web,
    research: mayResearch,
    designId,
    lastPart: lastPart ? { ...lastPart, since: wordsOf(lastPart.askedAt) } : null,
    refusedChange: standing?.kind === 'change' && standing.refused ? standing : null,
    testPart,
    before: picture?.done ?? [],
    pictured: !!picture?.fresh && !!picture.reading,
    written: picture?.fresh && picture.reading ? writtenSizes(picture.reading) : [],
    bridge: args.bridge,
    review: picture?.reading
      ? (ours) => reviewPart(looker, { ...picture, reading: picture.reading!, ours })
      : undefined,
    documents: [papers.words, open].filter(Boolean).join('\n'),
    usedWeb: chat.usedWeb,
    said: wordsOf(),
    answered: history
      .filter((m) => m.role === 'assistant')
      .map((m) => m.text)
      .join('\n'),
    webFound,
    today,
    emit,
  });

  // Turning a sample into a template is the hardest thing asked of it: the strong model, always.
  const asked = designId ? ai.models.design : hasFile ? ai.models.template : ai.models.chat;
  let written = '';
  let afterTool = 0;
  let outcome: TurnOutcome | null = null;
  let failure: AiProviderError | null = null;
  try {
    outcome = await provider.run({
      model: asked,
      system,
      history,
      prompt: [...said, ...(picture?.reading ? [pictureText(picture)] : [])].join('\n\n'),
      images,
      documents: papers.shown,
      tools: toolbox.tools,
      // A designer builds and models between messages, for longer than minutes (P171).
      keepForHour: !!designId,
      maxSteps: ai.maxToolCalls + 1,
      signal: controller.signal,
      timeoutMs,
      onText: (delta) => {
        // Words that follow a lookup start a new paragraph, not the end of the last sentence.
        const lookups = toolbox.calls.length;
        const lead = lookups > afterTool && written && !/\s$/.test(written) ? '\n\n' : '';
        afterTool = lookups;
        written += lead + delta;
        emit({ type: 'text', delta: lead + delta });
      },
    });
  } catch (error) {
    failure =
      error instanceof AiProviderError
        ? error
        : new AiProviderError(error instanceof Error ? error.message : 'The model call failed.');
  }

  const stopped = controller.signal.aborted;
  const outOfTime = !stopped && !!outcome?.outOfTime;
  if (outOfTime) {
    const words = `${written.trim() ? '\n\n' : ''}${outOfTimeText(!!designId, toolbox.drew())}`;
    written += words;
    emit({ type: 'text', delta: words });
  }
  const { text, citations } = withCitations(written, toolbox.citations);
  const parts: MessagePart[] = [];
  if (toolbox.activity.length > 0) parts.push({ type: 'activity', items: toolbox.activity });
  if (
    text ||
    (!failure &&
      toolbox.cards.length === 0 &&
      toolbox.drafts.size === 0 &&
      toolbox.ideas.length === 0)
  )
    parts.push({ type: 'text', text, citations });
  for (const lookup of toolbox.webRefs) parts.push({ type: 'web', ...lookup });
  for (const proposalId of new Set(toolbox.cards)) parts.push({ type: 'card', proposalId });
  for (const draft of toolbox.drafts.values()) parts.push({ type: 'draft', ...draft });
  for (const idea of toolbox.ideas) parts.push({ type: 'idea', ...idea });
  if (toolbox.choices().length > 0) parts.push({ type: 'choices', options: toolbox.choices() });
  const offer = toolbox.researchOffer();
  if (offer) parts.push({ type: 'research_offer', question: offer });

  const usage = outcome?.usage ?? { calls: 0, inputTokens: 0, outputTokens: 0 };
  const model = outcome?.model ?? asked;
  const request = {
    id: requestId,
    orgId: ctx.orgId,
    chatId: chat.id,
    userId: actor.userId,
    provider: provider.name,
    model,
    purpose: designId ? 'design' : hasFile ? 'template' : 'chat',
    promptVersion: designId
      ? `${testPart ? 'test' : PROMPT_VERSION}+${DESIGN_PROMPT_VERSION}`
      : PROMPT_VERSION,
    modelCalls: usage.calls,
    toolCalls: toolbox.calls.length,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    costUsd: costOf(model, usage.inputTokens, usage.outputTokens, usage),
    outcome: stopped
      ? ('stopped' as const)
      : failure || outOfTime
        ? ('error' as const)
        : ('completed' as const),
    errorCode: failure
      ? failure.kind === 'unavailable'
        ? 'AI_UNAVAILABLE'
        : 'AI_FAILED'
      : outOfTime
        ? 'AI_OUT_OF_TIME'
        : null,
    durationMs: Date.now() - started,
  };

  // Nothing to show: the reply failed before it said anything, so only the log is kept.
  const saveReply =
    !failure ||
    written.length > 0 ||
    toolbox.cards.length > 0 ||
    toolbox.drafts.size > 0 ||
    toolbox.ideas.length > 0 ||
    toolbox.webRefs.length > 0;
  let reply: MessageRow | null = null;
  const firstTitle = chat.title ? undefined : args.text.replace(/\s+/g, ' ').slice(0, 60);
  await deps.db.transaction(async (tx) => {
    if (saveReply) {
      reply = await insertMessage(tx, {
        orgId: ctx.orgId,
        chatId: chat.id,
        sender: 'assistant',
        parts,
        requestId,
        stopped: stopped || !!failure,
      });
    }
    await logRequest(tx, request, toolbox.calls, deps.now());
    await touchChat(tx, chat.id, firstTitle);
  });

  if (failure && !reply) {
    emit({ type: 'error', code: 'AI_UNAVAILABLE', detail: failure.message });
    throw new AppError(
      502,
      'AI_UNAVAILABLE',
      'The assistant could not answer just now. Try again in a moment.',
    );
  }
  const message = presentMessage(reply as unknown as MessageRow);
  emit({ type: 'done', message });
  if (failure) emit({ type: 'error', code: 'AI_UNAVAILABLE', detail: failure.message });

  if (!chat.title && !failure && !stopped && text) {
    await betterTitle(args, text);
  }
  return { userMessage, message };
}

/** A short title for a new chat, from the cheaper model. Best effort: the first words stay if it fails. */
async function betterTitle(args: TurnArgs, answer: string): Promise<void> {
  const { deps, provider, ctx, actor, chat, emit } = args;
  const { ai } = deps.config;
  const { designId } = chat.context;
  const started = Date.now();
  let title = '';
  let outcome: TurnOutcome | null = null;
  try {
    outcome = await provider.run({
      model: ai.models.title,
      system: designId
        ? 'Name the part this conversation is about, in at most six words, as a designer would label it, such as: Six-hole plate, 60 mm. Name only the part, never what happened to it or that it is a draft. Reply with the name only: no quotes, no full stop.'
        : 'Write a title of at most six words for this conversation. Reply with the title only: no quotes, no full stop.',
      history: [],
      prompt: `The person asked: ${args.text.slice(0, 400)}\n\nThe answer began: ${answer.slice(0, 400)}`,
      tools: [],
      maxSteps: 1,
      signal: new AbortController().signal,
      timeoutMs: 20_000,
      onText: (delta) => {
        title += delta;
      },
    });
  } catch {
    // The chat keeps its first words, and so does a design: it can't stay without a name.
    if (designId)
      await nameDesign(deps, ctx, designId, args.text.replace(/\s+/g, ' ').slice(0, 60));
    return;
  }
  title = title
    .replace(/["“”\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  const usage = outcome.usage;
  await deps.db.transaction(async (tx) => {
    await logRequest(
      tx,
      {
        id: newId(),
        orgId: ctx.orgId,
        chatId: chat.id,
        userId: actor.userId,
        provider: provider.name,
        model: outcome.model,
        purpose: 'title',
        promptVersion: PROMPT_VERSION,
        modelCalls: usage.calls,
        toolCalls: 0,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        costUsd: costOf(outcome.model, usage.inputTokens, usage.outputTokens, usage),
        outcome: 'completed',
        errorCode: null,
        durationMs: Date.now() - started,
      },
      [],
      deps.now(),
    );
  });
  if (title) {
    await setTitle(deps.db, chat.id, title);
    if (designId) await nameDesign(deps, ctx, designId, title);
    emit({ type: 'title', title });
  }
}
