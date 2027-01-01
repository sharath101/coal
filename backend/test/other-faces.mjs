// A thread cut into a shaft with the faces another program may write, for drawing-threads.test.ts. COAL's own
// wind evenly to a millionth of a millimetre. These are made a quarter of a turn at a time, which is how a circle
// is usually written as a spline, and get on along their line unevenly. Plain JavaScript, like cut-parts.mjs.
import { closedGroove, grooveOf } from '@coal/shared';
import * as cad from 'replicad';
import { laidAlong } from '../src/modules/designs/groove.mjs';

const TURN = 2 * Math.PI;
const K = (4 / 3) * Math.tan(Math.PI / 8);
/**
 * The poles of a quarter of a turn, but for the one it begins with: how far round it each stands and how far on, as a
 * share of it, how much further out, and what it weighs.
 */
const QUARTERS = {
  /** One arc with weights. */
  arcs: [
    { round: 0.5, on: 0.5, out: Math.SQRT2, weighs: Math.SQRT1_2 },
    { round: 1, on: 1, out: 1, weighs: 1 },
  ],
  /** A plain curve of degree three, which is no true circle either. */
  cubic: [
    { round: Math.atan(K) / (TURN / 4), on: 1 / 3, out: Math.hypot(1, K), weighs: 1 },
    { round: 1 - Math.atan(K) / (TURN / 4), on: 2 / 3, out: Math.hypot(1, K), weighs: 1 },
    { round: 1, on: 1, out: 1, weighs: 1 },
  ],
};

const array = (kind, values) => {
  const all = new (cad.getOC()[`NCollection_Array1_${kind}`])(1, values.length);
  values.forEach((v, i) => all.SetValue(i + 1, v));
  return all;
};

/** The face that one line of a groove's outline makes in two quarters of a turn, from this angle on. */
function halfTurn(line, from, kind, lead) {
  const oc = cad.getOC();
  const quarter = QUARTERS[kind];
  const rows = [{ angle: from, far: from, out: 1, weighs: 1 }];
  for (const start of [from, from + TURN / 4])
    for (const p of quarter)
      rows.push({ ...p, angle: start + (p.round * TURN) / 4, far: start + (p.on * TURN) / 4 });
  const [poles, weights] = [
    new oc.NCollection_Array2_gp_Pnt(1, rows.length, 1, 2),
    new oc.NCollection_Array2_double(1, rows.length, 1, 2),
  ];
  rows.forEach(({ angle, far, out, weighs }, i) =>
    line.forEach(([along, r], j) => {
      const place = [r * out * Math.cos(angle), r * out * Math.sin(angle), (far / TURN) * lead + along]; // prettier-ignore
      poles.SetValue(i + 1, j + 1, new oc.gp_Pnt(...place));
      weights.SetValue(i + 1, j + 1, weighs);
    }),
  );
  const degree = quarter.length;
  const ends = [degree + 1, degree, degree + 1];
  return new oc.Geom_BSplineSurface(
    ...[poles, weights, array('double', [0, 1, 2]), array('double', [0, 1])],
    ...[array('int', ends), array('int', [2, 2]), degree, 1, false, false],
  );
}

/**
 * The part with a thread cut into its shaft round X: its groove winds from one place to another, in faces of half
 * a turn each.
 */
export function threadedLike(kind, part, { from, to, ...numbers }) {
  const oc = cad.getOC();
  const outline = closedGroove(grooveOf(numbers));
  const count = Math.ceil((2 * (to - from)) / numbers.pitch);
  const sewing = new oc.BRepBuilderAPI_Sewing(1e-6, true, true, true, false);
  const ends = [new oc.BRepBuilderAPI_MakeWire(), new oc.BRepBuilderAPI_MakeWire()];
  for (let i = 0; i < count; i += 1) {
    for (const { line } of outline) {
      const surface = halfTurn(line, (i * TURN) / 2, kind, numbers.pitch);
      sewing.Add(new oc.BRepBuilderAPI_MakeFace(surface, 1e-7).Face());
      const edgeAt = (u) => new oc.BRepBuilderAPI_MakeEdge(surface.UIso(u)).Edge();
      if (i === 0) ends[0].Add(edgeAt(0));
      if (i === count - 1) ends[1].Add(edgeAt(2));
    }
  }
  for (const end of ends) sewing.Add(new oc.BRepBuilderAPI_MakeFace(end.Wire(), true).Face());
  sewing.Perform();
  const [shell] = cad.iterTopo(sewing.SewedShape(), 'shell');
  const solid = new oc.BRepBuilderAPI_MakeSolid(oc.TopoDS.Shell(shell)).Solid();
  oc.BRepLib.OrientClosedSolid(solid);
  const groove = laidAlong(cad.cast(solid), { on: [from, 0, 0], way: [1, 0, 0], side: [0, 1, 0] });
  const [left, away] = [part, groove].map((shape) => {
    const list = new oc.NCollection_List_TopoDS_Shape();
    list.Append(shape.wrapped);
    return list;
  });
  const work = new oc.BRepAlgoAPI_Cut();
  work.SetArguments(left);
  work.SetTools(away);
  work.SetFuzzyValue(1e-4);
  work.Build();
  return cad.cast(work.Shape());
}
