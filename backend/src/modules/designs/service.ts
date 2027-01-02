import {
  buildDifferences,
  circleOf,
  DESIGN_UPLOAD_TYPES,
  DesignBrief,
  fileExtension,
  mm,
  needsConfirming,
  partWith,
  PLANE_AXES,
  roundedPlaces,
  NEW_DESIGN,
  solveDesign,
  solveDimensions,
  STEP_MIME,
  stepsInWords,
  threadsCut,
  marksFromBefore,
  threadsOf,
  ownCores,
  straightInLocking,
  thinCores,
  threadOf,
  untrueSources,
  viewFrom,
  viewsToDraw,
  understood,
  type Design,
  type DesignFacts,
  type DesignFileRole,
  type DesignProblem,
  type DesignProposal,
  type DesignSize,
  type DesignStep,
  type DesignSummary,
  type DesignVersion,
  type DrawingNotes,
  type EndpointBody,
  type EndpointOutput,
  type MarkedWhy,
  type Place,
  type proposeDesign,
  type ProposeResult,
  type readForDrawing as readForDrawingEndpoint,
  type reportDesignBuild,
  type saveDesignVersion,
  type SolidStep,
  type ThreadFacts,
  type ThreadToCut,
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
import { isSpiralOfAThread } from './left-out';
import { designProposals, designs, designVersionFiles, designVersions } from './tables';

/**
 * The designs of a project (docs/solidworks.md): each with its brief, the sizes found of the
 * product it starts from, what was proposed, and the designer's saved files. A design is a working
 * copy: nothing here is a document, and nothing here is handed in or signed.
 */

type DesignRow = typeof designs.$inferSelect;
type ProposalRow = typeof designProposals.$inferSelect;
type VersionRow = typeof designVersions.$inferSelect;
type Built = NonNullable<ProposalRow['built']>;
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

/** Why a thread is only marked that COAL can still cut: it had no time for it, or nobody told it the form. */
const WAITS_TO_BE_CUT: readonly MarkedWhy[] = ['late', 'no_form'];

/**
 * What a part still leaves out. Once COAL has cut all of its threads their spiral is there, and a designer
 * who read that line would cut it again. Nor is it so while COAL can still cut them, as in a part from before it cut
 * any: what to do about those is said beside the part. In doubt a line stays: nobody looks for what is in no list.
 */
function stillLeftOut({ leftOut, solid, facts }: ProposalRow): string[] {
  const told = facts?.threads;
  const own = solid.flatMap((s) => threadOf(s) ?? []);
  const isGone = told
    ? told.length > 0 && told.every((t) => t.cut || WAITS_TO_BE_CUT.includes(t.why))
    : own.length > 0 && own.every((t) => t.onlyMark !== 'asked');
  return isGone ? leftOut.filter((what) => !isSpiralOfAThread(what)) : leftOut;
}

/**
 * SolidWorks' part beside COAL's. A thread that it could only mark is named, and makes no difference: the
 * part is held to COAL's with only the same threads cut.
 */
function compared(coal: DesignFacts, { facts, threads = [] }: Built) {
  return {
    differences: buildDifferences(partWith(coal, threads), facts),
    onlyMarked: threadsCut(coal)
      .map((t) => t.name)
      .filter((name) => !threads.includes(name)),
  };
}

const presentProposal = (row: ProposalRow, names: Names): DesignProposal => ({
  number: row.number,
  kind: row.kind,
  title: row.title,
  sizes: row.sizes,
  steps: row.steps,
  solid: row.solid,
  dimensions: row.dimensions,
  words: [
    ...stepsInWords(row.solid, row.facts?.threads),
    ...row.dimensions.map((d) => `Set ${d.dimension} to ${mm(d.to)}`),
  ],
  leftOut: stillLeftOut(row),
  facts: row.facts,
  built: row.built && {
    at: row.built.at,
    by: person(names, row.built.by),
    facts: row.built.facts,
    bridge: row.built.bridge ?? null,
    untried: row.built.untried ?? [],
    notes: row.built.notes ?? [],
    ...(row.facts ? compared(row.facts, row.built) : { differences: [], onlyMarked: [] }),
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

/** The last whole part of a design; `byAssistant`: the last one that the assistant made. */
const latestPart = async (
  ex: Executor,
  designId: string,
  byAssistant = false,
): Promise<ProposalRow | undefined> => {
  const [row] = await ex
    .select()
    .from(designProposals)
    .where(
      and(
        eq(designProposals.designId, designId),
        eq(designProposals.kind, 'part'),
        byAssistant ? eq(designProposals.viaAi, true) : undefined,
      ),
    )
    .orderBy(desc(designProposals.number))
    .limit(1);
  return row;
};

/**
 * What the designer has before them now: the last part or change that was proposed, with what became of its
 * threads. `part`: the last whole part, which stands behind a change to the open one. What the designer settled of it,
 * such as the core of a thread, still holds. `askedAt`: when the assistant made its own last one, if it did. A person
 * only changes the sizes of a part, so what they have asked for since then isn't in it, whoever made the last one.
 */
export async function lastProposed(ex: Executor, designId: string) {
  const [last] = await proposalsOf(ex, designId).limit(1);
  if (!last) return null;
  const part = last.kind === 'part' ? last : await latestPart(ex, designId);
  const made = part?.viaAi === false ? await latestPart(ex, designId, true) : part;
  return {
    kind: last.kind,
    solid: last.solid,
    built: !!last.built,
    refused: !!last.refused,
    threads: last.facts?.threads ?? [],
    dimensions: last.dimensions,
    part: part ? { number: part.number, solid: part.solid, askedAt: made?.createdAt } : null,
  };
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

/** The sizes of a part with the numbers a person typed over them: those they gave, and they stand behind them. */
const sizesFromPerson = (sizes: DesignSize[], typed: readonly DesignSize[]): DesignSize[] => {
  const values = new Map(typed.map((s) => [s.name, s.value]));
  return sizes.map((s) => {
    const value = values.get(s.name) ?? s.value;
    return value === s.value ? s : { ...s, value, source: 'given', from: '', confirmed: true };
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

/**
 * What of a step is no part of its shape: which sizes its numbers are, and what ties its sketches down in SolidWorks.
 * All of it follows from the formulas, and after an update COAL may write it in another way.
 */
const NO_SHAPE = ['names', 'sketch', 'top', 'stands', 'links', 'loose'];

/** Steps as they shape the part, whatever each is called and in whatever order it was stored. */
export function shapeOf(steps: readonly SolidStep[]): string {
  const names = new Map(steps.map((s, i) => [s.name, `#${i}`]));
  const unnamed: unknown = JSON.parse(JSON.stringify(steps), (key, value: unknown) => {
    if (NO_SHAPE.includes(key)) return undefined;
    return typeof value === 'string' ? (names.get(value) ?? value) : value;
  });
  return canonicalJson(unnamed);
}

/** The formulas a part is told by. With other ones the same shape follows its sizes in another way. */
const formulasOf = (steps: DesignStep[]): string =>
  (canonicalJson(steps).match(/"=[^"]*"/g) ?? []).join().replaceAll(' ', '');

/**
 * Whether the nose of a part can be missing in its STEP file: it was, where an arc comes to a point on the axis it is
 * turned round, until COAL read each file back. A ball ends there too, with its middle on the axis, and was always right.
 */
function canLackItsNose({ solid, facts }: ProposalRow): boolean {
  if (facts?.isFileSound) return false;
  return solid.some((s) => {
    if (s.do !== 'spin' && s.do !== 'groove') return false;
    const across = s.axis === PLANE_AXES[s.plane].first ? 1 : 0;
    const isOnAxis = (p: Place) => Math.abs(p[across]) < 1e-4;
    const isPointed = ([from, through, to]: [Place, Place, Place]) =>
      (isOnAxis(from) || isOnAxis(to)) && !isOnAxis(circleOf([from, through, to]).middle);
    return s.pieces?.some((p) => 'arc' in p && isPointed(p.arc));
  });
}

/**
 * The part that stands already was sent once more (docs/ai-issues.md, R15). It is no new proposal:
 * the designer has it before them, and may have built it. What is new are only words about it. A size
 * they have meanwhile written themselves is theirs from now on, and needs no more checking. And where COAL has just tried
 * to cut its threads (`tried`), it is known why the others aren't cut: of a part from before it cut any nobody knew.
 */
async function sameAgain(
  deps: AppDeps,
  ctx: RequestContext,
  id: string,
  part: ProposalRow,
  sent: { sizes: DesignSize[]; leftOut: string[] },
  tried: readonly ThreadFacts[] = [],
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
  const { facts } = part;
  const whyNow = (t: ThreadFacts) => tried.find((now) => now.name === t.name && !now.cut) ?? t;
  const threads = (facts?.threads ?? tried).map((t) => (t.cut ? t : whyNow(t)));
  const isMoreKnown = tried.length > 0 && canonicalJson(threads) !== canonicalJson(facts?.threads);
  const isNews =
    isMoreKnown || canonicalJson([sizes, leftOut]) !== canonicalJson([part.sizes, part.leftOut]);
  const row = !isNews
    ? part
    : await change(deps.db, ctx, async (tx, log) => {
        const [updated] = await tx
          .update(designProposals)
          .set({ sizes, leftOut, ...(facts && isMoreKnown && { facts: { ...facts, threads } }) })
          .where(eq(designProposals.id, part.id))
          .returning();
        log.audit({
          action: 'design.proposal_noted',
          recordType: 'design',
          recordId: id,
          before: { number: part.number, sizes: part.sizes, leftOut: part.leftOut },
          after: { number: part.number, sizes, leftOut, ...(isMoreKnown && { threads }) },
        });
        return updated!;
      });
  return {
    proposal: presentProposal(row, await proposalNames(deps.db, ctx.orgId, row)),
    same: true,
    problems: [],
    roundedAt: [],
    goesThrough: [],
    picture: null,
  };
}

/** Why a thread is only marked though nothing in the part is wrong: COAL had no time for it, or did not get it right. */
const MAY_BE_CUT_YET: readonly MarkedWhy[] = ['late', 'failed'];

const NO_SUCH_SIDE: DesignProblem = {
  step: null,
  code: 'no_such_side',
  detail:
    'The faces in view must each look along another direction (X, Y or Z), and up must not be towards the viewer.',
};

/**
 * A person had an older part before them than the one that stands, or COAL made another one while it was at theirs. Made
 * from the older one, theirs would undo the newer. Whoever only had its threads cut has no change to make there.
 */
const changedMeanwhile = (isSizeChanged: boolean): DesignProblem => ({
  step: null,
  code: 'overtaken',
  detail: `The part was changed meanwhile. Look at the new one${isSizeChanged ? ', and change the size there' : ''}.`,
});

/** The same from a page from before an update. It doesn't say which part it shows, but not the one that stands. */
const OLD_PAGE: DesignProblem = {
  step: null,
  code: 'old_page',
  detail: 'COAL was updated. Close the COAL panel, open it again, and change the size there.',
};

/** What every page knows of the part it shows, whatever else of it is dropped there: the names of its steps and sizes. */
const namesIn = ({ steps, sizes }: { steps: DesignStep[]; sizes: DesignSize[] }): string =>
  canonicalJson([steps.map((s) => [s.do, s.name]), sizes.map((s) => s.name)]);

/**
 * The same for the assistant, which thinks for half a minute and more: another part stands than the last one it has
 * seen. Made from that, its own would put back what the designer changed meanwhile, and nobody would hear of it.
 */
const OVERTAKEN: DesignProblem = {
  step: null,
  code: 'overtaken',
  detail: 'The part was changed meanwhile, so this one was not kept.',
  help: 'Call read_design, and send the whole part as it is now, with your change in it.',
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
  const asked = deps.now();
  const { row } = await open(deps.db, ctx, actor, id, 'designs.write');
  const part = await latestPart(deps.db, id);
  const refuse = (problems: DesignProblem[]) => ({
    proposal: null,
    same: false,
    problems,
    roundedAt: [],
    goesThrough: [],
    picture: null,
  });

  /** The part that this one was made from: which the person had before them, or the assistant had seen. */
  const from = sent.kind === 'part' ? sent.from : undefined;
  /** Another stands. Of a page from before an update nobody knows what it shows, but only what was asked for later. */
  const isOvertakenBy = (now?: ProposalRow) =>
    from === undefined ? !!now && now.createdAt > asked : (now?.number ?? null) !== from;

  // A person changes the sizes of a part and never its steps, so those are taken from the part they had. A page from
  // before an update drops every word it doesn't know: a left-handed thread came back right-handed, and nobody was told.
  // Only the first part of a design is taken as it is sent.
  const isTheirs = !ctx.viaAi && sent.kind === 'part';
  const had = isTheirs ? (from ? await requireProposal(deps.db, id, from) : part) : undefined;
  const theirSizes = had && sizesFromPerson(had.sizes, sent.sizes);
  const isSizeChanged = !!theirSizes?.some((s, i) => s !== had?.sizes[i]);
  const overtaken = ctx.viaAi ? OVERTAKEN : changedMeanwhile(isSizeChanged);
  if (from !== undefined && isOvertakenBy(part)) return refuse([overtaken]);
  if (had && from === undefined && namesIn(had) !== namesIn(sent)) return refuse([OLD_PAGE]);

  const body = had
    ? { ...sent, steps: had.steps, leftOut: had.leftOut }
    : ctx.viaAi && sent.kind === 'part'
      ? understood(sent)
      : sent;
  const known = [...row.found, ...(part?.sizes ?? [])];
  const checked = ctx.viaAi
    ? sizesFromAi(ctx, body.sizes, known)
    : { sizes: theirSizes ?? body.sizes, problems: [] };

  const solved = solveDesign(
    { sizes: checked.sizes, steps: body.steps },
    { onOpenPart: body.kind === 'change', byPerson: !ctx.viaAi },
  );
  const numbers = solveDimensions(checked.sizes, body.kind === 'change' ? body.dimensions : []);
  const look = body.kind === 'part' && body.look ? viewFrom(body.look) : undefined;
  const leftOut = body.kind === 'part' ? body.leftOut : [];
  const { said = '', since = said } = ctx.aiChat?.grounding ?? {};
  const standing = part && { solid: part.solid, since };
  const whole = { sizes: checked.sizes, steps: body.steps, solid: solved.ok ? solved.steps : [] };
  const problems = [
    ...checked.problems,
    ...(solved.ok ? [] : solved.problems),
    // What a person made of a part is theirs. The assistant is asked about each of these once in a reply.
    ...(solved.ok && ctx.viaAi
      ? [
          ...straightInLocking(solved.steps, { said, title: body.title, leftOut }, standing),
          ...thinCores(whole, said, standing),
        ].filter(({ code }) => !body.told.some((doubt) => doubt === code))
      : []),
    ...numbers.problems,
    ...(look === null ? [NO_SUCH_SIDE] : []),
  ];
  if (problems.length > 0 || !solved.ok) return refuse(problems);
  if (solved.steps.length + numbers.dimensions.length === 0) {
    return refuse([{ step: null, code: 'nothing', detail: 'It changes nothing.' }]);
  }

  // The core of another screw goes by the same name, and can have the same number: nobody has checked it for this one.
  const unchecked = ctx.viaAi ? ownCores(whole, said, standing).flatMap((c) => c.sizes) : [];
  const sizes = checked.sizes.map((s) => (unchecked.includes(s.name) ? { ...s, confirmed: false } : s)); // prettier-ignore

  /**
   * The part that stands, where just that one was sent. A size that a person changed is new, whatever it shapes. One whose
   * STEP file can be wrong is made anew.
   */
  const same =
    body.kind === 'part' &&
    part &&
    !isSizeChanged &&
    shapeOf(part.solid) === shapeOf(solved.steps) &&
    formulasOf(part.steps) === formulasOf(body.steps) &&
    !canLackItsNose(part)
      ? part
      : null;
  const itsThreads = same?.facts?.threads;
  // Of one from before COAL cut threads nobody knows yet what becomes of them.
  const areThreadsDone =
    itsThreads?.every((t) => t.cut || !MAY_BE_CUT_YET.includes(t.why)) ??
    solved.threads.length === 0;
  const asItStands = (was: ProposalRow, tried?: ThreadFacts[]) =>
    sameAgain(deps, ctx, id, was, { sizes, leftOut }, tried);
  // A person sends it once more to have its threads cut.
  if (same && areThreadsDone && (ctx.viaAi || itsThreads?.length)) return asItStands(same);

  const buildWith = (threads: ThreadToCut[]) =>
    deps.designs.build(solved.steps, look ?? undefined, solved.reaches, threads, actor.userId);
  // Only SolidWorks can build onto a part it has open; a whole part COAL builds itself first.
  let build = body.kind === 'part' ? await buildWith(solved.threads) : null;
  // Until COAL cut threads each was a mark, and could be told loosely: on either of two posts, or longer than its shaft. A
  // person who changes a size of such a part has no box to tell it better. So the part stands as it did, with its threads
  // marked and nothing said of them. Only to have them cut is refused.
  const wrongAt = build && !build.ok ? build.problem?.step : null;
  const staysMarked =
    isSizeChanged && !had?.facts?.threads && solved.threads.some((t) => t.step === wrongAt);
  if (staysMarked) build = await buildWith([]);
  if (build && !build.ok) {
    if (build.problem) return refuse([build.problem]);
    throw new AppError(
      503,
      'DESIGN_BUILD_FAILED',
      'COAL could not build the part just now. Try again in a moment.',
    );
  }
  // Sent once more, a part is a new one only when more of its threads are cut. Else they keep the one they have: they may
  // have built it, and nothing about it is new.
  if (same && build && !areThreadsDone) {
    const areMoreCut = threadsCut(build.facts).length > threadsCut(same.facts ?? {}).length;
    if (!areMoreCut) {
      const now = await latestPart(deps.db, id);
      return now?.number === same.number ? asItStands(now, build.facts.threads) : refuse([overtaken]); // prettier-ignore
    }
  }

  return change(deps.db, ctx, async (tx, log) => {
    await tx.select().from(designs).where(eq(designs.id, id)).for('update');
    // A change to the open part is no newer part, and is itself overtaken by none.
    if (build && isOvertakenBy(await latestPart(tx, id))) return refuse([overtaken]);
    const [last] = await proposalsOf(tx, id).limit(1);
    const number = (last?.number ?? 0) + 1;
    // Nobody is their uploader, so they are opened only through the design.
    const keep = (name: string, bytes: Buffer, contentType: string) =>
      storeGeneratedFile(deps, tx, ctx.orgId, { name, bytes, contentType, userId: null });
    const fileName = `${row.name.replace(/[^\w -]+/g, '').trim() || 'design'} ${number}`;
    const view = build?.ok ? await keep(`${fileName}.glb`, build.view, VIEW_MIME) : null;
    const step = build?.ok ? await keep(`${fileName}.step`, build.step, STEP_MIME) : null;
    const plain =
      build?.ok && build.plain
        ? await keep(`${fileName}, threads marked.step`, build.plain, STEP_MIME)
        : null;
    const [made] = await tx
      .insert(designProposals)
      .values({
        orgId: ctx.orgId,
        designId: id,
        number,
        kind: body.kind,
        title: body.title,
        sizes,
        steps: body.steps,
        solid: solved.steps,
        dimensions: numbers.dimensions,
        leftOut,
        facts: build?.ok ? { ...build.facts, ...(staysMarked && { threads: undefined }) } : null,
        viewFileId: view?.id ?? null,
        stepFileId: step?.id ?? null,
        plainStepFileId: plain?.id ?? null,
        viaAi: ctx.viaAi,
        createdBy: actor.userId,
        createdAt: asked,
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
        sizes,
        steps: body.steps,
      },
    });
    return {
      proposal: presentProposal(made!, new Map([[actor.userId, actor.name]])),
      same: false,
      problems: [],
      roundedAt: build?.ok ? roundedPlaces(solved.steps, build.rounded) : [],
      goesThrough: build?.ok ? build.through : [],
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

/**
 * What SolidWorks measured, and which threads it cut. The last build counts: a designer may build a
 * proposal again.
 */
export async function reportBuild(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  id: string,
  number: number,
  { facts, threads, bridge, untried, notes }: EndpointBody<typeof reportDesignBuild>,
): Promise<DesignProposal> {
  await open(deps.db, ctx, actor, id, 'designs.write');
  return change(deps.db, ctx, async (tx, log) => {
    const row = await requireProposal(tx, id, number);
    const said = { ...(untried.length > 0 && { untried }), ...(notes.length > 0 && { notes }) };
    const told = { facts, threads, ...(bridge && { bridge }), ...said };
    const built = { at: deps.now().toISOString(), by: actor.userId, ...told };
    const [updated] = await tx
      .update(designProposals)
      .set({ built, refused: null })
      .where(eq(designProposals.id, row.id))
      .returning();
    log.audit({
      action: 'design.built',
      recordType: 'design',
      recordId: id,
      after: { number, ...told, ...(row.facts && compared(row.facts, built)) },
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

/**
 * A part whose drawing is asked for: one COAL built, or the open one, sent to be read and dropped. One
 * COAL built is read as it was before its threads were cut: its steps say what each is called.
 */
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
  const fileId = row.plainStepFileId ?? row.stepFileId;
  const [file] = fileId ? await findFiles(deps.db, ctx.orgId, [fileId]) : [];
  if (!file) throw validationFailed('That proposal is not a whole part.', 'proposal');
  return { step: await readFileBytes(deps, file), built: row };
}

/**
 * The threads marked on the open part: its own ones as long as its steps say, where COAL built it before it cut any. What
 * became of those can be known since (`sameAgain`), but such a part was never read back.
 */
async function threadsMarked(
  ex: Executor,
  id: string,
  { threads, builtFrom }: Extract<DrawingBody, { fileId: string }>,
) {
  if (!Array.isArray(threads) || builtFrom === undefined) return threads;
  const { facts, solid } = await requireProposal(ex, id, builtFrom);
  const isFromBefore = facts && !(facts.threads && facts.isFileSound);
  return isFromBefore ? marksFromBefore(threads, solid) : threads;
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
  const read = await deps.designs.read(step, viewsToDraw, actor.userId);
  if (!read) {
    throw new AppError(503, 'DRAWING_FAILED', 'COAL could not make a drawing of this part.');
  }
  const { shape, seen } = read;
  const threads = built
    ? threadsOf(built.solid, shape, built.facts?.threads)
    : 'fileId' in body && (await threadsMarked(deps.db, id, body));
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
