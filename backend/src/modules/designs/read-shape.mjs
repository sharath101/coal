// Reads a finished part for its 2D drawing (docs/drawings.md): what its faces are, and the
// exact lines of a view. It reads the shape alone and never the steps, so a part drawn by hand in
// SolidWorks is read as one that COAL built. Plain JavaScript, like build-worker.mjs. What is
// returned is `PartShape` and `ViewLines` in shared/src/design/shape.ts.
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
function circleThrough(p, q, r) {
  const [u, v] = [minus(q, p), minus(r, p)];
  const n = cross(u, v);
  const nn = dot(n, n);
  const c = cross(minus(times(v, dot(u, u)), times(u, dot(v, v))), n).map((x) => x / (2 * nn));
  const middle = plus(p, c);
  return { middle, radius: long(minus(p, middle)), along: times(n, 1 / Math.sqrt(nn)) };
}

/** A round edge, whole or in part. */
const ringOf = (edge) => circleThrough(...[0, 0.25, 0.5].map((t) => edge.pointAt(t).toTuple()));

/** A line has two ways to run: always the same one, so that two faces round one line agree. */
function oneWay(along) {
  const first = along.find((v) => Math.abs(v) > NEAR) ?? 1;
  return first < 0 ? times(along, -1) : along;
}

/** How far along a line a place is, and how far from it. */
const beside = (p, { on, along }) => {
  const at = dot(p, along);
  const foot = plus(on, times(along, at - dot(on, along)));
  return [at, long(minus(p, foot))];
};

const KINDS = { CYLINDRE: 'cylinder', CONE: 'cone', TORUS: 'ring', SPHERE: 'ball' };
/** Points along an edge: enough to know how far a face reaches where something is cut into it. */
const ALONG_AN_EDGE = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1];

/** A face that turns round a line: which line, and its profile beside it. */
function roundFace(face, edges) {
  // Round its line a face runs in circles: three places on one of them say where that line is.
  const turn = circleThrough(...[0, 0.25, 0.5].map((u) => face.pointOnSurface(u, 0.5).toTuple()));
  const line = { on: turn.middle, along: oneWay(turn.along) };
  const { along } = line;
  const places = edges.flatMap((e) =>
    ALONG_AN_EDGE.map((t) => beside(e.pointAt(t).toTuple(), line)),
  );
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
    ends: ends.map((e) => e.map(tidy)),
    middle: [tidy(at), tidy(radius)],
    turn: Math.round(((uMax - uMin) * 1800) / Math.PI) / 10,
  };
}

const same = (a, b) => a.flat().every((v, i) => Math.abs(v - b.flat()[i]) < NEAR);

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
    if (twin) twin.turn += face.turn;
    else kept.push(face);
  }
  return kept;
}

export function shapeOf(part) {
  const rounds = [];
  const flats = [];
  let others = 0;
  /** The faces on each straight edge: a line between two halves of one round face is no edge at all. */
  const lines = new Map();
  for (const face of part.faces) {
    // The point of a cone counts as an edge with no length: there is nothing to read on it.
    const edges = face.edges.filter((e) => !cad.getOC().BRep_Tool.Degenerated(e.wrapped));
    const rings = edges.filter((e) => e.geomType === 'CIRCLE').map(ringOf);
    let of = null;
    if (face.geomType === 'PLANE') {
      const looks = face.normalAt().toTuple();
      flats.push({
        looks: looks.map(tidy),
        at: tidy(dot(looks, face.center.toTuple())),
        rings: rings.map((r) => ({ middle: r.middle.map(tidy), radius: tidy(r.radius) })),
      });
      of = `flat ${flats.length}`;
    } else {
      const round = KINDS[face.geomType] ? roundFace(face, edges) : null;
      if (round) {
        rounds.push(round);
        // Halves of one face say the same here: the line they turn round, and how wide they are.
        const foot = minus(round.on, times(round.along, dot(round.on, round.along)));
        of = [round.kind, ...round.along, ...foot, round.middle[1]]
          .map((v) => (typeof v === 'number' ? v.toFixed(4) : v))
          .join(' ');
      } else others += 1;
    }
    for (const e of edges) {
      if (e.geomType !== 'LINE') continue;
      const ends = [e.startPoint.toTuple().map(tidy), e.endPoint.toTuple().map(tidy)];
      const key = ends.map(String).sort().join(' ');
      const line = lines.get(key) ?? { ends, of: [] };
      line.of.push(of ?? `other ${others}`);
      lines.set(key, line);
    }
  }
  const corners = new Map();
  for (const { ends, of } of lines.values()) {
    if (new Set(of).size < 2) continue;
    for (const p of ends) corners.set(String(p), p);
  }
  const [min, max] = part.boundingBox.bounds;
  return {
    min: min.map(tidy),
    max: max.map(tidy),
    volumeMm3: tidy(cad.measureVolume(part)),
    pieces: [...cad.iterTopo(part.wrapped, 'solid')].length,
    rounds: joined(rounds),
    flats,
    others,
    corners: [...corners.values()],
  };
}

/** Straight pieces a curved line of a view is drawn in: as many as its length asks for, beside the whole part. */
const PIECES = { least: 4, most: 48, across: 90 };
const fine = (n) => Math.round(n * 1000) / 1000 || 0;

/** An edge as places on the view, straight ones by their two ends. */
const pointsOf = (edge, wide, flat) => {
  const share = Math.ceil((edge.length / wide) * PIECES.across);
  const n = edge.geomType === 'LINE' ? 1 : Math.min(PIECES.most, Math.max(PIECES.least, share));
  return Array.from({ length: n + 1 }, (_, i) => flat(edge.pointAt(i / n).toTuple()));
};

/** The outline of a face on the cut, in order, its holes after it. */
const outlinesOf = (face, wide, flat) =>
  [face.clone().outerWire(), ...face.clone().innerWires()].map((wire) => {
    const left = wire.edges.map((e) => pointsOf(e, wide, flat));
    const loop = left.shift();
    const meets = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.01;
    while (left.length > 0) {
      const end = loop.at(-1);
      const i = left.findIndex((ps) => meets(ps[0], end) || meets(ps.at(-1), end));
      if (i < 0) break;
      const [next] = left.splice(i, 1);
      loop.push(...(meets(next[0], end) ? next : next.reverse()).slice(1));
    }
    return loop;
  });

/**
 * The lines of one view, in millimetres of the part, from the part's own middle point: to the
 * right and up. `cut`: the half between the viewer and the middle of `cut` is taken away first, and
 * the faces the cut makes are given too, for the hatching.
 */
export function viewLines(part, { right, up, cut }) {
  const back = cross(right, up);
  const [min, max] = part.boundingBox.bounds;
  const wide = long(minus(max, min));
  const camera = new cad.ProjectionCamera([0, 0, 0], back, right);
  let shape = part;
  let hatched = [];
  if (cut) {
    shape = part.clone().cutPlane(new cad.Plane(cut, right, back), 0, 'negative');
    const level = dot(cut, back);
    const flat = (p) => [fine(dot(p, right)), fine(dot(p, up))];
    hatched = shape.faces
      .filter(
        (f) =>
          f.geomType === 'PLANE' &&
          dot(f.normalAt().toTuple(), back) > 1 - NEAR &&
          Math.abs(dot(f.center.toTuple(), back) - level) < NEAR,
      )
      .map((f) => outlinesOf(f, wide, flat));
  }
  const { visible } = cad.makeProjectedEdges(shape, camera, false);
  return { lines: visible.map((e) => pointsOf(e, wide, ([a, b]) => [fine(a), fine(b)])), hatched };
}
