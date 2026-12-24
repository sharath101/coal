import type { PermissionKey } from '@coal/shared';
import type { Actor } from '../../core/http/context';
import { ROLES, positionSeed } from '../org/catalogue';
import {
  handsOut,
  inLineBelow,
  inRnd,
  isAboveOnChart,
  leadPositionOfRole,
  positionAbove,
  type Placed,
} from '../org/chart';

/**
 * The one permission module (docs/roles-and-access.md#how-access-is-enforced).
 * Every endpoint's permission has a rule here, checked by the type below, and an entry in
 * the test table in permissions.test.ts.
 */
export type Decision =
  { allowed: true } | { allowed: false; code: 'NOT_SIGNED_IN' | 'NOT_ALLOWED'; whoCan: string[] };

export interface FileResource {
  uploadedBy: string | null;
  /** A record the person may see holds this file: a document version, an attachment, a template. */
  viaRecord?: boolean;
}

/** Whose project it is: its product line and its team. */
export interface Scope {
  productLineId: string | null;
  memberIds: string[];
}

/** A project, and the roles that may act on it right now (worked out from the route and its state). */
export interface RoleScope extends Scope {
  /** Role keys, or `team` for the project team. */
  roles: string[];
}

export interface TaskResource {
  assigneeId: string | null;
  queueRole: string | null;
  /** Who gave it or asked for it. */
  assignedBy?: string | null;
}

/** A queued task, with the product line of the project it belongs to (empty outside a project). */
export interface ClaimResource extends TaskResource {
  kind: string;
  productLineId: string | null;
}

/** A task as the rule on handing work out sees it, with the product line of its project (P164). */
export interface AssignResource {
  kind: string;
  /** The role the work is for. */
  roleKey: string | null;
  /** Its step's row, for work the route made. */
  runStepId: string | null;
  assigneeId: string | null;
  productLineId: string | null;
}

/** A task being opened: whoever hands it out reads it too, when the caller says what it is. */
export type ReadableTask = TaskResource & Partial<AssignResource>;

interface Rule<R> {
  /** Checked before the handler runs, without the record. */
  endpoint: (actor: Actor | null) => Decision;
  /** Checked once the record is loaded. */
  resource?: (actor: Actor, resource: R) => Decision;
}

const allow: Decision = { allowed: true };
const deny = (...whoCan: string[]): Decision => ({ allowed: false, code: 'NOT_ALLOWED', whoCan });

const notSignedIn: Decision = {
  allowed: false,
  code: 'NOT_SIGNED_IN',
  whoCan: ['Anyone signed in'],
};

/**
 * The admin sets COAL up for the people who use it, and sees none of what it holds (P149,
 * docs/roles-and-access.md#the-admin).
 */
const isAdmin = (actor: Actor): boolean => actor.roleKey === 'admin';

const anyone = (): Decision => allow;

/** Any session, the admin's too. Only for knowing who I am and signing out. */
const anySession = (actor: Actor | null): Decision => (actor ? allow : notSignedIn);

/**
 * Someone signed in to work in COAL: any session but the admin's. Every rule built on this
 * refuses the admin, so a new endpoint does too unless its rule says otherwise.
 */
const signedIn = (actor: Actor | null): Decision => {
  if (!actor) return notSignedIn;
  return isAdmin(actor) ? deny('The people who work in COAL') : allow;
};

/**
 * The admin's test parts (P170, docs/designs.md#test-parts): the few endpoints the design panel
 * uses let the admin in too, and each one's record rule keeps the admin to parts that belong to no
 * project and to chats about them. Every other endpoint still refuses the admin (`signedIn`).
 */
const signedInOrTesting = (actor: Actor | null): Decision => (actor ? allow : notSignedIn);

/** What is about to be uploaded: a file for the assistant to read in a chat, or a design's own file. */
export interface NewUpload {
  forChat: boolean;
  forDesign: boolean;
}

/** The admin uploads only what a test part needs. */
export const mayUpload = (actor: Actor, upload: NewUpload): Decision =>
  !isAdmin(actor) || upload.forChat || upload.forDesign
    ? allow
    : deny('The people who work in COAL');

/** Only the person who uploaded a file may finish its upload. */
const uploaderOnly = (actor: Actor, file: FileResource): Decision =>
  actor.userId === file.uploadedBy ? allow : deny('The person who uploaded it');

/** The uploader, or anyone who may see a record that holds the file (docs/roles-and-access.md). */
const uploaderOrRecord = (actor: Actor, file: FileResource): Decision =>
  actor.userId === file.uploadedBy || file.viaRecord
    ? allow
    : deny('The person who uploaded it', 'People who can see the record it belongs to');

const ROLE_NAMES = new Map(ROLES.map((r) => [r.key, r.name]));
const roleNames = (keys: string[]) =>
  keys.map((k) => (k === 'team' ? 'The project team' : (ROLE_NAMES.get(k) ?? k)));

/** Demo only (P113): an admin is behind this session, because switching is on and they started it. */
const adminBehindSession = (actor: Actor | null): Decision => {
  if (!actor) return notSignedIn;
  return actor.switcherId ? allow : deny('The demo admin');
};

/**
 * Demo only (P113): the people who work in COAL, and an admin while switching is on, because the
 * switcher lists everyone from the chart. Without switching, the admin doesn't see the chart.
 */
const staffOrSwitcher = (actor: Actor | null): Decision => {
  if (!actor) return notSignedIn;
  return !isAdmin(actor) || actor.switcherId ? allow : deny('The people who work in COAL');
};

/** Endpoint rule: signed in, with one of these roles. */
const onlyRoles =
  (...keys: string[]) =>
  (actor: Actor | null): Decision => {
    if (!actor) return notSignedIn;
    return keys.includes(actor.roleKey) ? allow : deny(...roleNames(keys));
  };

/**
 * The roles that keep the Documents page (S6): they are told when the route changes, since a step
 * that is new has no documents until they add them.
 */
export const DOCUMENT_KEEPER_ROLES: readonly string[] = ['vp', 'rd_head'];

/**
 * The roles that act on any project. Only these can be asked to all sign a step: a holder of any
 * other role signs only on their own projects, so asking every holder would leave the step stuck.
 */
export const ANY_PROJECT_ROLES: readonly string[] = ['board', 'vp', 'rd_head'];

/**
 * Who may act within a project (docs/roles-and-access.md): the Board, the VP and the Head on any
 * project, a Lead on their product line's, everyone else on projects they are a team member of.
 */
export function inScope(actor: Actor, scope: Scope): boolean {
  if (ANY_PROJECT_ROLES.includes(actor.roleKey)) return true;
  if (scope.memberIds.includes(actor.userId)) return true;
  return (
    actor.roleKey === 'rd_lead' &&
    !!scope.productLineId &&
    actor.productLineId === scope.productLineId
  );
}

const inRoles = (actor: Actor, scope: RoleScope): Decision => {
  const roleOk =
    scope.roles.includes(actor.roleKey) ||
    (scope.roles.includes('team') && scope.memberIds.includes(actor.userId));
  if (!roleOk) return deny(...roleNames(scope.roles));
  return inScope(actor, scope) ? allow : deny('Members of this project');
};

/**
 * A document's writers: the roles that prepare it, and anyone who holds open work that asks them
 * to fill entries of it at that step (P141). The second still needs the project's scope, and may
 * save drafts only: creating and submitting the document stay with its preparers.
 */
export interface WriteScope extends RoleScope {
  /** The people asked to fill entries of this document, while their task is open. */
  fillerIds?: string[];
}

const mayWriteDocument = (actor: Actor, scope: WriteScope): Decision => {
  const byRole = inRoles(actor, scope);
  if (byRole.allowed) return byRole;
  return scope.fillerIds?.includes(actor.userId) && inScope(actor, scope) ? allow : byRole;
};

const ownTask = (actor: Actor, task: TaskResource): Decision =>
  task.assigneeId === actor.userId ? allow : deny('The person it is assigned to');

const queuedForMyRole = (actor: Actor, task: TaskResource): Decision =>
  task.assigneeId === null && task.queueRole === actor.roleKey
    ? allow
    : deny(...roleNames(task.queueRole ? [task.queueRole] : []));

/**
 * The role of work that a lead hands out (P164, docs/roles-and-access.md#who-gets-a-task): a
 * step's work for a role that has a lead on the org chart, and a corrective action nobody holds
 * yet (one that is held has words only its project may read). Null for anything else: a sign-off,
 * work given by hand, and the work of a role with no lead, which keeps its queue.
 */
export function handedOutRole(task: AssignResource): string | null {
  if (!task.roleKey || !leadPositionOfRole(task.roleKey)) return null;
  if (task.kind === 'work') return task.runStepId ? task.roleKey : null;
  return task.kind === 'corrective_action' && task.assigneeId === null ? task.roleKey : null;
}

/** The lead of a role, as a refusal names them. */
const whoHandsOut = (roleKey: string): string[] => {
  const lead = positionSeed(leadPositionOfRole(roleKey) ?? '');
  if (!lead) return [];
  return [
    `The ${lead.title}${lead.perProductLine ? ' of this product line' : ''}`,
    'The people above them on the org chart',
  ];
};

/**
 * A step's work is given to someone, or moved, by the lead of its role and by anyone above that
 * lead on the org chart, so work does not wait while a lead is away. Never by the Board.
 */
const mayAssign = (actor: Actor, task: AssignResource): Decision => {
  const role = handedOutRole(task);
  if (!role) return deny();
  return handsOut(actor, role, task.productLineId) ? allow : deny(...whoHandsOut(role));
};

/** Mine, waiting for my role, given or asked for by me, or waiting for me to give to someone. */
const taskReadable = (actor: Actor, task: ReadableTask): Decision => {
  if (task.assignedBy === actor.userId) return allow;
  const own = ownTask(actor, task);
  if (own.allowed) return own;
  const queued = queuedForMyRole(actor, task);
  if (queued.allowed || task.assigneeId !== null || task.kind === undefined) return queued;
  const assign = mayAssign(actor, {
    kind: task.kind,
    roleKey: task.roleKey ?? null,
    runStepId: task.runStepId ?? null,
    assigneeId: task.assigneeId,
    productLineId: task.productLineId ?? null,
  });
  return assign.allowed ? assign : queued;
};

/**
 * May this person read a task's words (its title, its text, what came back)? Whoever holds it and
 * whoever gave it, always; anyone else only as content of its project: people in the project's
 * scope, and the Board only at its checkpoints. Everyone else sees that the task exists, who has
 * it and its dates (docs/roles-and-access.md#tasks-given-at-a-step).
 */
export function taskWordsVisible(
  actor: Actor,
  task: { assigneeId: string | null; assignedBy: string | null },
  project: { seesContent: boolean; atCheckpoint: boolean } | null,
): boolean {
  if (task.assigneeId === actor.userId || task.assignedBy === actor.userId) return true;
  if (!project?.seesContent) return false;
  return actor.roleKey !== 'board' || project.atCheckpoint;
}

/** Work is reopened by the person who gave it or asked for it, never by the one who did it (P140). */
const gaveTask = (actor: Actor, task: TaskResource): Decision =>
  task.assignedBy === actor.userId && task.assigneeId !== actor.userId
    ? allow
    : deny('The person who gave the task');

/** A new task may belong to a project only for the people who work on it. */
export interface NewTaskResource {
  project: Scope | null;
}

const mayLinkTask = (actor: Actor, r: NewTaskResource): Decision =>
  !r.project || inScope(actor, r.project) ? allow : deny('Members of this project');

/**
 * What giving someone work becomes (docs/roles-and-access.md#assigning-work-and-making-requests):
 * my `own` task, `work` assigned to someone below me whom I may direct, or a `request` they
 * accept or decline. `onLineTeam`: the person is on a project of my product line. The Board
 * assigns only to the VP; everyone else to the people below them on the org chart who work in
 * R&D, and a Lead also to everyone on their line's project teams.
 */
export function howToGive(
  actor: Actor,
  assignee: Person & { id: string },
  onLineTeam: boolean,
): 'own' | 'work' | 'request' {
  if (assignee.id === actor.userId) return 'own';
  if (actor.roleKey === 'board') return assignee.roleKey === 'vp' ? 'work' : 'request';
  if (!isAbove(actor, assignee, onLineTeam)) return 'request';
  return inRnd(assignee.positionKey) ? 'work' : 'request';
}

/**
 * A queue is claimed from only where no lead hands the work out (P164): a sign-off, which any
 * holder of the role signs, and the work of a role with no lead on the org chart. A Lead's scope
 * is their product line: a Lead can't claim, and so can't join, another line's project.
 */
const claimable = (actor: Actor, task: ClaimResource): Decision => {
  const queued = queuedForMyRole(actor, task);
  if (!queued.allowed) return queued;
  if (task.kind !== 'sign' && task.queueRole && leadPositionOfRole(task.queueRole)) {
    return deny(...whoHandsOut(task.queueRole));
  }
  const otherLine =
    actor.roleKey === 'rd_lead' &&
    task.productLineId !== null &&
    actor.productLineId !== task.productLineId;
  return otherLine ? deny('The R&D Lead of this product line') : allow;
};

/** A template version. Everyone reads the active one; drafts and retired versions are for the VP and the Head. */
export interface TemplateResource {
  status: 'draft' | 'active' | 'retired';
}

const templateReadable = (actor: Actor, template: TemplateResource): Decision =>
  template.status === 'active' || ['vp', 'rd_head'].includes(actor.roleKey)
    ? allow
    : deny(...roleNames(['vp', 'rd_head']));

/** A design, by its project; or a part the admin is trying out, which belongs to no project (P170). */
export interface DesignResource extends Scope {
  testPart?: boolean;
}

/** A test part is the admin's alone, and it is all the admin sees of designs. */
const testPartOnly = (actor: Actor): Decision => (isAdmin(actor) ? allow : deny('The admin'));

/**
 * A project's designs are working copies, like drafts (docs/designs.md#who-may-do-what): for the
 * people who work on it, and never the Board or the admin.
 */
const designReadable = (actor: Actor, design: DesignResource): Decision => {
  if (design.testPart) return testPartOnly(actor);
  return !isAdmin(actor) && canSeeDrafts(actor, design) ? allow : deny('People on the project');
};

/** ⚠ Who makes and signs designs at steps 7 and 8 (S22): they change them, and open the SolidWorks files. */
export const DESIGN_ROLES: readonly string[] = ['design_engineer', 'rd_lead', 'rd_head'];

const mayDesign = (actor: Actor, design: DesignResource): Decision => {
  if (design.testPart) return testPartOnly(actor);
  return DESIGN_ROLES.includes(actor.roleKey) && inScope(actor, design)
    ? allow
    : deny('The design engineers, the R&D Lead and the R&D Head of the project');
};

/** A document, and what decides who may read it (docs/roles-and-access.md#content-is-need-to-know). */
export interface DocumentResource extends Scope {
  sensitivity: 'normal' | 'budget';
  /** Its step is signed by the Board (steps 4 and 23). */
  boardPaper: boolean;
  /** Its step is a checkpoint. The Board reads checkpoint papers. */
  checkpoint: boolean;
  /** Roles and people asked to sign a version of it: signers see what they sign. */
  addressedRoles: string[];
  addressedUserIds: string[];
}

export type DocumentAccess = 'full' | 'outcome' | 'none';

const ROLE_DEPARTMENTS = new Map(ROLES.map((r) => [r.key, r.department]));
/** Roles of departments other than R&D (QA, QC, production, marketing), who see only what is sent to them. */
const outsideRnd = (roleKey: string) => {
  const department = ROLE_DEPARTMENTS.get(roleKey);
  return !!department && department !== 'RND';
};

/** Asked to sign: named, or holding the asked role in the project's scope (outside R&D, anywhere). */
const isAddressed = (
  actor: Actor,
  who: { roleKeys: string[]; userIds: string[] },
  scope: Scope,
): boolean =>
  who.userIds.includes(actor.userId) ||
  (who.roleKeys.includes(actor.roleKey) && (inScope(actor, scope) || outsideRnd(actor.roleKey)));

/**
 * What a person gets of a document: `full` (its content), `outcome` (that it exists and where it
 * stands, for a Lead on a Board paper) or `none`. Anything not listed is denied.
 */
export function documentAccess(actor: Actor, d: DocumentResource): DocumentAccess {
  if (isAddressed(actor, { roleKeys: d.addressedRoles, userIds: d.addressedUserIds }, d)) {
    return 'full';
  }
  const senior = ['board', 'vp', 'rd_head'].includes(actor.roleKey);
  const ownLine =
    actor.roleKey === 'rd_lead' && !!d.productLineId && actor.productLineId === d.productLineId;
  const onTeam = d.memberIds.includes(actor.userId);

  if (d.sensitivity === 'budget') {
    return senior || ownLine || (actor.roleKey === 'rd_ops' && onTeam) ? 'full' : 'none';
  }
  if (d.boardPaper) {
    if (senior) return 'full';
    return ownLine ? 'outcome' : 'none';
  }
  if (actor.roleKey === 'board') return d.checkpoint ? 'full' : 'none';
  return actor.roleKey === 'vp' || actor.roleKey === 'rd_head' || ownLine || onTeam
    ? 'full'
    : 'none';
}

/** Drafts are for the people who work on the step. Everyone else sees a version once it is submitted. */
export function canSeeDrafts(actor: Actor, scope: Scope): boolean {
  return actor.roleKey !== 'board' && inScope(actor, scope);
}

/** The whole of the document's access, as a rule: anything but `none` may open it. */
const documentReadable = (actor: Actor, d: DocumentResource): Decision =>
  documentAccess(actor, d) === 'none'
    ? deny(
        ...(d.sensitivity === 'budget'
          ? [
              'Board',
              'VP',
              'R&D Head',
              'The R&D Lead of this product line',
              'R&D Ops on the project',
            ]
          : ['People on the project', 'People asked to sign it']),
      )
    : allow;

/** A signature row: the person named, or anyone with one of the roles who is in the project's scope. */
export interface SignatureResource extends Scope {
  roleKeys: string[];
  assigneeId: string | null;
}

const mayReachRequest = (actor: Actor, r: SignatureResource): Decision => {
  if (r.assigneeId) {
    return r.assigneeId === actor.userId ? allow : deny('The person it was sent to');
  }
  return isAddressed(actor, { roleKeys: r.roleKeys, userIds: [] }, r)
    ? allow
    : deny(...roleNames(r.roleKeys));
};

/** Where a person sits: their role, their box on the org chart and their product line. */
export interface Person extends Placed {
  roleKey: string;
}

/** A person nobody is above: for a record whose person has gone. */
export const NO_ONE: Person = { roleKey: '', positionKey: '', productLineId: null };

/** The people a Lead runs by their line's projects, besides the ones below them on the chart. */
export const isTeamStaff = (roleKey: string): boolean =>
  ROLE_DEPARTMENTS.get(roleKey) === 'RND' && roleKey !== 'rd_head' && roleKey !== 'rd_lead';

/**
 * Is `actor` above `person`: on the org chart, or the Lead of the line `person` works on? A Lead
 * runs the projects of their line, so on those they stand above everyone in R&D who is on the
 * team (P112). `onLine`: the person works on a project of the actor's line.
 */
export function isAbove(actor: Person, person: Person, onLine: boolean): boolean {
  return (
    isAboveOnChart(actor, person) ||
    (actor.roleKey === 'rd_lead' && onLine && isTeamStaff(person.roleKey))
  );
}

/** The title of the position one step up the chart, if any. */
export const titleAbove = (positionKey: string): string | null => {
  const up = positionAbove(positionKey);
  return up ? (positionSeed(up)?.title ?? up) : null;
};

/** A task being explained: its assignee, and the project's scope. */
export interface DeviationRecordResource extends Scope {
  assigneeId: string | null;
}

const mayRecordDeviation = (actor: Actor, r: DeviationRecordResource): Decision => {
  if (r.assigneeId === actor.userId) return allow;
  if (['rd_lead', 'rd_head'].includes(actor.roleKey) && inScope(actor, r)) return allow;
  return deny('The person the task is assigned to', 'R&D Lead', 'R&D Head');
};

/** A deviation waiting to be confirmed: who recorded it and where they sit, and the project's scope. */
export interface DeviationReviewResource extends Scope {
  recorder: Person;
  recordedById: string;
}

/** Someone above the person who recorded it, in the project's scope; never the person who recorded it. */
const mayReviewDeviation = (actor: Actor, r: DeviationReviewResource): Decision => {
  const onLine = !!actor.productLineId && actor.productLineId === r.productLineId;
  const ok =
    actor.userId !== r.recordedById && isAbove(actor, r.recorder, onLine) && inScope(actor, r);
  if (ok) return allow;
  const up = titleAbove(r.recorder.positionKey);
  const who = [
    ...(up ? [up] : []),
    ...(isTeamStaff(r.recorder.roleKey) ? ['The R&D Lead of this product line'] : []),
  ];
  return deny(...(who.length > 0 ? who : ['Nobody: it is at the top of the line']));
};

/** A deviation's named cause, and the project's scope. */
export interface DeviationCauseResource extends Scope {
  causeUserId: string | null;
  causeRole: string | null;
}

const mayCommentOnDeviation = (actor: Actor, r: DeviationCauseResource): Decision => {
  const named =
    r.causeUserId === actor.userId ||
    (r.causeRole !== null &&
      r.causeUserId === null &&
      actor.roleKey === r.causeRole &&
      inScope(actor, r));
  return named ? allow : deny('The person or role named as the cause');
};

/**
 * Who sees a deviation's cause by name (docs/roles-and-access.md#content-is-need-to-know): the VP
 * and the Head see everyone; a person sees themselves and the people below them on the chart (the
 * Board as anyone else: P153), and a Lead everyone of their line's projects.
 */
export function causeNameVisible(
  actor: Actor,
  cause: { userId: string | null; user: Person | null } & Scope,
): boolean {
  if (['vp', 'rd_head'].includes(actor.roleKey)) return true;
  if (cause.userId === null) return inScope(actor, cause);
  if (cause.userId === actor.userId) return true;
  if (!cause.user) return false;
  const onLine = !!actor.productLineId && actor.productLineId === cause.productLineId;
  return inScope(actor, cause) && isAbove(actor, cause.user, onLine);
}

/** A notification belongs to the person it was sent to. */
const ownNotification = (actor: Actor, n: { userId: string }): Decision =>
  n.userId === actor.userId ? allow : deny('The person it was sent to');

/** A proposal is for the person it was prepared for: only they see, change and confirm it. */
export interface ProposalResource {
  forUserId: string;
}

const ownProposal = (actor: Actor, p: ProposalResource): Decision =>
  p.forUserId === actor.userId ? allow : deny('The person it was prepared for');

/** What a chat is about. */
type ChatAbout = Readonly<Record<string, unknown>>;

/** About a part in no project, and about nothing else: the only chats the admin has (P170). */
export const isTestPartChat = (about: ChatAbout): boolean => {
  const named = Object.keys(about).filter((key) => about[key] !== undefined);
  return named.length === 1 && named[0] === 'designId';
};

/** A chat being started. Whether the person may open what it is about is checked beside this. */
export interface NewChatResource {
  context: ChatAbout;
}

const mayStartChat = (actor: Actor, c: NewChatResource): Decision =>
  !isAdmin(actor) || isTestPartChat(c.context) ? allow : deny('The people who work in COAL');

/** A chat is private to the person who started it, whatever their role (docs/roles-and-access.md#content-is-need-to-know). */
export interface ChatResource extends NewChatResource {
  userId: string;
}

const ownChat = (actor: Actor, c: ChatResource): Decision =>
  c.userId === actor.userId ? mayStartChat(actor, c) : deny('The person who started the chat');

/** A request for more assistant use is the asker's to withdraw (docs/ai-use.md#asking-for-more). */
export interface AiRequestResource {
  userId: string;
}

const ownAiRequest = (actor: Actor, r: AiRequestResource): Decision =>
  r.userId === actor.userId ? allow : deny('The person who asked');

/** A research is private to the person who asked, like a chat (docs/research.md#what-stays-safe). */
export interface ResearchRunResource {
  userId: string;
}

const ownRun = (actor: Actor, r: ResearchRunResource): Decision =>
  r.userId === actor.userId ? allow : deny('The person who asked for it');

/** Read by others only once it is saved to a project whose sources they may see. */
export interface ResearchReadResource extends ResearchRunResource {
  shared: boolean;
}

const ownOrSharedRun = (actor: Actor, r: ResearchReadResource): Decision =>
  r.shared ? allow : ownRun(actor, r);

/** A person, as My team asks about them. */
export interface TeamPersonResource {
  userId: string;
  person: Person;
}

/**
 * A person's record on My team is theirs, and their line of managers': anyone above them on the
 * org chart, and nobody else (docs/my-team.md#who-may-open-what). A Lead running someone on a
 * project is not their manager.
 */
const ownOrBelow = (actor: Actor, r: TeamPersonResource): Decision =>
  r.userId === actor.userId || inLineBelow(actor, r.person)
    ? allow
    : deny('The person themself', 'The people above them on the org chart');

export const RULES = {
  'auth.signUp': { endpoint: anyone },
  'auth.signIn': { endpoint: anyone },
  'auth.signOut': { endpoint: anySession },
  // Demo only (P113): the admin behind this session, while switching is on.
  'auth.switch': { endpoint: adminBehindSession },
  'me.read': { endpoint: anySession },
  'me.update': { endpoint: signedIn },
  'users.read': { endpoint: signedIn },
  'org.read': { endpoint: anyone },
  // Who reports to whom and who holds each position is open to everyone who works in COAL.
  'org.chart': { endpoint: staffOrSwitcher },
  'rnd.productLines.read': { endpoint: anyone },
  // The admin only for a test part's papers and files (`mayUpload`).
  'files.upload': { endpoint: signedInOrTesting, resource: uploaderOnly },
  'files.read': { endpoint: signedIn, resource: uploaderOrRecord },
  'processes.read': { endpoint: signedIn },
  // Status is open to everyone signed in; content rules come with documents (docs/roles-and-access.md).
  'projects.read': { endpoint: signedIn },
  // ⚠ Only the VP creates projects (A5).
  'projects.create': { endpoint: onlyRoles('vp') },
  'projects.team.write': { endpoint: onlyRoles('rd_head', 'rd_lead'), resource: inRoles },
  'projects.hold': { endpoint: onlyRoles('vp'), resource: inRoles },
  'projects.resume': { endpoint: onlyRoles('vp'), resource: inRoles },
  'projects.drop': { endpoint: onlyRoles('vp', 'board'), resource: inRoles },
  'steps.submit': { endpoint: signedIn, resource: inRoles },
  // The doers who handed the step in (docs/dashboard.md#deadlines-alerts-and-deviations).
  'steps.remind': { endpoint: signedIn, resource: inRoles },
  'steps.approve': { endpoint: signedIn, resource: inRoles },
  'steps.return': { endpoint: signedIn, resource: inRoles },
  'steps.decide': { endpoint: signedIn, resource: inRoles },
  'steps.sendBack': { endpoint: signedIn, resource: inRoles },
  'prerequisites.record': { endpoint: signedIn, resource: inRoles },
  // ⚠ The VP and the Head set a project's milestones and tick them off (P117).
  'milestones.write': { endpoint: onlyRoles('vp', 'rd_head'), resource: inRoles },
  'milestones.reach': { endpoint: onlyRoles('vp', 'rd_head'), resource: inRoles },
  'correctiveActions.create': { endpoint: onlyRoles('rd_lead'), resource: inRoles },
  'tasks.read': { endpoint: signedIn },
  'tasks.readOne': { endpoint: signedIn, resource: taskReadable },
  'tasks.update': { endpoint: signedIn, resource: ownTask },
  'tasks.claim': { endpoint: signedIn, resource: claimable },
  'tasks.assign': { endpoint: signedIn, resource: mayAssign },
  // Anyone may make their own tasks and ask anyone; the ladder decides what it becomes.
  'tasks.create': { endpoint: signedIn, resource: mayLinkTask },
  'tasks.answer': { endpoint: signedIn, resource: ownTask },
  // ⚠ Only the person who gave the work reopens it (W27).
  'tasks.reopen': { endpoint: signedIn, resource: gaveTask },
  'documentTypes.read': { endpoint: signedIn },
  // ⚠ The VP or the Head keeps the Documents page, as they keep the templates (S6).
  'documentTypes.write': { endpoint: onlyRoles(...DOCUMENT_KEEPER_ROLES) },
  'templates.read': { endpoint: signedIn, resource: templateReadable },
  'templates.write': { endpoint: onlyRoles('vp', 'rd_head') },
  // ⚠ The VP or the Head activates, including their own upload (S6).
  'templates.activate': { endpoint: onlyRoles('vp', 'rd_head') },
  // The list shows each person what they may see; each document has its own rule.
  'documents.list': { endpoint: signedIn },
  'documents.read': { endpoint: signedIn, resource: documentReadable },
  'documents.create': { endpoint: signedIn, resource: inRoles },
  // The preparers, or someone asked to fill its entries while that task is open (P141).
  'documents.write': { endpoint: signedIn, resource: mayWriteDocument },
  'documents.submit': { endpoint: signedIn, resource: inRoles },
  'signatures.read': { endpoint: signedIn },
  'signatures.sign': { endpoint: signedIn, resource: mayReachRequest },
  'signatures.return': { endpoint: signedIn, resource: mayReachRequest },
  'attachments.read': { endpoint: signedIn },
  'attachments.write': { endpoint: signedIn, resource: inRoles },
  'sources.read': { endpoint: signedIn },
  'sources.write': { endpoint: signedIn, resource: inRoles },
  'timeline.read': { endpoint: signedIn },
  'timeline.plan': { endpoint: signedIn, resource: inRoles },
  // ⚠ The Head changes dates; the VP too, and only the VP, if the launch moves (W13).
  'timeline.change': { endpoint: onlyRoles('rd_head', 'vp'), resource: inRoles },
  'deviations.read': { endpoint: signedIn },
  'deviations.record': { endpoint: signedIn, resource: mayRecordDeviation },
  'deviations.review': { endpoint: signedIn, resource: mayReviewDeviation },
  'deviations.comment': { endpoint: signedIn, resource: mayCommentOnDeviation },
  'notifications.read': { endpoint: signedIn },
  'notifications.markRead': { endpoint: signedIn, resource: ownNotification },
  'notifications.markAllRead': { endpoint: signedIn },
  'widgets.read': { endpoint: signedIn },
  'team.read': { endpoint: signedIn, resource: ownOrBelow },
  'team.chart': { endpoint: onlyRoles('vp', 'board') },
  // What each role's Dashboard shows is the admin's to set, and only the admin's (P149, P150).
  'dashboards.read': { endpoint: onlyRoles('admin') },
  'dashboards.write': { endpoint: onlyRoles('admin') },
  // The route (its steps, who does and signs each) is the admin's to set too (P159).
  'processSetup.read': { endpoint: onlyRoles('admin') },
  'processSetup.write': { endpoint: onlyRoles('admin') },
  'proposals.create': { endpoint: signedIn },
  'proposals.list': { endpoint: signedIn },
  'proposals.read': { endpoint: signedIn, resource: ownProposal },
  'proposals.write': { endpoint: signedIn, resource: ownProposal },
  // Each result is filtered by the rule of what it is (docs/roles-and-access.md#how-access-is-enforced).
  'search.read': { endpoint: signedIn },
  // The admin only for chats about their own test parts (P170).
  'ai.chats.create': { endpoint: signedInOrTesting, resource: mayStartChat },
  'ai.chats.list': { endpoint: signedInOrTesting },
  'ai.chats.read': { endpoint: signedInOrTesting, resource: ownChat },
  'ai.chats.write': { endpoint: signedInOrTesting, resource: ownChat },
  'ai.feedback': { endpoint: signedInOrTesting, resource: ownChat },
  'ai.attachments.read': { endpoint: signedInOrTesting, resource: ownChat },
  // It names people and projects by id, so it stays closed to the admin.
  'ai.choices': { endpoint: signedIn, resource: ownChat },
  // Only through the assistant inside the person's own chat; the handler checks the rest.
  'ai.web': { endpoint: signedInOrTesting, resource: ownChat },
  // Each person's own use of the assistant, and asking for more (docs/ai-use.md).
  'ai.use.read': { endpoint: signedIn },
  'ai.use.ask': { endpoint: signedIn },
  'ai.use.withdraw': { endpoint: signedIn, resource: ownAiRequest },
  // The limits, everyone's use and the answers to requests are the admin's (P154).
  'aiUse.read': { endpoint: onlyRoles('admin') },
  'aiUse.people': { endpoint: onlyRoles('admin') },
  'aiUse.limits.write': { endpoint: onlyRoles('admin') },
  'aiUse.requests.decide': { endpoint: onlyRoles('admin') },
  // A person's own phone on WhatsApp; what each role gets there is the admin's (docs/whatsapp.md).
  'whatsapp.me': { endpoint: signedIn },
  'whatsapp.phone': { endpoint: signedIn },
  'whatsapp.setup': { endpoint: onlyRoles('admin') },
  // Shows each person the projects they work on; each project's designs have the rule below.
  'designs.projects': { endpoint: signedIn },
  'designs.list': { endpoint: signedIn, resource: designReadable },
  'designs.create': { endpoint: onlyRoles(...DESIGN_ROLES), resource: mayDesign },
  // One design by its id: a project's, or, for the admin, a test part.
  'designs.read': { endpoint: signedInOrTesting, resource: designReadable },
  'designs.write': { endpoint: onlyRoles(...DESIGN_ROLES, 'admin'), resource: mayDesign },
  'designs.tests': { endpoint: onlyRoles('admin') },
  // ⚠ The people of steps C, 1 and 2, and the design engineers (A11).
  'research.run': { endpoint: onlyRoles('vp', 'rd_head', 'rd_lead', 'rd_ops', 'design_engineer') },
  'research.read': { endpoint: signedIn, resource: ownOrSharedRun },
  'research.write': { endpoint: signedIn, resource: ownRun },
} satisfies Record<
  PermissionKey,
  | Rule<never>
  | Rule<FileResource>
  | Rule<RoleScope>
  | Rule<TaskResource>
  | Rule<ClaimResource>
  | Rule<AssignResource>
  | Rule<NewTaskResource>
  | Rule<TemplateResource>
  | Rule<DocumentResource>
  | Rule<SignatureResource>
  | Rule<DeviationRecordResource>
  | Rule<DeviationReviewResource>
  | Rule<DeviationCauseResource>
  | Rule<{ userId: string }>
  | Rule<ProposalResource>
  | Rule<ChatResource>
  | Rule<NewChatResource>
  | Rule<DesignResource>
  | Rule<AiRequestResource>
>;

type Rules = typeof RULES;
export type ResourceOf<K extends PermissionKey> = Rules[K] extends {
  resource: (actor: Actor, resource: infer R) => Decision;
}
  ? R
  : never;
export type ResourcePermission = {
  [K in PermissionKey]: Rules[K] extends { resource: unknown } ? K : never;
}[PermissionKey];
