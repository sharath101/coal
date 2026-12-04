import {
  changeRoute as changeRouteEndpoint,
  getProcess,
  getProcessStep,
  getRouteSetup,
  listProcesses,
} from '@coal/shared';
import { implement } from '../../core/http/endpoint';
import { notFound } from '../../core/http/errors';
import { latestVersion, listLatestVersions } from './service';
import { changeRoute, routeSetup } from './setup';

export const processRoutes = [
  implement(listProcesses, async ({ deps, ctx }) => ({
    items: (await listLatestVersions(deps.db, ctx.orgId)).map((v) => ({
      key: v.key,
      version: v.version,
      name: v.route.name,
      departmentCode: v.route.department,
      stepCount: v.route.steps.length,
    })),
  })),

  implement(getProcess, async ({ deps, ctx, params }) => {
    const version = await latestVersion(deps.db, ctx.orgId, params.key);
    if (!version) throw notFound('process');
    return version.route;
  }),

  implement(getProcessStep, async ({ deps, ctx, params }) => {
    const version = await latestVersion(deps.db, ctx.orgId, params.key);
    const step = version?.route.steps.find((s) => s.key === params.step);
    if (!step) throw notFound('step');
    return step;
  }),

  // Setting a route up: the admin's (docs/route-page.md).
  implement(getRouteSetup, ({ deps, ctx, params }) => routeSetup(deps.db, ctx.orgId, params.key)),

  implement(changeRouteEndpoint, ({ deps, ctx, actor, params, query, body }) =>
    changeRoute(deps, ctx, actor, params.key, body, query.preview),
  ),
];
