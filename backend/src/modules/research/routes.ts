import {
  getResearch as getResearchEndpoint,
  listResearch as listResearchEndpoint,
  offerResearch as offerResearchEndpoint,
  saveResearch as saveResearchEndpoint,
  startResearch as startResearchEndpoint,
  stopResearch as stopResearchEndpoint,
} from '@coal/shared';
import { implement } from '../../core/http/endpoint';
import { startResearch } from './chat';
import { getRun, listRuns, saveRun, stopRun } from './service';

export const researchRoutes = [
  implement(
    startResearchEndpoint,
    ({ deps, ctx, actor, body }) => startResearch(deps, ctx, actor, body),
    { rateLimit: () => ({ max: 60, timeWindow: '1 minute' }) },
  ),

  implement(listResearchEndpoint, ({ deps, ctx, actor, query }) =>
    listRuns(deps, ctx, actor, query),
  ),

  implement(getResearchEndpoint, ({ deps, ctx, actor, params }) =>
    getRun(deps, ctx, actor, params.id),
  ),

  implement(stopResearchEndpoint, ({ deps, ctx, actor, params }) =>
    stopRun(deps, ctx, actor, params.id),
  ),

  implement(saveResearchEndpoint, ({ deps, ctx, actor, params, body }) =>
    saveRun(deps, ctx, actor, params.id, body.projectId),
  ),

  // Only words for a button: the person reads the question, and starts the research or not.
  implement(offerResearchEndpoint, ({ body }) => Promise.resolve({ question: body.question })),
];
