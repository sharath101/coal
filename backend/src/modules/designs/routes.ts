import {
  confirmDesignSizes,
  createDesign,
  createTestPart,
  getDesign,
  getDesignProposal,
  getDesignVersionLinks,
  getProposalLinks,
  keepDrawingNotes,
  listDesignProjects,
  listDesigns,
  listTestParts,
  proposeDesign,
  readForDrawing,
  reportDesignBuild,
  reportDesignRefusal,
  saveDesignVersion,
  updateDesign,
} from '@coal/shared';
import { implement } from '../../core/http/endpoint';
import * as service from './service';

export const designsRoutes = [
  implement(listDesignProjects, async ({ deps, ctx, actor }) => ({
    items: await service.listProjects(deps, ctx, actor),
  })),
  implement(listDesigns, ({ deps, ctx, actor, params }) =>
    service.listDesigns(deps, ctx, actor, params.id),
  ),
  implement(createDesign, ({ deps, ctx, actor, params, body }) =>
    service.createDesign(deps, ctx, actor, params.id, body.name),
  ),
  implement(listTestParts, ({ deps, ctx }) => service.listTestParts(deps, ctx)),
  implement(createTestPart, ({ deps, ctx, actor }) => service.createTestPart(deps, ctx, actor)),
  implement(getDesign, ({ deps, ctx, actor, params }) =>
    service.getDesign(deps, ctx, actor, params.id),
  ),
  implement(updateDesign, ({ deps, ctx, actor, params, body }) =>
    service.updateDesign(deps, ctx, actor, params.id, body),
  ),
  implement(proposeDesign, ({ deps, ctx, actor, params, body }) =>
    service.propose(deps, ctx, actor, params.id, body),
  ),
  implement(getDesignProposal, ({ deps, ctx, actor, params }) =>
    service.getProposal(deps, ctx, actor, params.id, params.n),
  ),
  implement(confirmDesignSizes, ({ deps, ctx, actor, params, body }) =>
    service.confirmSizes(deps, ctx, actor, params.id, params.n, body.names),
  ),
  implement(getProposalLinks, ({ deps, ctx, actor, params }) =>
    service.proposalLinks(deps, ctx, actor, params.id, params.n),
  ),
  implement(reportDesignBuild, ({ deps, ctx, actor, params, body }) =>
    service.reportBuild(deps, ctx, actor, params.id, params.n, body.facts),
  ),
  implement(reportDesignRefusal, ({ deps, ctx, actor, params, body }) =>
    service.reportRefusal(deps, ctx, actor, params.id, params.n, body.what),
  ),
  implement(readForDrawing, ({ deps, ctx, actor, params, body }) =>
    service.readForDrawing(deps, ctx, actor, params.id, body),
  ),
  implement(keepDrawingNotes, ({ deps, ctx, actor, params, body }) =>
    service.keepDrawingNotes(deps, ctx, actor, params.id, body),
  ),
  implement(saveDesignVersion, ({ deps, ctx, actor, params, body }) =>
    service.saveVersion(deps, ctx, actor, params.id, body),
  ),
  implement(getDesignVersionLinks, ({ deps, ctx, actor, params }) =>
    service.versionLinks(deps, ctx, actor, params.id, params.n),
  ),
];
