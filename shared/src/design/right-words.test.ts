import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { inRightWords } from './right-words';
import { SAMPLE_DESIGNS } from './samples';
import { DesignStep, DesignSteps } from './steps';

const body = { do: 'pull', name: 'Body', plane: 'XY', outline: { shape: 'rectangle', length: '=Length', width: '=Width' }, from: 0, to: '=Thickness' }; // prettier-ignore
const cut = (outline: object) => ({ do: 'cut', name: 'Pocket', plane: 'XY', outline, from: 0, to: '=Deep' }); // prettier-ignore
const hole = (more: object) => ({ do: 'hole', name: 'Hole', plane: 'XY', at: [[0, 0]], from: '=Thickness', to: 0, diameter: '=Drill', ...more }); // prettier-ignore
const pocket = { shape: 'rectangle', length: '=Long', width: '=Wide' };
const edges = [{ pick: 'face', face: '+X' }];

/** What is said of a step that the assistant sends after a body. */
const said = (step: object): string[] => {
  const { error } = inRightWords(DesignSteps).safeParse([body, step]);
  return error?.issues.map((i) => `${i.path.join('.')}: ${i.message}`) ?? [];
};

describe('the words the assistant tells a step in', () => {
  it('are held to those there are: a bevel of 2 x 30° was made at 45, and nobody heard of it', () => {
    expect(said({ do: 'bevel', name: 'End', edges, size: '=Bevel', angle: 30 })).toEqual([
      '1: “angle” is no word of “bevel”. It is told by “do”, “name”, “edges”, “size”',
    ]);
    expect(said(cut({ ...pocket, angle: 45 }))).toEqual([
      '1.outline: “angle” is no word of “rectangle”. It is told by “shape”, “at”, “length”, “width”, “corner”', // prettier-ignore
    ]);
    for (const [step, words] of [
      [{ ...body, name: 'Block', draft: 5 }, ['1: “draft” is no word of “pull”']],
      [hole({ slant: 20 }), ['1: “slant” is no word of “hole”']],
      [hole({ tilt: [{ toward: '+Y', by: '=Up', axis: 'X' }] }), ['1.tilt.0: “axis” is no word of “tilt”']], // prettier-ignore
      [hole({ tapped: 'M6' }), ['1: “tapped” is no word of “hole”']],
      [hole({ countersink: { diameter: '=Cone', angle: 90, depth: 1 } }), ['1.countersink: “depth” is no word of “countersink”']], // prettier-ignore
      [hole({ counterbore: { diameter: '=Seat', depth: '=Deep', angle: 90 } }), ['1.counterbore: “angle” is no word of “counterbore”']], // prettier-ignore
      [{ do: 'round', name: 'Edge', edges: [{ ...edges[0], side: '+Y' }], radius: '=R' }, ['1.edges.0: “side” is no word of “face”']], // prettier-ignore
      [{ do: 'round', name: 'Edge', edges: [{ pick: 'along', axis: 'Z', which: 'all' }], radius: '=R' }, ['1.edges.0: “which” is no word of “along”']], // prettier-ignore
      [{ do: 'mirror', name: 'Other', of: ['Hole'], plane: 'YZ', copy: false }, ['1: “copy” is no word of “mirror”']], // prettier-ignore
      [{ do: 'repeat_circle', name: 'Ring', of: 'Hole', axis: 'Z', count: '=Holes', radius: '=R' }, ['1: “radius” is no word of “repeat_circle”']], // prettier-ignore
      [cut({ shape: 'curve', places: [{ at: [0, 0] }, { through: [1, 1], round: 2 }, { at: [2, 0], radius: 1 }] }), ['1.outline.places.1: “round” is no word of a place of an outline', '1.outline.places.2: “radius” is no word of a place of an outline']], // prettier-ignore
      [{ do: 'spin', name: 'Knob', plane: 'XY', axis: 'X', points: [[0, 0], { at: [1, 1], radius: 1 }, [2, 0]] }, ['1.points.1: “radius” is no word of a place of an outline']], // prettier-ignore
    ] as const) {
      expect(said(step).map((line) => line.replace(/\. It is told by .*/, ''))).toEqual(words);
    }
  });

  it('may tell the angle of a bevel where it is the one that each has: 45', () => {
    const bevel = { do: 'bevel', name: 'End', edges, size: '=Bevel' };
    for (const angle of [45, '45', '=45', '= 45']) {
      const { data } = inRightWords(DesignSteps).safeParse([body, { ...bevel, angle }]);
      expect(data, String(angle)).toEqual(DesignSteps.parse([body, bevel]));
    }
    for (const angle of [30, '=Slope', null, '', 45.5]) {
      expect(said({ ...bevel, angle }), String(angle)).toEqual([expect.stringContaining('“angle” is no word of “bevel”')]); // prettier-ignore
    }
  });

  it('may tell one angle by itself, and not as a list of one', () => {
    const tilt = { toward: '+Y', by: '=Up' };
    const { data } = inRightWords(DesignSteps).safeParse([body, hole({ tilt })]);
    expect(data).toEqual(DesignSteps.parse([body, hole({ tilt: [tilt] })]));
    expect(said(hole({ tilt: 20 }))).toEqual([expect.stringMatching(/^1\.tilt: Invalid input/)]);
  });

  it('are taken where each is one there is, and keep what they say', () => {
    for (const { key, recipe } of SAMPLE_DESIGNS) {
      const { data, error } = inRightWords(DesignSteps).safeParse(recipe.steps);
      expect(error?.issues, key).toBeUndefined();
      expect(data, key).toEqual(DesignSteps.parse(recipe.steps));
    }
  });

  it('are those of the steps that are asked for, where these are fewer', () => {
    const bevel = DesignStep.options.find((o) => o.shape.do.value === 'bevel') as z.ZodObject;
    const steps = inRightWords(z.array(bevel.omit({ edges: true })).default([]));
    const [issue] = steps.safeParse([{ do: 'bevel', name: 'End', edges, size: 1 }]).error!.issues;
    expect(issue?.message).toBe('“edges” is no word of “bevel”. It is told by “do”, “name”, “size”'); // prettier-ignore
    expect(steps.parse(undefined)).toEqual([]);
  });

  it('leave what isn’t right in itself to the steps: a number that is missing, or a kind there is none of', () => {
    expect(said({ do: 'bevel', name: 'End', edges })).toEqual([expect.stringMatching(/^1\.size: Invalid input/)]); // prettier-ignore
    expect(said({ do: 'chamfer', name: 'End', edges, size: 1 })).toEqual([expect.stringMatching(/^1\.do: /)]); // prettier-ignore
    expect(said(cut({ shape: 'hexagon', size: 4 }))).toEqual([expect.stringMatching(/^1\.outline\.shape: /)]); // prettier-ignore
    expect(inRightWords(DesignSteps).safeParse('none').success).toBe(false);
  });

  it('are read on in a part that is kept, whatever is in it', () => {
    const [kept] = DesignSteps.parse([{ ...body, draft: 5 }]);
    expect(kept).toEqual(body);
  });
});
