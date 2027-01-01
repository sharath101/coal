import { BRIDGE_VERSION, MAX_MESSAGE_LETTERS, SAMPLE_DESIGNS } from '@coal/shared';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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

/** An M6 stud, with other words for some of its sizes. */
const stud = (change: Record<string, object> = {}, onlyMark?: true) => {
  const { sizes, steps } = SAMPLE_DESIGNS.find((s) => s.key === 'stud')!.recipe;
  const own = { source: 'proposed', from: 'a usual size' };
  return {
    tool: 'propose_design',
    input: {
      title: 'A stud',
      sizes: sizes.map((s) => ({ ...s, ...own, ...change[s.name] })),
      steps: steps.map((s) => (s.do === 'thread' ? { ...s, onlyMark } : s)),
    },
  };
};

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
    await send('Please make it in another way', { bridge: BRIDGE_VERSION });
    const { result } = JSON.parse(ai.results.at(-1)!);
    expect(result.part).toMatchObject({ builtInSolidWorks: false, refusedBySolidWorks: WHAT });
    // With the message itself it hears that there is something to read. It used to hear that Build works.
    const { prompt } = ai.turns.at(-1)!;
    expect(prompt).toContain('SolidWorks could not make what was proposed last: read_design tells');
    expect(prompt).not.toMatch(/Build works|came out wrong/);
  });

  it('is no word of the designer’s: no number in it is given by them, and no wish for a mark is theirs', async () => {
    ai.reply(stud(), { say: 'The stud is ready.' });
    await send('An M6 stud');
    // As a later step may be called by whoever made it.
    await ok(refuse('designer', 1, 'It breaks “Wall 33.5, thread only marked”, a later step.'));
    const before = ai.results.length;
    const wall = { Length: { value: 33.5, source: 'given', from: '' } };
    ai.queue({ tool: 'read_design' }, stud(wall), stud({ Length: { value: 33.5 } }, true), {
      say: 'I made it a little longer.',
    });
    await send('SolidWorks could not make it. See what it said, and put it right.');
    const [seen, given, marked] = ai.results.slice(before);
    expect(JSON.parse(seen!).result.part.refusedBySolidWorks).toContain('Wall 33.5');
    expect(JSON.parse(given!).result.problems).toMatchObject([{ code: 'untrue_source' }]);
    expect(marked).toContain('COAL finds no wish for that');
  });
});

describe('a size they typed, and COAL could not make the part with', () => {
  it('is what they want, and no more: the assistant hears itself what COAL says of it', async () => {
    ai.reply(stud(), { say: 'The stud is ready.' });
    await send('An M6 stud');
    const before = ai.results.length;
    const bevel = (value: number) => stud({ 'End bevel': { value, source: 'given', from: '' } });
    ai.queue(bevel(4), bevel(3), stud({ 'End bevel': { value: 3 } }), {
      say: 'A bevel of 4 is too large for this end, so I made it 3.',
    });
    // As the page writes it for them.
    await send(
      'I want this changed: End bevel 4. COAL could not make that part. Please make it work.',
    );
    const [refused, given, own] = ai.results.slice(before).map((r) => JSON.parse(r).result);
    expect(refused.problems).toMatchObject([{ code: 'bevel', detail: expect.stringContaining('3 mm') }]); // prettier-ignore
    // That number is COAL's: sent as theirs, it would stand as if they had settled it.
    expect(given.problems).toMatchObject([{ code: 'untrue_source' }]);
    expect(own).toMatchObject({ saved: true, proposal: 2 });
  });
});

describe('a part that a newer one took the place of while COAL was making it', () => {
  it('is told as that, and never as one that can’t be built', async () => {
    let finish = () => {};
    t.designs.wait = new Promise<void>((done) => (finish = done));
    const before = t.designs.asked.length;
    ai.reply({ tool: 'propose_design', input: asProposed() }, { say: 'Another one was made.' });
    const reply = send('A plate with four holes');
    await vi.waitFor(() => expect(t.designs.asked.length).toBe(before + 1));
    // Beside the chat, by the designer or by a colleague.
    await ok(call('POST', `/designs/${design}/proposals`, 'designer', { kind: 'part', ...asProposed() })); // prettier-ignore
    finish();
    const { message } = await reply;
    const done = message.parts.flatMap((p: { items?: { label: string }[] }) => p.items ?? []);
    expect(done).toMatchObject([{ label: 'A newer part was made meanwhile' }]);
    expect(JSON.parse(ai.results.at(-1)!).result.problems).toMatchObject([{ code: 'overtaken' }]);
  });
});

describe('a size that they change while the assistant is still answering', () => {
  const told = (result: string) => JSON.parse(result).result;
  /** The plain plate, with other numbers for some of its sizes. */
  const plateOf = (values: Record<string, number>, more: object = {}) => {
    const { sizes, ...part } = asProposed();
    const input = { ...part, sizes: sizes.map((s) => (s.name in values ? { ...s, value: values[s.name] } : s)), ...more }; // prettier-ignore
    return { tool: 'propose_design', input };
  };
  /** They type another number over a size of the part they see, and press Update the part. */
  const type = async (name: string, value: number) => {
    const { part } = await read();
    const sizes = part.sizes.map((s: { name: string }) => (s.name === name ? { ...s, value } : s));
    const body = { kind: 'part', title: part.title, steps: part.steps, from: part.number, sizes };
    return ok(call('POST', `/designs/${design}/proposals`, 'designer', body));
  };
  /** The number of the part that stands, and these sizes of it. */
  const stands = async (...names: string[]) => {
    const { part } = await read();
    return [part.number, ...names.map((n) => part.sizes.find((s: { name: string }) => s.name === n).value)]; // prettier-ignore
  };
  let isFirst = true;
  /** One reply: what the assistant does first, what they do meanwhile, and what it does then. */
  const reply = async (
    first: Parameters<ScriptedAi['reply']>,
    meanwhile: () => Promise<unknown>,
    then: Parameters<ScriptedAi['reply']>,
  ) => {
    let goOn = () => {};
    const hold = new Promise<void>((done) => (goOn = done));
    const [turns, before] = [ai.turns.length, ai.results.length];
    ai.queue(...first, { hold }, ...then, { say: 'It is ready.' });
    // The first one gives the chat its title.
    if (isFirst) ai.queue({ say: 'A plate' });
    isFirst = false;
    const answer = send('4 thick');
    await vi.waitFor(() =>
      expect([ai.turns.length, ai.results.length]).toEqual([turns + 1, before + first.length]),
    );
    await meanwhile();
    goOn();
    const { message } = await answer;
    const labels = message.parts.flatMap((p: { items?: { label: string }[] }) => p.items?.map((i) => i.label) ?? []); // prettier-ignore
    return { answers: ai.results.slice(before).map(told), labels };
  };
  const OVERTAKEN = { saved: false, problems: [{ code: 'overtaken' }] };
  beforeEach(async () => {
    isFirst = true;
    await ok(call('POST', `/designs/${design}/proposals`, 'designer', { kind: 'part', ...asProposed() })); // prettier-ignore
  });

  it('is not put back: the assistant hears of it, and makes its own change on the part that stands', async () => {
    // It had read the part, and thought about it for half a minute. What it sent put their length back, and nobody was told.
    const { answers, labels } = await reply([{ tool: 'read_design' }], () => type('Length', 45), [
      plateOf({ Thickness: 4 }),
      { tool: 'read_design' },
      plateOf({ Thickness: 4, Length: 45 }),
    ]);
    const [, refused, seen, made] = answers;
    expect(refused).toMatchObject(OVERTAKEN);
    expect(refused.problems[0].help).toMatch(/^Call read_design, and send the whole part as it is now, with your change in it/); // prettier-ignore
    expect(seen.part.proposal).toBe(2);
    expect(made).toMatchObject({ saved: true, proposal: 3 });
    expect(labels).toEqual([
      'Looked at the design',
      'A newer part was made meanwhile',
      'Looked at the design',
      'Drew “A plain plate”',
    ]);
    expect(await stands('Length', 'Thickness')).toEqual([3, 45, 4]);
  });

  it('is held to the last part that the reply has seen: when it began, or its own', async () => {
    // It didn't look at the design: then it goes by the one that stood when the message came.
    const first = await reply([], () => type('Length', 45), [plateOf({ Thickness: 4 })]);
    expect(first.answers).toMatchObject([OVERTAKEN]);
    expect(await stands('Length', 'Thickness')).toEqual([2, 45, 3]);
    // It made two itself, one after the other, and they changed the last one.
    const thick = (Thickness: number) => plateOf({ Length: 45, Thickness });
    const second = await reply([thick(4), thick(5)], () => type('Length', 50), [thick(6)]);
    expect(second.answers).toMatchObject([{ saved: true }, { saved: true, proposal: 4 }, OVERTAKEN]); // prettier-ignore
    expect(await stands('Length', 'Thickness')).toEqual([5, 50, 5]);
  });

  it('goes for the first part too: a colleague made one while the assistant was thinking about its own', async () => {
    design = (await ok(call('POST', `/projects/${project}/designs`, 'designer', { name: 'Knob' }))).id; // prettier-ignore
    const context = { projectId: project, designId: design };
    chat = (await ok(call('POST', '/ai/chats', 'designer', { context }))).id;
    const first = () => ok(call('POST', `/designs/${design}/proposals`, 'lead', { kind: 'part', ...asProposed() })); // prettier-ignore
    const { answers } = await reply([], first, [plateOf({ Thickness: 4 })]);
    expect(answers).toMatchObject([OVERTAKEN]);
  });

  it('holds up no change to the open part, and the model can’t say itself which part it has seen', async () => {
    const hole = {
      title: 'A hole',
      sizes: [{ name: 'Hole', value: 3, source: 'proposed', from: 'a usual size' }],
      steps: [{ do: 'hole', name: 'New hole', plane: 'XY', at: [[0, 0]], from: '=Hole', to: 0, diameter: '=Hole' }], // prettier-ignore
    };
    const change = { tool: 'propose_change', input: hole };
    const look = { tool: 'read_design' };
    const { answers } = await reply([look], () => type('Length', 45), [
      change,
      plateOf({ Thickness: 4 }, { from: 2, seen: 2 }),
      look,
      change,
      plateOf({ Thickness: 4, Length: 45 }),
    ]);
    const saved = (proposal: number) => ({ saved: true, proposal });
    expect(answers).toMatchObject([{}, saved(3), OVERTAKEN, {}, saved(4), saved(5)]);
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
