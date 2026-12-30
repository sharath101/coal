// The lines of a view of a part, for COAL's own picture of its drawing (docs/drawings.md): its edges
// and the sides of its round faces, without what is hidden. SolidWorks draws the real drawing; this
// is the look at it before, so it has to be quick. The kernel's own way is exact and takes many
// seconds where a slot goes through a tube, or a cut through a thread. Here the part is made of small
// triangles once, each view is a depth picture of them, and an edge is drawn where nothing lies in
// front of it. Plain JavaScript, like build-worker.mjs.
import * as cad from 'replicad';
import { beside, circleThrough, oneWay, placesOn } from './read-shape.mjs';
import { surfaceOf } from './surface.mjs';

const minus = (p, q) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
const cross = ([a, b, c], [d, e, f]) => [b * f - c * e, c * d - a * f, a * e - b * d];
const long = (p) => Math.hypot(...p);
const between = (p, q, t) => p.map((v, k) => v + (q[k] - v) * t);
const fine = (n) => Math.round(n * 1000) / 1000 || 0;

/** Points of the depth picture along its longer side. */
const POINTS = 1500;
/** How many points in front of an edge another face may seem to be and not hide it. */
const DEEP = 2.5;
/** A gap in a line shorter than this many points is only noise, and so is a piece of a hidden line. */
const GAP = 3;
const SPECK = 7;
/** How finely round faces are made of flat ones: by how much they turn (radians), and how far they are off. */
const TURN = 0.15;
const ROUGH = 1e-3;
/** How far off a line may be, in points, when places on it are left out. */
const STRAIGHT = 0.12;

/** The parts already looked at: one part has many views. */
const known = new WeakMap();

/**
 * What a round face is one of, in whatever pieces it is written: the line it turns round, and its
 * profile beside that line. Null for a face that is none.
 */
function roundOf(face) {
  if (!['CYLINDRE', 'CONE', 'TORUS', 'SPHERE'].includes(face.geomType)) return null;
  const place = (u, v) => face.pointOnSurface(u, v).toTuple();
  const turn = circleThrough(place(0, 0.5), place(0.25, 0.5), place(0.5, 0.5));
  const along = oneWay(turn.along);
  const line = { on: turn.middle, along };
  const foot = beside([0, 0, 0], line)[0];
  const [a, b, c] = [0.1, 0.5, 0.9].map((v) => [...beside(place(0.5, v), line), 0]);
  const steep = (c[1] - a[1]) / (c[0] - a[0] || 1);
  const profile =
    face.geomType === 'CYLINDRE'
      ? [b[1]]
      : face.geomType === 'CONE'
        ? [steep, a[1] - steep * a[0]]
        : [...circleThrough(a, b, c).middle, circleThrough(a, b, c).radius];
  const at = turn.middle.map((x, k) => x - along[k] * (dot(turn.middle, along) - foot));
  return [...at, ...along, ...profile]
    .map((x) => (Math.round(x * 1e3) / 1e3 || 0).toFixed(3))
    .join();
}

/** The edges of a part as places along them, but for lines that lie within one round face. */
function edgesOf(part, size) {
  const edges = new Map();
  for (const [id, face] of part.faces.entries()) {
    // Halves of one round face are one face: what lies between them is no edge.
    const own = roundOf(face) ?? `${id}`;
    for (const e of face.edges) {
      if (cad.getOC().BRep_Tool.Degenerated(e.wrapped)) continue;
      const at = placesOn(e);
      const [from, half, to] = [0, 0.5, 1].map(at);
      const name = [half, ...[from, to].map((p) => p.map((x) => x.toFixed(4)).join()).sort()];
      const key = [half.map((x) => x.toFixed(4)).join(), ...name.slice(1)].join(' ');
      const known = edges.get(key);
      if (known) known.of.push(own);
      else edges.set(key, { e, at, from, to, isLine: e.geomType === 'LINE', of: [own] });
    }
  }
  return [...edges.values()].flatMap(({ e, at, from, to, isLine, of }) => {
    // An edge of the part is where two faces meet: a line with one on both sides is only how it is written down.
    if (new Set(of).size < 2) return [];
    if (isLine) return [[from, to]];
    const n = Math.min(96, Math.max(12, Math.ceil((e.length / size) * 260)));
    return [Array.from({ length: n + 1 }, (_, i) => at(i / n))];
  });
}

function meshOf(part) {
  if (known.has(part)) return known.get(part);
  const [min, max] = part.boundingBox.bounds;
  const size = long(minus(max, min)) || 1;
  const { vertices, normals, triangles } = surfaceOf(part, {
    tolerance: size * ROUGH,
    angularTolerance: TURN,
  });
  const read = { size, vertices, normals, triangles, edges: edgesOf(part, size) };
  known.set(part, read);
  return read;
}

const three = (list, i) => [list[i * 3], list[i * 3 + 1], list[i * 3 + 2]];
/** A place between two corners of a triangle, out on the round face itself: it stands out over the flat one. */
function onFace({ vertices, normals }, i, j, f) {
  const [p, q] = [three(vertices, i), three(vertices, j)];
  const [n, m] = [three(normals, i), three(normals, j)];
  // How far, and which way: a hollow face stands in. What runs along the face turns nothing.
  const out = (4 * f * (1 - f) * dot(minus(q, p), minus(m, n))) / 8;
  return between(p, q, f).map((v, k) => v + ((n[k] + m[k]) / 2) * out);
}

/**
 * What a cut leaves of a part: everything behind it, and the outlines of what it cut through. The
 * triangles are cut, and not the part itself: that takes the kernel many seconds where a thread winds
 * through it, and this is only the look at the drawing before SolidWorks makes it.
 */
function halfOf(whole, back, level) {
  const { size, vertices, normals, triangles, edges } = whole;
  // A hair beside where it is asked for: it goes through no corner then, nor along an edge.
  const at = level + size * 1.37e-7;
  const count = vertices.length / 3;
  const far = Float64Array.from({ length: count }, (_, i) => dot(three(vertices, i), back) - at);
  const half = { size, vertices: [...vertices], normals: [...normals], triangles: [] };
  const nameOf = (i, j) => (i < j ? `${i} ${j}` : `${j} ${i}`);
  /** The sides with a triangle of the same face on both sides. At an edge two faces have to agree on a place. */
  const [once, inner] = [new Set(), new Set()];
  for (let t = 0; t < triangles.length; t += 3)
    for (let k = 0; k < 3; k += 1) {
      const name = nameOf(triangles[t + k], triangles[t + ((k + 1) % 3)]);
      (once.has(name) ? inner : once).add(name);
    }
  /** Where the side from one corner to another goes through the cut: a corner of its own from there on. */
  const made = new Map();
  const through = (i, j) => {
    const [a, b] = i < j ? [i, j] : [j, i];
    const name = nameOf(a, b);
    if (!made.has(name)) {
      const t = far[a] / (far[a] - far[b]);
      const place = inner.has(name) ? onFace(whole, a, b, t) : between(three(vertices, a), three(vertices, b), t); // prettier-ignore
      half.vertices.push(...place);
      half.normals.push(...between(three(normals, a), three(normals, b), t));
      made.set(name, half.vertices.length / 3 - 1);
    }
    return made.get(name);
  };
  const cuts = [];
  for (let t = 0; t < triangles.length; t += 3) {
    const own = [triangles[t], triangles[t + 1], triangles[t + 2]];
    const left = own.filter((i) => far[i] < 0).length;
    if (left === 0) continue;
    if (left === 3) {
      half.triangles.push(...own);
      continue;
    }
    // Its corners in order, with the two that the cut makes: three of them are left, or four.
    const corners = own.flatMap((i, k) => {
      const next = own[(k + 1) % 3];
      return [...(far[i] < 0 ? [i] : []), ...(far[i] < 0 !== far[next] < 0 ? [through(i, next)] : [])]; // prettier-ignore
    });
    for (let k = 2; k < corners.length; k += 1) half.triangles.push(corners[0], corners[k - 1], corners[k]); // prettier-ignore
    cuts.push(corners.filter((i) => i >= count).map((i) => three(half.vertices, i)));
  }
  const loops = joined(cuts);
  half.edges = [
    ...loops,
    ...edges.flatMap((line) => {
      const runs = [];
      for (const [i, p] of line.entries()) {
        const d = dot(p, back) - at;
        const before = i > 0 ? dot(line[i - 1], back) - at : d;
        if (i > 0 && before < 0 !== d < 0) {
          const p0 = between(line[i - 1], p, before / (before - d));
          if (d < 0) runs.push([p0]);
          else runs.at(-1).push(p0);
        } else if (i === 0 && d < 0) runs.push([]);
        if (d < 0) runs.at(-1).push(p);
      }
      return runs.filter((run) => run.length > 1);
    }),
  ];
  return { mesh: half, loops };
}

/**
 * How near each point of the view is, and where on the picture places of the part are. `cut`: the
 * outlines of what a cut went through, and how near that is.
 */
function depthsOf({ vertices, triangles }, right, up, back, cut) {
  const count = vertices.length / 3;
  const [x, y, z] = [new Float64Array(count), new Float64Array(count), new Float64Array(count)];
  let [left, low, wide, high] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i += 1) {
    const p = [vertices[i * 3], vertices[i * 3 + 1], vertices[i * 3 + 2]];
    [x[i], y[i], z[i]] = [dot(p, right), dot(p, up), dot(p, back)];
    left = Math.min(left, x[i]);
    wide = Math.max(wide, x[i]);
    low = Math.min(low, y[i]);
    high = Math.max(high, y[i]);
  }
  const point = Math.max(wide - left, high - low) / POINTS || 1;
  const W = Math.ceil((wide - left) / point) + 5;
  const H = Math.ceil((high - low) / point) + 5;
  const nearest = new Float32Array(W * H).fill(-Infinity);
  const [px, py] = [x, y].map((v, k) => v.map((n) => (n - (k === 0 ? left : low)) / point + 2));
  for (let t = 0; t < triangles.length; t += 3) {
    const [a, b, c] = [triangles[t], triangles[t + 1], triangles[t + 2]];
    const [xa, ya] = [px[a], py[a]];
    const [abx, aby, acx, acy] = [px[b] - xa, py[b] - ya, px[c] - xa, py[c] - ya];
    const area = abx * acy - acx * aby;
    if (Math.abs(area) < 1e-9) continue;
    const y0 = Math.max(0, Math.ceil(Math.min(ya, py[b], py[c])));
    const y1 = Math.min(H - 1, Math.floor(Math.max(ya, py[b], py[c])));
    // The shares of its second and third corner, at a point: each runs evenly along a row. Long thin
    // triangles lie across the whole picture, so only what each covers of a row is gone through.
    const [stepB, stepC] = [acy / area, -aby / area];
    const [zb, zc] = [z[b] - z[a], z[c] - z[a]];
    for (let v = y0; v <= y1; v += 1) {
      const startB = (-xa * acy - acx * (v - ya)) / area;
      const startC = (abx * (v - ya) + xa * aby) / area;
      let [from, to] = [0, W - 1];
      for (const [start, step] of [
        [startB, stepB],
        [startC, stepC],
        [1 - startB - startC, -stepB - stepC],
      ]) {
        if (Math.abs(step) < 1e-12) {
          if (start < 0) to = -1;
        } else if (step > 0) from = Math.max(from, -start / step);
        else to = Math.min(to, -start / step);
      }
      for (let u = Math.ceil(from - 1e-9); u <= to + 1e-9; u += 1) {
        const near = z[a] + (startB + stepB * u) * zb + (startC + stepC * u) * zc;
        const i = v * W + u;
        if (near > nearest[i]) nearest[i] = near;
      }
    }
  }
  if (cut) {
    // What was cut through is a face of its own: between its outlines, row by row.
    for (let v = 0; v < H; v += 1) {
      const y0 = low + (v - 2) * point;
      const crossings = cut.outlines.flatMap((line) =>
        line.flatMap(([a, b], i) => {
          const [c, d] = line[i + 1] ?? line[0];
          return b < y0 === d < y0 ? [] : [a + ((y0 - b) / (d - b)) * (c - a)];
        }),
      );
      crossings.sort((a, b) => a - b);
      for (let i = 0; i + 1 < crossings.length; i += 2) {
        const [from, to] = [crossings[i], crossings[i + 1]].map((u) => (u - left) / point + 2);
        for (let u = Math.max(0, Math.ceil(from)); u <= Math.min(W - 1, to); u += 1)
          nearest[v * W + u] = Math.max(nearest[v * W + u], cut.near);
      }
    }
  }
  const deep = DEEP * point;
  /** Whether a place is in view: at one point beside it, at least, nothing lies in front of it. */
  const isSeen = (u, v, near) => {
    const [col, row] = [Math.round((u - left) / point) + 2, Math.round((v - low) / point) + 2];
    for (let r = row - 1; r <= row + 1; r += 1) {
      for (let c = col - 1; c <= col + 1; c += 1) {
        if (r < 0 || c < 0 || r >= H || c >= W || nearest[r * W + c] <= near + deep) return true;
      }
    }
    return false;
  };
  return { point, isSeen, x, y, z };
}

/** Where a round face turns away from the viewer: the sides of a shaft, which are no edges of it. */
function sidesOf(mesh, back) {
  const { normals, triangles } = mesh;
  const facing = new Float64Array(normals.length / 3);
  for (let i = 0; i < facing.length; i += 1) {
    const v = normals[i * 3] * back[0] + normals[i * 3 + 1] * back[1] + normals[i * 3 + 2] * back[2]; // prettier-ignore
    // Often a face turns away just where it starts and ends: nought has to be nought there.
    facing[i] = Math.abs(v) < 1e-5 ? 0 : v;
  }
  const sides = [];
  for (let t = 0; t < triangles.length; t += 3) {
    const own = [triangles[t], triangles[t + 1], triangles[t + 2]];
    // Across each triangle where the face just turns away: from one of its sides to another.
    const ends = [];
    for (let k = 0; k < 3; k += 1) {
      const [i, j] = [own[k], own[(k + 1) % 3]];
      const [a, b] = [facing[i], facing[j]];
      if (a >= 0 === b >= 0) continue;
      // The same way round from either triangle, so that both say the same place.
      ends.push(i < j ? onFace(mesh, i, j, a / (a - b)) : onFace(mesh, j, i, b / (b - a)));
    }
    if (ends.length === 2) sides.push(ends);
  }
  return joined(sides);
}

/** Short pieces that follow each other as one line. */
function joined(pieces) {
  const name = (p) => p.map((v) => Math.round(v * 2e3)).join();
  const at = new Map();
  const left = new Set(pieces);
  for (const piece of pieces)
    for (const p of piece) at.set(name(p), [...(at.get(name(p)) ?? []), piece]);
  const lines = [];
  for (const first of pieces) {
    if (!left.delete(first)) continue;
    const line = [...first];
    for (const atEnd of [true, false]) {
      for (;;) {
        const end = atEnd ? line.at(-1) : line[0];
        const next = (at.get(name(end)) ?? []).find((piece) => left.has(piece));
        if (!next) break;
        left.delete(next);
        const other = name(next[0]) === name(end) ? next[1] : next[0];
        if (atEnd) line.push(other);
        else line.unshift(other);
      }
    }
    lines.push(line);
  }
  return lines;
}

/** The same line with as few places as show it. */
function thinned(line, off) {
  if (line.length < 3) return line;
  const [a, b] = [line[0], line.at(-1)];
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const far = dx * dx + dy * dy;
  let [most, at] = [0, 0];
  for (let i = 1; i < line.length - 1; i += 1) {
    const [x, y] = [line[i][0] - a[0], line[i][1] - a[1]];
    // From the piece itself, and not from the line it lies on: a line can turn back on itself.
    const t = far > 1e-12 ? Math.min(1, Math.max(0, (x * dx + y * dy) / far)) : 0;
    const d = Math.hypot(x - t * dx, y - t * dy);
    if (d > most) [most, at] = [d, i];
  }
  if (most <= off) return [a, b];
  return [...thinned(line.slice(0, at + 1), off).slice(0, -1), ...thinned(line.slice(at), off)];
}

/** What of these lines is in view, on the sheet. */
function seenOf(lines, { point, isSeen }, right, up, back) {
  const drawn = new Map();
  for (const line of lines) {
    const flat = line.map((p) => [dot(p, right), dot(p, up), dot(p, back)]);
    // Seen end on, a straight edge is a corner.
    if (flat.every((p) => Math.hypot(p[0] - flat[0][0], p[1] - flat[0][1]) < point)) continue;
    /** The line in steps of about two points, each in view or not. */
    const steps = [];
    for (let i = 0; i + 1 < flat.length; i += 1) {
      const [p, q] = [flat[i], flat[i + 1]];
      const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / (2 * point)));
      for (let k = i === 0 ? 0 : 1; k <= n; k += 1) {
        const at = between(p, q, k / n);
        steps.push({ at, seen: isSeen(...at) });
      }
    }
    const runs = [];
    for (const { at, seen } of steps) {
      const last = runs.at(-1);
      if (last && last.seen === seen) last.all.push(at);
      else runs.push({ seen, all: last ? [last.all.at(-1), at] : [at] });
    }
    const longOf = (all) =>
      all.reduce((s, p, i) => s + (i ? Math.hypot(p[0] - all[i - 1][0], p[1] - all[i - 1][1]) : 0), 0) / point; // prettier-ignore
    let open = null;
    const close = () => {
      // A line that is in view whole is drawn however short it is.
      if (open && (open.length >= steps.length || longOf(open) >= SPECK)) {
        const own = thinned(open, STRAIGHT * point).map(([a, b]) => [fine(a), fine(b)]);
        // One edge right behind another is drawn once.
        const [key] = [own.join(' '), [...own].reverse().join(' ')].sort();
        if (!drawn.has(key)) drawn.set(key, own);
      }
      open = null;
    };
    for (const run of runs) {
      if (run.seen || (open && longOf(run.all) < GAP && run !== runs.at(-1))) {
        open = open ? [...open, ...run.all.slice(1)] : [...run.all];
      } else close();
    }
    close();
  }
  return [...drawn.values()];
}

/**
 * The lines of one view, in millimetres of the part, from the part's own middle point: to the right
 * and up. `cut`: the half between the viewer and the middle of `cut` is taken away first, and the
 * outlines of what is cut through are given too, for the hatching.
 */
export function viewLines(part, { right, up, cut }) {
  const back = cross(right, up);
  const whole = meshOf(part);
  const flat = (p) => [dot(p, right), dot(p, up)];
  if (!cut) {
    const depths = depthsOf(whole, right, up, back);
    const lines = [...whole.edges, ...sidesOf(whole, back)];
    return { lines: seenOf(lines, depths, right, up, back), hatched: [] };
  }
  const near = dot(cut, back);
  const { mesh, loops } = halfOf(whole, back, near);
  const outlines = loops.map((line) => line.map(flat));
  const depths = depthsOf(mesh, right, up, back, { outlines, near });
  const hatched = outlines.map((line) => thinned(line, STRAIGHT * depths.point).map(([a, b]) => [fine(a), fine(b)])); // prettier-ignore
  // A side that lies on the cut itself is one of its outlines already.
  const isBehind = (line) => line.some((p) => dot(p, back) < near - whole.size * 1e-5);
  const lines = [...mesh.edges, ...sidesOf(mesh, back).filter(isBehind)];
  // One face, with a hole in it wherever one outline lies in another.
  return { lines: seenOf(lines, depths, right, up, back), hatched: hatched.length > 0 ? [hatched] : [] }; // prettier-ignore
}
