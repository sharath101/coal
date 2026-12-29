import {
  crowdedMarks,
  drawingOf,
  roundPartOf,
  SAMPLE_DESIGNS,
  SAMPLE_SHAPE,
  solveDesign,
  viewToDraw,
  type DrawingPlan,
  type DrawingView,
  type PartShape,
  type ViewLines,
} from '@coal/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { CadBuilder } from '../src/modules/designs/builder';
import { shapeOf } from '../src/modules/designs/read-shape.mjs';
import { startKernel } from './planned-parts.mjs';
import { areaOf, diceOf, madeUpPart, throughFile, turned } from './round-parts.mjs';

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

/** Numbers as they are, whatever order the engine names the faces in. */
const inOrder = (shape: PartShape) => ({
  ...shape,
  rounds: shape.rounds
    .map((f) => ({ ...f, on: [f.middle[0], 0, 0] }))
    .sort((a, b) => a.ends[0][0] - b.ends[0][0] || a.ends[0][1] - b.ends[0][1]),
  flats: shape.flats
    .map((f) => ({ ...f, rings: [...f.rings].sort((a, b) => a.radius - b.radius) }))
    .sort((a, b) => Math.abs(a.at) - Math.abs(b.at)),
});

beforeAll(startKernel);

describe('a finished part, read from its STEP file', () => {
  it('is what the panel holds of the self-test’s part', async () => {
    const step = await stepOf('grip');
    expect(inOrder((await builder.shape(step))!)).toEqual(inOrder(SAMPLE_SHAPE));
  });

  it('is no part when the file is none', async () => {
    expect(await builder.shape(Buffer.from('made-up words, and no part'))).toBeNull();
    expect(await builder.lines(Buffer.from('made-up words'), [])).toBeNull();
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

  it.concurrent.each(['grip', 'knob', 'sunk-plate', 'bracket'])(
    'has its lines where the drawing says its views are: %s',
    async (key) => {
      const step = await stepOf(key);
      const plan = drawingOf((await builder.shape(step))!);
      const k = plan.scale[0] / plan.scale[1];
      const drawn = (await builder.lines(step, plan.views.map(viewToDraw)))!;
      for (const [i, v] of plan.views.entries()) {
        // Looked at from a corner, a part with rounded corners is a little smaller than its box.
        if (v.key === 'whole') continue;
        const reach = reachOf(drawn[i]!, v);
        const name = `${key}, ${v.key}`;
        expect(reach.right * k, name).toBeCloseTo(v.size[0] / 2, 1);
        expect(-reach.left * k, name).toBeCloseTo(v.size[0] / 2, 1);
        expect(reach.high * k, name).toBeCloseTo(v.size[1] / 2, 1);
        expect(-reach.low * k, name).toBeCloseTo(v.size[1] / 2, 1);
      }
    },
  );

  it('hatches what the cut goes through, and nothing else', async () => {
    const step = await stepOf('grip');
    const plan = drawingOf((await builder.shape(step))!);
    const cut = plan.views.find((v) => v.key === 'cut')!;
    const [lines] = (await builder.lines(step, [viewToDraw(cut)]))!;
    // The grip's outline, both sides of its middle line, less its hole and its small edges.
    const outline = 14 * 4 + ((14 + 9) / 2) * 5 + 9 * 11 + 12 * 28 - 4 * 15;
    const edges = 1 - Math.PI / 4 + 2 * 0.125;
    const area = lines!.hatched.reduce((sum, face) => sum + areaOf(face), 0);
    expect(area).toBeCloseTo(2 * (outline - edges), 1);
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
