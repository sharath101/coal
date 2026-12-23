import type { BuiltFacts, DesignFacts } from './compare';
import { DesignRecipe } from './steps';

/**
 * Made-up parts, no company's design (AGENTS rule 4). Between them they use every kind of step, so
 * the tests build them, and the add-in's self-test builds them in SolidWorks and compares.
 */
export interface SampleDesign {
  key: string;
  name: string;
  recipe: DesignRecipe;
  /** What COAL's own build measures (checked by the builder's test): SolidWorks must agree. */
  facts: BuiltFacts & Pick<DesignFacts, 'volumes'>;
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
  recipe: unknown,
): SampleDesign => ({
  key,
  name,
  recipe: DesignRecipe.parse(recipe),
  facts: { sizeMm: { x, y, z }, volumeMm3: volumes.reduce((sum, v) => sum + v, 0), volumes },
});

export const SAMPLE_DESIGNS: readonly SampleDesign[] = [
  sample('plate', 'Plain plate', [60, 12, 3], [2160, -28.86, -86.59], {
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
  }),
  sample('sleeve', 'Sleeve with a window', [14, 14, 40], [2103.61, -67.95], {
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
  }),
  sample(
    'sunk-plate',
    'Rounded plate with countersunk holes',
    [50, 14, 4],
    [2714.16, -67.94, -67.94, -178.27, -6.37],
    {
      sizes: [
        given('Length', 50),
        given('Width', 14),
        given('Thickness', 4),
        given('End radius', 5),
        given('Hole', 4),
        given('Countersink', 7),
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
          countersink: { diameter: '=Countersink', angle: 90 },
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
  ),
  sample(
    'knob',
    'Knob with a hub',
    [30, 30, 18],
    [7068.58, 904.78, -614.97, -70.69, -353.43, -182.21, -11.53],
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
  ),
  sample('bracket', 'Angle bracket', [25, 18, 25], [3312, -63.62, -21.46, -3.8], {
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
  }),
];
