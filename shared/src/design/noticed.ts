import { threadsCut, type BuiltFacts, type CutThread, type DesignFacts } from './compare';
import {
  AXES,
  opposite,
  PLANE_AXES,
  threadOf,
  type DesignSize,
  type Face,
  type SolidStep,
} from './steps';
import { metricForm, threadFault, type ThreadForm } from './thread-form';
import { BONE_THREADS, drillsFor } from './thread-standards';
import { mm } from './words';

/** A size somebody gave, and a part that nearly has it from end to end, and not quite. */
export interface JustMissed {
  /** The name of the size, and what it says. */
  name: string;
  value: number;
  /** Along which direction of the part, and what it really measures there. */
  axis: 'x' | 'y' | 'z';
  is: number;
}

/**
 * ⚠ What still counts as the same size, and what as another one altogether. Less than a tenth of a
 * millimetre is what a row of teeth takes off a round body; more than three hundredths of the size
 * is a part that was never meant to be so long.
 */
const SAME_WITHIN_MM = 0.1;
const NEAR_WITHIN = 0.03;
const EXACTLY = 0.01;

/** Whose sizes a part is held to: not what the assistant proposed or worked out itself. */
const FROM_OUTSIDE: readonly DesignSize['source'][] = ['given', 'measured', 'stated', 'read_off'];

/**
 * The sizes a finished part just misses (docs/ai-issues.md, R21): an arc of its outline bulges past
 * the corners it goes through, or a cut takes a little off an end. Nobody sees seven tenths of a
 * millimetre on a picture, so it is told: to the assistant, which puts it right, and beside the part.
 */
export function justMissed(
  sizes: readonly DesignSize[],
  { sizeMm }: Pick<BuiltFacts, 'sizeMm'>,
  steps: readonly SolidStep[] = [],
): JustMissed[] {
  // How wide a hole is says nothing of how long or how high the part is.
  const ofHoles = steps.flatMap((s) => (s.do === 'hole' ? [s.names.diameter] : []));
  const lengths = sizes.filter(
    (s) => s.unit === 'mm' && s.value !== null && !ofHoles.includes(s.name),
  );
  const isA = (n: number) => lengths.some((s) => Math.abs(s.value! - n) <= EXACTLY);
  const axes = (['x', 'y', 'z'] as const).map((axis) => ({ axis, is: sizeMm[axis] }));
  return axes.flatMap(({ axis, is }) => {
    // It is as long as some size says: then it is as it was drawn.
    if (isA(is)) return [];
    const near = lengths
      .filter((s) => FROM_OUTSIDE.includes(s.source) || s.confirmed)
      // Another side of the part has it: this one is something else.
      .filter((s) => axes.every((a) => Math.abs(a.is - s.value!) > EXACTLY))
      .map((s) => ({ name: s.name, value: s.value!, off: Math.abs(s.value! - is) }))
      .filter((s) => s.off > SAME_WITHIN_MM && s.off <= NEAR_WITHIN * s.value)
      .sort((a, b) => a.off - b.off)[0];
    return near ? [{ name: near.name, value: near.value, axis, is }] : [];
  });
}

/** Where a rounding or a bevel went: the middle of each edge it took. */
export interface RoundedAt {
  step: string;
  at: [number, number, number][];
}

/** How many places of one step are told: more are a pattern, and nobody misplaces a pattern unseen. */
const MOST_PLACES = 6;

/**
 * Where the round edges a step picked by their width are (R20). “Every round edge 14 wide” may be
 * another one than was meant: a rounding asked for where a stem meets a bar went to the stem's free
 * end, for where two round bodies meet there is no round edge at all.
 */
export function roundedPlaces(
  steps: readonly SolidStep[],
  rounded: readonly RoundedAt[],
): RoundedAt[] {
  const byWidth = new Set(
    steps.flatMap((s) =>
      (s.do === 'round' || s.do === 'bevel') && s.edges.some((e) => e.pick === 'circles')
        ? [s.name]
        : [],
    ),
  );
  return rounded.flatMap(({ step, at }) => {
    if (!byWidth.has(step)) return [];
    const places = new Map(at.map((p) => [p.map((v) => v.toFixed(2)).join(), p]));
    return places.size > MOST_PLACES ? [] : [{ step, at: [...places.values()] }];
  });
}

/** Where the middle of a hole at an angle meets the part's surface, and which way that looks there; null where it ends inside. */
export interface Crossing {
  at: [number, number, number];
  looks: Face | null;
}
/** What a step at an angle goes through along its middle, for each of its places: one wall after the other. */
export interface GoesThrough {
  step: string;
  at: { from: Crossing; to: Crossing }[][];
}

/**
 * The same in words, for the assistant. Nobody sees on a picture whether two angles together lead where they were meant to:
 * a screw of a cage has to come out of its top, and not run on into its back wall.
 */
export function throughInWords(all: readonly GoesThrough[]): Record<string, string[]> {
  const place = ({ at, looks }: Crossing) =>
    `at X ${mm(at[0])}, Y ${mm(at[1])}, Z ${mm(at[2])}${looks ? ` of the side that looks ${looks}` : ''}`; // prettier-ignore
  const along = (walls: GoesThrough['at'][number]) => {
    if (walls.length === 0) return 'its middle goes past the part: only its edge cuts into it';
    const words = walls.flatMap(({ from, to }, i) => [
      from.looks ? `in ${i > 0 ? 'again ' : ''}${place(from)}` : `begins inside the part ${place(from)}`, // prettier-ignore
      to.looks ? `out ${place(to)}` : `ends inside the part ${place(to)}`,
    ]);
    return words.join('; ');
  };
  return Object.fromEntries(
    all.flatMap(({ step, at }) => (at.length > MOST_PLACES ? [] : [[step, at.map(along)]])),
  );
}

/** The places that a step at an angle is turned about, each on its plane. */
const turnsAt = (s: SolidStep): [number, number][] =>
  s.do === 'hole' ? s.at : 'tilt' in s && s.tilt?.about ? [s.tilt.about] : [];

/**
 * Two steps at an angle that are turned about one place, toward the same side and by as much, where one goes up and the
 * other down: so their lines cross, as those of a barrel and of the bore that was meant to run through it. Which side a step
 * goes toward is told along its own way, and that is easily forgotten for the second of two.
 */
export function crossedTilts(steps: readonly SolidStep[]): string[] {
  const tilted = steps.flatMap((s) => ('tilt' in s && s.tilt ? [{ ...s, tilt: s.tilt }] : []));
  const isOne = (a: number, b: number) => Math.abs(a - b) < EXACTLY;
  return tilted.flatMap((s, i) =>
    tilted.slice(0, i).flatMap((o) => {
      const isAlike =
        s.plane === o.plane &&
        isOne(s.tilt.level, o.tilt.level) &&
        s.tilt.ways.length === o.tilt.ways.length &&
        s.tilt.ways.every(({ toward, by }) => o.tilt.ways.some((w) => w.toward === toward && isOne(w.by, by))); // prettier-ignore
      const isThere = turnsAt(s).some(([a, b]) => turnsAt(o).some(([c, d]) => isOne(a, c) && isOne(b, d))); // prettier-ignore
      if (!isAlike || !isThere || Math.sign(s.to - s.from) === Math.sign(o.to - o.from)) return [];
      const sides = s.tilt.ways.map(({ toward }) => opposite(toward)).join(' and ');
      return [`“${s.name}” and “${o.name}” are tilted toward the same side, but go opposite ways, so they cross. If the one is to run along the other, tilt “${s.name}” toward ${sides}.`]; // prettier-ignore
    }),
  );
}

type OnShaft = Extract<SolidStep, { do: 'thread' }>;
type InHole = Extract<SolidStep, { do: 'hole' }>;
type At = NonNullable<CutThread['at']>;
type Say = (isSo: boolean, words: string) => void;

/** What no bone thread of the standards goes below: its core beside its width, and the top of its ridge. */
const THINNEST_CORE = Math.min(...BONE_THREADS.map((t) => t.core / t.diameter));
const THINNEST_CREST = Math.min(...BONE_THREADS.map((t) => t.crest));
/**
 * The least radius at the bottom of a strong bolt's thread, for a pitch of 1 (ISO 965-1), and how deep that thread is. How
 * sharp a corner is hangs on how deep it is: one that is shallow for its pitch, such as one of two starts side by side,
 * needs no more than a bolt's that is as deep.
 */
const LEAST_ROOT = 0.125;
const BOLT_DEEP = (10 - metricForm(10, 1, false).core) / 2;
/** Whether it is the form of a bone thread: square and trapezoid ones lean alike on both sides, by no more than 15 degrees. */
export const isBoneForm = ({ front, back }: Pick<ThreadForm, 'front' | 'back'>): boolean =>
  front !== back || front > 15;
/** What a bone screw's thread takes of its width in all, at the least ⚠: those of the standards take 0.23 of it and more. */
const SHALLOW = 0.2;
/** How far a blind hole goes on under its thread, in pitches: at the least, and as usual (DIN 76-1, rounded) ⚠. */
const UNDER = { least: 3, usual: 5 };
const HAIR = 1e-3;

type Ends = At['ends'];
/** Which way a thread on a shaft runs out into the air, where it does so at one of its ends only: to the tip of its screw. */
function runsOut({ face }: OnShaft, [first, last]: Ends): Face | null {
  if ((first === 'free') === (last === 'free')) return null;
  return first === 'free' ? face : opposite(face);
}

/** A bone thread that can be cut, and that a designer would ask about. `tip`: where that of its screw is, if anybody can tell. */
function aboutForm(
  { name, face, diameter, pitch, form }: OnShaft,
  tip: Face | null | undefined,
  say: Say,
) {
  const { core, crest, front, back, frontRound, backRound } = form!;
  // The others have sharp corners as they are, and nobody screws them into bone. Nor a set screw: its thread is
  // shallow, or leans back to lock.
  const isShallow = diameter - core < SHALLOW * diameter - HAIR;
  if (!isBoneForm(form!) || isShallow || Math.min(front, back) < 0) return;
  say(
    core / diameter < THINNEST_CORE - HAIR,
    `The core of “${name}” is thin: ${mm(core)} of ${mm(diameter)} mm. No standard bone thread has one so thin, and it decides how strong the screw is.`,
  );
  const root = Math.min(frontRound, backRound);
  const least = LEAST_ROOT * Math.min(pitch, (diameter - core) / 2 / BOLT_DEEP);
  const better = Math.ceil(least * 100 - 1e-6) / 100;
  const wider = { frontRound: Math.max(frontRound, better), backRound: Math.max(backRound, better) }; // prettier-ignore
  const isRoom = !threadFault({ diameter, pitch, form: { ...form!, ...wider } });
  say(
    root < least - HAIR,
    `The bottom of “${name}” is sharp (${root > 0 ? `R${mm(root)}` : 'no radius'}): a screw breaks there first. ${isRoom ? `R${mm(better)} or more is better, and fits.` : 'There is no room for a larger one in a groove as narrow as this.'}`,
  );
  const steepFaces = front < back ? face : opposite(face);
  say(
    front !== back && steepFaces === tip,
    `The steep side of “${name}” faces the tip. On most bone screws it faces the head, and holds against pulling out.`,
  );
  say(
    crest < THINNEST_CREST - HAIR,
    `The crest of “${name}” is ${mm(crest)} mm wide. No standard bone thread has less than ${THINNEST_CREST}.`,
  );
}

/** From where to where something goes along the part. */
type Reach = Pick<InHole, 'from' | 'to'>;
const doOverlap = (a: Reach, b: Reach) =>
  Math.max(a.from, a.to) > Math.min(b.from, b.to) && Math.min(a.from, a.to) < Math.max(b.from, b.to); // prettier-ignore

/** Which axis of the part a thread runs along, by its number. */
const along = ({ way }: At) => way.findIndex((v) => Math.abs(v) > 0.5);
const reachOf = (at: At): Reach => {
  const place = (v: number) => at.on[along(at)]! + at.way[along(at)]! * v;
  return { from: place(at.from), to: place(at.to) };
};

type Bore = Reach & Pick<InHole, 'name' | 'plane'> & { at: [number, number]; wide: number };
/** What a step drills, or cuts round, one by one. One at an angle runs along no shaft. */
const boresOf = (s: SolidStep): Bore[] =>
  'tilt' in s && s.tilt
    ? []
    : s.do === 'hole'
      ? s.at.map((at) => ({ ...s, at, wide: s.diameter }))
      : s.do === 'cut' && s.outline.shape === 'circle'
        ? [{ ...s, at: s.outline.at, wide: s.outline.diameter }]
        : [];

/** A bore that runs along inside the shaft, and leaves less of it than the thread is deep ⚠. */
function aboutBores(
  s: OnShaft,
  at: At,
  steps: readonly SolidStep[],
  threads: readonly CutThread[],
  say: Say,
) {
  const own = reachOf(at);
  const core = s.form?.core ?? metricForm(s.diameter, s.pitch, false).core;
  for (const step of steps) {
    // A thread that is cut in it is wider than its drill, as far as that goes.
    const inside = threads.find(
      (t) => t.step === step.name && t.at && doOverlap(reachOf(t.at), own),
    );
    for (const b of boresOf(step)) {
      const { first, second, out } = PLANE_AXES[b.plane];
      if (AXES[along(at)] !== out || !doOverlap(b, own)) continue;
      const [x, y] = [first, second].map((a) => at.on[AXES.indexOf(a)]!);
      const wide = (inside && threadOf(step)?.diameter) ?? b.wide;
      const wall = (core - wide) / 2 - Math.hypot(b.at[0] - x!, b.at[1] - y!);
      say(
        wall > 0 && wall < (s.diameter - core) / 2,
        `Only ${mm(wall)} mm of wall is left between “${b.name}” and the groove of “${s.name}”.`,
      );
    }
  }
}

/** What a machinist would say of a tapped hole. `own`: the threads in it. */
function aboutHole(s: InHole, own: readonly CutThread[], say: Say) {
  const { diameter, pitch, depth } = s.thread!;
  const isBlind = own.some(({ at }) => at?.blind && at.skin === undefined);
  const skin = Math.max(0, ...own.map(({ at }) => at?.skin ?? 0));
  // It is measured a little beside the rim, where it is thickest.
  const left = Math.ceil(10.5 * skin) / 10;
  const { usual, most } = drillsFor(diameter, pitch);
  say(
    s.diameter > most + 0.01,
    `“${s.name}” is ${mm(s.diameter)} mm wide, too much for its thread to hold well: ${mm(usual)} is usual, and ${mm(Math.floor(most * 100) / 100)} the most.`,
  );
  say(
    skin > 0,
    `“${s.name}” does not go all the way through: up to ${mm(left)} mm is left at its end. Make it a little deeper if it should open there.`,
  );
  const deep = Math.abs(s.to - s.from);
  const under = deep - (s.counterbore?.depth ?? 0) - depth;
  say(
    isBlind && under < UNDER.least * pitch - HAIR,
    `No tap gets so near the bottom of “${s.name}”: ${under > HAIR ? `${mm(under)} mm` : 'nothing'} is left under its thread. Drill it about ${mm(UNDER.usual * pitch)} mm deeper than the thread, or make the thread shorter.`,
  );
}

/** Radii that were made a little smaller to fit. Nobody sees it on the part, and reads another number in SolidWorks. */
function aboutRadii(s: OnShaft | InHole, form: ThreadForm, sizes: readonly DesignSize[], say: Say) {
  const { front, back, frontRound, backRound } = form;
  const [slantedRound, steepRound] = front >= back ? [frontRound, backRound] : [backRound, frontRound]; // prettier-ignore
  for (const [where, r] of Object.entries({ slantedRound, steepRound })) {
    const size = sizes.find((z) => z.name === s.names[`${s.do === 'hole' ? 'thread.' : ''}form.${where}`]); // prettier-ignore
    if (!size?.value) continue;
    const cut = Math.round(r * 100) / 100;
    say(
      size.value - cut > 0.005,
      `“${size.name}” is ${mm(size.value)}, and there is room for ${cut}: that is what is cut.`,
    );
  }
}

/**
 * What is worth saying of the threads COAL cut: each could be made as it was told, and a designer who
 * knew would perhaps want it otherwise. Nobody sees any of it on a picture of the part.
 */
export function threadNotices(
  sizes: readonly DesignSize[],
  steps: readonly SolidStep[],
  facts: Pick<DesignFacts, 'threads'>,
): string[] {
  const all: string[] = [];
  const say: Say = (isSo, words) => {
    if (isSo) all.push(words);
  };
  const threads = threadsCut(facts);
  /** Those of one step: two holes told in it are two threads. */
  const threadsIn = (s: SolidStep) => threads.filter((t) => t.step === s.name);
  /**
   * Which way each thread on a shaft runs out, and one that isn't cut would: at the end it is told from. On a
   * screw without a head two of them do, away from each other.
   */
  const tips = new Map(
    steps.flatMap((s) => {
      const at = threadsIn(s)[0]?.at;
      return s.do === 'thread' ? [[s, at ? runsOut(s, at.ends) : s.face] as const] : [];
    }),
  );
  for (const s of steps) {
    if (s.do !== 'thread' && s.do !== 'hole') continue;
    const own = threadsIn(s);
    const thread = threadOf(s);
    if (own.length === 0 || !thread) continue;
    const { starts = 1, pitch, diameter, form } = thread;
    say(
      starts > 1 && pitch > diameter / 2,
      `One turn takes “${s.name}” ${mm(starts * pitch)} mm on: ${starts} starts of ${mm(pitch)}. If ${mm(pitch)} is meant for one turn, its pitch is ${mm(pitch / starts)}.`,
    );
    if (s.do === 'hole' && !form) aboutHole(s, own, say);
    if (s.do === 'thread' && form) {
      const tip = tips.get(s);
      // The wider of two such is at the head. Of two as wide nobody knows which it is.
      const mayBeHead = [...tips].some(([o, way]) => tip && way === opposite(tip) && o.diameter <= diameter + HAIR); // prettier-ignore
      aboutForm(s, mayBeHead ? undefined : tip, say);
    }
    if (form) aboutRadii(s, form, sizes, say);
    const before = all.length;
    for (const { at } of own) if (s.do === 'thread' && at) aboutBores(s, at, steps, threads, say);
    say(
      all.length === before && own.some((t) => t.thin),
      `Hardly any wall is left behind the groove of “${s.name}”: less than 0.25 mm, to a bore or to the edge of the part.`,
    );
  }
  // And what the build itself says of one, copies too.
  for (const { say: told } of threads) if (told) all.push(told);
  return [...new Set(all)];
}
