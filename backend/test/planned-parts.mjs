// Draws what the SolidWorks add-in would ask SolidWorks to draw, with COAL's CAD kernel (see
// add-in.test.ts). Plain JavaScript, like build-worker.mjs: the kernel's own types would bring the
// browser's into the whole backend. Nothing of COAL's own builder is used here, so the two are
// independent, but for one thing: how a groove is wound (groove.mjs), since the kernel's own sweep isn't
// true enough. What is wound, where, which way and how far is the add-in's.
import * as cad from 'replicad';
import initOpenCascade from 'replicad-opencascadejs';
import { grooveBody, laidAlong } from '../src/modules/designs/groove.mjs';

const UNIT = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] };
const PLANES = {
  XY: { first: 'X', second: 'Y', out: 'Z' },
  XZ: { first: 'X', second: 'Z', out: 'Y' },
  YZ: { first: 'Y', second: 'Z', out: 'X' },
};
const add = (...vs) => vs.reduce((s, v) => s.map((n, i) => n + v[i]), [0, 0, 0]);
const times = (v, n) => v.map((x) => x * n);

/** The groove of a thread: its outline on a plane through its line, wound round that from where it is drawn. */
function wound(m, pieces) {
  const p = PLANES[m.plane];
  const [sign, axis] = [m.way[0] === '+' ? 1 : -1, m.way[1]];
  const side = p.first === axis ? p.second : p.first;
  /** How far on along the line, and how far out from it. */
  const seen = (place) => {
    const [along, across] = p.first === axis ? place : [...place].reverse();
    return [sign * (along - m.from), across - m.about];
  };
  const outline = pieces.map((x) => x.through ? { arc: [x.from, x.through, x.to].map(seen) } : { line: [x.from, x.to].map(seen) }); // prettier-ignore
  const thread = { outline, pitch: m.lead, starts: 1, left: m.left };
  const on = add(
    times(UNIT[axis], m.from),
    times(UNIT[side], m.about),
    times(UNIT[p.out], m.level),
  );
  return laidAlong(grooveBody(thread, { begins: 0, long: m.long, square: [null, null] }), {
    on,
    way: times(UNIT[axis], sign),
    side: UNIT[side],
  });
}

/** The body one outline makes, drawn from its raw pieces in space. */
function body(m, pieces) {
  if (m.what === 'thread cut') return wound(m, pieces);
  const p = PLANES[m.plane];
  // Where it lies, and the way it goes: on a plane of its own, or beside one of the part's three.
  const [origin, side, up] = m.lies ?? [times(UNIT[p.out], m.level), UNIT[p.first], UNIT[p.second]];
  const way = m.way ?? times(UNIT[p.out], m.up ? 1 : -1);
  const back = m.back ?? 0;
  /** A place of its outline, that far along the way it goes. */
  const at = ([a, b], far = 0) => add(origin, times(side, a), times(up, b), times(way, far));
  const [first] = pieces;
  if ('circle' in first) {
    // A cylinder, or a cone where the cut narrows on its way in. A second circle round the same middle leaves what is in it.
    const r = first.diameter / 2;
    const inner = (pieces[1]?.diameter ?? 0) / 2;
    const end = r - m.depth * Math.tan((m.narrows * Math.PI) / 180);
    const on = (far, out) => add(at(first.circle, far), times(side, out));
    const corners = [on(-back, inner), on(-back, r), ...(back > 0 && m.narrows > 0 ? [on(0, r)] : []), on(m.depth, end), on(m.depth, inner)]; // prettier-ignore
    const wire = cad.assembleWire(corners.map((c, i) => cad.makeLine(c, corners[(i + 1) % corners.length]))); // prettier-ignore
    return cad.revolution(cad.makeFace(wire), at(first.circle), way);
  }
  const wire = cad.assembleWire(
    pieces.map((x) =>
      x.through
        ? cad.makeThreePointArc(at(x.from, -back), at(x.through, -back), at(x.to, -back))
        : cad.makeLine(at(x.from, -back), at(x.to, -back)),
    ),
  );
  const face = cad.makeFace(wire);
  return m.axis
    ? cad.revolution(face, at(m.axisPoint), UNIT[m.axis])
    : cad.basicFaceExtrusion(face, new cad.Vector(times(way, back + m.depth)));
}

export async function startKernel() {
  cad.setOC(await initOpenCascade());
}

/** The bodies a pattern makes of the ones it repeats, as SolidWorks' own pattern would. */
function copies(m, of) {
  const each = (move) => of.map(({ tool, ...own }) => ({ tool: move(tool.clone()), ...own }));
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

/** How much material there is, and the middle of it. */
function weighed(part) {
  if (!part) return { volume: 0, middle: [0, 0, 0] };
  const { volume, centerOfMass } = cad.measureShapeVolumeProperties(part);
  return { volume, middle: centerOfMass };
}

/**
 * Grooves cut away in one go. The library's own cut does its work twice over, which with these takes seconds.
 * Without a word of how near two surfaces are one, it can take away half of what it should.
 */
function cutGrooves(part, grooves) {
  const oc = cad.getOC();
  const [from, away] = [part, cad.makeCompound(grooves.map((g) => g.clone()))].map((shape) => {
    const list = new oc.NCollection_List_TopoDS_Shape();
    list.Append(shape.wrapped);
    return list;
  });
  const work = new oc.BRepAlgoAPI_Cut();
  work.SetArguments(from);
  work.SetTools(away);
  work.SetFuzzyValue(1e-4);
  work.Build();
  const left = cad.cast(work.Shape());
  work.delete();
  return left;
}

/** What SolidWorks makes of it by itself: marks, and the edges that `rounded` finds. */
const NOT_DRAWN = ['round', 'bevel', 'thread'];

/**
 * Makes the part, and says what each step did to it, one after the other, and then each thread: how much it
 * added or took away, and the middle of that. `made`: everything the add-in would make, in order, since a
 * pattern repeats earlier things of it by their place. A thread can be more than one of them.
 */
export function makePlanned(made, steps, threads) {
  let part = null;
  const bodies = [];
  const make = (...names) => {
    let grooves = [];
    const cut = () => {
      if (grooves.length > 0) part = cutGrooves(part, grooves);
      grooves = [];
    };
    made.forEach((m, i) => {
      if (!names.includes(m.name) || NOT_DRAWN.includes(m.what)) return;
      const adds = m.what === 'pull' || m.what === 'spin';
      const winds = m.what === 'thread cut';
      bodies[i] = m.outlines
        ? m.outlines.map((outline) => ({ tool: body(m, outline), adds, winds }))
        : copies(m, m.of.flatMap((k) => bodies[k])); // prettier-ignore
      for (const b of bodies[i]) {
        if (b.winds) grooves.push(b.tool);
        else {
          cut();
          part = !part ? b.tool : b.adds ? part.fuse(b.tool) : part.cut(b.tool);
        }
      }
    });
    cut();
  };
  let now = weighed(part);
  const did = (work) => {
    const before = now;
    work();
    now = weighed(part);
    const volume = now.volume - before.volume;
    const middle = now.middle.map((v, k) => (v * now.volume - before.middle[k] * before.volume) / volume); // prettier-ignore
    return { volume, middle };
  };
  const stepsDid = steps.map((step) =>
    did(() => {
      if (step.do === 'round' || step.do === 'bevel') part = rounded(part, step);
      // The thread on a shaft has the name of its step, and comes after all of them.
      else if (step.do !== 'thread') make(step.name);
    }),
  );
  const threadsDid = threads.map(({ name }) =>
    did(() => make(name, `${name} starts`, `${name} neck`)),
  );
  return { steps: stepsDid, threads: threadsDid, part };
}
