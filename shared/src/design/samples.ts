import { threadsCut, type BuiltFacts, type DesignFacts } from './compare';
import { SAMPLE_THREADS, type ChangedPart } from './sample-threads';
import { DesignRecipe } from './steps';

export type { ChangedPart };

/**
 * Made-up parts, no company's design (AGENTS rule 4). Between them they use every kind of step, and have
 * threads of every kind: so the tests build them, and the add-in's self-test builds them in SolidWorks
 * and compares.
 */
export interface SampleDesign {
  key: string;
  name: string;
  recipe: DesignRecipe;
  /** What COAL's own build measures (checked by the builder's test): SolidWorks must agree. */
  facts: BuiltFacts & Pick<DesignFacts, 'volumes' | 'centres' | 'threads'>;
  /** The self-test tries every way of cutting its threads in SolidWorks, and not only the first that is right. */
  everyWay?: true;
  /**
   * Sizes that the self-test changes in the finished part, one at a time, with what COAL's own build of
   * that part holds and where its middle is: whether its steps and its threads follow them. By so much that one
   * that stays behind is noticed, since a thousandth of the part and half a percent of its threads are let pass,
   * and what that moves its middle. The add-in's rehearsal of the self-test holds each of them to that.
   */
  changes?: ({ size: string; to: number } & ChangedPart)[];
}

const given = (name: string, value: number, unit: 'mm' | 'deg' | 'count' = 'mm') => ({
  name,
  value,
  unit,
  source: 'given' as const,
});

const sample = (
  key: string,
  name: string,
  [x, y, z]: [number, number, number],
  /** How much each step adds or takes away. */
  volumes: number[],
  /** Where: the middle of it. */
  centres: ([number, number, number] | null)[],
  recipe: unknown,
  /** What the self-test does beside building it: try every way of cutting its threads, and change these sizes. */
  test: { everyWay?: true; changes?: readonly (readonly [size: string, to: number])[] } = {},
): SampleDesign => {
  // Its threads, and what it holds with a size changed, are as COAL's own build has them: that is long.
  const { threads, changed } = SAMPLE_THREADS[key] ?? {};
  const cut = threadsCut({ threads }).reduce((sum, t) => sum + t.volume, 0);
  const changes = (test.changes ?? []).map(([size, to]) => ({
    size,
    to,
    ...(changed?.[`${size} ${to}`] ?? { volumeMm3: 0, middle: [0, 0, 0] }),
  }));
  return {
    key,
    name,
    recipe: DesignRecipe.parse(recipe),
    facts: {
      sizeMm: { x, y, z },
      volumeMm3: volumes.reduce((sum, v) => sum + v, cut),
      volumes,
      centres,
      ...(threads && { threads }),
    },
    ...(test.everyWay && { everyWay: true }),
    ...(changes.length > 0 && { changes }),
  };
};

/** The form of a bone thread, by the sizes that each screw here has for it. */
const boneForm = (steepFaces: string) => ({
  core: '=Core',
  crest: '=Crest',
  slanted: '=Slanted side',
  steep: '=Steep side',
  steepFaces,
  slantedRound: '=Root radius',
  steepRound: '=Steep radius',
});

export const SAMPLE_DESIGNS: readonly SampleDesign[] = [
  sample(
    'plate',
    'Plain plate',
    [60, 12, 3],
    [2160, -28.86, -86.59],
    [
      [0, 0, 1.5],
      [-18, 0, 1.5],
      [6, 0, 1.5],
    ],
    {
      sizes: [
        given('Length', 60),
        given('Width', 12),
        given('Thickness', 3),
        given('Hole', 3.5),
        given('Holes', 4, 'count'),
        given('Hole spacing', 12),
      ],
      steps: [
        {
          do: 'pull',
          name: 'Body',
          plane: 'XY',
          outline: { shape: 'rectangle', length: '=Length', width: '=Width' },
          from: 0,
          to: '=Thickness',
        },
        {
          do: 'hole',
          name: 'First hole',
          plane: 'XY',
          at: [['=-Hole spacing * (Holes - 1) / 2', 0]],
          from: '=Thickness',
          to: 0,
          diameter: '=Hole',
        },
        {
          do: 'repeat_row',
          name: 'Hole row',
          of: 'First hole',
          axis: 'X',
          spacing: '=Hole spacing',
          count: '=Holes',
        },
      ],
    },
  ),
  sample(
    'sleeve',
    'Sleeve with a window',
    [14, 14, 40],
    [2103.61, -67.95],
    [
      [0, 0, 16.45],
      [0, 0, 25],
    ],
    {
      sizes: [
        given('Bore', 3.2),
        given('Tube', 8),
        given('Collar', 14),
        given('Collar height', 4),
        given('Height', 40),
        given('Window', 4),
        given('Window height', 25),
      ],
      steps: [
        {
          do: 'spin',
          name: 'Sleeve',
          plane: 'XZ',
          axis: 'Z',
          points: [
            ['=Bore/2', 0],
            ['=Collar/2', 0],
            ['=Collar/2', '=Collar height'],
            ['=Tube/2', '=Collar height'],
            ['=Tube/2', '=Height'],
            ['=Bore/2', '=Height'],
          ],
        },
        {
          do: 'cut',
          name: 'Window',
          plane: 'XZ',
          outline: { shape: 'circle', at: [0, '=Window height'], diameter: '=Window' },
          from: '=-Collar',
          to: '=Collar',
        },
      ],
    },
  ),
  sample(
    'sunk-plate',
    'Rounded plate with countersunk holes',
    [50, 14, 4],
    [2714.16, -67.94, -67.94, -178.27, -6.37],
    [
      [0, 0, 2],
      [17, 0, 2.4],
      [-17, 0, 2.4],
      [0, 0, 2],
      [0, 0, 0.11],
    ],
    {
      sizes: [
        given('Length', 50),
        given('Width', 14),
        given('Thickness', 4),
        given('End radius', 5),
        given('Hole', 4),
        given('Countersink', 7),
        given('Cone angle', 90, 'deg'),
        given('Edge distance', 8),
        given('Slot length', 12),
        given('Slot width', 4),
        given('Edge round', 0.5),
      ],
      steps: [
        {
          do: 'pull',
          name: 'Body',
          plane: 'XY',
          outline: {
            shape: 'rectangle',
            length: '=Length',
            width: '=Width',
            corner: '=End radius',
          },
          from: 0,
          to: '=Thickness',
        },
        {
          do: 'hole',
          name: 'End hole',
          plane: 'XY',
          at: [['=Length/2 - Edge distance', 0]],
          from: '=Thickness',
          to: 0,
          diameter: '=Hole',
          countersink: { diameter: '=Countersink', angle: '=Cone angle' },
        },
        { do: 'mirror', name: 'Other end', of: ['End hole'], plane: 'YZ' },
        {
          do: 'cut',
          name: 'Slot',
          plane: 'XY',
          outline: { shape: 'slot', length: '=Slot length', width: '=Slot width', along: 'X' },
          from: 0,
          to: '=Thickness',
        },
        {
          do: 'round',
          name: 'Back edge',
          edges: [{ pick: 'face', face: '-Z', which: 'outside' }],
          radius: '=Edge round',
        },
      ],
    },
    // Narrower: a wider cone ends inside its hole however deep it goes, and nobody could tell whether its depth went along.
    { changes: [['Cone angle', 60]] },
  ),
  sample(
    'knob',
    'Knob with a hub',
    [30, 30, 18],
    [7068.583, 904.779, -614.967, -70.686, -353.429, -31.416, -62.832, -182.212, -11.528],
    [
      [0, 0, 5],
      [0, 0, 14],
      [0, 0, 7.71],
      [11, 0, 5],
      [-2.2, 0, 5],
      [0, 8, 5],
      [-5.86, -2.43, 5],
      [0, 0, 5],
      [0, 0, 17.73],
    ],
    {
      sizes: [
        given('Knob', 30),
        given('Knob height', 10),
        given('Hub', 12),
        given('Hub height', 8),
        given('Shaft', 6),
        given('Rim hole', 3),
        given('Rim holes', 6, 'count'),
        given('Rim circle', 22),
        given('Stop hole', 2),
        given('Stops', 3, 'count'),
        given('Stop circle', 16),
        given('Stop angle', 150, 'deg'),
        given('Bolt head', 9),
        given('Bolt head depth', 3),
        given('Groove depth', 1),
        given('Groove width', 2),
        given('Bevel', 0.8),
      ],
      steps: [
        {
          do: 'pull',
          name: 'Knob',
          plane: 'XY',
          outline: { shape: 'circle', diameter: '=Knob' },
          from: 0,
          to: '=Knob height',
        },
        {
          do: 'pull',
          name: 'Hub',
          plane: 'XY',
          outline: { shape: 'circle', diameter: '=Hub' },
          from: '=Knob height',
          to: '=Knob height + Hub height',
        },
        {
          do: 'hole',
          name: 'Shaft hole',
          plane: 'XY',
          at: [[0, 0]],
          from: 0,
          to: '=Knob height + Hub height',
          diameter: '=Shaft',
          counterbore: { diameter: '=Bolt head', depth: '=Bolt head depth' },
        },
        {
          do: 'hole',
          name: 'Rim hole',
          plane: 'XY',
          at: [['=Rim circle/2', 0]],
          from: '=Knob height',
          to: 0,
          diameter: '=Rim hole',
        },
        { do: 'repeat_circle', name: 'Rim', of: 'Rim hole', axis: 'Z', count: '=Rim holes' },
        // Over a part of the circle SolidWorks counts from one to the next, and not all of the angle as it does all round.
        {
          do: 'hole',
          name: 'Stop hole',
          plane: 'XY',
          at: [[0, '=Stop circle/2']],
          from: 0,
          to: '=Knob height',
          diameter: '=Stop hole',
        },
        {
          do: 'repeat_circle',
          name: 'Stops',
          of: 'Stop hole',
          axis: 'Z',
          count: '=Stops',
          angle: '=Stop angle',
        },
        {
          do: 'groove',
          name: 'Grip',
          plane: 'XZ',
          axis: 'Z',
          points: [
            ['=Knob/2 - Groove depth', '=Knob height/2 - Groove width/2'],
            ['=Knob/2 + Groove depth', '=Knob height/2 - Groove width/2'],
            ['=Knob/2 + Groove depth', '=Knob height/2 + Groove width/2'],
            ['=Knob/2 - Groove depth', '=Knob height/2 + Groove width/2'],
          ],
        },
        {
          do: 'bevel',
          name: 'Hub edge',
          edges: [{ pick: 'face', face: '+Z', which: 'outside' }],
          size: '=Bevel',
        },
      ],
    },
    { changes: [['Stops', 5]] },
  ),
  sample(
    'bracket',
    'Angle bracket',
    [25, 18, 25],
    [3312, -63.62, -21.46, -3.8],
    [
      [7.71, 0, 7.71],
      [2, 0, 16],
      [3.68, 0, 12.5],
      [2, 0, 16],
    ],
    {
      sizes: [
        given('Leg', 25),
        given('Wall', 4),
        given('Depth', 18),
        given('Hole', 4.5),
        given('Hole height', 16),
        given('Corner', 1),
        given('Hole bevel', 0.5),
      ],
      steps: [
        {
          do: 'pull',
          name: 'Angle',
          plane: 'XZ',
          outline: {
            shape: 'points',
            points: [
              [0, 0],
              ['=Leg', 0],
              ['=Leg', '=Wall'],
              ['=Wall', '=Wall'],
              ['=Wall', '=Leg'],
              [0, '=Leg'],
            ],
          },
          from: '=-Depth/2',
          to: '=Depth/2',
        },
        {
          do: 'hole',
          name: 'Wall hole',
          plane: 'YZ',
          at: [[0, '=Hole height']],
          from: '=Wall',
          to: 0,
          diameter: '=Hole',
        },
        {
          do: 'round',
          name: 'Upright corners',
          edges: [{ pick: 'along', axis: 'Z' }],
          radius: '=Corner',
        },
        {
          do: 'bevel',
          name: 'Hole edges',
          edges: [{ pick: 'circles', diameter: '=Hole' }],
          size: '=Hole bevel',
        },
      ],
    },
  ),
  sample(
    'curved-cage',
    'Curved cage',
    [30, 9, 13.4],
    [2815.36, -416.62, -416.62, -7.88, -4.51, -20.85, -25.36],
    [
      [0, 0, 1.29],
      [-6.49, 0, 1.13],
      [6.49, 0, 1.13],
      [0, 0, 1.54],
      [0, 4.26, 0],
      [0, 4.26, 0.59],
      [0, -4.26, 0.48],
    ],
    {
      sizes: [
        given('Length', 30),
        given('Width', 11),
        given('Height', 9),
        given('Bend radius', 20),
        given('Wall', 2.5),
        given('Window length', 9),
        given('Window shift', 6.5),
        given('Edge round', 0.5),
        given('Tooth pitch', 2),
        given('Tooth width', 1.2),
        given('Tooth depth', 0.7),
        given('Teeth', 9, 'count'),
      ],
      steps: [
        {
          do: 'pull',
          name: 'Body',
          plane: 'XZ',
          outline: {
            shape: 'band',
            radius: '=Bend radius',
            bulges: '-Z',
            width: '=Width',
            length: '=Length',
          },
          from: '=-Height/2',
          to: '=Height/2',
        },
        {
          do: 'cut',
          name: 'Left window',
          plane: 'XZ',
          outline: {
            shape: 'band',
            radius: '=Bend radius',
            bulges: '-Z',
            width: '=Width - 2 * Wall',
            length: '=Window length',
            along: '=-Window shift',
          },
          from: '=-Height/2',
          to: '=Height/2',
        },
        { do: 'mirror', name: 'Right window', of: ['Left window'], plane: 'YZ' },
        {
          do: 'round',
          name: 'Outer edges',
          edges: [
            { pick: 'face', face: '+Y', which: 'outside' },
            { pick: 'face', face: '-Y', which: 'outside' },
          ],
          radius: '=Edge round',
        },
        {
          do: 'cut',
          name: 'Tooth',
          plane: 'XY',
          outline: {
            shape: 'points',
            points: [
              ['=-Tooth width/2', '=Height/2'],
              ['=Tooth width/2', '=Height/2'],
              [0, '=Height/2 - Tooth depth'],
            ],
          },
          from: '=-Width',
          to: '=Width',
        },
        {
          do: 'repeat_curve',
          name: 'Teeth',
          of: 'Tooth',
          plane: 'XZ',
          radius: '=Bend radius',
          bulges: '-Z',
          spacing: '=Tooth pitch',
          count: '=Teeth',
        },
        { do: 'mirror', name: 'Teeth below', of: ['Teeth'], plane: 'XZ' },
      ],
    },
  ),
  sample(
    'stud',
    'Threaded stud',
    [30, 10, 10],
    [848.23, 150.8, -2.23, 0, -39.27],
    [[15, 0, 0], [1.5, 0, 0], [29.83, 0, 0], null, [4, 0, 0]],
    {
      sizes: [
        given('Thread', 6),
        given('Pitch', 1),
        given('Length', 30),
        given('Thread length', 18),
        given('Collar', 10),
        given('Collar thickness', 3),
        given('End bevel', 0.5),
        given('End thread', 3),
        given('End pitch', 0.5),
        given('End drill', 2.5),
        given('End depth', 8),
        given('End thread depth', 6),
      ],
      steps: [
        {
          do: 'pull',
          name: 'Shaft',
          plane: 'YZ',
          outline: { shape: 'circle', diameter: '=Thread' },
          from: 0,
          to: '=Length',
        },
        {
          do: 'pull',
          name: 'Collar',
          plane: 'YZ',
          outline: { shape: 'circle', diameter: '=Collar' },
          from: 0,
          to: '=Collar thickness',
        },
        {
          do: 'bevel',
          name: 'Shaft end',
          edges: [{ pick: 'face', face: '+X', which: 'outside' }],
          size: '=End bevel',
        },
        {
          do: 'thread',
          name: 'Outside thread',
          face: '+X',
          diameter: '=Thread',
          pitch: '=Pitch',
          length: '=Thread length',
        },
        {
          do: 'hole',
          name: 'Tapped hole',
          plane: 'YZ',
          at: [[0, 0]],
          from: 0,
          to: '=End depth',
          diameter: '=End drill',
          thread: { diameter: '=End thread', pitch: '=End pitch', depth: '=End thread depth' },
        },
      ],
    },
  ),
  // Every way a turned outline can curve: a ball, a hollow, a rounded corner, and a groove with a round bottom.
  sample(
    'ball-stud',
    'Stud with a ball head',
    [40, 10, 10],
    [1336.165, -25.42],
    [
      [17.442, 0, 0],
      [30, 0, 0],
    ],
    {
      sizes: [
        given('Ball', 10),
        given('Shaft', 6),
        given('Neck', 4),
        given('Neck length', 4),
        given('Length', 40),
        given('End round', 1),
        given('Groove place', 30),
        given('Groove width', 2),
      ],
      steps: [
        {
          do: 'spin',
          name: 'Stud',
          plane: 'XY',
          axis: 'X',
          points: [
            [0, 0],
            { through: ['=Ball/2', '=Ball/2'] },
            // Where the ball is as wide as the shaft.
            ['=Ball/2 + sqr(Ball*Ball - Shaft*Shaft)/2', '=Shaft/2'],
            { through: ['=Ball/2 + sqr(Ball*Ball - Shaft*Shaft)/2 + Neck length/2', '=Neck/2'] },
            ['=Ball/2 + sqr(Ball*Ball - Shaft*Shaft)/2 + Neck length', '=Shaft/2'],
            { at: ['=Length', '=Shaft/2'], round: '=End round' },
            ['=Length', 0],
          ],
        },
        {
          do: 'groove',
          name: 'Ring groove',
          plane: 'XY',
          axis: 'X',
          points: [
            ['=Groove place - Groove width/2', '=Shaft/2'],
            { through: ['=Groove place', '=Shaft/2 - Groove width/2'] },
            ['=Groove place + Groove width/2', '=Shaft/2'],
            ['=Groove place + Groove width/2', '=Shaft'],
            ['=Groove place - Groove width/2', '=Shaft'],
          ],
        },
      ],
    },
    // The middle of its ball stands straight under the place that the ball goes through. SolidWorks was asked for that by a name
    // once that it doesn't know: the ball stays as it is then, whatever its size says.
    { changes: [['Ball', 12]] },
  ),
  // A round part with every kind of size a drawing can give one: its drawing is the self-test's too.
  sample(
    'grip',
    'Turned grip',
    [48, 28, 28],
    [20039.172, -753.982, -18.576, -12.566],
    [
      [24.41, 0, 0],
      [40.5, 0, 0],
      [0.225, 0, 0],
      [47.833, 0, 0],
    ],
    {
      sizes: [
        given('Length', 48),
        given('Rim', 28),
        given('Rim thickness', 4),
        given('Neck', 18),
        given('Neck start', 9),
        given('Body', 24),
        given('Body start', 20),
        given('Bore', 8),
        given('Bore depth', 15),
        given('Rim edge', 1),
        given('End bevel', 0.5),
      ],
      steps: [
        {
          do: 'spin',
          name: 'Grip',
          plane: 'XY',
          axis: 'X',
          points: [
            [0, 0],
            [0, '=Rim/2'],
            ['=Rim thickness', '=Rim/2'],
            ['=Neck start', '=Neck/2'],
            ['=Body start', '=Neck/2'],
            ['=Body start', '=Body/2'],
            ['=Length', '=Body/2'],
            ['=Length', 0],
          ],
        },
        {
          do: 'hole',
          name: 'Bore',
          plane: 'YZ',
          at: [[0, 0]],
          from: '=Length',
          to: '=Length - Bore depth',
          diameter: '=Bore',
        },
        {
          do: 'round',
          name: 'Rim edge',
          edges: [{ pick: 'face', face: '-X', which: 'outside' }],
          radius: '=Rim edge',
        },
        {
          do: 'bevel',
          name: 'Body end',
          edges: [{ pick: 'face', face: '+X', which: 'all' }],
          size: '=End bevel',
        },
      ],
    },
  ),
  // At an angle, on each of the part's three planes: on two sides at once, with a seat that is as steep, and its mirror image.
  sample(
    'angled-plate',
    'Plate with screw seats at an angle',
    [40, 20, 6],
    [4800, -115.66, -115.66],
    [
      [0, 0, 3],
      [11.244, 0.644, 3.599],
      [-11.244, 0.644, 3.599],
    ],
    {
      sizes: [
        given('Length', 40),
        given('Width', 20),
        given('Thickness', 6),
        given('Screw hole', 4),
        given('Seat', 7.5),
        given('Seat cone', 90, 'deg'),
        given('Seats apart', 22),
        given('Angle up', 25, 'deg'),
        given('Angle out', 10, 'deg'),
      ],
      steps: [
        {
          do: 'pull',
          name: 'Body',
          plane: 'XY',
          outline: { shape: 'rectangle', length: '=Length', width: '=Width' },
          from: 0,
          to: '=Thickness',
        },
        {
          do: 'hole',
          name: 'Right seat',
          plane: 'XY',
          at: [['=Seats apart/2', 0]],
          from: '=Thickness',
          to: '=-Thickness',
          diameter: '=Screw hole',
          countersink: { diameter: '=Seat', angle: '=Seat cone' },
          tilt: [
            { toward: '+Y', by: '=Angle up' },
            { toward: '+X', by: '=Angle out' },
          ],
        },
        { do: 'mirror', name: 'Left seat', of: ['Right seat'], plane: 'YZ' },
      ],
    },
    {
      changes: [
        ['Angle up', 15],
        ['Angle out', 20],
      ],
    },
  ),
  // Turned about its own middle, where it crosses that of the nail. And copies that go round the nail's length: each of them
  // stands on another plane than the first.
  sample(
    'angled-nail',
    'Nail with a screw hole at an angle',
    [40, 9, 9],
    [2544.69, -221.411, -29.98, -59.966],
    [
      [0, 0, 0],
      [-10, 0, 0],
      [10.002, 0, 3.196],
      [10, 0, -1.598],
    ],
    {
      sizes: [
        given('Length', 40),
        given('Nail', 9),
        given('Screw hole', 5),
        given('Neck angle', 130, 'deg'),
        given('Mark', 4),
        given('Mark depth', 2.5),
        given('Marks', 3, 'count'),
      ],
      steps: [
        {
          do: 'pull',
          name: 'Nail',
          plane: 'YZ',
          outline: { shape: 'circle', diameter: '=Nail' },
          from: '=-Length/2',
          to: '=Length/2',
        },
        {
          do: 'hole',
          name: 'Neck screw hole',
          plane: 'XZ',
          at: [['=-Length/4', 0]],
          from: '=Nail',
          to: '=-Nail',
          hinge: 0,
          diameter: '=Screw hole',
          tilt: [{ toward: '-X', by: '=Neck angle - 90' }],
        },
        {
          do: 'hole',
          name: 'First mark',
          plane: 'XY',
          at: [['=Length/4', 0]],
          from: '=Nail/2',
          to: '=Nail/2 - Mark depth',
          diameter: '=Mark',
        },
        {
          do: 'repeat_circle',
          name: 'Other marks',
          of: 'First mark',
          axis: 'X',
          count: '=Marks',
        },
      ],
    },
    { changes: [['Neck angle', 120]] },
  ),
  // Something that stands at an angle, and a bore right through it on the same line: that begins before the plate.
  sample(
    'angled-barrel',
    'Side plate with a barrel at an angle',
    [32.981, 18, 62.196],
    [8640, 2870.546, -1740.131],
    [
      [4, 0, 0],
      [19.042, 0, 20.448],
      [15.007, 0, 18.278],
    ],
    {
      sizes: [
        given('Plate length', 60),
        given('Plate width', 18),
        given('Thickness', 8),
        given('Barrel', 12),
        given('Barrel length', 30),
        given('Barrel place', 12),
        given('Barrel angle', 120, 'deg'),
        given('Bore', 8),
      ],
      steps: [
        {
          do: 'pull',
          name: 'Side plate',
          plane: 'YZ',
          outline: { shape: 'rectangle', length: '=Plate width', width: '=Plate length' },
          from: 0,
          to: '=Thickness',
        },
        {
          do: 'pull',
          name: 'Barrel',
          plane: 'YZ',
          outline: { shape: 'circle', at: [0, '=Barrel place'], diameter: '=Barrel' },
          from: '=Thickness/2',
          to: '=Thickness/2 + Barrel length',
          tilt: [{ toward: '+Z', by: '=Barrel angle - 90' }],
        },
        {
          do: 'hole',
          name: 'Bore',
          plane: 'YZ',
          at: [[0, '=Barrel place']],
          from: '=-Thickness',
          to: '=Thickness + Barrel length',
          hinge: '=Thickness/2',
          diameter: '=Bore',
          tilt: [{ toward: '+Z', by: '=Barrel angle - 90' }],
        },
      ],
    },
    { changes: [['Barrel angle', 125]] },
  ),
  // A bone thread of the standard (HA 4.5 of ISO 5835): it runs out over a bevelled tip, and stops before the head.
  sample(
    'bone-screw',
    'Short bone screw',
    [14, 8, 8],
    [150.796, 174.947, -1.636, 0],
    [[1.5, 0, 0], [8.5, 0, 0], [13.83, 0, 0], null],
    {
      sizes: [
        given('Length', 14),
        given('Head', 8),
        given('Head height', 3),
        given('Outside', 4.5),
        given('Core', 3),
        given('Pitch', 1.75),
        given('Crest', 0.1),
        given('Slanted side', 35, 'deg'),
        given('Steep side', 3, 'deg'),
        given('Root radius', 1),
        given('Steep radius', 0.3),
        given('Thread length', 9.5),
        given('Tip bevel', 0.5),
      ],
      steps: [
        {
          do: 'pull',
          name: 'Head',
          plane: 'YZ',
          outline: { shape: 'circle', diameter: '=Head' },
          from: 0,
          to: '=Head height',
        },
        {
          do: 'pull',
          name: 'Shaft',
          plane: 'YZ',
          outline: { shape: 'circle', diameter: '=Outside' },
          from: '=Head height',
          to: '=Length',
        },
        {
          do: 'bevel',
          name: 'Tip',
          edges: [{ pick: 'face', face: '+X', which: 'outside' }],
          size: '=Tip bevel',
        },
        {
          do: 'thread',
          name: 'Bone thread',
          face: '+X',
          diameter: '=Outside',
          pitch: '=Pitch',
          length: '=Thread length',
          form: boneForm('-X'),
        },
      ],
    },
    {
      everyWay: true,
      changes: [
        ['Length', 19],
        ['Pitch', 1.925],
        // So fine that the root radii have to give way: their equations hold `exp` and `log`.
        ['Pitch', 1.35],
        ['Core', 2.7],
        ['Slanted side', 30],
      ],
    },
  ),
  // A tapped hole from below, beside the middle, whose thread stops inside.
  sample(
    'tapped-block',
    'Block with a tapped hole',
    [12, 9, 10],
    [1080, -68.424],
    [
      [0, 0, 5],
      [-3, 1.5, 4],
    ],
    {
      sizes: [
        given('Length', 12),
        given('Width', 9),
        given('Height', 10),
        given('Thread', 4),
        given('Thread pitch', 0.7),
        given('Drill', 3.3),
        given('Hole depth', 8),
        given('Thread depth', 5),
        given('Hole place', 3),
      ],
      steps: [
        {
          do: 'pull',
          name: 'Block',
          plane: 'XY',
          outline: { shape: 'rectangle', length: '=Length', width: '=Width' },
          from: 0,
          to: '=Height',
        },
        {
          do: 'hole',
          name: 'Hole',
          plane: 'XY',
          at: [['=-Hole place', '=Hole place/2']],
          from: 0,
          to: '=Hole depth',
          diameter: '=Drill',
          thread: { diameter: '=Thread', pitch: '=Thread pitch', depth: '=Thread depth' },
        },
      ],
    },
    {
      everyWay: true,
      changes: [
        ['Thread depth', 7],
        ['Hole place', 2],
      ],
    },
  ),
  // Two starts, left-handed, in the middle of a shaft along Y: they stop inside at both ends.
  sample(
    'lead-pin',
    'Pin with a left-handed double thread',
    [6, 20, 6],
    [565.487, 0],
    [[0, 10, 0], null],
    {
      sizes: [
        given('Length', 20),
        given('Diameter', 6),
        given('Pitch', 1),
        given('Starts', 2, 'count'),
        given('Plain end', 5),
        given('Thread length', 9),
      ],
      steps: [
        {
          do: 'pull',
          name: 'Pin',
          plane: 'XZ',
          outline: { shape: 'circle', diameter: '=Diameter' },
          from: 0,
          to: '=Length',
        },
        {
          do: 'thread',
          name: 'Double thread',
          face: '+Y',
          skip: '=Plain end',
          diameter: '=Diameter',
          pitch: '=Pitch',
          length: '=Thread length',
          starts: '=Starts',
          left: true,
        },
      ],
    },
    { everyWay: true },
  ),
  // A row of tapped holes right through, and its mirror image: every thread of it is right-handed. It is drawn as well, seen
  // from above. They are tapped from below: so the place that a size up to a hole's middle is held at is one that the thread
  // has cut out of the hole's round edge, and SolidWorks has to find what is left of that.
  sample(
    'tapped-plate',
    'Plate with six tapped holes',
    [36, 20, 4],
    [2880, -19.635, -39.27, -58.905],
    [
      [0, 0, 2],
      [-10, 5, 2],
      [5, 5, 2],
      [0, -5, 2],
    ],
    {
      sizes: [
        given('Length', 36),
        given('Width', 20),
        given('Thickness', 4),
        given('Thread', 3),
        given('Thread pitch', 0.5),
        given('Drill', 2.5),
        given('Spacing', 10),
        given('Holes', 3, 'count'),
        given('Side', 5),
      ],
      steps: [
        {
          do: 'pull',
          name: 'Body',
          plane: 'XY',
          outline: { shape: 'rectangle', length: '=Length', width: '=Width' },
          from: 0,
          to: '=Thickness',
        },
        {
          do: 'hole',
          name: 'First hole',
          plane: 'XY',
          at: [['=-Spacing', '=Side']],
          from: 0,
          to: '=Thickness',
          diameter: '=Drill',
          thread: { diameter: '=Thread', pitch: '=Thread pitch' },
        },
        {
          do: 'repeat_row',
          name: 'Holes',
          of: 'First hole',
          axis: 'X',
          spacing: '=Spacing',
          count: '=Holes',
        },
        { do: 'mirror', name: 'Other side', of: ['Holes'], plane: 'XZ' },
      ],
    },
  ),
  // For spongy bone (HB 4.0), with a bore right through: the shank behind its thread is thicker than the core and thinner than
  // the thread. What puts it back behind the groove has to leave the bore open.
  sample(
    'lag-screw',
    'Partly threaded screw',
    [4, 4, 22],
    [53.093, 150.796, -3.485, -20.907, 0],
    [[0, 0, 5], [0, 0, 16], [0, 0, 21.723], [0, 0, 11], null],
    {
      sizes: [
        given('Length', 22),
        given('Outside', 4),
        given('Core', 1.9),
        given('Pitch', 1.75),
        given('Crest', 0.1),
        given('Slanted side', 25, 'deg'),
        given('Steep side', 5, 'deg'),
        given('Root radius', 0.8),
        given('Steep radius', 0.3),
        given('Shank', 2.6),
        given('Thread length', 12),
        given('Tip bevel', 0.8),
        given('Bore', 1.1),
      ],
      steps: [
        {
          do: 'pull',
          name: 'Shank',
          plane: 'XY',
          outline: { shape: 'circle', diameter: '=Shank' },
          from: 0,
          to: '=Length - Thread length',
        },
        {
          do: 'pull',
          name: 'Threaded end',
          plane: 'XY',
          outline: { shape: 'circle', diameter: '=Outside' },
          from: '=Length - Thread length',
          to: '=Length',
        },
        {
          do: 'bevel',
          name: 'Tip',
          edges: [{ pick: 'face', face: '+Z', which: 'outside' }],
          size: '=Tip bevel',
        },
        {
          do: 'hole',
          name: 'Bore',
          plane: 'XY',
          at: [[0, 0]],
          from: 0,
          to: '=Length',
          diameter: '=Bore',
        },
        {
          do: 'thread',
          name: 'Lag thread',
          face: '+Z',
          diameter: '=Outside',
          pitch: '=Pitch',
          length: '=Thread length',
          form: boneForm('-Z'),
        },
      ],
    },
    {
      changes: [
        ['Length', 26],
        ['Shank', 3.2],
        ['Bore', 1.3],
      ],
    },
  ),
  // Not round about its line: a thread that begins on another side of it takes 2 to 4 % more or less, so both programs have to begin on the same one.
  sample(
    'flat-pin',
    'Threaded pin with a flat',
    [5.5, 5, 8],
    [276.46, -94.693, 0],
    [[2.75, 0, 0], [2.75, 2.25, 0], null],
    {
      sizes: [given('Length', 5.5), given('Thread', 8), given('Pitch', 1.25), given('Flat', 1)],
      steps: [
        {
          do: 'pull',
          name: 'Pin',
          plane: 'YZ',
          outline: { shape: 'circle', diameter: '=Thread' },
          from: 0,
          to: '=Length',
        },
        {
          do: 'cut',
          name: 'Flat side',
          plane: 'XY',
          outline: {
            shape: 'points',
            points: [
              ['=-Length', '=Flat'],
              ['=2 * Length', '=Flat'],
              ['=2 * Length', '=Thread'],
              ['=-Length', '=Thread'],
            ],
          },
          from: '=-Thread',
          to: '=Thread',
        },
        {
          do: 'thread',
          name: 'Pin thread',
          face: '+X',
          diameter: '=Thread',
          pitch: '=Pitch',
          length: '=Length',
        },
      ],
    },
  ),
  // How far this thread goes is told by the outline of the window, which its hole runs along. The window gets shorter: into a
  // longer one a thread that stays behind would only go on in the air, and nobody could tell. Its hole has a name as the
  // assistant gives one: with a point in it, by which SolidWorks may find none of its numbers.
  sample(
    'tapped-cage',
    'Cage with a tapped hole into its window',
    [26, 10, 8],
    [2080, -560, -51.318],
    [
      [0, 0, 0],
      [0, 0, 0],
      [10, 0, 0],
    ],
    {
      sizes: [
        given('Length', 26),
        given('Width', 10),
        given('Height', 8),
        given('Window length', 14),
        given('Window width', 5),
        given('Thread', 4),
        given('Thread pitch', 0.7),
      ],
      steps: [
        {
          do: 'pull',
          name: 'Body',
          plane: 'XY',
          outline: { shape: 'rectangle', length: '=Length', width: '=Width' },
          from: '=-Height/2',
          to: '=Height/2',
        },
        {
          do: 'cut',
          name: 'Window',
          plane: 'XY',
          outline: { shape: 'rectangle', length: '=Window length', width: '=Window width' },
          from: '=Height',
          to: '=-Height',
        },
        {
          do: 'hole',
          name: 'M4 x 0.7 hole',
          plane: 'YZ',
          at: [[0, 0]],
          from: '=Length/2',
          to: 0,
          diameter: '=Thread - Thread pitch',
          thread: { diameter: '=Thread', pitch: '=Thread pitch' },
        },
      ],
    },
    {
      changes: [
        ['Window length', 8],
        ['Length', 32],
      ],
    },
  ),
  // The plane that its winding begins on is half a millimetre to one side of the part's own. With a longer rod it goes over to
  // the other side: nobody knows yet what SolidWorks makes of a plane whose distance falls below nothing. With a shorter one it
  // stays on its side: so it shows whether it is that, should the longer one come out wrong.
  sample(
    'middle-rod',
    'Rod threaded from its middle on',
    [40, 8, 8],
    [2010.619, 0],
    [[0, 0, 0], null],
    {
      sizes: [
        given('Length', 40),
        given('Thread', 8),
        given('Pitch', 1.25),
        given('Plain end', 20),
        given('Thread length', 15),
      ],
      steps: [
        {
          do: 'pull',
          name: 'Rod',
          plane: 'YZ',
          outline: { shape: 'circle', diameter: '=Thread' },
          from: '=-Length/2',
          to: '=Length/2',
        },
        {
          do: 'thread',
          name: 'Half thread',
          face: '-X',
          skip: '=Plain end',
          diameter: '=Thread',
          pitch: '=Pitch',
          length: '=Thread length',
        },
      ],
    },
    {
      changes: [
        ['Length', 42],
        ['Length', 38],
      ],
    },
  ),
  // Last, since SolidWorks could hang on it: its neck is exactly as wide as its core. It is long too, for how long that takes.
  sample('long-screw', 'Long screw with a neck', [45, 9, 9], [955.044, 0], [[19.874, 0, 0], null], {
    sizes: [
      given('Length', 45),
      given('Outside', 5),
      given('Core', 3.5),
      given('Pitch', 1.75),
      given('Crest', 0.1),
      given('Slanted side', 35, 'deg'),
      given('Steep side', 3, 'deg'),
      given('Root radius', 1),
      given('Steep radius', 0.3),
      given('Neck length', 4),
      given('Head', 9),
      given('Head height', 3),
      given('Tip', 3),
      given('Tip length', 3),
    ],
    steps: [
      {
        do: 'spin',
        name: 'Screw',
        plane: 'XY',
        axis: 'X',
        points: [
          [0, 0],
          [0, '=Head/2'],
          ['=Head height', '=Head/2'],
          ['=Head height', '=Core/2'],
          ['=Head height + Neck length', '=Core/2'],
          ['=Head height + Neck length', '=Outside/2'],
          ['=Length - Tip length', '=Outside/2'],
          ['=Length', '=Tip/2'],
          ['=Length', 0],
        ],
      },
      {
        do: 'thread',
        name: 'Long thread',
        face: '+X',
        diameter: '=Outside',
        pitch: '=Pitch',
        length: '=Length - Head height - Neck length',
        form: boneForm('-X'),
      },
    ],
  }),
];
