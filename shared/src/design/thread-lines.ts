import { bridgeFor, CUTS_FROM } from './bridge';
import { threadsCut, type DesignFacts, type MarkedWhy, type ThreadFacts } from './compare';
import type { SolidStep } from './steps';
import { threadsToCut, type ThreadToCut } from './threads';
import { isInLine } from './vectors';

/** What of a proposal says how its threads are. */
interface ThreadedProposal {
  kind: 'part' | 'change';
  solid: readonly SolidStep[];
  facts: Pick<DesignFacts, 'threads'> | null;
  built: {
    onlyMarked: readonly string[];
    bridge: number | null;
    /** Those that are not tried there any more: SolidWorks never came back from one like them. */
    untried: readonly string[];
  } | null;
}

/** Why a thread that COAL cut is not cut in SolidWorks, in the order that is told. The assistant can go by the same. */
const NOT_THERE = [
  'marked',
  'cutsNow',
  'couldNotYet',
  'notCut',
  'notMarked',
  'untried',
  'slanted',
] as const;
export type NotThere = (typeof NOT_THERE)[number];

/** A line about threads of a part: which of `panel.threads` it is, and what stands in it. */
export interface ThreadLine {
  line: MarkedWhy | NotThere | 'known' | 'noMark' | 'before' | 'onOpenPart' | 'willBeMarked';
  /** How many threads it is about, and which. */
  count: number;
  names: string;
  /** Whether a mark can stand in their place. If not, they are neither cut nor marked. */
  hasMark: boolean;
  /** What would help, where COAL knows that. */
  say: string;
}

/** A thread of the part, or the copies of one, which are made in one go. */
type Threads = ThreadFacts & {
  /** How many threads it is. */
  count: number;
  /** SolidWorks puts a mark on a round edge. Where a thread starts on a round side there is none. */
  hasMark: boolean;
  /** Of copies: the threads they are copies of, by their names. */
  copies: string[];
};

const howMany = (t: ThreadToCut): number => (t.do === 'copy' ? t.moves.length * t.of.length : 1);
const sum = (all: readonly number[]): number => all.reduce((n, more) => n + more, 0);
const countOf = (threads: readonly { count: number }[]) => sum(threads.map((t) => t.count));

/** What became of every thread of a part, in the order SolidWorks makes them. The assistant is told the same. */
export function everyThread({
  solid,
  facts,
}: Pick<ThreadedProposal, 'solid' | 'facts'>): Threads[] {
  const all = facts?.threads ?? [];
  const told = new Map(threadsToCut(solid).map((t) => [t.name, t]));
  return all.map((thread) => {
    const t = told.get(thread.of);
    // Where the part is another at each copy, each is a thread of its own, with a name of its own.
    if (t?.do !== 'copy' || thread.name !== thread.of) {
      return { ...thread, count: 1, hasMark: thread.mark !== null, copies: [] };
    }
    const firsts = all.filter((first) => t.of.includes(first.of));
    // Copies are marked where the first one is.
    const hasMark = firsts.some((first) => first.mark !== null);
    return { ...thread, count: howMany(t), hasMark, copies: firsts.map((first) => first.name) };
  });
}

/** One thread goes by its own name, and several by the steps they are in: one step can have a hundred. */
function about(
  line: ThreadLine['line'],
  threads: readonly Pick<Threads, 'name' | 'step' | 'count' | 'hasMark'>[],
  say = '',
): ThreadLine[] {
  const [first] = threads;
  if (!first) return [];
  const count = countOf(threads);
  const names = count === 1 ? [first.name] : [...new Set(threads.map((t) => t.step))];
  return [{ line, count, names: names.join('”, “'), hasMark: first.hasMark, say }];
}

const isOlder = (bridge: number) => bridge > 0 && bridge < CUTS_FROM;

/**
 * Whether its line runs along none of the part's directions, as that of a hole at an angle, or square to a bend.
 * SolidWorks is not asked for such a thread: it has no plane to draw the groove on (`threadsForSolidWorks`). Nor for copies
 * of one: what they repeat isn't there.
 */
const isSlanted = (t: Threads, all: readonly Threads[]): boolean =>
  t.cut && (t.at ? !t.at.way.some(isInLine) : t.copies.some((name) => all.some((o) => o.name === name && isSlanted(o, all)))); // prettier-ignore

/** Why each thread that COAL cut is not cut in the part SolidWorks made, by its name; nothing of those that are. */
export function notThere(
  { solid, facts, built }: ThreadedProposal,
  bridge: number,
): Map<string, NotThere> {
  const all = everyThread({ solid, facts });
  /** Its copies are cut only where the first one is. */
  const isUntried = (name: string): boolean =>
    !!built?.untried.includes(name) || !!all.find((t) => t.name === name)?.copies.some(isUntried);
  const why = (t: Threads): NotThere => {
    // Neither an update of COAL there nor to build the part again helps these.
    if (isSlanted(t, all)) return 'slanted';
    if (isOlder(bridge)) return 'marked';
    // Such an old one never tried to cut any. Where nobody kept which one built the part, it was one of those. And in an
    // ordinary browser nobody knows which one is there by now.
    if ((built?.bridge ?? 0) < CUTS_FROM) return bridge > 0 ? 'cutsNow' : 'couldNotYet';
    if (isUntried(t.name)) return 'untried';
    return t.hasMark ? 'notCut' : 'notMarked';
  };
  const uncut = all.filter((t) => t.cut && built?.onlyMarked.includes(t.name));
  return new Map(uncut.map((t) => [t.name, why(t)]));
}

/** What is said of the threads that COAL cut, and that are not cut in SolidWorks, or will not be. */
function inSolidWorks(
  proposal: ThreadedProposal,
  cut: readonly Threads[],
  bridge: number,
): ThreadLine[] {
  const why = notThere(proposal, bridge);
  const told = NOT_THERE.flatMap((line) => {
    const own = cut.filter((t) => why.get(t.name) === line);
    // These two say of a thread whether a mark stands in its place.
    if (line !== 'untried' && line !== 'slanted') return about(line, own);
    return [true, false].flatMap((has) => about(line, own.filter((t) => t.hasMark === has))); // prettier-ignore
  });
  const upright = cut.filter((t) => !isSlanted(t, cut));
  if (!isOlder(bridge) || upright.every((t) => why.has(t.name))) return told;
  // One that can't make the part at all says so at the Build button.
  const willBe = bridge < bridgeFor(proposal.solid) ? [] : about('willBeMarked', upright);
  return [...willBe, ...told.filter(({ line }) => line === 'slanted')];
}

/**
 * What a designer must know of a part's threads: which are not cut, why, and what they can do about
 * it. Each thing is said once, and nothing where all are really cut. `bridge`: which COAL is in the
 * SolidWorks around the page, 0 for none.
 */
export function threadLines(proposal: ThreadedProposal, bridge: number): ThreadLine[] {
  const { kind, solid, facts } = proposal;
  if (kind === 'change' || !facts?.threads) {
    const own = threadsToCut(solid)
      .filter((t) => t.onlyMark !== 'asked')
      .map((t) => ({ ...t, count: howMany(t), hasMark: true }));
    if (kind === 'change') return about('onOpenPart', own);
    // To make a part from before anew would cut none whose form nobody told: that is known without trying.
    return [
      ...about('no_form', own.filter((t) => t.onlyMark)), // prettier-ignore
      ...about('before', own.filter((t) => !t.onlyMark)), // prettier-ignore
    ];
  }
  const all = everyThread(proposal);
  const marked = all.filter((t) => !t.cut);
  const reasonOf = (t: (typeof marked)[number]) => `${t.hasMark} ${t.say ?? t.why}`;
  const lines = [...new Set(marked.map(reasonOf))].flatMap((reason) => {
    const alike = marked.filter((t) => reasonOf(t) === reason);
    const { say, why, hasMark } = alike[0]!;
    return about(say ? 'known' : why === 'asked' && !hasMark ? 'noMark' : why, alike, say);
  });
  // The button that has COAL try again stands under the last one.
  const isLate = ({ line }: ThreadLine) => line === 'late';
  return [
    ...lines.filter((l) => !isLate(l)),
    ...inSolidWorks(proposal, all.filter((t) => t.cut), bridge), // prettier-ignore
    ...lines.filter(isLate),
  ];
}

/** How many threads something is said of, how many the part has, and how many that leaves. */
export interface ThreadCount {
  count: number;
  of: number;
  rest: number;
}

function ofAll({ solid, facts }: ThreadedProposal, count: number): ThreadCount {
  const told = facts?.threads ? null : threadsToCut(solid).map(howMany);
  const of = told ? sum(told) : countOf(everyThread({ solid, facts }));
  return { count, of, rest: of - count };
}

/** The threads that COAL cut, and that are not cut in the part SolidWorks made. */
export function notCutInSolidWorks(proposal: ThreadedProposal): ThreadCount {
  const uncut = everyThread(proposal).filter((t) => proposal.built?.onlyMarked.includes(t.name));
  return ofAll(proposal, countOf(uncut));
}

/**
 * All that is said of a part's threads in one line, for where there is room for no more: how many are not
 * cut, or will not be in this SolidWorks (`shortYet`).
 */
export function threadsInShort(
  proposal: ThreadedProposal,
  bridge: number,
): (ThreadCount & { line: 'short' | 'shortYet' }) | null {
  const lines = threadLines(proposal, bridge);
  if (lines.length === 0) return null;
  const line = lines.some((l) => l.line === 'willBeMarked') ? 'shortYet' : 'short';
  return { line, ...ofAll(proposal, countOf(lines)) };
}

/**
 * What SolidWorks is at when all the steps of a part are made: which of its threads, counted from 1, and
 * whether it cuts them. `nth`: how many it was done with. They come as the build told of them (`facts.threads`).
 */
export function threadsAt(
  proposal: Pick<ThreadedProposal, 'solid' | 'facts'>,
  nth: number,
): { line: 'cutting' | 'marking'; count: number; n: number; to: number; of: number } {
  const all = everyThread(proposal);
  const { count = 1, cut = true } = all[nth] ?? {};
  const before = countOf(all.slice(0, nth));
  return { line: cut ? 'cutting' : 'marking', count, n: before + 1, to: before + count, of: countOf(all) }; // prettier-ignore
}

/** Whether SolidWorks cuts threads when it makes a part. In an ordinary browser: the next one that does. */
export const cutsThreads = (facts: Pick<DesignFacts, 'threads'> | null, bridge: number): boolean =>
  !isOlder(bridge) && threadsCut(facts ?? {}).length > 0;
