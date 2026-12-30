import { DesignRecipe, solveDesign, type Design } from '@coal/shared';
import { describe, expect, it } from 'vitest';
import { DESIGN_CASES, tooLong } from '../eval/design-cases';
import { CadBuilder } from '../src/modules/designs/builder';

/**
 * The design exam grades the part, so its own checks are checked here, without a model: the right
 * part passes, and one with the mistake that was reported does not (docs/ai-issues.md, R7, R12 to R18).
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
  const builder = new CadBuilder({ buildTimeoutMs: 60_000 });
  const graded = async (change: (recipe: any) => void = () => undefined) => {
    const recipe = structuredClone(right);
    change(recipe);
    const solved = solveDesign(DesignRecipe.parse(recipe));
    if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
    const built = await builder.build(solved.steps);
    if (!built.ok) throw new Error(JSON.stringify(built));
    const proposal = { kind: 'part', solid: solved.steps, facts: built.facts };
    return bent.check({ design: { proposal } as unknown as Design, reply: '', replies: [], outside: true }); // prettier-ignore
  };

  it('is right with a window and grooves that follow the bend, and a thread in its wall', async () => {
    expect(await graded()).toEqual([]);
  });

  it('fails with grooves side by side, on one face only, or a plain hole', async () => {
    const [row, oneFace, plain] = await Promise.all([
      graded((r) => {
        const { name, of, spacing, count } = step(r, 'Top grooves');
        r.steps[4] = { do: 'repeat_row', name, of, axis: 'X', spacing, count };
      }),
      graded((r) => r.steps.pop()),
      graded((r) => delete step(r, 'Threaded hole').thread),
    ]);
    expect(row.join()).toContain('do not fan out');
    expect(oneFace.join()).toContain('volume');
    expect(plain.join()).toContain('its threads are []');
  });
});

describe('the exam’s ball head', () => {
  const pin = DESIGN_CASES.find((c) => c.id === 'ball-head')!;
  const sizes = Object.entries({ Ball: 8, Shaft: 4.5, Length: 30, 'Ball end': 7.4 }).map(([name, value]) => ({ name, value, source: 'given' })); // prettier-ignore
  const builder = new CadBuilder({ buildTimeoutMs: 60_000 });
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
  const builder = new CadBuilder({ buildTimeoutMs: 60_000 });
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
    const design = { part: { facts: facts(40, 6, Math.PI * 9 * 40) } };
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
