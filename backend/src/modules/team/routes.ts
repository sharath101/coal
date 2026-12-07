import { getMyTeam, getTeamChart, getTeamPerson, getTeamPersonWork } from '@coal/shared';
import { implement } from '../../core/http/endpoint';
import * as service from './service';

/** My team and a person's record (docs/my-team.md). Reading only: nothing here changes anything. */
export const teamRoutes = [
  implement(getMyTeam, ({ deps, ctx, actor, query }) => service.teamOf(deps, ctx, actor, query)),

  implement(getTeamChart, ({ deps, ctx, actor }) => service.chartOf(deps, ctx, actor)),

  implement(getTeamPerson, ({ deps, ctx, actor, params, query }) =>
    service.personRecord(deps, ctx, actor, params.id, query.period),
  ),

  implement(getTeamPersonWork, ({ deps, ctx, actor, params, query }) =>
    service.personWork(deps, ctx, actor, params.id, query),
  ),
];
