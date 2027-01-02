import {
  SAMPLE_SHAPE,
  threadsCut,
  type DesignProblem,
  type MarkedWhy,
  type PartShape,
  type GoesThrough,
  type RoundedAt,
  type SeenView,
  type SolidStep,
  type ThreadFacts,
  type ThreadToCut,
  type UnnamedReach,
  type ViewFrom,
  type ViewToDraw,
} from '@coal/shared';
import PizZip from 'pizzip';
import { AppError } from '../src/core/http/errors';
import {
  answerText,
  type AiProvider,
  type ModelImage,
  type ModelTurn,
  type ShapedAsk,
  type ShapedOutcome,
  type TurnOutcome,
  type WebLookupOutcome,
  type WebLookupRun,
} from '../src/modules/ai/provider';
import type { BuildResult, DesignBuilder, PartRead } from '../src/modules/designs/builder';
import type { ModelConverter, ModelResult } from '../src/modules/documents/model';
import type { PdfRenderer } from '../src/modules/documents/pdf';
import type { ScanResult, VirusScanner } from '../src/modules/files/scanner';

/** Stands in for Gotenberg: a "PDF" that carries the filled Word file's text, so content changes change its bytes. */
export class FakePdfRenderer implements PdfRenderer {
  calls = 0;
  fail = false;

  async fromDocx(docx: Buffer): Promise<Buffer> {
    this.calls += 1;
    if (this.fail) throw new AppError(502, 'PDF_UNAVAILABLE', 'The PDF service is down.');
    const xml = new PizZip(docx).file('word/document.xml')?.asText() ?? '';
    const text = xml
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return Buffer.from(`%PDF-1.4\n% fake pdf\n${text}\n%%EOF`);
  }
}

/** Stands in for COAL's own build of a design, which `builder.test.ts` runs for real. */
export class FakeDesignBuilder implements DesignBuilder {
  /** The steps it was asked to build, build by build. */
  readonly asked: SolidStep[][] = [];
  /** From where each of those was to be drawn, if it was. */
  readonly looks: (ViewFrom | undefined)[] = [];
  /** Whose parts it was given, to build and to read. */
  readonly whose: (string | undefined)[] = [];
  /** What every part measures from end to end, and where its edges were rounded. */
  measures = { x: 60, y: 12, z: 3 };
  rounded: RoundedAt[] = [];
  /** Where its holes at an angle go in and come out. */
  through: GoesThrough[] = [];
  /**
   * The threads it leaves as a mark, by the step each began with, and why, also with what would help: a
   * hole's thread goes with those of its rows and mirror images. Every other thread is cut.
   */
  marked: Record<string, MarkedWhy | { why: MarkedWhy; say: string }> = {};
  /** Those that start on a round side, by the same steps: there is no edge there for a mark to hang on. */
  onRoundSide: string[] = [];
  /** What is wrong with where its threads are told to be: a part with any to cut is sent back, as by the real one. */
  misplaced: DesignProblem | null = null;
  /** What the next build answers instead of a part. */
  next: Extract<BuildResult, { ok: false }> | null = null;
  /** What the next build waits for before it answers: one that takes longer than those after it. */
  wait: Promise<void> | null = null;
  /** The parts it was given to read, as they came. */
  readonly given: string[] = [];
  /** Whether a part can be read. */
  readable = true;

  async read(
    step: Buffer,
    viewsOf: (shape: PartShape) => ViewToDraw[],
    who?: string,
  ): Promise<PartRead | null> {
    this.given.push(step.toString('utf8'));
    this.whose.push(who);
    if (!this.readable) return null;
    const seen = viewsOf(SAMPLE_SHAPE).map((view): SeenView => ({
      ...view,
      lines: [
        [
          [0, 0],
          [48, 0],
        ],
      ],
      hatched: view.cut ? [[[[0, 0], [48, 0], [48, 12]]]] : [], // prettier-ignore
    }));
    return { shape: SAMPLE_SHAPE, seen };
  }

  async build(
    steps: SolidStep[],
    look?: ViewFrom,
    _reaches?: UnnamedReach[],
    toCut: ThreadToCut[] = [],
    who?: string,
  ): Promise<BuildResult> {
    this.asked.push(steps);
    this.looks.push(look);
    this.whose.push(who);
    const { next: answer, wait, misplaced } = this;
    this.next = this.wait = null;
    await wait;
    if (answer) return answer;
    if (misplaced && toCut.length > 0) return { ok: false, problem: misplaced };
    const part = `fake part of ${steps.length} steps`;
    const threads = this.whatBecameOf(toCut);
    const cut = threadsCut({ threads });
    return {
      ok: true,
      step: Buffer.from(`ISO-10303-21; ${part}`),
      plain: cut.length > 0 ? Buffer.from(`ISO-10303-21; ${part}, its threads only marked`) : null,
      view: Buffer.from(`glTF ${part}`),
      facts: {
        sizeMm: this.measures,
        volumeMm3: cut.reduce((sum, t) => sum + t.volume, 2044.55),
        volumes: [],
        isFileSound: true,
        threads,
        triangles: 620,
      },
      rounded: this.rounded,
      through: this.through,
      picture: look ? Buffer.from(`PNG fake picture of ${steps.length} steps`) : null,
    };
  }

  /**
   * Each thread as the real build tells it: it comes in from the air and stops in the part, and takes about
   * half of the ring it winds through. Where in the part that is, only the real one knows. A mark stands where
   * the thread starts, and copies have none of their own.
   */
  private whatBecameOf(threads: ThreadToCut[]): ThreadFacts[] {
    const volumes = new Map<string, number>();
    return threads.map((t) => {
      const mark =
        t.do === 'copy' || this.onRoundSide.includes(t.family)
          ? null
          : { at: t.hole?.on ?? [0, 0, 0], long: t.hole?.depth ?? t.shaft!.length };
      const told = { name: t.name, of: t.name, step: t.step, mark };
      const stays = t.onlyMark ?? this.marked[t.family];
      if (stays) {
        return { ...told, cut: false, ...(typeof stays === 'string' ? { why: stays } : stays) };
      }
      const own = { ...told, cut: true as const, middle: [0, 0, 0] };
      if (t.do === 'copy') {
        const first = t.of.reduce((sum, name) => sum + volumes.get(name)!, 0);
        return { ...own, volume: t.moves.length * first, at: null };
      }
      const { surface, bottom } = t.groove;
      const [from, long] = t.hole ? [0, t.hole.depth] : [t.shaft!.skip, t.shaft!.length];
      const volume = (-Math.PI / 2) * Math.abs(surface ** 2 - bottom ** 2) * long;
      volumes.set(t.name, volume);
      const place = { on: [0, 0, 0], way: [1, 0, 0], side: [0, 1, 0] };
      const reach = { from, to: from + long, begins: from, long };
      return {
        ...own,
        volume,
        at: { ...place, ...reach, ends: ['free', 'shut'], necks: [null, null] },
      };
    });
  }
}

/** Stands in for the STEP converter: a "GLB" that carries the file's size, so tests need no CAD kernel. */
export class FakeModelConverter implements ModelConverter {
  calls = 0;
  /** What the next conversions answer instead of a view. */
  answer: Extract<ModelResult, { ok: false }>['reason'] | null = null;

  async fromStep(step: Buffer): Promise<ModelResult> {
    this.calls += 1;
    if (this.answer) return { ok: false, reason: this.answer, detail: 'The stand-in was told to.' };
    return {
      ok: true,
      glb: Buffer.from(`glTF fake view of ${step.byteLength} bytes`),
      facts: { sizeMm: { x: 60, y: 12, z: 3 }, triangles: 620 },
    };
  }
}

/** Stands in for ClamAV: finds the standard test string. */
export class FakeScanner implements VirusScanner {
  calls = 0;
  down = false;

  async scan(bytes: Buffer | AsyncIterable<unknown>): Promise<ScanResult> {
    this.calls += 1;
    if (this.down) throw new Error('scanner down');
    const parts: Buffer[] = [];
    if (Buffer.isBuffer(bytes)) parts.push(bytes);
    else for await (const chunk of bytes) parts.push(chunk as Buffer);
    return Buffer.concat(parts).toString('latin1').includes('EICAR-STANDARD-ANTIVIRUS-TEST-FILE')
      ? { clean: false, threat: 'Eicar-Test-Signature' }
      : { clean: true };
  }
}

/** One thing the scripted model does in a turn. */
export type ScriptStep =
  | { say: string | ((results: string[]) => string) }
  /** A tool call; its input may be worked out from what the earlier tools of the turn answered. */
  | { tool: string; input?: unknown }
  | { fail: string }
  /** Waits until the person stops the reply, or the test lets it go. */
  | { hold: Promise<void> }
  /** The time for the reply is up: nothing more comes from the model. */
  | { outOfTime: true };

/** What the scripted web assistant reports for one lookup: its words, its searches and the pages its tools returned. */
export interface ScriptedWeb {
  text: string;
  searches?: string[];
  pages?: WebLookupOutcome['pages'];
  fail?: string;
  /** Breaks off after its searches, as when the time runs out: what it did until then comes back. */
  cutOff?: NonNullable<WebLookupOutcome['cutOff']>;
  /** Waits until the person stops the reply, or the test lets it go. */
  hold?: Promise<void>;
}

/**
 * Stands in for the model (docs/workstation-and-ai.md#testing-the-ai): each turn plays a script of
 * words and tool calls, running the real tools like a model would, so tests need no key. Turns
 * are played in the order they are queued. It stands in for the web assistant too.
 */
export class ScriptedAi implements AiProvider {
  readonly name = 'scripted' as const;
  readonly turns: ModelTurn[] = [];
  /** What each tool answered, in order, for the tests to read. */
  readonly results: string[] = [];
  /** The pictures tools answered with, in order. */
  readonly pictures: ModelImage[] = [];
  /** What the web assistant was given, lookup by lookup. */
  readonly lookups: WebLookupRun[] = [];
  /** The looks at a designer's picture it was asked for: reading it, and comparing a part with it. */
  readonly looks: ModelTurn[] = [];
  private readonly lookScripts: string[] = [];
  private readonly scripts: ScriptStep[][] = [];
  private readonly webScripts: ScriptedWeb[] = [];
  /** Each question that wants an answer in a fixed shape (the stages of a research), as it was asked. */
  readonly asked: ShapedAsk[] = [];
  /** What each stage of a research answers, by its name: worked out from what it was asked. */
  readonly shapes: Record<string, (ask: ShapedAsk) => unknown> = {};
  usage = { inputTokens: 1000, outputTokens: 200 };

  queue(...steps: ScriptStep[]): this {
    this.scripts.push(steps);
    return this;
  }

  /** A reply to the next message, then the title the chat gets. */
  reply(...steps: ScriptStep[]): this {
    return this.queue(...steps).queue({ say: 'A made-up chat title' });
  }

  /** What the web assistant reports, for the next lookups. */
  web(...reports: ScriptedWeb[]): this {
    this.webScripts.push(...reports);
    return this;
  }

  async shaped(ask: ShapedAsk): Promise<ShapedOutcome> {
    this.asked.push(ask);
    const value = await this.shapes[ask.name]?.(ask);
    return { model: ask.model, value, usage: { calls: 1, ...this.usage } };
  }

  /** What the next looks at a designer's picture answer: what is read in it, then each comparison. */
  look(...answers: string[]): this {
    this.lookScripts.push(...answers);
    return this;
  }

  get pending(): number {
    return this.scripts.length + this.webScripts.length + this.lookScripts.length;
  }

  async lookUpWeb(lookup: WebLookupRun): Promise<WebLookupOutcome> {
    this.lookups.push(lookup);
    const script = this.webScripts.shift() ?? { text: 'ANSWER\nNothing was scripted.' };
    if (script.fail) throw new Error(script.fail);
    for (const query of script.searches ?? []) lookup.onProgress?.({ kind: 'search', query });
    if (script.hold) {
      await Promise.race([
        script.hold,
        new Promise<void>((resolve) => lookup.signal.addEventListener('abort', () => resolve())),
      ]);
    }
    return {
      text: script.text,
      searches: script.searches ?? [],
      pages: script.pages ?? [],
      usage: { calls: 1, inputTokens: 500, outputTokens: 100 },
      ...(script.cutOff && { cutOff: script.cutOff }),
    };
  }

  async run(turn: ModelTurn): Promise<TurnOutcome> {
    // Pictures and no tools: a look at a picture, on its own.
    if (turn.images?.length && turn.tools.length === 0) {
      this.looks.push(turn);
      const answer = this.lookScripts.shift();
      if (answer === undefined) throw new Error('No look was scripted.');
      turn.onText(answer);
      return { model: turn.model, usage: { calls: 1, ...this.usage } };
    }
    this.turns.push(turn);
    const steps = this.scripts.shift() ?? [{ say: 'Nothing was scripted for this turn.' }];
    const results: string[] = [];
    let calls = 1;
    for (const step of steps) {
      if ('fail' in step) throw new Error(step.fail);
      if ('outOfTime' in step) {
        return { model: turn.model, usage: { calls, ...this.usage }, outOfTime: true };
      }
      if ('hold' in step) {
        await Promise.race([
          step.hold,
          new Promise<void>((resolve) => turn.signal.addEventListener('abort', () => resolve())),
        ]);
        if (turn.signal.aborted) break;
      } else if ('say' in step) {
        turn.onText(typeof step.say === 'function' ? step.say(results) : step.say);
      } else {
        const tool = turn.tools.find((t) => t.name === step.tool);
        if (!tool) throw new Error(`The model asked for a tool that was not offered: ${step.tool}`);
        calls += 1;
        const input =
          typeof step.input === 'function'
            ? (step.input as (results: string[]) => unknown)(results)
            : step.input;
        const answer = await tool.run(input ?? {});
        if (typeof answer !== 'string') this.pictures.push(answer.picture);
        const text = answerText(answer);
        results.push(text);
        this.results.push(text);
      }
    }
    return { model: turn.model, usage: { calls, ...this.usage } };
  }
}

/** A one-page PDF with text, written by hand so no tool is needed to make it. */
export function pdf(lines: string[]) {
  const content = lines
    .map((text, i) => `BT /F1 11 Tf 1 0 0 1 72 ${760 - i * 18} Tm (${text}) Tj ET`)
    .join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}
