import {
  DEFAULT_NUMBERING,
  FIELD_SOURCES,
  SIGNATURE_ROW_SETS,
  type CreateDocumentTypeBody,
  type SignatureMeaning,
  type TemplateSpec,
  type UpdateDocumentTypeBody,
  checkPlaceholders,
  fieldLabel,
  formatDocumentNumber,
  readable,
  signatureRowsFor,
  specPlaceholders,
  stepId,
  type DocumentContent,
  type DocumentTypeView,
  type StepDefinition,
  type FieldValue,
  type TemplateDetail,
  type TemplateSummary,
} from '@coal/shared';
import { and, asc, desc, eq, inArray, max, sql } from 'drizzle-orm';
import { change } from '../../core/db/change';
import type { Executor } from '../../core/db/client';
import type { AppDeps } from '../../core/deps';
import type { Actor, RequestContext } from '../../core/http/context';
import { AppError, notFound, validationFailed } from '../../core/http/errors';
import {
  assertUsableEvidence,
  findFiles,
  readFileBytes,
  scanStored,
  storeGeneratedFile,
} from '../files/service';
import { listRoles } from '../org/service';
import { listLatestVersions } from '../process/service';
import { findUsersByIds } from '../users/service';
import { DOCUMENT_TYPES, FIXED_TYPE_CODES, type DocumentTypeSeed } from './catalogue';
import { DocxError, fillDocx, openZip, readTags } from './docx';
import { SAMPLE_TEMPLATES, sampleDocx } from './samples';
import { documentTypes, templates } from './tables';

export type TypeRow = typeof documentTypes.$inferSelect;
export type TemplateRow = typeof templates.$inferSelect;

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/**
 * The specification of a template that is filled in COAL. A plain Word form has none, and no
 * document made from it asks for one, so this is reached only through a template with a specification.
 */
export function specOf(row: TemplateRow): TemplateSpec {
  if (!row.spec) {
    throw new AppError(
      500,
      'INTERNAL',
      'This template is a plain Word form: it has no specification.',
    );
  }
  return row.spec;
}

/**
 * The blank form people fill in: the Word file with any placeholders emptied, so a prepared form
 * (the sample templates, a file with `{tags}`) reads as a clean form. A file whose braces can't be
 * read is Jayon's form as it is, and is served as it is.
 */
export function blankForm(docx: Buffer): Buffer {
  try {
    return fillDocx(docx, {});
  } catch (error) {
    if (error instanceof DocxError) return docx;
    throw error;
  }
}

/** Word files are forms, not archives. */
export const MAX_TEMPLATE_BYTES = 10 * 1024 * 1024;

const seedRow = (orgId: string, t: DocumentTypeSeed) => ({
  orgId,
  code: t.code,
  name: t.name,
  departmentCode: t.department,
  kind: t.kind,
  sensitivity: t.sensitivity ?? ('normal' as const),
  stepKeys: t.steps,
  required: t.required ?? false,
  numberingPattern: t.numbering,
  signaturePlan: t.plan,
  seedKey: t.code,
});

/**
 * Loads the kinds of document COAL starts with. Safe to run on every deploy: a starting row is put
 * in only if it was never there, so what the Documents page holds (a change, or a row taken off the
 * list) is never overwritten or put back. COAL's own two kinds are kept as the catalogue has them.
 */
export async function loadDocumentTypes(ex: Executor, orgId: string): Promise<void> {
  const fixed = DOCUMENT_TYPES.filter((t) => t.fixed);
  const starting = DOCUMENT_TYPES.filter((t) => !t.fixed);
  await ex
    .insert(documentTypes)
    .values(fixed.map((t) => seedRow(orgId, t)))
    .onConflictDoUpdate({
      target: [documentTypes.orgId, documentTypes.code],
      set: {
        name: sql`excluded.name`,
        departmentCode: sql`excluded.department_code`,
        kind: sql`excluded.kind`,
        sensitivity: sql`excluded.sensitivity`,
        stepKeys: sql`excluded.step_keys`,
        numberingPattern: sql`excluded.numbering_pattern`,
        signaturePlan: sql`excluded.signature_plan`,
        seedKey: sql`excluded.seed_key`,
        updatedAt: sql`now()`,
      },
    });
  await ex
    .insert(documentTypes)
    .values(starting.map((t) => seedRow(orgId, t)))
    .onConflictDoNothing();
}

export async function findTypeByCode(
  ex: Executor,
  orgId: string,
  code: string,
  options: { forUpdate?: boolean } = {},
): Promise<TypeRow | null> {
  const query = ex
    .select()
    .from(documentTypes)
    .where(and(eq(documentTypes.orgId, orgId), eq(documentTypes.code, code)));
  const [row] = options.forUpdate ? await query.for('update') : await query;
  return row ?? null;
}

export async function findTypesById(
  ex: Executor,
  orgId: string,
  ids: string[],
): Promise<Map<string, TypeRow>> {
  if (ids.length === 0) return new Map();
  const rows = await ex
    .select()
    .from(documentTypes)
    .where(and(eq(documentTypes.orgId, orgId), inArray(documentTypes.id, [...new Set(ids)])));
  return new Map(rows.map((r) => [r.id, r]));
}

export async function findTemplate(
  ex: Executor,
  orgId: string,
  id: string,
): Promise<TemplateRow | null> {
  const [row] = await ex
    .select()
    .from(templates)
    .where(and(eq(templates.orgId, orgId), eq(templates.id, id)));
  return row ?? null;
}

export async function findTemplatesById(
  ex: Executor,
  orgId: string,
  ids: string[],
): Promise<Map<string, TemplateRow>> {
  if (ids.length === 0) return new Map();
  const rows = await ex
    .select()
    .from(templates)
    .where(and(eq(templates.orgId, orgId), inArray(templates.id, [...new Set(ids)])));
  return new Map(rows.map((r) => [r.id, r]));
}

/** The version people use to make new documents of a type. */
export async function activeTemplate(
  ex: Executor,
  orgId: string,
  typeId: string,
): Promise<TemplateRow | null> {
  const [row] = await ex
    .select()
    .from(templates)
    .where(
      and(
        eq(templates.orgId, orgId),
        eq(templates.documentTypeId, typeId),
        eq(templates.status, 'active'),
      ),
    );
  return row ?? null;
}

/** Who reviews a kind of document: nobody when it has no Reviewed row. */
const reviewersOf = (t: TypeRow) =>
  t.signaturePlan.rows.includes('reviewed') ? t.signaturePlan.reviewedBy : [];

/**
 * The steps of the route in use, and the steps taken off it. A row is filed under its steps' ids
 * (`step_keys`), which stay with a step whatever number it has (P166); this turns them into the
 * numbers people read, and the numbers people give back into ids.
 */
export interface StepIndex {
  /** The steps on the route in use, by id. */
  live: Map<string, StepDefinition>;
  /** The same steps, by the number people call them. */
  byNumber: Map<string, StepDefinition>;
  /** The steps taken off the route, by id. */
  takenOff: Map<string, StepDefinition>;
}

export async function loadStepIndex(ex: Executor, orgId: string): Promise<StepIndex> {
  const versions = await listLatestVersions(ex, orgId);
  const steps = versions.flatMap((v) => v.route.steps);
  const off = versions.flatMap((v) => v.route.retired_steps ?? []);
  return {
    live: new Map(steps.map((s) => [stepId(s), s])),
    byNumber: new Map(steps.map((s) => [s.key, s])),
    takenOff: new Map(off.map((s) => [stepId(s), s])),
  };
}

/** The numbers, on the route in use, of the steps a row is filed under. */
const numbersOf = (ids: string[], index: StepIndex): string[] =>
  ids.flatMap((id) => index.live.get(id)?.key ?? []);

const presentType = (
  t: TypeRow,
  template: TemplateRow | undefined,
  index: StepIndex,
): DocumentTypeView => ({
  id: t.id,
  code: t.code,
  name: t.name,
  kind: t.kind,
  sensitivity: t.sensitivity,
  stepKeys: numbersOf(t.stepKeys, index),
  takenOffSteps: t.stepKeys
    .filter((id) => !index.live.has(id))
    .map((id) => {
      const step = index.takenOff.get(id);
      return { id, key: step?.key ?? id, name: step?.name ?? '' };
    }),
  required: t.required,
  preparedBy: t.preparedBy,
  reviewedBy: reviewersOf(t),
  signatureRows: t.signaturePlan.rows,
  fixed: FIXED_TYPE_CODES.has(t.code),
  retired: !!t.retiredAt,
  activeTemplate: template
    ? { id: template.id, version: template.version, name: template.name, hasSpec: !!template.spec }
    : null,
});

/** Every row with how it is shown: a row is filed under step ids, and shown with step numbers. */
async function typesAsShown(
  ex: Executor,
  orgId: string,
): Promise<{ row: TypeRow; view: DocumentTypeView }[]> {
  const types = await ex
    .select()
    .from(documentTypes)
    .where(eq(documentTypes.orgId, orgId))
    .orderBy(asc(documentTypes.name));
  const active = await ex
    .select()
    .from(templates)
    .where(and(eq(templates.orgId, orgId), eq(templates.status, 'active')));
  const byType = new Map(active.map((t) => [t.documentTypeId, t]));
  const index = await loadStepIndex(ex, orgId);
  return types.map((row) => ({ row, view: presentType(row, byType.get(row.id), index) }));
}

/** Every kind of document, the ones taken off the list too (marked `retired`). */
export async function listDocumentTypes(ex: Executor, orgId: string): Promise<DocumentTypeView[]> {
  return (await typesAsShown(ex, orgId)).map((t) => t.view);
}

/**
 * Each step's documents: the rows of the Documents page in use for it. It is the only place that
 * says what a step produces; the route no longer does (P134).
 *
 * Keyed by the step's **id**, never its number: look a step up with `stepId(step)`, taking the
 * step from the route at hand (a project's own route in a project). So a project still doing a
 * step that was taken off keeps that step's documents, and a new step that was given its number
 * starts with none (P166).
 */
export async function documentsByStep(
  ex: Executor,
  orgId: string,
): Promise<Map<string, DocumentTypeView[]>> {
  const out = new Map<string, DocumentTypeView[]>();
  for (const { row, view } of await typesAsShown(ex, orgId)) {
    if (view.retired || view.fixed) continue;
    for (const id of row.stepKeys) out.set(id, [...(out.get(id) ?? []), view]);
  }
  return out;
}

/** The names of each step's documents, by step id, for the words COAL writes (work messages, the assistant's instructions). */
export async function documentNamesByStep(
  ex: Executor,
  orgId: string,
): Promise<Map<string, string[]>> {
  const byStep = await documentsByStep(ex, orgId);
  return new Map([...byStep].map(([key, list]) => [key, list.map((t) => t.name)]));
}

/** Who a template COAL loaded itself is shown as added by. */
const COAL_PERSON = {
  id: '00000000-0000-7000-8000-000000000000',
  name: 'COAL (loaded by command)',
};

const MANAGERS = ['vp', 'rd_head'];
export const canManageTemplates = (actor: Actor) => MANAGERS.includes(actor.roleKey);

export async function listTemplates(
  ex: Executor,
  orgId: string,
  actor: Actor,
  query: { documentType?: string | undefined; status?: TemplateRow['status'] | undefined },
): Promise<TemplateSummary[]> {
  const conditions = [eq(templates.orgId, orgId)];
  // Drafts and retired versions are for the people who manage the library.
  if (!canManageTemplates(actor)) conditions.push(eq(templates.status, 'active'));
  else if (query.status) conditions.push(eq(templates.status, query.status));
  if (query.documentType) {
    const type = await findTypeByCode(ex, orgId, query.documentType);
    if (!type) return [];
    conditions.push(eq(templates.documentTypeId, type.id));
  }
  const rows = await ex
    .select()
    .from(templates)
    .where(and(...conditions))
    .orderBy(asc(templates.name), desc(templates.version));
  return presentTemplates(ex, orgId, rows);
}

export async function presentTemplates(
  ex: Executor,
  orgId: string,
  rows: TemplateRow[],
): Promise<TemplateSummary[]> {
  const types = await findTypesById(
    ex,
    orgId,
    rows.map((r) => r.documentTypeId),
  );
  const people = await findUsersByIds(
    ex,
    orgId,
    rows.flatMap((r) => [r.addedBy, r.activatedBy].filter((id): id is string => !!id)),
  );
  const nameOf = new Map(people.map((u) => [u.id, u.name]));
  const person = (id: string | null) => (id ? { id, name: nameOf.get(id) ?? 'Unknown' } : null);
  const index = await loadStepIndex(ex, orgId);
  return rows.map((row) => {
    const type = types.get(row.documentTypeId) as TypeRow;
    return {
      id: row.id,
      documentType: { code: type.code, name: type.name },
      name: row.name,
      version: row.version,
      status: row.status,
      steps: numbersOf(type.stepKeys, index),
      // A template COAL loaded itself has no person behind it.
      addedBy: person(row.addedBy) ?? COAL_PERSON,
      addedAt: row.createdAt.toISOString(),
      activatedBy: person(row.activatedBy),
      activatedAt: row.activatedAt?.toISOString() ?? null,
      hasSample: !!row.samplePdfFileId,
      notes: row.notes,
    };
  });
}

export async function presentTemplate(
  ex: Executor,
  orgId: string,
  actor: Actor,
  row: TemplateRow,
): Promise<TemplateDetail> {
  const [summary] = await presentTemplates(ex, orgId, [row]);
  return {
    ...(summary as TemplateSummary),
    spec: row.spec,
    can: { activate: canManageTemplates(actor) && row.status !== 'active' },
  };
}

/** Made-up values for every placeholder, to prove the template fills and renders. */
export function sampleContent(spec: TemplateSpec): DocumentContent {
  const fields: Record<string, FieldValue> = {};
  const sections: Record<string, string> = {};
  for (const section of spec.sections) {
    if (section.kind === 'written') {
      sections[section.id] =
        `Sample paragraph one for ${readable(section.id)}.\nSample paragraph two, to check line breaks.`;
      continue;
    }
    for (const [name, field] of Object.entries(section.fields)) {
      fields[name] =
        FIELD_SOURCES[field.from] === 'table'
          ? [
              { name: 'Asha Example', role: 'R&D Lead' },
              { name: 'Om Example', role: 'R&D Ops' },
            ]
          : `Sample ${fieldLabel(name, field).toLowerCase()}`;
    }
  }
  return { fields, sections };
}

/** The data docxtemplater fills the Word file from: fields and written sections by name. */
export const renderData = (content: DocumentContent): Record<string, unknown> => ({
  ...content.fields,
  ...content.sections,
});

const checkFailed = (problems: string[]) =>
  new AppError(400, 'VALIDATION_FAILED', 'The template did not pass its checks.', {
    errors: problems.map((message) => ({ path: 'docxFileId', message })),
  });

/**
 * Every check a template must pass: the specification against the document type and the roles, the
 * placeholders against the specification (both ways), and a fill with made-up data. Returns the
 * filled sample Word file; a failure lists every problem. The steps a document belongs to and who
 * signs it are the Documents page's to say, not the specification's (docs/documents-page.md).
 */
export async function checkTemplateFile(
  deps: AppDeps,
  orgId: string,
  input: { code: string; spec: TemplateSpec; docx: Buffer },
): Promise<Buffer> {
  const { code, spec } = input;
  const problems: string[] = [];
  if (spec.document_type !== code) {
    problems.push(`The specification is for ${spec.document_type}, not ${code}.`);
  }
  const roleKeys = new Set((await listRoles(deps.db, orgId)).map((r) => r.key));
  for (const role of [...spec.reviewed_by, ...spec.approved_by]) {
    if (!roleKeys.has(role)) problems.push(`"${role}" is not a role in COAL.`);
  }

  let sampleDocxBytes: Buffer | null = null;
  let tags: ReturnType<typeof readTags> | null = null;
  try {
    tags = readTags(input.docx);
  } catch (error) {
    if (!(error instanceof DocxError)) throw error;
    problems.push(...error.problems);
  }
  if (tags) {
    problems.push(...checkPlaceholders(spec, tags).problems);
    if (problems.length === 0) {
      try {
        sampleDocxBytes = fillDocx(input.docx, renderData(sampleContent(spec)));
      } catch (error) {
        if (!(error instanceof DocxError)) throw error;
        problems.push(...error.problems);
      }
    }
  }
  if (problems.length > 0 || !sampleDocxBytes) throw checkFailed(problems);
  return sampleDocxBytes;
}

export interface AddTemplateInput {
  documentType: string;
  /** The uploaded file's name, which names a plain form. */
  docxFileName?: string | undefined;
  /** The Word file's bytes, already read from storage, or made by COAL. */
  docx: Buffer;
  /** The stored Word file. */
  docxFileId: string;
  spec?: TemplateSpec | undefined;
  notes: string;
}

/**
 * Saves a Word file as a draft version of a document type's template
 * (docs/documents-and-signing.md#adding-a-template). Nothing is saved unless every check passes.
 *
 * Filling templates in COAL is parked (`TEMPLATE_FILLING`): a template is then Jayon's Word form
 * as it is, with no specification, so the only checks are on the file. A specification from COAL
 * itself (the sample templates, the import command) is kept, and used once filling is switched on.
 */
export async function addTemplate(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor | null,
  input: AddTemplateInput,
): Promise<TemplateRow> {
  const { orgId } = ctx;
  const type = await findTypeByCode(deps.db, orgId, input.documentType);
  if (!type) throw validationFailed('There is no such document type.', 'documentType');
  if (type.kind !== 'template') {
    throw validationFailed(`${type.name} documents are not made from a template.`, 'documentType');
  }
  if (input.docx.length > MAX_TEMPLATE_BYTES) {
    throw checkFailed(['The Word file is larger than 10 MB.']);
  }
  const filling = deps.config.templateFilling;
  if (actor && input.spec && !filling) {
    throw validationFailed(
      'Filling templates in COAL is switched off for now. Upload the Word form as it is, without a specification.',
      'spec',
    );
  }

  if (deps.scanner) {
    const verdict = await deps.scanner.scan(input.docx).catch(() => null);
    if (!verdict) {
      throw new AppError(
        502,
        'PDF_UNAVAILABLE',
        'COAL could not scan the file for viruses just now. Try again in a moment.',
      );
    }
    if (!verdict.clean) throw checkFailed(['The virus scan found a problem with this file.']);
  }

  // The specification: the one given, or the previous version's. A plain form has none.
  let spec: TemplateSpec | null = null;
  let previewBytes: Buffer;
  let form: Buffer;
  if (filling || input.spec) {
    const [previous] = await deps.db
      .select()
      .from(templates)
      .where(and(eq(templates.orgId, orgId), eq(templates.documentTypeId, type.id)))
      .orderBy(desc(templates.version))
      .limit(1);
    spec = input.spec ?? previous?.spec ?? null;
    if (!spec) {
      throw validationFailed(
        `This is the first template for ${type.name}, so it needs a specification. COAL's team prepares it from the sample documents.`,
        'spec',
      );
    }
    previewBytes = await checkTemplateFile(deps, orgId, {
      code: type.code,
      spec,
      docx: input.docx,
    });
    form = blankForm(input.docx);
  } else {
    // Only the file is checked: it must open as a Word file. What is in it is Jayon's own.
    try {
      openZip(input.docx);
    } catch (error) {
      if (error instanceof DocxError) throw checkFailed(error.problems);
      throw error;
    }
    form = blankForm(input.docx);
    previewBytes = form;
  }

  const samplePdf = await deps.pdf.fromDocx(previewBytes, `${type.code}-sample.docx`);

  return change(deps.db, ctx, async (tx, log) => {
    // One at a time per type, so versions are numbered without gaps or repeats.
    await findTypeByCode(tx, orgId, type.code, { forUpdate: true });
    const [latest] = await tx
      .select({ version: max(templates.version) })
      .from(templates)
      .where(and(eq(templates.orgId, orgId), eq(templates.documentTypeId, type.id)));
    const version = (latest?.version ?? 0) + 1;
    const sample = await storeGeneratedFile(deps, tx, orgId, {
      name: `${type.code}-v${version}-sample.pdf`,
      bytes: samplePdf,
      contentType: 'application/pdf',
      userId: actor?.userId ?? null,
    });
    // A file with nothing to empty is its own blank form.
    const formFile = form.equals(input.docx)
      ? null
      : await storeGeneratedFile(deps, tx, orgId, {
          name: `${type.code}-v${version}-form.docx`,
          bytes: form,
          contentType: DOCX,
          userId: actor?.userId ?? null,
          derivedFrom: input.docxFileId,
        });
    const [row] = await tx
      .insert(templates)
      .values({
        orgId,
        documentTypeId: type.id,
        version,
        status: 'draft',
        name: spec?.template ?? templateNameOf(type, input.docxFileName),
        spec,
        placeholders: spec ? specPlaceholders(spec).map((p) => p.name) : [],
        docxFileId: input.docxFileId,
        formFileId: formFile?.id ?? input.docxFileId,
        samplePdfFileId: sample.id,
        notes: input.notes,
        addedBy: actor?.userId ?? null,
      })
      .returning();
    const added = row as TemplateRow;
    log.audit({
      action: 'template.added',
      recordType: 'template',
      recordId: added.id,
      after: {
        documentType: type.code,
        version,
        name: added.name,
        status: 'draft',
        plainForm: !spec,
      },
    });
    log.event({
      type: 'template.added',
      payload: { templateId: added.id, documentType: type.code, version },
    });
    return added;
  });
}

/** A plain form has no specification to name it, so it is named for its file, or its kind of document. */
const templateNameOf = (type: TypeRow, fileName: string | undefined) => {
  const base = fileName?.replace(/\.docx$/i, '').trim();
  if (!base) return type.name;
  return base.toLowerCase().includes(type.name.toLowerCase()) ? base : `${type.name} (${base})`;
};

/** The API's way in: the Word file was uploaded first, and is read back from storage. */
export async function addTemplateFromUpload(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  input: {
    documentType: string;
    docxFileId: string;
    spec?: TemplateSpec | undefined;
    notes: string;
  },
): Promise<TemplateRow> {
  const file = await assertUsableEvidence(
    deps.db,
    ctx.orgId,
    actor,
    input.docxFileId,
    'docxFileId',
  );
  if (!file.name.toLowerCase().endsWith('.docx')) {
    throw validationFailed('Templates are Word (.docx) files.', 'docxFileId');
  }
  if (file.size > MAX_TEMPLATE_BYTES) throw checkFailed(['The Word file is larger than 10 MB.']);
  // The file was scanned when it was uploaded, where a scanner exists; make sure of it now.
  const scanned = await scanStored(deps, ctx, file);
  if (scanned.scanStatus === 'infected')
    throw checkFailed(['The virus scan found a problem with this file.']);
  const docx = await readFileBytes(deps, file);
  return addTemplate(deps, ctx, actor, {
    ...input,
    docxFileName: file.name,
    docx,
    notes: input.notes,
  });
}

/** Makes a draft or retired version active, retiring the one that was. */
export async function activateTemplate(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  id: string,
): Promise<TemplateRow> {
  return change(deps.db, ctx, async (tx, log) => {
    const found = await findTemplate(tx, ctx.orgId, id);
    if (!found) throw notFound('template');
    // Lock the type, so two activations of one type can't cross.
    const [type] = await tx
      .select()
      .from(documentTypes)
      .where(eq(documentTypes.id, found.documentTypeId))
      .for('update');
    const current = (await findTemplate(tx, ctx.orgId, id)) as TemplateRow;
    if (current.status === 'active') {
      throw new AppError(409, 'VERSION_CONFLICT', 'This version is already the active one.');
    }
    const now = new Date();
    const [retired] = await tx
      .update(templates)
      .set({ status: 'retired', retiredAt: now })
      .where(
        and(
          eq(templates.orgId, ctx.orgId),
          eq(templates.documentTypeId, current.documentTypeId),
          eq(templates.status, 'active'),
        ),
      )
      .returning();
    const [row] = await tx
      .update(templates)
      .set({ status: 'active', activatedBy: actor.userId, activatedAt: now, retiredAt: null })
      .where(eq(templates.id, id))
      .returning();
    const activated = row as TemplateRow;
    if (retired) {
      log.audit({
        action: 'template.retired',
        recordType: 'template',
        recordId: retired.id,
        before: { status: 'active' },
        after: { status: 'retired', version: retired.version },
      });
    }
    log.audit({
      action: 'template.activated',
      recordType: 'template',
      recordId: id,
      before: { status: current.status },
      after: { status: 'active', version: activated.version, documentType: type?.code },
    });
    log.event({
      type: 'template.activated',
      payload: {
        templateId: id,
        documentType: type?.code,
        version: activated.version,
        retiredVersion: retired?.version ?? null,
      },
    });
    return activated;
  });
}

/**
 * Whether a person may open a template's file: the VP and the Head always; the PDF and the blank
 * form of the approved version for everyone, because anyone making a document needs them.
 */
export async function templateFileAccess(
  ex: Executor,
  orgId: string,
  actor: Actor,
  fileId: string,
): Promise<boolean> {
  const rows = await ex
    .select()
    .from(templates)
    .where(
      and(
        eq(templates.orgId, orgId),
        sql`${templates.docxFileId} = ${fileId} or ${templates.samplePdfFileId} = ${fileId} or ${templates.formFileId} = ${fileId}`,
      ),
    );
  return rows.some(
    (t) =>
      canManageTemplates(actor) ||
      (t.status === 'active' && (t.samplePdfFileId === fileId || t.formFileId === fileId)),
  );
}

/**
 * The blank form of a template. Versions added since plain forms began have it; an older row gets
 * it the first time it is asked for, and keeps it.
 */
export async function ensureFormFile(deps: AppDeps, orgId: string, row: TemplateRow) {
  if (row.formFileId) return (await findFiles(deps.db, orgId, [row.formFileId]))[0] ?? null;
  const [original] = await findFiles(deps.db, orgId, [row.docxFileId]);
  if (!original) return null;
  const form = blankForm(await readFileBytes(deps, original));
  return deps.db.transaction(async (tx) => {
    const [current] = await tx
      .select({ id: templates.formFileId })
      .from(templates)
      .where(eq(templates.id, row.id))
      .for('update');
    if (current?.id) return (await findFiles(tx, orgId, [current.id]))[0] ?? null;
    const file = await storeGeneratedFile(deps, tx, orgId, {
      name: `${original.name.replace(/\.docx$/i, '')}-form.docx`,
      bytes: form,
      contentType: DOCX,
      userId: null,
      derivedFrom: row.docxFileId,
    });
    await tx.update(templates).set({ formFileId: file.id }).where(eq(templates.id, row.id));
    return file;
  });
}

/**
 * The hashes of every blank form of each document type, for telling a form nobody has filled in
 * from one that is: the Word file as it was uploaded, and its blank form.
 */
export async function blankFormHashes(
  ex: Executor,
  orgId: string,
  typeCodes: string[],
): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  if (typeCodes.length === 0) return out;
  const rows = await ex
    .select({
      code: documentTypes.code,
      docxFileId: templates.docxFileId,
      formFileId: templates.formFileId,
    })
    .from(templates)
    .innerJoin(documentTypes, eq(templates.documentTypeId, documentTypes.id))
    .where(and(eq(templates.orgId, orgId), inArray(documentTypes.code, typeCodes)));
  const found = await findFiles(
    ex,
    orgId,
    rows.flatMap((r) => [r.docxFileId, r.formFileId].filter((id): id is string => !!id)),
  );
  const shaOf = new Map(found.map((f) => [f.id, f.sha256]));
  for (const row of rows) {
    const set = out.get(row.code) ?? new Set<string>();
    for (const id of [row.docxFileId, row.formFileId]) {
      const sha = id ? shaOf.get(id) : null;
      if (sha) set.add(sha);
    }
    out.set(row.code, set);
  }
  return out;
}

export async function templateFiles(deps: AppDeps, orgId: string, row: TemplateRow) {
  const ids = [row.docxFileId, row.samplePdfFileId].filter((id): id is string => !!id);
  const rows = await findFiles(deps.db, orgId, ids);
  return {
    docx: rows.find((f) => f.id === row.docxFileId) ?? null,
    sample: rows.find((f) => f.id === row.samplePdfFileId) ?? null,
    form: await ensureFormFile(deps, orgId, row),
  };
}

/**
 * Loads COAL's made-up sample templates for any type that has no template yet, and activates
 * them. Real templates from Jayon replace them as new versions. Returns what it added.
 */
export async function loadSampleTemplates(deps: AppDeps, ctx: RequestContext): Promise<string[]> {
  const added: string[] = [];
  for (const sample of SAMPLE_TEMPLATES) {
    const type = await findTypeByCode(deps.db, ctx.orgId, sample.spec.document_type);
    // A kind of document that was taken off the list, or no longer uses a form, gets no sample.
    if (!type || type.retiredAt || type.kind !== 'template') continue;
    const [existing] = await deps.db
      .select({ id: templates.id })
      .from(templates)
      .where(and(eq(templates.orgId, ctx.orgId), eq(templates.documentTypeId, type.id)))
      .limit(1);
    if (existing) continue;
    const docx = sampleDocx(sample);
    const file = await storeGeneratedFile(deps, deps.db, ctx.orgId, {
      name: `${type.code}-sample.docx`,
      bytes: docx,
      contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      userId: null,
    });
    const template = await addTemplate(deps, ctx, null, {
      documentType: type.code,
      docx,
      docxFileId: file.id,
      spec: sample.spec,
      notes: 'Made-up sample, until Jayon’s own form arrives.',
    });
    await activateSample(deps, ctx, template.id);
    added.push(type.code);
  }
  return added;
}

/** Activation by COAL itself, for the sample templates: there is no person to record. */
async function activateSample(deps: AppDeps, ctx: RequestContext, id: string): Promise<void> {
  await change(deps.db, ctx, async (tx, log) => {
    const [row] = await tx
      .update(templates)
      .set({ status: 'active', activatedAt: new Date() })
      .where(eq(templates.id, id))
      .returning();
    log.audit({
      action: 'template.activated',
      recordType: 'template',
      recordId: id,
      before: { status: 'draft' },
      after: { status: 'active', version: row?.version, sample: true },
    });
  });
}

type Problem = { path: string; message: string };

const invalid = (problems: Problem[]) =>
  new AppError(400, 'VALIDATION_FAILED', 'Some of the values sent are not valid.', {
    errors: problems,
  });

/** What a number of this kind of document looks like, to tell two kinds that would share numbers. */
const sampleNumber = (code: string, numbering: string) =>
  formatDocumentNumber(numbering, { projectCode: 'P', type: code, nn: 1 });

interface TypeInput {
  code: string;
  name: string;
  /** The ids of the steps it is filed under: on the route in use, or taken off it and kept. */
  steps: string[];
  numbering: string;
  preparedBy: string[];
  reviewedBy: string[];
}

/**
 * The ids of the steps people named by number: steps on the route in use. A number the route
 * doesn't have is a problem.
 */
function idsOfNumbers(numbers: string[], index: StepIndex): { ids: string[]; problems: Problem[] } {
  const ids: string[] = [];
  const problems: Problem[] = [];
  for (const number of numbers) {
    const step = index.byNumber.get(number);
    if (step) ids.push(stepId(step));
    else problems.push({ path: 'steps', message: `There is no step ${number} in the route.` });
  }
  return { ids, problems };
}

/**
 * What is wrong with a kind of document, as the Documents page would save it: it belongs to a
 * step, its roles must exist, a named preparer must be one of the roles that do one of its steps
 * (who does a step is the route's to say), and its name, code and numbers must be its own.
 */
async function typeProblems(
  ex: Executor,
  orgId: string,
  input: TypeInput,
  self: TypeRow | null,
  index: StepIndex,
): Promise<Problem[]> {
  const problems: Problem[] = [];
  if (input.steps.length === 0) {
    problems.push({ path: 'steps', message: 'A document belongs to at least one step.' });
  }
  const routeSteps = input.steps.flatMap(
    (id) => index.live.get(id) ?? index.takenOff.get(id) ?? [],
  );
  const roles = new Map((await listRoles(ex, orgId)).map((r) => [r.key, r.name]));
  for (const role of input.reviewedBy) {
    if (!roles.has(role)) {
      problems.push({ path: 'reviewedBy', message: `"${role}" is not a role in COAL.` });
    }
  }
  const doers = new Set(routeSteps.flatMap((s) => s.doers));
  for (const role of input.preparedBy) {
    if (!doers.has(role)) {
      problems.push({
        path: 'preparedBy',
        message: `${roles.get(role) ?? role} doesn't do step ${routeSteps.map((s) => s.key).join(' or ')}, so can't prepare this document. Who does a step is set in the route.`,
      });
    }
  }

  const others = (
    await ex.select().from(documentTypes).where(eq(documentTypes.orgId, orgId))
  ).filter((t) => t.id !== self?.id);
  const sameName = others.find((t) => t.name.toLowerCase() === input.name.toLowerCase());
  if (sameName) {
    problems.push({
      path: 'name',
      message: sameName.retiredAt
        ? `${sameName.name} was taken off the list. Put it back instead of adding it again.`
        : `There is already a document called ${sameName.name}.`,
    });
  }
  if (!self) {
    if (others.some((t) => t.code === input.code)) {
      problems.push({
        path: 'code',
        message: `There is already a document type ${input.code}.`,
      });
    }
    const number = sampleNumber(input.code, input.numbering);
    const clash = others.find((t) => sampleNumber(t.code, t.numberingPattern) === number);
    if (clash && clash.code !== input.code) {
      problems.push({
        path: 'code',
        message: `Documents with the code ${input.code} would get the same numbers as ${clash.name}. Choose another code.`,
      });
    }
  }
  return problems;
}

/** Adds a row to the Documents page (docs/documents-page.md). */
export async function createDocumentType(
  deps: AppDeps,
  ctx: RequestContext,
  input: CreateDocumentTypeBody,
): Promise<DocumentTypeView> {
  const { orgId } = ctx;
  const problems: Problem[] = [];
  const numbering = input.numbering ?? DEFAULT_NUMBERING;
  if (!numbering.includes('{project_code}') || !numbering.includes('{nn}')) {
    problems.push({
      path: 'numbering',
      message: 'The numbering needs {project_code} and {nn}, such as {project_code}-{type}-{nn}.',
    });
  }
  const signatureRows = input.signatureRows ?? signatureRowsFor(input.reviewedBy);
  const rows = signatureRows.join(',');
  if (!SIGNATURE_ROW_SETS.some((set) => set.join(',') === rows)) {
    problems.push({
      path: 'signatureRows',
      message: 'Use [prepared], [prepared, approved] or [prepared, reviewed, approved].',
    });
  }
  if (signatureRows.includes('reviewed') && input.reviewedBy.length === 0) {
    problems.push({ path: 'reviewedBy', message: 'Name the roles that review.' });
  }
  const index = await loadStepIndex(deps.db, orgId);
  const steps = idsOfNumbers(input.steps, index);
  problems.push(...steps.problems);
  problems.push(
    ...(await typeProblems(
      deps.db,
      orgId,
      { ...input, steps: steps.ids, numbering, preparedBy: input.preparedBy },
      null,
      index,
    )),
  );
  if (problems.length > 0) throw invalid(problems);

  const row = await change(deps.db, ctx, async (tx, log) => {
    const [inserted] = await tx
      .insert(documentTypes)
      .values({
        orgId,
        code: input.code,
        name: input.name,
        departmentCode: 'RND',
        kind: input.usesForm ? 'template' : 'upload',
        stepKeys: steps.ids,
        required: input.required ?? input.usesForm,
        preparedBy: input.preparedBy,
        numberingPattern: numbering,
        signaturePlan: {
          rows: signatureRows,
          reviewedBy: input.reviewedBy,
          // The step's signer signs it off (P137).
          approvedBy: [],
        },
      })
      .returning();
    const added = inserted as TypeRow;
    log.audit({
      action: 'document_type.added',
      recordType: 'document_type',
      recordId: added.id,
      after: { ...typeFacts(added), numbering },
    });
    log.event({ type: 'document_type.added', payload: { documentType: added.code } });
    return added;
  });
  return presentType(row, undefined, index);
}

/** What the audit trail keeps of a row of the Documents page, before and after a change. */
const typeFacts = (t: TypeRow) => ({
  code: t.code,
  name: t.name,
  steps: t.stepKeys,
  usesForm: t.kind === 'template',
  required: t.required,
  preparedBy: t.preparedBy,
  reviewedBy: reviewersOf(t),
  retired: !!t.retiredAt,
});

/**
 * Changes a row of the Documents page, or takes it off the list (docs/documents-page.md#changing-a-row).
 * The change holds for every project from now on: a step not yet submitted asks for what the page
 * says, and a draft is signed by who the page names when it is submitted. A version already with
 * its signers keeps them, because its requests were made when it was submitted.
 */
export async function updateDocumentType(
  deps: AppDeps,
  ctx: RequestContext,
  id: string,
  body: UpdateDocumentTypeBody,
): Promise<DocumentTypeView> {
  const { orgId } = ctx;
  const row = await change(deps.db, ctx, async (tx, log) => {
    const [before] = await tx
      .select()
      .from(documentTypes)
      .where(and(eq(documentTypes.orgId, orgId), eq(documentTypes.id, id)))
      .for('update');
    if (!before) throw notFound('document type');
    if (FIXED_TYPE_CODES.has(before.code) || before.kind === 'record') {
      throw validationFailed(`${before.name} is part of COAL, so it isn't changed here.`);
    }
    const reviewedBy = body.reviewedBy ?? reviewersOf(before);
    // A document signed by its author alone stays so until someone is named to review it.
    const rows: SignatureMeaning[] =
      reviewedBy.length > 0 || before.signaturePlan.rows.length > 1
        ? signatureRowsFor(reviewedBy)
        : ['prepared'];
    const index = await loadStepIndex(tx, orgId);
    // The row's steps: those on the route in use, which people name by number, and those taken
    // off it, which a row may keep or drop and never gain.
    const hadOff = before.stepKeys.filter((id) => !index.live.has(id));
    const onRoute =
      body.steps === undefined
        ? { ids: before.stepKeys.filter((id) => index.live.has(id)), problems: [] }
        : idsOfNumbers(body.steps, index);
    const keptOff = body.takenOffSteps ?? hadOff;
    const stepProblems: Problem[] = [...onRoute.problems];
    if (keptOff.some((id) => !hadOff.includes(id))) {
      stepProblems.push({
        path: 'takenOffSteps',
        message:
          'A step taken off the route can be kept on a document that had it, not added to one.',
      });
    }
    const next = {
      name: body.name ?? before.name,
      stepKeys: [...onRoute.ids, ...keptOff],
      kind:
        body.usesForm === undefined
          ? before.kind
          : body.usesForm
            ? ('template' as const)
            : ('upload' as const),
      required: body.required ?? before.required,
      preparedBy: body.preparedBy ?? before.preparedBy,
      signaturePlan: { rows, reviewedBy, approvedBy: [] },
      retiredAt:
        body.retired === undefined
          ? before.retiredAt
          : body.retired
            ? (before.retiredAt ?? new Date())
            : null,
    };
    // A row being taken off the list is not checked: whatever is wrong with it no longer matters.
    if (!next.retiredAt) {
      const problems = [
        ...stepProblems,
        ...(await typeProblems(
          tx,
          orgId,
          {
            code: before.code,
            name: next.name,
            steps: next.stepKeys,
            numbering: before.numberingPattern,
            preparedBy: next.preparedBy,
            reviewedBy,
          },
          before,
          index,
        )),
      ];
      if (problems.length > 0) throw invalid(problems);
    } else {
      // Its steps stay as they were while it is off the list.
      next.stepKeys = before.stepKeys;
    }
    const [updated] = await tx
      .update(documentTypes)
      .set(next)
      .where(eq(documentTypes.id, id))
      .returning();
    const after = updated as TypeRow;
    log.audit({
      action: 'document_type.changed',
      recordType: 'document_type',
      recordId: id,
      before: typeFacts(before),
      after: typeFacts(after),
    });
    log.event({ type: 'document_type.changed', payload: { documentType: after.code } });
    return after;
  });
  return presentType(
    row,
    (await activeTemplate(deps.db, orgId, row.id)) ?? undefined,
    await loadStepIndex(deps.db, orgId),
  );
}
