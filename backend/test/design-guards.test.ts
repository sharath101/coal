import { BRIDGE_VERSION, SAMPLE_DESIGNS } from '@coal/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { aiToolDefs, type ToolCallEnv } from '../src/modules/ai/tools';
import { pdf, ScriptedAi } from './fakes';
import { createTestApp, type TestApp } from './helpers';
import { createWorld, type World } from './world';

/**
 * What COAL holds a part up for once, and then takes: the assistant did each of these though its instructions
 * forbid it, and such a part looks right (docs/threads.md#what-the-assistant-is-told). Only the designer knows
 * whether they want it so all the same, in whatever words they said it.
 */
let t: TestApp;
let w: World;
let project: string;
let design: string;
let chat: string;
const ai = new ScriptedAi();

const ok = (...args: Parameters<World['call']>) => w.ok(w.call(...args));
const send = (text: string, more: object = {}) =>
  ok('POST', `/ai/chats/${chat}/messages`, 'designer', { text, bridge: BRIDGE_VERSION, ...more });
const standing = async () => (await ok('GET', `/designs/${design}`, 'designer')).proposal;
const newChat = async () => {
  const context = { projectId: project, designId: design };
  chat = (await ok('POST', '/ai/chats', 'designer', { context })).id;
};
/** The designer presses “I checked these sizes” beside the part that stands. */
const check = async () => {
  const { number, sizes } = await standing();
  await ok('POST', `/designs/${design}/proposals/${number}/confirm`, 'designer', { names: sizes.map((s: any) => s.name) }); // prettier-ignore
};

beforeAll(async () => {
  t = await createTestApp({}, { ai });
  w = await createWorld(t);
  project = await w.go('Made-up plate');
});
afterAll(async () => {
  await t?.close();
});
beforeEach(async () => {
  design = (await ok('POST', `/projects/${project}/designs`, 'designer', { name: 'Plate' })).id;
  await newChat();
});
afterEach(() => {
  expect(ai.pending).toBe(0);
});

const part = (title: string, values: Record<string, number>, steps: object[], more: object = {}) => ({
  tool: 'propose_design',
  input: {
    title,
    sizes: Object.entries(values).map(([name, value]) => ({ name, value, unit: name.endsWith('side') ? 'deg' : 'mm', source: 'proposed', from: 'a usual size' })), // prettier-ignore
    steps,
    ...more,
  },
}); // prettier-ignore
/** The last answers: of a message whose first part is held up, what was asked about it and the one that stands. */
const last = (n = 2) => ai.results.slice(-n).map((answer) => JSON.parse(answer).result);
/** What an answer says of the part: that it is saved, or by its codes what COAL asks about. */
const outcome = (answer: any) => (answer.saved ? 'saved' : answer.problems.map((p: any) => p.code));

const plate = (hole: object, more: object = {}) =>
  part(
    'Plate, 80 long',
    { Length: 80, Width: 12, Thickness: 4, Screw: 3.5, Pitch: 0.6, Cone: 5 },
    [
      { do: 'pull', name: 'Plate', plane: 'XY', outline: { shape: 'rectangle', length: '=Length', width: '=Width' }, from: 0, to: '=Thickness' }, // prettier-ignore
      { do: 'hole', name: 'Screw hole', plane: 'XY', at: [[0, 0]], from: '=Thickness', to: 0, diameter: '=Screw - Pitch', ...hole }, // prettier-ignore
    ],
    more,
  );
const thread = { thread: { diameter: '=Screw', pitch: '=Pitch' } };
const cone = { countersink: { diameter: '=Cone', angle: 40 } };

describe('a straight thread in a locking hole', () => {
  it('is held up: the assistant hears why, and makes the plain cone', async () => {
    const what = 'the thread in the cone of the locking holes';
    ai.reply(plate(thread), plate(cone, { leftOut: [{ what }] }), { say: 'The plate is ready, with plain cones.' }); // prettier-ignore
    await send('locking plate for 3.5 screws, 80 long, threaded holes');
    const [refused, made] = last();
    expect(refused).toMatchObject({
      saved: false,
      problems: [{ step: 'Screw hole', code: 'locking_thread' }],
    });
    expect(refused.problems[0].detail).toContain('no locking screw holds in it');
    expect(refused.problems[0].help).toContain('give the hole a plain cone');
    expect(made).toMatchObject({ saved: true });
    expect(await standing()).toMatchObject({ number: 1, leftOut: [what] });
  });

  /** A nail with a thread in its top, which locks nothing. Nobody can tell that by the name of the hole. */
  const nail = (length = 300) => part(
    `Nail, ${length} long`,
    { Nail: 12, Length: length, Thread: 8, Pitch: 1.25, 'Thread length': 12, 'Screw hole': 5, Place: 280 },
    [
      { do: 'pull', name: 'Nail', plane: 'YZ', outline: { shape: 'circle', diameter: '=Nail' }, from: 0, to: '=Length' }, // prettier-ignore
      { do: 'hole', name: 'Top thread', plane: 'YZ', at: [[0, 0]], from: 0, to: '=Thread length + 5*Pitch', diameter: '=Thread - Pitch', thread: { diameter: '=Thread', pitch: '=Pitch', depth: '=Thread length' } }, // prettier-ignore
      { do: 'hole', name: 'Lower hole', plane: 'XZ', at: [['=Place', 0]], from: '=Nail/2', to: '=-Nail/2', diameter: '=Screw hole' }, // prettier-ignore
    ],
  ); // prettier-ignore

  it('is asked about once in a reply, and kept when it is sent again', async () => {
    ai.reply(nail(), nail(), { say: 'The nail is ready.' });
    const { message } = await send('nail 12 dia 300 long, locking hole 5 at the lower end, thread in the top, 12 deep'); // prettier-ignore
    expect(last().map(outcome)).toEqual([['locking_thread'], 'saved']);
    // Nothing was wrong, and so nothing was put right.
    const [first] = message.parts.flatMap((p: { items?: { label: string }[] }) => p.items ?? []);
    expect(first).toMatchObject({ label: 'Checked its threads', ok: true });
    // They want it all the same, in words that no list has. Another message is another reply, so COAL asks once more.
    ai.queue(plate(thread), plate(thread), { say: 'Ready. No locking screw holds in this thread.' }); // prettier-ignore
    await send(
      'now a locking plate, 80 long. the thread as it is always, it is only for a 3D print',
    );
    expect(last().map(outcome)).toEqual([['locking_thread'], 'saved']);
    expect(await standing()).toMatchObject({ number: 2, title: 'Plate, 80 long' });
  });

  it('is asked about no more once it stands: they have had it since then', async () => {
    ai.reply(nail(), nail(), { say: 'The nail is ready.' });
    await send('nail 12 dia 300 long, locking hole 5 at the lower end, thread in the top, 12 deep');
    // For each message about it the whole nail was written twice, and the assistant read that its thread was to go.
    ai.queue(nail(320), { say: 'It is longer now.' });
    const { message } = await send('the locking hole 5 lower, and 320 long');
    expect(last(1).map(outcome)).toEqual(['saved']);
    expect(message.parts[0].items).toMatchObject([{ label: 'Drew “Nail, 320 long”' }]);
  });

  it('is never kept in a hole that is called a locking one, however often it is sent', async () => {
    // Asked once and let go on, the real assistant kept it: “the threads are straight, so no locking screw will hold”.
    const locking = plate({ ...thread, name: 'Locking hole' });
    ai.reply(locking, locking, plate(cone), { say: 'The plate is ready, with plain cones.' });
    await send('6 hole locking plate for 3.5 screws, 80 long, threaded holes');
    expect(last(3).map(outcome)).toEqual([['locking_hole'], ['locking_hole'], 'saved']);
  });

  it('is asked about once for the whole part and for a change to the open one', async () => {
    const { sizes, steps } = plate(thread).input as { sizes: object[]; steps: object[] };
    const change = { tool: 'propose_change', input: { title: 'A tapped hole', sizes, steps: [steps[1]] } }; // prettier-ignore
    ai.reply(plate(thread), change, { say: 'Press Do it.' });
    await send('locking plate, 80 long');
    expect(last().map(outcome)).toEqual([['locking_thread'], 'saved']);
    ai.queue(change, plate(cone), { say: 'The plate is ready.' });
    await send('and once more');
    expect(last().map(outcome)).toEqual([['locking_thread'], 'saved']);
  });

  it('is asked about in a plate that is called by another word, and not for the name of a file', async () => {
    const screwHole = plate({ ...thread, name: 'Screw hole' });
    ai.reply(screwHole, plate(cone), { say: 'The plate is ready, with plain cones.' });
    await send('variable angle plate for 3.5 screws, 80 long, threaded holes');
    expect(last().map(outcome)).toEqual([['locking_thread'], 'saved']);

    await newChat();
    const file = await w.upload('designer', 'locking system.pdf', pdf(['A made-up system.']), 'outside'); // prettier-ignore
    ai.reply({ say: 'What do you need from it?' });
    await send('see this', { fileIds: [file] });
    ai.queue(plate({ ...thread, name: 'End hole' }), { say: 'It is ready.' });
    await send('a flat bar 80 long with a threaded hole');
    expect(outcome(last(1)[0])).toBe('saved');
  });

  it('is theirs where they ask for it by its name, or change the part themselves', async () => {
    ai.reply(plate(thread), { say: 'The plate is ready.' });
    await send('locking plate, 80 long, one hole tapped M3.5 x 0.6');
    const { number, steps, sizes } = await standing();
    expect(number).toBe(1);
    // Whoever changes a size in the panel is not asked what the hole is for.
    const wider = sizes.map((s: any) => (s.name === 'Screw' ? { ...s, value: 4 } : s));
    await ok('POST', `/designs/${design}/proposals`, 'designer', { kind: 'part', title: 'Locking plate', steps, sizes: wider, leftOut: [] }); // prettier-ignore
    expect(await standing()).toMatchObject({ number: 2, title: 'Locking plate' });
  });
});

describe('a thin core that nobody asked for', () => {
  /** A screw 6.5 wide with the thread of the standard cancellous one, but for its core. */
  const screw = (Core: number, length = 40, change: Record<string, number> = {}) =>
    part(
      'A bone screw',
      { Length: length, Width: 6.5, Pitch: 2.75, Core, Crest: 0.2, 'Slanted side': 25, 'Steep side': 5, 'Root radius': 0.6, 'Steep radius': 0.4, ...change },
      [
        { do: 'pull', name: 'Shaft', plane: 'YZ', outline: { shape: 'circle', diameter: '=Width' }, from: 0, to: '=Length' },
        { do: 'thread', name: 'Bone thread', face: '+X', diameter: '=Width', pitch: '=Pitch', length: '=Length', form: { core: '=Core', crest: '=Crest', slanted: '=Slanted side', steep: '=Steep side', steepFaces: '-X', slantedRound: '=Root radius', steepRound: '=Steep radius' } },
      ],
    ); // prettier-ignore

  it('is held up: the assistant hears what to propose, and asks them to check it', async () => {
    // The real assistant gave a pedicle screw the core of a cancellous one: less than half of its width.
    ai.reply(screw(3), screw(4.3), { say: 'The screw is ready. Please check its core, 4.3.' });
    await send('pedicle screw 6.5 x 40');
    const [refused, made] = last();
    expect(refused).toMatchObject({
      saved: false,
      problems: [{ step: 'Bone thread', code: 'thin_core' }],
    });
    expect(refused.problems[0].detail).toContain('3 mm is thin for a screw 6.5 mm wide');
    expect(refused.problems[0].help).toContain('Propose 4.3 instead');
    expect(made).toMatchObject({ saved: true });
    expect(made.next).toContain('check the core of “Bone thread” (4.3)');
  });

  it('is theirs where they name the screw that has it, and stays theirs', async () => {
    ai.reply(screw(3), { say: 'The screw is ready.' });
    await send('cancellous screw 6.5 x 40');
    expect(await standing()).toMatchObject({ number: 1 });
    ai.queue(screw(3, 45), { say: 'It is 45 long now.' });
    await send('5 longer');
    expect(await standing()).toMatchObject({ number: 2 });
  });

  it('is asked about again in the next screw they want, whatever the one before it was', async () => {
    ai.reply(screw(3, 60), { say: 'The screw is ready.' });
    await send('cancellous screw 6.5 x 60');
    expect(outcome(last(1)[0])).toBe('saved');
    ai.queue(screw(3, 45), screw(4.3, 45), { say: 'Please check its core, 4.3.' });
    await send('now a pedicle screw 6.5 x 45');
    expect(last().map(outcome)).toEqual([['thin_core'], 'saved']);
    expect(last()[1].next).toContain('check the core of “Bone thread” (4.3)');
  });

  it('is theirs in the screw that they checked, however they speak of it, and not in the next one', async () => {
    ai.reply(screw(3, 60), { say: 'The screw is ready.' });
    await send('cancellous screw 6.5 x 60');
    await check();
    const checked = async (name: string) =>
      (await standing()).sizes.find((s: any) => s.name === name).confirmed;
    ai.queue(screw(3, 70), { say: 'It is 70 long now.' });
    const { message } = await send('make screw 70 long');
    // Told to propose 4.3 in its place, the assistant made another screw of it.
    expect(last(1).map(outcome)).toEqual(['saved']);
    expect(message.parts[0].items).toMatchObject([{ label: 'Drew “A bone screw”' }]);
    expect(await checked('Core')).toBe(true);

    // The next one has a core by the same name and with the same number, and nobody has seen that screw yet.
    ai.queue(screw(3, 45), screw(3, 45), { say: 'How wide is its core to be? I took 3.' });
    await send('change cancellous to pedicle screw 6.5 x 45');
    expect(last().map(outcome)).toEqual([['thin_core'], 'saved']);
    expect(last(1)[0].next).toContain('check the core of “Bone thread” (3)');
    // So the panel doesn't say of it that they checked it. What else they did stays so.
    expect([await checked('Core'), await checked('Width')]).toEqual([false, true]);
  });

  it('is asked about where the assistant asked them something before it made the next screw', async () => {
    const { input } = screw(3, 60);
    await ok('POST', `/designs/${design}/proposals`, 'designer', { kind: 'part', ...input });
    ai.reply({ say: 'Fully threaded?' });
    await send('now a pedicle screw 6.5 x 45');
    ai.queue(screw(3, 45), screw(3, 45), { say: 'How wide is its core to be? I took 3.' });
    await send('yes');
    expect(last().map(outcome)).toEqual([['thin_core'], 'saved']);
    // From then on it is the screw they have.
    ai.queue(screw(3, 50), { say: 'It is 50 long now.' });
    await send('5 longer');
    expect(last(1).map(outcome)).toEqual(['saved']);
    expect(last(1)[0].next).not.toContain('check the core');
  });

  it('is asked about again when the screw gets wider and its core does not', async () => {
    const narrow = { Width: 4.5, Pitch: 1.75 };
    ai.reply(screw(3, 40, narrow), { say: 'Please check its core, 3.' });
    await send('bone screw 4.5 x 40');
    expect(last(1)[0].next).toContain('check the core of “Bone thread” (3)');
    ai.queue(screw(3), screw(4.3), { say: 'Please check its core, 4.3.' });
    await send('ok. make it 6.5 dia');
    expect(last().map(outcome)).toEqual([['thin_core'], 'saved']);
  });

  it('is kept when it is sent again, asked about, and then no more: the part they have holds it', async () => {
    ai.reply(screw(3), screw(3), { say: 'How wide is its core to be? I took 3.' });
    await send('bone screw 6.5 x 40, with the thread as deep as it goes');
    expect(last().map(outcome)).toEqual([['thin_core'], 'saved']);
    expect(last()[1].next).toContain('check the core of “Bone thread” (3)');
    // In a new chat nobody has said so, and the screw they have still does.
    await newChat();
    ai.reply(screw(3, 45), { say: 'It is 45 long now.' });
    await send('5 longer');
    expect(await standing()).toMatchObject({ number: 2 });
    expect(last(1)[0].next).not.toContain('check the core');
  });
});

describe('a thread that is only marked, and COAL finds no wish for that', () => {
  const tool = aiToolDefs({ design: true }).find((d) => d.name === 'propose_design')!;
  const { steps } = SAMPLE_DESIGNS.find((s) => s.key === 'stud')!.recipe;
  const marked = steps.map((s) =>
    s.do === 'hole' ? { ...s, thread: { ...s.thread!, onlyMark: true } } : s,
  );
  /** What COAL says of the M3 hole of a stud that is only marked, as the first part of a reply or once it was asked about. */
  const heldUp = (said: string, told: ToolCallEnv['told'] = []) => {
    const why = tool.refuse!({ sizes: [], steps: marked, leftOut: [] } as never, { chatId: '', drawn: 0, sent: told.length, left: 400_000, pictured: false, said, told }); // prettier-ignore
    return why && typeof why === 'object' ? why.text : why;
  };

  it('is asked about once, in whatever words or language they may have said it, and then taken', () => {
    for (const said of [
      'M6 stud with an M3 hole. dont put a real thread in the hole',
      'in the hole use a mark instead of the real thread',
      'M6 stud, M3 hole, make the M3 a mark',
      'i want only marks',
      'back to marks only',
      'replace the thread with a mark',
      'थ्रेड काटना नहीं है, सिर्फ निशान चाहिए',
      // Beside a wish for a real one in the same message.
      'M6 stud with an M3 hole, M3 hole cosmetic, make the M6 thread real',
      'i want only a mark in the hole. cut the M6 for real',
      'small threads as marks, big one make real',
    ]) {
      expect(heldUp(said), said).toMatch(/“Tapped hole” has “onlyMark”.*in whatever words or language: then send the part again as it is/); // prettier-ignore
      expect(heldUp(said, ['only_mark']), said).toBeNull();
    }
    // Where COAL knows the words it asks nothing.
    expect(heldUp('M6 stud with an M3 hole, the threads only marked')).toBeNull();
  });

  it('is said to be only marked, as they asked, in the answer to the part', async () => {
    const { sizes } = SAMPLE_DESIGNS.find((s) => s.key === 'stud')!.recipe;
    const own = { source: 'proposed', from: 'a usual size' };
    const stud = { tool: 'propose_design', input: { title: 'A stud', sizes: sizes.map((s) => ({ ...s, ...own })), steps: marked } }; // prettier-ignore
    ai.reply(stud, stud, { say: 'The stud is ready. Its M3 is only marked, as you asked.' });
    await send('M6 stud, M3 hole, make the M3 a mark');
    expect(ai.results.at(-2)).toMatch(/^Not sent\. “Tapped hole” has “onlyMark”/);
    const [made] = last(1);
    expect(made).toMatchObject({
      saved: true,
      threads: { 'Outside thread': 'cut', 'Tapped hole': 'only marked: as they asked.' },
    });
    expect(made.next).toMatch(/say in one of them which thread is not cut/);
  });
});
