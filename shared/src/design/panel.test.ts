import { describe, expect, it } from 'vitest';
import { solveDesign } from './check';
import type { ThreadFacts } from './compare';
import {
  builtLine,
  buildWaits,
  canForgetMarks,
  isToFix,
  notDone,
  partInFront,
  partInSolidWorks,
  partToBuild,
  sheetOf,
  stillTyped,
  waitFor,
  whatToFix,
  withTyped,
  type Typed,
} from './panel';
import { DesignRecipe, type DesignSize } from './steps';

const size = (name: string, value: number | null): DesignSize => ({ name, value, unit: 'mm', source: 'given', from: '', confirmed: true }); // prettier-ignore
const sizes = [size('Length', 30), size('Core', 3), size('Depth', null)];

/** Typed over the part of these sizes. */
const over = (words: Record<string, string>, part: readonly DesignSize[] = sizes): Typed =>
  Object.fromEntries(Object.entries(words).map(([name, w]) => [name, { words: w, over: part.find((s) => s.name === name)?.value ?? null }])); // prettier-ignore

describe('what a person typed over the sizes of a part', () => {
  const nothing = { isChanged: false, noNumbers: [] };

  it('makes it another part, with a point or a comma', () => {
    expect(withTyped(sizes, {})).toEqual({ ...nothing, sizes });
    const typed = withTyped(sizes, over({ Length: '26,5', Depth: '8' }));
    expect(typed.isChanged).toBe(true);
    expect(typed.sizes).toEqual([size('Length', 26.5), size('Core', 3), size('Depth', 8)]);
  });

  it('is nothing where it is the same number, or no size of this part', () => {
    const typed = over({ Length: ' 30.0 ', Depth: '', Width: '5' });
    expect(withTyped(sizes, typed)).toEqual({ ...nothing, sizes });
  });

  it('can’t be sent while it is no number, and tells which one that is', () => {
    for (const words of ['', ' ', 'three', '3 mm', 'Infinity']) {
      const typed = withTyped(sizes, over({ Core: words, Length: '26' }));
      expect(typed, words).toEqual({ isChanged: true, sizes: null, noNumbers: ['Core'] });
    }
  });

  it('counts only while the part has the number that it was typed over', () => {
    const now = (length: number, core: number) => [size('Length', length), size('Core', core), size('Depth', null)]; // prettier-ignore
    // 3 was typed over 3, or 3.2 and 3 again. The assistant made the core 3.4 since: nobody typed 3 over that.
    const same = now(30, 3.4);
    expect(withTyped(same, over({ Core: '3' }))).toEqual({ ...nothing, sizes: same });
    // 26 was typed over 30, and the part has another length by now: the same one, or a third.
    for (const length of [26, 32]) {
      const other = now(length, 3);
      expect(withTyped(other, over({ Length: '26' }))).toEqual({ ...nothing, sizes: other });
      expect(stillTyped(other, over({ Length: '26', Core: '3.2' }))).toEqual(over({ Core: '3.2' }));
    }
    // Only something else was changed: the typed length is still in no part.
    const typed = withTyped(same, over({ Length: '26' }));
    expect(typed).toEqual({ isChanged: true, sizes: now(26, 3.4), noNumbers: [] });
  });
});

describe('whether a part may go into SolidWorks now', () => {
  const free = { isBusy: false, isMaking: false, isTyped: false };

  it('waits until it is the part that was asked for', () => {
    expect(buildWaits('part', free)).toBeNull();
    expect(buildWaits('part', { ...free, isTyped: true })).toBe('typed');
    // The size that was typed is being put into it.
    expect(buildWaits('part', { ...free, isTyped: true, isMaking: true })).toBe('making');
  });

  it('waits while SolidWorks is at another, and for a change that is all it waits for', () => {
    const all = { isBusy: true, isMaking: true, isTyped: true };
    expect(buildWaits('part', all)).toBe('busy');
    expect(buildWaits('change', all)).toBe('busy');
    // It goes onto the part that is open, whatever is typed over the sizes of the last whole one.
    expect(buildWaits('change', { ...all, isBusy: false })).toBeNull();
  });
});

describe('what is said of the part that SolidWorks made', () => {
  const built = { differences: [] as string[], onlyMarked: [] as string[] };
  const shown = { kind: 'part' as const, number: 4, built, refused: null };
  const idle = { isBusy: false, hasFailed: false };
  const nothing = { built: null, unfit: null };
  const last = (number: number, isWrong = false) => ({ ...idle, last: { number, isWrong } });

  it('is how the one shown came out, when that is the last it made', () => {
    for (const seen of [idle, last(4), last(4, true)])
      expect(partInSolidWorks(shown, seen)).toEqual({ built, unfit: null });
    expect(partInSolidWorks({ ...shown, built: null }, idle)).toEqual(nothing);
  });

  it('is that the one there is from before the last change, and whether it came out wrong', () => {
    expect(partInSolidWorks(shown, last(3))).toEqual({ built: null, unfit: 'older' });
    expect(partInSolidWorks(shown, last(3, true))).toEqual({ built: null, unfit: 'olderWrong' });
    expect(partInSolidWorks({ ...shown, built: null }, last(3)).unfit).toBe('older');
    // A change goes onto the part that is open, and that one is always from before it.
    expect(partInSolidWorks({ ...shown, kind: 'change' }, last(3))).toEqual(nothing);
  });

  it('is nothing while it is at a part: how far that is, is said then', () => {
    for (const seen of [idle, last(3), last(4, true)])
      expect(partInSolidWorks(shown, { ...seen, isBusy: true })).toEqual(nothing);
  });

  it('goes on when the last try came to nothing: the one from before that is still what is open', () => {
    // Stopped with Esc, or refused. COAL forgets a refusal when the part is made after it.
    const refused = { ...shown, refused: { what: '“Collar” came out wrong.' } };
    const open = [
      [idle, null],
      [last(3), 'older'],
      [last(3, true), 'olderWrong'],
      // The part that is shown was made before that: it was right, or it is a wrong one that is still open.
      [last(4), null],
      [last(4, true), 'wrong'],
    ] as const;
    for (const [seen, unfit] of open) {
      expect(partInSolidWorks(shown, { ...seen, hasFailed: true })).toEqual({ built: null, unfit });
      expect(partInSolidWorks(refused, seen)).toEqual({ built: null, unfit });
    }
  });

  it('is first of all that it is another part than COAL’s', () => {
    expect(builtLine(built)).toBe('right');
    expect(builtLine({ ...built, onlyMarked: ['Bone thread'] })).toBe('butThreads');
    const differences = ['Its volume is 400 mm³ in SolidWorks, and 578.2 mm³ in COAL.'];
    expect(builtLine({ differences, onlyMarked: ['Bone thread'] })).toBe('wrong');
  });
});

describe('the part in front in SolidWorks, which is the one that is drawn or saved', () => {
  const built = { differences: [] as string[] };
  const design = { id: 'screw', part: { number: 4, built } };
  const from = (proposal: number, designId = 'screw') => ({ designId, proposal });

  it('is the one that is shown', () => {
    expect(partInFront(design, from(4))).toEqual({ number: 4, doubt: null });
    // Somebody else changed the part, and this page doesn't know yet.
    expect(partInFront(design, from(5))).toEqual({ number: 5, doubt: null });
    expect(partInFront({ ...design, part: null }, from(1))).toEqual({ number: 1, doubt: null });
  });

  it('is an older one of the same design, though the panel built none since it was opened', () => {
    expect(partInFront(design, from(3))).toEqual({ number: 3, doubt: 'older' });
    expect(partInFront(design, from(3), { number: 3, isWrong: true }).doubt).toBe('olderWrong');
    // What the panel knows of another one says nothing of this one.
    expect(partInFront(design, from(2), { number: 3, isWrong: true }).doubt).toBe('older');
  });

  it('is one that came out wrong, by the last time it was built', () => {
    const wrong = { ...design, part: { number: 4, built: { differences: ['Its volume is 400 mm³ in SolidWorks, and 578.2 mm³ in COAL.'] } } }; // prettier-ignore
    expect(partInFront(wrong, from(4))).toEqual({ number: 4, doubt: 'wrong' });
    expect(partInFront(design, from(4), { number: 4, isWrong: true }).doubt).toBe('wrong');
    expect(partInFront(wrong, from(4), { number: 4, isWrong: false }).doubt).toBeNull();
  });

  it('is one that COAL built for another design: they are told, and its number is never one of this design', () => {
    for (const number of [3, 4]) {
      expect(partInFront(design, from(number, 'stud'))).toEqual({ number: null, doubt: 'other' });
    }
    expect(partInFront(design, from(4, 'stud'), { number: 4, isWrong: true }).doubt).toBe('other');
  });

  it('is one that COAL did not make: theirs, or the wrong window where COAL made one of this design', () => {
    expect(partInFront(design, null)).toEqual({ number: null, doubt: 'own' });
  });

  it('is what a design begins with that has no part of COAL’s yet, whatever it was built from', () => {
    // A variant that was saved under another name in SolidWorks still says which design it came from.
    const empty = { ...design, part: null };
    for (const front of [from(3, 'stud'), null])
      expect(partInFront(empty, front)).toEqual({ number: null, doubt: null });
  });
});

describe('the marks that no size of a drawing has any more', () => {
  it('can be put away where the part itself is drawn, also one that COAL didn’t make', () => {
    expect(canForgetMarks(true, null)).toBe(true);
    expect(canForgetMarks(true, 'own')).toBe(true);
  });

  it('are not lost where another part is drawn: they are on the one as it is now', () => {
    for (const doubt of ['older', 'olderWrong', 'wrong', 'other'] as const)
      expect(canForgetMarks(true, doubt), doubt).toBe(false);
    // Outside SolidWorks it is COAL's own part, without what the designer added to it.
    expect(canForgetMarks(false, null)).toBe(false);
  });
});

describe('what SolidWorks answers when it did not do it', () => {
  it('is a refusal of the part where that is what is wrong', () => {
    const what = '“Tip”: SolidWorks can’t make that size on these edges.';
    expect(notDone({ error: what })).toEqual({ why: 'failed', what });
    expect(notDone({ error: what, reason: 'something newer' })).toEqual({ why: 'failed', what });
    expect(notDone({})).toEqual({ why: 'failed', what: '' });
  });

  it('is none where the designer stopped it', () => {
    const what = 'you stopped it, so the unfinished part was closed again.';
    expect(notDone({ error: what, reason: 'stopped' })).toEqual({ why: 'stopped', what });
  });

  it('is none where something broke that nobody foresaw: that is ours, and one word tells us what', () => {
    const error = 'something unexpected went wrong (COMException). The log says more.';
    expect(notDone({ error, reason: 'unexpected' })).toEqual({ why: 'unexpected', what: 'COMException' }); // prettier-ignore
    // One from before says no reason, and COAL kept such words as a refusal of the part.
    expect(notDone({ error })).toEqual({ why: 'unexpected', what: 'COMException' });
    expect(notDone({ error: 'No room.', reason: 'unexpected' })).toEqual({ why: 'unexpected', what: 'No room.' }); // prettier-ignore
  });
});

describe('what the assistant is asked to put right', () => {
  it('is the sizes that were sent, and nothing else: each number in it counts as given by the designer', () => {
    const sent = withTyped(sizes, over({ Core: '4,6', Length: '40' })).sizes!;
    expect(whatToFix(sizes, sent)).toBe('Length 40, Core 4.6');
  });

  it('is none of them where the same part was sent again', () => {
    expect(whatToFix(sizes, sizes)).toBe('');
  });

  it('is nothing at all where the part isn’t what is wrong: only a newer one stands by now', () => {
    expect(isToFix([{ code: 'thread_core' }, { code: 'too_thin' }])).toBe(true);
    for (const code of ['overtaken', 'old_page']) expect(isToFix([{ code }]), code).toBe(false);
  });
});

describe('the sheet a drawing goes on', () => {
  const chosen = 'Company A3';

  it('is the one that was chosen, where this computer has it', () => {
    expect(sheetOf(chosen, ['Company A4', chosen])).toEqual({ name: chosen, missing: null, kept: chosen }); // prettier-ignore
    expect(sheetOf(null, [chosen])).toEqual({ name: null, missing: null, kept: null });
  });

  it('is a plain one while nobody has chosen any, and that is no choice to be kept', () => {
    const { kept, ...sheet } = sheetOf(undefined, [chosen]);
    expect([sheet, kept]).toEqual([{ name: null, missing: null }, undefined]);
  });

  it('is a plain one where it is on another computer, and that is said', () => {
    for (const there of [[], ['Company A4']])
      expect(sheetOf(chosen, there)).toEqual({ name: null, missing: chosen, kept: chosen });
  });

  it('is kept as it was chosen, also while nobody knows which ones are there', () => {
    // SolidWorks builds a part, and can't say yet. Nothing is missing for that.
    expect(sheetOf(chosen, null)).toEqual({ name: null, missing: null, kept: chosen });
  });
});

describe('how long the panel waits for SolidWorks', () => {
  const minutes = (n: number) => n * 60_000;

  it('is ten minutes where it can be at one thread for as long', () => {
    expect(waitFor('build', 6)).toBe(minutes(10));
    expect(waitFor('selfTest', 6)).toBe(minutes(10));
    // A change to a part with threads, and taking it back, make all of them anew.
    expect(waitFor('change', 6)).toBe(minutes(10));
    expect(waitFor('undo', 6)).toBe(minutes(10));
    // A version has every turn of them in its files.
    expect(waitFor('collect', 6)).toBe(minutes(10));
  });

  it('is no longer than it was, where it cuts none: a box that is open there is told of sooner', () => {
    for (const action of ['build', 'change', 'undo', 'collect'] as const)
      expect(waitFor(action, 5)).toBe(minutes(3));
    // Of its test such an old one says nothing until all of it is done.
    expect(waitFor('selfTest', 5)).toBe(minutes(10));
  });

  it('is short for what is answered at once', () => {
    for (const bridge of [0, 5, 6]) {
      expect(waitFor('hello', bridge)).toBe(3_000);
      expect(waitFor('openPart', bridge)).toBe(10_000);
      expect(waitFor('draw', bridge)).toBe(minutes(3));
    }
  });
});

describe('what SolidWorks is given to build', () => {
  const recipe = DesignRecipe.parse({
    sizes: [size('Long', 20), size('Wide', 6), size('Pitch', 1), size('Threaded', 8), size('Unknown', null)], // prettier-ignore
    steps: [
      { do: 'pull', name: 'Shaft', plane: 'YZ', outline: { shape: 'circle', diameter: '=Wide' }, from: 0, to: '=Long' }, // prettier-ignore
      { do: 'thread', name: 'Thread', face: '-X', diameter: '=Wide', pitch: '=Pitch', length: '=Threaded' }, // prettier-ignore
    ],
  });
  const solved = solveDesign(recipe);
  if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
  const thread: ThreadFacts = { name: 'Thread', of: 'Thread', step: 'Thread', mark: { at: [0, 0, 0], long: 8 }, cut: false, why: 'many' }; // prettier-ignore
  const facts = { volumes: [565, 0], centres: [[10, 0, 0], null], threads: [thread] };
  const part = { ...recipe, solid: solved.steps, facts };

  it('is every thread beside the steps, where the COAL there cuts them', () => {
    const sent = partToBuild(part, 6);
    expect(sent.threads?.map((t) => t.name)).toEqual(['Thread']);
    expect(sent).toMatchObject({ volumes: [565, 0], centres: [[10, 0, 0], null] });
    expect(sent.sizes.map((s) => s.name)).toEqual(['Long', 'Wide', 'Pitch', 'Threaded']);
  });

  it('is no thread where the COAL there is from before it cut any: it reads past them', () => {
    expect(partToBuild(part, 5)).not.toHaveProperty('threads');
    // Nor of a part from before: there the steps tell of its marks.
    const before = { ...facts, threads: undefined };
    expect(partToBuild({ ...part, facts: before }, 6)).not.toHaveProperty('threads');
  });
});
