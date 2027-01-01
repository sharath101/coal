// Reads a finished part for its 2D drawing (docs/drawings.md): what its faces are, how far each
// reaches, and how they meet. It reads the shape alone and never the steps, so a part drawn by hand
// in SolidWorks is read as one that COAL built. Plain JavaScript, like build-worker.mjs. What is
// returned is `PartShape` in shared/src/design/shape.ts.
import * as cad from 'replicad';
import { boundsOf } from './surface.mjs';

const NEAR = 1e-4;
export const minus = (p, q) => p.map((v, k) => v - q[k]);
export const plus = (p, q) => p.map((v, k) => v + q[k]);
export const times = (p, n) => p.map((v) => v * n);
export const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
export const cross = ([a, b, c], [d, e, f]) => [b * f - c * e, c * d - a * f, a * e - b * d];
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

/** A place that the engine made, as three numbers. It keeps each until it is let go, and a part with threads has tens of thousands. */
function numbersOf(place) {
  const all = [place.X(), place.Y(), place.Z()];
  place.delete();
  return all;
}

/**
 * Places along an edge, from 0 at its start to 1 at its end. The engine's own view of the edge is
 * made once: asked for a place at a time, it is made again for each. `drop` lets it go.
 */
export function placesOn(edge) {
  const curve = new (cad.getOC().BRepAdaptor_Curve)(edge.wrapped);
  const [from, to] = [curve.FirstParameter(), curve.LastParameter()];
  const at = (t) => numbersOf(curve.Value(from + (to - from) * t));
  return Object.assign(at, { drop: () => curve.delete() });
}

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
/** Where along an edge it is looked whether it winds: anywhere but its very ends. */
const ON_A_THREAD = Array.from({ length: 24 }, (_, i) => (i + 0.5) / 24);

/** All that is read of an edge. `mayWind`: it is on a face with no plain name, and is looked at in small steps too. */
function readEdge(e, mayWind) {
  const at = placesOn(e);
  const ahead = minus(at(0.51), at(0.49));
  const read = {
    runs: e.geomType,
    along: times(ahead, e.orientation === 'forward' ? 1 : -1),
    places: ALONG_AN_EDGE.map(at),
    steps: mayWind ? ON_A_THREAD.map((t) => [at(t - 1e-4), at(t + 1e-4)]) : [],
    // Only a ball asks for it, and it takes the engine a while.
    get length() {
      return e.length;
    },
  };
  at.drop();
  return read;
}

/** A round edge, whole or in part. */
const ringOf = ({ places }) => circleThrough(places[0], places[2], places[4]);

/**
 * The way a face looks, half-way along each of its edges. Where an edge runs on its face is written in the
 * part. Told a place in space instead, the engine searches the whole face for it: on one that winds that
 * takes longer than all the rest together, and keeps a megabyte for each.
 */
function looksAlong(face, edges) {
  const oc = cad.getOC();
  const [own, at, way] = [
    new oc.BRepGProp_Face(face.wrapped, false),
    new oc.gp_Pnt(),
    new oc.gp_Vec(),
  ];
  const looks = edges.map((e) => {
    own.Load(e.wrapped);
    const on = own.Value2d((own.FirstParameter() + own.LastParameter()) / 2);
    own.Normal(on.X(), on.Y(), at, way);
    on.delete();
    return [way.X(), way.Y(), way.Z()];
  });
  for (const made of [own, at, way]) made.delete();
  return looks;
}

/** The box that some places lie in. */
function boxOf(places) {
  const of = (pick) => [0, 1, 2].map((k) => tidy(pick(...places.map((p) => p[k]))));
  return { min: of(Math.min), max: of(Math.max) };
}
/** The box a face lies in, from places on its edges: its own box in the engine is a little too large. */
const reachOf = (edges) => boxOf(edges.flatMap((e) => e.places));

/**
 * The box a part lies in. Where an end of the part cuts a face off that winds, the engine's box of it can be
 * too large by a tenth of a pitch: such a face reaches as far as its edges do.
 */
function boxOfPart(part, faces, winding) {
  if (winding.length === 0) return boxOf(boundsOf(part));
  const edgesOfFace = new Map(winding.map((f) => [f.id, f.own]));
  const boxes = faces.flatMap((face, id) => {
    const edges = edgesOfFace.get(id);
    if (!edges) return face.boundingBox.bounds;
    const { min, max } = boxOf(edges.flatMap((e) => [...e.places, ...e.steps.flat()]));
    return [min, max];
  });
  return boxOf(boxes);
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

/** Whether an edge winds as steeply as that: its end is less than a twentieth of a turn from where that puts it. */
const isAsSteep = (edge, pitch) =>
  Math.abs(edge.pitch - pitch) * edge.turned < 0.05 * Math.abs(pitch);

/**
 * How an edge winds round a line, as a thread does: how far from the line it is, how far it gets in one turn
 * and how far round it goes, and a place on it: how far along the line (`at`), and how many turns round it
 * (`turn`). Between two places it may go round many times, so small steps along it say roughly how fast it
 * winds. A program writes a thread as a curve that wavers by some hundredths, but is right from end to end:
 * the number of turns is then a sure one, and so is the pitch. `known`: how far the thread gets in one turn
 * that this may be a piece of.
 */
function windingOf({ places, steps }, { on, along, pitch: known }) {
  const u = zeroOf(along);
  const v = cross(along, u);
  const turnOf = (p, q) => {
    const [a, b, c, d] = [dot(p, u), dot(p, v), dot(q, u), dot(q, v)];
    return Math.atan2(a * d - b * c, a * c + b * d) / (2 * Math.PI);
  };
  const seen = steps.map((step) => {
    const [p, q] = step.map((place) => minus(place, on));
    return {
      r: long(minus(p, times(along, dot(p, along)))),
      by: dot(minus(q, p), along),
      turned: turnOf(p, q),
    };
  });
  const sum = (pick) => seen.reduce((total, s) => total + pick(s), 0);
  const [r, steep] = [sum((s) => s.r) / seen.length, sum((s) => s.by) / sum((s) => s.turned)];
  const isRound = seen.every((s) => Math.abs(s.r - r) < 2e-3);
  if (!isRound || !(Math.abs(steep) > 0.03 && Math.abs(steep) < 12 * Math.PI * r)) return null;
  // The part of a turn that is left from one place to the next is sure, and the whole ones are counted.
  const all = places.map((place) => minus(place, on));
  const [first] = all;
  let [turned, last] = [0, first];
  const gone = all.map((next) => {
    const rest = turnOf(last, next);
    turned += rest + Math.round(dot(minus(next, last), along) / steep - rest);
    last = next;
    return { turned, by: dot(minus(next, first), along) };
  });
  const { by } = gone.at(-1);
  const pitch = by / turned;
  // Each place on it is where even turns bring it, but for that wavering: a circle made of arcs of 120 degrees
  // wavers most, by a twenty-fifth of an arc.
  const strays = 0.05 * Math.min(Math.abs(pitch), Math.abs(by));
  if (!gone.every((p) => Math.abs(p.by - pitch * p.turned) < strays)) return null;
  // A short piece says too little by itself: only whether it is of a thread that is known.
  if (Math.abs(turned) < (known ? 0.003 : 0.08)) return null;
  if (known && !isAsSteep({ pitch, turned: Math.abs(turned) }, known)) return null;
  const mean = (pick) => gone.reduce((total, p) => total + pick(p), 0) / gone.length;
  return {
    ...{ radius: r, pitch, turned: Math.abs(turned) },
    // The wavering goes to both sides, so in the middle of all of them it is as good as gone.
    at: dot(first, along) + dot(on, along) + mean((p) => p.by),
    turn: Math.atan2(dot(first, v), dot(first, u)) / (2 * Math.PI) + mean((p) => p.turned),
  };
}

/** Two rows of places over a face, along its middle one way and the other. Where it winds, so does one of them. */
const rowsOf = (face) =>
  [(t) => [t, 0.5], (t) => [0.5, t]].map((at) => {
    const places = ALONG_AN_EDGE.map((t) => face.pointOnSurface(...at(t)).toTuple());
    return { places, steps: places.slice(1).map((p, i) => [places[i], p]) };
  });

/** How near to a line a face gets between its edges, and how far from it: its profile may be hollow there, or bulge. */
const bendsOf = (rows, line) =>
  rows.flatMap(({ places }) => {
    const r = places.map((p) => beside(p, line)[1]);
    return r.slice(1, -1).flatMap((own, i) => {
      const [before, next] = [r[i], r[i + 2]];
      const bend = before - 2 * own + next;
      if (Math.abs(bend) < 1e-9 || (own - before) * (own - next) < 0) return [];
      // It turns back where a curve through the three does, and not at one of them.
      return [own - (before - next) ** 2 / (8 * bend)];
    });
  });

/** Edges that wind, each once: how far from the line it is, and where in a turn of this pitch it stands. */
function edgesOf(winding, pitch) {
  const all = winding.map(({ radius, at, turn }) => {
    const share = (at - pitch * turn) / Math.abs(pitch);
    return [tidy(radius), Math.round((share - Math.floor(share)) * 1e4) / 1e4];
  });
  // An edge in pieces is one edge.
  const alike = ([r, a], [s, b]) => {
    const apart = Math.abs(a - b);
    return Math.abs(r - s) < 5e-3 && Math.min(apart, 1 - apart) < 0.02;
  };
  return all.filter((e, k) => k === all.findIndex((o) => alike(o, e)));
}

/**
 * How far such edges get in one turn, as more than half of all their winding says. Each by itself says it
 * exactly, but for those that are cut off somewhere on their way: these can be some hundredths off.
 */
function pitchOf(edges) {
  const all = [...edges].sort((a, b) => a.pitch - b.pitch);
  let left = all.reduce((sum, e) => sum + e.turned, 0) / 2;
  return all.find((e) => (left -= e.turned) <= 0).pitch;
}

/**
 * The side or the bottom of a thread that is really cut: which of these lines it winds round, those that
 * shafts and holes have, and how its edges do. It has two that wind. Beside a small hole across the thread one
 * edge can seem to wind round that hole: so it is the line that they go round most.
 */
function windsRound({ own }, lines) {
  const ways = lines.flatMap((line) => {
    // The one that goes round most comes first: it says best where it stands.
    const edges = own.flatMap((e) => windingOf(e, line) ?? []).sort((a, b) => b.turned - a.turned);
    if (edges.length < 2) return [];
    const pitch = pitchOf(edges);
    if (!edges.every((e) => isAsSteep(e, pitch))) return [];
    const turned = edges.reduce((sum, e) => sum + e.turned, 0);
    return edgesOf(edges, pitch).length < 2 ? [] : [{ line, edges, pitch, turned }];
  });
  return ways.sort((a, b) => b.turned - a.turned)[0] ?? null;
}

/**
 * The threads that such faces are of. All of one are counted in turns of one pitch: far from the part's middle
 * the least difference between them would grow into another place in the turn, and so into another thread.
 */
function threadsAmong(winding) {
  const threads = [];
  // Those that go round most say best how steep a thread is. A short one that is cut off is of the nearest.
  for (const w of [...winding].sort((a, b) => b.turned - a.turned)) {
    const off = (t) => Math.abs(t.faces[0].pitch - w.pitch);
    const [own] = threads
      .filter((t) => t.line === w.line && w.edges.every((e) => isAsSteep(e, t.faces[0].pitch)))
      .sort((a, b) => off(a) - off(b));
    if (own) own.faces.push(w);
    else threads.push({ line: w.line, faces: [w] });
  }
  const tidyPitch = (n) => Math.round(n * 1e4) / 1e4;
  return threads.map((t) => ({ ...t, pitch: tidyPitch(pitchOf(t.faces.flatMap((f) => f.edges))) }));
}

/**
 * What is told of a face of this thread. Where a groove comes out of the part, or something is cut across it,
 * small pieces of it are left. Their edges tell nothing, but they are as the whole face was: a row of places
 * over one winds as the thread does. Null when a face is no piece of it either.
 */
function windingFace({ own, rows, wound }, { line, faces, pitch }) {
  const isWhole = faces.includes(wound);
  if (!isWhole && !rows.some((row) => windingOf(row, { ...line, pitch }))) return null;
  const places = own.flatMap((e) => e.places.map((p) => beside(p, line)));
  const reach = places.map(([at]) => at);
  const off = [...places.map(([, r]) => r), ...bendsOf(rows, line)];
  return {
    on: line.on,
    along: line.along,
    zero: zeroOf(line.along).map(tidy),
    pitch,
    reach: [Math.min(...reach), Math.max(...reach)].map(tidy),
    edges: isWhole ? edgesOf(wound.edges, pitch) : [],
    off: [Math.min(...off), Math.max(...off)].map(tidy),
  };
}

/** How far a piece of a groove is from the nearest of these faces, along their line and away from it. */
function farFrom(piece, faces) {
  const gap = ([a, b], [c, d]) => Math.max(0, c - b, a - d);
  return Math.min(
    ...faces.map((f) => Math.hypot(gap(piece.reach, f.reach), gap(piece.off, f.off))),
  );
}

/**
 * What is told of each face that winds, by the face. A short piece can be as steep as several threads round one
 * line, as where a rod has a coarse one at one end and a fine one at the other: it is of the one that it lies beside.
 */
function windingFaces(free) {
  const told = new Map();
  const threads = threadsAmong(free.flatMap((f) => f.wound ?? []));
  for (const t of threads) {
    const own = free.filter((f) => t.faces.includes(f.wound)).map((f) => [f, windingFace(f, t)]);
    for (const [f, winds] of own) told.set(f, winds);
    t.told = own.map(([, winds]) => winds);
  }
  for (const f of free.filter((o) => !o.wound)) {
    const fits = threads.flatMap((t) => {
      const winds = windingFace(f, t);
      return winds ? [{ winds, far: farFrom(winds, t.told) }] : [];
    });
    const [nearest] = fits.sort((a, b) => a.far - b.far);
    if (nearest) told.set(f, nearest.winds);
  }
  return told;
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

/** How two faces meet at their edge, by the ways they look there: one runs on into the other, or in an inner or an outer corner. */
function meeting([a, b], runs) {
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
  const faces = part.faces;
  for (const [id, face] of faces.entries()) {
    // The point of a cone counts as an edge with no length: there is nothing to read on it.
    const found = face.edges.filter((e) => !cad.getOC().BRep_Tool.Degenerated(e.wrapped));
    const isFlat = face.geomType === 'PLANE';
    const own = found.map((e) => readEdge(e, !isFlat && !KINDS[face.geomType]));
    const reach = { id, ...reachOf(own) };
    if (isFlat) {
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
      } else free.push({ ...reach, own, face, rows: rowsOf(face) });
    }
    const looks = looksAlong(face, found);
    for (const [i, e] of own.entries()) {
      const [from, half, to] = [0, 4, 8].map((k) => e.places[k].map(tidy));
      const key = [half, ...[from, to].map(String).sort()].join(' ');
      const edge = edges.get(key) ?? { from, to, runs: e.runs, along: e.along, looks: [], of: [] };
      edge.looks.push(looks[i]);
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
  for (const f of free) f.wound = windsRound(f, lines);
  const told = windingFaces(free);
  for (const f of free) {
    const { id, min, max, own, face } = f;
    const reach = { id, min, max };
    // Winding is asked first: a short piece of a thread looks almost as if it turned round a line.
    const winds = told.get(f);
    const round = winds ? null : turnedFace(face, own);
    if (round) rounds.push({ ...reach, ...round });
    else others.push({ ...reach, ...(winds && { winds }) });
  }
  const kept = joined(rounds);
  /** The halves of one round face are one face, and a line between them is no edge at all. */
  const own = new Map(kept.flatMap(({ id, halves }) => halves.map((half) => [half, id])));
  const seams = [...edges.values()].flatMap(({ from, to, runs, along, looks, of }) => {
    const [a, b] = of.map((id) => own.get(id) ?? id);
    if (b === undefined || a === b) return [];
    const kind = runs === 'LINE' ? 'line' : runs === 'CIRCLE' ? 'ring' : 'other';
    return [{ of: [a, b], runs: kind, from, to, ...meeting(looks, along) }];
  });
  const corners = new Map();
  for (const { runs, from, to } of seams)
    if (runs === 'line') for (const p of [from, to]) corners.set(String(p), p);
  const winding = new Set(others.filter((f) => f.winds).map((f) => f.id));
  return {
    ...boxOfPart(
      part,
      faces,
      free.filter((f) => winding.has(f.id)),
    ),
    volumeMm3: tidy(cad.measureVolume(part)),
    pieces: [...cad.iterTopo(part.wrapped, 'solid')].length,
    rounds: kept.map(({ halves, ...face }) => (halves, face)),
    flats,
    others,
    seams,
    corners: [...corners.values()],
  };
}
