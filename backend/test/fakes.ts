import {
  SAMPLE_SHAPE,
  type PartShape,
  type RoundedAt,
  type SeenView,
  type SolidStep,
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
  /** What every part measures from end to end, and where its edges were rounded. */
  measures = { x: 60, y: 12, z: 3 };
  rounded: RoundedAt[] = [];
  /** What the next build answers instead of a part. */
  next: Extract<BuildResult, { ok: false }> | null = null;
  /** The parts it was given to read, as they came. */
  readonly given: string[] = [];
  /** Whether a part can be read. */
  readable = true;

  async read(step: Buffer, viewsOf: (shape: PartShape) => ViewToDraw[]): Promise<PartRead | null> {
    this.given.push(step.toString('utf8'));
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

  async build(steps: SolidStep[], look?: ViewFrom): Promise<BuildResult> {
    this.asked.push(steps);
    this.looks.push(look);
    const answer = this.next;
    this.next = null;
    return (
      answer ?? {
        ok: true,
        step: Buffer.from(`ISO-10303-21; fake part of ${steps.length} steps`),
        view: Buffer.from(`glTF fake part of ${steps.length} steps`),
        facts: { sizeMm: this.measures, volumeMm3: 2044.55, volumes: [], triangles: 620 },
        rounded: this.rounded,
        picture: look ? Buffer.from(`PNG fake picture of ${steps.length} steps`) : null,
      }
    );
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
