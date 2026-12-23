import { MODEL_VIEW_MIME, STEP_MIME, type ModelView } from '@coal/shared';
import { and, eq, inArray, isNotNull, lt } from 'drizzle-orm';
import { change } from '../../core/db/change';
import type { Executor } from '../../core/db/client';
import type { AppDeps } from '../../core/deps';
import { systemContext } from '../../core/http/context';
import type { Subscription } from '../events/dispatcher';
import {
  findFiles,
  findFilesOfType,
  readFileBytes,
  storeGeneratedFile,
  type FileRow,
} from '../files/service';
import { findVersion, latestVersionOf } from './store';
import { designSnapshots, documentVersions } from './tables';

/**
 * The 3D view of a model (docs/documents-and-signing.md#the-3d-view-of-a-model). After a version
 * with a STEP file is saved, a job turns the file into a view a browser draws and measures it. The
 * STEP stays the document: nothing here changes a version, a signature or a hash.
 */

export type SnapshotRow = typeof designSnapshots.$inferSelect;

/** A conversion nobody has finished after its time limit and this long was left behind by a worker that stopped. */
const GRACE_MS = 60_000;

const abandonedBefore = (deps: AppDeps) =>
  new Date(deps.now().getTime() - deps.config.models.timeoutMs - GRACE_MS);

export async function snapshotsOf(
  ex: Executor,
  orgId: string,
  fileIds: string[],
): Promise<SnapshotRow[]> {
  if (fileIds.length === 0) return [];
  return ex
    .select()
    .from(designSnapshots)
    .where(and(eq(designSnapshots.orgId, orgId), inArray(designSnapshots.fileId, fileIds)));
}

/**
 * What a person is told of a file's 3D view. Any file that is not a STEP file has none; a STEP
 * file whose view is not made yet is waiting for it.
 */
export function modelViewOf(
  file: Pick<FileRow, 'mimeType'> | undefined,
  snapshot: SnapshotRow | undefined,
): ModelView | null {
  if (file?.mimeType !== STEP_MIME) return null;
  if (!snapshot) return { status: 'waiting', sizeMm: null };
  return {
    status: snapshot.status,
    sizeMm: snapshot.status === 'ready' ? (snapshot.facts?.sizeMm ?? null) : null,
  };
}

/** A saved version with a STEP file is handed to the job queue when its event is delivered. */
export function designSubscriptions(send: (fileId: string) => Promise<void>): Subscription[] {
  const handle: Subscription['handle'] = async (event, tx) => {
    const payload = event.payload as { documentId?: unknown; versionNo?: unknown };
    if (typeof payload.documentId !== 'string') return;
    // The events name the document and the version, not the file.
    const version =
      typeof payload.versionNo === 'number'
        ? await findVersion(tx, payload.documentId, payload.versionNo)
        : await latestVersionOf(tx, payload.documentId);
    if (!version?.fileId) return;
    const [file] = await findFiles(tx, event.orgId, [version.fileId]);
    if (file?.mimeType === STEP_MIME) await send(file.id);
  };
  return [
    { type: 'document.created', handle },
    { type: 'document.version_saved', handle },
  ];
}

/**
 * Takes a file's conversion for this worker: true when nobody has it. A file is converted once;
 * a conversion a stopped worker left behind is taken over after its time limit.
 */
async function claim(deps: AppDeps, orgId: string, fileId: string): Promise<boolean> {
  const [made] = await deps.db
    .insert(designSnapshots)
    .values({ orgId, fileId, status: 'waiting' })
    .onConflictDoNothing({ target: designSnapshots.fileId })
    .returning({ id: designSnapshots.id });
  if (made) return true;
  const [taken] = await deps.db
    .update(designSnapshots)
    .set({ updatedAt: deps.now() })
    .where(
      and(
        eq(designSnapshots.fileId, fileId),
        eq(designSnapshots.status, 'waiting'),
        lt(designSnapshots.updatedAt, abandonedBefore(deps)),
      ),
    )
    .returning({ id: designSnapshots.id });
  return !!taken;
}

export type ConvertOutcome = SnapshotRow['status'] | 'skipped';

/**
 * Makes the 3D view of one STEP file. Safe to run twice: a file that has a view, or whose view
 * could not be made, is left alone.
 */
export async function convertModel(deps: AppDeps, fileId: string): Promise<ConvertOutcome> {
  const orgId = deps.config.orgId;
  const [file] = await findFiles(deps.db, orgId, [fileId]);
  if (!file || file.mimeType !== STEP_MIME || file.status !== 'uploaded') return 'skipped';
  // The rule a link follows (`linkTo`): never an infected file, and where a scanner is set up,
  // not before it has looked. The sweep comes back to a file that waits for its scan.
  if (deps.scanner && file.scanStatus === 'not_scanned') return 'skipped';
  if (!(await claim(deps, orgId, file.id))) return 'skipped';

  const result =
    file.scanStatus === 'infected'
      ? ({ ok: false, reason: 'failed', detail: 'The file failed the virus scan.' } as const)
      : await deps.models
          .fromStep(await readFileBytes(deps, file))
          .catch(
            (error: unknown) =>
              ({ ok: false, reason: 'failed', detail: String(error).slice(0, 300) }) as const,
          );

  return change(deps.db, systemContext(orgId, 'job'), async (tx, log) => {
    const view = result.ok
      ? await storeGeneratedFile(deps, tx, orgId, {
          name: `${file.name.replace(/\.[^.]+$/, '')}.glb`,
          bytes: result.glb,
          contentType: MODEL_VIEW_MIME,
          // Nobody is its uploader, so it is opened only through a document that holds the STEP.
          userId: null,
          derivedFrom: file.id,
        })
      : null;
    const status = result.ok ? 'ready' : result.reason;
    await tx
      .update(designSnapshots)
      .set({
        status,
        modelFileId: view?.id ?? null,
        facts: result.ok ? result.facts : null,
        error: result.ok ? null : result.detail,
        updatedAt: deps.now(),
      })
      .where(eq(designSnapshots.fileId, file.id));
    log.audit({
      action: 'model.converted',
      recordType: 'file',
      recordId: file.id,
      after: result.ok
        ? { status, viewFileId: view?.id, sizeMm: result.facts.sizeMm }
        : { status, error: result.detail },
    });
    return status;
  });
}

/**
 * Every minute: sends the STEP files a version holds that have no view yet (their event was
 * missed, they waited for a scan, or they were saved before COAL made views), and those a stopped
 * worker left half done. Safe to run twice.
 */
export async function sweepModels(
  deps: AppDeps,
  send: (fileId: string) => Promise<void>,
  /** STEP files another part of COAL holds, such as a design's saved version (docs/solidworks.md). */
  alsoHeld: string[] = [],
): Promise<number> {
  const orgId = deps.config.orgId;
  const stepFiles = await findFilesOfType(deps.db, orgId, STEP_MIME);
  if (stepFiles.length === 0) return 0;
  const ids = stepFiles.map((f) => f.id);
  const held = await deps.db
    .selectDistinct({ fileId: documentVersions.fileId })
    .from(documentVersions)
    .where(
      and(
        eq(documentVersions.orgId, orgId),
        isNotNull(documentVersions.fileId),
        inArray(documentVersions.fileId, ids),
      ),
    );
  const snapshots = new Map((await snapshotsOf(deps.db, orgId, ids)).map((s) => [s.fileId, s]));
  const abandoned = abandonedBefore(deps);
  let sent = 0;
  for (const fileId of new Set([...held.flatMap((h) => h.fileId ?? []), ...alsoHeld])) {
    const snapshot = snapshots.get(fileId);
    if (snapshot && !(snapshot.status === 'waiting' && snapshot.updatedAt < abandoned)) continue;
    await send(fileId);
    sent += 1;
  }
  return sent;
}
