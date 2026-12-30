import { circleOf } from './outline';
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

const listed = (all: readonly string[]): string =>
  all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`;

/** How far beside the axis the middle of an arc may be, as a share of its radius, and still look like a ball. */
const LIKE_A_BALL = 0.05;

/**
 * The curved sides of a turned outline as a machinist tells them. A ball has its middle on the axis:
 * an arc that only looks like one is told as that, for nobody would see it.
 */
function curvesInWords(s: Extract<SolidStep, { do: 'spin' | 'groove' }>): string[] {
  const off = s.axis === PLANE_AXES[s.plane].first ? 1 : 0;
  const all = (s.pieces ?? []).flatMap((p) => {
    if (!('arc' in p)) return [];
    const { middle, radius } = circleOf(p.arc);
    const beside = Math.abs(middle[off]);
    if (beside < 1e-3) return [`ball ${mm(2 * radius)} wide`];
    const nearly = beside < LIKE_A_BALL * radius;
    return [`arc of radius ${mm(radius)}${nearly ? `, not quite a ball: its middle is ${mm(beside)} beside the axis,` : ''}`]; // prettier-ignore
  });
  return [...new Set(all)].map((words) => {
    const count = all.filter((w) => w === words).length;
    if (count > 1) return `${count} ${words.replace(/^\w+/, '$&s')}`;
    return `${words.startsWith('a') ? 'an' : 'a'} ${words}`;
  });
}

/** A metric thread by its name. */
export const threadName = (t: { diameter: number; pitch: number }): string =>
  `M${mm(t.diameter)} × ${mm(t.pitch)}`;

/** One step in a line a designer reads: what it does, with its real numbers. */
export function stepInWords(s: SolidStep): string {
  switch (s.do) {
    case 'pull':
      return `Pull ${outlineWords(s.outline)} into ${mm(Math.abs(s.to - s.from))} mm of material`;
    case 'cut':
      return `Cut ${outlineWords(s.outline)}, ${mm(Math.abs(s.to - s.from))} mm deep`;
    case 'spin': {
      const lines = s.pieces?.filter((p) => 'line' in p).length ?? 0;
      const straight = lines === 0 ? [] : [`${lines} ${lines === 1 ? 'line' : 'lines'}`];
      const outline = s.pieces
        ? listed([...straight, ...curvesInWords(s)])
        : `${s.points.length} corners`;
      return `Spin an outline of ${outline} round the ${s.axis} axis`;
    }
    case 'groove':
      return `Cut a groove${s.pieces ? ` with ${listed(curvesInWords(s))}` : ''} all round the ${s.axis} axis`;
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
