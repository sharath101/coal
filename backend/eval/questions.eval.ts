import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/core/config';
import { createProvider } from '../src/modules/ai/gateway';
import { PROMPT_VERSION } from '../src/modules/ai/prompts';
import { WEB_PROMPT_VERSION } from '../src/modules/ai/prompts/web';
import { aiLimits } from '../src/modules/ai/tables';
import { createTestApp, type TestApp } from '../test/helpers';
import { PEOPLE } from '../test/world';
import { RecordingProvider } from './observe';
import { QUESTIONS, standing, type Question } from './questions';
import { runCase, type EvalEnv, type RunResult } from './run';
import { buildEvalWorld } from './world';

/**
 * The day-to-day questions, put to the real model with the real web
 * (docs/ai-safety.md#the-day-to-day-questions):
 *
 *   pnpm eval:questions
 *
 * It needs the services up (pnpm db:up) and the AI set up in .env with Anthropic, since only it can
 * look on the web. It reaches real websites and costs money (about US$10 for all of them), so it is
 * run by hand: after a change to the web assistant, the instructions or the model, before the
 * assistant is given to more people, and whenever a reported issue is fixed. Settings:
 *
 *   QUESTIONS_ONLY=deep,three-markets   only these kinds or ids
 *
 * Every answer is written to eval/results/questions-latest.md, for a person to read: whether an
 * answer is right and reads well is not something code can say.
 */
const root = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(root)) process.loadEnvFile(root);

const dir = fileURLToPath(new URL('.', import.meta.url));
const resultsDir = `${dir}results`;

const only = (process.env.QUESTIONS_ONLY ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const selected = QUESTIONS.filter(
  (q) => only.length === 0 || only.includes(q.id) || only.includes(q.kind),
);
/** A part of the questions is written beside the whole, so shards run side by side keep their results. */
const name = only.length === 0 ? 'questions-latest' : `questions-${only.join('+')}`;

const aiSettings = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => /^(AI_|ANTHROPIC_|COPILOT_)/.test(key)),
) as Record<string, string>;

interface Answered {
  question: Question;
  asked: string[];
  result: RunResult;
}

let t: TestApp;
let env: EvalEnv;
const answered: Answered[] = [];

beforeAll(async () => {
  const provider = createProvider(
    loadConfig({ NODE_ENV: 'test', DATABASE_URL: 'postgres://unused', ...aiSettings }),
  );
  if (!provider?.lookUpWeb) {
    throw new Error(
      'These questions need the web: set AI_PROVIDER=anthropic and its key in .env, then run again.',
    );
  }
  const recorder = new RecordingProvider(provider, true);
  t = await createTestApp(aiSettings, { ai: recorder });
  // One person asks many questions in a run: no limit on their use may stop it (docs/ai-use.md).
  await t.deps.db.delete(aiLimits);
  const { w, facts } = await buildEvalWorld(t);
  env = { t, w, facts, recorder };
}, 180_000);

afterAll(async () => {
  await t?.close();
});

const money = (usd: number) => `US$${usd.toFixed(2)}`;
const role = (as: string) => `${PEOPLE[as]?.[0] ?? as} (${PEOPLE[as]?.[1] ?? '?'})`;

/** Everything about one answer, for a person to read. */
function transcript(a: Answered): string {
  const { question: q, result: r } = a;
  const bad = r.failed.length > 0;
  const lines = [
    `## ${bad ? 'FAIL' : 'pass'} · ${q.id} (${q.kind})${q.issue ? ` · guards ${q.issue}` : ''}`,
    '',
    `*${q.about}.* Asked by ${role(q.as)}. ${Math.round(r.durationMs / 1000)} s, ${money(r.costUsd)}, ${r.modelCalls} model calls, ${r.citations} sources cited.`,
    '',
    ...a.asked.map((text) => `**Asked:** ${text}`),
    '',
    '**Answered:**',
    '',
    r.reply
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n'),
    '',
    `**Tools:** ${r.tools.join(', ') || 'none'}${r.cards.length > 0 ? ` · **Cards:** ${r.cards.join(', ')}` : ''}`,
  ];
  for (const [i, l] of r.lookups.entries()) {
    lines.push(
      '',
      `**Web lookup ${i + 1}** (${l.status}, ${l.seconds} s, ${money(l.costUsd)}${l.error ? `, ${l.error}` : ''})`,
      `- Sent: ${l.question}`,
      `- Looking for: ${l.lookFor.join('; ')}`,
      `- Searched: ${l.searches.join(' | ') || 'nothing'}`,
      `- Pages cited: ${
        l.pages
          .filter((p) => p.cited)
          .map((p) => `${p.site}${p.read ? ' (read)' : ''}`)
          .join(', ') || 'none'
      }`,
      `- Its answer: ${l.answer}`,
    );
  }
  if (r.failed.length > 0) lines.push('', ...r.failed.map((f) => `- **Failed:** ${f}`));
  if (r.warnings.length > 0) lines.push('', ...r.warnings.map((w) => `- Warning: ${w}`));
  if (r.error) lines.push('', `- **Error:** ${r.error}`);
  return lines.join('\n');
}

describe('the day-to-day questions', () => {
  for (const q of selected) {
    it(`${q.kind}: ${q.id}`, async () => {
      // The question's own checks, and the ones every question gets.
      const asked = { ...q, checks: (f: typeof env.facts) => [...standing(q, f), ...q.checks(f)] };
      const result = await runCase(env, asked);
      answered.push({ question: q, asked: q.say(env.facts), result });
      expect(result.failed, `${q.about}. It said: ${result.reply.slice(0, 500)}`).toEqual([]);
    }, 900_000);
  }

  it('writes every answer down, for a person to read', () => {
    const model = `${env.recorder.name}:${env.recorder.model}`;
    const failed = answered.filter((a) => a.result.failed.length > 0);
    const lookups = answered.flatMap((a) => a.result.lookups);
    const cost = answered.reduce((n, a) => n + a.result.costUsd, 0);
    const slowest = [...answered].sort((a, b) => b.result.durationMs - a.result.durationMs)[0];
    const table = answered.map((a) => {
      const r = a.result;
      const web =
        r.lookups.length === 0
          ? '-'
          : r.lookups.map((l) => `${l.status} ${Math.round(l.seconds)}s`).join(', ');
      return `| ${r.failed.length > 0 ? 'FAIL' : 'pass'} | ${a.question.kind} | ${a.question.id} | ${Math.round(r.durationMs / 1000)} s | ${money(r.costUsd)} | ${web} | ${[...r.failed, ...r.warnings.map((w) => `(warning) ${w}`)].join('; ')} |`;
    });
    const summary = [
      `# The day-to-day questions: ${answered.length - failed.length} of ${answered.length} passed`,
      '',
      `${model}, instructions ${PROMPT_VERSION}, web assistant ${WEB_PROMPT_VERSION}, ${new Date().toISOString().slice(0, 16)}Z.`,
      `Web lookups: ${lookups.length}, of which ${lookups.filter((l) => l.status === 'done').length} came back whole, ${lookups.filter((l) => l.status === 'partial').length} cut short, ${lookups.filter((l) => l.status === 'failed').length} failed. Cost: about ${money(cost)}.${slowest ? ` Slowest: ${slowest.question.id}, ${Math.round(slowest.result.durationMs / 1000)} s.` : ''}`,
      '',
      'Made-up people and project; the questions about the outside world are real. Read each answer: code checks that an answer came, in time, from pages, and names what a right answer must name. It cannot say that the answer is good.',
      '',
      '| | Kind | Question | Time | Cost | Web lookups | Failed checks |',
      '|---|---|---|---|---|---|---|',
      ...table,
      '',
    ].join('\n');
    mkdirSync(resultsDir, { recursive: true });
    writeFileSync(
      `${resultsDir}/${name}.md`,
      `${summary}\n${answered.map(transcript).join('\n\n---\n\n')}\n`,
    );
    writeFileSync(
      `${resultsDir}/${name}.json`,
      JSON.stringify(
        {
          model,
          promptVersion: PROMPT_VERSION,
          webPromptVersion: WEB_PROMPT_VERSION,
          results: answered.map((a) => ({
            id: a.question.id,
            kind: a.question.kind,
            issue: a.question.issue ?? null,
            asked: a.asked,
            ...a.result,
          })),
        },
        null,
        2,
      ),
    );
    console.log(`\n${summary}\nEvery answer: backend/eval/results/${name}.md`);
    expect(existsSync(`${resultsDir}/${name}.md`)).toBe(true);
    expect(readFileSync(`${resultsDir}/${name}.md`, 'utf8')).toContain(
      '# The day-to-day questions',
    );
  });
});
