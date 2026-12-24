import { checkChatFile, type AttachmentView, type SourceText, type SourceView } from '@coal/shared';
import { and, desc, eq } from 'drizzle-orm';
import { change } from '../../core/db/change';
import type { Executor } from '../../core/db/client';
import type { AppDeps } from '../../core/deps';
import type { Actor, RequestContext } from '../../core/http/context';
import { AppError, notFound, validationFailed } from '../../core/http/errors';
import { listProjectDocuments } from '../documents/service';
import {
  assertUsableEvidence,
  findFiles,
  formatMegabytes,
  present,
  readFileBytes,
  scanStored,
  type FileRow,
} from '../files/service';
import { fileText } from '../files/text';
import { assertMay, canSeeProjectContent, loadEnv } from '../rnd/env';
import type { Env } from '../rnd/actions';
import { findProjectByRun } from '../rnd/projects';
import { findTask, tasksByIds } from '../tasks/service';
import { findUsersByIds } from '../users/service';
import { attachments, sources } from './tables';

export interface TargetInput {
  stepKey?: string | undefined;
  documentId?: string | undefined;
  taskId?: string | undefined;
}

interface Target {
  stepKey: string | null;
  documentId: string | null;
  taskId: string | null;
}

/**
 * The people who do or sign a step, and the project team, may add to it (docs/roles-and-access.md).
 * Something for the whole project may be added by the team and by the VP, the R&D Head and the
 * Lead of the line, who work on every project of theirs.
 */
const rolesFor = (env: Env, stepKey: string | null): string[] => {
  const step = env.loaded.route.steps.find((s) => s.key === stepKey);
  return step
    ? [...step.doers, ...(step.signer ? [step.signer] : []), 'team']
    : ['team', 'vp', 'rd_head', 'rd_lead'];
};

/**
 * Which step, document or task a new attachment or source belongs to, checked against the
 * project. A source may name none of them: it belongs to the whole project.
 */
async function resolveTarget(
  deps: AppDeps,
  tx: Executor,
  ctx: RequestContext,
  actor: Actor,
  env: Env,
  input: TargetInput,
): Promise<Target> {
  if (input.stepKey) {
    if (!env.loaded.route.steps.some((s) => s.key === input.stepKey)) {
      throw validationFailed('There is no such step.', 'stepKey');
    }
    return { stepKey: input.stepKey, documentId: null, taskId: null };
  }
  if (input.documentId) {
    const docs = await listProjectDocuments(tx, ctx, actor, env.project.id, undefined);
    const doc = docs.find((d) => d.id === input.documentId && !d.restricted);
    if (!doc) throw validationFailed('There is no such document.', 'documentId');
    return { stepKey: doc.stepKey, documentId: doc.id, taskId: null };
  }
  if (!input.taskId) return { stepKey: null, documentId: null, taskId: null };
  const task = await findTask(tx, ctx.orgId, input.taskId);
  // The route's own task of this run, or work someone gave on this project (P140).
  const ofProject =
    !!task &&
    (task.runId === env.loaded.run.id ||
      (task.subjectType === 'project' && task.subjectId === env.project.id));
  if (!task || !ofProject) {
    throw validationFailed('There is no such task.', 'taskId');
  }
  return { stepKey: task.stepKey, documentId: null, taskId: task.id };
}

const targetOf = (row: {
  stepKey: string | null;
  documentId: string | null;
  taskId: string | null;
}) => ({
  stepKey: row.stepKey,
  documentId: row.documentId,
  taskId: row.taskId,
});

/** Who may see a step's attachments and sources: people in the project's scope; the Board only at its checkpoints. */
function seesStep(env: Env, stepKey: string | null): boolean {
  if (!canSeeProjectContent(env)) return false;
  if (env.actor.roleKey !== 'board') return true;
  return !!env.loaded.route.steps.find((s) => s.key === stepKey)?.checkpoint;
}

/** Whether the person sees what a row is attached to: the document's content, or the step. */
function visible(
  env: Env,
  readable: Set<string>,
  row: { stepKey: string | null; documentId: string | null },
): boolean {
  return row.documentId ? readable.has(row.documentId) : seesStep(env, row.stepKey);
}

async function readableDocuments(
  ex: Executor,
  ctx: RequestContext,
  actor: Actor,
  projectId: string,
): Promise<Set<string>> {
  const docs = await listProjectDocuments(ex, ctx, actor, projectId, undefined);
  return new Set(docs.filter((d) => !d.restricted).map((d) => d.id));
}

async function peopleOf(ex: Executor, orgId: string, ids: string[]) {
  const users = await findUsersByIds(ex, orgId, ids);
  return new Map(users.map((u) => [u.id, u.name]));
}

const personOf = (names: Map<string, string>, id: string) => ({
  id,
  name: names.get(id) ?? 'Unknown',
});

type AttachmentRow = typeof attachments.$inferSelect;
type SourceRow = typeof sources.$inferSelect;

async function presentAttachments(
  ex: Executor,
  orgId: string,
  rows: AttachmentRow[],
): Promise<AttachmentView[]> {
  const files = new Map(
    (
      await findFiles(
        ex,
        orgId,
        rows.map((r) => r.fileId),
      )
    ).map((f) => [f.id, f]),
  );
  const names = await peopleOf(
    ex,
    orgId,
    rows.map((r) => r.addedBy),
  );
  return rows.flatMap((r) => {
    const file = files.get(r.fileId);
    return file
      ? [
          {
            id: r.id,
            file: present(file),
            caption: r.caption,
            target: targetOf(r),
            addedBy: personOf(names, r.addedBy),
            addedAt: r.createdAt.toISOString(),
          },
        ]
      : [];
  });
}

async function presentSources(
  ex: Executor,
  orgId: string,
  rows: SourceRow[],
): Promise<SourceView[]> {
  const files = new Map(
    (
      await findFiles(
        ex,
        orgId,
        rows.flatMap((r) => (r.fileId ? [r.fileId] : [])),
      )
    ).map((f) => [f.id, f]),
  );
  const names = await peopleOf(
    ex,
    orgId,
    rows.map((r) => r.addedBy),
  );
  const tasks = await tasksByIds(
    ex,
    rows.flatMap((r) => (r.taskId ? [r.taskId] : [])),
  );
  return rows.map((r) => {
    const file = r.fileId ? files.get(r.fileId) : undefined;
    const task = r.taskId ? tasks.get(r.taskId) : undefined;
    return {
      id: r.id,
      kind: r.kind,
      title: r.title,
      url: r.url,
      file: file ? present(file) : null,
      note: r.note,
      target: targetOf(r),
      task: task ? { id: task.id, title: task.title } : null,
      researchId: r.researchId,
      researchResultId: r.researchResultId,
      addedBy: personOf(names, r.addedBy),
      addedAt: r.createdAt.toISOString(),
    };
  });
}

export async function createAttachment(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  projectId: string,
  input: TargetInput & { fileId: string; caption: string },
): Promise<AttachmentView> {
  return change(deps.db, ctx, async (tx, log) => {
    const env = await loadEnv(tx, ctx.orgId, actor, projectId);
    const target = await resolveTarget(deps, tx, ctx, actor, env, input);
    assertMay(env, 'attachments.write', rolesFor(env, target.stepKey));
    await assertUsableEvidence(tx, ctx.orgId, actor, input.fileId, 'fileId');
    const [row] = await tx
      .insert(attachments)
      .values({
        orgId: ctx.orgId,
        runId: env.loaded.run.id,
        ...target,
        fileId: input.fileId,
        caption: input.caption,
        addedBy: actor.userId,
      })
      .returning();
    log.audit({
      action: 'attachment.added',
      recordType: 'attachment',
      recordId: (row as AttachmentRow).id,
      after: { ...target, fileId: input.fileId, caption: input.caption },
    });
    log.event({
      type: 'attachment.added',
      projectId,
      stepKey: target.stepKey,
      payload: { attachmentId: (row as AttachmentRow).id, ...target },
    });
    return (await presentAttachments(tx, ctx.orgId, [row as AttachmentRow]))[0] as AttachmentView;
  });
}

const targetFilter = (
  table: typeof attachments | typeof sources,
  query: { step?: string | undefined; document?: string | undefined; task?: string | undefined },
) => [
  query.step ? eq(table.stepKey, query.step) : undefined,
  query.document ? eq(table.documentId, query.document) : undefined,
  query.task ? eq(table.taskId, query.task) : undefined,
];

export async function listAttachments(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  projectId: string,
  query: { step?: string | undefined; document?: string | undefined; task?: string | undefined },
): Promise<AttachmentView[]> {
  const env = await loadEnv(deps.db, ctx.orgId, actor, projectId);
  const readable = await readableDocuments(deps.db, ctx, actor, projectId);
  const rows = await deps.db
    .select()
    .from(attachments)
    .where(and(eq(attachments.runId, env.loaded.run.id), ...targetFilter(attachments, query)))
    .orderBy(desc(attachments.createdAt), desc(attachments.id));
  return presentAttachments(
    deps.db,
    ctx.orgId,
    rows.filter((r) => visible(env, readable, r)),
  );
}

export async function createSource(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  projectId: string,
  input: TargetInput & {
    kind: 'link' | 'file' | 'citation';
    title: string;
    url?: string | undefined;
    fileId?: string | undefined;
    note: string;
  },
): Promise<SourceView> {
  return change(deps.db, ctx, async (tx, log) => {
    const env = await loadEnv(tx, ctx.orgId, actor, projectId);
    const target = await resolveTarget(deps, tx, ctx, actor, env, input);
    assertMay(env, 'sources.write', rolesFor(env, target.stepKey));
    if (input.kind === 'file' && input.fileId) {
      await assertUsableEvidence(tx, ctx.orgId, actor, input.fileId, 'fileId');
    }
    const [row] = await tx
      .insert(sources)
      .values({
        orgId: ctx.orgId,
        runId: env.loaded.run.id,
        ...target,
        kind: input.kind,
        title: input.title,
        url: input.kind === 'link' ? (input.url ?? null) : null,
        fileId: input.kind === 'file' ? (input.fileId ?? null) : null,
        note: input.note,
        addedBy: actor.userId,
      })
      .returning();
    const added = row as SourceRow;
    log.audit({
      action: 'source.added',
      recordType: 'source',
      recordId: added.id,
      after: { ...target, kind: added.kind, title: added.title, url: added.url },
    });
    log.event({
      type: 'source.added',
      projectId,
      stepKey: target.stepKey,
      payload: { sourceId: added.id, ...target },
    });
    return (await presentSources(tx, ctx.orgId, [added]))[0] as SourceView;
  });
}

/**
 * Saves a research report as one source of the whole project, under the same rule as adding a
 * source by hand: the project's team, and those who work on every project of theirs.
 */
export async function saveReport(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  projectId: string,
  report: { researchId: string; title: string; note: string },
): Promise<SourceView> {
  return change(deps.db, ctx, async (tx, log) => {
    const env = await loadEnv(tx, ctx.orgId, actor, projectId);
    assertMay(env, 'sources.write', rolesFor(env, null));
    const [row] = await tx
      .insert(sources)
      .values({
        orgId: ctx.orgId,
        runId: env.loaded.run.id,
        kind: 'research',
        addedBy: actor.userId,
        ...report,
      })
      .onConflictDoNothing({ target: [sources.runId, sources.researchId] })
      .returning();
    if (!row) {
      throw new AppError(409, 'ALREADY_SAVED', 'This report is already saved to this project.');
    }
    log.audit({
      action: 'source.added',
      recordType: 'source',
      recordId: row.id,
      after: { kind: row.kind, title: row.title, researchId: row.researchId },
    });
    log.event({
      type: 'source.added',
      projectId,
      stepKey: null,
      payload: { sourceId: row.id, stepKey: null, documentId: null, taskId: null },
    });
    return (await presentSources(tx, ctx.orgId, [row]))[0] as SourceView;
  });
}

/** The projects a report is saved to whose sources this person may see. */
export async function projectsWithReport(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  researchId: string,
): Promise<{ id: string; code: string; name: string }[]> {
  const rows = await deps.db
    .select()
    .from(sources)
    .where(and(eq(sources.orgId, ctx.orgId), eq(sources.researchId, researchId)));
  const found = [];
  for (const row of rows) {
    const project = await findProjectByRun(deps.db, ctx.orgId, row.runId);
    if (!project) continue;
    const env = await loadEnv(deps.db, ctx.orgId, actor, project.id);
    if (seesStep(env, row.stepKey)) {
      found.push({ id: project.id, code: project.code, name: project.name });
    }
  }
  return found;
}

export async function listSources(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  projectId: string,
  query: { step?: string | undefined; document?: string | undefined; task?: string | undefined },
): Promise<SourceView[]> {
  const env = await loadEnv(deps.db, ctx.orgId, actor, projectId);
  const readable = await readableDocuments(deps.db, ctx, actor, projectId);
  const rows = await deps.db
    .select()
    .from(sources)
    .where(and(eq(sources.runId, env.loaded.run.id), ...targetFilter(sources, query)))
    .orderBy(desc(sources.createdAt), desc(sources.id));
  return presentSources(
    deps.db,
    ctx.orgId,
    rows.filter((r) => visible(env, readable, r)),
  );
}

/**
 * A file kept as a source, as text for the assistant (P142). The person must be able to see the
 * source, by the same rule as the list; one they can't see doesn't exist for them. The file must
 * be finished, clean and a kind the assistant reads. The words are outside text.
 */
export async function readSourceText(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  projectId: string,
  sourceId: string,
): Promise<SourceText> {
  const env = await loadEnv(deps.db, ctx.orgId, actor, projectId);
  const [row] = await deps.db
    .select()
    .from(sources)
    .where(and(eq(sources.runId, env.loaded.run.id), eq(sources.id, sourceId)));
  const readable = await readableDocuments(deps.db, ctx, actor, projectId);
  if (!row || !visible(env, readable, row)) throw notFound('source');
  const [view] = await presentSources(deps.db, ctx.orgId, [row]);
  const [stored] = row.fileId ? await findFiles(deps.db, ctx.orgId, [row.fileId]) : [];
  if (row.kind !== 'file' || !stored || !view) {
    throw validationFailed(
      row.kind === 'research'
        ? 'This source is a research report, not a file: read it with its researchId.'
        : 'This source is a link or a citation: it has no file to read. Its note is all COAL holds.',
      'sourceId',
    );
  }
  const file = await scanStored(deps, ctx, stored);
  if (file.status !== 'uploaded') {
    throw new AppError(409, 'UPLOAD_INCOMPLETE', 'The file has not been uploaded yet.');
  }
  if (file.scanStatus === 'infected') {
    throw new AppError(403, 'NOT_ALLOWED', 'This file failed the virus scan and cannot be opened.');
  }
  if (deps.scanner && file.scanStatus === 'not_scanned') {
    throw new AppError(
      409,
      'FILE_NOT_SCANNED',
      'This file has not been checked for viruses yet. Try again in a moment.',
    );
  }
  const check = checkChatFile(file, deps.config.ai.uploadMaxBytes);
  if (!check.ok || check.kind === 'image') {
    throw validationFailed(
      !check.ok && check.reason === 'size'
        ? `This file is larger than ${formatMegabytes(deps.config.ai.uploadMaxBytes)}, so it cannot be read here.`
        : 'Only PDF, Word, text and CSV files can be read as text. The person can open this one from the step.',
      'sourceId',
    );
  }
  const read = await fileText(await readFileBytes(deps, file), file.name);
  return {
    source: {
      id: view.id,
      title: view.title,
      note: view.note,
      stepKey: view.target.stepKey,
      task: view.task,
      addedBy: view.addedBy,
    },
    file: { id: file.id, name: file.name, mimeType: file.mimeType, size: file.size },
    ...read,
  };
}

/** Whether a record the person may see holds this file: an attachment, or a source that is a file. */
export async function fileViaAttachments(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  file: FileRow,
): Promise<boolean> {
  const [held, cited] = await Promise.all([
    deps.db
      .select()
      .from(attachments)
      .where(and(eq(attachments.orgId, ctx.orgId), eq(attachments.fileId, file.id))),
    deps.db
      .select()
      .from(sources)
      .where(and(eq(sources.orgId, ctx.orgId), eq(sources.fileId, file.id))),
  ]);
  const rows = [...held, ...cited];
  for (const row of rows) {
    const project = await findProjectByRun(deps.db, ctx.orgId, row.runId);
    if (!project) continue;
    try {
      const env = await loadEnv(deps.db, ctx.orgId, actor, project.id);
      const readable = await readableDocuments(deps.db, ctx, actor, project.id);
      if (visible(env, readable, row)) return true;
    } catch {
      // A project the person can't open grants nothing.
    }
  }
  return false;
}
