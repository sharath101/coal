import { circleOf } from './outline';
import type { ThreadFacts } from './compare';
import {
  opposite,
  PLANE_AXES,
  type SolidEdgePick,
  type SolidOutline,
  type SolidStep,
  type SolidThread,
  type SolidTilt,
} from './steps';
import { machineThread } from './thread-standards';

/** Words that lead on to the one after them: with that one gone, nothing is left for them to say. */
const LEADS_ON =
  'an?|the|with|and|of|for|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve';
const LEFT_OPEN = new RegExp(`(?:[\\s,;:·×–-]|(?<=^|\\s)(?:${LEADS_ON})(?=\\s))+$`, 'i');
/** The last of those with all that comes after it, but for a comma. */
const LAST_PHRASE = new RegExp(`^(.*)\\s(?:${LEADS_ON})\\s[^,;:]*$`, 'i');

/**
 * What a proposal is called after a person changed its sizes: the assistant's own title as far as
 * its first number, since a title such as "Bone plate 85 x 11" would now be wrong.
 */
export function titleWithoutSizes(title: string, fallback: string): string {
  if (title === fallback || !/\d/.test(title)) return title;
  // The word that it is in goes with it: of M4 there would be an M left.
  const [before = ''] = title.split(/\S*\d/);
  // “with a blind M4 hole”: what is blind comes after the number, and is gone.
  const isOfTheNext = /^[^\s,]+(?: × [^\s,]+)* \p{Ll}{3}/u.test(title.slice(before.length));
  const words = (isOfTheNext ? before.replace(LAST_PHRASE, '$1 ') : before).replace(LEFT_OPEN, '');
  // “Pin” is a title, and “ISO” is none.
  return /.{4}|\p{L}\p{Ll}{2}/u.test(words) ? words : fallback;
}

/** A number as a designer writes it: no more digits than it has. */
export const mm = (n: number): string => String(Math.round(n * 1000) / 1000);

const outlineWords = (o: SolidOutline): string => {
  switch (o.shape) {
    case 'rectangle':
      return `a ${mm(o.length)} × ${mm(o.width)} rectangle${o.corner ? ` with ${mm(o.corner)} corners` : ''}`;
    case 'circle':
      return `a ${mm(o.diameter)} circle`;
    case 'slot':
      return `a ${mm(o.length)} × ${mm(o.width)} slot`;
    case 'points':
      return `an outline of ${o.points.length} corners`;
    case 'curve':
      return `a smooth outline of ${o.pieces.length} lines and arcs`;
    case 'band':
      return `a ${mm(o.length)} × ${mm(o.width)} bar that bends to a radius of ${mm(o.radius)}`;
  }
};

const FACE_WORDS = {
  '+X': 'right',
  '-X': 'left',
  '+Y': 'upper',
  '-Y': 'lower',
  '+Z': 'front',
  '-Z': 'back',
} as const;

const edgeWords = (e: SolidEdgePick): string => {
  switch (e.pick) {
    case 'face':
      return `the ${e.which === 'outside' ? 'outside edge' : 'edges'} of the ${FACE_WORDS[e.face]} face`;
    case 'along':
      return `the edges along ${e.axis}`;
    case 'circles':
      return `the ${mm(e.diameter)} round edges`;
    case 'selected':
      return 'the selected edges';
  }
};

const listed = (all: readonly string[]): string =>
  all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`;

/** By how much a step is tilted, and to which side: nothing of one that goes straight in. */
const tiltInWords = (tilt: SolidTilt | undefined): string =>
  tilt ? `, tilted ${listed(tilt.ways.map(({ toward, by }) => `${mm(by)}° to the ${FACE_WORDS[toward]} side`))}` : ''; // prettier-ignore

/** How far beside the axis the middle of an arc may be, as a share of its radius, and still look like a ball. */
const LIKE_A_BALL = 0.05;

/**
 * The curved sides of a turned outline as a machinist tells them. A ball has its middle on the axis:
 * an arc that only looks like one is told as that, for nobody would see it.
 */
function curvesInWords(s: Extract<SolidStep, { do: 'spin' | 'groove' }>): string[] {
  const off = s.axis === PLANE_AXES[s.plane].first ? 1 : 0;
  const all = (s.pieces ?? []).flatMap((p) => {
    if (!('arc' in p)) return [];
    const { middle, radius } = circleOf(p.arc);
    const beside = Math.abs(middle[off]);
    if (beside < 1e-3) return [`ball ${mm(2 * radius)} wide`];
    const nearly = beside < LIKE_A_BALL * radius;
    return [`arc of radius ${mm(radius)}${nearly ? `, not quite a ball: its middle is ${mm(beside)} beside the axis,` : ''}`]; // prettier-ignore
  });
  return [...new Set(all)].map((words) => {
    const count = all.filter((w) => w === words).length;
    if (count > 1) return `${count} ${words.replace(/^\w+/, '$&s')}`;
    return `${words.startsWith('a') ? 'an' : 'a'} ${words}`;
  });
}

/**
 * What a thread is called: a machine thread by its name, any other by its width and its pitch. A bone
 * thread is no M4.5: whoever read that would look for another one.
 */
export function threadName(t: Pick<SolidThread, 'diameter' | 'pitch' | 'form'>): string {
  const named = t.form ? undefined : machineThread(t);
  return named?.name ?? `Ø${mm(t.diameter)} × ${mm(t.pitch)} pitch`;
}

/** The form of a thread that is no machine thread, in sentences. `looks`: what its front and its back look at. */
function formInWords(t: SolidThread, looks: readonly [string, string]): string {
  if (!t.form) return '';
  const { core, crest, front, back, frontRound, backRound } = t.form;
  const isFrontSteep = front < back;
  const r = (n: number) => (n > 0 ? ` with a root radius of ${mm(Math.round(n * 100) / 100)}` : '');
  const [slanted, steep] = isFrontSteep
    ? [`${mm(back)}°${r(backRound)}`, `${mm(front)}°${r(frontRound)}`]
    : [`${mm(front)}°${r(frontRound)}`, `${mm(back)}°${r(backRound)}`];
  const sides =
    front === back && frontRound === backRound
      ? `Both sides lean ${slanted}`
      : `Its slanted side leans ${slanted}, its steep side ${steep}. The steep side faces ${looks[isFrontSteep ? 0 : 1]}`;
  const sharp = frontRound + backRound === 0 ? '. It is sharp at the bottom' : '';
  return `. Core ${mm(core)}, crest ${mm(crest)}. ${sides}${sharp}`;
}

/** What a thread is, and with several starts how far one turn takes it: two numbers that are easily taken for each other. */
function threadInWords(t: SolidThread): string {
  const starts = t.starts ?? 1;
  const name = threadName(t);
  const words = `${t.left ? 'left-handed ' : ''}${starts > 1 ? name.replace(/ × .*/, '') : name} thread`;
  const article = /^(M|8)/.test(words) ? 'an' : 'a';
  const more = starts > 1 ? ` with ${starts} starts, ${mm(t.pitch)} mm from ridge to ridge and ${mm(t.pitch * starts)} mm in one turn` : ''; // prettier-ignore
  return `${article} ${words}${more}`;
}

/** How it is said what became of a thread: of one in a hole, and of one on a shaft, which is a step of its own. */
const IN_A_HOLE = { cut: '', marked: ', only marked', neither: ', neither cut nor marked' };
const ON_A_SHAFT = { cut: 'Cut', marked: 'Mark', neither: 'Neither cut nor marked:' };

/**
 * One step in a line a designer reads: what it does, with its real numbers. `threads`: what became of the
 * part's threads, for a thread is only said to be cut, or marked, where it is. A mark hangs on a round edge:
 * one that starts on a round side has none.
 */
function inWords(s: SolidStep, threads: readonly ThreadFacts[]): string {
  const own = threads.filter((t) => t.step === s.name);
  const became = (t: SolidThread) =>
    !t.onlyMark && own.some(({ cut }) => cut)
      ? 'cut'
      : own[0]?.mark === null
        ? 'neither'
        : 'marked';
  switch (s.do) {
    case 'pull':
      return `Pull ${outlineWords(s.outline)} into ${mm(Math.abs(s.to - s.from))} mm of material${tiltInWords(s.tilt)}`; // prettier-ignore
    case 'cut':
      return `Cut ${outlineWords(s.outline)}, ${mm(Math.abs(s.to - s.from))} mm deep${tiltInWords(s.tilt)}`; // prettier-ignore
    case 'spin': {
      const lines = s.pieces?.filter((p) => 'line' in p).length ?? 0;
      const straight = lines === 0 ? [] : [`${lines} ${lines === 1 ? 'line' : 'lines'}`];
      const outline = s.pieces
        ? listed([...straight, ...curvesInWords(s)])
        : `${s.points.length} corners`;
      return `Spin an outline of ${outline} round the ${s.axis} axis`;
    }
    case 'groove':
      return `Cut a groove${s.pieces ? ` with ${listed(curvesInWords(s))}` : ''} all round the ${s.axis} axis`;
    case 'hole': {
      const top = s.countersink
        ? `, countersunk to ${mm(s.countersink.diameter)} at ${mm(s.countersink.angle)}°`
        : s.counterbore
          ? `, counterbored to ${mm(s.counterbore.diameter)}, ${mm(s.counterbore.depth)} deep`
          : '';
      const first = s.at[0] ?? [0, 0];
      const { first: a, second: b } = PLANE_AXES[s.plane];
      const where = s.at.length === 1 ? ` at ${a} ${mm(first[0])}, ${b} ${mm(first[1])}` : '';
      const deep = Math.abs(s.to - s.from);
      const thread = s.thread;
      // It is threaded from where it opens, also where it is told from its floor.
      const isFromFloor = own.some((t) => t.cut && t.at?.fromFloor);
      const sides = isFromFloor ? (['its bottom', 'its mouth'] as const) : (['its mouth', 'its bottom'] as const); // prettier-ignore
      const all = deep - (s.counterbore?.depth ?? 0);
      const cut = thread
        ? `, with ${threadInWords(thread)}${thread.depth < all - 1e-6 ? `, ${mm(thread.depth)} mm long` : ' all the way'}${IN_A_HOLE[became(thread)]}${formInWords(thread, sides)}`
        : '';
      return `${s.at.length === 1 ? 'A hole' : `${s.at.length} holes`} of ${mm(s.diameter)}, ${mm(deep)} mm deep${top}${where}${tiltInWords(s.tilt)}${cut}`;
    }
    case 'thread': {
      const [end, other] = [s.face, opposite(s.face)].map((f) => `the ${FACE_WORDS[f]} end`) as [string, string]; // prettier-ignore
      // It counts from where the shaft gets so wide: a head or a thinner shank may stand before that.
      const from = `from ${end} of the ${mm(s.diameter)} mm wide shaft`;
      const begins = s.skip ? `, beginning ${mm(s.skip)} mm ${from}` : ` ${from}`;
      return `${ON_A_SHAFT[became(s)]} ${threadInWords(s)}, ${mm(s.length)} mm long${begins}${formInWords(s, [end, other])}`;
    }
    case 'repeat_row':
      return `Repeat “${s.of}” to make ${s.count} in a row along ${s.axis}, ${mm(Math.abs(s.spacing))} mm apart`;
    case 'repeat_circle':
      return `Repeat “${s.of}” to make ${s.count} round the ${s.axis} axis${s.angle === 360 ? '' : `, over ${mm(s.angle)}°`}`;
    case 'repeat_curve':
      return `Repeat “${s.of}” to make ${s.count} along the bend, ${mm(s.spacing)} mm apart`;
    case 'mirror':
      return `Mirror ${s.of.map((n) => `“${n}”`).join(', ')} to the other side`;
    case 'round':
      return `Round ${s.edges.map(edgeWords).join(' and ')} by ${mm(s.radius)}`;
    case 'bevel':
      return `Bevel ${s.edges.map(edgeWords).join(' and ')} by ${mm(s.size)}`;
  }
}

/** All the steps of a part, with what became of its threads: none was cut in a part from before COAL could. */
export const stepsInWords = (steps: readonly SolidStep[], threads: readonly ThreadFacts[] = []): string[] => steps.map((s) => inWords(s, threads)); // prettier-ignore
