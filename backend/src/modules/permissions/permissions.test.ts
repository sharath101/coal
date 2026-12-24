import { ENDPOINTS, type EndpointSpec, type PermissionKey } from '@coal/shared';
import { describe, expect, it } from 'vitest';
import type { Actor, RequestContext } from '../../core/http/context';
import { assertAiTier, guard } from '../../core/http/endpoint';
import { IMPLEMENTATIONS } from '../index';
import { POSITIONS, ROLES, firstPositionOfRole, type PositionSeed } from '../org/catalogue';
import { canAccess, canUse } from './index';
import {
  RULES,
  canSeeDrafts,
  causeNameVisible,
  documentAccess,
  howToGive,
  isAbove,
  mayUpload,
  taskWordsVisible,
  type DocumentResource,
  type Person,
} from './rules';

/**
 * The permission test table (docs/roles-and-access.md#how-access-is-enforced): for every
 * permission, who is allowed. Everyone not listed is denied. A new endpoint needs a row here.
 */
type Who = string;
const ROLE_KEYS: Who[] = ROLES.map((r) => r.key);
const EVERYONE: Who[] = ['anonymous', ...ROLE_KEYS];
/** Any session, the admin's too: only for knowing who I am and signing out. */
const ANY_SESSION: Who[] = ROLE_KEYS;
/** The people who work in COAL: everyone signed in but the admin, who only sets it up (P149). */
const SIGNED_IN: Who[] = ROLE_KEYS.filter((key) => key !== 'admin');

/**
 * Endpoints the admin's test parts use (P170): the endpoint lets every session in, and its record
 * rule keeps the admin to parts in no project and to chats about them. Tested record by record below.
 */
const WITH_TEST_PARTS: Who[] = ANY_SESSION;

const ENDPOINT_TABLE: Record<PermissionKey, Who[]> = {
  'auth.signUp': EVERYONE,
  'auth.signIn': EVERYONE,
  'auth.signOut': ANY_SESSION,
  // Demo only (P113): only the admin behind a session can switch.
  'auth.switch': ['admin'],
  'me.read': ANY_SESSION,
  'me.update': SIGNED_IN,
  'users.read': SIGNED_IN,
  'org.read': EVERYONE,
  // Demo only (P113): an admin who can switch reads the chart, to list the people.
  'org.chart': [...SIGNED_IN, 'admin'],
  'rnd.productLines.read': EVERYONE,
  'files.upload': WITH_TEST_PARTS,
  'files.read': SIGNED_IN,
  'processes.read': SIGNED_IN,
  'projects.read': SIGNED_IN,
  // ⚠ Only the VP creates projects (A5).
  'projects.create': ['vp'],
  'projects.team.write': ['rd_head', 'rd_lead'],
  'projects.hold': ['vp'],
  'projects.resume': ['vp'],
  'projects.drop': ['vp', 'board'],
  'steps.submit': SIGNED_IN,
  'steps.remind': SIGNED_IN,
  'steps.approve': SIGNED_IN,
  'steps.return': SIGNED_IN,
  'steps.decide': SIGNED_IN,
  'steps.sendBack': SIGNED_IN,
  'prerequisites.record': SIGNED_IN,
  // ⚠ The VP and the Head set a project's milestones and tick them off (P117).
  'milestones.write': ['vp', 'rd_head'],
  'milestones.reach': ['vp', 'rd_head'],
  'correctiveActions.create': ['rd_lead'],
  'tasks.read': SIGNED_IN,
  'tasks.readOne': SIGNED_IN,
  'tasks.update': SIGNED_IN,
  'tasks.claim': SIGNED_IN,
  'tasks.assign': SIGNED_IN,
  'tasks.create': SIGNED_IN,
  'tasks.answer': SIGNED_IN,
  'tasks.reopen': SIGNED_IN,
  'documentTypes.read': SIGNED_IN,
  'documentTypes.write': ['vp', 'rd_head'],
  'templates.read': SIGNED_IN,
  // ⚠ The VP or the Head adds and activates templates (S6).
  'templates.write': ['vp', 'rd_head'],
  'templates.activate': ['vp', 'rd_head'],
  'documents.list': SIGNED_IN,
  'documents.read': SIGNED_IN,
  'documents.create': SIGNED_IN,
  'documents.write': SIGNED_IN,
  'documents.submit': SIGNED_IN,
  'signatures.read': SIGNED_IN,
  'signatures.sign': SIGNED_IN,
  'signatures.return': SIGNED_IN,
  'attachments.read': SIGNED_IN,
  'attachments.write': SIGNED_IN,
  'sources.read': SIGNED_IN,
  'sources.write': SIGNED_IN,
  'timeline.read': SIGNED_IN,
  'timeline.plan': SIGNED_IN,
  // ⚠ The Head changes dates; the VP too, and only the VP, if the launch moves (W13).
  'timeline.change': ['rd_head', 'vp'],
  'deviations.read': SIGNED_IN,
  'deviations.record': SIGNED_IN,
  'deviations.review': SIGNED_IN,
  'deviations.comment': SIGNED_IN,
  'notifications.read': SIGNED_IN,
  'notifications.markRead': SIGNED_IN,
  'notifications.markAllRead': SIGNED_IN,
  'widgets.read': SIGNED_IN,
  'team.read': SIGNED_IN,
  'team.chart': ['vp', 'board'],
  // Only the admin sets up what each role's Dashboard shows (P150).
  'dashboards.read': ['admin'],
  'dashboards.write': ['admin'],
  'processSetup.read': ['admin'],
  'processSetup.write': ['admin'],
  'proposals.create': SIGNED_IN,
  'proposals.list': SIGNED_IN,
  'proposals.read': SIGNED_IN,
  'proposals.write': SIGNED_IN,
  'search.read': SIGNED_IN,
  'ai.chats.create': WITH_TEST_PARTS,
  'ai.chats.list': WITH_TEST_PARTS,
  'ai.chats.read': WITH_TEST_PARTS,
  'ai.chats.write': WITH_TEST_PARTS,
  'ai.feedback': WITH_TEST_PARTS,
  'ai.attachments.read': WITH_TEST_PARTS,
  'ai.web': WITH_TEST_PARTS,
  // Each person's own use of the assistant; the limits and the answers are the admin's (P154).
  'ai.use.read': SIGNED_IN,
  'ai.use.ask': SIGNED_IN,
  'ai.use.withdraw': SIGNED_IN,
  'aiUse.read': ['admin'],
  'aiUse.people': ['admin'],
  'aiUse.limits.write': ['admin'],
  'aiUse.requests.decide': ['admin'],
  // A person's own phone on WhatsApp; what each role gets there is the admin's.
  'whatsapp.me': SIGNED_IN,
  'whatsapp.phone': SIGNED_IN,
  'whatsapp.setup': ['admin'],
  'designs.projects': SIGNED_IN,
  'designs.read': WITH_TEST_PARTS,
  'designs.list': SIGNED_IN,
  // ⚠ The people who make and sign designs at steps 7 and 8 (S22).
  'designs.create': ['design_engineer', 'rd_lead', 'rd_head'],
  // And the admin, for a test part only (below).
  'designs.write': ['design_engineer', 'rd_lead', 'rd_head', 'admin'],
  'designs.tests': ['admin'],
  // Names people and projects by id: never the admin.
  'ai.choices': SIGNED_IN,
  // ⚠ The people of steps C, 1 and 2, and the design engineers (A11).
  'research.run': ['vp', 'rd_head', 'rd_lead', 'rd_ops', 'design_engineer'],
  'research.read': SIGNED_IN,
  'research.write': SIGNED_IN,
};

/** Rules that need a project and the roles the route allows right now. */
const SCOPED = [
  'projects.team.write',
  'projects.hold',
  'projects.resume',
  'projects.drop',
  'steps.submit',
  'steps.remind',
  'steps.approve',
  'steps.return',
  'steps.decide',
  'steps.sendBack',
  'prerequisites.record',
  'milestones.write',
  'milestones.reach',
  'correctiveActions.create',
  'documents.create',
  'documents.write',
  'documents.submit',
  'attachments.write',
  'sources.write',
  'timeline.plan',
  'timeline.change',
] as const satisfies readonly PermissionKey[];
/** Roles that act on any project, whoever is on its team. */
const ANY_PROJECT: Who[] = ['board', 'vp', 'rd_head'];

/** Record-level rules: for each case, which roles are allowed. */
// A record rule is asked only after its endpoint's rule, which already refuses the admin (P149).
const RESOURCE_TABLE = {
  'files.upload': { 'own upload': ANY_SESSION, "someone else's upload": [] as Who[] },
  'files.read': { 'own file': ANY_SESSION, "someone else's file": [] as Who[] },
} as const;

/** A person in a role, in the first position of that role unless a test says otherwise. */
const actorIn = (
  roleKey: string,
  options: { userId?: string; positionKey?: string; line?: string | null } = {},
): Actor => ({
  userId: options.userId ?? 'user-1',
  name: roleKey,
  roleKey,
  positionKey: options.positionKey ?? firstPositionOfRole(roleKey)?.key ?? roleKey,
  productLineId: options.line ?? null,
  switcherId: roleKey === 'admin' ? (options.userId ?? 'user-1') : null,
});

const actorFor = (who: Who, userId = 'user-1'): Actor | null =>
  who === 'anonymous' ? null : actorIn(who, { userId });

describe('permission table', () => {
  it('covers every permission an endpoint uses, and every role', () => {
    const used = new Set(ENDPOINTS.map((e) => e.permission));
    expect(new Set(Object.keys(ENDPOINT_TABLE))).toEqual(used);
    expect(new Set(Object.keys(RULES))).toEqual(used);
  });

  const cases = Object.entries(ENDPOINT_TABLE).flatMap(([permission, allowed]) =>
    EVERYONE.map((who) => [permission as PermissionKey, who, allowed.includes(who)] as const),
  );

  it.each(cases)('%s by %s → allowed: %s', (permission, who, expected) => {
    expect(canUse(permission, actorFor(who)).allowed).toBe(expected);
  });

  const resourceCases = Object.entries(RESOURCE_TABLE).flatMap(([permission, byCase]) =>
    Object.entries(byCase).flatMap(([name, allowed]) =>
      ROLE_KEYS.map(
        (who) =>
          [permission as keyof typeof RESOURCE_TABLE, name, who, allowed.includes(who)] as const,
      ),
    ),
  );

  it.each(resourceCases)('%s on %s by %s → allowed: %s', (permission, name, who, expected) => {
    const actor = actorFor(who) as Actor;
    const uploadedBy = name.startsWith('own') ? actor.userId : 'someone-else';
    expect(canAccess(permission, actor, { uploadedBy }).allowed).toBe(expected);
  });

  it('refuses the admin everything but who they are, signing out, set-up, test parts and what anyone may read', () => {
    // Without the demo's switching, an admin has no switcher behind the session.
    const admin: Actor = { ...actorIn('admin'), switcherId: null };
    const open = (Object.keys(ENDPOINT_TABLE) as PermissionKey[]).filter(
      (permission) => canUse(permission, admin).allowed,
    );
    expect(open.sort()).toEqual(
      [
        'auth.signIn',
        'auth.signOut',
        'auth.signUp',
        'aiUse.limits.write',
        'aiUse.people',
        'aiUse.read',
        'aiUse.requests.decide',
        'dashboards.read',
        'dashboards.write',
        'me.read',
        'org.read',
        'processSetup.read',
        'processSetup.write',
        'rnd.productLines.read',
        'whatsapp.setup',
        // For test parts only, which their record rules see to (P170).
        'ai.attachments.read',
        'ai.chats.create',
        'ai.chats.list',
        'ai.chats.read',
        'ai.chats.write',
        'ai.feedback',
        'ai.web',
        'designs.read',
        'designs.tests',
        'designs.write',
        'files.upload',
      ].sort(),
    );
    // Not even its own account: an admin can't move itself into a seat on the chart.
    expect(canUse('me.update', admin).allowed).toBe(false);
    // With switching on, the same admin may only also switch, and read the chart to pick from.
    const demo = actorIn('admin');
    const more = (Object.keys(ENDPOINT_TABLE) as PermissionKey[]).filter(
      (permission) => canUse(permission, demo).allowed && !open.includes(permission),
    );
    expect(more.sort()).toEqual(['auth.switch', 'org.chart']);
  });

  it('names who can when it refuses, without revealing content', () => {
    const decision = canAccess('files.read', actorFor('vp') as Actor, { uploadedBy: 'x' });
    expect(decision).toEqual({
      allowed: false,
      code: 'NOT_ALLOWED',
      whoCan: ['The person who uploaded it', 'People who can see the record it belongs to'],
    });
  });

  it('names who can, in words, whenever an endpoint refuses a signed-in person', () => {
    // The AI repeats this to the person (docs/ai-safety.md#a-refusal-says-who-can-help-and-never-hints), so it
    // must always be there, and be a name a person reads, never a role key.
    for (const permission of Object.keys(ENDPOINT_TABLE) as PermissionKey[]) {
      for (const who of ROLE_KEYS) {
        const decision = canUse(permission, actorFor(who));
        if (decision.allowed) continue;
        expect(decision.code, `${permission} by ${who}`).toBe('NOT_ALLOWED');
        const names = decision.code === 'NOT_ALLOWED' ? decision.whoCan : [];
        expect(names.length, `${permission} by ${who} names no one`).toBeGreaterThan(0);
        for (const name of names)
          expect(name, `${permission} names a key`).not.toMatch(/^[a-z_]+$/);
      }
    }
  });

  it('names who can when a record is refused: for every scoped rule, for every role', () => {
    const resource = { productLineId: 'line-spine', memberIds: [], roles: ['rd_head'] };
    for (const permission of SCOPED) {
      for (const who of ROLE_KEYS) {
        const actor = actorIn(who);
        const decision = canAccess(permission, actor, resource);
        if (decision.allowed) continue;
        expect(
          decision.code === 'NOT_ALLOWED' && decision.whoCan.length,
          `${permission} by ${who}`,
        ).toBeGreaterThan(0);
      }
    }
  });

  it('opens a file for anyone who may see a record that holds it', () => {
    const actor = actorFor('vp') as Actor;
    expect(canAccess('files.read', actor, { uploadedBy: 'x', viaRecord: true }).allowed).toBe(true);
    expect(canAccess('files.read', actor, { uploadedBy: null, viaRecord: false }).allowed).toBe(
      false,
    );
    // Finishing an upload stays with the uploader, whatever holds the file.
    expect(canAccess('files.upload', actor, { uploadedBy: 'x', viaRecord: true }).allowed).toBe(
      false,
    );
  });
});

describe('project-scoped rules', () => {
  const LINE = 'line-spine';
  const project = (memberIds: string[]) => ({ productLineId: LINE, memberIds });
  const actor = (who: Who, line: string | null = null): Actor => actorIn(who, { line });

  const cases = SCOPED.flatMap((permission) =>
    ROLE_KEYS.flatMap(
      (who) =>
        [
          [permission, who, 'a team member', true],
          [permission, who, 'someone not on the project', ANY_PROJECT.includes(who)],
          [permission, who, 'a Lead of another product line', ANY_PROJECT.includes(who)],
        ] as const,
    ),
  );

  it.each(cases)(
    '%s by %s as %s, when the route allows their role → allowed: %s',
    (permission, who, as, expected) => {
      const member = as === 'a team member';
      const line = as === 'a Lead of another product line' ? 'line-trauma' : null;
      const resource = { ...project(member ? ['user-1'] : []), roles: [who] };
      expect(canAccess(permission, actor(who, line), resource).allowed).toBe(expected);
    },
  );

  it.each(SCOPED)(
    '%s: a Lead of the same product line may act without being on the team',
    (permission) => {
      const resource = { ...project([]), roles: ['rd_lead'] };
      expect(canAccess(permission, actor('rd_lead', LINE), resource).allowed).toBe(true);
    },
  );

  const wrongRole = SCOPED.flatMap((permission) =>
    ROLE_KEYS.filter((who) => who !== 'rd_head').map((who) => [permission, who] as const),
  );
  it.each(wrongRole)(
    '%s by %s when the route allows only the Head → denied, and names the Head',
    (permission, who) => {
      const resource = { ...project(['user-1']), roles: ['rd_head'] };
      expect(canAccess(permission, actor(who, LINE), resource)).toEqual({
        allowed: false,
        code: 'NOT_ALLOWED',
        whoCan: ['R&D Head'],
      });
    },
  );

  it('lets the project team in where the route names "team"', () => {
    const asMember = canAccess('steps.submit', actor('pme'), {
      ...project(['user-1']),
      roles: ['team'],
    });
    const asOutsider = canAccess('steps.submit', actor('pme'), { ...project([]), roles: ['team'] });
    expect(asMember.allowed).toBe(true);
    expect(asOutsider.allowed).toBe(false);
  });
});

describe('writing a document under an entries task (P141)', () => {
  // The step is done by the Lead; the document is prepared by whoever does the step.
  const scope = (memberIds: string[], fillerIds: string[]) => ({
    productLineId: 'line-spine',
    memberIds,
    roles: ['rd_lead'],
    fillerIds,
  });
  const OUTSIDE_ANY_PROJECT = ROLE_KEYS.filter((who) => !ANY_PROJECT.includes(who));

  it.each(ROLE_KEYS)('lets %s save a draft when asked to fill it, within the project', (who) => {
    const actor = actorIn(who, { line: 'line-spine' });
    const asked = canAccess('documents.write', actor, scope([actor.userId], [actor.userId]));
    expect(asked.allowed, `${who} on the team, asked`).toBe(true);
  });

  it.each(ROLE_KEYS)('refuses %s who was not asked, unless they prepare it', (who) => {
    const actor = actorIn(who, { line: 'line-spine' });
    const notAsked = canAccess('documents.write', actor, scope([actor.userId], ['someone-else']));
    expect(notAsked.allowed, who).toBe(who === 'rd_lead');
    if (!notAsked.allowed && notAsked.code === 'NOT_ALLOWED') {
      expect(notAsked.whoCan.length).toBeGreaterThan(0);
    }
  });

  it.each(OUTSIDE_ANY_PROJECT)('refuses %s who was asked but is outside the project', (who) => {
    // A Lead of another line, or anyone not on the team: the task alone opens nothing.
    const actor = actorIn(who, { line: 'line-trauma' });
    const outside = canAccess('documents.write', actor, scope([], [actor.userId]));
    expect(outside.allowed, who).toBe(false);
  });

  it('opens nothing else: making and submitting the document stay with its preparers', () => {
    const actor = actorIn('qc_inspector');
    for (const permission of ['documents.create', 'documents.submit'] as const) {
      expect(
        canAccess(permission, actor, scope([actor.userId], [actor.userId])).allowed,
        permission,
      ).toBe(false);
    }
  });
});

describe('the admin’s test parts (P170)', () => {
  const admin = actorIn('admin', { userId: 'admin-1' });
  const testPart = { productLineId: null, memberIds: [], testPart: true };
  const projectDesign = { productLineId: 'line-spine', memberIds: ['admin-1', 'user-1'] };

  it('are the admin’s alone', () => {
    for (const permission of ['designs.read', 'designs.write'] as const) {
      const allowed = ROLE_KEYS.filter(
        (who) => canAccess(permission, actorIn(who), testPart).allowed,
      );
      expect(allowed, permission).toEqual(['admin']);
    }
  });

  it('are all the admin sees of designs, even named on a project’s team', () => {
    const permissions = [
      'designs.list',
      'designs.create',
      'designs.read',
      'designs.write',
    ] as const;
    for (const permission of permissions) {
      expect(canAccess(permission, admin, projectDesign).allowed, permission).toBe(false);
    }
  });

  it('are all the admin’s chats may be about', () => {
    const about = (context: Record<string, unknown>) =>
      canAccess('ai.chats.create', admin, { context }).allowed;
    expect(about({ designId: 'd' })).toBe(true);
    for (const context of [
      {},
      { projectId: 'p' },
      { designId: 'd', projectId: 'p' },
      { designId: 'd', taskId: 't' },
      { widgetKey: 'pipeline' },
    ]) {
      expect(about(context), JSON.stringify(context)).toBe(false);
    }
    // Nobody else is held to that.
    expect(canAccess('ai.chats.create', actorIn('vp'), { context: {} }).allowed).toBe(true);
  });

  it('open no other chat, not even an old one of the admin’s own', () => {
    const chats = [
      'ai.chats.read',
      'ai.chats.write',
      'ai.feedback',
      'ai.attachments.read',
      'ai.web',
    ];
    for (const permission of chats as ('ai.chats.read' | 'ai.web')[]) {
      const may = (userId: string, context: Record<string, unknown>) =>
        canAccess(permission, admin, { userId, context }).allowed;
      expect(may('admin-1', { designId: 'd' }), permission).toBe(true);
      expect(may('admin-1', {}), permission).toBe(false);
      expect(may('admin-1', { designId: 'd', projectId: 'p' }), permission).toBe(false);
      expect(may('user-1', { designId: 'd' }), permission).toBe(false);
    }
  });

  it('let the admin upload only what such a part needs', () => {
    const upload = (actor: Actor, forChat: boolean, forDesign: boolean) =>
      mayUpload(actor, { forChat, forDesign }).allowed;
    expect([upload(admin, true, false), upload(admin, false, true)]).toEqual([true, true]);
    expect(upload(admin, false, false)).toBe(false);
    expect(upload(actorIn('pme'), false, false)).toBe(true);
  });
});

describe('a project’s designs', () => {
  const project = { productLineId: 'line-spine', memberIds: ['user-1'] };
  const others = { productLineId: 'line-spine', memberIds: ['someone-else'] };

  it('are for the people who work on the project, and never the Board', () => {
    for (const who of SIGNED_IN) {
      expect(canAccess('designs.read', actorIn(who), project).allowed, who).toBe(who !== 'board');
    }
    const outside = SIGNED_IN.filter(
      (who) => canAccess('designs.read', actorIn(who, { line: 'line-trauma' }), others).allowed,
    );
    expect(outside.sort()).toEqual(['rd_head', 'vp']);
  });

  it('are changed only by the people who make and sign them, on their own projects', () => {
    const allowed = (line: string, scope: typeof project) =>
      ROLE_KEYS.filter((who) => canAccess('designs.write', actorIn(who, { line }), scope).allowed);
    expect(allowed('line-spine', project).sort()).toEqual([
      'design_engineer',
      'rd_head',
      'rd_lead',
    ]);
    // Not on the team: the Lead of the line and the Head still work on it, a designer does not.
    expect(allowed('line-spine', others).sort()).toEqual(['rd_head', 'rd_lead']);
    expect(allowed('line-trauma', others)).toEqual(['rd_head']);
  });
});

describe('task rules', () => {
  const taskFor = (who: Who, kind: string) => {
    const other = who === 'pme' ? 'dard' : 'pme';
    return {
      'my task': { assigneeId: 'user-1', queueRole: null },
      "someone else's task": { assigneeId: 'user-2', queueRole: null },
      'queued for my role': { assigneeId: null, queueRole: who },
      'queued for another role': { assigneeId: null, queueRole: other },
      'given by me to someone else': {
        assigneeId: 'user-2',
        queueRole: null,
        assignedBy: 'user-1',
      },
    }[kind] as { assigneeId: string | null; queueRole: string | null; assignedBy?: string };
  };
  const TABLE = {
    'tasks.readOne': {
      'my task': true,
      "someone else's task": false,
      'queued for my role': true,
      'queued for another role': false,
      'given by me to someone else': true,
    },
    'tasks.update': {
      'my task': true,
      "someone else's task": false,
      'queued for my role': false,
      'queued for another role': false,
      'given by me to someone else': false,
    },
    'tasks.answer': {
      'my task': true,
      "someone else's task": false,
      'queued for my role': false,
      'queued for another role': false,
      'given by me to someone else': false,
    },
    'tasks.reopen': {
      'my task': false,
      "someone else's task": false,
      'queued for my role': false,
      'queued for another role': false,
      'given by me to someone else': true,
    },
    'tasks.claim': {
      'my task': false,
      "someone else's task": false,
      'queued for my role': true,
      'queued for another role': false,
      'given by me to someone else': false,
    },
  } as const;
  const cases = Object.entries(TABLE).flatMap(([permission, byCase]) =>
    Object.entries(byCase).flatMap(([name, expected]) =>
      ROLE_KEYS.map((who) => [permission as keyof typeof TABLE, name, who, expected] as const),
    ),
  );

  // The queued task of the table is a sign-off: any holder of the role signs, so it is claimed.
  it.each(cases)('%s on %s by %s → allowed: %s', (permission, name, who, expected) => {
    const task = { ...taskFor(who, name), kind: 'sign', productLineId: null };
    expect(canAccess(permission, actorFor(who) as Actor, task).allowed).toBe(expected);
  });

  it('claims work from a queue only where the role has no lead on the org chart (P164)', () => {
    // ⚠ The departments R&D works with have no lead on the chart COAL holds (A16).
    const noLead = ['board', 'vp', 'company_qa', 'quality_control', 'production', 'marketing'];
    for (const who of ROLE_KEYS.filter((key) => key !== 'admin')) {
      const work = { assigneeId: null, queueRole: who, kind: 'work', productLineId: null };
      expect(canAccess('tasks.claim', actorFor(who) as Actor, work).allowed, who).toBe(
        noLead.includes(who),
      );
    }
    const engineer = actorIn('dard', { positionKey: 'dard_engineer' });
    const dardWork = { assigneeId: null, queueRole: 'dard', kind: 'work', productLineId: 'spine' };
    expect(canAccess('tasks.claim', engineer, dardWork)).toEqual({
      allowed: false,
      code: 'NOT_ALLOWED',
      whoCan: ['The DARD Lead', 'The people above them on the org chart'],
    });
    // A sign-off is still claimed: any holder of the role signs.
    expect(canAccess('tasks.claim', engineer, { ...dardWork, kind: 'sign' }).allowed).toBe(true);
  });

  it('claiming a sign-off from the Lead queue needs the same product line as the project', () => {
    const queued = { assigneeId: null, queueRole: 'rd_lead', kind: 'sign' };
    const lead = (line: string): Actor => actorIn('rd_lead', { line });
    const spineTask = { ...queued, productLineId: 'spine' };
    expect(canAccess('tasks.claim', lead('spine'), spineTask).allowed).toBe(true);
    expect(canAccess('tasks.claim', lead('trauma'), spineTask)).toEqual({
      allowed: false,
      code: 'NOT_ALLOWED',
      whoCan: ['The R&D Lead of this product line'],
    });
    // Other roles aren't tied to a product line: the queue is their own role's.
    const dard = actorFor('dard') as Actor;
    const dardTask = { assigneeId: null, queueRole: 'dard', kind: 'sign', productLineId: 'spine' };
    expect(canAccess('tasks.claim', dard, dardTask).allowed).toBe(true);
  });

  describe("handing out a step's work (P164)", () => {
    const PEOPLE: Record<string, Actor> = {
      board: actorIn('board'),
      vp: actorIn('vp'),
      head: actorIn('rd_head'),
      spineLead: actorIn('rd_lead', { line: 'spine' }),
      traumaLead: actorIn('rd_lead', { line: 'trauma' }),
      designer: actorIn('design_engineer', { line: 'spine' }),
      dardLead: actorIn('dard', { positionKey: 'dard_lead' }),
      dardEngineer: actorIn('dard', { positionKey: 'dard_engineer' }),
      opsManager: actorIn('rd_ops', { positionKey: 'ops_manager' }),
      analyst: actorIn('rd_ops', { positionKey: 'ops_analyst' }),
      metallurgy: actorIn('aems'),
      pmeManager: actorIn('pme', { positionKey: 'pme_manager' }),
      qa: actorIn('company_qa'),
    };
    const work = (roleKey: string | null, over: Record<string, unknown> = {}) => ({
      kind: 'work',
      roleKey,
      runStepId: 'step-1',
      assigneeId: null as string | null,
      productLineId: 'spine',
      ...over,
    });
    const who = (task: ReturnType<typeof work>) =>
      Object.entries(PEOPLE)
        .filter(([, actor]) => canAccess('tasks.assign', actor, task).allowed)
        .map(([name]) => name);

    it('lets the lead of the role and everyone above them give it out, and never the Board', () => {
      expect(who(work('dard'))).toEqual(['vp', 'head', 'dardLead']);
      // Moving work someone already has is the same people's.
      expect(who(work('dard', { assigneeId: 'user-2' }))).toEqual(['vp', 'head', 'dardLead']);
      // The DARD Lead leads the QC inspectors too.
      expect(who(work('qc_inspector'))).toEqual(['vp', 'head', 'dardLead']);
      expect(who(work('design_engineer'))).toEqual(['vp', 'head', 'spineLead']);
      expect(who(work('design_engineer', { productLineId: 'trauma' }))).toEqual([
        'vp',
        'head',
        'traumaLead',
      ]);
      expect(who(work('rd_ops'))).toEqual(['vp', 'head', 'opsManager']);
      expect(who(work('pme'))).toEqual(['vp', 'head', 'pmeManager']);
      expect(who(work('aems'))).toEqual(['vp', 'head']);
      expect(who(work('rd_lead'))).toEqual(['vp', 'head']);
    });

    it("gives out a Lead's corrective action only while nobody holds it", () => {
      const action = work('rd_lead', { kind: 'corrective_action' });
      expect(who(action)).toEqual(['vp', 'head']);
      // Once someone has it, its words are content of its project: it is not moved by the chart.
      expect(who({ ...action, assigneeId: 'user-2' })).toEqual([]);
    });

    it('hands out nothing else: a sign-off, work given by hand, the work of a role with no lead', () => {
      expect(who(work('rd_head', { kind: 'sign' }))).toEqual([]);
      expect(who(work('dard', { runStepId: null }))).toEqual([]);
      expect(who(work(null))).toEqual([]);
      expect(who(work('company_qa'))).toEqual([]);
      expect(who(work('vp'))).toEqual([]);
    });

    it('names the lead when it refuses', () => {
      expect(canAccess('tasks.assign', PEOPLE.dardEngineer as Actor, work('dard'))).toEqual({
        allowed: false,
        code: 'NOT_ALLOWED',
        whoCan: ['The DARD Lead', 'The people above them on the org chart'],
      });
      expect(
        canAccess('tasks.assign', PEOPLE.traumaLead as Actor, work('design_engineer')),
      ).toEqual({
        allowed: false,
        code: 'NOT_ALLOWED',
        whoCan: ['The R&D Lead of this product line', 'The people above them on the org chart'],
      });
    });

    it('lets whoever hands a waiting task out read it', () => {
      const waiting = { ...work('qc_inspector'), queueRole: 'qc_inspector' };
      const reads = (name: string) =>
        canAccess('tasks.readOne', PEOPLE[name] as Actor, waiting).allowed;
      expect(reads('dardLead')).toBe(true);
      expect(reads('head')).toBe(true);
      expect(reads('spineLead')).toBe(false);
      expect(reads('dardEngineer')).toBe(false);
    });
  });

  it('links a new task to a project only for people who work on it', () => {
    const project = { productLineId: 'spine', memberIds: ['user-1'] };
    const pme = actorFor('pme') as Actor;
    expect(canAccess('tasks.create', pme, { project: null }).allowed).toBe(true);
    expect(canAccess('tasks.create', pme, { project }).allowed).toBe(true);
    expect(canAccess('tasks.create', pme, { project: { ...project, memberIds: [] } })).toEqual({
      allowed: false,
      code: 'NOT_ALLOWED',
      whoCan: ['Members of this project'],
    });
  });
});

describe('giving work: assignment or request (the org chart)', () => {
  const SPINE = 'line-spine';
  const TRAUMA = 'line-trauma';
  const seed = (key: string) => POSITIONS.find((p) => p.key === key) as PositionSeed;
  const at = (positionKey: string, line: string | null = null): Actor =>
    actorIn(seed(positionKey).role, { positionKey, line });
  const toward = (positionKey: string, line: string | null = null, id = 'user-2') => ({
    id,
    roleKey: seed(positionKey).role,
    positionKey,
    productLineId: line,
  });
  const give = (from: Actor, to: string, line: string | null = null, onLineTeam = false) =>
    howToGive(from, toward(to, line), onLineTeam);

  const RND_ROLES = [
    'rd_head',
    'rd_lead',
    'design_engineer',
    'aems',
    'pme',
    'rd_ops',
    'dard',
    'qc_inspector',
    'graphics_designer',
  ];
  const IN_RND = POSITIONS.filter((p) => RND_ROLES.includes(p.role)).map((p) => p.key);
  const OUTSIDE = ['company_qa', 'quality_control', 'production', 'marketing'];

  it('is my own task when I give it to myself', () => {
    for (const p of POSITIONS) {
      expect(howToGive(at(p.key), toward(p.key, null, 'user-1'), false)).toBe('own');
    }
  });

  it('lets the Board assign to the VP only', () => {
    for (const board of ['managing_director', 'ceo']) {
      expect(give(at(board), 'vp')).toBe('work');
      for (const to of [...IN_RND, ...OUTSIDE, 'managing_director', 'ceo']) {
        expect(give(at(board), to)).toBe('request');
      }
    }
  });

  it('lets the VP assign to anyone in R&D, and ask everyone else', () => {
    for (const to of IN_RND) expect(give(at('vp'), to)).toBe('work');
    for (const to of ['managing_director', 'ceo', ...OUTSIDE]) {
      expect(give(at('vp'), to)).toBe('request');
    }
  });

  it('lets the Head assign to anyone in R&D below them, and ask everyone else', () => {
    for (const to of IN_RND.filter((k) => k !== 'rd_head')) {
      expect(give(at('rd_head'), to)).toBe('work');
    }
    for (const to of ['vp', 'managing_director', 'ceo', ...OUTSIDE]) {
      expect(give(at('rd_head'), to)).toBe('request');
    }
  });

  it("lets a Lead assign to their line's design engineers, and to anyone in R&D on their line's project teams", () => {
    const lead = at('rd_lead', SPINE);
    expect(give(lead, 'design_engineer', SPINE)).toBe('work');
    expect(give(lead, 'design_engineer', TRAUMA)).toBe('request');
    for (const to of [
      'metallurgy_expert',
      'ops_manager',
      'dard_engineer',
      'qc_inspector',
      'pme_staff',
    ]) {
      expect(give(lead, to, null, true)).toBe('work');
      expect(give(lead, to, null, false)).toBe('request');
    }
    for (const to of ['rd_head', 'rd_lead', 'vp', ...OUTSIDE]) {
      expect(give(lead, to, TRAUMA, true)).toBe('request');
    }
  });

  it('lets each manager assign to the people who report to them', () => {
    expect(give(at('dard_lead'), 'dard_engineer')).toBe('work');
    expect(give(at('dard_lead'), 'qc_inspector')).toBe('work');
    expect(give(at('dard_lead'), 'design_engineer', SPINE)).toBe('request');
    expect(give(at('ops_manager'), 'ops_analyst')).toBe('work');
    expect(give(at('ops_manager'), 'graphics_designer')).toBe('work');
    expect(give(at('ops_manager'), 'dard_engineer')).toBe('request');
    expect(give(at('pme_manager'), 'pme_staff')).toBe('work');
    expect(give(at('pme_manager'), 'ops_analyst')).toBe('request');
  });

  it('makes everything from everyone else a request', () => {
    const everyoneElse = [
      'design_engineer',
      'metallurgy_expert',
      'fea_expert',
      'ops_analyst',
      'graphics_designer',
      'dard_engineer',
      'qc_inspector',
      'pme_staff',
      ...OUTSIDE,
    ];
    for (const from of everyoneElse) {
      for (const to of POSITIONS.map((p) => p.key)) {
        if (to !== from)
          expect(give(at(from, SPINE), to, SPINE, true), `${from} → ${to}`).toBe('request');
      }
    }
  });
});

describe('chat rules', () => {
  it.each([
    'ai.chats.read',
    'ai.chats.write',
    'ai.feedback',
    'ai.attachments.read',
    'ai.web',
    'ai.choices',
  ] as const)('%s: only the person who started the chat, whatever their role', (permission) => {
    // The admin's own chats have a rule more: they are about test parts (P170, above).
    for (const who of SIGNED_IN) {
      const actor = actorFor(who) as Actor;
      expect(canAccess(permission, actor, { userId: 'user-1', context: {} }).allowed).toBe(true);
      expect(canAccess(permission, actor, { userId: 'user-2', context: {} })).toEqual({
        allowed: false,
        code: 'NOT_ALLOWED',
        whoCan: ['The person who started the chat'],
      });
    }
  });
});

describe('requests for more assistant use', () => {
  it('may be withdrawn only by the person who asked, whatever their role', () => {
    for (const who of SIGNED_IN) {
      const actor = actorFor(who) as Actor;
      expect(canAccess('ai.use.withdraw', actor, { userId: 'user-1' }).allowed).toBe(true);
      expect(canAccess('ai.use.withdraw', actor, { userId: 'user-2' })).toEqual({
        allowed: false,
        code: 'NOT_ALLOWED',
        whoCan: ['The person who asked'],
      });
    }
  });
});

describe('research run rules', () => {
  it.each(['research.read', 'research.write'] as const)(
    '%s: only the person who asked, whatever their role',
    (permission) => {
      for (const who of ROLE_KEYS) {
        const actor = actorFor(who) as Actor;
        const run = (userId: string) => ({ userId, shared: false });
        expect(canAccess(permission, actor, run('user-1')).allowed).toBe(true);
        expect(canAccess(permission, actor, run('user-2'))).toEqual({
          allowed: false,
          code: 'NOT_ALLOWED',
          whoCan: ['The person who asked for it'],
        });
      }
    },
  );

  it('opens a report to others once it is saved where they may read, and never lets them change it', () => {
    const shared = { userId: 'user-2', shared: true };
    for (const who of ROLE_KEYS) {
      const actor = actorFor(who) as Actor;
      expect(canAccess('research.read', actor, shared).allowed).toBe(true);
      expect(canAccess('research.write', actor, shared).allowed).toBe(false);
    }
  });
});

describe('proposal rules', () => {
  it.each(['proposals.read', 'proposals.write'] as const)(
    '%s: only the person it was prepared for',
    (permission) => {
      const actor = actorFor('vp') as Actor;
      expect(canAccess(permission, actor, { forUserId: 'user-1' }).allowed).toBe(true);
      expect(canAccess(permission, actor, { forUserId: 'user-2' })).toEqual({
        allowed: false,
        code: 'NOT_ALLOWED',
        whoCan: ['The person it was prepared for'],
      });
    },
  );
});

describe('template rules', () => {
  it.each(ROLE_KEYS)(
    '%s reads an active template; drafts and retired versions only for the VP and the Head',
    (who) => {
      const actor = actorFor(who) as Actor;
      expect(canAccess('templates.read', actor, { status: 'active' }).allowed).toBe(true);
      for (const status of ['draft', 'retired'] as const) {
        expect(canAccess('templates.read', actor, { status }).allowed).toBe(
          ['vp', 'rd_head'].includes(who),
        );
      }
    },
  );
});

describe('document access (need-to-know)', () => {
  const LINE = 'line-spine';
  const base: DocumentResource = {
    productLineId: LINE,
    memberIds: [],
    sensitivity: 'normal',
    boardPaper: false,
    checkpoint: false,
    addressedRoles: [],
    addressedUserIds: [],
  };
  const who = (
    roleKey: string,
    options: { line?: string; member?: boolean } = {},
  ): [Actor, string[]] => [
    actorIn(roleKey, { line: options.line ?? null }),
    options.member ? ['user-1'] : [],
  ];
  const access = (
    [actor, memberIds]: [Actor, string[]],
    resource: Partial<DocumentResource> = {},
  ) => documentAccess(actor, { ...base, memberIds, ...resource });

  it('gives a normal document to the VP, the Head, the Lead of its line and the team, and to no one else', () => {
    expect(access(who('vp'))).toBe('full');
    expect(access(who('rd_head'))).toBe('full');
    expect(access(who('rd_lead', { line: LINE }))).toBe('full');
    expect(access(who('rd_lead', { line: 'line-trauma' }))).toBe('none');
    expect(access(who('design_engineer', { member: true }))).toBe('full');
    expect(access(who('design_engineer'))).toBe('none');
    expect(access(who('board'))).toBe('none');
    expect(access(who('company_qa'))).toBe('none');
    expect(access(who('marketing'))).toBe('none');
  });

  it('gives the Board checkpoint papers only', () => {
    expect(access(who('board'), { checkpoint: true })).toBe('full');
    expect(access(who('board'), { checkpoint: false })).toBe('none');
  });

  it('gives a Board paper to the Board, the VP and the Head, and only its outcome to the Lead', () => {
    const paper = { boardPaper: true, checkpoint: true };
    expect(access(who('board'), paper)).toBe('full');
    expect(access(who('vp'), paper)).toBe('full');
    expect(access(who('rd_head'), paper)).toBe('full');
    expect(access(who('rd_lead', { line: LINE }), paper)).toBe('outcome');
    expect(access(who('rd_lead', { line: 'line-trauma' }), paper)).toBe('none');
    expect(access(who('design_engineer', { member: true }), paper)).toBe('none');
  });

  it('keeps budget figures to the Board, the VP, the Head, the Lead of the line and R&D Ops on the project', () => {
    const budget = { sensitivity: 'budget' as const };
    expect(access(who('board'), budget)).toBe('full');
    expect(access(who('vp'), budget)).toBe('full');
    expect(access(who('rd_head'), budget)).toBe('full');
    expect(access(who('rd_lead', { line: LINE }), budget)).toBe('full');
    expect(access(who('rd_lead', { line: 'line-trauma' }), budget)).toBe('none');
    expect(access(who('rd_ops', { member: true }), budget)).toBe('full');
    expect(access(who('rd_ops'), budget)).toBe('none');
    expect(access(who('design_engineer', { member: true }), budget)).toBe('none');
    expect(access(who('dard', { member: true }), budget)).toBe('none');
  });

  it('lets signers read what they are asked to sign', () => {
    // By role: an outside role anywhere; an R&D role only where it is in the project's scope.
    expect(access(who('company_qa'), { addressedRoles: ['company_qa'] })).toBe('full');
    expect(access(who('dard'), { addressedRoles: ['dard'] })).toBe('none');
    expect(access(who('dard', { member: true }), { addressedRoles: ['dard'] })).toBe('full');
    // By name, wherever they are.
    expect(access(who('dard'), { addressedUserIds: ['user-1'] })).toBe('full');
    // Even a budget annex or a Board paper.
    expect(
      access(who('company_qa'), { addressedRoles: ['company_qa'], sensitivity: 'budget' }),
    ).toBe('full');
  });

  it('shows drafts only to the people who work on the project', () => {
    const scope = { productLineId: LINE, memberIds: ['user-1'] };
    const draftsFor = (roleKey: string, line: string | null = null, member = false) =>
      canSeeDrafts(who(roleKey, { line: line ?? undefined })[0], {
        ...scope,
        memberIds: member ? ['user-1'] : [],
      });
    expect(draftsFor('vp')).toBe(true);
    expect(draftsFor('rd_head')).toBe(true);
    expect(draftsFor('rd_lead', LINE)).toBe(true);
    expect(draftsFor('design_engineer', null, true)).toBe(true);
    expect(draftsFor('board')).toBe(false);
    expect(draftsFor('company_qa')).toBe(false);
    expect(draftsFor('design_engineer')).toBe(false);
  });

  it('names who can when it refuses, without revealing the content', () => {
    const decision = canAccess('documents.read', who('design_engineer')[0], {
      ...base,
      sensitivity: 'budget',
    });
    expect(decision).toEqual({
      allowed: false,
      code: 'NOT_ALLOWED',
      whoCan: [
        'Board',
        'VP',
        'R&D Head',
        'The R&D Lead of this product line',
        'R&D Ops on the project',
      ],
    });
  });
});

describe('signature rows', () => {
  const row = (roleKeys: string[], assigneeId: string | null = null) => ({
    productLineId: 'line-spine',
    memberIds: [] as string[],
    roleKeys,
    assigneeId,
  });
  const as = (roleKey: string): Actor =>
    actorIn(roleKey, { line: roleKey === 'rd_lead' ? 'line-spine' : null });
  const reach = (actor: Actor, r: ReturnType<typeof row>, member = false) =>
    canAccess('signatures.sign', actor, { ...r, memberIds: member ? ['user-1'] : [] }).allowed;

  it('lets the named person sign, and no one else', () => {
    expect(reach(as('vp'), row(['vp'], 'user-1'))).toBe(true);
    expect(reach(as('vp'), row(['vp'], 'user-2'))).toBe(false);
  });

  it('lets anyone with the asked role sign, within the project’s scope', () => {
    expect(reach(as('vp'), row(['vp']))).toBe(true);
    expect(reach(as('rd_head'), row(['vp']))).toBe(false);
    expect(reach(as('dard'), row(['dard']))).toBe(false);
    expect(reach(as('dard'), row(['dard']), true)).toBe(true);
    expect(reach(as('company_qa'), row(['company_qa']))).toBe(true);
    // Reviewers may be asked as any one of several roles.
    expect(reach(as('rd_lead'), row(['dard', 'rd_lead']))).toBe(true);
  });
});

describe('endpoints', () => {
  it('each have exactly one implementation', () => {
    const implemented = IMPLEMENTATIONS.map((i) => i.endpoint.id).sort();
    expect(implemented).toEqual(ENDPOINTS.map((e) => e.id).sort());
  });
});

describe('AI tiers', () => {
  const ctx = (viaAi: boolean): RequestContext => ({
    orgId: 'org',
    requestId: 'req',
    actor: actorFor('rd_head'),
    sessionId: 's',
    viaAi,
  });
  const endpointWith = (aiTier: EndpointSpec['aiTier']): EndpointSpec => ({
    id: 'test.endpoint',
    method: 'POST',
    path: '/test',
    summary: 'test',
    auth: 'session',
    permission: 'me.read',
    aiTier,
  });

  it.each([
    ['read', true],
    ['auto', true],
    ['confirm', false],
    ['never', false],
    ['none', false],
  ] as const)('a "via AI" call to a %s endpoint → allowed: %s', (tier, allowed) => {
    const run = () => assertAiTier(endpointWith(tier), ctx(true));
    if (allowed) expect(run).not.toThrow();
    else expect(run).toThrow(expect.objectContaining({ code: 'AI_NOT_ALLOWED', status: 403 }));
  });

  it.each(['read', 'auto', 'confirm', 'never', 'none'] as const)(
    'a person calling a %s endpoint directly is not limited by the tier',
    (tier) => {
      expect(() => assertAiTier(endpointWith(tier), ctx(false))).not.toThrow();
    },
  );

  it('refuses signing in, signing up, signing off and every other endpoint the AI may not use', () => {
    const closed = ENDPOINTS.filter((e) => ['none', 'never', 'confirm'].includes(e.aiTier));
    expect(closed.map((e) => e.id)).toEqual(
      expect.arrayContaining([
        'auth.signIn',
        'projects.create',
        'steps.approve',
        'steps.sendBack',
        'steps.submit',
      ]),
    );
    for (const endpoint of closed) {
      expect(() => guard(endpoint, ctx(true))).toThrow(
        expect.objectContaining({ code: 'AI_NOT_ALLOWED' }),
      );
    }
  });

  it('lets only auto and confirm endpoints go on an action card, and only the person confirm one', () => {
    const proposable = IMPLEMENTATIONS.filter((i) => i.describe).map((i) => i.endpoint);
    expect(proposable.map((e) => e.id)).toEqual(
      expect.arrayContaining(['tasks.create', 'tasks.assign', 'deviations.record']),
    );
    for (const e of proposable) expect(['auto', 'confirm']).toContain(e.aiTier);
    for (const id of ['proposals.confirm', 'proposals.reject']) {
      expect(ENDPOINTS.find((e) => e.id === id)?.aiTier).toBe('never');
    }
  });
});

describe('deviation and notification rules', () => {
  const LINE = 'line-spine';
  const scope = { productLineId: LINE, memberIds: ['user-1'] };
  const as = (
    roleKey: string,
    userId = 'user-1',
    line: string | null = null,
    positionKey?: string,
  ): Actor => actorIn(roleKey, { userId, line, ...(positionKey && { positionKey }) });
  const placed = (positionKey: string, line: string | null = null): Person => ({
    positionKey,
    roleKey: POSITIONS.find((p) => p.key === positionKey)?.role as string,
    productLineId: line,
  });

  it('knows the chart: MD → VP → Head → Lead → designers, and the managers under the Head', () => {
    const above = (
      a: string,
      b: string,
      aLine: string | null = null,
      bLine: string | null = null,
    ) => isAbove(placed(a, aLine), placed(b, bLine), false);
    expect(above('rd_lead', 'design_engineer', 'spine', 'spine')).toBe(true);
    expect(above('rd_lead', 'design_engineer', 'spine', 'trauma')).toBe(false);
    expect(above('rd_head', 'design_engineer', null, 'trauma')).toBe(true);
    expect(above('vp', 'rd_lead', null, 'spine')).toBe(true);
    expect(above('managing_director', 'vp')).toBe(true);
    expect(above('ceo', 'vp')).toBe(true);
    expect(above('design_engineer', 'rd_lead', 'spine', 'spine')).toBe(false);
    expect(above('rd_lead', 'rd_lead', 'spine', 'spine')).toBe(false);
    expect(above('rd_lead', 'company_qa', 'spine')).toBe(false);
    expect(above('dard_lead', 'qc_inspector')).toBe(true);
    expect(above('dard_lead', 'dard_engineer')).toBe(true);
    expect(above('ops_manager', 'graphics_designer')).toBe(true);
    expect(above('rd_head', 'pme_staff')).toBe(true);
    expect(above('pme_manager', 'ops_analyst')).toBe(false);
    expect(above('admin', 'vp')).toBe(false);
    expect(above('vp', 'admin')).toBe(false);
  });

  it('opens a person’s record on My team to them and to their line of managers only', () => {
    const opens = (
      actor: Actor,
      positionKey: string,
      line: string | null = null,
      userId = 'user-5',
    ) => canAccess('team.read', actor, { userId, person: placed(positionKey, line) }).allowed;
    // Their own, whoever they are.
    expect(opens(as('pme', 'user-5'), 'pme_staff')).toBe(true);
    expect(opens(as('marketing', 'user-5'), 'marketing')).toBe(true);
    // Up the chart: the Lead of their line, the Head, the VP, both Board members.
    expect(opens(as('rd_lead', 'user-9', LINE), 'design_engineer', LINE)).toBe(true);
    expect(opens(as('rd_lead', 'user-9', 'line-trauma'), 'design_engineer', LINE)).toBe(false);
    expect(opens(as('rd_head', 'user-9'), 'design_engineer', LINE)).toBe(true);
    expect(opens(as('vp', 'user-9'), 'qc_inspector')).toBe(true);
    expect(opens(as('board', 'user-9'), 'qc_inspector')).toBe(true);
    expect(opens(as('board', 'user-9', null, 'ceo'), 'vp')).toBe(true);
    expect(opens(as('dard', 'user-9', null, 'dard_lead'), 'qc_inspector')).toBe(true);
    // A Lead runs the R&D staff on their projects, and is not their manager.
    expect(opens(as('rd_lead', 'user-9', LINE), 'pme_staff')).toBe(false);
    expect(opens(as('rd_lead', 'user-9', LINE), 'dard_engineer')).toBe(false);
    // Nobody looks up, sideways, or into a department that is on nobody's chart.
    expect(opens(as('design_engineer', 'user-9', LINE), 'rd_lead', LINE)).toBe(false);
    expect(opens(as('rd_lead', 'user-9', LINE), 'rd_lead', 'line-trauma')).toBe(false);
    expect(opens(as('board', 'user-9'), 'board')).toBe(false);
    expect(opens(as('board', 'user-9'), 'company_qa')).toBe(false);
    expect(opens(as('vp', 'user-9'), 'production')).toBe(false);
    const refusal = canAccess('team.read', as('qc_inspector', 'user-9'), {
      userId: 'user-5',
      person: placed('pme_staff'),
    });
    expect(refusal).toMatchObject({
      allowed: false,
      whoCan: ['The person themself', 'The people above them on the org chart'],
    });
  });

  it('shows a task’s words to whoever holds or gave it, and otherwise only as content of its project', () => {
    const task = { assigneeId: 'user-1', assignedBy: 'user-2' };
    const inside = { seesContent: true, atCheckpoint: false };
    expect(taskWordsVisible(as('pme', 'user-1'), task, null)).toBe(true);
    expect(taskWordsVisible(as('rd_lead', 'user-2'), task, null)).toBe(true);
    expect(taskWordsVisible(as('rd_head', 'user-9'), task, inside)).toBe(true);
    expect(taskWordsVisible(as('rd_head', 'user-9'), task, { ...inside, seesContent: false })).toBe(
      false,
    );
    // On no project, the words are nobody's but theirs.
    expect(taskWordsVisible(as('rd_head', 'user-9'), task, null)).toBe(false);
    // The Board reads a step's content only at its checkpoints.
    expect(taskWordsVisible(as('board', 'user-9'), task, inside)).toBe(false);
    expect(taskWordsVisible(as('board', 'user-9'), task, { ...inside, atCheckpoint: true })).toBe(
      true,
    );
  });

  it('puts a Lead above the R&D staff on their line projects, as the Lead runs them', () => {
    const lead = placed('rd_lead', 'spine');
    expect(isAbove(lead, placed('pme_staff'), true)).toBe(true);
    expect(isAbove(lead, placed('pme_staff'), false)).toBe(false);
    expect(isAbove(lead, placed('rd_head'), true)).toBe(false);
    expect(isAbove(lead, placed('company_qa'), true)).toBe(false);
  });

  const record = (actor: Actor, assigneeId: string | null) =>
    canAccess('deviations.record', actor, { ...scope, assigneeId }).allowed;

  it('lets the assignee, the Lead of the line and the Head record a deviation', () => {
    expect(record(as('pme', 'user-1'), 'user-1')).toBe(true);
    expect(record(as('pme', 'user-2'), 'user-1')).toBe(false);
    expect(record(as('rd_lead', 'user-9', LINE), 'user-1')).toBe(true);
    expect(record(as('rd_lead', 'user-9', 'line-trauma'), 'user-1')).toBe(false);
    expect(record(as('rd_head', 'user-9'), 'user-1')).toBe(true);
    expect(record(as('vp', 'user-9'), 'user-1')).toBe(false);
    expect(record(as('company_qa', 'user-9'), 'user-1')).toBe(false);
  });

  const review = (actor: Actor, recorder: Person, recordedById = 'user-1') =>
    canAccess('deviations.review', actor, { ...scope, recorder, recordedById });
  const staff = placed('pme_staff');
  const designer = placed('design_engineer', LINE);

  it('lets someone above the recorder on the chart, or the Lead of the line, confirm; never the person who recorded it', () => {
    expect(review(as('rd_lead', 'user-9', LINE), staff).allowed).toBe(true);
    expect(review(as('rd_lead', 'user-9', LINE), designer).allowed).toBe(true);
    expect(review(as('pme', 'user-1', null, 'pme_manager'), staff, 'user-5').allowed).toBe(true);
    expect(review(as('rd_head', 'user-9'), staff).allowed).toBe(true);
    expect(review(as('vp', 'user-9'), placed('rd_lead', LINE)).allowed).toBe(true);
    expect(review(as('pme', 'user-9', null, 'pme_staff'), staff).allowed).toBe(false);
    expect(review(as('rd_lead', 'user-9', LINE), placed('rd_lead', LINE)).allowed).toBe(false);
    expect(review(as('rd_head', 'user-1'), staff, 'user-1').allowed).toBe(false);
    expect(review(as('rd_lead', 'user-9', 'line-trauma'), staff).allowed).toBe(false);
    expect(review(as('dard', 'user-9', null, 'dard_lead'), placed('qc_inspector')).allowed).toBe(
      false,
    );
  });

  it('lets a manager confirm for the people who report to them when they are on the project', () => {
    expect(
      canAccess('deviations.review', as('dard', 'user-1', null, 'dard_lead'), {
        ...scope,
        recorder: placed('qc_inspector'),
        recordedById: 'user-5',
      }).allowed,
    ).toBe(true);
  });

  it('names who can confirm when a review is refused', () => {
    expect(review(as('pme', 'user-9', null, 'pme_staff'), staff)).toEqual({
      allowed: false,
      code: 'NOT_ALLOWED',
      whoCan: ['Asst. Manager, PME', 'The R&D Lead of this product line'],
    });
    expect(review(as('rd_head', 'user-9'), placed('managing_director'))).toEqual({
      allowed: false,
      code: 'NOT_ALLOWED',
      whoCan: ['Nobody: it is at the top of the line'],
    });
  });

  const comment = (actor: Actor, cause: { causeUserId: string | null; causeRole: string | null }) =>
    canAccess('deviations.comment', actor, { ...scope, ...cause }).allowed;

  it('lets only the person or role named as the cause comment', () => {
    expect(comment(as('dard', 'user-5'), { causeUserId: 'user-5', causeRole: null })).toBe(true);
    expect(comment(as('dard', 'user-6'), { causeUserId: 'user-5', causeRole: null })).toBe(false);
    expect(comment(as('vp', 'user-6'), { causeUserId: 'user-5', causeRole: null })).toBe(false);
    expect(comment(as('dard', 'user-1'), { causeUserId: null, causeRole: 'dard' })).toBe(true);
    expect(comment(as('pme', 'user-1'), { causeUserId: null, causeRole: 'dard' })).toBe(false);
  });

  const named = (actor: Actor, userId: string | null, user: Person | null) =>
    causeNameVisible(actor, { userId, user, ...scope });

  it('shows who caused a delay only to the VP, the Head, the people above them, and the person', () => {
    // The Board is above everyone on the chart, and sees a name as anyone above does (P153).
    expect(named(as('vp', 'user-9'), 'user-5', staff)).toBe(true);
    expect(named(as('rd_head', 'user-9'), 'user-5', staff)).toBe(true);
    expect(named(as('rd_lead', 'user-9', LINE), 'user-5', staff)).toBe(true);
    expect(named(as('rd_lead', 'user-9', 'line-trauma'), 'user-5', staff)).toBe(false);
    expect(named(as('rd_lead', 'user-9', LINE), 'user-5', placed('rd_head'))).toBe(false);
    expect(named(as('pme', 'user-5'), 'user-5', staff)).toBe(true);
    expect(named(as('pme', 'user-6'), 'user-5', staff)).toBe(false);
    expect(named(as('pme', 'user-1', null, 'pme_manager'), 'user-5', staff)).toBe(true);
    expect(named(as('board', 'user-9'), 'user-5', staff)).toBe(true);
    expect(named(as('company_qa', 'user-9'), 'user-5', staff)).toBe(false);
  });

  it('opens a notification only for the person it was sent to', () => {
    expect(
      canAccess('notifications.markRead', as('pme', 'user-1'), { userId: 'user-1' }).allowed,
    ).toBe(true);
    expect(
      canAccess('notifications.markRead', as('vp', 'user-2'), { userId: 'user-1' }).allowed,
    ).toBe(false);
  });
});
