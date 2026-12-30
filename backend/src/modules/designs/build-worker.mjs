// Builds one part from its steps, in a process of its own (see builder.ts). It is started with the
// names of the steps' file, of the 3D view and of the STEP file it writes, and, when a picture is
// asked for, with that file's name and the side to draw it from. It answers once with what it
// measured or what went wrong, and ends. Plain JavaScript, so it needs no loader to start.
//
// The steps are worked out and checked before they come here (`solveDesign` in shared/): this only
// builds. What each kind of step means is written in shared/src/design/steps.ts, and the add-in
// builds the same steps in SolidWorks: a change here is a change there. With them come the cuts told
// with numbers nobody named (`reaches`), each a second time with those numbers a tenth smaller.
import { readFile, writeFile } from 'node:fs/promises';
import { Document, NodeIO } from '@gltf-transform/core';
import initOpenCascade from 'replicad-opencascadejs';
import * as cad from 'replicad';
import { drawPart } from './draw.mjs';
import { shownWhole, surfaceOf } from './surface.mjs';

const [stepsPath, glbPath, stepPath, picturePath, look] = process.argv.slice(2);

const GREY = [0.72, 0.74, 0.78];
const NEAR = 1e-4;
const DIRECTION = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] };
const AXIS_INDEX = { X: 0, Y: 1, Z: 2 };
/** Each plane's own directions, and which way its normal runs along the third (`XZ` faces -Y). */
const PLANES = {
  XY: { first: 'X', out: 'Z', normal: [0, 0, 1], sign: 1 },
  XZ: { first: 'X', out: 'Y', normal: [0, -1, 0], sign: -1 },
  YZ: { first: 'Y', out: 'X', normal: [1, 0, 0], sign: 1 },
};

/** What is wrong with a step, in words the assistant acts on and a designer reads. */
class Problem extends Error {
  constructor(code, detail) {
    super(detail);
    this.code = code;
  }
}

const planeAt = (name, level) => {
  const p = PLANES[name];
  const origin = DIRECTION[p.out].map((v) => v * level);
  return new cad.Plane(origin, DIRECTION[p.first], p.normal);
};

/** A place on a plane, as a place in the part. */
const placeOn = (name, [a, b], level) => {
  const p = PLANES[name];
  const place = [0, 0, 0];
  place[AXIS_INDEX[p.first]] = a;
  place[AXIS_INDEX[p.out]] = level;
  place[3 - AXIS_INDEX[p.first] - AXIS_INDEX[p.out]] = b;
  return place;
};

function drawingOf(plane, outline) {
  if (outline.pieces) {
    // A smooth outline comes as its lines and arcs, one after the other (shared/src/design/outline.ts).
    const [first] = outline.pieces;
    let pen = cad.draw((first.line ?? first.arc)[0]);
    for (const p of outline.pieces) {
      pen = p.line ? pen.lineTo(p.line[1]) : pen.threePointsArcTo(p.arc[2], p.arc[1]);
    }
    return pen.close();
  }
  if (outline.shape === 'points') {
    const [first, ...rest] = outline.points;
    let pen = cad.draw(first);
    for (const p of rest) pen = pen.lineTo(p);
    return pen.close();
  }
  const [a, b] = outline.at;
  if (outline.shape === 'circle') return cad.drawCircle(outline.diameter / 2).translate(a, b);
  if (outline.shape === 'rectangle') {
    return cad.drawRoundedRectangle(outline.length, outline.width, outline.corner).translate(a, b);
  }
  // A slot: two straight sides, and a half circle at each end.
  const r = outline.width / 2;
  const half = outline.length / 2 - r;
  const flat = cad
    .draw([-half, -r])
    .lineTo([half, -r])
    .threePointsArcTo([half, r], [half + r, 0])
    .lineTo([-half, r])
    .threePointsArcTo([-half, -r], [-half - r, 0])
    .close();
  return (outline.along === PLANES[plane].first ? flat : flat.rotate(90)).translate(a, b);
}

/** A solid drawn on a plane and pulled from one level to another. */
function pulled(plane, drawing, from, to) {
  return drawing.sketchOnPlane(planeAt(plane, from)).extrude((to - from) * PLANES[plane].sign);
}

/** Whether a turned outline is drawn with its arcs in two halves: see `made`. */
let inHalves = false;

/**
 * An arc in two halves, parted where it turns back: furthest from the axis it is turned round, or
 * nearest to it. One that doesn't turn back stays whole.
 */
function halves(piece, across) {
  if (!piece.arc) return [piece];
  const [from, through, to] = piece.arc;
  const { middle, radius } = circleThrough(from, through, to);
  const angle = (p) => Math.atan2(p[1] - middle[1], p[0] - middle[0]);
  const round = (a) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const way = round(angle(through) - angle(from)) < round(angle(to) - angle(from)) ? 1 : -1;
  const span = round(way * (angle(to) - angle(from)));
  const on = (a) => [middle[0] + radius * Math.cos(a), middle[1] + radius * Math.sin(a)];
  const turns = [0, Math.PI]
    .map((a) => round(way * ((across === 0 ? a : a + Math.PI / 2) - angle(from))))
    .filter((a) => a > 1e-6 && a < span - 1e-6)
    .sort((a, b) => a - b);
  const stops = [0, ...turns, span];
  const at = (a) => (a === 0 ? from : a === span ? to : on(angle(from) + way * a));
  return stops
    .slice(1)
    .map((stop, i) => ({ arc: [at(stops[i]), on(angle(from) + (way * (stops[i] + stop)) / 2), at(stop)] })); // prettier-ignore
}

function circleThrough([ax, ay], [bx, by], [cx, cy]) {
  const [a, b, c] = [ax * ax + ay * ay, bx * bx + by * by, cx * cx + cy * cy];
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  const middle = [
    (a * (by - cy) + b * (cy - ay) + c * (ay - by)) / d,
    (a * (cx - bx) + b * (ax - cx) + c * (bx - ax)) / d,
  ];
  return { middle, radius: Math.hypot(ax - middle[0], ay - middle[1]) };
}

/** Which of the outline's two numbers says how far from the axis a place is. */
const acrossOf = (step) => (step.axis === PLANES[step.plane].first ? 1 : 0);

function spun(step) {
  const outline = !step.pieces
    ? { shape: 'points', points: step.points }
    : inHalves
      ? { pieces: step.pieces.flatMap((p) => halves(p, acrossOf(step))) }
      : step;
  return drawingOf(step.plane, outline)
    .sketchOnPlane(planeAt(step.plane, 0))
    .revolve(DIRECTION[step.axis]);
}

/**
 * The body a hole takes away. Half of it is drawn beside the hole's own axis, from where it opens
 * inwards, and spun round that axis: the countersink or the counterbore is part of the one outline.
 */
function holeBody(step, at) {
  const p = PLANES[step.plane];
  const deep = Math.abs(step.to - step.from);
  const r = step.diameter / 2;
  const top = [];
  if (step.countersink) {
    const wide = step.countersink.diameter / 2;
    top.push([wide, 0], [r, (wide - r) / Math.tan((step.countersink.angle * Math.PI) / 360)]);
  } else if (step.counterbore) {
    const wide = step.counterbore.diameter / 2;
    top.push([wide, 0], [wide, step.counterbore.depth], [r, step.counterbore.depth]);
  } else top.push([r, 0]);

  const side = DIRECTION[p.first];
  const inward = DIRECTION[p.out].map((v) => v * Math.sign(step.to - step.from));
  const origin = placeOn(step.plane, at, step.from);
  const normal = [
    side[1] * inward[2] - side[2] * inward[1],
    side[2] * inward[0] - side[0] * inward[2],
    side[0] * inward[1] - side[1] * inward[0],
  ];
  return drawingOf(step.plane, { shape: 'points', points: [[0, 0], ...top, [r, deep], [0, deep]] })
    .sketchOnPlane(new cad.Plane(origin, side, normal))
    .revolve(inward, { origin });
}

const component = (vector, axis) => vector.toTuple()[AXIS_INDEX[axis]];

/** The edges a step names, on the part as it is now. */
function edgesOf(part, picks) {
  const found = [];
  for (const pick of picks) {
    if (pick.pick === 'face') {
      const axis = pick.face[1];
      const sign = pick.face[0] === '+' ? 1 : -1;
      const flat = part.faces.filter(
        (f) => f.geomType === 'PLANE' && component(f.normalAt(), axis) * sign > 1 - NEAR,
      );
      if (flat.length === 0) {
        throw new Problem(
          'no_edges',
          `No flat face looks ${pick.face} at this point: an earlier step sloped it or cut it away. Do this before that step.`,
        );
      }
      const level = (f) => component(f.center, axis) * sign;
      const furthest = Math.max(...flat.map(level));
      for (const f of flat.filter((x) => level(x) > furthest - NEAR)) {
        found.push(...(pick.which === 'outside' ? f.outerWire().edges : f.edges));
      }
    } else if (pick.pick === 'along') {
      for (const e of part.edges) {
        if (e.geomType !== 'LINE') continue;
        const [a, b] = [e.startPoint.toTuple(), e.endPoint.toTuple()];
        const run = b.map((v, i) => Math.abs(v - a[i]));
        const own = run[AXIS_INDEX[pick.axis]];
        if (own > NEAR && Math.max(...run.filter((_, i) => i !== AXIS_INDEX[pick.axis])) < NEAR) {
          found.push(e);
        }
      }
    } else if (pick.pick === 'circles') {
      for (const e of part.edges) {
        if (e.geomType === 'CIRCLE' && Math.abs(circleDiameter(e) - pick.diameter) < 1e-3) {
          found.push(e);
        }
      }
    }
  }
  return found;
}

/** The diameter of a round edge, from three points on it. */
function circleDiameter(edge) {
  const [p, q, r] = [0, 0.25, 0.5].map((t) => edge.pointAt(t).toTuple());
  const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const [a, b, c] = [far(p, q), far(q, r), far(r, p)];
  const s = (a + b + c) / 2;
  const area = Math.sqrt(Math.max(s * (s - a) * (s - b) * (s - c), 0));
  return area < 1e-12 ? Infinity : (a * b * c) / (2 * area);
}

/** The bodies a step adds or takes away, one for each hole. */
function bodiesOf(step) {
  switch (step.do) {
    case 'pull':
    case 'cut':
      return [pulled(step.plane, drawingOf(step.plane, step.outline), step.from, step.to)];
    case 'spin':
    case 'groove':
      return [spun(step)];
    default:
      return step.at.map((at) => holeBody(step, at));
  }
}

const AXES = Object.keys(DIRECTION);
const mm = (n) => String(Math.round(n * 10) / 10);

/**
 * How far a body is from the part, in words: which way the two pass each other. A body can lie well
 * within the ends of a part that bends and still miss it, so the part is asked where it is beside
 * the body, and not from end to end.
 */
function apartInWords(part, tool) {
  const [low, high] = tool.boundingBox.bounds;
  const [least, most] = part.boundingBox.bounds;
  for (const [k, axis] of AXES.entries()) {
    const corner = (of, ends) => of.map((v, i) => (i === k ? ends[i] : v));
    let beside = null;
    try {
      const slab = cad.makeBox(
        corner(low, least).map((v) => v - NEAR),
        corner(high, most).map((v) => v + NEAR),
      );
      const met = part.clone().intersect(slab);
      if (met.faces.length > 0) beside = met.boundingBox.bounds;
    } catch {
      continue;
    }
    if (!beside) continue;
    const [from, to] = [beside[0][k], beside[1][k]];
    if (low[k] < to - 0.01 && high[k] > from + 0.01) continue;
    return ` It goes from ${axis} ${mm(low[k])} to ${mm(high[k])}, and the part there from ${mm(from)} to ${mm(to)}.`;
  }
  return ` It goes from ${AXES.map((axis, k) => `${axis} ${mm(low[k])} to ${mm(high[k])}`).join(', ')}, and the part from ${AXES.map((axis, k) => `${axis} ${mm(least[k])} to ${mm(most[k])}`).join(', ')}.`;
}

const volumeOf = (shape) => cad.measureVolume(shape);

/** What the library's own sum says: the volume, and that volume times where its middle is along X, Y and Z. */
const summedUp = (shape) => {
  const m = cad.measureShapeVolumeProperties(shape);
  return [m.volume, ...m.centerOfMass.map((v) => v * m.volume)];
};

/**
 * The same, from the part's surface: for a part whose edges have been rounded or bevelled. Where two
 * such edges meet at a corner the library's sum can be off by more than the rounding took away, and
 * by another amount for each way the part lies. So the surface is taken in flat pieces, and each
 * piece is given its bulge: how far the surface stands out over the middle of a side follows from
 * how much it turns between that side's ends. One coarse pass is then good to a millionth.
 */
function fromSurface(shape) {
  const pieces = surfaceOf(shape, { tolerance: 0.08, angularTolerance: 0.1 });
  const { vertices: at, normals: facing, triangles } = pieces;
  const vector = (of, i) => [of[i], of[i + 1], of[i + 2]];
  const minus = (p, q) => p.map((v, k) => v - q[k]);
  const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const cross = ([a, b, c], [d, e, f]) => [b * f - c * e, c * d - a * f, a * e - b * d];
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

/**
 * The part with all of these bodies added or taken away in one go, and which of them left a mark on
 * it. Teeth are many cuts into a face with many edges: one after the other, each has to look at all
 * the edges the ones before it made, and half a cage's build went into that.
 */
function combined(part, tools, adds) {
  const oc = cad.getOC();
  const listOf = (shapes) => {
    const list = new oc.NCollection_List_TopoDS_Shape();
    for (const shape of shapes) list.Append(shape.wrapped);
    return list;
  };
  const work = adds ? new oc.BRepAlgoAPI_Fuse() : new oc.BRepAlgoAPI_Cut();
  work.SetArguments(listOf([part]));
  work.SetTools(listOf(tools));
  work.Build();
  const marked = tools.map((tool) => tool.faces.some((face) => !work.IsDeleted(face.wrapped)));
  const inPieces = cad.cast(work.Shape());
  // Faces that run on into each other become one again, as a person would pick them. On a face that
  // curves both ways the library can lose the holes in it on the way (R19): then it stays in pieces.
  work.SimplifyResult(true, true, 0.001);
  const joined = cad.cast(work.Shape());
  return { shape: isSound(joined) ? joined : inPieces, marked };
}

/** Whether the library finds every face of a body whole: its edges closed, and each where it belongs. */
function isSound(shape) {
  const check = new (cad.getOC().BRepCheck_Analyzer)(shape.wrapped, true, false);
  const sound = check.IsValid();
  check.delete();
  return sound;
}

/** What the assistant is told of a part COAL can't trust its own build of. It is never shown (R19). */
const NOT_SOUND =
  'COAL’s own build of it came out broken: its surface has gaps, or a cut added material. Nobody would see that, so it is not shown. Make the same shape in other steps or in another order, such as the openings before the face is curved. If that fails too, leave that part of it out and name it in “leftOut”.';

/** Whether a cut leaves as much of the part when the numbers nobody named are a tenth smaller: then they shape nothing. */
function reachesPast(part, smaller, volume) {
  try {
    const other = combined(part, bodiesOf(smaller), false).shape;
    return Math.abs(volumeOf(other) - volume) < 1e-4;
  } catch {
    return false;
  }
}

function build({ steps, reaches = [] }) {
  let part = null;
  /** The material so far. A step is told from two measures of the same kind, so what either misses cancels. */
  let total = [0, 0, 0, 0];
  let measure = summedUp;
  /** The library's own sum for the part as it is: enough to see whether a body changed anything. */
  let sum = 0;
  /** What each step added or took away, for the ones that repeat or mirror it. */
  const bodies = new Map();
  const report = [];
  /** Where the edges are that a step rounded or bevelled. */
  const rounded = [];

  /** Adds or takes away a step's bodies, and notices one that misses the part. */
  const apply = (step, adds, tools, what) => {
    bodies.set(step.name, { adds, tools });
    if (!part) {
      part = tools[0].clone();
      sum = volumeOf(part);
      return;
    }
    const { shape, marked } = combined(part, tools, adds);
    const after = shape.faces.length > 0 ? volumeOf(shape) : 0;
    // A body in one plane with a face of the part leaves its mark there and may still change nothing.
    const idle = Math.abs(after - sum) < 1e-4 ? 0 : marked.indexOf(false);
    if (idle >= 0) {
      const which = tools.length > 1 ? `${what} ${idle + 1} of ${tools.length}` : 'It';
      throw new Problem(
        adds ? 'adds_nothing' : 'removes_nothing',
        adds
          ? `${which} lies wholly inside the part, so it adds nothing.`
          : `${which} misses the part, so it takes nothing away.${apartInWords(part, tools[idle])}`,
      );
    }
    if (after < 1e-4) throw new Problem('nothing_left', 'It takes the whole part away.');
    if (adds ? after < sum : after > sum) throw new Problem('not_sound', NOT_SOUND);
    part = shape;
    sum = after;
  };

  for (const step of steps) {
    try {
      switch (step.do) {
        case 'pull':
        case 'spin':
          apply(step, true, bodiesOf(step), 'Piece');
          break;
        case 'cut':
        case 'groove':
        case 'hole': {
          const whole = part;
          apply(step, false, bodiesOf(step), step.do === 'hole' ? 'Hole' : 'Piece');
          const reach = reaches.find((r) => r.step === step.name);
          if (reach && !reachesPast(whole, reach.smaller, sum)) {
            // The others only reach past the part, and need no name.
            const shaping = reach.each.filter((r) => !reachesPast(whole, r.smaller, sum));
            const what = (shaping.length > 0 ? shaping : reach.each).map((r) => r.what).join('; ');
            throw new Problem(
              'unnamed_number',
              `No name for ${what}, and the part changes with it. Add it to the sizes with where it comes from.`,
            );
          }
          break;
        }
        case 'repeat_row':
        case 'repeat_circle': {
          const first = bodies.get(step.of);
          const turn =
            step.do === 'repeat_circle'
              ? step.angle === 360
                ? 360 / step.count
                : step.angle / (step.count - 1)
              : 0;
          const copies = [];
          for (let i = 1; i < step.count; i += 1) {
            for (const tool of first.tools) {
              copies.push(
                step.do === 'repeat_row'
                  ? tool.clone().translate(DIRECTION[step.axis].map((v) => v * step.spacing * i))
                  : tool.clone().rotate(turn * i, [0, 0, 0], DIRECTION[step.axis]),
              );
            }
          }
          apply(step, first.adds, copies, 'Copy');
          // A later mirror of the row is a mirror of all of it, the first one included.
          bodies.set(step.name, { adds: first.adds, tools: [...first.tools, ...copies] });
          break;
        }
        case 'repeat_curve': {
          const first = bodies.get(step.of);
          const copies = [];
          // Evenly to both sides of the first, which stands in the middle of the bend.
          for (let i = 1; i <= (step.count - 1) / 2; i += 1) {
            for (const way of [1, -1]) {
              for (const tool of first.tools) {
                copies.push(
                  tool
                    .clone()
                    .rotate(
                      way * step.turn * i,
                      placeOn(step.plane, step.centre, 0),
                      DIRECTION[PLANES[step.plane].out],
                    ),
                );
              }
            }
          }
          apply(step, first.adds, copies, 'Copy');
          bodies.set(step.name, { adds: first.adds, tools: [...first.tools, ...copies] });
          break;
        }
        case 'thread':
          // A thread is a mark on the shaft, not material: only that there is such an end is checked.
          if (edgesOf(part, [{ pick: 'circles', diameter: step.diameter }]).length === 0) {
            throw new Problem(
              'no_edges',
              `There is no round end ${step.diameter} mm wide for the thread to start from. Draw the shaft as wide as its thread.`,
            );
          }
          break;
        case 'mirror': {
          const all = [];
          for (const name of step.of) {
            const own = bodies.get(name);
            const copies = own.tools.map((t) => t.clone().mirror(planeAt(step.plane, 0)));
            apply(step, own.adds, copies, 'Copy');
            all.push(...copies);
          }
          bodies.set(step.name, { adds: bodies.get(step.of[0]).adds, tools: all });
          break;
        }
        case 'round':
        case 'bevel': {
          const edges = edgesOf(part, step.edges);
          if (edges.length === 0) {
            throw new Problem('no_edges', 'The part has no such edges at this point.');
          }
          if (measure !== fromSurface) {
            measure = fromSurface;
            total = measure(part);
          }
          const size = step.do === 'round' ? step.radius : step.size;
          const pick = (finder) => finder.inList(edges);
          const next = step.do === 'round' ? part.fillet(size, pick) : part.chamfer(size, pick);
          const [after] = measure(next);
          if (!(after > 0) || Math.abs(after - total[0]) < 1e-6) {
            throw new Problem('no_change', 'It changed nothing.');
          }
          part = next;
          sum = volumeOf(part);
          rounded.push({ step: step.name, at: edges.map((e) => e.boundingBox.center) });
          break;
        }
      }
    } catch (error) {
      const own = error instanceof Problem;
      return {
        ok: false,
        problem: {
          step: step.name,
          code: own ? error.code : 'cannot_build',
          detail: own
            ? error.message
            : step.do === 'round' || step.do === 'bevel'
              ? 'The edges can’t take that size. Try a smaller one, or fewer edges.'
              : 'The shape can’t be made as described.',
        },
      };
    }
    const now = measure(part);
    report.push(now.map((v, i) => v - total[i]));
    total = now;
  }
  const pieces = [...cad.iterTopo(part.wrapped, 'solid')].length;
  if (pieces !== 1) {
    return {
      ok: false,
      problem: {
        step: null,
        code: 'separate_pieces',
        detail: `The steps leave ${pieces} pieces that don’t touch. A part is one piece.`,
      },
    };
  }
  return { ok: true, part, report, rounded, volume: total[0] };
}

async function writeView(mesh) {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene();
  const accessor = (type, array) =>
    doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const material = (rgb) =>
    doc
      .createMaterial()
      .setBaseColorFactor([...rgb, 1])
      .setMetallicFactor(0.2)
      .setRoughnessFactor(0.6);
  const solid = doc
    .createPrimitive()
    .setAttribute('POSITION', accessor('VEC3', Float32Array.from(mesh.vertices)))
    .setAttribute('NORMAL', accessor('VEC3', Float32Array.from(mesh.normals)))
    .setIndices(accessor('SCALAR', Uint32Array.from(mesh.triangles)))
    .setMaterial(material(GREY));
  scene.addChild(doc.createNode('part').setMesh(doc.createMesh().addPrimitive(solid)));
  await writeFile(glbPath, await new NodeIO().writeBinary(doc));
}

/** The picture is a help, not the part: when it can't be drawn, the part stands without it. */
async function writePicture(mesh) {
  if (!picturePath) return false;
  try {
    await writeFile(picturePath, drawPart(mesh, JSON.parse(look)));
    return true;
  } catch {
    return false;
  }
}

const round = (n, digits) => Math.round(n * 10 ** digits) / 10 ** digits;

/** The part with the surface it is shown by, or what is wrong. */
function shaped(input) {
  const built = build(input);
  if (!built.ok) return built;
  const mesh = surfaceOf(built.part, { tolerance: 0.02, angularTolerance: 0.2 });
  return shownWhole(mesh, built.volume)
    ? { ...built, mesh }
    : { ok: false, problem: { step: null, code: 'not_sound', detail: NOT_SOUND } };
}

/** Whether some arc of a turned outline turns back on its way, so that its face curves two ways. */
const curvesTwoWays = ({ steps }) =>
  steps.some((s) => s.pieces?.some((p) => (s.do === 'spin' || s.do === 'groove') && halves(p, acrossOf(s)).length > 1)); // prettier-ignore

/**
 * A face that is turned from an arc, a ring's, is where the library goes wrong: it can lose a hole
 * cut into it, cover it again, or say that a cut right through it misses the part. Turned from that
 * arc in two halves it is two faces, and is cut well. So such a part that can't be made, or comes
 * out broken, is built once more like that (R19). ⚠ Not every part from the start: the edge between
 * the halves would be one more round edge for a step to pick.
 */
function made(input) {
  inHalves = false;
  const whole = shaped(input);
  if (whole.ok || !curvesTwoWays(input)) return whole;
  inHalves = true;
  const again = shaped(input);
  return again.ok ? again : whole;
}

async function run() {
  cad.setOC(await initOpenCascade());
  const built = made(JSON.parse(await readFile(stepsPath, 'utf8')));
  if (!built.ok) return built;
  const { mesh } = built;
  await writeView(mesh);
  const drawn = await writePicture(mesh);
  await writeFile(stepPath, Buffer.from(await built.part.blobSTEP().arrayBuffer()));
  const [min, max] = built.part.boundingBox.bounds;
  return {
    ok: true,
    drawn,
    rounded: built.rounded.map(({ step, at }) => ({
      step,
      at: at.map((place) => place.map((v) => round(v, 3))),
    })),
    facts: {
      sizeMm: {
        x: round(max[0] - min[0], 3),
        y: round(max[1] - min[1], 3),
        z: round(max[2] - min[2], 3),
      },
      volumeMm3: round(built.volume, 2),
      volumes: built.report.map(([volume]) => round(volume, 3)),
      centres: built.report.map(([volume, ...at]) =>
        Math.abs(volume) < 0.001 ? null : at.map((v) => round(v / volume, 3)),
      ),
      triangles: mesh.triangles.length / 3,
    },
  };
}

run()
  .catch((error) => ({ ok: false, error: String(error?.stack ?? error).slice(0, 500) }))
  .then((answer) => {
    process.send?.(answer, () => process.exit(0));
  });
