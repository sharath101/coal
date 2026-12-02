import {
  createDashboard,
  getWidget as getWidgetEndpoint,
  listDashboards,
  listWidgets as listWidgetsEndpoint,
  updateDashboard,
} from '@coal/shared';
import { implement } from '../../core/http/endpoint';
import * as service from './service';
import { createView, dashboardSetup, updateView } from './views';

export const widgetsRoutes = [
  implement(listWidgetsEndpoint, ({ deps, ctx, actor }) => service.listWidgets(deps, ctx, actor)),

  implement(getWidgetEndpoint, ({ deps, ctx, actor, params, query }) =>
    service.getWidget(deps, ctx, actor, params.key, query),
  ),

  // Setting up Dashboards: the admin's (docs/dashboard-views.md#the-dashboards-page).
  implement(listDashboards, ({ deps, ctx }) => dashboardSetup(deps.db, ctx.orgId)),

  implement(createDashboard, ({ deps, ctx, body }) => createView(deps, ctx, body)),

  implement(updateDashboard, ({ deps, ctx, params, body }) =>
    updateView(deps, ctx, params.id, body),
  ),
];
