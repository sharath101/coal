import {
  askForMoreAi,
  decideAiRequest,
  getAiUsePeople,
  getAiUseSetup,
  getMyAiUse,
  putAiLimits,
  withdrawAiRequest,
} from '@coal/shared';
import { implement } from '../../core/http/endpoint';
import * as use from './use';

/** A person's own use of the assistant, and the admin's page of limits and requests (docs/ai-use.md). */
export const aiUseRoutes = [
  implement(getMyAiUse, ({ deps, ctx, actor }) =>
    use.myAiUse(deps.db, ctx.orgId, actor, deps.now()),
  ),

  implement(askForMoreAi, ({ deps, ctx, actor, body }) => use.askForMore(deps, ctx, actor, body)),

  implement(withdrawAiRequest, ({ deps, ctx, actor, params }) =>
    use.withdrawRequest(deps, ctx, actor, params.id),
  ),

  // The admin's (P154).
  implement(getAiUseSetup, ({ deps, ctx }) => use.aiUseSetup(deps.db, ctx.orgId, deps.now())),

  implement(getAiUsePeople, ({ deps, ctx, query }) =>
    use.aiUsePeople(deps.db, ctx.orgId, query.period, deps.now()),
  ),

  implement(putAiLimits, ({ deps, ctx, body }) => use.putLimits(deps, ctx, body)),

  implement(decideAiRequest, ({ deps, ctx, actor, params, body }) =>
    use.decideRequest(deps, ctx, actor, params.id, body),
  ),
];
