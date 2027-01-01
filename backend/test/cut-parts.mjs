// Made-up parts with something cut into them, for drawing.test.ts. Each is a few numbers and a way to
// build it from them, so that a test can change one number at a time and see whether the drawing
// says so. Built by COAL's CAD kernel; plain JavaScript, like planned-parts.mjs.
import { closedGroove, grooveOf, MOST_TURNS, threadsToCut } from '@coal/shared';
import * as cad from 'replicad';
import { toWorker } from '../src/modules/designs/builder';
import { grooveBody, laidAlong } from '../src/modules/designs/groove.mjs';
import { listOf } from '../src/modules/designs/library.mjs';
import { cutThreads, findThreads } from '../src/modules/designs/threads.mjs';

const FAR = 200;
/** Turned round X: the corners of half its outline, how far along and how far out. */
const spun = (...corners) => {
  let pen = cad.draw(corners[0]);
  for (const c of corners.slice(1))
    pen = Array.isArray(c) ? pen.lineTo(c) : pen.threePointsArcTo(c.to, c.by);
  return pen.close().sketchOnPlane('XY').revolve([1, 0, 0]);
};
/** Shafts from left to right, each as long and as wide as said. `bore`: a hole all through. */
const shafts = (sizes, bore = 0) => {
  let at = 0;
  const top = sizes.flatMap(([long, wide]) => {
    at += long;
    return [
      [at - long, wide / 2],
      [at, wide / 2],
    ];
  });
  return spun([0, bore / 2], ...top, [at, bore / 2]);
};
/**
 * Half the outline of a ball on a shaft, to where it is as wide as the shaft: from its tip, or with a
 * flat `top` from there. And how far along that is.
 */
const head = (ball, shaft, top = 0) => {
  const [r, up] = [ball / 2, Math.sqrt(ball ** 2 - top ** 2) / 2];
  const end = up + Math.sqrt(ball ** 2 - shaft ** 2) / 2;
  const start = top > 0 ? [[0, 0], [0, top / 2]] : [[0, 0]]; // prettier-ignore
  return { end, corners: [...start, { to: [end, shaft / 2], by: [up, r] }] };
};
const ballOn = (ball, shaft, long, top = 0) =>
  spun(...head(ball, shaft, top).corners, [long, shaft / 2], [long, 0]);
/** A shaft with a ball for its head and a hollow neck between them. */
const necked = ({ ball, shaft, neck, hollow, long }) => {
  const { end, corners } = head(ball, shaft);
  const [half, r] = [hollow / 2, shaft / 2];
  return spun(...corners, { to: [end + hollow, r], by: [end + half, neck / 2] }, [long, r], [long, 0]); // prettier-ignore
};
/** Something cut in on a plane, from one height to another. */
const punched = (drawing, plane, from, to) => drawing.sketchOnPlane(plane, from).extrude(to - from);
const round = (wide, at) => cad.drawCircle(wide / 2).translate(...at);
const slot = (long, wide, at) => {
  const [h, r] = [(long - wide) / 2, wide / 2];
  return cad
    .draw([-h, -r])
    .lineTo([h, -r])
    .threePointsArcTo([h, r], [h + r, 0])
    .lineTo([-h, r])
    .threePointsArcTo([-h, -r], [-h - r, 0])
    .close()
    .translate(...at);
};
const window = (long, wide, corner, at) =>
  (corner > 0 ? cad.drawRoundedRectangle(long, wide, corner) : cad.drawRectangle(long, wide)).translate(...at); // prettier-ignore
const box = (from, to) => cad.makeBox(from, to);
/** The part with a body cut away as the library's own `cut` does it, but once: that one does all its work twice over. */
const cutAway = (part, tool) => {
  const work = new (cad.getOC().BRepAlgoAPI_Cut)();
  work.SetArguments(listOf([part]));
  work.SetTools(listOf([tool]));
  work.Build();
  work.SimplifyResult(true, true, 1e-3);
  const left = cad.cast(work.Shape());
  work.delete();
  return left;
};
const less = (part, ...tools) => tools.reduce(cutAway, part);
const each = (count) => Array.from({ length: count }, (_, i) => i);
/** What is outside a square, or a hex, of this width round X: cut away from one place to another. */
const sides = (count, across, from, to) =>
  each(count).map((i) =>
    box([from, across / 2, -FAR], [to, FAR, FAR]).rotate((i * 360) / count, [0, 0, 0], [1, 0, 0]),
  );

/** What is over a flat side, as high as said from the middle line: cut away from one place to another. */
const over = ([from, to], high) => box([from, high, -FAR], [to, FAR, FAR]);
/** A hex of this width across, to be cut into an end. */
const hex = (across) => cad.drawPolysides(across / Math.sqrt(3), 6);
/** How deep a metric thread is, and how wide the hole that one is cut in, by its pitch. */
const DEPTH = 0.5413;
const drilled = (wide, pitch) => wide - 2 * DEPTH * pitch;
/** The groove of a metric thread, winding along Z, or along X. `inside`: of a hole. */
const groove = (wide, pitch, from, to, turn, { inside = false, at = [0, 0], alongZ = false }) => {
  const deep = DEPTH * pitch;
  // It is wound along Z, and laid along X after.
  const start = alongZ ? [...at, from] : [-at[1], at[0], from];
  const helix = cad.sketchHelix(pitch, to - from, wide / 2 - (inside ? deep : 0), start, [0, 0, 1]);
  // Half as wide at its bottom, and at the top, which it goes a little past: not so far that one turn
  // meets the next.
  const [bottom, top, past] = (inside ? [1 / 16, 3 / 8, 0.2] : [1 / 8, 7 / 16, 0.08]).map((share) => share * pitch); // prettier-ignore
  const open = top + past * Math.tan(Math.PI / 6);
  // The kernel turns what it winds inside a hole half round in its place: so that is given the wrong
  // way round. Both come out as they should: the ridges and the bottoms as wide as the standard says.
  const [wideAt, narrowAt] = inside ? [deep, -past] : [past, -deep];
  const corners = [
    [wideAt, open],
    [narrowAt, bottom],
    [narrowAt, -bottom],
    [wideAt, -open],
  ];
  const wound = helix.sweepSketch(
    (plane, origin) =>
      corners
        .slice(1)
        .reduce((pen, c) => pen.lineTo(c), cad.draw(corners[0]))
        .close()
        .sketchOnPlane(plane, origin),
    { frenet: true },
  );
  const turned = wound.rotate(turn, start, [0, 0, 1]);
  return alongZ ? turned : turned.rotate(90, [0, 0, 0], [0, 1, 0]);
};
/** How much further on, as a share of the pitch, and how far turned: not first to where a part is cut through. */
const TRIES = [[0, 37], [0.27, 37], [0.12, 71], [0.4, 118], [0.27, 5], [0.12, 0], [0.53, 0], [0.8, 200]]; // prettier-ignore
/**
 * A part with a metric thread really cut into it, as designers model one. `wide`: what the thread is
 * called by. The kernel sometimes misses such a groove: then it is tried a little further on, as far
 * as its ends are `free` to move, and turned a little. It is surest where both lie inside the
 * material, so a thread that goes right through is cut in a longer piece, whose ends come off after.
 */
const threaded = (part, wide, pitch, [from, to], { free = [1, 1], ...where } = {}) => {
  const [before, turns] = [cad.measureVolume(part), (to - from) / pitch];
  const least = 0.3 * turns * Math.PI * wide * DEPTH * pitch * pitch * 0.55;
  for (const [off, turn] of TRIES) {
    const own = groove(wide, pitch, from - off * pitch * free[0], to + 1.1 * off * pitch * free[1], turn, where); // prettier-ignore
    const made = cutAway(part, own);
    if (before - cad.measureVolume(made) > least) return made;
  }
  throw new Error(`The kernel cut no thread of ${wide} x ${pitch}.`);
};
/** What is left between two planes square to X, moved so that it begins at nothing. */
const trimmed = (part, from, to) =>
  less(part, box([-FAR, -FAR, -FAR], [from, FAR, FAR]), box([to, -FAR, -FAR], [FAR, FAR, FAR])).translate(-from, 0, 0); // prettier-ignore

export const ROUND_PARTS = {
  'a shaft with a head and three holes across it': {
    numbers: { long: 58, wide: 12, head: 7, over: 18, hole: 3.5, first: 13, apart: 11 },
    make: (n) =>
      less(
        shafts([
          [n.head, n.over],
          [n.long, n.wide],
        ]),
        ...each(3).map((i) => punched(round(n.hole, [n.head + n.long - n.first - i * n.apart, 0]), 'XY', -FAR, FAR)), // prettier-ignore
      ),
  },
  'a tube with three slots through both its walls': {
    numbers: { long: 92, wide: 14, bore: 8, slot: 9, across: 3, first: 12, apart: 8 },
    make: (n) =>
      less(
        shafts([[n.long, n.wide]], n.bore),
        ...each(3).map((i) => punched(slot(n.slot, n.across, [n.first + n.slot / 2 + i * (n.slot + n.apart), 0]), 'XZ', -FAR, FAR)), // prettier-ignore
      ),
  },
  'a tube with slots in two directions': {
    numbers: { long: 80, wide: 16, bore: 9, slot: 12, across: 4, first: 10, other: 7, narrow: 3, second: 11 }, // prettier-ignore
    make: (n) =>
      less(
        shafts([[n.long, n.wide]], n.bore),
        punched(slot(n.slot, n.across, [n.first + n.slot / 2, 0]), 'XY', -FAR, FAR),
        punched(slot(n.other, n.narrow, [n.long - n.second - n.other / 2, 0]), 'XZ', -FAR, FAR),
      ),
  },
  'a tube with windows': {
    numbers: { long: 60, wide: 20, bore: 14, window: 15, high: 8, corner: 1.5, first: 9 },
    make: (n) =>
      less(
        shafts([[n.long, n.wide]], n.bore),
        punched(window(n.window, n.high, n.corner, [n.first + n.window / 2, 0]), 'XY', -FAR, FAR),
      ),
  },
  'a shaft with two flats in the middle of it': {
    numbers: { long: 64, wide: 15, flat: 11, from: 14, flats: 21 },
    make: (n) => less(shafts([[n.long, n.wide]]), ...sides(2, n.flat, n.from, n.from + n.flats)),
  },
  'a tube with a flat at its end': {
    numbers: { long: 50, wide: 16, bore: 6, flat: 12, flats: 13 },
    make: (n) =>
      less(shafts([[n.long, n.wide]], n.bore), ...sides(2, n.flat, n.long - n.flats, n.long + 1)),
  },
  'a shaft with flats all along': {
    numbers: { long: 45, wide: 20, flat: 14 },
    make: (n) => less(shafts([[n.long, n.wide]]), ...sides(2, n.flat, -1, n.long + 1)),
  },
  'a shaft with a square end': {
    numbers: { long: 52, wide: 10, square: 8, end: 9 },
    make: (n) =>
      less(shafts([[n.long, n.wide]]), ...sides(4, n.square, n.long - n.end, n.long + 1)),
  },
  'a shaft with a hex end': {
    numbers: { long: 52, wide: 12, hex: 11, end: 9 },
    make: (n) => less(shafts([[n.long, n.wide]]), ...sides(6, n.hex, n.long - n.end, n.long + 1)),
  },
  'a knob with eight grooves along it and a bore': {
    numbers: { long: 16, wide: 30, bore: 6, groove: 3, between: 26 },
    make: (n) =>
      less(
        shafts([[n.long, n.wide]], n.bore),
        ...each(8).map((i) => {
          const [turn, r] = [(i * Math.PI) / 4, n.between / 2 + n.groove];
          return punched(round(2 * n.groove, [r * Math.cos(turn), r * Math.sin(turn)]), 'YZ', -FAR, FAR); // prettier-ignore
        }),
      ),
  },
  'a flange with a ring of blind holes': {
    numbers: { long: 14, wide: 40, neck: 22, thin: 16, hole: 4, ring: 28, deep: 6 },
    make: (n) =>
      less(
        shafts([
          [n.neck, n.thin],
          [n.long, n.wide],
        ]),
        ...each(4).map((i) => {
          const turn = (i * Math.PI) / 2;
          const at = [(n.ring / 2) * Math.cos(turn), (n.ring / 2) * Math.sin(turn)];
          return punched(round(n.hole, at), 'YZ', n.neck + n.long - n.deep, FAR);
        }),
      ),
  },
  'a shaft with two blind holes, one from each side': {
    numbers: { long: 40, wide: 24, hole: 5, first: 12, deep: 7 },
    make: (n) =>
      less(
        shafts([[n.long, n.wide]]),
        ...[1, -1].map((side) => punched(round(n.hole, [n.first, 0]), 'XY', side * (n.wide / 2 - n.deep), side * FAR)), // prettier-ignore
      ),
  },
  'a shaft with a keyway': {
    numbers: { long: 60, wide: 18, slot: 20, across: 5, first: 8, deep: 4 },
    make: (n) =>
      less(
        shafts([[n.long, n.wide]]),
        punched(slot(n.slot, n.across, [n.first + n.slot / 2, 0]), 'XY', n.wide / 2 - n.deep, FAR),
      ),
  },
  // Both go in past the middle line, and are as deep as from where they open.
  'a shaft with a blind hole and a keyway that go in past its middle': {
    numbers: { long: 52, wide: 17, hole: 4, first: 9, deep: 11.5, slot: 14, across: 5, from: 22, key: 10 }, // prettier-ignore
    make: (n) =>
      less(
        shafts([[n.long, n.wide]]),
        punched(round(n.hole, [n.first, 0]), 'XY', n.wide / 2 - n.deep, FAR),
        punched(slot(n.slot, n.across, [n.from + n.slot / 2, 0]), 'XY', n.wide / 2 - n.key, FAR),
      ),
  },
  'a handle that bulges, with a hole across it': {
    numbers: { long: 80, wide: 22, ends: 14, hole: 4, first: 10 },
    make: (n) =>
      less(
        spun([0, 0], [0, n.ends / 2], { to: [n.long, n.ends / 2], by: [n.long / 2, n.wide / 2] }, [n.long, 0]), // prettier-ignore
        punched(round(n.hole, [n.first, 0]), 'XY', -FAR, FAR),
      ),
  },
  'a sleeve with a square for a driver, its corners bored away': {
    numbers: { long: 30, wide: 14, bore: 8, square: 6.4, first: 8, across: 9 },
    make: (n) => {
      const bore = (from, to) => punched(round(n.bore, [0, 0]), 'YZ', from, to);
      const [from, to] = [n.first, n.first + n.across];
      const square = punched(window(n.square, n.square, 0, [0, 0]), 'YZ', from - 1, to + 1);
      return less(shafts([[n.long, n.wide]]), bore(-1, from), bore(to, FAR), square.intersect(bore(0, n.long))); // prettier-ignore
    },
  },
  // With one flat side, told by how far it is from the round across from it.
  'a shaft with one flat side': {
    numbers: { long: 60, wide: 16, across: 14, from: 14, flat: 20 },
    make: (n) =>
      less(shafts([[n.long, n.wide]]), over([n.from, n.from + n.flat], n.across - n.wide / 2)),
  },
  'a shaft with one flat side, and a hole through it': {
    numbers: { long: 45, wide: 21.5, across: 15.7, from: 5, flat: 12.5, hole: 2.5, first: 10 },
    make: (n) =>
      less(
        shafts([[n.long, n.wide]]),
        over([n.from, n.from + n.flat], n.across - n.wide / 2),
        punched(round(n.hole, [n.first, 0]), 'XY', -FAR, FAR),
      ),
  },
  'a collar with one flat side': {
    numbers: { collar: 5, over: 14, long: 36, wide: 8, across: 12.5 },
    make: (n) =>
      less(shafts([[n.collar, n.over], [n.long, n.wide]]), over([-1, n.collar], n.across - n.over / 2)), // prettier-ignore
  },
  'a shaft of which more than half is cut away at its end': {
    numbers: { long: 40, wide: 12, end: 12, left: 4 },
    make: (n) =>
      less(shafts([[n.long, n.wide]]), over([n.long - n.end, n.long + 1], n.left - n.wide / 2)),
  },
  'a shaft with two flats, a quarter round from each other': {
    numbers: { long: 50, wide: 12, end: 12, across: 10.5, longer: 19, other: 11 },
    make: (n) =>
      less(
        shafts([[n.long, n.wide]]),
        over([n.long - n.end, n.long + 1], n.across - n.wide / 2),
        over([n.long - n.longer, n.long + 1], n.other - n.wide / 2).rotate(90, [0, 0, 0], [1, 0, 0]), // prettier-ignore
      ),
  },
  'a tube with one flat at its end and a hole across it': {
    numbers: { long: 50, wide: 16, bore: 6, across: 14, end: 20, hole: 3, first: 15 },
    make: (n) =>
      less(
        shafts([[n.long, n.wide]], n.bore),
        over([n.long - n.end, n.long + 1], n.across - n.wide / 2).rotate(90, [0, 0, 0], [1, 0, 0]),
        punched(round(n.hole, [n.first, 0]), 'XY', -FAR, FAR),
      ),
  },
  'a shaft with a keyway that is open at its end': {
    numbers: { long: 40, wide: 16, key: 18, across: 5, floor: 13 },
    make: (n) =>
      less(
        shafts([[n.long, n.wide]]),
        box([n.long - n.key, n.floor - n.wide / 2, -n.across / 2], [FAR, FAR, n.across / 2]),
      ),
  },
  'a knob whose bore has one flat side': {
    numbers: { long: 16, wide: 30, bore: 8, across: 7 },
    make: (n) => {
      const bore = punched(round(n.bore, [0, 0]), 'YZ', -1, FAR);
      return less(shafts([[n.long, n.wide]]), less(bore, over([-2, FAR], n.across - n.bore / 2)));
    },
  },
  'a handle with a blind bore that has two flat sides': {
    numbers: { long: 34, wide: 20, bore: 8, across: 6, deep: 14 },
    make: (n) => {
      const bore = punched(round(n.bore, [0, 0]), 'YZ', -1, n.deep);
      return less(shafts([[n.long, n.wide]]), less(bore, ...sides(2, n.across, -2, FAR)));
    },
  },
  'a flange with holes whose edge is rounded': {
    numbers: { long: 10, wide: 40, neck: 18, thin: 16, hole: 5, ring: 28, edge: 0.6 },
    make: (n) =>
      less(
        shafts([[n.long, n.wide], [n.neck, n.thin]]), // prettier-ignore
        ...each(4).map((i) => punched(round(n.hole, [(n.ring / 2) * Math.cos((i * Math.PI) / 2), (n.ring / 2) * Math.sin((i * Math.PI) / 2)]), 'YZ', -1, FAR)), // prettier-ignore
      ).fillet(n.edge, (e) => e.inPlane('YZ', 0).ofCurveType('CIRCLE').inBox([-1, -n.wide / 2 + 1, -n.wide / 2 + 1], [1, n.wide / 2 - 1, n.wide / 2 - 1])), // prettier-ignore
  },
  // The end that is drawn is not the one that they are sunk from.
  'a flange with holes for screw heads, sunk from its left end': {
    numbers: { long: 14, wide: 44, hole: 5, ring: 30, head: 9, sunk: 5 },
    make: (n) =>
      less(
        shafts([[n.long, n.wide]]),
        ...[1, -1].flatMap((side) => [
          punched(round(n.hole, [(side * n.ring) / 2, 0]), 'YZ', -1, FAR),
          punched(round(n.head, [(side * n.ring) / 2, 0]), 'YZ', -1, n.sunk),
        ]),
      ),
  },
  // The hex begins at the end that it would be measured from.
  'a sleeve with a hex that goes on through from the foot of its bore': {
    numbers: { long: 15, wide: 12, bore: 7, hex: 4, deep: 8 },
    make: (n) =>
      less(
        shafts([[n.long, n.wide]]),
        punched(round(n.bore, [0, 0]), 'YZ', n.long - n.deep, FAR),
        punched(hex(n.hex), 'YZ', -1, FAR),
      ),
  },
  // Balls, domes and round noses, by themselves and with something cut into them.
  'a shaft with a ball head and a rounded neck': {
    numbers: { ball: 10, shaft: 6, neck: 4, hollow: 4, long: 40 },
    make: necked,
  },
  'a long shaft with a ball head and a short neck': {
    numbers: { ball: 8, shaft: 4.5, neck: 3.4, hollow: 1.2, long: 100 },
    make: necked,
  },
  'a ball head with a hex socket in its flat top': {
    numbers: { ball: 10, top: 6.4, shaft: 5, long: 34, hex: 4, deep: 3.5 },
    make: (n) => less(ballOn(n.ball, n.shaft, n.long, n.top), punched(hex(n.hex), 'YZ', -1, n.deep)), // prettier-ignore
  },
  'a ball head with two flats': {
    numbers: { ball: 14, shaft: 6, long: 40, flat: 11 },
    make: (n) => less(ballOn(n.ball, n.shaft, n.long), ...sides(2, n.flat, -1, n.ball + 1)),
  },
  'a ball head with a hole across it': {
    numbers: { ball: 12, shaft: 6, long: 40, hole: 3 },
    make: (n) =>
      less(
        ballOn(n.ball, n.shaft, n.long),
        punched(round(n.hole, [n.ball / 2, 0]), 'XY', -FAR, FAR),
      ),
  },
  'a ball knob with a blind bore': {
    numbers: { ball: 30, foot: 12, bore: 8, deep: 16 },
    make: (n) => {
      const { end, corners } = head(n.ball, n.foot);
      return less(spun(...corners, [end, 0]), punched(round(n.bore, [0, 0]), 'YZ', end - n.deep, FAR)); // prettier-ignore
    },
  },
  'a tube with a ball at its end': {
    numbers: { ball: 12, wide: 7, long: 40, bore: 3 },
    make: (n) =>
      less(ballOn(n.ball, n.wide, n.long), punched(round(n.bore, [0, 0]), 'YZ', -FAR, FAR)),
  },
  'a bar with a seat for a ball in its end': {
    numbers: { wide: 16, long: 20, ball: 10, deep: 3 },
    make: (n) =>
      less(
        shafts([[n.long, n.wide]]),
        spun([n.deep - n.ball, 0], { to: [n.deep, 0], by: [n.deep - n.ball / 2, n.ball / 2] }),
      ),
  },
  // With no flat end to measure from.
  'a pin that is round at both ends': {
    numbers: { wide: 6, long: 25 },
    make: (n) => {
      const [r, by] = [n.wide / 2, (n.wide / 2) * (1 - Math.SQRT1_2)];
      return spun([0, 0], { to: [r, r], by: [by, r * Math.SQRT1_2] }, [n.long - r, r], { to: [n.long, 0], by: [n.long - by, r * Math.SQRT1_2] }); // prettier-ignore
    },
  },
  // The middle of its dome lies beyond its other end.
  'a button, a shallow dome on a thin disc': {
    numbers: { wide: 12, dome: 2, long: 5 },
    make: (n) => {
      const r = (n.wide ** 2 / 4 + n.dome ** 2) / (2 * n.dome);
      const half = Math.asin(n.wide / 2 / r) / 2;
      const by = [r - r * Math.cos(half), r * Math.sin(half)];
      return spun([0, 0], { to: [n.dome, n.wide / 2], by }, [n.long, n.wide / 2], [n.long, 0]);
    },
  },
};

/**
 * A head with a channel across its bore, which parts each side of the channel in two: four flat sides, as far from the
 * middle as those of a square. A section goes along the channel, so its rim is seen beside where that is cut.
 */
export const CHANNELLED = {
  numbers: { long: 16, wide: 13, bore: 8, deep: 11, channel: 6, down: 9 },
  make: (n) =>
    less(
      shafts([[n.long, n.wide]]),
      punched(round(n.bore, [0, 0]), 'YZ', n.long - n.deep, FAR),
      box([n.long - n.down, -FAR, -n.channel / 2], [FAR, FAR, n.channel / 2]),
    ),
};

const plate = (n) => box([0, 0, 0], [n.long, n.high, n.thick]);
/** Every edge of its upper side. */
const upper = (n) => (e) => e.inPlane('XY', n.thick);
export const OTHER_PARTS = {
  'a plate with six holes': {
    numbers: { long: 60, high: 32, thick: 4, hole: 4.5, left: 9, low: 7, along: 19, up: 17 },
    make: (n) =>
      less(
        plate(n),
        ...each(6).map((i) => punched(round(n.hole, [n.left + (i % 3) * n.along, n.low + Math.floor(i / 3) * n.up]), 'XY', -1, FAR)), // prettier-ignore
      ),
  },
  'a plate with holes for screw heads': {
    numbers: {
      long: 50,
      high: 20,
      thick: 8,
      hole: 4,
      head: 8,
      sunk: 3.5,
      left: 11,
      low: 9,
      along: 26,
    },
    make: (n) =>
      less(
        plate(n),
        ...each(2).flatMap((i) => {
          const at = [n.left + i * n.along, n.low];
          return [
            punched(round(n.hole, at), 'XY', -1, FAR),
            punched(round(n.head, at), 'XY', n.thick - n.sunk, FAR),
          ];
        }),
      ),
  },
  'a plate with two holes for screw heads, one sunk from each side': {
    numbers: { long: 50, high: 24, thick: 10, hole: 5, head: 10, sunk: 4, left: 13, low: 11, along: 24 }, // prettier-ignore
    make: (n) => {
      const [upper, lower] = each(2).map((i) => [n.left + i * n.along, n.low]);
      return less(
        plate(n),
        ...[upper, lower].map((at) => punched(round(n.hole, at), 'XY', -1, FAR)),
        punched(round(n.head, upper), 'XY', n.thick - n.sunk, FAR),
        punched(round(n.head, lower), 'XY', -1, n.sunk),
      );
    },
  },
  'a cage with two windows and a slot from above': {
    numbers: { long: 36, high: 12, thick: 10, window: 11, up: 7, corner: 1, left: 5, between: 6, low: 2.5, slot: 14, across: 3, side: 9 }, // prettier-ignore
    make: (n) =>
      less(
        plate(n),
        ...each(2).map((i) => punched(window(n.window, n.up, n.corner, [n.left + n.window / 2 + i * (n.window + n.between), n.low + n.up / 2]), 'XY', -1, FAR)), // prettier-ignore
        punched(slot(n.slot, n.across, [n.side + n.slot / 2, n.thick / 2]), 'XZ', 1, -FAR),
      ),
  },
  'a plate with a pocket': {
    numbers: {
      long: 44,
      high: 30,
      thick: 9,
      pocket: 22,
      up: 14,
      corner: 3,
      left: 13,
      low: 6,
      deep: 5,
    },
    make: (n) =>
      less(
        plate(n),
        punched(window(n.pocket, n.up, n.corner, [n.left + n.pocket / 2, n.low + n.up / 2]), 'XY', n.thick - n.deep, FAR), // prettier-ignore
      ),
  },
  'a block with a step and a channel': {
    numbers: { long: 40, high: 18, thick: 15, step: 12, down: 6, channel: 8, from: 20, deep: 4 },
    make: (n) =>
      less(
        plate(n),
        box([-1, -1, n.thick - n.down], [n.step, FAR, FAR]),
        box([n.from, -1, n.thick - n.deep], [n.from + n.channel, FAR, FAR]),
      ),
  },
  'a plate with rounded corners and a blind hole': {
    numbers: { long: 34, high: 22, thick: 12, corner: 5, hole: 6, left: 14, low: 9, deep: 8 },
    make: (n) =>
      less(
        punched(window(n.long, n.high, n.corner, [0, 0]), 'XY', 0, n.thick),
        punched(round(n.hole, [n.left - n.long / 2, n.low - n.high / 2]), 'XY', n.thick - n.deep, FAR), // prettier-ignore
      ),
  },
  'a wedge': {
    numbers: { long: 30, high: 14, thick: 10, low: 6, flat: 8 },
    make: (n) =>
      cad
        .draw([0, 0])
        .lineTo([n.long, 0])
        .lineTo([n.long, n.low])
        .lineTo([n.flat, n.high])
        .lineTo([0, n.high])
        .close()
        .sketchOnPlane('XY')
        .extrude(n.thick),
  },
  'a block with small slanted edges': {
    numbers: { long: 26, high: 16, thick: 9, edge: 1 },
    make: (n) => plate(n).chamfer(n.edge, (e) => e.inDirection('Z')),
  },
  // Faces that lean by a degree or two, as those of a cage do: they are not straight, and not told as if.
  'a block whose upper side leans a little': {
    numbers: { long: 40, high: 20, thick: 10, low: 9 },
    make: (n) =>
      cad.draw([0, 0]).lineTo([n.long, 0]).lineTo([n.long, n.low]).lineTo([0, n.thick]).close().sketchOnPlane('XZ').extrude(n.high), // prettier-ignore
  },
  'a block whose two faces lean towards each other': {
    numbers: { long: 26, deep: 24, front: 10, back: 8.4 },
    make: (n) =>
      cad.draw([0, -n.front / 2]).lineTo([n.deep, -n.back / 2]).lineTo([n.deep, n.back / 2]).lineTo([0, n.front / 2]).close().sketchOnPlane('XZ').extrude(n.long), // prettier-ignore
  },
  // Edges that go all the way round something, as they do when a whole face is taken.
  'a plate whose edge is slanted all round': {
    numbers: { long: 60, high: 24, thick: 6, edge: 0.5 },
    make: (n) => plate(n).chamfer(n.edge, upper(n)),
  },
  'a plate whose edge is slanted steeply all round': {
    numbers: { long: 60, high: 24, thick: 6, edge: 1, down: 2 },
    make: (n) =>
      plate(n).chamfer({ distances: [n.edge, n.down], selectedFace: upper(n) }, upper(n)),
  },
  'a plate with rounded corners, its edge rounded all round on both sides': {
    numbers: { long: 60, high: 24, thick: 7, corner: 4, edge: 1 },
    make: (n) =>
      plate(n)
        .fillet(n.corner, (e) => e.inDirection('Z'))
        .fillet(n.edge, (e) => e.either([(f) => f.inPlane('XY', 0), upper(n)])),
  },
  'a plate with holes, every edge of its upper side rounded': {
    numbers: { long: 52, high: 22, thick: 6, hole: 5, left: 10, low: 9, along: 20, edge: 0.5 },
    make: (n) =>
      less(plate(n), ...each(2).map((i) => punched(round(n.hole, [n.left + i * n.along, n.low]), 'XY', -1, FAR))).fillet(n.edge, upper(n)), // prettier-ignore
  },
  'a frame whose window has a slanted edge all round': {
    numbers: { long: 50, high: 26, thick: 6, window: 20, up: 10, corner: 2, left: 14, low: 7, edge: 0.6 }, // prettier-ignore
    make: (n) =>
      less(plate(n), punched(window(n.window, n.up, n.corner, [n.left + n.window / 2, n.low + n.up / 2]), 'XY', -1, FAR)) // prettier-ignore
        .chamfer(n.edge, (e) => upper(n)(e).inBox([n.left - 1, n.low - 1, 1], [n.left + n.window + 1, n.low + n.up + 1, FAR])), // prettier-ignore
  },
  'a plate with a pocket whose floor has a rounded edge': {
    numbers: { long: 44, high: 30, thick: 9, pocket: 22, up: 14, corner: 3, left: 13, low: 6, deep: 5, floor: 1 }, // prettier-ignore
    make: (n) =>
      less(plate(n), punched(window(n.pocket, n.up, n.corner, [n.left + n.pocket / 2, n.low + n.up / 2]), 'XY', n.thick - n.deep, FAR)) // prettier-ignore
        .fillet(n.floor, (e) => e.inPlane('XY', n.thick - n.deep)),
  },
  // Something round that stands on a part.
  'a plate with a boss on it, and a hole through both': {
    numbers: { long: 60, high: 24, thick: 6, boss: 10, tall: 5, hole: 4, left: 20, low: 13, top: 0.6, foot: 1 }, // prettier-ignore
    make: (n) =>
      less(
        plate(n)
          .fuse(punched(round(n.boss, [n.left, n.low]), 'XY', n.thick - 1, n.thick + n.tall))
          .fillet(n.foot, (e) => upper(n)(e).ofCurveType('CIRCLE'))
          .chamfer(n.top, (e) => e.inPlane('XY', n.thick + n.tall)),
        punched(round(n.hole, [n.left, n.low]), 'XY', -1, FAR),
      ),
  },
  'a plate with two studs, and a pin right through it': {
    numbers: { long: 62, high: 26, thick: 5, stud: 6, tall: 9, left: 9, low: 8, along: 15, pin: 4, at: 47, up: 17, above: 3, below: 6 }, // prettier-ignore
    make: (n) =>
      [0, 1]
        .map((i) =>
          punched(round(n.stud, [n.left + i * n.along, n.low]), 'XY', 1, n.thick + n.tall),
        ) // prettier-ignore
        .reduce((p, stud) => p.fuse(stud), plate(n))
        .fuse(punched(round(n.pin, [n.at, n.up]), 'XY', -n.below, n.thick + n.above)),
  },
  'a disc with a pin and a hole beside its middle': {
    numbers: { wide: 40, thick: 8, pin: 6, tall: 10, off: 12, hole: 5, other: 9 },
    make: (n) =>
      less(
        punched(round(n.wide, [0, 0]), 'XY', 0, n.thick).fuse(punched(round(n.pin, [n.off, 0]), 'XY', 1, n.thick + n.tall)), // prettier-ignore
        punched(round(n.hole, [-n.other, 0]), 'XY', -1, FAR),
      ),
  },
  'a shaft with a pin on its side': {
    numbers: { long: 50, wide: 20, pin: 4, out: 18, at: 21 },
    make: (n) => shafts([[n.long, n.wide]]).fuse(punched(round(n.pin, [n.at, 0]), 'XZ', 0, -n.out)),
  },
  // The waist is hidden behind wider steps from both its ends.
  'a shaft with a waist, and a pin on its side': {
    numbers: { first: 9, over: 26, waist: 11, thin: 14, long: 30, wide: 22, pin: 4, out: 17, at: 35 }, // prettier-ignore
    make: (n) =>
      shafts([
        [n.first, n.over],
        [n.waist, n.thin],
        [n.long, n.wide],
      ]).fuse(punched(round(n.pin, [n.at, 0]), 'XZ', 0, -n.out)),
  },
  'a shaft with a flat piece at its end': {
    numbers: { long: 40, wide: 12, end: 10, high: 6, thick: 8 },
    make: (n) =>
      shafts([[n.long, n.wide]]).fuse(
        box([n.long - 1, -n.high / 2, -n.thick / 2], [n.long + n.end, n.high / 2, n.thick / 2]),
      ),
  },
};

/** A shaft with a thread on one half of it, laid so that its end is on this side, or on the far one. */
const halfThreaded = (wide, pitch, from, turn) =>
  trimmed(threaded(shafts([[28, wide]]), wide, pitch, [from, 26]), 0, 24).rotate(turn, [0, 0, 0], [1, 0, 0]); // prettier-ignore

/** Round parts whose threads are really cut. */
export const THREADED_ROUND_PARTS = {
  'a shaft whose thread ends half-way': {
    numbers: { wide: 8, pitch: 1.25, from: 14 },
    make: (n) => halfThreaded(n.wide, n.pitch, n.from, 180),
  },
  'a collar with a threaded hole across it': {
    numbers: { size: 5, first: 6 },
    make: (n) => {
      const at = [n.first, 0];
      const tube = shafts([[14, 24]], 12);
      const drill = punched(round(drilled(n.size, 0.8), at), 'XY', 0, FAR);
      const ends = [12 / 2 - 0.8, 24 / 2 + 0.8];
      return threaded(tube.cut(drill), n.size, 0.8, ends, { inside: true, at, alongZ: true });
    },
  },
  'a screw with a hex socket, its thread really cut': {
    numbers: { wide: 12, pitch: 1.75, hex: 8, deep: 4 },
    make: (n) => {
      const blank = shafts([
        [6, 18],
        [3, 9.4],
        [12, n.wide],
      ]);
      const whole = threaded(blank, n.wide, n.pitch, [7.5, 18]);
      return less(trimmed(whole, 0, 16), punched(hex(n.hex), 'YZ', -1, n.deep));
    },
  },
  'a ring with a thread really cut inside it': {
    numbers: { long: 6, wide: 12, pitch: 1.5 },
    make: (n) =>
      trimmed(
        threaded(shafts([[n.long + 8, 22]], drilled(n.wide, n.pitch)), n.wide, n.pitch, [2, n.long + 6], { inside: true }), // prettier-ignore
        4,
        n.long + 4,
      ),
  },
  'a cap with three threaded holes in its recess': {
    numbers: { sunk: 3, ring: 22, size: 4, deep: 4 },
    make: (n) =>
      each(3).reduce(
        (part, i) => {
          const turn = Math.PI / 2 + (i * 2 * Math.PI) / 3;
          const at = [(n.ring / 2) * Math.cos(turn), (n.ring / 2) * Math.sin(turn)];
          const hole = punched(round(drilled(n.size, 0.7), at), 'YZ', -1, n.sunk + n.deep);
          const ends = [n.sunk - 0.7, n.sunk + n.deep - 0.4];
          return threaded(part.cut(hole), n.size, 0.7, ends, { inside: true, at, free: [1, 0] });
        },
        less(shafts([[12, 36]]), punched(round(29, [0, 0]), 'YZ', -1, n.sunk)),
      ),
  },
};

/** The same in a part that is not round. */
export const THREADED_OTHER_PARTS = {
  'a plate with a threaded hole': {
    numbers: { size: 5, pitch: 0.8, left: 10 },
    make: (n) => {
      const at = [n.left, 8];
      const drill = punched(round(drilled(n.size, n.pitch), at), 'XY', -FAR, FAR);
      const thick = threaded(less(box([0, 0, -4], [30, 18, 10]), drill), n.size, n.pitch, [-2, 8], {
        inside: true,
        at,
        alongZ: true,
      });
      return less(thick, box([-1, -1, -5], [31, 19, 0]), box([-1, -1, 6], [31, 19, 11]));
    },
  },
};

/** How much memory the engine holds, in bytes. */
export const heldByEngine = () => cad.getOC().wasmMemory.buffer.byteLength;

/** A part with the threads of these steps cut into it, as COAL's own build does it (builder.ts). */
const threadedBy = (part, steps) => {
  const told = threadsToCut(steps).map(toWorker);
  const found = findThreads(part, told, { taken: [], mostTurns: MOST_TURNS });
  // However long it takes: a slow computer is no reason for a thread to be left uncut.
  const { part: made, facts } = cutThreads(part, found, Infinity);
  if (facts.some((t) => !t.cut)) throw new Error(`Not cut: ${JSON.stringify(facts)}`);
  return made;
};
const threadOf = (more) => ({ do: 'thread', name: 'Thread', face: '-X', names: {}, ...more });
/** Tapped holes, drilled as wide as is usual. */
const holesOf = (size, pitch, { depth, ...more }) => ({ do: 'hole', name: 'Holes', plane: 'XY', diameter: size - pitch, thread: { diameter: size, pitch, depth: depth ?? Math.abs(more.to - more.from) }, names: {}, ...more }); // prettier-ignore
/**
 * Parts with threads that COAL itself cuts: the part `before` that, and the `steps` of its threads. So what
 * is read of the finished part can be held to what it was made from. `ofThread`: the numbers that its thread
 * hangs on. The forms are those of ISO 5835.
 */
export const COAL_THREADED = Object.fromEntries(
  Object.entries({
    // Its groove comes out over the cone, and stops on a flat wall before the head.
    'a bone screw with a cone end': {
      numbers: { wide: 4.5, core: 3, pitch: 1.75, tip: 1.4, cone: 3.5, thread: 16, long: 25, head: 8, high: 3 }, // prettier-ignore
      ofThread: ['wide', 'core', 'pitch', 'cone', 'thread'],
      before: (n) =>
        spun([0, 0], [0, n.tip / 2], [n.cone, n.wide / 2], [n.long, n.wide / 2], [n.long, n.head / 2], [n.long + n.high, n.head / 2], [n.long + n.high, 0]), // prettier-ignore
      steps: (n) => [
        threadOf({ diameter: n.wide, pitch: n.pitch, length: n.thread, form: { core: n.core, crest: 0.1, front: 35, back: 3, frontRound: 1, backRound: 0.3 } }), // prettier-ignore
      ],
    },
    // It goes as far as its shaft does, and is cut off flush where the shank begins.
    'a bone screw with a thinner shank': {
      numbers: { wide: 6.5, core: 3, pitch: 2.75, tip: 2, cone: 4, thread: 17, shank: 4.5, long: 30, head: 9 }, // prettier-ignore
      ofThread: ['wide', 'core', 'pitch', 'thread', 'shank'],
      before: (n) =>
        spun([0, 0], [0, n.tip / 2], [n.cone, n.wide / 2], [n.thread, n.wide / 2], [n.thread, n.shank / 2], [n.long, n.shank / 2], [n.long, n.head / 2], [n.long + 4, n.head / 2], [n.long + 4, 0]), // prettier-ignore
      steps: (n) => [
        threadOf({ diameter: n.wide, pitch: n.pitch, length: n.thread, form: { core: n.core, crest: 0.2, front: 25, back: 5, frontRound: 1.2, backRound: 0.8 } }), // prettier-ignore
      ],
    },
    'a stud with a left-handed thread of two starts': {
      numbers: { wide: 6, pitch: 1, edge: 0.8, thread: 12.4, long: 26 },
      ofThread: ['wide', 'pitch', 'edge', 'thread'],
      before: (n) =>
        spun([0, 0], [0, n.wide / 2 - n.edge], [n.edge, n.wide / 2], [n.long, n.wide / 2], [n.long, 0]), // prettier-ignore
      steps: (n) => [
        threadOf({ diameter: n.wide, pitch: n.pitch, length: n.thread, starts: 2, left: true }),
      ],
    },
    'a plate with four tapped holes': {
      numbers: { size: 4, pitch: 0.7, thick: 5, left: 9, along: 22 },
      ofThread: ['size', 'pitch', 'thick'],
      before: (n) =>
        less(
          box([0, 0, 0], [40, 28, n.thick]),
          ...tapped(n).map((at) => punched(round(n.size - n.pitch, at), 'XY', -1, FAR)),
        ),
      steps: (n) => [holesOf(n.size, n.pitch, { at: tapped(n), from: n.thick, to: 0 })],
    },
    // The groove leaves a sliver of its nose, and cuts the rest in pieces.
    'a bone screw with a round nose': {
      numbers: { wide: 4.5, core: 3, pitch: 1.75, thread: 17, long: 24, head: 8, high: 3 },
      ofThread: ['core', 'thread'],
      before: (n) => {
        const [r, by] = [n.wide / 2, (n.wide / 2) * (1 - Math.SQRT1_2)];
        return spun([0, 0], { to: [r, r], by: [by, r * Math.SQRT1_2] }, [n.long, r], [n.long, n.head / 2], [n.long + n.high, n.head / 2], [n.long + n.high, 0]); // prettier-ignore
      },
      steps: (n) => [
        threadOf({ diameter: n.wide, pitch: n.pitch, length: n.thread, form: { core: n.core, crest: 0.1, front: 35, back: 3, frontRound: 1, backRound: 0.3 } }), // prettier-ignore
      ],
    },
    // Where its flat tip cuts the groove off, the engine takes the part for longer than it is.
    'a screw with a bore and a flat tip': {
      numbers: { wide: 6.5, core: 4.6, pitch: 2, tip: 4.8, cone: 2, bore: 2.4, thread: 18, long: 32, head: 10 }, // prettier-ignore
      ofThread: ['thread'],
      before: (n) =>
        spun([0, n.bore / 2], [0, n.tip / 2], [n.cone, n.wide / 2], [n.long, n.wide / 2], [n.long, n.head / 2], [n.long + 4, n.head / 2], [n.long + 4, n.bore / 2]), // prettier-ignore
      steps: (n) => [
        threadOf({ diameter: n.wide, pitch: n.pitch, length: n.thread, form: { core: n.core, crest: 0.2, front: 25, back: 5, frontRound: 0.4, backRound: 0.2 } }), // prettier-ignore
      ],
    },
    // The small hole is no longer than the groove is wide, and is a hole all the same.
    'a threaded sleeve with a small hole across it': {
      numbers: { wide: 10, pitch: 1.5, bore: 6.8, long: 20, vent: 1.2, first: 7.4 },
      ofThread: ['vent', 'first'],
      before: (n) =>
        less(shafts([[n.long, n.wide]], n.bore), punched(round(n.vent, [n.first, 0]), 'XY', -FAR, FAR)), // prettier-ignore
      steps: (n) => [threadOf({ diameter: n.wide, pitch: n.pitch, length: n.long })],
    },
    // Beside the small hole an edge of the thread looks as if it wound round that.
    'a block with a tapped hole and a small one across it': {
      numbers: { size: 6, pitch: 1, thick: 14, pin: 1.2, up: 6.3 },
      ofThread: ['pin', 'up'],
      before: (n) =>
        less(
          box([0, 0, 0], [30, 20, n.thick]),
          punched(round(n.size - n.pitch, [15, 10]), 'XY', -1, FAR),
          punched(round(n.pin, [10, n.up]), 'YZ', -1, FAR),
        ),
      steps: (n) => [holesOf(n.size, n.pitch, { at: [[15, 10]], from: n.thick, to: 0 })],
    },
    'a shaft with two threads that nearly meet': {
      numbers: { wide: 8, pitch: 1.25, first: 10.3, second: 14.8, long: 26 },
      ofThread: ['second'],
      before: (n) => shafts([[n.long, n.wide]]),
      steps: (n) => [
        threadOf({ name: 'Left', diameter: n.wide, pitch: n.pitch, length: n.first }),
        threadOf({ name: 'Right', face: '+X', diameter: n.wide, pitch: n.pitch, length: n.second }),
      ],
    },
    // Less than a turn stays plain before the head, and that is said too.
    'a screw whose thread stops short of its head': {
      numbers: { wide: 12, pitch: 1.75, thread: 14.4, long: 16, head: 18 },
      ofThread: ['thread'],
      before: (n) => shafts([[n.long, n.wide], [5, n.head]]), // prettier-ignore
      steps: (n) => [threadOf({ diameter: n.wide, pitch: n.pitch, length: n.thread })],
    },
    'a shaft whose thread goes on over a ring': {
      numbers: { wide: 8, pitch: 1.25, ring: 5.6, from: 9, across: 2, long: 20 },
      ofThread: ['long'],
      before: (n) =>
        shafts([[n.from, n.wide], [n.across, n.ring], [n.long - n.from - n.across, n.wide]]), // prettier-ignore
      steps: (n) => [threadOf({ diameter: n.wide, pitch: n.pitch, length: n.long })],
    },
    'a plate with a tapped hole and a plain one as wide': {
      numbers: { size: 4, pitch: 0.7, thick: 6, left: 8, along: 24 },
      ofThread: ['pitch'],
      before: (n) =>
        less(
          box([0, 0, 0], [40, 24, n.thick]),
          ...each(2).map((i) => punched(round(n.size - n.pitch, [n.left + i * n.along, 11]), 'XY', -1, FAR)), // prettier-ignore
        ),
      steps: (n) => [holesOf(n.size, n.pitch, { at: [[n.left, 11]], from: n.thick, to: 0 })],
    },
    // The groove runs out through the post's end, and bites into the edge that its height is measured to.
    'a plate with a post that is threaded up to its flat end': {
      numbers: { size: 6, pitch: 1, thick: 6, tall: 18, thread: 10 },
      ofThread: ['tall'],
      before: (n) =>
        box([0, 0, 0], [50, 30, n.thick]).fuse(
          punched(round(n.size, [33, 12]), 'XY', 1, n.thick + n.tall),
        ),
      steps: (n) => [threadOf({ face: '+Z', diameter: n.size, pitch: n.pitch, length: n.thread })],
    },
    // Of the round edge at each end of a hole, and at the end of the post, its thread leaves only a piece. All of them have a
    // size to their middle.
    'a plate with two tapped holes and a threaded post': {
      numbers: { size: 4, pitch: 0.7, thick: 6, left: 8, along: 34, post: 8, turn: 1.25, tall: 11, up: 17 }, // prettier-ignore
      ofThread: ['size', 'pitch', 'post', 'turn'],
      before: (n) =>
        less(
          box([0, 0, 0], [50, 30, n.thick]).fuse(punched(round(n.post, [22, n.up]), 'XY', 1, n.thick + n.tall)), // prettier-ignore
          ...each(2).map((i) => punched(round(n.size - n.pitch, [n.left + i * n.along, 12]), 'XY', -1, FAR)), // prettier-ignore
        ),
      steps: (n) => [
        holesOf(n.size, n.pitch, { at: [[n.left, 12], [n.left + n.along, 12]], from: n.thick, to: 0 }), // prettier-ignore
        threadOf({ name: 'Post', face: '+Z', diameter: n.post, pitch: n.turn, length: n.tall }),
      ],
    },
    'a plate with two holes tapped from below': {
      numbers: { size: 4, pitch: 0.7, thick: 10, thread: 5 },
      ofThread: ['thick'],
      before: (n) =>
        less(
          box([0, 0, 0], [40, 24, n.thick]),
          ...each(2).map((i) => punched(round(n.size - n.pitch, [8 + i * 24, 11]), 'XY', -1, FAR)), // prettier-ignore
        ),
      steps: (n) => [
        holesOf(n.size, n.pitch, { at: [[8, 11], [32, 11]], from: 0, to: n.thick, depth: n.thread }), // prettier-ignore
      ],
    },
    // There is less than a turn between the two.
    'a block with one hole tapped from both sides': {
      numbers: { size: 6, pitch: 1, thick: 15, thread: 7.1 },
      ofThread: ['thick'],
      before: (n) =>
        less(box([0, 0, 0], [30, 20, n.thick]), punched(round(n.size - n.pitch, [12, 9]), 'XY', -1, FAR)), // prettier-ignore
      steps: (n) => [
        holesOf(n.size, n.pitch, { name: 'Upper', at: [[12, 9]], from: n.thick, to: 0, depth: n.thread }), // prettier-ignore
        holesOf(n.size, n.pitch, { name: 'Lower', at: [[12, 9]], from: 0, to: n.thick, depth: n.thread }), // prettier-ignore
      ],
    },
    // A small piece of the one groove is as steep as the other, as far as it goes. And cut, the two come in another
    // order than they are told in.
    'a bush with a thread outside and another in its bore': {
      numbers: { wide: 14, long: 20, thread: 14, head: 22 },
      ofThread: ['thread'],
      before: (n) => shafts([[n.long, n.wide], [5, n.head]], 6.75), // prettier-ignore
      steps: (n) => [
        holesOf(8, 1.25, { name: 'Bore', plane: 'YZ', at: [[0, 0]], from: n.long + 5, to: 0 }),
        threadOf({ name: 'Outside', diameter: n.wide, pitch: 1.5, length: n.thread }),
      ],
    },
    // On a drawing the holes in its two walls are one. The lower was drilled by itself, and stays plain.
    'a block with a way through it, tapped in one of its walls': {
      numbers: { size: 4, pitch: 0.7, thick: 20, wall: 5 },
      ofThread: ['wall'],
      before: (n) =>
        less(
          box([0, 0, 0], [30, 24, n.thick]),
          box([-1, 6, n.wall], [31, 18, n.thick - n.wall]),
          punched(round(n.size - n.pitch, [12, 12]), 'XY', -1, FAR),
        ),
      steps: (n) => [
        holesOf(n.size, n.pitch, { at: [[12, 12]], from: n.thick, to: n.thick - n.wall }),
      ],
    },
  }).map(([name, part]) => [
    name,
    { ...part, make: (n) => threadedBy(part.before(n), part.steps(n)) },
  ]),
);
function tapped(n) {
  return [7, 21].flatMap((y) => [0, 1].map((i) => [n.left + i * n.along, y]));
}

/**
 * Parts with a view of each side, because each has something of its own, and with through holes that are tapped
 * from one of them: `behind`, or from the other.
 */
export const TAPPED_FROM = {
  'a flange with a socket in its left end': (behind) => ({
    part: less(
      shafts([[12, 40]]),
      punched(hex(8), 'YZ', -1, 4),
      ...[14, -14].map((y) => punched(round(3.3, [y, 0]), 'YZ', -1, FAR)),
    ),
    steps: [holesOf(4, 0.7, { plane: 'YZ', at: [[14, 0], [-14, 0]], ...(behind ? { from: 0, to: 12 } : { from: 12, to: 0 }), depth: 5 })], // prettier-ignore
  }),
  'a block with holes in its front, its top and its bottom': (behind) => ({
    part: less(
      box([0, 0, 0], [50, 24, 14]),
      ...[4, 5, 6].map((wide, i) => punched(round(wide, [9 + i * 15, 8]), 'XY', -1, FAR)),
      punched(round(2.5, [16, 7]), 'XZ', -18, -FAR),
      punched(round(2, [32, 7]), 'XZ', 1, -6),
      punched(round(3.3, [46, 7]), 'XZ', 1, -FAR),
    ),
    steps: [holesOf(4, 0.7, { plane: 'XZ', at: [[46, 7]], ...(behind ? { from: 0, to: 24 } : { from: 24, to: 0 }), depth: 9 })], // prettier-ignore
  }),
};

/** A disc with three blind holes in its left end, alike but that one of them is tapped: only that asks for its view. */
export const oneTapped = () => ({
  part: less(
    shafts([[12, 40]]),
    ...each(3).map((i) => punched(round(3.3, [14 * Math.cos((i * Math.PI) / 2), 14 * Math.sin((i * Math.PI) / 2)]), 'YZ', -1, 8)), // prettier-ignore
  ),
  steps: [holesOf(4, 0.7, { plane: 'YZ', at: [[0, 14]], from: 0, to: 8, depth: 6 })],
});

/** A shaft with nothing cut into it yet, along X from its left end, and with a head where that is wider. */
export const plainShaft = (long, wide, head = 0) =>
  shafts([[long, wide], ...(head ? [[3, head]] : [])]);
/** A rod with a pin hole, with a coarse thread at one end that COAL cut, and a finer one that a designer has cut into the other since. */
export const finerAtOtherEnd = () => {
  const rod = spun([0, 0], [0, 4], [1, 5], [39, 5], [40, 4], [40, 0]);
  const made = threadedBy(less(rod, punched(round(3, [30, 0]), 'XY', -FAR, FAR)), [threadOf({ diameter: 10, pitch: 1.5, length: 18 })]); // prettier-ignore
  const outline = closedGroove(grooveOf({ diameter: 10, pitch: 1 }));
  const own = grooveBody({ outline, pitch: 1, starts: 1, left: false }, { begins: -0.8, long: 9.3, square: [null, null] }); // prettier-ignore
  return made.cut(laidAlong(own, { on: [40, 0, 0], way: [-1, 0, 0], side: [0, 1, 0] }));
};
/** A knob with a stub that has a thread of two starts, each of which goes round it by about half a turn. */
export const shortThread = () =>
  threadedBy(shafts([[0.8, 6], [2, 10]]), [threadOf({ diameter: 6, pitch: 0.75, starts: 2, length: 0.8 })]); // prettier-ignore

/** A part with something half round cut into it that winds round X: so deep into a shaft as wide as said, or out of its bore. */
const wound = (part, r, wide, { inside = false, pitch, starts = 1, begins, long }) => {
  const [far, out, q] = [wide / 2, inside ? -1 : 1, r * Math.SQRT1_2];
  const [low, half, open] = [r, q, -0.3 * r].map((deep) => far - out * deep);
  const outline = [
    {
      arc: [
        [-r, far],
        [-q, half],
        [0, low],
      ],
    },
    { arc: [[0, low], [q, half], [r, far]] }, // prettier-ignore
    {
      line: [
        [r, far],
        [r, open],
      ],
    },
    {
      line: [
        [r, open],
        [-r, open],
      ],
    },
    { line: [[-r, open], [-r, far]] }, // prettier-ignore
  ];
  const tool = grooveBody({ outline, pitch, starts, left: false }, { begins, long, square: [null, null] }); // prettier-ignore
  return part.cut(laidAlong(tool, { on: [0, 0, 0], way: [1, 0, 0], side: [0, 1, 0] }));
};

/** With something in them that has no size on the drawing: it has to be named. */
export const NOT_ALL_SIZED = {
  // These wind as a thread does. By the name of one the workshop would cut it.
  'a bush with an oil groove in its bore': () =>
    wound(shafts([[24, 20]], 12), 0.8, 12, { inside: true, pitch: 12, begins: 3, long: 18 }),
  'a drill with two flutes': () =>
    wound(shafts([[60, 6]]), 1.5, 6, { pitch: 16.3, starts: 2, begins: -4, long: 40 }),
  // Their six sides are as far from the middle as those of a hex, and look as many ways.
  'a sleeve with three slits in its end': () =>
    less(
      shafts([[30, 16]], 9),
      ...each(3).map((i) => box([18, 0, -0.5], [FAR, FAR, 0.5]).rotate(i * 120, [0, 0, 0], [1, 0, 0])), // prettier-ignore
    ),
  'a block with one face missing': () => {
    const sewing = new (cad.getOC().BRepBuilderAPI_Sewing)(1e-6, true, true, true, false);
    for (const face of box([0, 0, 0], [20, 10, 5]).faces.slice(1)) sewing.Add(face.wrapped);
    sewing.Perform();
    return cad.cast(sewing.SewedShape());
  },
  'a cap with a groove in its end': () =>
    less(
      shafts([[10, 36]], 12),
      less(punched(round(30, [0, 0]), 'YZ', 7, FAR), punched(round(24, [0, 0]), 'YZ', 6, FAR)),
    ),
  'a shaft whose thread ends out of sight': () => halfThreaded(8, 1.25, 14, 0),
  // One side of its groove is an arc that goes on over the bottom: it is deepest where nothing marks that.
  'a rod with a thread that is round at its foot': () => {
    const [from, foot, to] = [[-0.9, 3.35], [-0.6, 3], [1.05, 3.35]]; // prettier-ignore
    const outline = [{ line: [from, foot] }, { arc: [foot, [0.1977, 2.45], to] }, { line: [to, from] }]; // prettier-ignore
    const wound = grooveBody({ outline, pitch: 2.5, starts: 1, left: false }, { begins: 4, long: 10, square: [null, null] }); // prettier-ignore
    return shafts([[20, 6.5]]).cut(laidAlong(wound, { on: [0, 0, 0], way: [1, 0, 0], side: [0, 1, 0] })); // prettier-ignore
  },
  'a threaded rod with one flat side': () =>
    threadedBy(less(shafts([[16, 8]]), over([-1, FAR], 3.6)), [
      threadOf({ diameter: 8, pitch: 1.25, length: 16 }),
    ]),
  'a plate with a boss that narrows': () =>
    plate({ long: 40, high: 24, thick: 6 }).fuse(
      cad.draw([0, 0]).lineTo([6, 0]).lineTo([4, 6]).lineTo([0, 6]).close().sketchOnPlane('XZ').revolve().translate(16, 12, 6), // prettier-ignore
    ),
  'a plate with a hole that leans by two degrees': () =>
    less(
      plate({ long: 40, high: 24, thick: 8 }),
      cad.makeCylinder(2.5, 40, [16, 12, -16], [Math.sin(Math.PI / 90), 0, Math.cos(Math.PI / 90)]),
    ),
  'a block with a hole that ends in a ball': () =>
    less(
      plate({ long: 40, high: 24, thick: 14 }),
      punched(round(8, [16, 12]), 'XY', 7, FAR).fuse(cad.makeSphere(4).translate(16, 12, 7)),
    ),
  'a shaft with two flats of unlike depth, one across from the other': () =>
    less(shafts([[50, 12]]), over([38, FAR], 4.5), over([38, FAR], 5).rotate(180, [0, 0, 0], [1, 0, 0])), // prettier-ignore
};
