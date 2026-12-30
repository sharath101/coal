// Made-up round parts for drawing.test.ts: an outline from a dice that always falls the same way,
// turned by COAL's CAD kernel. Plain JavaScript, like planned-parts.mjs.
import * as cad from 'replicad';

/** The same throws each time, from the same start. */
export function diceOf(start) {
  let at = start;
  const throwIt = () => {
    at = (at * 48271) % 2147483647;
    return at / 2147483647;
  };
  return {
    chance: (share) => throwIt() < share,
    one: (all) => all[Math.floor(throwIt() * all.length)],
    /** In steps of half a millimetre, as a designer would. */
    half: (from, to) => Math.round((from + throwIt() * (to - from)) * 2) / 2,
  };
}

const far = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
const towards = (p, q, by) => p.map((v, k) => v + ((q[k] - v) / far(p, q)) * by);

/**
 * A round part: shafts and tapers from left to right, with or without a hole in it, and small edges
 * on some of its corners. Next to it, what its drawing has to say.
 */
export function madeUpPart(dice) {
  const big = dice.one([4, 8, 15, 30]);
  const outside = [];
  let at = 0;
  for (let n = dice.one([1, 2, 3, 4, 5]); n > 0; n -= 1) {
    const last = outside.at(-1)?.to.r ?? 0;
    let r = last;
    while (Math.abs(r - last) < 0.4) r = dice.half(big / 3, big);
    const add = (long, from) => {
      outside.push({ from: { at, r: from }, to: { at: at + long, r } });
      at += long;
    };
    if (last > 0 && dice.chance(0.25)) add(dice.half(1.5, 10), last);
    add(dice.half(1.5, 30), r);
  }
  const long = at;
  const thin = Math.min(...outside.flatMap((s) => [s.from.r, s.to.r]));
  const deep = Math.max(1, Math.round(long * 0.8) / 2);
  const bore = Math.max(0.5, Math.round(thin * 0.9) / 2);
  const wide = bore + 0.5;
  const tube = (from, to, r) => ({ from: { at: from, r }, to: { at: to, r } });
  const kind = dice.one(['solid', 'solid', 'through', 'left', 'right', 'stepped']);
  const inside = {
    solid: [],
    through: [tube(0, long, bore)],
    left: [tube(0, deep, bore)],
    right: [tube(long - deep, long, bore)],
    stepped:
      wide < thin - 0.4
        ? [tube(0, long - deep, bore), tube(long - deep, long, wide)]
        : [tube(0, long, bore)],
  }[kind];

  // Its outline, once round: along the outside from left to right, and back along the hole.
  const open = { left: inside[0]?.from.at === 0, right: inside.at(-1)?.to.at === long };
  const places = [
    [0, open.left ? inside[0].from.r : 0],
    ...outside.flatMap((s) => [s.from, s.to]).map((s) => [s.at, s.r]),
    [long, open.right ? inside.at(-1).to.r : 0],
    ...(inside.length > 0 && !open.right ? [[inside.at(-1).to.at, 0]] : []),
    ...[...inside].reverse().flatMap((s) => [
      [s.to.at, s.to.r],
      [s.from.at, s.from.r],
    ]),
    ...(inside.length > 0 && !open.left ? [[inside[0].from.at, 0]] : []),
  ];
  const near = (list, k, by) => list[(k + by + list.length) % list.length];
  const corners = places
    .filter((p, k) => far(p, near(places, k, -1)) > 1e-9)
    .filter((p, k, all) => {
      const [a, c] = [near(all, k, -1), near(all, k, 1)];
      return Math.abs((p[0] - a[0]) * (c[1] - p[1]) - (p[1] - a[1]) * (c[0] - p[0])) > 1e-9;
    });

  const size = dice.one([0, 0.2, 0.5, 1]);
  const round = dice.chance(0.5);
  let edges = 0;
  const pieces = corners.flatMap((p, k) => {
    const [a, c] = [near(corners, k, -1), near(corners, k, 1)];
    const wall = (q) => Math.abs(q[0] - p[0]) < 1e-9;
    const shaft = (q) => Math.abs(q[1] - p[1]) < 1e-9 && p[1] > 0;
    const square = (wall(a) && shaft(c)) || (shaft(a) && wall(c));
    const room = Math.min(far(a, p), far(p, c)) > 2.5 * size;
    if (size === 0 || !square || !room || !dice.chance(0.6)) return [{ to: p }];
    edges += 1;
    const [from, to] = [towards(p, a, size), towards(p, c, size)];
    const middle = [from[0] + to[0] - p[0], from[1] + to[1] - p[1]];
    return [{ to: from }, { to, ...(round && { via: towards(middle, p, size) }) }];
  });

  const shafts = (all) => all.filter((s) => s.from.r === s.to.r).map((s) => s.from.r * 2);
  return {
    pieces,
    says: {
      lengths: outside.map((s) => s.to.at),
      depths: kind === 'left' || kind === 'right' || inside.length === 2 ? [deep] : [],
      diameters: [...shafts(outside), ...shafts(inside)],
      edges: { count: edges, size, what: round ? 'radius' : 'bevel' },
      hollow: inside.length > 0,
    },
  };
}

/** The part itself. `halves`: turned half-way twice, so that each round face is in two pieces. */
export function turned({ pieces }, { halves = false } = {}) {
  let pen = cad.draw(pieces[0].to);
  for (const p of pieces.slice(1))
    pen = p.via ? pen.threePointsArcTo(p.to, p.via) : pen.lineTo(p.to);
  const outline = pen.close();
  if (!halves) return outline.sketchOnPlane('XY').revolve([1, 0, 0]);
  const half = (from) => {
    const wire = outline.sketchOnPlane('XY').wire.rotate(from, [0, 0, 0], [1, 0, 0]);
    return cad.revolution(cad.makeFace(wire), [0, 0, 0], [1, 0, 0], 180);
  };
  return half(0).fuse(half(180), { simplify: false });
}

/** Written to a STEP file and read back, as a part from SolidWorks comes. */
export const throughFile = (part) => cad.importSTEP(part.blobSTEP());

/** How large a flat outline with holes in it is. */
export const areaOf = (loops) =>
  loops
    .map(
      (p) =>
        Math.abs(
          p.reduce(
            (s, [x, y], i) => s + x * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * y,
            0,
          ),
        ) / 2,
    )
    .reduce((sum, a, i) => (i === 0 ? a : sum - a), 0);

/** A block with one corner cut away, as a step. */
export const cutCorner = () =>
  cad.makeBox([0, 0, 0], [20, 10, 8]).cut(cad.makeBox([12, -1, 5], [30, 11, 20]));

/** A plain shaft along X, and a plate with a blind hole from below. */
export const hidden = () => ({
  shaft: cad.makeCylinder(5, 30, [0, 0, 0], [1, 0, 0]),
  plate: cad.makeBox([0, 0, 0], [20, 12, 6]).cut(cad.makeCylinder(3, 4, [10, 6, -1], [0, 0, 1])),
});

/**
 * A ball head on a shaft along X, its ball written down with its poles this way and that, as a program
 * may: a ball turns round every line through its middle. And each in one piece and in two halves.
 */
export function ballHeads() {
  const ways = {
    'along the shaft': (ball) => ball.rotate(90, [0, 0, 0], [0, 1, 0]),
    upright: (ball) => ball,
    across: (ball) => ball.rotate(90, [0, 0, 0], [1, 0, 0]),
    askew: (ball) => ball.rotate(33, [0, 0, 0], [1, 0.4, 0.7]),
  };
  const shaft = () => cad.makeCylinder(3, 30, [0, 0, 0], [1, 0, 0]);
  return Object.entries(ways).flatMap(([name, turn]) => {
    const whole = turn(cad.makeSphere(5)).fuse(shaft());
    const half = (from, to) => whole.intersect(cad.makeBox([-9, -9, from], [40, 9, to]));
    const halves = half(0, 9).fuse(half(-9, 0), { simplify: false });
    // Something that goes across the ball turns round a line through its middle too.
    const crossed = whole.cut(cad.makeCylinder(1, 40, [0, 0, -20], [0, 0, 1]));
    return [{ name, whole, halves, crossed }];
  });
}

/** A shaft with a dome at its right end, so high; and what it holds, by hand. */
export function domed(r, high) {
  const around = (r * r + high * high) / (2 * high);
  const half = Math.asin(Math.min(1, r / around)) / 2;
  const long = 8 + high;
  const by = [long - around + around * Math.cos(half), around * Math.sin(half)];
  const part = cad
    .draw([0, 0])
    .lineTo([0, r])
    .lineTo([8, r])
    .threePointsArcTo([long, 0], by)
    .close()
    .sketchOnPlane('XY')
    .revolve([1, 0, 0]);
  return { part, volume: Math.PI * (r * r * 8 + (high * (3 * r * r + high * high)) / 6) };
}
