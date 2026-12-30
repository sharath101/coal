import { withoutThreads } from './cut-threads';
import { blockDrawing, blockOf, SIX_SIDES } from './drawing-block';
import { untoldFaces } from './drawing-check';
import {
  crowdedMarks,
  isMarkOf,
  misdrawnSizes,
  textWidth,
  type DrawingGap,
  type DrawingPlan,
  type DrawingSheet,
  type DrawingView,
  type SheetBox,
  type SizeMark,
} from './drawing';
import { withPicture } from './drawing-place';
import { roundDrawing, roundOf, type DrawingOptions } from './drawing-round';
import { PLAIN_SHEET } from './sheet';
import { roundPartOf, type PartShape, type SeenView, type ViewToDraw } from './shape';
import { dot, plus, times, type Place3 } from './vectors';

/**
 * How a finished part becomes a drawing (docs/drawings.md): `drawing-round.ts` for a round part, and
 * `drawing-block.ts` for any other. Here is what the two have in common.
 */

/** The whole part, from the corner SolidWorks itself looks from. */
const PICTURE: Pick<DrawingView, 'key' | 'make' | 'right' | 'up' | 'shaded'> = {
  key: 'whole',
  make: { how: 'named', name: '*Isometric', turned: 0 },
  right: [Math.SQRT1_2, 0, -Math.SQRT1_2],
  up: [-1 / Math.sqrt(6), 2 / Math.sqrt(6), -1 / Math.sqrt(6)],
  shaded: true,
};

const middleOf = ({ min, max }: PartShape) => times(plus(min, max), 0.5);

/**
 * The sides any drawing of this part can show, and the whole of it: their lines are asked for once,
 * whatever the sheet. Of a part that is not round it is every side, for what is seen from each says
 * which of them are drawn.
 */
export function viewsToDraw(finished: PartShape): ViewToDraw[] {
  const { shape } = withoutThreads(finished);
  const part = roundPartOf(shape);
  const views = part
    ? roundOf(part, shape, false).views.map(({ right, up, make }) => ({
        right,
        up,
        ...(make.how === 'cut' && { cut: make.from }),
      }))
    : SIX_SIDES;
  return [...views, { right: PICTURE.right, up: PICTURE.up }];
}

/** Says what the critical marks mean, as designers write it over the title block. */
const CRITICAL = '● CRITICAL DIMENSIONS FOR QC INSPECTION';

/** Where that stands: over the largest block at the lower right, or in the corner of a plain sheet. */
function legendOn({ room, taken, text }: DrawingSheet): SheetBox {
  const [wide, high] = [(textWidth(CRITICAL) * text) / 3.5, text * 1.6];
  const [title] = [...taken].sort((a, b) => (b[2] - b[0]) * (b[3] - b[1]) - (a[2] - a[0]) * (a[3] - a[1])); // prettier-ignore
  const [right, low] = title ? [title[2], title[3]] : [room[2], room[1]];
  return [right - wide - 1, low, right - 1, low + high];
}

export type DrawingChoices = Partial<DrawingOptions> & {
  /** What is seen of the part from each side. Without it everything open to a side is taken as seen. */
  seen?: readonly SeenView[];
};

/** The drawing of a finished part. */
export function drawingOf(finished: PartShape, choices: DrawingChoices = {}): DrawingPlan {
  const { sheet = PLAIN_SHEET, threads: marked = false, marks = [], seen } = choices;
  const { shape, threads: cut } = withoutThreads(finished);
  const threads = marked === true ? true : [...(marked || []), ...cut];
  const isCritical = marks.some((m) => m.critical);
  const legend = legendOn(sheet);
  // Nothing is drawn where that line will stand.
  const kept = isCritical ? { ...sheet, taken: [...sheet.taken, legend] } : sheet;
  const part = roundPartOf(shape);
  const drawn = part
    ? roundDrawing(roundOf(part, shape, threads), shape, kept, marks)
    : blockDrawing(blockOf(shape, threads, seen), kept, marks);
  // Read back from the sheet, as somebody would who has nothing else.
  const missing = drawn.proven ? untoldFaces(shape, drawn) : [];
  const count = (what: 'walls' | 'rounds', all: readonly unknown[]) =>
    all.length > 0 ? [{ what, count: all.length }] : [];
  const found: DrawingGap[] = part
    ? [{ what: 'cuts' }]
    : [
        ...count('walls', missing.filter((f) => 'looks' in f)), // prettier-ignore
        ...count('rounds', missing.filter((f) => 'along' in f)), // prettier-ignore
      ];
  const own: DrawingPlan = {
    ...drawn,
    ...(missing.length > 0 && { proven: false, gaps: [...drawn.gaps, ...found] }),
    ...(misdrawnSizes(drawn).length > 0 && { proven: false }),
    notes:
      isCritical && drawn.sizes.some((s) => s.critical)
        ? [{ text: CRITICAL, at: [(legend[0] + legend[2]) / 2, legend[1]] }]
        : [],
  };
  const [n, of] = drawn.scale;
  const inTitle = sheet.scale && { ...sheet.scale, text: `${sheet.scale.text}${n} : ${of}` };
  const filled = { ...sheet, fill: [...sheet.fill, ...(inTitle ? [inTitle] : [])] };
  // A quick drawing of a round part has no picture of it.
  if (part && !sheet.form) return { ...own, sheet: filled };
  const { min, max } = shape;
  const reach = (way: Place3): number => {
    const all = [0, 1, 2, 3, 4, 5, 6, 7].map((i) =>
      dot([0, 1, 2].map((k) => ((i >> k) & 1 ? max[k]! : min[k]!)) as Place3, way),
    );
    return Math.max(...all) - Math.min(...all);
  };
  const picture = { ...PICTURE, middle: middleOf(shape) };
  const withIt = withPicture({ ...own, sheet: kept }, picture, [reach(PICTURE.right), reach(PICTURE.up)]); // prettier-ignore
  return { ...withIt, sheet: filled };
}

/** Sizes that ended up too close together to read: the designer has to drag them apart. */
export const isCrowded = (plan: DrawingPlan): boolean => crowdedMarks(plan).length > 0;

/** The marks that no size of this drawing has any more: the part changed since they were made. */
export const lostMarks = (plan: DrawingPlan, marks: readonly SizeMark[]): SizeMark[] =>
  marks.filter((m) => !plan.sizes.some((s) => isMarkOf(m, s)));
