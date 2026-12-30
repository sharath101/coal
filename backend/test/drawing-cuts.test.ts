import { beforeAll, describe, it } from 'vitest';
import { OTHER_PARTS, ROUND_PARTS } from './cut-parts.mjs';
import { saysEveryNumber } from './drawing-checks';
import { startKernel } from './planned-parts.mjs';

/** The drawings of made-up parts with holes, slots, windows, flats and pockets in them. */

beforeAll(startKernel);

describe('the drawing of a round part with something cut into it', () => {
  it.each(Object.entries(ROUND_PARTS))('says every number of %s', (_name, part) => {
    saysEveryNumber(part, true);
  });
});

describe('the drawing of a part that is not round', () => {
  it.each(Object.entries(OTHER_PARTS))('says every number of %s', (_name, part) => {
    saysEveryNumber(part, false);
  });
});
