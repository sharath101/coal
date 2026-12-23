import { and, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import type { Executor } from '../../core/db/client';
import { findUsersByIds } from '../users/service';
import { plainText } from './service';
import { aiFeedback, aiMessages, aiRequests, aiToolCalls, aiWebLookups } from './tables';

/**
 * Replies worth a second look (docs/ai-issues.md#how-a-report-reaches-the-register): the ones a
 * person marked with a thumbs down, and the ones that went wrong by themselves (the reply failed,
 * or a look on the web failed or was cut short). Each comes with what is needed to look into it:
 * the question, the answer, the tools, the lookups, the model and the version of the instructions.
 *
 * This is for the people who look after the assistant, run from a command, never an endpoint: it
 * reads other people's chats. It holds what people typed, so what it writes belongs in `private/`.
 */
export type ReportReason = 'thumbs_down' | 'reply_failed' | 'web_failed' | 'web_cut_short';

export interface AiReport {
  /** The reply's request: one report for each reply, whatever was wrong with it. */
  requestId: string;
  reasons: ReportReason[];
  when: string;
  /** The role of the person who asked. Their name is left out: it does not help fix anything. */
  role: string;
  /** What the person said was wrong, with a thumbs down. */
  comment: string | null;
  asked: string;
  answered: string;
  model: string;
  promptVersion: string;
  outcome: string;
  errorCode: string | null;
  seconds: number;
  tools: { tool: string; allowed: boolean; denial: string | null }[];
  lookups: {
    status: string;
    question: string;
    searches: string[];
    pages: number;
    error: string | null;
  }[];
}

const REPLY_PURPOSES = ['chat', 'template', 'design'];

export async function collectReports(
  ex: Executor,
  orgId: string,
  since: Date,
): Promise<AiReport[]> {
  const [downs, failed, lookups] = await Promise.all([
    ex
      .select({ requestId: aiMessages.requestId, comment: aiFeedback.comment })
      .from(aiFeedback)
      .innerJoin(aiMessages, eq(aiMessages.id, aiFeedback.messageId))
      .where(
        and(
          eq(aiFeedback.orgId, orgId),
          eq(aiFeedback.rating, 'down'),
          gte(aiFeedback.updatedAt, since),
        ),
      ),
    ex
      .select({ id: aiRequests.id })
      .from(aiRequests)
      .where(
        and(
          eq(aiRequests.orgId, orgId),
          inArray(aiRequests.purpose, REPLY_PURPOSES),
          eq(aiRequests.outcome, 'error'),
          gte(aiRequests.createdAt, since),
        ),
      ),
    ex
      .select({ requestId: aiWebLookups.requestId, status: aiWebLookups.status })
      .from(aiWebLookups)
      .where(
        and(
          eq(aiWebLookups.orgId, orgId),
          inArray(aiWebLookups.status, ['failed', 'partial']),
          gte(aiWebLookups.createdAt, since),
        ),
      ),
  ]);

  const reasons = new Map<string, Set<ReportReason>>();
  const comments = new Map<string, string>();
  const note = (requestId: string | null, reason: ReportReason) => {
    if (!requestId) return;
    reasons.set(requestId, (reasons.get(requestId) ?? new Set()).add(reason));
  };
  for (const down of downs) {
    note(down.requestId, 'thumbs_down');
    if (down.requestId && down.comment) comments.set(down.requestId, down.comment);
  }
  for (const request of failed) note(request.id, 'reply_failed');
  for (const lookup of lookups) {
    note(lookup.requestId, lookup.status === 'failed' ? 'web_failed' : 'web_cut_short');
  }
  const ids = [...reasons.keys()];
  if (ids.length === 0) return [];

  const [requests, replies, calls, webs] = await Promise.all([
    ex.select().from(aiRequests).where(inArray(aiRequests.id, ids)),
    ex.select().from(aiMessages).where(inArray(aiMessages.requestId, ids)),
    ex
      .select()
      .from(aiToolCalls)
      .where(inArray(aiToolCalls.requestId, ids))
      .orderBy(aiToolCalls.createdAt),
    ex
      .select()
      .from(aiWebLookups)
      .where(inArray(aiWebLookups.requestId, ids))
      .orderBy(aiWebLookups.createdAt),
  ]);
  const people = await findUsersByIds(ex, orgId, [...new Set(requests.map((r) => r.userId))]);
  const roleOf = new Map(people.map((p) => [p.id, p.roleKey]));

  const reports: AiReport[] = [];
  for (const request of requests) {
    // The question is the person's last message in that chat before the reply was logged.
    const [question] = request.chatId
      ? await ex
          .select()
          .from(aiMessages)
          .where(
            and(
              eq(aiMessages.chatId, request.chatId),
              eq(aiMessages.sender, 'user'),
              lte(aiMessages.createdAt, request.createdAt),
            ),
          )
          .orderBy(desc(aiMessages.createdAt))
          .limit(1)
      : [];
    const reply = replies.find((m) => m.requestId === request.id);
    reports.push({
      requestId: request.id,
      reasons: [...(reasons.get(request.id) ?? [])],
      when: request.createdAt.toISOString(),
      role: roleOf.get(request.userId) ?? 'unknown',
      comment: comments.get(request.id) ?? null,
      asked: question ? plainText(question.parts) : '',
      answered: reply ? plainText(reply.parts) : '',
      model: request.model,
      promptVersion: request.promptVersion,
      outcome: request.outcome,
      errorCode: request.errorCode,
      seconds: Math.round(request.durationMs / 100) / 10,
      tools: calls
        .filter((c) => c.requestId === request.id)
        .map((c) => ({ tool: c.tool, allowed: c.allowed, denial: c.denialReason })),
      lookups: webs
        .filter((l) => l.requestId === request.id)
        .map((l) => ({
          status: l.status,
          question: l.brief.question,
          searches: l.searches,
          pages: l.pages.length,
          error: l.error,
        })),
    });
  }
  return reports.sort((a, b) => a.when.localeCompare(b.when));
}

const REASON: Record<ReportReason, string> = {
  thumbs_down: 'thumbs down',
  reply_failed: 'the reply failed',
  web_failed: 'a web lookup failed',
  web_cut_short: 'a web lookup was cut short',
};

const quoted = (text: string) =>
  (text.trim() || '(nothing)')
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');

/** The reports as a page a person reads, newest last. */
export function renderReports(reports: AiReport[], since: Date, now: Date): string {
  const count = (reason: ReportReason) => reports.filter((r) => r.reasons.includes(reason)).length;
  const lines = [
    `# Replies to look into, ${since.toISOString().slice(0, 10)} to ${now.toISOString().slice(0, 10)}`,
    '',
    `${reports.length} replies: ${count('thumbs_down')} with a thumbs down, ${count('reply_failed')} that failed, ${count('web_failed')} with a web lookup that failed, ${count('web_cut_short')} with one cut short.`,
    '',
    'This file holds what people typed. Keep it in `private/`, which is never committed. For each one worth fixing, add an entry to docs/ai-issues.md in general words, and a question that guards it (docs/ai-issues.md#when-a-report-comes-in).',
  ];
  for (const [i, r] of reports.entries()) {
    lines.push(
      '',
      `## ${i + 1}. ${r.reasons.map((reason) => REASON[reason]).join(', ')}`,
      '',
      `${r.when.slice(0, 16).replace('T', ' ')} UTC · asked by ${r.role} · ${r.seconds} s · ${r.model} · instructions ${r.promptVersion} · ${r.outcome}${r.errorCode ? ` (${r.errorCode})` : ''} · request ${r.requestId}`,
      ...(r.comment ? ['', `**What the person said was wrong:** ${r.comment}`] : []),
      '',
      '**Asked:**',
      '',
      quoted(r.asked),
      '',
      '**Answered:**',
      '',
      quoted(r.answered),
      '',
      `**Tools:** ${
        r.tools.map((t) => (t.allowed ? t.tool : `${t.tool} (refused: ${t.denial})`)).join(', ') ||
        'none'
      }`,
      ...r.lookups.map(
        (l, n) =>
          `**Web lookup ${n + 1}** (${l.status}${l.error ? `: ${l.error}` : ''}): ${l.question} · searched: ${l.searches.join(' | ') || 'nothing'} · ${l.pages} pages`,
      ),
    );
  }
  return `${lines.join('\n')}\n`;
}
