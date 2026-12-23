import {
  addWorkingDays,
  dateOfInstant,
  endOfWeek,
  type listDeviations,
  type listTasks,
  workingDaysBetween,
  type AssignChoices,
  type Candidate,
  type DateKey,
  type Deviation,
  type EndpointOutput,
  type MyWork,
  type Saying,
  type SummaryPart,
  type Task,
  type WidgetData,
  type WidgetKey,
  type WidgetRow,
  type WorkCalendar,
  type WorkFacts,
} from '@coal/shared';
import type { AppDeps } from '../../core/deps';
import { callEndpoint, type EndpointCall } from '../../core/http/call';
import { implementationOf } from '../../core/http/endpoint';
import { AppError } from '../../core/http/errors';
import { loadRun } from '../process/service';
import { findProject } from '../rnd/projects';
import { loadCalendar } from '../schedule/calendar';
import { getWidget } from '../widgets/service';
import type { LinkedPerson } from './links';

/**
 * What a person's messages are about, read as that person: every read goes through the endpoint a
 * screen would use, with its own checks, so WhatsApp can show nothing the person couldn't open.
 */

/** Runs an endpoint as the person, as their own act: never "via AI". */
export async function callAs<T = unknown>(
  deps: AppDeps,
  person: LinkedPerson,
  endpointId: string,
  call: EndpointCall,
): Promise<T> {
  const impl = implementationOf(endpointId);
  if (!impl) throw new Error(`No implementation for ${endpointId}`);
  return (await callEndpoint(impl, deps, person.ctx, person.actor, call)).output as T;
}

/** The same, or null where the record is gone or not the person's to see any more. */
export async function tryAs<T>(
  deps: AppDeps,
  person: LinkedPerson,
  endpointId: string,
  call: EndpointCall,
): Promise<T | null> {
  try {
    return await callAs<T>(deps, person, endpointId, call);
  } catch (error) {
    if (error instanceof AppError && error.status < 500) return null;
    throw error;
  }
}

export const sayingOf = (deps: AppDeps, today = dateOfInstant(deps.now())): Saying => ({
  level: deps.config.whatsapp.detail,
  today,
  ask: deps.config.whatsapp.detail !== 'nothing' && deps.ai !== null,
});

/** A project's code and name, and its steps' names: status, which everyone at Jayon can see. */
export async function placeOf(
  deps: AppDeps,
  projectId: string,
): Promise<{
  project: { code: string; name: string };
  stepName: (key: string) => string | null;
  isCheckpoint: (key: string) => boolean;
} | null> {
  const { orgId } = deps.config;
  const project = await findProject(deps.db, orgId, projectId);
  if (!project) return null;
  const { route } = await loadRun(deps.db, orgId, project.processRunId);
  const step = (key: string) => route.steps.find((s) => s.key === key);
  return {
    project: { code: project.code, name: project.name },
    stepName: (key) => step(key)?.name ?? null,
    isCheckpoint: (key) => step(key)?.checkpoint ?? false,
  };
}

const daysLateOf = (cal: WorkCalendar, due: DateKey | null, today: DateKey): number =>
  due && due < today ? Math.max(1, workingDaysBetween(cal, due, today)) : 0;

/** Where a task opens on the website. */
const pathOfTask = (task: Task): string =>
  task.subject && task.stepKey
    ? `/projects/${task.subject.id}?step=${encodeURIComponent(task.stepKey)}`
    : '/tasks';

export async function factsOfTask(deps: AppDeps, task: Task): Promise<WorkFacts> {
  const today = dateOfInstant(deps.now());
  const [place, cal] = await Promise.all([
    task.subject ? placeOf(deps, task.subject.id) : null,
    loadCalendar(deps.db, deps.config.orgId),
  ]);
  return {
    id: `task:${task.id}`,
    title: task.title,
    // The route names its own work; anything else was typed by someone.
    typed: !task.onPlan,
    project: place?.project ?? null,
    step: task.stepKey ? { key: task.stepKey, name: place?.stepName(task.stepKey) ?? null } : null,
    due: task.dueOn,
    daysLate: task.status === 'waiting' ? 0 : daysLateOf(cal, task.dueOn, today),
    by: task.assignedBy?.name ?? null,
    wants: task.wants,
    path: pathOfTask(task),
  };
}

export const readTask = (deps: AppDeps, person: LinkedPerson, id: string): Promise<Task | null> =>
  tryAs<Task>(deps, person, 'tasks.get', { params: { id } });

/** The people a waiting piece of work can go to, with their load, as the website's box shows them. */
export async function candidatesFor(
  deps: AppDeps,
  person: LinkedPerson,
  taskId: string,
): Promise<Candidate[]> {
  const out = await callAs<AssignChoices>(deps, person, 'tasks.assignChoices', {
    params: { id: taskId },
  });
  return out.people
    .filter((p) => !p.current)
    .map((p) => ({ id: p.person.id, name: p.person.name, ...p.now }));
}

/** A widget as the person sees it: the numbers and rows of their Dashboard. */
export const widgetOf = (
  deps: AppDeps,
  person: LinkedPerson,
  key: WidgetKey,
  tab?: string,
): Promise<WidgetData> =>
  getWidget(deps, person.ctx, person.actor, key, { view: 'expanded', ...(tab && { tab }) });

function factsOfRow(
  row: WidgetRow,
  o: { cal: WorkCalendar; today: DateKey; signature?: boolean },
): WorkFacts {
  const due = typeof row.cells.due === 'string' ? row.cells.due : null;
  const [code = '', ...name] = (row.subtitle ?? '').split(' · ');
  const project = typeof row.cells.project === 'string' ? row.cells.project : code;
  const isDocument = !!row.ref.requestId;
  return {
    id: isDocument ? `sign:${row.ref.requestId}` : `task:${row.ref.taskId}`,
    title: row.title,
    // A step's task follows its step, and only given work can be marked done from its row.
    typed: isDocument || row.actions.includes('done'),
    ...(isDocument && { plain: row.title.split(' · ')[0] ?? 'A document' }),
    project: project
      ? { code: project, name: isDocument ? '' : name.filter((n) => !/^step /.test(n)).join(' · ') }
      : null,
    step: row.ref.stepKey ? { key: row.ref.stepKey, name: null } : null,
    due,
    daysLate: daysLateOf(o.cal, due, o.today),
    by: null,
    path: row.link ?? '/tasks',
  };
}

/** What waits for the person, counted as My work on their Dashboard counts it. */
export async function myWorkOf(deps: AppDeps, person: LinkedPerson): Promise<MyWork> {
  const today = dateOfInstant(deps.now());
  const [cal, mine, assign] = await Promise.all([
    loadCalendar(deps.db, deps.config.orgId),
    widgetOf(deps, person, 'my-work'),
    widgetOf(deps, person, 'my-tasks', 'toAssign'),
  ]);
  const facts = (rows: WidgetRow[]) => rows.map((r) => factsOfRow(r, { cal, today }));
  const tasks = facts(mine.rows.filter((r) => r.cells.what === 'task'));
  const weekEnd = endOfWeek(today);
  return {
    tasks,
    toSign: facts(mine.rows.filter((r) => r.cells.what === 'signature')),
    toAssign: facts(assign.rows),
    toConfirm: mine.counts.find((c) => c.key === 'toConfirm')?.value ?? 0,
    laterThisWeek: tasks.filter((t) => t.due && t.due > today && t.due <= weekEnd).length,
  };
}

/** What the person gave others and is still open. */
export async function givenBy(
  deps: AppDeps,
  person: LinkedPerson,
): Promise<(WorkFacts & { to: string | null })[]> {
  const out = await callAs<EndpointOutput<typeof listTasks>>(deps, person, 'tasks.list', {
    query: { scope: 'sent', limit: 50 },
  });
  return Promise.all(
    out.items.map(async (t) => ({ ...(await factsOfTask(deps, t)), to: t.assignee?.name ?? null })),
  );
}

/** A delay whose reason waits for this person, or null when it is not theirs to confirm now. */
export async function delayToConfirm(
  deps: AppDeps,
  person: LinkedPerson,
  deviationId: string,
): Promise<Deviation | null> {
  const out = await callAs<EndpointOutput<typeof listDeviations>>(deps, person, 'deviations.list', {
    query: { 'filter[state]': 'review', limit: 100 },
  });
  return out.items.find((d) => d.id === deviationId && d.can.review) ?? null;
}

/** The parts of a summary that are a widget of the Dashboard. */
export const widgetOfPart = (part: SummaryPart): WidgetKey | null =>
  part === 'given' ? null : part;

/** A few working days to pick from: what a person most often means. */
export async function dayChoices(deps: AppDeps): Promise<DateKey[]> {
  const cal = await loadCalendar(deps.db, deps.config.orgId);
  const today = dateOfInstant(deps.now());
  return [1, 2, 3, 5, 10].map((n) => addWorkingDays(cal, today, n));
}
