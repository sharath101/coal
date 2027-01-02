using System;
using System.Collections.Generic;
using System.Linq;
using Xunit;

namespace Coal.Design.Tests
{
    /// <summary>Copies of what stands at an angle, drawn one by one: each has to lie just where the first is moved to (docs/designs.md#at-an-angle).</summary>
    public class TiltTests
    {
        private static readonly PlaneInfo[] Planes = { PlaneInfo.XY, PlaneInfo.XZ, PlaneInfo.YZ };
        private static readonly string[] Axes = { "X", "Y", "Z" };
        private static P3 Minus(P3 a, P3 b) => a.Along(b, -1);

        /// <summary>A triangle that is like none of its copies, on a plane turned toward one side or two, or not at all.</summary>
        private static Shape Made(Random random, int ways)
        {
            var plane = Planes[random.Next(3)];
            var outline = Outlines.Closed(new[] { new P2(0, 0), new P2(3, 1), new P2(-1, 2) });
            int way = random.Next(2) * 2 - 1;
            double Number() => Math.Round(random.NextDouble() * 20 - 10, 2);
            if (ways == 0) return new Shape { Plane = plane, Outline = outline, From = Number(), To = 30 * way };
            // As COAL works it out (shared/src/design/tilt.ts): the plane is turned, and then once more about a line of its own.
            var sides = new[] { plane.First, plane.Second }.OrderBy(_ => random.Next()).Take(ways).Select(axis => (Axis: axis, Side: random.Next(2) * 2 - 1, Turn: 5 + random.NextDouble() * 50)).ToList();
            var own = new Dictionary<string, P3> { [plane.First] = P3.Unit(plane.First), [plane.Second] = P3.Unit(plane.Second) };
            var goes = default(P3).Along(P3.Unit(plane.Out), way);
            foreach (var (axis, side, turn) in sides)
            {
                double a = turn * Math.PI / 180;
                var to = default(P3).Along(own[axis], side);
                own[axis] = default(P3).Along(default(P3).Along(to, Math.Cos(a)).Along(goes, -Math.Sin(a)), side);
                goes = default(P3).Along(goes, Math.Cos(a)).Along(to, Math.Sin(a));
            }
            var tilt = new Tilt(plane, new P2(Number(), Number()), Number(), sides.Select(s => ((s.Side > 0 ? "+" : "-") + s.Axis, s.Turn)).ToList(), own[plane.First], own[plane.Second], goes, 12, 4);
            return new Shape { Plane = plane, Outline = outline, Tilt = tilt, From = -4, To = 12 };
        }

        /// <summary>Where the places of its outline are in the part, at both of its ends.</summary>
        private static List<P3> Places(Shape s) => new[] { s.From, s.To }.SelectMany(far => s.Outline.Select(p => s.Tilt != null ? s.Tilt.Lies.At(p.Start).Along(s.Tilt.Way, far) : s.Plane.At(p.Start, far))).ToList();

        private static P3 Turned(P3 p, string axis, double degrees, P3 about)
        {
            double a = degrees * Math.PI / 180;
            var (round, from) = (P3.Unit(axis), Minus(p, about));
            return about.Along(from, Math.Cos(a)).Along(round.Cross(from), Math.Sin(a)).Along(round, from.Dot(round) * (1 - Math.Cos(a)));
        }

        [Theory]
        [InlineData(0)]
        [InlineData(1)]
        [InlineData(2)]
        public void Has_every_copy_lie_just_where_the_first_is_moved_to(int ways)
        {
            var random = new Random(7 + ways);
            for (int i = 0; i < 600; i++)
            {
                var first = Made(random, ways);
                string axis = Axes[random.Next(3)];
                double by = random.Next(2) == 0 ? random.NextDouble() * 360 : 90 * random.Next(1, 4);
                var (about, mirror) = (new P3(random.NextDouble() * 9, 2, -random.NextDouble() * 9), Planes[random.Next(3)]);
                foreach (var (copy, move) in new (Shape, Func<P3, P3>)[]
                {
                    (first.Shifted(axis, by / 20), p => p.Along(P3.Unit(axis), by / 20)),
                    (first.Turned(axis, by, about)!, p => Turned(p, axis, by, about)),
                    (first.Mirrored(mirror), p => p.Along(P3.Unit(mirror.Out), -2 * p.On(mirror.Out))),
                    // And a copy of a copy, as a mirrored ring is.
                    (first.Turned(axis, by, default)!.Mirrored(mirror), p => Turned(p, axis, by, default) is var q ? q.Along(P3.Unit(mirror.Out), -2 * q.On(mirror.Out)) : default),
                })
                {
                    var (are, should) = (Places(copy), Places(first).Select(move).ToList());
                    for (int k = 0; k < are.Count; k++) Assert.True(are[k].DistanceTo(should[k]) < 1e-7, $"{ways} ways, {axis} by {by}, {mirror.Name}: {are[k]} and not {should[k]}");
                    if (!(copy.Tilt is Tilt t)) continue;
                    // It is turned out of the plane that it goes most nearly square to, each time about a line that stays where it is, and then it goes square to it.
                    Assert.All(t.Ways, w => Assert.InRange(w.Turn, 0, 55));
                    Assert.True(Math.Abs(t.Lies.Normal.Dot(t.Way)) > 1 - 1e-9);
                    for (int turn = 0; turn < t.Ways.Count; turn++)
                    {
                        var (from, to) = t.Hinge(turn);
                        // The first of them is in a sketch on the part's own plane, and counted from there.
                        P2 Own(P2 p) => turn > 0 ? p : new P2(p.A - t.About.A, p.B - t.About.B);
                        Assert.All(new[] { from, to }, p => Assert.True(t.After(turn).At(Own(p)).DistanceTo(t.After(turn + 1).At(Own(p))) < 1e-9));
                        Assert.True(Frame.Of(t.Plane, t.Level).At(t.About).DistanceTo(t.Lies.Origin) < 1e-9);
                        Assert.Equal(Math.Cos(t.Ways[turn].Turn * Math.PI / 180), Math.Abs(t.After(turn).Normal.Dot(t.After(turn + 1).Normal)), 9);
                    }
                }
            }
        }

        [Fact]
        public void Has_what_comes_to_stand_square_again_go_straight_in()
        {
            // Tilted by 30 degrees and turned back by as many.
            var hole = new Shape
            {
                Plane = PlaneInfo.XY,
                Outline = new[] { Piece.Circle(default, 4) },
                Tilt = new Tilt(PlaneInfo.XY, new P2(5, 0), 8, new[] { ("+X", 30.0) }, new P3(Math.Cos(Math.PI / 6), 0, 0.5), P3.Unit("Y"), new P3(0.5, 0, -Math.Cos(Math.PI / 6)), 12, 2),
                From = -2,
                To = 12,
            };
            var straight = hole.Turned("Y", 30, new P3(5, 0, 8))!;
            Assert.Null(straight.Tilt);
            Assert.Equal(("XY", 10.0, -4.0), (straight.Plane.Name, Math.Round(straight.From, 9), Math.Round(straight.To, 9)));
            Assert.Equal((5.0, 0.0), (Math.Round(straight.Outline[0].Start.A, 9), Math.Round(straight.Outline[0].Start.B, 9)));
        }
    }
}
