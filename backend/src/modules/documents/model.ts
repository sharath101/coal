import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ModelFacts } from '@coal/shared';
import type { AppConfig } from '../../core/config';
import { runInProcess } from '../../core/worker-process';

/** What a conversion gives: the 3D view and what COAL measured, or why there is none. */
export type ModelResult =
  | { ok: true; glb: Buffer; facts: ModelFacts }
  | { ok: false; reason: 'too_large' | 'failed'; detail: string };

/**
 * Turns a STEP file into the 3D view a browser draws (a GLB), and measures it
 * (docs/documents-and-signing.md#the-3d-view-of-a-model). The real one in production and in its
 * own test, a stand-in in the others.
 */
export interface ModelConverter {
  fromStep(step: Buffer): Promise<ModelResult>;
}

const WORKER = fileURLToPath(new URL('./model-worker.mjs', import.meta.url));

/**
 * A made-up 3D model (a plain plate, 60 × 12 × 3 mm, with four holes): no company's design. The
 * tests convert it, and the demo attaches it so the 3D view has something to show.
 */
export const MADE_UP_MODEL = fileURLToPath(new URL('./made-up-plate.step', import.meta.url));

type WorkerAnswer =
  { ok: true; facts: ModelFacts } | { ok: false; reason: string; detail?: string };

/**
 * Converts with Open CASCADE (the `occt-import-js` package), one file at a time, each in a process
 * of its own: reading a large model takes hundreds of megabytes that the library never gives back,
 * and a model it cannot read must not be able to stop the API. The process is ended when it
 * answers, or when it takes too long.
 */
export class OcctConverter implements ModelConverter {
  constructor(private readonly config: AppConfig['models']) {}

  async fromStep(step: Buffer): Promise<ModelResult> {
    if (step.byteLength > this.config.maxBytes) {
      return { ok: false, reason: 'too_large', detail: 'The file is over the size COAL converts.' };
    }
    const folder = await mkdtemp(join(tmpdir(), 'coal-model-'));
    const stepPath = join(folder, 'model.step');
    const glbPath = join(folder, 'model.glb');
    try {
      await writeFile(stepPath, step);
      const ran = await runInProcess<WorkerAnswer>(
        WORKER,
        [stepPath, glbPath],
        this.config.timeoutMs,
      );
      const answer = ran.ok ? ran.answer : ran;
      if (!answer.ok) {
        return { ok: false, reason: 'failed', detail: answer.detail ?? answer.reason };
      }
      return { ok: true, glb: await readFile(glbPath), facts: answer.facts };
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }
}
