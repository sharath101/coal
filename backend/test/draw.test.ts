import { inflateSync } from 'node:zlib';
import { SAMPLE_DESIGNS, solveDesign, viewFrom, type Face } from '@coal/shared';
import { describe, expect, it } from 'vitest';
import { CadBuilder } from '../src/modules/designs/builder';
import { drawPart, type PartMesh } from '../src/modules/designs/draw.mjs';

/**
 * A part as a picture, which the assistant compares with the designer's own
 * (docs/designs.md#working-from-a-picture). A picture that is mirrored, upside down or seen from
 * another side would make it "correct" what was right, so each is checked on made-up blocks.
 */

/** Reads back a picture COAL drew: its size, and which points are not the white around the part. */
function read(file: Buffer) {
  expect(file.subarray(1, 4).toString('latin1')).toBe('PNG');
  const width = file.readUInt32BE(16);
  const height = file.readUInt32BE(20);
  const at = file.indexOf('IDAT');
  const rows = inflateSync(file.subarray(at + 4, at + 4 + file.readUInt32BE(at - 4)));
  const row = 1 + width * 3;
  const inked = new Uint8Array(width * height);
  let lines = 0;
  for (let y = 0; y < height; y += 1) {
    const last = [0, 0, 0];
    for (let x = 0; x < width; x += 1) {
      for (let k = 0; k < 3; k += 1) last[k] = (last[k]! + rows[y * row + 1 + x * 3 + k]!) & 255;
      if (Math.min(...last) < 250) inked[y * width + x] = 1;
      if (Math.max(...last) < 70) lines += 1;
    }
  }
  /** The ends of what is drawn. */
  const ends = () => {
    const xs: number[] = [];
    const ys: number[] = [];
    inked.forEach((ink, i) => {
      if (!ink) return;
      xs.push(i % width);
      ys.push(Math.floor(i / width));
    });
    const least = (v: number[]) => v.reduce((a, b) => Math.min(a, b), Infinity);
    const most = (v: number[]) => v.reduce((a, b) => Math.max(a, b), -Infinity);
    return { left: least(xs), right: most(xs), top: least(ys), foot: most(ys) };
  };
  /** How much is drawn in each half of what is drawn: left of right, top of foot. */
  const halves = () => {
    const e = ends();
    const [mx, my] = [(e.left + e.right) / 2, (e.top + e.foot) / 2];
    const n = { left: 0, right: 0, top: 0, foot: 0 };
    inked.forEach((ink, i) => {
      if (!ink) return;
      n[i % width < mx ? 'left' : 'right'] += 1;
      n[Math.floor(i / width) < my ? 'top' : 'foot'] += 1;
    });
    return n;
  };
  /** How many points are as dark as a line. */
  const dark = () => lines;
  return { width, height, ends, halves, dark };
}

type P3 = [number, number, number];
/** Made-up blocks as one mesh, each from its lowest to its highest corner. */
function blocks(...list: [P3, P3][]): PartMesh {
  const vertices: number[] = [];
  const normals: number[] = [];
  const triangles: number[] = [];
  for (const [a, b] of list) {
    for (const axis of [0, 1, 2]) {
      for (const end of [0, 1]) {
        const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
        const first = vertices.length / 3;
        for (const [i, j] of [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ] as const) {
          const p: P3 = [0, 0, 0];
          p[axis] = (end ? b : a)[axis]!;
          p[u] = (i ? b : a)[u]!;
          p[v] = (j ? b : a)[v]!;
          vertices.push(...p);
          const n: P3 = [0, 0, 0];
          n[axis] = end ? 1 : -1;
          normals.push(...n);
        }
        const [p, q, r, s] = [first, first + 1, first + 2, first + 3];
        triangles.push(...(end ? [p, q, r, p, r, s] : [p, r, q, p, s, r]));
      }
    }
  }
  return { vertices, normals, triangles };
}
const from = (faces: Face[], up: Face = '+Z') => {
  const view = viewFrom({ faces, up });
  if (!view) throw new Error('no such side');
  return view;
};
const seen = (mesh: PartMesh, faces: Face[], up: Face = '+Z') =>
  read(drawPart(mesh, from(faces, up), { axes: false }));

describe('a part drawn as a picture', () => {
  it.each([
    ['its front', '-Y', '+Z', 60, 4],
    ['its end', '+X', '+Z', 20, 4],
    ['above', '+Z', '+Y', 60, 20],
  ] as const)('is seen from %s, in proportion', (_name, face, up, wide, high) => {
    const e = seen(blocks([[-30, -10, 0], [30, 10, 4]]), [face], up).ends(); // prettier-ignore
    const shape = (e.right - e.left) / (e.foot - e.top);
    // A photo's view: the near face is a little larger than the far one, so not to the hair.
    expect(shape / (wide / high)).toBeGreaterThan(0.9);
    expect(shape / (wide / high)).toBeLessThan(1.12);
  });

  it('has its top up, and the left on the left', () => {
    // A long block with a post on its left end, as it is seen from the front.
    const post = blocks([[-20, -5, 0], [20, 5, 8]], [[-20, -5, 8], [-12, 5, 24]]); // prettier-ignore
    const front = seen(post, ['-Y']).halves();
    expect(front.foot).toBeGreaterThan(front.top * 1.5);
    expect(front.left).toBeGreaterThan(front.right * 1.2);
    // From behind the same post is on the right, and with another way up it hangs down.
    const behind = seen(post, ['+Y']).halves();
    expect(behind.right).toBeGreaterThan(behind.left * 1.2);
    const over = seen(post, ['-Y'], '-Z').halves();
    expect(over.top).toBeGreaterThan(over.foot * 1.5);
  });

  it('shows the faces that are named, most of all the first', () => {
    // Narrow in front and long behind: the more of its side is in view, the wider it is drawn.
    const long = blocks([[-5, -30, 0], [5, 30, 10]]); // prettier-ignore
    const wide = (faces: Face[]) => {
      const e = seen(long, faces).ends();
      return (e.right - e.left) / (e.foot - e.top);
    };
    expect(wide(['-Y', '-X'])).toBeGreaterThan(wide(['-Y']) * 2);
    expect(wide(['-X', '-Y'])).toBeGreaterThan(wide(['-Y', '-X']) * 1.2);
  });

  it('shows what is on the near side, and hides what is behind', () => {
    // A block on a wider foot, and the same with a small post on its left side: in view from the
    // left, and hidden from the right.
    const block: [P3, P3][] = [[[-12, -10, 0], [12, 10, 4]], [[-10, -10, 4], [10, 10, 20]]]; // prettier-ignore
    const plain = blocks(...block);
    const post = blocks(...block, [[-12, -2, 8], [-10, 2, 12]]); // prettier-ignore
    const same = (faces: Face[]) =>
      drawPart(plain, from(faces), { axes: false }).equals(
        drawPart(post, from(faces), { axes: false }),
      );
    expect(same(['-X', '+Z'])).toBe(false);
    expect(same(['+X', '+Z'])).toBe(true);
  });

  it('draws no line across a smooth face, however its triangles lie', () => {
    // A square facing the viewer. The second is cut finer, with one sliver that lies turned over.
    const corners: P3[] = [[0, 0, 0], [20, 0, 0], [20, 20, 0], [0, 20, 0], [10, 10, 0], [14.999, 15.001, 0]]; // prettier-ignore
    const square = (triangles: number[]): PartMesh => ({
      vertices: corners.flat(),
      normals: corners.flatMap(() => [0, 0, 1]),
      triangles,
    });
    const rest = [0, 1, 4, 2, 3, 4, 3, 0, 4];
    const look = from(['+Z'], '+Y');
    const whole = drawPart(square([...rest, 1, 2, 4]), look, { axes: false });
    const finer = [...rest, 1, 2, 5, 2, 4, 5, 4, 1, 5];
    const slivered = drawPart(square(finer), look, { axes: false });
    const [a, b] = [read(whole).dark(), read(slivered).dark()];
    expect(b - a).toBeLessThan(40);
  });

  it('is the same picture every time, with its directions in the corner unless left out', () => {
    const block = blocks([[0, 0, 0], [30, 20, 10]]); // prettier-ignore
    const look = from(['-Y', '+X', '+Z']);
    expect(drawPart(block, look).equals(drawPart(block, look))).toBe(true);
    expect(drawPart(block, look).equals(drawPart(block, look, { axes: false }))).toBe(false);
  });
});

describe('COAL’s own build', () => {
  const builder = new CadBuilder({ buildTimeoutMs: 60_000 });
  const plate = solveDesign(SAMPLE_DESIGNS.find((s) => s.key === 'plate')!.recipe);
  if (!plate.ok) throw new Error('the sample is not right');

  it('draws the part when asked from where, and only then', async () => {
    const [plain, drawn] = await Promise.all([
      builder.build(plate.steps),
      builder.build(plate.steps, from(['+Z', '-Y'], '+Y')),
    ]);
    if (!plain.ok || !drawn.ok) throw new Error('not built');
    expect(plain.picture).toBeNull();
    const { width, height, ends } = read(drawn.picture!);
    expect([width, height]).toEqual([900, 700]);
    const e = ends();
    expect(e.right - e.left).toBeGreaterThan(width * 0.6);
    // Drawing it changes nothing about the part.
    expect(drawn.facts).toEqual(plain.facts);
  });
});
