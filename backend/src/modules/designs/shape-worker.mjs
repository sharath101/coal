// Reads one finished part for its 2D drawing, in a process of its own (see builder.ts). It is
// started with the name of the part's STEP file: it answers with what the part is made of, or, when
// views are given too, with the exact lines of each. Plain JavaScript, so it needs no loader.
import { readFile } from 'node:fs/promises';
import initOpenCascade from 'replicad-opencascadejs';
import * as cad from 'replicad';
import { shapeOf, viewLines } from './read-shape.mjs';

const [stepPath, views] = process.argv.slice(2);

async function run() {
  cad.setOC(await initOpenCascade());
  const part = await cad.importSTEP(new Blob([await readFile(stepPath)]));
  return {
    ok: true,
    read: views ? JSON.parse(views).map((view) => viewLines(part, view)) : shapeOf(part),
  };
}

run()
  .catch((error) => ({ ok: false, error: String(error?.stack ?? error).slice(0, 500) }))
  .then((answer) => {
    process.send?.(answer, () => process.exit(0));
  });
