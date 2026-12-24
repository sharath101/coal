import {
  type OtherPaper,
  type PaperNotes,
  type ResearchPaper,
  type ResearchRun,
  type ResearchRunSummary,
  type SourceView,
} from '@coal/shared';
import { and, asc, desc, eq, lt, or } from 'drizzle-orm';
import { change } from '../../core/db/change';
import type { Executor } from '../../core/db/client';
import type { AppDeps } from '../../core/deps';
import type { Actor, RequestContext } from '../../core/http/context';
import { AppError, notFound, validationFailed } from '../../core/http/errors';
import { projectsWithReport, saveReport } from '../attachments/service';
import { assertCanAccess } from '../permissions';
import { allProjects } from '../rnd/projects';
import { listActiveUsers } from '../users/service';
import { cut } from './connectors/client';
import { reportWords } from './text';
import { researchPapers, researchRuns } from './tables';

export type RunRow = typeof researchRuns.$inferSelect;

/** What must never leave COAL in a search: every project's code and name, and every person's name. */
export async function privatePhrases(ex: Executor, orgId: string): Promise<string[]> {
  const [projects, people] = await Promise.all([
    allProjects(ex, orgId),
    listActiveUsers(ex, orgId),
  ]);
  return [...projects.flatMap((p) => [p.code, p.name]), ...people.map((u) => u.name)];
}

const summaryOf = (row: RunRow): ResearchRunSummary => ({
  id: row.id,
  status: row.status,
  question: row.understood?.question ?? row.question,
  verdict: row.report?.verdict ?? null,
  certainty: row.report?.certainty ?? null,
  createdAt: row.createdAt.toISOString(),
  finishedAt: row.finishedAt?.toISOString() ?? null,
});

/** One's own, or one saved to a project whose sources one may see: which projects those are. */
async function readableRun(deps: AppDeps, ctx: RequestContext, actor: Actor, id: string) {
  const [row] = await deps.db
    .select()
    .from(researchRuns)
    .where(and(eq(researchRuns.orgId, ctx.orgId), eq(researchRuns.id, id)));
  if (!row) throw notFound('research');
  const savedTo = await projectsWithReport(deps, ctx, actor, id);
  assertCanAccess('research.read', actor, { userId: row.userId, shared: savedTo.length > 0 });
  return { row, savedTo };
}

const encodeCursor = (row: RunRow) =>
  Buffer.from(JSON.stringify([row.createdAt.toISOString(), row.id])).toString('base64url');

function decodeCursor(cursor: string): [Date, string] {
  try {
    const [at, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown[];
    if (typeof at === 'string' && typeof id === 'string') return [new Date(at), id];
  } catch {
    // fall through
  }
  throw validationFailed('The cursor is not valid.', 'cursor');
}

export async function listRuns(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  query: { cursor?: string | undefined; limit: number },
) {
  const after = query.cursor ? decodeCursor(query.cursor) : null;
  const rows = await deps.db
    .select()
    .from(researchRuns)
    .where(
      and(
        eq(researchRuns.orgId, ctx.orgId),
        eq(researchRuns.userId, actor.userId),
        after
          ? or(
              lt(researchRuns.createdAt, after[0]),
              and(eq(researchRuns.createdAt, after[0]), lt(researchRuns.id, after[1])),
            )
          : undefined,
      ),
    )
    .orderBy(desc(researchRuns.createdAt), desc(researchRuns.id))
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  return {
    items: page.map(summaryOf),
    nextCursor: rows.length > query.limit && last ? encodeCursor(last) : null,
  };
}

const NO_NOTES: PaperNotes = {
  compared: '',
  finding: '',
  figures: '',
  different: '',
  did: '',
  measured: '',
  implants: '',
  where: '',
  limits: '',
  paidBy: '',
  quotes: [],
};

/** The papers of a research: the ones its report shows, in order, and the ones it only counts. */
async function papersOf(
  ex: Executor,
  runId: string,
): Promise<{ papers: ResearchPaper[]; others: OtherPaper[] }> {
  const rows = await ex
    .select()
    .from(researchPapers)
    .where(eq(researchPapers.runId, runId))
    .orderBy(asc(researchPapers.place));
  return {
    papers: rows.flatMap((p): ResearchPaper[] =>
      p.rank === null
        ? []
        : [
            {
              rank: p.rank,
              title: p.title,
              lead: p.lead,
              authors: p.authors,
              journal: p.journal,
              year: p.year,
              url: p.url,
              study: p.study ?? 'other',
              size: p.size,
              citedBy: p.citedBy,
              side: p.side,
              readInFull: p.readInFull,
              notes: p.notes ?? NO_NOTES,
              abstract: p.abstract,
            },
          ],
    ),
    others: rows.flatMap((p): OtherPaper[] =>
      p.rank === null
        ? [
            {
              title: p.title,
              lead: p.lead,
              journal: p.journal,
              year: p.year,
              url: p.url,
              side: p.side,
              says: p.says,
              counted: p.counted,
            },
          ]
        : [],
    ),
  };
}

/** What the reports of a chat say, as text: outside material, like what the web returned in it. */
export async function reportsOfChat(ex: Executor, chatId: string): Promise<string> {
  const runs = await ex
    .select()
    .from(researchRuns)
    .where(and(eq(researchRuns.chatId, chatId), eq(researchRuns.status, 'done')))
    .orderBy(asc(researchRuns.createdAt));
  const texts = await Promise.all(
    runs.map(async (run) =>
      reportWords({
        question: run.understood?.question ?? run.question,
        report: run.report,
        ...(await papersOf(ex, run.id)),
      }),
    ),
  );
  return texts.join('\n');
}

export async function getRun(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  id: string,
): Promise<ResearchRun> {
  const { row, savedTo } = await readableRun(deps, ctx, actor, id);
  return {
    ...summaryOf(row),
    asked: row.question,
    mine: row.userId === actor.userId,
    chatId: row.userId === actor.userId ? row.chatId : null,
    progress: row.progress,
    report: row.report,
    ...(await papersOf(deps.db, row.id)),
    counts: row.counts,
    searches: row.searches,
    savedTo,
    // Its tags pointed at a list of results that is no longer shown.
    earlierBrief: row.report ? null : (row.brief?.replace(/\s*\[R\d+\]/g, '') ?? null),
    error: row.error,
  };
}

/** A waiting research stops at once, a running one within seconds. */
export async function stopRun(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  id: string,
): Promise<ResearchRunSummary> {
  const row = await change(deps.db, ctx, async (tx, log) => {
    const [run] = await tx
      .select()
      .from(researchRuns)
      .where(and(eq(researchRuns.orgId, ctx.orgId), eq(researchRuns.id, id)))
      .for('update');
    if (!run) throw notFound('research');
    assertCanAccess('research.write', actor, run);
    if (run.status !== 'queued' && run.status !== 'running') return run;
    const [updated] = await tx
      .update(researchRuns)
      .set(
        run.status === 'queued'
          ? { status: 'stopped', stopAsked: true, finishedAt: deps.now() }
          : { stopAsked: true },
      )
      .where(eq(researchRuns.id, id))
      .returning();
    log.audit({
      action: 'research.stopped',
      recordType: 'research_run',
      recordId: id,
      before: { status: run.status },
    });
    return updated as RunRow;
  });
  return summaryOf(row);
}

/**
 * Saves a whole report to a project, as one source of it: everyone who works on the project can
 * then read it, and so can the assistant when it helps them.
 */
export async function saveRun(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  id: string,
  projectId: string,
): Promise<SourceView> {
  const { row } = await readableRun(deps, ctx, actor, id);
  assertCanAccess('research.write', actor, row);
  if (!row.report) {
    throw new AppError(409, 'RESEARCH_NOT_READY', 'Only a finished report can be saved.');
  }
  const { verdict, answer } = row.report;
  return saveReport(deps, ctx, actor, projectId, {
    researchId: row.id,
    title: cut(row.understood?.question ?? row.question, 300),
    note: cut(`${verdict}. ${answer.map((s) => s.text).join(' ')}`, 1000),
  });
}
