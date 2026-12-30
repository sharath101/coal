// Made-up parts with something cut into them, for drawing.test.ts. Each is a few numbers and a way to
// build it from them, so that a test can change one number at a time and see whether the drawing
// says so. Built by COAL's CAD kernel; plain JavaScript, like planned-parts.mjs.
import * as cad from 'replicad';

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
const less = (part, ...tools) => tools.reduce((p, t) => p.cut(t), part);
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
    const made = part.cut(own);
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

/** With something in them that has no size on the drawing: it has to be named. */
export const NOT_ALL_SIZED = {
  'a cap with a groove in its end': () =>
    less(
      shafts([[10, 36]], 12),
      less(punched(round(30, [0, 0]), 'YZ', 7, FAR), punched(round(24, [0, 0]), 'YZ', 6, FAR)),
    ),
  'a shaft whose thread ends out of sight': () => halfThreaded(8, 1.25, 14, 0),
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
