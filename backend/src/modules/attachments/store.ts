import { asc, inArray } from 'drizzle-orm';
import type { Executor, Tx } from '../../core/db/client';
import { sources } from './tables';

/**
 * The files a task came back with, kept as sources of its step (P140). Queries only, so the tasks
 * module can use them without the attachments service, which itself uses tasks.
 */
export interface ReturnedSource {
  sourceId: string;
  fileId: string;
  name: string;
}

/** Files handed in with a task: each becomes a file source filed under the task, at the task's step. */
export async function insertTaskSources(
  tx: Tx,
  orgId: string,
  input: {
    runId: string;
    stepKey: string | null;
    taskId: string;
    addedBy: string;
    note: string;
    files: { id: string; name: string }[];
  },
): Promise<ReturnedSource[]> {
  if (input.files.length === 0) return [];
  const rows = await tx
    .insert(sources)
    .values(
      input.files.map((file) => ({
        orgId,
        runId: input.runId,
        stepKey: input.stepKey,
        documentId: null,
        taskId: input.taskId,
        kind: 'file' as const,
        title: file.name,
        fileId: file.id,
        note: input.note,
        addedBy: input.addedBy,
      })),
    )
    .returning();
  return rows.map((r) => ({ sourceId: r.id, fileId: r.fileId as string, name: r.title }));
}

/** The file sources filed under each of these tasks, oldest first. */
export async function sourcesOfTasks(
  ex: Executor,
  taskIds: string[],
): Promise<Map<string, ReturnedSource[]>> {
  const out = new Map<string, ReturnedSource[]>();
  if (taskIds.length === 0) return out;
  const rows = await ex
    .select()
    .from(sources)
    .where(inArray(sources.taskId, taskIds))
    .orderBy(asc(sources.createdAt), asc(sources.id));
  for (const r of rows) {
    if (!r.taskId || !r.fileId) continue;
    out.set(r.taskId, [
      ...(out.get(r.taskId) ?? []),
      { sourceId: r.id, fileId: r.fileId, name: r.title },
    ]);
  }
  return out;
}
