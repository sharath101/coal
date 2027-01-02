import { DesignRecipe, solveDesign, type Design } from '@coal/shared';
import { describe, expect, it, vi } from 'vitest';
import { DESIGN_CASES } from '../eval/design-cases';
import { PATIENT, patientBuilder } from './patient-builder';

vi.setConfig({ testTimeout: PATIENT });

/**
 * The exam's questions about angles grade the part COAL builds, so their checks are checked here with real builds and
 * without a model: the part that was asked for passes, told in whichever way, and one with a likely mistake doesn't.
 */
const builder = patientBuilder();
type Told = Record<string, number>;
const sizesOf = (told: Told) =>
  Object.entries(told).map(([name, value]) => ({ name, value, unit: /angle|tilt/i.test(name) ? 'deg' : /count|screws|faces/i.test(name) ? 'count' : 'mm', source: 'given' })); // prettier-ignore
async function graded(id: string, told: Told, steps: object[], more: object = {}) {
  const sizes = sizesOf(told);
  const isChange = id === 'into-a-slanted-face';
  const solved = solveDesign(DesignRecipe.parse({ sizes, steps }), { onOpenPart: isChange });
  if (!solved.ok) throw new Error(JSON.stringify(solved.problems));
  const built = isChange ? null : await builder.build(solved.steps, undefined, solved.reaches, solved.threads); // prettier-ignore
  if (built && !built.ok) throw new Error(JSON.stringify(built));
  const facts = built?.facts ?? null;
  const proposal = { kind: isChange ? 'change' : 'part', title: 'A part', solid: solved.steps, sizes, leftOut: [], dimensions: [], facts, ...more }; // prettier-ignore
  const design = { proposal, part: isChange ? null : proposal } as unknown as Design;
  return DESIGN_CASES.find((c) => c.id === id)!.check({ design, reply: '', replies: [], outside: false }); // prettier-ignore
}
const through = { from: 90, to: -90 };
const circle = (diameter: string, at: unknown[] = [0, 0]) => ({ shape: 'circle', at, diameter });

describe('the exam’s cage with its own screws', () => {
  const sizes = { Width: 16, Depth: 13, Height: 7, Corner: 2.5, Wall: 3, Screw: 3.5, Seat: 5.5, 'Seat depth': 2, Aside: 4, Long: 10, 'Up angle': 35, 'In angle': 8 }; // prettier-ignore
  const body = { do: 'pull', name: 'Body', plane: 'XY', outline: { shape: 'rectangle', length: '=Width', width: '=Depth', corner: '=Corner' }, from: '=-Height/2', to: '=Height/2' }; // prettier-ignore
  const window = { do: 'cut', name: 'Window', plane: 'XY', outline: { shape: 'rectangle', length: '=Width - 2*Wall', width: '=Depth - 3*Wall' }, ...through }; // prettier-ignore
  const screw = (name: string, x: string, up: string, side: string, more: object = {}) => ({ do: 'hole', name, plane: 'XZ', at: [[x, 0]], from: '=-Depth/2', to: '=-Depth/2 + Long', diameter: '=Screw', counterbore: { diameter: '=Seat', depth: '=Seat depth' }, tilt: [{ toward: up, by: '=Up angle' }, { toward: side, by: '=In angle' }], ...more }); // prettier-ignore
  const right = screw('Right screw', '=Aside', '+Z', '-X');
  const left = screw('Left screw', '=-Aside', '-Z', '+X');
  const grade = (steps: object[], change: Told = {}, more: object = {}) => graded('screws-up-and-down', { ...sizes, ...change }, [body, window, ...steps], more); // prettier-ignore

  it('is right with one up and one down, both inwards, also as the one turned half round', async () => {
    expect(await grade([right, left])).toEqual([]);
    const other = { do: 'repeat_circle', name: 'Left screw', of: 'Right screw', axis: 'Y', count: '=Screws' }; // prettier-ignore
    expect(await grade([right, other], { Screws: 2 })).toEqual([]);
  });

  it('fails with both up, outwards, at another angle, without a seat, or left out', async () => {
    const [up, out, steep, plain, straight] = await Promise.all([
      grade([right, screw('Left screw', '=-Aside', '+Z', '+X')]),
      grade([screw('Right screw', '=Aside', '+Z', '+X'), screw('Left screw', '=-Aside', '-Z', '-X')]), // prettier-ignore
      grade([right, left], { 'Up angle': 30 }),
      grade([right, { ...left, counterbore: undefined }]),
      grade([right, left], {}, { leftOut: ['the angle of the two screw holes'] }),
    ]);
    expect(up.join()).toContain('go up by 35.0, 35.0');
    expect(out.join()).toContain('should be 8 inwards');
    expect(steep.join()).toContain('go up by 30.0, -30.0');
    expect(plain).toEqual(['a seat is missing, or is another']);
    expect(straight).toEqual(['it leaves out what it could have made']);
  });
});

describe('the exam’s nail', () => {
  const sizes = { Length: 120, Nail: 11, Screw: 6.5, Place: 35, 'Neck angle': 130 };
  const nail = { do: 'pull', name: 'Nail', plane: 'YZ', outline: circle('=Nail'), from: 0, to: '=Length' }; // prettier-ignore
  const hole = { do: 'hole', name: 'Neck screw', plane: 'XY', at: [['=Place', 0]], ...through, hinge: 0, diameter: '=Screw', tilt: [{ toward: '+X', by: '=Neck angle - 90' }] }; // prettier-ignore
  const grade = (own: object, change: Told = {}) => graded('nail-at-130', { ...sizes, ...change }, [nail, { ...hole, ...own }]); // prettier-ignore

  it('is right whichever way the hole leans, and told from either end', async () => {
    expect(await grade({})).toEqual([]);
    expect(await grade({ tilt: [{ toward: '-X', by: '=Neck angle - 90' }] })).toEqual([]);
    expect(await grade({}, { Place: 85 })).toEqual([]);
  });

  it('fails when it is turned about the place where it begins, goes straight, or stands elsewhere', async () => {
    const [aside, straight, elsewhere] = await Promise.all([
      grade({ from: '=Nail/2', hinge: undefined }),
      grade({ tilt: undefined, hinge: undefined }),
      grade({}, { Place: 40 }),
    ]);
    expect(aside.join()).toContain('it crosses the nail at 39.6');
    expect(straight.join()).toContain('volume');
    expect(elsewhere.join()).toContain('it crosses the nail at 40.00');
  });
});

describe('the exam’s cup, its barrel and its pin', () => {
  it('want holes that point at the middle of the ball', async () => {
    const sizes = { Cup: 52, Wall: 4, Screw: 6.5, Tilt: 30, Screws: 3 };
    const half = (r: string) => ({ through: [`=(${r})*cos(45)`, `=(${r})*sin(45)`] });
    const shell = { do: 'spin', name: 'Shell', plane: 'XY', axis: 'Y', points: [['=Cup/2 - Wall', 0], ['=Cup/2', 0], half('Cup/2'), [0, '=Cup/2'], [0, '=Cup/2 - Wall'], half('Cup/2 - Wall')] }; // prettier-ignore
    const hole = { do: 'hole', name: 'Screw hole', plane: 'XZ', at: [[0, 0]], from: '=Cup', to: '=-Wall', hinge: 0, diameter: '=Screw', tilt: [{ toward: '-X', by: '=Tilt' }] }; // prettier-ignore
    const ring = { do: 'repeat_circle', name: 'Screw holes', of: 'Screw hole', axis: 'Y', count: '=Screws' }; // prettier-ignore
    expect(await graded('cup-holes', sizes, [shell, hole, ring])).toEqual([]);
    const at = (degrees: number) => graded('cup-holes', { ...sizes, Tilt: degrees }, [shell, hole, ring]); // prettier-ignore
    expect(await at(25)).toEqual(['they are 25.0, 25.0, 25.0 degrees from the top']);
    // As many and as steep, but begun on the dome and turned about that: each goes past the middle.
    const aside = { ...hole, at: [['=Cup/4', 0]], from: '=Cup/2', hinge: undefined, to: '=-Cup/4' };
    expect((await graded('cup-holes', sizes, [shell, aside, ring])).join()).toContain('not the centre of the ball'); // prettier-ignore
  });

  it('want a barrel that is bored along its own middle', async () => {
    const sizes = { Long: 80, Wide: 19, Thick: 6, Barrel: 12.6, 'Barrel length': 38, Bore: 8, Place: 20, Angle: 135 }; // prettier-ignore
    const lean = (toward: string) => ({ hinge: '=Thick', tilt: [{ toward, by: '=Angle - 90' }] });
    const at = ['=Place - Long/2', 0];
    const barrel = { do: 'pull', name: 'Barrel', plane: 'XY', outline: circle('=Barrel', at), from: '=Thick - Barrel', to: '=Thick + Barrel length', ...lean('+X') }; // prettier-ignore
    const foot = { do: 'cut', name: 'Foot', plane: 'XY', outline: { shape: 'rectangle', length: 300, width: 300 }, from: '=Thick', to: -90 }; // prettier-ignore
    const plate = { do: 'pull', name: 'Side plate', plane: 'XY', outline: { shape: 'rectangle', length: '=Long', width: '=Wide' }, from: 0, to: '=Thick' }; // prettier-ignore
    const bore = (toward: string) => ({ do: 'hole', name: 'Bore', plane: 'XY', at: [at], ...through, diameter: '=Bore', ...lean(toward) }); // prettier-ignore
    const grade = (...steps: object[]) => graded('hip-barrel', sizes, steps);
    // The bore goes down, so it leans to the other side than the barrel.
    expect(await grade(barrel, foot, plate, bore('-X'))).toEqual([]);
    expect((await grade(barrel, foot, plate, bore('+X'))).join()).toContain('volume');
    expect((await grade({ ...barrel, hinge: undefined, tilt: undefined }, foot, plate, bore('-X'))).join()).toContain('volume'); // prettier-ignore
  });

  it('want three faces that meet in a point', async () => {
    const sizes = { Pin: 4, Length: 60, 'Tip angle': 15, Faces: 3 };
    const pin = { do: 'pull', name: 'Pin', plane: 'YZ', outline: circle('=Pin'), from: 0, to: '=Length' }; // prettier-ignore
    const face = { do: 'cut', name: 'Tip face', plane: 'XY', outline: { shape: 'points', points: [['=Length', 0], ['=Length - Pin*3', '=Pin*3*tan(Tip angle)'], ['=Length', '=Pin*3*tan(Tip angle)']] }, ...through }; // prettier-ignore
    const ring = { do: 'repeat_circle', name: 'Tip faces', of: 'Tip face', axis: 'X', count: '=Faces' }; // prettier-ignore
    expect(await graded('trocar-pin', sizes, [pin, face, ring])).toEqual([]);
    expect((await graded('trocar-pin', { ...sizes, 'Tip angle': 20 }, [pin, face, ring])).join()).toContain('volume'); // prettier-ignore
    expect((await graded('trocar-pin', sizes, [pin, face])).join()).toContain('volume');
  });
});

describe('the exam’s slanted face', () => {
  const sizes = { Hole: 3, Deep: 6, 'Face angle': 30, 'Click X': 2.5, 'Click Y': 1.2, 'Click Z': 7.8964 }; // prettier-ignore
  const hole = { do: 'hole', name: 'Hole', plane: 'XY', at: [['=Click X', '=Click Y']], from: '=Click Z', to: '=Click Z - Deep', diameter: '=Hole', tilt: [{ toward: '-X', by: '=Face angle' }] }; // prettier-ignore

  it('wants a hole that goes straight into it, from where they clicked', async () => {
    const grade = (own: object) => graded('into-a-slanted-face', sizes, [{ ...hole, ...own }]);
    expect(await grade({})).toEqual([]);
    expect(await grade({ tilt: [{ toward: '+X', by: '=Face angle' }] })).toEqual(['it goes in 60.0 degrees off straight']); // prettier-ignore
    expect((await grade({ tilt: undefined })).join()).toContain('it goes in 30.0 degrees off straight'); // prettier-ignore
    expect((await grade({ from: '=Click Z + Hole', to: '=Click Z - Hole' })).join()).toContain('it begins at 2.50, 1.20, 10.90'); // prettier-ignore
  });
});
