import type { ChoiceOption, OfferChoicesBody } from '@coal/shared';
import type { AppDeps } from '../../core/deps';
import type { RequestContext } from '../../core/http/context';
import { validationFailed } from '../../core/http/errors';
import { positionSeed } from '../org/catalogue';
import { findProject } from '../rnd/projects';
import { findUsersByIds, positionOf } from '../users/service';

/**
 * What the assistant offers to pick from (docs/whatsapp-messages.md#choices). People and projects
 * come as ids and are named here from the records, so the assistant can choose what to offer but
 * can't make up a person. Names and positions, and a project's code, are open to everyone.
 */
export async function choicesOf(
  deps: AppDeps,
  ctx: RequestContext,
  body: OfferChoicesBody,
): Promise<ChoiceOption[]> {
  if (body.people) {
    const users = new Map(
      (await findUsersByIds(deps.db, ctx.orgId, body.people)).map((u) => [u.id, u]),
    );
    return body.people.map((id) => {
      const user = users.get(id);
      if (!user || user.roleKey === 'admin') {
        throw validationFailed(`There is no person with the id ${id}.`, 'people');
      }
      return {
        label: user.name.slice(0, 60),
        detail: positionSeed(positionOf(user))?.title ?? null,
      };
    });
  }
  if (body.projects) {
    return Promise.all(
      body.projects.map(async (id) => {
        const project = await findProject(deps.db, ctx.orgId, id);
        if (!project) throw validationFailed(`There is no project with the id ${id}.`, 'projects');
        // The code alone: what is shown beside it depends on the channel, and the name is content there.
        return { label: project.code, detail: null };
      }),
    );
  }
  return (body.words ?? []).map((w) => ({ label: w.label, detail: w.detail ?? null }));
}
