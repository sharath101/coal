import { DEFAULT_NUMBERING, type SignaturePlan } from '@coal/shared';

/**
 * The kinds of document COAL starts with (docs/documents-page.md#the-starting-list). They are put
 * into `document_types` once. From then on the Documents page is the only source: a row that was
 * changed or taken off the list there is never overwritten or put back by a deploy. Only COAL's
 * own two (`fixed`) are kept as they are written here.
 */
export interface DocumentTypeSeed {
  code: string;
  name: string;
  department: string | null;
  kind: 'template' | 'upload' | 'record';
  sensitivity?: 'normal' | 'budget';
  /** The steps it may be made on. Empty: any step. */
  steps: string[];
  /** Its step can't be submitted until it is made. */
  required?: boolean;
  numbering: string;
  plan: SignaturePlan;
  /** Part of COAL itself: not changed on the Documents page, and reloaded on every deploy. */
  fixed?: boolean;
}

const prepared: SignaturePlan = { rows: ['prepared', 'approved'], reviewedBy: [], approvedBy: [] };
// ⚠ Who reviews each document is still open (S1): these are where the Documents page starts.
const reviewedBy = (...roles: string[]): SignaturePlan => ({
  rows: ['prepared', 'reviewed', 'approved'],
  reviewedBy: roles,
  approvedBy: [],
});

/**
 * What each of the other steps produces, as COAL understood it from Jayon's workflow page when the
 * Documents page was made (December 2026): written out once, so Jayon's people can see what COAL
 * knows and correct it there ⚠ (S20). Each starts as any file, not required, prepared by whoever
 * does the step and signed off by the step's signer. Some may not be documents at all (a purchase,
 * a set of parts): Jayon takes those off the list. Nothing is added here later.
 */
const starting = (code: string, name: string, ...steps: string[]): DocumentTypeSeed => ({
  code,
  name,
  department: 'RND',
  kind: 'upload',
  steps,
  numbering: DEFAULT_NUMBERING,
  plan: prepared,
});

const STARTING_LIST: DocumentTypeSeed[] = [
  starting('APR', 'Approved proposal', '4'),
  starting('RMR', 'Raw material requirement', '6'),
  starting('RMP', 'Raw material purchase', '6'),
  starting('RMT', 'Raw material test', '6'),
  starting('MDL', '3D model', '7', '8'),
  starting('FEA', 'FEA report', '7', '8'),
  starting('DRW', 'Drawings with critical dimensions marked for QC', '7', '8'),
  starting('OUT', 'List of items made outside or bought', '9'),
  starting('ORD', 'Outsourcing orders', '9'),
  starting('MIS', 'Material Issue Slip', '10', '11'),
  starting('RUN', 'Run card', '10', '11'),
  starting('QCR', 'QC inspection report per prototype', '10', '11'),
  starting('PRAF', 'Prototype Approval Form', '10', '11', '18'),
  starting('MIN', 'Review meeting minutes', '12'),
  starting('HDD', 'The Head’s decisions', '12'),
  starting('TPL', 'Testing parameters and test labs report (BP)', '13'),
  starting('TRF', 'Test request form (TRF)', '13'),
  starting('CTP', 'Checked test plan', '13'),
  starting('TRP', 'Test report', '13'),
  starting('TVD', 'Testing and validation document for CE and FDA', '13'),
  starting('MFS', 'Market Research Survey with questions about the prototype', '14'),
  starting('SRA', 'The surgeons’ answers', '14'),
  // ⚠ One or the other, by the Head's decision at step 12: the page can't say "either" yet (S21).
  starting('PCS', 'Animal or cadaver study report', '15'),
  starting('PCJ', 'Justification that no study is needed', '15'),
  starting('CSE', 'Case study (BP), with corrective actions', '16'),
  starting('STQ', 'Surgical technique', '17'),
  starting('CAT', 'Catalogue', '17'),
  starting('IFU', 'Instructions for use (IFU)', '17'),
  starting('TSP', 'Trial set planning document', '19'),
  starting('TST', 'Trial sets', '19'),
  starting('SUR', 'Surgery cases', '20'),
  starting('FUP', 'Each patient’s follow-up and scores for one year', '20'),
  starting('NCI', 'Design revision on the Non-Conformity Investigation form', '21'),
  starting('CCP', 'Controlled copies', '21'),
  starting('PPL', 'Process plan', '21'),
  starting('QCD', 'QC documents', '21'),
  starting('CST', 'Costing', '21'),
  starting('MST', 'Master set', '21', '24b'),
  starting('QAS', 'Submission to QA for each body', '22'),
  starting('TMK', 'Trade mark', '22'),
  starting('RGN', 'Registrations', '22'),
  starting('QAA', 'QA approval', '22'),
  starting('TAF', 'Transfer Approval Form', '23'),
  starting('TDS', 'Transfer documents, sent to each receiving department', '24a'),
  starting('TFM', 'Transfer forms', '24b'),
  starting('HCL', 'Signed handover checklist', '24b'),
  starting('TRN', 'Training', '24b'),
  starting('LCH', 'Launch sets sent to the market', '25'),
];

export const DOCUMENT_TYPES: DocumentTypeSeed[] = [
  {
    code: 'PID',
    name: 'Project Initiation Document',
    department: 'RND',
    kind: 'template',
    steps: ['1'],
    required: true,
    numbering: DEFAULT_NUMBERING,
    plan: reviewedBy('dard'),
  },
  {
    code: 'MRS',
    name: 'Market Research Survey',
    department: 'RND',
    kind: 'template',
    steps: ['2'],
    required: true,
    numbering: DEFAULT_NUMBERING,
    plan: reviewedBy('rd_lead'),
  },
  {
    code: 'REG_PLAN',
    name: 'Regulatory plan',
    department: 'RND',
    kind: 'template',
    steps: ['2a'],
    required: true,
    numbering: '{project_code}-REG-{nn}',
    // Approved by the step's signer: the VP from route v3 (P132). On a project still on route v2,
    // step 2a has no signer, so there is no Approved row and the author's signature is the last.
    plan: prepared,
  },
  {
    code: 'PROJECT_PLANNING',
    name: 'Project Planning',
    department: 'RND',
    kind: 'template',
    steps: ['3'],
    required: true,
    numbering: '{project_code}-PLN-{nn}',
    plan: prepared,
  },
  {
    code: 'APPROVAL_FORM',
    name: 'Project Approval Form',
    department: 'RND',
    kind: 'template',
    steps: ['3'],
    required: true,
    numbering: '{project_code}-PAF-{nn}',
    plan: prepared,
  },
  {
    code: 'ACTION_PLAN',
    name: 'Action Plan',
    department: 'RND',
    kind: 'template',
    steps: ['5'],
    required: true,
    numbering: '{project_code}-ACT-{nn}',
    plan: reviewedBy('dard'),
  },
  {
    code: 'BUDGET_ANNEX',
    name: 'Budget annex',
    department: 'RND',
    kind: 'template',
    // A separate document, so the plan can be shared without the budget (docs/roles-and-access.md).
    sensitivity: 'budget',
    steps: ['5'],
    numbering: '{project_code}-BUD-{nn}',
    plan: prepared,
  },
  ...STARTING_LIST,
  {
    code: 'DOC',
    name: 'Other document',
    department: null,
    kind: 'upload',
    steps: [],
    numbering: '{project_code}-DOC-{nn}',
    plan: prepared,
    fixed: true,
  },
  {
    code: 'STEP_SIGNOFF',
    name: 'Step sign-off record',
    department: null,
    kind: 'record',
    steps: [],
    numbering: '{project_code}-SO-{nn}',
    plan: prepared,
    fixed: true,
  },
];

/** COAL's own kinds of document, which the Documents page doesn't change. */
export const FIXED_TYPE_CODES: ReadonlySet<string> = new Set(
  DOCUMENT_TYPES.filter((t) => t.fixed).map((t) => t.code),
);
