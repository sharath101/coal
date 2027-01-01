import type { Place } from './outline';
import type { OutlinePiece } from './steps';
import { TRIANGLE } from './thread-standards';

/**
 * The groove a thread is cut by (docs/threads.md), seen in a plane through its axis: lines and
 * arcs, worked out from the numbers a designer gives. COAL's own build and SolidWorks are given the same
 * one, and both take away exactly what it says. A machine thread, a bone thread, a square one and a
 * sawtooth are all this one form with other numbers.
 *
 * A place is [along, out]: how far along the axis, INTO the part from the end where the thread starts
 * (the tip of a screw, the mouth of a hole), and how far from the axis. 0 along is the middle of the
 * groove's mouth, where it opens to the surface.
 *
 * The sides are told by the way the side of the RIDGE looks: `front` at the end where the thread starts,
 * `back` away from it, at a screw's head. The groove's own walls are the other way round: the one nearest
 * the head is the front of the next ridge.
 */
export interface ThreadForm {
  /** How wide the thread is over the bottom of its groove; in a hole over its ridges, as the standard has them. */
  core: number;
  /** The flat top of the ridge: at the outside of a shaft, at the core in a hole. */
  crest: number;
  /** How far each side leans from square to the axis, in degrees. */
  front: number;
  back: number;
  /** The radius at the foot of each side; 0 for a sharp corner. */
  frontRound: number;
  backRound: number;
}

/** A form as it is told: a radius that isn't told is as large as the other, or the largest that fits beside it. */
export type ToldForm = Omit<ThreadForm, 'frontRound' | 'backRound'> & {
  frontRound?: number;
  backRound?: number;
};

/** A thread by its numbers. */
export interface ThreadNumbers {
  diameter: number;
  /** From one ridge to the next, however many run side by side. */
  pitch: number;
  /** In a hole: how wide the hole is that it is cut into. */
  hole?: number;
  /** Left out for a machine thread, whose form is the standard's. */
  form?: ToldForm;
}

/** A ridge thinner than this can't be made, and the grooves beside it nearly meet ⚠. */
export const LEAST_CREST = 0.05;
/** The smallest machine threads have one by the standard: M1 × 0.2 has 0.025. */
const LEAST_METRIC_CREST = 0.02;
/** A flat shorter than this between two arcs is a sliver, which CAD programs stumble over. */
const LEAST_FLAT = 0.01;
/** Radii are made to fit without asking while the outline moves less than this: ISO 5835 itself is off by as much. */
const NEAR_ENOUGH = 0.02;
/** While it moves less than this, only one of the two radii gives way, and the other stays as it was told. */
const UNSEEN = 0.001;
/** How much of the top of a ridge the sides beside it may take as they lean on beyond the surface. */
export const PAST_THE_RIDGE = 0.6;
/** What is left at least between a wall and a side that leans on towards it. */
const CLEAR = 0.02;
/** What a hole may be narrower than its thread: a number that was rounded. */
const ROUNDED = 0.01;
const NEAR = 1e-9;

/** How far a side may lean ⚠: below 0 it leans back over its groove, as the loaded side of some set screws does. */
const LEAST_LEAN = -10;
const MOST_LEAN = 60;

const RAD = Math.PI / 180;
const tan = (degrees: number) => Math.tan(degrees * RAD);
const sin = (degrees: number) => Math.sin(degrees * RAD);
const cos = (degrees: number) => Math.cos(degrees * RAD);
/** How much of the bottom a rounding of radius 1 uses up, at the foot of a side that leans this much. */
const used = (degrees: number) => tan(45 - degrees / 2);
/** How far a rounding of radius 1 stands off the sharp corner it takes the place of. */
const offCorner = (degrees: number) => 1 / cos(45 - degrees / 2) - 1;

const SIDES = ['front', 'back'] as const;
type Side = (typeof SIDES)[number];
const OTHER: Readonly<Record<Side, Side>> = { front: 'back', back: 'front' };

/**
 * The form of a metric thread (ISO 68-1): sides at 30 degrees and a flat bottom, as SolidWorks' own
 * Thread draws it and as designers model it. On a shaft the top is an eighth of the pitch wide and the
 * bottom a quarter, in a hole the other way round. (What a die really cuts is round there, and a little
 * deeper.)
 */
export const metricForm = (diameter: number, pitch: number, inside: boolean): ThreadForm => ({
  core: diameter - (5 / 4) * TRIANGLE * pitch,
  crest: pitch / (inside ? 4 : 8),
  front: 30,
  back: 30,
  frontRound: 0,
  backRound: 0,
});

const formOf = (t: ThreadNumbers): ToldForm =>
  t.form ?? metricForm(t.diameter, t.pitch, t.hole !== undefined);

/** Everything that follows from the numbers, the same for a shaft and a hole: told as heights over the groove's bottom. */
interface Measured {
  form: ToldForm;
  inside: boolean;
  slant: number;
  /** How high the ridge is by its numbers, and from the bottom to the surface that is really there. */
  high: number;
  deep: number;
  /** The groove's bottom: what the pitch leaves once the ridge has its top and its two sides. */
  flat: number;
  uses: Record<Side, number>;
  rootAt: number;
  surfaceAt: number;
  /** How wide the groove and the ridge are at the surface. */
  wide: number;
  top: number;
  radii: Record<Side, number>;
  /** Whether its two sharp sides meet in a point, or else its two arcs, with no flat between them. */
  isPoint: boolean;
  meets: boolean;
  /** Whether both radii gave way for that, and not only one. */
  isShared?: true;
  /** By which rule a radius that isn't told got its size. */
  rule?: number;
}

/** `like`: the same groove before a size changed a little. What was made to fit there is made to fit here. */
function measured(t: ThreadNumbers, like?: ThreadNumbers): Measured {
  const was = like && measured(like);
  const form = formOf(t);
  const inside = t.hole !== undefined;
  const slant = tan(form.front) + tan(form.back);
  const high = (t.diameter - form.core) / 2;
  const left = t.pitch - form.crest - high * slant;
  const isSharp = !form.frontRound && !form.backRound;
  // Two sharp sides that all but meet at the bottom do meet there: no sliver of a flat is left.
  const isPoint = was ? was.isPoint : isSharp && Math.abs(left) < LEAST_FLAT;
  const flat = isPoint ? 0 : left;
  const uses = { front: used(form.front), back: used(form.back) };
  const rootAt = (inside ? t.diameter : form.core) / 2;
  const surfaceAt = (t.hole ?? t.diameter) / 2;
  const deep = inside ? rootAt - surfaceAt : surfaceAt - rootAt;
  const wide = flat + deep * slant;
  const m = { form, inside, slant, high, flat, isPoint, uses, rootAt, surfaceAt, deep, wide, top: t.pitch - wide }; // prettier-ignore

  let rule = was?.rule;
  const told = { front: form.frontRound, back: form.backRound };
  const asked = { front: told.front ?? 0, back: told.back ?? 0 };
  for (const side of SIDES) {
    const other = told[OTHER[side]];
    if (told[side] !== undefined || other === undefined) continue;
    // As much as there is room for beside the other arc. Or less: it is no larger than that one, nor so large
    // that it eats up the side it is at the foot of. Then a flat is left that can be seen, and no sliver.
    const room = (flat - other * uses[OTHER[side]]) / uses[side];
    const ways = [room, other, (0.9 * deep) / (1 - sin(form[side])), room - (1.001 * LEAST_FLAT) / uses[side]]; // prettier-ignore
    rule ??= room <= Math.min(other, ways[2]!) ? 0 : ways.indexOf(Math.min(...ways));
    // A rounding that is hardly there would be a sliver as well.
    const isThere = was ? was.radii[side] > 0 : ways[rule]! >= LEAST_FLAT;
    asked[side] = isThere ? ways[rule]! : 0;
  }
  // Numbers on a drawing are rounded: radii that are a hair too large for the bottom, or leave a sliver
  // of flat between them, become ones that just fit. The standard's own HA 1.5 and HA 2.0 are such.
  const need = asked.front * uses.front + asked.back * uses.back;
  const gap = flat - need;
  const touch = need > 0 && Math.abs(gap) <= NEAR;
  if (need > 0 && flat > 0 && (was ? was.meets : gap < LEAST_FLAT) && !touch) {
    const move = (side: Side, by: number) => Math.abs(by) * offCorner(form[side]);
    // At the steeper side the least change does it, and the radius of the other side stays as told.
    const steeper = uses.front > uses.back ? 'front' : 'back';
    const by = gap / uses[steeper];
    const isAlike = asked.front === asked.back;
    if (asked[steeper] > 0 && !isAlike && (was ? !was.isShared : move(steeper, by) < UNSEEN)) {
      return { ...m, radii: { ...asked, [steeper]: asked[steeper] + by }, meets: true, rule };
    }
    const share = flat / need;
    const moved = Math.max(...SIDES.map((side) => move(side, asked[side] * (1 - share))));
    if (was || moved <= NEAR_ENOUGH) {
      const radii = { front: asked.front * share, back: asked.back * share };
      return { ...m, radii, meets: true, isShared: true, rule };
    }
  }
  return { ...m, radii: asked, meets: touch, rule };
}

// ----- When it can't be made

const mm = (v: number) => String(Math.round(v * 100) / 100);
const up = (v: number) => Math.ceil(v * 100 - 1e-7) / 100;
const down = (v: number) => Math.floor(v * 100 + 1e-7) / 100;

/** The numbers a thread is told by. */
export type ThreadNumberName = 'pitch' | keyof ThreadForm;
interface Way {
  say: string;
  numbers: ThreadNumbers;
  /** Which of its numbers would be others. */
  changes: ThreadNumberName[];
}
/** What stops these numbers from being a thread, in words, and what would do instead. */
export interface ThreadFault {
  code: 'core' | 'side' | 'crest' | 'no_room' | 'foot' | 'surface' | 'root';
  say: string;
  /** Numbers that can really be made, changed as little as it takes, each in words. */
  instead: Way[];
}

/**
 * What is wrong with these numbers, if anything. Where a change runs into something else, what mends
 * that comes with it, so everything that is offered can be made.
 */
export function threadFault(t: ThreadNumbers, further = 2): ThreadFault | null {
  const fault = wrongWith(t);
  if (!fault) return null;
  return {
    ...fault,
    instead: fault.instead.flatMap((way) => {
      if (!wrongWith(way.numbers)) return [way];
      const more = further > 0 ? threadFault(way.numbers, further - 1)?.instead[0] : undefined;
      if (!more) return [];
      const changes = [...new Set([...way.changes, ...more.changes])];
      return [{ say: `${way.say} and ${more.say}`, numbers: more.numbers, changes }];
    }),
  };
}

function wrongWith(t: ThreadNumbers): ThreadFault | null {
  const m = measured(t);
  const { form, inside, uses } = m;
  const thinnest = t.form ? LEAST_CREST : LEAST_METRIC_CREST;
  const fault = (
    code: ThreadFault['code'],
    say: string,
    instead: (Way | false)[] = [],
  ): ThreadFault => ({ code, say, instead: instead.filter((w): w is Way => !!w) });
  const change = (say: string, by: Partial<ToldForm>, own: Partial<ThreadNumbers> = {}): Way => ({
    say,
    numbers: { ...t, ...own, form: { ...form, ...by } },
    changes: Object.keys({ ...own, ...by }) as ThreadNumberName[],
  });
  if (form.core >= t.diameter) {
    return fault('core', `The core (${mm(form.core)}) must be narrower than the thread (${mm(t.diameter)}).`); // prettier-ignore
  }
  const lean = [form.front, form.back].find((v) => !(v >= LEAST_LEAN && v <= MOST_LEAN));
  if (lean !== undefined) {
    return fault('side', `A side of the thread can't lean by ${mm(lean)}°. It is ${LEAST_LEAN} to ${MOST_LEAN}, measured from square to the axis.`); // prettier-ignore
  }
  const slanted: Side = form.front >= form.back ? 'front' : 'back';
  const isAlike = form.front === form.back;
  const looks = {
    [slanted]: isAlike ? 'one side' : 'the slanted side',
    [OTHER[slanted]]: isAlike ? 'one side' : 'the steep side',
  } as Record<Side, string>;
  if (form.crest < thinnest && !t.form) {
    // Nobody told the crest of a machine thread: it follows from the pitch.
    const pitch = up((thinnest * t.pitch) / form.crest);
    return fault('crest', `A pitch of ${mm(t.pitch)} is too fine for a thread: its ridges would come to an edge. It needs ${pitch} or more.`); // prettier-ignore
  }
  if (form.crest < thinnest) {
    return fault(
      'crest',
      `A crest of ${mm(form.crest)} is a knife's edge. It needs ${LEAST_CREST} or more.`,
      [
        // prettier-ignore
        change(`a crest of ${LEAST_CREST}`, { crest: LEAST_CREST }),
      ],
    );
  }
  if (m.flat < -NEAR) {
    // What would do leaves room for the rounding that is asked for too.
    const sides = m.high * m.slant;
    const rounding = m.radii.front * uses.front + m.radii.back * uses.back;
    const least = Math.atan((t.pitch - form.crest - rounding) / m.high - tan(form[OTHER[slanted]])) / RAD; // prettier-ignore
    const [pitch, core, crest] = [
      up(form.crest + sides + rounding),
      up(t.diameter - (2 * (t.pitch - form.crest - rounding)) / m.slant),
      down(t.pitch - sides - rounding),
    ];
    return fault(
      'no_room',
      `One turn of the thread doesn't fit into its pitch: its two sides take ${mm(sides)} and its crest ${mm(form.crest)}, together ${mm(sides + form.crest)}, and the pitch is ${mm(t.pitch)}.`,
      [
        m.slant > NEAR &&
          core < t.diameter &&
          !inside &&
          change(`a core of ${core} or more`, { core }),
        change(`a pitch of ${pitch} or more`, {}, { pitch }),
        crest >= LEAST_CREST && change(`a crest of ${crest} or less`, { crest }),
        least >= 0 &&
          change(`${looks[slanted]} at ${down(least)}° or less`, { [slanted]: down(least) }),
      ],
    );
  }
  if (t.pitch - m.flat < thinnest - NEAR) {
    const crest = up(LEAST_CREST - m.high * m.slant);
    return fault('foot', 'Nothing of the ridge is left at its foot.', [
      change(`a crest of ${crest} or more`, { crest }),
    ]);
  }
  // In a hole that is narrower than the thread's own core a screw jams.
  if (inside && form.core - 2 * m.surfaceAt > ROUNDED) {
    return fault('surface', `The hole (${mm(2 * m.surfaceAt)}) is too narrow for this thread: a screw would jam in it. It is ${mm(form.core)} wide or more.`); // prettier-ignore
  }
  if (m.deep <= NEAR) {
    return fault('surface', `The hole (${mm(2 * m.surfaceAt)}) is as wide as its thread (${mm(t.diameter)}): nothing would be cut.`); // prettier-ignore
  }
  if (m.top < thinnest - NEAR) {
    const reach = (t.pitch - thinnest - m.flat) / m.slant;
    return fault('surface', `The hole (${mm(2 * m.surfaceAt)}) is too narrow for this thread: its ridges would come to an edge. It is ${up(2 * (m.rootAt - reach))} wide or more.`); // prettier-ignore
  }

  // Higher than the ridge itself a rounding can't go.
  const tallest = { front: m.deep / (1 - sin(form.front)), back: m.deep / (1 - sin(form.back)) };
  /** The largest radius both sides can have: one arc from side to side, or two with a flat between. */
  const largest = Math.min(m.flat / (uses.front + uses.back), tallest.front, tallest.back);
  const need = { front: m.radii.front * uses.front, back: m.radii.back * uses.back };
  const over = need.front + need.back - m.flat;
  if (over > NEAR) {
    const beside = (side: Side): Way | false => {
      const other = OTHER[side];
      const left = down(Math.min((m.flat - need[side]) / uses[other], tallest[other]));
      const say = left > 0 ? `R${left} or less` : 'a sharp corner';
      return (
        need[side] > 0 &&
        left >= 0 &&
        change(`R${mm(m.radii[side])} at the foot of ${looks[side]} and ${say} at the other`, {
          [`${side}Round`]: m.radii[side],
          [`${other}Round`]: left,
        })
      );
    };
    const [core, pitch] = [up(form.core + (2 * over) / (m.slant || 1)), up(t.pitch + over)];
    return fault(
      'root',
      `The bottom of the groove is too narrow for its rounding: ${need.front && need.back ? 'the two root radii need' : 'the root radius needs'} ${mm(need.front + need.back)} of it, and the sides leave ${mm(m.flat)}.`,
      [
        // As the standards have it: the large radius under the slanted side, a small one under the steep.
        beside(slanted),
        change(`R${down(largest)} at both`, { frontRound: down(largest), backRound: down(largest) }), // prettier-ignore
        beside(OTHER[slanted]),
        !inside && core < t.diameter && change(`a core of ${core} or more`, { core }),
        change(`a pitch of ${pitch} or more`, {}, { pitch }),
      ],
    );
  }
  const high = SIDES.find((side) => m.radii[side] > tallest[side] + NEAR);
  if (high) {
    const most = down(tallest[high]);
    return fault(
      'root',
      `R${mm(m.radii[high])} is too large for a groove ${mm(m.deep)} deep: it would reach over the top of the ridge.`,
      [
        // prettier-ignore
        change(`R${most} or less at the foot of ${looks[high]}`, { [`${high}Round`]: most }),
      ],
    );
  }
  return null;
}

/** The form with both radii as they come out. */
export function solvedForm(told: ThreadNumbers & { form: ToldForm }): ThreadForm {
  const { radii } = measured(told);
  return { ...told.form, frontRound: radii.front, backRound: radii.back };
}

// ----- The outline

export interface Groove {
  /**
   * From its mouth on the side nearer the start, down, along the bottom and up to the mouth on the other
   * side. It is open there: `past` says how far its sides may go on beyond the surface.
   */
  pieces: OutlinePiece[];
  /** How far its mouth reaches to either side of 0, at the surface. */
  mouth: number;
  /** How far from the axis the surface is that it is cut into, and its bottom. */
  surface: number;
  bottom: number;
  /** How far beyond the surface its sides go on, leaning as they do, so that a cut goes through it and doesn't end in it. */
  past: number;
  /** Where its sides are there: how far along, on the side nearer the start and on the other. */
  beyond: [number, number];
  /** How far it gets to either side at its widest: a side that leans back does so at the bottom. */
  reach: [number, number];
  /** How far before a wall it stops: a tenth of a pitch, or more where a side leans on beyond the surface. */
  clear: number;
  /** How far it winds on where it runs out or is cut off flush, over and above its own half: a twentieth of a pitch. */
  runsOn: number;
}

/**
 * The groove of a thread. `like`: the same thread before a size changed a little: then the groove stays
 * the same lines and arcs.
 */
export function grooveOf(t: ThreadNumbers, like?: ThreadNumbers): Groove {
  const m = measured(t, like);
  const { form, radii, flat, deep, rootAt, surfaceAt } = m;
  const middle = (deep * (tan(form.front) - tan(form.back))) / 2;
  /** From how far along the bottom, 0 its middle, and how high over it. */
  const at = (x: number, y: number): Place => [x - middle, rootAt + (m.inside ? -y : y)];
  /** A wall of the groove: `way` is -1 for the one nearer the start, which is the back of a ridge. */
  const wall = (side: Side, way: 1 | -1) => {
    const [r, leans] = [radii[side], form[side]];
    const x = way * (flat / 2 - r * used(leans));
    /** A place on its rounding, by how far it has turned up from the bottom. */
    const turned = (by: number) => at(x + way * r * sin(by), r * (1 - cos(by)));
    return {
      top: (y: number) => at(way * (flat / 2 + y * tan(leans)), y),
      side: r > 0 ? turned(90 - leans) : at(way * (flat / 2), 0),
      through: turned((90 - leans) / 2),
      bottom: r > 0 ? turned(0) : at(way * (flat / 2), 0),
      isRound: r > 0,
    };
  };
  const [back, front] = [wall('back', -1), wall('front', 1)];
  // Where its two sides or its two arcs meet it is one place, also in its last digit.
  const isOne = m.meets || m.isPoint;
  if (isOne) front.bottom = back.bottom;
  const pieces: OutlinePiece[] = [
    { line: [back.top(deep), back.side] },
    ...(back.isRound ? [{ arc: [back.side, back.through, back.bottom] as [Place, Place, Place] }] : []), // prettier-ignore
    ...(isOne ? [] : [{ line: [back.bottom, front.bottom] as [Place, Place] }]),
    ...(front.isRound ? [{ arc: [front.bottom, front.through, front.side] as [Place, Place, Place] }] : []), // prettier-ignore
    { line: [front.side, front.top(deep)] },
  ];
  // Not so far that one turn meets the next.
  const past = Math.min(0.1 * t.pitch, m.slant > NEAR ? (PAST_THE_RIDGE * m.top) / m.slant : Infinity); // prettier-ignore
  const mouth = m.wide / 2;
  const beyond: [number, number] = [back.top(deep + past)[0], front.top(deep + past)[0]];
  return {
    pieces,
    mouth,
    surface: surfaceAt,
    bottom: rootAt,
    past,
    beyond,
    reach: [Math.max(mouth, flat / 2 + middle), Math.max(mouth, flat / 2 - middle)],
    clear: Math.max(t.pitch / 10, Math.max(-beyond[0], beyond[1]) - mouth + CLEAR),
    runsOn: t.pitch / 20,
  };
}

/**
 * The same groove as it is seen from its other end. A hole can be told from its floor, and its thread goes in from
 * where it opens. Which of its sides is steep is told by a direction of the part, so the two change places.
 */
export function otherWayRound(groove: Groove): Groove {
  const { pieces, beyond, reach } = groove;
  const at = ([along, out]: Place): Place => [-along + 0, out];
  const turned = (piece: OutlinePiece): OutlinePiece => {
    if ('line' in piece) return { line: [at(piece.line[1]), at(piece.line[0])] };
    if ('arc' in piece) return { arc: [at(piece.arc[2]), at(piece.arc[1]), at(piece.arc[0])] };
    return piece;
  };
  return {
    ...groove,
    pieces: pieces.map(turned).reverse(),
    beyond: [-beyond[1], -beyond[0]],
    reach: [reach[1], reach[0]],
  };
}

/** The groove closed over its mouth, beyond the surface: what is swept, in both programs. */
export function closedGroove({ pieces, past, beyond, surface, bottom }: Groove): OutlinePiece[] {
  const out = surface + Math.sign(surface - bottom) * past;
  const [from, to]: [Place, Place] = [
    [beyond[0], out],
    [beyond[1], out],
  ];
  const [first, last] = [pieces[0], pieces.at(-1)] as { line: [Place, Place] }[];
  return [
    { line: [from, first!.line[1]] },
    ...pieces.slice(1, -1),
    { line: [last!.line[0], to] },
    { line: [to, from] },
  ];
}

/**
 * What a thread takes away for each millimetre along its axis, exactly: where all of its way is through
 * solid material, however many ridges run side by side.
 */
export function takenPerMm(t: ThreadNumbers): number {
  const { slant, flat, rootAt, deep, radii, form, inside } = measured(t);
  // As if its corners were sharp: how much it is, and how much times how high over the bottom.
  let area = flat * deep + (slant * deep ** 2) / 2;
  let high = (flat * deep ** 2) / 2 + (slant * deep ** 3) / 3;
  // Less what each rounding leaves standing in its corner.
  for (const side of SIDES) {
    const [r, leans] = [radii[side], form[side]];
    const half = (45 - leans / 2) * RAD;
    area -= r ** 2 * (Math.tan(half) - half);
    high -= r ** 3 * ((Math.tan(half) * (3 - sin(leans))) / 6 - half + cos(leans) / 3);
  }
  return (2 * Math.PI * (area * rootAt + (inside ? -1 : 1) * high)) / t.pitch;
}
