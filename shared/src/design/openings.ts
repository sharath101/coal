import { arcOf, type FlatFace, type PartShape, type RoundFace, type Seam } from './shape';
import { boxRound, dot, isInLine, near, plus, times, type Place3 } from './vectors';

/**
 * What was cut into a part, told from its faces alone (docs/drawings.md): holes, slots, windows and
 * sockets that go in along one of the part's own directions. Whatever is none of these is left for
 * the drawing to name as missing.
 */

/** X, Y or Z, by number. */
export type Way = 0 | 1 | 2;
export const WAYS: readonly Way[] = [0, 1, 2];
export const unit = (way: Way): Place3 => [0, 1, 2].map((k) => (k === way ? 1 : 0)) as Place3;

/** The wider mouth of a hole: a cone, a wider hole that ends on a step, or only its edge rounded. */
export interface Mouth {
  kind: 'cone' | 'step' | 'round';
  /** How wide it is where it opens, half of it. */
  radius: number;
  /** Where along the hole it opens, and where the hole itself begins. */
  from: number;
  to: number;
  faces: number[];
}

export interface Opening {
  /** The way it goes in. */
  way: Way;
  /**
   * A `socket` has flat sides, all as far from its middle: a hex, or a square. A `boss` is no opening,
   * but something round that stands on the part: it is told as a hole is, by how wide it is and where.
   */
  kind: 'hole' | 'slot' | 'window' | 'socket' | 'boss';
  middle: Place3;
  /** How far it reaches in each of the part's directions. */
  size: Place3;
  /** Half the width of a hole; of the round ends of a slot, or the corners of a window. */
  radius: number;
  /** The way a slot is long in. */
  long: Way | null;
  /** How many sides a socket has, and the way one of them looks. */
  sides: number;
  /** Where it starts and ends along its own way, and whether it is open there. */
  from: number;
  to: number;
  open: [boolean, boolean];
  mouths: Mouth[];
  /** How round the edge of its floor is; nothing where its walls stand square on it. */
  floor: number;
  /** The faces it is made of, with the floor it ends on. */
  faces: number[];
}

/**
 * How deep it goes from where it opens, its wider mouth and all, as a drill is set. Null when it goes
 * through.
 */
export function depthOf({ from, to, open, mouths }: Opening): number | null {
  const closed = open.indexOf(false);
  if (closed < 0) return null;
  const floor = closed === 0 ? from : to;
  return Math.max(...[from, to, ...mouths.map((m) => m.from)].map((at) => Math.abs(at - floor)));
}

/** The box it lies in, from where it starts to where it ends. */
export const boxOf = ({ middle, size }: Opening): [Place3, Place3] =>
  boxRound(plus(middle, times(size, -0.5)), plus(middle, times(size, 0.5)));

const isAlong = (p: Place3, way: Way): boolean => isInLine(p[way]);
const isAcross = (p: Place3, way: Way): boolean => near(p[way], 0);
/** Where the line of a round face goes through the plane square to its way. */
const footOf = (f: RoundFace, way: Way): Place3 => plus(f.on, times(unit(way), -f.on[way]));
export const sameLine = (a: RoundFace, b: RoundFace, way: Way): boolean => {
  const [p, q] = [footOf(a, way), footOf(b, way)];
  return p.every((v, k) => near(v, q[k]!));
};
const least = (values: number[]) => Math.min(...values);
const most = (values: number[]) => Math.max(...values);

type Wall = FlatFace | RoundFace;

/**
 * Walls that hang together, by the lines between them that run along `way`: one goes on smoothly
 * into the next, or they meet in an inner corner. At an outer corner something else was cut across.
 */
function groupsOf(walls: ReadonlyMap<number, Wall>, seams: readonly Seam[], way: Way) {
  const head = new Map([...walls.keys()].map((id) => [id, id]));
  const find = (id: number): number => (head.get(id) === id ? id : find(head.get(id)!));
  for (const { runs, of, from, to, smooth, inner } of seams) {
    if (runs !== 'line' || !of.every((id) => head.has(id))) continue;
    if (!from.every((v, k) => k === way || near(v, to[k]!))) continue;
    if (!smooth && !(inner && of.every((id) => 'looks' in walls.get(id)!))) continue;
    head.set(find(of[0]), find(of[1]));
  }
  const groups = new Map<number, number[]>();
  for (const id of walls.keys()) groups.set(find(id), [...(groups.get(find(id)) ?? []), id]);
  return [...groups.values()];
}

/** Whether faces that turn round one line go all the way round it somewhere: halves can end in different places. */
export const goesRound = (faces: readonly RoundFace[]): boolean =>
  faces.some(({ middle: [at] }) => {
    const beside = faces.filter((f) => f.ends[0][0] < at + 1e-9 && f.ends[1][0] > at - 1e-9);
    return beside.reduce((turn, f) => turn + f.turn, 0) > 359;
  });

/** Flat walls, with the pieces of one wall counted once. */
const wallsOf = (flats: readonly FlatFace[]) =>
  flats.filter(
    (f, i) =>
      i ===
      flats.findIndex((g) => near(g.at, f.at) && g.looks.every((v, k) => near(v, f.looks[k]!))),
  );

/** The lines the round walls turn about: a wall in pieces is one, as far round as its widest piece. */
function turnsOf(rounds: readonly RoundFace[], way: Way) {
  const lines: { foot: Place3; turn: number }[] = [];
  for (const f of rounds) {
    const foot = footOf(f, way);
    const known = lines.find((l) => l.foot.every((n, k) => near(n, foot[k]!)));
    if (known) known.turn = Math.max(known.turn, f.turn);
    else lines.push({ foot, turn: f.turn });
  }
  return lines;
}
const isTurn = (turn: number, degrees: number) => Math.abs(turn - degrees) < 1;

type Told = Pick<Opening, 'kind' | 'middle' | 'size' | 'radius' | 'long' | 'sides'>;

/** What the walls of an opening make, seen the way it goes in; null when it is none of the kinds. */
function toldBy(flats: readonly FlatFace[], rounds: readonly RoundFace[], way: Way): Told | null {
  if (rounds.some((f) => f.outside)) return null;
  const [u, v] = WAYS.filter((k) => k !== way) as [Way, Way];
  const across = (middle: [number, number], size: [number, number]) => {
    const at: Place3 = [0, 0, 0];
    const reach: Place3 = [0, 0, 0];
    [at[u], at[v]] = middle;
    [reach[u], reach[v]] = size;
    return { middle: at, size: reach };
  };
  const radius = rounds[0]?.middle[1] ?? 0;
  if (rounds.some((f) => !near(f.middle[1], radius))) return null;

  if (flats.length === 0) {
    const [first] = rounds;
    if (!first || rounds.some((f) => !sameLine(f, first, way)) || !goesRound(rounds)) return null;
    const foot = footOf(first, way);
    return {
      kind: 'hole',
      ...across([foot[u], foot[v]], [2 * radius, 2 * radius]),
      radius,
      long: null,
      sides: 0,
    };
  }
  const walls = wallsOf(flats);
  /** The two walls that look at each other along one way: where they stand. */
  const pair = (k: Way): [number, number] | null => {
    const own = walls.filter((f) => isAlong(f.looks, k));
    const low = own.filter((f) => f.looks[k] > 0);
    const high = own.filter((f) => f.looks[k] < 0);
    if (low.length !== 1 || high.length !== 1) return null;
    const ends: [number, number] = [low[0]!.at, -high[0]!.at];
    return ends[0] < ends[1] ? ends : null;
  };
  const [us, vs] = [pair(u), pair(v)];
  const turns = turnsOf(rounds, way);
  if (walls.length === 2 && turns.length === 2 && turns.every((t) => isTurn(t.turn, 180))) {
    const [ends, long, short] = us ? [us, v, u] : vs ? [vs, u, v] : [null, u, v];
    if (!ends || !near(ends[1] - ends[0], 2 * radius)) return null;
    const feet = turns.map((t) => t.foot[long]).sort((a, b) => a - b) as [number, number];
    const middle: Place3 = [0, 0, 0];
    const size: Place3 = [0, 0, 0];
    [middle[long], size[long]] = [(feet[0] + feet[1]) / 2, feet[1] - feet[0] + 2 * radius];
    [middle[short], size[short]] = [(ends[0] + ends[1]) / 2, 2 * radius];
    return { kind: 'slot', middle, size, radius, long, sides: 0 };
  }
  const corners =
    turns.length === 0 || (turns.length === 4 && turns.every((t) => isTurn(t.turn, 90)));
  if (walls.length === 4 && us && vs && corners) {
    const at: [number, number] = [(us[0] + us[1]) / 2, (vs[0] + vs[1]) / 2];
    const size: [number, number] = [us[1] - us[0], vs[1] - vs[0]];
    return { kind: 'window', ...across(at, size), radius, long: null, sides: 4 };
  }
  // A socket: sides all as far from its middle, and evenly round it.
  if (walls.length < 5 || rounds.length > 0) return null;
  const reach = across(
    [u, v].map((k) => (least(flats.map((f) => f.min[k])) + most(flats.map((f) => f.max[k]))) / 2) as [number, number], // prettier-ignore
    [0, 0],
  );
  const off = walls.map((f) => f.at - dot(f.looks, reach.middle));
  const looks = walls.map((f) => Math.atan2(f.looks[v], f.looks[u])).sort((a, b) => a - b);
  const step = (2 * Math.PI) / looks.length;
  const even = looks.every((t, i) => i === 0 || near(t - looks[i - 1]!, step));
  if (!even || off.some((o) => o > 0 || !near(o, off[0]!))) return null;
  const wide = -2 * off[0]!;
  return {
    kind: 'socket',
    ...across([reach.middle[u], reach.middle[v]], [wide, wide]),
    radius: 0,
    long: null,
    sides: walls.length,
  };
}

/** Where a round face along `way` lies, from low to high: how far, and how far out it is there. */
const profileOf = (f: RoundFace, way: Way): [[number, number], [number, number]] => {
  const [a, b] = f.ends.map(([at, r]) => [at * f.along[way], r]) as [[number, number], [number, number]]; // prettier-ignore
  return a[0] <= b[0] ? [a, b] : [b, a];
};
/** Whether a rounded edge closes what it stands in: it gets narrower that way, and a mouth wider. */
const narrows = (f: RoundFace, way: Way, up: boolean): boolean => {
  if (f.kind !== 'ring' || !isAlong(f.along, way)) return true;
  const [low, high] = profileOf(f, way);
  return up ? high[1] < low[1] : low[1] < high[1];
};

interface Floor {
  faces: number[];
  /** Where it is, and how round its edge is. */
  at: number;
  round: number;
}
/** What closes an opening at one end: a floor, or the point of a drill. Null, when it is open there. */
function floorOf(
  shape: PartShape,
  own: ReadonlySet<number>,
  way: Way,
  at: number,
  up: boolean,
): Floor | null {
  const besides = (faces: ReadonlySet<number>) =>
    new Set(
      shape.seams.flatMap(({ of: [a, b] }) =>
        faces.has(a) && !faces.has(b) ? [b] : faces.has(b) && !faces.has(a) ? [a] : [],
      ),
    );
  const beside = besides(own);
  const isFloor = (f: FlatFace, level: number) =>
    isAlong(f.looks, way) && (up ? f.looks[way] < 0 : f.looks[way] > 0) && near(f.min[way], level);
  const starts = (f: RoundFace) => near(up ? f.min[way] : f.max[way], at);

  // Its walls can run into the floor in a rounded edge: then the floor is as deep as that goes.
  const edge = shape.rounds.filter((f) => beside.has(f.id) && !f.outside && starts(f) && f.kind !== 'cone' && narrows(f, way, up)); // prettier-ignore
  const deeper = [...new Set(edge.map((f) => (up ? f.max[way] : f.min[way])))];
  const round = edge[0] && (edge[0].kind === 'cylinder' ? edge[0].middle[1] : arcOf(edge[0])?.radius); // prettier-ignore
  if (round && deeper.every((d) => near(d, deeper[0]!) && near(Math.abs(d - at), round))) {
    const under = besides(new Set(edge.map((f) => f.id)));
    const floors = shape.flats.filter((f) => under.has(f.id) && isFloor(f, deeper[0]!));
    const corners = shape.rounds.filter((f) => under.has(f.id) && !own.has(f.id) && !f.outside && starts(f)); // prettier-ignore
    if (floors.length > 0) {
      return { faces: [...edge, ...corners, ...floors].map((f) => f.id), at: deeper[0]!, round };
    }
  }
  const floors = shape.flats.filter((f) => beside.has(f.id) && isFloor(f, at));
  const points = shape.rounds.filter(
    (f) =>
      beside.has(f.id) &&
      !f.outside &&
      (f.kind === 'cone' ? least(f.ends.map((e) => e[1])) < 1e-3 : f.kind !== 'cylinder') &&
      starts(f) &&
      narrows(f, way, up),
  );
  const faces = [...floors, ...points].map((f) => f.id);
  return faces.length > 0 ? { faces, at, round: 0 } : null;
}

const alike = (a: Opening, b: Opening): boolean =>
  a.way === b.way &&
  a.kind === b.kind &&
  near(a.radius, b.radius) &&
  WAYS.every((k) => k === a.way || (near(a.middle[k], b.middle[k]) && near(a.size[k], b.size[k])));

/** The halves of one opening, which goes on where something wider is cut across it: a hole through both walls of a tube. */
function goneOn(all: Opening[]): Opening[] {
  const kept: Opening[] = [];
  for (const o of [...all].sort((a, b) => a.from - b.from)) {
    const before = kept.find((k) => alike(k, o) && k.open[1] && o.open[0]);
    if (!before) {
      kept.push({ ...o });
      continue;
    }
    before.to = Math.max(before.to, o.to);
    before.open = [before.open[0], o.open[1]];
    before.floor = before.floor || o.floor;
    before.faces = [...before.faces, ...o.faces];
  }
  return kept;
}

/** Holes with the wider mouths that belong to them: a countersink, a step wide enough for a head, a rounded edge. */
function withMouths(shape: PartShape, openings: Opening[]): Opening[] {
  const gone = new Set<Opening>();
  const holes = openings.filter((o) => o.kind === 'hole');
  for (const hole of [...holes].sort((a, b) => a.radius - b.radius)) {
    if (gone.has(hole)) continue;
    const { way } = hole;
    const onLine = (p: Place3) => WAYS.every((k) => k === way || near(p[k], hole.middle[k]));
    for (const f of shape.rounds) {
      if (f.kind !== 'cone' || f.outside || !isAlong(f.along, way)) continue;
      if (!onLine(footOf(f, way))) continue;
      const [low, high] = [...f.ends].sort((a, b) => a[1] - b[1]) as [typeof f.middle, typeof f.middle]; // prettier-ignore
      if (!near(low[1], hole.radius)) continue;
      const [at, wide] = [low[0], high[0]].map((n) => n * f.along[way]) as [number, number];
      if (!near(at, wide > at ? hole.to : hole.from)) continue;
      hole.mouths.push({ kind: 'cone', radius: high[1], from: wide, to: at, faces: [f.id] });
    }
    for (const f of shape.rounds) {
      if (f.kind !== 'ring' || f.outside || !isAlong(f.along, way) || f.turn < 359) continue;
      const round = arcOf(f)?.radius;
      if (!round || !onLine(footOf(f, way))) continue;
      for (const up of [true, false]) {
        const [low, high] = profileOf(f, way);
        const [narrow, wide] = up ? [low, high] : [high, low];
        const isQuarter = [wide[1] - narrow[1], Math.abs(wide[0] - narrow[0])].every((n) => near(n, round)); // prettier-ignore
        if (!isQuarter || !near(narrow[1], hole.radius) || !near(narrow[0], up ? hole.to : hole.from)) continue; // prettier-ignore
        hole.mouths.push({ kind: 'round', radius: wide[1], from: wide[0], to: narrow[0], faces: [f.id] }); // prettier-ignore
      }
    }
    for (const wider of holes) {
      if (wider === hole || gone.has(wider) || wider.way !== way || !onLine(wider.middle)) continue;
      if (wider.radius < hole.radius + 1e-3 || wider.mouths.length > 0) continue;
      const above = near(wider.from, hole.to) && !wider.open[0];
      const below = near(wider.to, hole.from) && !wider.open[1];
      if (!above && !below) continue;
      const floor = shape.flats.filter(
        (f) =>
          isAlong(f.looks, way) &&
          near(f.min[way], above ? hole.to : hole.from) &&
          f.rings.some((r) => near(r.radius, wider.radius) && onLine(r.middle)) &&
          f.rings.some((r) => near(r.radius, hole.radius) && onLine(r.middle)),
      );
      if (floor.length === 0) continue;
      gone.add(wider);
      hole.mouths.push({
        kind: 'step',
        radius: wider.radius,
        from: above ? wider.to : wider.from,
        to: above ? wider.from : wider.to,
        faces: [...wider.faces, ...floor.map((f) => f.id)],
      });
      hole.open = above ? [hole.open[0], wider.open[1]] : [wider.open[0], hole.open[1]];
    }
  }
  return openings.filter((o) => !gone.has(o));
}

/** Everything cut into the part along its own directions. `but`: faces that are something else already. */
export function openingsOf(shape: PartShape, but: ReadonlySet<number> = new Set()): Opening[] {
  return WAYS.flatMap((way) => {
    const walls = new Map<number, Wall>([
      ...shape.flats.filter((f) => isAcross(f.looks, way)).map((f) => [f.id, f] as const),
      ...shape.rounds
        .filter((f) => f.kind === 'cylinder' && isAlong(f.along, way))
        .map((f) => [f.id, f] as const),
    ]);
    for (const id of but) walls.delete(id);
    const found = groupsOf(walls, shape.seams, way).flatMap((ids): Opening[] => {
      const faces = ids.map((id) => walls.get(id)!);
      const flats = faces.filter((f): f is FlatFace => 'looks' in f);
      const rounds = faces.filter((f): f is RoundFace => 'along' in f);
      const told = toldBy(flats, rounds, way);
      if (!told) return [];
      const from = least(faces.map((f) => f.min[way]));
      const to = most(faces.map((f) => f.max[way]));
      const own = new Set(ids);
      const [low, high] = [
        floorOf(shape, own, way, from, false),
        floorOf(shape, own, way, to, true),
      ];
      return [
        {
          way,
          ...told,
          from: low?.at ?? from,
          to: high?.at ?? to,
          open: [!low, !high],
          mouths: [],
          floor: low?.round || high?.round || 0,
          faces: [...ids, ...(low?.faces ?? []), ...(high?.faces ?? [])],
        },
      ];
    });
    return withMouths(shape, goneOn(found)).map((o) => {
      const [middle, size] = [[...o.middle] as Place3, [...o.size] as Place3];
      [middle[way], size[way]] = [(o.from + o.to) / 2, o.to - o.from];
      return { ...o, middle, size };
    });
  });
}

/**
 * What is round and stands on a part that isn't: a boss, a pin, a stud, each step of it. `open`: the
 * ends it can be seen from, where a wall looks out that is no wider than it is; a waist between two
 * wider steps has none. A pin that comes out on both sides of a plate is one.
 */
export function bossesOf(shape: PartShape): Opening[] {
  const found = shape.rounds.flatMap((f): Opening[] => {
    const way = WAYS.find((k) => isAlong(f.along, k));
    if (f.kind !== 'cylinder' || !f.outside || f.turn < 359 || way === undefined) return [];
    const [foot, radius] = [footOf(f, way), f.middle[1]];
    const isOnLine = (p: Place3) => WAYS.every((k) => k === way || near(p[k], foot[k]));
    /** Its end there, or past the small edge round it. */
    const isEnd = (up: boolean): boolean => {
      const at = up ? f.max[way] : f.min[way];
      const edges = shape.rounds.filter(
        (e) =>
          (e.kind === 'cone' || e.kind === 'ring') &&
          e.turn > 359 &&
          isAlong(e.along, way) &&
          isOnLine(footOf(e, way)) &&
          near(up ? e.min[way] : e.max[way], at),
      );
      const ends = [at, ...edges.map((e) => (up ? e.max[way] : e.min[way]))];
      return shape.flats.some(
        (w) =>
          isAlong(w.looks, way) &&
          w.looks[way] > 0 === up &&
          ends.some((n) => near(w.min[way], n)) &&
          w.rings.some((r) => isOnLine(r.middle) && r.radius < radius + 1e-3) &&
          w.rings.every((r) => !isOnLine(r.middle) || r.radius < radius + 1e-3),
      );
    };
    const [from, to] = [f.min[way], f.max[way]];
    const [middle, size] = [[...foot] as Place3, [2 * radius, 2 * radius, 2 * radius] as Place3];
    [middle[way], size[way]] = [(from + to) / 2, to - from];
    const open: [boolean, boolean] = [isEnd(false), isEnd(true)];
    return [{ way, kind: 'boss', middle, size, radius, long: null, sides: 0, from, to, open, mouths: [], floor: 0, faces: [f.id] }]; // prettier-ignore
  });
  const kept: Opening[] = [];
  for (const o of found.sort((a, b) => a.from - b.from)) {
    const isSame = (k: Opening) =>
      k.way === o.way &&
      near(k.radius, o.radius) &&
      WAYS.every((w) => w === o.way || near(k.middle[w], o.middle[w]));
    const before = kept.find(isSame);
    if (!before) {
      kept.push(o);
      continue;
    }
    before.to = Math.max(before.to, o.to);
    before.open = [before.open[0], o.open[1]];
    before.faces.push(...o.faces);
    before.size[o.way] = before.to - before.from;
    before.middle[o.way] = (before.from + before.to) / 2;
  }
  return kept;
}
