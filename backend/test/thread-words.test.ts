import type { DesignStep } from '@coal/shared';
import { describe, expect, it } from 'vitest';
import { aiToolDefs } from '../src/modules/ai/tools';

/**
 * The words of a thread, where the assistant's steps come in. The schema dropped the ones it didn't know, and
 * a hole's thread that was told with its “length” went to the bottom.
 */
const told = { diameter: '=Thread', pitch: '=Pitch' };
const inHole = (thread: object) => ({ do: 'hole', name: 'Tapped hole', plane: 'XY', at: [[0, 0]], from: '=Thickness', to: 0, diameter: '=Drill', thread: { ...told, ...thread } }); // prettier-ignore
const onShaft = (thread: object) => ({ do: 'thread', name: 'Bone thread', face: '+X', length: '=Length', ...told, ...thread }); // prettier-ignore
const sent = (name: string, step: object) => {
  const { input } = aiToolDefs({ design: true }).find((t) => t.name === name)!;
  return input.safeParse({ title: 'A made-up part', sizes: [], steps: [step] });
};
/** What is wrong with it, each with its place. */
const wrong = (name: string, step: object) =>
  sent(name, step).error?.issues.map((i) => `${i.path.join('.')}: ${i.message}`) ?? [];

describe('a thread that the assistant tells in other words', () => {
  it.each(['propose_design', 'propose_change'])('is put into the right ones by %s', (name) => {
    const { data } = sent(name, inHole({ length: '=Depth', leftHanded: true }));
    expect((data?.steps as DesignStep[])[0]).toMatchObject({ thread: { depth: '=Depth', left: true } }); // prettier-ignore
    expect(wrong(name, inHole({ standard: 'M4' }))[0]).toMatch(/: “standard” is no word of a thread in a hole/); // prettier-ignore
  });
});

describe('the form of a thread that is told in a change to the open part', () => {
  const form = { core: '=Core', crest: '=Crest', slanted: '=Slanted side', steep: '=Steep side', steepFaces: '-X' }; // prettier-ignore

  it('is sent back by its name, with what to do: a mark has none, and the core they gave was lost', () => {
    for (const step of [onShaft({ form }), inHole({ form })]) {
      const [problem, ...more] = wrong('propose_change', step);
      expect(more).toEqual([]);
      expect(problem).toMatch(/^steps\.0(\.thread)?: “form” has no place in a change: a thread is only marked there/); // prettier-ignore
      expect(problem).toMatch(/say in your answer that its core and its sides are not on the part/);
      expect(problem).toMatch(/built from this design.*propose_design/);
      // A whole part is made with it.
      expect(wrong('propose_design', step)).toEqual([]);
    }
  });

  it('is in no list of the words there are, and neither is a mark: every thread is one there', () => {
    for (const step of [onShaft({ standard: 'HA' }), inHole({ standard: 'M4' })]) {
      const [problem] = wrong('propose_change', step);
      expect(problem).toContain('“standard” is no word of a thread');
      expect(problem).toContain('“pitch”');
      expect(problem).not.toMatch(/“form”|“onlyMark”/);
      expect(wrong('propose_design', step)[0]).toMatch(/“form”.*“onlyMark”/);
    }
    // That it is only marked is so, and may be said.
    expect(wrong('propose_change', inHole({ onlyMark: true }))).toEqual([]);
  });
});
