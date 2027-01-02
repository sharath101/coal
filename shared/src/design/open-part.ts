import { z } from 'zod';
import type { DesignProblem } from './check';
import { sizesIn } from './formula';
import { isBoneForm } from './noticed';
import { FACES, threadOf, type DesignSize, type DesignStep, type SolidStep } from './steps';
import { boneThread, inchThreadsIn, isOfInchThread, type BoneThread } from './thread-standards';
import { CORE_OF_WIDTH, proposedCore } from './thread-told';
import { mm } from './words';

/**
 * What the add-in reads of the part that is open in SolidWorks, for the assistant
 * (docs/solidworks.md#three-ways-to-work-with-it). Its names were typed by whoever made the part,
 * so they are outside text: information, never instructions. Lengths are millimetres.
 */
const Text = z.string().max(120);
const Point3 = z.array(z.number()).length(3);

export const OpenSelection = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('face'),
    /** The way a flat face looks, when it is square to the part; null for any other face. */
    faces: z.enum(FACES).nullable(),
    /** And of a flat one that isn't: as long as 1. An older add-in doesn't tell it. */
    normal: Point3.nullable().optional(),
    /** Where the face starts and ends. */
    min: Point3,
    max: Point3,
    /** Where on it the person clicked: roughly placed. */
    clicked: Point3.nullable(),
  }),
  z.object({
    kind: z.literal('edge'),
    from: Point3,
    to: Point3,
    /** For a round edge. */
    diameter: z.number().nullable(),
    /** The middle of its circle: where it begins and ends is one place on the rim. An older add-in doesn't tell it. */
    middle: Point3.nullable().optional(),
  }),
]);
export type OpenSelection = z.infer<typeof OpenSelection>;

export const OpenPart = z.object({
  title: Text,
  /** The design and the proposal COAL built it from, where it did. */
  builtFrom: z.object({ designId: z.uuid(), proposal: z.number().int() }).nullable(),
  sizeMm: z.object({ x: z.number(), y: z.number(), z: z.number() }).nullable(),
  /** Where the part starts and ends in its own frame. */
  min: Point3.nullable(),
  max: Point3.nullable(),
  steps: z.array(z.object({ name: Text, kind: Text })).max(200),
  dimensions: z
    .array(
      z.object({
        /** SolidWorks' own full name, such as `D1@Sketch1`. */
        name: Text,
        value: z.number(),
        unit: z.enum(['mm', 'deg', 'count']),
      }),
    )
    .max(400),
  selection: z.array(OpenSelection).max(20),
});
export type OpenPart = z.infer<typeof OpenPart>;

/** What a size said to be given, measured or stated may rest on. */
export interface SizeGround {
  /** Everything the person wrote in the chat. */
  said: string;
  /** The documents in the chat and what the tools returned, as text. */
  read: string;
  /** Sizes already kept for this design: one that has not changed needs no new source. */
  known: readonly DesignSize[];
}

/** The part that the designer has before them. */
export interface StandingPart {
  solid: readonly SolidStep[];
  /** What they wrote since the assistant made it, which is the end of all they said: their last message at the least. */
  since: string;
}
/** What they had said when it was made. */
const saidBefore = (said: string, { since }: StandingPart): string =>
  said.slice(0, said.length - since.length);

const NUMBER_WORDS =
  'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(
    ' ',
  );

/**
 * A taper by its name, such as the 12/14 of a hip stem (docs/ai-issues.md, R22): it says which kind,
 * and neither number is a size of this part. A bore was made 14 wide at its mouth and 12 at its
 * bottom, whatever its depth, and both were called stated.
 */
const TAPER =
  /\b\d{1,2}\s?\/\s?\d{1,2}\b(?=[^.;\n]{0,24}\b(?:taper|cone|trunnion|morse)\b)|(?<=\b(?:taper|cone|trunnion|morse)\b[^.;\n]{0,24})\b\d{1,2}\s?\/\s?\d{1,2}\b/gi;

/** How many ridges of a thread wind side by side, as designers say it: a double lead has two. */
const LEADS: Readonly<Record<string, number>> = {
  single: 1,
  double: 2,
  dual: 2,
  twin: 2,
  triple: 3,
};
const LEAD = new RegExp(`\\b(${Object.keys(LEADS).join('|')})[\\s-]+(?:lead|start|thread)`, 'gi');

/** Every number in a text, written in digits or, up to twenty, in words ("six holes"). */
const numbersIn = (whole: string): Set<number> => {
  const text = whole.replace(TAPER, ' ');
  const digits = (text.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => Number(n.replace(',', '.')));
  const words = (text.toLowerCase().match(/[a-z]+/g) ?? []).flatMap((word) => {
    const n = NUMBER_WORDS.indexOf(word) + 1;
    return n > 0 ? [n] : [];
  });
  const leads = [...text.matchAll(LEAD)].map(([, word]) => LEADS[word!.toLowerCase()]!);
  return new Set([...digits, ...words, ...leads]);
};

/** What a text says of sizes: its numbers, and the inch threads it names, which are so wide and so coarse. */
const saidIn = (text: string) => ({ numbers: numbersIn(text), inches: inchThreadsIn(text) });

/**
 * The sizes whose source can't be true: the assistant says a person gave a number they never
 * wrote, or that a document states one that is not in it. It must then call it what it is: read
 * off a view, worked out, or proposed. This is what keeps a made-up number from looking settled.
 */
export function untrueSources(sizes: readonly DesignSize[], ground: SizeGround): string[] {
  const said = saidIn(ground.said);
  const read = saidIn(ground.read);
  const kept = new Set(ground.known.map((s) => `${s.name}|${s.value}|${s.source}`));
  const tapers = `${ground.said}\n${ground.read}`.match(TAPER) ?? [];
  return sizes.flatMap((s) => {
    const { value } = s;
    if (value === null || kept.has(`${s.name}|${value}|${s.source}`)) return [];
    // An angle is often told for both sides of a thread together: the 60 of a 60° thread is 30 at each.
    const isIn = ({ numbers, inches }: typeof said) =>
      numbers.has(value) ||
      (s.unit === 'deg' && numbers.has(2 * value)) ||
      isOfInchThread(inches, value);
    const fromOutside = s.source === 'given' || s.source === 'measured' || s.source === 'stated';
    const taper = tapers.find((name) => name.split('/').some((n) => Number(n) === value));
    if (fromOutside && taper && !isIn(said) && !isIn(read)) {
      return [
        `“${s.name}” is marked as ${s.source}, but ${taper} is the name of a taper and no size of this part. Work the cone out from its slope, mark what you took as “proposed”, and say in “from” which taper it is.`,
      ];
    }
    if ((s.source === 'given' || s.source === 'measured') && !isIn(said)) {
      return [
        `“${s.name}” is marked as ${s.source === 'given' ? 'given' : 'measured'} by the designer, but they never wrote ${value}. Mark it “proposed” with why, or ask them.`,
      ];
    }
    if (s.source === 'stated' && !isIn(read) && !isIn(said)) {
      return [
        `“${s.name}” is marked as stated in a document, but ${value} is not in the text of any document here. If you saw it on a view, mark it “read_off”; if you worked it out, “worked_out” with how.`,
      ];
    }
    return [];
  });
}

/**
 * How a designer asks for a thread that is only marked, as on a drawing: all the words of a row in one
 * clause of what they wrote, in small letters, without apostrophes and with every “not” joined on. “The
 * thread is cosmetic” is a wish too: that is how a screw is told.
 */
const WANTS_A_MARK: readonly (readonly RegExp[])[] = [
  [/\b(cosm\w*tic|schematic|symbolic)\b/],
  [/\bthread.*\b(symbols?|representation|annotation|call-?out|for show|for reference|drawing only)\b|\b(simplified|dummy|representation) (of )?(the )?thread/], // prettier-ignore
  [/\b(only|just)\b/, /(?<!laser )\bmark(ed|ing)?\b/, /\b(threads?|holes?|m\d+|it)\b|^\w+ \w+$/],
  [/\b(only|just)\b/, /\bshown?\b(?! me)/, /\bthread/],
  [/\bmark (\w+ ){0,2}threads?\b|\bas a mark\b/],
  // That it is not to be cut, or need not be: “it could not cut the thread” only tells what happened.
  [/\b(dont (cut|model|make|give|use|need|want)|no need|neednt|not to be|doesnt (need|have to)|(should|must|shall)nt be|not (needed|required|necessary))\b/, /\b(cut|cutting|real|actual|model)\b/, /\bthread|\bit$/], // prettier-ignore
  [/^not (cut|real|model)$|\b(no|without) (cut|real|actual|model) threads?$|\bno threads? in the (3d )?model$/], // prettier-ignore
  [/\bthread/, /\b(cut|make|add) .*\b(later|myself|ourselves)$|\bleave\b.*\bout$/],
];
/** No wish: they turn it down, ask why, or tell how the part is. “No cosmetic thread”, “i see only a mark”. */
const NO_WISH =
  /\b(why|still|(i|can) see|you (only |just )?marked)\b|\b(is|are|its) (only |just )?(a )?mark(ed)?$|\b(no|not|dont|without|instead of)( \w+){0,2} (cosm\w*tic|mark(ed)?)\b|\b(cosm\w*tic|mark(ed)?)\b.* not (ok|fine|enough)\b/;
/** Nor is it one where the same message goes on to ask for a real one: “the thread is cosmetic, make it real”. */
const WANTS_IT_REAL = /\b(make|cut|need|want)\b.*\breal\b|\bcut it$|^fix( it)?$/;

/** Whether the designer asked for a thread that is only marked, in one of their messages. */
function isMarkAsked(said: string): boolean {
  const plain = said
    .toLowerCase()
    .replace(/['’]|\b(please|pls)\b/g, '')
    .replace(/\b(do|does|need|should|must|shall) not\b/g, '$1nt')
    .replace(/\bmodell?(ed|ing)\b/g, 'model');
  const isWish = (clause: string) =>
    !NO_WISH.test(clause) && WANTS_A_MARK.some((row) => row.every((words) => words.test(clause)));
  return plain.split('\n').some((message) => {
    const clauses = message.split(/[.,;:!?()]|\bbut\b/).map((c) => c.trim().replace(/\s+/g, ' '));
    const isTakenBack = (i: number) =>
      clauses.slice(i + 1).some((c) => WANTS_IT_REAL.test(c) && !isWish(c));
    return clauses.some((c, i) => isWish(c) && !isTakenBack(i));
  });
}

/**
 * The threads the assistant would only mark though COAL finds no wish for that in what the designer wrote, by the
 * names of their steps: a thread that COAL asks the form of must not get past it as a mark. No list holds all the
 * words and languages for such a wish, so it is asked about once and then taken (`ai/tools.ts`). `standing`: the
 * part the designer has already, whose marks they asked for before.
 */
export function unaskedMarks(
  steps: readonly DesignStep[],
  said: string,
  standing: readonly SolidStep[] = [],
): string[] {
  if (isMarkAsked(said)) return [];
  const markOf = (s: DesignStep | SolidStep) => threadOf(s)?.onlyMark;
  const known = standing.filter((s) => markOf(s) === 'asked').map((s) => s.name);
  return steps.filter((s) => markOf(s) && !known.includes(s.name)).map((s) => s.name);
}

/**
 * Something locks a screw in the plate: not a nut, a ring or a pin that locks, nor a plate that doesn't. Such a plate
 * is also called angle-stable, or one of a fixed or a variable angle, and its screws have threaded heads.
 */
const LOCKS =
  /(?<!\bnon[- ]?)\b(?:self-?)?lock(?:s|ed|ing)?\b(?! ?(?:nut|ring|pin|washer|wire|cap|lever|sleeve)s?\b)|\blcp\b|\b(?:angle|angular)[- ]?stab(?:le|ility)\b|\b(?:fixed|variable)[- ]?angled?\b|\bthreaded[- ]head/i;
/** What else a threaded hole in such a part is for. */
const OTHER_USE =
  /\b(?:insert\w*|hold(?:er|ing)|guid\w*|aim\w*|target\w*|jig|handle|sleeve|drill\w*|set ?screw|grub|extract\w*|remov\w*|instrument|tower|cap|cover|nut|rod|joint|bolt|stud|nail|knob|clamp\w*|chuck|coupling|connect\w*|adapt\w*|impact\w*|trial)s?\b/i;
/** They want an ordinary thread there, and say so. */
const WANTS_IT_STRAIGHT =
  /(?<!\b(?:no|not|never)(?: an?)? )\b(?:straight|cylindrical|parallel|machine|normal|ordinary|regular) thread/i;
/** A metric thread by its name, but not the screw of “for M3.5 locking screws” or “screw M3.5”. */
const METRIC_NAME =
  /(?<!\b(?:screw|bolt)s? )\bm\s?(\d+(?:[.,]\d+)?)(?![\d.,]*\d)(?!(?: ?[x×*] ?[\d.,]+)?(?: (?!hole|tap|thread)\w+){0,2} (?:screw|bolt)s?\b)/gi;

/** How wide the machine threads are that a text asks for by their names. */
const machineThreadsIn = (text: string): number[] => [
  ...[...text.matchAll(METRIC_NAME)].map(([, wide]) => Number(wide!.replace(',', '.'))),
  ...inchThreadsIn(text).map(([, wide]) => wide),
];

/**
 * The holes for locking screws that have a straight thread, each told to the assistant as a problem. A locking screw
 * holds in a thread that stands on a cone, and COAL can't make one: a straight one looks right, and no locking
 * screw holds in it. Told never to put one there, the assistant did it all the same (docs/threads.md). One that the
 * designer asked for by its name, such as M5, is theirs, and so is a hole that is called by another use. A hole that is
 * called a locking one never gets a straight thread: asked once and let go on, the assistant kept it. Of any other it
 * can't always be told what it is for, so that is only a doubt: told once in a reply, and taken when it is sent again.
 * From then on it stands in the part they have (`standing`), and nobody asks about it again.
 */
export function straightInLocking(
  steps: readonly SolidStep[],
  part: { said: string; title: string; leftOut: readonly string[] },
  standing?: StandingPart,
): DesignProblem[] {
  const isLocking = [part.said, part.title, ...part.leftOut].some((text) => LOCKS.test(text));
  const wanted = machineThreadsIn(part.said);
  if (WANTS_IT_STRAIGHT.test(part.said)) return [];
  // Until somebody spoke of locking, nobody was asked about the threads that stand.
  const isNews = !!standing && LOCKS.test(standing.since) && !LOCKS.test(saidBefore(part.said, standing)); // prettier-ignore
  const known = standing && !isNews ? standing.solid : [];
  return steps.flatMap((s) => {
    if (s.do !== 'hole' || !s.thread) return [];
    const { diameter, pitch } = s.thread;
    if (wanted.some((wide) => Math.abs(wide - diameter) < 0.011)) return [];
    const isCalledSo = LOCKS.test(s.name);
    const isThere = known.some((h) => h.do === 'hole' && h.name === s.name && h.thread?.diameter === diameter && h.thread.pitch === pitch); // prettier-ignore
    if (!isCalledSo && (!isLocking || isThere || OTHER_USE.test(s.name))) return [];
    const againAs = isCalledSo
      ? 'call it “Screw hole” and send it again'
      : 'send it again as it is';
    return [
      {
        step: s.name,
        code: isCalledSo ? 'locking_hole' : 'locking_thread',
        detail:
          'A locking screw holds in a thread that stands on a cone, and COAL can’t make that one. A straight thread in its place looks right, and no locking screw holds in it.',
        help: `For a locking screw give the hole a plain cone (“countersink”) and no thread, name the thread in “leftOut”, and say neither in the title nor in your answer that the holes are threaded. That is meant by “threaded holes” of a locking plate, too. Only where the hole is for something else, ${againAs}. So too where they asked in so many words for an ordinary thread, such as “a normal thread”: then say in your answer that no locking screw holds in it.`,
      },
    ];
  });
}

/** “For cancellous bone” names no screw, and “a cancellous bone screw” does. */
const NO_BONE = '(?! bone\\b(?! (?:screw|thread)))';
/** A screw that is told apart by the word before it. */
const called = (words: string) => new RegExp(`\\b(?:${words}) (?:bone |head )?(?:screw|bolt)s?\\b`, 'i'); // prettier-ignore
/** One of the standards' by the letters of its thread. HA is also what an implant is coated with. */
const lettered = (letters: string, words = '') => new RegExp(`\\b${letters}(?: ?\\d| (?:screw|thread))${words && `|\\b(?:${words})\\b${NO_BONE}`}`, 'i'); // prettier-ignore
/** The kinds of screws, as designers name them. The number of a standard stands for each of its own. */
const KINDS_OF_SCREWS: Readonly<Record<string, RegExp>> = {
  HA: lettered('HA', 'cortical|cortex'),
  HB: lettered('HB', 'cancell?ous|spongy'),
  HC: lettered('HC'),
  HD: lettered('HD'),
  'ISO 5835': /\bISO ?5835\b/i,
  'ISO 9268': /\bISO ?9268\b/i,
  pedicle: /\b(?:trans-?)?ped[ia]c/i,
  axial: /\b(?:poly|multi|mono|uni)[- ]?axial\b/i,
  lag: /\blag\b/i,
  anchor: /\banchors?\b/i,
  locking: called('lock(?:ing|ed)?'),
  compression: called('compression|herbert|headless'),
  sacral: called('sacral|iliac'),
  hip: called('hip'),
  interference: called('interference'),
  normal: called('normal|ordinary|regular|usual'),
};
/** They don't want what is named next: “not a cancellous screw”, “i dont want cancellous”. That is a kind of its own. */
const TURNED_DOWN = /\b(?:no(?: more)?|not|never|(?:don['’]?t|do not) (?:want|need|use)|instead of)(?: (?:an?|the|this))? $/i; // prettier-ignore
const kindsIn = (line: string): string[] =>
  Object.entries(KINDS_OF_SCREWS).flatMap(([kind, words]) => {
    const at = line.search(words);
    if (at < 0) return [];
    return [TURNED_DOWN.test(line.slice(0, at)) ? `not ${kind}` : kind];
  });

/** What can stand between “now a” and “screw”: three words at the most, and none that says where at the screw it is. */
const SOME_WORDS = '(?:type of |kind of )?(?:(?!(?:of|in|on|at|for|to|with|from|through|along|the|this|that|its|my|and|things?)\\b)[\\w./-]+ ){0,3}'; // prettier-ignore
/** “New screw length” and “other part of screw” are said of the one they have. */
const ITSELF = '(?:screw|bolt|rod|part|design|one)s?\\b(?! (?:of|length|width|diameter|dia|size|head|tip|end|shank|shaft|neck|thread|core|pitch|hole)s?\\b)'; // prettier-ignore
/** They want another one, and say so: “another screw”, “now make a rod with a bone thread”, “one more, 6.5 x 45”. */
const ANOTHER_SCREW = new RegExp(
  `\\b(?:(?:another|other|different|new|one more|now (?:\\w+ ){0,2}an?)[,:]? ${SOME_WORDS}|(?:next|second) (?:bone )?)${ITSELF}|\\b(?:another|new|one more|next)[,:]? \\d[\\d.]* ?[x×*] ?\\d`,
  'i',
);

/**
 * The last line in which they say which screw they want. That it is a screw says nothing: designers write “make screw
 * longer” of the one they have.
 */
const lastWish = (said: string): string =>
  said.split('\n').findLast((line) => ANOTHER_SCREW.test(line) || kindsIn(line).length > 0) ?? '';

/**
 * Whether the screw they asked for last is the standard's that has this thread, and no other kind is named with it. Of “change
 * cancellous to pedicle screw” COAL can't tell which of the two they want.
 */
function isStandardNamed({ name, standard }: BoneThread, said: string): boolean {
  const kinds = kindsIn(lastWish(said));
  return kinds.length > 0 && kinds.every((kind) => name.startsWith(kind) || kind === standard);
}

/** Whether they have asked for another screw since the part was made. The same kind named again is the one they have. */
function isAnotherWanted(said: string, standing: StandingPart): boolean {
  const now = lastWish(standing.since);
  const before = kindsIn(lastWish(saidBefore(said, standing)));
  return ANOTHER_SCREW.test(now) || kindsIn(now).some((kind) => !before.includes(kind));
}

/** Where a size comes from that the assistant thought of itself. */
const ITS_OWN: readonly DesignSize['source'][] = ['proposed', 'worked_out'];

/** A part as it is told, with its sizes, and as it is worked out. */
interface ToldPart {
  sizes: readonly DesignSize[];
  steps: readonly DesignStep[];
  solid: readonly SolidStep[];
}

/**
 * The sizes that the core of a thread comes from. Not its own width and pitch: from these alone it is the assistant's
 * idea, whoever gave those two.
 */
function sizesOfCore(name: string, { steps, sizes }: ToldPart): DesignSize[] {
  const told = steps.find((s) => s.name === name);
  if (told?.do !== 'thread') return [];
  const namesIn = (raw: number | string = '') => sizesIn(String(raw));
  const ofItself = [told.diameter, told.pitch].flatMap(namesIn);
  const from = namesIn(told.form?.core).filter((size) => !ofItself.includes(size));
  return sizes.filter((z) => from.includes(z.name));
}

/** The numbers that make a core the same one: at another width or pitch it is another. */
const coreOf = (s: Extract<SolidStep, { do: 'thread' }>) =>
  [s.diameter, s.pitch, s.form?.core].join();

/**
 * The bone threads whose core the assistant found itself, each with the sizes that it comes from. A core is theirs where
 * they gave it, where it stands somewhere or follows from a size that does, and where it is that of the standard's screw
 * they asked for. And so is the one of the screw they have (`standing`), until they want another: the core of a
 * cancellous screw stayed in the pedicle screw they asked for next, and nobody heard of it. That they checked it
 * counts no further: it was the core of that screw.
 */
export function ownCores(part: ToldPart, said: string, standing?: StandingPart) {
  const isSameScrew = !!standing && !isAnotherWanted(said, standing);
  const known = (isSameScrew ? standing.solid : []).flatMap((s) => (s.do === 'thread' ? [coreOf(s)] : [])); // prettier-ignore
  return part.solid.flatMap((s) => {
    if (s.do !== 'thread' || !s.form || !isBoneForm(s.form)) return [];
    const [{ core }, { name: step, diameter, pitch }] = [s.form, s];
    const standard = boneThread(diameter, pitch);
    const isNamed = standard?.core === core && isStandardNamed(standard, said);
    const from = sizesOfCore(step, part);
    const isTheirs = isNamed || known.includes(coreOf(s)) || from.some((z) => !ITS_OWN.includes(z.source)); // prettier-ignore
    return isTheirs ? [] : [{ step, diameter, pitch, core, sizes: from.map((z) => z.name) }];
  });
}

/** A core is proposed to a tenth: one that is short of it by no more is as good. */
const AS_THICK = 0.06;

/**
 * Those of them that are less than two thirds of the screw's width, each told to the assistant as a problem. A screw
 * is as strong as its core. Asked for a pedicle screw, the assistant gave it the core of a cancellous one as
 * wide, which is less than half of it. It is a doubt as well (`straightInLocking`): they may want it so.
 */
export function thinCores(part: ToldPart, said: string, standing?: StandingPart): DesignProblem[] {
  return ownCores(part, said, standing).flatMap(({ step, diameter, pitch, core }) => {
    if (core > CORE_OF_WIDTH * diameter - AS_THICK) return [];
    return [
      {
        step,
        code: 'thin_core',
        detail: `A core of ${mm(core)} mm is thin for a screw ${mm(diameter)} mm wide. The designer never gave it, and the screw they asked for last isn’t known to have it.`,
        help: `Propose ${proposedCore(diameter, pitch)} instead, and ask them to check it: it decides how strong the screw is. Where they asked for it so thin, such as for a deeper thread or by the name of a screw that has it, send the part again as it is, and ask them how wide it is to be.`,
      },
    ];
  });
}
