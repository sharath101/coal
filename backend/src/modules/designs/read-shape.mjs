// Reads a finished part for its 2D drawing (docs/drawings.md): what its faces are, how far each
// reaches, and how they meet. It reads the shape alone and never the steps, so a part drawn by hand
// in SolidWorks is read as one that COAL built. Plain JavaScript, like build-worker.mjs. What is
// returned is `PartShape` in shared/src/design/shape.ts.
import * as cad from 'replicad';

const NEAR = 1e-4;
const minus = (p, q) => p.map((v, k) => v - q[k]);
const plus = (p, q) => p.map((v, k) => v + q[k]);
const times = (p, n) => p.map((v) => v * n);
const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
const cross = ([a, b, c], [d, e, f]) => [b * f - c * e, c * d - a * f, a * e - b * d];
const long = (p) => Math.hypot(...p);
/** To a millionth of a millimetre: enough for any size, and no noise from the engine in it. */
const tidy = (n) => Math.round(n * 1e6) / 1e6 || 0;

/** The circle through three places: its middle, its radius, and the line it turns round. */
export function circleThrough(p, q, r) {
  const [u, v] = [minus(q, p), minus(r, p)];
  const n = cross(u, v);
  const nn = dot(n, n);
  const c = cross(minus(times(v, dot(u, u)), times(u, dot(v, v))), n).map((x) => x / (2 * nn));
  const middle = plus(p, c);
  return { middle, radius: long(minus(p, middle)), along: times(n, 1 / Math.sqrt(nn)) };
}

/**
 * Places along an edge, from 0 at its start to 1 at its end. The engine's own view of the edge is
 * made once: asked for a place at a time, it is made again for each.
 */
export function placesOn(edge) {
  const curve = new (cad.getOC().BRepAdaptor_Curve)(edge.wrapped);
  const [from, to] = [curve.FirstParameter(), curve.LastParameter()];
  return (t) => {
    const p = curve.Value(from + (to - from) * t);
    return [p.X(), p.Y(), p.Z()];
  };
}

/** A round edge, whole or in part. */
const ringOf = ({ at }) => circleThrough(...[0, 0.25, 0.5].map(at));

/** A line has two ways to run: always the same one, so that two faces round one line agree. */
export function oneWay(along) {
  const first = along.find((v) => Math.abs(v) > NEAR) ?? 1;
  return first < 0 ? times(along, -1) : along;
}

/** How far along a line a place is, and how far from it. */
export const beside = (p, { on, along }) => {
  const at = dot(p, along);
  const foot = plus(on, times(along, at - dot(on, along)));
  return [at, long(minus(p, foot))];
};

const KINDS = { CYLINDRE: 'cylinder', CONE: 'cone', TORUS: 'ring', SPHERE: 'ball' };
/** Points along an edge: enough to know how far a face reaches where something is cut into it. */
const ALONG_AN_EDGE = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1];

/** The box a face lies in, from places on its edges: its own box in the engine is a little too large. */
function reachOf(edges) {
  const places = edges.flatMap((e) => e.places);
  const of = (pick) => [0, 1, 2].map((k) => tidy(pick(...places.map((p) => p[k]))));
  return { min: of(Math.min), max: of(Math.max) };
}

/** A face that turns round a line: which line, and its profile beside it. */
function roundFace(face, edges) {
  // Round its line a face runs in circles: three places on one of them say where that line is.
  const turn = circleThrough(...[0, 0.25, 0.5].map((u) => face.pointOnSurface(u, 0.5).toTuple()));
  const line = { on: turn.middle, along: oneWay(turn.along) };
  const { along } = line;
  const places = edges.flatMap((e) => e.places.map((p) => beside(p, line)));
  // Its middle, on the surface: it tells an arc from a straight side, and which side is material.
  const middle = face.pointOnSurface(0.5, 0.5).toTuple();
  const [at, radius] = beside(middle, line);
  const out = minus(middle, plus(line.on, times(along, at - dot(line.on, along))));
  const outside = dot(face.normalAt().toTuple(), out) > 0;
  places.sort((a, b) => a[0] - b[0]);
  const ends = [places[0], places.at(-1)];
  const { uMin, uMax } = face.UVBounds;
  return {
    kind: KINDS[face.geomType],
    outside,
    on: line.on.map(tidy),
    along: along.map(tidy),
    side: times(out, 1 / (long(out) || 1)).map(tidy),
    ends: ends.map((e) => e.map(tidy)),
    middle: [tidy(at), tidy(radius)],
    turn: Math.round(((uMax - uMin) * 1800) / Math.PI) / 10,
  };
}

const same = (a, b) => a.flat().every((v, i) => Math.abs(v - b.flat()[i]) < NEAR);

/**
 * A ball as something that turns round one of these lines. It turns round every line through its own
 * middle, and a program may write down any of them: what is meant is the one that a shaft or a hole
 * beside it turns round, with an edge that goes round it too. Null when it is written so already
 * (`read`), or when there is none, as for a ball by itself.
 */
function ballRound(face, edges, lines, read) {
  const ball = new (cad.getOC().BRepAdaptor_Surface)(face.wrapped).Sphere();
  const centre = ball.Location();
  const [middle, radius] = [[centre.X(), centre.Y(), centre.Z()], ball.Radius()];
  // A shaft before a hole: one that goes across the ball turns round a line through its middle as well.
  // Of several alike, as at the rounded corner of a box, the one that is written down.
  const isWritten = (line) => same(line.along, read.along);
  const through = lines
    .filter((line) => beside(middle, line)[1] < NEAR)
    .sort((a, b) => b.isShaft - a.isShaft || isWritten(b) - isWritten(a));
  for (const line of through) {
    if (isWritten(line)) return null;
    const { along } = line;
    const [at] = beside(middle, { on: middle, along });
    /** The edges that go round the line, each by how far along it is. */
    const rings = edges.flatMap((e) => {
      const levels = e.places.map((p) => dot(p, along));
      return levels.every((l) => Math.abs(l - levels[0]) < NEAR) ? [{ e, level: levels[0] }] : [];
    });
    if (rings.length === 0) continue;
    const levels = edges.flatMap((e) => e.places.map((p) => dot(p, along)));
    // It ends at an edge, or at its own tip on the line.
    for (const tip of [at - radius, at + radius]) {
      const place = plus(middle, times(along, tip - at));
      if (cad.measureDistanceBetween(cad.makeVertex(place), face) < NEAR) levels.push(tip);
    }
    const [low, high] = [Math.min(...levels), Math.max(...levels)];
    const awayAt = (level) => Math.sqrt(Math.max(0, radius ** 2 - (level - at) ** 2));
    // Half-way round its own circle from one end to the other.
    const [a, b] = [low, high].map((l) => Math.acos(Math.max(-1, Math.min(1, (l - at) / radius))));
    const half = [at + radius * Math.cos((a + b) / 2), radius * Math.sin((a + b) / 2)];
    /** How much of a turn its edges make at each level: in halves it goes half round. */
    const roundAt = (level) =>
      rings
        .filter((r) => Math.abs(r.level - level) < NEAR)
        .reduce((sum, r) => sum + r.e.length / (2 * Math.PI * awayAt(level) || 1), 0);
    const [longest] = [...rings].sort((p, q) => q.e.length - p.e.length);
    const out = minus(longest.e.places[4], plus(middle, times(along, longest.level - at)));
    const place = face.pointOnSurface(0.5, 0.5).toTuple();
    return {
      kind: 'ball',
      outside: dot(face.normalAt().toTuple(), minus(place, middle)) > 0,
      on: middle.map(tidy),
      along: along.map(tidy),
      side: times(out, 1 / (long(out) || 1)).map(tidy),
      ends: [low, high].map((l) => [tidy(l), tidy(awayAt(l))]),
      middle: half.map(tidy),
      turn: Math.round(Math.min(1, Math.max(...rings.map((r) => roundAt(r.level)))) * 3600) / 10,
    };
  }
  return null;
}

const ACROSS = [0.1, 0.5, 0.9];
/**
 * A face with no plain name that still turns round a line, as a barrel does: a program may write one
 * as a turned curve, or as a free form. It is read like the others when its profile is an arc.
 */
function turnedFace(face, edges) {
  const place = (u, v) => face.pointOnSurface(u, v).toTuple();
  for (const at of [place, (u, v) => place(v, u)]) {
    // Every row of it must be a circle, and all of them round one line.
    const rows = ACROSS.map((v) => circleThrough(at(0, v), at(0.4, v), at(0.8, v)));
    if (rows.some((r) => !Number.isFinite(r.radius) || r.radius > 1e4)) continue;
    const line = { on: rows[1].middle, along: oneWay(rows[1].along) };
    const { along } = line;
    const turns = ACROSS.every((v) => {
      const [first, ...others] = [0, 0.2, 0.6, 1].map((u) => beside(at(u, v), line));
      return others.every((o) => Math.hypot(o[0] - first[0], o[1] - first[1]) < 5e-3);
    });
    if (!turns) continue;
    const profile = [0, 0.25, 0.5, 0.75, 1].map((v) => beside(at(0.5, v), line));
    const flat = (p) => [p[0], p[1], 0];
    const arc = circleThrough(...[0, 2, 4].map((k) => flat(profile[k])));
    const isArc = [1, 3].every(
      (k) => Math.abs(long(minus(flat(profile[k]), arc.middle)) - arc.radius) < 5e-3,
    );
    if (!Number.isFinite(arc.radius) || !isArc) return null;
    const half = place(0.5, 0.5);
    const [mid, radius] = beside(half, line);
    const out = minus(half, plus(line.on, times(along, mid - dot(line.on, along))));
    const swept = [0, 0.5].map((u) => minus(at(u, 0.5), rows[1].middle));
    // Half of it, twice: a whole turn has its two ends in one place.
    const turn = (Math.atan2(long(cross(...swept)), dot(...swept)) * 360) / Math.PI;
    const places = edges.flatMap((e) => e.places.map((p) => beside(p, line)));
    // Its edges lie on it: those of a face that winds many times round are anywhere but there.
    if (places.some((p) => Math.abs(long(minus(flat(p), arc.middle)) - arc.radius) > 0.01)) {
      return null;
    }
    places.sort((a, b) => a[0] - b[0]);
    return {
      kind: 'ring',
      outside: dot(face.normalAt().toTuple(), out) > 0,
      on: line.on.map(tidy),
      along: along.map(tidy),
      side: times(out, 1 / (long(out) || 1)).map(tidy),
      ends: [places[0], places.at(-1)].map((e) => e.map(tidy)),
      middle: [tidy(mid), tidy(radius)],
      turn: Math.round(turn * 10) / 10,
    };
  }
  return null;
}

/** Turns round a line are counted from here: a way square to it, always the same one. */
const zeroOf = (along) => {
  const aside = cross(along, Math.abs(along[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]);
  return times(aside, 1 / long(aside));
};

/** Where along an edge it is looked whether it winds: anywhere but its very ends. */
const ON_A_THREAD = Array.from({ length: 24 }, (_, i) => (i + 0.5) / 24);
/**
 * How an edge winds round a line, as a thread does: how far from the line it is, and how far it gets
 * in one turn. Between two places it may go round many times, so small steps along it say roughly how
 * fast it winds. A program writes a thread as a curve that wavers by some hundredths, but is right
 * from end to end: the number of turns is then a sure one, and so is the pitch.
 */
function windingOf(at, { on, along }) {
  const u = zeroOf(along);
  const v = cross(along, u);
  const turnOf = (p, q) => {
    const [a, b, c, d] = [dot(p, u), dot(p, v), dot(q, u), dot(q, v)];
    return Math.atan2(a * d - b * c, a * c + b * d);
  };
  const place = (t) => minus(at(t), on);
  const seen = ON_A_THREAD.map((t) => {
    const [p, q] = [place(t - 1e-4), place(t + 1e-4)];
    return {
      r: long(minus(p, times(along, dot(p, along)))),
      by: dot(minus(q, p), along),
      turned: turnOf(p, q),
    };
  });
  const sum = (pick) => seen.reduce((total, s) => total + pick(s), 0);
  const [r, steep] = [sum((s) => s.r) / seen.length, sum((s) => s.by) / sum((s) => s.turned)];
  const winds = seen.every(
    (s) => Math.abs(s.r - r) < 2e-3 && Math.abs(s.by - steep * s.turned) < 0.15 * Math.abs(s.by),
  );
  const [first, last] = [place(0), place(1)];
  const by = dot(minus(last, first), along);
  if (!winds || Math.abs(steep) < 5e-3 || Math.abs(steep) > 6 * r) return null;
  // The part of a turn that is left between its ends is sure, and the whole ones are counted.
  const rest = turnOf(first, last);
  const turned = rest + 2 * Math.PI * Math.round((by / steep - rest) / (2 * Math.PI));
  // A short piece says too little.
  if (Math.abs(turned) < 0.5) return null;
  const pitch = (2 * Math.PI * by) / turned;
  // Where it would go through the plane square to the line, straight over one side of it.
  const level = dot(first, along) + dot(on, along) - (pitch * Math.atan2(dot(first, v), dot(first, u))) / (2 * Math.PI); // prettier-ignore
  const share = level / Math.abs(pitch);
  return { radius: r, pitch, turned: Math.abs(turned), phase: share - Math.floor(share) };
}

/** A face of a thread that is really cut: which line it winds round, how fast, and where its edges are. */
function windsRound(edges, lines) {
  for (const line of lines) {
    const found = edges.flatMap((e) => windingOf(e.at, line) ?? []);
    // The one that goes round most says it best.
    const [first] = found.sort((a, b) => b.turned - a.turned);
    if (!first || found.some((w) => Math.abs(w.pitch - first.pitch) > 0.05 * Math.abs(first.pitch))) continue; // prettier-ignore
    const alike = (a, b) => {
      const apart = Math.abs(a.phase - b.phase);
      return Math.abs(a.radius - b.radius) < 5e-3 && Math.min(apart, 1 - apart) < 0.02;
    };
    const reach = edges.flatMap((e) => e.places.map((p) => dot(p, line.along)));
    return {
      on: line.on,
      along: line.along,
      zero: zeroOf(line.along).map(tidy),
      pitch: Math.round(first.pitch * 1e4) / 1e4,
      reach: [Math.min(...reach), Math.max(...reach)].map(tidy),
      // An edge in pieces is one edge.
      edges: found
        .filter((w, k) => k === found.findIndex((o) => alike(o, w)))
        .map((w) => [tidy(w.radius), Math.round(w.phase * 1e4) / 1e4]),
    };
  }
  return null;
}

/** SolidWorks writes a full round face as two halves, and so do other programs: they count once. */
function joined(rounds) {
  const kept = [];
  for (const face of rounds) {
    const twin = kept.find(
      (k) =>
        k.kind === face.kind &&
        k.outside === face.outside &&
        same(k.along, face.along) &&
        same(k.ends, face.ends) &&
        // The same line, wherever on it each half says it is.
        Math.abs(beside(face.on, k)[1]) < NEAR,
    );
    if (twin) {
      twin.turn += face.turn;
      twin.halves.push(face.id);
      for (const k of [0, 1, 2]) {
        twin.min[k] = Math.min(twin.min[k], face.min[k]);
        twin.max[k] = Math.max(twin.max[k], face.max[k]);
      }
    } else kept.push({ ...face, halves: [] });
  }
  return kept;
}

/** How two faces meet at a place on their edge: one runs on into the other, or in an inner or an outer corner. */
function meeting(faces, place, runs) {
  const [a, b] = faces.map((f) => f.normalAt(place).toTuple());
  if (dot(a, b) > 0 && long(cross(a, b)) < 2e-3) return { smooth: true, inner: false };
  // A face lies to the left of its own edges, looked at from outside. Where the first one goes the
  // way the second one looks, they stand in front of each other.
  return { smooth: false, inner: dot(cross(a, runs), b) > 0 };
}

export function shapeOf(part) {
  const rounds = [];
  const flats = [];
  const others = [];
  /** Faces with no plain name: what they are hangs on the round ones beside them. */
  const free = [];
  /** And balls: which line one turns round does too. */
  const balls = [];
  /** Every edge, by where it runs, with the faces on it. */
  const edges = new Map();
  for (const [id, face] of part.faces.entries()) {
    // The point of a cone counts as an edge with no length: there is nothing to read on it.
    const own = face.edges
      .filter((e) => !cad.getOC().BRep_Tool.Degenerated(e.wrapped))
      .map((e) => {
        const at = placesOn(e);
        const ahead = minus(at(0.51), at(0.49));
        const along = times(ahead, e.orientation === 'forward' ? 1 : -1);
        return { runs: e.geomType, at, places: ALONG_AN_EDGE.map(at), along, length: e.length };
      });
    const reach = { id, ...reachOf(own) };
    if (face.geomType === 'PLANE') {
      const looks = face.normalAt().toTuple();
      const rings = own.filter((e) => e.runs === 'CIRCLE').map(ringOf);
      flats.push({
        ...reach,
        looks: looks.map(tidy),
        at: tidy(dot(looks, face.center.toTuple())),
        rings: rings.map((r) => ({ middle: r.middle.map(tidy), radius: tidy(r.radius) })),
      });
    } else {
      if (KINDS[face.geomType]) {
        const round = { ...reach, ...roundFace(face, own) };
        rounds.push(round);
        if (round.kind === 'ball') balls.push({ round, own, face });
      } else free.push({ ...reach, own, face });
    }
    for (const e of own) {
      const [from, half, to] = [0, 4, 8].map((k) => e.places[k].map(tidy));
      const key = [half, ...[from, to].map(String).sort()].join(' ');
      const edge = edges.get(key) ?? { from, to, half, runs: e.runs, along: e.along, faces: [], of: [] }; // prettier-ignore
      edge.faces.push(face);
      edge.of.push(id);
      edges.set(key, edge);
    }
  }
  /** Every line something straight turns round: a thread winds round one of them. */
  const isOneLine = (f, g) => same(g.along, f.along) && Math.abs(beside(f.on, g)[1]) < NEAR;
  const straight = rounds.filter((f) => f.kind === 'cylinder' || f.kind === 'cone');
  const lines = straight
    .filter((f, i) => i === straight.findIndex((g) => isOneLine(f, g)))
    .map((f) => ({ ...f, isShaft: straight.some((g) => g.outside && isOneLine(f, g)) }));
  for (const { round, own, face } of balls)
    Object.assign(round, ballRound(face, own, lines, round));
  for (const { own, face, ...reach } of free) {
    // Winding is asked first: a short piece of a thread looks almost as if it turned round a line.
    const winds = windsRound(own, lines);
    const round = winds ? null : turnedFace(face, own);
    if (round) rounds.push({ ...reach, ...round });
    else others.push({ ...reach, ...(winds && { winds }) });
  }
  const kept = joined(rounds);
  /** The halves of one round face are one face, and a line between them is no edge at all. */
  const own = new Map(kept.flatMap(({ id, halves }) => halves.map((half) => [half, id])));
  const seams = [...edges.values()].flatMap(({ from, to, half, runs, along, faces, of }) => {
    const [a, b] = of.map((id) => own.get(id) ?? id);
    if (b === undefined || a === b) return [];
    const kind = runs === 'LINE' ? 'line' : runs === 'CIRCLE' ? 'ring' : 'other';
    return [{ of: [a, b], runs: kind, from, to, ...meeting(faces, half, along) }];
  });
  const corners = new Map();
  for (const { runs, from, to } of seams)
    if (runs === 'line') for (const p of [from, to]) corners.set(String(p), p);
  const [min, max] = part.boundingBox.bounds;
  return {
    min: min.map(tidy),
    max: max.map(tidy),
    volumeMm3: tidy(cad.measureVolume(part)),
    pieces: [...cad.iterTopo(part.wrapped, 'solid')].length,
    rounds: kept.map(({ halves, ...face }) => (halves, face)),
    flats,
    others,
    seams,
    corners: [...corners.values()],
  };
}
