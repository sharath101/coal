import type { ThreadFacts } from './compare';

/** How much a part holds with one of its sizes changed, and where its middle is. */
export interface ChangedPart {
  volumeMm3: number;
  middle: number[];
}
/**
 * What COAL's own build says of the threads of its made-up parts (samples.ts), and of each part with a
 * size changed, by that size and what it is changed to. Written by the test that builds them and holds them
 * to sums made by hand (backend/test/builder.test.ts), never by hand.
 */
interface SampleThreads {
  /** Left out where it has none. */
  threads?: ThreadFacts[];
  changed: Readonly<Record<string, ChangedPart>>;
}
export const SAMPLE_THREADS: Readonly<Record<string, SampleThreads>> = {
  'sunk-plate': { changed: { 'Cone angle 60': { volumeMm3: 2367.78, middle: [0, 0, 1.9746] } } },
  knob: { changed: { 'Stops 5': { volumeMm3: 6583.46, middle: [0.1145, -0.0307, 5.9617] } } },
  stud: {
    threads: [
      {
        name: 'Outside thread',
        of: 'Outside thread',
        step: 'Outside thread',
        mark: { at: [29.5, 0, 0], long: 17.5 },
        cut: true,
        volume: -91.851,
        middle: [21.074, 0.015, 0.026],
        at: {
          on: [30, 0, 0],
          way: [-1, 0, 0],
          side: [0, 1, 0],
          from: 0,
          to: 18,
          ends: ['free', 'shut'],
          necks: [null, null],
          begins: -0.4875,
          long: 18.05,
        },
      },
      {
        name: 'Tapped hole thread',
        of: 'Tapped hole thread',
        step: 'Tapped hole',
        mark: { at: [0, 0, 0], long: 6 },
        cut: true,
        volume: -5.094,
        middle: [2.913, -0.001, -0.027],
        at: {
          on: [0, 0, 0],
          way: [1, 0, 0],
          side: [0, 1, 0],
          from: 0,
          to: 6,
          ends: ['free', 'shut'],
          necks: [null, null],
          begins: -0.200588,
          long: 6.025,
          blind: true,
        },
      },
    ],
    changed: {},
  },
  'ball-stud': { changed: { 'Ball 12': { volumeMm3: 1632.85, middle: [15.0844, 0, 0] } } },
  'angled-plate': {
    changed: {
      'Angle up 15': { volumeMm3: 4585.69, middle: [0, -0.0159, 2.9717] },
      'Angle out 20': { volumeMm3: 4557.8, middle: [0, -0.0354, 2.9684] },
    },
  },
  'angled-nail': { changed: { 'Neck angle 120': { volumeMm3: 2258.9, middle: [0.4688, 0, 0] } } },
  'angled-barrel': {
    changed: { 'Barrel angle 125': { volumeMm3: 9727.24, middle: [6.3348, 0, 2.9044] } },
  },
  'bone-screw': {
    threads: [
      {
        name: 'Bone thread',
        of: 'Bone thread',
        step: 'Bone thread',
        mark: { at: [13.5, 0, 0], long: 9 },
        cut: true,
        volume: -55.735,
        middle: [9.601, 0.022, -0.058],
        at: {
          on: [14, 0, 0],
          way: [-1, 0, 0],
          side: [0, 1, 0],
          from: 0,
          to: 9.5,
          ends: ['free', 'shut'],
          necks: [null, null],
          begins: -0.9125,
          long: 9.5875,
        },
      },
    ],
    changed: {
      'Length 19': { volumeMm3: 347.89, middle: [6.2685, -0.0035, 0.0093] },
      'Pitch 1.925': { volumeMm3: 267.32, middle: [4.2755, -0.0015, -0.0168] },
      'Pitch 1.35': { volumeMm3: 271.5, middle: [4.3866, -0.0074, -0.0085] },
      'Core 2.7': { volumeMm3: 261.44, middle: [4.1605, -0.0053, 0.0134] },
      'Slanted side 30': { volumeMm3: 267.12, middle: [4.2818, -0.0045, 0.0124] },
    },
  },
  'tapped-block': {
    threads: [
      {
        name: 'Hole thread',
        of: 'Hole thread',
        step: 'Hole',
        mark: { at: [-3, 1.5, 0], long: 5 },
        cut: true,
        volume: -7.717,
        middle: [-2.977, 1.463, 2.378],
        at: {
          on: [-3, 1.5, 0],
          way: [0, 0, 1],
          side: [1, 0, 0],
          from: 0,
          to: 5,
          ends: ['free', 'shut'],
          necks: [null, null],
          begins: -0.280823,
          long: 5.035,
          blind: true,
        },
      },
    ],
    changed: {
      'Thread depth 7': { volumeMm3: 1000.61, middle: [0.238, -0.1185, 5.0862] },
      'Hole place 2': { volumeMm3: 1003.86, middle: [0.1515, -0.0756, 5.0883] },
    },
  },
  'lead-pin': {
    threads: [
      {
        name: 'Double thread',
        of: 'Double thread',
        step: 'Double thread',
        mark: { at: [0, 20, 0], long: 14 },
        cut: true,
        volume: -43.202,
        middle: [0, 10.5, 0],
        at: {
          on: [0, 20, 0],
          way: [0, -1, 0],
          side: [1, 0, 0],
          from: 5,
          to: 14,
          ends: ['shut', 'shut'],
          necks: [null, null],
          begins: 5.4375,
          long: 8.125,
        },
      },
    ],
    changed: {},
  },
  'tapped-plate': {
    threads: [
      {
        name: 'First hole thread',
        of: 'First hole thread',
        step: 'First hole',
        mark: { at: [-10, 5, 0], long: 4 },
        cut: true,
        volume: -3.498,
        middle: [-10, 5, 2],
        at: {
          on: [-10, 5, 0],
          way: [0, 0, 1],
          side: [1, 0, 0],
          from: 0,
          to: 4,
          ends: ['free', 'free'],
          necks: [null, null],
          begins: -0.200588,
          long: 4.401175,
        },
      },
      {
        name: 'Holes threads',
        of: 'Holes threads',
        step: 'Holes',
        mark: null,
        cut: true,
        volume: -6.997,
        middle: [5, 5, 2],
        at: null,
      },
      {
        name: 'Other side thread',
        of: 'Other side thread',
        step: 'Other side',
        mark: { at: [-10, -5, 0], long: 4 },
        cut: true,
        volume: -3.498,
        middle: [-10, -5, 2],
        at: {
          on: [-10, -5, 0],
          way: [0, 0, 1],
          side: [1, 0, 0],
          from: 0,
          to: 4,
          ends: ['free', 'free'],
          necks: [null, null],
          begins: -0.200588,
          long: 4.401175,
        },
      },
      {
        name: 'Other side threads',
        of: 'Other side threads',
        step: 'Other side',
        mark: null,
        cut: true,
        volume: -6.997,
        middle: [5, -5, 2],
        at: null,
      },
    ],
    changed: {},
  },
  'lag-screw': {
    threads: [
      {
        name: 'Lag thread',
        of: 'Lag thread',
        step: 'Lag thread',
        mark: { at: [0, 0, 21.2], long: 11.2 },
        cut: true,
        volume: -87.286,
        middle: [0.009, -0.007, 15.803],
        at: {
          on: [0, 0, 22],
          way: [0, 0, -1],
          side: [1, 0, 0],
          from: 0,
          to: 12,
          ends: ['free', 'flush'],
          necks: [null, 2.6],
          begins: -0.9125,
          long: 13.825,
        },
      },
    ],
    changed: {
      'Length 26': { volumeMm3: 109.65, middle: [-0.0072, 0.0056, 12.7396] },
      'Shank 3.2': { volumeMm3: 119.54, middle: [-0.0066, 0.0051, 9.451] },
      'Bore 1.3': { volumeMm3: 83.92, middle: [-0.0094, 0.0073, 10.7476] },
    },
  },
  'flat-pin': {
    threads: [
      {
        name: 'Pin thread',
        of: 'Pin thread',
        step: 'Pin thread',
        mark: { at: [5.5, 0, 0], long: 5.5 },
        cut: true,
        volume: -29.086,
        middle: [2.73, -1.967, 0.118],
        at: {
          on: [5.5, 0, 0],
          way: [-1, 0, 0],
          side: [0, 1, 0],
          from: 0,
          to: 5.5,
          ends: ['free', 'free'],
          necks: [null, null],
          begins: -0.609375,
          long: 6.71875,
        },
      },
    ],
    changed: {},
  },
  'tapped-cage': {
    threads: [
      {
        name: 'M4 x 0.7 hole thread',
        of: 'M4 x 0.7 hole thread',
        step: 'M4 x 0.7 hole',
        mark: { at: [13, 0, 0], long: 6 },
        cut: true,
        volume: -9.739,
        middle: [10, -0.017, 0.04],
        at: {
          on: [13, 0, 0],
          way: [-1, 0, 0],
          side: [0, 1, 0],
          from: 0,
          to: 6,
          ends: ['free', 'free'],
          necks: [null, null],
          begins: -0.280823,
          long: 6.561645,
        },
      },
    ],
    changed: {
      'Window length 8': { volumeMm3: 1668.41, middle: [-0.4666, -0.0001, -0.0001] },
      'Length 32': { volumeMm3: 1908.41, middle: [-0.5519, 0, -0.0001] },
    },
  },
  'middle-rod': {
    threads: [
      {
        name: 'Half thread',
        of: 'Half thread',
        step: 'Half thread',
        mark: { at: [-20, 0, 0], long: 35 },
        cut: true,
        volume: -123.847,
        middle: [7.5, 0.038, 0.016],
        at: {
          on: [-20, 0, 0],
          way: [1, 0, 0],
          side: [0, 1, 0],
          from: 20,
          to: 35,
          ends: ['shut', 'shut'],
          necks: [null, null],
          begins: 20.546875,
          long: 13.90625,
        },
      },
    ],
    changed: {
      'Length 42': { volumeMm3: 1987.3, middle: [-0.4051, -0.0024, -0.001] },
      'Length 38': { volumeMm3: 1786.24, middle: [-0.5893, -0.0026, -0.0011] },
    },
  },
  'long-screw': {
    threads: [
      {
        name: 'Long thread',
        of: 'Long thread',
        step: 'Long thread',
        mark: { at: [42, 0, 0], long: 35 },
        cut: true,
        volume: -262.644,
        middle: [25.524, 0.018, 0.001],
        at: {
          on: [45, 0, 0],
          way: [-1, 0, 0],
          side: [0, 1, 0],
          from: 0.75,
          to: 37.825,
          ends: ['free', 'shut'],
          necks: [null, null],
          begins: -0.1625,
          long: 37.1625,
        },
        say: 'The last turn of “Long thread” stays solid where the shaft gets thinner: it is as wide as the core there. Make it 3.4 or 3.6 mm wide.',
      },
    ],
    changed: {},
  },
};
