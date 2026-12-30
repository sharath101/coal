import { SAMPLE_DESIGNS } from '@coal/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ScriptedAi } from './fakes';
import { createTestApp, type TestApp } from './helpers';
import { createWorld, type World } from './world';

/**
 * What COAL tells the assistant about a part that stands, or won't take from it (docs/designs.md
 * #what-coal-notices-by-itself). In seven parts of 35 something was wrong and nobody was told
 * (docs/ai-issues.md, R19 to R22): the builder's part of it is in builder.test.ts.
 */
let t: TestApp;
let w: World;
let project: string;
let design: string;
let chat: string;
const ai = new ScriptedAi();

const call = (...args: Parameters<World['call']>) => w.call(...args);
const ok = (res: Promise<{ status: number; body: any }>) => w.ok(res);
const send = (text: string) => ok(call('POST', `/ai/chats/${chat}/messages`, 'designer', { text }));
const read = () => ok(call('GET', `/designs/${design}`, 'designer'));
const told = (result: string) => JSON.parse(result).result;
const answer = () => told(ai.results.at(-1) ?? '{}');

beforeAll(async () => {
  t = await createTestApp({}, { ai });
  w = await createWorld(t);
  project = await w.go('Made-up handle');
});
afterAll(async () => {
  await t?.close();
});
beforeEach(async () => {
  design = (await ok(call('POST', `/projects/${project}/designs`, 'designer', { name: 'Handle' })))
    .id;
  const context = { projectId: project, designId: design };
  chat = (await ok(call('POST', '/ai/chats', 'designer', { context }))).id;
});
afterEach(() => {
  expect(ai.pending).toBe(0);
});

const recipeOf = (key: string) => SAMPLE_DESIGNS.find((s) => s.key === key)!.recipe;
/** A made-up part as the assistant would send it, with other words for some of its sizes. */
const propose = (key: string, change: Record<string, object> = {}, more: object = {}) => {
  const { sizes, steps } = recipeOf(key);
  const own = { source: 'proposed', from: 'a usual size' };
  return {
    tool: 'propose_design',
    input: {
      title: 'A made-up part',
      steps,
      sizes: sizes.map((s) => ({ ...s, ...own, ...change[s.name] })),
      ...more,
    },
  };
};

describe('what stands in the place of what was asked for (R20)', () => {
  it('is no thing that was forgotten: nobody is asked to make a joint out of its slot', async () => {
    const leftOut = [
      { what: 'the slot of the box joint, through which the other half passes' },
      { what: 'the barrel tilted by 135 degrees' },
      { what: 'the diamond knurl: straight lines and square fields stand there' },
      { what: 'the ball-shaped ramp of each hole' },
      { what: 'the taper of the second piece' },
    ];
    const before = ai.results.length;
    ai.reply(propose('plate', {}, { leftOut }), { say: 'One half is ready.' });
    await send('Forceps');
    expect(ai.results.length - before).toBe(1);
    expect(answer()).toMatchObject({ saved: true });
    expect((await read()).part.leftOut).toHaveLength(5);
  });

  it('is told where a rounding went that was picked by its width, and only that', async () => {
    t.designs.rounded = [
      { step: 'Blend', at: [[0, -60, 0]] },
      { step: 'Top edge', at: [[0, 0, 3]] },
    ];
    const { sizes, steps } = recipeOf('plate');
    const round = (name: string, edge: object) => ({ do: 'round', name, radius: '=Small', edges: [edge] }); // prettier-ignore
    const small = {
      name: 'Small',
      value: 0.4,
      unit: 'mm',
      source: 'proposed',
      from: 'a usual size',
    };
    const more = {
      sizes: [...sizes.map((s) => ({ ...s, source: 'proposed', from: 'usual' })), small],
      steps: [
        ...steps,
        round('Blend', { pick: 'circles', diameter: '=Hole' }),
        round('Top edge', { pick: 'face', face: '+Z', which: 'outside' }),
      ],
    };
    ai.reply(propose('plate', {}, more), { say: 'The plate is ready.' });
    await send('A plate, rounded where the stem meets it');
    expect(answer().roundedAt).toEqual({ Blend: [[0, -60, 0]] });
    expect(answer().next).toMatch(/^See “roundedAt”.*leftOut.*three short sentences/);
    t.designs.rounded = [];
    ai.queue(propose('plate'), { say: 'The plate is ready.' });
    await send('Without them');
    expect(answer()).not.toHaveProperty('roundedAt');
  });
});

describe('a size the part just misses (R21)', () => {
  afterEach(() => {
    t.designs.measures = { x: 60, y: 12, z: 3 };
  });

  it('is told, to be put right before anything is answered', async () => {
    t.designs.measures = { x: 60.7, y: 12, z: 3 };
    ai.reply(propose('plate', { Length: { source: 'given', from: '' } }), { say: 'Ready.' });
    await send('A plate 60 long');
    expect(answer().noticed).toEqual([
      'Along X the part measures 60.7 mm from end to end, and “Length” says 60. Something reaches past it, such as an arc that bulges out beyond the corners it goes through.',
    ]);
    expect(answer().next).toMatch(/^First see “noticed”/);
  });

  it('is nothing to tell where the size was their own idea, or the part is right', async () => {
    t.designs.measures = { x: 60.7, y: 12, z: 3 };
    ai.reply(propose('plate'), { say: 'Ready.' });
    await send('A plate');
    expect(answer()).not.toHaveProperty('noticed');
    t.designs.measures = { x: 60, y: 12, z: 3 };
    ai.queue(propose('plate', { Length: { source: 'given' }, Width: { value: 12.5 } }), {
      say: 'Ready.',
    });
    await send('60 long');
    expect(answer()).not.toHaveProperty('noticed');
  });
});

describe('the name of a taper (R22)', () => {
  it('is no size they gave: what is taken for it is proposed', async () => {
    const taper = (source: string) => propose('plate', { Length: { value: 14, source } });
    ai.reply(taper('given'), taper('stated'), taper('proposed'), { say: 'Ready.' });
    const before = ai.results.length;
    await send('A head with a 12/14 taper bore');
    const [first, second, third] = ai.results.slice(before).map(told);
    expect(first.problems[0].detail).toContain('12/14 is the name of a taper');
    expect(second.problems[0].detail).toContain('mark what you took as “proposed”');
    expect(third.saved).toBe(true);
  });
});
