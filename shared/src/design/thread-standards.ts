/**
 * What the standards say of threads (docs/threads.md): the metric ones, by how wide they are
 * and how far apart their ridges stand, what is drilled for them, and the threads of bone screws.
 */

/** The metric threads there are, up to 64 wide (ISO 261, table 2): how wide, and the coarsest pitch each has. */
export const METRIC: readonly (readonly [number, number])[] = [
  [1, 0.25],
  [1.1, 0.25],
  [1.2, 0.25],
  [1.4, 0.3],
  [1.6, 0.35],
  [1.8, 0.35],
  [2, 0.4],
  [2.2, 0.45],
  [2.5, 0.45],
  [3, 0.5],
  [3.5, 0.6],
  [4, 0.7],
  [4.5, 0.75],
  [5, 0.8],
  [5.5, 0.5],
  [6, 1],
  [7, 1],
  [8, 1.25],
  [9, 1.25],
  [10, 1.5],
  [11, 1.5],
  [12, 1.75],
  [14, 2],
  [15, 1.5],
  [16, 2],
  [17, 1.5],
  [18, 2.5],
  [20, 2.5],
  [22, 2.5],
  [24, 3],
  [25, 2],
  [26, 1.5],
  [27, 3],
  [28, 2],
  [30, 3.5],
  [32, 2],
  [33, 3.5],
  [35, 1.5],
  [36, 4],
  [38, 1.5],
  [39, 4],
  [40, 3],
  [42, 4.5],
  [45, 4.5],
  [48, 5],
  [50, 3],
  [52, 5],
  [55, 4],
  [56, 5.5],
  [58, 4],
  [60, 5.5],
  [62, 4],
  [64, 6],
];
export const PITCHES: readonly number[] = [
  0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.6, 0.7, 0.75, 0.8, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4,
  4.5, 5, 5.5, 6,
];

/** The inch threads of one size: how wide it is in inches, and how many turns an inch has, coarse and fine. */
const inches = (size: string, wide: number, ...turns: number[]) =>
  turns.map((n) => [`${size}-${n}`, Math.round(wide * 25_400) / 1000, 25.4 / n] as const);
/**
 * The inch threads there are up to an inch (ASME B1.1, UNC and UNF): what each is called, how wide, and its pitch, in
 * millimetres. They have the form of the metric ones.
 */
export const INCH: readonly (readonly [string, number, number])[] = [
  ...inches('0', 0.06, 80),
  ...inches('1', 0.073, 64, 72),
  ...inches('2', 0.086, 56, 64),
  ...inches('3', 0.099, 48, 56),
  ...inches('4', 0.112, 40, 48),
  ...inches('5', 0.125, 40, 44),
  ...inches('6', 0.138, 32, 40),
  ...inches('8', 0.164, 32, 36),
  ...inches('10', 0.19, 24, 32),
  ...inches('12', 0.216, 24, 28),
  ...inches('1/4', 1 / 4, 20, 28),
  ...inches('5/16', 5 / 16, 18, 24),
  ...inches('3/8', 3 / 8, 16, 24),
  ...inches('7/16', 7 / 16, 14, 20),
  ...inches('1/2', 1 / 2, 13, 20),
  ...inches('9/16', 9 / 16, 12, 18),
  ...inches('5/8', 5 / 8, 11, 18),
  ...inches('3/4', 3 / 4, 10, 16),
  ...inches('7/8', 7 / 8, 9, 14),
  ...inches('1', 1, 8, 12),
];

const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;
/** An inch size is told in rounded millimetres. */
const ROUNDED = 0.011;
const close = (a: number, b: number) => Math.abs(a - b) < ROUNDED;

/** Whether there is a metric thread of this width and pitch, which then has a name: M4 × 0.7. */
export const isMetric = ({ diameter, pitch }: { diameter: number; pitch: number }): boolean =>
  PITCHES.some((p) => same(p, pitch)) &&
  METRIC.some(([wide, coarse]) => same(wide, diameter) && pitch <= coarse + 1e-6);

/** A machine thread there is, by its name. */
export interface MachineThread {
  name: string;
  diameter: number;
  pitch: number;
}
const metric = (diameter: number, coarse: number): MachineThread[] =>
  PITCHES.filter((p) => p <= coarse).map((pitch) => ({ name: `M${diameter} × ${pitch}`, diameter, pitch })); // prettier-ignore
const MACHINE: readonly MachineThread[] = [
  ...METRIC.flatMap(([diameter, coarse]) => metric(diameter, coarse)),
  ...INCH.map(([name, diameter, pitch]) => ({ name, diameter, pitch })),
];

/**
 * The machine thread that has these numbers; undefined where there is none. One that is told goes by just its own:
 * M2.2 × 0.45 is no 2-56, though it nearly is. For one that is `measured` on a part it is the nearest there is: its
 * shaft may be turned a little small, or its hole be a little large (`within`, a share of its width).
 */
export function machineThread(
  { diameter, pitch }: { diameter: number; pitch: number },
  measured?: { inside: boolean; within: number },
): MachineThread | undefined {
  if (!measured) {
    return MACHINE.find((m) => {
      const isAs = m.name.startsWith('M') ? same : close;
      return isAs(m.diameter, diameter) && isAs(m.pitch, pitch);
    });
  }
  const { inside, within } = measured;
  const off = (m: MachineThread) => (inside ? diameter - m.diameter : m.diameter - diameter);
  const isNear = (m: MachineThread) =>
    off(m) > -ROUNDED && off(m) < within * m.diameter && Math.abs(m.pitch - pitch) < 0.01 * m.pitch;
  return MACHINE.filter(isNear).sort((a, b) => Math.abs(off(a)) - Math.abs(off(b)))[0];
}

/**
 * How a text names an inch thread: `#8-32`, or `1/4"-20 UNC`. M8-32 is none, but an M8 that is 32 long, and nor is a
 * range, such as 10-32 mm. “Holes 1-8” neither: a size of 0 or 1 has to say in some way that it is one.
 */
const NAMED: readonly (readonly [RegExp, (typeof INCH)[number]])[] = INCH.map((thread) => {
  const [size, turns] = thread[0].split('-') as [string, string];
  const [mark, dash] = ['\\s?(?:["”″]|in(?:ch)?\\b)', '\\s?[-–]\\s?'];
  const plain = `${size}(?:${mark})?${dash}${turns}`;
  const told = /^[01]$/.test(size)
    ? `(?:(?<=(?:#|\\bno\\.)\\s?)${plain}|${size}${mark}${dash}${turns}|${plain}(?=\\s?UN[REJ]?[CFS]?\\b))`
    : plain;
  return [
    new RegExp(`(?<![\\d/.,]|\\d[-–]|m\\s?)${told}(?!\\d|[.,]\\d|\\s?(?:mm|cm|deg|°))`, 'i'),
    thread,
  ];
});
/** The inch threads that a text names. */
export const inchThreadsIn = (text: string): typeof INCH =>
  NAMED.filter(([named]) => named.test(text)).map(([, thread]) => thread);

/** Whether a number, told to a hundredth, is how wide one of these threads is, or its pitch: 6.35 and 1.27 for 1/4-20. */
export const isOfInchThread = (threads: typeof INCH, n: number): boolean =>
  threads.some(([, ...own]) => own.some((v) => Math.abs(v - n) < 0.006));

/** The coarsest pitch a machine thread this wide can have, metric or inch: that of its own width, or of the next one there is. */
export function coarsestPitch(diameter: number): number {
  const all = [...METRIC, ...INCH.map(([, wide, pitch]) => [wide, pitch] as const)];
  const wider = all.map(([wide]) => wide).filter((wide) => wide >= diameter - ROUNDED);
  if (wider.length === 0) return PITCHES.at(-1)!;
  const next = Math.max(Math.min(...wider), diameter + ROUNDED);
  // A width of the second choice, such as 15, has only a fine pitch of its own: its neighbours tell.
  const beside = all.filter(([wide]) => wide <= next && wide >= 0.8 * diameter);
  return Math.max(...beside.map(([, pitch]) => pitch));
}

/**
 * Whether a thread is coarser than any machine thread of its width, as a bone screw's is: then somebody has to tell its
 * form. By no more than people round it isn't: 0.794 is told for the 25.4/32 of an 8-32.
 */
export const needsForm = ({ diameter, pitch }: { diameter: number; pitch: number }): boolean =>
  pitch > coarsestPitch(diameter) + ROUNDED;

/** ISO 2901, table 2: how far the top of a trapezoid thread stays off the bottom of its counterpart, up to each pitch. */
const TRAPEZOID_CLEARANCE: readonly (readonly [number, number])[] = [
  [1.5, 0.15],
  [5, 0.25],
  [12, 0.5],
  [Infinity, 1],
];
/** How wide a trapezoid screw is over the bottom of its groove (ISO 2904): Tr 8 × 1.5 has 6.2, and the hole of its nut 6.5. */
export const trapezoidCore = (diameter: number, pitch: number): number =>
  diameter - pitch - 2 * TRAPEZOID_CLEARANCE.find(([upTo]) => pitch <= upTo)![1];

/** How high the full triangle of a 60 degree thread is, for a pitch of 1. */
export const TRIANGLE = Math.sqrt(3) / 2;

/** ISO 965-1, table 3: how much wider than its narrowest the hole of an ordinary thread (6H) may be, by pitch. */
const HOLE_TOLERANCE: readonly (readonly [number, number])[] = [
  [0.35, 0.1],
  [0.4, 0.112],
  [0.45, 0.125],
  [0.5, 0.14],
  [0.6, 0.16],
  [0.7, 0.18],
  [0.75, 0.19],
  [0.8, 0.2],
  [1, 0.236],
  [1.25, 0.265],
  [1.5, 0.3],
  [1.75, 0.335],
  [2, 0.375],
  [2.5, 0.45],
  [3, 0.5],
  [3.5, 0.56],
  [4, 0.6],
  [4.5, 0.67],
  [5, 0.71],
  [5.5, 0.75],
  [6, 0.8],
];

/** How wide the hole of a metric thread is: as it is drilled, and from where to where it may be (6H). */
export function drillsFor(diameter: number, pitch: number) {
  const least = diameter - (5 / 4) * TRIANGLE * pitch;
  // The standard's own formula, for a pitch that its table doesn't have.
  const more = pitch < 1 ? 0.433 * pitch - 0.19 * pitch ** 1.22 : 0.23 * pitch ** 0.7;
  const by = HOLE_TOLERANCE.find(([p]) => same(p, pitch))?.[1] ?? more;
  return { usual: diameter - pitch, least, most: least + by };
}

/** A thread of a bone screw, with all its numbers. */
export interface BoneThread {
  name: string;
  standard: 'ISO 5835' | 'ISO 9268';
  diameter: number;
  pitch: number;
  core: number;
  crest: number;
  /** How far the side that looks at the tip leans, and the one that looks at the head. */
  front: number;
  back: number;
  /** The radius at the foot of each; the second standard names none. */
  frontRound?: number;
  backRound?: number;
}

/**
 * The bone threads of the standards: ISO 5835:1991, tables 2 and 4 (HA for hard bone, HB for spongy),
 * and ISO 9268:1988, tables 3 and 5 (HC and HD). All are the largest the standard allows.
 */
export const BONE_THREADS: readonly BoneThread[] = (
  [
    // diameter, core, crest, pitch, radius at the front and at the back, lean of the front and of the back
    ['HA 1.5', 1.5, 1.1, 0.1, 0.5, 0.3, 0.1, 35, 3],
    ['HA 2.0', 2, 1.3, 0.1, 0.6, 0.4, 0.1, 35, 3],
    ['HA 2.7', 2.7, 1.9, 0.1, 1, 0.6, 0.2, 35, 3],
    ['HA 3.5', 3.5, 2.4, 0.1, 1.25, 0.8, 0.2, 35, 3],
    ['HA 4.0', 4, 2.9, 0.1, 1.5, 0.8, 0.2, 35, 3],
    ['HA 4.5', 4.5, 3, 0.1, 1.75, 1, 0.3, 35, 3],
    ['HA 5.0', 5, 3.5, 0.1, 1.75, 1, 0.3, 35, 3],
    ['HB 4.0', 4, 1.9, 0.1, 1.75, 0.8, 0.3, 25, 5],
    ['HB 6.5', 6.5, 3, 0.2, 2.75, 1.2, 0.8, 25, 5],
    ['HC 2.9', 2.9, 2.18, 0.1, 1.06, null, null, 30, 30],
    ['HC 3.5', 3.53, 2.64, 0.1, 1.27, null, null, 30, 30],
    ['HC 3.9', 3.91, 2.92, 0.1, 1.27, null, null, 30, 30],
    ['HC 4.2', 4.22, 3.25, 0.1, 1.27, null, null, 30, 30],
    ['HD 4.0', 4, 2.92, 0.1, 1.59, null, null, 45, 10],
    ['HD 4.5', 4.5, 2.92, 0.1, 2.18, null, null, 45, 10],
  ] as const
).map(([name, diameter, core, crest, pitch, frontRound, backRound, front, back]) => ({
  name,
  standard: /^H[AB]/.test(name) ? 'ISO 5835' : 'ISO 9268',
  diameter,
  pitch,
  core,
  crest,
  front,
  back,
  ...(frontRound !== null && { frontRound }),
  ...(backRound !== null && { backRound }),
}));

/** Which screws have the threads of each family, as designers name them. */
const FAMILIES: Readonly<Record<string, string>> = {
  HA: 'HA (cortical screws)',
  HB: 'HB (cancellous screws)',
  HC: 'HC',
  HD: 'HD',
};

/** All of them in words, for the assistant: what it remembers of a standard by itself is not to be relied on. */
export const boneThreadsInWords = (): string =>
  [
    'width: pitch, core, crest, radius at the foot of the slanted and of the steep side',
    ...Object.entries(FAMILIES).map(([letters, family]) => {
      const own = BONE_THREADS.filter((t) => t.name.startsWith(letters));
      const rows = own.map(({ diameter, pitch, core, crest, frontRound, backRound }) =>
        [`${diameter}: ${pitch}`, core, crest, frontRound, backRound]
          .filter((n) => n !== undefined)
          .join(', '),
      );
      return `${family}, slanted ${own[0]!.front} and steep ${own[0]!.back}: ${rows.join('; ')}`;
    }),
  ].join('. ');

/** The standard bone thread that is this wide with this pitch, or as good as; undefined when there is none. */
export function boneThread(diameter: number, pitch: number): BoneThread | undefined {
  const off = (t: BoneThread) => Math.abs(t.diameter - diameter) + Math.abs(t.pitch - pitch);
  const [nearest] = [...BONE_THREADS].sort((a, b) => off(a) - off(b));
  return nearest && Math.abs(nearest.diameter - diameter) < 0.05 && Math.abs(nearest.pitch - pitch) < 0.03 // prettier-ignore
    ? nearest
    : undefined;
}
