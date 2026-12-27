// Builds one part from its steps, in a process of its own (see builder.ts). It is started with the
// names of the steps' file, of the 3D view and of the STEP file it writes, and, when a picture is
// asked for, with that file's name and the side to draw it from. It answers once with what it
// measured or what went wrong, and ends. Plain JavaScript, so it needs no loader to start.
//
// The steps are worked out and checked before they come here (`solveDesign` in shared/): this only
// builds. What each kind of step means is written in shared/src/design/steps.ts, and the add-in
// builds the same steps in SolidWorks: a change here is a change there.
import { readFile, writeFile } from 'node:fs/promises';
import { Document, NodeIO } from '@gltf-transform/core';
import initOpenCascade from 'replicad-opencascadejs';
import * as cad from 'replicad';
import { drawPart } from './draw.mjs';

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

function drawingOf(plane, outline) {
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

function spun(step) {
  return drawingOf(step.plane, { shape: 'points', points: step.points })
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
  const origin = [0, 0, 0];
  origin[AXIS_INDEX[p.first]] = at[0];
  origin[AXIS_INDEX[p.out]] = step.from;
  origin[3 - AXIS_INDEX[p.first] - AXIS_INDEX[p.out]] = at[1];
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

const volumeOf = (shape) => cad.measureVolume(shape);

function build(steps) {
  let part = null;
  /** What each step added or took away, for the ones that repeat or mirror it. */
  const bodies = new Map();
  const report = [];

  /** Adds or takes away bodies one at a time, so one that misses the part is noticed. */
  const apply = (step, adds, tools, what) => {
    tools.forEach((tool, i) => {
      if (!part) {
        part = tool.clone();
        return;
      }
      const before = volumeOf(part);
      part = adds ? part.fuse(tool) : part.cut(tool);
      const after = part.faces.length > 0 ? volumeOf(part) : 0;
      if (Math.abs(after - before) < 1e-4) {
        const which = tools.length > 1 ? `${what} ${i + 1} of ${tools.length}` : 'It';
        throw new Problem(
          adds ? 'adds_nothing' : 'removes_nothing',
          adds
            ? `${which} lies wholly inside the part, so it adds nothing.`
            : `${which} misses the part, so it takes nothing away. Check where it is and which way it goes.`,
        );
      }
      if (after < 1e-4) throw new Problem('nothing_left', 'It takes the whole part away.');
    });
    bodies.set(step.name, { adds, tools });
  };

  for (const step of steps) {
    const before = part ? volumeOf(part) : 0;
    try {
      switch (step.do) {
        case 'pull':
        case 'cut':
          apply(
            step,
            step.do === 'pull',
            [pulled(step.plane, drawingOf(step.plane, step.outline), step.from, step.to)],
            'Piece',
          );
          break;
        case 'spin':
        case 'groove':
          apply(step, step.do === 'spin', [spun(step)], 'Piece');
          break;
        case 'hole':
          apply(
            step,
            false,
            step.at.map((at) => holeBody(step, at)),
            'Hole',
          );
          break;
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
          const size = step.do === 'round' ? step.radius : step.size;
          const pick = (finder) => finder.inList(edges);
          const next = step.do === 'round' ? part.fillet(size, pick) : part.chamfer(size, pick);
          const after = volumeOf(next);
          if (!(after > 0) || Math.abs(after - before) < 1e-6) {
            throw new Problem('no_change', 'It changed nothing.');
          }
          part = next;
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
    report.push(volumeOf(part) - before);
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
  return { ok: true, part, report };
}

async function writeView(part) {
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
  const mesh = part.mesh({ tolerance: 0.02, angularTolerance: 0.2 });
  const solid = doc
    .createPrimitive()
    .setAttribute('POSITION', accessor('VEC3', Float32Array.from(mesh.vertices)))
    .setAttribute('NORMAL', accessor('VEC3', Float32Array.from(mesh.normals)))
    .setIndices(accessor('SCALAR', Uint32Array.from(mesh.triangles)))
    .setMaterial(material(GREY));
  scene.addChild(doc.createNode('part').setMesh(doc.createMesh().addPrimitive(solid)));
  await writeFile(glbPath, await new NodeIO().writeBinary(doc));
  return mesh;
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

async function run() {
  cad.setOC(await initOpenCascade());
  const built = build(JSON.parse(await readFile(stepsPath, 'utf8')));
  if (!built.ok) return built;
  const mesh = await writeView(built.part);
  const drawn = await writePicture(mesh);
  await writeFile(stepPath, Buffer.from(await built.part.blobSTEP().arrayBuffer()));
  const [min, max] = built.part.boundingBox.bounds;
  return {
    ok: true,
    drawn,
    facts: {
      sizeMm: {
        x: round(max[0] - min[0], 3),
        y: round(max[1] - min[1], 3),
        z: round(max[2] - min[2], 3),
      },
      volumeMm3: round(volumeOf(built.part), 2),
      volumes: built.report.map((change) => round(change, 2)),
      triangles: mesh.triangles.length / 3,
    },
  };
}

run()
  .catch((error) => ({ ok: false, error: String(error?.stack ?? error).slice(0, 500) }))
  .then((answer) => {
    process.send?.(answer, () => process.exit(0));
  });
