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
