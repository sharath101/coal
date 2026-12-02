import {
  addCalendarDays,
  calendarDaysBetween,
  dateOfInstant,
  directInputs,
  FINISHED_STATUSES,
  HealthReason,
  OPEN_STATUSES,
  type Tone,
  type WidgetBreakdown,
} from '@coal/shared';
import { roleName } from '../rnd/routing';
import { evaluateRuns, nextMilestones, type EvaluatedMilestone } from '../schedule/milestones';
import {
  count,
  healthTone,
  lineGroup,
  projectLink,
  row,
  rowLimit,
  type WidgetBody,
  type WidgetContext,
} from './context';
import { isRunning } from './delays';
import { loadPortfolio, type PortfolioProject } from './portfolio';

const isFinished = (status: string | undefined) => FINISHED_STATUSES.includes(status as never);

const matchesProject = (w: WidgetContext, p: PortfolioProject) =>
  !w.filters.project || p.project.id === w.filters.project || p.project.code === w.filters.project;

/** The next checkpoint of each running project, with whether its inputs are ready. */
export async function upcomingCheckpoints(w: WidgetContext): Promise<WidgetBody> {
  const portfolio = await loadPortfolio(w.deps.db, w.ctx.orgId);
  const items: { at: string; late: boolean; r: ReturnType<typeof row> }[] = [];
  for (const p of portfolio) {
    if (p.run.status !== 'active' || !matchesProject(w, p)) continue;
    const step = p.route.steps.find(
      (s) =>
        s.checkpoint &&
        !isFinished(p.steps.get(s.key)?.status) &&
        p.steps.get(s.key)?.status !== 'cancelled',
    );
    if (!step) continue;
    const state = p.steps.get(step.key);
    const date = state?.forecastEnd ?? state?.plannedEnd ?? null;
    const waiting = directInputs(p.route, step).filter((k) => !isFinished(p.steps.get(k)?.status));
    const late = !!state?.plannedEnd && state.plannedEnd < w.today && state.status !== 'locked';
    const soon = !!date && date <= addCalendarDays(w.today, 14);
    items.push({
      at: date ?? '9999-12-31',
      late,
      r: row({
        id: `${p.project.id}:${step.key}`,
        title: `Step ${step.key}: ${step.name}`,
        subtitle: `${p.project.code} · ${p.project.name}`,
        link: projectLink(p.project.id, step.key),
        group: lineGroup(p.line),
        tone: late ? 'danger' : waiting.length > 0 && soon ? 'warning' : 'neutral',
        cells: {
          project: p.project.code,
          step: step.key,
          date,
          inputs:
            waiting.length === 0
              ? 'Ready'
              : `Waiting on ${waiting.map((k) => `step ${k}`).join(', ')}`,
          signer: step.signer ? roleName(step.signer) : '',
        },
        actions: ['open'],
        ref: { projectId: p.project.id, stepKey: step.key },
      }),
    });
  }
  items.sort((a, b) => a.at.localeCompare(b.at));
  const soon = items.filter((i) => i.at <= addCalendarDays(w.today, 14));
  const late = items.filter((i) => i.late);
  // A number shows its own part alone.
  const shown =
    w.filters.show === 'within14Days' ? soon : w.filters.show === 'overdue' ? late : items;
  const part = (show: string) => ({
    widget: 'upcoming-checkpoints' as const,
    filters: { show },
  });
  return {
    counts: [
      count('upcoming', items.length),
      count(
        'within14Days',
        soon.length,
        soon.length > 0 ? 'warning' : 'neutral',
        part('within14Days'),
      ),
      count('overdue', late.length, late.length > 0 ? 'danger' : 'neutral', part('overdue')),
    ],
    tabs: [],
    tab: null,
    total: shown.length,
    rows: shown.slice(0, rowLimit(w)).map((i) => i.r),
  };
}

const projectRow = (p: PortfolioProject, w: WidgetContext, milestone?: EvaluatedMilestone) => {
  const open = [...p.steps.entries()].filter(([, s]) => OPEN_STATUSES.includes(s.status));
  const next =
    open
      .map(([, s]) => s.plannedEnd)
      .filter((d): d is string => !!d)
      .sort()[0] ?? null;
  const status = p.run.status === 'active' ? [] : [{ label: p.run.status.replace('_', ' ') }];
  // Why it is amber or red, as stored with its health: the first reason is the gravest.
  const reason = HealthReason.safeParse(p.run.healthReasons[0]).data;
  return row({
    id: p.project.id,
    title: `${p.project.code} · ${p.project.name}`,
    subtitle: p.line.name,
    link: projectLink(p.project.id),
    group: lineGroup(p.line),
    tone: healthTone(p.run.health),
    badges: [
      ...status.map((b) => ({ ...b, tone: 'neutral' as const })),
      ...(milestone?.status === 'late'
        ? [{ label: 'Milestone late', tone: 'danger' as const }]
        : milestone?.status === 'at_risk'
          ? [{ label: 'Milestone at risk', tone: 'warning' as const }]
          : []),
    ],
    cells: {
      code: p.project.code,
      line: p.line.code,
      stage: p.run.stage,
      health: p.run.health,
      reason: reason?.code ?? null,
      reasonStep: reason?.step ?? null,
      reasonMilestone: reason?.milestone ?? null,
      reasonDays: reason?.days ?? null,
      next,
      ...(milestone && { milestone: milestone.title, milestoneDue: milestone.row.targetDate }),
      steps: open.map(([k]) => k).join(', '),
      lead: p.lead,
      daysInStage: daysInStage(p, w),
      launch: p.run.forecastLaunch,
    },
    actions: ['open'],
    ref: { projectId: p.project.id },
  });
};

/** Days since the first step of the current stage opened. */
function daysInStage(p: PortfolioProject, w: WidgetContext): number | null {
  const opened = p.route.steps
    .filter((s) => s.stage === p.run.stage)
    .map((s) => p.steps.get(s.key)?.openedAt)
    .filter((d): d is Date => !!d)
    .map((d) => dateOfInstant(d))
    .sort()[0];
  return opened ? calendarDaysBetween(opened, w.today) : null;
}

const HEALTH_ORDER: Record<string, number> = { red: 0, amber: 1, green: 2 };

/** The projects I am on, or lead. */
export async function myProjects(w: WidgetContext): Promise<WidgetBody> {
  const portfolio = await loadPortfolio(w.deps.db, w.ctx.orgId);
  const mine = portfolio.filter(
    (p) =>
      p.memberIds.includes(w.actor.userId) ||
      (w.actor.roleKey === 'rd_lead' && w.actor.productLineId === p.project.productLineId),
  );
  mine.sort(
    (a, b) =>
      (HEALTH_ORDER[a.run.health ?? 'green'] ?? 3) - (HEALTH_ORDER[b.run.health ?? 'green'] ?? 3) ||
      (a.run.forecastLaunch ?? '').localeCompare(b.run.forecastLaunch ?? ''),
  );
  const red = mine.filter((p) => p.run.health === 'red').length;
  const amber = mine.filter((p) => p.run.health === 'amber').length;
  // A number shows its own part alone: the projects off track, or at risk.
  const listed = w.filters.show ? mine.filter((p) => p.run.health === w.filters.show) : mine;
  const shown = listed.slice(0, rowLimit(w));
  const next = await nextMilestones(
    w.deps.db,
    w.ctx.orgId,
    shown.map((p) => ({
      runId: p.run.id,
      route: p.route,
      running: ['active', 'on_hold'].includes(p.run.status),
    })),
    w.now,
  );
  return {
    counts: [
      count('projects', mine.length),
      count('red', red, red > 0 ? 'danger' : 'neutral', {
        widget: 'my-projects',
        filters: { show: 'red' },
      }),
      count('amber', amber, amber > 0 ? 'warning' : 'neutral', {
        widget: 'my-projects',
        filters: { show: 'amber' },
      }),
    ],
    tabs: [],
    tab: null,
    total: listed.length,
    rows: shown.map((p) => projectRow(p, w, next.get(p.run.id))),
  };
}

const HEALTH_PARTS: readonly { key: string; health: string; tone: Tone }[] = [
  { key: 'onTrack', health: 'green', tone: 'good' },
  { key: 'atRisk', health: 'amber', tone: 'warning' },
  { key: 'offTrack', health: 'red', tone: 'danger' },
];

/** The projects of each product line by health, the lines in the order of their names. */
function healthByLine(projects: PortfolioProject[]): WidgetBreakdown {
  const lines = new Map<string, { name: string; projects: PortfolioProject[] }>();
  for (const p of projects) {
    const line = lines.get(p.line.id) ?? { name: p.line.name, projects: [] };
    line.projects.push(p);
    lines.set(p.line.id, line);
  }
  return [...lines.entries()]
    .sort(([, a], [, b]) => a.name.localeCompare(b.name))
    .map(([key, line]) => ({
      key,
      name: line.name,
      parts: HEALTH_PARTS.map((part) => ({
        key: part.key,
        value: line.projects.filter((p) => p.run.health === part.health).length,
        tone: part.tone,
      })),
    }));
}

/**
 * Every project, and how each is doing. The card is about the projects that are running: how many
 * are on track, at risk and off track, the same by product line, and the worst first, each with
 * why. The panel lists every project, with how many are in each stage.
 */
export async function pipeline(w: WidgetContext): Promise<WidgetBody> {
  const portfolio = await loadPortfolio(w.deps.db, w.ctx.orgId);
  const f = w.filters;
  const narrowed = portfolio
    .filter((p) => !f.line || p.line.code === f.line || p.line.id === f.line)
    .filter((p) => !f.stage || String(p.run.stage) === f.stage);
  const shown = narrowed.filter((p) => !f.health || p.run.health === f.health);
  shown.sort(
    (a, b) =>
      (HEALTH_ORDER[a.run.health ?? 'green'] ?? 3) - (HEALTH_ORDER[b.run.health ?? 'green'] ?? 3) ||
      (a.run.forecastLaunch ?? '').localeCompare(b.run.forecastLaunch ?? ''),
  );

  if (w.view === 'expanded') {
    const running = portfolio.filter(isRunning);
    const red = running.filter((p) => p.run.health === 'red').length;
    const amber = running.filter((p) => p.run.health === 'amber').length;
    return {
      counts: [
        // In the panel a number sets its own filter, and keeps the line.
        ...[1, 2, 3, 4, 5, 6].map((s) =>
          count(`stage${s}`, running.filter((p) => p.run.stage === s).length, 'neutral', {
            widget: 'pipeline',
            filters: { ...(f.line && { line: f.line }), stage: String(s) },
          }),
        ),
        count('red', red, red > 0 ? 'danger' : 'neutral', {
          widget: 'pipeline',
          filters: { ...(f.line && { line: f.line }), health: 'red' },
        }),
        count('amber', amber, amber > 0 ? 'warning' : 'neutral', {
          widget: 'pipeline',
          filters: { ...(f.line && { line: f.line }), health: 'amber' },
        }),
      ],
      tabs: [],
      tab: null,
      total: shown.length,
      rows: shown.slice(0, rowLimit(w)).map((p) => projectRow(p, w)),
    };
  }

  // The card: the running projects its filters leave. Its numbers follow what it is narrowed to,
  // so a card for one line, or for the projects off track, never shows a count of the others.
  const running = shown.filter(isRunning);
  const rows = running;
  const of = (health: string) => running.filter((p) => p.run.health === health).length;
  const narrowing = { ...(f.line && { line: f.line }), ...(f.stage && { stage: f.stage }) };
  const milestones = await evaluateRuns(
    w.deps.db,
    w.ctx.orgId,
    running.map((p) => ({ runId: p.run.id, route: p.route })),
    w.now,
  );
  const lateMilestones = [...milestones.values()].flat().filter((m) => m.status === 'late').length;
  return {
    counts: [
      count('projects', running.length),
      count('onTrack', of('green'), 'neutral', {
        widget: 'pipeline',
        filters: { ...narrowing, health: 'green' },
      }),
      count('atRisk', of('amber'), of('amber') > 0 ? 'warning' : 'neutral', {
        widget: 'pipeline',
        filters: { ...narrowing, health: 'amber' },
      }),
      count('offTrack', of('red'), of('red') > 0 ? 'danger' : 'neutral', {
        widget: 'pipeline',
        filters: { ...narrowing, health: 'red' },
      }),
      count('lateMilestones', lateMilestones, lateMilestones > 0 ? 'danger' : 'neutral', {
        widget: 'delays-risks',
        ...(f.line && { filters: { line: f.line } }),
      }),
    ],
    breakdown: healthByLine(running),
    tabs: [],
    tab: null,
    total: rows.length,
    rows: rows.slice(0, rowLimit(w)).map((p) => projectRow(p, w)),
  };
}
