import { SAMPLE_DESIGNS, type OpenPart } from '@coal/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { unusedSizes, writtenSizes } from '../src/modules/ai/picture-sizes';
import { openPartText } from '../src/modules/ai/prompts/design';
import { ScriptedAi } from './fakes';
import { createTestApp, type TestApp } from './helpers';
import { createWorld, type World } from './world';

/**
 * What the assistant does with what a designer tells it (docs/designs.md#the-assistant): the sizes
 * written in their picture, a "yes", a Build button that can't work, and what is open in SolidWorks.
 * Each went wrong in one afternoon (docs/ai-issues.md, R14 to R18).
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
const told = (result: string) => JSON.parse(result).result;
const answer = () => told(ai.results.at(-1) ?? '{}');

beforeAll(async () => {
  t = await createTestApp({}, { ai });
  w = await createWorld(t);
  project = await w.go('Made-up knob');
});
afterAll(async () => {
  await t?.close();
});
beforeEach(async () => {
  design = (await ok(call('POST', `/projects/${project}/designs`, 'designer', { name: 'Knob' })))
    .id;
  const context = { projectId: project, designId: design };
  chat = (await ok(call('POST', '/ai/chats', 'designer', { context }))).id;
});
afterEach(() => {
  expect(ai.pending).toBe(0);
});

const recipeOf = (key: string) => SAMPLE_DESIGNS.find((s) => s.key === key)!.recipe;
type Change = Record<string, object>;
/** A made-up part as the assistant would send it, with other words for some of its sizes. */
const proposal = (key: string, change: Change = {}, more: object = {}) => {
  const { sizes, steps } = recipeOf(key);
  return {
    title: 'A made-up part',
    steps,
    sizes: sizes.map((s) => ({
      ...s,
      source: 'proposed',
      from: 'a usual size',
      ...change[s.name],
    })),
    ...more,
  };
};
const propose = (...args: Parameters<typeof proposal>) => ({
  tool: 'propose_design',
  input: proposal(...args),
});

// The smallest real picture: a white dot.
const dot = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==',
  'base64',
);
const fromPicture = { inView: ['+Z', '-Y'], up: '+Y' };

describe('the sizes written in a designer’s picture (R14)', () => {
  const READING = [
    'OUTLINE: a flat plate.',
    'SIZE 60: the plate, from end to end',
    '- SIZE Ø3.50 ±0.05: each round hole, across',
    '**SIZE 4x M4 x 0.7:** the threads',
    'SIZE 8.00: the left end, across, where it is widest',
    'SIZE 6,8: the flat of the left end, across',
    'SIZE R0.5: the edge all round',
    'The plate is about 5 times as long as it is wide.',
  ].join('\n');

  it('are read as numbers, each with what it measures', () => {
    expect(writtenSizes(READING)).toEqual([
      { value: 60, what: 'the plate, from end to end' },
      { value: 3.5, what: 'each round hole, across' },
      { value: 4, what: 'the threads' },
      { value: 8, what: 'the left end, across, where it is widest' },
      { value: 6.8, what: 'the flat of the left end, across' },
      { value: 0.5, what: 'the edge all round' },
    ]);
    expect(writtenSizes('OUTLINE: a plate, 3 holes.')).toEqual([]);
  });

  it('are used, a width also as a radius, or named as left out', () => {
    const written = writtenSizes(READING);
    const size = (name: string, value: number | null) => ({ name, value });
    const sizes = [
      size('Length', 60),
      size('Hole radius', 1.75),
      size('End', 8),
      size('Unknown', null),
    ];
    expect(unusedSizes(written, sizes, []).map((s) => s.value)).toEqual([4, 6.8, 0.5]);
    const leftOut = [
      { what: 'the threads', sizes: [4] },
      { what: 'the rounded edge', sizes: [0.5] },
    ];
    expect(unusedSizes(written, sizes, leftOut).map((s) => s.value)).toEqual([6.8]);
    // Half of a width is no other size: 4 is not used because something is 8 wide.
    expect(unusedSizes(written, [size('Ball diameter', 8)], []).map((s) => s.value)).toContain(60);
    expect(unusedSizes([{ value: 5, what: 'the neck' }], [size('Length', 10)], [])).toHaveLength(1);
  });

  const shown = async (
    reading: string,
    looks: string[],
    ...steps: Parameters<ScriptedAi['reply']>
  ) => {
    const picture = await w.upload('designer', 'drawing.png', dot, 'outside');
    const before = ai.results.length;
    ai.look(reading, ...looks).reply(...steps);
    await send('Make this one', { fileIds: [picture] });
    return ai.results.slice(before);
  };
  const DRAWN =
    'OUTLINE: a plate.\nSIZE 60: its length\nSIZE 14.5: its right end, across\nSIZE 0.4: the edge all round';

  it('are all in the part, or it is not sent: two of them never stand for one', async () => {
    const leftOut = [{ what: 'the 0.4 rounding of the edge', sizes: [0.4] }];
    const wide = { Width: { value: 14.5 } };
    const from = ai.turns.length;
    const [first, second, third] = await shown(
      DRAWN,
      ['SAME'],
      propose('plate', {}, { fromPicture }),
      propose('plate', wide, { fromPicture }),
      propose('plate', wide, { fromPicture, leftOut }),
      { say: 'The plate is ready.' },
    );
    expect(ai.turns[from]!.prompt).toContain('Every SIZE line above is held to');
    expect(first).toContain('Not sent');
    expect(first).toContain('14.5 (its right end, across)');
    expect(first).toContain('0.4 (the edge all round)');
    expect(first).not.toContain('60 (');
    expect(second).not.toContain('14.5 (');
    expect(told(third!)).toMatchObject({ saved: true, proposal: 1 });
  });

  it('hold nobody up for ever: the picture may have been misread', async () => {
    const same = () => propose('plate', {}, { fromPicture });
    const answers = await shown(DRAWN, ['SAME'], same(), same(), same(), { say: 'A plate.' });
    expect(answers.slice(0, 2).every((a) => a.includes('Not sent'))).toBe(true);
    expect(told(answers[2]!)).toMatchObject({ saved: true });
  });

  it('are asked for once: a later wish of the designer counts over the picture', async () => {
    const wide = { Width: { value: 14.5 } };
    const leftOut = [{ what: 'the edge', sizes: [0.4] }];
    await shown(DRAWN, ['SAME'], propose('plate', wide, { fromPicture, leftOut }), {
      say: 'Ready.',
    });
    ai.look('SAME').queue(
      propose('plate', { Width: { value: 16, source: 'given' } }, { fromPicture }),
      {
        say: 'Ready.',
      },
    );
    await send('Make the end 16 wide');
    expect(answer()).toMatchObject({ saved: true, proposal: 2 });
  });
});

describe('what a part leaves out (R17)', () => {
  it('is kept with it, for the page to show, so that no answer has to list it', async () => {
    const leftOut = [
      { what: 'the spiral of the thread', sizes: [] },
      { what: 'the rounded mouth' },
    ];
    ai.reply(propose('plate', {}, { leftOut }), { say: 'The plate is ready.' });
    await send('A plate');
    const { part } = await read();
    expect(part.leftOut).toEqual(['the spiral of the thread', 'the rounded mouth']);
    // Another size typed on the page leaves it as it was.
    const body = { kind: 'part', title: part.title, steps: part.steps, leftOut: part.leftOut, sizes: part.sizes.map((s: { name: string }) => (s.name === 'Length' ? { ...s, value: 70 } : s)) }; // prettier-ignore
    await ok(call('POST', `/designs/${design}/proposals`, 'designer', body));
    expect((await read()).part).toMatchObject({ number: 2, leftOut: part.leftOut });
  });

  it('holds nothing that can be made: it is asked for once, and stands when COAL refused it', async () => {
    const leftOut = [
      { what: 'the Torx star of the drive (made as a hexagon)' },
      { what: 'the chamfer at the mouth of the hole' },
      { what: 'the true R7 curve of the head (drawn in straight pieces)' },
      { what: 'the spiral of the thread' },
    ];
    const before = ai.results.length;
    ai.reply(propose('plate', {}, { leftOut }), propose('plate', {}, { leftOut }), {
      say: 'The plate is ready.',
    });
    const { message } = await send('A plate');
    const [first, second] = ai.results.slice(before);
    expect(first).toContain(
      'the Torx star of the drive (made as a hexagon)”: a star for a driver is',
    );
    expect(first).toContain('the chamfer at the mouth of the hole”: a bevel at the mouth');
    expect(first).toContain(
      '(drawn in straight pieces)”: a curved side of a turned part is one arc',
    );
    expect(first).not.toContain('spiral');
    expect(told(second!)).toMatchObject({ saved: true });
    const steps = message.parts.flatMap((p: { items?: { label: string; ok: boolean }[] }) => p.items ?? []); // prettier-ignore
    expect(steps[0]).toMatchObject({ label: 'Checked what was left out', ok: true });
  });

  it('comes with the reminder to answer short', async () => {
    ai.reply(propose('plate'), { say: 'The plate is ready.' });
    await send('A plate');
    expect(answer().next).toMatch(/three short sentences/);
  });

  it('and so does a part that was compared with a picture, with what Build can do there', async () => {
    const picture = await w.upload('designer', 'like-this.png', dot, 'outside');
    ai.look('OUTLINE: a stud.', 'SAME').reply(propose('stud', {}, { fromPicture }), {
      say: 'COAL needs an update.',
    });
    await send('Make this', { fileIds: [picture], bridge: 1 });
    expect(answer().comparedWithTheirPicture).toEqual({ wrong: [], couldBeCloser: [] });
    expect(answer().next).toMatch(/Do not send it again.*too old for this part.*three short/);
    // While something is still to be put right there is nothing to answer yet.
    ai.look('OUTLINE: a stud.', 'WRONG: too thin', 'SAME').queue(
      propose('stud', { Length: { value: 31 } }, { fromPicture }),
      propose(
        'stud',
        { Length: { value: 32 } },
        { fromPicture: { ...fromPicture, corrects: 'thicker' } },
      ),
      { say: 'The stud is ready.' },
    );
    await send('Make this one', {
      fileIds: [await w.upload('designer', 'b.png', dot, 'outside')],
      bridge: 5,
    });
    expect(told(ai.results.at(-2)!).next).not.toMatch(/three short/);
    expect(answer().next).toMatch(/press Build in SolidWorks.*three short/);
  });
});

describe('a part that did not change (R15)', () => {
  it('is not sent again: “yes” means go on, and there is nothing new to look at', async () => {
    ai.reply(propose('plate'), { say: 'The plate is ready. Press Build.' });
    await send('A plate');
    const label = (m: { parts: { items?: { label: string }[] }[] }) =>
      m.parts.flatMap((p) => p.items?.map((i) => i.label) ?? []);
    // The same words, and once more with other ones for its title and where its sizes come from.
    for (const again of [
      propose('plate'),
      propose('plate', {}, { title: 'The same, confirmed' }),
    ]) {
      ai.queue(again, { say: 'It is ready. Press Build.' });
      const { message } = await send('yes');
      expect(answer()).toMatchObject({ saved: false, sameAsProposal: 1 });
      expect(answer().next).toContain('Do not send it again');
      expect(label(message)).toEqual(['Nothing in the part changed']);
      expect((await read()).proposal.number).toBe(1);
    }
  });

  it('is no correction either, and one SolidWorks refused is to be made in other steps', async () => {
    ai.reply(propose('plate'), { say: 'Ready.' });
    await send('A plate');
    const what = 'The hole row could not be made.';
    await ok(call('POST', `/designs/${design}/proposals/1/refused`, 'designer', { what }));
    ai.queue(propose('plate'), { say: 'I will make it in another way.' });
    await send('Please make it in another way');
    expect(answer()).toMatchObject({ saved: false, sameAsProposal: 1 });
    expect(answer().next).toContain(`${what} Make the same shape in other steps`);
    const corrects = { fromPicture: { inView: ['+Z'], up: '+Y', corrects: 'wider' } };
    await ok(call('POST', `/designs/${design}/proposals/1/built`, 'designer', { facts: { sizeMm: { x: 60, y: 12, z: 3 }, volumeMm3: 2044.55 } })); // prettier-ignore
    ai.queue(propose('plate', {}, corrects), { say: 'It is as close as it gets.' });
    await send('wider');
    expect(answer().next).toContain('what is wrong in it still is');
  });

  it('takes a number the designer has meanwhile written as theirs', async () => {
    ai.reply(propose('plate'), { say: 'Is the hole 3.5?' });
    await send('A plate');
    ai.queue(propose('plate', { Hole: { source: 'given', from: '' } }), { say: 'Good.' });
    await send('yes, 3.5');
    expect(answer()).toMatchObject({ saved: false, sameAsProposal: 1 });
    const { proposal: kept } = await read();
    expect(kept.number).toBe(1);
    expect(kept.sizes.find((s: { name: string }) => s.name === 'Hole').source).toBe('given');
    // The others are as they were, and nobody has confirmed them.
    expect(kept.sizes.find((s: { name: string }) => s.name === 'Width')).toMatchObject({ source: 'proposed', confirmed: false }); // prettier-ignore
    // And a number they never wrote is still not theirs.
    ai.queue(propose('plate', { Thickness: { source: 'given', from: '' } }), { say: 'Sorry.' });
    await send('yes');
    expect(answer()).toMatchObject({ saved: false, problems: [{ code: 'untrue_source' }] });
  });

  it('is sent when anything about its shape is new', async () => {
    ai.reply(propose('plate'), { say: 'Ready.' });
    await send('A plate');
    ai.queue(propose('plate', { Width: { value: 14, source: 'given' } }), { say: 'Ready.' });
    await send('14 wide');
    expect(answer()).toMatchObject({ saved: true, proposal: 2 });
  });
});

describe('what the Build button can do where the designer is (R16)', () => {
  const next = async (more: object) => {
    ai.reply(propose('stud'), { say: 'The stud is ready.' });
    await send('A stud', more);
    return answer().next as string;
  };

  it('is told with a part: it works, it needs an update, or it is not there', async () => {
    expect(await next({ bridge: 5 })).toMatch(/press Build in SolidWorks/);
    ai.queue(propose('stud', { Length: { value: 33 } }), { say: 'COAL needs an update.' });
    await send('33 long', { bridge: 1 });
    expect(answer().next).toMatch(/too old for this part/);
    expect(answer().next).not.toMatch(/press Build in SolidWorks/);
  });

  it('is told with a later message, about the part as it stands', async () => {
    expect(await next({ bridge: 1 })).toMatch(/too old for this part/);
    ai.queue({ say: 'COAL needs an update first.' });
    await send('yes', { bridge: 1 });
    expect(ai.turns.at(-1)!.prompt).toMatch(/too old for this part/);
    ai.queue({ say: 'Press Build.' });
    await send('it is updated', { bridge: 5 });
    expect(ai.turns.at(-1)!.prompt).toMatch(/Build works for this part/);
    ai.queue({ say: 'Open COAL in SolidWorks.' });
    await send('how do I build it?', { bridge: 0 });
    expect(ai.turns.at(-1)!.prompt).toMatch(/ordinary browser/);
  });

  it('is not guessed at: a page that says nothing of it, and a part any version can build', async () => {
    expect(await next({})).not.toMatch(/too old|ordinary browser/);
    expect(ai.turns.at(-2)!.prompt).not.toMatch(/Build button/);
    ai.queue(propose('plate'), { say: 'Ready.' });
    await send('A plate instead', { bridge: 1 });
    expect(answer().next).toMatch(/press Build in SolidWorks/);
  });

  it('belongs to a chat about a design', async () => {
    const other = (await ok(call('POST', '/ai/chats', 'designer', { context: {} }))).id;
    const body = { text: 'Hello', bridge: 5 };
    expect((await call('POST', `/ai/chats/${other}/messages`, 'designer', body)).status).toBe(400);
  });
});

describe('what is open in SolidWorks (R18)', () => {
  it('says nothing of who made a step: COAL leaves some with SolidWorks’ own names', () => {
    const open: OpenPart = {
      title: 'Part2',
      builtFrom: { designId: '01a2c660-b875-7686-9693-b4dc8097fa90', proposal: 1 },
      sizeMm: null,
      min: null,
      max: null,
      steps: [{ name: 'Cut-Extrude6', kind: 'Cut' }],
      dimensions: [],
      selection: [],
    };
    expect(openPartText(open)).toContain('Cut-Extrude6');
    expect(openPartText(open)).toMatch(/never say that somebody added, changed or removed/);
  });
});
