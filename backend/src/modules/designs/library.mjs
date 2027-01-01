// What build-worker.mjs and threads.mjs both ask of the CAD library, and where it can't be trusted. Plain
// JavaScript, like those.
import * as cad from 'replicad';
import { cross, dot, minus } from './read-shape.mjs';
import { surfaceOf } from './surface.mjs';

/** These shapes as the library takes them for one piece of work. */
export function listOf(shapes) {
  const list = new (cad.getOC().NCollection_List_TopoDS_Shape)();
  for (const shape of shapes) list.Append(shape.wrapped);
  return list;
}

/** Whether the library finds every face of a body whole: its edges closed, and each where it belongs. */
export function isSound(shape) {
  const check = new (cad.getOC().BRepCheck_Analyzer)(shape.wrapped, true, false);
  const sound = check.IsValid();
  check.delete();
  return sound;
}

/**
 * What a part measures by its surface: its volume, and that volume times where its middle is along X, Y and Z. It is
 * for a part whose edges have been rounded or bevelled. Where two such edges meet at a corner the library's own sum
 * can be off by more than the rounding took away, and by another amount for each way the part lies. And for one that
 * was turned from an arc: with grips cut along its barrel, a handle came out larger by a seventieth. So the surface is
 * taken in flat pieces, and each piece is given its bulge: how far the surface stands out over the middle of a side
 * follows from how much it turns between that side's ends. One coarse pass is then good to a millionth.
 */
export function fromSurface(shape) {
  const pieces = surfaceOf(shape, { tolerance: 0.02, angularTolerance: 0.1 });
  const { vertices: at, normals: facing, triangles } = pieces;
  const vector = (of, i) => [of[i], of[i + 1], of[i + 2]];
  const sum = [0, 0, 0, 0];
  for (let i = 0; i < triangles.length; i += 3) {
    const corners = [0, 1, 2].map((k) => triangles[i + k] * 3);
    const [a, b, c] = corners.map((k) => vector(at, k));
    const [u, v, w] = corners.map((k) => vector(facing, k));
    const area = Math.hypot(...cross(minus(b, a), minus(c, a))) / 2;
    const turned =
      dot(minus(b, a), minus(v, u)) + dot(minus(c, b), minus(w, v)) + dot(minus(a, c), minus(u, w));
    // What lies between the piece and the part's origin, and the bulge on it, each with its middle.
    const [inside, bulge] = [dot(a, cross(b, c)) / 6, (area * turned) / 24];
    sum[0] += inside + bulge;
    for (const k of [0, 1, 2]) sum[k + 1] += (a[k] + b[k] + c[k]) * (inside / 4 + bulge / 3);
  }
  return sum;
}

const FILE = 'part.step';
/** How far the volume of a part may be off when it comes back from its STEP file, as a share of it. */
const SAME_PART = 1e-3;

/**
 * Whether a part is as large as another one. The library's own sum is quick, and right for most parts. Where it
 * isn't, it is off by another amount for each of the two: then their surfaces tell.
 */
function isAsLarge(part, other) {
  const isSo = ([a, b]) => Math.abs(a - b) < SAME_PART * b;
  if (isSo([part, other].map(cad.measureVolume))) return true;
  const isSame = isSo([part, other].map((shape) => fromSurface(shape)[0]));
  // Nobody is to cut or show a part by the surface it was measured by.
  for (const shape of [part, other]) cad.getOC().BRepTools.Clean(shape.wrapped, true);
  return isSame;
}

/**
 * A part's STEP file, written as the library's own `blobSTEP` does it, and what is read from there again. `withCurves`:
 * see `stepFileOf`.
 */
function writtenAndRead(part, withCurves) {
  const oc = cad.getOC();
  const [writer, reader, progress] = [
    new oc.STEPControl_Writer(),
    new oc.STEPControl_Reader(),
    new oc.Message_ProgressRange(),
  ];
  // Before it has made its first writer the library doesn't know what can be set, and says so to nobody. 5 is AP242.
  oc.Interface_Static.SetIVal('write.step.schema', 5);
  oc.Interface_Static.SetIVal('write.surfacecurve.mode', withCurves);
  writer.Transfer(part.wrapped, oc.STEPControl_StepModelType.STEPControl_AsIs, true, progress);
  writer.Write(FILE);
  const file = oc.FS.readFile(`/${FILE}`);
  reader.ReadFile(FILE);
  reader.TransferRoots();
  oc.FS.unlink(`/${FILE}`);
  const back = cad.cast(reader.OneShape());
  for (const made of [writer, reader, progress]) made.delete();
  return { file, back };
}

/**
 * A part's STEP file, and the part as it is read from there again (`back`): one solid, sound, and as large. The library
 * can write a file that nobody can read as the same part, and say nothing: then `back` is null. With an edge it writes
 * its curve on each of the two surfaces, too. Where a bore just reaches the middle of a hole, that is what is read
 * wrongly: without those curves the file is right.
 */
export function stepFileOf(part) {
  let made;
  for (const withCurves of [1, 0]) {
    made = writtenAndRead(part, withCurves);
    const isOne = [...cad.iterTopo(made.back.wrapped, 'solid')].length === 1;
    if (isOne && isSound(made.back) && isAsLarge(made.back, part)) return made;
  }
  return { ...made, back: null };
}
