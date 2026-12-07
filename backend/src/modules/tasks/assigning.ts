import { and, eq, inArray, isNull, ne } from 'drizzle-orm';
import type { Executor } from '../../core/db/client';
import { ROLES } from '../org/catalogue';
import { assignableTo, assignersOf, leadPositionOfRole } from '../org/chart';
import { linesOfProjectIds } from '../rnd/service';
import { listActiveUsers, placedOf, type PlacedUser } from '../users/service';
import type { TaskRow } from './service';
import { tasks } from './tables';

/**
 * Work that waits to be given to someone (P164, docs/roles-and-access.md#who-gets-a-task). Nothing
 * is stored about who hands it out: it is asked of the org chart each time, so an empty lead's
 * seat passes the work to the nearest person above. The list of work to assign, its count, the
 * messages and the measure all ask here.
 */

/** The roles whose work a lead hands out: every role with a lead on the org chart. */
const LED_ROLES = ROLES.map((r) => r.key).filter((key) => leadPositionOfRole(key) !== null);

/** Does a role's waiting work go to a lead, or stay in a queue that is claimed from? */
export const hasLead = (roleKey: string): boolean => LED_ROLES.includes(roleKey);

/** Is this task waiting for a lead to give it to someone? A sign-off never is: any holder signs. */
export const waitsForLead = (
  task: Pick<TaskRow, 'assigneeId' | 'queueRole' | 'kind' | 'status'>,
): boolean =>
  task.assigneeId === null &&
  task.kind !== 'sign' &&
  (task.status === 'open' || task.status === 'waiting') &&
  !!task.queueRole &&
  hasLead(task.queueRole);

/** A task that waits, with the product line of its project and who hands it out now. */
export interface WaitingWork {
  task: TaskRow;
  productLineId: string | null;
  assigners: PlacedUser[];
}

/** The people who work in COAL now, each in their box. */
export const everyonePlaced = async (ex: Executor, orgId: string): Promise<PlacedUser[]> =>
  (await listActiveUsers(ex, orgId)).map(placedOf);

/** Of these tasks, the ones that wait for a lead, each with who hands it out now. */
export async function withAssigners(
  ex: Executor,
  orgId: string,
  rows: readonly TaskRow[],
  people?: readonly PlacedUser[],
): Promise<WaitingWork[]> {
  const waiting = rows.filter(waitsForLead);
  if (waiting.length === 0) return [];
  const everyone = people ?? (await everyonePlaced(ex, orgId));
  const lines = await linesOfProjectIds(
    ex,
    orgId,
    waiting.flatMap((t) => (t.subjectType === 'project' && t.subjectId ? [t.subjectId] : [])),
  );
  return waiting.map((task) => {
    const productLineId = (task.subjectId && lines.get(task.subjectId)?.id) || null;
    return {
      task,
      productLineId,
      assigners: assignersOf(task.queueRole as string, productLineId, everyone),
    };
  });
}

/** Every open task that waits for a lead to give it to someone, the earliest due first. */
export async function waitingToAssign(
  ex: Executor,
  orgId: string,
  people?: readonly PlacedUser[],
): Promise<WaitingWork[]> {
  const rows = await ex
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.orgId, orgId),
        inArray(tasks.status, ['open', 'waiting']),
        isNull(tasks.assigneeId),
        ne(tasks.kind, 'sign'),
        inArray(tasks.queueRole, LED_ROLES),
      ),
    )
    .orderBy(tasks.dueOn, tasks.createdAt, tasks.id);
  return withAssigners(ex, orgId, rows, people);
}

/** The work waiting for these people to give to someone, the earliest due first. */
export async function waitingForPeople(
  ex: Executor,
  orgId: string,
  userIds: readonly string[],
  people?: readonly PlacedUser[],
): Promise<WaitingWork[]> {
  if (userIds.length === 0) return [];
  return (await waitingToAssign(ex, orgId, people)).filter((w) =>
    w.assigners.some((a) => userIds.includes(a.id)),
  );
}

/** The people a role's work on a project of this line can be given to. */
export async function assignChoices(
  ex: Executor,
  orgId: string,
  roleKey: string,
  productLineId: string | null,
): Promise<PlacedUser[]> {
  return assignableTo(roleKey, productLineId, await everyonePlaced(ex, orgId));
}
