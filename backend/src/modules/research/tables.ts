import type { PaperNotes, ResearchProgress, ResearchReport } from '@coal/shared';
import { STUDY_KINDS } from '@coal/shared';
import { boolean, index, integer, jsonb, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { idColumn, orgIdColumn, timestamps, timestamptz } from '../../core/db/columns';
import type { Understood } from './stages';

/**
 * Left from before the Research switch: the source library people kept. Nothing reads or writes it.
 * It holds what the R&D Head and the Leads added, so it is dropped only once someone has looked at
 * that (docs/research.md#left-over-from-the-first-version).
 */
export const researchSources = pgTable(
  'research_sources',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    seedKey: text('seed_key'),
    name: text('name').notNull(),
    kind: text('kind', {
      enum: ['pubmed', 'europepmc', 'clinicaltrials', 'openfda', 'journal', 'website', 'link'],
    }).notNull(),
    settings: jsonb('settings').$type<Record<string, unknown>>().notNull(),
    note: text('note').notNull().default(''),
    enabled: boolean('enabled').notNull().default(true),
    /** Empty for the defaults COAL loads. */
    addedBy: uuid('added_by'),
    ...timestamps(),
  },
  (t) => [
    unique('research_sources_org_name').on(t.orgId, t.name),
    unique('research_sources_org_seed').on(t.orgId, t.seedKey),
  ],
);

/**
 * One research (docs/research.md): the question, how COAL understood it, and the report. Private to
 * the person who asked, until they save it to a project.
 */
export const researchRuns = pgTable(
  'research_runs',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    userId: uuid('user_id').notNull(),
    /** In the person's own words. */
    question: text('question').notNull(),
    /** The question as COAL read it, with every name it is searched by. Empty before the switch. */
    understood: jsonb('understood').$type<Understood>(),
    /** The chat it was asked in. */
    chatId: uuid('chat_id'),
    status: text('status', { enum: ['queued', 'running', 'done', 'failed', 'stopped'] })
      .notNull()
      .default('queued'),
    /** What it is doing now, for the person who waits. */
    progress: jsonb('progress').$type<ResearchProgress>(),
    /** Set by the person; the research stops within seconds. */
    stopAsked: boolean('stop_asked').notNull().default(false),
    report: jsonb('report').$type<ResearchReport>(),
    /** How many papers were found, and how many of them were judged. */
    counts: jsonb('counts').$type<{ found: number; judged: number }>(),
    /** Each search sent outside COAL, as it was sent. */
    searches: jsonb('searches')
      .$type<{ source: string; query: string; found: number; at: string }[]>()
      .notNull()
      .default([]),
    error: text('error'),
    /** The model request that wrote the report (ai_requests). */
    requestId: uuid('request_id'),
    startedAt: timestamptz('started_at'),
    finishedAt: timestamptz('finished_at'),
    // From before the Research switch: the approved words, the sources, and a brief in plain text.
    terms: jsonb('terms').$type<string[]>().notNull().default([]),
    sourceIds: jsonb('source_ids').$type<string[]>().notNull().default([]),
    since: integer('since'),
    projectId: uuid('project_id'),
    stepKey: text('step_key'),
    proposalId: uuid('proposal_id'),
    brief: text('brief'),
    ...timestamps(),
  },
  (t) => [
    index('research_runs_user').on(t.orgId, t.userId, t.createdAt),
    index('research_runs_status').on(t.status, t.createdAt),
    index('research_runs_chat').on(t.chatId),
  ],
);

/**
 * The papers on the question: those the report shows, with their place in it and the notes COAL
 * made, and those it only counts, with a line on what each says.
 */
export const researchPapers = pgTable(
  'research_papers',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    runId: uuid('run_id')
      .notNull()
      .references(() => researchRuns.id),
    /** Its place in the report, from 1. Empty for a paper that is counted and not shown. */
    rank: integer('rank'),
    /** The order of the papers that are not shown. */
    place: integer('place').notNull(),
    title: text('title').notNull(),
    lead: text('lead').notNull(),
    authors: text('authors').notNull().default(''),
    journal: text('journal').notNull().default(''),
    year: integer('year'),
    url: text('url').notNull(),
    study: text('study', { enum: STUDY_KINDS }),
    size: integer('size'),
    citedBy: integer('cited_by').notNull().default(0),
    /** Which of the possible answers it supports. */
    side: text('side'),
    says: text('says').notNull().default(''),
    /** It is one of the studies in the report's count. */
    counted: boolean('counted').notNull().default(false),
    readInFull: boolean('read_in_full').notNull().default(false),
    notes: jsonb('notes').$type<PaperNotes>(),
    abstract: text('abstract').notNull().default(''),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [unique('research_papers_run_place').on(t.runId, t.place)],
);

/** Left from before the Research switch: the results a run listed. Some are kept as project sources. */
export const researchResults = pgTable(
  'research_results',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    runId: uuid('run_id')
      .notNull()
      .references(() => researchRuns.id),
    ref: text('ref').notNull(),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => researchSources.id),
    kind: text('kind', {
      enum: [
        'article',
        'trial',
        'clearance',
        'classification',
        'adverse_event',
        'recall',
        'device',
        'web',
      ],
    }).notNull(),
    externalId: text('external_id').notNull(),
    title: text('title').notNull(),
    detail: text('detail').notNull().default(''),
    year: text('year'),
    url: text('url').notNull(),
    snippet: text('snippet').notNull().default(''),
    keptAt: timestamptz('kept_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('research_results_run_ref').on(t.runId, t.ref),
    unique('research_results_run_item').on(t.runId, t.sourceId, t.externalId),
  ],
);
