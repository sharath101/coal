import { dateOfInstant } from '@coal/shared';
import { and, eq, sql } from 'drizzle-orm';
import { change } from '../../core/db/change';
import { newId } from '../../core/db/columns';
import type { AppDeps } from '../../core/deps';
import { systemContext } from '../../core/http/context';
import { AppError } from '../../core/http/errors';
import { loadUse } from '../ai/allowance';
import { costOf } from '../ai/pricing';
import { RESEARCH_PROMPT_VERSION } from '../ai/prompts/research';
import { logRequest } from '../ai/service';
import { notify } from '../notifications/service';
import { findUser } from '../users/service';
import { OutsideClient, cut } from './connectors/client';
import { research, type ResearchOutcome } from './pipeline';
import { privatePhrases, type RunRow } from './service';
import { Asker, canShape } from './stages';
import { researchPapers, researchRuns } from './tables';

/** How often a running research looks for the person's stop. */
const STOP_POLL_MS = 2000;

/** What the model calls of one research cost, as rows of the request log: one for each model. */
export async function logAsker(
  tx: Parameters<typeof logRequest>[0],
  asker: Asker,
  about: {
    orgId: string;
    chatId: string | null;
    userId: string;
    provider: string;
    outcome: 'completed' | 'stopped' | 'error';
    durationMs: number;
    /** The id of the strong model's row. */
    requestId: string;
    strong: string;
  },
  now: Date,
): Promise<void> {
  for (const [model, used] of asker.used) {
    await logRequest(
      tx,
      {
        id: model === about.strong ? about.requestId : newId(),
        orgId: about.orgId,
        chatId: about.chatId,
        userId: about.userId,
        provider: about.provider,
        model,
        purpose: 'research',
        promptVersion: RESEARCH_PROMPT_VERSION,
        modelCalls: used.calls,
        toolCalls: 0,
        inputTokens: used.inputTokens,
        outputTokens: used.outputTokens,
        costUsd: costOf(model, used.inputTokens, used.outputTokens, used),
        outcome: about.outcome,
        errorCode: about.outcome === 'error' ? 'AI_FAILED' : null,
        durationMs: about.durationMs,
      },
      [],
      now,
    );
  }
}

/**
 * Does one research in the background (docs/research.md): `pipeline.ts` does the work, and this
 * keeps its place: what it is doing, what it sent, what it cost and how it ended. Safe to call
 * twice: only a queued one is taken.
 */
export async function runResearch(
  deps: AppDeps,
  runId: string,
): Promise<RunRow['status'] | 'skipped'> {
  const [run] = await deps.db
    .update(researchRuns)
    .set({ status: 'running', startedAt: deps.now() })
    .where(and(eq(researchRuns.id, runId), eq(researchRuns.status, 'queued')))
    .returning();
  if (!run) return 'skipped';
  const started = Date.now();
  const settings = deps.config.research;
  const provider = deps.ai;
  if (!run.understood || !canShape(provider)) {
    return finish(deps, run, { status: 'failed', error: 'Research is not set up here.' });
  }
  const person = await findUser(deps.db, run.orgId, run.userId);
  const use = person
    ? await loadUse(deps.db, run.orgId, { userId: run.userId, roleKey: person.roleKey }, deps.now())
    : null;
  if (!person || use?.blockedBy) {
    return finish(deps, run, {
      status: 'failed',
      error:
        'Your assistant allowance is used up. Ask again once it starts again, or ask the admin for more.',
    });
  }

  const controller = new AbortController();
  let ended: 'stopped' | 'timeout' | null = null;
  const end = (why: 'stopped' | 'timeout') => {
    ended ??= why;
    controller.abort();
  };
  const poll = setInterval(() => {
    void deps.db
      .select({ stop: researchRuns.stopAsked })
      .from(researchRuns)
      .where(eq(researchRuns.id, run.id))
      .then(([row]) => row?.stop && end('stopped'))
      .catch(() => undefined);
  }, STOP_POLL_MS);
  const timer = setTimeout(() => end('timeout'), settings.timeoutMs);

  const asker = new Asker(provider, deps.config.ai.models, controller.signal);
  let outcome: ResearchOutcome | null = null;
  let error: string | null = null;
  try {
    outcome = await research({
      asker,
      client: new OutsideClient(deps.fetchOutside, {
        ...settings,
        gaps: deps.config.env !== 'test',
      }),
      understood: run.understood,
      names: await privatePhrases(deps.db, run.orgId),
      year: Number(dateOfInstant(deps.now()).slice(0, 4)),
      maxSearches: settings.maxSearches,
      onProgress: async (progress) => {
        await deps.db.update(researchRuns).set({ progress }).where(eq(researchRuns.id, run.id));
      },
      onSent: async (sent) => {
        const at = deps.now().toISOString();
        const entries = sent.map((s) => ({ ...s, at }));
        await deps.db
          .update(researchRuns)
          .set({ searches: sql`${researchRuns.searches} || ${JSON.stringify(entries)}::jsonb` })
          .where(eq(researchRuns.id, run.id));
      },
    });
  } catch (cause) {
    // What an AppError says is written for the person; anything else is not.
    error =
      cause instanceof AppError
        ? cause.message
        : 'The research could not be finished. Ask it again in a moment.';
  } finally {
    clearInterval(poll);
    clearTimeout(timer);
  }
  const how = outcome ? null : (ended as 'stopped' | 'timeout' | null);
  return finish(
    deps,
    run,
    outcome
      ? { status: 'done', outcome }
      : how === 'stopped'
        ? { status: 'stopped' }
        : {
            status: 'failed',
            error:
              how === 'timeout'
                ? 'The research took too long. Ask it again, or ask something narrower.'
                : error,
          },
    { asker, provider: provider.name, durationMs: Date.now() - started },
  );
}

/** Saves how a research ended, logs what it cost, and tells the person. */
async function finish(
  deps: AppDeps,
  run: RunRow,
  end: { status: 'done' | 'failed' | 'stopped'; error?: string | null; outcome?: ResearchOutcome },
  spent?: { asker: Asker; provider: string; durationMs: number },
): Promise<RunRow['status']> {
  const { outcome } = end;
  const requestId = newId();
  await change(deps.db, systemContext(run.orgId, 'research'), async (tx, log) => {
    if (spent) {
      await logAsker(
        tx,
        spent.asker,
        {
          orgId: run.orgId,
          chatId: run.chatId,
          userId: run.userId,
          provider: spent.provider,
          outcome:
            end.status === 'done' ? 'completed' : end.status === 'stopped' ? 'stopped' : 'error',
          durationMs: spent.durationMs,
          requestId,
          strong: deps.config.ai.models.research,
        },
        deps.now(),
      );
    }
    if (outcome) {
      const shown = outcome.papers.map((p, i) => ({
        ...p,
        place: i + 1,
        counted: false,
        says: p.notes.finding,
      }));
      const others = outcome.others.map((p, i) => ({ ...p, place: shown.length + i + 1 }));
      const rows = [...shown, ...others].map((p) => ({ ...p, orgId: run.orgId, runId: run.id }));
      if (rows.length > 0) await tx.insert(researchPapers).values(rows);
    }
    await tx
      .update(researchRuns)
      .set({
        status: end.status,
        error: end.error ?? null,
        progress: null,
        report: outcome?.report ?? null,
        counts: outcome?.counts ?? null,
        requestId: spent?.asker.used.size ? requestId : null,
        finishedAt: deps.now(),
      })
      .where(eq(researchRuns.id, run.id));
    log.audit({
      action: 'research.finished',
      recordType: 'research_run',
      recordId: run.id,
      after: {
        status: end.status,
        ...(outcome && { ...outcome.counts, shown: outcome.papers.length }),
      },
    });
    // The person stopped it themself: there is nothing to tell them.
    if (end.status === 'stopped') return;
    const question = cut(run.understood?.question ?? run.question, 80);
    await notify(tx, run.orgId, [
      {
        userId: run.userId,
        kind: 'alert',
        eventType: 'research.finished',
        topic: 'other',
        title: outcome ? `Research ready: ${question}` : `Research could not finish: ${question}`,
        body: outcome
          ? `${outcome.report.verdict}. The answer and the papers behind it are ready to read.`
          : (end.error ?? ''),
        link: `/research/${run.id}`,
        projectId: null,
        stepKey: null,
        dedupeKey: `research:${run.id}`,
      },
    ]);
  });
  return end.status;
}
