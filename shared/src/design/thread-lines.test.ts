import { describe, expect, it } from 'vitest';
import type { MarkedWhy, ThreadFacts } from './compare';
import { solveDesign } from './check';
import type { DesignRecipe } from './steps';
import {
  cutsThreads,
  notCutInSolidWorks,
  threadLines,
  threadsAt,
  threadsInShort,
} from './thread-lines';

const size = (name: string, value: number) => ({ name, value, unit: 'mm', source: 'given', from: '', confirmed: true }); // prettier-ignore
/** A stud with a thread outside and one in its end. */
const solved = solveDesign({
  sizes: [size('Thread', 6), size('Pitch', 1), size('Length', 20), size('Inside', 3), size('Fine', 0.5)], // prettier-ignore
  steps: [
    { do: 'pull', name: 'Shaft', plane: 'YZ', outline: { shape: 'circle', diameter: '=Thread' }, from: 0, to: '=Length' }, // prettier-ignore
    { do: 'thread', name: 'Outside', face: '+X', diameter: '=Thread', pitch: '=Pitch', length: '=Length' }, // prettier-ignore
    { do: 'hole', name: 'Hole', plane: 'YZ', at: [[0, 0]], from: 0, to: '=Inside', diameter: '=Inside - Fine', thread: { diameter: '=Inside', pitch: '=Fine' } }, // prettier-ignore
  ],
} as unknown as DesignRecipe);
if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
const solid = solved.steps;

const told = (name: string, step: string) => ({ name, of: name, step, mark: { at: [0, 0, 0], long: 5 } }); // prettier-ignore
const cut = (name: string, step: string): ThreadFacts => ({ ...told(name, step), cut: true, volume: -1, middle: [0, 0, 0], at: null }); // prettier-ignore
const marked = (name: string, step: string, why: MarkedWhy, say?: string): ThreadFacts => ({ ...told(name, step), cut: false, why, ...(say && { say }) }); // prettier-ignore
/** One that starts on a round side, where SolidWorks has no edge to put a mark on; or the copies of another. */
const noMark = (thread: ThreadFacts): ThreadFacts => ({ ...thread, mark: null });
/** `by`: which COAL in SolidWorks built it. */
const lines = (threads: ThreadFacts[] | null, onlyMarked: string[] | null, bridge: number, by: number | null = 6) =>
  threadLines({ kind: 'part', solid, facts: threads && { threads }, built: onlyMarked && { onlyMarked, bridge: by, untried: [] } }, bridge).map((l) => [l.line, l.count, l.names, l.say].filter((v) => v !== '')); // prettier-ignore
const both = [cut('Outside', 'Outside'), cut('Hole thread', 'Hole')];

/** A guide with six tapped holes: one, its four copies in a row, and one from the side. */
const guide = solveDesign({
  sizes: [size('Length', 60), size('Width', 20), size('Height', 8), size('Thread', 4), size('Pitch', 0.7), size('Drill', 3.3), size('Spacing', 10), { ...size('Holes', 5), unit: 'count' }, size('Side', 25), size('Middle', 4)], // prettier-ignore
  steps: [
    { do: 'pull', name: 'Body', plane: 'XY', outline: { shape: 'rectangle', length: '=Length', width: '=Width' }, from: 0, to: '=Height' }, // prettier-ignore
    { do: 'hole', name: 'First', plane: 'XY', at: [['=-Spacing*(Holes-1)/2', 0]], from: '=Height', to: 0, diameter: '=Drill', thread: { diameter: '=Thread', pitch: '=Pitch' } }, // prettier-ignore
    { do: 'repeat_row', name: 'Row', of: 'First', axis: 'X', spacing: '=Spacing', count: '=Holes' },
    { do: 'hole', name: 'Across', plane: 'XZ', at: [['=Side', '=Middle']], from: '=Width/2', to: 0, diameter: '=Drill', thread: { diameter: '=Thread', pitch: '=Pitch' } }, // prettier-ignore
  ],
} as unknown as DesignRecipe);
if (!guide.ok) throw new Error(JSON.stringify(guide.problems));
/** Its threads as COAL's build tells of them: the copies are one, and have no mark of their own. */
const first = cut('First thread', 'First');
const row = noMark(cut('Row threads', 'Row'));
const across = cut('Across thread', 'Across');
const guided = (threads: ThreadFacts[] | null, onlyMarked: string[] | null = null, untried: string[] = []) => ({ kind: 'part' as const, solid: guide.steps, facts: threads && { threads }, built: onlyMarked && { onlyMarked, bridge: 6, untried } }); // prettier-ignore

/** A bent bar with three tapped holes square to its bend, each a thread of its own, as where the part is another at each. */
const bar = solveDesign({
  sizes: [size('Bend', 30), size('Width', 8), size('Length', 44), size('Height', 10), size('Thread', 4), size('Pitch', 0.7), size('Drill', 3.3), size('Spacing', 12), { ...size('Holes', 3), unit: 'count' }], // prettier-ignore
  steps: [
    { do: 'pull', name: 'Bar', plane: 'XY', outline: { shape: 'band', radius: '=Bend', bulges: '+Y', width: '=Width', length: '=Length' }, from: '=-Height/2', to: '=Height/2' }, // prettier-ignore
    { do: 'hole', name: 'Hole', plane: 'XZ', at: [[0, 0]], from: '=Width/2', to: '=-Width/2 - Pitch', diameter: '=Drill', thread: { diameter: '=Thread', pitch: '=Pitch' } }, // prettier-ignore
    { do: 'repeat_curve', name: 'Along', of: 'Hole', plane: 'XY', radius: '=Bend', bulges: '+Y', spacing: '=Spacing', count: '=Holes' }, // prettier-ignore
  ],
} as unknown as DesignRecipe);
if (!bar.ok) throw new Error(JSON.stringify(bar.problems));
/** The way each goes into the bar: along none of the part's directions but for the first. */
const goes = (way: [number, number, number], thread: ThreadFacts): ThreadFacts => ({ ...thread, at: { on: [0, 0, 0], way, side: [0, 0, 1], from: 0, to: 8, ends: ['free', 'free'], necks: [null, null], begins: -1, long: 10 } }) as ThreadFacts; // prettier-ignore
const along = (n: number, x: number) => goes([x, -Math.sqrt(1 - x * x), 0], { ...cut(`Along threads ${n}`, 'Along'), of: 'Along threads' }); // prettier-ignore
const bent = [goes([0, -1, 0], cut('Hole thread', 'Hole')), along(1, 0.389), along(2, -0.389)];

describe('what a designer reads of a part’s threads', () => {
  it('is nothing where all are cut', () => {
    expect(lines(both, null, 6)).toEqual([]);
    expect(lines(both, [], 6)).toEqual([]);
    // In an ordinary browser there is no SolidWorks that could be too old.
    expect(lines(both, null, 0)).toEqual([]);
  });

  it('is why COAL only marked one, once for all that are alike', () => {
    expect(lines([marked('Outside', 'Outside', 'asked'), cut('Hole thread', 'Hole')], null, 6)).toEqual([['asked', 1, 'Outside']]); // prettier-ignore
    const many = [1, 2, 3].map((n) => marked(`Hole thread ${n}`, 'Hole', 'many'));
    expect(lines(many, null, 6)).toEqual([['many', 3, 'Hole']]);
    // What the build says itself, with its number, takes the place of the line for its reason.
    const near = 'These are 3.6 mm apart.';
    expect(lines([marked('A', 'A', 'wall', near), marked('B', 'B', 'wall', near)], null, 6)).toEqual([['known', 2, 'A”, “B', near]]); // prettier-ignore
  });

  it('is that SolidWorks there is too old, before a part is built and after', () => {
    expect(lines(both, null, 5)).toEqual([['willBeMarked', 2, 'Outside”, “Hole']]);
    expect(lines(both, ['Outside', 'Hole thread'], 5, 5)).toEqual([
      ['marked', 2, 'Outside”, “Hole'],
    ]);
    // A newer one built it on another computer. Here none of them would be cut.
    for (const uncut of [[], ['Outside']])
      expect(lines(both, uncut, 5, 6)).toEqual([['willBeMarked', 2, 'Outside”, “Hole']]);
  });

  it('is not that it can be cut now, where the COAL there is too old to make the part at all', () => {
    // A left-handed thread it would mark as a right-handed one.
    const left = solid.map((s) => (s.do === 'thread' ? { ...s, left: true as const } : s));
    const said = (bridge: number, built: { onlyMarked: string[]; bridge: number; untried: string[] } | null) =>
      threadLines({ kind: 'part', solid: left, facts: { threads: both }, built }, bridge).map((l) => l.line); // prettier-ignore
    const older = { onlyMarked: ['Outside', 'Hole thread'], bridge: 5, untried: [] };
    expect(said(5, older)).toEqual(['marked']);
    expect(said(6, older)).toEqual(['cutsNow']);
    // The Build button says that it needs an update.
    expect(said(5, null)).toEqual([]);
  });

  it('is what SolidWorks could not cut', () => {
    expect(lines(both, ['Hole thread'], 6)).toEqual([['notCut', 1, 'Hole thread']]);
    expect(lines(both, ['Hole thread'], 0)).toEqual([['notCut', 1, 'Hole thread']]);
  });

  it('is that it can be cut now, where the COAL that built it never tried', () => {
    const every = ['Outside', 'Hole thread'];
    // One that nobody kept is from before threads were cut.
    for (const by of [5, null]) {
      expect(lines(both, every, 6, by)).toEqual([['cutsNow', 2, 'Outside”, “Hole']]);
      // Which COAL is in SolidWorks by now, nobody knows in an ordinary browser.
      expect(lines(both, every, 0, by)).toEqual([['couldNotYet', 2, 'Outside”, “Hole']]);
    }
    // It is said once, whether or not a mark stands in the place of each.
    const mixed = guided([first, row, noMark(across)], ['First thread', 'Row threads', 'Across thread']); // prettier-ignore
    const byOlder = { ...mixed, built: { ...mixed.built!, bridge: 5 } };
    const told = [5, 6, 0].map((bridge) => threadLines(byOlder, bridge));
    expect(told.flat().map((l) => l.line)).toEqual(['marked', 'cutsNow', 'couldNotYet']);
    expect(told.flat().map((l) => l.count)).toEqual([6, 6, 6]);
  });

  it('is not to build the part again, where SolidWorks never came back from one like it: that can’t help', () => {
    const said = (threads: ThreadFacts[], onlyMarked: string[], untried: string[]) =>
      threadLines(guided(threads, onlyMarked, untried), 6).map((l) => [l.line, l.count, l.names, l.hasMark]); // prettier-ignore
    const threads = [first, row, across];
    // Its copies are cut only where the first one is.
    const every = ['First thread', 'Row threads', 'Across thread'];
    expect(said(threads, every, ['First thread'])).toEqual([
      ['notCut', 1, 'Across thread', true],
      ['untried', 5, 'First”, “Row', true],
    ]);
    expect(said([first, row, noMark(across)], ['Across thread'], ['Across thread'])).toEqual([
      ['untried', 1, 'Across thread', false],
    ]);
    // One that was cut all the same is cut.
    expect(said(threads, [], ['First thread'])).toEqual([]);
  });

  it('is that SolidWorks isn’t asked for a thread that stands slanted, and no word of building it again', () => {
    const of = (threads: ThreadFacts[], onlyMarked: string[] | null, bridge = 6, by = 6) =>
      threadLines({ kind: 'part', solid: bar.steps, facts: { threads }, built: onlyMarked && { onlyMarked, bridge: by, untried: [] } }, bridge).map((l) => [l.line, l.count, l.names, l.hasMark]); // prettier-ignore
    const slanted = ['Along threads 1', 'Along threads 2'];
    expect(of(bent, slanted)).toEqual([['slanted', 2, 'Along', true]]);
    expect(of(bent.map(noMark), slanted)).toEqual([['slanted', 2, 'Along', false]]);
    // The upright one is asked for, and can be cut the next time.
    const every = ['Hole thread', ...slanted];
    expect(of(bent, every)).toEqual([
      ['notCut', 1, 'Hole thread', true],
      ['slanted', 2, 'Along', true],
    ]);
    // An update of COAL there, or to build it again with that, helps the upright one only.
    expect(of(bent, every, 5, 5)).toEqual([
      ['marked', 1, 'Hole thread', true],
      ['slanted', 2, 'Along', true],
    ]);
    expect(of(bent, every, 6, 5).map(([line]) => line)).toEqual(['cutsNow', 'slanted']);
    // COAL itself cuts all three. Before it is built only the update is told of.
    expect(of(bent, null)).toEqual([]);
    expect(of(bent, null, 5)).toEqual([['willBeMarked', 1, 'Hole thread', true]]);
  });

  it('is that a part from before COAL cut threads has none that is cut, and a change to an open part neither', () => {
    expect(lines(null, null, 6)).toEqual([['before', 2, 'Outside”, “Hole']]);
    // Of a part without any thread there is nothing to say.
    expect(threadLines({ kind: 'part', solid: solid.slice(0, 1), facts: {}, built: null }, 6)).toEqual([]); // prettier-ignore
    const change = threadLines({ kind: 'change', solid, facts: null, built: null }, 6);
    expect(change).toMatchObject([{ line: 'onOpenPart', count: 2 }]);
  });

  it('is to ask the assistant for one whose form nobody told, also in a part from before: to make that anew cuts none of them', () => {
    // As wide as it is, a machine thread has another pitch: this is a grip's, or a bone screw's.
    const coarse = solid.map((s) => (s.do === 'thread' ? { ...s, pitch: 2.5 } : s));
    const said = (steps: typeof solid, threads?: ThreadFacts[]) =>
      threadLines({ kind: 'part', solid: steps, facts: { threads }, built: null }, 6).map((l) => [l.line, l.count, l.names]); // prettier-ignore
    expect(said(coarse)).toEqual([
      ['no_form', 1, 'Outside'],
      ['before', 1, 'Hole thread'],
    ]);
    // With no other thread there is nothing that COAL could cut by itself.
    expect(said(coarse.slice(0, 2))).toEqual([['no_form', 1, 'Outside']]);
    // Once it was tried COAL says the same.
    expect(said(coarse.slice(0, 2), [marked('Outside', 'Outside', 'no_form')])).toEqual([['no_form', 1, 'Outside']]); // prettier-ignore
    // One that they wanted marked is as they asked. A change to the open part cuts none at all.
    const asked = coarse.map((s) => (s.do === 'thread' ? { ...s, onlyMark: 'asked' as const } : s));
    expect(said(asked)).toEqual([['before', 1, 'Hole thread']]);
    const change = { kind: 'change' as const, solid: coarse, facts: null, built: null };
    expect(threadLines(change, 6)).toMatchObject([{ line: 'onOpenPart', count: 2 }]);
    expect(threadsInShort({ ...change, kind: 'part' }, 6)).toMatchObject({ count: 2, of: 2 });
  });

  it('is that it is neither cut nor marked, where SolidWorks has no edge to put a mark on', () => {
    const said = (threads: ThreadFacts[], onlyMarked: string[] | null = null) =>
      threadLines(guided(threads, onlyMarked), 6).map((l) => [l.line, l.names, l.hasMark]);
    const wall = (name: string, step: string) => marked(name, step, 'wall');
    expect(said([wall('First thread', 'First'), noMark(wall('Across thread', 'Across'))])).toEqual([
      ['wall', 'First thread', true],
      ['wall', 'Across thread', false],
    ]);
    // Copies are marked where the first one is: they have no mark of their own.
    const copies = noMark(wall('Row threads', 'Row'));
    expect(said([wall('First thread', 'First'), copies])).toEqual([['wall', 'First”, “Row', true]]);
    expect(said([noMark(wall('First thread', 'First')), copies])).toEqual([['wall', 'First”, “Row', false]]); // prettier-ignore
    // They asked for a mark, and can't have it.
    expect(
      said([
        marked('First thread', 'First', 'asked'),
        noMark(marked('Across thread', 'Across', 'asked')),
      ]),
    ).toEqual([
      // prettier-ignore
      ['asked', 'First thread', true],
      ['noMark', 'Across thread', false],
    ]);
    expect(said([first, row, noMark(across)], ['First thread', 'Across thread'])).toEqual([
      ['notCut', 'First thread', true],
      ['notMarked', 'Across thread', false],
    ]);
  });

  it('is last of all that COAL had no time for one: it can try again', () => {
    const late = marked('First thread', 'First', 'late');
    expect(threadLines(guided([late, across, marked('Row threads', 'Row', 'wall')], ['Across thread']), 6).map((l) => l.line)).toEqual(['wall', 'notCut', 'late']); // prettier-ignore
  });
});

describe('how many threads that are', () => {
  it('is as many as it has copies, where a row is told', () => {
    expect(threadLines(guided([first, row, across], ['Row threads']), 6)).toMatchObject([{ line: 'notCut', count: 4, names: 'Row' }]); // prettier-ignore
    expect(threadLines(guided(null), 6)).toMatchObject([{ line: 'before', count: 6 }]);
    // Where the part is another at each copy, each is a thread of its own.
    const each = [1, 2, 3, 4].map((n) => ({ ...marked(`Row threads ${n}`, 'Row', 'wall'), of: 'Row threads' })); // prettier-ignore
    expect(threadLines(guided([first, ...each, across]), 6)).toMatchObject([{ line: 'wall', count: 4, names: 'Row' }]); // prettier-ignore
    expect(threadsInShort(guided([first, ...each, across]), 6)).toMatchObject({ count: 4, of: 6 });
  });

  it('is as many for each hole of a step that tells of two', () => {
    const two = guide.steps.map((s) => (s.name === 'First' && s.do === 'hole' ? { ...s, at: [...s.at, [-20, 6] as [number, number]] } : s)); // prettier-ignore
    const facts = { threads: [cut('First thread 1', 'First'), cut('First thread 2', 'First'), row, across] }; // prettier-ignore
    const built = { onlyMarked: ['Row threads'], bridge: 6, untried: [] };
    expect(notCutInSolidWorks({ kind: 'part', solid: two, facts, built })).toEqual({ count: 8, of: 11, rest: 3 }); // prettier-ignore
  });

  it('is what is said beside a part that is right but for its threads', () => {
    expect(notCutInSolidWorks(guided([first, row, across], ['Row threads']))).toEqual({ count: 4, of: 6, rest: 2 }); // prettier-ignore
    const every = ['First thread', 'Row threads', 'Across thread'];
    expect(notCutInSolidWorks(guided([first, row, across], every))).toEqual({ count: 6, of: 6, rest: 0 }); // prettier-ignore
    expect(notCutInSolidWorks(guided([first, row, across], []))).toEqual({ count: 0, of: 6, rest: 6 }); // prettier-ignore
  });

  it('is all there is to say in one line, whoever did not cut them', () => {
    const short = (threads: ThreadFacts[] | null, bridge = 6, onlyMarked: string[] | null = null) =>
      threadsInShort(guided(threads, onlyMarked), bridge);
    expect(short([first, row, across])).toBeNull();
    // One that COAL only marked itself, and four that SolidWorks could not cut.
    const wall = marked('Across thread', 'Across', 'wall');
    expect(short([first, row, wall], 6, ['Row threads'])).toEqual({ line: 'short', count: 5, of: 6, rest: 1 }); // prettier-ignore
    expect(short(null)).toEqual({ line: 'short', count: 6, of: 6, rest: 0 });
    // COAL cut them all, and the one in this SolidWorks will cut none.
    expect(short([first, row, across], 5)).toEqual({ line: 'shortYet', count: 6, of: 6, rest: 0 });
    expect(short([first, row, across], 5, ['First thread', 'Row threads', 'Across thread'])?.line).toBe('short'); // prettier-ignore
  });
});

describe('what SolidWorks is at', () => {
  it('is cutting a thread, or marking one that COAL did not cut', () => {
    const mixed = guided([first, row, marked('Across thread', 'Across', 'wall')]);
    expect(threadsAt(mixed, 0)).toEqual({ line: 'cutting', count: 1, n: 1, to: 1, of: 6 });
    // The copies are made in one go.
    expect(threadsAt(mixed, 1)).toEqual({ line: 'cutting', count: 4, n: 2, to: 5, of: 6 });
    expect(threadsAt(mixed, 2)).toEqual({ line: 'marking', count: 1, n: 6, to: 6, of: 6 });
    const asked = guided([marked('First thread', 'First', 'asked')]);
    expect(threadsAt(asked, 0)).toEqual({ line: 'marking', count: 1, n: 1, to: 1, of: 1 });
  });

  it('is cutting threads last of all, where there are any and it can', () => {
    const facts = (threads?: ThreadFacts[]) => ({ threads });
    expect(cutsThreads(facts([first, marked('Across thread', 'Across', 'wall')]), 6)).toBe(true);
    // In an ordinary browser: what the next SolidWorks will do.
    expect(cutsThreads(facts([first]), 0)).toBe(true);
    expect(cutsThreads(facts([first]), 5)).toBe(false);
    expect(cutsThreads(facts([marked('First thread', 'First', 'asked')]), 6)).toBe(false);
    for (const none of [facts([]), facts(), null]) expect(cutsThreads(none, 6)).toBe(false);
  });
});
