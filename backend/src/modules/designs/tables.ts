import {
  DESIGN_FILE_ROLES,
  PROPOSAL_KINDS,
  type BuiltFacts,
  type DesignBrief,
  type DesignFacts,
  type DesignSize,
  type DesignStep,
  type DrawingNotes,
  type SolidStep,
} from '@coal/shared';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { idColumn, orgIdColumn, timestamps, timestamptz } from '../../core/db/columns';
import { files } from '../files/tables';
import { users } from '../users/tables';

/**
 * A design of a project: a part being drawn, with its brief (docs/designs.md). With no project it
 * is a part the admin is only trying out (P170).
 */
export const designs = pgTable(
  'designs',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    projectId: uuid('project_id'),
    name: text('name').notNull(),
    brief: jsonb('brief').$type<DesignBrief>().notNull(),
    /** The sizes found of the product it starts from. */
    found: jsonb('found').$type<DesignSize[]>().notNull(),
    /** What the designer said for its 2D drawing. Nothing until they said something. */
    drawing: jsonb('drawing').$type<DrawingNotes>(),
    putAway: boolean('put_away').notNull().default(false),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    ...timestamps(),
  },
  (t) => [index('designs_project').on(t.orgId, t.projectId)],
);

/**
 * What the assistant or a person proposed the part to be: sizes and steps, and COAL's own build of
 * them. Its shape never changes: only a size's confirmation, what SolidWorks measured or refused, and
 * why its threads can't be cut, are added.
 */
export const designProposals = pgTable(
  'design_proposals',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    designId: uuid('design_id')
      .notNull()
      .references(() => designs.id),
    number: integer('number').notNull(),
    kind: text('kind', { enum: PROPOSAL_KINDS }).notNull(),
    title: text('title').notNull(),
    sizes: jsonb('sizes').$type<DesignSize[]>().notNull(),
    steps: jsonb('steps').$type<DesignStep[]>().notNull(),
    /** The steps with every number worked out, as they were when it was proposed. */
    solid: jsonb('solid').$type<SolidStep[]>().notNull(),
    dimensions: jsonb('dimensions').$type<{ dimension: string; to: number }[]>().notNull(),
    /** What was asked for and can't be made yet, in a few words each. */
    leftOut: jsonb('left_out').$type<string[]>().notNull().default([]),
    facts: jsonb('facts').$type<DesignFacts>(),
    viewFileId: uuid('view_file_id').references(() => files.id),
    stepFileId: uuid('step_file_id').references(() => files.id),
    /** The part as it was before its threads were cut, for its 2D drawing. None where no thread was. */
    plainStepFileId: uuid('plain_step_file_id').references(() => files.id),
    /** `threads`: those SolidWorks really cut, by their names, and `bridge`: which COAL there built it. `untried` and `notes`: what else it said. Left out from before. */
    built: jsonb('built').$type<{
      at: string;
      by: string;
      facts: BuiltFacts;
      threads?: string[];
      bridge?: number;
      untried?: string[];
      notes?: string[];
    }>(),
    /** What the add-in said when SolidWorks could not make it. Gone once it could. */
    refused: jsonb('refused').$type<{ at: string; by: string; what: string }>(),
    viaAi: boolean('via_ai').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    /** When it was asked for: building it takes a while. */
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [unique('design_proposals_number').on(t.designId, t.number)],
);

/** Each time the designer saved their files. Never changed and never removed. */
export const designVersions = pgTable(
  'design_versions',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    designId: uuid('design_id')
      .notNull()
      .references(() => designs.id),
    versionNo: integer('version_no').notNull(),
    note: text('note').notNull(),
    proposal: integer('proposal'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [unique('design_versions_no').on(t.designId, t.versionNo)],
);

export const designVersionFiles = pgTable(
  'design_version_files',
  {
    versionId: uuid('version_id')
      .notNull()
      .references(() => designVersions.id),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id),
    role: text('role', { enum: DESIGN_FILE_ROLES }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.versionId, t.fileId] }),
    index('design_version_files_file').on(t.fileId),
  ],
);
