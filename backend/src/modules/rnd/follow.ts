import { followRoute, type RouteDefinition } from '@coal/shared';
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
 * Projects following a change to the R&D route (docs/route-page.md#projects-under-way). The rule
 * is `followRoute` in `shared/`; moving one project is `followProject`. This is the sweep after
 * the admin puts a change into use, and the count the admin is shown before.
 */

/** How many projects under way a changed route would reach. Counts only: the admin sees no project. */
async function followCounts(
  ex: Executor,
  orgId: string,
  candidate: RouteDefinition,
): Promise<RouteReach> {
  const reach: RouteReach = { now: 0, later: 0 };
  for (const run of await runningRunsOf(ex, orgId, RND_ROUTE)) {
    const loaded = await loadRun(ex, orgId, run.id);
    if (followRoute(loaded.route, candidate, loaded.state).follows) reach.now += 1;
    else reach.later += 1;
  }
  return reach;
}

/**
 * Moves every project under way that can follow to the route in use, each in its own change with
 * its run locked, so one project that can't be moved doesn't stop the others. What happens to a
 * project is recorded as COAL's doing: the admin who changed the route is not on any project.
 * A project left waiting follows by itself when the step that holds it back is finished
 * (`performAction`).
 */
async function followProjects(
  deps: AppDeps,
  orgId: string,
  actor: Actor,
): Promise<{ followed: RunLabel[]; waiting: RunLabel[] }> {
  const latest = await latestVersion(deps.db, orgId, RND_ROUTE);
  const behind = new Set(
    (await runningRunsOf(deps.db, orgId, RND_ROUTE))
      .filter((run) => run.processVersionId !== latest?.id)
      .map((run) => run.id),
  );
  const followed: RunLabel[] = [];
  const waiting: RunLabel[] = [];
  for (const project of await allProjects(deps.db, orgId)) {
    if (!behind.has(project.processRunId)) continue;
    const label = { id: project.id, label: project.code };
    try {
      const outcome = await change(deps.db, systemContext(orgId, 'route'), async (tx, log) => {
        const env = await loadEnv(tx, orgId, actor, project.id, { forUpdate: true });
        return followProject(tx, log, env, { deps, preview: false });
      });
      if (outcome?.follows) followed.push(label);
      else if (outcome && outcome.when === 'later') waiting.push(label);
    } catch (error) {
      console.error(`project ${project.code} could not follow the changed route`, error);
      waiting.push(label);
    }
  }
  return { followed, waiting };
}

export const rndRouteFollower: RouteFollower = { count: followCounts, follow: followProjects };
