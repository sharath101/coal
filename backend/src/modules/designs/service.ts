import {
  buildDifferences,
  DESIGN_UPLOAD_TYPES,
  DesignBrief,
  fileExtension,
  mm,
  needsConfirming,
  roundedPlaces,
  NEW_DESIGN,
  solveDesign,
  solveDimensions,
  STEP_MIME,
  stepInWords,
  threadsOf,
  untrueSources,
  viewFrom,
  viewsToDraw,
  understood,
  type Design,
  type DesignFileRole,
  type DesignProblem,
  type DesignProposal,
  type DesignSize,
  type DesignSummary,
  type DesignVersion,
  type DrawingNotes,
  type EndpointBody,
  type EndpointOutput,
  type proposeDesign,
  type ProposeResult,
  type readForDrawing as readForDrawingEndpoint,
  type saveDesignVersion,
  type SolidStep,
  type updateDesign as updateDesignEndpoint,
} from '@coal/shared';
import { and, asc, count, desc, eq, inArray, isNull } from 'drizzle-orm';
import { change } from '../../core/db/change';
import type { Executor } from '../../core/db/client';
import type { AppDeps } from '../../core/deps';
import type { Actor, RequestContext } from '../../core/http/context';
import { AppError, notFound, validationFailed } from '../../core/http/errors';
import { canonicalJson } from '../audit/service';
import { modelViewOf, snapshotsOf } from '../documents/design';
import {
  assertUsableEvidence,
  findFiles,
  linkTo,
  readFileBytes,
  storeGeneratedFile,
  takeUpload,
  type FileRow,
} from '../files/service';
import { assertCanAccess, canAccess } from '../permissions';
import type { DesignResource } from '../permissions/rules';
import { activeMembers, activeProjects, findProject, memberIdsOf } from '../rnd/projects';
import { findUsersByIds } from '../users/service';
import { designProposals, designs, designVersionFiles, designVersions } from './tables';

/**
 * The designs of a project (docs/solidworks.md): each with its brief, the sizes found of the
 * product it starts from, what was proposed, and the designer's saved files. A design is a working
 * copy: nothing here is a document, and nothing here is handed in or signed.
 */

type DesignRow = typeof designs.$inferSelect;
type ProposalRow = typeof designProposals.$inferSelect;
type VersionRow = typeof designVersions.$inferSelect;
type Names = Map<string, string>;

const VIEW_MIME = 'model/gltf-binary';

const person = (names: Names, id: string) => ({ id, name: names.get(id) ?? 'Unknown' });

async function namesOf(ex: Executor, orgId: string, ids: string[]): Promise<Names> {
  return new Map((await findUsersByIds(ex, orgId, ids)).map((u) => [u.id, u.name]));
}

async function projectOf(ex: Executor, orgId: string, projectId: string) {
  const project = await findProject(ex, orgId, projectId);
  if (!project) throw notFound('project');
  const members = await activeMembers(ex, orgId, project.id);
  const scope: DesignResource = {
    productLineId: project.productLineId,
    memberIds: members.map((m) => m.user.id),
  };
  return { project, scope };
}

/** A part the admin is trying out belongs to no project, so only the rule on test parts opens it. */
const TEST_PART: DesignResource = { productLineId: null, memberIds: [], testPart: true };

/** Loads a design as this person, who must be allowed to see it, and to change it when they will. */
async function open(
  ex: Executor,
  ctx: RequestContext,
  actor: Actor,
  id: string,
  permission: 'designs.read' | 'designs.write',
) {
  const [row] = await ex
    .select()
    .from(designs)
    .where(and(eq(designs.orgId, ctx.orgId), eq(designs.id, id)));
  if (!row) throw notFound('design');
  const { project, scope } =
    row.projectId === null
      ? { project: null, scope: TEST_PART }
      : await projectOf(ex, ctx.orgId, row.projectId);
  assertCanAccess(permission, actor, scope);
  return { row, project, scope };
}

const peopleOf = (row: ProposalRow): string[] => [
  row.createdBy,
  ...[row.built?.by, row.refused?.by].filter((id) => id !== undefined),
];

const presentProposal = (row: ProposalRow, names: Names): DesignProposal => ({
  number: row.number,
  kind: row.kind,
  title: row.title,
  sizes: row.sizes,
  steps: row.steps,
  solid: row.solid,
  dimensions: row.dimensions,
  words: [
    ...row.solid.map(stepInWords),
    ...row.dimensions.map((d) => `Set ${d.dimension} to ${mm(d.to)}`),
  ],
  leftOut: row.leftOut,
  facts: row.facts,
  built: row.built && {
    at: row.built.at,
    by: person(names, row.built.by),
    facts: row.built.facts,
    differences: row.facts ? buildDifferences(row.facts, row.built.facts) : [],
  },
  refused: row.refused && {
    at: row.refused.at,
    by: person(names, row.refused.by),
    what: row.refused.what,
  },
  viaAi: row.viaAi,
  createdBy: person(names, row.createdBy),
  createdAt: row.createdAt.toISOString(),
});

async function presentVersions(
  ex: Executor,
  orgId: string,
  rows: VersionRow[],
  names: Names,
): Promise<DesignVersion[]> {
  if (rows.length === 0) return [];
  const held = await ex
    .select()
    .from(designVersionFiles)
    .where(
      inArray(
        designVersionFiles.versionId,
        rows.map((r) => r.id),
      ),
    );
  const files = new Map(
    (
      await findFiles(
        ex,
        orgId,
        held.map((h) => h.fileId),
      )
    ).map((f) => [f.id, f]),
  );
  const stepIds = held.filter((h) => h.role === 'step').map((h) => h.fileId);
  const views = new Map((await snapshotsOf(ex, orgId, stepIds)).map((s) => [s.fileId, s]));
  return rows.map((r) => {
    const own = held.filter((h) => h.versionId === r.id);
    const step = own.find((h) => h.role === 'step');
    return {
      versionNo: r.versionNo,
      note: r.note,
      proposal: r.proposal,
      files: own.flatMap((h) => {
        const f = files.get(h.fileId);
        return f ? [{ id: f.id, role: h.role, name: f.name, size: f.size }] : [];
      }),
      model: step ? modelViewOf(files.get(step.fileId), views.get(step.fileId)) : null,
      createdBy: person(names, r.createdBy),
      createdAt: r.createdAt.toISOString(),
    };
  });
}

const proposalsOf = (ex: Executor, designId: string) =>
  ex
    .select()
    .from(designProposals)
    .where(eq(designProposals.designId, designId))
    .orderBy(desc(designProposals.number));

const latestPart = async (ex: Executor, designId: string): Promise<ProposalRow | undefined> => {
  const [row] = await ex
    .select()
    .from(designProposals)
    .where(and(eq(designProposals.designId, designId), eq(designProposals.kind, 'part')))
    .orderBy(desc(designProposals.number))
    .limit(1);
  return row;
};

/** What the designer has before them now: the last part or change that was proposed. */
export async function lastProposed(ex: Executor, designId: string) {
  const [row] = await proposalsOf(ex, designId).limit(1);
  return row ? { kind: row.kind, solid: row.solid, built: !!row.built } : null;
}

const versionsOf = (ex: Executor, designId: string) =>
  ex
    .select()
    .from(designVersions)
    .where(eq(designVersions.designId, designId))
    .orderBy(desc(designVersions.versionNo));

async function present(
  ex: Executor,
  ctx: RequestContext,
  actor: Actor,
  id: string,
): Promise<Design> {
  const { row, project, scope } = await open(ex, ctx, actor, id, 'designs.read');
  const [latest] = await proposalsOf(ex, id).limit(1);
  const part = latest?.kind === 'change' ? await latestPart(ex, id) : latest;
  const versions = await versionsOf(ex, id);
  const names = await namesOf(ex, ctx.orgId, [
    row.createdBy,
    ...versions.map((v) => v.createdBy),
    ...[latest, part].flatMap((p) => (p ? peopleOf(p) : [])),
  ]);
  const write = canAccess('designs.write', actor, scope).allowed;
  return {
    id: row.id,
    projectId: project?.id ?? null,
    projectCode: project?.code ?? null,
    name: row.name,
    brief: row.brief,
    found: row.found,
    proposal: latest ? presentProposal(latest, names) : null,
    part: part ? presentProposal(part, names) : null,
    versions: await presentVersions(ex, ctx.orgId, versions, names),
    drawing: row.drawing,
    putAway: row.putAway,
    createdBy: person(names, row.createdBy),
    updatedAt: row.updatedAt.toISOString(),
    can: { write, openFiles: write },
  };
}

export const getDesign = (deps: AppDeps, ctx: RequestContext, actor: Actor, id: string) =>
  present(deps.db, ctx, actor, id);

/** The running projects this person works on: what the panel offers to choose from. */
export async function listProjects(deps: AppDeps, ctx: RequestContext, actor: Actor) {
  const rows = await activeProjects(deps.db, ctx.orgId);
  const teams = await memberIdsOf(
    deps.db,
    rows.map((r) => r.id),
  );
  return rows
    .filter(
      (r) =>
        canAccess('designs.list', actor, {
          productLineId: r.productLineId,
          memberIds: teams.get(r.id) ?? [],
        }).allowed,
    )
    .map((r) => ({ id: r.id, code: r.code, name: r.name }));
}

export async function listDesigns(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  projectId: string,
): Promise<{ items: DesignSummary[]; can: { write: boolean } }> {
  const { scope } = await projectOf(deps.db, ctx.orgId, projectId);
  assertCanAccess('designs.list', actor, scope);
  const rows = await deps.db
    .select()
    .from(designs)
    .where(
      and(
        eq(designs.orgId, ctx.orgId),
        eq(designs.projectId, projectId),
        eq(designs.putAway, false),
      ),
    )
    .orderBy(desc(designs.updatedAt));
  return {
    items: await summaries(deps.db, ctx.orgId, rows),
    can: { write: canAccess('designs.create', actor, scope).allowed },
  };
}

/** Designs as a list shows them: the newest version of each, and what was proposed last. */
async function summaries(ex: Executor, orgId: string, rows: DesignRow[]): Promise<DesignSummary[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const versions = await ex
    .select({ designId: designVersions.designId, no: designVersions.versionNo })
    .from(designVersions)
    .where(inArray(designVersions.designId, ids))
    .orderBy(asc(designVersions.versionNo));
  const proposals = await ex
    .select({
      designId: designProposals.designId,
      no: designProposals.number,
      title: designProposals.title,
    })
    .from(designProposals)
    .where(inArray(designProposals.designId, ids))
    .orderBy(asc(designProposals.number));
  const names = await namesOf(
    ex,
    orgId,
    rows.map((r) => r.createdBy),
  );
  // Lowest first, so the highest number of each design is the one that stays.
  const newest = new Map(versions.map((v) => [v.designId, v.no]));
  const asked = new Map(proposals.map((p) => [p.designId, p]));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    version: newest.get(r.id) ?? null,
    proposals: asked.get(r.id)?.no ?? 0,
    latest: asked.get(r.id)?.title ?? null,
    updatedAt: r.updatedAt.toISOString(),
    createdBy: person(names, r.createdBy),
  }));
}

/** Starts a design, in a project or as a part to try out. */
async function start(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  projectId: string | null,
  nameOf: (ex: Executor) => string | Promise<string>,
): Promise<Design> {
  return change(deps.db, ctx, async (tx, log) => {
    const name = await nameOf(tx);
    const [row] = await tx
      .insert(designs)
      .values({
        orgId: ctx.orgId,
        projectId,
        name,
        brief: DesignBrief.parse({}),
        found: [],
        createdBy: actor.userId,
      })
      .returning();
    log.audit({
      action: 'design.created',
      recordType: 'design',
      recordId: row!.id,
      after: { projectId, name },
    });
    return present(tx, ctx, actor, row!.id);
  });
}

/**
 * Starts a design in a project. Nobody has to think of a name first (docs/designs.md#the-panel):
 * without one, `nameDesign` names it after what is made in it. One that this person started and
 * never used is given again, so pressing the button twice leaves no empty design behind.
 */
export async function createDesign(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  projectId: string,
  name?: string,
): Promise<Design> {
  const { project, scope } = await projectOf(deps.db, ctx.orgId, projectId);
  assertCanAccess('designs.create', actor, scope);
  if (name === undefined) {
    const [unused] = await deps.db
      .select({ id: designs.id })
      .from(designs)
      .leftJoin(designProposals, eq(designProposals.designId, designs.id))
      .where(
        and(
          eq(designs.orgId, ctx.orgId),
          eq(designs.projectId, project.id),
          eq(designs.createdBy, actor.userId),
          eq(designs.name, NEW_DESIGN),
          eq(designs.putAway, false),
          isNull(designProposals.id),
        ),
      )
      .limit(1);
    if (unused) return getDesign(deps, ctx, actor, unused.id);
  }
  return start(deps, ctx, actor, project.id, () => name ?? NEW_DESIGN);
}

/** Names a design that has no name of its own yet, and leaves any other as it is. */
export async function nameDesign(
  deps: AppDeps,
  ctx: RequestContext,
  id: string,
  title: string,
): Promise<void> {
  await change(deps.db, ctx, async (tx, log) => {
    const [row] = await tx
      .select()
      .from(designs)
      .where(and(eq(designs.orgId, ctx.orgId), eq(designs.id, id), eq(designs.name, NEW_DESIGN)));
    if (!row?.projectId) return;
    // Its files are kept in a folder of its name, so two of a project never share one.
    const others = await tx
      .select({ name: designs.name })
      .from(designs)
      .where(and(eq(designs.orgId, ctx.orgId), eq(designs.projectId, row.projectId)));
    const taken = new Set(others.map((d) => d.name.toLowerCase()));
    let name = title;
    for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `${title} ${n}`;
    await tx.update(designs).set({ name }).where(eq(designs.id, id));
    log.audit({
      action: 'design.named',
      recordType: 'design',
      recordId: id,
      before: { name: row.name },
      after: { name },
    });
  });
}

// The admin's test parts (P170, docs/designs.md#test-parts): the same designs, in no project.

const ofTests = (orgId: string) => and(eq(designs.orgId, orgId), isNull(designs.projectId));

export async function listTestParts(
  deps: AppDeps,
  ctx: RequestContext,
): Promise<{ items: DesignSummary[] }> {
  const rows = await deps.db
    .select()
    .from(designs)
    .where(and(ofTests(ctx.orgId), eq(designs.putAway, false)))
    .orderBy(desc(designs.updatedAt));
  return { items: await summaries(deps.db, ctx.orgId, rows) };
}

/** It needs no name to start with: it is numbered, and the list says what was made in it. */
export const createTestPart = (deps: AppDeps, ctx: RequestContext, actor: Actor): Promise<Design> =>
  start(deps, ctx, actor, null, async (ex) => {
    const [made] = await ex.select({ n: count() }).from(designs).where(ofTests(ctx.orgId));
    return `Test part ${(made?.n ?? 0) + 1}`;
  });

/** What the assistant may not say of a size: that a person settled it, or a source that isn't true. */
function sizesFromAi(
  ctx: RequestContext,
  sizes: DesignSize[],
  known: readonly DesignSize[],
): { sizes: DesignSize[]; problems: DesignProblem[] } {
  const settled = new Set(known.filter((s) => s.confirmed).map((s) => `${s.name}|${s.value}`));
  const ground = ctx.aiChat?.grounding;
  return {
    sizes: sizes.map((s) => ({ ...s, confirmed: settled.has(`${s.name}|${s.value}`) })),
    problems: untrueSources(sizes, {
      said: ground?.said ?? '',
      read: ground?.read() ?? '',
      known,
    }).map((detail) => ({ step: null, code: 'untrue_source', detail })),
  };
}

/** A person who types a new number gave it, and stands behind it. */
const sizesFromPerson = (sizes: DesignSize[], known: readonly DesignSize[]): DesignSize[] => {
  const before = new Map(known.map((s) => [s.name, s]));
  return sizes.map((s) => {
    const was = before.get(s.name);
    return was && was.value !== s.value && s.value !== null
      ? { ...s, source: 'given', from: '', confirmed: true }
      : s;
  });
};

export async function updateDesign(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  id: string,
  body: EndpointBody<typeof updateDesignEndpoint>,
): Promise<Design> {
  const { row } = await open(deps.db, ctx, actor, id, 'designs.write');
  let found = body.found;
  if (ctx.viaAi) {
    if (body.name !== undefined || body.putAway !== undefined) {
      throw new AppError(403, 'AI_NOT_ALLOWED', 'The designer names a design and puts it away.');
    }
    if (found) {
      const checked = sizesFromAi(ctx, found, row.found);
      if (checked.problems.length > 0) {
        throw new AppError(400, 'VALIDATION_FAILED', 'Some sizes have a source that is not true.', {
          errors: checked.problems.map((p) => ({ path: 'found', message: p.detail })),
        });
      }
      found = checked.sizes;
    }
  }
  return change(deps.db, ctx, async (tx, log) => {
    const [before] = await tx.select().from(designs).where(eq(designs.id, id)).for('update');
    const next = {
      name: body.name ?? before!.name,
      brief: { ...before!.brief, ...body.brief },
      found: found ?? before!.found,
      putAway: body.putAway ?? before!.putAway,
    };
    await tx.update(designs).set(next).where(eq(designs.id, id));
    log.audit({
      action: 'design.changed',
      recordType: 'design',
      recordId: id,
      before: {
        name: before!.name,
        brief: before!.brief,
        found: before!.found,
        putAway: before!.putAway,
      },
      after: next,
    });
    return present(tx, ctx, actor, id);
  });
}

/** Steps as they shape the part, whatever each is called and in whatever order it was stored. */
function shapeOf(steps: SolidStep[]): string {
  const names = new Map(steps.map((s, i) => [s.name, `#${i}`]));
  const unnamed: unknown = JSON.parse(JSON.stringify(steps), (_key, value: unknown) =>
    typeof value === 'string' ? (names.get(value) ?? value) : value,
  );
  return canonicalJson(unnamed);
}

/**
 * The assistant sent the part that stands already (docs/ai-issues.md, R15). It is no new proposal:
 * the designer has it before them, and may have built it. What is new are only words about it. A size
 * they have meanwhile written themselves is theirs from now on, and needs no more checking.
 */
async function sameAgain(
  deps: AppDeps,
  ctx: RequestContext,
  id: string,
  part: ProposalRow,
  sent: { sizes: DesignSize[]; leftOut: string[] },
): Promise<ProposeResult> {
  const given = new Map(
    sent.sizes
      .filter((s) => s.source === 'given' || s.source === 'measured')
      .map((s) => [`${s.name}|${s.value}`, s]),
  );
  const sizes = part.sizes.map((s) =>
    needsConfirming(s) ? (given.get(`${s.name}|${s.value}`) ?? s) : s,
  );
  const leftOut = sent.leftOut.length > 0 ? sent.leftOut : part.leftOut;
  const news = JSON.stringify([sizes, leftOut]) !== JSON.stringify([part.sizes, part.leftOut]);
  const row = !news
    ? part
    : await change(deps.db, ctx, async (tx, log) => {
        const [updated] = await tx
          .update(designProposals)
          .set({ sizes, leftOut })
          .where(eq(designProposals.id, part.id))
          .returning();
        log.audit({
          action: 'design.proposal_noted',
          recordType: 'design',
          recordId: id,
          before: { number: part.number, sizes: part.sizes, leftOut: part.leftOut },
          after: { number: part.number, sizes, leftOut },
        });
        return updated!;
      });
  return {
    proposal: presentProposal(row, await proposalNames(deps.db, ctx.orgId, row)),
    same: true,
    problems: [],
    roundedAt: [],
    picture: null,
  };
}

const NO_SUCH_SIDE: DesignProblem = {
  step: null,
  code: 'no_such_side',
  detail:
    'The faces in view must each look along another direction (X, Y or Z), and up must not be towards the viewer.',
};

/**
 * Checks a proposal, builds it, and saves it as a draft for the designer. Anything wrong is
 * answered and nothing is saved, so the assistant can put it right in the same reply.
 */
export async function propose(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  id: string,
  sent: EndpointBody<typeof proposeDesign>,
): Promise<ProposeResult> {
  const { row } = await open(deps.db, ctx, actor, id, 'designs.write');
  const body = ctx.viaAi && sent.kind === 'part' ? understood(sent) : sent;
  const part = await latestPart(deps.db, id);
  const known = [...row.found, ...(part?.sizes ?? [])];
  const checked = ctx.viaAi
    ? sizesFromAi(ctx, body.sizes, known)
    : { sizes: sizesFromPerson(body.sizes, part?.sizes ?? []), problems: [] };
  const refuse = (problems: DesignProblem[]) => ({
    proposal: null,
    same: false,
    problems,
    roundedAt: [],
    picture: null,
  });

  const solved = solveDesign(
    { sizes: checked.sizes, steps: body.steps },
    { onOpenPart: body.kind === 'change' },
  );
  const numbers = solveDimensions(checked.sizes, body.kind === 'change' ? body.dimensions : []);
  const look = body.kind === 'part' && body.look ? viewFrom(body.look) : undefined;
  const problems = [
    ...checked.problems,
    ...(solved.ok ? [] : solved.problems),
    ...numbers.problems,
    ...(look === null ? [NO_SUCH_SIDE] : []),
  ];
  if (problems.length > 0 || !solved.ok) return refuse(problems);
  if (solved.steps.length + numbers.dimensions.length === 0) {
    return refuse([{ step: null, code: 'nothing', detail: 'It changes nothing.' }]);
  }

  if (ctx.viaAi && body.kind === 'part' && part && shapeOf(part.solid) === shapeOf(solved.steps)) {
    return sameAgain(deps, ctx, id, part, { sizes: checked.sizes, leftOut: body.leftOut });
  }

  // Only SolidWorks can build onto a part it has open; a whole part COAL builds itself first.
  const build =
    body.kind === 'part'
      ? await deps.designs.build(solved.steps, look ?? undefined, solved.reaches)
      : null;
  if (build && !build.ok) {
    if (build.problem) return refuse([build.problem]);
    throw new AppError(
      503,
      'DESIGN_BUILD_FAILED',
      'COAL could not build the part just now. Try again in a moment.',
    );
  }

  return change(deps.db, ctx, async (tx, log) => {
    await tx.select().from(designs).where(eq(designs.id, id)).for('update');
    const [last] = await proposalsOf(tx, id).limit(1);
    const number = (last?.number ?? 0) + 1;
    // Nobody is their uploader, so they are opened only through the design.
    const keep = (name: string, bytes: Buffer, contentType: string) =>
      storeGeneratedFile(deps, tx, ctx.orgId, { name, bytes, contentType, userId: null });
    const fileName = `${row.name.replace(/[^\w -]+/g, '').trim() || 'design'} ${number}`;
    const view = build?.ok ? await keep(`${fileName}.glb`, build.view, VIEW_MIME) : null;
    const step = build?.ok ? await keep(`${fileName}.step`, build.step, STEP_MIME) : null;
    const [made] = await tx
      .insert(designProposals)
      .values({
        orgId: ctx.orgId,
        designId: id,
        number,
        kind: body.kind,
        title: body.title,
        sizes: checked.sizes,
        steps: body.steps,
        solid: solved.steps,
        dimensions: numbers.dimensions,
        leftOut: body.kind === 'part' ? body.leftOut : [],
        facts: build?.ok ? build.facts : null,
        viewFileId: view?.id ?? null,
        stepFileId: step?.id ?? null,
        viaAi: ctx.viaAi,
        createdBy: actor.userId,
      })
      .returning();
    await tx.update(designs).set({ updatedAt: deps.now() }).where(eq(designs.id, id));
    log.audit({
      action: 'design.proposed',
      recordType: 'design',
      recordId: id,
      after: {
        number,
        kind: body.kind,
        title: body.title,
        sizes: checked.sizes,
        steps: body.steps,
      },
    });
    return {
      proposal: presentProposal(made!, new Map([[actor.userId, actor.name]])),
      same: false,
      problems: [],
      roundedAt: build?.ok ? roundedPlaces(solved.steps, build.rounded) : [],
      picture: build?.ok ? (build.picture?.toString('base64') ?? null) : null,
    };
  });
}

async function requireProposal(ex: Executor, designId: string, number: number) {
  const [row] = await ex
    .select()
    .from(designProposals)
    .where(and(eq(designProposals.designId, designId), eq(designProposals.number, number)));
  if (!row) throw notFound('proposal');
  return row;
}

const proposalNames = (ex: Executor, orgId: string, row: ProposalRow) =>
  namesOf(ex, orgId, peopleOf(row));

export async function getProposal(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  id: string,
  number: number,
): Promise<DesignProposal> {
  await open(deps.db, ctx, actor, id, 'designs.read');
  const row = await requireProposal(deps.db, id, number);
  return presentProposal(row, await proposalNames(deps.db, ctx.orgId, row));
}

/** The designer stands behind sizes that were only read off a view or proposed. */
export async function confirmSizes(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  id: string,
  number: number,
  sizeNames: string[],
): Promise<DesignProposal> {
  await open(deps.db, ctx, actor, id, 'designs.write');
  return change(deps.db, ctx, async (tx, log) => {
    await tx.select().from(designs).where(eq(designs.id, id)).for('update');
    const row = await requireProposal(tx, id, number);
    const unknown = sizeNames.find((n) => !row.sizes.some((s) => s.name === n && s.value !== null));
    if (unknown) throw validationFailed(`There is no size “${unknown}” to confirm.`, 'names');
    const sizes = row.sizes.map((s) =>
      sizeNames.includes(s.name) ? { ...s, confirmed: true } : s,
    );
    const [updated] = await tx
      .update(designProposals)
      .set({ sizes })
      .where(eq(designProposals.id, row.id))
      .returning();
    log.audit({
      action: 'design.sizes_confirmed',
      recordType: 'design',
      recordId: id,
      after: {
        number,
        sizes: sizes
          .filter((s) => sizeNames.includes(s.name))
          .map((s) => ({ name: s.name, value: s.value })),
      },
    });
    return presentProposal(updated!, await proposalNames(tx, ctx.orgId, updated!));
  });
}

async function linkOf(deps: AppDeps, orgId: string, fileId: string | null | undefined) {
  if (!fileId) return null;
  const [file] = await findFiles(deps.db, orgId, [fileId]);
  return file ? linkTo(deps, file) : null;
}

export async function proposalLinks(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  id: string,
  number: number,
) {
  await open(deps.db, ctx, actor, id, 'designs.read');
  const row = await requireProposal(deps.db, id, number);
  return {
    view: await linkOf(deps, ctx.orgId, row.viewFileId),
    step: await linkOf(deps, ctx.orgId, row.stepFileId),
  };
}

/** What SolidWorks measured. The last build counts: a designer may build a proposal again. */
export async function reportBuild(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  id: string,
  number: number,
  facts: NonNullable<ProposalRow['built']>['facts'],
): Promise<DesignProposal> {
  await open(deps.db, ctx, actor, id, 'designs.write');
  return change(deps.db, ctx, async (tx, log) => {
    const row = await requireProposal(tx, id, number);
    const built = { at: deps.now().toISOString(), by: actor.userId, facts };
    const [updated] = await tx
      .update(designProposals)
      .set({ built, refused: null })
      .where(eq(designProposals.id, row.id))
      .returning();
    log.audit({
      action: 'design.built',
      recordType: 'design',
      recordId: id,
      after: { number, facts, differences: row.facts ? buildDifferences(row.facts, facts) : null },
    });
    return presentProposal(updated!, await proposalNames(tx, ctx.orgId, updated!));
  });
}

/**
 * SolidWorks could not make a proposal (docs/ai-issues.md, R11). It is kept with the proposal, so
 * the assistant knows it when it is asked to put the part right, and so does whoever looks later.
 */
export async function reportRefusal(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  id: string,
  number: number,
  what: string,
): Promise<DesignProposal> {
  await open(deps.db, ctx, actor, id, 'designs.write');
  return change(deps.db, ctx, async (tx, log) => {
    const row = await requireProposal(tx, id, number);
    const refused = { at: deps.now().toISOString(), by: actor.userId, what };
    const [updated] = await tx
      .update(designProposals)
      .set({ refused })
      .where(eq(designProposals.id, row.id))
      .returning();
    log.audit({
      action: 'design.refused',
      recordType: 'design',
      recordId: id,
      after: { number, what },
    });
    return presentProposal(updated!, await proposalNames(tx, ctx.orgId, updated!));
  });
}

type DrawingBody = EndpointBody<typeof readForDrawingEndpoint>;

/** A part whose drawing is asked for: one COAL built, or the open one, sent to be read and dropped. */
async function partToDraw(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  id: string,
  body: DrawingBody,
): Promise<{ step: Buffer; built: ProposalRow | null }> {
  if ('fileId' in body) {
    const { row, bytes } = await takeUpload(deps, ctx, actor, body.fileId);
    if (row.mimeType !== STEP_MIME) {
      throw validationFailed(`${row.name} is not a STEP file.`, 'fileId');
    }
    return { step: bytes, built: null };
  }
  const row = await requireProposal(deps.db, id, body.proposal);
  const [file] = row.stepFileId ? await findFiles(deps.db, ctx.orgId, [row.stepFileId]) : [];
  if (!file) throw validationFailed('That proposal is not a whole part.', 'proposal');
  return { step: await readFileBytes(deps, file), built: row };
}

/**
 * A part, read for its 2D drawing (docs/drawings.md): what it is made of, and the lines of its views.
 * The page works the drawing out from it by rules, again for each thing the designer says. Kept nowhere.
 */
export async function readForDrawing(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  id: string,
  body: DrawingBody,
): Promise<EndpointOutput<typeof readForDrawingEndpoint>> {
  await open(deps.db, ctx, actor, id, 'designs.write');
  const { step, built } = await partToDraw(deps, ctx, actor, id, body);
  const read = await deps.designs.read(step, viewsToDraw);
  if (!read) {
    throw new AppError(503, 'DRAWING_FAILED', 'COAL could not make a drawing of this part.');
  }
  const { shape, seen } = read;
  const threads = built ? threadsOf(built.solid, shape) : 'threads' in body && body.threads;
  return { shape, seen, threads };
}

/** What the designer said for the drawing: for the next time it is made. Nothing COAL worked out is in it. */
export async function keepDrawingNotes(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  id: string,
  drawing: DrawingNotes,
): Promise<DrawingNotes> {
  await open(deps.db, ctx, actor, id, 'designs.write');
  return change(deps.db, ctx, async (tx, log) => {
    const [before] = await tx.select().from(designs).where(eq(designs.id, id)).for('update');
    await tx.update(designs).set({ drawing }).where(eq(designs.id, id));
    log.audit({
      action: 'design.drawing_said',
      recordType: 'design',
      recordId: id,
      before: { drawing: before!.drawing },
      after: { drawing },
    });
    return drawing;
  });
}

/** Whether a file is the kind its place in a version says. */
function fits(role: DesignFileRole, file: FileRow): boolean {
  const extension = fileExtension(file.name);
  if (role === 'native') return extension in DESIGN_UPLOAD_TYPES;
  if (role === 'step') return file.mimeType === STEP_MIME;
  if (role === 'drawing') return file.mimeType === 'application/pdf';
  return file.mimeType.startsWith('image/');
}

export async function saveVersion(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  id: string,
  body: EndpointBody<typeof saveDesignVersion>,
): Promise<DesignVersion> {
  await open(deps.db, ctx, actor, id, 'designs.write');
  if (!body.files.some((f) => f.role === 'native' || f.role === 'step')) {
    throw validationFailed('A version holds at least the part itself.', 'files');
  }
  if (new Set(body.files.map((f) => f.fileId)).size < body.files.length) {
    throw validationFailed('A file is listed twice.', 'files');
  }
  if (body.files.filter((f) => f.role === 'step').length > 1) {
    throw validationFailed('A version has one STEP file.', 'files');
  }
  if (body.proposal !== undefined) await requireProposal(deps.db, id, body.proposal);
  return change(deps.db, ctx, async (tx, log) => {
    for (const [i, f] of body.files.entries()) {
      const file = await assertUsableEvidence(tx, ctx.orgId, actor, f.fileId, `files.${i}.fileId`);
      if (!fits(f.role, file)) {
        throw validationFailed(`${file.name} is not that kind of file.`, `files.${i}.role`);
      }
    }
    await tx.select().from(designs).where(eq(designs.id, id)).for('update');
    const [last] = await versionsOf(tx, id).limit(1);
    const versionNo = (last?.versionNo ?? 0) + 1;
    const [version] = await tx
      .insert(designVersions)
      .values({
        orgId: ctx.orgId,
        designId: id,
        versionNo,
        note: body.note,
        proposal: body.proposal ?? null,
        createdBy: actor.userId,
      })
      .returning();
    await tx
      .insert(designVersionFiles)
      .values(body.files.map((f) => ({ versionId: version!.id, fileId: f.fileId, role: f.role })));
    await tx.update(designs).set({ updatedAt: deps.now() }).where(eq(designs.id, id));
    log.audit({
      action: 'design.version_saved',
      recordType: 'design',
      recordId: id,
      after: { versionNo, note: body.note, files: body.files },
    });
    const names = new Map([[actor.userId, actor.name]]);
    return (await presentVersions(tx, ctx.orgId, [version!], names))[0]!;
  });
}

export async function versionLinks(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  id: string,
  versionNo: number,
) {
  const { scope } = await open(deps.db, ctx, actor, id, 'designs.read');
  const [version] = await versionsOf(deps.db, id).then((rows) =>
    rows.filter((r) => r.versionNo === versionNo),
  );
  if (!version) throw notFound('version');
  const held = await deps.db
    .select()
    .from(designVersionFiles)
    .where(eq(designVersionFiles.versionId, version.id));
  const mayOpen = canAccess('designs.write', actor, scope).allowed;
  const files = new Map(
    (
      await findFiles(
        deps.db,
        ctx.orgId,
        held.map((h) => h.fileId),
      )
    ).map((f) => [f.id, f]),
  );
  const step = held.find((h) => h.role === 'step');
  const [view] = step ? await snapshotsOf(deps.db, ctx.orgId, [step.fileId]) : [];
  const links = [];
  for (const h of held) {
    const file = files.get(h.fileId);
    // The SolidWorks files themselves only for the people who design (S22).
    if (!file || (h.role === 'native' && !mayOpen)) continue;
    links.push({ id: file.id, role: h.role, name: file.name, link: await linkTo(deps, file) });
  }
  return { view: await linkOf(deps, ctx.orgId, view?.modelFileId), files: links };
}

/** The STEP files saved versions hold, so each gets its 3D view as a document's does. */
export async function stepFilesOfDesigns(ex: Executor, orgId: string): Promise<string[]> {
  const rows = await ex
    .selectDistinct({ fileId: designVersionFiles.fileId })
    .from(designVersionFiles)
    .innerJoin(designVersions, eq(designVersions.id, designVersionFiles.versionId))
    .where(and(eq(designVersions.orgId, orgId), eq(designVersionFiles.role, 'step')));
  return rows.map((r) => r.fileId);
}
