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
        public IReadOnlyList<Piece> Outline = Array.Empty<Piece>();
        /// <summary>Where the pull starts and ends; for a spin both are the level it is drawn at.</summary>
        public double From, To;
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

        public Shape Shifted(string axis, double by) =>
            axis == Plane.Out ? With(p => p, l => l + by)
            : axis == Plane.First ? With(p => new P2(p.A + by, p.B), l => l)
            : With(p => new P2(p.A, p.B + by), l => l);

        /// <summary>Turned round the direction its plane faces, as a right-handed screw, about a place on that plane.</summary>
        public Shape Turned(double degrees, P2 about = default)
        {
            double a = degrees * Plane.Turn * Math.PI / 180, c = Math.Cos(a), s = Math.Sin(a);
            return With(p => new P2(about.A + (p.A - about.A) * c - (p.B - about.B) * s, about.B + (p.A - about.A) * s + (p.B - about.B) * c), l => l);
        }

        public Shape Mirrored(PlaneInfo mirror) =>
            mirror.Out == Plane.Out ? With(p => p, l => -l)
            : mirror.Out == Plane.First ? With(p => new P2(-p.A, p.B), l => l)
            : With(p => new P2(p.A, -p.B), l => l);
    }

    /// <summary>What a step comes to: the shapes to make, or the edges to work on.</summary>
    public static class Shapes
    {
        private static P2 Point(double[] p) => new P2(p[0], p[1]);

        /// <summary>`earlier`: what an earlier step came to, by its name.</summary>
        public static IReadOnlyList<Shape> Of(Step s, Func<string, IReadOnlyList<Shape>> earlier)
        {
            // Drawn one by one, copies can only turn on the plane that the first is drawn on.
            Shape Turned(Shape first, string axis, double degrees, P2 about = default) => axis == first.Plane.Out ? first.Turned(degrees, about)
                : throw new DesignException($"“{s.Name}”: SolidWorks made no pattern of “{s.Sources()[0]}”. COAL can’t draw the copies one by one either, because “{s.Sources()[0]}” is not drawn on the plane they turn in.");
            switch (s.Do)
            {
                case "pull":
                case "cut":
                {
                    var plane = PlaneInfo.Of(s.Plane);
                    return new[]
                    {
                        new Shape { Adds = s.Do == "pull", Plane = plane, Outline = Planned(s.Sketch) ?? Outlines.Of(s.Outline!, plane), From = s.From, To = s.To, Plan = s.Sketch },
                    };
                }
                case "spin":
                case "groove":
                    return new[]
                    {
                        new Shape { Adds = s.Do == "spin", Plane = PlaneInfo.Of(s.Plane), Outline = Planned(s.Sketch) ?? Outlines.Closed(s.Points!), SpinAxis = s.Axis, Plan = s.Sketch },
                    };
                case "hole":
                    return s.At!.SelectMany(at => Hole(s, Point(at))).ToList();
                case "repeat_row":
                {
                    var first = earlier(s.Sources()[0]);
                    return Enumerable.Range(1, s.Count - 1)
                        .SelectMany(i => first.Select(x => x.Shifted(s.Axis!, s.Spacing * i))).ToList();
                }
                case "repeat_circle":
                {
                    var first = earlier(s.Sources()[0]);
                    double turn = Math.Abs(s.Angle - 360) < 1e-9 ? 360.0 / s.Count : s.Angle / (s.Count - 1);
                    return Enumerable.Range(1, s.Count - 1)
                        .SelectMany(i => first.Select(x => Turned(x, s.Axis!, turn * i))).ToList();
                }
                case "repeat_curve":
                {
                    // Evenly to both sides of the first, which stands in the middle of the bend.
                    var first = earlier(s.Sources()[0]);
                    return Enumerable.Range(1, (s.Count - 1) / 2)
                        .SelectMany(i => new[] { i, -i })
                        .SelectMany(i => first.Select(x => Turned(x, PlaneInfo.Of(s.Plane).Out, s.Turn * i, Point(s.Centre!)))).ToList();
                }
                case "mirror":
                {
                    var plane = PlaneInfo.Of(s.Plane);
                    return s.Sources().SelectMany(earlier).Select(x => x.Mirrored(plane)).ToList();
                }
                default:
                    throw new TooOldException($"the step {s.Do}");
            }
        }

        /// <summary>The outline as the plan draws it, so that its ties mean these very pieces. The line it turns round is no side of it.</summary>
        private static IReadOnlyList<Piece>? Planned(SketchPlan? plan) =>
            plan?.Pieces.Where(p => !p.Centre).Select(p => p.Piece()).ToList();

        /// <summary>The hole itself, then the wider part where it opens.</summary>
        private static IEnumerable<Shape> Hole(Step s, P2 at)
        {
            var plane = PlaneInfo.Of(s.Plane);
            int inwards = Math.Sign(s.To - s.From);
            Shape Round(double diameter, double depth, double narrows, SketchPlan? plan) => new Shape
            {
                Plan = plan,
                Plane = plane,
                Outline = new[] { Piece.Circle(at, diameter) },
                From = s.From,
                To = s.From + inwards * depth,
                Narrows = narrows,
            };
            var hole = Round(s.Diameter, Math.Abs(s.To - s.From), 0, s.Sketch);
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
