import type { DrawingGap } from './drawing';
import type { FlatFace, RoundFace } from './shape';
import { cross, dot, isInLine, near, plus, SAME, times, type Place3 } from './vectors';

/**
 * What goes round a slanted line of a part: a hole at an angle with its seat, or a barrel that stands at one
 * (docs/drawings.md). No view looks straight at it, so a drawing can't size it yet. It is named as what it is: a
 * designer who reads “six rounded faces” doesn't find it.
 */
interface Slanted {
  on: Place3;
  along: Place3;
  /** Its round faces, and the flat ones square to its line: the floor of a seat, the end of a barrel. */
  rounds: RoundFace[];
  flats: FlatFace[];
}

const isOn = (place: Place3, { on, along }: Pick<Slanted, 'on' | 'along'>) =>
  Math.hypot(...cross(plus(place, times(on, -1)), along)) < SAME;
const radiusOf = (f: RoundFace) => Math.max(f.ends[0][1], f.ends[1][1]);

/** `isAskew`: whether a line runs along none of the directions that the drawing has a view for. */
export function slantedOf(
  faces: readonly (RoundFace | FlatFace)[],
  isAskew: (along: Place3) => boolean,
): { gaps: DrawingGap[]; faces: ReadonlySet<number> } {
  const all: Slanted[] = [];
  for (const f of faces) {
    // A rounded corner can lie at an angle too: what goes round a hole goes round most of it, as two halves do.
    if (!('along' in f) || !isAskew(f.along) || (f.kind !== 'cylinder' && f.kind !== 'cone') || f.turn < 90) continue; // prettier-ignore
    const own = all.find((s) => isInLine(dot(s.along, f.along)) && isOn(f.on, s));
    if (own) own.rounds.push(f);
    else all.push({ on: f.on, along: f.along, rounds: [f], flats: [] });
  }
  for (const f of faces) {
    if ('along' in f) continue;
    const own = all.find((s) => isInLine(dot(s.along, f.looks)) && f.rings.some((r) => isOn(r.middle, s))); // prettier-ignore
    own?.flats.push(f);
  }
  const counted = new Map<string, Extract<DrawingGap, { what: 'angled' }>>();
  for (const { rounds } of all) {
    for (const isBody of [false, true]) {
      const wide = rounds
        .filter((f) => f.kind === 'cylinder' && f.outside === isBody)
        .map(radiusOf);
      if (wide.length === 0) continue;
      // A hole goes by its bore, whatever its seat is, and a body by where it is widest.
      const diameter = Math.round((isBody ? Math.max(...wide) : Math.min(...wide)) * 2000) / 1000;
      const key = `${isBody} ${diameter}`;
      const gap = counted.get(key) ?? { what: 'angled' as const, diameter, count: 0, ...(isBody && { isBody: true as const }) }; // prettier-ignore
      counted.set(key, { ...gap, count: gap.count + 1 });
    }
  }
  const named = all.filter((s) => s.rounds.some((f) => f.kind === 'cylinder'));
  const gaps = [...counted.values()].sort((a, b) => Number(!!a.isBody) - Number(!!b.isBody) || a.diameter - b.diameter); // prettier-ignore
  return { gaps, faces: new Set(named.flatMap((s) => [...s.rounds, ...s.flats].map((f) => f.id))) };
}

/** Square to the length of a round part, or along it: what is neither is at an angle there. */
export const isAskewTo =
  (axis: Place3) =>
  (along: Place3): boolean => {
    const cosine = Math.abs(dot(axis, along));
    return !isInLine(cosine) && !near(cosine, 0);
  };
