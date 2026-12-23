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
            };
        }

        public Shape Shifted(string axis, double by) =>
            axis == Plane.Out ? With(p => p, l => l + by)
            : axis == Plane.First ? With(p => new P2(p.A + by, p.B), l => l)
            : With(p => new P2(p.A, p.B + by), l => l);

        /// <summary>Turned round the direction its plane faces, as a right-handed screw.</summary>
        public Shape Turned(string axis, double degrees)
        {
            if (axis != Plane.Out)
                throw new DesignException($"A shape drawn on {Plane.Name} can't be repeated round {axis} by this add-in.");
            double a = degrees * Plane.Turn * Math.PI / 180, c = Math.Cos(a), s = Math.Sin(a);
            return With(p => new P2(p.A * c - p.B * s, p.A * s + p.B * c), l => l);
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

        public static IReadOnlyList<Shape> Of(Step s, IReadOnlyDictionary<string, IReadOnlyList<Shape>> earlier)
        {
            switch (s.Do)
            {
                case "pull":
                case "cut":
                {
                    var plane = PlaneInfo.Of(s.Plane);
                    return new[]
                    {
                        new Shape { Adds = s.Do == "pull", Plane = plane, Outline = Outlines.Of(s.Outline!, plane), From = s.From, To = s.To },
                    };
                }
                case "spin":
                case "groove":
                    return new[]
                    {
                        new Shape { Adds = s.Do == "spin", Plane = PlaneInfo.Of(s.Plane), Outline = Outlines.Closed(s.Points!), SpinAxis = s.Axis },
                    };
                case "hole":
                    return s.At!.SelectMany(at => Hole(s, Point(at))).ToList();
                case "repeat_row":
                {
                    var first = Earlier(s.Sources()[0], earlier);
                    return Enumerable.Range(1, s.Count - 1)
                        .SelectMany(i => first.Select(x => x.Shifted(s.Axis!, s.Spacing * i))).ToList();
                }
                case "repeat_circle":
                {
                    var first = Earlier(s.Sources()[0], earlier);
                    double turn = Math.Abs(s.Angle - 360) < 1e-9 ? 360.0 / s.Count : s.Angle / (s.Count - 1);
                    return Enumerable.Range(1, s.Count - 1)
                        .SelectMany(i => first.Select(x => x.Turned(s.Axis!, turn * i))).ToList();
                }
                case "mirror":
                {
                    var plane = PlaneInfo.Of(s.Plane);
                    return s.Sources().SelectMany(name => Earlier(name, earlier)).Select(x => x.Mirrored(plane)).ToList();
                }
                default:
                    throw new DesignException($"This add-in doesn't know the step “{s.Do}”. It may need an update.");
            }
        }

        private static IReadOnlyList<Shape> Earlier(string name, IReadOnlyDictionary<string, IReadOnlyList<Shape>> earlier) =>
            earlier.TryGetValue(name, out var found) ? found
            : throw new DesignException($"There is no earlier step called “{name}”.");

        /// <summary>The hole itself, then the wider part where it opens.</summary>
        private static IEnumerable<Shape> Hole(Step s, P2 at)
        {
            var plane = PlaneInfo.Of(s.Plane);
            int inwards = Math.Sign(s.To - s.From);
            Shape Round(double diameter, double depth, double narrows) => new Shape
            {
                Plane = plane,
                Outline = new[] { Piece.Circle(at, diameter) },
                From = s.From,
                To = s.From + inwards * depth,
                Narrows = narrows,
            };
            yield return Round(s.Diameter, Math.Abs(s.To - s.From), 0);
            if (s.Counterbore != null) yield return Round(s.Counterbore.Diameter, s.Counterbore.Depth, 0);
            if (s.Countersink != null)
            {
                double half = s.Countersink.Angle / 2;
                double depth = (s.Countersink.Diameter - s.Diameter) / 2 / Math.Tan(half * Math.PI / 180);
                yield return Round(s.Countersink.Diameter, depth, half);
            }
        }
    }
}
