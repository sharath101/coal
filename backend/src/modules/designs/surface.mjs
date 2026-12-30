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
