import { describe, expect, it } from 'vitest';
import { DOUBTS } from '../schemas/designs';
import { ownCores, straightInLocking, thinCores, unaskedMarks, untrueSources } from './open-part';
import type { DesignSize, DesignStep, SolidStep } from './steps';

const size = (
  name: string,
  value: number,
  unit: DesignSize['unit'] = 'mm',
  source: DesignSize['source'] = 'given',
): DesignSize => ({ name, value, unit, source, from: '', confirmed: false });

describe('the words designers use of a thread', () => {
  const untrue = (said: string, s: DesignSize, read = '') =>
    untrueSources([s], { said, read, known: [] });

  it('say how many ridges wind side by side', () => {
    const starts = (n: number) => size('Starts', n, 'count');
    for (const said of ['pedicle screw 6.5 x 40 double lead', 'Dual-lead thread', 'twin start', 'a double threaded screw']) {
      expect(untrue(said, starts(2)), said).toEqual([]);
      expect(untrue(said, starts(3)), said).toHaveLength(1);
    } // prettier-ignore
    expect(untrue('triple start thread', starts(3))).toEqual([]);
    expect(untrue('single lead', starts(1))).toEqual([]);
    // Twice as wide is no thread with two starts.
    expect(untrue('make it double the width', starts(2))).toHaveLength(1);
  });

  it('say an angle for both sides together: 60° is 30 at each', () => {
    expect(untrue('thread angle 60', size('Side angle', 30, 'deg'))).toEqual([]);
    expect(untrue('thread angle 60', size('Side angle', 60, 'deg'))).toEqual([]);
    expect(untrue('thread angle 60', size('Side angle', 20, 'deg'))).toHaveLength(1);
    expect(untrue('see it', size('Side angle', 30, 'deg', 'stated'), 'Thread angle 60°')).toEqual([]); // prettier-ignore
    // A length is never half of what they wrote.
    expect(untrue('60 long', size('Half', 30))).toHaveLength(1);
  });

  it('say how wide an inch thread is and how coarse by its name: 1/4-20 is 6.35 and 1.27', () => {
    const said = 'handle 30 dia with a 1/4-20 tapped hole 12 deep';
    expect(untrue(said, size('Thread', 6.35))).toEqual([]);
    expect(untrue(said, size('Pitch', 1.27))).toEqual([]);
    expect(untrue('1/4"-20 UNC', size('Thread', 6.35))).toEqual([]);
    // Rounded one way or another.
    for (const wide of [7.9375, 7.938, 7.94]) {
      expect(untrue('5/16-18 in the end', size('Thread', wide)), String(wide)).toEqual([]);
    }
    expect(untrue('see it', size('Thread', 4.17, 'mm', 'stated'), 'Set screw #8-32')).toEqual([]);
    // It says nothing of its drill, and nothing of any other thread.
    expect(untrue(said, size('Drill', 5.1))).toHaveLength(1);
    expect(untrue(said, size('Thread', 7.938))).toHaveLength(1);
    expect(untrue('a hole 1/4 of the way along', size('Thread', 6.35))).toHaveLength(1);
    // M8 names no pitch: the usual one is proposed. Nor is it named by how long the screws are.
    expect(untrue('M8 bolt', size('Pitch', 1.25))).toHaveLength(1);
    expect(untrue('M5 bolts, 8-32 mm long', size('Pitch', 0.8))).toHaveLength(1);
  });
});

describe('unaskedMarks (R23)', () => {
  const onShaft = { do: 'thread', name: 'Bone thread', onlyMark: true } as DesignStep;
  const inHole = { do: 'hole', name: 'Tapped hole', thread: { onlyMark: true } } as DesignStep;

  it('finds each thread that would only be marked though nobody asked for that', () => {
    const cut = { do: 'thread', name: 'Other thread' } as DesignStep;
    const said = 'bone screw 6 x 40, pitch 2.5';
    expect(unaskedMarks([onShaft, inHole, cut], said)).toEqual(['Bone thread', 'Tapped hole']);
  });

  it('takes the designer’s own words for it, however they say it', () => {
    for (const said of [
      'plate 3 thick, two M3 holes, show thread only',
      'cut the M6 on the shaft, the two M3 holes only marked',
      'cosmetic thread please',
      'dont cut the thread',
      'M4 thread, not cut',
      'no real thread',
      'threads need not be modelled',
      'real thread is not required',
      'just mark the thread for now',
      'mark the M3 threads',
      'M6 bolt, thread is cosmetic only',
      'no. i said the thread is cosmetic',
      'the thread is cosmetic',
      'thread is only for show',
      'threads are only to be shown, not cut',
      'threads are not to be modelled',
      'the threads are not to be cut',
      'thread does not need to be cut',
      "thread doesn't need to be real",
      'the thread need not be cut',
      'no need for real thread',
      'thread representation only',
      'use thread symbol only',
      'dummy thread is ok',
      'simplified thread please',
      'thread for reference only',
      'thread as annotation',
      'M6 bolt cosmetic thread',
      'show thread only',
      'mark the thread',
      'dont model thread',
      'do not cut threads',
      'thread should not be cut',
      'thread must not be modelled',
      'plain shaft with thread callout',
      'i will cut the thread later',
      'keep threads as cosmetic',
      'thread was fine as a mark',
      'the thread is to be marked only',
      'threads are marked only please',
      'leave the thread out, plain hole with M4 note',
      'thread is not required in the model',
      'no threads in the 3d model',
      'plain 3.3 hole, M4 thread in the drawing only',
      // What comes after it takes nothing back: “make it” is only how they say go ahead.
      'M6 bolt 30 long, cosmetic thread. make it',
      'make the thread cosmetic. also fix the head height to 4',
      'M3 holes cosmetic, the M6 real',
    ]) {
      expect(unaskedMarks([onShaft], said), said).toEqual([]);
    }
  });

  it('does not take a complaint for a wish, nor another mark for one of a thread', () => {
    for (const said of [
      'why no thread? make it real',
      'why is the thread only marked?',
      'the thread is only marked, make it real',
      'thread is not cut',
      'you did not cut the thread',
      'M6 bolt 30 mm long full thread',
      'a plate with a laser marked number',
      'no real thread in the part, make it',
      'thread not cut. please fix',
      'solidworks could not cut the thread',
      'you have not cut the thread',
      'where is the thread, only a mark i see',
      'thread is not real',
      'i see only a mark on the shaft, i need a real thread',
      'bone screw 4.5 x 40 with a laser mark ring near the thread',
      'M6 bolt with a marking groove at the end of the thread',
      'just show me a bone screw 4.5 x 40',
      'cage with marker holes and M4 threaded hole',
      'screw 4.5, not a model from the market',
      'bolt M6 without cut outs',
      'show me only the screw first',
      'make real thread not cosmetic',
      'cosmetic thread is not ok, cut it',
      'dont just mark it',
      'not a mark, a real thread',
      'the thread should be modelled, no cosmetic',
      'the thread is cosmetic, make it real',
      'the thread is only cosmetic, i need a real one',
      'the thread is only marked',
      'you only marked the thread',
      'the thread is still cosmetic',
      'i can see only a cosmetic thread',
      'cosmetic thread is not enough',
      'the thread is cosmetic, cut it',
      'the thread is cosmetic. please fix',
      'i dont see a real thread',
      'do not cut the slot, thread M6',
      'the slot must not cut the thread',
      'dummy implant with M4 thread',
    ]) {
      expect(unaskedMarks([onShaft], said), said).toHaveLength(1);
    }
  });

  it('leaves a mark that was asked for earlier, in a chat that no longer holds the words', () => {
    const kept = { ...onShaft, onlyMark: 'asked' } as unknown as SolidStep;
    expect(unaskedMarks([onShaft, inHole], 'make it 45 long', [kept])).toHaveLength(1);
    // One that COAL only marked for want of its form was never asked for.
    const formless = { ...onShaft, onlyMark: 'no_form' } as unknown as SolidStep;
    expect(unaskedMarks([onShaft], 'make it 45 long', [formless])).toHaveLength(1);
  });
});

describe('straightInLocking', () => {
  const hole = (name: string, diameter?: number) => ({ do: 'hole', name, ...(diameter && { thread: { diameter, pitch: 0.6 } }) }) as SolidStep; // prettier-ignore
  const told = (steps: SolidStep[], said: string, more: { title?: string; leftOut?: string[] } = {}) =>
    straightInLocking(steps, { said, title: 'Six-hole plate', leftOut: [], ...more }).map((p) => p.step); // prettier-ignore

  it('sends back a straight thread in the holes of locking screws', () => {
    // As the assistant sent it, though its instructions say never to.
    const asSent = [hole('Locking hole', 3.5)];
    const said =
      '6 hole locking plate for 3.5 screws, 80 long, threaded holes. Propose it, no questions.';
    const [problem] = straightInLocking(asSent, { said, title: 'Six-hole locking plate', leftOut: [] }); // prettier-ignore
    expect(problem).toMatchObject({ step: 'Locking hole', code: 'locking_hole' });
    expect(problem!.detail).toContain('no locking screw holds in it');
    expect(problem!.help).toContain('plain cone');
    // Whatever the hole is called, where somebody speaks of locking.
    for (const words of [
      said,
      'LCP for the radius, 5 holes',
      'plate with self-locking screws',
      'variable angle locked plate',
      'the screws lock in the plate',
      // The other usual words for such a plate.
      'An angle-stable plate with threaded holes',
      'angle stable plate 80 long, 6 threaded holes for 3.5 screws',
      'A plate with angular stable screws, threaded holes',
      'plate for more angular stability, threaded holes',
      'A VA plate, 2.7 variable angle, with threaded holes',
      'Variable-angle plate, 6 threaded holes',
      'Plate for fixed-angle screws, with threaded holes',
      'fixed angled screws in a plate, threaded holes',
      'plate for threaded head screws 3.5, 6 holes',
    ]) {
      expect(told([hole('Screw hole', 3.5)], words), words).toEqual(['Screw hole']);
    }
    expect(told([hole('Screw hole', 3.5)], 'a plate', { title: 'Locking plate' })).toHaveLength(1);
    expect(told([hole('Screw hole', 3.5)], 'a plate', { leftOut: ['the conical thread of a locking hole: a straight thread stands in each hole'] })).toHaveLength(1); // prettier-ignore
    expect(told([hole('Locking hole', 3.5)], 'a plate with six holes')).toHaveLength(1);
    // The name of the screw is no wish for its thread in the plate.
    for (const words of [
      'locking plate for M3.5 screws',
      'locking plate, screw M3.5, threaded holes',
      'locking plate, six holes for M3.5 x 0.6 locking screws',
      'locking plate, no straight threads please',
    ]) {
      expect(told([hole('Screw hole', 3.5)], words), words).toHaveLength(1);
    }
  });

  it('says what to do in each case, and is only a doubt where the hole isn’t called a locking one', () => {
    const asked = (name: string) => straightInLocking([hole(name, 8)], { said: 'nail with two locking holes, thread in the top', title: 'Nail', leftOut: [] })[0]!; // prettier-ignore
    const doubt = asked('Top hole');
    expect(doubt.code).toBe('locking_thread');
    expect(doubt.help).toMatch(/^For a locking screw give the hole a plain cone .* and no thread, name the thread in “leftOut”/); // prettier-ignore
    // Asked once, the assistant took “threaded holes” for a wish for an ordinary thread.
    expect(doubt.help).toContain('That is meant by “threaded holes” of a locking plate, too.');
    // That no locking screw holds in it is so of a hole for one, and of no other: the thread in the top of a nail is right.
    expect(doubt.help).toMatch(/Only where the hole is for something else, send it again as it is\. So too where they asked in so many words .*: then say in your answer that no locking screw holds in it\.$/); // prettier-ignore
    const refused = asked('Lower locking hole');
    expect([refused.code, DOUBTS].flat()).toEqual(['locking_hole', 'locking_thread', 'thin_core']);
    expect(refused.help).toContain('call it “Screw hole” and send it again');
  });

  it('leaves the thread that stands in that hole already, once they knew that something there locks', () => {
    const nail = 'nail 12 dia, locking hole 5 at the lower end, thread in the top';
    const top = [hole('Top thread', 8)];
    const next = (since: string, steps: SolidStep[], solid: SolidStep[], before: string) =>
      straightInLocking(steps, { said: `${before}\n${since}`, title: 'A made-up part', leftOut: [] }, { solid, since }).map((p) => p.step); // prettier-ignore
    for (const words of ['make it 360 long', 'the locking hole 5 lower']) {
      expect(next(words, top, top, nail), words).toEqual([]);
    }
    // Another thread in it, or one in another hole, is new to them.
    expect(next('a bit wider at the top', [hole('Top thread', 10)], top, nail)).toHaveLength(1);
    expect(next('and one more thread', [...top, hole('Side hole', 8)], top, nail)).toEqual(['Side hole']); // prettier-ignore
    // Nothing locked there until now, so nobody has asked them.
    const plate = [hole('Screw hole', 3.5)];
    const plain = 'plate 80 long, 6 threaded holes for 3.5 screws';
    expect(told(plate, plain)).toEqual([]);
    expect(next('it is a locking plate', plate, plate, plain)).toEqual(['Screw hole']);
    expect(next('5 longer', plate, plate, `${plain}\nit is a locking plate`)).toEqual([]);
    // One that is called a locking hole has none, however long it has stood there.
    const locking = [hole('Locking hole', 3.5)];
    expect(next('5 longer', locking, locking, 'locking plate')).toEqual(['Locking hole']);
  });

  it('leaves the threads that are something else, or that they asked for by name', () => {
    const plate = '6 hole locking plate for 3.5 screws, 80 long';
    expect(told([hole('Locking hole')], plate)).toEqual([]);
    for (const [name, diameter, words] of [
      ['Screw hole', 5, 'locking plate, the holes tapped M5 x 0.8'],
      ['Screw hole', 5, 'locking plate with M5 holes for the screws'],
      ['Locking hole', 5, 'locking holes with an M5x0.8 thread'],
      ['Screw hole', 6.35, 'locking plate with 1/4-20 holes'],
      [
        'Screw hole',
        3.5,
        'locking plate, straight thread in the holes, that is how our screws are',
      ],
      ['Screw hole', 3.5, 'locking plate with cylindrical threads'],
      ['Locking hole', 3.5, `${plate}. put a normal thread, it is only for a 3D print`],
      ['Inserter hole', 4, `${plate}, and a tapped hole for the inserter`],
      ['Guide thread', 6, `drill guide for a ${plate}`],
      ['Set screw hole', 3, `${plate}, held by a set screw`],
      [
        'Bolt thread',
        8,
        'nail 11 dia, proximal locking hole 6.5, thread in the top for the insertion bolt',
      ],
      ['Nail end thread', 8, 'nail 11 dia, proximal locking hole 6.5, thread in the top'],
      ['Knob hole', 6, `${plate}\nnow a knob with a threaded hole`],
      // Nothing here locks a screw.
      ['Screw hole', 4, 'a plate with six tapped holes'],
      ['Screw hole', 4, 'non-locking plate, tapped holes'],
      ['Nut thread', 8, 'handle with a locking nut'],
      ['End hole', 6, 'knob with a lock ring and a threaded hole in its end'],
    ] as const) {
      expect(told([hole(name, diameter)], words), words).toEqual([]);
    }
    // Of two kinds of holes only the one that locks is told.
    expect(told([hole('Locking hole', 3.5), hole('Inserter hole', 4)], `${plate}, M4 for the inserter`)).toEqual(['Locking hole']); // prettier-ignore
  });
});

describe('thinCores', () => {
  const screw = (diameter: number, pitch: number, core: number, source: DesignSize['source'] = 'proposed', told = '=Core') => ({
    sizes: [size('Width', diameter), size('Pitch', pitch), size('Core', core, 'mm', source)],
    steps: [{ do: 'thread', name: 'Bone thread', diameter: '=Width', pitch: '=Pitch', form: { core: told } }] as DesignStep[],
    solid: [{ do: 'thread', name: 'Bone thread', diameter, pitch, form: { core, crest: 0.2, front: 25, back: 5 } }] as SolidStep[],
  }); // prettier-ignore
  type Screw = ReturnType<typeof screw>;
  /** What is asked of a screw when another stands: `since` is what they wrote after that one was made. */
  const next = (now: Screw, before: string, since: string, { solid }: Screw = now) =>
    thinCores(now, `${before}\n${since}`, { solid, since });

  it('sends back a core of the assistant’s own that is less than two thirds of the width', () => {
    const [problem] = thinCores(screw(6.5, 2.75, 3), 'pedicle screw 6.5 x 40');
    expect(problem).toMatchObject({ step: 'Bone thread', code: 'thin_core' });
    expect(problem!.help).toContain('Propose 4.3 instead');
    // By what it says it takes it from as well, and worked out from the width alone.
    expect(thinCores(screw(4, 1.75, 1.9), 'bone screw 4 x 30')).toHaveLength(1);
    expect(thinCores(screw(6.5, 2.75, 3.25, 'proposed', '=Width/2'), 'bone screw')).toHaveLength(1);
    // Two thirds of the width, however finely told, is what it is to propose. A tenth less is thin.
    for (const core of [4.3, 4.333, 4.33, 4.8]) {
      expect(thinCores(screw(6.5, 2.75, core), 'pedicle screw'), String(core)).toEqual([]);
    }
    for (const core of [3.8, 4.2]) {
      expect(thinCores(screw(6.5, 2.75, core), 'pedicle screw'), String(core)).toHaveLength(1);
    }
    // It is told once and taken when it is sent again, so it says when that is right.
    expect(problem!.help).toMatch(/Where they asked for it so thin, .* send the part again as it is, and ask them how wide it is to be\.$/); // prettier-ignore
  });

  it('leaves one that is theirs: given, drawn, of a screw they named, or in the part they have', () => {
    expect(thinCores(screw(6.5, 2.75, 3, 'given'), 'screw 6.5, core 3')).toEqual([]);
    expect(thinCores(screw(6.5, 2.75, 3, 'read_off'), 'make this screw')).toEqual([]);
    for (const said of ['cancellous screw 6.5 x 40', 'HB 6.5', 'bone screw 6.5 x 40, HB thread', 'ISO 5835, 6.5 wide', 'spongy bone screw ISO 5835', 'cannulated cancellous screw 6.5']) {
      expect(thinCores(screw(6.5, 2.75, 3), said), said).toEqual([]);
    } // prettier-ignore
    expect(thinCores(screw(4.5, 2.18, 2.92), 'HD 4.5 screw, 40 long')).toEqual([]);
    expect(thinCores(screw(4.5, 2.18, 2.92), 'screw 4.5 of ISO 9268')).toEqual([]);
    // Another thin core than that screw has is nobody's.
    expect(thinCores(screw(6.5, 2.75, 2.8), 'cancellous screw 6.5 x 40')).toHaveLength(1);
    expect(next(screw(6.5, 2.75, 3), 'a screw', 'make it longer')).toEqual([]);
  });

  /**
   * What a designer writes next where a cancellous screw 6.5 x 60 stands, with the core of its standard. Once that core
   * stayed in the pedicle screw they asked for, and nobody heard of it. And once it was held up in the same screw for the
   * word “screw” alone, and was to be made thicker because they wanted it longer.
   */
  const FIRST = 'cancellous screw 6.5 x 60';
  const AFTER_IT = {
    'another screw': [
      'now a pedicle screw 6.5 x 45',
      'now a pedicle screw\n6.5 x 45',
      'the same as a pedicle screw',
      'now pedicle 6.5 x 45',
      'pedicel screw 6.5 x 45',
      'polyaxial screw 6.5 x 45',
      'lag screw 6.5 x 45',
      'locking screw 6.5 x 45',
      'headless compression screw 6.5 x 45',
      'iliac screw 6.5 x 80',
      'hip screw 6.5 x 80',
      'interference screw 6.5 x 25',
      'a bone anchor 6.5 wide',
      'cortical screw 6.5 x 45',
      'make it with HA thread',
      'make it a normal screw',
      'another screw, 6.5 x 45',
      'another type of screw',
      'a new screw 45 long',
      'the other one 45 long',
      'now a screw 6.5 x 45',
      'now i need a screw 6.5 x 45',
      'now a rod with a bone thread 6.5 at its end',
      'one more screw 70 long',
      'one more, 6.5 x 45',
      'next screw 6.5 x 45',
      // Both kinds in one line: which of them they want, COAL can't tell for certain.
      'change cancellous to pedicle screw 6.5 x 45',
      'i dont want cancellous, make pedicle screw 6.5 x 45',
      'pedicle screw 6.5 x 45 instead of the cancellous',
      'not a cancellous screw, a pedicle screw',
      'pedicle screw 6.5 x 45, it goes into cancellous bone',
      'i dont want cancellous',
      'no cancellous thread',
    ],
    'the same screw': [
      '5 longer',
      'make it 70 long',
      'length 70',
      'increase the length to 70',
      'full thread',
      'fully threaded please',
      'make the thread 30 long',
      'why is the thread only marked?',
      'the screw 70 long',
      'make the screw 5 longer',
      'same screw, but left-handed',
      'same screw 70 long',
      'this screw but 70 long',
      'my screw must be 70',
      'increase length of the screw',
      'screw length 65',
      // Without “the”, as designers write.
      'make screw 70 long',
      'make screw longer',
      'screw should be 70 long',
      'increase screw to 70',
      'shorten screw by 5',
      'screw is too short. 70 mm',
      'need screw 70 long',
      'also need 70 long screw',
      'add hex socket to screw',
      'make screw cannulated 3.2',
      'length of screw 70',
      'screw total length 70',
      'screw overall length 70',
      'screw 70 long pls',
      'pls make screw little longer',
      'thread full length of screw',
      'screw tip more sharp',
      'make cancellous screw 70 long',
      // Something about it is new, or one more, and not the screw.
      'now a bit longer',
      'now a hex socket in the head',
      'now a hole through screw',
      'new length 70',
      'new screw length 70',
      'another 5 mm longer',
      'one more hole in the head',
      'one more thing make screw longer',
      'next make screw 70 long',
      'other end of screw rounded',
      'it goes into cancellous bone',
    ],
  };

  it.each(AFTER_IT['another screw'])('asks of another screw than the one before: %s', (words) => {
    expect(next(screw(6.5, 2.75, 3), FIRST, words)).toHaveLength(1);
    // Also in a chat where no such part stands yet.
    expect(thinCores(screw(6.5, 2.75, 3), `${FIRST}\n${words}`)).toHaveLength(1);
  });

  it.each(AFTER_IT['the same screw'])('asks nothing of the screw they have: %s', (words) => {
    expect(next(screw(6.5, 2.75, 3), FIRST, words)).toEqual([]);
    expect(thinCores(screw(6.5, 2.75, 3), `${FIRST}\n${words}`)).toEqual([]);
  });

  it('goes by the screw they asked for last, also where the assistant asked them something in between', () => {
    const cancellous = screw(6.5, 2.75, 3);
    expect(next(cancellous, FIRST, 'now a pedicle screw 6.5 x 45\nno, make it a cancellous one')).toEqual([]); // prettier-ignore
    const asked = 'now a pedicle screw 6.5 x 45';
    expect(next(cancellous, FIRST, `${asked}\nfull thread`)).toHaveLength(1);
    // Asked about once, and made so all the same: from then on it is the screw they have.
    expect(next(cancellous, `${FIRST}\n${asked}`, '5 longer')).toEqual([]);
    expect(next(cancellous, `${FIRST}\n${asked}`, 'make pedicle screw 5 longer')).toEqual([]);
    expect(next(cancellous, `${FIRST}\n${asked}`, 'now a lag screw')).toHaveLength(1);
    // In a chat of its own nobody has said which kind it is.
    expect(next(cancellous, '', 'make pedicle screw 5 longer')).toHaveLength(1);
    // Another width of the kind they named.
    expect(next(screw(4, 1.75, 1.9), FIRST, 'make it 4 dia', cancellous)).toEqual([]);
  });

  it('knows a core only on a thread as wide and as coarse as the one they have', () => {
    // Asked about once at 4.5, where 3 is two thirds of it. At 6.5 it is less than half.
    const [narrow, first, words] = [
      screw(4.5, 1.75, 3),
      'bone screw 4.5 x 40',
      'ok. make it 6.5 dia',
    ];
    expect(next(screw(6.5, 2.75, 3), first, words, narrow)).toHaveLength(1);
    expect(next(screw(6.5, 1.75, 3), first, words, narrow)).toHaveLength(1);
    // And each new one that isn't thin is still theirs to check, once.
    const asked = (now: Screw) => ownCores(now, `${first}\n${words}`, { solid: narrow.solid, since: words }).map((c) => c.core); // prettier-ignore
    expect(asked(screw(6.5, 2.75, 4.3))).toEqual([4.3]);
    expect(asked(screw(4.5, 2, 3))).toEqual([3]);
    expect(asked(screw(4.5, 1.75, 3))).toEqual([]);
  });

  it('counts one that they checked for the screw they have, and for no other', () => {
    // Of a pedicle screw that they never saw COAL said that they had checked its core, for they had that of a cancellous one.
    const checked = (now: Screw) => ({ ...now, sizes: now.sizes.map((s) => ({ ...s, confirmed: true })) }); // prettier-ignore
    const cancellous = checked(screw(6.5, 2.75, 3));
    expect(next(cancellous, FIRST, 'now a pedicle screw 6.5 x 45')).toHaveLength(1);
    expect(next(cancellous, FIRST, 'make screw 70 long')).toEqual([]);
    expect(next(checked(screw(8, 2.75, 3)), FIRST, 'make it 8 dia', cancellous)).toHaveLength(1);
    // The sizes it comes from are told with it: nobody has checked them for this one.
    const words = 'now a pedicle screw 6.5 x 45';
    const sizesOf = (now: Screw) => ownCores(now, `${FIRST}\n${words}`, { solid: cancellous.solid, since: words }).map((c) => c.sizes); // prettier-ignore
    expect(sizesOf(cancellous)).toEqual([['Core']]);
    expect(sizesOf(checked(screw(6.5, 2.75, 3.25, 'proposed', '=Width/2')))).toEqual([[]]);
  });
});
