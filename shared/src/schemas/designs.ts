import { z } from 'zod';
import { defineEndpoint } from '../api/contract';
import { BuiltFacts, DesignFacts } from '../design/compare';
import { DesignLook } from '../design/look';
import { PartShape, PartThread, SeenView } from '../design/shape';
import { DrawingNotes } from '../design/sheet';
import { DesignSizes, DesignStep, DesignSteps, FACES, OneLine, type SolidStep } from '../design/steps'; // prettier-ignore
import { Id, IdParams, Timestamp } from './common';
import { ModelView } from './documents';
import { FileLink } from './files';
import { Person } from './projects';

/** The designs of a project, and COAL's panel in SolidWorks (docs/solidworks.md). */

const Line = z.string().trim().max(500).default('');

/**
 * What a design is for, written down before anything is drawn (docs/solidworks.md#the-brief-comes-first).
 * Everything later is checked against it.
 */
export const DesignBrief = z.object({
  purpose: Line,
  fitsWith: Line,
  material: Line,
  /** The product on the market it starts from, if any. */
  startsFrom: Line,
  /** What stays like that product. */
  keeps: z.array(z.string().trim().min(1).max(300)).max(20).default([]),
  /** What is different, and why. */
  changes: z.array(z.string().trim().min(1).max(300)).max(20).default([]),
  mustNotChange: Line,
  /** Whether patents were looked at, and by whom. COAL doesn't judge it. */
  patents: Line,
});
export type DesignBrief = z.infer<typeof DesignBrief>;

export const DesignSummary = z.object({
  id: Id,
  name: z.string(),
  /** The newest saved version, if any. */
  version: z.number().int().nullable(),
  proposals: z.number().int(),
  /** What was proposed last, in a line. */
  latest: z.string().nullable(),
  updatedAt: Timestamp,
  createdBy: Person,
});
export type DesignSummary = z.infer<typeof DesignSummary>;

/**
 * `part`: a whole part, which COAL built itself. `change`: steps and numbers for the part that is
 * open in SolidWorks, which only SolidWorks can build.
 */
export const PROPOSAL_KINDS = ['part', 'change'] as const;

const DimensionChange = z.object({
  /** SolidWorks' own name of it in the open part. */
  dimension: OneLine.min(1).max(120),
  to: z.union([z.number().finite(), z.string().max(160)]),
});

export const DesignProposal = z.object({
  number: z.number().int(),
  kind: z.enum(PROPOSAL_KINDS),
  /** What it is, in one line the designer reads. */
  title: z.string(),
  sizes: DesignSizes,
  steps: z.array(DesignStep),
  /** The steps with every number worked out: what the add-in builds. */
  solid: z.array(z.custom<SolidStep>((v) => !!v && typeof v === 'object')),
  dimensions: z.array(z.object({ dimension: z.string(), to: z.number() })),
  /** Each step in words. */
  words: z.array(z.string()),
  /** What was asked for and COAL can't make yet, in a few words each: the designer adds it by hand. */
  leftOut: z.array(z.string()),
  facts: DesignFacts.nullable(),
  /**
   * What SolidWorks measured when it built it, and how it differs from COAL's build. `onlyMarked`: the
   * threads that COAL cut and SolidWorks only marked, by their names. The part is held to COAL's with
   * those marked too. `bridge`: which COAL in SolidWorks built it (`BRIDGE_VERSION`), so that one from
   * before it cut threads isn't said to have failed at them. Null where nobody kept it. `untried`: the
   * threads that COAL no longer tries there, because SolidWorks never came back from one like it. `notes`: what else
   * COAL in SolidWorks said of the part, such as which size a thread doesn't follow.
   */
  built: z
    .object({
      at: Timestamp,
      by: Person,
      facts: BuiltFacts,
      differences: z.array(z.string()),
      // What came later has a default: for a moment a new page can talk to the server from before.
      onlyMarked: z.array(z.string()).default([]),
      bridge: z.number().int().nullable().default(null),
      untried: z.array(z.string()).default([]),
      notes: z.array(z.string()).default([]),
    })
    .nullable(),
  /** SolidWorks could not make it the last time it was tried, and why, as the add-in told it. */
  refused: z.object({ at: Timestamp, by: Person, what: z.string() }).nullable(),
  viaAi: z.boolean(),
  createdBy: Person,
  createdAt: Timestamp,
});
export type DesignProposal = z.infer<typeof DesignProposal>;

/** What a file of a version is. `native` is SolidWorks' own. */
export const DESIGN_FILE_ROLES = ['native', 'step', 'drawing', 'picture'] as const;
export type DesignFileRole = (typeof DESIGN_FILE_ROLES)[number];

export const DesignVersion = z.object({
  versionNo: z.number().int(),
  note: z.string(),
  /** The proposal the part was built from, if it was. */
  proposal: z.number().int().nullable(),
  files: z.array(
    z.object({
      id: Id,
      role: z.enum(DESIGN_FILE_ROLES),
      name: z.string(),
      size: z.number().int(),
    }),
  ),
  /** The 3D view of its STEP file. */
  model: ModelView.nullable(),
  createdBy: Person,
  createdAt: Timestamp,
});
export type DesignVersion = z.infer<typeof DesignVersion>;

export const Design = z.object({
  id: Id,
  /** Null for a part the admin is only trying out (docs/designs.md#test-parts). */
  projectId: Id.nullable(),
  projectCode: z.string().nullable(),
  name: z.string(),
  brief: DesignBrief,
  /** The sizes of the product it starts from, each with where it was found. */
  found: DesignSizes,
  /** The newest proposal, a whole part or a change to the open one. */
  proposal: DesignProposal.nullable(),
  /** The newest whole part: it stays in view while small changes are asked for. */
  part: DesignProposal.nullable(),
  versions: z.array(DesignVersion),
  /** What was said for its 2D drawing: the sheet, the title block, tolerances and critical sizes. */
  drawing: DrawingNotes.nullable(),
  putAway: z.boolean(),
  createdBy: Person,
  updatedAt: Timestamp,
  can: z.object({
    write: z.boolean(),
    /** Open the SolidWorks files themselves. */
    openFiles: z.boolean(),
  }),
});
export type Design = z.infer<typeof Design>;

export const DesignProblemView = z.object({
  step: z.string().nullable(),
  code: z.string(),
  /** What is wrong, for the designer. */
  detail: z.string(),
  /** What to do about it, for the assistant: never shown to a person. */
  help: z.string().optional(),
});

/** More than any design ever has, and less than the database can count to. */
const MOST_PROPOSALS = 1_000_000;
const Numbered = z.object({ id: Id, n: z.coerce.number().int().min(1).max(MOST_PROPOSALS) });
const ProposalNumber = z.number().int().min(1).max(MOST_PROPOSALS);

export const listDesignProjects = defineEndpoint({
  id: 'designs.projects',
  method: 'GET',
  path: '/designs/projects',
  summary: 'The active projects whose designs I may see: the ones I work on',
  auth: 'session',
  permission: 'designs.projects',
  aiTier: 'read',
  response: z.object({
    items: z.array(z.object({ id: Id, code: z.string(), name: z.string() })),
  }),
});

export const listDesigns = defineEndpoint({
  id: 'designs.list',
  method: 'GET',
  path: '/projects/{id}/designs',
  summary: 'The designs of a project, for the people who work on it',
  auth: 'session',
  permission: 'designs.list',
  aiTier: 'read',
  params: IdParams,
  response: z.object({ items: z.array(DesignSummary), can: z.object({ write: z.boolean() }) }),
});

/** What a design is called until it is named after what is made in it. */
export const NEW_DESIGN = 'New design';

export const createDesign = defineEndpoint({
  id: 'designs.create',
  method: 'POST',
  path: '/projects/{id}/designs',
  summary: 'Start a design in a project',
  auth: 'session',
  permission: 'designs.create',
  aiTier: 'none',
  params: IdParams,
  /** With no name it is named after what is first asked for in it. */
  body: z.object({ name: OneLine.min(2).max(120).optional() }),
  response: Design,
  status: 201,
});

export const listTestParts = defineEndpoint({
  id: 'designs.listTests',
  method: 'GET',
  path: '/designs/tests',
  summary: 'The parts the admin made to try the design assistant: they belong to no project',
  auth: 'session',
  permission: 'designs.tests',
  aiTier: 'none',
  response: z.object({ items: z.array(DesignSummary) }),
});

export const createTestPart = defineEndpoint({
  id: 'designs.createTest',
  method: 'POST',
  path: '/designs/tests',
  summary: 'Start a part to try the design assistant with, in no project',
  auth: 'session',
  permission: 'designs.tests',
  aiTier: 'none',
  response: Design,
  status: 201,
});

export const getDesign = defineEndpoint({
  id: 'designs.get',
  method: 'GET',
  path: '/designs/{id}',
  summary: 'One design: its brief, its sizes, the newest proposal and its versions',
  auth: 'session',
  permission: 'designs.read',
  aiTier: 'read',
  params: IdParams,
  response: Design,
});

export const UpdateDesignBody = z.object({
  name: OneLine.min(2).max(120).optional(),
  /** Only the lines given are changed. */
  brief: z
    .object({
      purpose: Line.unwrap(),
      fitsWith: Line.unwrap(),
      material: Line.unwrap(),
      startsFrom: Line.unwrap(),
      keeps: DesignBrief.shape.keeps.unwrap(),
      changes: DesignBrief.shape.changes.unwrap(),
      mustNotChange: Line.unwrap(),
      patents: Line.unwrap(),
    })
    .partial()
    .optional(),
  /** The whole table of what was found of the product it starts from. */
  found: DesignSizes.optional(),
  putAway: z.boolean().optional(),
});

export const updateDesign = defineEndpoint({
  id: 'designs.update',
  method: 'PATCH',
  path: '/designs/{id}',
  summary: 'Change a design’s name, its brief or the sizes found of the product it starts from',
  auth: 'session',
  permission: 'designs.write',
  aiTier: 'auto',
  params: IdParams,
  body: UpdateDesignBody,
  response: Design,
});

/** What COAL asks the assistant about once in a reply, and takes when it is sent again (`straightInLocking`, `thinCores`). */
export const DOUBTS = ['locking_thread', 'thin_core'] as const;
export type Doubt = (typeof DOUBTS)[number];
/** The doubts it was told of in this reply already. */
const Told = z.array(z.enum(DOUBTS)).max(DOUBTS.length).default([]);

export const ProposeDesignBody = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('part'),
    title: OneLine.min(2).max(200),
    sizes: DesignSizes,
    steps: DesignSteps,
    leftOut: z.array(OneLine.min(1).max(160)).max(12).default([]),
    /**
     * The number of the part that this one is made from; null for none. Where a person changes sizes it is the one they had
     * before them. They change nothing else, so its steps count and not the ones that are sent. Of the assistant's it is
     * the last one that its reply has seen, which COAL keeps count of. Another stands by now, and theirs isn't kept: it
     * would undo that one. Left out by a page from before, which can have dropped words of the steps.
     */
    from: ProposalNumber.nullable().optional(),
    /** Asks for a picture of COAL's own build, from this side. */
    look: DesignLook.optional(),
    told: Told,
  }),
  z.object({
    kind: z.literal('change'),
    title: OneLine.min(2).max(200),
    sizes: DesignSizes,
    steps: z.array(DesignStep).max(20).default([]),
    dimensions: z.array(DimensionChange).max(60).default([]),
    told: Told,
  }),
]);

/** A place on the part's surface, and the way that looks there; null inside the part. */
const Crossing = z.object({
  at: z.tuple([z.number(), z.number(), z.number()]),
  looks: z.enum(FACES).nullable(),
});

/** Either the proposal, saved, or what is wrong with it: nothing is saved then. */
export const ProposeResult = z.object({
  proposal: DesignProposal.nullable(),
  /** The part that stands already was sent once more, and no more of its threads could be cut: this is that part. */
  same: z.boolean(),
  problems: z.array(DesignProblemView),
  /** Where the edges are that a step rounded by their width: it may be another one than was meant. */
  roundedAt: z.array(z.object({ step: z.string(), at: z.array(z.array(z.number()).length(3)) })),
  /** Where each hole or cut at an angle goes into the part and comes out of it again, along its middle. */
  goesThrough: z.array(z.object({ step: z.string(), at: z.array(z.array(z.object({ from: Crossing, to: Crossing }))) })), // prettier-ignore
  /** COAL's build of the part as a picture (a PNG, in base64), when `look` asked for one. */
  picture: z.string().nullable(),
});
export type ProposeResult = z.infer<typeof ProposeResult>;

export const proposeDesign = defineEndpoint({
  id: 'designs.propose',
  method: 'POST',
  path: '/designs/{id}/proposals',
  summary:
    'Propose a design: COAL checks the steps and builds the part itself. A draft that waits for the designer: nothing happens in SolidWorks',
  auth: 'session',
  permission: 'designs.write',
  aiTier: 'auto',
  params: IdParams,
  body: ProposeDesignBody,
  response: ProposeResult,
  status: 201,
});

export const getDesignProposal = defineEndpoint({
  id: 'designs.getProposal',
  method: 'GET',
  path: '/designs/{id}/proposals/{n}',
  summary: 'One proposal of a design',
  auth: 'session',
  permission: 'designs.read',
  aiTier: 'read',
  params: Numbered,
  response: DesignProposal,
});

export const confirmDesignSizes = defineEndpoint({
  id: 'designs.confirmSizes',
  method: 'POST',
  path: '/designs/{id}/proposals/{n}/confirm',
  summary: 'The designer stands behind sizes that were read off a view or proposed',
  auth: 'session',
  permission: 'designs.write',
  aiTier: 'never',
  params: Numbered,
  body: z.object({ names: z.array(z.string().max(40)).min(1).max(120) }),
  response: DesignProposal,
});

export const getProposalLinks = defineEndpoint({
  id: 'designs.proposalLinks',
  method: 'GET',
  path: '/designs/{id}/proposals/{n}/links',
  summary: 'Short-lived links to COAL’s own build of a proposal: its 3D view and its STEP file',
  auth: 'session',
  permission: 'designs.read',
  aiTier: 'none',
  params: Numbered,
  response: z.object({ view: FileLink.nullable(), step: FileLink.nullable() }),
});

/** ⚠ A kilometre, in millimetres: larger than any part. Beyond it a number is no measure of one. */
const LARGEST_MM = 1_000_000;
const MOST_MM3 = LARGEST_MM ** 3;
const Across = z.number().min(0).max(LARGEST_MM);
const Measured = BuiltFacts.extend({
  sizeMm: z.object({ x: Across, y: Across, z: Across }),
  /** Below 0 of a part that is inside out: that is no mistake in measuring, and they are told that it came out wrong. */
  volumeMm3: z.number().min(-MOST_MM3).max(MOST_MM3),
});
const ThreadNames = z.array(OneLine.max(120)).max(400).default([]);
/** A sentence can name every size of a part, and there can be one for each step and each thread. */
const Sentences = z.array(OneLine.max(6000)).max(400).default([]);

export const reportDesignBuild = defineEndpoint({
  id: 'designs.reportBuild',
  method: 'POST',
  path: '/designs/{id}/proposals/{n}/built',
  summary:
    'What SolidWorks measured when the designer built a proposal, and which threads it cut, compared with COAL’s build',
  auth: 'session',
  permission: 'designs.write',
  aiTier: 'never',
  params: Numbered,
  body: z.object({
    facts: Measured,
    /** The threads SolidWorks really cut, by their names: an add-in from before it could says none. */
    threads: ThreadNames,
    /** Which COAL in SolidWorks built it. */
    bridge: z.number().int().min(1).optional(),
    /** The threads it no longer tries there, and what else it said of the part. */
    untried: ThreadNames,
    notes: Sentences,
  }),
  response: DesignProposal,
});

export const reportDesignRefusal = defineEndpoint({
  id: 'designs.reportRefusal',
  method: 'POST',
  path: '/designs/{id}/proposals/{n}/refused',
  summary:
    'That SolidWorks could not make a proposal, and what the add-in said: the assistant reads it when it is asked to put the part right',
  auth: 'session',
  permission: 'designs.write',
  aiTier: 'never',
  params: Numbered,
  body: z.object({ what: OneLine.min(1).max(600) }),
  response: DesignProposal,
});

/** The threads of a part; true where there are some and nothing more is known of them. */
const Threads = z.union([z.boolean(), z.array(PartThread)]);

export const readForDrawing = defineEndpoint({
  id: 'designs.readForDrawing',
  method: 'POST',
  path: '/designs/{id}/drawing',
  summary:
    'Read a part for its 2D drawing: what it is made of, and the lines of each of its views. The page works the drawing out from that. Nothing is kept',
  auth: 'session',
  permission: 'designs.write',
  aiTier: 'none',
  params: IdParams,
  body: z.union([
    /** Of a part COAL built. */
    z.object({ proposal: ProposalNumber }),
    /**
     * Of the part open in SolidWorks: its STEP file, uploaded but not completed. It is read once and
     * thrown away. `threads`: those marked on the part, which a STEP file doesn't tell. `builtFrom`: the proposal
     * that COAL built it from, where it did.
     */
    z.object({ fileId: Id, threads: Threads, builtFrom: ProposalNumber.optional() }),
  ]),
  /** `seen`: the part from every side a drawing of it can show, and the whole of it. */
  response: z.object({ shape: PartShape, seen: z.array(SeenView), threads: Threads }),
});

export const keepDrawingNotes = defineEndpoint({
  id: 'designs.keepDrawingNotes',
  method: 'PUT',
  path: '/designs/{id}/drawing',
  summary:
    'Keep what the designer said for a design’s 2D drawing: the sheet, the title block, the tolerances and the critical sizes. Only a person says these',
  auth: 'session',
  permission: 'designs.write',
  aiTier: 'never',
  params: IdParams,
  body: DrawingNotes,
  response: DrawingNotes,
});

export const SaveDesignVersionBody = z.object({
  note: z.string().trim().max(500).default(''),
  /** Uploaded first (`POST /files/upload-url` with `purpose: design`). */
  files: z
    .array(z.object({ fileId: Id, role: z.enum(DESIGN_FILE_ROLES) }))
    .min(1)
    .max(60),
  proposal: ProposalNumber.optional(),
});

export const saveDesignVersion = defineEndpoint({
  id: 'designs.saveVersion',
  method: 'POST',
  path: '/designs/{id}/versions',
  summary:
    'Save the designer’s files as a new version of a design. A working copy: nothing is handed in',
  auth: 'session',
  permission: 'designs.write',
  aiTier: 'never',
  params: IdParams,
  body: SaveDesignVersionBody,
  response: DesignVersion,
  status: 201,
});

export const getDesignVersionLinks = defineEndpoint({
  id: 'designs.versionLinks',
  method: 'GET',
  path: '/designs/{id}/versions/{n}/links',
  summary:
    'Short-lived links to a version’s files and its 3D view. The SolidWorks files only for the people who design',
  auth: 'session',
  permission: 'designs.read',
  aiTier: 'none',
  params: Numbered,
  response: z.object({
    view: FileLink.nullable(),
    files: z.array(
      z.object({ id: Id, role: z.enum(DESIGN_FILE_ROLES), name: z.string(), link: FileLink }),
    ),
  }),
});
