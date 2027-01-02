// Where a thread is on a finished part, and how its groove ends there (docs/threads.md), for
// threads.mjs. The steps say where to look for it and how long it is (`ThreadToCut` in
// shared/src/design/threads.ts). What is there decides the rest: the plain wall it is cut into, and what
// follows at either end of that. Plain JavaScript, like build-worker.mjs.
//
// A place on a thread's line is told by how far along it is, into the part, from the end of its shaft or
// the mouth of its hole, and by how far it is from the line.
import * as cad from 'replicad';
import { isSound, listOf } from './library.mjs';
import { beside, circleThrough, cross, dot, minus, plus, times } from './read-shape.mjs';
import { materialBeside, SHOWN, surfaceOf } from './surface.mjs';

/** As good as the same place, or the same width. */
const NEAR = 1e-3;
/** Two stretches of material that are closer than this touch: they are read off flat pieces. */
export const TOUCH = 0.01;
/**
 * The part's surface as it is looked at for a thread, finer than it is shown. With smaller angles nothing gets
 * truer, and the flat faces of a plate with some hundred holes take three times as long.
 */
const FINE = { tolerance: 0.001, angularTolerance: 0.1 };
/** In how many rings a groove is added up, and a few more where something round ends in between (`ringsOf`). */
const RINGS = 24;
/** ⚠ A neck this near to the groove's bottom would lie along it. SolidWorks was seen to hang on such faces for good. */
export const ALONG = 0.05;
const isAlong = (r, bottom) => Math.abs(r - bottom) < ALONG - 1e-6;
/** And so would a round edge that is off the bottom by more than nothing, and by less than this. */
const HAIR = [1e-5, 0.015];
/** ⚠ Less than this behind a groove is thin. */
export const THIN = 0.25;
/** A floor thinner than this is none that anybody meant ⚠: the hole only just doesn't go through. */
const SKIN = 0.5;

export const isNear = (a, b) => Math.abs(a - b) < NEAR;
export const isInLine = (cosine) => Math.abs(cosine) > 1 - 1e-6;
const least = (all) => all.reduce((a, b) => Math.min(a, b), Infinity);
const most = (all) => -least(all.map((v) => -v));
export const round = (n, digits = 6) => Math.round(n * 10 ** digits) / 10 ** digits || 0;
export const tidy = (p) => p.map((v) => round(v));
export const mm = (n) => String(round(n, 2));

/** What stops a part from being made as its threads are told. `help` is for the assistant alone. */
export class ThreadProblem extends Error {
  constructor(step, code, detail, help) {
    super(detail);
    this.problem = { step, code, detail, ...(help && { help }) };
  }
}

// ----- Lines, and what turns round them

/**
 * A line, and the side a groove begins on: SolidWorks draws it there too (`ThreadCut` in shared/). That is the part's own X, or
 * Y for a line along X. Of a line at an angle it is as near to that as can be square to it: all that is looked at round
 * the line goes by it, and with one that isn't square a hole that leans toward X looked as if something stood in it.
 */
export function lineAt(on, way) {
  const first = isInLine(way[0]) ? [0, 1, 0] : [1, 0, 0];
  const aside = minus(first, times(way, dot(first, way)));
  return { on, way, side: times(aside, 1 / Math.hypot(...aside)) };
}

export function movedLine({ on, way, side }, move) {
  if (move.by) return { on: plus(on, move.by), way, side };
  const [u, v] = [1, 2].map((k) => ('XYZ'.indexOf(move.round) + k) % 3);
  const by = (move.degrees * Math.PI) / 180;
  const turn = (p) => {
    const at = [...p];
    at[u] = p[u] * Math.cos(by) - p[v] * Math.sin(by);
    at[v] = p[u] * Math.sin(by) + p[v] * Math.cos(by);
    return at;
  };
  return { on: plus(move.at, turn(minus(on, move.at))), way: turn(way), side: turn(side) };
}

/** How far along a line a place is, and how far from it. */
export const seenFrom = ({ on, way }, p) => {
  const [at, off] = beside(p, { on, along: way });
  return [at - dot(on, way), off];
};
export const isOneWay = (line, other) => isInLine(dot(line.way, other.way));
export const isOneLine = (line, other) =>
  isOneWay(line, other) && seenFrom(line, other.on)[1] < TOUCH;
/** Whether two lines are one that is counted from the same place, and the same way. */
export const isSameLine = (line, other) =>
  dot(line.way, other.way) > 1 - 1e-6 && Math.hypot(...minus(line.on, other.on)) < TOUCH;

/** Where two lines that run at an angle pass each other: how far along each that is, and how far apart they are. */
export function passing(line, other) {
  const [square, off] = [cross(line.way, other.way), minus(other.on, line.on)];
  /** How steeply they pass: 1 at a right angle. */
  const sine = Math.hypot(...square);
  const at = [other, line].map(({ way }) => dot(cross(off, way), square) / sine ** 2);
  return { at, sine, apart: Math.abs(dot(off, square)) / sine };
}

/** From where to where along one line a stretch of another one reaches. */
export const stretchOn = (line, other, stretch) =>
  stretch
    .map((at) => seenFrom(line, plus(other.on, times(other.way, at)))[0])
    .sort((a, b) => a - b);

/** The faces that turn round a line, on a shaft (`outside`) and in a hole: the profile of each, end to end. */
const roundsOn = (rounds, line) =>
  rounds
    .filter((f) => isOneLine(line, { on: f.on, way: f.along }))
    .map(({ id, kind, outside, turn, min, max, ends, middle, along }) => {
      const way = Math.sign(dot(along, line.way));
      const place = ([at, r]) => [way * at - dot(line.on, line.way), r];
      const [from, to] = ends.map(place).sort((a, b) => a[0] - b[0]);
      return { id, kind, outside, turn, min, max, middle: place(middle), ends: [from, to] };
    });

const isWall = (face, r) => face.kind === 'cylinder' && isNear(face.middle[1], r);

/** The circle that the profile of such a face runs along, where that isn't straight. */
const arcOf = ({ ends: [a, b], middle }) => circleThrough(...[a, middle, b].map((p) => [...p, 0]));

/** How near its line such a face gets. A hollow one may get nearer than it is at its ends and in its middle. */
function nearest(face) {
  const { kind, ends, middle } = face;
  const seen = least([...ends, middle].map(([, r]) => r));
  if (kind === 'cylinder' || kind === 'cone') return seen;
  const arc = arcOf(face);
  return arc.middle[1] > middle[1] ? arc.middle[1] - arc.radius : seen;
}

/** The plain walls among them that are so far from the line; those that touch are one. */
const wallsOf = (rounds, r) =>
  rounds
    .filter((f) => isWall(f, r))
    .map((f) => f.ends.map(([at]) => at))
    .sort((a, b) => a[0] - b[0])
    .reduce((all, [from, to]) => {
      const last = all.at(-1);
      if (last && from < last[1] + NEAR) last[1] = Math.max(last[1], to);
      else all.push([from, to]);
      return all;
    }, []);

/** Where along its profile, a straight side or an arc, a face is so far from the line. */
function placeAt(face, r) {
  const [a, b] = face.ends;
  if (face.kind === 'cone') return a[0] + ((b[0] - a[0]) * (r - a[1])) / (b[1] - a[1]);
  const arc = arcOf(face);
  const off = Math.sqrt(Math.max(0, arc.radius ** 2 - (r - arc.middle[1]) ** 2));
  const places = [arc.middle[0] - off, arc.middle[0] + off];
  return places.find((at) => at > a[0] - NEAR && at < b[0] + NEAR);
}

/**
 * What only draws back from a thread behind an end of its wall, looking on from there (`way`): bevels,
 * cones, rounded edges, a ball on a shaft, a countersink in a hole. `foot`: where that ends. `at`: where it
 * is as wide as the groove's bottom, or its foot when it never gets so far. `hair`: which of them ends a
 * hair beside that bottom.
 */
function drawsBack(rounds, edge, way, { surface, bottom }) {
  let [foot, at, hair] = [[edge, surface], null, null];
  const faces = rounds
    .filter((f) => f.kind !== 'cylinder')
    .flatMap((f) => [f.ends, [...f.ends].reverse()].map(([from, to]) => ({ f, from, to })))
    .filter(({ from, to }) => (to[0] - from[0]) * way > NEAR && (from[1] - to[1]) * (surface - bottom) > 0); // prettier-ignore
  for (;;) {
    const next = faces.find(({ from }) => isNear(from[0], foot[0]) && isNear(from[1], foot[1]));
    if (!next) return { foot: foot[0], at: at ?? foot[0], hair };
    const { f, from, to } = next;
    if ((from[1] - bottom) * (to[1] - bottom) <= 0) at ??= placeAt(f, bottom);
    const off = Math.abs(to[1] - bottom);
    if (off > HAIR[0] && off < HAIR[1]) hair = f.kind;
    foot = to;
  }
}

/**
 * Whether what is left of a shaft's wall, such as the lands of a tap, stands on every side of its line. `turn`: how far
 * round that it goes, in degrees, all of it together. The rounded corner of a plate stands on two sides, and where it is
 * sharper than square it goes on a little over these.
 */
function isAllRound(walls, turn, on, across) {
  const reaches = across.flatMap((i) => [
    on[i] - least(walls.map((f) => f.min[i])),
    most(walls.map((f) => f.max[i])) - on[i],
  ]);
  const [{ middle: [, r] }] = walls; // prettier-ignore
  return least(reaches) > r * Math.sin((Math.max(0, turn - 90) * Math.PI) / 360) + TOUCH;
}

const ENDS = { '+X': 'right', '-X': 'left', '+Y': 'upper', '-Y': 'lower', '+Z': 'front', '-Z': 'back' }; // prettier-ignore

/** The shafts a step means, each as its line from the end that the thread starts at. */
export function shaftsOf({ rounds }, { step, diameter, groove, shaft: { face, at } }) {
  const k = 'XYZ'.indexOf(face[1]);
  const across = [0, 1, 2].filter((i) => i !== k);
  const way = [0, 0, 0];
  way[k] = face[0] === '+' ? -1 : 1;
  const found = [];
  for (const { kind, outside, along, middle, on } of rounds) {
    const isShaft = kind === 'cylinder' && outside && isInLine(dot(along, way));
    if (!isShaft || !isNear(middle[1], groove.surface)) continue;
    const stands = on.map((v, i) => (i === k ? 0 : v));
    if (found.some((other) => Math.hypot(...minus(other.stands, stands)) < TOUCH)) continue;
    const own = roundsOn(rounds, { on: stands, way }).filter((f) => f.outside);
    // A rounded corner of a plate isn't a shaft, however wide it is.
    const walls = own.filter((f) => isWall(f, groove.surface));
    const turn = walls.reduce((all, f) => all + f.turn, 0);
    if (turn < 120 && !isAllRound(walls, turn, stands, across)) continue;
    const [[from]] = wallsOf(own, groove.surface);
    const { foot } = drawsBack(own, from, -1, groove);
    found.push({ stands, from, foot, line: lineAt(plus(stands, times(way, foot)), way) });
  }
  if (found.length === 0) {
    throw new ThreadProblem(step, 'no_edges', `There is no round end ${mm(diameter)} mm wide for the thread to start from. Draw the shaft as wide as its thread.`); // prettier-ignore
  }
  const inWords = (all) => all.map(({ stands }) => `[${across.map((i) => mm(stands[i])).join(', ')}]`).join(' or '); // prettier-ignore
  if (at) {
    return at.map((place) => {
      const own = found.find(({ stands }) => across.every((i, j) => Math.abs(stands[i] - place[j]) < TOUCH)); // prettier-ignore
      if (own) return own.line;
      throw new ThreadProblem(step, 'thread', `No shaft ${mm(diameter)} mm wide stands at ${mm(place[0])}, ${mm(place[1])}.`, `Shafts this wide stand at ${inWords(found)}.`); // prettier-ignore
    });
  }
  // The one that reaches furthest that way, with its bevel or its point and without: of two that end alike, or are as
  // wide from the same place on, a bevel doesn't say which is meant.
  const isFurthest = (own, end) => own[end] < least(found.map((f) => f[end])) + TOUCH;
  const same = found.filter((own) => isFurthest(own, 'foot') || isFurthest(own, 'from'));
  if (same.length === 1) return [same[0].line];
  throw new ThreadProblem(step, 'thread', `${same.length} shafts are ${mm(diameter)} mm wide at that end, and it isn’t told which of them gets the thread.`, `Say which one with “at”: ${inWords(same)}. For all of them, list every place in this one step.`); // prettier-ignore
}

// ----- Where a thread is told to go

/** From where to where along these walls a thread really reaches, of all it is told to go. */
const reachAlong = (walls, begin, end) => {
  const last = walls.findLast(([from]) => from < end - NEAR) ?? walls[0];
  return [Math.max(begin, walls[0][0]), Math.min(end, last[1])];
};

/** How many turns a thread has at its place. */
export const turnsAt = ({ told, reach: [from, to] }) => Math.max(0, to - from) / told.pitch;

/** How far from its line a thread is looked at. */
const farOf = ({ surface, bottom, past }) => Math.max(surface, bottom) + Math.max(past, THIN);

/**
 * A thread on one line of the part: the plain `walls` there that it may be cut into, where its shaft ends or
 * its hole opens (`zero`), and from where to where it is told to go. Null where no such wall is left. It is
 * told by the faces that turn round this line and by nothing else that stands there: that takes no time, also
 * for some hundred holes. `endsAt`: where it ends, when its depth doesn't tell that.
 */
export function placeOn({ rounds, faces }, told, line, endsAt) {
  const { groove, shaft, hole } = told;
  const turned = roundsOn(rounds, line);
  const own = turned.filter((f) => f.outside === !!shaft);
  // Of a hole only as far as that was drilled.
  const walls = wallsOf(own, groove.surface).filter(
    ([from, to]) => shaft || (to > NEAR && from < hole.deep - NEAR),
  );
  if (walls.length === 0) return null;
  const { foot } = drawsBack(own, walls[0][0], -1, groove);
  // A wall that goes on in front of a hole's own mouth is that of another hole. One at an angle has a slanted mouth, and its
  // own wall begins sooner on the deeper side: the thread does too, and ends where it would all the same.
  const zero = shaft ? foot : Math.max(foot, -(hole.back ?? 0));
  const begin = zero + (shaft?.skip ?? 0);
  const end = endsAt ?? (shaft ? begin + shaft.length : Math.min(Math.max(begin, 0) + hole.depth, hole.deep)); // prettier-ignore
  const away = turned.filter((f) => nearest(f) > farOf(groove)).map((f) => faces[f.id]);
  const place = { told, line, rounds: own, walls, zero, begin, end, reach: reachAlong(walls, begin, end), away }; // prettier-ignore
  // A bore inside its shaft that is as wide as its core, or wider: the groove would come out into it.
  const isTooWide = (r) => r > groove.bottom - ALONG + 1e-6 && r < groove.surface;
  const isAlongIt = ([[from], [to]]) => from < end - TOUCH && to > begin + TOUCH;
  const bore = shaft && turned.find((f) => f.kind === 'cylinder' && !f.outside && isTooWide(f.middle[1]) && isAlongIt(f.ends)); // prettier-ignore
  return bore ? { ...place, why: 'wall', say: sayOfBore(told, bore.middle[1]) } : place;
}
const sayOfBore = ({ groove: { bottom } }, r) =>
  `Too little is left inside the thread: its core is ${mm(2 * bottom)} mm wide, and the bore ${mm(2 * r)} mm. Make the bore narrower or the core wider.`;

/** Two places on one line that belong to one thread: it goes on over both. */
export function joined(shape, one, other) {
  const { told, line } = one;
  const [from, to] = stretchOn(line, other.line, [other.begin, other.end]);
  if (from > one.begin - TOUCH && to < one.end + TOUCH) return one;
  // Of what was drilled, too, one is the rest of the other. It opens where the first of them does.
  const [low, high] = stretchOn(line, other.line, [0, other.told.hole.deep]);
  const start = Math.min(0, low);
  const hole = { ...told.hole, deep: Math.max(told.hole.deep, high) - start };
  const whole = { ...line, on: plus(line.on, times(line.way, start)) };
  return placeOn(shape, { ...told, hole }, whole, Math.max(one.end, to) - start);
}

/**
 * The place of a thread as long in the same hole, told from its other end. Its groove is turned round with it, for its
 * steep side is told to look one way of the part, and not towards one end of the hole.
 */
function fromOtherEnd(shape, { told, line, begin, end }) {
  const { deep, back = 0 } = told.hole;
  const hole = { ...told.hole, deep: deep + back, back: 0, depth: end - begin };
  const on = plus(line.on, times(line.way, deep));
  const turned = { ...line, on, way: times(line.way, -1) };
  return { ...placeOn(shape, { ...told, ...told.fromFloor, hole }, turned), isFromFloor: true };
}

// ----- What material is there

/**
 * A groove in rings round its line, from the bottom to where it opens, thinner towards both: how far out each
 * is, how thick, and where the groove's two sides are. Where something round about the same line is as wide
 * as the middle of a ring, such as a circlip's groove less deep than the thread, that one is parted there:
 * all of a ring is taken for solid or none of it, and the sum would be off by more than a cut may be. And a thin
 * one lies right under that, where even a shallow flute in a neck shows.
 */
function ringsOf({ groove: { surface, bottom }, sides: outline }, rounds) {
  const share = (i) => (1 - Math.cos((Math.PI * i) / RINGS)) / 2;
  const even = Array.from({ length: RINGS + 1 }, (_, i) => bottom + (surface - bottom) * share(i));
  const between = rounds
    .flatMap((f) => f.ends.flatMap(([, r]) => [r, r - 6 * TOUCH]))
    .filter((r) => (r - bottom) * (r - surface) < 0);
  const edges = [...even, ...between].sort((a, b) => (a - b) * (surface - bottom));
  return edges.slice(1).map((to, i) => {
    const r = (edges[i] + to) / 2;
    const sides = outline.slice(1).flatMap(([b, q], k) => {
      const [a, p] = outline[k];
      return p !== q && (p - r) * (q - r) <= 0 ? [a + ((b - a) * (r - p)) / (q - p)] : [];
    });
    return { r, thick: Math.abs(to - edges[i]), low: least(sides), high: most(sides) };
  });
}

/** Faces of these kinds take few flat pieces, however large they are. Any other curves two ways. */
const PLAIN = ['PLANE', 'CYLINDRE', 'CONE'];
/** ⚠ From so many times as far as a thread is looked at, a face that curves two ways is too large to be looked at whole. */
const LARGE = 3;

/**
 * The surface of a part near each of these places, looked at closely. All of it would take seconds: a part can have hundreds
 * of other faces. And a large face that curves two ways takes them by itself, such as the outside of a barrel handle or a
 * ball. One that turns round the thread's own line, further out than it is looked at, says nothing. Where another one is
 * near, a piece of the part is cut out round the line first, and only that is looked at.
 */
export function surfaceNear(part, places) {
  const near = part.faces.flatMap((face) => {
    const { bounds, center } = face.boundingBox;
    const reach = Math.hypot(...minus(bounds[1], bounds[0])) / 2;
    const own = places.filter(
      ({ told, line, away }) =>
        seenFrom(line, center)[1] < farOf(told.groove) + reach && !away.some((f) => f.isSame(face)),
    );
    return own.length > 0 ? [{ face, reach, own }] : [];
  });
  const isTooLarge = near.some(
    ({ face, reach, own }) =>
      !PLAIN.includes(face.geomType) && own.some(({ told }) => reach > LARGE * farOf(told.groove)),
  );
  const pieces = new Map();
  let [whole, shown] = [null, null];
  return (place) => {
    if (isTooLarge && !pieces.has(place)) {
      pieces.set(place, pieceRound(part, place, (shown ??= surfaceOf(part, SHOWN))));
    }
    return pieces.get(place) ?? (whole ??= surfaceOf(cad.makeCompound(near.map(({ face }) => face)), FINE)); // prettier-ignore
  };
}

/** How much further out a piece reaches than a thread is looked at. No round number, or a face of the part might lie along its side. */
const BEYOND = 0.3137;
/** How much more or less material there may be along a line in a piece than in the part, in mm, and for what share of the lines more. */
const SAME = { within: 0.2, butFor: 0.02 };

/**
 * A piece of the part round a thread's line, from one end of the part to the other. Null where it isn't right: the library
 * can lose some of it and say nothing. So it is held to the surface that the part is `shown` by, along some of the lines
 * that are looked along in it.
 */
function pieceRound(part, { told, line }, shown) {
  const { surface, bottom, past } = told.groove;
  const { bounds, center } = part.boundingBox;
  /** Nothing of the part is further from where the line begins. */
  const far = Math.hypot(...minus(center, line.on)) + Math.hypot(...minus(bounds[1], bounds[0]));
  const start = minus(line.on, times(line.way, far));
  const work = new (cad.getOC().BRepAlgoAPI_Common)();
  try {
    work.SetArguments(listOf([part]));
    work.SetTools(listOf([cad.makeCylinder(farOf(told.groove) + BEYOND, 2 * far, start, line.way)])); // prettier-ignore
    // The part itself stays as it is.
    work.SetNonDestructive(true);
    work.Build();
    const piece = cad.cast(work.Shape());
    if (!isSound(piece)) return null;
    const own = surfaceOf(piece, FINE);
    const out = Math.sign(surface - bottom);
    const radii = [Math.max(bottom - out * THIN, NEAR), (bottom + surface) / 2, surface + out * past]; // prettier-ignore
    const [here, there] = [own, shown].map((pieces) => materialBeside(pieces, line, radii).flat().map(longOf)); // prettier-ignore
    const isOff = (long, k) => Math.abs(long - there[k]) > SAME.within;
    return here.filter(isOff).length > SAME.butFor * here.length ? null : own;
  } catch {
    return null;
  } finally {
    work.delete();
  }
}
/** How long these stretches of a line are together. */
const longOf = (stretches) => stretches.reduce((sum, [from, to]) => sum + to - from, 0);

/**
 * The material along lines beside a thread's own: in the `rings` of its groove (`band`), over the surface
 * where its mouth passes (`over`), and a little `behind` its bottom. `finer`: along how many times as many lines.
 */
export function look(pieces, { told, line, rounds }, finer) {
  const { surface, bottom, past } = told.groove;
  const out = Math.sign(surface - bottom);
  const rings = ringsOf(told, rounds);
  const radii = [
    // So close under a shaft's surface the flat pieces cut short.
    ...rings.map(({ r }) => (told.shaft ? Math.min(r, surface - TOUCH) : r)),
    ...[0.5, 1].map((share) => surface + out * share * past),
    ...[ALONG, THIN].map((far) => Math.max(bottom - out * far, NEAR)),
  ];
  const lines = materialBeside(pieces, line, radii, finer);
  const behind = [-2, -1].map((i) => ({ r: radii.at(i), ring: lines.at(i) }));
  return { rings, band: lines.slice(0, rings.length), over: lines.slice(rings.length, -2), behind }; // prettier-ignore
}

/** Whether there is nothing between two places along all of these lines, or nothing but material. */
const isClear = (rings, from, to) =>
  rings.every((ring) => ring.every((own) => own.every(([a, b]) => b < from + TOUCH || a > to)));
const isFull = (rings, from, to) =>
  rings.every((ring) =>
    ring.every((own) => own.some(([a, b]) => a < from + TOUCH && b > to - TOUCH)),
  );

// ----- A thread at its place

/** The parts of a wall, over ring grooves and slots too: nothing wider than the thread may stand between them. */
const stretchesOf = (walls, over) =>
  walls.reduce((all, wall) => {
    const last = all.at(-1);
    if (last && isClear(over, last.at(-1)[1], wall[0])) last.push(wall);
    else all.push([wall]);
    return all;
  }, []);

/** What a thread is in, and what its length is counted from, in words. */
const inWords = ({ shaft }) =>
  shaft ? ['shaft', `its ${ENDS[shaft.face]} end`] : ['hole', 'its mouth'];

/**
 * What is said of a thread that is longer than its shaft, which ends `there`. It may only begin too far on: one that
 * was told from the head of its screw, where a thinner shank stands before the shaft it is cut into.
 */
function tooLong({ told, rounds, zero, begin }, there) {
  const { step, pitch, diameter, groove: { surface }, shaft: { face, skip, length } } = told; // prettier-ignore
  const [long, left] = [there - zero, there - begin];
  /** How much of the shaft can stay plain in front of a thread as long as this. */
  const plain = long - length;
  const own = `The thread is ${mm(length)} mm long${skip > 0 ? ` and begins ${mm(skip)} mm from ` : ''}`;
  if (skip === 0 || plain < -pitch / 10) {
    const end = `its ${ENDS[face]} end`;
    const helps = left > pitch / 4 ? `Make the thread ${mm(left)} mm long, or the shaft longer.` : 'Make the shaft longer.'; // prettier-ignore
    return new ThreadProblem(step, 'thread', `${own}${skip > 0 ? end : ''}, but the shaft is ${mm(diameter)} mm wide for only ${mm(long)} mm from ${end}. ${helps}`); // prettier-ignore
  }
  const helps = [
    `Let it begin ${plain > TOUCH ? `no more than ${mm(plain)} mm from there` : 'there'}`,
    ...(left > pitch / 4 ? [`or make it ${mm(left)} mm long`] : []),
  ].join(', ');
  const before = rounds.filter(({ ends: [, [to]] }) => to < zero + NEAR);
  const isWider = ({ ends, middle }) => [...ends, middle].some(([, r]) => r > surface + NEAR);
  /** How long the thinner shank is, up to a head or to the end of the part. */
  const shank = zero - Math.max(most(before.filter(isWider).map((f) => f.ends[1][0])), least(before.map((f) => f.ends[0][0]))); // prettier-ignore
  const rest = Math.min(skip - shank, plain);
  const help = shank > TOUCH && `The shaft gets ${mm(diameter)} mm wide only ${mm(shank)} mm further on, and “skip” counts from there: ${rest > TOUCH ? `make it ${mm(rest)}` : 'leave it out'}.`; // prettier-ignore
  return new ThreadProblem(step, 'thread', `${own}the ${ENDS[face]} end of the ${mm(diameter)} mm wide shaft, which is only ${mm(long)} mm long. ${helps}.`, help); // prettier-ignore
}

/**
 * The same place, looked at closely: what is `seen` there, the wall it is cut into, from `first` to `last`, and
 * where its mark goes. `pieces`: the surface near it. Left out for a thread that stays a mark whatever is there.
 */
export function lookedAt({ seams }, place, pieces) {
  const { told, line, walls: all, zero, begin, end } = place;
  const { step, groove, pitch, shaft } = told;
  const seen = pieces && look(pieces, place);
  const stretches = stretchesOf(all, seen?.over ?? []);
  const walls = stretches.findLast(([[from]]) => from < begin + NEAR) ?? stretches[0];
  const first = walls[0][0];
  const k = walls.findLastIndex(([from]) => from < end - NEAR);
  const [what, where] = inWords(told);
  if (k < 0) {
    throw new ThreadProblem(step, 'thread', `The thread is ${mm(end - begin)} mm long, and ends before its ${what} is ${mm(2 * groove.surface)} mm wide: that begins ${mm(first - zero)} mm from ${where}. Make the thread longer.`); // prettier-ignore
  }
  const last = walls[k][1];
  const there = drawsBack(place.rounds, last, 1, groove).foot;
  // One that is told a little too long goes to the end of its shaft, as one does that is told a little too short.
  if (shaft && !place.why && end > there + pitch / 10 && end < (walls[k + 1]?.[0] ?? Infinity)) {
    throw tooLong(place, there);
  }
  const reach = reachAlong(walls, begin, end);
  // A mark hangs on the round edge the wall starts at; on a curved face there is none.
  const isRim = (p) => {
    const [at, r] = seenFrom(line, p);
    return isNear(at, first) && isNear(r, groove.surface);
  };
  const mark = seams.some((s) => s.runs === 'ring' && isRim(s.from) && isRim(s.to))
    ? { at: tidy(plus(line.on, times(line.way, first))), long: round(reach[1] - first) }
    : null;
  return { ...place, seen, first, last, reach, mark };
}

// ----- How its groove ends

/** What is out of the way of a groove's bottom, and what stands clearly before it: how wide, to a tenth. */
const besideBottom = ({ groove: { bottom } }) => [
  mm(Math.floor(20 * (bottom - ALONG) + 1e-6) / 10),
  mm(Math.ceil(20 * (bottom + ALONG) - 1e-6) / 10),
];
/**
 * Something beside the thread is as wide as its bottom, or but for a hair: what would help, with its number. The
 * mouth of a hole has to be out of its way. A ring groove within it may as well be less deep.
 */
function sayOfNeck(told, neck, isWithin) {
  const [less, more] = besideBottom(told);
  const hair = isNear(neck, told.groove.bottom) ? '' : ', but for a hair';
  const helps = isWithin ? `${less} mm there or less, or ${more} mm or more` : `${more} mm there, or more`; // prettier-ignore
  return `${isWithin ? 'In one place within' : 'In front of'} the thread the ${told.shaft ? 'shaft' : 'hole'} is ${mm(2 * neck)} mm wide: as wide as the bottom of the thread${hair}. Make it ${helps}.`;
}
const sayOfEdge = ({ shaft, groove: { surface, bottom } }, kind) =>
  shaft
    ? `The ${{ cone: 'bevel', ring: 'rounded edge', ball: 'round end' }[kind]} ends as deep as the thread, but for a hair. Make it ${mm(Math.ceil(20 * (surface - bottom + ALONG)) / 20)} mm deep.`
    : `The countersink ends as wide as the thread, but for a hair. Make it ${mm(Math.ceil(20 * (bottom + ALONG)) / 10)} mm wide.`;

/**
 * Why the turn at an end of a thread stays solid, though the shaft gets thinner behind it, or the hole wider, and what
 * would help. `alike`: how wide it is there, where that is as wide as the groove's bottom, or nearly. `corner`: it
 * doesn't begin with a sharp one. `long`: how far it goes on so, of all the `room` that a groove needs.
 */
function sayOfSolid(told, { alike, corner, long, room }) {
  const [less, more] = besideBottom(told);
  const needs = `${mm(Math.ceil(10 * room) / 10)} mm`;
  if (corner) {
    const [what, or] = corner === 'cone' ? ['it isn’t of one width', `of one width for ${needs}`] : ['its corner is rounded', 'the corner sharp']; // prettier-ignore
    return `${what} there. Make it ${less} mm wide or less${alike ? '' : `, or ${or}`}.`;
  }
  if (alike) {
    const hair = isNear(alike, told.groove.bottom) ? '' : 'nearly ';
    return `it is ${hair}as wide as the ${told.shaft ? 'core' : 'thread'} there. Make it ${less} or ${more} mm wide${long < room ? `, and ${needs} long` : ''}.`;
  }
  return long < room
    ? `that part is only ${mm(long)} mm long. Make it ${needs} long or more.`
    : `a flute, a flat or a hole is cut into it there. Leave it plain for ${needs}, or make it ${less} mm wide or less.`;
}

/**
 * How a groove ends where its wall does, looking on from there (`way`):
 *  - `free`: what is there only draws back until nothing is left in its way, and then there is room for all
 *    of it, also when it ends as far on as `open`: it runs out into the air;
 *  - `flush`: what follows on a shaft is one plain round neck, thinner than the thread and thicker than its
 *    core, as the shank of a bone screw is: it is cut off square where that begins;
 *  - `shut`: anything else, such as a head or the floor of a hole: it stops a little before that. `isWider`:
 *    something wider than the shaft stands there. `isFloor`: something stands within the hole itself, not only
 *    beside its mouth. `solid`: nothing does, but its last turn stays as it was, and why;
 *  - `close`: something is as wide as the groove's bottom but for a hair, and `say` tells what would help.
 */
function endAt(place, way) {
  const { told, seen: { rings, ...seen } } = place; // prettier-ignore
  const { groove, pitch, shaft } = told;
  const { surface, bottom, beyond, reach, clear, runsOn } = groove;
  const ahead = (all) => all.map((ring) => ring.map((own) => own.map(([a, b]) => (way > 0 ? [a, b] : [-b, -a])))); // prettier-ignore
  const [band, over] = [ahead(seen.band), ahead(seen.over)];
  const [edge, i] = way > 0 ? [place.last, 0] : [place.first, 1];
  const back = drawsBack(place.rounds, edge, way, groove);
  const [at, foot] = [way * edge, way * back.foot];
  /** The room it needs to run out, or to wind on over a neck. */
  const room = beyond[1] - beyond[0] + 2 * runsOn;
  // What stands out of the wall there. Askew to it, as a curved plate under a post is, it begins before the wall
  // ends: the groove stops before that, up to a pitch sooner.
  const stands = least(
    over.flat(2).map(([a, b]) => (b > at + TOUCH ? Math.max(a, at - pitch) : Infinity)),
  );

  /** What turns round the same line right behind that, thinner than the shaft or wider than the hole. */
  const after = place.rounds.filter(({ ends }) => isNear(way * ends[i][0], foot) && (surface - ends[i][1]) * Math.sign(surface - bottom) > NEAR); // prettier-ignore
  const neck = after.find((f) => f.kind === 'cylinder')?.middle[1];
  // As wide as its bottom it would lie along the groove. So does what comes behind a relief or a rounded corner.
  const alike = place.rounds
    .filter((f) => f.kind === 'cylinder' && isAlong(f.middle[1], bottom))
    .map((f) => ({ begins: way * f.ends[i][0], r: f.middle[1] }));
  const corner = after.find((f) => f.kind !== 'cylinder')?.kind;
  const solid = () => sayOfSolid(told, { alike: alike.find(({ begins }) => begins > at - NEAR && begins < foot + room)?.r, corner, long: stands - foot, room }); // prettier-ignore
  if (neck && isAlong(neck, bottom)) {
    // Into a hole with such a mouth no screw gets.
    return shaft || way > 0
      ? { how: 'shut', at: edge - way * clear, solid: solid() }
      : { how: 'close', say: sayOfNeck(told, neck) };
  }
  if (shaft && neck > bottom) {
    const inside = band.filter((_, i) => rings[i].r < neck - 2 * TOUCH);
    const outside = band.filter((_, i) => rings[i].r > neck + 2 * TOUCH);
    const isPlain = isFull(inside, foot, foot + room) && isClear(outside, foot, foot + room);
    if (isPlain && isClear(over, at, foot + room)) {
      return { how: 'flush', at: back.foot, neck: round(2 * neck) };
    }
  }

  // What hangs on to the wall. In a hole all that was drilled does, however wide or narrow its mouth is.
  const hangsOn = band.flat(2).filter(([a, b]) => a < at - TOUCH && b > at);
  let end = Math.max(at, most(hangsOn.map(([, b]) => b)));
  const goesOn = end > (shaft ? foot : way > 0 ? told.hole.deep : (told.hole.back ?? 0)) + room;
  // A bevel or a ball is as wide as the groove's bottom at a place that is known exactly.
  if (foot > at && Math.abs(end - way * back.at) < 10 * TOUCH) end = way * back.at;
  const next = [...band.flat(2).map(([a]) => a), ...(shaft || way > 0 ? alike.map(({ begins }) => begins) : [])]; // prettier-ignore
  const wall = Math.min(stands, least(next.map((a) => (a > end + TOUCH ? a : Infinity))));
  if (goesOn || wall < end + room) {
    const before = goesOn ? Math.min(wall, at) : wall;
    // Under a head with a rounded or a sloping corner the shaft goes on, and gets no thinner.
    const getsThinner = band.at(-1).flat().some(([a, b]) => a < at - TOUCH && b > at - TOUCH && b < foot + 2 * TOUCH); // prettier-ignore
    // Nothing keeps it from going on over the edge, and its middle doesn't get so far.
    const isSolid =
      shaft && getsThinner && stands > at + TOUCH && before - clear - reach[1 - i] < at;
    const isFloor = stands < foot + TOUCH;
    /** Under a floor right there: how thick it is at the most, close to the wall all round. */
    const thick = most(over.flat(2).filter(([a, b]) => a < foot + TOUCH && b > at + TOUCH).map(([, b]) => b - at)); // prettier-ignore
    return {
      ...{ how: 'shut', at: way * (before - clear) },
      ...{ isWider: stands < before + TOUCH, isFloor, ...(isFloor && thick < SKIN && { skin: round(thick) }) }, // prettier-ignore
      ...(isSolid && { solid: solid() }),
    };
  }
  if (back.hair) return { how: 'close', say: sayOfEdge(told, back.hair) };
  return { how: 'free', at: way * end, open: wall - room };
}

/** How a groove ends at both ends of its place, or why it can't be cut there. */
function endsOf(place) {
  const { told, first, last, begin, end } = place;
  const { step, groove: { clear }, shaft } = told; // prettier-ignore
  const isInside = begin > first + clear;
  const start = isInside ? { how: 'shut', at: begin } : endAt(place, -1);
  const there = endAt(place, 1);
  // Told to stop before the end of its wall it stops there, or before what stands in its way.
  const isShort = end < last - clear;
  const before = there.how === 'shut' ? Math.min(end, there.at) : end;
  const stop = isShort ? { how: 'shut', at: before } : there;
  if (start.how === 'shut' && !isInside && !shaft)
    return { why: 'no_room', isFloor: start.isFloor };
  if (start.how === 'shut' && !isInside && start.isWider) {
    throw new ThreadProblem(step, 'thread', `At its ${ENDS[shaft.face]} end the shaft runs into something wider, such as its head, so no thread can begin there.`, 'Name the other end in “face”, or tell in “skip” how far from this one the thread begins.'); // prettier-ignore
  }
  const close = [start, stop].find(({ how }) => how === 'close');
  if (close) return { why: 'close', say: close.say };
  return { ends: [start, stop], isBlind: there.isFloor, skin: there.skin };
}

/**
 * The same place with how the groove ends there. A hole that is told from its floor and open at its other end
 * is threaded from that one, as a tap would go in, and as long.
 */
export function withEnds(shape, place, pieces) {
  const own = { ...place, ...endsOf(place) };
  if (!own.isFloor) return own;
  const back = lookedAt(shape, fromOtherEnd(shape, place), pieces);
  const other = { ...back, ...endsOf(back) };
  return other.why === 'no_room' ? own : other;
}

/**
 * What is in the way of a groove on its course, with a sentence that says where. Something round as wide as its
 * bottom but for a hair, such as a ring groove as deep as the thread: the groove would touch it in one place
 * all round, and there the library loses the face beside it. Or what stands out of the wall it is cut into:
 * its mouth opens a little beyond that, and would nick it all round.
 */
export function inTheWay({ told, rounds, seen, zero, first }, { begins, long, square }) {
  const { shaft, groove: { bottom, beyond, reach } } = told; // prettier-ignore
  const from = square[0] ?? begins + Math.min(beyond[0], -reach[0]);
  const to = square[1] ?? begins + long + Math.max(beyond[1], reach[1]);
  const isThere = ({ ends: [[a], [b]] }) => a < to && b > from;
  const ring = rounds.find((f) => f.kind === 'cylinder' && isAlong(f.middle[1], bottom) && isThere(f)); // prettier-ignore
  if (ring) {
    return { why: 'close', say: sayOfNeck(told, ring.middle[1], ring.ends[0][0] > first) };
  }
  if (isClear(seen.over, from, to)) return null;
  const stands = least(seen.over.flat(2).map(([a, b]) => (b > from + TOUCH ? Math.max(a, from) : Infinity))); // prettier-ignore
  const [what, where] = inWords(told);
  return { why: 'no_room', say: `Something stands ${shaft ? 'out of' : 'in'} the ${what} ${mm(Math.max(0, stands - zero))} mm from ${where}, in the way of the thread. End the thread before it, or take it away.` }; // prettier-ignore
}
