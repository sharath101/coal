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
    const holders = holdersOf(up, person.productLineId, everyone);
    if (holders.length > 0) return holders;
  }
  return [];
}

/** The people in a box. The Board is one box; a box with a seat per line holds only that line's. */
function holdersOf<P extends ChartPerson>(
  box: string,
  productLineId: string | null,
  everyone: readonly P[],
): P[] {
  if (isBoardBox(box)) return everyone.filter((p) => isBoardBox(p.positionKey));
  const perLine = positionSeed(box)?.perProductLine;
  return everyone.filter(
    (p) => p.positionKey === box && (!perLine || p.productLineId === productLineId),
  );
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

/**
 * The box that hands out a role's step work (P164, docs/roles-and-access.md#who-gets-a-task): the
 * role's own box that stands above its others (the DARD Lead over the DARD engineers), or else the
 * one box its positions report to (the Lead of a line over its design engineers). Null where the
 * role has no such box, or only the Board's: that role keeps its queue.
 */
export function leadPositionOfRole(roleKey: string): string | null {
  if (roleKey === 'board' || roleKey === 'admin') return null;
  const boxes = POSITIONS.filter((p) => p.role === roleKey);
  const keys = new Set(boxes.map((p) => p.key));
  const tops = boxes.filter((p) => !p.reportsTo || !keys.has(p.reportsTo));
  const [top] = tops;
  if (!top) return null;
  if (tops.length === 1 && boxes.length > 1) return top.key;
  const above = new Set(tops.map((p) => p.reportsTo));
  if (above.size !== 1 || !top.reportsTo || isBoardBox(top.reportsTo)) return null;
  return top.reportsTo;
}

/**
 * May this person hand out a role's work on a project of this line? They sit in the role's lead
 * box (their own line's, where the box has a seat per line) or anywhere above it, so the Head and
 * the VP cover a lead who is away. Never the Board, which only reads a project at a checkpoint.
 */
export function handsOut(person: Placed, roleKey: string, productLineId: string | null): boolean {
  const lead = leadPositionOfRole(roleKey);
  if (!lead || isBoardBox(person.positionKey)) return false;
  for (let box: string | null = lead; box; box = positionAbove(box)) {
    if (box !== person.positionKey) continue;
    return !positionSeed(box)?.perProductLine || person.productLineId === productLineId;
  }
  return false;
}

/**
 * Who hands out a role's work now: whoever holds the role's lead box, or with nobody in it the
 * nearest box above with anyone in it, as `managersOf` does. Empty where the role has no lead, or
 * nobody below the Board could take it.
 */
export function assignersOf<P extends ChartPerson>(
  roleKey: string,
  productLineId: string | null,
  everyone: readonly P[],
): P[] {
  const lead = leadPositionOfRole(roleKey);
  for (let box = lead; box && !isBoardBox(box); box = positionAbove(box)) {
    const holders = holdersOf(box, productLineId, everyone);
    if (holders.length > 0) return holders;
  }
  return [];
}

/**
 * Who a role's work can be given to: the people holding the role who report to whoever hands it
 * out (of the project's line, where their box has a seat per line), and that person themself when
 * they hold the role, as the DARD Lead does.
 */
export function assignableTo<P extends ChartPerson>(
  roleKey: string,
  productLineId: string | null,
  everyone: readonly P[],
): P[] {
  const assigners = new Set(assignersOf(roleKey, productLineId, everyone).map((p) => p.id));
  if (assigners.size === 0) return [];
  return everyone.filter((p) => {
    if (roleOfPosition(p.positionKey) !== roleKey) return false;
    if (assigners.has(p.id)) return true;
    if (positionSeed(p.positionKey)?.perProductLine && p.productLineId !== productLineId) {
      return false;
    }
    return managersOf(p, everyone).some((m) => assigners.has(m.id));
  });
}

/** A box as the whole chart is drawn from: what `chartBoxes` needs of a position. */
export interface ChartBoxPosition {
  key: string;
  title: string;
  roleKey: string;
  reportsTo: string | null;
  perProductLine: boolean;
  seats: number | null;
  selfService: boolean;
}

/** One box of the whole chart (docs/my-team.md#the-org-chart). */
export interface ChartBox<P, L> {
  /** The position's key; with a seat per product line, the key and the line; `board` for the Board. */
  id: string;
  /** The box above it; null at the top. */
  parentId: string | null;
  /** The position's title; null for the Board, whose people each keep their own. */
  title: string | null;
  productLine: L | null;
  /** The people in the box, each with their own title where the box has several positions. */
  people: { person: P; title: string | null }[];
  /** Seats still open; null when the box has no limit. */
  openSeats: number | null;
  /** Everyone in the boxes under this one. */
  below: number;
}

const BOARD_BOX = 'board';

/**
 * The whole chart as boxes, top first, for the VP's and the Board's page. The Board is one box;
 * a box with a seat per product line is drawn once for each line, under its parent of the same
 * line, so a line's design engineers hang under their own Lead. The admin's box is left out. The
 * boxes that reach no one above (the departments R&D works with) come apart, as `outside`.
 * The chart says where people sit; who reports to whom when a box is empty is `reportingLines`.
 */
export function chartBoxes<P extends ChartPerson, L extends { id: string }>(
  positions: readonly ChartBoxPosition[],
  lines: readonly L[],
  everyone: readonly P[],
): { boxes: ChartBox<P, L>[]; outside: ChartBox<P, L>[] } {
  const shown = positions.filter((p) => p.selfService);
  const byKey = new Map(shown.map((p) => [p.key, p]));
  const isBoard = (p: ChartBoxPosition) => p.roleKey === 'board';
  const all: ChartBox<P, L>[] = [];
  const open = (seats: number | null, taken: number) =>
    seats === null ? null : Math.max(seats - taken, 0);

  // The Board: every position of its role in one box.
  const board = shown.filter(isBoard);
  if (board.length > 0) {
    const people = board.flatMap((p) =>
      everyone.filter((u) => u.positionKey === p.key).map((person) => ({ person, title: p.title })),
    );
    const seats = board.some((p) => p.seats === null)
      ? null
      : board.reduce((sum, p) => sum + (p.seats ?? 0), 0);
    all.push({
      id: BOARD_BOX,
      parentId: null,
      title: null,
      productLine: null,
      people,
      openSeats: open(seats, people.length),
      below: 0,
    });
  }

  /** The box a position's people of this line sit under. */
  const parentOf = (position: ChartBoxPosition, line: L | null): string | null => {
    const parent = position.reportsTo ? byKey.get(position.reportsTo) : undefined;
    if (!parent) return null;
    if (isBoard(parent)) return BOARD_BOX;
    if (!parent.perProductLine) return parent.key;
    // Under a box with a seat per line: its own line's, or the first line's when it has none.
    const lineId = line?.id ?? lines[0]?.id;
    return lineId ? `${parent.key}:${lineId}` : null;
  };

  for (const position of shown) {
    if (isBoard(position)) continue;
    for (const line of position.perProductLine ? lines : [null]) {
      const people = everyone
        .filter((u) => u.positionKey === position.key && (!line || u.productLineId === line.id))
        .map((person) => ({ person, title: null }));
      all.push({
        id: line ? `${position.key}:${line.id}` : position.key,
        parentId: parentOf(position, line),
        title: position.title,
        productLine: line,
        people,
        openSeats: open(position.seats, people.length),
        below: 0,
      });
    }
  }

  // How many people sit under each box: counted from the bottom up.
  const children = new Map<string, ChartBox<P, L>[]>();
  for (const box of all) {
    if (box.parentId) children.set(box.parentId, [...(children.get(box.parentId) ?? []), box]);
  }
  const count = (box: ChartBox<P, L>): number => {
    box.below = (children.get(box.id) ?? []).reduce(
      (sum, c) => sum + c.people.length + count(c),
      0,
    );
    return box.below;
  };
  const roots = all.filter((b) => b.parentId === null);
  for (const root of roots) count(root);

  // The tree under the Board, and apart from it the boxes that reach no one above.
  const inTree = new Set<string>();
  const mark = (id: string) => {
    inTree.add(id);
    for (const c of children.get(id) ?? []) mark(c.id);
  };
  if (board.length > 0) mark(BOARD_BOX);
  return {
    boxes: all.filter((b) => inTree.has(b.id)),
    outside: all.filter((b) => !inTree.has(b.id)),
  };
}
