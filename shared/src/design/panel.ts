import { CUTS_FROM, sizesToBuild, type BridgeAction, type PartToBuild } from './bridge';
import type { DesignFacts } from './compare';
import type { OpenPart } from './open-part';
import type { DesignSize } from './steps';
import { stepsForSolidWorks, threadsForSolidWorks, type DesignToBuild } from './thread-cuts';

/**
 * What COAL's panel does with a part (docs/designs.md#the-panel): what a person typed over its sizes, whether
 * it may go into SolidWorks now, what SolidWorks is given then and how long that is waited for, what is said of
 * the part that SolidWorks made and of the one that is in front there, what the assistant is asked to put right,
 * and which sheet its drawing goes on. A part with threads takes COAL half a minute and SolidWorks minutes, so
 * much can happen in between: what is built and what is said must be of the part that is shown.
 */

const asNumber = (typed: string): number => (typed.trim() ? Number(typed.replace(',', '.')) : NaN);

/** What a person typed over the sizes of a part, by name: the words in the box, and the number they were typed over. */
export type Typed = Readonly<Record<string, { words: string; over: number | null }>>;

/**
 * What was typed and still counts: only while the part has the number that it was typed over. Where the part has
 * another one since, nobody typed over that, and the old number would come back over it.
 */
export const stillTyped = (sizes: readonly DesignSize[], typed: Typed): Typed =>
  Object.fromEntries(
    Object.entries(typed).filter(([name, { over }]) =>
      sizes.some((s) => s.name === name && s.value === over),
    ),
  );

/**
 * The sizes of a part with what a person typed over them; none while one of those is no number, and
 * `noNumbers` names it. `isChanged`: the part is not what its boxes say, until it is made anew.
 */
export function withTyped(
  sizes: readonly DesignSize[],
  typed: Typed,
): { isChanged: boolean; sizes: DesignSize[] | null; noNumbers: string[] } {
  const counts = stillTyped(sizes, typed);
  const all = sizes.map((s) => {
    const words = counts[s.name]?.words;
    if (words === undefined || (s.value === null && !words.trim())) return s;
    const value = asNumber(words);
    return value === s.value ? s : { ...s, value };
  });
  const noNumbers = all.filter((s) => s.value !== null && !Number.isFinite(s.value));
  return {
    isChanged: all.some((s, i) => s !== sizes[i]),
    sizes: noNumbers.length > 0 ? null : all,
    noNumbers: noNumbers.map((s) => s.name),
  };
}

/**
 * Why a proposal can't go into SolidWorks now, or null when it can. SolidWorks does one thing at a time
 * (`busy`). A whole part has to be the one that was asked for: COAL is still `making` that, or a size was
 * `typed` and is not in it yet.
 */
export function buildWaits(
  kind: 'part' | 'change',
  { isBusy, isMaking, isTyped }: { isBusy: boolean; isMaking: boolean; isTyped: boolean },
): 'busy' | 'making' | 'typed' | null {
  if (isBusy) return 'busy';
  if (kind === 'change') return null;
  return isMaking ? 'making' : isTyped ? 'typed' : null;
}

/** A part, and what COAL's own build of it says; nothing of one that is only added to. */
type ToldPart = DesignToBuild & {
  facts: Pick<DesignFacts, 'volumes' | 'centres' | 'threads'> | null;
};

/** All of a part: what the COAL in this SolidWorks builds, and holds to COAL's own build. */
export function partToBuild(part: ToldPart, bridge: number): PartToBuild {
  const { sizes, facts } = part;
  // A part from before COAL cut threads tells of none: then they are marked there too. So are those of one that goes to
  // a COAL from before it cut any, which reads past them: to work them out takes the page up to a second.
  const hasThreads = !!facts?.threads && bridge >= CUTS_FROM;
  return {
    steps: stepsForSolidWorks(part.solid, facts, bridge),
    volumes: facts?.volumes ?? [],
    centres: facts?.centres ?? [],
    sizes: sizesToBuild(sizes),
    ...(hasThreads && { threads: threadsForSolidWorks(part, facts) }),
  };
}

const MINUTE = 60_000;
/**
 * What takes long on a part with real threads, also on one that is open: SolidWorks makes all of them anew after a
 * change, and writes every turn of them into the files of a version.
 */
const LONG_WITH_THREADS: readonly BridgeAction[] = ['build', 'change', 'undo', 'collect'];
/**
 * How long the panel waits for SolidWorks to answer, or to say how far it is, in milliseconds. One way of
 * cutting a thread can take minutes in which it says nothing. A COAL there from before it cut any needs no such
 * time for a part; but of its test it says nothing until all of that is done.
 */
export function waitFor(action: BridgeAction, bridge: number): number {
  if (action === 'hello') return 3_000;
  if (action === 'openPart') return 10_000;
  const hasThreads = LONG_WITH_THREADS.includes(action) && bridge >= CUTS_FROM;
  return (action === 'selfTest' || hasThreads ? 10 : 3) * MINUTE;
}

/** What COAL in SolidWorks says when it doesn't know itself what broke: the one word in it says what kind of thing. */
const UNEXPECTED = /^something unexpected went wrong \((.+?)\)/i;

/**
 * Why SolidWorks did not do what it was asked, by its answer. Only `failed` is about the part: that is kept as a
 * refusal of it, and the assistant can make the part in another way. `stopped`: nothing went wrong. The designer
 * stopped it, or SolidWorks is still at what it was asked before. `unexpected`: something broke that nobody foresaw.
 * That is ours, and to change the part for it would spoil a right one.
 */
export function notDone({ error, reason }: { error?: unknown; reason?: unknown }): {
  why: 'failed' | 'stopped' | 'unexpected';
  what: string;
} {
  const words = typeof error === 'string' ? error : '';
  if (reason === 'stopped') return { why: 'stopped', what: words };
  // A COAL there from before 0.5.0 gives no reason for it, but says it in the same words.
  const broke = UNEXPECTED.exec(words)?.[1];
  if (broke || reason === 'unexpected') return { why: 'unexpected', what: broke ?? words };
  return { why: 'failed', what: words };
}

/** The whole part of a design that SolidWorks made last. `isWrong`: it is another part than COAL's. */
export interface LastPart {
  number: number;
  isWrong: boolean;
}

/** Why a part in SolidWorks is not to be used as it is: it is from before the part that is shown, or it came out wrong. */
export type Unfit = 'older' | 'olderWrong' | 'wrong';
function unfitOf({ number, isWrong }: LastPart, shown: number): Unfit | null {
  if (number < shown) return isWrong ? 'olderWrong' : 'older';
  return isWrong ? 'wrong' : null;
}

/**
 * What is said of the part in SolidWorks: how the one that is shown came out (`built`), or why the one that is
 * open there is not to be used (`unfit`). How it came out is told only of the last try. When that came to nothing,
 * the part from before it is still what is open: that one goes on being told of. While SolidWorks is at a part,
 * how far it is, is all there is to say.
 */
export function partInSolidWorks<B>(
  {
    kind,
    number,
    built,
    refused,
  }: { kind: 'part' | 'change'; number: number; built: B | null; refused: object | null },
  { isBusy, hasFailed, last }: { isBusy: boolean; hasFailed: boolean; last?: LastPart | undefined },
): { built: B | null; unfit: Unfit | null } {
  if (isBusy) return { built: null, unfit: null };
  const isTold = !hasFailed && !refused && (!last || last.number === number);
  if (isTold) return { built, unfit: null };
  // A change goes onto the part that is there.
  return { built: null, unfit: last && kind === 'part' ? unfitOf(last, number) : null };
}

/** The part of a design that the panel shows, as far as that says which one is in front. */
interface PartShown {
  number: number;
  built: { differences: readonly string[] } | null;
}
/**
 * Why the part in front may not be the one they mean: it is not to be used as it is, COAL built it for an `other`
 * design, or it is the designer's `own`, which COAL didn't make.
 */
export type FrontDoubt = Unfit | 'other' | 'own';

/**
 * Which part is in front in SolidWorks (`from`: what COAL built it from). That is the one that is drawn or saved,
 * whatever the panel shows. `number`: which part of this design it is, or null where it is none; only this may go to
 * COAL with it. `doubt`: what they are told of it first, for it may not be the one they mean. A design that has no part
 * of COAL's yet begins with whatever is in front: a variant that was saved under another name still says which design it
 * came from. `last`: what the panel knows of the one it built itself.
 */
export function partInFront(
  { id, part }: { id: string; part: PartShown | null },
  from: OpenPart['builtFrom'],
  last?: LastPart,
): { number: number | null; doubt: FrontDoubt | null } {
  if (from?.designId !== id) return { number: null, doubt: part && (from ? 'other' : 'own') };
  const { proposal: number } = from;
  const isShownWrong = number === part?.number && !!part.built && builtLine(part.built) === 'wrong';
  const isWrong = last?.number === number ? last.isWrong : isShownWrong;
  return { number, doubt: unfitOf({ number, isWrong }, part?.number ?? number) };
}

/**
 * Whether the designer can put away the marks that no size of a drawing has any more, which forgets them. Only on the
 * drawing of the part they are for: that is the one in front (`isInFront`), as it is now. On an older one, or another
 * design's, they are only missing there; and so are those of what they added themselves on COAL's own part, which is
 * the one that is drawn outside SolidWorks.
 */
export const canForgetMarks = (isInFront: boolean, doubt: FrontDoubt | null): boolean =>
  isInFront && (doubt === null || doubt === 'own');

/** How SolidWorks' part came out beside COAL's. That it is another part goes before what its threads are. */
export function builtLine({
  differences,
  onlyMarked = [],
}: {
  differences: readonly string[];
  onlyMarked?: readonly string[];
}): 'right' | 'butThreads' | 'wrong' {
  if (differences.length > 0) return 'wrong';
  return onlyMarked.length > 0 ? 'butThreads' : 'right';
}

/**
 * The sizes a person asked for in a part that COAL could not make, for the assistant: those they sent that the
 * part didn't have. What was typed since is not among them, and nothing of what COAL said: this goes out as the
 * person's own words, and each number in those counts as given by them.
 */
export const whatToFix = (had: readonly DesignSize[], sent: readonly DesignSize[]): string =>
  sent
    .filter((s) => s.value !== had.find((h) => h.name === s.name)?.value)
    .map((s) => `${s.name} ${s.value}`)
    .join(', ');

/**
 * Whether the assistant can put right what COAL found wrong with a part that a person asked for. Where a newer part
 * stands by now, or the page is one from before COAL was updated, nothing is wrong with theirs.
 */
export const isToFix = (problems: readonly { code: string }[]): boolean =>
  !problems.some(({ code }) => code === 'overtaken' || code === 'old_page');

/**
 * The company's sheet that a drawing goes on (`name`), one that was chosen and that this computer doesn't have
 * (`missing`), and what stays with the design (`kept`). `chosen`: for this design, or else the last time on
 * this computer; null for a plain one, and undefined while nobody has chosen any, which gives a plain one that
 * is no choice. `there`: the sheets on this computer; null while SolidWorks hasn't said which. Only a person
 * changes what was chosen: a sheet that isn't found, or isn't known yet, is no choice of a plain one.
 */
export function sheetOf(
  chosen: string | null | undefined,
  there: readonly string[] | null,
): { name: string | null; missing: string | null; kept: string | null | undefined } {
  const own = chosen ?? null;
  const isThere = own !== null && !!there?.includes(own);
  return {
    name: isThere ? own : null,
    missing: there && !isThere ? own : null,
    kept: chosen,
  };
}
