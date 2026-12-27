import { PLANE_AXES, type SolidEdgePick, type SolidOutline, type SolidStep } from './steps';

/**
 * What a proposal is called after a person changed its sizes: the assistant's own title as far as
 * its first number, since a title such as "Bone plate 85 x 11" would now be wrong.
 */
export function titleWithoutSizes(title: string, fallback: string): string {
  if (title === fallback) return fallback;
  const words = (title.split(/\d/)[0] ?? '').replace(/[\s,;:·×–-]+$/, '').trim();
  return words.length >= 4 ? words : fallback;
}

/** A number as a designer writes it: no more digits than it has. */
export const mm = (n: number): string => String(Math.round(n * 1000) / 1000);

const outlineWords = (o: SolidOutline): string => {
  switch (o.shape) {
    case 'rectangle':
      return `a ${mm(o.length)} × ${mm(o.width)} rectangle${o.corner ? ` with ${mm(o.corner)} corners` : ''}`;
    case 'circle':
      return `a ${mm(o.diameter)} circle`;
    case 'slot':
      return `a ${mm(o.length)} × ${mm(o.width)} slot`;
    case 'points':
      return `an outline of ${o.points.length} corners`;
    case 'curve':
      return `a smooth outline of ${o.pieces.length} lines and arcs`;
    case 'band':
      return `a ${mm(o.length)} × ${mm(o.width)} bar that bends to a radius of ${mm(o.radius)}`;
  }
};

const FACE_WORDS = {
  '+X': 'right',
  '-X': 'left',
  '+Y': 'upper',
  '-Y': 'lower',
  '+Z': 'front',
  '-Z': 'back',
} as const;

const edgeWords = (e: SolidEdgePick): string => {
  switch (e.pick) {
    case 'face':
      return `the ${e.which === 'outside' ? 'outside edge' : 'edges'} of the ${FACE_WORDS[e.face]} face`;
    case 'along':
      return `the edges along ${e.axis}`;
    case 'circles':
      return `the ${mm(e.diameter)} round edges`;
    case 'selected':
      return 'the selected edges';
  }
};

/** A metric thread as it is written on a drawing. */
export const threadName = (t: { diameter: number; pitch: number }): string =>
  `M${mm(t.diameter)} × ${mm(t.pitch)}`;

/** One step in a line a designer reads: what it does, with its real numbers. */
export function stepInWords(s: SolidStep): string {
  switch (s.do) {
    case 'pull':
      return `Pull ${outlineWords(s.outline)} into ${mm(Math.abs(s.to - s.from))} mm of material`;
    case 'cut':
      return `Cut ${outlineWords(s.outline)}, ${mm(Math.abs(s.to - s.from))} mm deep`;
    case 'spin':
      return `Spin an outline of ${s.points.length} corners round the ${s.axis} axis`;
    case 'groove':
      return `Cut a groove all round the ${s.axis} axis`;
    case 'hole': {
      const top = s.countersink
        ? `, countersunk to ${mm(s.countersink.diameter)} at ${mm(s.countersink.angle)}°`
        : s.counterbore
          ? `, counterbored to ${mm(s.counterbore.diameter)}, ${mm(s.counterbore.depth)} deep`
          : '';
      const first = s.at[0] ?? [0, 0];
      const { first: a, second: b } = PLANE_AXES[s.plane];
      const where = s.at.length === 1 ? ` at ${a} ${mm(first[0])}, ${b} ${mm(first[1])}` : '';
      const cut = s.thread ? `, threaded ${threadName(s.thread)}` : '';
      return `${s.at.length === 1 ? 'A hole' : `${s.at.length} holes`} of ${mm(s.diameter)}, ${mm(Math.abs(s.to - s.from))} mm deep${top}${cut}${where}`;
    }
    case 'thread':
      return `Mark an ${threadName(s)} thread on the shaft, ${mm(s.length)} mm long from its ${FACE_WORDS[s.face]} end`;
    case 'repeat_row':
      return `Repeat “${s.of}” to make ${s.count} in a row along ${s.axis}, ${mm(Math.abs(s.spacing))} mm apart`;
    case 'repeat_circle':
      return `Repeat “${s.of}” to make ${s.count} round the ${s.axis} axis${s.angle === 360 ? '' : `, over ${mm(s.angle)}°`}`;
    case 'repeat_curve':
      return `Repeat “${s.of}” to make ${s.count} along the bend, ${mm(s.spacing)} mm apart`;
    case 'mirror':
      return `Mirror ${s.of.map((n) => `“${n}”`).join(', ')} to the other side`;
    case 'round':
      return `Round ${s.edges.map(edgeWords).join(' and ')} by ${mm(s.radius)}`;
    case 'bevel':
      return `Bevel ${s.edges.map(edgeWords).join(' and ')} by ${mm(s.size)}`;
  }
}
