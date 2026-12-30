import { drawingOf, textOf } from '@coal/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { shapeOf } from '../src/modules/designs/read-shape.mjs';
import { NOT_ALL_SIZED, OTHER_PARTS, ROUND_PARTS } from './cut-parts.mjs';
import { saysEveryNumber, viewsOf } from './drawing-checks';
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

describe('what is said of an edge that is slanted or rounded', () => {
  const textsOf = (name: string) => {
    const { make, numbers } = { ...ROUND_PARTS, ...OTHER_PARTS }[name]!;
    const part = make(numbers);
    const shape = shapeOf(part);
    return drawingOf(shape, { seen: viewsOf(part, shape) }).sizes.map(textOf);
  };

  it.each([
    // All round a face it is one size, over its corners too; and the same on the other side is two.
    ['a plate whose edge is slanted all round', ['0.50 X 45° ALL ROUND']],
    ['a plate with rounded corners, its edge rounded all round on both sides', ['2x R1.00 ALL ROUND', '4x R4.00']], // prettier-ignore
    ['a frame whose window has a slanted edge all round', ['0.60 X 45° ALL ROUND']],
    // Round a hole it is said with the hole: which goes right through, and is not as deep as its wall.
    ['a plate with holes, every edge of its upper side rounded', ['2x Ø5.00, EDGE R0.50', 'R0.50 ALL ROUND']], // prettier-ignore
    ['a flange with holes whose edge is rounded', ['4x Ø5.00, EDGE R0.60']],
    // A pocket is as deep as its floor, and not only as far as its wall goes.
    ['a plate with a pocket whose floor has a rounded edge', ['14.00 X 5.00 DEEP, FLOOR R1.00']],
    // At the top of a boss and at its foot, and a pin that comes out on both sides is one.
    ['a plate with a boss on it, and a hole through both', ['Ø4.00', 'Ø10.00', '0.60 X 45°', 'R1.00']], // prettier-ignore
    ['a plate with two studs, and a pin right through it', ['2x Ø6.00', 'Ø4.00']],
  ])('of %s', (name, said) => {
    const texts = textsOf(name);
    for (const text of said) expect(texts.filter((t) => t === text)).toHaveLength(1);
    expect(texts.filter((t) => t.includes('DEEP'))).toEqual(said.filter((t) => t.includes('DEEP')));
  });
});

describe('what is said of a ball, a dome and a round nose', () => {
  const textsOf = (name: string) => {
    const { make, numbers } = ROUND_PARTS[name]!;
    const part = make(numbers);
    const shape = shapeOf(part);
    return drawingOf(shape, { seen: viewsOf(part, shape) })
      .sizes.map(textOf)
      .sort();
  };

  it.each([
    // One radius for the ball: that its middle is on the middle line is plain to see. The neck by how
    // thin it is. Made of short straight pieces it had some twelve sizes that nobody typed.
    ['a shaft with a ball head and a rounded neck', ['40.00', 'R2.50', 'R5.00', 'Ø4.00', 'Ø6.00']],
    ['a ball head with a hex socket in its flat top', ['34.00', 'HEX 4.00 X 3.50 DEEP', 'R5.00', 'Ø5.00', 'Ø6.40']], // prettier-ignore
    ['a ball head with two flats', ['11.00', '40.00', 'R7.00', 'Ø6.00']],
    // The edge where the hole comes out is one edge of the hole and of the ball.
    ['a tube with a ball at its end', ['34.00', 'R6.00', 'Ø3.00', 'Ø7.00']],
    ['a pin that is round at both ends', ['25.00', '2x R3.00', 'Ø6.00']],
    ['a button, a shallow dome on a thin disc', ['5.00', 'R10.00', 'Ø12.00']],
  ])('of %s', (name, said) => {
    expect(textsOf(name)).toEqual(said);
  });
});

describe('the thread that is marked on a stud', () => {
  const { make, numbers } = OTHER_PARTS['a shaft with a waist, and a pin on its side']!;
  const part = () => make(numbers);
  // Threads are no part of a shape: they are read beside it, by the round edge that each starts from.
  const M14 = {
    name: 'M14 x 2',
    middle: [9, 0, 0] as [number, number, number],
    radius: 7,
    long: null,
  };

  it('is said with how wide that is, also where it is seen from its side only', () => {
    const [solid, shape] = [part(), shapeOf(part())];
    const plan = drawingOf(shape, { seen: viewsOf(solid, shape), threads: [M14] });
    expect(plan.sizes.map(textOf)).toContain('Ø14.00, M14 X 2 THREAD');
    expect(plan).toMatchObject({ proven: true, gaps: [] });
  });

  it('is named as missing with a stud that has no size', () => {
    const shape = shapeOf(part());
    // Nothing is seen of the part from any side, so nothing of it gets a size.
    const blind = viewsOf(part(), shape).map((v) => ({ ...v, lines: [], hatched: [] }));
    const plan = drawingOf(shape, { seen: blind, threads: [M14] });
    expect(plan.gaps).toContainEqual({ what: 'threads' });
  });
});

describe('a shape that COAL has no size for', () => {
  it.each([
    ['a plate with a boss that narrows', { what: 'rounds', count: 1 }],
    // Drawn as a straight one it would be made wrong.
    ['a plate with a hole that leans by two degrees', { what: 'rounds', count: 1 }],
    ['a block with a hole that ends in a ball', { what: 'rounds', count: 1 }],
    ['a shaft with two flats of unlike depth, one across from the other', { what: 'cuts' }],
  ])('is named: %s', (name, gap) => {
    const part = NOT_ALL_SIZED[name]!();
    const shape = shapeOf(part);
    const plan = drawingOf(shape, { seen: viewsOf(part, shape) });
    expect(plan).toMatchObject({ proven: false, gaps: [gap] });
  });
});
