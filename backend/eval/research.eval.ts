import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/core/config';
import { createProvider } from '../src/modules/ai/gateway';
import { OutsideClient } from '../src/modules/research/connectors/client';
import { research } from '../src/modules/research/pipeline';
import { Asker, canShape, understand } from '../src/modules/research/stages';
import { RESEARCH_CASES, researchAsText, researchProblems } from './research-cases';

/**
 * The research exam, run by hand against the real model and the real paper databases
 * (docs/research.md#the-research-exam):
 *
 *   pnpm eval:research
 *
 * It asks ten questions with known answers in the literature. About US$0.45 and two minutes each,
 * several side by side. EVAL_ONLY=cages-that-sink,coated-screws for some. Read the reports it
 * writes to eval/results/research-latest.md: whether a VP would understand them is not a number.
 */
const root = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(root)) process.loadEnvFile(root);
const resultsDir = fileURLToPath(new URL('./results', import.meta.url));
const only = (process.env.EVAL_ONLY ?? '').split(',').filter(Boolean);
const cases = RESEARCH_CASES.filter((c) => only.length === 0 || only.includes(c.id));

const config = loadConfig({ ...process.env, NODE_ENV: 'test' });
const provider = createProvider(config);
const client = new OutsideClient(globalThis.fetch, config.research);
const reports = new Map<string, string>();
const lines: string[] = [];

afterAll(() => {
  mkdirSync(resultsDir, { recursive: true });
  const text = [
    '# The research exam',
    ...lines.sort(),
    ...cases.flatMap((c) => reports.get(c.id) ?? []),
  ].join('\n\n');
  const name = only.length > 0 ? `research-${only.join('+').slice(0, 80)}` : 'research-latest';
  writeFileSync(`${resultsDir}/${name}.md`, `${text}\n`);
});

describe.concurrent('the research exam', () => {
  it.each(cases)('$id', async (c) => {
    if (!canShape(provider)) throw new Error('The AI is not set up: set Anthropic in .env.');
    const started = Date.now();
    const asker = new Asker(provider, config.ai.models, AbortSignal.timeout(480_000));
    const read = await understand(asker, { today: '2026-12-24', asked: c.asked, earlier: [] });
    expect(read?.kind, 'the question was not read as one for papers').toBe('papers');
    if (read?.kind !== 'papers') return;
    const out = await research({
      asker,
      client,
      understood: read.understood,
      names: [],
      year: 2026,
      maxSearches: config.research.maxSearches,
    });
    const spent = { seconds: (Date.now() - started) / 1000, usd: asker.costUsd() };
    const problems = researchProblems(c, out, spent);
    lines.push(
      `- ${problems.length === 0 ? 'PASS' : 'FAIL'} ${c.id}: ${Math.round(spent.seconds)} s, US$${spent.usd.toFixed(2)}${problems.map((p) => `\n  - ${p}`).join('')}`,
    );
    reports.set(c.id, researchAsText(c, out));
    expect(problems).toEqual([]);
  });
});
