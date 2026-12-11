// Turns one STEP file into a GLB, in a process of its own (see model.ts). It is started with the
// two file names, answers once with what it measured, and ends. Plain JavaScript, so it needs no
// loader to start.
import { readFile, writeFile } from 'node:fs/promises';
import { Document, NodeIO } from '@gltf-transform/core';
import occtImport from 'occt-import-js';

const [stepPath, glbPath] = process.argv.slice(2);

/** A model with no colour of its own is drawn in a plain metal grey. */
const GREY = [0.72, 0.74, 0.78];

async function convert() {
  const occt = await occtImport();
  // The reader gives every length in millimetres, whatever unit the file was written in.
  const read = occt.ReadStepFile(new Uint8Array(await readFile(stepPath)), null);
  if (!read.success) return { ok: false, reason: 'unreadable' };

  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene();
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let triangles = 0;
  for (const mesh of read.meshes) {
    const position = Float32Array.from(mesh.attributes?.position?.array ?? []);
    const index = Uint32Array.from(mesh.index?.array ?? []);
    if (position.length === 0 || index.length === 0) continue;
    for (let i = 0; i < position.length; i += 3) {
      for (let axis = 0; axis < 3; axis += 1) {
        const value = position[i + axis];
        if (value < min[axis]) min[axis] = value;
        if (value > max[axis]) max[axis] = value;
      }
    }
    triangles += index.length / 3;
    const primitive = doc
      .createPrimitive()
      .setAttribute(
        'POSITION',
        doc.createAccessor().setType('VEC3').setArray(position).setBuffer(buffer),
      )
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(index).setBuffer(buffer));
    const normal = mesh.attributes?.normal?.array;
    if (normal && normal.length === position.length) {
      primitive.setAttribute(
        'NORMAL',
        doc.createAccessor().setType('VEC3').setArray(Float32Array.from(normal)).setBuffer(buffer),
      );
    }
    const [r, g, b] = mesh.color ?? GREY;
    primitive.setMaterial(
      doc
        .createMaterial()
        .setBaseColorFactor([r, g, b, 1])
        .setMetallicFactor(0.2)
        .setRoughnessFactor(0.6),
    );
    scene.addChild(doc.createNode().setMesh(doc.createMesh().addPrimitive(primitive)));
  }
  // Some files read "successfully" with nothing in them: that is a failure, not an empty model.
  if (triangles === 0) return { ok: false, reason: 'empty' };

  await writeFile(glbPath, await new NodeIO().writeBinary(doc));
  const size = (axis) => Math.round((max[axis] - min[axis]) * 1000) / 1000;
  return { ok: true, facts: { sizeMm: { x: size(0), y: size(1), z: size(2) }, triangles } };
}

convert()
  .catch((error) => ({ ok: false, reason: 'error', detail: String(error).slice(0, 300) }))
  .then((answer) => {
    process.send?.(answer, () => process.exit(0));
  });
