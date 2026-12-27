// Draws a part as a picture (PNG), for the assistant to look at beside the designer's own picture
// (docs/designs.md#working-from-a-picture). It runs in the process that builds the part, needs no
// screen and no graphics card, and draws the same part the same way every time.
import { crc32, deflateSync } from 'node:zlib';

const WIDTH = 900;
const HEIGHT = 700;
/** Drawn twice as large and made smaller, so edges are smooth. */
const FINER = 2;
/** Two faces that meet at less than this (degrees) are one surface: no line between them. */
const SMOOTH = 25;
/** How far away the viewer stands, in lengths of the part's diagonal: a photo's view, not a flat one. */
const AWAY = 3.2;

const LINE = [38, 42, 48];
const BODY = [214, 209, 196];
/** The part's own directions, so that a turn can be told in words: which way does it run? */
const AXES = [
  { name: 'X', way: [1, 0, 0], colour: [196, 40, 40] },
  { name: 'Y', way: [0, 1, 0], colour: [24, 128, 56] },
  { name: 'Z', way: [0, 0, 1], colour: [36, 84, 200] },
];
/** Each letter as strokes in a box one wide and one high, from its top left. */
const LETTERS = {
  X: [
    [0, 0, 1, 1],
    [1, 0, 0, 1],
  ],
  Y: [
    [0, 0, 0.5, 0.5],
    [1, 0, 0.5, 0.5],
    [0.5, 0.5, 0.5, 1],
  ],
  Z: [
    [0, 0, 1, 0],
    [1, 0, 0, 1],
    [0, 1, 1, 1],
  ],
};

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a) => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Where every corner falls on the picture, and how near it is, seen from `look.from` with `look.up` upwards. */
function projected(vertices, look, width, height) {
  const back = unit(look.from);
  const right = unit(cross(look.up, back));
  const up = cross(back, right);
  const count = vertices.length / 3;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i += 1) {
    for (let k = 0; k < 3; k += 1) {
      min[k] = Math.min(min[k], vertices[i * 3 + k]);
      max[k] = Math.max(max[k], vertices[i * 3 + k]);
    }
  }
  const middle = min.map((v, k) => (v + max[k]) / 2);
  const diagonal = Math.hypot(...min.map((v, k) => max[k] - v)) || 1;
  const far = diagonal * AWAY;

  const x = new Float64Array(count);
  const y = new Float64Array(count);
  /** One over the distance: the larger, the nearer. It runs evenly across a flat face on the picture. */
  const near = new Float64Array(count);
  let [left, top, wide, high] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i += 1) {
    const p = [0, 1, 2].map((k) => vertices[i * 3 + k] - middle[k]);
    near[i] = 1 / (far - dot(p, back));
    x[i] = dot(p, right) * near[i];
    y[i] = -dot(p, up) * near[i];
    left = Math.min(left, x[i]);
    wide = Math.max(wide, x[i]);
    top = Math.min(top, y[i]);
    high = Math.max(high, y[i]);
  }
  // The part fills the picture, but for a border and a strip below for its directions.
  const border = 0.06 * width;
  const strip = 0.13 * height;
  const scale = Math.min(
    (width - 2 * border) / (wide - left || 1),
    (height - border - strip) / (high - top || 1),
  );
  for (let i = 0; i < count; i += 1) {
    x[i] = width / 2 + (x[i] - (left + wide) / 2) * scale;
    y[i] = (height + border - strip) / 2 + (y[i] - (top + high) / 2) * scale;
  }
  return { x, y, near, back, right, up, diagonal, far, middle };
}

/**
 * The lines of the part: where two faces meet at an angle, and where a round face turns away from
 * the viewer. Corners in the same place count as one, since each face of the part has its own. Which
 * way a face looks is told by its corners' own directions, not by the triangle between them: on a
 * small rounding the triangles are slivers, whose lie says nothing.
 */
function linesOf({ vertices, normals, triangles }, view) {
  const { diagonal, back, far, middle } = view;
  const viewer = middle.map((v, k) => v + back[k] * far);
  const same = new Map();
  const cell = diagonal * 1e-5;
  const count = vertices.length / 3;
  const corner = new Uint32Array(count);
  for (let i = 0; i < count; i += 1) {
    const key = [0, 1, 2].map((k) => Math.round(vertices[i * 3 + k] / cell)).join();
    if (!same.has(key)) same.set(key, i);
    corner[i] = same.get(key);
  }
  const three = (list, i) => [list[i * 3], list[i * 3 + 1], list[i * 3 + 2]];
  const sides = new Map();
  for (let t = 0; t < triangles.length; t += 3) {
    const own = [triangles[t], triangles[t + 1], triangles[t + 2]];
    const ways = own.map((i) => three(normals, i));
    const way = [0, 1, 2].map((k) => ways[0][k] + ways[1][k] + ways[2][k]);
    const [x, y, z] = three(vertices, own[0]);
    const faces = dot(way, [viewer[0] - x, viewer[1] - y, viewer[2] - z]) > 0;
    for (let k = 0; k < 3; k += 1) {
      const [p, q] = [own[k], own[(k + 1) % 3]];
      const [i, j] = [corner[p], corner[q]];
      if (i === j) continue;
      const [key, ends] = i < j ? [`${i}-${j}`, [p, q]] : [`${j}-${i}`, [q, p]];
      const side = sides.get(key);
      if (side) side.faces.push({ ends, faces });
      else sides.set(key, { p, q, faces: [{ ends, faces }] });
    }
  }
  const sharp = Math.cos((SMOOTH * Math.PI) / 180);
  const turns = (a, b) =>
    [0, 1].some((e) => dot(three(normals, a.ends[e]), three(normals, b.ends[e])) < sharp);
  return [...sides.values()].filter(
    ({ faces: [a, b] }) => !b || turns(a, b) || a.faces !== b.faces,
  );
}

/** A picture being drawn: colours, and how near what is drawn at each point is. */
function canvas(width, height) {
  const colours = new Uint8Array(width * height * 3).fill(255);
  const nearest = new Float64Array(width * height);
  /** A round dot at every point of a line, where `seen` says the line is in view. */
  const line = (x0, y0, x1, y1, thick, colour, seen = () => true) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
    const r = thick / 2;
    for (let s = 0; s <= steps; s += 1) {
      const f = s / steps;
      const [cx, cy] = [x0 + (x1 - x0) * f, y0 + (y1 - y0) * f];
      for (let py = Math.ceil(cy - r); py <= cy + r; py += 1) {
        for (let px = Math.ceil(cx - r); px <= cx + r; px += 1) {
          if (px < 0 || py < 0 || px >= width || py >= height) continue;
          if ((px - cx) ** 2 + (py - cy) ** 2 > r * r) continue;
          const i = py * width + px;
          if (seen(i, f)) colours.set(colour, i * 3);
        }
      }
    }
  };
  return { colours, nearest, line };
}

function fillFaces({ colours, nearest }, width, height, { normals, triangles }, view) {
  const { x, y, near, back, right, up } = view;
  const mix = (b, u, r) => unit([0, 1, 2].map((k) => back[k] * b + up[k] * u + right[k] * r));
  // One lamp above the viewer's left shoulder and a weaker one from the right, so that faces that
  // look different ways are told apart by their shade.
  const lamp = mix(0.55, 0.75, -0.5);
  const fill = mix(0.5, 0.1, 0.9);
  // Every point of every face passes through here: plain numbers, no lists.
  for (let t = 0; t < triangles.length; t += 3) {
    const [a, b, c] = [triangles[t], triangles[t + 1], triangles[t + 2]];
    const [xa, ya] = [x[a], y[a]];
    const [abx, aby, acx, acy] = [x[b] - xa, y[b] - ya, x[c] - xa, y[c] - ya];
    const area = abx * acy - acx * aby;
    if (Math.abs(area) < 1e-9) continue;
    const x0 = Math.max(0, Math.ceil(Math.min(xa, x[b], x[c]) - 1e-6));
    const x1 = Math.min(width - 1, Math.floor(Math.max(xa, x[b], x[c]) + 1e-6));
    const y0 = Math.max(0, Math.ceil(Math.min(ya, y[b], y[c]) - 1e-6));
    const y1 = Math.min(height - 1, Math.floor(Math.max(ya, y[b], y[c]) + 1e-6));
    for (let py = y0; py <= y1; py += 1) {
      for (let px = x0; px <= x1; px += 1) {
        const wb = ((px - xa) * acy - acx * (py - ya)) / area;
        const wc = (abx * (py - ya) - (px - xa) * aby) / area;
        const wa = 1 - wb - wc;
        if (wa < -1e-6 || wb < -1e-6 || wc < -1e-6) continue;
        const i = py * width + px;
        const close = wa * near[a] + wb * near[b] + wc * near[c];
        if (close <= nearest[i]) continue;
        nearest[i] = close;
        const nx = wa * normals[a * 3] + wb * normals[b * 3] + wc * normals[c * 3];
        const ny = wa * normals[a * 3 + 1] + wb * normals[b * 3 + 1] + wc * normals[c * 3 + 1];
        const nz = wa * normals[a * 3 + 2] + wb * normals[b * 3 + 2] + wc * normals[c * 3 + 2];
        // Turned to the viewer, whichever way the face was written down.
        const turn = nx * back[0] + ny * back[1] + nz * back[2] < 0 ? -1 : 1;
        const long = turn / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
        const first = (nx * lamp[0] + ny * lamp[1] + nz * lamp[2]) * long;
        const second = (nx * fill[0] + ny * fill[1] + nz * fill[2]) * long;
        const light = 0.38 + (first > 0 ? 0.62 * first : 0) + (second > 0 ? 0.16 * second : 0);
        colours[i * 3] = Math.min(255, BODY[0] * light);
        colours[i * 3 + 1] = Math.min(255, BODY[1] * light);
        colours[i * 3 + 2] = Math.min(255, BODY[2] * light);
      }
    }
  }
}

/** X, Y and Z in the corner, each the way it runs on this picture. */
function drawAxes(page, width, height, { right, up, back }) {
  const reach = 0.062 * width;
  const [ox, oy] = [0.085 * width, height - 0.1 * height];
  const thick = 2.2 * FINER;
  const box = 0.013 * width;
  const written = [];
  // The one that runs away from the viewer first, so that the nearer ones lie over it.
  const inOrder = [...AXES].sort((a, b) => dot(a.way, back) - dot(b.way, back));
  for (const { name, way, colour } of inOrder) {
    const [dx, dy] = [dot(way, right), -dot(way, up)];
    page.line(ox, oy, ox + dx * reach, oy + dy * reach, thick, colour);
    const long = Math.hypot(dx, dy);
    // Seen end on, it has no way to run: its letter goes beside the corner.
    const [lx, ly] = long > 0.15 ? [dx / long, dy / long] : [0.7, 0.7];
    const at = (out) => [ox + dx * reach + lx * out, oy + dy * reach + ly * out];
    let [cx, cy] = at(box * 1.3);
    // Two that run the same way on the picture: the later letter goes further out.
    for (let out = 2; written.some(([x, y]) => Math.hypot(x - cx, y - cy) < box * 1.7); out += 1) {
      [cx, cy] = at(box * (1.3 + out));
    }
    written.push([cx, cy]);
    for (const [x0, y0, x1, y1] of LETTERS[name]) {
      const [left, top] = [cx - box / 2, cy - box / 2];
      page.line(left + x0 * box, top + y0 * box, left + x1 * box, top + y1 * box, thick, colour);
    }
  }
}

/** The finished picture, made smaller, as a PNG file. */
function png(colours, width, height) {
  const [w, h] = [width / FINER, height / FINER];
  const rows = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y += 1) {
    const row = y * (1 + w * 3);
    // Each value as its difference from the one to its left, which packs smaller.
    rows[row] = 1;
    const last = [0, 0, 0];
    for (let x = 0; x < w; x += 1) {
      for (let k = 0; k < 3; k += 1) {
        let sum = 0;
        for (let dy = 0; dy < FINER; dy += 1) {
          for (let dx = 0; dx < FINER; dx += 1) {
            sum += colours[((y * FINER + dy) * width + x * FINER + dx) * 3 + k];
          }
        }
        const v = Math.round(sum / (FINER * FINER));
        rows[row + 1 + x * 3 + k] = (v - last[k]) & 255;
        last[k] = v;
      }
    }
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  // Eight bits for each of red, green and blue.
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * The part as a picture. `mesh` is its surface in triangles (`vertices`, `normals`, `triangles`),
 * `look.from` the way from the part to the viewer and `look.up` the way that is up on the picture.
 * `axes: false` leaves out the X, Y and Z in the corner.
 */
export function drawPart(mesh, look, { axes = true } = {}) {
  const [width, height] = [WIDTH * FINER, HEIGHT * FINER];
  const page = canvas(width, height);
  const view = projected(mesh.vertices, look, width, height);
  const { x, y, near, diagonal } = view;
  fillFaces(page, width, height, mesh, view);
  // A line shows where nothing is clearly in front of it.
  const hidden = diagonal * 0.006;
  for (const { p, q } of linesOf(mesh, view)) {
    page.line(x[p], y[p], x[q], y[q], 1.5 * FINER, LINE, (i, f) => {
      const there = page.nearest[i];
      return there === 0 || 1 / (near[p] + (near[q] - near[p]) * f) < 1 / there + hidden;
    });
  }
  if (axes) drawAxes(page, width, height, view);
  return png(page.colours, width, height);
}
