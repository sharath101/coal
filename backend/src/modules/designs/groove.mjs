// The body that a thread's groove takes away (docs/threads.md): its outline, carried on along a
// line while it turns round it, as a screw goes in. What the outline is, is worked out in
// shared/src/design/thread-form.ts, for SolidWorks too. Plain JavaScript, like build-worker.mjs.
//
// Each line and each arc of the outline is made into faces directly, as splines true to a millionth of a
// millimetre: a cut through the line shows the same outline all along, which the library's own sweep
// doesn't give. Two rules make the cut sure. Both are about what the library can't do, and were found by
// trying some hundreds of made-up threads:
//  - No face winds further than a turn. The library parts the line in which two faces meet wherever it
//    crosses the shaft's own seam, and keeps or drops each stretch by the place in its middle. A face
//    that goes on past the shaft's end and over the seam again has a last stretch that begins on the
//    shaft with its middle off it. It is dropped, the edge of the cut never closes, and the cut takes
//    nothing away, or everything.
//  - A groove never runs on along a neck as wide as its own bottom: the two surfaces would lie in each
//    other, and the library can't tell them apart. It is cut off square where the neck begins.
import * as cad from 'replicad';
import { circleThrough } from './read-shape.mjs';

const TURN = 2 * Math.PI;
/** In how many pieces a face's spline is. */
const PIECES = 16;

/** A line or an arc as a spline: its poles, and how much each of them weighs. */
function polesOf(piece) {
  if (piece.line) return { poles: piece.line, weights: null };
  const [from, , to] = piece.arc;
  const { middle: [x, y], radius } = circleThrough(...piece.arc.map((p) => [...p, 0])); // prettier-ignore
  // The tangents at its two ends meet beyond its own middle.
  const [mx, my] = [(from[0] + to[0]) / 2 - x, (from[1] + to[1]) / 2 - y];
  const near = Math.hypot(mx, my);
  const far = (radius / near) ** 2;
  return { poles: [from, [x + mx * far, y + my * far], to], weights: [1, near / radius, 1] };
}

const array = (kind, values) => {
  const all = new (cad.getOC()[`NCollection_Array1_${kind}`])(1, values.length);
  values.forEach((v, i) => all.SetValue(i + 1, v));
  return all;
};

/**
 * The surface that a piece of the outline makes from one angle to another: a spline of degree five
 * round the line. Its poles stand evenly on circles a little larger than the ones it makes. How much
 * larger follows from how far apart they stand, and at its knots it is then exact.
 */
function windingSurface(piece, [from, to], at) {
  const oc = cad.getOC();
  const { poles, weights } = polesOf(piece);
  const by = (to - from) / PIECES;
  const larger = 60 / (33 + 26 * Math.cos(by) + Math.cos(2 * by));
  const [round, across] = [PIECES + 5, poles.length];
  const grid = new oc.NCollection_Array2_gp_Pnt(1, round, 1, across);
  const weigh = weights && new oc.NCollection_Array2_double(1, round, 1, across);
  for (let i = 0; i < round; i += 1) {
    poles.forEach(([along, out], j) => {
      const place = new oc.gp_Pnt(...at(from + (i - 2) * by, along, out * larger));
      grid.SetValue(i + 1, j + 1, place);
      place.delete();
      if (weigh) weigh.SetValue(i + 1, j + 1, weights[j]);
    });
  }
  const knots = Array.from({ length: PIECES + 11 }, (_, i) => from + (i - 5) * by);
  const surface = new oc.Geom_BSplineSurface(
    grid,
    ...(weigh ? [weigh] : []),
    array('double', knots),
    array('double', [0, 1]),
    array('int', knots.map(() => 1)), // prettier-ignore
    array('int', [across, across]),
    5,
    across - 1,
    false,
    false,
  );
  surface.Segment(from, to, 0, 1);
  return surface;
}

/** A closed outline wound from the angle 0 on, as one body, no face of it further than `most` turns. `at`: where a place of it is at an angle. */
function wound(outline, whole, most, at) {
  const oc = cad.getOC();
  const count = Math.ceil(whole / TURN / most - 1e-9);
  const sewing = new oc.BRepBuilderAPI_Sewing(1e-6, true, true, true, false);
  const ends = [new oc.BRepBuilderAPI_MakeWire(), new oc.BRepBuilderAPI_MakeWire()];
  for (let i = 0; i < count; i += 1) {
    const [from, to] = [(whole * i) / count, (whole * (i + 1)) / count];
    for (const piece of outline) {
      const surface = windingSurface(piece, [from, to], at);
      sewing.Add(new oc.BRepBuilderAPI_MakeFace(surface, 1e-7).Face());
      // The flat faces at its two ends have the very same edges.
      const edgeAt = (angle) => new oc.BRepBuilderAPI_MakeEdge(surface.UIso(angle)).Edge();
      if (i === 0) ends[0].Add(edgeAt(from));
      if (i === count - 1) ends[1].Add(edgeAt(to));
    }
  }
  for (const end of ends) sewing.Add(new oc.BRepBuilderAPI_MakeFace(end.Wire(), true).Face());
  sewing.Perform();
  const [shell] = cad.iterTopo(sewing.SewedShape(), 'shell');
  if (!shell || sewing.NbFreeEdges() > 0) throw new Error('The groove isn’t closed.');
  const solid = new oc.BRepBuilderAPI_MakeSolid(oc.TopoDS.Shell(shell)).Solid();
  oc.BRepLib.OrientClosedSolid(solid);
  sewing.delete();
  return cad.cast(solid);
}

/**
 * The body of a thread's groove, round the Z axis. `thread`: its `outline`, closed over its mouth, as
 * places [along, out] round the middle of that mouth; its `pitch`, from one ridge to the next, its
 * `starts`, and whether it is `left`-handed. The middle of the mouth `begins` so far along Z, on the
 * side of X, and gets so much further (`long`) as it winds. `square`: where the body is cut off square to
 * the line, at its start and at its end, or null. `most`: how many turns one face of it may wind, which is
 * less than a whole one. With several starts it is one body, in as many pieces: apart, each would be held
 * against all the others, which takes ten times as long.
 */
export function grooveBody({ outline, pitch, starts, left }, { begins, long, square }, most = 0.9) {
  const by = (pitch * starts) / TURN;
  const hand = left ? -1 : 1;
  let body = wound(outline, long / by, most, (angle, along, out) => [
    out * Math.cos(angle),
    hand * out * Math.sin(angle),
    begins + by * angle + along,
  ]);
  if (square.some((at) => at !== null)) {
    const far = Math.abs(begins) + long + 2 * pitch * starts;
    const wide = 2 * Math.max(...outline.flatMap((p) => p.line ?? p.arc).map(([, out]) => out));
    body = body.intersect(
      cad.makeBox([-wide, -wide, square[0] ?? -far], [wide, wide, square[1] ?? far]),
    );
  }
  if (starts === 1) return body;
  const turns = Array.from({ length: starts }, (_, i) => (360 * i) / starts);
  return cad.makeCompound(turns.map((t) => body.clone().rotate(t, [0, 0, 0], [0, 0, 1])));
}

/** Such a body, laid along a line of the part: Z along its way, and X to its side. */
export function laidAlong(body, { on, way, side }) {
  const oc = cad.getOC();
  const frame = (o, z, x) =>
    new oc.gp_Ax3(new oc.gp_Pnt(...o), new oc.gp_Dir(...z), new oc.gp_Dir(...x));
  const move = new oc.gp_Trsf();
  move.SetDisplacement(frame([0, 0, 0], [0, 0, 1], [1, 0, 0]), frame(on, way, side));
  return cad.cast(new oc.BRepBuilderAPI_Transform(body.wrapped, move, false).Shape());
}
