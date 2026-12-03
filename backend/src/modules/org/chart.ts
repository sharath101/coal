import { POSITIONS, ROLES, positionSeed } from './catalogue';

/**
 * Who reports to whom (docs/roles-and-access.md#the-org-chart). Pure: the permission rules, the
 * Dashboard and the reminders all ask it, so the chart has one home.
 */

/** Where a person sits: their box, and their product line where the box has one. */
export interface Placed {
  positionKey: string;
  productLineId: string | null;
}

const ROLE_DEPARTMENT = new Map(ROLES.map((r) => [r.key, r.department]));

/** The position one step up, if any. */
export const positionAbove = (positionKey: string): string | null =>
  positionSeed(positionKey)?.reportsTo ?? null;

/** The role of a position. */
export const roleOfPosition = (positionKey: string): string | null =>
  positionSeed(positionKey)?.role ?? null;

/** Is the position part of R&D (including the VP's and the Head's)? The Board and the admin aren't. */
export function inRnd(positionKey: string): boolean {
  const role = roleOfPosition(positionKey);
  if (!role) return false;
  return role === 'vp' || ROLE_DEPARTMENT.get(role) === 'RND';
}

/**
 * Is `above` anywhere above `below` on the chart? A box with one seat per product line only
 * counts for the people of its own line, so the Spine Lead is above Spine's design engineers and
 * not Trauma's. The Board sits above everyone else, as the MD and the CEO both sign as it.
 */
export function isAboveOnChart(above: Placed, below: Placed): boolean {
  const topRole = roleOfPosition(above.positionKey);
  const lowRole = roleOfPosition(below.positionKey);
  if (!topRole || !lowRole || topRole === 'admin' || lowRole === 'admin') return false;
  if (topRole === 'board') return lowRole !== 'board';
  for (let up = positionAbove(below.positionKey); up; up = positionAbove(up)) {
    if (up !== above.positionKey) continue;
    return !positionSeed(up)?.perProductLine || above.productLineId === below.productLineId;
  }
  return false;
}

/** Positions that report directly to this one, in the order of the chart. */
export const reportsOf = (positionKey: string): string[] =>
  POSITIONS.filter((p) => p.reportsTo === positionKey).map((p) => p.key);

/** Does anyone report to this position? (A manager, who therefore sees a team.) */
export const isManager = (positionKey: string): boolean => reportsOf(positionKey).length > 0;

/** Does this box lead people? Someone reports to it, or it is the Board's, which the VP reports to. */
export const leadsPeople = (positionKey: string): boolean =>
  isManager(positionKey) || roleOfPosition(positionKey) === 'board';

/** A person in their box. */
export interface ChartPerson extends Placed {
  id: string;
}

const isBoardBox = (positionKey: string) => roleOfPosition(positionKey) === 'board';

/**
 * Who someone reports to: whoever holds the nearest box above theirs that has anyone in it, so an
 * empty Lead's seat makes that line's design engineers the Head's. A box with a seat per product
 * line counts only for its own line. The Board is one box: the MD and the CEO both.
 */
export function managersOf<P extends ChartPerson>(person: Placed, everyone: readonly P[]): P[] {
  for (let up = positionAbove(person.positionKey); up; up = positionAbove(up)) {
    const box = up;
    const perLine = positionSeed(box)?.perProductLine;
    const holders = isBoardBox(box)
      ? everyone.filter((p) => isBoardBox(p.positionKey))
      : everyone.filter(
          (p) => p.positionKey === box && (!perLine || p.productLineId === person.productLineId),
        );
    if (holders.length > 0) return holders;
  }
  return [];
}

/** Who reports to whom among these people (docs/my-team.md#who-is-in-my-team). */
export interface ReportingLines<P extends ChartPerson> {
  /** One of the people, by id. */
  person(id: string): P | null;
  /** The people this person reports to. */
  managers(id: string): P[];
  /** The people who report to this person: the ones they manage. */
  reports(id: string): P[];
  /** Everyone below this person: their reports, their reports' reports, and so on. */
  below(id: string): P[];
  /** The line of managers from one person down to another, both included; null when there is none. */
  chain(fromId: string, toId: string): P[] | null;
}

/**
 * The reporting lines of the people given, in their order. My team, the Dashboard's cards about
 * people and the measures all ask this, so "the people below me" means one thing.
 */
export function reportingLines<P extends ChartPerson>(everyone: readonly P[]): ReportingLines<P> {
  const byId = new Map(everyone.map((p) => [p.id, p]));
  const managerIds = new Map<string, string[]>();
  const reportIds = new Map<string, string[]>();
  for (const person of everyone) {
    const managers = managersOf(person, everyone).filter((m) => m.id !== person.id);
    managerIds.set(
      person.id,
      managers.map((m) => m.id),
    );
    for (const m of managers) reportIds.set(m.id, [...(reportIds.get(m.id) ?? []), person.id]);
  }
  const people = (ids: readonly string[]) => ids.map((id) => byId.get(id) as P);
  const below = (id: string): string[] => {
    const found = new Set<string>();
    const queue = [...(reportIds.get(id) ?? [])];
    for (let next = queue.shift(); next; next = queue.shift()) {
      if (found.has(next) || next === id) continue;
      found.add(next);
      queue.push(...(reportIds.get(next) ?? []));
    }
    // In the order the people were given.
    return everyone.filter((p) => found.has(p.id)).map((p) => p.id);
  };
  return {
    person: (id) => byId.get(id) ?? null,
    managers: (id) => people(managerIds.get(id) ?? []),
    reports: (id) => people(reportIds.get(id) ?? []),
    below: (id) => people(below(id)),
    chain: (fromId, toId) => {
      if (!byId.has(fromId) || !byId.has(toId)) return null;
      // Walk up from the lower person; the first manager at each box is the line shown.
      const paths: string[][] = [[toId]];
      const seen = new Set<string>([toId]);
      for (let path = paths.shift(); path; path = paths.shift()) {
        const top = path[0] as string;
        if (top === fromId) return people(path);
        for (const m of managerIds.get(top) ?? []) {
          if (seen.has(m)) continue;
          seen.add(m);
          paths.push([m, ...path]);
        }
      }
      return null;
    },
  };
}

/**
 * May `above` open the record of `below` on My team: is `below` in the line under them? As
 * `isAboveOnChart`, except that the Board stands above only the people whose line reaches it (the
 * VP and everyone under), not the departments R&D works with, who are on nobody's chart.
 */
export function inLineBelow(above: Placed, below: Placed): boolean {
  if (!isAboveOnChart(above, below)) return false;
  if (!isBoardBox(above.positionKey)) return true;
  for (let up = positionAbove(below.positionKey); up; up = positionAbove(up)) {
    if (isBoardBox(up)) return true;
  }
  return false;
}
