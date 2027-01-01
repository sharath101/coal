import { describe, expect, it } from 'vitest';
import { isOnlyAThread, isSpiralOfAThread } from '../src/modules/designs/left-out';

/**
 * What a part leaves out, read line by line (docs/designs.md#the-assistant). A line taken for a thread that is
 * no more than one is asked for again, or gone once the thread is cut. A designer looks for what is in no
 * list nowhere, and a straight thread in a locking hole holds no screw: so in doubt it is none.
 */

/** The thread's own spiral, and nothing else. */
const ITS_SPIRAL = [
  'the spiral of the thread',
  'The spiral of the M6 × 1 threads: a mark stands there',
  'the thread’s spiral, only marked',
  "the threads' helix",
  'the true helix of the thread in the end wall',
  'the helical groove of the threads (only marks)',
  'the spiral of the 1/4-20 UNC thread in the hole',
  'the spiral of the inch thread',
  'the spiral of the thread: it is marked, not cut',
  'the spiral of the thread. A mark stands in its place.',
];

/** A thread that these steps can cut, though the line may be about another than those of the part. */
const ONLY_A_THREAD = [
  'the thread',
  'the thread, only marked',
  'the thread on the shaft',
  'the M4 thread in the hole',
  'the real thread of the screw: only a mark stands there',
  'the 60° thread',
  'the bone thread on the shaft: a plain shaft stands there',
  'the HA 4.5 thread of the screw',
  'the spiral of the bone thread',
  'the spiral of the thread on the shaft: a plain shaft stands there',
  'the helical thread in the holes',
  'the second start of the thread',
  'the left-handed thread',
  'the double-start thread',
  'the bolt’s thread',
  'the M4 threaded hole: a plain hole stands there',
  'the M6 thread on the shaft, 30 mm long',
];

/** Something else, however near a thread it is. */
const SOMETHING_ELSE = {
  'a thread on a cone, as in a locking hole': [
    'the thread in the cone of the locking holes',
    'the spiral of the thread in the cone of the locking holes',
    'the spiral of the locking thread',
    'the thread in the plate holes that locks the screw heads',
    'the threads that lock the screws',
    'the lock thread',
    'the thread in the combination holes',
    'the thread in the round half of the combination holes',
    'the thread of the six holes: plain countersinks stand there',
    'the screw-head threads of the plate',
    'the double-lead thread of the VA holes',
    'the variable angle thread',
    'the thread on the head of the screw',
    'the threaded holes of the plate',
    'the NPT 1/8 thread in the end',
  ],
  'a thread at an angle': [
    'the M4 threaded hole at 15 degrees in the side',
    'the 15° M4 threaded hole',
    'the M4 thread in the hole at 15 degrees',
    'the tilted M4 hole and its thread',
    'the spiral of the thread at the angled hole',
    'the thread in the hole along the bend',
  ],
  'a thread that changes on its way': [
    'the spiral of the tapered thread',
    'the spiral of the variable pitch thread',
    'the spiral of the thread where its core narrows',
    'the spiral of the thread as it fades out at the head',
    'the spiral of the thread where it runs out',
    'the thread run-out at the head',
    'the thread that starts gradually',
    'the lead-in of the thread',
    'the blunt start of the thread',
    'the spiral of the thread to the end: only to 10 mm',
  ],
  'one of several, and how it is formed': [
    'the spiral of the second thread near the head',
    'the helix of the inner thread for the cap',
    'the helical thread of the set screw',
    'the spiral of the thread in the side hole (no room for it)',
    'the double helix of the thread: only one start is made',
    'the spiral of the thread, with a rounded crest',
    'the root radius of the M6 thread',
    'the thread tolerance 6H',
  ],
  'a flute or a notch cut into it': [
    'the flutes',
    'the spiral flutes of the thread former',
    'the spiral cutting notch at the tip of the thread',
    'the helical cutting edges at the start of the thread',
    'the spiral self-tapping groove through the thread tip',
    'the helical relief behind the thread',
    'the spiral chip channel across the thread',
    'the spiral groove at the end of the thread',
    'the two spiral grooves in the thread',
    'the helical cut in the thread',
    'the cut at the end of the thread',
    'the thread-cutting end',
  ],
  'another thing beside it': [
    'the spiral of the thread and the hex socket',
    'the spiral of the knurl',
    'the diamond knurl beside the thread, a helical pattern',
    'the helical thread of the knurled ring',
    'the spiral of the thread on the moving rod',
    'the screw in the threaded hole',
    'the hole in the thread',
    'the hex socket',
  ],
};

describe('a line of what a part leaves out', () => {
  it.each(ITS_SPIRAL)('is the spiral of a thread, and a thread only: %s', (line) => {
    expect([isSpiralOfAThread(line), isOnlyAThread(line)]).toEqual([true, true]);
  });

  it.each(ONLY_A_THREAD)('is a thread only, and maybe one that isn’t there: %s', (line) => {
    expect([isSpiralOfAThread(line), isOnlyAThread(line)]).toEqual([false, true]);
  });

  for (const [what, lines] of Object.entries(SOMETHING_ELSE)) {
    it.each(lines)(`is ${what}: %s`, (line) => {
      expect([isSpiralOfAThread(line), isOnlyAThread(line)]).toEqual([false, false]);
    });
  }
});
