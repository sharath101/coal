import {
  PAPER_FITS,
  RESEARCH_GROUNDS,
  STUDY_KINDS,
  numbersMissing,
  quoteFound,
  type Certainty,
  type ResearchTally,
} from '@coal/shared';
import { z } from 'zod';
import type { AppConfig } from '../../core/config';
import { costOf } from '../ai/pricing';
import {
  CHECK,
  FIX,
  JUDGE,
  JUDGE_AGAIN,
  READ,
  UNDERSTAND,
  WRITE,
  checkPrompt,
  fixPrompt,
  judgePrompt,
  readPrompt,
  understandPrompt,
  writePrompt,
  type AskedFor,
  type PaperForWriter,
} from '../ai/prompts/research';
import type { AiProvider, ShapedAsk, TurnUsage } from '../ai/provider';

/**
 * The stages of a research that ask a model (docs/research.md#how-coal-finds-the-best-papers).
 * Each is one call that answers in a fixed shape, with no tools, and COAL's code checks what comes
 * back: a model's answer is never taken further because it looks right.
 */

type Effort = ShapedAsk['effort'];

/** The provider can answer in a fixed shape, which every stage needs. */
export type ShapedProvider = AiProvider & Required<Pick<AiProvider, 'shaped'>>;

export const canShape = (provider: AiProvider | null): provider is ShapedProvider =>
  !!provider?.shaped;

const schemaOf = (schema: z.ZodType): Record<string, unknown> => {
  const { $schema: _schema, ...rest } = z.toJSONSchema(schema, { io: 'output' }) as Record<
    string,
    unknown
  >;
  return rest;
};

/** Asks a model for data, checks its shape, asks once more if it is wrong, and adds up the cost. */
export class Asker {
  /** What was used, by model: a research uses a strong one and a small one. */
  readonly used = new Map<string, Required<Pick<TurnUsage, 'cacheReadTokens'>> & TurnUsage>();

  constructor(
    private readonly provider: ShapedProvider,
    private readonly models: AppConfig['ai']['models'],
    readonly signal: AbortSignal,
    private readonly timeoutMs = 180_000,
  ) {}

  async ask<T extends z.ZodType>(
    name: string,
    args: { system: string; prompt: string; answer: T; effort: Effort; small?: boolean },
  ): Promise<z.infer<T> | null> {
    const model = this.models[args.small ? 'research_judge' : 'research'];
    for (let attempt = 1; attempt <= 2; attempt++) {
      this.signal.throwIfAborted();
      try {
        const out = await this.provider.shaped({
          name,
          model,
          system: args.system,
          prompt: args.prompt,
          schema: schemaOf(args.answer),
          effort: args.effort,
          signal: this.signal,
          timeoutMs: this.timeoutMs,
        });
        this.count(model, out.usage);
        const checked = args.answer.safeParse(out.value);
        if (checked.success) return checked.data;
      } catch (error) {
        this.signal.throwIfAborted();
        if (attempt === 2) throw error;
      }
    }
    return null;
  }

  private count(model: string, usage: TurnUsage) {
    const held = this.used.get(model) ?? {
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
    };
    this.used.set(model, {
      calls: held.calls + usage.calls,
      inputTokens: held.inputTokens + usage.inputTokens,
      outputTokens: held.outputTokens + usage.outputTokens,
      cacheReadTokens: held.cacheReadTokens + (usage.cacheReadTokens ?? 0),
    });
  }

  costUsd(): number {
    return [...this.used].reduce(
      (sum, [model, u]) => sum + costOf(model, u.inputTokens, u.outputTokens, u),
      0,
    );
  }
}

const oneLine = (text: string, max: number) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length <= max ? line : `${line.slice(0, max - 1).trimEnd()}…`;
};
const lines = (all: string[], count: number, max: number) =>
  [...new Set(all.map((t) => oneLine(t, max)).filter(Boolean))].slice(0, count);

// 1. Understand

const Understanding = z.object({
  about: z.enum(['papers', 'products', 'problems', 'other']),
  tooWide: z.boolean(),
  askBack: z.string(),
  options: z.array(z.string()),
  question: z.string(),
  compares: z.boolean(),
  sides: z.array(z.string()),
  groups: z.array(z.string()),
  ground: z.enum(RESEARCH_GROUNDS),
  wanted: z.string(),
  thing: z.array(z.string()),
  against: z.array(z.string()),
  result: z.array(z.string()),
  setting: z.array(z.string()),
  searches: z.array(z.string()),
  since: z.number().int().nullable(),
});

/** A question COAL knows how to research: what is asked, and every name to search it by. */
export interface Understood extends AskedFor {
  ground: (typeof RESEARCH_GROUNDS)[number];
  searches: string[];
  since: number | null;
}

export type Understanding =
  | { kind: 'papers'; understood: Understood }
  | { kind: 'tooWide'; askBack: string; options: string[] }
  | { kind: 'products' | 'problems' | 'other' };

export async function understand(
  asker: Asker,
  input: { today: string; asked: string; earlier: string[] },
): Promise<Understanding | null> {
  const plan = await asker.ask('understand', {
    system: UNDERSTAND,
    prompt: understandPrompt(input),
    answer: Understanding,
    effort: 'medium',
  });
  if (!plan) return null;
  if (plan.about !== 'papers') return { kind: plan.about };
  const options = lines(plan.options, 3, 160);
  if (plan.tooWide && options.length >= 2) {
    return {
      kind: 'tooWide',
      askBack: oneLine(plan.askBack, 300) || 'What would you like to know about it?',
      options,
    };
  }
  const year = Number(input.today.slice(0, 4));
  const thing = lines(plan.thing, 10, 60);
  if (thing.length === 0) return { kind: 'other' };
  const sides = lines(plan.sides, 4, 60);
  const groups = lines(plan.groups, 4, 60);
  return {
    kind: 'papers',
    understood: {
      question: oneLine(plan.question, 300) || oneLine(input.asked, 300),
      compares: plan.compares,
      // One possible answer is no choice.
      sides: sides.length >= 2 ? sides : [],
      groups: groups.length >= 2 ? groups : [],
      ground: plan.ground,
      wanted: oneLine(plan.wanted, 300),
      thing,
      against: lines(plan.against, 10, 60),
      result: lines(plan.result, 10, 60),
      setting: lines(plan.setting, 10, 60),
      searches: lines(plan.searches, 4, 120),
      since: plan.since && plan.since >= 1950 && plan.since <= year ? plan.since : null,
    },
  };
}

// 2. Judge

const UNCLEAR = 'unclear';
/** One of these, copied exactly, or `unclear`. */
const oneOf = (labels: string[]) => z.enum([UNCLEAR, ...labels]);
const labelOf = (label: string) => (label === UNCLEAR ? null : label);
const sizeOf = (size: number) => (size > 0 && size < 100_000_000 ? Math.round(size) : null);

export interface Judgement {
  fit: (typeof PAPER_FITS)[number];
  study: (typeof STUDY_KINDS)[number];
  direct: boolean;
  side: string | null;
  group: string | null;
  size: number | null;
  says: string;
}

interface ToJudge {
  id: string;
  title: string;
  year: number | null;
  journal: string;
  abstract: string;
}

const PER_CALL = { quick: 20, again: 12 };
const AT_ONCE = 8;

/** Runs `work` over the items, so many at a time, keeping their order. */
export async function pool<T, R>(
  items: readonly T[],
  atOnce: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array<R>(items.length);
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const at = next++;
      out[at] = await work(items[at] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, lane));
  return out;
}

/**
 * Reads the title and summary of every paper against the question. A paper the model left out, or a
 * batch that failed, has no judgement and is not used: better a gap than a guess.
 */
export async function judge(
  asker: Asker,
  asked: AskedFor,
  papers: readonly ToJudge[],
  /** The second, closer look by the strong model at the papers the answer is counted from. */
  again = false,
): Promise<Map<string, Judgement>> {
  const Rows = z.object({
    papers: z.array(
      z.object({
        n: z.number().int(),
        fit: z.enum(PAPER_FITS),
        study: z.enum(STUDY_KINDS),
        direct: z.boolean(),
        side: oneOf(asked.sides),
        // Only the closer look sorts the kinds of case.
        group: oneOf(again ? asked.groups : []),
        size: z.number(),
        says: z.string(),
      }),
    ),
  });
  const each = again ? PER_CALL.again : PER_CALL.quick;
  const batches: ToJudge[][] = [];
  for (let i = 0; i < papers.length; i += each) batches.push(papers.slice(i, i + each));
  const judged = new Map<string, Judgement>();
  let failed = 0;
  await pool(batches, AT_ONCE, async (batch) => {
    const answer = await asker
      .ask(again ? 'judge again' : 'judge', {
        system: again ? JUDGE_AGAIN : JUDGE,
        prompt: judgePrompt(
          asked,
          batch.map((p, i) => ({ n: i + 1, ...p })),
        ),
        answer: Rows,
        effort: 'low',
        small: !again,
      })
      .catch((error: unknown) => {
        asker.signal.throwIfAborted();
        failed += 1;
        if (failed === batches.length) throw error;
        return null;
      });
    for (const row of answer?.papers ?? []) {
      const paper = batch[row.n - 1];
      if (!paper || judged.has(paper.id)) continue;
      judged.set(paper.id, {
        // Without a summary there is nothing to say it answers the question.
        fit: row.fit === 'answers' && !paper.abstract ? 'partly' : row.fit,
        study: row.study,
        direct: row.direct,
        side: labelOf(row.side),
        group: labelOf(row.group),
        size: sizeOf(row.size),
        says: oneLine(row.says, 300),
      });
    }
  });
  return judged;
}

// 3. Read

const NOTES = [
  'compared',
  'finding',
  'figures',
  'did',
  'measured',
  'implants',
  'where',
  'limits',
  'paidBy',
] as const;
type NoteKey = (typeof NOTES)[number];
const NOTE_LENGTH: Record<NoteKey, number> = {
  compared: 220,
  finding: 360,
  figures: 80,
  did: 500,
  measured: 360,
  implants: 300,
  where: 120,
  limits: 400,
  paidBy: 300,
};

export interface ReadPaper extends Omit<Judgement, 'fit' | 'says' | 'group'> {
  fit: 'answers' | 'partly' | 'no';
  notes: Record<NoteKey, string> & { quotes: string[] };
}

/**
 * Notes on one paper. Every figure in them must stand in the paper, and every quote must be its own
 * words: notes that fail are asked for once more with what was wrong, and what still fails is left
 * out. Null when the paper turns out to give no result that can be shown.
 */
export async function readPaper(
  asker: Asker,
  asked: AskedFor,
  paper: { title: string; journal: string; year: number | null; text: string; whole: boolean },
): Promise<ReadPaper | null> {
  const Notes = z.object({
    fit: z.enum(['answers', 'partly', 'no']),
    study: z.enum(STUDY_KINDS),
    direct: z.boolean(),
    side: oneOf(asked.sides),
    size: z.number(),
    compared: z.string(),
    finding: z.string(),
    figures: z.string(),
    did: z.string(),
    measured: z.string(),
    implants: z.string(),
    where: z.string(),
    limits: z.string(),
    paidBy: z.string(),
    quotes: z.array(z.string()),
  });
  const source = `${paper.title}\n${paper.year ?? ''}\n${paper.text}`;
  const problemsOf = (n: z.infer<typeof Notes>) => ({
    numbers: NOTES.flatMap((key) => {
      const missing = numbersMissing(n[key], [source]);
      return missing.length > 0 ? [{ key, missing }] : [];
    }),
    quotes: n.quotes.filter((q) => q.trim() && !quoteFound(q, source)),
  });
  const ask = (problems: string[]) =>
    asker.ask('read', {
      system: READ,
      prompt: readPrompt(asked, paper, problems),
      answer: Notes,
      effort: 'low',
    });
  let notes = await ask([]);
  if (!notes) return null;
  let wrong = problemsOf(notes);
  const quoted = () => notes!.quotes.length - wrong.quotes.length > 0;
  if (notes.fit !== 'no' && (wrong.numbers.length > 0 || !quoted())) {
    const second = await ask([
      ...wrong.numbers.map(
        (p) => `"${p.key}" gives ${p.missing.join(', ')}, which the text does not hold.`,
      ),
      ...wrong.quotes.map(
        (q) => `This quote is not in the text word for word: "${oneLine(q, 200)}"`,
      ),
      ...(notes.quotes.length === 0 ? ['There is no quote for the result.'] : []),
    ]);
    if (second) {
      notes = second;
      wrong = problemsOf(second);
    }
  }
  const failed = new Set<string>(wrong.numbers.map((p) => p.key));
  const kept = Object.fromEntries(
    NOTES.map((key) => [key, failed.has(key) ? '' : oneLine(notes[key], NOTE_LENGTH[key])]),
  ) as Record<NoteKey, string>;
  if (notes.fit !== 'no' && !kept.finding) return null;
  return {
    fit: notes.fit,
    study: notes.study,
    direct: notes.direct,
    side: labelOf(notes.side),
    size: sizeOf(notes.size),
    notes: {
      ...kept,
      quotes: notes.quotes
        .filter((q) => q.trim() && !wrong.quotes.includes(q))
        .map((q) => oneLine(q, 600))
        .slice(0, 3),
    },
  };
}

// 4 and 5. Write, then check

const Statement = z.object({ text: z.string(), papers: z.array(z.number().int()) });
type Statement = z.infer<typeof Statement>;
const Draft = z.object({
  verdict: z.string(),
  answer: z.array(Statement),
  certaintyWhy: z.string(),
  papers: z.array(z.object({ n: z.number().int(), different: z.string() })),
  disagreement: z.array(Statement),
  product: z.array(Statement),
  unsettled: z.array(Statement),
});

export interface Written {
  verdict: string;
  certaintyWhy: string;
  answer: Statement[];
  disagreement: Statement[];
  product: Statement[];
  unsettled: Statement[];
  /** By the number of the paper. */
  different: Map<number, string>;
  takenOut: number;
}

export interface ToWrite {
  asked: AskedFor;
  papers: PaperForWriter[];
  /** What each paper's own text is, by number: a figure must stand in a paper it rests on. */
  texts: Map<number, string>;
  tally: ResearchTally | null;
  certainty: Certainty;
  others: { title: string; year: number | null; side: string | null; says: string }[];
  reviews: { of: number; sides: { side: string; count: number }[] };
}

const PARTS = ['answer', 'disagreement', 'product', 'unsettled'] as const;
const MOST: Record<(typeof PARTS)[number], number> = {
  answer: 3,
  disagreement: 2,
  product: 3,
  unsettled: 3,
};

/** Writes the report from the notes, and hands on only what passed the checks. */
export async function writeReport(
  asker: Asker,
  input: ToWrite,
  onChecking: () => Promise<void> = async () => {},
): Promise<Written | null> {
  const draft = await asker.ask('write', {
    system: WRITE,
    prompt: writePrompt(input),
    answer: Draft,
    effort: 'medium',
  });
  if (!draft) return null;
  await onChecking();

  // Every statement of the report, by an id, so that one rule checks them all.
  const known = new Set(input.papers.map((p) => p.n));
  const statements = new Map<string, Statement>();
  const put = (id: string, s: Statement) => {
    const text = oneLine(s.text.replace(/\s*\[\d+(?:\s*,\s*\d+)*\]/g, ''), 500);
    if (text)
      statements.set(id, { text, papers: [...new Set(s.papers)].filter((n) => known.has(n)) });
  };
  for (const part of PARTS) {
    draft[part].slice(0, MOST[part]).forEach((s, i) => put(`${part}-${i + 1}`, s));
  }
  const all = [...known];
  put('why', { text: draft.certaintyWhy, papers: all });
  for (const p of draft.papers) {
    if (known.has(p.n)) put(`different-${p.n}`, { text: p.different, papers: all });
  }

  const counts = countsText(input);
  /** What code can see is wrong: a figure its papers do not hold, or no paper behind it. */
  const seen = (id: string, s: Statement): string | null => {
    const texts = s.papers.map((n) => input.texts.get(n) ?? '');
    const missing = numbersMissing(s.text, [...texts, counts]);
    if (missing.length > 0) return `${missing.join(', ')} is in none of its papers.`;
    const aboutCount =
      numbersMissing(s.text, [counts]).length === 0 &&
      /\d|\b(?:three|four|five|six|seven|eight|nine|ten|most|none|few|all)\b/i.test(s.text);
    return s.papers.length === 0 && !aboutCount ? 'It names no paper it rests on.' : null;
  };
  const check = async (some: [string, Statement][]) => {
    const failed = new Map<string, string>();
    for (const [id, s] of some) {
      const why = seen(id, s);
      if (why) failed.set(id, why);
    }
    const rest = some.filter(([id]) => !failed.has(id));
    if (rest.length > 0) {
      const read = await asker.ask('check', {
        system: CHECK,
        prompt: checkPrompt({
          statements: rest.map(([id, s]) => ({ id, ...s })),
          papers: input.papers,
          tally: input.tally,
        }),
        answer: z.object({ failed: z.array(z.object({ id: z.string(), why: z.string() })) }),
        effort: 'low',
      });
      // A check that gave no answer passes nothing.
      if (!read) for (const [id] of rest) failed.set(id, 'It could not be checked.');
      for (const f of read?.failed ?? []) {
        const id = f.id.replace(/[[\]]/g, '').trim();
        if (statements.has(id)) failed.set(id, oneLine(f.why, 300));
      }
    }
    return failed;
  };

  let failed = await check([...statements]);
  if (failed.size > 0) {
    const fixed = await asker.ask('fix', {
      system: FIX,
      prompt: fixPrompt({
        asked: input.asked,
        papers: input.papers,
        tally: input.tally,
        failed: [...failed].map(([id, why]) => ({ id, ...statements.get(id)!, why })),
      }),
      answer: z.object({ statements: z.array(Statement.extend({ id: z.string() })) }),
      effort: 'low',
    });
    const again: [string, Statement][] = [];
    for (const s of fixed?.statements ?? []) {
      const id = s.id.replace(/[[\]]/g, '').trim();
      if (!failed.has(id) || !s.text.trim()) continue;
      put(id, s);
      again.push([id, statements.get(id)!]);
      failed.delete(id);
    }
    if (again.length > 0) failed = new Map([...failed, ...(await check(again))]);
  }
  for (const id of failed.keys()) statements.delete(id);

  const of = (part: string) =>
    [...statements].flatMap(([id, s]) => (id.startsWith(`${part}-`) ? [s] : []));
  const verdict = oneLine(draft.verdict, 80).replace(/[.!]$/, '');
  return {
    verdict: numbersMissing(verdict, [counts]).length === 0 ? verdict : '',
    certaintyWhy: statements.get('why')?.text ?? '',
    answer: of('answer'),
    disagreement: of('disagreement'),
    product: of('product'),
    unsettled: of('unsettled'),
    different: new Map(
      [...statements].flatMap(([id, s]) => {
        const n = /^different-(\d+)$/.exec(id)?.[1];
        return n ? [[Number(n), s.text] as const] : [];
      }),
    ),
    takenOut: failed.size,
  };
}

/** The numbers a statement may give without a paper: COAL's own counts, and the years of the papers. */
function countsText(input: ToWrite): string {
  const { tally, reviews } = input;
  return [
    tally?.of,
    ...(tally?.sides.map((s) => s.count) ?? []),
    ...(tally?.groups.flatMap((g) => [g.of, ...g.sides.map((s) => s.count)]) ?? []),
    reviews.of,
    ...reviews.sides.map((s) => s.count),
    input.papers.length,
    ...input.papers.map((p) => p.year),
  ]
    .filter((n) => n !== null && n !== undefined)
    .join(' ');
}
