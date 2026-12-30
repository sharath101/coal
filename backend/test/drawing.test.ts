import {
  crowdedMarks,
  drawingOf,
  linesIn,
  roundPartOf,
  SAMPLE_DESIGNS,
  SAMPLE_SHAPES,
  scaleIn,
  solveDesign,
  textOf,
  viewsToDraw,
  type DrawingPlan,
  type DrawingView,
  type ViewLines,
} from '@coal/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { CadBuilder } from '../src/modules/designs/builder';
import { shapeOf } from '../src/modules/designs/read-shape.mjs';
import { startKernel } from './planned-parts.mjs';
import { viewLines } from '../src/modules/designs/view-lines.mjs';
import {
  areaOf,
  ballHeads,
  cutCorner,
  diceOf,
  domed,
  hidden,
  madeUpPart,
  throughFile,
  turned,
} from './round-parts.mjs';

type Place = [number, number, number];

/**
 * A finished part read for its 2D drawing (docs/drawings.md), for real: made-up parts are
 * built by COAL's CAD kernel and read back from their STEP file, as one from SolidWorks is. It
 * needs no outside service.
 */
const builder = new CadBuilder({ buildTimeoutMs: 60_000 });

const stepOf = async (key: string): Promise<Buffer> => {
  const solved = solveDesign(SAMPLE_DESIGNS.find((s) => s.key === key)!.recipe);
  if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
  const built = await builder.build(solved.steps);
  if (!built.ok) throw new Error('not built');
  return built.step;
};

const readOf = async (key: string) => (await builder.read(await stepOf(key), viewsToDraw))!;

/** How far the lines of a view reach, from the middle of the view, in the part's millimetres. */
function reachOf({ lines }: ViewLines, v: DrawingView) {
  const along = (way: number[]) => v.middle.reduce((s, c, k) => s + c * way[k]!, 0);
  const points = lines.flat().map(([a, b]) => [a - along(v.right), b - along(v.up)] as const);
  return {
    left: Math.min(...points.map((p) => p[0])),
    right: Math.max(...points.map((p) => p[0])),
    low: Math.min(...points.map((p) => p[1])),
    high: Math.max(...points.map((p) => p[1])),
  };
}

beforeAll(startKernel);

describe('a finished part, read from its STEP file', () => {
  it.concurrent.each(['grip', 'sunk-plate'] as const)(
    'is what the panel holds of the self-test’s parts: %s',
    async (key) => {
      // Written again with COAL_WRITE_SAMPLES=1 (add-in.test.ts).
      expect((await readOf(key)).shape).toEqual(SAMPLE_SHAPES[key]);
    },
  );

  it('is no part when the file is none, and is tried again the next time', async () => {
    const none = Buffer.from('made-up words, and no part');
    expect(await builder.read(none, viewsToDraw)).toBeNull();
    let asked = 0;
    const step = await stepOf('plate');
    const read = () => builder.read(step, (shape) => ((asked += 1), viewsToDraw(shape)));
    const [first, second] = await Promise.all([read(), read()]);
    // The same part asked for twice is read once, also while it is still being read.
    expect(second).toBe(first);
    expect(await read()).toBe(first);
    expect(asked).toBe(1);
  });

  it('knows an inner corner from an outer one, and where a face runs on', () => {
    const step = cutCorner();
    const { flats, seams } = shapeOf(step);
    const looksOf = (id: number) => flats.find((f) => f.id === id)!.looks.join();
    const inner = seams.filter((s) => s.inner).map((s) => s.of.map(looksOf).sort());
    // Only where the floor of the step meets its wall.
    expect(inner).toEqual([['1,0,0', '0,0,1'].sort()]);
    expect(seams.some((s) => s.smooth)).toBe(false);
  });

  it('reads a part in halves, as SolidWorks writes one, like the same part in one piece', async () => {
    const dice = diceOf(7);
    for (let i = 0; i < 12; i += 1) {
      const part = madeUpPart(dice);
      const whole = shapeOf(turned(part));
      const halves = shapeOf(await throughFile(turned(part, { halves: true })));
      expect(halves.rounds.length).toBe(whole.rounds.length);
      expect(halves.rounds.every((f) => Math.abs(f.turn - 360) < 0.2)).toBe(true);
      const [a, b] = [drawingOf(whole), drawingOf(halves)];
      expect(b.proven).toBe(true);
      expect(b.sizes.map((s) => [s.key, s.value.toFixed(3), s.count])).toEqual(
        a.sizes.map((s) => [s.key, s.value.toFixed(3), s.count]),
      );
    }
  });

  it('knows the line a ball turns round, whichever way a program wrote its poles', () => {
    for (const { name, whole, halves, crossed } of ballHeads()) {
      for (const part of [whole, halves]) {
        const shape = shapeOf(part);
        const balls = shape.rounds.filter((f) => f.kind === 'ball');
        // From its tip to where its shaft begins, as if it had been turned with the shaft.
        const ends = [[-5, 0], [4, 3]]; // prettier-ignore
        expect(balls, name).toMatchObject([{ along: [1, 0, 0], turn: 360, outside: true, ends }]);
        const plan = drawingOf(shape);
        expect(plan, name).toMatchObject({ proven: true, gaps: [] });
        expect(plan.sizes.map(textOf).sort(), name).toEqual(['35.00', 'R5.00', 'Ø6.00']);
      }
      // A hole across it turns round a line through its middle as well: the shaft counts first.
      expect(roundPartOf(shapeOf(crossed)), name).not.toBeNull();
    }
  });

  it.concurrent.each(['grip', 'knob', 'sunk-plate', 'bracket'])(
    'has its lines where the drawing says its views are: %s',
    async (key) => {
      const { shape, seen } = await readOf(key);
      const plan = drawingOf(shape, { seen });
      for (const v of plan.views) {
        // Looked at from a corner, a part with rounded corners is a little smaller than its box.
        if (v.key === 'whole') continue;
        const k = scaleIn(plan, v);
        const reach = reachOf(linesIn(v, seen), v);
        const name = `${key}, ${v.key}`;
        expect(reach.right * k, name).toBeCloseTo(v.size[0] / 2, 1);
        expect(-reach.left * k, name).toBeCloseTo(v.size[0] / 2, 1);
        expect(reach.high * k, name).toBeCloseTo(v.size[1] / 2, 1);
        expect(-reach.low * k, name).toBeCloseTo(v.size[1] / 2, 1);
      }
    },
  );

  it('hatches what the cut goes through, and nothing else', async () => {
    const { shape, seen } = await readOf('grip');
    const cut = drawingOf(shape).views.find((v) => v.key === 'cut')!;
    const lines = linesIn(cut, seen);
    // The grip's outline, both sides of its middle line, less its hole and its small edges.
    const outline = 14 * 4 + ((14 + 9) / 2) * 5 + 9 * 11 + 12 * 28 - 4 * 15;
    const edges = 1 - Math.PI / 4 + 2 * 0.125;
    const area = lines.hatched.reduce((sum, face) => sum + areaOf(face), 0);
    expect(area).toBeCloseTo(2 * (outline - edges), 1);
  });

  it('shows nothing in the middle of a dome that is looked at from its tip: that would be a hole', () => {
    for (const [r, high] of [
      [2, 0.5],
      [3, 0.2],
      [4, 0.2],
      [7, 1.6],
      [7, 7],
      [10, 2],
    ] as const) {
      const { lines } = viewLines(domed(r, high).part, { right: [0, 0, -1], up: [0, 1, 0] });
      const nearest = Math.min(...lines.flat().map((p) => Math.hypot(...p)));
      expect(nearest, `${r} wide by half, ${high} high`).toBeGreaterThan(0.98 * r);
    }
  });

  it('shows the sides of a shaft, and nothing that is behind something else', () => {
    const { shaft, plate } = hidden();
    const linesOf = (part: unknown, right: Place, up: Place) =>
      viewLines(part, { right, up }).lines;
    // A shaft is as wide at both its sides, though its face begins and ends at one of them.
    const side = linesOf(shaft, [1, 0, 0], [0, 1, 0]);
    for (const y of [5, -5]) {
      expect(side.some((l) => l.every((p) => Math.abs(p[1] - y) < 0.01) && l.length > 1)).toBe(
        true,
      );
    }
    // A hole from below is seen from there, and not from above nor from the side.
    const isRound = (lines: number[][][]) => lines.some((l) => l.length > 8);
    expect(isRound(linesOf(plate, [1, 0, 0], [0, -1, 0]))).toBe(true);
    expect(isRound(linesOf(plate, [1, 0, 0], [0, 1, 0]))).toBe(false);
    const isOnOutline = ([x, z]: number[]) => [0, 20].includes(x!) || [0, 6].includes(z!);
    expect(linesOf(plate, [1, 0, 0], [0, 0, 1]).flat().every(isOnOutline)).toBe(true);
  });
});

describe('the drawing of any round part', () => {
  /** Every size the part has, whatever the drawing calls it. */
  const values = (plan: DrawingPlan, what: string, view?: string) =>
    plan.sizes
      .filter((s) => s.what === what && (!view || s.ways[0]!.view === view))
      .flatMap((s) => Array.from({ length: s.count }, () => s.value.toFixed(3)))
      .sort();
  const told = (all: number[]) => all.map((v) => v.toFixed(3)).sort();

  it.each([1, 2, 3, 4])('says all there is to say, and is proven (%i)', (start) => {
    const dice = diceOf(start * 7919);
    for (let i = 0; i < 60; i += 1) {
      const { says, ...part } = madeUpPart(dice);
      const shape = shapeOf(turned({ ...part, says }));
      const name = `part ${i} of ${start}`;
      expect(roundPartOf(shape), name).not.toBeNull();
      const plan = drawingOf(shape);
      expect(plan, name).toMatchObject({ proven: true, gaps: [] });
      expect(crowdedMarks(plan), name).toEqual([]);
      expect(plan.views.length, name).toBe(says.hollow ? 3 : 2);
      expect(values(plan, 'length', 'side'), name).toEqual(told(says.lengths));
      expect(values(plan, 'length', 'cut'), name).toEqual(told(says.depths));
      expect(values(plan, 'diameter').length, name).toBeGreaterThanOrEqual(says.diameters.length);
      for (const d of told(says.diameters)) expect(values(plan, 'diameter'), name).toContain(d);
      const { what, size, count } = says.edges;
      expect(values(plan, what), name).toEqual(told(Array.from({ length: count }, () => size)));
    }
  });
});
