import type { RouteDefinition, StepKey } from '@coal/shared';
import type { Executor } from '../../core/db/client';
import {
  currentStepsOfRuns,
  getRuns,
  routesOfRuns,
  type RunRow,
  type RunStepRow,
} from '../process/service';
import { allProjects, memberIdsOf, type ProjectRow } from '../rnd/projects';
import { listProductLines } from '../rnd/service';
import { findUsersByIds } from '../users/service';

/** One project with everything the portfolio widgets read: its run, its steps' dates and its people. */
export interface PortfolioProject {
  project: ProjectRow;
  run: RunRow;
  route: RouteDefinition;
  steps: Map<StepKey, RunStepRow>;
  line: { id: string; code: string; name: string };
  memberIds: string[];
  /** The Lead on the project team, if there is one. */
  lead: string | null;
}

export async function loadPortfolio(ex: Executor, orgId: string): Promise<PortfolioProject[]> {
  const projects = await allProjects(ex, orgId);
  if (projects.length === 0) return [];
  const runs = await getRuns(
    ex,
    orgId,
    projects.map((p) => p.processRunId),
  );
  const [stepRows, routes, lines, members] = await Promise.all([
    currentStepsOfRuns(ex, [...runs.keys()]),
    // Each project's own route: its own steps for the stages it had started when the route changed.
    routesOfRuns(ex, [...runs.values()]),
    listProductLines(ex, orgId),
    memberIdsOf(
      ex,
      projects.map((p) => p.id),
    ),
  ]);
  const people = new Map(
    (await findUsersByIds(ex, orgId, [...members.values()].flat())).map((u) => [u.id, u]),
  );
  const lineById = new Map(lines.map((l) => [l.id, l]));
  const stepsOfRun = new Map<string, Map<StepKey, RunStepRow>>();
  for (const s of stepRows) {
    const map = stepsOfRun.get(s.runId) ?? new Map<StepKey, RunStepRow>();
    map.set(s.stepKey, s);
    stepsOfRun.set(s.runId, map);
  }

  return projects.flatMap((project) => {
    const run = runs.get(project.processRunId);
    const route = run ? routes.get(run.id) : undefined;
    const line = lineById.get(project.productLineId);
    if (!run || !route || !line) return [];
    const memberIds = members.get(project.id) ?? [];
    return [
      {
        project,
        run,
        route,
        steps: stepsOfRun.get(run.id) ?? new Map(),
        line: { id: line.id, code: line.code, name: line.name },
        memberIds,
        lead:
          memberIds.map((id) => people.get(id)).find((u) => u?.roleKey === 'rd_lead')?.name ?? null,
      },
    ];
  });
}

export const scopeOfProject = (p: PortfolioProject) => ({
  productLineId: p.project.productLineId,
  memberIds: p.memberIds,
});
