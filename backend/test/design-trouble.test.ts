import { MAX_MESSAGE_LETTERS, SAMPLE_DESIGNS } from '@coal/shared';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { aiRequests } from '../src/modules/ai/tables';
import { aiToolDefs } from '../src/modules/ai/tools';
import { ScriptedAi } from './fakes';
import { createTestApp, type TestApp } from './helpers';
import { createWorld, type World } from './world';

/**
 * What a designer is told when something goes wrong in a design's chat (docs/designs.md): a reply
 * whose time ran out, a part that SolidWorks refused, and a macro too long for the box. Each was
 * once met with silence (docs/ai-issues.md, R10 and R11).
 */
let t: TestApp;
let w: World;
let project: string;
let design: string;
let chat: string;
const ai = new ScriptedAi();

const call = (...args: Parameters<World['call']>) => w.call(...args);
const ok = (res: Promise<{ status: number; body: any }>) => w.ok(res);
const send = (text: string, more: object = {}, id = chat) =>
  ok(call('POST', `/ai/chats/${id}/messages`, 'designer', { text, ...more }));
const read = () => ok(call('GET', `/designs/${design}`, 'designer'));

beforeAll(async () => {
  t = await createTestApp({}, { ai });
  w = await createWorld(t);
  project = await w.go('Made-up plate');
});
afterAll(async () => {
  await t?.close();
});
beforeEach(async () => {
  design = (await ok(call('POST', `/projects/${project}/designs`, 'designer', { name: 'Plate' })))
    .id;
  const context = { projectId: project, designId: design };
  chat = (await ok(call('POST', '/ai/chats', 'designer', { context }))).id;
});
afterEach(() => {
  expect(ai.pending).toBe(0);
});

const plate = SAMPLE_DESIGNS[0]!.recipe;
/** The plain plate as the assistant would send it. */
const asProposed = () => ({
  title: 'A plain plate',
  steps: plate.steps,
  sizes: plate.sizes.map((s) => ({
    ...s,
    source: 'proposed',
    from: 'a usual size for a small plate',
  })),
});

describe('a reply whose time ran out (R10)', () => {
  const said = (message: { parts: { type: string; text?: string }[] }) =>
    message.parts.map((p) => p.text ?? '').join('');
  const logged = async (id = chat) =>
    (await t.deps.db.select().from(aiRequests).where(eq(aiRequests.chatId, id))).at(-1)!;

  it('says that nothing was made, and how to ask for it, instead of ending in silence', async () => {
    const refused = { ...asProposed(), sizes: [] };
    ai.queue({ tool: 'propose_design', input: refused }, { outOfTime: true }).queue({ say: 'A' });
    const { message } = await send('A curved cage with teeth, a window and a thread');
    expect(said(message)).toContain('I ran out of time before I had a part that can be built');
    // It wasn't the designer who stopped it.
    expect(message.stopped).toBe(false);
    const row = (await t.deps.db.select().from(aiRequests).where(eq(aiRequests.chatId, chat))).find(
      (r) => r.purpose === 'design',
    )!;
    // Found by whoever looks for replies that went wrong, and still counted as the designer's use.
    expect(row).toMatchObject({ outcome: 'error', errorCode: 'AI_OUT_OF_TIME' });
    expect(Number(row.costUsd)).toBeGreaterThan(0);
  });

  it('says that what it drew stands, after the words it had written', async () => {
    ai.queue(
      { tool: 'propose_design', input: asProposed() },
      { say: 'I’ve drafted the plate.' },
      { outOfTime: true },
    ).queue({ say: 'A' });
    const { message } = await send('A plate with four holes');
    expect(said(message)).toMatch(/^I’ve drafted the plate\.\n\nI ran out of time .*stands/s);
    expect((await read()).proposal).not.toBeNull();
  });

  it('says it in any other chat too', async () => {
    const other = (await ok(call('POST', '/ai/chats', 'designer', { context: {} }))).id;
    ai.queue({ outOfTime: true }).queue({ say: 'A' });
    const { message } = await send('What waits for me?', {}, other);
    expect(said(message)).toBe(
      'I ran out of time before I could finish this. Ask me again, for a little less at once.',
    );
    expect((await logged(other)).purpose).toBeDefined();
  });

  it('has the same time with the Web switch off as with it on', async () => {
    const times: number[] = [];
    ai.queue({ say: 'What is it for?' }).queue({ say: 'A' }).queue({ say: 'And what fits it?' });
    for (const web of [true, false]) {
      await send('A cage', { web });
      // The last one with tools: the first message also asks for a title.
      times.push(ai.turns.findLast((turn) => turn.tools.length > 0)!.timeoutMs);
    }
    expect(times[0]).toBeGreaterThanOrEqual(480_000);
    expect(times[1]).toBe(times[0]);
  });

  it('begins no new part when there is no time left to finish one', () => {
    const tool = aiToolDefs({ filling: false, design: true }).find(
      (d) => d.name === 'propose_design',
    )!;
    const refuse = (left: number) =>
      tool.refuse!({} as never, { chatId: chat, designId: design, drawn: 0, sent: 1, left, pictured: false }); // prettier-ignore
    expect(refuse(300_000)).toBeNull();
    expect(refuse(60_000)).toContain('Answer the designer now');
  });
});

describe('a part SolidWorks could not make (R11)', () => {
  const WHAT =
    '“Edge” came out wrong: it changed the volume by -10.19 mm3 and should change it by -11.';
  const refuse = (as: string, n = 1, what = WHAT) =>
    call('POST', `/designs/${design}/proposals/${n}/refused`, as, { what });
  const propose = async () => {
    ai.reply({ tool: 'propose_design', input: asProposed() }, { say: 'A plain plate.' });
    await send('A plate with four holes');
  };

  it('is kept with the part, by whom, until SolidWorks can make it', async () => {
    await propose();
    expect((await read()).part.refused).toBeNull();
    const told = await ok(refuse('designer'));
    expect(told.refused).toMatchObject({ what: WHAT, by: { name: 'Dev Example' } });
    expect((await read()).part.refused.what).toBe(WHAT);

    const facts = { sizeMm: { x: 60, y: 12, z: 3 }, volumeMm3: 2044.5 };
    const built = await ok(
      call('POST', `/designs/${design}/proposals/1/built`, 'designer', { facts }),
    );
    expect(built).toMatchObject({ refused: null, built: { differences: [] } });
  });

  it('is told only by someone who works on the design, about a part that is there', async () => {
    await propose();
    for (const as of ['pme', 'outsider']) expect((await refuse(as)).status, as).toBe(403);
    expect((await refuse('designer', 7)).status).toBe(404);
    expect((await refuse('designer', 1, '  ')).status).toBe(400);
    expect((await read()).part.refused).toBeNull();
  });

  it('is known to the assistant when it is asked to put it right', async () => {
    await propose();
    await ok(refuse('designer'));
    ai.queue({ tool: 'read_design' }, { say: 'I’ll round the outline instead.' });
    await send('Please make it in another way');
    const { result } = JSON.parse(ai.results.at(-1)!);
    expect(result.part).toMatchObject({ builtInSolidWorks: false, refusedBySolidWorks: WHAT });
  });
});

describe('a long macro or specification, pasted whole', () => {
  const macro = `Sub main()\n${'  part.AddSketchLine 0, 0, 14.5, 4\n'.repeat(400)}End Sub`;
  const whole = () => ai.turns.findLast((turn) => turn.tools.length > 0)!;

  it('reaches the assistant to its last line', async () => {
    expect(macro.length).toBeGreaterThan(12_000);
    ai.reply({ say: 'I’ve read it.' });
    await send(macro);
    expect(whole().prompt).toContain(macro);
  });

  it('is refused when it is longer than a message may be, and nothing of it is kept', async () => {
    const text = 'x'.repeat(MAX_MESSAGE_LETTERS + 1);
    const res = await call('POST', `/ai/chats/${chat}/messages`, 'designer', { text });
    expect(res.status).toBe(400);
    expect((await ok(call('GET', `/ai/chats/${chat}`, 'designer'))).messages).toEqual([]);
  });

  it('is not read again whole with every later message', async () => {
    ai.reply({ say: 'I’ve read it.' });
    await send(macro);
    const later = async (text: string) => {
      ai.queue({ say: 'Yes.' });
      await send(text);
      return whole().history.find((m) => m.text.startsWith('Sub main()'))!.text;
    };
    expect(await later('Make the bar thicker')).toBe(macro);
    expect(await later('And longer')).toBe(macro);
    const moved = await later('And rounder');
    expect(moved.length).toBeLessThan(5_000);
    expect(moved).toContain('the rest of this older message is left out');
  });
});

describe('a design nobody named', () => {
  /** A design started with one press, and the first thing asked for in it. */
  const asked = async (text: string, title: { say: string } | { fail: string }) => {
    const { id } = await ok(call('POST', `/projects/${project}/designs`, 'designer', {}));
    const context = { projectId: project, designId: id };
    const talk = (await ok(call('POST', '/ai/chats', 'designer', { context }))).id;
    ai.queue({ say: 'Here it is.' }).queue(title);
    await send(text, {}, talk);
    return (await ok(call('GET', `/designs/${id}`, 'designer'))).name;
  };

  it('is named after what is made in it, and no two of a project alike', async () => {
    const name = 'Curved cage, 30 mm';
    expect(await asked('A curved cage, 30 long', { say: name })).toBe(name);
    expect(await asked('Another curved cage', { say: name })).toBe(`${name} 2`);
    expect(ai.turns.at(-1)!.system).toContain('Name the part');
  });

  it('is called by its first words when no name could be made', async () => {
    expect(await asked('A knob for\n a screwdriver', { fail: 'busy' })).toBe(
      'A knob for a screwdriver',
    );
  });

  it('keeps the name a person gave it', async () => {
    ai.reply({ say: 'Here it is.' });
    await send('A curved cage');
    expect((await read()).name).toBe('Plate');
  });
});
