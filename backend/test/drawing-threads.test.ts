import { drawingOf, textOf } from '@coal/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { shapeOf } from '../src/modules/designs/read-shape.mjs';
import { NOT_ALL_SIZED, THREADED_OTHER_PARTS, THREADED_ROUND_PARTS } from './cut-parts.mjs';
import { saysEveryNumber, viewsOf } from './drawing-checks';
import { startKernel } from './planned-parts.mjs';

/**
 * The drawings of made-up parts whose threads are really cut, as designers model them: a groove that
 * winds, and a shaft or a hole left in many small pieces (docs/drawings.md#threads).
 */

beforeAll(startKernel);

describe('the drawing of a part with a thread really cut into it', () => {
  // Each is made anew for every number of it, and the kernel takes a second or two over a thread.
  const SLOW = 120_000;
  it.each([
    ['a screw with a hex socket, its thread really cut', 'M12 X 1.75 THREAD'],
    ['a shaft whose thread ends half-way', 'M8 X 1.25 THREAD'],
    ['a collar with a threaded hole across it', 'Ø4.13, M5 X 0.8 THREAD'],
    ['a ring with a thread really cut inside it', 'M12 X 1.5 THREAD'],
    ['a cap with three threaded holes in its recess', '3x Ø3.24 X 4.00 DEEP, M4 X 0.7 THREAD'],
  ])('says every number of %s, and names the thread', { timeout: SLOW }, (name, thread) => {
    const plan = saysEveryNumber(THREADED_ROUND_PARTS[name]!, true);
    expect(plan.sizes.map(textOf)).toContain(thread);
  });

  it.each([['a plate with a threaded hole', 'Ø4.13, M5 X 0.8 THREAD']])(
    'says every number of %s, and names the thread',
    { timeout: SLOW },
    (name, thread) => {
      const plan = saysEveryNumber(THREADED_OTHER_PARTS[name]!, false);
      expect(plan.sizes.map(textOf)).toContain(thread);
    },
  );
});

describe('what a drawing has no size for', () => {
  const gapsOf = (name: string) => {
    const part = NOT_ALL_SIZED[name]!();
    const shape = shapeOf(part);
    const plan = drawingOf(shape, { seen: viewsOf(part, shape) });
    expect(plan.proven).toBe(false);
    return { gaps: plan.gaps, texts: plan.sizes.map(textOf) };
  };

  it('is how far a thread goes whose end is out of sight', () => {
    const { gaps, texts } = gapsOf('a shaft whose thread ends out of sight');
    expect(gaps).toEqual([{ what: 'threadEnd', name: 'M8 X 1.25 THREAD' }]);
    // The rest of the shaft is plain, so it gets its width too.
    expect(texts.sort()).toEqual(['24.00', 'M8 X 1.25 THREAD', 'Ø8.00']);
  });

  it('is a groove cut into an end, and the part is a round one all the same', () => {
    const { gaps, texts } = gapsOf('a cap with a groove in its end');
    expect(gaps).toContainEqual({ what: 'cuts' });
    expect(texts.sort()).toEqual(['10.00', 'Ø12.00', 'Ø36.00']);
  });
});
