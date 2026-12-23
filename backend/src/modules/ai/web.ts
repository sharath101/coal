import {
  dateOfInstant,
  siteOf,
  webBriefProblems,
  type WebBrief,
  type WebLookup,
  type WebPage,
} from '@coal/shared';
import { and, eq } from 'drizzle-orm';
import { change } from '../../core/db/change';
import type { Executor } from '../../core/db/client';
import { newId } from '../../core/db/columns';
import type { AppDeps } from '../../core/deps';
import type { Actor, RequestContext } from '../../core/http/context';
import { AppError, notFound } from '../../core/http/errors';
import { assertCanAccess } from '../permissions';
import { privatePhrases } from '../research/service';
import { costOf, WEB_SEARCH_USD } from './pricing';
import { WEB_ASSISTANT, WEB_PROMPT_VERSION, rescuePrompt, webPrompt } from './prompts/web';
import type { WebLookupOutcome } from './provider';
import { assertWithinAllowance } from './allowance';
import { logRequest, requireChat, webAvailable, type ToolCallLog } from './service';
import { aiChats, aiWebLookups } from './tables';

/**
 * Looking things up on the web (docs/workstation-and-ai.md#looking-things-up-on-the-web). The
 * assistant that sees the company's records never reaches the internet: it writes a brief, COAL
 * checks it, and a separate web assistant, which sees only that brief, searches and reads public
 * pages. What comes back is shaped by COAL and is outside material.
 */

type LookupRow = typeof aiWebLookups.$inferSelect;
type Report = LookupRow['report'];

const NO_ANSWER = 'The web assistant gave no answer with a page to back it.';
/**
 * A lookup's time is shared between two passes. The first may use this share of it. If it is cut
 * off before it has written an answer, a shorter second pass gets the rest: it is handed the pages
 * the first one found, opens one or two and writes at once, so the work is not lost (P123).
 */
const FIRST_PASS_SHARE = 2 / 3;
/** A second pass is not worth starting with less time than this. */
const RESCUE_MIN_MS = 15_000;
const RESCUE_LIMITS = { searches: 1, searchesFromNothing: 3, pages: 2, listed: 12 };
const LIMITS = { answer: 1200, finding: 400, findings: 12, note: 300, notes: 6, title: 200 };
const SECTIONS: Record<string, keyof Report> = {
  ANSWER: 'answer',
  FINDINGS: 'findings',
  'NOT FOUND': 'notFound',
  CAUTIONS: 'cautions',
};
/** An address in a report: in brackets, in parentheses, in angle brackets, or bare. */
const ADDRESS =
  /\[\s*(https?:\/\/[^\]\s]+)\s*\]|\(\s*(https?:\/\/[^)\s]+)\s*\)|<(https?:\/\/[^>\s]+)>|(https?:\/\/[^\s\])>]+)/g;

const cutTo = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;

/** An address as written, to match against a page: no punctuation after it, no fragment, no final slash. */
const keyOf = (url: string) =>
  url
    .replace(/[)\].,;:'"]+$/, '')
    .replace(/#.*$/, '')
    .replace(/\/$/, '')
    .toLowerCase();

const tidy = (line: string) =>
  line
    .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:])/g, '$1')
    .trim();

/** Whole sentences, with their tags, up to the limit. */
function cutSentences(text: string, max: number): string {
  if (text.length <= max) return text;
  let kept = '';
  for (const sentence of text.split(/(?<=[.!?\]])\s+/)) {
    if (kept.length + sentence.length + 1 > max) break;
    kept = kept ? `${kept} ${sentence}` : sentence;
  }
  return kept || cutTo(text, max);
}

/**
 * The web assistant's report, as COAL hands it on: each statement keeps a tag (W1, W2…) for a page
 * the search or the reader really returned, an address it wrote that no tool returned is removed, a
 * finding with no page is dropped, and no address is left in the words. Pure, so it can be tested.
 */
export function shapeReport(
  text: string,
  found: WebLookupOutcome['pages'],
): Report & { pages: WebPage[] } {
  const sections: Record<keyof Report, string[]> = {
    answer: [],
    findings: [],
    notFound: [],
    cautions: [],
  };
  // What it says before its first heading is talk to itself ("Let me open the standard"), not the
  // report. With no heading at all, the whole of it is taken as the answer.
  const before: string[] = [];
  let current: keyof Report | null = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const heading = /^[#*\s]*(ANSWER|FINDINGS|NOT FOUND|CAUTIONS)[*\s]*:?\s*(.*)$/i.exec(line);
    if (heading) {
      current = SECTIONS[(heading[1] as string).toUpperCase()] as keyof Report;
      if (heading[2]) sections[current].push(heading[2]);
      continue;
    }
    (current ? sections[current] : before).push(line);
  }
  if (!current) sections.answer.push(...before);

  const byKey = new Map(found.map((p) => [keyOf(p.url), p]));
  const cited: WebLookupOutcome['pages'] = [];
  const tags = new Map<string, string>();
  const tagOf = (address: string): string | null => {
    const page = byKey.get(keyOf(address));
    if (!page) return null;
    let tag = tags.get(page.url);
    if (!tag) {
      tag = `W${cited.length + 1}`;
      cited.push(page);
      tags.set(page.url, tag);
    }
    return tag;
  };
  const retag = (line: string) => {
    let backed = false;
    const out = line.replace(ADDRESS, (_all, a?: string, b?: string, c?: string, d?: string) => {
      const tag = tagOf((a ?? b ?? c ?? d) as string);
      if (!tag) return '';
      backed = true;
      return `[${tag}]`;
    });
    return { text: tidy(out), backed };
  };
  const bare = (line: string) => tidy(line.replace(ADDRESS, ''));
  // A finding is one fact: its tags go after its words, which are cut if they run long.
  const finding = (line: string) => {
    const refs = [...new Set(line.match(/\[W\d+\]/g) ?? [])].join('');
    return `${cutTo(line.replace(/\s*\[W\d+\]/g, '').trim(), LIMITS.finding)} ${refs}`;
  };

  const answerLines = sections.answer.map(retag);
  const answer = answerLines.some((l) => l.backed)
    ? cutSentences(answerLines.map((l) => l.text).join(' '), LIMITS.answer)
    : NO_ANSWER;
  const findings = sections.findings
    .map(retag)
    .filter((l) => l.backed && l.text.replace(/\[W\d+\]/g, '').trim().length > 0)
    .map((l) => finding(l.text))
    .slice(0, LIMITS.findings);
  const notes = (lines: string[]) =>
    lines
      .map(bare)
      .filter(Boolean)
      .map((l) => cutTo(l, LIMITS.note))
      .slice(0, LIMITS.notes);

  const page = (p: WebLookupOutcome['pages'][number], tag: string): WebPage => ({
    tag,
    url: p.url,
    title: cutTo(p.title.replace(/\s+/g, ' ').trim() || p.url, LIMITS.title),
    site: siteOf(p.url),
    date: p.date,
    read: p.read,
  });
  return {
    answer,
    findings,
    notFound: notes(sections.notFound),
    cautions: notes(sections.cautions),
    // The pages its statements rest on, then the pages it read but did not cite (shown, not citable).
    pages: [
      ...cited.map((p) => page(p, tags.get(p.url) as string)),
      ...found.filter((p) => p.read && !tags.has(p.url)).map((p) => page(p, '')),
    ],
  };
}

/** What the person and the assistant are told when a lookup broke off. */
function cutOffMessage(
  cutOff: WebLookupOutcome['cutOff'],
  timeoutMs: number,
  partial: boolean,
): string {
  const why =
    cutOff?.reason === 'timeout'
      ? `ran out of time (${Math.round(timeoutMs / 1000)} seconds) before it finished`
      : 'could not finish';
  if (partial) return `The web assistant ${why}: this report is incomplete.`;
  return cutOff?.reason === 'timeout'
    ? `The web assistant ${why}. A narrower question may help.`
    : `The web assistant ${why}. Try again in a moment.`;
}

/** The whole lines of words that were cut off: the last line may stop mid-sentence, so it goes. */
export const wholeLines = (text: string): string => text.slice(0, text.lastIndexOf('\n') + 1);

/** A report says something when a statement of its has a page behind it. */
const saysSomething = (report: Report) => report.answer !== NO_ANSWER || report.findings.length > 0;

const NOTHING: WebLookupOutcome = {
  text: '',
  searches: [],
  pages: [],
  usage: { calls: 0, inputTokens: 0, outputTokens: 0 },
};

/** Two passes of one lookup, as one: every search sent, every page found, everything used. */
function together(first: WebLookupOutcome, second: WebLookupOutcome): WebLookupOutcome {
  const pages = new Map(first.pages.map((p) => [p.url, p]));
  for (const page of second.pages) {
    const known = pages.get(page.url);
    pages.set(page.url, known ? { ...known, ...page, read: known.read || page.read } : page);
  }
  return {
    text: second.text,
    searches: [...first.searches, ...second.searches],
    pages: [...pages.values()],
    usage: {
      calls: first.usage.calls + second.usage.calls,
      inputTokens: first.usage.inputTokens + second.usage.inputTokens,
      outputTokens: first.usage.outputTokens + second.usage.outputTokens,
      cacheReadTokens: (first.usage.cacheReadTokens ?? 0) + (second.usage.cacheReadTokens ?? 0),
      cacheWriteTokens: (first.usage.cacheWriteTokens ?? 0) + (second.usage.cacheWriteTokens ?? 0),
    },
    ...(second.cutOff && { cutOff: second.cutOff }),
  };
}

export const presentLookup = (row: LookupRow, lookupsLeft: number): WebLookup => ({
  id: row.id,
  chatId: row.chatId,
  round: row.round,
  brief: { ...row.brief, followUp: row.followUpOf },
  searches: row.searches,
  pages: row.pages,
  ...row.report,
  status: row.status,
  error: row.error,
  lookupsLeft,
  createdAt: row.createdAt.toISOString(),
});

async function countInReply(ex: Executor, requestId: string): Promise<number> {
  const rows = await ex
    .select({ id: aiWebLookups.id })
    .from(aiWebLookups)
    .where(eq(aiWebLookups.requestId, requestId));
  return rows.length;
}

/**
 * Asks the web assistant one question, for the assistant inside one of the person's chats. Only
 * the brief leaves COAL, and only once it has passed its checks.
 */
export async function lookUpWeb(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  chatId: string,
  brief: WebBrief,
): Promise<WebLookup> {
  const chat = await requireChat(deps.db, ctx.orgId, chatId);
  assertCanAccess('ai.web', actor, chat);
  const reply = ctx.aiChat;
  // The brief is checked against what the assistant read in its reply, so it can only come from there.
  if (!ctx.viaAi || !reply || reply.chatId !== chat.id) {
    throw new AppError(
      403,
      'NOT_ALLOWED',
      'Only the assistant looks things up on the web, from inside its own reply in this chat.',
    );
  }
  const provider = deps.ai;
  if (!provider?.lookUpWeb || !webAvailable(deps)) {
    throw new AppError(
      503,
      'AI_UNAVAILABLE',
      'Looking things up on the web is not available here.',
    );
  }
  if (!chat.webOn) {
    throw new AppError(
      409,
      'WEB_OFF',
      'Web lookups are switched off in this chat. The person can switch Web on under the message box.',
    );
  }
  const { web } = deps.config.ai;
  // Counted in the reply as it runs, so lookups asked for together can't pass the limit.
  const counts = reply.counts ?? { webLookups: await countInReply(deps.db, reply.requestId) };
  if (counts.webLookups >= web.lookupsPerReply) {
    throw new AppError(
      409,
      'WEB_LIMIT',
      `This reply has made its ${web.lookupsPerReply} web lookups. Answer with what you have, and say what is still missing.`,
    );
  }
  let earlier: LookupRow | null = null;
  if (brief.followUp) {
    const [row] = await deps.db
      .select()
      .from(aiWebLookups)
      .where(and(eq(aiWebLookups.orgId, ctx.orgId), eq(aiWebLookups.id, brief.followUp)));
    if (!row || row.chatId !== chat.id) throw notFound('web lookup');
    earlier = row;
  }

  const grounding = reply.grounding;
  const problems = webBriefProblems(brief, {
    private: await privatePhrases(deps.db, ctx.orgId),
    coal: [grounding?.read() ?? '', grounding?.answered ?? ''].join('\n'),
    allowed: [grounding?.said ?? '', grounding?.web?.() ?? ''].join('\n'),
    // The admin doesn't see which projects there are, so a refusal doesn't tell (P149).
    hideNames: actor.roleKey === 'admin',
  });
  if (problems.length > 0) {
    throw new AppError(
      400,
      'VALIDATION_FAILED',
      'Nothing was sent: the brief did not pass its checks.',
      {
        errors: problems.map((message) => ({ path: 'brief', message })),
      },
    );
  }
  await assertWithinAllowance(deps.db, ctx.orgId, actor, deps.now());

  counts.webLookups += 1;
  const round = counts.webLookups;
  const model = deps.config.ai.models.web;
  const started = Date.now();
  const deadline = started + web.timeoutMs;
  const today = dateOfInstant(deps.now());
  const { followUp: _followUp, ...sent } = brief;
  const signal = reply.signal ?? new AbortController().signal;
  /** One pass of the web assistant. A provider that throws is a pass that broke off with nothing. */
  const pass = async (
    prompt: string,
    limits: { searches: number; pages: number },
    timeoutMs: number,
  ): Promise<WebLookupOutcome> => {
    try {
      return await provider.lookUpWeb!({
        model,
        system: WEB_ASSISTANT,
        prompt,
        sites: brief.sites,
        maxSearches: limits.searches,
        maxPages: limits.pages,
        signal,
        timeoutMs,
        onProgress: (step) =>
          reply.progress?.(
            step.kind === 'search'
              ? `Searching the web: ${cutTo(step.query, 80)}`
              : step.kind === 'read'
                ? `Reading a page on ${siteOf(step.url) || 'the web'}`
                : 'Writing up what it found on the web',
          ),
      });
    } catch (error) {
      return {
        ...NOTHING,
        cutOff: {
          reason: 'error',
          message: error instanceof Error ? error.message : 'The web lookup failed.',
        },
      };
    }
  };
  const shapedOf = (o: WebLookupOutcome, all = o.pages) =>
    shapeReport(o.cutOff ? wholeLines(o.text) : o.text, all);

  const first = await pass(
    webPrompt({
      brief: sent,
      today,
      earlier: earlier && {
        searches: earlier.searches,
        ...earlier.report,
        pages: earlier.pages.filter((p) => p.tag),
        opened: earlier.pages.filter((p) => !p.tag),
      },
    }),
    { searches: web.maxSearches, pages: web.maxPages },
    Math.round(web.timeoutMs * FIRST_PASS_SHARE),
  );
  let outcome = first;
  let shaped = shapedOf(first);
  /** Why the pass whose report is used was cut off, if it was. */
  let cutOff = first.cutOff;
  let rescued = false;
  // Cut off before it wrote an answer: a shorter second pass starts from the pages it found.
  if (
    first.cutOff &&
    !signal.aborted &&
    shaped.answer === NO_ANSWER &&
    deadline - Date.now() >= RESCUE_MIN_MS
  ) {
    rescued = true;
    reply.progress?.('Taking a shorter second look on the web');
    const second = await pass(
      rescuePrompt({
        brief: sent,
        today,
        searches: first.searches,
        // The pages it had opened first: they looked the most useful to it.
        pages: [...first.pages]
          .sort((a, b) => Number(b.read) - Number(a.read))
          .slice(0, RESCUE_LIMITS.listed),
      }),
      {
        // With pages in hand it opens them; with none (the first pass failed at once) it must search.
        searches:
          first.pages.length > 0 ? RESCUE_LIMITS.searches : RESCUE_LIMITS.searchesFromNothing,
        pages: RESCUE_LIMITS.pages,
      },
      deadline - Date.now(),
    );
    outcome = together(first, second);
    const again = shapedOf(second, outcome.pages);
    // What the second pass wrote, unless it wrote nothing and the first had found something.
    if (saysSomething(again) || !saysSomething(shaped)) {
      shaped = again;
      cutOff = second.cutOff;
    } else {
      shaped = shapedOf(first, outcome.pages);
    }
  }
  const stopped = signal.aborted;
  const said = saysSomething(shaped);
  // A report from a pass that was cut off is `partial` when it says something, `failed` when not.
  const failed = !!cutOff && !stopped && !said;
  const partial = !!cutOff && !stopped && said;
  const status = stopped ? 'stopped' : failed ? 'failed' : partial ? 'partial' : 'done';
  if (rescued && status === 'done') {
    shaped.cautions = [
      'A first pass was cut off; this report is from a shorter second pass, so it may be thinner than usual.',
      ...shaped.cautions,
    ].slice(0, LIMITS.notes);
  }
  const searches = outcome.searches.slice(0, 20).map((q) => cutTo(q, 200));

  const calls: ToolCallLog[] = [
    ...searches.map((query) => ({ tool: 'web_search', input: { query } })),
    ...outcome.pages
      .filter((p) => p.read)
      .map((p) => ({ tool: 'web_fetch', input: { url: p.url } })),
  ].map((call) => ({
    ...call,
    endpoint: 'outside:web',
    tier: 'outside',
    allowed: true,
    denialReason: null,
    recordsReturned: [],
    proposalId: null,
    durationMs: 0,
  }));
  const webRequestId = newId();
  const row = await change(deps.db, ctx, async (tx, log) => {
    await logRequest(
      tx,
      {
        id: webRequestId,
        orgId: ctx.orgId,
        chatId: chat.id,
        userId: actor.userId,
        provider: provider.name,
        model,
        purpose: 'web',
        promptVersion: WEB_PROMPT_VERSION,
        modelCalls: outcome.usage.calls,
        toolCalls: calls.length,
        inputTokens: outcome.usage.inputTokens,
        outputTokens: outcome.usage.outputTokens,
        costUsd:
          costOf(model, outcome.usage.inputTokens, outcome.usage.outputTokens, outcome.usage) +
          outcome.searches.length * WEB_SEARCH_USD,
        outcome: stopped ? 'stopped' : failed ? 'error' : 'completed',
        errorCode: failed ? 'AI_FAILED' : null,
        durationMs: Date.now() - started,
      },
      calls,
      deps.now(),
    );
    const [inserted] = await tx
      .insert(aiWebLookups)
      .values({
        orgId: ctx.orgId,
        chatId: chat.id,
        userId: actor.userId,
        requestId: reply.requestId,
        webRequestId,
        round,
        followUpOf: earlier?.id ?? null,
        brief: sent,
        searches,
        pages: shaped.pages,
        report: {
          answer: shaped.answer,
          findings: shaped.findings,
          notFound: shaped.notFound,
          cautions: shaped.cautions,
        },
        status,
        error: failed || partial ? cutOffMessage(cutOff, web.timeoutMs, partial) : null,
      })
      .returning();
    // The brief has left COAL: from now on the chat only prepares cards.
    await tx.update(aiChats).set({ usedWeb: true }).where(eq(aiChats.id, chat.id));
    log.audit({
      action: 'ai.web_lookup',
      recordType: 'ai_web_lookup',
      recordId: (inserted as LookupRow).id,
      after: {
        chatId: chat.id,
        round,
        status,
        searches: searches.length,
        pages: shaped.pages.length,
        // Why it broke off, as the provider said it, for whoever looks into it later.
        ...((failed || partial) &&
          cutOff && { cutOff: { ...cutOff, message: cutTo(cutOff.message, 300) } }),
        // The first pass was cut off, and a shorter second pass ran.
        ...(rescued && {
          secondPass: true,
          firstCutOff: first.cutOff && {
            ...first.cutOff,
            message: cutTo(first.cutOff.message, 300),
          },
        }),
      },
    });
    return inserted as LookupRow;
  });
  return presentLookup(row, Math.max(0, web.lookupsPerReply - counts.webLookups));
}
