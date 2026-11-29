import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_ORG_ID } from '../src/core/config';
import { collectReports, renderReports } from '../src/modules/ai/reports';
import { aiFeedback } from '../src/modules/ai/tables';
import { ScriptedAi } from './fakes';
import { createTestApp, type TestApp } from './helpers';
import { createWorld, type World } from './world';

/**
 * The replies worth a second look (docs/ai-issues.md#how-a-report-reaches-the-register): a thumbs
 * down with what the person said was wrong, and the replies that went wrong by themselves, each
 * with what is needed to look into it.
 */
let t: TestApp;
let w: World;
const ai = new ScriptedAi();
const started = new Date();

beforeAll(async () => {
  t = await createTestApp({}, { ai });
  w = await createWorld(t);
}, 60_000);
afterAll(async () => {
  await t?.close();
});
afterEach(() => {
  expect(ai.pending).toBe(0);
});

const call = (...args: Parameters<World['call']>) => w.call(...args);
const ok = (res: Promise<{ status: number; body: any }>) => w.ok(res);
const newChat = async (as: string) =>
  (await ok(call('POST', '/ai/chats', as, { context: {} }))).id as string;
const send = (chatId: string, as: string, text: string) =>
  call('POST', `/ai/chats/${chatId}/messages`, as, { text });
const reports = () => collectReports(t.deps.db, DEFAULT_ORG_ID, started);
const TIMED_OUT = { reason: 'timeout', message: 'aborted' } as const;

describe('what a person says was wrong', () => {
  it('is kept with the thumbs down, stays when the thumb is pressed again, and goes when it changes', async () => {
    const chat = await newChat('designer');
    ai.reply({ say: 'I can’t check that.' });
    const { message } = (await send(chat, 'designer', 'What does the standard ask?')).body;
    const rate = (body: Record<string, unknown>) =>
      ok(call('POST', '/ai/feedback', 'designer', { messageId: message.id, ...body }));
    const commentNow = async () =>
      (await t.deps.db.select().from(aiFeedback).where(eq(aiFeedback.messageId, message.id)))[0]!
        .comment;

    // The thumb first, then the words, as the website sends them.
    await rate({ rating: 'down' });
    expect(await commentNow()).toBeNull();
    await rate({ rating: 'down', comment: 'It should have looked it up.' });
    expect(await commentNow()).toBe('It should have looked it up.');
    await rate({ rating: 'down' });
    expect(await commentNow()).toBe('It should have looked it up.');
    await rate({ rating: 'up' });
    expect(await commentNow()).toBeNull();
    // Left as a thumbs down, with its words, for the next test.
    await rate({ rating: 'down', comment: 'It should have looked it up.' });
  });
});

describe('the replies to look into', () => {
  it('are the ones with a thumbs down, with the question, the answer and what the person said', async () => {
    const [report] = await reports();
    expect(report).toMatchObject({
      reasons: ['thumbs_down'],
      role: 'design_engineer',
      comment: 'It should have looked it up.',
      asked: 'What does the standard ask?',
      answered: 'I can’t check that.',
      model: expect.any(String),
      promptVersion: expect.stringMatching(/^v1-/),
      outcome: 'completed',
    });
    // The person's name is not in a report: their role is enough to look into it.
    expect(JSON.stringify(report)).not.toContain('Dev Example');
  });

  it('are also the ones that failed, or whose look on the web failed or was cut short', async () => {
    const failing = await newChat('ops');
    ai.queue({ fail: 'upstream exploded' });
    expect((await send(failing, 'ops', 'Will this work?')).status).toBe(502);

    const brief = {
      question: 'What fatigue test must a spinal construct pass under ASTM F1717?',
      lookFor: ['the test, its cycles and its load'],
    };
    const lost = await newChat('aems');
    ai.web(
      { text: '', searches: ['spinal construct test'], cutOff: TIMED_OUT },
      { text: '', cutOff: TIMED_OUT },
    );
    ai.reply({ tool: 'ask_web', input: brief }, { say: 'The web could not be checked just now.' });
    await ok(send(lost, 'aems', 'Look it up'));

    const page = 'https://standards.example.org/spinal';
    const short = await newChat('pme');
    ai.web({
      text: `ANSWER\nA made-up standard asks for a fatigue test [${page}].\nFINDINGS\n- It runs to`,
      searches: ['spinal construct fatigue'],
      pages: [{ url: page, title: 'A made-up page', date: null, read: true }],
      cutOff: TIMED_OUT,
    });
    ai.reply({ tool: 'ask_web', input: brief }, { say: 'A fatigue test [S1], but cut short.' });
    await ok(send(short, 'pme', 'Look it up'));

    const all = await reports();
    const by = (reason: string) => all.filter((r) => r.reasons.includes(reason as never));
    expect(by('reply_failed')).toMatchObject([
      { role: 'rd_ops', asked: 'Will this work?', answered: '', outcome: 'error' },
    ]);
    expect(by('web_failed')).toMatchObject([
      {
        role: 'aems',
        asked: 'Look it up',
        tools: [{ tool: 'ask_web', allowed: true }],
        lookups: [
          { status: 'failed', question: brief.question, searches: ['spinal construct test'] },
        ],
      },
    ]);
    expect(by('web_cut_short')).toMatchObject([
      { role: 'pme', lookups: [{ status: 'partial', pages: 1 }] },
    ]);
    // A reply that went well and that nobody marked is not in the list.
    const fine = await newChat('qc');
    ai.reply({ say: 'All good.' });
    await ok(send(fine, 'qc', 'Hello'));
    expect((await reports()).length).toBe(all.length);
    // Nothing from before the day asked for.
    expect(await collectReports(t.deps.db, DEFAULT_ORG_ID, new Date(Date.now() + 60_000))).toEqual(
      [],
    );
  });

  it('are written as a page a person reads, which says where it belongs', async () => {
    const page = renderReports(await reports(), started, new Date());
    expect(page).toMatch(/^# Replies to look into/);
    expect(page).toContain('**What the person said was wrong:** It should have looked it up.');
    expect(page).toContain('> What does the standard ask?');
    expect(page).toContain('a web lookup was cut short');
    expect(page).toContain('Keep it in `private/`');
    expect(renderReports([], started, new Date())).toContain('0 replies');
  });
});
