import { takeRoute, type RouteDefinition } from '@coal/shared';
import { change } from '../../core/db/change';
import type { Executor } from '../../core/db/client';
import type { AppDeps } from '../../core/deps';
import { systemContext, type Actor } from '../../core/http/context';
import type { RouteFollower, RouteReach, RunLabel } from '../process/followers';
import { latestVersion, loadRun, runningRunsOf } from '../process/service';
import { RND_ROUTE, followProject } from './actions';
import { loadEnv } from './env';
import { allProjects } from './projects';

/**
 * Projects taking a change to the R&D route (docs/route-page.md#projects-under-way). The rule is
 * `takeRoute` in `shared/`: a project keeps its own steps for every stage it has started, and
 * takes the route in use for the rest. Moving one project is `followProject`. This is the sweep
 * after the admin puts a change into use, and the count the admin is shown before.
 */

/** How many projects under way a changed route would reach. Counts only: the admin sees no project. */
async function followCounts(
  ex: Executor,
  orgId: string,
  candidate: RouteDefinition,
): Promise<RouteReach> {
  const reach: RouteReach = { next: 0, notReached: 0 };
  for (const run of await runningRunsOf(ex, orgId, RND_ROUTE)) {
    const loaded = await loadRun(ex, orgId, run.id);
    const outcome = takeRoute(loaded.route, candidate, loaded.state);
    if (outcome.taken && !outcome.same) reach.next += 1;
    else reach.notReached += 1;
  }
  return reach;
}

/**
 * Has every project under way take the route in use, each in its own change with its run locked,
 * so one project that can't be moved doesn't stop the others. What happens to a project is
 * recorded as COAL's doing: the admin who changed the route is not on any project. A project
 * that could not be moved is tried again at its next action (`performAction`).
 */
async function followProjects(
  deps: AppDeps,
  orgId: string,
  actor: Actor,
): Promise<{ taking: RunLabel[]; notReached: RunLabel[]; left: RunLabel[] }> {
  const latest = await latestVersion(deps.db, orgId, RND_ROUTE);
  const behind = new Set(
    (await runningRunsOf(deps.db, orgId, RND_ROUTE))
      .filter((run) => run.processVersionId !== latest?.id)
      .map((run) => run.id),
  );
  const taking: RunLabel[] = [];
  const notReached: RunLabel[] = [];
  const left: RunLabel[] = [];
  for (const project of await allProjects(deps.db, orgId)) {
    if (!behind.has(project.processRunId)) continue;
    const label = { id: project.id, label: project.code };
    try {
      const outcome = await change(deps.db, systemContext(orgId, 'route'), async (tx, log) => {
        const env = await loadEnv(tx, orgId, actor, project.id, { forUpdate: true });
        return followProject(tx, log, env, { deps, preview: false });
      });
      if (!outcome) continue;
      if (!outcome.taken) left.push(label);
      else if (outcome.same) notReached.push(label);
      else taking.push(label);
    } catch (error) {
      console.error(`project ${project.code} could not take the changed route`, error);
      left.push(label);
    }
  }
  return { taking, notReached, left };
}

export const rndRouteFollower: RouteFollower = { count: followCounts, follow: followProjects };
