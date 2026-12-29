import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  DesignFacts,
  DesignProblem,
  PartShape,
  SolidStep,
  UnnamedReach,
  ViewFrom,
  ViewLines,
  ViewToDraw,
} from '@coal/shared';
import type { AppConfig } from '../../core/config';
import { runInProcess } from '../../core/worker-process';

/** What a build gives: the part as a STEP file and a 3D view with what COAL measured, or what is wrong. */
export type BuildResult =
  | {
      ok: true;
      step: Buffer;
      view: Buffer;
      facts: DesignFacts;
      /** The part as a picture, when one was asked for and could be drawn. */
      picture: Buffer | null;
    }
  /** A step can't be built as described: for the assistant to put right. */
  | { ok: false; problem: DesignProblem }
  /** The build itself failed, whatever the steps say. */
  | { ok: false; problem: null; detail: string };

/**
 * Builds a part from its steps without SolidWorks (docs/solidworks.md#the-loop), and reads a
 * finished one for its drawing (docs/drawings.md). The real one in production and in its
 * own tests, a stand-in in the others.
 */
export interface DesignBuilder {
  /**
   * `look`: draw the part too, as it is seen from there. `reaches`: the cuts told with numbers
   * nobody named, which the build refuses where they shape the part (`solveDesign`).
   */
  build(steps: SolidStep[], look?: ViewFrom, reaches?: UnnamedReach[]): Promise<BuildResult>;
  /** What the part in a STEP file is made of; null when the file can't be read as a part. */
  shape(step: Buffer): Promise<PartShape | null>;
  /** The exact lines of these views of it. */
  lines(step: Buffer, views: ViewToDraw[]): Promise<ViewLines[] | null>;
}

const WORKER = fileURLToPath(new URL('./build-worker.mjs', import.meta.url));
const SHAPE_WORKER = fileURLToPath(new URL('./shape-worker.mjs', import.meta.url));

type WorkerAnswer =
  | { ok: true; facts: DesignFacts; drawn: boolean }
  | { ok: false; problem?: DesignProblem; error?: string };

/** Builds at once: each takes a few hundred megabytes for the seconds it runs. */
const AT_ONCE = 2;

/**
 * Builds with Open CASCADE through replicad, each part in a process of its own, like the 3D view of
 * a STEP file (`OcctConverter`). A few at a time; the others wait their turn.
 */
export class CadBuilder implements DesignBuilder {
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly config: AppConfig['designs']) {}

  build(steps: SolidStep[], look?: ViewFrom, reaches: UnnamedReach[] = []): Promise<BuildResult> {
    return this.inTurn(() => this.run({ steps, reaches }, look));
  }

  shape(step: Buffer): Promise<PartShape | null> {
    return this.inTurn(() => this.read<PartShape>(step));
  }

  lines(step: Buffer, views: ViewToDraw[]): Promise<ViewLines[] | null> {
    return this.inTurn(() => this.read<ViewLines[]>(step, JSON.stringify(views)));
  }

  private async inTurn<T>(work: () => Promise<T>): Promise<T> {
    if (this.running >= AT_ONCE) await new Promise<void>((go) => this.waiting.push(go));
    else this.running += 1;
    try {
      return await work();
    } finally {
      const next = this.waiting.shift();
      // The next one takes this one's place, so the count stays as it is.
      if (next) next();
      else this.running -= 1;
    }
  }

  private async read<T>(step: Buffer, ...views: string[]): Promise<T | null> {
    const folder = await mkdtemp(join(tmpdir(), 'coal-drawing-'));
    try {
      const file = join(folder, 'part.step');
      await writeFile(file, step);
      const ran = await runInProcess<{ ok: true; read: T } | { ok: false }>(
        SHAPE_WORKER,
        [file, ...views],
        this.config.buildTimeoutMs,
      );
      return ran.ok && ran.answer.ok ? ran.answer.read : null;
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }

  private async run(
    part: { steps: SolidStep[]; reaches: UnnamedReach[] },
    look?: ViewFrom,
  ): Promise<BuildResult> {
    const folder = await mkdtemp(join(tmpdir(), 'coal-design-'));
    const [input, view, step, picture] = ['steps.json', 'part.glb', 'part.step', 'part.png'].map(
      (n) => join(folder, n),
    ) as [string, string, string, string];
    try {
      await writeFile(input, JSON.stringify(part));
      const ran = await runInProcess<WorkerAnswer>(
        WORKER,
        [input, view, step, ...(look ? [picture, JSON.stringify(look)] : [])],
        this.config.buildTimeoutMs,
      );
      if (!ran.ok) return { ok: false, problem: null, detail: ran.detail };
      const { answer } = ran;
      if (!answer.ok) {
        return answer.problem
          ? { ok: false, problem: answer.problem }
          : { ok: false, problem: null, detail: answer.error ?? 'The build failed.' };
      }
      return {
        ok: true,
        step: await readFile(step),
        view: await readFile(view),
        facts: answer.facts,
        picture: answer.drawn ? await readFile(picture) : null,
      };
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }
}
