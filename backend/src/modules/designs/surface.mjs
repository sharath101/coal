// A part's surface as small flat pieces, with the way the surface looks at each of their corners: what
// a part is measured by, shown by and drawn by (build-worker.mjs, view-lines.mjs). Plain JavaScript,
// like those.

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
