import {
  crowdedMarks,
  drawingOf,
  marksOfSize,
  placesOf,
  roundPartOf,
  scaleIn,
  sightOf,
  textOf,
  untoldFaces,
  viewsToDraw,
  withoutThreads,
  type DrawingPlan,
  type PartShape,
  type SeenView,
} from '@coal/shared';
import { expect } from 'vitest';
import { shapeOf } from '../src/modules/designs/read-shape.mjs';
import { viewLines } from '../src/modules/designs/view-lines.mjs';
import type { CutPart } from './cut-parts.mjs';

/**
 * Whether a drawing that COAL calls complete really is (docs/drawings.md#how-coal-knows-that-every-size-is-on-it),
 * tried on made-up parts. COAL's own proof is not asked: each number of a part is changed in turn, and
 * the drawing has to change with it. A number that can change without the drawing saying so has no
 * size on it.
 */

const textsOf = (plan: DrawingPlan) => plan.sizes.map(textOf).sort();
export const viewsOf = (part: unknown, shape: PartShape): SeenView[] =>
  viewsToDraw(shape).map((view) => ({ ...view, ...viewLines(part, view) }));

/** How far apart a size's two arrows are, in millimetres of the part. */
function drawnWide(plan: DrawingPlan, size: DrawingPlan['sizes'][number]) {
  const [way] = size.ways;
  const along = way!.as === 'across' ? 0 : 1;
  const [a, b] = marksOfSize(plan, size).flatMap((m) => (m.kind === 'arrow' ? [m.tip[along]] : []));
  return (
    Math.abs(a! - b!) /
    scaleIn(
      plan,
      plan.views.find((v) => v.key === way!.view)!,
    )
  );
}

/** The sizes that are put on something their view doesn't show. */
function unseen(plan: DrawingPlan, shape: PartShape, seen: readonly SeenView[]): string[] {
  const large = Math.hypot(...shape.max.map((v, k) => v - shape.min[k]!));
  return plan.sizes.flatMap((s) => {
    const [way] = s.ways;
    const { right, up, make } = plan.views.find((v) => v.key === way!.view)!;
    const same = seen.filter((v) => !!v.cut === (make.how === 'cut'));
    const canSee = sightOf(same.map(({ cut, ...view }) => (void cut, view)), large); // prettier-ignore
    const to = [0, 1, 2].map((k) => right[(k + 1) % 3]! * up[(k + 2) % 3]! - right[(k + 2) % 3]! * up[(k + 1) % 3]!) as typeof right; // prettier-ignore
    const isSeen = way!.on.every((pick) => placesOf(pick, right, up).some((p) => canSee(to, p)));
    return isSeen ? [] : [`${textOf(s)} in the ${way!.view} view`];
  });
}

const isRound = (shape: PartShape): boolean => roundPartOf(withoutThreads(shape).shape) !== null;

/**
 * The sizes COAL would not miss if they were left out, or what is said after their number: how deep
 * a hole goes, or how round its edge is. Of a part that isn't round there must be none: the second
 * look at the drawing is what finds that something was forgotten.
 */
export function notMissed(plan: DrawingPlan, shape: PartShape): string[] {
  const isMissed = (sizes: DrawingPlan['sizes']) =>
    untoldFaces(shape, { views: plan.views, sizes }).length > 0;
  return plan.sizes.flatMap((s) => {
    const others = plan.sizes.filter((o) => o !== s);
    // The name of a thread is no part of the shape, and how an edge goes is said with how round it is.
    const [after] = (s.after ?? '').replace(' ALL ROUND', '').split(/, [^,]* THREAD/);
    return [
      ...(isMissed(others) ? [] : [textOf(s)]),
      ...(!after || isMissed([...others, { ...s, after: undefined }]) ? [] : [`${textOf(s)}, without what comes after`]), // prettier-ignore
    ];
  });
}

/** Every number of the part is on its drawing, drawn as large as it says, on what can be seen, and nothing is in anything's way. */
export function saysEveryNumber({ numbers, make }: CutPart, round: boolean): DrawingPlan {
  const part = make(numbers);
  const shape = shapeOf(part);
  expect(isRound(shape)).toBe(round);
  const seen = viewsOf(part, shape);
  const plan = drawingOf(shape, { seen });
  expect(plan).toMatchObject({ proven: true, gaps: [] });
  expect(crowdedMarks(plan)).toEqual([]);
  expect(unseen(plan, shape, seen)).toEqual([]);
  for (const s of plan.sizes.filter((o) => ['across', 'up'].includes(o.ways[0]!.as))) {
    expect(drawnWide(plan, s), textOf(s)).toBeCloseTo(s.value, 3);
  }

  const plain = textsOf(drawingOf(shape));
  const unsaid = Object.keys(numbers).filter((name) => {
    const changed = shapeOf(make({ ...numbers, [name]: numbers[name]! + 0.35 }));
    return JSON.stringify(textsOf(drawingOf(changed))) === JSON.stringify(plain);
  });
  expect(unsaid).toEqual([]);
  if (!round) expect(notMissed(plan, withoutThreads(shape).shape)).toEqual([]);
  return plan;
}
