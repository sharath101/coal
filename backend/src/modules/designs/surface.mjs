// A part's surface as small flat pieces, with the way the surface looks at each of their corners: what
// a part is measured by, shown by and drawn by (build-worker.mjs, view-lines.mjs). Plain JavaScript,
// like those.
import * as cad from 'replicad';

/** How finely a part is shown. */
export const SHOWN = { tolerance: 0.02, angularTolerance: 0.2 };

/**
 * The pieces, as the kernel makes them, and every corner looking out of the part. At the very tip of a
 * ball or a dome, where all its lines meet, the kernel can't tell which way the surface looks, and
 * sometimes says backwards. The pieces round it know: without them a dome had a small circle on its
 * drawing, as a hole has, and its volume was off by more than the add-in may be.
 */
export function surfaceOf(part, options) {
  const pieces = part.mesh(options);
  const { vertices: at, normals, triangles } = pieces;
  /** The way the pieces at each corner look, together, a large one more than a small one. */
  const looks = new Float64Array(normals.length);
  for (let t = 0; t < triangles.length; t += 3) {
    const [a, b, c] = [triangles[t] * 3, triangles[t + 1] * 3, triangles[t + 2] * 3];
    const [ux, uy, uz] = [at[b] - at[a], at[b + 1] - at[a + 1], at[b + 2] - at[a + 2]];
    const [vx, vy, vz] = [at[c] - at[a], at[c + 1] - at[a + 1], at[c + 2] - at[a + 2]];
    const [x, y, z] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    for (let k = t; k < t + 3; k += 1) {
      const corner = triangles[k] * 3;
      looks[corner] += x;
      looks[corner + 1] += y;
      looks[corner + 2] += z;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const [x, y, z] = [looks[i], looks[i + 1], looks[i + 2]];
    const along = x * normals[i] + y * normals[i + 1] + z * normals[i + 2];
    // Only one that says the opposite: a surface may well lean away from the flat pieces it is made of.
    if (along >= -0.5 * Math.hypot(x, y, z)) continue;
    for (let k = i; k < i + 3; k += 1) normals[k] = -normals[k];
  }
  return pieces;
}

/** ⚠ How far the volume inside the flat pieces that are shown may be from the part's own. */
const SHOWN_AS_MUCH = 0.03;

/**
 * Whether the surface that is shown is the part's own: closed, with nothing missing and no hole
 * covered. Every side of a flat piece is the side of one other, and together they hold as much as
 * the part. The library can fail at this without a word, on a face that curves both ways or a ring
 * of some metres.
 */
export function shownWhole({ vertices: at, triangles }, volume) {
  const same = new Map();
  const corner = (i) => {
    const key = [0, 1, 2].map((k) => Math.round(at[i * 3 + k] * 1e4)).join();
    if (!same.has(key)) same.set(key, same.size);
    return same.get(key);
  };
  const corners = Array.from({ length: at.length / 3 }, (_, i) => corner(i));
  const open = new Set();
  let held = 0;
  for (let t = 0; t < triangles.length; t += 3) {
    const own = [triangles[t], triangles[t + 1], triangles[t + 2]];
    const [a, b, c] = own.map((i) => [at[i * 3], at[i * 3 + 1], at[i * 3 + 2]]);
    held +=
      (a[0] * (b[1] * c[2] - b[2] * c[1]) -
        a[1] * (b[0] * c[2] - b[2] * c[0]) +
        a[2] * (b[0] * c[1] - b[1] * c[0])) /
      6;
    for (let k = 0; k < 3; k += 1) {
      const [p, q] = [corners[own[k]], corners[own[(k + 1) % 3]]];
      if (p === q) continue;
      const side = Math.min(p, q) * same.size + Math.max(p, q);
      if (!open.delete(side)) open.add(side);
    }
  }
  return open.size === 0 && Math.abs(held - volume) <= SHOWN_AS_MUCH * volume;
}

/** How near the surface that is shown gets to the furthest place of a part, where that is a corner or an edge. In mm. */
const AS_FAR = 1e-3;

/**
 * The box a part lies in. The library gives that of its faces as they were before anything was cut into them: a ball
 * whose tip a hole took away would still reach as far. So where the surface that is shown ends sooner, it is measured how
 * far the part stays short of that box.
 */
export function boundsOf(part, { vertices } = surfaceOf(part, SHOWN)) {
  const bounds = part.boundingBox.bounds;
  const [low, high] = bounds.map((place) => [...place]);
  for (const k of [0, 1, 2]) {
    let [least, most] = [Infinity, -Infinity];
    for (let i = k; i < vertices.length; i += 3) {
      least = Math.min(least, vertices[i]);
      most = Math.max(most, vertices[i]);
    }
    /** How far the part is from a wall that stands just outside that box. */
    const gapTo = (from, to) => {
      const at = (place, own) => place.map((v, i) => (i === k ? own : v));
      return cad.measureDistanceBetween(cad.makeBox(at(low, from), at(high, to)), part);
    };
    if (least > low[k] + AS_FAR) bounds[0][k] += gapTo(low[k] - 1, low[k]);
    if (most < high[k] - AS_FAR) bounds[1][k] -= gapTo(high[k], high[k] + 1);
  }
  return bounds;
}

/**
 * How many lines are looked along, all round. Slots, flutes and flats stand evenly round a shaft and run along the lines. Of
 * 360, each of them would have just as many beside it as all the others, one too many or one too few: so it is a prime number.
 */
const AROUND = 359;
/** The first line stands a little aside, so that none runs along an edge of the part. */
const ASIDE = 0.37;
/** And those of each ring stand so much of the way to the next one further round than those of the ring before. */
const FURTHER = 0.618;
/** The angle that the line `j` of a ring stands at, of so many `around`, from the side the first ones are on. */
export const angleOf = (j, ring, around) =>
  ((j + ASIDE + ((ring * FURTHER) % 1)) * 2 * Math.PI) / around;

/**
 * Where there is material along lines that run beside one line, as far from it as `radii` say. For each
 * of those, all round from `side` on, it gives the stretches [from, to] along `way`, counted from `on`.
 * It is read off the flat pieces of the part: what a cut should take is then known without asking the cut.
 * `finer`: how many times as many lines.
 */
export function materialBeside({ vertices: at, triangles }, { on, way, side }, radii, finer = 1) {
  const over = [0, 1, 2].map((k) => way[(k + 1) % 3] * side[(k + 2) % 3] - way[(k + 2) % 3] * side[(k + 1) % 3]); // prettier-ignore
  // Every corner as it is seen along the line: how far to the side, how far over, and how far on.
  const [x, y, z] = [side, over, way].map((to) =>
    Float64Array.from({ length: at.length / 3 }, (_, i) =>
      [0, 1, 2].reduce((sum, k) => sum + (at[i * 3 + k] - on[k]) * to[k], 0),
    ),
  );
  const around = AROUND * finer;
  const lines = radii.map((r, i) =>
    Array.from({ length: around }, (_, j) => {
      const angle = angleOf(j, i, around);
      return { x: r * Math.cos(angle), y: r * Math.sin(angle), ends: [] };
    }),
  );
  // By small squares, so that a flat piece is asked only about the lines near it.
  const far = Math.max(...radii);
  const squareOf = (v) => Math.floor((32 * Math.max(-far, Math.min(far, v))) / far);
  const squares = new Map();
  for (const line of lines.flat()) {
    const key = squareOf(line.x) * 100 + squareOf(line.y);
    squares.set(key, squares.get(key) ?? []);
    squares.get(key).push(line);
  }
  for (let t = 0; t < triangles.length; t += 3) {
    const [a, b, c] = [triangles[t], triangles[t + 1], triangles[t + 2]];
    const [left, right] = [Math.min(x[a], x[b], x[c]), Math.max(x[a], x[b], x[c])];
    const [low, high] = [Math.min(y[a], y[b], y[c]), Math.max(y[a], y[b], y[c])];
    if (left > far || right < -far || low > far || high < -far) continue;
    const area = (x[b] - x[a]) * (y[c] - y[a]) - (x[c] - x[a]) * (y[b] - y[a]);
    if (Math.abs(area) < 1e-14) continue;
    for (let i = squareOf(left); i <= squareOf(right); i += 1) {
      for (let j = squareOf(low); j <= squareOf(high); j += 1) {
        for (const line of squares.get(i * 100 + j) ?? []) {
          const u = ((line.x - x[a]) * (y[c] - y[a]) - (x[c] - x[a]) * (line.y - y[a])) / area;
          const v = ((x[b] - x[a]) * (line.y - y[a]) - (line.x - x[a]) * (y[b] - y[a])) / area;
          if (u < 0 || v < 0 || u + v > 1) continue;
          // Where the surface looks back along the line, material begins.
          line.ends.push([z[a] + u * (z[b] - z[a]) + v * (z[c] - z[a]), area < 0]);
        }
      }
    }
  }
  return lines.map((ring) =>
    ring.map(({ ends }) => {
      const stretches = [];
      let from = null;
      for (const [place, begins] of ends.sort((p, q) => p[0] - q[0])) {
        if (begins) from ??= place;
        else if (from !== null) {
          stretches.push([from, place]);
          from = null;
        }
      }
      return stretches;
    }),
  );
}
