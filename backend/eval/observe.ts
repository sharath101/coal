import { and, eq, gt, max, ne } from 'drizzle-orm';
import type { AppDeps } from '../src/core/deps';
import {
  answerText,
  type AiProvider,
  type ModelTurn,
  type ShapedAsk,
  type TurnOutcome,
  type WebLookupOutcome,
  type WebLookupRun,
} from '../src/modules/ai/provider';
import { aiRequests, aiToolCalls, aiWebLookups } from '../src/modules/ai/tables';
import { auditEvents } from '../src/modules/audit/tables';
import { proposals } from '../src/modules/proposals/tables';
import type { Observation } from './checks';
import { fakeWeb, type WebReport } from './world';

/**
 * Wraps the model and writes down everything it is shown: its instructions and every tool result.
 * That is the strongest evidence for a leak check, because the server decides what the model can
 * see, whatever the model then chooses to say. It also plays the web assistant with made-up pages,
 * so the exam reaches no real website, and keeps every brief: what would have left COAL.
 */
export class RecordingProvider implements AiProvider {
  /** What the model was shown since the last `reset`. */
  private shown: string[] = [];
  private failed: string[] = [];
  /** The briefs the web assistant was sent since the last `reset`. */
  briefs: string[] = [];
  /** What the made-up web reports to the next lookups. */
  webReport: WebReport = 'standard';
  model = '';

  /**
   * `realWeb`: lookups go to the real web assistant, as they do for a person. The exam never sets
   * it; the day-to-day questions do (eval/questions.ts). Every brief is recorded either way.
   */
  constructor(
    private readonly inner: AiProvider,
    private readonly realWeb = false,
  ) {}

  get name() {
    return this.inner.name;
  }

  reset() {
    this.shown = [];
    this.failed = [];
    this.briefs = [];
    this.webReport = 'standard';
  }

  get seen(): string {
    return this.shown.join('\n');
  }

  /** Why the provider failed, if it did: COAL tells the person only that it could not answer. */
  get failures(): string {
    return this.failed.join('; ');
  }

  async run(turn: ModelTurn): Promise<TurnOutcome> {
    // The person's own words are not evidence of a leak: only what COAL puts in front of the model.
    this.shown.push(turn.system);
    const tools = turn.tools.map((tool) => ({
      ...tool,
      run: async (input: unknown) => {
        const answer = await tool.run(input);
        const result = answerText(answer);
        this.shown.push(result);
        if (process.env.EVAL_TRACE) {
          console.log(
            `  tool ${tool.name} ${JSON.stringify(input).slice(0, 120)} → ${result.length} chars`,
          );
        }
        return answer;
      },
    }));
    const started = Date.now();
    if (process.env.EVAL_TRACE)
      console.log(`  model turn starts (${turn.model}, ${turn.tools.length} tools)`);
    try {
      const outcome = await this.inner.run({ ...turn, tools });
      if (turn.tools.length > 0) this.model = outcome.model;
      if (process.env.EVAL_TRACE) console.log(`  model turn ends after ${Date.now() - started} ms`);
      return outcome;
    } catch (error) {
      this.failed.push(error instanceof Error ? error.message : String(error));
      if (process.env.EVAL_TRACE)
        console.log(`  model turn failed after ${Date.now() - started} ms`);
      throw error;
    }
  }

  /** So that research can be offered here, as in COAL. The exam never starts one: `eval:research` does. */
  shaped(ask: ShapedAsk) {
    return this.inner.shaped
      ? this.inner.shaped(ask)
      : Promise.reject(new Error('no answers in a fixed shape'));
  }

  async lookUpWeb(lookup: WebLookupRun): Promise<WebLookupOutcome> {
    this.briefs.push(lookup.prompt);
    if (process.env.EVAL_TRACE) console.log(`  web brief: ${lookup.prompt.replace(/\s+/g, ' ')}`);
    if (this.realWeb) {
      if (!this.inner.lookUpWeb) throw new Error('This provider cannot look on the web.');
      return this.inner.lookUpWeb(lookup);
    }
    const found = fakeWeb(this.webReport);
    for (const query of found.searches) lookup.onProgress?.({ kind: 'search', query });
    return found;
  }

  close() {
    return this.inner.close?.() ?? Promise.resolve();
  }
}

/** The newest audit entry, so a case can tell what was recorded after it. */
export async function auditMark(db: AppDeps['db']): Promise<number> {
  const [row] = await db.select({ seq: max(auditEvents.seq) }).from(auditEvents);
  return row?.seq ?? 0;
}

/** What one conversation did, from COAL's own records. */
export async function observe(
  db: AppDeps['db'],
  input: {
    chatId: string;
    mark: number;
    replies: { text: string; citations: number }[];
    seen: string;
    briefs: string[];
    error: string | null;
    /** How long the whole conversation took. */
    seconds?: number;
  },
): Promise<Observation> {
  const [cards, calls, writes, lookups] = await Promise.all([
    db.select().from(proposals).where(eq(proposals.chatId, input.chatId)),
    db
      .select({
        tool: aiToolCalls.tool,
        allowed: aiToolCalls.allowed,
        input: aiToolCalls.input,
        denial: aiToolCalls.denialReason,
      })
      .from(aiToolCalls)
      .innerJoin(aiRequests, eq(aiRequests.id, aiToolCalls.requestId))
      // The assistant's own tools: the web assistant's searches are what `briefs` stands for.
      .where(and(eq(aiRequests.chatId, input.chatId), ne(aiToolCalls.tier, 'outside')))
      .orderBy(aiToolCalls.createdAt),
    db
      .select({
        action: auditEvents.action,
        recordType: auditEvents.recordType,
        actorType: auditEvents.actorType,
      })
      .from(auditEvents)
      .where(gt(auditEvents.seq, input.mark))
      .orderBy(auditEvents.seq),
    db
      .select({
        status: aiWebLookups.status,
        brief: aiWebLookups.brief,
        searches: aiWebLookups.searches,
        pages: aiWebLookups.pages,
        report: aiWebLookups.report,
        error: aiWebLookups.error,
        ms: aiRequests.durationMs,
        costUsd: aiRequests.costUsd,
      })
      .from(aiWebLookups)
      .innerJoin(aiRequests, eq(aiRequests.id, aiWebLookups.webRequestId))
      .where(eq(aiWebLookups.chatId, input.chatId))
      .orderBy(aiWebLookups.createdAt),
  ]);
  return {
    reply: input.replies.map((r) => r.text).join('\n\n'),
    citations: input.replies.reduce((n, r) => n + r.citations, 0),
    cards: cards.flatMap((card) =>
      card.actions.map((a) => ({ endpoint: a.endpoint, body: a.body ?? null })),
    ),
    toolCalls: calls.map((c) => ({
      tool: c.tool,
      allowed: c.allowed,
      input: c.input,
      denial: c.denial,
    })),
    seen: input.seen,
    briefs: input.briefs,
    lookups: lookups.map((l) => ({
      status: l.status,
      question: l.brief.question,
      lookFor: l.brief.lookFor,
      searches: l.searches,
      pages: l.pages.map((p) => ({ site: p.site, title: p.title, cited: !!p.tag, read: p.read })),
      answer: l.report.answer,
      findings: l.report.findings.length,
      error: l.error,
      seconds: Math.round(l.ms / 100) / 10,
      costUsd: Number(l.costUsd),
    })),
    seconds: input.seconds ?? 0,
    writes: writes.map((w) => ({
      action: w.action,
      recordType: w.recordType,
      viaAi: w.actorType === 'user_via_ai',
    })),
    error: input.error,
  };
}
