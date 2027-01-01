import { BRIDGE_VERSION, DesignStep, SAMPLE_DESIGNS, type OpenPart } from '@coal/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { aiToolDefs, inputSchemaOf } from '../src/modules/ai/tools';
import { ScriptedAi } from './fakes';
import { createTestApp, type TestApp } from './helpers';
import { createWorld, type World } from './world';

/**
 * What the assistant knows of the part that is open in SolidWorks, and may say of a change to it
 * (docs/designs.md#the-assistant): whether it is a part of this design, that no thread is cut in it, and
 * what the designer settled of the whole part before it.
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
const answer = () => JSON.parse(ai.results.at(-1) ?? '{}').result;
const newChat = async () => {
  const context = { projectId: project, designId: design };
  chat = (await ok(call('POST', '/ai/chats', 'designer', { context }))).id;
};

beforeAll(async () => {
  t = await createTestApp({}, { ai });
  w = await createWorld(t);
  project = await w.go('Made-up screw');
});
afterAll(async () => {
  await t?.close();
});
beforeEach(async () => {
  design = (await ok(call('POST', `/projects/${project}/designs`, 'designer', { name: 'Screw' })))
    .id;
  await newChat();
});
afterEach(() => {
  expect(ai.pending).toBe(0);
});

const own = { source: 'proposed', from: 'a usual size' };
const openPart: OpenPart = {
  title: 'made-up plate',
  builtFrom: null,
  sizeMm: { x: 72, y: 12, z: 3 },
  min: [-36, -6, 0],
  max: [36, 6, 3],
  steps: [{ name: 'Boss-Extrude1', kind: 'Extrusion' }],
  dimensions: [],
  selection: [],
};
/** An M4 hole through the part that is open. */
const holeHere = (thread: object = {}) => ({
  tool: 'propose_change',
  input: {
    title: 'An M4 hole',
    sizes: Object.entries({ Thickness: 3, Thread: 4, Pitch: 0.7 }).map(([name, value]) => ({ name, value, ...own })), // prettier-ignore
    steps: [
      {
        do: 'hole', name: 'New hole', plane: 'XY', at: [[0, 0]], from: '=Thickness', to: 0, diameter: '=Thread - Pitch',
        thread: { diameter: '=Thread', pitch: '=Pitch', ...thread },
      },
    ], // prettier-ignore
  },
});
/** A made-up part as the assistant would send it, this long, with something else said of its threads. */
const part = (key: string, length: number, thread: object = {}) => {
  const { sizes, steps } = SAMPLE_DESIGNS.find((s) => s.key === key)!.recipe;
  return {
    tool: 'propose_design',
    input: {
      title: 'A made-up part',
      sizes: sizes.map((s) => ({ ...s, ...own, ...(s.name === 'Length' && { value: length }) })),
      steps: steps.map((s) => (s.do === 'thread' ? { ...s, ...thread } : s)),
    },
  };
};

describe('a thread in a change to the open part', () => {
  const schemaOf = (name: string) =>
    inputSchemaOf(aiToolDefs({ filling: false, design: true }).find((d) => d.name === name)!);

  it('is told by its numbers alone: none is cut there, so there is no form to tell and no mark to ask for', () => {
    const [whole, change] = ['propose_design', 'propose_change'].map((name) => JSON.stringify(schemaOf(name))); // prettier-ignore
    for (const word of ['steepFaces', 'onlyMark']) {
      expect(whole, word).toContain(word);
      expect(change, word).not.toContain(word);
    }
    // Every kind of step is still there, and the rest of a thread.
    const { items } = (schemaOf('propose_change') as { properties: { steps: { items: { oneOf: { properties: any }[] } } } }).properties.steps; // prettier-ignore
    const kinds = items.oneOf.map((s) => s.properties.do.const);
    expect(kinds).toEqual(DesignStep.options.map((s) => s.shape.do.value));
    const told = items.oneOf.flatMap(({ properties: p }) => (p.do.const === 'hole' ? [p.thread.properties] : p.do.const === 'thread' ? [p] : [])); // prettier-ignore
    expect(told).toHaveLength(2);
    for (const thread of told) {
      expect(Object.keys(thread)).toEqual(expect.arrayContaining(['diameter', 'pitch', 'starts', 'left'])); // prettier-ignore
    }
  });

  it('is only a mark, whichever COAL is there: because it is a change, and never as they asked', async () => {
    // Its instructions say that a change only marks a thread, so a model may well say so itself.
    ai.reply(holeHere({ onlyMark: true }), { say: 'An M4 hole, its thread only marked.' });
    await send('add M4 hole here', { openPart });
    expect(answer()).toMatchObject({
      saved: true,
      threads: { 'New hole': 'only marked: COAL cuts threads only when it makes the whole part.' },
      steps: [expect.stringContaining('only marked')],
    });
    expect(answer().next).toMatch(/say in one of them which thread is not cut/);
  });
});

describe('a change that SolidWorks refused', () => {
  const WHAT = '“New hole” changed nothing in the part. Nothing was kept.';
  const refused = (n: number) =>
    ok(call('POST', `/designs/${design}/proposals/${n}/refused`, 'designer', { what: WHAT }));
  const standing = async () => (await ok(call('GET', `/designs/${design}`, 'designer'))).proposal;

  it('is not sent again as it is, and the assistant is told to send another change, not a whole part', async () => {
    ai.reply(holeHere(), { say: 'Press Do it.' });
    await send('tap this hole M4', { openPart });
    expect(answer()).toMatchObject({ saved: true, proposal: 1 });
    await refused(1);
    // Under another name it is the same change.
    const again = holeHere();
    again.input.title = 'M4 in this hole';
    again.input.steps[0]!.name = 'Tapped hole';
    const beside = holeHere();
    beside.input.sizes.push({ name: 'Place', value: 10, ...own });
    Object.assign(beside.input.steps[0]!, { at: [['=Place', 0]] });
    ai.queue({ tool: 'read_design' }, again, beside, { say: 'I put it 10 mm to the right.' });
    const { message } = await send('SolidWorks could not make it. See what it said, and put it right.', { openPart }); // prettier-ignore
    const [seen, notSent] = ai.results.slice(-3);
    expect(JSON.parse(seen!).result.lastChange.refusedBySolidWorks).toBe(WHAT);
    expect(notSent).toMatch(/^Not sent: this is the change that SolidWorks refused, step for step/);
    expect(notSent).toMatch(/Make the same change in other steps, or say .* what is in its way/);
    // What SolidWorks said can have a name in it that anybody typed: it stands in no order of COAL's.
    expect(notSent).not.toContain('New hole');
    const done = message.parts.flatMap((p: { items?: { label: string; ok: boolean }[] }) => p.items ?? []); // prettier-ignore
    expect(done[1]).toMatchObject({ label: 'SolidWorks could not make this change before', ok: true }); // prettier-ignore
    // At another place it is another one.
    expect(answer()).toMatchObject({ saved: true, proposal: 2 });
    expect(await standing()).toMatchObject({ number: 2, title: 'An M4 hole' });
  });

  it('is another one with another number in it, or for another dimension: that is tried', async () => {
    const longer = (to: number) => ({
      tool: 'propose_change',
      input: { title: 'Longer', sizes: [{ name: 'New length', value: to, ...own }], dimensions: [{ dimension: 'D1@Sketch1', to: '=New length' }] }, // prettier-ignore
    });
    ai.reply(longer(80), { say: 'Press Do it.' });
    await send('make it 80 long', { openPart });
    await refused(1);
    ai.queue(longer(80), longer(75), { say: 'I made it 75 long.' });
    await send('SolidWorks could not make it. See what it said, and put it right.', { openPart });
    expect(ai.results.at(-2)).toMatch(/^Not sent: this is the change that SolidWorks refused/);
    expect(answer()).toMatchObject({ saved: true, proposal: 2 });
    // One that SolidWorks has not refused is no old one, and nor is one from before it.
    ai.queue(longer(75), longer(80), { say: 'Press Do it.' });
    await send('once more', { openPart });
    expect(answer()).toMatchObject({ saved: true, proposal: 4 });
  });
});

describe('a refused change to the edges that are selected', () => {
  it('is another one when it is sent again: they may have selected other edges since', async () => {
    const round = { tool: 'propose_change', input: { title: 'Rounded edges', sizes: [{ name: 'Radius', value: 1, ...own }], steps: [{ do: 'round', name: 'Soft edges', edges: [{ pick: 'selected' }], radius: '=Radius' }] } }; // prettier-ignore
    ai.reply(round, { say: 'Press Do it.' });
    await send('round these edges by 1', { openPart });
    const what = 'SolidWorks can’t make that size on these edges.';
    await ok(call('POST', `/designs/${design}/proposals/1/refused`, 'designer', { what }));
    ai.queue(round, { say: 'Press Do it.' });
    await send('then these', { openPart });
    expect(answer()).toMatchObject({ saved: true, proposal: 2 });
  });
});

describe('what the designer settled of the whole part', () => {
  it('still holds after a change to the open one: the core is asked for once', async () => {
    const ASKS = 'ask them in one of them to check the core';
    ai.reply(part('bone-screw', 14), { say: 'How wide is its core?' });
    await send('bone screw');
    expect(answer().next).toContain(ASKS);
    ai.queue(holeHere(), { say: 'An M4 hole.' });
    await send('add M4 hole here', { openPart });
    ai.queue(part('bone-screw', 19), { say: 'It is 5 longer.' });
    await send('leave the core to you. 5 longer');
    expect(answer()).toMatchObject({ saved: true, proposal: 3 });
    expect(answer().next).not.toContain(ASKS);
  });

  it('still holds after a change to the open one: a mark they asked for stays, also in a new chat', async () => {
    ai.reply(part('stud', 30, { onlyMark: true }), { say: 'The stud is ready.' });
    await send('M6 stud, show the thread only');
    ai.queue(holeHere(), { say: 'An M4 hole.' });
    await send('add M4 hole here', { openPart });
    await newChat();
    ai.reply(part('stud', 35, { onlyMark: true }), { say: 'It is 5 longer.' });
    await send('5 longer');
    expect(answer()).toMatchObject({
      saved: true,
      threads: { 'Outside thread': 'only marked: as they asked.' },
    });
  });
});

describe('a round edge that is selected', () => {
  it('is told with its middle, where a hole is drawn; an older COAL there says only where its rim begins', async () => {
    const rim = { kind: 'edge' as const, from: [11.65, 0, 3], to: [11.65, 0, 3], diameter: 3.3 };
    const selection = [{ ...rim, middle: [10, 0, 3] }, rim];
    ai.reply({ say: 'Which thread?' });
    await send('tap this hole', { openPart: { ...openPart, selection } });
    expect(ai.turns.at(-2)!.prompt).toContain(JSON.stringify(selection));
  });
});

describe('where the open part comes from', () => {
  const told = async (builtFrom: OpenPart['builtFrom']) => {
    ai.queue({ say: 'It is open.' });
    await send('what is open?', { openPart: { ...openPart, builtFrom } });
    return ai.turns.at(-1)!.prompt;
  };

  it('is told as this design or not: the assistant doesn’t know a design by its id', async () => {
    ai.reply({ say: 'Hello.' });
    await send('hello');
    const mine = await told({ designId: design, proposal: 2 });
    expect(mine).toContain('"builtFromThisDesign":true,"proposal":2');
    expect(mine).not.toContain(design);
    const other = '01a2c660-b875-7686-9693-b4dc8097fa90';
    const theirs = await told({ designId: other, proposal: 2 });
    expect(theirs).toContain('"builtFromThisDesign":false');
    expect(theirs).not.toContain(other);
    expect(theirs).not.toContain('"proposal"');
    expect(await told(null)).toContain('"builtFromThisDesign":false');
  });
});
