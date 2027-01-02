import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  closedGroove,
  MOST_TURNS,
  otherWayRound,
  walk,
  type DesignFacts,
  type DesignProblem,
  type GoesThrough,
  type Groove,
  type MarkedWhy,
  type PartShape,
  type RoundedAt,
  type SeenView,
  type SolidStep,
  type ThreadToCut,
  type UnnamedReach,
  type ViewFrom,
  type ViewLines,
  type ViewToDraw,
} from '@coal/shared';
import type { AppConfig } from '../../core/config';
import { runInProcess } from '../../core/worker-process';
import type { GrooveForWorker, ThreadForWorker } from './threads.mjs';

/** What a build gives: the part as a STEP file and a 3D view with what COAL measured, or what is wrong. */
export type BuildResult =
  | {
      ok: true;
      step: Buffer;
      /** The same part with its threads only marked, for its drawing; null where none was cut. */
      plain: Buffer | null;
      view: Buffer;
      facts: DesignFacts;
      /** Where the edges are that its steps rounded or bevelled, and where each step at an angle goes in and comes out. */
      rounded: RoundedAt[];
      through: GoesThrough[];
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
   * nobody named, which the build refuses where they shape the part (`solveDesign`). `threads`: what is
   * cut when all the steps are made. The part stands, whatever becomes of them.
   */
  build(
    steps: SolidStep[],
    look?: ViewFrom,
    reaches?: UnnamedReach[],
    threads?: ThreadToCut[],
    /** Whose part it is, so that one person's parts don't keep everybody else's waiting. */
    who?: string,
  ): Promise<BuildResult>;
  /**
   * What the part in a STEP file is made of, and what is seen of it in the views `viewsOf` asks of
   * such a part. Null when the file can't be read as a part.
   */
  read(
    step: Buffer,
    viewsOf: (shape: PartShape) => ViewToDraw[],
    who?: string,
  ): Promise<PartRead | null>;
}

/** A finished part, read for its drawing. */
export interface PartRead {
  shape: PartShape;
  seen: SeenView[];
}

const WORKER = fileURLToPath(new URL('./build-worker.mjs', import.meta.url));
const SHAPE_WORKER = fileURLToPath(new URL('./shape-worker.mjs', import.meta.url));

/** A part the worker made: what its files are called, and what it does when it is asked to go on. */
interface MadePart {
  ok: true;
  files: string;
  facts: DesignFacts;
  rounded: RoundedAt[];
  through: GoesThrough[];
  drawn: boolean;
  /** Find where its threads are, cut them, or cut the rest of them. */
  next: 'find' | 'cut' | 'more' | null;
  /** What was wrong with the threads that failed. */
  faults?: string[];
  /** The most memory it had taken by then, in MB. */
  mb: number;
}
interface FailedPart {
  ok: false;
  problem?: DesignProblem;
  error?: string;
}
type WorkerAnswer = MadePart | FailedPart;

type ReadAnswer =
  { ok: true; shape: PartShape } | { ok: true; lines: ViewLines[] } | { ok: false; error?: string };

/** Builds at once: each takes a few hundred megabytes for the seconds it runs. */
const AT_ONCE = 2;
/**
 * ⚠ How long the threads of a part may take when all else is made: none is begun later than that, and after
 * as long again the part stands without them.
 */
const THREADS_MS = 45_000;
/** ⚠ At least so long it may look where they are. It has what is left of the time for the part itself, too. */
const FIND_MS = 10_000;
/** ⚠ With more turns of thread than this a build takes a gigabyte, and so does reading a file this large: each runs alone. */
const MANY_TURNS = 40;
const LARGE_FILE = 3_000_000;
/** Parts whose reading is kept, so that a drawing looked at again is there at once. */
const KEPT_READINGS = 40;

/**
 * Builds with Open CASCADE through replicad, each part in a process of its own, like the 3D view of
 * a STEP file (`OcctConverter`). A few at a time; the others wait their turn.
 */
export class CadBuilder implements DesignBuilder {
  private free = AT_ONCE;
  private waiting: { places: number; who: string; go: () => void }[] = [];
  /** Everybody who has had a turn, by when that was: whoever had the last one comes last. */
  private served: string[] = [];
  /** By what is in the file: the same file is the same part, whoever asks. The last read comes last. */
  private readonly readings = new Map<string, Promise<PartRead | null>>();

  constructor(
    private readonly config: AppConfig['designs'],
    private readonly threadsMs = THREADS_MS,
    private readonly findMs = FIND_MS,
  ) {}

  build(
    steps: SolidStep[],
    look?: ViewFrom,
    reaches: UnnamedReach[] = [],
    threads: ThreadToCut[] = [],
    who?: string,
  ): Promise<BuildResult> {
    const part = { steps, reaches, threads: threads.map(toWorker), mostTurns: MOST_TURNS };
    return this.inTurn(() => this.run(part, look), turnsTold(threads) > MANY_TURNS, who);
  }

  read(
    step: Buffer,
    viewsOf: (shape: PartShape) => ViewToDraw[],
    who?: string,
  ): Promise<PartRead | null> {
    const key = createHash('sha256').update(step).digest('hex');
    const reading =
      this.readings.get(key) ??
      this.inTurn(() => this.readPart(step, viewsOf), step.length > LARGE_FILE, who);
    this.readings.delete(key);
    this.readings.set(key, reading);
    for (const old of [...this.readings.keys()].slice(0, -KEPT_READINGS)) this.readings.delete(old);
    // What went wrong once may go well the next time.
    const forget = () => this.readings.delete(key);
    reading.then((read) => read ?? forget(), forget);
    return reading;
  }

  /** `alone`: heavy work, which takes every place there is. `who`: whose it is; all that is nobody's counts as one person's. */
  private async inTurn<T>(work: () => Promise<T>, alone: boolean, who = ''): Promise<T> {
    const places = alone ? AT_ONCE : 1;
    await new Promise<void>((go) => {
      this.waiting.push({ places, who, go });
      this.startNext();
    });
    try {
      return await work();
    } finally {
      this.free += places;
      this.startNext();
    }
  }

  /**
   * The next turn is of whoever waits and had their last one longest ago, or none yet: a dozen parts of one person don't
   * keep everybody else's waiting. Of one person's, first come, first served. Where it is heavy work's turn and not every
   * place is free, all others wait with it, or it would wait for ever.
   */
  private startNext(): void {
    for (;;) {
      const turnOf = ({ who }: { who: string }) => this.served.indexOf(who);
      const [next] = [...this.waiting].sort((a, b) => turnOf(a) - turnOf(b));
      if (!next || next.places > this.free) return;
      this.waiting = this.waiting.filter((w) => w !== next);
      this.served = [...this.served.filter((who) => who !== next.who), next.who];
      this.free -= next.places;
      next.go();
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
          return { ask: { views: read.views } };
        },
      );
      if (!ran.ok || !ran.answer.ok || !('lines' in ran.answer) || !read.shape) return null;
      const { lines } = ran.answer;
      return { shape: read.shape, seen: read.views.map((view, i) => ({ ...view, ...lines[i]! })) };
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }

  private async run(part: object, look?: ViewFrom): Promise<BuildResult> {
    const folder = await mkdtemp(join(tmpdir(), 'coal-design-'));
    try {
      await writeFile(join(folder, 'steps.json'), JSON.stringify(part));
      const began = performance.now();
      const spent = () => performance.now() - began;
      const { buildTimeoutMs } = this.config;
      /** What it has said so far. The part stands as it was said last, whatever becomes of the rest of its threads. */
      const made: MadePart[] = [];
      const ran = await runInProcess<WorkerAnswer>(
        WORKER,
        [folder, ...(look ? [JSON.stringify(look)] : [])],
        buildTimeoutMs,
        (answer) => {
          if (!answer.ok || !answer.next) return null;
          made.push(answer);
          switch (answer.next) {
            case 'find':
              return { ask: {}, withinMs: Math.max(this.findMs, buildTimeoutMs - spent()) };
            case 'cut':
              return { ask: { withinMs: this.threadsMs }, withinMs: 2 * this.threadsMs };
            case 'more':
              // In what is left of the same time.
              return { ask: {} };
          }
        },
      );
      const last: WorkerAnswer = ran.ok ? ran.answer : { ok: false, error: ran.detail };
      // Also when the part stands already: numbers of a thread that contradict each other send it back.
      if (!last.ok && last.problem) return { ok: false, problem: last.problem };
      const [answer, trouble] = last.ok ? [last, undefined] : [made.at(-1), last.error];
      if (!answer) return { ok: false, problem: null, detail: trouble ?? 'The build failed.' };
      logThreads(answer, trouble, spent());
      const { files, facts, rounded, through, drawn } = answer;
      const read = (name: string) => readFile(join(folder, name));
      return {
        ok: true,
        step: await read(`${files}.step`),
        plain: made[0] && files !== made[0].files ? await read(`${made[0].files}.step`) : null,
        view: await read(`${files}.glb`),
        facts,
        rounded,
        through,
        picture: drawn ? await read(`${files}.png`) : null,
      };
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }
}

/**
 * One line in the server's log for threads COAL could not cut, or had no time for: nobody could tell afterwards
 * why. It names no part, no project and nobody.
 */
function logThreads(
  { facts: { threads = [] }, faults = [], mb }: MadePart,
  trouble: string | undefined,
  spentMs: number,
): void {
  const count = (why: MarkedWhy) => threads.filter((t) => !t.cut && t.why === why).length;
  const [failed, late] = [count('failed'), count('late')];
  if (failed + late === 0) return;
  const what = [...faults, ...(trouble ? [trouble] : [])].join(' | ');
  console.error(
    `threads of a part COAL built: ${failed} failed, ${late} had no time left, after ${(spentMs / 1000).toFixed(1)} s, with ${mb} MB when it last answered${what && `: ${what}`}`,
  );
}

/** A groove as the worker takes it, which can't read shared/: closed over its mouth, as it is wound, and the same place by place. */
function asWound(groove: Groove): GrooveForWorker {
  const outline = closedGroove(groove);
  return { groove, outline, sides: walk(outline, 100) };
}

/** A thread as the worker takes it. One in a hole comes with its groove the other way round too: it can turn out to go in from the other end. */
export function toWorker(thread: ThreadToCut): ThreadForWorker {
  if (thread.do === 'copy') return thread;
  const fromFloor = thread.hole && asWound(otherWayRound(thread.groove));
  return { ...thread, ...asWound(thread.groove), ...(fromFloor && { fromFloor }) };
}

/** How many turns a part's threads are told with. On the part itself there may be fewer. */
function turnsTold(threads: readonly ThreadToCut[]): number {
  const turns = new Map<string, number>();
  for (const t of threads) {
    const own =
      t.do === 'copy'
        ? t.of.reduce((sum, name) => sum + turns.get(name)! * t.moves.length, 0)
        : (t.shaft ? t.shaft.length : t.hole!.depth) / t.pitch;
    turns.set(t.name, t.onlyMark ? 0 : own);
  }
  return [...turns.values()].reduce((sum, n) => sum + n, 0);
}
