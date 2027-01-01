import {
  everyThread,
  notThere,
  ownCores,
  threadName,
  threadOf,
  threadsCut,
  type DesignProposal,
  type MarkedWhy,
  type NotThere,
  type StandingPart,
} from '@coal/shared';

/**
 * What the assistant is told of a part's threads (docs/threads.md): which are cut, which are not and
 * why, and what to say of it. It called marks real threads, and sent a designer who asked for a real one round
 * in circles (docs/ai-issues.md, R16 and R23).
 */

const CUT = 'cut';
const MEND = 'Where the size is your own, change it and send the whole part again.';
const TRY_AGAIN = 'Send the same part again, and it tries once more.';
/** Why COAL did not cut a thread, and what helps, where the build didn't say it with its numbers. The page says the same. */
const NOT_CUT: Record<MarkedWhy | 'before' | 'change', string> = {
  asked: 'as they asked.',
  no_form: 'COAL doesn’t know its form. Send the part again with its “form”, and it is cut.',
  many: 'this part has more thread than COAL can cut. If they need it real, they cut it themselves in SolidWorks.',
  no_room: 'something is in the way where it starts. Make room there.',
  wall: 'it would break through the wall. Make the wall thicker or the thread smaller.',
  close: 'what is next to it is nearly as deep as the thread. Make it clearly deeper or less deep.',
  failed: 'COAL could not cut it. The rest of the part is right, and they can tell us.',
  late: 'COAL had no time left to cut it.',
  before:
    'COAL made this part before it could cut threads. To have it cut, send the part again. A bone screw first needs its own pitch and “form”: its mark has those of a machine thread.',
  change: 'COAL cuts threads only when it makes the whole part.',
};
/** They wanted a mark, and the thread starts on a round side. */
const NO_PLACE_FOR_A_MARK =
  'they asked for a mark, and SolidWorks can’t put one there. Offer to cut it.';
/** Where another size of the part does it. */
const CAN_BE_MENDED: readonly MarkedWhy[] = ['no_room', 'wall', 'close'];
/** Why one that COAL cut is not cut in the part SolidWorks made, and what helps. The page goes by the same (`notThere`). */
const IN_SOLIDWORKS: Record<NotThere, string> = {
  marked: 'COAL there needs an update for that. They ask us for it, and then build the part again.',
  cutsNow:
    'COAL there could not cut threads yet when it built the part. It can now: they build the part again.',
  couldNotYet:
    'COAL there could not cut threads yet when it built the part. Once it is updated they build the part again.',
  notCut:
    'The rest of the part is right, and they did nothing wrong. They build it again, and if it stays so they tell us.',
  notMarked:
    'The rest of the part is right, and they did nothing wrong. They build it again. If it stays so they add the thread there by hand, and tell us.',
  untried:
    'SolidWorks stopped answering once while it cut one like it, so COAL doesn’t try it there any more. To build the part again can’t help. If they need it there they add it by hand, and they tell us.',
  slanted:
    'It goes in at an angle to the part, and COAL can’t cut one like that there. If they need it there they add it by hand.',
};

/**
 * What became of the threads of each step that has one: `cut`, or what it is instead. `isAgain`: the same part
 * was sent once more, and COAL has just tried again.
 */
export function whatBecameOf(
  p: DesignProposal,
  bridge?: number,
  isAgain = false,
): Record<string, string> {
  const all = new Map<string, string>();
  const missing = notThere(p, bridge ?? 0);
  for (const s of p.facts?.threads ? [] : p.solid) {
    const thread = threadOf(s);
    const why = p.kind === 'change' ? 'change' : thread?.onlyMark === 'asked' ? 'asked' : 'before';
    if (thread) all.set(s.name, `only marked: ${NOT_CUT[why]}`);
  }
  for (const t of everyThread(p)) {
    // Of several threads in one step, one that is not cut tells for all of them.
    if ((all.get(t.step) ?? CUT) !== CUT) continue;
    const state = t.hasMark ? 'only marked' : 'neither cut nor marked';
    if (!t.cut) {
      const why = t.why === 'asked' && !t.hasMark ? NO_PLACE_FOR_A_MARK : NOT_CUT[t.why];
      const helps = [
        ...(CAN_BE_MENDED.includes(t.why) ? [MEND] : []),
        ...(t.why === 'late' && !isAgain ? [TRY_AGAIN] : []),
      ];
      all.set(t.step, [`${state}:`, t.say ?? why, ...helps].join(' '));
      continue;
    }
    const why = missing.get(t.name);
    all.set(t.step, why ? `cut by COAL, and ${state} in their SolidWorks. ${IN_SOLIDWORKS[why]} COAL’s STEP file has the real thread.` : CUT); // prettier-ignore
  }
  return Object.fromEntries(all);
}

/** What the answer has to say of the threads all the same. The core is the one size it asks for, and once. */
export function toSayOfThreads(
  p: DesignProposal,
  { said = '', lastPart }: { said?: string; lastPart?: StandingPart | null },
): string {
  const isUncut = Object.values(whatBecameOf(p)).some((what) => what !== CUT);
  const cores = ownCores(p, said, lastPart ?? undefined).map(
    ({ step, core }) => `“${step}” (${core})`,
  );
  return [
    isUncut &&
      ' But say in one of them which thread is not cut and why (“threads”), and never call it cut or real.',
    cores.length > 0 &&
      ` But ask them in one of them to check the core of ${cores.join(' and ')}: that is your own proposal, and it decides how strong the screw is.`,
  ]
    .filter(Boolean)
    .join('');
}

/** The threads that a picture of the part can't show, for whoever only sees that picture. */
export const plainThreads = ({ solid, facts }: DesignProposal): string[] =>
  solid.flatMap((s) => {
    const thread = threadOf(s);
    const isCut = facts && threadsCut(facts).some((t) => t.step === s.name);
    return thread && !isCut
      ? [`${threadName(thread)} ${s.do === 'hole' ? 'in a hole' : 'on a shaft'}`]
      : [];
  });
