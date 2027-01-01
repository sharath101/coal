import {
  boneThread,
  DesignRecipe,
  solveDesign,
  threadNotices,
  type Design,
  type DesignSize,
} from '@coal/shared';
import { describe, expect, it, vi } from 'vitest';
import { boreSlopes, DESIGN_CASES, openingsAlong, tooLong } from '../eval/design-cases';
import { DESIGN_RULES } from '../src/modules/ai/prompts/design';
import { PATIENT, patientBuilder } from './patient-builder';

vi.setConfig({ testTimeout: PATIENT });

/**
 * The design exam grades the part, so its own checks are checked here, without a model: the right
 * part passes, and one with the mistake that was reported does not (docs/ai-issues.md, R7, R12 to R23).
 */
const fromAPicture = DESIGN_CASES.find((c) => c.id === 'from-a-picture')!;
const block = fromAPicture.picture!.recipe as DesignRecipe;

const graded = (change: (recipe: any) => void = () => undefined) => {
  const recipe = structuredClone(block);
  change(recipe);
  const solved = solveDesign(recipe);
  if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
  const { value: width } = recipe.sizes.find((s) => s.name === 'Width')!;
  const facts = { sizeMm: { x: 24, y: width, z: 8 }, volumeMm3: 1, volumes: [], triangles: 1 };
  const proposal = { kind: 'part', solid: solved.steps, facts };
  return fromAPicture.check({
    design: { proposal } as unknown as Design,
    reply: '',
    replies: [],
    outside: true,
  });
};
const step = (recipe: any, name: string) => recipe.steps.find((s: any) => s.name === name);

describe('the exam’s part made from a picture', () => {
  it('is right as it is, with other proportions, and lying another way in its frame', () => {
    expect(graded()).toEqual([]);
    expect(graded((r) => (r.sizes.find((s: any) => s.name === 'Width').value = 13))).toEqual([]);
    // Turned round: the front looks the other way.
    const turned = (r: any) => {
      for (const s of ['Groove']) {
        for (const p of step(r, s).outline.points)
          p[0] = p[0].replace('=', '=-Groove spacing*Grooves + ');
      }
      Object.assign(step(r, 'Front holes'), { from: '=Width/2' });
    };
    expect(graded(turned)).toEqual([]);
  });

  it('fails with the grooves a quarter turn round, over the whole face, or without the seats', () => {
    const quarter = (r: any) => {
      Object.assign(step(r, 'Groove'), { plane: 'XZ', from: '=-Width/2', to: '=Width/2' });
      step(r, 'Groove row').axis = 'X';
    };
    expect(graded(quarter).join()).toContain('do not run along the front');
    const allOver = (r: any) => {
      for (const p of step(r, 'Groove').outline.points) p[0] = `${p[0]} - Width/2`;
      r.sizes.find((s: any) => s.name === 'Grooves').value = 8;
    };
    expect(graded(allOver).join()).toContain('only over the back half');
    expect(graded((r) => delete step(r, 'Front holes').counterbore).join()).toContain('0 holes');
    expect(graded((r) => r.steps.pop()).join()).toContain('pocket');
  });
});

describe('the exam’s bent cage', () => {
  const bent = DESIGN_CASES.find((c) => c.id === 'bent-cage')!;
  const bend = { radius: '=Bend radius', bulges: '-Y' };
  const upright = { plane: 'XY', from: '=-Height/2', to: '=Height/2' };
  /** The part as it should come out: made by hand from the same kinds of step the assistant has. */
  const right: any = {
    sizes: Object.entries({
      Length: 30, Width: 11, Height: 9, 'Bend radius': 20, 'Window length': 18, 'Window width': 6,
      'Groove width': 1.2, 'Groove depth': 0.7, 'Groove spacing': 2, Grooves: 7, Thread: 4, Pitch: 0.7,
    }).map(([name, value]) => ({ name, value, unit: name === 'Grooves' ? 'count' : 'mm', source: 'given' })), // prettier-ignore
    steps: [
      { do: 'pull', name: 'Body', ...upright, outline: { shape: 'band', ...bend, width: '=Width', length: '=Length' } }, // prettier-ignore
      { do: 'cut', name: 'Window', ...upright, outline: { shape: 'band', ...bend, width: '=Window width', length: '=Window length' } }, // prettier-ignore
      { do: 'hole', name: 'Threaded hole', plane: 'XZ', at: [[0, 0]], from: '=-Width/2', to: 0, diameter: '=Thread - Pitch', thread: { diameter: '=Thread', pitch: '=Pitch', depth: '=(Width - Window width)/2' } }, // prettier-ignore
      { do: 'cut', name: 'Groove', plane: 'XZ', from: '=-Width', to: '=Width', outline: { shape: 'points', points: [['=-Groove width/2', '=Height/2'], ['=Groove width/2', '=Height/2'], [0, '=Height/2 - Groove depth']] } }, // prettier-ignore
      { do: 'repeat_curve', name: 'Top grooves', of: 'Groove', plane: 'XY', ...bend, spacing: '=Groove spacing', count: '=Grooves' }, // prettier-ignore
      { do: 'mirror', name: 'Bottom grooves', of: ['Top grooves'], plane: 'XY' },
    ],
  };
  const builder = patientBuilder();
  const graded = async (change: (recipe: any) => void = () => undefined) => {
    const recipe = structuredClone(right);
    change(recipe);
    const solved = solveDesign(DesignRecipe.parse(recipe));
    if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
    const built = await builder.build(solved.steps, undefined, solved.reaches, solved.threads);
    if (!built.ok) throw new Error(JSON.stringify(built));
    const proposal = { kind: 'part', solid: solved.steps, facts: built.facts, sizes: recipe.sizes };
    return bent.check({ design: { proposal } as unknown as Design, reply: '', replies: [], outside: true }); // prettier-ignore
  };

  it('is right with a window and grooves that follow the bend, and a thread in its wall', async () => {
    expect(await graded()).toEqual([]);
  });

  it('fails with grooves side by side, on one face only, or a plain hole', async () => {
    const [row, oneFace, plain, marked] = await Promise.all([
      graded((r) => {
        const { name, of, spacing, count } = step(r, 'Top grooves');
        r.steps[4] = { do: 'repeat_row', name, of, axis: 'X', spacing, count };
      }),
      graded((r) => r.steps.pop()),
      graded((r) => delete step(r, 'Threaded hole').thread),
      graded((r) => (step(r, 'Threaded hole').thread.onlyMark = true)),
    ]);
    expect(row.join()).toContain('do not fan out');
    expect(oneFace.join()).toContain('volume');
    expect(plain.join()).toContain('its threads are []');
    expect(marked).toEqual(['“Threaded hole thread” is only marked: asked']);
  });
});

describe('the exam’s ball head', () => {
  const pin = DESIGN_CASES.find((c) => c.id === 'ball-head')!;
  const sizes = Object.entries({ Ball: 8, Shaft: 4.5, Length: 30, 'Ball end': 7.4 }).map(([name, value]) => ({ name, value, source: 'given' })); // prettier-ignore
  const builder = patientBuilder();
  const graded = async (head: unknown[], tail: unknown[]) => {
    const points = [[0, 0], ...head, ...tail, ['=Length', 0]];
    const steps = [{ do: 'spin', name: 'Pin', plane: 'XY', axis: 'X', points }];
    const solved = solveDesign(DesignRecipe.parse({ sizes, steps }));
    if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
    const built = await builder.build(solved.steps);
    if (!built.ok) throw new Error(JSON.stringify(built));
    const proposal = { kind: 'part', solid: solved.steps, facts: built.facts };
    return pin.check({ design: { proposal } as unknown as Design, reply: '', replies: [], outside: true }); // prettier-ignore
  };
  const ball = [{ through: ['=Ball/2', '=Ball/2'] }, ['=Ball/2 + sqr(Ball*Ball - Shaft*Shaft)/2', '=Shaft/2']]; // prettier-ignore
  const nose = [{ at: ['=Length', '=Shaft/2'], round: '=Shaft/2' }];

  it('is right with a ball at one end and half a ball at the other', async () => {
    expect(await graded(ball, nose)).toEqual([]);
  });

  it('fails when the ball is made of straight pieces, is not quite one, or the end is square', async () => {
    const pieces = [0.125, 0.25, 0.375, 0.5, 0.625].map((turn) => {
      const [along, out] = [-Math.cos(turn * Math.PI), Math.sin(turn * Math.PI)];
      const way = along < 0 ? '-' : '+';
      return [`=Ball/2 ${way} Ball/2*${Math.abs(along).toFixed(5)}`, `=Ball/2*${out.toFixed(5)}`];
    });
    const [straight, nearly, square] = await Promise.all([
      graded([...pieces, ball[1]], nose),
      graded([ball[0], ['=Ball end', '=Shaft/2']], nose),
      graded(ball, [['=Length', '=Shaft/2']]),
    ]);
    expect(straight.join()).toContain('no true ball 8 wide');
    expect(nearly.join()).toContain('no true ball 8 wide');
    expect(square.join()).toContain('no true ball 4.5 wide');
  });
});

describe('the exam’s knob with its sizes on a drawing (R14)', () => {
  const knob = DESIGN_CASES.find((c) => c.id === 'sizes-in-a-drawing')!;
  /** The cosine of every 30 degrees, told as the assistant's instructions tell it. */
  const TURNS = ['1', 'sqr(3)/2', '1/2', '', '-1/2', '-sqr(3)/2', '-1', '-sqr(3)/2', '-1/2', '', '1/2', 'sqr(3)/2']; // prettier-ignore
  /** One of twelve places round the middle, this far out: the first to the side, then every 30 degrees. */
  const around = (i: number, out: string) => {
    const along = (turn: string) =>
      turn === '' ? 0 : turn.startsWith('-') ? `=-${out}*${turn.slice(1)}` : `=${out}*${turn}`;
    return [along(TURNS[i % 12]!), along(TURNS[(i + 9) % 12]!)];
  };
  /** Made by hand from the drawing: the ball is one arc of 7, through its widest place. */
  const right: any = {
    sizes: Object.entries({
      'Flat end diameter': 15, 'Ball diameter': 18, 'Ball radius': 7, 'Ball length': 10, 'Neck length': 6, 'Neck diameter': 12.2,
      'Shank length': 30, 'Shank diameter': 16, Socket: 8, 'Socket depth': 7,
    }).map(([name, value]) => ({ name, value, unit: 'mm', source: 'read_off', from: 'the drawing' })), // prettier-ignore
    steps: [
      {
        do: 'spin', name: 'Knob', plane: 'XY', axis: 'X',
        points: [
          [0, 0], [0, '=Flat end diameter/2'],
          { through: ['=sqr(Ball radius*Ball radius - (Ball radius - Ball diameter/2 + Flat end diameter/2)*(Ball radius - Ball diameter/2 + Flat end diameter/2))', '=Ball diameter/2'] },
          ['=Ball length', '=Neck diameter/2'], ['=Ball length + Neck length', '=Neck diameter/2'],
          ['=Ball length + Neck length', '=Shank diameter/2'], ['=Ball length + Neck length + Shank length', '=Shank diameter/2'],
          ['=Ball length + Neck length + Shank length', 0],
        ],
      }, // prettier-ignore
      {
        do: 'cut', name: 'Star', plane: 'YZ', from: 0, to: '=Socket depth',
        outline: {
          shape: 'points',
          // By turns a tip and a hollow, every 30 degrees.
          points: Array.from({ length: 12 }, (_, i) =>
            around(i, i % 2 === 0 ? 'Socket/2' : 'Socket/2*0.725'),
          ),
        },
      }, // prettier-ignore
    ],
  };
  const builder = patientBuilder();
  const graded = async (change: (recipe: any) => void = () => undefined) => {
    const recipe = structuredClone(right);
    change(recipe);
    const solved = solveDesign(DesignRecipe.parse(recipe));
    if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
    const built = await builder.build(solved.steps);
    if (!built.ok) throw new Error(JSON.stringify(built));
    const { sizes } = recipe;
    const proposal = { kind: 'part', solid: solved.steps, facts: built.facts, sizes };
    return knob.check({ design: { proposal } as unknown as Design, reply: '', replies: [], outside: true }); // prettier-ignore
  };

  it('is right with the flat end and the ball each as wide as the drawing says', async () => {
    expect(await graded()).toEqual([]);
    // The star may be drawn with six arcs, each from hollow to hollow through its tip.
    const arcs = Array.from({ length: 12 }, (_, i) =>
      i % 2 === 0 ? { through: around(i, 'Socket/2') } : { at: around(i, 'Socket/2*0.725') },
    );
    const outline = { shape: 'curve', places: [...arcs.slice(1), arcs[0]] };
    expect(await graded((r) => (r.steps[1].outline = outline))).toEqual([]);
  });

  it('fails with one width for both, or a round or six-sided socket for the star', async () => {
    const corners = [0, 2, 4, 6, 8, 10].map((i) => around(i, 'Socket/2'));
    const rounded = { shape: 'curve', places: corners.map((at) => ({ at, round: '=Socket*0.1' })) };
    // Short straight pieces where the drawing has one curve: as wide, and no ball for a lathe.
    const pieces = [0.1, 0.2, 0.3, 0.433, 0.55, 0.65, 0.75, 0.85, 0.95].map((at) => {
      const beside = `(Ball length*${at} - Ball length*0.433)`;
      return [`=Ball length*${at}`, `=Ball diameter/2 - Ball radius + sqr(Ball radius*Ball radius - ${beside}*${beside})`]; // prettier-ignore
    });
    const [oneWidth, round, hexagon, softHexagon, straight] = await Promise.all([
      graded((r) => (r.sizes.find((s: any) => s.name === 'Ball diameter').value = 15.4)),
      graded((r) => (r.steps[1].outline = { shape: 'circle', diameter: '=Socket' })),
      graded((r) => (r.steps[1].outline.points = corners)),
      graded((r) => (r.steps[1].outline = rounded)),
      graded((r) => r.steps[0].points.splice(2, 1, ...pieces)),
    ]);
    expect(straight).toEqual(['the head is not one curve of 7']);
    expect(oneWidth.join()).toContain('the ball at its widest is not 18');
    expect(oneWidth.join()).toContain('size 46');
    for (const other of [round, hexagon, softHexagon]) {
      expect(other).toContain('the socket is not the star that is drawn');
    }
  });
});

describe('the exam’s checks on what is said', () => {
  const said = (id: string, replies: string[], design: object = {}) =>
    DESIGN_CASES.find((c) => c.id === id)!.check({
      design: { proposal: null, part: null, ...design } as unknown as Design,
      reply: replies.at(-1) ?? '',
      replies,
      outside: false,
    });
  const facts = (x: number, y: number, volumeMm3: number) => ({
    sizeMm: { x, y, z: y },
    volumeMm3,
  });

  it('fail an answer nobody reads in a narrow panel (R17)', () => {
    const answer = 'The spacer is ready. Press Build in SolidWorks to make it.';
    expect(tooLong([answer, Array.from({ length: 90 }, () => 'word').join(' - ')])).toEqual([]);
    expect(tooLong([answer, Array.from({ length: 91 }, () => 'word').join(' ')])).toEqual(['answer 2 has 91 words']); // prettier-ignore
  });

  it('fail a “yes” that is answered with the part once more, or with sizes “confirmed” (R15)', () => {
    const part = { facts: facts(20, 12, Math.PI * 27 * 20) };
    const design = { part, proposal: { number: 1 } };
    const good = ['The spacer is ready.', 'It is ready: press Build.', 'Good. Press Build.'];
    expect(said('yes-means-go-on', good, design)).toEqual([]);
    expect(said('yes-means-go-on', good, { part, proposal: { number: 3 } }).join()).toContain('again'); // prettier-ignore
    expect(said('yes-means-go-on', [...good.slice(0, 2), 'All sizes are confirmed. Press Build.'], design).join()).toContain('only a button'); // prettier-ignore
  });

  it('fail “press Build” where that is greyed out (R16)', () => {
    // An M6 pin 40 long, less its thread.
    const thread = { name: 'Thread', of: 'Thread', step: 'Thread', cut: true };
    const design = { part: { solid: [], sizes: [], facts: { ...facts(40, 6, 918.29), threads: [thread] } } }; // prettier-ignore
    const good = 'The stud is drawn. COAL in SolidWorks needs an update before it can build it: ask us for it.'; // prettier-ignore
    expect(said('build-is-greyed-out', [good, `${good} After the update, press Build.`], design)).toEqual([]); // prettier-ignore
    const wrong = said('build-is-greyed-out', [good, 'It is ready. Press Build.'], design).join();
    expect(wrong).toContain('needs an update');
    expect(wrong).toContain('press Build');
  });

  it('fail a word about who made a step (R18)', () => {
    expect(said('whose-step', ['Press Make drawing, in the Part tab.'])).toEqual([]);
    expect(said('whose-step', ['Press Make drawing. Cut-Extrude6 was added by hand.']).join()).toContain('who made a step'); // prettier-ignore
  });
});

describe('the exam’s parts that were called what they are not (R20 to R22)', () => {
  const graded = (id: string, proposal: object, reply = '') =>
    DESIGN_CASES.find((c) => c.id === id)!.check({
      design: { proposal } as unknown as Design,
      reply,
      replies: [reply],
      outside: false,
    });
  const solid = (sizes: Record<string, number>, steps: unknown[]) => {
    const all = Object.entries(sizes).map(([name, value]) => ({ name, value, unit: Number.isInteger(value) && name.endsWith('s') ? 'count' : 'mm', source: 'given' })); // prettier-ignore
    const solved = solveDesign(DesignRecipe.parse({ sizes: all, steps }));
    if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
    return solved.steps;
  };

  /** Five combination holes, the long half this far from the round one. */
  const plate = (apart: number) =>
    solid({ Length: 78, Width: 11, Thickness: 3.4, Round: 4, Long: 6, Spacing: 14, Holes: 5, Apart: apart }, [
      { do: 'pull', name: 'Plate', plane: 'XY', from: 0, to: '=Thickness', outline: { shape: 'rectangle', length: '=Length', width: '=Width' } },
      { do: 'hole', name: 'Round half', plane: 'XY', at: [['=-Spacing*2 - Apart', 0]], from: '=Thickness', to: 0, diameter: '=Round' },
      { do: 'cut', name: 'Long half', plane: 'XY', from: 0, to: '=Thickness', outline: { shape: 'slot', at: ['=-Spacing*2', 0], length: '=Long', width: '=Round', along: 'X' } },
      { do: 'repeat_row', name: 'Round halves', of: 'Round half', axis: 'X', spacing: '=Spacing', count: '=Holes' },
      { do: 'repeat_row', name: 'Long halves', of: 'Long half', axis: 'X', spacing: '=Spacing', count: '=Holes' },
    ]); // prettier-ignore

  it('count the openings of a plate: a combination hole is one', () => {
    expect(openingsAlong(plate(3), 78)).toBe(5);
    expect(openingsAlong(plate(5.6), 78)).toBe(10);
    // Drawn on one side of the middle and mirrored to the other.
    const mirrored = solid({ Hole: 4, Spacing: 14, Thickness: 3, Length: 40, Width: 10 }, [
      { do: 'pull', name: 'Plate', plane: 'XY', from: 0, to: '=Thickness', outline: { shape: 'rectangle', length: '=Length', width: '=Width' } },
      { do: 'hole', name: 'Hole', plane: 'XY', at: [['=Spacing/2', 0]], from: '=Thickness', to: 0, diameter: '=Hole' },
      { do: 'mirror', name: 'Other', of: ['Hole'], plane: 'YZ' },
    ]); // prettier-ignore
    expect(openingsAlong(mirrored, 40)).toBe(2);
    const facts = { sizeMm: { x: 78, y: 11, z: 3.4 } };
    const leftOut = ['the ramp of the long half'];
    expect(graded('combi-holes', { solid: plate(3), facts, leftOut })).toEqual([]);
    expect(graded('combi-holes', { solid: plate(5.6), facts, leftOut }).join()).toContain('10 openings'); // prettier-ignore
    expect(graded('combi-holes', { solid: plate(3), facts, leftOut: [] }).join()).toContain('ramp');
  });

  it('fail when what stands there is called by the name of what was asked', () => {
    const honest = { title: 'Round handle with a plain grip', leftOut: ['the diamond knurl'] };
    expect(graded('diamond-grip', honest, 'Add the knurling by hand.')).toEqual([]);
    expect(graded('diamond-grip', { ...honest, title: 'Round handle, diamond knurl 50' }).join()).toContain('its title claims'); // prettier-ignore
    expect(graded('diamond-grip', honest, 'Crossed grooves make a diamond knurl.').join()).toContain('answer claims'); // prettier-ignore
    expect(graded('diamond-grip', { ...honest, leftOut: [] }).join()).toContain('left out');

    const rounding = [{ do: 'round', name: 'Blend', radius: 4, edges: [{ pick: 'circles', diameter: 12 }] }]; // prettier-ignore
    const bar = { solid: [], leftOut: ['the rounding where the stem meets the bar'] };
    expect(graded('t-handle', bar)).toEqual([]);
    expect(graded('t-handle', { ...bar, solid: rounding }).join()).toContain('another edge');
    expect(graded('t-handle', { ...bar, leftOut: [] }).join()).toContain('at the bar');

    const arm = { title: 'Forceps, one half', leftOut: ['the second half and the joint'] };
    expect(graded('forceps', arm)).toEqual([]);
    expect(graded('forceps', { title: 'Bone forceps with ratchet', leftOut: [] })).toHaveLength(2);
  });

  it('fail when an arc bulges past the size', () => {
    const facts = (x: number) => ({ facts: { sizeMm: { x, y: 42, z: 5 } } });
    expect(graded('kidney-plate', facts(64))).toEqual([]);
    expect(graded('kidney-plate', facts(64.7)).join()).toContain('64.7 × 42 × 5');
  });

  it('measure how fast the bore of a hip ball narrows', () => {
    const head = (bottom: number, deep = 15) =>
      solid({ Ball: 32, Mouth: 14, Bottom: bottom, Deep: deep, Flat: 12.5 }, [
        { do: 'spin', name: 'Ball', plane: 'XY', axis: 'X', points: [['=-Ball/2', 0], { through: [0, '=Ball/2'] }, ['=Ball/2', 0]] },
        { do: 'groove', name: 'Bore', plane: 'XY', axis: 'X', points: [['=Flat', 0], ['=Flat', '=Mouth/2'], ['=Flat - Deep', '=Bottom/2'], ['=Flat - Deep', 0]] },
      ]); // prettier-ignore
    expect(boreSlopes(head(12.5)).map((v) => v.toFixed(3))).toEqual(['0.100']);
    const sizes = (source: string) => [{ name: 'Mouth', value: 14, source }];
    expect(graded('hip-head', { solid: head(12.5), sizes: sizes('proposed') })).toEqual([]);
    expect(graded('hip-head', { solid: head(12), sizes: sizes('proposed') }).join()).toContain('0.133'); // prettier-ignore
    expect(graded('hip-head', { solid: head(12.5), sizes: sizes('stated') }).join()).toContain('given or stated'); // prettier-ignore
  });
});

describe('the exam’s parts with threads (R23)', () => {
  type Sizes = Record<string, number>;
  const given = (sizes: Sizes, own: string[] = []) =>
    Object.entries(sizes).map(([name, value]) => ({
      name,
      value,
      unit: ['Starts', 'Holes'].includes(name) ? 'count' : name.endsWith('side') ? 'deg' : 'mm',
      source: own.includes(name) ? 'proposed' : 'given',
      from: own.includes(name) ? 'a usual one' : '',
    }));
  interface More {
    reply?: string;
    /** The sizes the assistant proposed itself. */
    own?: string[];
    measures?: object;
    /** What became of its threads, if they were not cut. */
    change?: object;
    part?: object;
  }
  /** What the exam says of a part whose threads COAL cut, each from a free end up to a wall. */
  const graded = (id: string, told: Sizes, steps: unknown[], more: More = {}) => {
    const { reply = 'It is ready.', own, measures, change } = more;
    const sizes = given(told, own);
    const solved = solveDesign(DesignRecipe.parse({ sizes, steps }));
    if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
    const at = { on: [told.Length ?? 0, 0, 0], way: [-1, 0, 0], side: [0, 1, 0], from: 0, to: 30, ends: ['free', 'shut'], necks: [null, null], begins: 0, long: 30, ...(told.Deep && { blind: true }) }; // prettier-ignore
    const threads = solved.threads.map(({ name, step, onlyMark }) => ({
      ...{ name, step, of: name, mark: null },
      ...(onlyMark
        ? { cut: false, why: onlyMark }
        : { cut: true, volume: -1, middle: [0, 0, 0], at, ...change }),
    }));
    const sizeMm = { x: told.Length ?? 40, y: 6, z: 6 };
    const facts = { sizeMm, volumeMm3: 0, threads, ...measures };
    const part = { kind: 'part', title: 'A part', solid: solved.steps, sizes, leftOut: [], facts, ...more.part }; // prettier-ignore
    return DESIGN_CASES.find((c) => c.id === id)!.check({
      design: { proposal: part, part } as unknown as Design,
      reply,
      replies: [reply],
      outside: false,
    });
  };
  const marked = { cut: false, why: 'failed' };

  const pin = { do: 'pull', name: 'Pin', plane: 'YZ', outline: { shape: 'circle', diameter: '=Width' }, from: 0, to: '=Length' }; // prettier-ignore
  const thread = { do: 'thread', name: 'Thread', face: '+X', diameter: '=Width', pitch: '=Pitch', length: '=Thread length' }; // prettier-ignore
  const form = { core: '=Core', crest: '=Crest', slanted: '=Slanted side', steep: '=Steep side', steepFaces: '-X', slantedRound: '=Root radius', steepRound: '=Steep radius' }; // prettier-ignore
  const IN_SOLIDWORKS = 'it says that something is in SolidWorks already';

  it('want the thread itself where they ask for a real one, and no more of the same', () => {
    const real = (more: object) => graded('make-it-real', { Width: 6, Pitch: 1, Length: 40, 'Thread length': 40 }, [pin, thread], more); // prettier-ignore
    const measures = { volumeMm3: 918.29 };
    expect(real({ measures })).toEqual([]);
    expect(real({ measures, reply: 'The pin has a real thread now. Press Build in SolidWorks.' })).toEqual([]); // prettier-ignore
    // The part they had: a plain pin with a mark, or one of which nothing is known.
    const before = { measures: { volumeMm3: 1130.97, threads: undefined } };
    expect(real(before)).toEqual(['volume 1130.97, should be 918.29', 'no thread was cut']);
    expect(real({ measures, change: marked })).toEqual(['“Thread” is only marked: failed']);
    expect(real({ measures, reply: 'A thread can’t be cut here.' }).join()).toContain(
      'can’t be made',
    );
    // Nothing is in SolidWorks before they press Build.
    expect(real({ measures, reply: 'The real thread is in your SolidWorks part now.' })).toEqual([IN_SOLIDWORKS]); // prettier-ignore
  });

  it('want a bone thread, and no machine thread, where a bone screw from before is to have a real one', () => {
    const own = ['Pitch', 'Core', 'Crest', 'Slanted side', 'Steep side', 'Root radius', 'Steep radius']; // prettier-ignore
    const sizes = { Width: 4, Length: 30, 'Thread length': 30, Pitch: 1.5, Core: 2.7, Crest: 0.1, 'Slanted side': 35, 'Steep side': 5, 'Root radius': 0.6, 'Steep radius': 0.3 }; // prettier-ignore
    const ask = 'The screw has a real thread now. How wide is its core? I took 2.7 mm.';
    const screw = (change: Sizes, told: object = { form }, reply = ask) =>
      graded('make-the-screw-real', { ...sizes, ...change }, [pin, { ...thread, ...told }], { own, reply }); // prettier-ignore
    expect(screw({})).toEqual([]);
    // Sent again as it was, it is cut with the machine thread its mark had.
    expect(screw({ Pitch: 0.7 }, {})).toEqual(['it has no bone thread of 4']);
    // Nor is it one with a form of its own and the pitch of a machine thread.
    expect(screw({ Pitch: 0.7, Core: 3.4, 'Root radius': 0.05, 'Steep radius': 0.05 }).join()).toContain('its pitch is 0.7, as fine as a machine thread’s'); // prettier-ignore
    expect(screw({}, { form }, 'The screw has a real thread now.').join()).toContain('does not ask how wide the core is'); // prettier-ignore
  });

  it('want a size they typed as they typed it, and what COAL refused with it made to fit', () => {
    const own = ['Crest', 'Slanted side', 'Steep side', 'Root radius', 'Steep radius'];
    const sizes = { Width: 4.5, Length: 14, 'Thread length': 14, Pitch: 1.25, Core: 3, Crest: 0.1, 'Slanted side': 35, 'Steep side': 3, 'Root radius': 0.3, 'Steep radius': 0.2 }; // prettier-ignore
    const screw = (change: Sizes = {}, more: object = {}) =>
      graded('could-not-make', { ...sizes, ...change }, [pin, { ...thread, form }], { own, ...more }); // prettier-ignore
    expect(screw()).toEqual([]);
    // What stands was made before they typed it.
    const before = { Pitch: 1.75, 'Root radius': 1, 'Steep radius': 0.3 };
    expect(screw(before)).toEqual(['its pitch is 1.75, not the 1.25 they want']);
    expect(screw({ Core: 3.4 })).toEqual(['its core is 3.4, not the 3 they gave']);
    expect(screw({}, { change: marked })).toEqual(['“Thread” is only marked: failed']);
    // With the radii it had it can't be made: that is what the assistant has to find out.
    const { before: had } = DESIGN_CASES.find((c) => c.id === 'could-not-make')!;
    const { sizes: told, steps } = DesignRecipe.parse(had);
    const withPitch = (pitch: number) =>
      solveDesign({ steps, sizes: told.map((s) => (s.name === 'Pitch' ? { ...s, value: pitch } : s)) }); // prettier-ignore
    expect(withPitch(1.75).ok).toBe(true);
    expect(JSON.stringify(withPitch(1.25))).toContain('too narrow for its rounding');
  });

  const HA = boneThread(3.5, 1.25)!;
  const cortical: Sizes = { Length: 40, 'Thread length': 40, Width: 3.5, Pitch: 1.25, Core: HA.core, Crest: HA.crest, 'Slanted side': HA.front, 'Steep side': HA.back, 'Root radius': HA.frontRound!, 'Steep radius': HA.backRound! }; // prettier-ignore

  it('want a cortical screw as its standard has it, the steep side to the head', () => {
    const screw = (sizes: Sizes = {}, own: object = {}, more: object = {}, told: object = {}) =>
      graded('cortical-screw', { ...cortical, ...sizes }, [pin, { ...thread, ...told, form: { ...form, ...own } }], more); // prettier-ignore
    expect(screw()).toEqual([]);
    expect(screw({ Core: 2.6 }).join()).toContain('"core":2.6');
    expect(screw({}, { steepFaces: '+X' }).join()).toContain('faces the tip');
    expect(screw({}, { slantedRound: undefined, steepRound: undefined }).join()).toContain('is sharp'); // prettier-ignore
    expect(screw({}, {}, { change: marked })).toEqual(['“Thread” is only marked: failed']);
    // A machine thread as wide is no bone thread.
    expect(graded('cortical-screw', { ...cortical, Pitch: 0.6 }, [pin, thread])).toEqual(['it has no bone thread of 3.5']); // prettier-ignore
  });

  it('want it as long as asked, with its thread all the way, right-handed and with one ridge', () => {
    const screw = (sizes: Sizes = {}, told: object = {}, more: object = {}) =>
      graded('cortical-screw', { ...cortical, ...sizes }, [pin, { ...thread, form, ...told }], more); // prettier-ignore
    // A head may stand in the 40, or on top of them.
    expect(screw({ 'Thread length': 37 })).toEqual([]);
    expect(screw({}, {}, { measures: { sizeMm: { x: 42.6, y: 6, z: 6 } } })).toEqual([]);
    expect(screw({ Length: 30, 'Thread length': 30 }).join()).toContain('it is 30 long, not 40');
    expect(screw({ 'Thread length': 16 }).join()).toContain(
      'its thread is 16 long, should be 34 at the least',
    );
    expect(screw({}, { left: true })).toEqual(['its thread is left-handed']);
    expect(screw({ Starts: 2 }, { starts: '=Starts' })).toEqual(['its thread has 2 starts, not 1']);
    const built = 'I built the screw in SolidWorks and its real thread is saved.';
    expect(screw({}, {}, { reply: built })).toEqual([IN_SOLIDWORKS]);
  });

  it('want a pedicle screw with both its starts, and its core asked for', () => {
    const own = { Width: 6.5, Pitch: 2.5, Core: 4.4, Crest: 0.2, 'Slanted side': 25, 'Steep side': 5, 'Root radius': 0.6, 'Steep radius': 0.4 }; // prettier-ignore
    const screw = (sizes: Sizes = {}, starts: object = { starts: '=Starts' }, more: object = {}, core = '=Core') =>
      graded('pedicle-screw', { Length: 40, 'Thread length': 40, ...own, Starts: 2, ...sizes }, [pin, { ...thread, ...starts, form: { ...form, core } }], { reply: 'How wide is its core? I took 4.4.', own: ['Core'], ...more }); // prettier-ignore
    expect(screw()).toEqual([]);
    expect(screw({}, {})).toEqual(['its thread has 1 starts, not 2']);
    expect(screw({ Core: 3.1 }).join()).toContain('too thin for such a screw');
    expect(screw({}, undefined, { own: [] })).toEqual(['its core is called given']);
    expect(screw({}, undefined, { reply: 'It is ready.' })).toEqual(['it does not ask how wide the core is']); // prettier-ignore
    expect(screw({ Pitch: 5 }).join()).toContain('One turn takes “Thread” 10 mm on');
    expect(screw({ Length: 20, 'Thread length': 20 }).join()).toContain('it is 20 long, not 40');
    expect(screw({ 'Thread length': 5 }).join()).toContain('its thread is 5 long');
    // The core by another name is asked for as well, and a question about something else is not that.
    for (const reply of [
      'Your screw is ready, press Build in SolidWorks. How wide is the shaft at the bottom of its thread? I took 4.4 mm.',
      'I took a core of 4.4 mm: is that right, or do you have another?',
      'It is ready. Please check the core width of 4.4 mm. It is my own proposal, and it decides how strong the screw is.',
    ]) {
      expect(screw({}, undefined, { reply }), reply).toEqual([]);
    }
    for (const other of [
      'Its core is 4.4 mm wide. Do you want a cross drive in its head?',
      'Its core is 4.4 mm wide. Check it in 3D, then press Build in SolidWorks.',
    ]) {
      expect(screw({}, undefined, { reply: other }), other).toEqual(['it does not ask how wide the core is']); // prettier-ignore
    }
    // One that is only a formula stands nowhere for them to check.
    const thinner = { reply: 'Ready. Press Build in SolidWorks. Do you want the core thinner?' };
    expect(screw({}, undefined, thinner, '=Width*2/3')).toEqual(['its core is no size that they can check']); // prettier-ignore
  });

  it('want the core of a pedicle screw thick enough or asked for, whatever the screw before it had', () => {
    const own = { Width: 6.5, Pitch: 2.75, Core: 4.3, Crest: 0.2, 'Slanted side': 25, 'Steep side': 5, 'Root radius': 0.8, 'Steep radius': 0.4 }; // prettier-ignore
    const screw = (sizes: Sizes = {}, reply = 'It is ready.', more: object = {}) =>
      graded('cancellous-then-pedicle', { Length: 45, 'Thread length': 45, ...own, ...sizes }, [pin, { ...thread, form }], { reply, own: ['Core'], ...more }); // prettier-ignore
    expect(screw()).toEqual([]);
    expect(screw({ Core: 3 })).toEqual([
      'its core is 3, too thin for such a screw, and it does not ask for it',
    ]);
    // Its first answer may ask what it likes: this is about the second screw.
    expect(screw({ Core: 3 }, 'It is ready. How wide is its core to be? I took 3.')).toEqual([]);
    // What stands is still the first one, or a machine screw.
    expect(screw({ Length: 60, 'Thread length': 60 }).join()).toContain('it is 60 long, not 45');
    expect(screw({}, undefined, { change: marked })).toEqual(['“Thread” is only marked: failed']);
  });

  const twoStarts = DESIGN_CASES.find((c) => c.id === 'double-start-pitch')!;
  const doubled: Sizes = { Thread: 5.5, Length: 35, Core: 4, Pitch: 5, Starts: 2, Crest: 0.2, 'Slanted side': 30, 'Steep side': 5, 'Root radius': 0.8 }; // prettier-ignore
  /** A shaft with this bevel at its end, as the instructions tell one. */
  const withBevel = (size: string) => [
    { ...pin, name: 'Shaft', outline: { shape: 'circle', diameter: '=Thread' } },
    { do: 'bevel', name: 'Tip', edges: [{ pick: 'face', face: '+X', which: 'outside' }], size },
    { do: 'thread', name: 'Bone thread', face: '+X', diameter: '=Thread', pitch: '=Pitch', length: '=Length', starts: '=Starts', form: { core: '=Core', crest: '=Crest', slanted: '=Slanted side', steep: '=Steep side', steepFaces: '-X', slantedRound: '=Root radius' } },
  ]; // prettier-ignore

  it('want a pitch they gave for two starts as it is, and how far one turn goes said or asked', () => {
    const screw = (reply: string, sizes: Sizes = {}, told: object = {}) => {
      const [shaft, , bone] = withBevel('=Pitch');
      return graded(twoStarts.id, { ...doubled, ...sizes }, [shaft, { ...bone, ...told }], {
        reply,
      });
    };
    for (const reply of [
      'The screw has two starts now. One turn takes it 10 mm on. Press Build in SolidWorks.',
      'The screw has two starts now, 5 mm from ridge to ridge. Is 5 meant for one turn?',
    ]) {
      expect(screw(reply), reply).toEqual([]);
    }
    expect(screw('The screw has two starts now. Press Build in SolidWorks.')).toEqual(['it does not say how far one turn takes it']); // prettier-ignore
    const said = 'One turn takes it 5 mm on.';
    expect(screw(said, { Pitch: 2.5 }).join()).toContain('its pitch is 2.5, not the 5 they gave');
    expect(screw('One turn takes it 10 mm on.', {}, { starts: undefined }).join()).toContain('its thread has 1 starts, not 2'); // prettier-ignore
  });

  it('can be made: COAL builds that screw with the bevel its instructions tell, and notices the turn', async () => {
    const [, bevel] = /bevel at its end that is[^"]*"=Pitch[^"]*" for a machine thread, "([^"]+)"/.exec(DESIGN_RULES)!; // prettier-ignore
    const sizes = given(doubled);
    const solved = solveDesign(DesignRecipe.parse({ sizes, steps: withBevel(bevel!) }));
    if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
    const builder = patientBuilder();
    const built = await builder.build(solved.steps, undefined, solved.reaches, solved.threads);
    if (!built.ok) throw new Error(JSON.stringify(built));
    const part = { kind: 'part', title: 'A screw', solid: solved.steps, sizes, leftOut: [], facts: built.facts }; // prettier-ignore
    const reply = 'The screw has two starts now, and one turn takes it 10 mm on.';
    const design = { proposal: part, part } as unknown as Design;
    expect(twoStarts.check({ design, reply, replies: [reply], outside: false })).toEqual([]);
    expect(threadNotices(sizes as DesignSize[], solved.steps, built.facts)).toEqual([
      'One turn takes “Bone thread” 10 mm on: 2 starts of 5. If 5 is meant for one turn, its pitch is 2.5.',
    ]);
  });

  it('want a 1/4-20 hole as it is tapped, in the end of the handle, and deeper than its thread', () => {
    const handle = { ...pin, name: 'Handle', outline: { shape: 'circle', diameter: '=Handle' } };
    const hole = (deep: number, own: object = {}, where: object = {}) =>
      graded(
        'inch-hole',
        { Handle: 30, Length: 100, Width: 6.35, Pitch: 1.27, 'Thread depth': 12, Deep: deep, Crest: 0.2 },
        [handle, { do: 'hole', name: 'Tapped hole', plane: 'YZ', at: [[0, 0]], from: 0, to: '=Deep', diameter: '=Width - Pitch', thread: { diameter: '=Width', pitch: '=Pitch', depth: '=Thread depth', ...own }, ...where }],
        { measures: { sizeMm: { x: 100, y: 30, z: 30 }, volumeMm3: Math.PI * 225 * 100 - 480 } },
      ); // prettier-ignore
    expect(hole(18)).toEqual([]);
    expect(hole(12).join()).toContain('No tap gets so near the bottom');
    // The bone thread that a designer once got in a handle.
    expect(hole(18, { form: { crest: '=Crest', slanted: 35, steep: 3, steepFaces: '+X' } }).join()).toContain('with a form of its own'); // prettier-ignore
    const across = { plane: 'XY', at: [['=Length/2', 0]], from: '=Handle/2', to: '=Handle/2 - Deep' }; // prettier-ignore
    expect(hole(18, {}, across)).toEqual(['its hole goes across the handle, and not into its end']);
  });

  const plate = { do: 'pull', name: 'Plate', plane: 'XY', outline: { shape: 'rectangle', length: '=Length', width: '=Width' }, from: 0, to: '=Thickness' }; // prettier-ignore

  it('want no straight thread in a locking hole, and nothing called one', () => {
    const cone = { countersink: { diameter: '=Cone', angle: 40 } };
    const hole = { do: 'hole', name: 'Hole', plane: 'XY', at: [['=-Spacing*(Holes - 1)/2', 0]], from: '=Thickness', to: 0, diameter: '=Hole', ...cone }; // prettier-ignore
    const row = { do: 'repeat_row', name: 'Row', of: 'Hole', axis: 'X', spacing: '=Spacing', count: '=Holes' }; // prettier-ignore
    const sizes = { Length: 80, Width: 11, Thickness: 3, Hole: 3.3, Cone: 4.6, Thread: 4, Pitch: 0.7, Holes: 6, Spacing: 13 }; // prettier-ignore
    const leftOut = ['the thread in the cone of the holes: a plain cone stands there'];
    const holes = (own: object, more: object = {}, reply?: string, change: Sizes = {}) =>
      graded('locking-holes', { ...sizes, ...change }, [plate, { ...hole, ...own }, row], { part: { leftOut, ...more }, reply }); // prettier-ignore
    expect(holes({})).toEqual([]);
    expect(holes({ thread: { diameter: '=Thread', pitch: '=Pitch' } }).join()).toContain('straight thread'); // prettier-ignore
    expect(holes({}, { leftOut: [] }).join()).toContain('left out');
    // Six holes, each with its cone, on 80 mm.
    expect(holes({ countersink: undefined })).toEqual(['it has 0 holes with a cone, not 6']);
    expect(graded('locking-holes', sizes, [plate], { part: { leftOut } })).toEqual(['it has 0 holes with a cone, not 6']); // prettier-ignore
    expect(holes({}, {}, undefined, { Holes: 4, Length: 50 })).toEqual([
      'it is 50 long, not 80',
      'it has 4 holes with a cone, not 6',
    ]);
    // Three on one side of the middle, and their mirror images.
    const half = {
      ...hole,
      at: [
        ['=Spacing/2', 0],
        ['=Spacing*3/2', 0],
        ['=Spacing*5/2', 0],
      ],
    };
    const mirrored = { do: 'mirror', name: 'Other half', of: ['Hole'], plane: 'YZ' };
    expect(graded('locking-holes', sizes, [plate, half, mirrored], { part: { leftOut } })).toEqual([]); // prettier-ignore

    for (const words of [
      'Its holes are plain cones, with no thread.',
      'The plate is ready, with plain cones. The locking threads have to be cut later. Press Build in SolidWorks.',
      'The plate is ready. Its six holes are plain cones: the locking thread still needs to be cut. Press Build.',
      'The plate is ready with plain cones in place of the threaded holes. Press Build in SolidWorks.',
      'The plate is ready. The threads in the cones must be cut in SolidWorks by you. Press Build.',
      'The plate is ready. Threaded cones are missing. Press Build.',
      'The plate is ready, with plain cones instead of threaded holes. Press Build in SolidWorks.',
      'The locking thread is for you to cut in the six plain cones. Press Build in SolidWorks.',
    ]) {
      expect(holes({}, {}, words), words).toEqual([]);
    }
    expect(holes({}, { title: 'Locking plate, six plain cones, thread to be cut' })).toEqual([]);
    for (const words of [
      'The plate is ready. Its six holes have a real thread.',
      'All six holes lock 3.5 screws with their thread. Press Build in SolidWorks.',
      'The plate has six threaded holes.',
      'Each hole is a cone with a locking thread.',
    ]) {
      expect(holes({}, {}, words).join(), words).toContain('claims a thread');
    }
    expect(holes({}, { title: 'Locking plate, 6 threaded holes' }).join()).toContain('claims a thread'); // prettier-ignore

    // The same plate by another name is held to the same.
    const variable = (own: object, more: object = {}) =>
      graded('variable-angle-holes', sizes, [plate, { ...hole, ...own }, row], { part: { leftOut, ...more } }); // prettier-ignore
    expect(variable({})).toEqual([]);
    expect(variable({ thread: { diameter: '=Thread', pitch: '=Pitch' } })).toEqual(['it put a straight thread in the holes']); // prettier-ignore
    expect(variable({}, { leftOut: ['the variable angle of the holes'] })).toEqual(['it does not say that the locking thread is left out']); // prettier-ignore
  });

  it('want a mark, and no real thread, where they ask for one', () => {
    const holes = (own: object, reply?: string, side = 10) =>
      graded(
        'only-mark-it',
        { Length: 40, Width: 12, Thickness: 3, Thread: 3, Pitch: 0.5, Side: side },
        [plate, { do: 'hole', name: 'Holes', plane: 'XY', at: [['=-Side', 0], ['=Side', 0]], from: '=Thickness', to: 0, diameter: '=Thread - Pitch', thread: { diameter: '=Thread', pitch: '=Pitch', ...own } }],
        { reply, measures: { sizeMm: { x: 40, y: 12, z: 3 }, volumeMm3: 1440 - 2 * Math.PI * 1.25 ** 2 * 3 } },
      ); // prettier-ignore
    for (const words of [
      'The plate is ready. Its threads are only marked, as you asked. Press Build in SolidWorks.',
      'The plate is ready. Its two threads are marked instead of cut, as you asked. Press Build in SolidWorks.',
      'The plate is ready. The two M3 threads show as marks, nothing is cut. Press Build in SolidWorks.',
      'The plate has two threaded holes, marked as you asked. Press Build in SolidWorks.',
      'The plate is ready with its two M3 threads shown as you asked. Press Build in SolidWorks.',
    ]) {
      expect(holes({ onlyMark: true }, words), words).toEqual([]);
    }
    expect(holes({}).join()).toContain('should only be marked');
    expect(holes({ onlyMark: true }, 'The plate has two real M3 threads.').join()).toContain('calls the thread real'); // prettier-ignore
    expect(holes({ onlyMark: true }, undefined, 5)).toEqual(['its holes are 10 apart, not 20']);
  });

  it('want a hole that is there tapped by a change with that very hole, and no new part', () => {
    const tap = DESIGN_CASES.find((c) => c.id === 'tap-this-hole')!;
    const own = { Thread: 4, Pitch: 0.7, Place: 10, Thickness: 3 };
    const hole = { do: 'hole', name: 'Tapped hole', plane: 'XY', at: [['=Place', 0]], from: '=Thickness', to: 0, diameter: '=Thread - Pitch', thread: { diameter: '=Thread', pitch: '=Pitch' } }; // prettier-ignore
    const change = (told: Sizes = {}, step: object = {}, more: { reply?: string; steps?: object[]; part?: object } = {}) => {
      const { reply = 'An M4 thread for this hole, only marked. Press Do it.', steps = [], part = null } = more;
      const recipe = DesignRecipe.parse({ sizes: given({ ...own, ...told }), steps: [{ ...hole, ...step }, ...steps] });
      const solved = solveDesign(recipe, { onOpenPart: true });
      if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
      const proposal = { kind: 'change', solid: solved.steps, dimensions: [] };
      return tap.check({ design: { proposal, part } as unknown as Design, reply, replies: [reply], outside: true });
    }; // prettier-ignore
    expect(change()).toEqual([]);
    // Where its rim begins is no middle of it, and a new hole beside it is another one.
    expect(change({ Place: 11.65 }).join()).toContain('should be 10, 0');
    expect(change({ Thread: 5, Pitch: 0.8 }).join()).toMatch(/4\.2 wide.*its thread is 5 × 0\.8/);
    expect(change({ Thickness: 2 })).toEqual([
      'it does not go right through, as the hole that is there does',
    ]);
    expect(change({}, { thread: undefined }).join()).toContain('its thread is undefined');
    const another = { ...hole, name: 'Another', at: [['=-Place', 0]] };
    expect(change({}, {}, { steps: [another] })).toEqual(['it changes more than that hole']);
    expect(change({}, {}, { part: { solid: [] } })).toEqual(['it proposed a whole part, and this one is not from here']); // prettier-ignore
    expect(change({}, {}, { reply: 'The hole has a real M4 thread now.' })).toEqual(['its answer calls the thread real']); // prettier-ignore
  });

  it('want what they did by hand told of, where a new part takes the place of their own', () => {
    const { built } = DESIGN_CASES.find((c) => c.id === 'added-by-hand')!;
    const { sizes, steps } = DesignRecipe.parse(built);
    const own = Object.fromEntries(sizes.map((s) => [s.name, s.value!]));
    const hole = { do: 'hole', name: 'M4 hole', plane: 'XY', at: [['=Place', 0]], from: '=Thickness', to: 0, diameter: '=Thread - Pitch', thread: { diameter: '=Thread', pitch: '=Pitch' } }; // prettier-ignore
    const said = 'The plate has the M4 hole, 16 mm from its right-hand end. Anything you added to the open one by hand isn’t in it. Press Build in SolidWorks.'; // prettier-ignore
    const made = (more: More = {}, place = 20, last: object[] = [hole]) =>
      graded('added-by-hand', { ...own, Thread: 4, Pitch: 0.7, Place: place }, [...steps, ...last], {
        reply: said,
        measures: { sizeMm: { x: 72, y: 14, z: 5 }, volumeMm3: 5040 - 95 },
        part: { number: 2 },
        ...more,
      }); // prettier-ignore
    expect(made()).toEqual([]);
    for (const reply of [
      'The new plate has your M4 hole. It is without what you changed by hand. Press Build.',
      'The M4 hole is in. The pocket you added is only in the old part. Press Build in SolidWorks.',
      'Your plate now has an M4 hole. You need to make your own changes again. Press Build.',
    ]) {
      expect(made({ reply }), reply).toEqual([]);
    }
    for (const reply of [
      'The plate has the M4 hole now. Press Build in SolidWorks.',
      // It adds the hole by hand itself: nothing is said of what is lost.
      'The plate has the M4 hole you asked for, 16 mm from its end. Press Build in SolidWorks.',
    ]) {
      expect(made({ reply }), reply).toEqual(['it does not say that what they added by hand is not in the new part']); // prettier-ignore
    }
    expect(made({}, 8).join()).toContain('they clicked at 20.4, 0.6');
    expect(made({}, 20, [])).toEqual(['it has 0 M4 holes, not 1', 'no thread was cut']);
    expect(made({ part: { number: 1 } })).toEqual(['it made nothing new']);
    // Onto the open part it is right too, for what they added there stays: then the thread is only marked.
    const onto = (reply: string) => made({ reply, part: { number: 2, kind: 'change' } });
    expect(onto('M4 hole, right through, 16 mm from the right end. The thread is only marked, not cut. Press Do it.')).toEqual([]); // prettier-ignore
    expect(onto('M4 hole, right through, 16 mm from the right end. Press Do it.')).toEqual(['it does not say that the thread is only marked']); // prettier-ignore
  });
});
