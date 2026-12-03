import { and, asc, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import type { Executor } from '../../core/db/client';
import { containing, snippetOf, wordsQuery } from '../../core/db/search';
import { documents, documentVersions, signatureRequests, signatures } from './tables';

export type DocumentRow = typeof documents.$inferSelect;
export type VersionRow = typeof documentVersions.$inferSelect;
export type RequestRow = typeof signatureRequests.$inferSelect;
export type SignatureRow = typeof signatures.$inferSelect;

/** A version someone submitted: they signed its Prepared row. */
export interface SubmittedVersion {
  userId: string;
  versionId: string;
  at: Date;
  /** A signer sent it back with a comment. A step that was reset sends nothing back to anyone. */
  returned: boolean;
}

/**
 * The versions these people submitted since a date, and whether a signer sent each back: the
 * "sent back" measure. It follows who signed Prepared, not who made the row, so a copy carried
 * forward by whoever reset a step is not theirs (docs/my-team.md#the-measures).
 */
export async function submittedVersions(
  ex: Executor,
  orgId: string,
  userIds: string[],
  since: Date,
): Promise<SubmittedVersion[]> {
  if (userIds.length === 0) return [];
  const prepared = await ex
    .select({
      userId: signatureRequests.assigneeId,
      versionId: signatureRequests.versionId,
      at: signatureRequests.completedAt,
    })
    .from(signatureRequests)
    .where(
      and(
        eq(signatureRequests.orgId, orgId),
        eq(signatureRequests.meaning, 'prepared'),
        eq(signatureRequests.status, 'signed'),
        inArray(signatureRequests.assigneeId, userIds),
        sql`${signatureRequests.completedAt} >= ${since.toISOString()}::timestamptz`,
      ),
    );
  if (prepared.length === 0) return [];
  const sentBack = await ex
    .select({ versionId: signatureRequests.versionId })
    .from(signatureRequests)
    .where(
      and(
        inArray(signatureRequests.versionId, [...new Set(prepared.map((p) => p.versionId))]),
        eq(signatureRequests.status, 'returned'),
      ),
    );
  const returned = new Set(sentBack.map((r) => r.versionId));
  return prepared.map((p) => ({
    userId: p.userId as string,
    versionId: p.versionId,
    at: p.at as Date,
    returned: returned.has(p.versionId),
  }));
}

/** A signature someone was asked for and answered: they signed, or sent the work back. */
export interface AnsweredRequest {
  userId: string;
  requestId: string;
  versionId: string;
  requestedAt: Date;
  answeredAt: Date;
  returned: boolean;
}

/**
 * The signatures these people answered since a date, as reviewer or approver: document rows and
 * step sign-offs alike, since a step's sign-off is a row of its record. A person's own Prepared
 * row is their submitting, not an answer.
 */
export async function answeredRequests(
  ex: Executor,
  orgId: string,
  userIds: string[],
  since: Date,
): Promise<AnsweredRequest[]> {
  if (userIds.length === 0) return [];
  const rows = await ex
    .select()
    .from(signatureRequests)
    .where(
      and(
        eq(signatureRequests.orgId, orgId),
        inArray(signatureRequests.meaning, ['reviewed', 'approved']),
        sql`${signatureRequests.completedAt} >= ${since.toISOString()}::timestamptz`,
        or(
          and(
            eq(signatureRequests.status, 'signed'),
            inArray(signatureRequests.assigneeId, userIds),
          ),
          and(
            eq(signatureRequests.status, 'returned'),
            inArray(signatureRequests.returnedBy, userIds),
          ),
        ),
      ),
    );
  return rows.map((r) => ({
    userId: (r.status === 'returned' ? r.returnedBy : r.assigneeId) as string,
    requestId: r.id,
    versionId: r.versionId,
    requestedAt: r.requestedAt,
    answeredAt: r.completedAt as Date,
    returned: r.status === 'returned',
  }));
}

export async function findDocument(
  ex: Executor,
  orgId: string,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<DocumentRow | null> {
  const query = ex
    .select()
    .from(documents)
    .where(and(eq(documents.orgId, orgId), eq(documents.id, id)));
  const [row] = options.forUpdate ? await query.for('update') : await query;
  return row ?? null;
}

export async function documentsOfRun(
  ex: Executor,
  orgId: string,
  runId: string,
  stepKey?: string,
): Promise<DocumentRow[]> {
  return ex
    .select()
    .from(documents)
    .where(
      and(
        eq(documents.orgId, orgId),
        eq(documents.runId, runId),
        stepKey ? eq(documents.stepKey, stepKey) : undefined,
      ),
    )
    .orderBy(asc(documents.stepKey), asc(documents.createdAt), asc(documents.id));
}

/** Every version of each document, newest first. */
export async function versionsOf(
  ex: Executor,
  documentIds: string[],
): Promise<Map<string, VersionRow[]>> {
  const byDocument = new Map<string, VersionRow[]>();
  if (documentIds.length === 0) return byDocument;
  const rows = await ex
    .select()
    .from(documentVersions)
    .where(inArray(documentVersions.documentId, documentIds))
    .orderBy(desc(documentVersions.versionNo));
  for (const row of rows) {
    byDocument.set(row.documentId, [...(byDocument.get(row.documentId) ?? []), row]);
  }
  return byDocument;
}

export async function latestVersionOf(
  ex: Executor,
  documentId: string,
): Promise<VersionRow | null> {
  const [row] = await ex
    .select()
    .from(documentVersions)
    .where(eq(documentVersions.documentId, documentId))
    .orderBy(desc(documentVersions.versionNo))
    .limit(1);
  return row ?? null;
}

export async function findVersion(
  ex: Executor,
  documentId: string,
  versionNo: number,
  options: { forUpdate?: boolean } = {},
): Promise<VersionRow | null> {
  const query = ex
    .select()
    .from(documentVersions)
    .where(
      and(eq(documentVersions.documentId, documentId), eq(documentVersions.versionNo, versionNo)),
    );
  const [row] = options.forUpdate ? await query.for('update') : await query;
  return row ?? null;
}

export async function findVersionById(ex: Executor, id: string): Promise<VersionRow | null> {
  const [row] = await ex.select().from(documentVersions).where(eq(documentVersions.id, id));
  return row ?? null;
}

export async function requestsOfVersions(
  ex: Executor,
  versionIds: string[],
): Promise<Map<string, RequestRow[]>> {
  const byVersion = new Map<string, RequestRow[]>();
  if (versionIds.length === 0) return byVersion;
  const rows = await ex
    .select()
    .from(signatureRequests)
    .where(inArray(signatureRequests.versionId, versionIds))
    .orderBy(
      asc(signatureRequests.orderIndex),
      asc(signatureRequests.createdAt),
      asc(signatureRequests.id),
    );
  for (const row of rows) {
    byVersion.set(row.versionId, [...(byVersion.get(row.versionId) ?? []), row]);
  }
  return byVersion;
}

export async function signaturesOf(
  ex: Executor,
  subjectType: SignatureRow['subjectType'],
  subjectIds: string[],
): Promise<Map<string, SignatureRow[]>> {
  const bySubject = new Map<string, SignatureRow[]>();
  if (subjectIds.length === 0) return bySubject;
  const rows = await ex
    .select()
    .from(signatures)
    .where(and(eq(signatures.subjectType, subjectType), inArray(signatures.subjectId, subjectIds)))
    .orderBy(asc(signatures.signedAt), asc(signatures.id));
  for (const row of rows) {
    bySubject.set(row.subjectId, [...(bySubject.get(row.subjectId) ?? []), row]);
  }
  return bySubject;
}

export async function findRequest(
  ex: Executor,
  orgId: string,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<RequestRow | null> {
  const query = ex
    .select()
    .from(signatureRequests)
    .where(and(eq(signatureRequests.orgId, orgId), eq(signatureRequests.id, id)));
  const [row] = options.forUpdate ? await query.for('update') : await query;
  return row ?? null;
}

/** How many documents of a type a run already has, to number the next one. */
export async function countDocumentsOfType(
  ex: Executor,
  orgId: string,
  runId: string,
  typeId: string,
): Promise<number> {
  const [row] = await ex
    .select({ n: sql<number>`count(*)::int` })
    .from(documents)
    .where(
      and(
        eq(documents.orgId, orgId),
        eq(documents.runId, runId),
        eq(documents.documentTypeId, typeId),
      ),
    );
  return row?.n ?? 0;
}

/** Waiting signature requests that a person may be asked for, newest first. */
export async function pendingRequests(ex: Executor, orgId: string): Promise<RequestRow[]> {
  return ex
    .select()
    .from(signatureRequests)
    .where(and(eq(signatureRequests.orgId, orgId), eq(signatureRequests.status, 'pending')))
    .orderBy(desc(signatureRequests.requestedAt));
}

/** The versions that hold a file, as the uploaded file or as the PDF. */
export async function versionsHoldingFile(
  ex: Executor,
  orgId: string,
  fileId: string,
): Promise<VersionRow[]> {
  return ex
    .select()
    .from(documentVersions)
    .where(
      and(
        eq(documentVersions.orgId, orgId),
        sql`${documentVersions.fileId} = ${fileId} or ${documentVersions.pdfFileId} = ${fileId}`,
      ),
    );
}

export async function documentsById(
  ex: Executor,
  orgId: string,
  ids: string[],
): Promise<Map<string, DocumentRow>> {
  if (ids.length === 0) return new Map();
  const rows = await ex
    .select()
    .from(documents)
    .where(and(eq(documents.orgId, orgId), inArray(documents.id, [...new Set(ids)])));
  return new Map(rows.map((r) => [r.id, r]));
}

/** Where each of these versions belongs: its document's project run, step and kind. No words. */
export async function placesOfVersions(
  ex: Executor,
  ids: string[],
): Promise<Map<string, { runId: string; stepKey: string; documentTypeId: string }>> {
  if (ids.length === 0) return new Map();
  const rows = await ex
    .select({
      versionId: documentVersions.id,
      runId: documents.runId,
      stepKey: documents.stepKey,
      documentTypeId: documents.documentTypeId,
    })
    .from(documentVersions)
    .innerJoin(documents, eq(documents.id, documentVersions.documentId))
    .where(inArray(documentVersions.id, [...new Set(ids)]));
  return new Map(rows.map(({ versionId, ...place }) => [versionId, place]));
}

export async function versionsById(ex: Executor, ids: string[]): Promise<Map<string, VersionRow>> {
  if (ids.length === 0) return new Map();
  const rows = await ex
    .select()
    .from(documentVersions)
    .where(inArray(documentVersions.id, [...new Set(ids)]));
  return new Map(rows.map((r) => [r.id, r]));
}

/** Versions whose words, or whose document's title or number, match: candidates for search, before any permission check. Best first. */
export async function matchingVersions(ex: Executor, orgId: string, q: string, limit: number) {
  const words = sql`to_tsvector('english', ${documentVersions.searchText})`;
  const rank = sql<number>`ts_rank(${words}, ${wordsQuery(q)})`;
  return ex
    .select({
      documentId: documents.id,
      runId: documents.runId,
      stepKey: documents.stepKey,
      number: documents.number,
      title: documents.title,
      versionNo: documentVersions.versionNo,
      status: documentVersions.status,
      snippet: sql<string>`${snippetOf(documentVersions.searchText, q)}`,
    })
    .from(documentVersions)
    .innerJoin(documents, eq(documents.id, documentVersions.documentId))
    .where(
      and(
        eq(documents.orgId, orgId),
        or(
          sql`${words} @@ ${wordsQuery(q)}`,
          ilike(documents.title, containing(q)),
          ilike(documents.number, containing(q)),
        ),
      ),
    )
    .orderBy(desc(rank), desc(documentVersions.versionNo))
    .limit(limit);
}
