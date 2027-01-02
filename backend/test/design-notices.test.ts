import { SAMPLE_DESIGNS } from '@coal/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pdf, ScriptedAi } from './fakes';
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
const send = (text: string, more: object = {}) =>
  ok(call('POST', `/ai/chats/${chat}/messages`, 'designer', { text, ...more }));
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
      { what: 'the spiral flutes, at 30 degrees to the length' },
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
    expect(answer().next).toMatch(
      /^First see “noticed”: put it right and send the whole part again/,
    );
    // The outline is put right, and the 60 they gave stays.
    expect(answer().next).toContain('never by changing a size they gave');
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

describe('what COAL notices of a part made from a picture', () => {
  // The smallest real picture: a white dot.
  const dot = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', 'base64'); // prettier-ignore
  /** The plate they gave a length of 60, which comes out longer, corrected so often. */
  const drawn = (width: number, corrects?: string) =>
    propose(
      'plate',
      { Length: { source: 'given', from: '' }, Width: { value: width } },
      { fromPicture: { inView: ['+Z', '-Y'], up: '+Y', ...(corrects && { corrects }) } },
    );
  const ask = async (looks: string[], ...steps: Parameters<ScriptedAi['reply']>) => {
    const picture = await w.upload('designer', 'like-this.png', dot, 'outside');
    const from = ai.results.length;
    ai.look('OUTLINE: a flat plate.', ...looks).reply(...steps, { say: 'The plate is ready.' });
    await send('Make this one, 60 long', { fileIds: [picture] });
    return ai.results.slice(from).map(told);
  };
  afterEach(() => {
    t.designs.measures = { x: 60, y: 12, z: 3 };
    t.designs.rounded = [];
  });

  it('is told before anything else, though the part has the shape of the picture: it may be put right', async () => {
    t.designs.measures = { x: 60.7, y: 12, z: 3 };
    const [first] = await ask(['SAME'], drawn(12));
    expect(first).toMatchObject({
      saved: true,
      noticed: [expect.stringContaining('measures 60.7 mm')],
      comparedWithTheirPicture: { wrong: [], couldBeCloser: [] },
    });
    // “Do not send it again” took back what it is told to do with that.
    expect(first.next).toMatch(/^First see “noticed”: put it right and send the whole part again.*your part has its shape.*You may correct it 2 more times.*three short sentences/); // prettier-ignore
    expect(first.next).not.toContain('Do not send it again');
  });

  it('is told with what is wrong beside the picture, and where nobody could compare the two', async () => {
    t.designs.measures = { x: 60.7, y: 12, z: 3 };
    const [wrong, unread] = await ask(['WRONG: a hole is missing', 'I can’t compare these.'], drawn(12), drawn(12.1, 'a hole was missing')); // prettier-ignore
    expect(wrong.next).toMatch(/^First see “noticed”.*Put right everything under “wrong”/);
    // What the designer can do with it, and how to answer, is not lost with the comparison.
    expect(unread.next).toMatch(/^First see “noticed”.*Compare it with the designer’s picture yourself.*Otherwise answer the designer\. The designer sees it now.*three short sentences/); // prettier-ignore
  });

  it('is said, and no longer put right, once the part was corrected as often as it may be', async () => {
    t.designs.measures = { x: 60.7, y: 12, z: 3 };
    t.designs.rounded = [{ step: 'Blend', at: [[0, -60, 0]] }];
    const looks = ['WRONG: a', 'WRONG: b', 'SAME'];
    const answers = await ask(looks, drawn(12), drawn(12.1, 'a'), drawn(12.2, 'b'));
    const { next } = answers[2];
    expect(next).toMatch(/“noticed” stays: say it in one sentence, with its numbers/);
    expect(next).toContain('Do not send it again');
    expect(next).not.toMatch(/send the whole part again/);
  });

  it('is nothing to speak of where there is nothing', async () => {
    const [first] = await ask(['SAME'], drawn(12));
    expect(first.next).toMatch(/^Compared with the designer’s picture, your part has its shape\. Do not send it again\./); // prettier-ignore
  });
});

describe('what stands at an angle', () => {
  it('can be made, so it is asked for where the part leaves it out', async () => {
    const lines = ['the barrel tilted by 135 degrees', 'the two angled screw holes', 'the 130° screw hole', 'the oblique slot']; // prettier-ignore
    for (const [i, what] of lines.entries()) {
      const script = [propose('plate', {}, { leftOut: [{ what }] }), propose('plate'), { say: 'Ready.' }]; // prettier-ignore
      if (i === 0) ai.reply(...script);
      else ai.queue(...script);
      const before = ai.results.length;
      await send('a side plate');
      expect(ai.results[before], what).toMatch(/^Not sent\. .*with “tilt”/);
    }
  });

  it('is told by where it goes in and where it comes out, and is put right only where that is wrong', async () => {
    const at = (x: number, y: number, z: number) => ({ at: [x, y, z], looks: z > 0 ? '+Z' : '-Z' });
    t.designs.through = [{ step: 'Right seat', at: [[{ from: at(11, 0, 6), to: at(12, 2.8, 0) }]] }] as never; // prettier-ignore
    ai.reply(propose('angled-plate'), { say: 'The plate is ready.' });
    await send('a plate with two screw seats at an angle');
    const { saved, goesThrough, next, noticed } = answer();
    expect(saved).toBe(true);
    expect(goesThrough).toEqual({ 'Right seat': [expect.stringMatching(/^in at X 11, Y 0, Z 6 .*out at X 12, Y 2\.8, Z 0 /)] }); // prettier-ignore
    expect(next).toMatch(/^See “goesThrough”.*never by changing an angle they gave\. If it is, go on\. The designer sees it now/); // prettier-ignore
    expect(noticed).toBeUndefined();
    t.designs.through = [];
    ai.queue(propose('plate'), { say: 'The plate is ready.' });
    await send('now without them');
    expect(answer()).not.toHaveProperty('goesThrough');
  });

  it('is noticed where it crosses what it should run along', async () => {
    const { steps } = recipeOf('angled-barrel');
    // The bore comes from the other end of the barrel and is tilted toward the same side.
    const turned = steps.map((s) => (s.do === 'hole' ? { ...s, from: '=Thickness + Barrel length', to: '=-Thickness' } : s)); // prettier-ignore
    ai.reply(propose('angled-barrel', {}, { steps: turned }), propose('angled-barrel'), { say: 'Ready.' }); // prettier-ignore
    const before = ai.results.length;
    await send('a side plate with its barrel at 120 degrees');
    const [crossed, right] = ai.results.slice(before).map(told);
    expect(crossed.noticed).toEqual([expect.stringContaining('so they cross')]);
    expect(crossed.next).toMatch(/^First see “noticed”/);
    expect(right.noticed).toBeUndefined();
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

describe('the name of a file they attached', () => {
  it('is no word of theirs: no number in it is given by them, and nothing in it asks for a mark', async () => {
    const file = await w.upload('designer', 'schematic of plate 9.75.pdf', pdf(['Made-up plate.']), 'outside'); // prettier-ignore
    ai.reply({ say: 'What is it for?' });
    await send('see this', { fileIds: [file] });
    // The assistant is told its id with its name, and there are numbers in that as well.
    const inId = Number(/-(7\d*)/.exec(file)![1]);
    const given = (value: number) => ({ value, source: 'given', from: '' });
    const steps = recipeOf('stud').steps.map((s) =>
      s.do === 'hole' ? { ...s, thread: { ...s.thread!, onlyMark: true as const } } : s,
    );
    ai.queue(
      propose('plate', { Width: given(9.75), Length: given(inId) }),
      propose('stud', {}, { steps }),
      { say: 'It is ready.' },
    );
    await send('a stud with a tapped hole in its end');
    const [numbers, mark] = ai.results.slice(-2);
    const said = told(numbers!).problems?.map((p: { detail: string }) => p.detail);
    expect(said).toContainEqual(expect.stringContaining('they never wrote 9.75'));
    expect(said).toContainEqual(expect.stringContaining(`they never wrote ${inId}`));
    expect(mark).toContain('“Tapped hole” has “onlyMark”');
  });
});
