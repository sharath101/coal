import {
  BRIDGE_VERSION,
  DesignRecipe,
  SAMPLE_DESIGNS,
  solveDesign,
  thinCores,
  type DesignProposal,
} from '@coal/shared';
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DESIGN_RULES } from '../src/modules/ai/prompts/design';
import { toSayOfThreads, whatBecameOf } from '../src/modules/ai/threads';
import { aiToolDefs } from '../src/modules/ai/tools';
import { designProposals } from '../src/modules/designs/tables';
import { ScriptedAi } from './fakes';
import { createTestApp, type TestApp } from './helpers';
import { createWorld, type World } from './world';

/**
 * What the assistant is told of threads, and may say of them (docs/threads.md). A designer asked
 * for a real one and was sent round in circles by the same part, with a mark in it (docs/ai-issues.md, R23).
 */
let t: TestApp;
let w: World;
let project: string;
let design: string;
let chat: string;
const ai = new ScriptedAi();

const call = (...args: Parameters<World['call']>) => w.call(...args);
const ok = (res: Promise<{ status: number; body: any }>) => w.ok(res);
const send = (text: string, more: object = {}) =>
  ok(call('POST', `/ai/chats/${chat}/messages`, 'designer', { text, bridge: BRIDGE_VERSION, ...more })); // prettier-ignore
const read = () => ok(call('GET', `/designs/${design}`, 'designer'));
const told = (result: string) => JSON.parse(result).result;
const answer = () => told(ai.results.at(-1) ?? '{}');

beforeAll(async () => {
  t = await createTestApp({}, { ai });
  w = await createWorld(t);
  project = await w.go('Made-up screw');
});
afterAll(async () => {
  await t?.close();
});
const newChat = async () => {
  const context = { projectId: project, designId: design };
  chat = (await ok(call('POST', '/ai/chats', 'designer', { context }))).id;
};
beforeEach(async () => {
  design = (await ok(call('POST', `/projects/${project}/designs`, 'designer', { name: 'Screw' })))
    .id;
  await newChat();
});
afterEach(() => {
  t.designs.marked = {};
  t.designs.onRoundSide = [];
  expect(ai.pending).toBe(0);
});

type Change = Record<string, object>;
const own = { source: 'proposed', from: 'a usual size' };
const proposal = (sizes: object[], steps: object[], change: Change = {}, more: object = {}) => ({
  tool: 'propose_design',
  input: { title: 'A made-up part', steps, sizes: sizes.map((s: any) => ({ ...s, ...own, ...change[s.name] })), ...more }, // prettier-ignore
});
/** An M6 thread on a shaft, and an M3 hole in its end. */
const stud = (change?: Change, more?: object) => {
  const { sizes, steps } = SAMPLE_DESIGNS.find((s) => s.key === 'stud')!.recipe;
  return proposal(sizes, steps, change, more);
};
/** A made-up bone screw without a head, 6 wide. */
const boneScrew = (change?: Change, thread: object = {}) =>
  proposal(
    Object.entries({ Length: 40, Width: 6, Pitch: 2, Core: 4, Crest: 0.2, 'Slanted side': 30, 'Steep side': 5, 'Root radius': 0.6, 'Steep radius': 0.3 }).map(([name, value]) => ({ name, value, unit: name.endsWith('side') ? 'deg' : 'mm' })), // prettier-ignore
    [
      { do: 'pull', name: 'Shaft', plane: 'YZ', outline: { shape: 'circle', diameter: '=Width' }, from: 0, to: '=Length' }, // prettier-ignore
      {
        do: 'thread', name: 'Bone thread', face: '+X', diameter: '=Width', pitch: '=Pitch', length: '=Length',
        form: { core: '=Core', crest: '=Crest', slanted: '=Slanted side', steep: '=Steep side', steepFaces: '-X', slantedRound: '=Root radius', steepRound: '=Steep radius' },
        ...thread,
      },
    ], // prettier-ignore
    change,
  );

/** A part as it stands once it is built, with no chat around it. */
const partOf = async (told: { sizes: object[]; steps: object[] }): Promise<DesignProposal> => {
  const recipe = DesignRecipe.parse(told);
  const solved = solveDesign(recipe);
  if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
  const built = await t.designs.build(solved.steps, undefined, undefined, solved.threads);
  if (!built.ok) throw new Error('It was not built.');
  return { ...recipe, kind: 'part', solid: solved.steps, facts: built.facts } as DesignProposal;
};

describe('what became of a thread', () => {
  it('is told with the part: cut, or only marked, with why and what to say of it', async () => {
    ai.reply(stud(), { say: 'The stud is ready.' });
    await send('An M6 stud');
    expect(answer().threads).toEqual({ 'Outside thread': 'cut', 'Tapped hole': 'cut' });
    expect(answer().next).not.toContain('only marked');

    t.designs.marked = { 'Tapped hole': 'wall' };
    ai.queue(stud({ Length: { value: 33 } }), { say: 'The stud is ready. Its M3 is only marked.' });
    await send('a bit longer');
    expect(answer().threads).toEqual({
      'Outside thread': 'cut',
      'Tapped hole':
        'only marked: it would break through the wall. Make the wall thicker or the thread smaller. Where the size is your own, change it and send the whole part again.',
    });
    expect(answer().next).toMatch(/But say in one of them which thread is not cut and why.*never call it cut or real/); // prettier-ignore
    // Asked for it again, the same part is no way to get it: the reason is told once more.
    ai.queue(stud({ Length: { value: 33 } }), { say: 'It would break through the wall.' });
    await send('make the M3 real');
    expect(answer()).toMatchObject({ saved: false, sameAsProposal: 2 });
    expect(answer().threads['Tapped hole']).toContain('it would break through the wall');
    // Where the build says what helps, with its numbers, that is what is told.
    const say = 'The bevel ends as deep as the thread, but for a hair. Make it 0.75 mm deep.';
    t.designs.marked = { 'Outside thread': { why: 'close', say } };
    ai.queue(stud({ Length: { value: 34 } }), { say: 'The stud is ready.' });
    await send('longer still');
    expect(answer().threads['Outside thread']).toBe(`only marked: ${say} Where the size is your own, change it and send the whole part again.`); // prettier-ignore
  });

  it('is nothing to speak of in a part without one', async () => {
    const plate = SAMPLE_DESIGNS[0]!.recipe;
    ai.reply(proposal(plate.sizes, plate.steps), { say: 'The plate is ready.' });
    await send('A plate', { bridge: 5 });
    expect(answer().threads).toEqual({});
    expect(answer().next).not.toMatch(/thread/);
  });

  it('is only a mark in a SolidWorks with a COAL from before: said with the part, and with later messages', async () => {
    const MARKS = 'In their SolidWorks the threads are not cut: COAL there needs an update';
    ai.reply(stud(), { say: 'The stud is ready.' });
    await send('An M6 stud', { bridge: 5 });
    expect(answer().threads['Outside thread']).toBe('cut');
    expect(answer().next).toContain('press Build in SolidWorks');
    expect(answer().next).toContain(MARKS);
    ai.queue({ say: 'COAL there needs an update.' });
    await send('why no thread?', { bridge: 5 });
    expect(ai.turns.at(-1)!.prompt).toContain(MARKS);
    ai.queue({ say: 'It is cut.' });
    await send('and now?');
    expect(ai.turns.at(-1)!.prompt).not.toContain(MARKS);
    // Where Build can't work at all that is said, and nothing of marks.
    ai.queue({ say: 'COAL needs an update.' });
    await send('and there?', { bridge: 1 });
    expect(ai.turns.at(-1)!.prompt).toContain('too old for this part');
    expect(ai.turns.at(-1)!.prompt).not.toContain(MARKS);
  });

  it('is no matter of an update where COAL itself cut none: only the reason is told', async () => {
    t.designs.marked = { 'Outside thread': 'many', 'Tapped hole': 'many' };
    ai.reply(stud(), { say: 'Its threads are only marked.' });
    await send('An M6 stud', { bridge: 5 });
    expect(answer().threads['Outside thread']).toContain('more thread than COAL can cut');
    expect(answer().next).not.toContain('update');
    ai.queue({ say: 'There is too much of it.' });
    await send('why no thread?', { bridge: 5 });
    expect(ai.turns.at(-1)!.prompt).toContain('Build works for this part');
    expect(ai.turns.at(-1)!.prompt).not.toContain('update');
    // One that COAL did cut waits for the update all the same.
    t.designs.marked = { 'Tapped hole': 'many' };
    ai.queue(stud({ Length: { value: 33 } }), { say: 'COAL there needs an update.' });
    await send('a bit longer', { bridge: 5 });
    expect(answer().next).toContain('COAL there needs an update');
  });

  it('is tried again when COAL had no time left for it: the same part is sent, and no more than that', async () => {
    t.designs.marked = { 'Tapped hole': 'late' };
    const inTime = () => {
      t.designs.marked = {};
      return stud().input;
    };
    const from = ai.results.length;
    ai.reply(stud(), stud(), { tool: 'propose_design', input: inTime }, { say: 'It is ready.' });
    await send('An M6 stud');
    const [late, stillLate, cut] = ai.results.slice(from).map(told);
    expect(late.threads['Tapped hole']).toBe('only marked: COAL had no time left to cut it. Send the same part again, and it tries once more.'); // prettier-ignore
    // It tried, so that is no longer what helps: one answer never says to send it again and not to.
    expect(stillLate).toMatchObject({ saved: false, sameAsProposal: 1 });
    expect(stillLate.threads['Tapped hole']).toBe('only marked: COAL had no time left to cut it.');
    expect(stillLate.next).toContain('Do not send it again');
    expect(cut).toMatchObject({ saved: true, threads: { 'Tapped hole': 'cut' } });
  });

  it('is told of the part as SolidWorks built it, with what helps there', async () => {
    ai.reply(stud(), { say: 'The stud is ready.' });
    await send('An M6 stud');
    const facts = { sizeMm: { x: 60, y: 12, z: 3 }, volumeMm3: 1900 };
    await ok(call('POST', `/designs/${design}/proposals/1/built`, 'designer', { facts, threads: ['Outside thread'], bridge: BRIDGE_VERSION })); // prettier-ignore
    const threads = async (more: object) => {
      ai.queue({ tool: 'read_design' }, { say: 'SolidWorks could not cut it.' });
      await send('why no thread in the hole?', more);
      return answer().part.threads;
    };
    expect(await threads({})).toEqual({
      'Outside thread': 'cut',
      'Tapped hole':
        'cut by COAL, and only marked in their SolidWorks. The rest of the part is right, and they did nothing wrong. They build it again, and if it stays so they tell us. COAL’s STEP file has the real thread.',
    });
    expect((await threads({ bridge: 5 }))['Tapped hole']).toContain('COAL there needs an update for that'); // prettier-ignore
  });

  it('is told with what helps there, by what became of it when the part was built', async () => {
    const part = await partOf(stud().input);
    const inHole = (built: object, bridge = BRIDGE_VERSION) => {
      const all = { onlyMarked: ['Tapped hole thread'], untried: [], bridge: BRIDGE_VERSION, ...built }; // prettier-ignore
      return whatBecameOf({ ...part, built: all as unknown as DesignProposal['built'] }, bridge)['Tapped hole']; // prettier-ignore
    };
    expect(inHole({})).toMatch(/They build it again, and if it stays so they tell us/);
    // One like it hung SolidWorks: however often the part is built, it isn't tried there again.
    const untried = inHole({ untried: ['Tapped hole thread'] });
    expect(untried).toMatch(/doesn’t try it there any more\. To build the part again can’t help/);
    expect(untried).not.toMatch(/They build it again/);
    // Built by a COAL there that cut none, which is newer now, or may be.
    expect(inHole({ bridge: 5 })).toMatch(/It can now: they build the part again/);
    expect(inHole({ bridge: 5 }, 0)).toMatch(/Once it is updated they build the part again/);
  });

  it('is neither cut nor marked where a mark has no edge to hang on, in COAL and in SolidWorks', async () => {
    t.designs.onRoundSide = ['Tapped hole'];
    const cut = await partOf(stud().input);
    t.designs.marked = { 'Tapped hole': 'wall' };
    const part = await partOf(stud().input);
    expect(whatBecameOf(part)['Tapped hole']).toMatch(/^neither cut nor marked: it would break through the wall/); // prettier-ignore
    expect(toSayOfThreads(part, {})).toContain(
      'say in one of them which thread is not cut and why',
    );
    // Cut by COAL, and not there: nothing stands in its place in SolidWorks.
    const built = { onlyMarked: ['Tapped hole thread'], untried: [], bridge: BRIDGE_VERSION } as unknown as DesignProposal['built']; // prettier-ignore
    expect(whatBecameOf({ ...cut, built }, BRIDGE_VERSION)).toEqual({
      'Outside thread': 'cut',
      'Tapped hole': expect.stringMatching(/^cut by COAL, and neither cut nor marked in their SolidWorks\. The rest of the part is right.*add the thread there by hand/), // prettier-ignore
    });
  });

  it('is no mark as they asked where none can stand: it can only be cut', async () => {
    const { sizes, steps } = stud().input;
    const hole = steps.find((s: any) => s.do === 'hole') as any;
    const marked = { ...hole, thread: { ...hole.thread, onlyMark: true } };
    const asked = { sizes, steps: steps.map((s) => (s === hole ? marked : s)) };
    expect(whatBecameOf(await partOf(asked))['Tapped hole']).toBe('only marked: as they asked.');
    t.designs.onRoundSide = ['Tapped hole'];
    expect(whatBecameOf(await partOf(asked))['Tapped hole']).toBe(
      'neither cut nor marked: they asked for a mark, and SolidWorks can’t put one there. Offer to cut it.',
    );
  });

  it('is told of the copies of a hole as of that hole: they are marked where it is', async () => {
    const { sizes, steps } = stud().input;
    const four = { do: 'repeat_circle', name: 'Holes', of: 'Tapped hole', axis: 'X', count: '=Number' }; // prettier-ignore
    const row = { sizes: [...sizes, { name: 'Number', value: 4, unit: 'count', ...own }], steps: [...steps, four] }; // prettier-ignore
    const states = async () => {
      const { 'Tapped hole': first, Holes: copies } = whatBecameOf(await partOf(row));
      return [first, copies].map((what) => what!.split(':')[0]);
    };
    t.designs.marked = { 'Tapped hole': 'wall' };
    expect(await states()).toEqual(['only marked', 'only marked']);
    t.designs.onRoundSide = ['Tapped hole'];
    expect(await states()).toEqual(['neither cut nor marked', 'neither cut nor marked']);
  });

  it('is what the reviewer of a picture is told of a thread that can’t be seen on ours', async () => {
    const dot = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', 'base64'); // prettier-ignore
    const picture = await w.upload('designer', 'like-this.png', dot, 'outside');
    t.designs.marked = { 'Tapped hole': 'failed' };
    const fromPicture = { inView: ['+Z', '-Y'], up: '+Y' };
    ai.look('OUTLINE: a stud.\nTHREAD: on the shaft, about 18 turns, fine.', 'SAME').reply(stud({}, { fromPicture }), { say: 'The stud is ready.' }); // prettier-ignore
    await send('Make this', { fileIds: [picture] });
    const { prompt } = ai.looks.at(-1)!;
    expect(prompt).toContain('only marked, so that they look plain: M3 × 0.5 in a hole.');
    expect(prompt).not.toContain('M6');
    // What the answer has to say of it is not lost behind the comparison.
    expect(answer().next).toMatch(/Do not send it again.*three short sentences.*which thread is not cut and why/); // prettier-ignore
  });
});

describe('a part from before COAL cut threads (R23)', () => {
  const asBefore = () =>
    t.deps.db
      .update(designProposals)
      .set({ facts: sql`${designProposals.facts} - 'threads'` })
      .where(eq(designProposals.designId, design));

  it('says so when it is looked at, and is made anew when it is sent again, with its threads cut', async () => {
    ai.reply(stud(), { say: 'The stud is ready.' });
    await send('An M6 stud');
    await asBefore();
    ai.queue({ tool: 'read_design' }, stud(), { say: 'Its threads are cut now.' });
    await send('why no thread? make it real');
    const [seen, made] = ai.results.slice(-2).map(told);
    expect(seen.part.threads).toEqual({
      // Sent again as it is, a bone screw got the machine thread its mark had, and nobody was told.
      'Outside thread': 'only marked: COAL made this part before it could cut threads. To have it cut, send the part again. A bone screw first needs its own pitch and “form”: its mark has those of a machine thread.', // prettier-ignore
      'Tapped hole': expect.stringContaining('send the part again'),
    });
    expect(made).toMatchObject({ saved: true, proposal: 2, threads: { 'Outside thread': 'cut', 'Tapped hole': 'cut' } }); // prettier-ignore
    expect((await read()).part.words.join()).toContain('Cut an M6 × 1 thread');
  });
});

describe('a thread that is only to be marked', () => {
  const marked = (change?: Change) => boneScrew(change, { onlyMark: true, form: undefined });

  it('is no way past the question for its form: only the designer’s own words ask for a mark', async () => {
    const from = ai.results.length;
    ai.reply(boneScrew({}, { form: undefined }), marked(), boneScrew(), { say: 'The screw is ready.' }); // prettier-ignore
    const { message } = await send('bone screw, pitch 2');
    const [asked, mark, made] = ai.results.slice(from);
    // What is wrong is for the designer too, and what to do about it for the assistant.
    expect(told(asked!).problems[0]).toMatchObject({ code: 'thread_form', help: expect.stringContaining('Tell its form') }); // prettier-ignore
    expect(mark).toContain('“Bone thread” has “onlyMark”, and COAL finds no wish for that');
    expect(told(made!)).toMatchObject({ saved: true, threads: { 'Bone thread': 'cut' } });
    const steps = message.parts.flatMap((p: { items?: { label: string; ok: boolean }[] }) => p.items ?? []); // prettier-ignore
    expect(steps[1]).toMatchObject({ label: 'Checked its threads', ok: true });
  });

  it('is taken where they ask for it, and stays as it was when they ask for something else', async () => {
    ai.reply(marked(), { say: 'The screw is ready, its thread only marked, as you asked.' });
    await send('bone screw, show the thread only');
    expect(answer().threads).toEqual({ 'Bone thread': 'only marked: as they asked.' });
    // In a new chat nobody has said so, and the part they have still does.
    await newChat();
    ai.reply(marked({ Length: { value: 45 } }), { say: 'The screw is ready.' });
    await send('a bit longer');
    expect(answer()).toMatchObject({ saved: true, proposal: 2 });
  });
});

describe('the core of a bone thread', () => {
  const ASKS =
    'ask them in one of them to check the core of “Bone thread” (4): that is your own proposal';

  it('is the one size the answer asks for, and once', async () => {
    ai.reply(boneScrew(), { say: 'How wide is its core? I took 4.' });
    await send('bone screw 6 x 40');
    expect(answer().next).toContain(ASKS);
    ai.queue(boneScrew({ Length: { value: 45 } }), { say: 'The screw is ready.' });
    await send('you decide, but a bit longer');
    expect(answer()).toMatchObject({ saved: true, proposal: 2 });
    expect(answer().next).not.toContain('ask them in one of them');
  });

  const HA = { Width: 3.5, Pitch: 1.25, Core: 2.4, Crest: 0.1, 'Slanted side': 35, 'Steep side': 3, 'Root radius': 0.8, 'Steep radius': 0.2 }; // prettier-ignore
  const asHA = Object.fromEntries(Object.entries(HA).map(([name, value]) => [name, { value }]));

  it('is nothing to ask for where they gave it, or named the standard it is from', async () => {
    ai.reply(boneScrew({ Core: { source: 'given' } }), { say: 'The screw is ready.' });
    await send('bone screw 6 x 40, core 4');
    expect(answer().next).not.toContain('ask them in one of them');
    ai.queue(boneScrew(asHA), { say: 'The screw is ready.' });
    await send('rather a 3.5 cortical screw');
    expect(answer()).toMatchObject({ saved: true });
    expect(answer().next).not.toContain('ask them in one of them');
    // Another core than the standard's is their question again.
    ai.queue(boneScrew({ ...asHA, Core: { value: 2.6 } }), { say: 'How wide is its core?' });
    await send('a bit stronger');
    expect(answer().next).toContain('ask them in one of them to check the core');
  });

  /**
   * What the answer has to say of a screw whose core is told in this way, with no chat around it. `since`: the same screw
   * stands already, and this is what they wrote after it was made.
   */
  const toSay = (core: string, change: Change = {}, more: object[] = [], since?: string) => {
    const { sizes, steps } = boneScrew(change).input;
    const recipe = DesignRecipe.parse({ sizes: [...sizes, ...more], steps });
    (recipe.steps[1] as { form: { core: string } }).form.core = core;
    const solved = solveDesign(recipe);
    if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
    const part = { ...recipe, kind: 'part', solid: solved.steps } as DesignProposal;
    return toSayOfThreads(part, since === undefined ? {} : { said: since, lastPart: { solid: part.solid, since } }); // prettier-ignore
  };

  it('is asked for however the assistant tells its own: as a size, or worked out from the width and the pitch', () => {
    const given = { Width: { source: 'given' }, Pitch: { source: 'given' } };
    for (const core of ['=Width - 0.85*Pitch', '=Width*2/3', '=2/3 * Width']) {
      expect(toSay(core, given), core).toContain('ask them in one of them to check the core of “Bone thread”'); // prettier-ignore
    }
    const worked = { source: 'worked_out', from: 'the width less 0.85 of the pitch' };
    expect(toSay('=Core', { ...given, Core: worked })).toContain('ask them in one of them');
    const height = { name: 'Thread height', value: 0.9, ...own };
    expect(toSay('=Width - 2*Thread height', given, [height])).toContain('ask them in one of them');
  });

  it('is nothing to ask for where it follows from another size of theirs, or stands in their picture', () => {
    const height = { name: 'Thread height', value: 0.9, source: 'given' };
    expect(toSay('=Width - 2*Thread height', {}, [height])).not.toContain(
      'ask them in one of them',
    );
    const drawn = { Core: { source: 'read_off', from: 'their drawing' } };
    expect(toSay('=Core', drawn)).not.toContain('ask them in one of them');
    // They stand behind it: they checked it beside the part. But not beside the next one they want.
    const checked = { Core: { confirmed: true } };
    expect(toSay('=Core', checked, [], 'make screw longer')).not.toContain('ask them in one of them'); // prettier-ignore
    expect(toSay('=Core', checked, [], 'now a pedicle screw')).toContain('ask them in one of them');
  });

  it('is proposed by one rule, in the instructions and in what COAL says of a thin one', () => {
    const [, share] = /two thirds of its width, or its width less ([\d.]+) of the pitch where that is more/.exec(DESIGN_RULES)!; // prettier-ignore
    const proposed = (width: number, pitch: number) => {
      const { sizes, steps } = boneScrew({ Width: { value: width }, Pitch: { value: pitch }, Core: { value: width / 2 }, 'Root radius': { value: 0.2 }, 'Steep radius': { value: 0.1 } }).input; // prettier-ignore
      const recipe = DesignRecipe.parse({ sizes, steps });
      const solved = solveDesign(recipe);
      if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
      const [thin] = thinCores({ ...recipe, solid: solved.steps }, 'bone screw');
      return Number(/Propose ([\d.]+) instead/.exec(thin!.help!)![1]);
    };
    // The first is thickest by its pitch, and the second by its width.
    expect(proposed(6, 1.6)).toBeCloseTo(6 - Number(share) * 1.6, 1);
    expect(proposed(6, 2.6)).toBeCloseTo((6 * 2) / 3, 1);
  });

  it('is asked for where the assistant took a standard that nobody named, and for bone threads only', async () => {
    ai.reply(boneScrew(asHA), { say: 'How wide is its core? I took 2.4.' });
    await send('bone screw 3.5 x 40');
    expect(answer().next).toContain('ask them in one of them to check the core');
    const trapezoid = { form: { core: '=Core', crest: '=Crest', slanted: 15, steep: 15 } };
    ai.queue(boneScrew({ Width: { value: 8 }, Pitch: { value: 1.5 }, Core: { value: 6.2 }, Crest: { value: 0.55 } }, trapezoid), { say: 'The screw is ready.' }); // prettier-ignore
    await send('rather a trapezoid thread for the distractor');
    expect(answer()).toMatchObject({ saved: true });
    expect(answer().next).not.toContain('ask them in one of them');
  });
});

describe('what a designer would ask of a thread', () => {
  it('is told before anything is answered', async () => {
    ai.reply(
      proposal(
        [...boneScrew().input.sizes, { name: 'Starts', value: 2, unit: 'count' }],
        boneScrew({}, { starts: '=Starts' }).input.steps,
        { Pitch: { value: 4 }, 'Steep radius': { value: 0.5 }, Starts: { source: 'given', from: '' } },
      ),
      { say: 'One turn takes it 8 mm on.' },
    ); // prettier-ignore
    await send('bone screw 6 x 40, double lead');
    expect(answer().noticed).toEqual([
      'One turn takes “Bone thread” 8 mm on: 2 starts of 4. If 4 is meant for one turn, its pitch is 2.',
    ]);
    // A pitch they gave stands: what is noticed of it is told, and nothing is built another way.
    expect(answer().next).toMatch(/^First see “noticed”.*never by changing a size they gave.*say it in one sentence, with its numbers/); // prettier-ignore
    expect(DESIGN_RULES).toContain(
      'never build it another way: what COAL notices of it you tell them',
    );
  });
});

describe('a thread that is left out', () => {
  const asked = (what: string) => {
    const tool = aiToolDefs({ filling: false, design: true }).find((d) => d.name === 'propose_design')!; // prettier-ignore
    const why = tool.refuse!({ sizes: [], steps: [], leftOut: [{ what }] } as never, { chatId: '', drawn: 0, sent: 0, left: 400_000, pictured: false }); // prettier-ignore
    return why === null ? null : typeof why === 'string' ? why : why.text;
  };

  it('is asked for once more where it is a thread and nothing else: it can be cut', () => {
    for (const what of [
      'the thread',
      'the spiral of the thread',
      'the bone thread on the shaft: a plain shaft stands there',
      'the 60° thread',
      'the 60 degree thread',
      'the helix of the M4 thread',
      'the second start of the thread',
      'the M4 thread in the hole',
      'the 1/4-20 thread',
      'the threaded hole: a plain hole stands there',
      'the thread, only marked',
      'the M4 thread, 12 deep',
      'the M6 thread on the shaft, 30 mm long',
    ]) {
      expect(asked(what), what).toContain('a thread is really cut');
    }
    // It is no order to put a straight one on a cone all the same.
    expect(asked('the thread in the holes')).toContain('none on a cone, as in a locking hole: one like that stays left out'); // prettier-ignore
  });

  it('is asked for with what can be made beside it, and with nothing else', () => {
    expect(asked('the hex socket and the thread')).toMatch(/six-sided.*and a thread is really cut/);
    expect(asked('the thread, the slot; the ball end')).toMatch(/a slot or a pocket.*one arc.*and a thread is really cut/); // prettier-ignore
    // A hole at an angle can be made, with its thread.
    expect(asked('the tilted M4 hole and its thread')).toMatch(/with “tilt”, and a thread is really cut.*also in one at an angle/); // prettier-ignore
    for (const what of [
      'the diamond knurl and the thread',
      'the thread and the core that narrows',
      'the thread, and the slot in the joint',
      'the thread in the holes, which locks the screw heads',
      'the thread in the holes and where the cones begin',
    ]) {
      expect(asked(what), what).toBeNull();
    }
  });

  it('is left out where it can’t be made: on a cone, at an angle, on a core that narrows, or fading out', () => {
    for (const what of [
      // In a locking hole: a straight one looks right there, and no locking screw holds in it.
      'the thread in the cone of the locking holes',
      'the thread in the plate holes that locks the screw heads',
      'the threads that lock the screws',
      'the thread for the locking screws',
      'the locking thread of the holes',
      'the lock thread',
      'the thread of the six holes: plain countersinks stand there',
      'the thread in the combination holes',
      'the thread in the round half of the combination holes',
      'the screw-head threads of the plate',
      'the double-lead thread of the VA holes',
      'the variable angle thread',
      'the thread on the head of the screw',
      'the thread on the screw head: a plain cone stands there',
      'the threaded holes of the plate',
      'the thread for the screw heads',
      'the thread in the round holes for the 3.5 screws',
      'the thread in the holes that holds the screw head',
      // At an angle COAL cuts one and SolidWorks doesn't: where it is named, somebody may have meant that.
      'the 15° M4 threaded hole',
      'the M4 thread in the hole at 15 degrees',
      'the M4 threaded hole at 15 degrees in the side',
      'the M4 thread in the angled hole',
      'the threaded hole that goes in at 20 degrees',
      'the thread in the hole along the bend',
      'the oblique threaded hole',
      // Another form than the steps have.
      'the conical thread: a plain cone stands there',
      'the tapered thread',
      'the tapered end of the thread',
      'the pipe thread G 1/4',
      'the NPT thread',
      'the NPT 1/8 thread in the end',
      'the core that narrows to the tip',
      'the tapered core of the screw',
      'the dual core of the screw',
      'the conical core',
      'the core that gets thicker to the head',
      'the screw core that widens towards the head',
      'the thread that fades out at the head',
      'the thread that gets shallower at the head',
      'the thread that starts gradually',
      'the thread that ends softly',
      'the thread run-out',
      'the lead-in of the thread',
      'the blunt start of the thread',
      'the changing pitch of the thread',
      'the pitch that gets smaller to the head',
      'the shorter pitch at the head',
      'the double thread of the tip that becomes four at the head',
      // Something at a thread that is none.
      'three cutting flutes through the thread',
      'the self-tapping cut in the thread',
      'the thread-forming tip',
      'the thread start chamfer',
      'the diamond knurl beside the thread',
      'the spiral flutes of the drill',
      'the rounded root of the M4 thread',
      'the root radius of the M6 thread',
      'the thread tolerance 6H',
      'the thread relief',
      'the thread insert (Helicoil)',
      'the hub thread of the screw',
    ]) {
      expect(asked(what), what).toBeNull();
    }
  });
});
