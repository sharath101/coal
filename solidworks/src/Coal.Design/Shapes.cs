using System;
using System.Collections.Generic;
using System.Linq;

namespace Coal.Design
{
    /// <summary>
    /// One piece of material a step adds or takes away, before it is drawn: outlines on a plane,
    /// pulled between two levels or spun round a line. Repeats and mirrors move these, so
    /// SolidWorks is only ever asked for the few things that are known to work.
    /// </summary>
    public sealed class Shape
    {
        public bool Adds;
        public PlaneInfo Plane = PlaneInfo.XY;
        /// <summary>Of one that is tilted: about the place that it is turned about, along its own two directions.</summary>
        public IReadOnlyList<Piece> Outline = Array.Empty<Piece>();
        /// <summary>
        /// Where the pull starts and ends; for a spin both are the level it is drawn at. Of one that is tilted they count along
        /// itself: from the place that it is turned about on, and back to before that.
        /// </summary>
        public double From, To;
        /// <summary>How a hole, a cut or a pull is tilted; null where it goes straight in.</summary>
        public Tilt? Tilt;
        /// <summary>How much a cut narrows on its way in, in degrees from straight: a countersink.</summary>
        public double Narrows;
        /// <summary>For a spin: a point of the line it turns round, and the direction of that line.</summary>
        public P2 AxisPoint;
        public string? SpinAxis;
        /// <summary>What ties down the sketch it is part of. A copy has none.</summary>
        public SketchPlan? Plan;
        /// <summary>For a hole with a thread in it: the step that tells of that. Every copy of it has one too.</summary>
        public Step? Tapped;

        private Shape With(Func<P2, P2> move, Func<double, double> level)
        {
            return new Shape
            {
                Adds = Adds,
                Plane = Plane,
                Outline = Outline.Select(p => p.Moved(move)).ToList(),
                From = level(From),
                To = level(To),
                Narrows = Narrows,
                AxisPoint = move(AxisPoint),
                SpinAxis = SpinAxis,
                Tapped = Tapped,
            };
        }

        /// <summary>How far this place of the part is along a hole, from where it opens.</summary>
        public double Along(P3 place) => Tilt != null ? place.Along(Tilt.Lies.Origin, -1).Dot(Tilt.Way) : (place.On(Plane.Out) - From) * Math.Sign(To - From);
        /// <summary>The middle of its first outline, where it opens.</summary>
        public P3 Opens => Tilt != null ? Tilt.Lies.At(Outline[0].Start) : Plane.At(Outline[0].Start, From);

        public Shape Shifted(string axis, double by) =>
            Tilt != null ? Placed(p => p.Along(P3.Unit(axis), by), way => way)
            : axis == Plane.Out ? With(p => p, l => l + by)
            : axis == Plane.First ? With(p => new P2(p.A + by, p.B), l => l)
            : With(p => new P2(p.A, p.B + by), l => l);

        /// <summary>
        /// Turned round a line along an axis of the part, as a right-handed screw goes in along it. On its own plane it only moves about
        /// there. Round any other axis it comes to stand at an angle: only what is turned itself can't be drawn so.
        /// </summary>
        public Shape? Turned(string axis, double degrees, P3 about)
        {
            double a = degrees * Math.PI / 180, c = Math.Cos(a), s = Math.Sin(a);
            if (Tilt == null && axis == Plane.Out)
            {
                var (on, turn) = (new P2(about.On(Plane.First), about.On(Plane.Second)), s * Plane.Turn);
                return With(p => new P2(on.A + (p.A - on.A) * c - (p.B - on.B) * turn, on.B + (p.A - on.A) * turn + (p.B - on.B) * c), l => l);
            }
            if (SpinAxis != null) return null;
            var round = P3.Unit(axis);
            P3 Turn(P3 way) => default(P3).Along(way, c).Along(round.Cross(way), s).Along(round, way.Dot(round) * (1 - c));
            return Placed(p => about.Along(Turn(p.Along(about, -1)), 1), Turn);
        }

        public Shape Mirrored(PlaneInfo mirror)
        {
            P3 Other(P3 p) => p.Along(P3.Unit(mirror.Out), -2 * p.On(mirror.Out));
            return Tilt != null ? Placed(Other, Other)
                : mirror.Out == Plane.Out ? With(p => p, l => -l)
                : mirror.Out == Plane.First ? With(p => new P2(-p.A, p.B), l => l)
                : With(p => new P2(p.A, -p.B), l => l);
        }

        /// <summary>The same somewhere else in the part, at an angle or straight, whichever it comes to there.</summary>
        private Shape Placed(Func<P3, P3> place, Func<P3, P3> way)
        {
            var was = Tilt ?? new Tilt(Plane, default, From, Array.Empty<(string, double)>(), P3.Unit(Plane.First), P3.Unit(Plane.Second), default(P3).Along(P3.Unit(Plane.Out), Math.Sign(To - From)), Math.Abs(To - From), 0);
            var (tilt, outline, plane) = was.Moved(place, way);
            // How deep this one goes: the wider mouth of a hole not as deep as the hole.
            double on = Tilt == null ? was.On : To, back = Tilt == null ? 0 : -From;
            var (opens, goes) = (place(was.Lies.Origin).On(plane.Out), Math.Sign(way(was.Way).On(plane.Out)));
            return new Shape
            {
                Adds = Adds,
                Plane = plane,
                Outline = Outline.Select(p => p.Moved(outline)).ToList(),
                Tilt = tilt,
                From = tilt != null ? -back : opens - goes * back,
                To = tilt != null ? on : opens + goes * on,
                Narrows = Narrows,
                Tapped = Tapped,
            };
        }
    }

    /// <summary>What a step comes to: the shapes to make, or the edges to work on.</summary>
    public static class Shapes
    {
        private static P2 Point(double[] p) => new P2(p[0], p[1]);
        private static P3 Vector(double[] v) => new P3(v[0], v[1], v[2]);

        /// <summary>How a step is tilted about one of its places; null for one that goes straight in.</summary>
        private static Tilt? TiltOf(Step s, P2 about, int place = 0) => s.Tilt is TiltData t
            ? new Tilt(PlaneInfo.Of(s.Plane), about, t.Level, t.Ways.Select(w => (w.Toward, w.Turn)).ToList(), Vector(t.First), Vector(t.Second), Vector(t.Way), t.On, t.Back, s.Stands?.Starts.ElementAtOrDefault(place), s.Stands?.Again)
            : null;

        /// <summary>`earlier`: what an earlier step came to, by its name.</summary>
        public static IReadOnlyList<Shape> Of(Step s, Func<string, IReadOnlyList<Shape>> earlier)
        {
            Shape Turned(Shape first, string axis, double degrees, P3 about = default) => first.Turned(axis, degrees, about)
                ?? throw new DesignException($"“{s.Name}”: COAL can’t draw copies of “{s.Sources()[0]}” one by one here. It is turned itself, and each copy would be turned about a line at an angle.");
            switch (s.Do)
            {
                case "pull":
                case "cut":
                {
                    var plane = PlaneInfo.Of(s.Plane);
                    var tilt = TiltOf(s, Point(s.Tilt?.About ?? new double[] { 0, 0 }));
                    return new[]
                    {
                        new Shape { Adds = s.Do == "pull", Plane = plane, Outline = Planned(s.Sketch) ?? Outlines.Of(s.Outline!, plane), Tilt = tilt, From = tilt == null ? s.From : -tilt.Back, To = tilt?.On ?? s.To, Plan = s.Sketch },
                    };
                }
                case "spin":
                case "groove":
                    return new[]
                    {
                        new Shape { Adds = s.Do == "spin", Plane = PlaneInfo.Of(s.Plane), Outline = Planned(s.Sketch) ?? Outlines.Closed(s.Points!), SpinAxis = s.Axis, Plan = s.Sketch },
                    };
                case "hole":
                    return s.At!.SelectMany((at, i) => Hole(s, Point(at), TiltOf(s, Point(at), i))).ToList();
                case "repeat_row":
                {
                    var first = earlier(s.Sources()[0]);
                    return Enumerable.Range(1, s.Count - 1)
                        .SelectMany(i => OnOnePlane(first.Select(x => x.Shifted(s.Axis!, s.Spacing * i)))).ToList();
                }
                case "repeat_circle":
                {
                    var first = earlier(s.Sources()[0]);
                    double turn = Math.Abs(s.Angle - 360) < 1e-9 ? 360.0 / s.Count : s.Angle / (s.Count - 1);
                    return Enumerable.Range(1, s.Count - 1)
                        .SelectMany(i => OnOnePlane(first.Select(x => Turned(x, s.Axis!, turn * i)))).ToList();
                }
                case "repeat_curve":
                {
                    // Evenly to both sides of the first, which stands in the middle of the bend.
                    var first = earlier(s.Sources()[0]);
                    var plane = PlaneInfo.Of(s.Plane);
                    return Enumerable.Range(1, (s.Count - 1) / 2)
                        .SelectMany(i => new[] { i, -i })
                        .SelectMany(i => OnOnePlane(first.Select(x => Turned(x, plane.Out, s.Turn * i, plane.At(Point(s.Centre!), 0))))).ToList();
                }
                case "mirror":
                {
                    var plane = PlaneInfo.Of(s.Plane);
                    return OnOnePlane(s.Sources().SelectMany(earlier).Select(x => x.Mirrored(plane)));
                }
                default:
                    throw new TooOldException($"the step {s.Do}");
            }
        }

        /// <summary>A hole and its wider mouth stand on one plane, and so do a copy of the one and of the other.</summary>
        private static IReadOnlyList<Shape> OnOnePlane(IEnumerable<Shape> copies)
        {
            var all = copies.ToList();
            foreach (var s in all.Where(s => s.Tilt != null)) s.Tilt = all.Select(o => o.Tilt).First(o => o?.IsAs(s.Tilt!) == true);
            return all;
        }

        /// <summary>The outline as the plan draws it, so that its ties mean these very pieces. The line it turns round is no side of it.</summary>
        private static IReadOnlyList<Piece>? Planned(SketchPlan? plan) =>
            plan?.Pieces.Where(p => !p.Centre).Select(p => p.Piece()).ToList();

        /// <summary>The hole itself, then the wider part where it opens. One that is tilted is drawn about its own place, each on the same plane.</summary>
        private static IEnumerable<Shape> Hole(Step s, P2 at, Tilt? tilt)
        {
            var plane = PlaneInfo.Of(s.Plane);
            int inwards = Math.Sign(s.To - s.From);
            Shape Round(double diameter, double depth, double narrows, SketchPlan? plan) => new Shape
            {
                Plan = plan,
                Plane = plane,
                Outline = new[] { Piece.Circle(tilt == null ? at : default, diameter) },
                Tilt = tilt,
                From = tilt == null ? s.From : -tilt.Back,
                To = tilt == null ? s.From + inwards * depth : depth,
                Narrows = narrows,
            };
            var hole = Round(s.Diameter, tilt?.On ?? Math.Abs(s.To - s.From), 0, s.Sketch);
            if (s.Thread != null) hole.Tapped = s;
            yield return hole;
            if (s.Counterbore != null) yield return Round(s.Counterbore.Diameter, s.Counterbore.Depth, 0, s.Top);
            if (s.Countersink != null)
            {
                double half = s.Countersink.Angle / 2;
                double depth = (s.Countersink.Diameter - s.Diameter) / 2 / Math.Tan(half * Math.PI / 180);
                yield return Round(s.Countersink.Diameter, depth, half, s.Top);
            }
        }
    }
}
