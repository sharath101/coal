// Builds one part from its steps, in a process of its own (see builder.ts). It is started with the
// name of the folder that holds the steps' file, and writes the part's STEP file and 3D view beside
// it; and, when a picture is asked for, with the side to draw that from. It answers with what it
// measured or what went wrong. Plain JavaScript, so it needs no loader to start.
//
// The steps are worked out and checked before they come here (`solveDesign` in shared/): this only
// builds. What each kind of step means is written in shared/src/design/steps.ts, and the add-in
// builds the same steps in SolidWorks: a change here is a change there. With them come the cuts told
// with numbers nobody named (`reaches`), each a second time with those numbers a tenth smaller.
//
// And the part's `threads`, which are only marks in its steps. Then it answers more than once, and goes on each
// time it is asked to (`next` says with what): first with the part and its threads marked, which stands
// whatever comes next; then with where they are on it (`find`); and then with the part with its threads cut
// (`cut`, threads.mjs), before that perhaps with only some of them (`more`). `faults`: what went wrong with
// those that failed, for the server's log.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import initOpenCascade from 'replicad-opencascadejs';
import * as cad from 'replicad';
import { drawPart } from './draw.mjs';
import { fromSurface, isSound, listOf, stepFileOf } from './library.mjs';
import { circleThrough, cross, dot } from './read-shape.mjs';
import { boundsOf, SHOWN, shownWhole, surfaceOf } from './surface.mjs';
import { ThreadProblem } from './thread-places.mjs';
import { cuttingThreads, findThreads, onlyMarked } from './threads.mjs';

const [folder, look] = process.argv.slice(2);
const pathOf = (name) => join(folder, name);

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

/** So far on from a place along a step that is tilted. Which way that goes, and everything else of it, was worked out before (shared/src/design/tilt.ts). */
const along = ({ way }, place, far) => place.map((v, i) => v + way[i] * far);

/** The same for one that is tilted: drawn about the place that it is turned about, and pulled both ways from there. */
function pulledAtAnAngle({ plane, outline, tilt }) {
  const { about, level, first, second, way, on, back } = tilt;
  const normal = cross(first, second);
  const begins = along(tilt, placeOn(plane, about, level), -back);
  return drawingOf(plane, outline)
    .sketchOnPlane(new cad.Plane(begins, first, normal))
    .extrude((back + on) * Math.sign(dot(normal, way)));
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
  const { middle, radius } = circleOf(piece.arc);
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

/** The circle that an arc of an outline is a piece of. */
const circleOf = (arc) => circleThrough(...arc.map((p) => [...p, 0]));

/** Which of the outline's two numbers says how far from the axis a place is. */
const acrossOf = (step) => (step.axis === PLANES[step.plane].first ? 1 : 0);

/**
 * Whether an arc ends on the axis it is turned round, and has its middle beside that: a pointed nose, or a dimple.
 * That of a ball has its middle on the axis.
 */
const isPointed = ({ arc }, across) =>
  !!arc &&
  [arc[0], arc[2]].some((p) => Math.abs(p[across]) < NEAR) &&
  Math.abs(circleOf(arc).middle[across]) > NEAR;

/**
 * A flat face with this outline, its pointed arcs as splines. As a piece of a circle such an arc is written into the
 * STEP file with the whole of that circle, turned round. Nobody who reads it can tell where on it the tip is: a nose
 * was missing.
 */
function faceWithSplines(plane, pieces, across) {
  const oc = cad.getOC();
  const place = (p) => placeOn(plane, p, 0);
  const edges = pieces.map((p) => {
    if (p.line) return cad.makeLine(...p.line.map(place));
    if (!isPointed(p, across)) return cad.makeThreePointArc(...p.arc.map(place));
    const arc = new oc.GC_MakeArcOfCircle(...p.arc.map((q) => new oc.gp_Pnt(...place(q)))).Value();
    const spline = oc.GeomConvert.CurveToBSplineCurve(arc, oc.Convert_ParameterisationType.Convert_QuasiAngular); // prettier-ignore
    return cad.cast(new oc.BRepBuilderAPI_MakeEdge(spline).Edge());
  });
  return cad.makeFace(cad.assembleWire(edges));
}

function spun(step) {
  const across = acrossOf(step);
  const pieces = inHalves ? step.pieces?.flatMap((p) => halves(p, across)) : step.pieces;
  if (pieces?.some((p) => isPointed(p, across))) {
    return cad.revolution(faceWithSplines(step.plane, pieces, across), [0, 0, 0], DIRECTION[step.axis]); // prettier-ignore
  }
  return drawingOf(step.plane, pieces ? { pieces } : { shape: 'points', points: step.points })
    .sketchOnPlane(planeAt(step.plane, 0))
    .revolve(DIRECTION[step.axis]);
}

/**
 * The body a hole takes away. Half of it is drawn beside the hole's own axis, from where it opens
 * inwards, and spun round that axis: the countersink or the counterbore is part of the one outline.
 * One that is tilted begins a little before that, as wide as its mouth, or a wedge would stand there.
 */
function holeBody(step, at) {
  const p = PLANES[step.plane];
  const { tilt } = step;
  const deep = tilt ? tilt.on : Math.abs(step.to - step.from);
  const begins = tilt ? -tilt.back : 0;
  const r = step.diameter / 2;
  const top = [];
  if (step.countersink) {
    const wide = step.countersink.diameter / 2;
    if (begins < 0) top.push([wide, begins]);
    top.push([wide, 0], [r, (wide - r) / Math.tan((step.countersink.angle * Math.PI) / 360)]);
  } else if (step.counterbore) {
    const wide = step.counterbore.diameter / 2;
    top.push([wide, begins], [wide, step.counterbore.depth], [r, step.counterbore.depth]);
  } else top.push([r, begins]);

  const side = tilt?.first ?? DIRECTION[p.first];
  const inward = tilt?.way ?? DIRECTION[p.out].map((v) => v * Math.sign(step.to - step.from));
  const origin = placeOn(step.plane, at, tilt?.level ?? step.from);
  const outline = [[0, begins], ...top, [r, deep], [0, deep]];
  return drawingOf(step.plane, { shape: 'points', points: outline })
    .sketchOnPlane(new cad.Plane(origin, side, cross(side, inward)))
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
      if (step.tilt) return [pulledAtAnAngle(step)];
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
 * The part with all of these bodies added or taken away in one go, and which of them left a mark on
 * it. Teeth are many cuts into a face with many edges: one after the other, each has to look at all
 * the edges the ones before it made, and half a cage's build went into that.
 */
function combined(part, tools, adds) {
  const oc = cad.getOC();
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

/** The way a face of the part looks at a place on it, by the nearest of the part's own six; none where nothing of the part ends there. */
function looksAt(part, place) {
  const spot = cad.makeVertex(place);
  const face = part.faces.find((f) => cad.measureDistanceBetween(f, spot) < NEAR);
  if (!face) return null;
  const normal = face.normalAt(place).toTuple();
  const k = [0, 1, 2].reduce((a, b) => (Math.abs(normal[b]) > Math.abs(normal[a]) ? b : a));
  return `${normal[k] > 0 ? '+' : '-'}${AXES[k]}`;
}

/**
 * Where the middle of a hole at an angle goes into the part and comes out of it again, as far as the hole goes: one
 * after the other, for it can go through more than one wall. Nobody sees on a picture whether two angles together lead
 * where they were meant to.
 */
function throughPart(part, { plane, tilt }, at) {
  const oc = cad.getOC();
  const start = placeOn(plane, at, tilt.level);
  const line = cad.makeLine(along(tilt, start, -tilt.back), along(tilt, start, tilt.on));
  const work = new oc.BRepAlgoAPI_Common();
  work.SetArguments(listOf([line]));
  work.SetTools(listOf([part]));
  work.Build();
  const far = (place) => dot(tilt.way, place) - dot(tilt.way, start);
  const spot = (place) => ({ at: place.map((v) => round(v, 2)), looks: looksAt(part, place) });
  return [...cad.iterTopo(work.Shape(), 'edge')]
    .map((edge) => cad.cast(edge))
    .map((edge) =>
      [edge.startPoint.toTuple(), edge.endPoint.toTuple()].sort((a, b) => far(a) - far(b)),
    ) // prettier-ignore
    .sort(([a], [b]) => far(a) - far(b))
    .map(([from, to]) => ({ from: spot(from), to: spot(to) }));
}

/** What the assistant is told of a part COAL can't trust its own build of. It is never shown (R19). */
const NOT_SOUND =
  'COAL’s own build of it came out broken: its surface has gaps, a cut added material, or its STEP file holds another part. Nobody would see that, so it is not shown. Make the same shape in other steps or in another order, such as the openings before the face is curved. If that fails too, leave that part of it out and name it in “leftOut”.';

/** Whether a cut leaves as much of the part when the numbers nobody named are a tenth smaller: then they shape nothing. */
function reachesPast(part, smaller, volume) {
  try {
    const other = combined(part, bodiesOf(smaller), false).shape;
    return Math.abs(volumeOf(other) - volume) < 1e-4;
  } catch {
    return false;
  }
}

/** Whether a step turns an arc round an axis. */
const hasTurnedArc = (step) =>
  (step.do === 'spin' || step.do === 'groove') && !!step.pieces?.some((p) => p.arc);

function build({ steps, reaches = [] }) {
  let part = null;
  /** The material so far. A step is told from two measures of the same kind, so what either misses cancels. */
  let total = [0, 0, 0, 0];
  let measure = summedUp;
  /** From here on it is measured by its surface, where the library's own sum may go wrong (`fromSurface`). */
  const lookAtSurface = () => {
    if (measure === fromSurface) return;
    measure = fromSurface;
    total = measure(part);
  };
  let isTurnedFromArc = false;
  /** The library's own sum for the part as it is: enough to see whether a body changed anything. */
  let sum = 0;
  /** What each step added or took away, for the ones that repeat or mirror it. */
  const bodies = new Map();
  const report = [];
  /** Where the edges are that a step rounded or bevelled; and where each hole at an angle goes in and comes out. */
  const rounded = [];
  const through = [];

  /** Adds or takes away a step's bodies, and notices one that misses the part. */
  const apply = (step, adds, tools, what) => {
    bodies.set(step.name, { adds, tools });
    isTurnedFromArc ||= hasTurnedArc(step);
    if (!part) {
      part = tools[0].clone();
      sum = volumeOf(part);
      return;
    }
    if (isTurnedFromArc) lookAtSurface();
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
          if (step.tilt) {
            const places = step.do === 'hole' ? step.at : [step.tilt.about];
            through.push({ step: step.name, at: places.map((at) => throughPart(whole, step, at)) });
          }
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
          lookAtSurface();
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
  return { ok: true, part, report, rounded, through, volume: total[0] };
}

async function writeView(mesh, path) {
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
  await writeFile(path, await new NodeIO().writeBinary(doc));
}

/** The picture is a help, not the part: when it can't be drawn, the part stands without it. */
async function writePicture(mesh, path) {
  if (!look) return false;
  try {
    await writeFile(path, drawPart(mesh, JSON.parse(look)));
    return true;
  } catch {
    return false;
  }
}

const round = (n, digits) => Math.round(n * 10 ** digits) / 10 ** digits;

/** The part with its STEP file and the surface it is shown by, or what is wrong. */
function shaped(input) {
  const built = build(input);
  if (!built.ok) return built;
  const mesh = surfaceOf(built.part, SHOWN);
  const { file, back } = stepFileOf(built.part);
  return back && shownWhole(mesh, built.volume)
    ? { ...built, mesh, file }
    : { ok: false, problem: { step: null, code: 'not_sound', detail: NOT_SOUND } };
}

/** Whether some arc of a turned outline turns back on its way, so that its face curves two ways. */
const curvesTwoWays = ({ steps }) =>
  steps.some((s) => hasTurnedArc(s) && s.pieces.some((p) => halves(p, acrossOf(s)).length > 1));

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

/** A part's files, all by one name. */
async function writeFiles(files, { file, mesh }) {
  await writeView(mesh, pathOf(`${files}.glb`));
  await writeFile(pathOf(`${files}.step`), file);
  return { files, drawn: await writePicture(mesh, pathOf(`${files}.png`)) };
}

/** The threads as they are told, before anybody has looked where they are. */
const asTold = (threads, why) =>
  threads.map((t) => ({ ...t, of: t.name, places: [], why: t.onlyMark ?? why }));

/** `mb`: the most memory it has taken so far. */
const say = (answer, then) =>
  process.send?.({ ...answer, mb: Math.round(process.resourceUsage().maxRSS / 1024) }, then);
const end = () => process.exit(0);
const fail = (error) => say({ ok: false, error: String(error?.stack ?? error).slice(0, 500) }, end);
/** Tells how far it is, and waits until it is asked to go on. */
const goOnAfter = (answer) =>
  new Promise((asked) => {
    process.once('message', asked);
    say(answer);
  });

async function run() {
  cad.setOC(await initOpenCascade());
  const input = JSON.parse(await readFile(pathOf('steps.json'), 'utf8'));
  const built = made(input);
  if (!built.ok) return say(built, end);
  const { part, mesh, volume } = built;
  const files = await writeFiles('part', built);
  const [min, max] = boundsOf(part, mesh);
  const facts = {
    sizeMm: {
      x: round(max[0] - min[0], 3),
      y: round(max[1] - min[1], 3),
      z: round(max[2] - min[2], 3),
    },
    volumeMm3: round(volume, 2),
    volumes: built.report.map(([own]) => round(own, 3)),
    centres: built.report.map(([own, ...at]) =>
      Math.abs(own) < 0.001 ? null : at.map((v) => round(v / own, 3)),
    ),
    // `made` has read it back.
    isFileSound: true,
    triangles: mesh.triangles.length / 3,
  };
  const { steps, threads: told = [], mostTurns } = input;
  const answer = (threads, next, faults) => ({
    ok: true,
    ...files,
    rounded: built.rounded.map(({ step, at }) => ({
      step,
      at: at.map((place) => place.map((v) => round(v, 3))),
    })),
    through: built.through,
    facts: { ...facts, threads: threads.map(onlyMarked) },
    ...{ next, faults },
  });
  if (told.length === 0) return say(answer([], null), end);
  await goOnAfter(answer(asTold(told), 'find'));
  let threads;
  try {
    threads = findThreads(part, told, { taken: steps.map((s) => s.name), mostTurns });
  } catch (error) {
    if (error instanceof ThreadProblem) throw error;
    return say(answer(asTold(told, 'failed'), null, [`They were not found: ${error}`]), end);
  }
  if (threads.every((t) => t.why)) return say(answer(threads, null), end);
  const found = answer(threads, 'cut');
  const { withinMs } = await goOnAfter(found);
  const cuts = cuttingThreads(part, threads, withinMs);
  let cut = cuts.next();
  for (let n = 1; !cut.done; n += 1) {
    const some = await withThreads(`threaded-${n}`, found.facts, volume, cut.value);
    if (some.files) await goOnAfter({ ...found, ...some, next: 'more' });
    cut = cuts.next();
  }
  say({ ...found, ...(await withThreads('threaded', found.facts, volume, cut.value)), next: null }, end); // prettier-ignore
}

/**
 * What the part is with these of its threads really cut, or what it was when none could be. It is only shown when
 * its surface is whole and its STEP file right, like any other part. The library can leave a sliver open at one
 * fineness and not at another, so it is asked twice; and then once more, of the part as it comes back from its
 * STEP file.
 */
async function withThreads(files, facts, volume, { part, facts: threads, faults }) {
  if (!threads.some((t) => t.cut)) return { facts: { ...facts, threads }, faults };
  const left = threads.reduce((sum, t) => sum + (t.volume ?? 0), volume);
  const { file, back } = stepFileOf(part);
  const tries = back ? [[part, 1], [part, 2], [back, 1]] : []; // prettier-ignore
  for (const [shape, finer] of tries) {
    cad.getOC().BRepTools.Clean(shape.wrapped, true);
    const mesh = surfaceOf(shape, { ...SHOWN, tolerance: SHOWN.tolerance / finer });
    if (!shownWhole(mesh, left)) continue;
    const own = { volumeMm3: round(left, 2), threads, triangles: mesh.triangles.length / 3 };
    return { ...(await writeFiles(files, { file, mesh })), facts: { ...facts, ...own }, faults };
  }
  const failed = threads.map(({ name, of, step, mark, ...t }) => ({ name, of, step, mark, ...(t.cut ? { cut: false, why: 'failed' } : t) })); // prettier-ignore
  const fault = back ? 'the surface isn’t whole' : 'the STEP file comes back broken';
  return { facts: { ...facts, threads: failed }, faults: [...faults, fault] };
}

run().catch((error) => {
  if (error instanceof ThreadProblem) say({ ok: false, problem: error.problem }, end);
  else fail(error);
});
