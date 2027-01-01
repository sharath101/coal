import { CUTS_FROM } from './bridge';
import type { DesignFacts, ThreadFacts } from './compare';
import { sizesIn } from './formula';
import type { Guide, Place } from './outline';
import {
  AXES,
  PLANE_AXES,
  PLANES,
  type Axis,
  type DesignSize,
  type DesignStep,
  type Face,
  type OutlinePiece,
  type Plane,
  type SolidStep,
} from './steps';
import { SQUARE } from './step-places';
import { less, plain, scaled, sum, written, type Sum } from './sums';
import { grooveOf, metricForm, type Groove } from './thread-form';
import { threadFormulas, type Where } from './thread-formulas';
import { isMetric } from './thread-standards';
import {
  calledOnSheet,
  markWords,
  moved,
  threadsToCut,
  type Repeat,
  type ThreadToCut,
} from './threads';
import { formulasIn, isTooLong, linker, textsIn, tieDown, worthOf, type Link, type Sketch } from './ties'; // prettier-ignore
import { axisOf, type Place3 } from './vectors';

/**
 * How SolidWorks is told to cut a thread (docs/threads.md): the same groove that COAL's own
 * build cut, drawn on a plane through the line it winds round, where it begins, how far it goes on and
 * how far in one turn. The add-in draws it, sweeps it, and holds what comes out to COAL's numbers.
 *
 * Both programs begin on the same side of the line, or the middle of what they take would not agree: a
 * thread along X is drawn on XY on the +Y side of its line, one along Y on XY on the +X side, and one
 * along Z on XZ on the +X side.
 */
export interface ThreadCut {
  /** The plane the groove is drawn on. It goes through the line; `level` is how far it is from the part's own. */
  plane: Plane;
  level: number;
  /** The way it goes, and where on that plane its line is, across it. */
  way: Face;
  about: number;
  /** Where along the line its winding begins, and how wide the circle is that a helix winds on: it goes through the middle of the groove. */
  from: number;
  diameter: number;
  /** How far one groove gets in a turn, and in all. */
  lead: number;
  long: number;
  left: boolean;
  /** How many of them wind side by side: the first, turned round its own line. All of them are one thread, right or taken away together. */
  starts: number;
  /**
   * What is drawn, each with what ties it down: the groove, whose walls go straight on from the surface by
   * `BEYOND`; the circle of a helix; and the line itself.
   */
  profile: Sketch;
  circle: Sketch;
  line: Sketch;
  /**
   * How it ends, at its start and at its end, and where along the line: it runs out into the air, or it stops
   * on a flat wall with its furthest edge there, or it is cut off flush at a step. Then it winds on over
   * what is narrower than the thread, and what it took there is put back.
   */
  ends: [ThreadEnd, ThreadEnd];
  /** For a metric thread: SolidWorks has a feature of its own for those. It is only tried in the self-test. */
  standard?: {
    /** As its own file has it: `M4x0.7`. */
    size: string;
    inside: boolean;
    /** The width over its core: a hole is drilled wider than that, and SolidWorks hangs its form on the hole's wall. */
    core: number;
    /** The round edge it starts at, how wide that is, and how far the thread goes from there. */
    at: Place3;
    edge: number;
    long: number;
  };
}

/** `at`: where on its line, as `from`. */
export type ThreadEnd = { at: number } & (
  | { how: 'free' | 'shut' }
  /**
   * The ring that is pulled from the step on, away from the thread, to put back what was taken: from the first circle,
   * as wide as what follows there, to the second, a little inside the groove's bottom, and so far. What lies within the
   * second stays as it is, such as the bore of a hollow screw. `links`: what drives `at`, where its plane is, and `far`.
   */
  | { how: 'flush'; circle: Sketch; far: number; links: Record<string, Link> }
);

/** What stands for a thread where SolidWorks can't cut it: a mark on the round edge it starts at. */
export interface ThreadMark {
  at: Place3;
  edge: number;
  width: number;
  long: number;
  words: string;
}

/**
 * A thread of the part, or a repeat of ones before it, in the order they are made. All of them are in the
 * list: one that COAL only marks has nothing to `cut`, and gets its marks.
 */
export type ThreadForSolidWorks = {
  name: string;
  /** What a drawing calls it, such as `M4 × 0.7`: the designer is told to add it by hand where it can be neither cut nor marked. */
  words: string;
  /** What it takes away in COAL's build, so below 0, and the middle of that. 0 for one that is only marked. */
  volume: number;
  middle: number[] | null;
  /**
   * What drives its own numbers: `lead`, `long` and `starts`; `turn`, all it turns, in degrees; and `from` and
   * `level`, how far the planes it stands on are from the part's own. A repeat has those of its step.
   */
  links: Record<string, Link>;
  /** The designer's sizes it should follow and doesn't: they are told so. */
  loose?: string[];
  marks: ThreadMark[];
} & (
  | { do: 'thread'; cut?: ThreadCut }
  /** The mirror image of a part of a circle goes round the other way: its `middle` tells. */
  | (Omit<Repeat, 'name' | 'of' | 'links' | 'sketch' | 'top' | 'names'> & { of: string[] })
);

/**
 * One way of cutting a thread in SolidWorks. Which of them a SolidWorks takes only that SolidWorks can
 * tell, so the page sends them, in the order they are tried: another order needs no new add-in.
 */
export interface ThreadWay {
  /** What the add-in's log calls it, and what it remembers one by that SolidWorks hung on. */
  name: string;
  /** Along a helix; along the straight line itself, turning as it goes; or by SolidWorks' own Thread. */
  goes: 'helix' | 'line' | 'own';
  /** By the call from before SolidWorks 2018 (`InsertCutSwept5`), or by the newer one (`CreateDefinition`). */
  call?: 'older' | 'newer';
  /** Align with end faces. */
  toFaces?: boolean;
  /** Path alignment: 0 as it is, 10 with minimum twist. */
  align?: 0 | 10;
  /** Along the straight line: the twist turned round. */
  turned?: true;
  /** The groove as a body of its own, which is then taken away. */
  body?: true;
  /** Only in the self-test: for what it tells. */
  onlyTested?: true;
}

/** ⚠ As the threads that others cut by program say: none of it has run in the designers' SolidWorks yet. */
export const THREAD_WAYS: readonly ThreadWay[] = [
  { name: 'along a helix', goes: 'helix', call: 'older', toFaces: true, align: 0 },
  {
    name: 'along a helix, by the newer call',
    goes: 'helix',
    call: 'newer',
    toFaces: true,
    align: 0,
  },
  {
    name: 'along a helix, not to the faces',
    goes: 'helix',
    call: 'older',
    toFaces: false,
    align: 0,
  },
  {
    name: 'along a helix, with minimum twist',
    goes: 'helix',
    call: 'older',
    toFaces: true,
    align: 10,
  },
  { name: 'along its line with a twist', goes: 'line', call: 'newer', toFaces: false, align: 0 },
  { name: 'along its line with a twist the other way', goes: 'line', call: 'newer', toFaces: false, align: 0, turned: true, onlyTested: true }, // prettier-ignore
  { name: 'along a helix, as a body that is taken away', goes: 'helix', call: 'older', toFaces: true, align: 0, body: true }, // prettier-ignore
  { name: 'along its line with a twist, as a body that is taken away', goes: 'line', call: 'newer', toFaces: false, align: 0, body: true, onlyTested: true }, // prettier-ignore
  { name: 'with SolidWorks’ own Thread', goes: 'own', onlyTested: true },
];

// ----- The threads of a part

/** What a proposal holds of a part. */
export interface DesignToBuild {
  sizes: readonly DesignSize[];
  steps: readonly DesignStep[];
  solid: readonly SolidStep[];
}
type CutToTell = Extract<ThreadToCut, { do: 'cut' }>;

/**
 * Every thread of a part for SolidWorks, in the order they are cut: as COAL's own build cut each, with all
 * its numbers tied to the designer's sizes. One whose line runs along none of the part's directions is
 * only marked there: it has no plane to be drawn on.
 */
export function threadsForSolidWorks(
  design: DesignToBuild,
  { threads = [] }: Pick<DesignFacts, 'threads'>,
): ThreadForSolidWorks[] {
  const told = new Map(threadsToCut(design.solid).map((t) => [t.name, t]));
  const tell = teller(design);
  const first = (t: ThreadToCut): CutToTell => (t.do === 'cut' ? t : first(told.get(t.of[0]!)!));
  const markOf = (t: ThreadToCut, { mark }: ThreadFacts): ThreadMark[] => {
    if (!mark) return [];
    const { groove } = first(t);
    // As the drawing calls it: that is read from the mark.
    return [{ at: mark.at as Place3, edge: 2 * groove.surface, width: 2 * groove.bottom, long: mark.long, words: markWords(first(t)) }]; // prettier-ignore
  };
  const onlyMarked = (name: string, words: string, marks: ThreadMark[]): ThreadForSolidWorks => ({ do: 'thread', name, words, volume: 0, middle: null, links: {}, marks }); // prettier-ignore
  /** Should one ever fail to be told it is marked: no part is refused because of a thread. */
  const cutOf = (t: ThreadToCut, at: Where, mark?: ThreadMark) => {
    try {
      return tell(first(t), t, at, mark);
    } catch {
      return null;
    }
  };
  return threads.map((f): ThreadForSolidWorks => {
    const { name } = f;
    const t = told.get(f.of)!;
    const words = calledOnSheet(first(t));
    // Copies are one thread. Where the part is another at each, each is one of its own, by a name of its own.
    if (t.do === 'cut' || name !== f.of) {
      const marks = markOf(t, f);
      const cut = f.cut && f.at && cutOf(t, f.at, marks[0]);
      if (!cut) return onlyMarked(name, words, marks);
      return { do: 'thread', name, words, volume: f.volume, middle: f.middle, ...cut, marks };
    }
    const of = threads.filter((o) => t.of.includes(o.of));
    const marks = t.moves.flatMap((move) =>
      of.flatMap((o) => markOf(t, o)).map((m) => ({ ...m, at: moved(m.at, move) })),
    );
    if (!f.cut) return onlyMarked(name, words, marks);
    const { name: _, names: __, sketch: ___, top: ____, links = {}, ...repeat } = t.repeat;
    return { ...repeat, name, words, of: of.map((o) => o.name), volume: f.volume, middle: f.middle, links, marks }; // prettier-ignore
  });
}

/**
 * A step as COAL in SolidWorks takes it: one with a thread carries what its mark says and how wide that is
 * drawn. The add-in has no rule of its own for either. It needs them for a step that is added to the open part;
 * the threads of a whole part come by themselves (`threadsForSolidWorks`).
 */
export type StepForSolidWorks = SolidStep & { mark?: { words: string; width: number } };

/** The steps for the COAL in this SolidWorks (`bridge`). One from before `CUTS_FROM` gets them as it knows them. */
export function stepsForSolidWorks(
  solid: readonly SolidStep[],
  facts: Pick<DesignFacts, 'threads'> | null,
  bridge: number,
): StepForSolidWorks[] {
  if (bridge < CUTS_FROM) return stepsForMarks(solid, facts);
  const told = new Map(threadsToCut(solid).map((t) => [t.step, t]));
  return solid.map((step): StepForSolidWorks => {
    // What is added to the open part follows no size at all, for that part has none of them: there is nothing to tell.
    const { loose, ...own } = step;
    const s = loose && !facts ? own : step;
    const t = told.get(s.name);
    if (t?.do !== 'cut' || !(s.do === 'thread' || s.do === 'hole')) return s;
    return { ...s, mark: { words: markWords(t), width: 2 * t.groove.bottom } };
  });
}

/**
 * The steps for an add-in from before `CUTS_FROM`, which only marks the threads they tell of. It counts a
 * thread from where its shaft has its full width, and COAL from the end, the point or bevel counted in.
 * What it never heard of is left out: the angle of a countersink, and then how deep that goes, or a size would drive half of it.
 */
function stepsForMarks(
  solid: readonly SolidStep[],
  facts: Pick<DesignFacts, 'threads'> | null,
): SolidStep[] {
  const withoutCone = ({ topDepth: _, topAngle: __, ...links }: Record<string, Link>) => links;
  return solid.map((step): SolidStep => {
    const s = step.links?.topAngle ? { ...step, links: withoutCone(step.links) } : step;
    if (s.do === 'hole' && s.thread) {
      const { diameter, pitch, depth } = s.thread;
      return { ...s, thread: { diameter, pitch, depth } };
    }
    if (s.do !== 'thread') return s;
    const { name, names, face, diameter, pitch } = s;
    const mark = facts?.threads?.find((f) => f.step === name)?.mark;
    return { do: 'thread', name, names, face, diameter, pitch, length: mark?.long ?? s.length };
  });
}

// ----- One thread that is cut

/** How far the groove's walls go on beyond the surface, square to the line: a cut that ended there would leave a skin. */
const BEYOND = 0.05;

/** What is drawn of a groove, in its own places; and where a wall would meet the bottom, if that weren't rounded. */
function drawnOf({ pieces: own, surface, bottom }: Groove) {
  const walls = [own[0], own.at(-1)] as { line: [Place, Place] }[];
  const [a, b] = [walls[0]!.line[0], walls[1]!.line[1]];
  const out = surface + Math.sign(surface - bottom) * BEYOND;
  const [p, q]: [Place, Place] = [
    [a[0], out],
    [b[0], out],
  ];
  const pieces: OutlinePiece[] = [{ line: [p, a] }, ...own, { line: [b, q] }, { line: [q, p] }];
  const last = pieces.length - 3;
  const flat = pieces.findIndex((x, i) => i > 1 && i < last && 'line' in x);
  const guides = [1, last].flatMap((wall, i): Guide[] => {
    if (!('arc' in pieces[i === 0 ? 2 : last - 1]!)) return [];
    const [[u, r], [v, s]] = walls[i]!.line;
    const at: Place = [u + ((v - u) * (bottom - r)) / (s - r), bottom];
    return [{ at, on: flat < 0 ? [wall] : [wall, flat] }];
  });
  return { pieces, guides };
}

type Told = Pick<Extract<ThreadForSolidWorks, { do: 'thread' }>, 'links' | 'loose'> & { cut: ThreadCut }; // prettier-ignore

function teller({ sizes, steps }: DesignToBuild) {
  const worth = worthOf(sizes);
  const now = (of: Sum) => worth(written(of))![0]!;
  /** Those of these formulas that a size drives, and that an equation can hold. Each tells how far or how wide something is: so none is below 0 today. */
  const driven = (all: readonly Sum[]) =>
    all
      .filter(
        (of) => sizesIn(written(of)).length > 0 && worth(written(of)) && !isTooLong(written(of)),
      )
      .map((of) => written(now(of) < 0 ? scaled(of, -1) : of));
  const linksOf = (of: Record<string, Sum>) => {
    const { links, link } = linker(sizes, driven(Object.values(of)));
    for (const [key, one] of Object.entries(of)) {
      for (const text of driven([one])) link(key, (value) => value(`=${text}`));
    }
    return links;
  };
  type Draw = (value: (of: Sum) => number) => { pieces: OutlinePiece[]; guides?: Guide[] };
  const sketch = (told: readonly Sum[], draw: Draw): Sketch =>
    tieDown((value) => ({ guides: [], centre: false, ...draw((of) => value(`=${written(of)}`)) }), sizes, driven(told), { isWhole: true }); // prettier-ignore
  /** How far apart any two of them are. */
  const between = (all: readonly Sum[]) =>
    all.flatMap((a, i) => all.slice(i + 1).map((b) => less(a, b)));
  const formulas = threadFormulas(sizes, steps);

  /** `t`: the thread. `there`: what put it where it is, that one or a repeat of it whose copies are cut one by one. */
  return (t: CutToTell, there: ThreadToCut, at: Where, mark?: ThreadMark): Told | null => {
    const own = steps.find((s) => s.name === t.family);
    if (own?.do !== 'hole' && own?.do !== 'thread') return null;
    const f = formulas(own, there.step, at);
    if (!f) return null;
    const { axis, sign, stands, begins, long, surface, bottom } = f;
    // On the side of its line that COAL's own build began on: so both programs begin on one.
    const plane = PLANES.find(
      (p) => ![axis, axisOf(at.side as Place3)].includes(PLANE_AXES[p].out),
    )!;
    const { first, second, out } = PLANE_AXES[plane];
    const lineAt = (a: Axis) => stands[AXES.indexOf(a)]!;
    const [about, level] = [lineAt(first === axis ? second : first), lineAt(out)];
    /** A place on its plane, told along the line and across it, in the plane's own order. */
    const put = (along: number, across: number): Place => first === axis ? [along, across] : [across, along]; // prettier-ignore

    // Its corners, along the line and across it.
    const beyond = plain(Math.sign(now(surface) - now(bottom)) * BEYOND);
    const acrosses = [surface, bottom, sum(surface, beyond)].map((far) => sum(about, far));
    const places = [f.corners, acrosses].flatMap((all) => [...all, ...between(all)]);
    const profile = sketch([...places, ...f.rounds], (value) => {
      const { pieces, guides } = drawnOf(grooveOf(f.numbers(value), f.numbers(now)));
      const on = ([along, far]: Place) => put(value(begins) + sign * along, value(about) + far);
      return {
        pieces: pieces.map((p) => ('line' in p ? { line: p.line.map(on) } : { arc: (p as { arc: Place[] }).arc.map(on) }) as OutlinePiece), // prettier-ignore
        guides: guides.map((g) => ({ ...g, at: on(g.at) })),
      };
    });
    const { first: u, second: v } = PLANE_AXES[SQUARE[axis]];
    const circleOf = (...wide: Sum[]) =>
      sketch([lineAt(u), lineAt(v), ...wide], (value) => ({
        pieces: wide.map((w) => ({ circle: [value(lineAt(u)), value(lineAt(v))], diameter: value(w) })), // prettier-ignore
      }));
    const stops = sum(begins, scaled(long, sign));
    const line = sketch([begins, about, stops, long], (value) => ({
      pieces: [{ line: [put(value(begins), value(about)), put(value(stops), value(about))] }],
    }));
    const ends = f.ends.map(({ place, ring }, i): ThreadEnd => {
      const how = at.ends[i]!;
      if (how !== 'flush') return { at: now(place), how };
      const { wide, inner, far } = ring!;
      return { at: now(place), how, circle: circleOf(wide, inner), far: now(far), links: linksOf({ at: place, far }) }; // prettier-ignore
    }) as [ThreadEnd, ThreadEnd];

    const middle = sum(surface, bottom);
    const { diameter, pitch, starts, left, hole } = t;
    const isStandard = isMetric(t) && starts === 1 && !(own.do === 'hole' ? own.thread : own)?.form;
    const cut: ThreadCut = {
      plane,
      level: now(level),
      way: `${sign > 0 ? '+' : '-'}${axis}`,
      about: now(about),
      from: now(begins),
      diameter: now(middle),
      lead: now(f.lead),
      long: now(long),
      left,
      starts,
      profile,
      circle: circleOf(middle),
      line,
      ends,
      ...(isStandard &&
        mark && {
          standard: {
            // Its file has a pitch of 1 as 1.0.
            size: `M${diameter}x${pitch % 1 ? pitch : pitch.toFixed(1)}`,
            inside: !!hole,
            core: metricForm(diameter, pitch, !!hole).core,
            at: mark.at,
            edge: mark.edge,
            long: mark.long + (at.ends[1] === 'free' ? pitch : 0),
          },
        }),
    };
    const links = linksOf({ lead: f.lead, long, turn: f.turn, from: begins, level, starts: f.starts }); // prettier-ignore

    // What a size should move and doesn't. One it is told by can drive nothing of it: how long it is, or how deep its hole is,
    // where something ends it before. Where it stands is told by itself: a step can name the places of several shafts, and
    // each has its own.
    const { at: _, ...told } = own;
    const isAsDeep = own.do === 'hole' && own.thread!.depth === undefined;
    const asked = formulasIn(own.do === 'hole' ? [own.thread, own.diameter, isAsDeep && own.to] : told).flatMap(sizesIn); // prettier-ignore
    const led = textsIn([cut, links]).flatMap((x) => [...x.matchAll(/"([^"]+)"/g)].map((m) => m[1]!)); // prettier-ignore
    // With another number of copies the one that is cut by itself stays where it is, and the last one has no thread.
    const repeat = steps.find((s) => there.do === 'copy' && s.name === there.repeat.name);
    const counted = formulasIn(repeat && 'count' in repeat && [repeat.count, 'angle' in repeat && repeat.angle]); // prettier-ignore
    // No equation holds a radius that is made to fit by so many sizes.
    const fitted = profile.ties.some((t) => t.tie === 'radius' && !t.equation)
      ? f.from.map(written)
      : [];
    const loose = new Set([...f.loose, ...[...counted, ...fitted].flatMap(sizesIn), ...asked.filter((name) => !led.includes(name))]); // prettier-ignore
    return { cut, links, ...(loose.size > 0 && { loose: [...loose] }) };
  };
}
