import type { Audience } from '@coal/shared';
import type { Actor } from '../../core/http/context';
import { isManager } from '../org/chart';

/**
 * Does a widget have something to say to this person (docs/dashboard-views.md#views)? A card whose
 * widget does not match is left off their page, and the widget refuses them. This is not what
 * keeps content need-to-know: each widget counts only what the viewer may see.
 */
export function matchesAudience(actor: Actor, audience: Audience): boolean {
  if (audience === 'everyone') return true;
  // People report to them on the org chart. The Board sees department totals, never people.
  return actor.roleKey !== 'board' && isManager(actor.positionKey);
}

/** In words, for the refusal: who a widget of this audience is for. */
export const AUDIENCE_NAMES: Record<Audience, string> = {
  everyone: 'Anyone signed in',
  has_people_below: 'Anyone with people reporting to them',
};
