import type { Executor } from '../../core/db/client';
import { ROLES, positionSeed } from '../org/catalogue';
import { assignersOf, leadPositionOfRole } from '../org/chart';
import {
  findActiveUsersByRole,
  listActiveUsers,
  placedOf,
  positionOf,
  type UserRow,
} from '../users/service';

/**
 * Who gets a task (docs/roles-and-access.md#who-gets-a-task), in this order:
 * 1. the project team member who holds the role; if several do, the one in the role's leading
 *    position where the role works that way (P155);
 * 2. for the Lead role, the Lead of the project's product line; for VP and Head, the person
 *    holding the role;
 * 3. otherwise it waits for the lead of the role to give it to one of their people (P164). A
 *    sign-off, and the work of a role with no lead on the org chart, waits in the role's queue,
 *    which anyone with the role can claim.
 */
export interface Routing {
  assignee: UserRow | null;
  queueRole: string | null;
  /** Who hands it out, when it waits to be given to someone. Empty for a queue that is claimed from. */
  assigners: UserRow[];
  /** Shown in previews, when a task goes to nobody yet. */
  warning: string | null;
}

/**
 * A role whose step work goes to its lead when they are on the team, however many others with the
 * role join: the Asst. Manager, R&D Ops is the R&D Ops of every step, and gives parts of it to the
 * people below him (P155). Which box leads a role is the chart's to say (`leadPositionOfRole`).
 */
const LEAD_TAKES_THE_WORK: readonly string[] = ['rd_ops'];

const ROLE_NAMES = new Map(ROLES.map((r) => [r.key, r.name]));
export const roleName = (key: string) => ROLE_NAMES.get(key) ?? key;

const assigned = (assignee: UserRow): Routing => ({
  assignee,
  queueRole: null,
  assigners: [],
  warning: null,
});

/** "Asha or Ravi", for the people a task waits for. */
export const namesOf = (people: readonly { name: string }[]): string =>
  people.map((p) => p.name).join(' or ');

export async function routeRole(
  ex: Executor,
  orgId: string,
  scope: { productLineId: string },
  team: UserRow[],
  role: string,
  /** `sign`: a sign-off, which any holder of the role signs, so no lead hands it out. */
  options: { sign?: boolean } = {},
): Promise<Routing> {
  const name = roleName(role);
  const lead = options.sign ? null : leadPositionOfRole(role);
  /** Nobody has it yet: its lead gives it to someone, or with no lead it is claimed from the queue. */
  const waiting = async (why: string): Promise<Routing> => {
    if (!lead) {
      return {
        assignee: null,
        queueRole: role,
        assigners: [],
        warning: `${why}, so this goes to the ${name} queue.`,
      };
    }
    const everyone = (await listActiveUsers(ex, orgId)).map(placedOf);
    const assigners = assignersOf(role, scope.productLineId, everyone);
    const who =
      assigners.length > 0 ? namesOf(assigners) : `the ${positionSeed(lead)?.title ?? name}`;
    return {
      assignee: null,
      queueRole: role,
      assigners,
      warning: `${why}, so this waits for ${who} to assign it.`,
    };
  };

  const onTeam = team.filter((u) => u.roleKey === role);
  if (onTeam.length === 1) return assigned(onTeam[0] as UserRow);
  if (LEAD_TAKES_THE_WORK.includes(role)) {
    const leading = onTeam.filter((u) => positionOf(u) === leadPositionOfRole(role));
    if (leading.length === 1) return assigned(leading[0] as UserRow);
  }
  if (onTeam.length > 1) return waiting(`Several ${name} people are on the team`);

  const personal = ['rd_lead', 'vp', 'rd_head'].includes(role);
  const holders = await findActiveUsersByRole(ex, orgId, role, {
    productLineId: role === 'rd_lead' ? scope.productLineId : null,
  });
  if (personal && holders.length === 1) return assigned(holders[0] as UserRow);
  if (holders.length === 0) return waiting(`No ${name} user yet`);
  return waiting(personal ? `Several ${name} people could take this` : `No ${name} is on the team`);
}
