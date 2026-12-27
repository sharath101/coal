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

/** The bodies a pattern makes of the ones it repeats, as SolidWorks' own pattern would. */
function copies(m, of) {
  const each = (move) => of.map(({ tool, adds }) => ({ tool: move(tool.clone()), adds }));
  if (m.what === 'mirror') return each((t) => t.mirror(m.plane));
  if (m.what === 'row') {
    const by = times(UNIT[m.axis], m.flipped ? -m.by : m.by);
    return Array.from({ length: m.count - 1 }, (_, i) => each((t) => t.translate(times(by, i + 1)))).flat(); // prettier-ignore
  }
  const p = PLANES[m.plane];
  const about = add(times(UNIT[p.first], m.about[0]), times(UNIT[p.second], m.about[1]));
  const turns = m.bothWays
    ? Array.from({ length: (m.count - 1) / 2 }, (_, i) => [i + 1, -i - 1].map((n) => n * m.by)).flat() // prettier-ignore
    : Array.from({ length: m.count - 1 }, (_, i) => ((i + 1) * m.by) / (m.by === 360 ? m.count : m.count - 1)); // prettier-ignore
  return turns.flatMap((turn) =>
    each((t) => t.rotate(m.flipped ? -turn : turn, about, UNIT[p.out])),
  );
}

/** Rounds the outside edge of the faces a step names, for the steps that are cut after it. */
function rounded(part, step) {
  const edges = step.edges.flatMap(({ face }) => {
    const [sign, axis] = [face[0] === '+' ? 1 : -1, 'XYZ'.indexOf(face[1])];
    const flat = part.faces.filter(
      (f) => f.geomType === 'PLANE' && f.normalAt().toTuple()[axis] * sign > 0.9999,
    );
    const level = (f) => f.center.toTuple()[axis] * sign;
    const furthest = Math.max(...flat.map(level));
    return flat.filter((f) => level(f) > furthest - 1e-4).flatMap((f) => f.outerWire().edges);
  });
  const pick = (e) => e.inList(edges);
  return step.do === 'round' ? part.fillet(step.radius, pick) : part.chamfer(step.size, pick);
}

/**
 * How much each step changes the part's volume, one after the other. `made`: everything the add-in
 * would make, in order, since a pattern repeats earlier things of it by their place.
 */
export function volumesOf(made, steps) {
  let part = null;
  const bodies = [];
  return steps.map((step) => {
    const before = part ? cad.measureVolume(part) : 0;
    if (step.do === 'round' || step.do === 'bevel') part = rounded(part, step);
    made.forEach((m, i) => {
      if (m.name !== step.name || m.what === 'round' || m.what === 'bevel' || m.what === 'thread') return; // prettier-ignore
      const adds = m.what === 'pull' || m.what === 'spin';
      bodies[i] = m.outlines
        ? m.outlines.map((outline) => ({ tool: body(m, outline), adds }))
        : copies(m, m.of.flatMap((k) => bodies[k])); // prettier-ignore
      for (const b of bodies[i]) part = !part ? b.tool : b.adds ? part.fuse(b.tool) : part.cut(b.tool); // prettier-ignore
    });
    return cad.measureVolume(part) - before;
  });
}
