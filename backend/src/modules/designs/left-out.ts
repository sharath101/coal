/**
 * Lines of what a part leaves out that are about a thread. COAL really cuts one (docs/threads.md),
 * so a line that says no more than that is asked for once more (`ai/tools.ts`), and one about its spiral is
 * gone once it is cut (`service.ts`).
 *
 * A line is about what it names first, so that has to be the thread itself: a spiral groove at the end of a
 * thread is a flute, and the screw in a threaded hole is another piece. Beside it only the words below may
 * stand. Any other makes it something else, which the designer has to read: a thread on a cone, a knurl next
 * to it. Told the other way round, by the words that make it something else, each list missed some, and a
 * knurl or a locking thread was lost.
 */

/** Which thread it is, before it and after it. */
const WHICH = 'the|an?|its|this|true|real|modell?ed|metric|inch|unc|unf|x|×|[mø#]?\\d[\\d.,/x×-]*';
/** Where it is, and that a mark stands there: only after it. */
const WHERE =
  'of|on|in|at|is|are|it|as|only|just|marks?|marked|shown|drawings?|shafts?|holes?|bores?|ends?|walls?|stands?|there|instead|place|that|which|(?:not|isn’t|aren’t) (?:cut|made|real|there|modell?ed)';
/** One of several, how long it is, or nothing at all in its place: still a thread, and maybe one that isn't there yet. */
const OR_ANOTHER =
  'full|whole|mm|bone|cortical|cancellous|h[a-d][\\d.]*|screws?|bolts?|studs?|rods?|pins?|shanks?|first|second|third|both|double|two|three|starts?|leads?|left|right|hand(?:ed)?|coarse|fine|pitch|core|outer|outside|inner|inside|deep|long|threads?|threaded|tapped|plain|smooth';

const SPIRAL =
  '(?:spirals?|helix|helices|(?:spiral|helical) (?:grooves?|ridges?|windings?|turns?))';
/** Any number of the words of these lists. */
const some = (...lists: string[]) => `(?:(?:${lists.join('|')}) )*`;

/** Such as “the second start of the bone thread on the shaft: a plain shaft stands there”. */
const ONLY_A_THREAD = new RegExp(
  `^${some(WHICH, OR_ANOTHER)}(?:(?:${SPIRAL}|starts?|leads?) of ${some(WHICH, OR_ANOTHER)})?` +
    `(?:(?:spiral|helical) )?thread(?:s|ed|ing)? (?:${SPIRAL} )?${some(WHICH, WHERE, OR_ANOTHER)}$`,
);
/** Such as “the spiral of the M6 thread” or “the thread’s spiral, only marked”: a helical thread can be another one. */
const ITS_SPIRAL = new RegExp(
  `^${some(WHICH)}(?:${SPIRAL} of ${some(WHICH)}threads?|threads? ${SPIRAL}) ${some(WHICH, WHERE)}$`,
);

/** Its own angle is no direction it goes in. */
const ITS_ANGLE = /\b\d+(\.\d+)? ?(°|degrees?)(?= (metric |inch |bone )?threads?\b)/g;

/** A line as its words, each with one space behind it. */
const wordsOf = (line: string) =>
  `${line.toLowerCase().replace(/'/g, '’')} `
    .replace(ITS_ANGLE, '')
    .replace(/’(s\b|(?!\w))/g, '')
    .replace(/(?<=[a-z])-(?=[a-z])|[:;,()“”"–—]|\.(?=\s)/g, ' ')
    .replace(/\s+/g, ' ')
    .trimStart();

/** Whether it is a thread and nothing else: one that these steps can cut. */
export const isOnlyAThread = (line: string): boolean => ONLY_A_THREAD.test(wordsOf(line));

/** Whether it is the spiral of a thread and nothing else: it is there once every thread is cut. */
export const isSpiralOfAThread = (line: string): boolean => ITS_SPIRAL.test(wordsOf(line));
