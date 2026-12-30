// Reads one finished part for its 2D drawing, in a process of its own (see builder.ts). It is
// started with the name of the part's STEP file, and answers with what the part is made of. Then it
// is told which views to draw, and answers with the lines of each: the part is read once for
// both. Plain JavaScript, so it needs no loader.
import { readFile } from 'node:fs/promises';
import initOpenCascade from 'replicad-opencascadejs';
import * as cad from 'replicad';
import { shapeOf } from './read-shape.mjs';
import { viewLines } from './view-lines.mjs';

const say = (answer, then) => process.send?.(answer, then);
const end = () => process.exit(0);
const fail = (error) => say({ ok: false, error: String(error?.stack ?? error).slice(0, 500) }, end);

async function run() {
  cad.setOC(await initOpenCascade());
  const part = await cad.importSTEP(new Blob([await readFile(process.argv[2])]));
  process.once('message', ({ views }) => {
    try {
      say({ ok: true, lines: views.map((view) => viewLines(part, view)) }, end);
    } catch (error) {
      fail(error);
    }
  });
  say({ ok: true, shape: shapeOf(part) });
}

run().catch(fail);
