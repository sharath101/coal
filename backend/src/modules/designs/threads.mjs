// Cuts the threads of a part when everything else of it is made (docs/threads.md), for
// build-worker.mjs. Where each is on the finished part is read off it first (thread-places.mjs). What a cut
// should take is added up from the part's own surface, and each cut is held to it: one that goes wrong in
// the library says nothing. Plain JavaScript, like build-worker.mjs.
import * as cad from 'replicad';
import { grooveBody, laidAlong } from './groove.mjs';
import { isSound, listOf, stepFileOf } from './library.mjs';
import { plus, shapeOf, times } from './read-shape.mjs';
import { angleOf } from './surface.mjs';
import {
  ALONG,
  inTheWay,
  isInLine,
  isNear,
  isOneLine,
  isOneWay,
  isSameLine,
  joined,
  lineAt,
  look,
  lookedAt,
  mm,
  movedLine,
  passing,
  placeOn,
  round,
  seenFrom,
  shaftsOf,
  stretchOn,
  surfaceNear,
  THIN,
  ThreadProblem,
  tidy,
  TOUCH,
  turnsAt,
  withEnds,
} from './thread-places.mjs';

/** ⚠ What two threads side by side need between them, in mm. */
const APART = 0.1;
/** How much of a groove may have nothing behind it: where the part ends askew, a little of it has. */
const BARE = 0.02;
/** And how far from the edge of a slot there may be nothing behind it, in degrees: right beside a slot there never is. */
const BESIDE = 12;
/** How far what a cut takes may be off from what it should: as a share of it, or in mm³ when that is more. */
const AGREES = 0.002;
/** How many times as finely that is added up once more, before a cut is thrown away. */
const FINER = 3;
/**
 * How a cut is made: how many turns one face of the groove may wind (`most`), and how close two places are one to
 * the cut, in mm (`same`). One after the other is tried, until it comes out right. It is the same groove each
 * time, with its faces parted elsewhere. Where a bevel is just as deep as the thread, the library took nothing
 * at all in one part of fifteen, and with the second of these it was right in each. The fourth helps where
 * that bevel is a hair off, and other faces never do; and the last with a hole across a square thread, whose
 * flat sides can just touch the hole's wall.
 */
const TRIES = [
  { most: 0.9, same: 1e-4 },
  { most: 0.7, same: 1e-4 },
  { most: 0.5, same: 1e-4 },
  { most: 0.8, same: 1e-5 },
  { most: 0.6, same: 1e-4 },
];
/**
 * No corner of a sound cut is less sure than the first of these, in mm. With each as sure as the second, a part
 * always came back sound from its STEP file (498 of 498); of the others one in seven didn't, and nothing else was
 * wrong with some of those. So they are written and read back before the cut counts: then another try can follow.
 */
const SURE = [0.05, 2e-5];
/** Copies cut in one go: more at once take more memory, and one at a time takes longer. */
const AT_ONCE = 4;

const sum = (all) => all.reduce((total, v) => total + v, 0);

// ----- What a groove takes

/**
 * How a groove winds: where its middle begins, on its side of the line, and how far on from there it ends.
 * One that runs out or is cut off winds on by half its width and a twentieth of a pitch: SolidWorks is told
 * the same as formulas over the designer's sizes. Null where there is no room for a quarter of a turn.
 */
function courseOf({ told: { groove, pitch, starts }, ends: [start, stop] }) {
  const { reach, runsOn } = groove;
  const [before, after] = reach;
  const begins = start.how === 'shut' ? start.at + before : start.at - after - runsOn;
  const ends = stop.how === 'shut' ? stop.at - after : stop.at + before + runsOn;
  if (ends - begins < (pitch * starts) / 4) return null;
  const square = [start, stop].map(({ how, at }) => (how === 'flush' ? at : null));
  return { begins, long: ends - begins, square };
}

/**
 * Where a groove passes the lines of a ring: which one (`j`), at which angle, how far along, and how much of a turn it goes
 * there. That is from one line to the next, and at its ends only a part of it.
 */
function* passes({ starts, left, pitch }, { begins, long }, ring, around) {
  const lead = pitch * starts;
  const step = lead / around;
  for (let j = 0; j < around; j += 1) {
    const angle = angleOf(j, ring, around);
    for (let s = 0; s < starts; s += 1) {
      const turn = ((left ? -1 : 1) * angle) / (2 * Math.PI) - s / starts;
      for (let on = (turn - Math.ceil(turn)) * lead; on < long + step / 2; on += lead) {
        const goes = Math.min(on + step / 2, long) - Math.max(on - step / 2, 0);
        if (goes > 0) yield { j, angle, at: begins + on, share: goes / lead };
      }
    }
  }
}

/**
 * How much a groove should take on its course from the material that is there (`seen`), and the middle of that:
 * along its line, to its side and over. And whether it comes out through the wall it is cut into, into a bore
 * or beside the part (`isBare`), or leaves little behind it.
 */
function shouldTake({ told, course }, { rings, band, behind }) {
  const around = band[0].length;
  const [low, high] = [course.square[0] ?? -Infinity, course.square[1] ?? Infinity];
  let volume = 0;
  const middle = [0, 0, 0];
  rings.forEach((ring, i) => {
    for (const { j, angle, at, share } of passes(told, course, i, around)) {
      for (const [a, b] of band[i][j]) {
        const [from, to] = [Math.max(a, at + ring.low, low), Math.min(b, at + ring.high, high)];
        if (to <= from) continue;
        const own = (to - from) * ring.thick * ring.r * 2 * Math.PI * share;
        volume += own;
        middle[0] += (own * (from + to)) / 2;
        middle[1] += own * ring.r * Math.cos(angle);
        middle[2] += own * ring.r * Math.sin(angle);
      }
    }
  });

  const isThere = (lines, j, at) =>
    lines.some((ring) => ring[(j + around) % around].some(([a, b]) => a < at && b > at));
  const wall = [0, Math.floor(rings.length / 2), rings.length - 1].map((i) => band[i]);
  const surface = band.at(-1);
  /** Over how many lines one after the other a ring is open there. */
  const openFrom = (ring, j, way, at) => {
    let many = 0;
    while (many < around / 2 && !isThere([ring], j + way * many, at)) many += 1;
    return many;
  };
  /** Half the angle that so many lines go round, a right one at most. */
  const halfOf = (lines) => Math.PI * Math.min(1 / 2, lines / around);
  /**
   * Whether nothing is behind the groove there only because of a slot beside it, which is open to the surface: that breaks no
   * wall. A slot is no wider there than at its mouth. And what a hole opens into, such as the edge of its plate, is no wider
   * than the straight line through both sides of its mouth. Both hold to one line of each ring. Under the lip of a slot that
   * is wider below, and over a bore that comes too near, a wall is broken all the same.
   */
  const isBesideSlot = ({ r, ring }, j, at) =>
    [1, -1].some((way) => {
      for (let k = j; Math.abs(k - j) <= (BESIDE * around) / 360; k += way) {
        if (!isThere([surface], k, at)) {
          const below = r * Math.sin(halfOf(openFrom(ring, j, way, at) - 1));
          const out = rings.at(-1).r;
          const away = out * Math.cos(halfOf(openFrom(surface, k, way, at) + 1));
          return below <= Math.sqrt(Math.max(r, out) ** 2 - away ** 2);
        }
        if (isThere([ring], k, at)) return false;
      }
      return false;
    });
  let all = 0;
  const bare = behind.map(() => 0);
  for (const { j, at } of passes(told, course, 0, around)) {
    if (at < low || at > high || !isThere(wall, j, at)) continue;
    all += 1;
    // For half a pitch to either side: where a wall only slants past, it isn't broken.
    const about = [at - told.pitch / 2, at, at + told.pitch / 2];
    if (!about.every((p) => isThere(wall, j, p))) continue;
    behind.forEach((own, i) => {
      if (!about.some((p) => isThere([own.ring], j, p)) && !isBesideSlot(own, j, at)) bare[i] += 1;
    });
  }
  const [isBare, isThin] = bare.map((n) => n > BARE * all);
  return { volume, middle: times(middle, 1 / volume), isBare, isThin };
}

// ----- Threads beside each other

/** All of a place that a thread is told to go over, and what of that has a wall for it. */
const asTold = ({ begin, end }) => [begin, end];
const asThere = ({ reach }) => reach;

/**
 * Whether two threads lie over each other on one shaft, or in one hole, or have less than a tenth of a pitch
 * between them. On two widths of one line they never do: one goes up to the step, and the other begins there.
 */
function doMeet(one, other, stretchOf) {
  const [t, u] = [one.told, other.told];
  const isOneWall = !t.shaft === !u.shaft && isNear(t.groove.surface, u.groove.surface);
  if (!isOneWall || !isOneLine(one.line, other.line)) return false;
  const [from, to] = stretchOn(one.line, other.line, stretchOf(other));
  const [begin, end] = stretchOf(one);
  const least = leastBetween(one, other) - 1e-6;
  return from < end + least && to > begin - least;
}
const leastBetween = (one, other) => Math.min(one.told.pitch, other.told.pitch) / 10;

/**
 * What is said of two threads that meet, where the `later` one is told: how much has to stay between them, and how
 * long the one may be that reaches into the other. If both do, that is the later one.
 */
function meeting(first, later) {
  const { step, told } = later;
  const [a, b] = [first, later].map((p) => mm(p.told.shaft?.length ?? p.told.hole.depth));
  const least = Math.ceil(10 * leastBetween(first, later) - 1e-6) / 10;
  const [shorter] = [[later, first], [first, later]].flatMap(([p, other]) => {
    const [from] = stretchOn(p.line, other.line, other.reach);
    const long = Math.floor(10 * (from - least - p.begin) + 1e-6) / 10;
    return long < p.told.pitch ? [] : [`${told.shaft ? '' : 'the thread of '}“${p.family}” ${mm(long)} mm long`]; // prettier-ignore
  }); // prettier-ignore
  const helps = shorter ? `Leave ${mm(least)} mm or more between them: make ${shorter}.` : 'Leave one of them out.'; // prettier-ignore
  return new ThreadProblem(step, 'thread', `“${first.step}” and “${step}” are ${told.shaft ? 'on one shaft' : 'in one hole'} and meet: their threads are ${a} and ${b} mm long. ${helps}`); // prettier-ignore
}

/** How far the lines of two threads are apart, and whether both of them are there. */
function besideEachOther(one, other) {
  if (isOneWay(one.line, other.line)) {
    const [from, to] = stretchOn(one.line, other.line, other.reach);
    const apart = seenFrom(one.line, other.line.on)[1];
    return { apart, areThere: from < one.reach[1] && to > one.reach[0] };
  }
  const { at, sine, apart } = passing(one.line, other.line);
  // As wide as they are, they come as near a little before that place, and a little behind it.
  const areThere = [[one, other], [other, one]].every(([{ told, reach }, p], i) => {
    const [own, its] = [told.diameter / 2, p.told.diameter / 2 + APART];
    const far = (Math.sqrt(Math.max(0, its ** 2 - Math.max(0, apart - own) ** 2)) + own * Math.sqrt(1 - sine ** 2)) / sine; // prettier-ignore
    return reach[0] < at[i] + far && reach[1] > at[i] - far;
  }); // prettier-ignore
  return { apart, areThere };
}

/** Whether two threads run into each other. The second one is cut into what the first has left. */
function doCross(one, other) {
  const { apart, areThere } = besideEachOther(one, other);
  return areThere && !isOneWay(one.line, other.line) && apart < (one.told.diameter + other.told.diameter) / 2; // prettier-ignore
}

/** Whether one of two threads winds round the other: one on a shaft, one in a hole, and both along the same stretch. */
function isRound(one, other) {
  if (!one.told.shaft === !other.told.shaft || !isOneWay(one.line, other.line)) return false;
  const { apart, areThere } = besideEachOther(one, other);
  return areThere && apart < Math.max(one.told.groove.surface, other.told.groove.surface);
}

/** Whether one of these places and one of those are so to each other. */
const areSome = (places, others, areSo) => places.some((p) => others.some((o) => areSo(p, o)));

/**
 * What is wrong with two threads that would break into each other, though their holes don't: two in holes beside each
 * other, or one round a shaft and one in a hole through that. Holes that cross are meant to. `thin`: a little is left
 * between them, and which of them tells it: the one outside, for both.
 */
function tooNear(one, other) {
  const { apart, areThere } = besideEachOther(one, other);
  const [t, u] = [one.told, other.told];
  if (areThere && !t.shaft && !u.shaft) {
    const least = (t.diameter + u.diameter) / 2 + APART;
    const isMeant = apart < (isOneWay(one.line, other.line) ? TOUCH : t.groove.surface + u.groove.surface); // prettier-ignore
    if (isMeant || apart > least - TOUCH) return {};
    const wide = [...new Set([t, u].map((told) => mm(told.diameter)))].join(' and ');
    return { say: `Two threads ${wide} mm wide need ${mm(least)} mm from middle to middle. These are ${mm(apart)} mm apart.` }; // prettier-ignore
  }
  const [outer, inner] = (t.shaft ? [t, u] : [u, t]).map(({ groove }) => groove);
  // Round a post in a hole there is only air between the two.
  if (!isRound(one, other) || inner.surface > outer.surface) return {};
  const left = outer.bottom - inner.bottom - apart;
  if (left > ALONG - 1e-6) return left < THIN ? { thin: t.shaft ? one : other } : {};
  const beside = apart > TOUCH ? `, ${mm(apart)} mm beside its middle` : '';
  return { say: `Too little is left between the two threads: the one outside has a core of ${mm(2 * outer.bottom)} mm, and the one inside it is ${mm(2 * inner.bottom)} mm wide${beside}. Make the one outside wider or the one inside narrower.` }; // prettier-ignore
}

// ----- Copies

const WAYS = [-1, 1];

/**
 * A groove long enough for a hole and for all its copies: from the least to the greatest of their ends, as far
 * as it is free there. So a row stays a row where the part gets thicker.
 */
function reachForCopies({ places: [own] }, threads) {
  if (!own?.ends) return;
  const copies = threads.flatMap((t) => t.places.filter((p) => p.copyOf === own));
  own.ends.forEach((to, i) => {
    const free = [own, ...copies].filter((p) => p.ends?.[i].how === 'free');
    const far = Math.max(...free.map((p) => WAYS[i] * p.ends[i].at));
    if (to.how === 'free' && to.open >= far) to.at = WAYS[i] * far;
  });
}

/**
 * Whether a copy can have the groove of the one it is a copy of: it is counted from where that one is moved to,
 * and it ends alike, or is free as far on.
 */
const isAlike = ({ line, ends, copyOf, move }) =>
  !!ends &&
  !!copyOf?.ends?.every((to, i) => {
    const own = ends[i];
    const more = WAYS[i] * (to.at - own.at);
    if (own.how !== to.how || own.neck !== to.neck) return false;
    return own.how === 'free' ? more > -TOUCH && own.open >= WAYS[i] * to.at : Math.abs(more) < TOUCH; // prettier-ignore
  }) &&
  isSameLine(line, movedLine(copyOf.line, move));

const asThreadsOfTheirOwn = (t, near, nameFor) =>
  t.places.map((place, i) => {
    const { on, way } = place.line;
    const line = way.some(isInLine) ? lineAt(on, way) : place.line;
    const own = { ...place, line, seen: look(near(place), { ...place, line }) };
    return { ...t, name: nameFor(`${t.name} ${i + 1}`), places: [own], isCopy: false };
  });

// ----- All of them

/** Gives every name once: one that is there already gets a number behind it. */
function namesBeside(taken) {
  const names = new Set(taken.map((name) => name.toLowerCase()));
  return (wanted) => {
    let name = wanted;
    for (let n = 2; names.has(name.toLowerCase()); n += 1) name = `${wanted} ${n}`;
    names.add(name.toLowerCase());
    return name;
  };
}

const sayOfNoWall = ({ length }) =>
  length > 1
    ? 'Nothing is left of the walls of these holes: another step took them away.'
    : 'Nothing is left of this hole’s wall: another step took it away.';

/**
 * Every thread that is told, with its places on the part. The lines of copies are those of the first ones,
 * moved, and all of them are one thread. Within a family one wall gets one thread: a hole can be mirrored onto
 * itself or to its own other end, or be told to the middle of the part and mirrored, and then one thread goes
 * on over both. Threads of two steps that meet are a mistake.
 */
function toldThreads(shape, told, nameFor) {
  const asked = new Map();
  const kept = [];
  for (const t of told) {
    const from = (t.moves ?? []).flatMap((move) =>
      t.of.map((name) => ({ ...asked.get(name), move })),
    );
    const own = from[0]?.own ?? t;
    const lines = from.length > 0 ? from.map((f) => movedLine(f.lines[0], f.move))
      : t.shaft ? shaftsOf(shape, t)
      : [lineAt(t.hole.on, t.hole.way)]; // prettier-ignore
    const places = lines.map((line, i) => {
      const place = placeOn(shape, own, line);
      return place && { ...place, step: t.step, family: t.family, copyOf: from[i]?.places[0], move: from[i]?.move }; // prettier-ignore
    });
    asked.set(t.name, { own, lines, places });
    for (const place of places.filter((p) => p)) {
      const other = kept.find((p) => p.family !== t.family && doMeet(p, place, asThere));
      if (other) throw meeting(other, place);
      const met = kept.find((p) => p.family === t.family && doMeet(p, place, asTold));
      if (met) Object.assign(met, joined(shape, met, place));
      else kept.push(place);
    }
  }
  return told.flatMap((t) => {
    const { own, places } = asked.get(t.name);
    const { name, step, family } = t;
    const thread = { told: own, name, of: name, step, family, isCopy: t.do === 'copy' };
    if (places.every((p) => !p)) return [{ ...thread, places: [], why: own.onlyMark ?? 'no_room', say: sayOfNoWall(places) }]; // prettier-ignore
    const left = places.filter((p) => kept.includes(p));
    if (thread.isCopy) return left.length > 0 ? [{ ...thread, places: left, isWhole: left.length === places.length }] : []; // prettier-ignore
    return left.map((place, i) => ({ ...thread, name: places.length > 1 ? nameFor(`${name} ${i + 1}`) : name, places: [place] })); // prettier-ignore
  });
}

const placesOf = (threads) => threads.flatMap((t) => t.places);
const turnsOf = (threads) => round(sum(placesOf(threads).map(turnsAt)));

/** How many places are named in one sentence. */
const MOST_NAMED = 3;
/** Where a thread stands, as a designer finds it: beside its line, or where it opens if that runs askew. */
const whereIs = ({ line: { on, way } }) =>
  ['X', 'Y', 'Z']
    .flatMap((axis, k) => (isInLine(way[k]) ? [] : [`${axis} ${mm(on[k])}`]))
    .join(', ');

/**
 * Why threads that are cut all or none can't be cut, and what is said of it. Where it is so at some of their places
 * only, it says which: the others are right, and nobody could tell.
 */
function badOf(threads) {
  const places = placesOf(threads);
  const { why, say } = places.find((p) => p.why) ?? {};
  const bad = places.filter((p) => p.why === why && p.say === say);
  if (!why || bad.length === places.length) return { why, say };
  const more = bad.length - MOST_NAMED;
  const where = bad.slice(0, MOST_NAMED).map(whereIs).join(' and ') + (more > 0 ? ` and ${more} more` : ''); // prettier-ignore
  if (say) return { why, say: `${say} That is at ${where}.` };
  const [one, it] = bad.length > 1 ? ['ones', 'them'] : ['one', 'it'];
  return { why, say: why === 'wall' ? `The ${one} at ${where} would break through the wall. Move ${it}, or leave ${it} out.` : `Something is in the way of the ${one} at ${where}. Make room there, or leave ${it} out.` }; // prettier-ignore
}

/**
 * The threads of one family, looked at closely: how each is to be cut, or why not. Copies that end in another
 * way than the first one become threads of their own. `others`: places that are looked at already.
 */
function lookAtFamily(part, shape, threads, others, nameFor) {
  const near = surfaceNear(part, placesOf(threads));
  for (const place of placesOf(threads)) {
    const pieces = near(place);
    Object.assign(place, withEnds(shape, lookedAt(shape, place, pieces), pieces));
  }
  for (const t of threads) if (!t.isCopy) reachForCopies(t, threads);
  const own = threads.flatMap((t) =>
    !t.isCopy || (t.isWhole && t.places.every(isAlike))
      ? [t]
      : asThreadsOfTheirOwn(t, near, nameFor),
  );
  const all = [...others];
  for (const t of own) {
    for (const place of t.places) {
      place.course = place.ends && (t.isCopy ? place.copyOf.course : courseOf(place));
      if (place.course) {
        place.should = shouldTake(place, place.seen);
        if (!place.why) Object.assign(place, inTheWay(place, place.course));
        if (place.should.isBare) place.why ??= 'wall';
      } else place.why ??= 'no_room';
      for (const other of all) {
        const { say, thin } = tooNear(place, other);
        if (say) for (const p of [place, other]) Object.assign(p, { why: 'wall', say });
        if (thin?.should) thin.should.isThin = true;
      }
      all.push(place);
    }
  }
  return own;
}

/**
 * The same families, but of those on shafts round one line the widest first. Where a thread is cut off flush at a neck,
 * SolidWorks winds on over the neck and then puts it back, plain: a thread that was on it already would be filled.
 */
function widestFirst(families) {
  const all = [];
  const areOnOneLine = (p, q) => isOneLine(p.line, q.line);
  const add = (family) => {
    if (all.includes(family)) return;
    const isBefore = (f) => f.isShaft && family.isShaft && f.wide > family.wide && areSome(placesOf(f.threads), placesOf(family.threads), areOnOneLine); // prettier-ignore
    families.filter(isBefore).forEach(add);
    all.push(family);
  };
  families.forEach(add);
  return all;
}

/**
 * Every thread that is told, where it is on the finished part, and how it is to be cut or why not (`why`), in
 * the order they are cut. The copies of a hole are one thread with several places. Numbers that contradict each
 * other are thrown as a problem. `taken`: the names there are already. `mostTurns`: how many turns one part may
 * have.
 *
 * A hole is cut with its rows and mirror images, whole or not at all. Such families come one after the other,
 * shafts before holes and the fewest turns first (but see `widestFirst`), for as many turns as there may be. Those
 * that no turns are left for aren't looked at closely: for some hundred holes that would take longer than all the
 * rest.
 */
export function findThreads(part, told, { taken, mostTurns }) {
  const shape = { ...shapeOf(part), faces: part.faces };
  const nameFor = namesBeside([...taken, ...told.map((t) => t.name)]);
  const threads = toldThreads(shape, told, nameFor);
  const all = [...Map.groupBy(threads, (t) => t.family).values()].map((own) => {
    const [{ told }] = own;
    return { threads: own, turns: turnsOf(own), isShaft: !!told.shaft, wide: told.diameter };
  });
  const families = widestFirst(all.sort((a, b) => b.isShaft - a.isShaft || a.turns - b.turns));

  const looked = [];
  for (const family of families) {
    const left = mostTurns - sum(looked.filter((f) => !badOf(f.threads).why).map((f) => f.turns));
    family.why = family.threads[0].told.onlyMark ?? (family.turns > left ? 'many' : undefined);
    if (family.why) {
      for (const place of placesOf(family.threads)) Object.assign(place, lookedAt(shape, place));
      continue;
    }
    const others = looked.flatMap((f) => placesOf(f.threads));
    family.threads = lookAtFamily(part, shape, family.threads, others, nameFor);
    // Seen from near it can have more turns than its walls told, or fewer.
    family.turns = turnsOf(family.threads);
    if (family.turns > left) family.why = 'many';
    else looked.push(family);
  }
  return inOrder(families).flatMap(({ threads: own, why }) => {
    const bad = why ? { why } : badOf(own);
    return own.map((t) => (bad.why ? { ...bad, ...t } : t));
  });
}

/**
 * The families in the order they are cut. A thread in a hole through a threaded shaft comes right after that one:
 * then it is quickly cut (`cutFamily`).
 */
function inOrder(families) {
  const [shafts, holes] = [true, false].map((of) => families.filter((f) => f.isShaft === of));
  const within = Map.groupBy(holes, (hole) => shafts.findLast((shaft) => areSome(placesOf(hole.threads), placesOf(shaft.threads), isRound))); // prettier-ignore
  return [...shafts, undefined].flatMap((shaft) => [
    ...(shaft ? [shaft] : []),
    ...(within.get(shaft) ?? []),
  ]);
}

/** What is said of a thread that is only marked. `late`: nobody got to it. */
export const onlyMarked = ({ name, of, step, places, isCopy, why = 'late', say }) => ({
  ...{ name, of, step, mark: isCopy ? null : (places[0]?.mark ?? null) },
  ...{ cut: false, why, ...(say && { say }) },
});

// ----- The cuts

const piecesOf = (part) =>
  ['solid', 'shell'].map((kind) => [...cad.iterTopo(part.wrapped, kind)].length).join();
/** The largest piece of a part, and how much all the others hold together. */
function largestOf(part) {
  const pieces = [...cad.iterTopo(part.wrapped, 'solid')].map((own) => cad.cast(own));
  const sizes = pieces.map(cad.measureVolume);
  const most = Math.max(...sizes);
  return { largest: pieces[sizes.indexOf(most)], loose: sum(sizes) - most };
}

/** The faces of each part, by their number in the library. */
const known = new WeakMap();
function facesOf(part) {
  const faces = known.get(part) ?? Map.groupBy(part.faces, (face) => face.hashCode);
  known.set(part, faces);
  return faces;
}

/**
 * What a cut took: how much, and the middle of that. It lies between the faces that are gone and the ones
 * that came in their place. All others, most of the part, are the same before and after. The library's quick
 * sum can be a fifth of a percent off where a winding face is cut off square: this one goes on until it is
 * sure.
 */
function takenBetween(before, after) {
  const onlyIn = (part, other) =>
    [...facesOf(part)].flatMap(([key, own]) => {
      const alike = facesOf(other).get(key) ?? [];
      return own.filter((face) => !alike.some((f) => f.isSame(face)));
    });
  const gone = onlyIn(before, after).map((face) => face.clone());
  const made = onlyIn(after, before).map((face) => cad.cast(face.wrapped.Reversed()));
  const oc = cad.getOC();
  const own = new oc.GProp_GProps();
  const between = cad.makeCompound([...gone, ...made]);
  oc.BRepGProp.VolumeProperties(between.wrapped, own, 1e-3, false, false);
  const middle = own.CentreOfMass();
  return { volume: own.Mass(), middle: [middle.X(), middle.Y(), middle.Z()] };
}

/** The part with these bodies cut away. Places as close as `same` are one to the cut. */
function cutAway(part, bodies, same) {
  const work = new (cad.getOC().BRepAlgoAPI_Cut)();
  work.SetArguments(listOf([part]));
  work.SetTools(listOf(bodies));
  work.SetFuzzyValue(same);
  work.Build();
  const shape = cad.cast(work.Shape());
  // What the library keeps for a cut is most of the memory a build takes, so it is given back at once.
  work.delete();
  return shape;
}

/** How sure the least sure corner of a part is, in mm. */
function sureTo(part) {
  const oc = cad.getOC();
  let least = 0;
  for (const corner of cad.iterTopo(part.wrapped, 'vertex')) {
    least = Math.max(least, oc.BRep_Tool.Tolerance(corner));
  }
  return least;
}

/**
 * What is wrong with a part that was cut, or null: the library itself says nothing. A corner of the part as it was
 * `before` can be less sure than that of a cut ever is, where two rounded edges meet.
 */
function faultOf(part, before) {
  const corners = sureTo(part);
  if (corners > Math.max(SURE[0], sureTo(before))) return `a corner is only sure to ${round(corners, 3)} mm`; // prettier-ignore
  if (!isSound(part)) return 'a face of it is broken';
  return corners < SURE[1] || stepFileOf(part).back ? null : 'its STEP file comes back broken';
}

/**
 * What is wrong with what a cut took, or null: it is held to what it should take from the part as it was before
 * any thread, and then as it is now, for where two threads cross the second finds less. That time it is added up more
 * finely: beside many slots the first sum can be further off than a cut may be.
 */
function faultOfTaken({ volume }, part, batch) {
  const agrees = (should) => Math.abs(volume - should) < AGREES * Math.max(1, should);
  const whole = sum(batch.map(({ place }) => place.should.volume));
  if (agrees(whole)) return null;
  const places = batch.map(({ place }) => place);
  const near = surfaceNear(part, places);
  const now = sum(places.map((place) => shouldTake(place, look(near(place), place, FINER)).volume));
  if (agrees(now)) return null;
  return `it took ${round(volume, 3)} mm³ where ${round(now, 3)} are in its way`;
}

/** Whether a thread is as good as a copy of another: the same groove along a line that runs alike, and the same to take there. */
function isSame(place, other) {
  const [own, its] = [place, other].map(({ line, course: { begins, long }, should }) =>
    [line.way, line.side, begins, long, should.volume, should.middle].flat(),
  );
  const isCutOffAlike = String(place.course.square) === String(other.course.square);
  const isOneGroove = place.isFromFloor === other.isFromFloor;
  return isCutOffAlike && isOneGroove && own.every((v, k) => isNear(v, its[k]));
}

/** What of a family is cut in one go: some copies of a thread, or threads that are as good as copies. */
function batchesOf(family) {
  const batches = [];
  for (const thread of family.filter((t) => !t.why)) {
    for (const place of thread.places) {
      const last = batches.at(-1);
      const isLike = last && (last[0].thread === thread || isSame(last[0].place, place));
      if (isLike && last.length < AT_ONCE) last.push({ thread, place });
      else batches.push([{ thread, place }]);
    }
  }
  return batches;
}

/**
 * The part with the threads of one family cut away, and what became of each; or what is wrong with it (`fault`), or why
 * nothing helps (`why`). Every cut takes what it should and leaves as many pieces and skins as there were, and the whole
 * is sound.
 * `until`: when the time for threads is up. `around`: the threads that wind round this one, and the part as it was
 * before them. Cut into what they have left, it takes ten times as long: the library holds each of its turns against
 * each of theirs. So all of them are cut anew from that part, as one body: what is in one isn't held against each
 * other, and these never meet.
 */
function cutFamily(part, family, { most, same }, until, around) {
  const taken = new Map(family.map((t) => [t, []]));
  /** The bodies of its grooves: copies have the course of the first one. */
  const bodies = new Map();
  const laid = [];
  let now = part;
  for (const batch of batchesOf(family)) {
    if (performance.now() > until) return { isLate: true };
    const [{ told, course }] = batch.map(({ place }) => place);
    const body = bodies.get(course) ?? grooveBody(told, course, most);
    bodies.set(course, body);
    const grooves = batch.map(({ place }) => laidAlong(body, place.line));
    laid.push(...grooves);
    let made = around
      ? cutAway(around.part, [cad.makeCompound([...around.bodies, ...grooves].map((b) => b.clone()))], same) // prettier-ignore
      : cutAway(now, grooves, same);
    const own = takenBetween(now, made);
    const fault = faultOfTaken(own, now, batch);
    if (fault) return { fault };
    if (piecesOf(made) !== piecesOf(now)) {
      // It took just what it should. So it is the thread that parts what is there, and no other try would help.
      const { largest, loose } = largestOf(made);
      if (loose > AGREES) return { why: 'wall' };
      // A crumb is no piece of it.
      made = largest;
      if (piecesOf(made) !== piecesOf(now)) return { fault: 'the part fell apart' };
    }
    // Each took the same share, and its middle is as far from its line as those of the others from theirs.
    const share = own.volume / batch.length;
    const middle = times(batch.map(({ place }) => place.line.on).reduce(plus), 1 / batch.length);
    for (const { thread: t, place } of batch) {
      const at = plus(place.line.on, plus(own.middle, times(middle, -1)));
      taken.get(t).push({ volume: share, middle: at });
    }
    now = made;
  }
  const fault = faultOf(now, part);
  if (fault) return { fault };
  const facts = family.map((t) => (t.why ? onlyMarked(t) : cutFact(t, taken.get(t))));
  return { part: now, facts, bodies: laid };
}

/** What became of a thread that was cut, and what it took, in all its places. */
function cutFact(thread, taken) {
  const { name, of, step, mark } = onlyMarked(thread);
  const volume = sum(taken.map((t) => t.volume));
  const middle = [0, 1, 2].map((k) => sum(taken.map((t) => t.volume * t.middle[k])) / volume);
  const [{ told, line, ends, course, isBlind, skin, isFromFloor }] = thread.places;
  const at = {
    ...{ on: tidy(line.on), way: tidy(line.way), side: tidy(line.side) },
    ...{ from: round(ends[0].at), to: round(ends[1].at) },
    ...{ ends: ends.map(({ how }) => how), necks: ends.map(({ neck = null }) => neck) },
    ...{ begins: round(course.begins), long: round(course.long) },
    ...(told.hole && isBlind && { blind: true, ...(skin && { skin }) }),
    ...(isFromFloor && { fromFloor: true }),
  };
  // By its step: of several alike in one step it is said once.
  const [whose, where] = told.shaft ? [`“${step}”`, 'the shaft gets thinner'] : [`the thread in “${step}”`, 'the hole gets wider']; // prettier-ignore
  const solid = ends.flatMap(({ solid: why }, i) => why ? [`The ${i === 0 ? 'first' : 'last'} turn of ${whose} stays solid where ${where}: ${why}`] : []); // prettier-ignore
  return {
    ...{ name, of, step, mark, cut: true, volume: -round(volume, 3) },
    ...{ middle: middle.map((v) => round(v, 3)), at: thread.isCopy ? null : at },
    ...(thread.places.some((p) => p.should.isThin) && { thin: true }),
    // A copy ends as the first one does.
    ...(solid.length > 0 && !thread.isCopy && { say: solid.join(' ') }),
  };
}

/**
 * The part with its threads cut, one family after the other, and what became of each. `withinMs`: no cut is
 * begun later than that. `faults`: what was wrong with those that failed, for the server's log.
 *
 * Before a thread is cut that runs into one that is cut already, it gives the part as it stands: that cut can take
 * longer than all the others, and whoever waits for it may give up.
 */
export function* cuttingThreads(part, threads, withinMs) {
  const until = performance.now() + withinMs;
  // The fine surface it was looked at by is thrown away: the part would be cut and shown by it.
  cad.getOC().BRepTools.Clean(part.wrapped, true);
  let now = part;
  const faults = [];
  const families = [...Map.groupBy(threads, (t) => t.family).values()];
  const became = new Map(families.map((family) => [family, family.map((t) => onlyMarked(t))]));
  const asItStands = () => ({ part: now, facts: [...became.values()].flat(), faults });
  const cut = [];
  /** What was cut last round one line, one after the other: the part as it was before, and the bodies and places of the threads. */
  let last = null;
  const areTogether = (p, q) => isOneLine(p.line, q.line) || isRound(p, q);
  for (const family of families) {
    if (family.every((t) => t.why)) continue;
    const places = placesOf(family);
    if (areSome(places, cut, doCross)) yield asItStands();
    const isOnLine = !!last && areSome(places, last.places, areTogether);
    if (!isOnLine) last = { part: now, bodies: [], places: [] };
    const around = areSome(places, last.places, isRound) && batchesOf(family).length === 1 ? last : null; // prettier-ignore
    const found = [];
    let made;
    for (const how of TRIES) {
      try {
        made = cutFamily(now, family, how, until, around);
      } catch (error) {
        made = { fault: `the library gave up: ${error}` };
      }
      if (!made.fault) break;
      found.push(made.fault);
    }
    // It is cut whole or not at all.
    if (made.isLate) break;
    if (made.fault) {
      const where = family[0].told.shaft ? 'on a shaft' : 'in a hole';
      faults.push(`${round(turnsOf(family), 1)} turns ${where}: ${[...new Set(found)].join('; ')}`);
    }
    if (!made.part) {
      const { why = 'failed' } = made;
      became.set(family, family.map((t) => onlyMarked({ ...t, why: t.why ?? why }))); // prettier-ignore
      continue;
    }
    now = made.part;
    became.set(family, made.facts);
    cut.push(...places);
    last.bodies.push(...made.bodies);
    last.places.push(...places);
  }
  return asItStands();
}

/** The same without a stop. */
export function cutThreads(part, threads, withinMs) {
  const cuts = cuttingThreads(part, threads, withinMs);
  let made = cuts.next();
  while (!made.done) made = cuts.next();
  return made.value;
}
