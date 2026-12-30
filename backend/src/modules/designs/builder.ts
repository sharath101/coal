import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  DesignFacts,
  DesignProblem,
  PartShape,
  RoundedAt,
  SeenView,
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
      /** Where the edges are that its steps rounded or bevelled. */
      rounded: RoundedAt[];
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
  /**
   * What the part in a STEP file is made of, and what is seen of it in the views `viewsOf` asks of
   * such a part. Null when the file can't be read as a part.
   */
  read(step: Buffer, viewsOf: (shape: PartShape) => ViewToDraw[]): Promise<PartRead | null>;
}

/** A finished part, read for its drawing. */
export interface PartRead {
  shape: PartShape;
  seen: SeenView[];
}

const WORKER = fileURLToPath(new URL('./build-worker.mjs', import.meta.url));
const SHAPE_WORKER = fileURLToPath(new URL('./shape-worker.mjs', import.meta.url));

type WorkerAnswer =
  | { ok: true; facts: DesignFacts; rounded: RoundedAt[]; drawn: boolean }
  | { ok: false; problem?: DesignProblem; error?: string };

type ReadAnswer =
  { ok: true; shape: PartShape } | { ok: true; lines: ViewLines[] } | { ok: false; error?: string };

/** Builds at once: each takes a few hundred megabytes for the seconds it runs. */
const AT_ONCE = 2;
/** Parts whose reading is kept, so that a drawing looked at again is there at once. */
const KEPT_READINGS = 40;

/**
 * Builds with Open CASCADE through replicad, each part in a process of its own, like the 3D view of
 * a STEP file (`OcctConverter`). A few at a time; the others wait their turn.
 */
export class CadBuilder implements DesignBuilder {
  private running = 0;
  private readonly waiting: (() => void)[] = [];
  /** By what is in the file: the same file is the same part, whoever asks. The last read comes last. */
  private readonly readings = new Map<string, Promise<PartRead | null>>();

  constructor(private readonly config: AppConfig['designs']) {}

  build(steps: SolidStep[], look?: ViewFrom, reaches: UnnamedReach[] = []): Promise<BuildResult> {
    return this.inTurn(() => this.run({ steps, reaches }, look));
  }

  read(step: Buffer, viewsOf: (shape: PartShape) => ViewToDraw[]): Promise<PartRead | null> {
    const key = createHash('sha256').update(step).digest('hex');
    const reading = this.readings.get(key) ?? this.inTurn(() => this.readPart(step, viewsOf));
    this.readings.delete(key);
    this.readings.set(key, reading);
    for (const old of [...this.readings.keys()].slice(0, -KEPT_READINGS)) this.readings.delete(old);
    // What went wrong once may go well the next time.
    const forget = () => this.readings.delete(key);
    reading.then((read) => read ?? forget(), forget);
    return reading;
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

  private async readPart(
    step: Buffer,
    viewsOf: (shape: PartShape) => ViewToDraw[],
  ): Promise<PartRead | null> {
    const folder = await mkdtemp(join(tmpdir(), 'coal-drawing-'));
    try {
      const file = join(folder, 'part.step');
      await writeFile(file, step);
      const read: { shape?: PartShape; views: ViewToDraw[] } = { views: [] };
      const ran = await runInProcess<ReadAnswer>(
        SHAPE_WORKER,
        [file],
        this.config.buildTimeoutMs,
        (answer) => {
          if (!answer.ok || 'lines' in answer) return null;
          read.shape = answer.shape;
          read.views = viewsOf(answer.shape);
          return { views: read.views };
        },
      );
      if (!ran.ok || !ran.answer.ok || !('lines' in ran.answer) || !read.shape) return null;
      const { lines } = ran.answer;
      return { shape: read.shape, seen: read.views.map((view, i) => ({ ...view, ...lines[i]! })) };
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
        rounded: answer.rounded,
        picture: answer.drawn ? await readFile(picture) : null,
      };
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }
}
