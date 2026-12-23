// Draws what the SolidWorks add-in would ask SolidWorks to draw, with COAL's CAD kernel (see
// add-in.test.ts). Plain JavaScript, like build-worker.mjs: the kernel's own types would bring the
// browser's into the whole backend. Nothing of COAL's own builder is used here, so the two are
// independent.
import * as cad from 'replicad';
import initOpenCascade from 'replicad-opencascadejs';

const UNIT = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] };
const PLANES = {
  XY: { first: 'X', second: 'Y', out: 'Z' },
  XZ: { first: 'X', second: 'Z', out: 'Y' },
  YZ: { first: 'Y', second: 'Z', out: 'X' },
};
const add = (...vs) => vs.reduce((s, v) => s.map((n, i) => n + v[i]), [0, 0, 0]);
const times = (v, n) => v.map((x) => x * n);

/** The body one outline makes, drawn from its raw pieces in space. */
function body(m, pieces) {
  const p = PLANES[m.plane];
  const at = ([a, b], level = m.level) =>
    add(times(UNIT[p.first], a), times(UNIT[p.second], b), times(UNIT[p.out], level));
  const way = m.up ? 1 : -1;
  const [first] = pieces;
  if ('circle' in first) {
    // A cylinder, or a cone where the cut narrows on its way in.
    const r = first.diameter / 2;
    const end = r - m.depth * Math.tan((m.narrows * Math.PI) / 180);
    const side = UNIT[p.first];
    const [foot, top] = [at(first.circle), at(first.circle, m.level + way * m.depth)];
    const wire = cad.assembleWire([
      cad.makeLine(foot, add(foot, times(side, r))),
      cad.makeLine(add(foot, times(side, r)), add(top, times(side, end))),
      cad.makeLine(add(top, times(side, end)), top),
      cad.makeLine(top, foot),
    ]);
    return cad.revolution(cad.makeFace(wire), foot, UNIT[p.out]);
  }
  const wire = cad.assembleWire(
    pieces.map((x) =>
      x.through
        ? cad.makeThreePointArc(at(x.from), at(x.through), at(x.to))
        : cad.makeLine(at(x.from), at(x.to)),
    ),
  );
  const face = cad.makeFace(wire);
  return m.axis
    ? cad.revolution(face, at(m.axisPoint), UNIT[m.axis])
    : cad.basicFaceExtrusion(face, new cad.Vector(times(UNIT[p.out], way * m.depth)));
}

export async function startKernel() {
  cad.setOC(await initOpenCascade());
}

/** How much each group of made things changes the part's volume, one group after the other. */
export function volumesOf(groups) {
  let part = null;
  return groups.map((made) => {
    const before = part ? cad.measureVolume(part) : 0;
    for (const m of made) {
      for (const outline of m.outlines) {
        const tool = body(m, outline);
        const adds = m.what === 'pull' || m.what === 'spin';
        part = !part ? tool : adds ? part.fuse(tool) : part.cut(tool);
      }
    }
    return cad.measureVolume(part) - before;
  });
}
