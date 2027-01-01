import { eachOnce, withoutThreads, withPlain } from './cut-threads';
import { blockDrawing, blockOf, SIX_SIDES } from './drawing-block';
import { untoldFaces } from './drawing-check';
import {
  crowdedMarks,
  HAIR,
  isLike,
  isMarkOf,
  marksOn,
  misdrawnSizes,
  textWidth,
  withTwins,
  type DrawingGap,
  type DrawingPlan,
  type DrawingSheet,
  type DrawingSize,
  type DrawingView,
  type SheetBox,
  type SizeMark,
} from './drawing';
import { withPicture } from './drawing-place';
import { roundDrawing, roundOf, roundViews, type DrawingOptions } from './drawing-round';
import { forAllAlike, isStillMissing, threadWords } from './round-cuts';
import { PLAIN_SHEET } from './sheet';
import { roundPartOf, type MissingThread, type PartShape, type PartThread, type SeenView, type ViewToDraw } from './shape'; // prettier-ignore
import { readMark } from './threads';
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
 * which of them are drawn. Of a round one it is both its ends and the view from above too: which of those are
 * drawn can hang on threads that are only marked, and nobody knows of them here.
 */
export function viewsToDraw(finished: PartShape): ViewToDraw[] {
  const { shape } = withoutThreads(finished);
  const found = roundPartOf(shape);
  if (!found) return [...SIX_SIDES, { right: PICTURE.right, up: PICTURE.up }];
  const { part, views } = roundOf(found, shape, []);
  const needs = { cut: views.some((v) => v.key === 'cut'), over: true, start: true };
  const all = roundViews(part, needs).map(({ right, up, make }) => ({
    right,
    up,
    ...(make.how === 'cut' && { cut: make.from }),
  }));
  return [...all, { right: PICTURE.right, up: PICTURE.up }];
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
  /** The threads marked on the part; true where one of them can't be read. */
  threads?: boolean | readonly PartThread[];
  /** They come from a COAL in SolidWorks from before `CUTS_FROM`: one speaks for all holes alike (`forAllAlike`). */
  isOneForAll?: boolean;
  /** Each thread COAL built the part with that SolidWorks could neither cut nor mark. */
  missing?: readonly MissingThread[];
  /** What is seen of the part from each side. Without it everything open to a side is taken as seen. */
  seen?: readonly SeenView[];
};

/** The drawing of a finished part. */
export function drawingOf(finished: PartShape, choices: DrawingChoices = {}): DrawingPlan {
  const { sheet = PLAIN_SHEET, threads: told = false, isOneForAll, missing = [], marks = [], seen } = choices; // prettier-ignore
  const { shape, threads: cut } = withoutThreads(finished);
  const marked = (Array.isArray(told) ? (told as readonly PartThread[]) : []).map((t) => {
    const { name, skip } = readMark(t.name);
    return skip > 0 ? withPlain(shape, { ...t, name }, skip) : t;
  });
  const read = marked.filter((t) => t !== null);
  const threads = eachOnce(isOneForAll ? forAllAlike(shape, read) : read, cut);
  const isUnread = told === true || marked.includes(null);
  const isCritical = marks.some((m) => m.critical);
  const legend = legendOn(sheet);
  // Nothing is drawn where that line will stand.
  const kept = isCritical ? { ...sheet, taken: [...sheet.taken, legend] } : sheet;
  const part = roundPartOf(shape);
  const draw = part
    ? roundDrawing.bind(null, roundOf(part, shape, threads), shape, kept)
    : blockDrawing.bind(null, blockOf(shape, threads, seen), kept);
  // Which size each mark is of can only be told when all of them are known.
  const plain = draw([]);
  const said = [...marksOn(withTwins(plain.sizes), marks)].map(([key, m]) => ({ ...m, key }));
  const drawn = said.length > 0 ? draw(said) : plain;
  // Read back from the sheet, as somebody would who has nothing else.
  const untold = drawn.proven ? untoldFaces(shape, drawn) : [];
  const count = (what: 'walls' | 'rounds', all: readonly unknown[]) =>
    all.length > 0 ? [{ what, count: all.length }] : [];
  const found: DrawingGap[] = part
    ? [{ what: 'cuts' }]
    : [
        ...count('walls', untold.filter((f) => 'looks' in f)), // prettier-ignore
        ...count('rounds', untold.filter((f) => 'along' in f)), // prettier-ignore
      ];
  // One that is added to the open part goes by what its mark would have said.
  const gone = missing
    .map((m) => ({ ...m, name: readMark(m.name).name }))
    .filter((m) => isStillMissing(m, shape, threads));
  // What no size can say: that the part is no solid, a mark that can't be read, and a thread that SolidWorks has
  // nothing of.
  const unseen: DrawingGap[] = [
    ...(shape.pieces === 0 ? [{ what: 'open' as const }] : []),
    ...(isUnread ? [{ what: 'threads' as const }] : []),
    ...[...new Set(gone.map((m) => m.name))].map((name) => ({ what: 'thread' as const, name: threadWords({ name, long: null }) })), // prettier-ignore
  ];
  const gaps = [...drawn.gaps, ...(untold.length > 0 ? found : []), ...unseen];
  const own: DrawingPlan = {
    ...drawn,
    sizes: withTwins(drawn.sizes),
    gaps,
    proven: drawn.proven && untold.length + unseen.length + misdrawnSizes(drawn).length === 0,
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

type PartBox = DrawingSize['at'][number];
const AXES = [0, 1, 2] as const;
/**
 * Whether two things are at one place, however large each is: one begins or ends where the other does, or each has its
 * middle within the other.
 */
const isAtOnePlace = ([from, to]: PartBox, [low, high]: PartBox): boolean =>
  AXES.every((k) => {
    const [begins, ends] = [low[k] - from[k], high[k] - to[k]];
    const isOver = Math.abs(begins + ends) < Math.min(to[k] - from[k], high[k] - low[k]) + HAIR;
    return isOver || Math.abs(begins) < HAIR || Math.abs(ends) < HAIR;
  });

/**
 * Whether a mark was of this size when that had another number, such as 34 long before it was 40: it has its name, goes
 * the same way and is at its place. The number in a name is only the order, and with a step more or less in the part it
 * is another one's, which can begin at the same end. So where the drawing had more sizes then, or fewer, nobody can tell.
 */
function wasOf(m: SizeMark, s: DrawingSize, { sizes }: DrawingPlan): boolean {
  if (m.key !== s.key || m.what !== s.what || m.among !== sizes.length) return false;
  const isLong = ([from, to]: PartBox, value: number, k: 0 | 1 | 2) =>
    Math.abs(to[k] - from[k] - value) < HAIR;
  // How round an edge is, or how much of it is taken off, goes no way.
  const hasNoWay = m.what === 'radius' || m.what === 'bevel';
  const isOneWay = (a: PartBox, b: PartBox) =>
    hasNoWay || AXES.some((k) => isLong(a, m.value, k) && isLong(b, s.value, k));
  return !!m.at?.some((a) => s.at.some((b) => isOneWay(a, b) && isAtOnePlace(a, b)));
}

/**
 * The marks with what is said of one size put in, or taken out where nothing is. It answers those that were lost: what
 * was said of this very size when it had another number, and one that is like it, for which of two holes that was of
 * nobody could tell, and now the designer has.
 */
export function withMark(
  plan: DrawingPlan,
  marks: readonly SizeMark[],
  size: DrawingSize,
  mark: SizeMark | null,
): SizeMark[] {
  const own = marks.filter((m) => isMarkOf(m, size));
  const lost = lostMarks(plan, marks);
  const moved = own.length > 0 ? [] : lost.filter((m) => isLike(m, size)).slice(0, 1);
  const changed = lost.filter((m) => wasOf(m, size, plan));
  const answered = [...own, ...moved, ...changed];
  const said = mark ? [{ ...mark, among: plan.sizes.length }] : [];
  return [...marks.filter((m) => !answered.includes(m)), ...said];
}

/**
 * The marks that no size of this drawing has any more: the part changed since they were made. Two can be of one
 * size, where what they are on is told together now: then one is lost when the other says something else.
 */
export function lostMarks(plan: DrawingPlan, marks: readonly SizeMark[]): SizeMark[] {
  const on = marksOn(plan.sizes, marks);
  const says = ({ tolerance, critical }: SizeMark) => [tolerance?.upper, tolerance?.lower, !!critical].join(); // prettier-ignore
  return marks.filter((m) => !plan.sizes.some((s) => isMarkOf(m, s) && says(m) === says(on.get(s.key)!))); // prettier-ignore
}

/** The marks without the lost ones, once the designer has seen which those are. */
export function withoutLost(plan: DrawingPlan, marks: readonly SizeMark[]): SizeMark[] {
  const lost = lostMarks(plan, marks);
  return marks.filter((m) => !lost.includes(m));
}
