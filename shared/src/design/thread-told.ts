import { sizesIn } from './formula';
import { isBoneForm } from './noticed';
import { opposite, type DesignStep, type Face, type SolidThread } from './steps';
import { solvedForm, threadFault, type ThreadFault, type ThreadNumberName } from './thread-form';
import { boneThread, coarsestPitch, needsForm, trapezoidCore } from './thread-standards';
import { mm } from './words';

/**
 * How a thread is told (docs/threads.md#how-a-thread-is-told), and what is said when it can't be: the
 * numbers of one thread, worked out and checked, for `solveDesign` in check.ts.
 */
export type ToldThread = NonNullable<Extract<DesignStep, { do: 'hole' }>['thread']>;

/** How many ridges may wind side by side ⚠. */
const MOST_STARTS = 4;

/** What the assistant is told of a thread that is coarser than any machine thread, and says nothing of its form. */
function formAsked(diameter: number, pitch: number, inHole: boolean): string {
  const known = boneThread(diameter, pitch);
  const nut = diameter - pitch;
  const withCore = (core: number) => (inHole ? '' : ` and a core of ${mm(core)}`);
  const kinds = `Tell its form. A bone thread has a crest, a slanted and a steep side and a root radius. A trapezoid one, such as Tr 8 x 1.5, leans by 15 degrees on both sides, with a crest of 0.366 of its pitch${withCore(trapezoidCore(diameter, pitch))}. A square one leans by 0 on both sides, with a crest of half its pitch${withCore(nut)}.`;
  if (inHole) return `${kinds} In a hole the core is the width of the hole: ${mm(nut)} for a trapezoid or a square one.`; // prettier-ignore
  if (!known) return `${kinds} For a bone thread: ${coreAsked(diameter, pitch)}`;
  const { name, standard, core, crest, front, back, frontRound, backRound } = known;
  const rounds = frontRound ? `, root radius ${frontRound} and ${backRound}` : '';
  const bone = name.startsWith('HA') ? ', for hard bone' : name.startsWith('HB') ? ', for spongy bone' : ''; // prettier-ignore
  return `${kinds} This is also the width and the pitch of ${name} of ${standard}${bone}: core ${core}, crest ${crest}, sides of ${front} and ${back} degrees${rounds}. Take these only where the designer named that thread or its kind (cortical is HA, cancellous HB). For any other screw: ${coreAsked(diameter, pitch)}`;
}

/** How much of a screw's width its core has at the least, where nobody told it ⚠. */
export const CORE_OF_WIDTH = 2 / 3;
/** Or, where that is more, its width less so much of its pitch ⚠. The assistant's instructions say the same. */
export const CORE_LESS_PITCH = 0.85;
/** How strong a bone screw is goes by its core, and no rule finds it: what is proposed is never the thin one. */
export const proposedCore = (diameter: number, pitch: number): number =>
  Math.round(Math.max(diameter - CORE_LESS_PITCH * pitch, CORE_OF_WIDTH * diameter) * 10) / 10;

const coreAsked = (diameter: number, pitch: number): string =>
  `Take the core from the designer's words or drawing, or from the standard they named. If none of them has it, propose ${proposedCore(diameter, pitch)}, and ask for it in one sentence of your answer: it decides how strong the screw is.`;

/** What to do about a core that is missing, by the two sides: only a bone thread has one that nobody can know. */
function coreMissing(diameter: number, pitch: number, front: number, back: number): string {
  if (isBoneForm({ front, back })) return coreAsked(diameter, pitch);
  const isSquare = front === 0;
  const core = isSquare ? diameter - pitch : trapezoidCore(diameter, pitch);
  return `A ${isSquare ? 'square' : 'trapezoid'} thread this wide has a core of ${mm(core)}, or its nut doesn’t go on. Where the designer gave another, take theirs.`;
}

/**
 * What would do in place of a thread that can't be made. What the designer gave stands as long as something
 * else can give way. `bothLean`: an angle told for both sides together was taken for each.
 */
function insteadOf(
  { instead }: ThreadFault,
  isTheirs: (n: ThreadNumberName) => boolean,
  bothLean: boolean,
): string {
  const kept = ({ changes }: ThreadFault['instead'][number]) => changes.filter(isTheirs).length;
  const ways = [...instead].sort((a, b) => kept(a) - kept(b)).map((w) => w.say);
  return [
    ...(bothLean ? ['An angle such as 60° is most often that of both sides together: 30 each.'] : []), // prettier-ignore
    ...(ways.length > 0 ? [`What would fit: ${ways.join('; or ')}.`] : []),
  ].join(' ');
}

/** How a number of a step is worked out, by where it stands there, and how what is wrong with it is told. */
interface Asked {
  num: (raw: number | string, where: string, free?: boolean) => number;
  length: (raw: number | string, where: string) => number;
  fault: (code: string, detail: string, help?: string) => void;
}

/** What a thread is told on. */
interface ToldOn {
  /** The way of the part that the end looks where it starts. */
  startsAt: Face;
  /** How wide the hole is that it is in; left out for one on a shaft. */
  hole?: number;
  /** One that says nothing of its form stays a mark, and isn't sent back. */
  mayStayMarked: boolean;
  /** The sizes that the designer gave. */
  theirs: readonly string[];
}

/** The numbers of a thread. What is wrong with them is told as it is found. */
export function solveThread(
  t: Omit<ToldThread, 'depth'>,
  { num, length, fault }: Asked,
  { startsAt, hole, mayStayMarked, theirs }: ToldOn,
): SolidThread {
  const where = hole === undefined ? '' : 'thread.';
  const diameter = length(t.diameter, `${where}diameter`);
  const pitch = length(t.pitch, `${where}pitch`);
  const starts = t.starts === undefined ? 1 : num(t.starts, `${where}starts`);
  if (
    !Number.isNaN(starts) &&
    !(Number.isInteger(starts) && starts >= 1 && starts <= MOST_STARTS)
  ) {
    fault('thread', `A thread has 1 to ${MOST_STARTS} starts, not ${starts}.`);
  }
  const own: SolidThread = {
    diameter,
    pitch,
    ...(starts > 1 && { starts }),
    ...(t.left && { left: true }),
    ...(t.onlyMark && { onlyMark: 'asked' }),
  };
  if (t.onlyMark || Number.isNaN(diameter + pitch)) return own;
  const inHole = hole !== undefined && { hole };
  if (!t.form) {
    if (needsForm({ diameter, pitch })) {
      if (mayStayMarked) return { ...own, onlyMark: 'no_form' };
      fault(
        'thread_form',
        `${mm(pitch)} mm from ridge to ridge is too much for an ordinary thread ${mm(diameter)} mm wide: it has ${mm(coarsestPitch(diameter))} mm at most. Ask the assistant to make this thread.`,
        formAsked(diameter, pitch, hole !== undefined),
      );
      return own;
    }
    // A hole that is too narrow or too wide is told by the drill it needs.
    const wrong = hole === undefined && threadFault({ diameter, pitch });
    if (wrong) fault('thread', wrong.say);
    return own;
  }

  const { core, crest, slanted, steep, steepFaces, slantedRound, steepRound } = t.form;
  const at = (name: string) => `${where}form.${name}`;
  // An angle may be a plain number, as a countersink's is.
  const [leans, stands] = [num(slanted, at('slanted'), true), num(steep, at('steep'), true)];
  if (leans < stands) {
    fault(
      'thread',
      'The slanted side of a thread leans more than its steep side: these two are the other way round.',
      'Swap them, and see that “steepFaces” is still the way the steeper one looks.',
    );
  }
  const [end, other] = [startsAt, opposite(startsAt)];
  if (steepFaces ? steepFaces !== end && steepFaces !== other : leans !== stands) {
    fault(
      'thread',
      'It is not told which way the steep side of this thread looks.',
      `“steepFaces” is ${end} or ${other} here: this thread runs along ${startsAt[1]}. On nearly every bone screw the steep side looks to the head.`,
    );
  }
  if (hole !== undefined && core !== undefined) {
    fault('thread', 'In a hole the core of a thread is the width of the hole itself.', 'Leave “core” out.'); // prettier-ignore
  }
  if (hole === undefined && core === undefined) {
    fault(
      'thread_core',
      'This thread has no core: how wide the shaft is at the bottom of its groove.',
      coreMissing(diameter, pitch, leans, stands),
    );
  }
  const isSteepFirst = steepFaces === end;
  const [front, back] = isSteepFirst ? [stands, leans] : [leans, stands];
  const round = (raw: number | string | undefined, name: string) =>
    raw === undefined ? undefined : num(raw, at(name));
  const rounds = [round(slantedRound, 'slantedRound'), round(steepRound, 'steepRound')];
  const [frontRound, backRound] = isSteepFirst ? [rounds[1], rounds[0]] : rounds;
  const told = {
    core: hole ?? (core === undefined ? NaN : length(core, at('core'))),
    crest: length(crest, at('crest')),
    front,
    back,
    ...(frontRound !== undefined && { frontRound }),
    ...(backRound !== undefined && { backRound }),
  };
  if (Object.values(told).some(Number.isNaN)) return own;
  const numbers = { diameter, pitch, ...inHole, form: told };
  const wrong = threadFault(numbers);
  if (wrong) {
    const raws: Record<ThreadNumberName, number | string | undefined> = {
      pitch: t.pitch,
      core,
      crest,
      front: isSteepFirst ? steep : slanted,
      back: isSteepFirst ? slanted : steep,
      frontRound: isSteepFirst ? steepRound : slantedRound,
      backRound: isSteepFirst ? slantedRound : steepRound,
    };
    const isTheirs = (n: ThreadNumberName) =>
      sizesIn(String(raws[n] ?? '')).some((name) => theirs.includes(name));
    fault('thread', wrong.say, insteadOf(wrong, isTheirs, leans >= 45 && stands >= 45));
  }
  return { ...own, form: solvedForm(numbers) };
}
