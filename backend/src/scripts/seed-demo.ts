/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument -- a dev script that reads the API's JSON as the tests do */
import { readFile } from 'node:fs/promises';
import { addCalendarDays, dateOfInstant, stepLabel } from '@coal/shared';
import { buildApp } from '../app';
import { newId } from '../core/db/columns';
import { logRequest } from '../modules/ai/service';
import { createRuntime } from '../runtime';
import { OutboxDispatcher } from '../modules/events/dispatcher';
import { SUBSCRIPTIONS } from '../modules/events/subscriptions';
import { todayInIndia } from '../modules/documents/content';
import { MADE_UP_MODEL } from '../modules/documents/model';
import { buildDocx } from '../modules/templates/docx-builder';
import { recomputeAll } from '../modules/schedule/nightly';
import { createUser } from '../modules/users/service';

/**
 * Local demo data: made-up people, four projects in different states, half a year of work given
 * and finished, and half a year of use of the assistant, so every widget, My team and the admin's
 * Assistant use page have something to show (docs/dashboard.md, docs/my-team.md, docs/ai-use.md).
 * Run it once on an empty development database:
 *
 *   pnpm --filter @coal/backend seed:demo
 *
 * The past is made by moving the clock back while the steps are walked through, then restoring it.
 * A step is due a number of working days after it opens, so one meant to be in time is finished
 * within that many calendar days: it is then in time whatever day of the week this runs on.
 */
// The chart has more people than the sign-in limit allows in a minute.
process.env.SIGN_IN_LIMIT_PER_MINUTE ??= '1000';
const runtime = await createRuntime();
let daysAhead = 0;
runtime.deps.now = () => new Date(Date.now() + daysAhead * 86_400_000);
const app = await buildApp(runtime.deps);
const orgId = runtime.deps.config.orgId;

/**
 * Everyone on Jayon's R&D chart, with made-up first names: `[name, position, product line]`
 * (docs/roles-and-access.md#the-org-chart). A box with several seats is filled from the chart's headcount.
 */
const PEOPLE = {
  md: ['Mira', 'managing_director'],
  ceo: ['Chet', 'ceo'],
  vp: ['Vera', 'vp'],
  head: ['Hari', 'rd_head'],
  leadA: ['Arun', 'rd_lead', 'ART'],
  lead: ['Leela', 'rd_lead', 'SPN'],
  leadT: ['Lena', 'rd_lead', 'TRM'],
  designerA1: ['Ari', 'design_engineer', 'ART'],
  designerA2: ['Anya', 'design_engineer', 'ART'],
  designer: ['Dev', 'design_engineer', 'SPN'],
  designerS2: ['Divya', 'design_engineer', 'SPN'],
  designerT: ['Tara', 'design_engineer', 'TRM'],
  designerT2: ['Tom', 'design_engineer', 'TRM'],
  aems: ['Asha', 'metallurgy_expert'],
  fea: ['Fiona', 'fea_expert'],
  ops: ['Om', 'ops_manager'],
  analyst: ['Ola', 'ops_analyst'],
  graphics: ['Gita', 'graphics_designer'],
  graphics2: ['Gus', 'graphics_designer'],
  dard: ['Dina', 'dard_lead'],
  dardEngineer: ['Dan', 'dard_engineer'],
  qc: ['Quin', 'qc_inspector'],
  qc2: ['Queenie', 'qc_inspector'],
  pme: ['Pia', 'pme_manager'],
  pmeStaff: ['Pat', 'pme_staff'],
  qa: ['Quill', 'company_qa'],
  qualityControl: ['Qadir', 'quality_control'],
  production: ['Prem', 'production'],
  marketing: ['Olive', 'marketing'],
} as const;

type Key = keyof typeof PEOPLE;
const cookies = new Map<string, string>();
const ids = new Map<string, string>();

async function call(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  url: string,
  as: Key | null,
  payload?: unknown,
) {
  const res = await app.inject({
    method,
    url: `/api/v1${url}`,
    headers: as ? { cookie: cookies.get(as) as string } : {},
    ...(payload !== undefined && { payload: payload as object }),
  });
  const body = res.body ? res.json() : null;
  if (res.statusCode >= 300)
    throw new Error(`${method} ${url} as ${as}: ${res.statusCode} ${res.body}`);
  return { body, cookie: res.cookies.find((c) => c.name === 'coal_session')?.value };
}

const lines = new Map<string, string>(
  ((await call('GET', '/product-lines', null)).body.items as { id: string; code: string }[]).map(
    (l) => [l.code, l.id],
  ),
);

for (const [key, [name, positionKey, line]] of Object.entries(PEOPLE) as [
  Key,
  readonly [string, string, string?],
][]) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/sign-up',
    payload: { name, positionKey, ...(line && { productLineId: lines.get(line) }) },
  });
  if (res.statusCode === 409 && res.json().code === 'NAME_TAKEN') {
    console.log(
      `${name} already exists: this database has demo data. Reset it first (docker compose down -v).`,
    );
    process.exit(1);
  }
  if (res.statusCode !== 201)
    throw new Error(`Could not add ${name}: ${res.statusCode} ${res.body}`);
  cookies.set(key, `coal_session=${res.cookies.find((c) => c.name === 'coal_session')?.value}`);
  ids.set(key, res.json().user.id);
}

// The admin, who sets COAL up (docs/roles-and-access.md#the-admin). While the demo's setting is on
// it also moves between these people without signing out (#switching-people-for-the-demo).
await runtime.deps.db.transaction((tx) =>
  createUser(tx, orgId, { name: 'Admin', positionKey: 'admin' }, { reserved: true }),
);

const today = () => dateOfInstant(runtime.deps.now());
const on = (offset: number) => addCalendarDays(dateOfInstant(new Date()), offset);
type Line = 'ART' | 'SPN' | 'TRM';
const COOKIE_OF_ROLE: Record<string, (line: Line) => Key> = {
  vp: () => 'vp',
  rd_head: () => 'head',
  rd_lead: (line) => (line === 'SPN' ? 'lead' : line === 'ART' ? 'leadA' : 'leadT'),
  design_engineer: (line) =>
    line === 'SPN' ? 'designer' : line === 'ART' ? 'designerA1' : 'designerT',
  aems: () => 'aems',
  pme: () => 'pme',
  rd_ops: () => 'ops',
  dard: () => 'dard',
  qc_inspector: () => 'qc',
};

const go = async (name: string, line: Line, team: Key[], milestones: unknown[] = []) =>
  (
    await call('POST', '/projects', 'vp', {
      name,
      productLineId: lines.get(line),
      teamUserIds: team.map((k) => ids.get(k)),
      milestones,
    })
  ).body.project.id as string;

const stepOf = async (id: string, key: string) =>
  ((await call('GET', `/projects/${id}/route`, 'vp')).body.steps as any[]).find(
    (s) => s.key === key,
  );

/**
 * A step's work that waits for its role's lead (P164): the lead gives it to one of their people,
 * who joins the team and gets the project's later work for that role.
 */
async function giveOut(id: string, key: string, role: string, lead: Key, to: Key) {
  const task = (await stepOf(id, key)).tasks.find((t: any) => t.queueRole?.key === role);
  await call('POST', `/tasks/${task.id}/assign`, lead, { assigneeId: ids.get(to) });
}

async function submit(id: string, key: string, line: Line) {
  const step = await stepOf(id, key);
  const as = COOKIE_OF_ROLE[step.doers[0].key]!(line);
  await attach(id, key, as);
  await call('POST', `/projects/${id}/steps/${key}/submit`, as);
  return step;
}

/**
 * Uploads a made-up Word file as each document the Documents page marks as required for the step
 * (docs/documents-page.md), as the person who submits it. COAL turns it into the PDF people read,
 * as it does with Jayon's own Word files, so every demo document opens and previews.
 */
async function attach(id: string, key: string, as: Key) {
  const step = await stepOf(id, key);
  const project = (await call('GET', `/projects/${id}`, as)).body;
  const required = (step.documents as { code: string; name: string; required: boolean }[]).filter(
    (d) => d.required,
  );
  for (const document of required) {
    const bytes = madeUpDocx(document.name, project, step, PEOPLE[as][0]);
    await attachFile(id, key, as, document.code, `${document.code}.docx`, bytes);
  }
  // The implant design step also gets a made-up 3D model, so the 3D view has something to show.
  if (key === '7' && (step.documents as { code: string }[]).some((d) => d.code === 'MDL')) {
    await attachFile(id, key, as, 'MDL', 'made-up-plate.step', await readFile(MADE_UP_MODEL));
  }
}

/** Uploads one file as a document of the step. */
async function attachFile(
  id: string,
  key: string,
  as: Key,
  documentType: string,
  name: string,
  bytes: Buffer,
) {
  const { file, upload } = (
    await call('POST', '/files/upload-url', as, { name, size: bytes.length, origin: 'internal' })
  ).body;
  const put = await fetch(upload.url, {
    method: 'PUT',
    headers: upload.headers,
    body: new Uint8Array(bytes),
  });
  if (!put.ok) throw new Error(`Upload failed: ${put.status}`);
  await call('POST', `/files/${file.id}/complete`, as);
  await call('POST', `/projects/${id}/documents`, as, {
    stepKey: key,
    documentType,
    fileId: file.id,
  });
}

/** A short made-up document: what it is, its project and step, and words that say it is made up. */
function madeUpDocx(
  name: string,
  project: { code: string; name: string },
  step: { key: string; name: string },
  author: string,
): Buffer {
  return buildDocx(
    [
      { type: 'title', text: name },
      {
        type: 'rows',
        rows: [
          ['Project', `${project.code} · ${project.name}`],
          ['Step', `${stepLabel(step.key)} · ${step.name}`],
          ['Prepared by', author],
          ['Date', todayInIndia(runtime.deps.now())],
        ],
      },
      { type: 'heading', text: 'Summary' },
      {
        type: 'text',
        text: `A made-up ${name} for COAL's demo. It holds no real Jayon data.`,
      },
      { type: 'heading', text: 'Details' },
      {
        type: 'text',
        text: "The sections of Jayon's own form go here once its real template is in COAL.",
      },
    ],
    `${project.code} · made-up demo document`,
  );
}

async function approve(id: string, key: string, line: Line) {
  const step = await stepOf(id, key);
  if (!step.signer) return;
  for (const as of step.signer.key === 'board'
    ? (['md', 'ceo'] as Key[])
    : [COOKIE_OF_ROLE[step.signer.key]!(line)]) {
    await call('POST', `/projects/${id}/steps/${key}/approve`, as);
  }
}

async function finish(id: string, key: string, line: Line) {
  await submit(id, key, line);
  await approve(id, key, line);
}

const TEAM: Key[] = ['designer', 'aems', 'pme', 'ops', 'dard', 'qc'];

// 1. A Spine project, 50 days in: the Action Plan is signed, and two design steps are late. The
// VP's milestones: Board approval, reached on time, and the prototype approval to come. Nobody
// from DARD started on its team: the DARD Lead gave its first DARD work to her engineer, who has
// had the project's DARD work since.
daysAhead = -50;
const plate = await go(
  'Anterior cervical plate',
  'SPN',
  TEAM.filter((k) => k !== 'dard'),
  [
    { stepKey: '4', targetDate: on(-40) },
    { stepKey: '18', targetDate: on(120) },
  ],
);
await giveOut(plate, '2a', 'dard', 'dard', 'dardEngineer');
for (const key of ['1', '2', '2a', '3']) {
  daysAhead += 1;
  await finish(plate, key, 'SPN');
}
daysAhead = -44;
await finish(plate, '4', 'SPN');
daysAhead = -43;
const span = (from: number, to: number, stepKey: string, roles: string[]) =>
  roles.map((roleKey) => ({ stepKey, roleKey, plannedStart: on(from), plannedEnd: on(to) }));
await call('PUT', `/projects/${plate}/timeline/plan`, 'lead', {
  items: [
    ...span(-42, -30, '6', ['rd_lead', 'rd_ops', 'dard']),
    ...span(-42, -18, '7', ['design_engineer', 'aems']),
    ...span(-42, -25, '8', ['design_engineer', 'aems']),
    ...span(-29, -15, '9', ['rd_lead', 'rd_ops', 'dard']),
    ...span(100, 110, '25', ['vp']),
  ],
});
daysAhead = -42;
await finish(plate, '5', 'SPN');
daysAhead = -31;
await finish(plate, '6', 'SPN');

// Step 7 is late, and its designer has explained why; the Lead confirmed it.
daysAhead = -20;
const designTask =
  (await stepOf(plate, '7')).tasks.find((t: any) => t.assignee?.name === 'Dev') ??
  (await stepOf(plate, '7')).tasks[0];
const deviation = (
  await call('POST', '/deviations', 'designer', {
    taskId: designTask.id,
    reasonCode: 'vendor_delay',
    reasonText: 'The casting vendor sent the sample plates late.',
    causeType: 'outside',
    causeParty: 'A made-up casting vendor',
    newDate: on(3),
  })
).body;
daysAhead = -19;
await call('POST', `/deviations/${deviation.id}/review`, 'lead', {
  outcome: 'confirmed',
  note: 'Agreed.',
});

// 2. A Trauma project that started today, with no milestones yet. Its DARD work waits for the
// DARD Lead to give to someone.
daysAhead = 0;
await go('Tibial nail, 11 mm', 'TRM', ['designerT', 'pme', 'ops']);

// 3. A Spine project at the Board checkpoint, waiting for two signatures. Its Board approval
// milestone is already late; the launch and a meeting in the VP's own words are still to come.
daysAhead = -12;
const cage = await go('Interbody cage, PEEK', 'SPN', TEAM, [
  { stepKey: '4', targetDate: on(-3) },
  { title: 'Surgeon advisory meeting', targetDate: on(20) },
  { stepKey: '25', targetDate: on(400) },
]);
for (const key of ['1', '2', '2a', '3']) {
  daysAhead += 1;
  await finish(cage, key, 'SPN');
}
daysAhead = -7;
await submit(cage, '4', 'SPN');

// 4. An Arthroscopy project that started half a year ago, so My team has a past to show
// (docs/my-team.md): a step its signer returned, a Board that took its time, and design work
// finished late with its reasons recorded.
const ART_TEAM: Key[] = ['designerA1', 'aems', 'pme', 'ops', 'dard', 'qc'];
daysAhead = -170;
const anchor = await go('Suture anchor, 5.5 mm', 'ART', ART_TEAM);
daysAhead = -169;
await finish(anchor, '1', 'ART');
// The VP returns the survey once; it comes back the next day and is signed.
const survey = await submit(anchor, '2', 'ART');
daysAhead = -168;
await call('POST', `/projects/${anchor}/steps/2/return`, 'vp', {
  comment: 'The survey has no surgeons who do shoulder repairs.',
});
daysAhead = -167;
await call(
  'POST',
  `/projects/${anchor}/steps/2/submit`,
  COOKIE_OF_ROLE[survey.doers[0].key]!('ART'),
);
await approve(anchor, '2', 'ART');
for (const key of ['2a', '3']) {
  daysAhead += 1;
  await finish(anchor, key, 'ART');
}
// The Board signs eight days after it was asked.
daysAhead = -164;
await submit(anchor, '4', 'ART');
daysAhead = -156;
await approve(anchor, '4', 'ART');
daysAhead = -155;
await finish(anchor, '5', 'ART');
daysAhead = -152;
await finish(anchor, '6', 'ART');
// Outsourcing is settled in time, ten days after it opened. The prototypes then wait for the
// material, which nobody has recorded yet, so the project stands still without anyone's work
// being late.
daysAhead = -145;
await finish(anchor, '9', 'ART');

// The design steps run late. Each designer's task gets its reason: one waited for someone else,
// which the Lead confirmed; the other names the designer themself.
daysAhead = -96;
const taskOf = async (step: string, name: string) =>
  ((await stepOf(anchor, step)).tasks as any[]).find((t) => t.assignee?.name === name);
const lateDesign = async (step: string, body: Record<string, unknown>) => {
  const task = await taskOf(step, 'Ari');
  if (!task) return null;
  return (await call('POST', '/deviations', 'designerA1', { taskId: task.id, ...body })).body;
};
const waited = await lateDesign('7', {
  reasonCode: 'waiting_for_step',
  reasonText: 'The load cases came a month late.',
  causeType: 'person',
  causeUserId: ids.get('fea'),
  newDate: on(-90),
});
await lateDesign('8', {
  reasonCode: 'person_unavailable',
  reasonText: 'I was on leave for three weeks.',
  causeType: 'person',
  causeUserId: ids.get('designerA1'),
  newDate: on(-88),
});
daysAhead = -95;
if (waited) {
  await call('POST', `/deviations/${waited.id}/review`, 'leadA', {
    outcome: 'confirmed',
    note: 'Agreed: the analysis was late.',
  });
}
daysAhead = -92;
await finish(anchor, '7', 'ART');
daysAhead = -90;
await finish(anchor, '8', 'ART');

// Half a year of work given by hand: each manager to the people who report to them. Most of it
// is finished on time, some late with a reason, and a few tasks are still open, some past their
// date. `[due, done]` are days ago; done null is still open.
const GIVEN_TITLES = [
  'Check the drawing tolerances',
  'Update the fixture list',
  'Write up the bench test',
  'Compare the two surface finishes',
  'Collect the supplier quotes',
  'Review the inspection sheet',
  'Prepare the samples for the lab',
  'Tidy the model tree',
  'List the open design questions',
  'Summarise the surgeon feedback',
  'Check the packaging drawing',
  'Measure the trial parts',
];
const LATE_REASONS = [
  'The lab was booked that week.',
  'The supplier answered late.',
  'A more urgent job came first.',
  'The first samples were out of tolerance.',
];
const TEAMS: [Key, Key[]][] = [
  ['vp', ['head']],
  ['head', ['leadA', 'lead', 'leadT', 'aems', 'fea', 'ops', 'dard', 'pme']],
  ['leadA', ['designerA1', 'designerA2']],
  ['lead', ['designer', 'designerS2']],
  ['leadT', ['designerT', 'designerT2']],
  ['ops', ['analyst', 'graphics', 'graphics2']],
  ['dard', ['dardEngineer', 'qc', 'qc2']],
  ['pme', ['pmeStaff']],
];
// How one person's tasks went, as `[due, done]`: steady ones, one who slipped lately, one who
// improved, and one with work open past its date.
const PATTERNS: [number, number | null][][] = [
  [
    [165, 166],
    [140, 141],
    [118, 119],
    [96, 98],
    [70, 71],
    [52, 53],
    [33, 34],
    [14, 15],
    [-6, null],
  ],
  [
    [160, 161],
    [133, 134],
    [105, 106],
    [80, 81],
    [58, 52],
    [40, 33],
    [21, 12],
    [9, null],
    [-4, null],
  ],
  [
    [158, 150],
    [130, 121],
    [101, 96],
    [77, 78],
    [55, 56],
    [31, 32],
    [12, 13],
    [-8, null],
  ],
  [
    [152, 153],
    [124, 126],
    [99, 100],
    [73, 75],
    [47, 48],
    [26, 27],
    [8, 9],
    [-5, null],
    [-12, null],
  ],
  [
    [150, 151],
    [112, 113],
    [84, 79],
    [45, 46],
    [24, 25],
    [6, null],
    [3, null],
    [-10, null],
  ],
  [
    [144, 145],
    [90, 92],
    [62, 63],
    [36, 37],
    [17, 18],
    [-3, null],
  ],
];
let given = 0;
let person = 0;
for (const [manager, people] of TEAMS) {
  for (const who of people) {
    const pattern = PATTERNS[person % PATTERNS.length]!;
    person += 1;
    for (const [index, [due, done]] of pattern.entries()) {
      // Given two weeks before it is due.
      daysAhead = -(due + 14);
      const task = (
        await call('POST', '/tasks', manager, {
          title: GIVEN_TITLES[(person * 5 + index * 7) % GIVEN_TITLES.length],
          assigneeId: ids.get(who),
          dueOn: on(-due),
        })
      ).body.task;
      given += 1;
      if (done === null) continue;
      daysAhead = -done;
      await call('PATCH', `/tasks/${task.id}`, who, {
        status: 'done',
        ...(done < due && { lateReason: LATE_REASONS[(person + index) % LATE_REASONS.length] }),
      });
      // Now and then whoever gave it wants it done again.
      if (index === 5 && person % 3 === 0) {
        daysAhead = -done + 1;
        await call('POST', `/tasks/${task.id}/reopen`, manager, {
          comment: 'Two of the values are missing.',
          dueOn: on(-done + 6),
        });
        daysAhead = -done + 4;
        await call('PATCH', `/tasks/${task.id}`, who, { status: 'done' });
      }
    }
  }
}

// Half a year of made-up use of the assistant (docs/ai-use.md), so the admin's Assistant use page
// has something to show: working days only, more for the people who draft and design, and a
// steady made-up pattern rather than chance, so every run gives the same page.
daysAhead = 0;
const aiWeight = (key: Key): number =>
  key.startsWith('designer')
    ? 2.2
    : ['vp', 'head', 'lead', 'leadA', 'leadT'].includes(key)
      ? 1.6
      : ['md', 'ceo', 'production', 'marketing', 'qualityControl'].includes(key)
        ? 0.4
        : 1;
const usedOn = (key: Key, at: Date, costUsd: number) =>
  runtime.deps.db.transaction((tx) =>
    logRequest(
      tx,
      {
        id: newId(),
        orgId,
        chatId: null,
        userId: ids.get(key)!,
        provider: 'demo',
        model: 'made-up',
        purpose: 'demo',
        promptVersion: 'demo',
        modelCalls: 1,
        toolCalls: 0,
        inputTokens: 0,
        outputTokens: 0,
        costUsd,
        outcome: 'completed',
        errorCode: null,
        durationMs: 0,
      },
      [],
      at,
    ),
  );
let aiDays = 0;
for (const [index, key] of (Object.keys(PEOPLE) as Key[]).entries()) {
  for (let day = 180; day >= 1; day -= 1) {
    const at = new Date(Date.now() - day * 86_400_000);
    if ([0, 6].includes(at.getUTCDay())) continue;
    const wave = ((index * 7 + day * 13) % 10) / 10;
    if (wave < 0.3) continue;
    await usedOn(key, at, Number((aiWeight(key) * wave * 1.4).toFixed(4)));
    aiDays += 1;
  }
}
// The admin's limits: everyone, and more for the VP and the Head.
const adminCookie = `coal_session=${
  (
    await app.inject({ method: 'POST', url: '/api/v1/auth/sign-in', payload: { name: 'Admin' } })
  ).cookies.find((c) => c.name === 'coal_session')?.value
}`;
const asAdmin = await app.inject({
  method: 'PUT',
  url: '/api/v1/ai-use/limits',
  headers: { cookie: adminCookie },
  payload: {
    everyone: { day: 5, week: null, month: 60, year: null },
    roles: ['vp', 'rd_head'].map((roleKey) => ({
      roleKey,
      limits: { day: 10, week: null, month: 150, year: null },
    })),
  },
});
if (asAdmin.statusCode !== 200) throw new Error(`Could not set the AI limits: ${asAdmin.body}`);
// Two people near today's limit have asked for more.
await usedOn('designer', new Date(), 4.4);
await call('POST', '/ai/use/requests', 'designer', {
  reason: 'Writing up the bench test results for the review on Friday.',
});
await usedOn('designerS2', new Date(), 5.1);
await call('POST', '/ai/use/requests', 'designerS2', {
  reason: 'Checking a long standard against our drawings.',
});

daysAhead = 0;
const worked = await recomputeAll(runtime.deps, orgId);
// The messages for what happened in the past are delivered now and marked as read: the bell starts
// empty, and fills as you act.
await new OutboxDispatcher(runtime.deps.db, SUBSCRIPTIONS).drain();
for (const key of Object.keys(PEOPLE) as Key[]) await call('POST', '/notifications/read-all', key);
console.log(
  `Made ${Object.keys(PEOPLE).length} people and the admin, 4 projects, ${given} tasks given by hand (${worked} schedules worked out) and ${aiDays} days of assistant use, with 2 requests for more.`,
);
console.log(
  'Sign in by name: ' +
    Object.values(PEOPLE)
      .map(([name, position]) => `${name} (${position})`)
      .join(', ') +
    (runtime.deps.config.adminSwitching
      ? '. Sign in as Admin to move between everyone without signing out.'
      : '. Sign in as Admin to set COAL up; set ADMIN_SWITCHING=true to also move between people.'),
);
console.log(`Dates today: ${today()}`);
await app.close();
await runtime.pool.end();
