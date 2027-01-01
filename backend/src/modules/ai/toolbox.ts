import type {
  ChatActivityItem,
  ChatStreamEvent,
  ChoiceOption,
  Citation,
  DetailLevel,
  DraftRef,
  IdeaRef,
  StandingPart,
  WebRef,
} from '@coal/shared';
import type { AppDeps } from '../../core/deps';
import { callEndpoint } from '../../core/http/call';
import type { Actor, RequestContext } from '../../core/http/context';
import { implementationOf } from '../../core/http/endpoint';
import { AppError } from '../../core/http/errors';
import type { WrittenSize } from './picture-sizes';
import type { OurPicture, PictureReview } from './pictures';
import type { AiTool, ModelImage, ToolAnswer } from './provider';
import { markOutsideText, markUsedWeb, type ToolCallLog } from './service';
import {
  aiToolDefs,
  inputSchemaOf,
  type AiToolDef,
  type AskedOnce,
  type ToolCallEnv,
  type ToolSource,
} from './tools';

/** The longest a tool's answer may be before it is cut, so one lookup can't fill the model's context. */
const MAX_RESULT_CHARS = 12_000;
const MAX_LOGGED_INPUT_CHARS = 1_000;
/** Shown while a part made from a picture is being compared with it. */
const COMPARING = 'Comparing it with your picture';

export interface ToolboxEnv {
  /** When the time for this reply is up (milliseconds since 1970). */
  until: number;
  deps: AppDeps;
  /** The person's own request. The tools run as them, marked "via AI". */
  ctx: RequestContext;
  actor: Actor;
  chatId: string;
  requestId: string;
  maxToolCalls: number;
  /** A file from outside is in the chat, so nothing is saved without a card. */
  outsideText?: boolean;
  /** The assistant may look things up on the web in this reply: the Web switch is on, and the web can be reached. */
  web?: boolean;
  /** The person may research, and it can be done here: the assistant may offer it. */
  research?: boolean;
  /** The chat is on WhatsApp, where this much may be shown. */
  whatsapp?: DetailLevel | null;
  /** The design the chat is about, in COAL's panel in SolidWorks: the tools to design with come with it. */
  designId?: string | undefined;
  /** Its last whole part, before this reply, by its number, and what they wrote since it was made. */
  lastPart?: (StandingPart & { number: number }) | null;
  /** The change that was proposed last, before this reply, where SolidWorks refused it. */
  refusedChange?: ToolCallEnv['refusedChange'];
  /** The design is a part the admin is trying out: only the tools to design with are offered (P170). */
  testPart?: boolean;
  /** What was done for this reply before its first tool, such as reading the designer's picture. */
  before?: ChatActivityItem[];
  /** A picture of a part came with this very message, and was read. */
  pictured?: boolean;
  /** The sizes written in it. */
  written?: readonly WrittenSize[];
  /** The version of COAL in the designer's SolidWorks, 0 in an ordinary browser. */
  bridge?: number | undefined;
  /** Compares COAL's drawing of a part with the picture the designer gave of it. */
  review?: ((ours: OurPicture) => Promise<PictureReview | null>) | undefined;
  /** The words of the documents in a design chat, and of the open part: what a stated size may rest on. */
  documents?: string;
  /** The chat used the web in an earlier reply, so nothing is saved without a card. */
  usedWeb?: boolean;
  /** Everything the person has said in this chat, which a draft may rest on. */
  said: string;
  /** What the assistant answered earlier in this chat: it may repeat the company's records. */
  answered?: string;
  /** What the web returned earlier in this chat. */
  webFound?: string;
  /** Today's date, a source for the dates a draft states. */
  today: string;
  signal: AbortSignal;
  emit: (event: ChatStreamEvent) => void;
}

/**
 * The tools for one reply, and a record of how they were used. Every tool runs through its
 * endpoint's own checks as the person asking, so the AI can't see or do more than they could
 * (docs/workstation-and-ai.md#what-the-ai-may-do). Refusals go back to the model as text, so it
 * can tell the person who can help instead of failing.
 */
export function buildToolbox(env: ToolboxEnv) {
  /** What the tools returned in this reply: a draft's numbers must come from here or from the person. */
  const read: string[] = [env.today, ...(env.documents ? [env.documents] : [])];
  /** What the web returned in this chat: only a card the person checks may carry it into a document. */
  const webFound: string[] = env.webFound ? [env.webFound] : [];
  /**
   * Once the web has answered, or a source file was read, the rest of the reply only prepares
   * cards, as in a chat with an attached file.
   */
  const state = { usedWeb: !!env.usedWeb, outsideText: !!env.outsideText };
  const counts = { webLookups: 0 };
  /** Parts drawn from the designer's picture and shown to the model: the first, and its corrections. */
  let drawn = 0;
  /** A part, or a change to the open one, that this reply made stands. */
  let drew = false;
  /** What COAL asked about in this reply: sent again, it is taken. The next message begins anew. */
  const told = new Set<AskedOnce>();
  /**
   * The whole part that this reply goes by. The designer can change a size while the assistant is thinking, which would
   * be put back by its next part, and it wouldn't know.
   */
  let seen = env.designId ? (env.lastPart?.number ?? null) : undefined;
  /** The context one tool call runs in: the person's request, marked "via AI", with what the reply knows. */
  const contextFor = (callId: string, tool: string): RequestContext => ({
    ...env.ctx,
    viaAi: true,
    aiChat: {
      chatId: env.chatId,
      requestId: env.requestId,
      ...(state.outsideText && { outsideText: true }),
      ...(state.usedWeb && { usedWeb: true }),
      grounding: {
        said: env.said,
        ...(env.lastPart && { since: env.lastPart.since }),
        read: () => read.join('\n'),
        answered: env.answered ?? '',
        web: () => webFound.join('\n'),
      },
      counts,
      signal: env.signal,
      progress: (label) => env.emit({ type: 'activity', id: callId, tool, label, state: 'start' }),
    },
  });
  /** The records read in this reply, by the tag the answer cites them with. */
  const citations = new Map<string, Citation>();
  const known = new Map<string, string>();
  const calls: ToolCallLog[] = [];
  const activity: ChatActivityItem[] = [...(env.before ?? [])];
  const cards: string[] = [];
  const drafts = new Map<string, DraftRef>();
  const ideas: IdeaRef[] = [];
  const webRefs: WebRef[] = [];
  /** The question the reply offers to research: the last one, if it offered more than one. */
  const offer: { research: string | null } = { research: null };
  /** What the reply offers to pick from: the last offer, if it made more than one. */
  const offered: { choices: ChoiceOption[] } = { choices: [] };
  let used = 0;

  function cite(source: ToolSource): string {
    const key = `${source.type}:${source.id}`;
    const existing = known.get(key);
    if (existing) return existing;
    const ref = `S${citations.size + 1}`;
    known.set(key, ref);
    citations.set(ref, {
      ref,
      type: source.type,
      id: source.id,
      label: source.label,
      link: source.link,
      passage: source.passage ?? null,
    });
    return ref;
  }

  async function run(def: AiToolDef, raw: unknown): Promise<ToolAnswer> {
    if (env.signal.aborted) return 'The person stopped this reply.';
    if (used >= env.maxToolCalls) {
      return 'You have used all the lookups you may use for this reply. Answer with what you already have, and say what is missing.';
    }
    used += 1;
    const callId = `t${used}`;
    const started = Date.now();
    const parsed = def.input.safeParse(raw ?? {});
    const callEnv: ToolCallEnv = {
      chatId: env.chatId,
      ...(env.designId && { designId: env.designId }),
      drawn,
      sent: calls.filter((c) => c.tool === def.name).length,
      left: env.until - started,
      pictured: !!env.pictured,
      written: env.written ?? [],
      bridge: env.bridge,
      said: env.said,
      told: [...told],
      lastPart: env.lastPart ?? null,
      seen,
      refusedChange: env.refusedChange ?? null,
    };
    let label = parsed.success ? def.label(parsed.data as never, callEnv) : def.name;
    env.emit({ type: 'activity', id: callId, tool: def.name, label, state: 'start' });

    const json = JSON.stringify(raw ?? {});
    const log: ToolCallLog = {
      tool: def.name,
      endpoint: def.endpoint.id,
      tier: def.endpoint.aiTier,
      allowed: true,
      denialReason: null,
      input:
        json.length <= MAX_LOGGED_INPUT_CHARS
          ? (raw ?? {})
          : { cut: json.slice(0, MAX_LOGGED_INPUT_CHARS) },
      recordsReturned: [],
      proposalId: null,
      durationMs: 0,
    };
    let text: string;
    let picture: ModelImage | null = null;
    let ok = true;
    const notNow = parsed.success ? def.refuse?.(parsed.data as never, callEnv) : null;
    try {
      if (notNow) {
        // One with a label is a step of the work, not something that failed.
        ok = typeof notNow !== 'string';
        text = typeof notNow === 'string' ? notNow : notNow.text;
        if (typeof notNow !== 'string') {
          label = notNow.label;
          for (const doubt of notNow.asks ?? []) told.add(doubt);
        }
      } else if (!parsed.success) {
        ok = false;
        text = `The input was not valid: ${parsed.error.issues
          .map((i) => `${i.path.join('.') || 'input'}: ${i.message}`)
          .join('; ')}. Fix it and try again.`;
      } else {
        const impl = implementationOf(def.endpoint.id);
        if (!impl) throw new Error(`No implementation for ${def.endpoint.id}`);
        const { output } = await callEndpoint(
          impl,
          env.deps,
          contextFor(callId, def.name),
          env.actor,
          def.call(parsed.data as never, callEnv),
        );
        const shaped = def.shape(output as never, parsed.data as never, callEnv);
        const refs = shaped.sources.map((s) => ({ ref: cite(s), is: `${s.type}: ${s.label}` }));
        log.recordsReturned = shaped.sources.map((s) => ({
          type: s.type,
          id: s.id,
          ...(s.version !== undefined && { version: s.version }),
        }));
        if (shaped.proposalId) {
          log.proposalId = shaped.proposalId;
          cards.push(shaped.proposalId);
          env.emit({ type: 'card', proposalId: shaped.proposalId });
        }
        if (shaped.draft) {
          drafts.set(shaped.draft.documentId, shaped.draft);
          env.emit({ type: 'draft', ...shaped.draft });
        }
        if (shaped.idea) {
          ideas.push(shaped.idea);
          env.emit({ type: 'idea', ...shaped.idea });
        }
        if (shaped.web) {
          // The brief has left COAL: what comes back is outside material.
          state.usedWeb = true;
          webRefs.push(shaped.web);
          env.emit({ type: 'web', ...shaped.web });
        }
        if (shaped.choices) {
          offered.choices = shaped.choices;
          env.emit({ type: 'choices', options: shaped.choices });
        }
        if (shaped.researchOffer) offer.research = shaped.researchOffer;
        if (shaped.found) webFound.push(shaped.found);
        if (shaped.fromPapers && !state.usedWeb) {
          // What papers say is outside material too, whichever chat reads it, and for good.
          state.usedWeb = true;
          await markUsedWeb(env.deps.db, env.chatId);
        }
        if (shaped.stands) drew = true;
        if (shaped.part !== undefined) seen = shaped.part;
        for (const doubt of shaped.asks ?? []) told.add(doubt);
        if (shaped.label) label = shaped.label;
        let data = shaped.data;
        if (shaped.picture) {
          drawn += 1;
          picture = shaped.picture.ours.image;
          env.emit({ type: 'activity', id: callId, tool: def.name, label: COMPARING, state: 'start' }); // prettier-ignore
          const review = (await env.review?.(shaped.picture.ours)) ?? null;
          data = { ...(data as object), ...shaped.picture.told(review) };
        }
        if (shaped.outsideFile && !state.outsideText) {
          // The words of a file are in the chat now, for good: later replies start locked too.
          state.outsideText = true;
          await markOutsideText(env.deps.db, env.chatId);
        }
        text = JSON.stringify({ result: data, sources: refs });
        if (shaped.tags) {
          // The tool's own tags ([W1]) become the source tags the answer cites ([S4]).
          text = text.replace(new RegExp(`\\[${shaped.tags}(\\d+)\\]`, 'g'), (_tag, n: string) => {
            const ref = refs[Number(n) - 1];
            return ref ? `[${ref.ref}]` : '';
          });
        }
        if (!def.outside && !def.notGround) read.push(text);
        const limit = def.maxChars ?? MAX_RESULT_CHARS;
        if (text.length > limit) {
          text = `${text.slice(0, limit)}\n…[cut: too long. Ask for something narrower.]`;
        }
      }
    } catch (error) {
      ok = false;
      if (error instanceof AppError) {
        const refused = error.status === 403;
        log.allowed = !refused;
        log.denialReason = refused ? error.message : null;
        const who = error.extra.whoCan?.length ? ` Who can: ${error.extra.whoCan.join(', ')}.` : '';
        const problems = error.extra.errors?.length
          ? ` Problems: ${error.extra.errors.map((e) => `${e.path || 'input'}: ${e.message}`).join('; ')}.`
          : '';
        text = `${refused ? 'Not allowed' : 'Failed'} (${error.code}): ${error.message}${who}${problems}`;
      } else {
        text = 'The lookup failed unexpectedly. Tell the person you could not check this.';
      }
    }
    log.durationMs = Date.now() - started;
    calls.push(log);
    activity.push({ tool: def.name, label, ok });
    env.emit({ type: 'activity', id: callId, tool: def.name, label, state: ok ? 'done' : 'error' });
    return picture ? { text, picture } : text;
  }

  const tools: AiTool[] = aiToolDefs({
    filling: env.deps.config.templateFilling,
    web: !!env.web,
    whatsapp: env.whatsapp ?? null,
    research: !!env.research,
    design: !!env.designId,
    testPart: !!env.testPart,
  }).map((def) => ({
    name: def.name,
    description: def.description,
    inputSchema: inputSchemaOf(def),
    run: (raw) => run(def, raw),
  }));

  return {
    tools,
    citations,
    calls,
    activity,
    cards,
    drafts,
    ideas,
    webRefs,
    choices: () => offered.choices,
    researchOffer: () => offer.research,
    /** Whether a part or a change this reply made stands. */
    drew: () => drew,
    /** Whether the reply ended in a chat that has used the web. */
    usedWeb: () => state.usedWeb,
    /** Whether the reply ended in a chat that holds the words of a file. */
    outsideText: () => state.outsideText,
  };
}
