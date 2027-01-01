import { describe, expect, it } from 'vitest';
import type { ThreadFacts } from './compare';
import { selfTestFaults, triedIn } from './self-test';

const thread = (name: string, volume: number): ThreadFacts => ({
  name,
  of: name,
  step: name,
  mark: null,
  cut: true,
  volume,
  middle: [0, 0, 0],
  at: null,
});
const sizeMm = { x: 20, y: 8, z: 8 };
/** A part of 1000 with two threads, which take 100 and 50 of it. */
const facts = {
  sizeMm,
  volumeMm3: 850,
  volumes: [1000],
  threads: [thread('Outside', -100), thread('Inside', -50)],
};
const changes = [{ size: 'Length', to: 25, volumeMm3: 1100, middle: [12, 0, 0] }];
const result = (threads: string[], volumeMm3: number, more = {}) => ({
  key: 'part',
  facts: { sizeMm, volumeMm3 },
  error: null,
  notes: [],
  threads,
  changes: [{ size: 'Length', wrong: '', volume: 1100 }],
  ...more,
});

describe('a part of the self-test', () => {
  it('is right when every thread was cut and it follows its sizes', () => {
    expect(selfTestFaults({ facts, changes }, result(['Outside', 'Inside'], 850), 6)).toEqual([]);
    // Half a percent of a thread is what one may be off.
    expect(selfTestFaults({ facts }, result(['Outside', 'Inside'], 851.5), 6)).toEqual([]);
    expect(selfTestFaults({ facts }, result(['Outside', 'Inside'], 852), 6)).toHaveLength(1);
  });

  it('is wrong when SolidWorks cut no thread, though nothing else differs', () => {
    expect(selfTestFaults({ facts, changes }, result([], 1000), 6)).toEqual([
      { say: 'notCut', what: 'Outside' },
      { say: 'notCut', what: 'Inside' },
    ]);
    expect(selfTestFaults({ facts }, result(['Inside'], 950), 6)).toEqual([
      { say: 'notCut', what: 'Outside' },
    ]);
    // Of an add-in from before it could, nobody asks it.
    expect(selfTestFaults({ facts, changes }, result([], 1000), 5)).toEqual([]);
  });

  it('is wrong when a size was not tried, or its thread did not follow', () => {
    const cut = ['Outside', 'Inside'];
    const lost = result(cut, 850, { changes: [{ size: 'Length', wrong: '3 mm too short', volume: 1 }] }); // prettier-ignore
    expect(selfTestFaults({ facts, changes }, lost, 6)).toEqual([
      { say: 'notFollowed', size: 'Length', to: 25, what: '3 mm too short' },
    ]);
    expect(selfTestFaults({ facts, changes }, result(cut, 850, { changes: [] }), 6)).toEqual([
      { say: 'notTried', size: 'Length', to: 25 },
    ]);
  });

  it('tells which it was where one size is changed to more than one value', () => {
    const twice = [...changes, { ...changes[0]!, to: 15 }];
    const [right, wrong] = ['', 'it is in the wrong place'].map((w) => ({ size: 'Length', wrong: w, volume: 1100 })); // prettier-ignore
    const faultsOf = (did: (typeof right)[]) =>
      selfTestFaults({ facts, changes: twice }, result(['Outside', 'Inside'], 850, { changes: did }), 6); // prettier-ignore
    const fault = { say: 'notFollowed', size: 'Length', what: 'it is in the wrong place' };
    expect(faultsOf([right, wrong])).toEqual([{ ...fault, to: 15 }]);
    expect(faultsOf([wrong, right])).toEqual([{ ...fault, to: 25 }]);
    expect(faultsOf([right])).toEqual([{ say: 'notTried', size: 'Length', to: 15 }]);
  });

  it('is told by the size it was asked for, and not by the order alone', () => {
    const both = [...changes, { size: 'Thread', to: 7, volumeMm3: 900, middle: [10, 0, 0] }];
    const [length, thread] = ['Length', 'Thread'].map((size) => ({
      size,
      wrong: '',
      volume: 1100,
    }));
    const faultsOf = (did: (typeof length)[]) =>
      selfTestFaults({ facts, changes: both }, result(['Outside', 'Inside'], 850, { changes: did }), 6); // prettier-ignore
    expect(faultsOf([length, thread])).toEqual([]);
    // The answer for the first is missing: that of the second is none for it.
    expect(faultsOf([thread])).toEqual([
      { say: 'notTried', size: 'Length', to: 25 },
      { say: 'notTried', size: 'Thread', to: 7 },
    ]);
  });

  it('is wrong when it was not made', () => {
    expect(selfTestFaults({ facts }, undefined, 6)).toEqual([{ say: 'notMade' }]);
    const refused = result([], 0, { facts: null, error: 'No room.' });
    expect(selfTestFaults({ facts }, refused, 6)).toEqual([{ say: 'said', what: 'No room.' }]);
  });
});

describe('what the self-test got to', () => {
  const parts = [{ key: 'plate' }, { key: 'stud' }, { key: 'screw' }];
  const answer = (keys: string[], more = {}) => ({ results: keys.map((key) => ({ ...result([], 0), key })), ...more }); // prettier-ignore

  it('is all of it, so that what has no answer is told as not made', () => {
    expect(triedIn(parts, answer(['plate', 'screw']))).toEqual(parts);
  });

  it('is what it has an answer for, where Esc stopped it: nothing is wrong with the rest', () => {
    expect(triedIn(parts, answer(['plate', 'stud'], { stopped: true as const }))).toEqual(parts.slice(0, 2)); // prettier-ignore
    expect(triedIn(parts, answer([], { stopped: true as const }))).toEqual([]);
  });
});
