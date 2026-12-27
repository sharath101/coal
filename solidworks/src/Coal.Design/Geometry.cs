using System;
using System.Collections.Generic;
using System.Linq;

namespace Coal.Design
{
    /// <summary>A place in the part, in millimetres.</summary>
    public readonly struct P3
    {
        public readonly double X, Y, Z;
        public P3(double x, double y, double z) { X = x; Y = y; Z = z; }
        public double On(string axis) => axis == "X" ? X : axis == "Y" ? Y : Z;
        public double DistanceTo(P3 o) =>
            Math.Sqrt((X - o.X) * (X - o.X) + (Y - o.Y) * (Y - o.Y) + (Z - o.Z) * (Z - o.Z));
        public override string ToString() => $"({X:0.###}, {Y:0.###}, {Z:0.###})";
    }

    /// <summary>A place on a plane, in the plane's own two directions.</summary>
    public readonly struct P2
    {
        public readonly double A, B;
        public P2(double a, double b) { A = a; B = b; }
        public override string ToString() => $"({A:0.###}, {B:0.###})";
    }

    /// <summary>One of the part's three planes: SolidWorks' Front (XY), Top (XZ) and Right (YZ).</summary>
    public sealed class PlaneInfo
    {
        public readonly string Name, First, Second, Out;
        /// <summary>
        /// Which way a turn from the first direction to the second goes round the third: +1 as a
        /// right-handed screw, -1 the other way (from X to Z is backwards round Y).
        /// </summary>
        public readonly int Turn;
        /// <summary>Its place among the planes of a new SolidWorks part: 1, 2 or 3.</summary>
        public readonly int Number;

        private PlaneInfo(string name, string first, string second, string @out, int turn, int number)
        {
            Name = name; First = first; Second = second; Out = @out; Turn = turn; Number = number;
        }

        public static readonly PlaneInfo XY = new PlaneInfo("XY", "X", "Y", "Z", 1, 1);
        public static readonly PlaneInfo XZ = new PlaneInfo("XZ", "X", "Z", "Y", -1, 2);
        public static readonly PlaneInfo YZ = new PlaneInfo("YZ", "Y", "Z", "X", 1, 3);

        public static PlaneInfo Of(string? name) => name switch
        {
            "XY" => XY,
            "XZ" => XZ,
            "YZ" => YZ,
            _ => throw new DesignException($"This add-in knows no plane “{name}”. It may need an update."),
        };

        /// <summary>The place in the part of a point drawn on this plane at a level.</summary>
        public P3 At(P2 p, double level) =>
            Name == "XY" ? new P3(p.A, p.B, level)
            : Name == "XZ" ? new P3(p.A, level, p.B)
            : new P3(level, p.A, p.B);
    }

    /// <summary>One piece of an outline: a line, an arc through three points, or a whole circle.</summary>
    public sealed class Piece
    {
        public enum Kind { Line, Arc, Circle }
        public readonly Kind Is;
        public readonly P2 Start, Through, End;
        public readonly double Diameter;

        private Piece(Kind kind, P2 start, P2 through, P2 end, double diameter)
        {
            Is = kind; Start = start; Through = through; End = end; Diameter = diameter;
        }

        public static Piece Line(P2 a, P2 b) => new Piece(Kind.Line, a, a, b, 0);
        public static Piece Arc(P2 a, P2 through, P2 b) => new Piece(Kind.Arc, a, through, b, 0);
        public static Piece Circle(P2 centre, double diameter) =>
            new Piece(Kind.Circle, centre, centre, centre, diameter);

        public Piece Moved(Func<P2, P2> move) =>
            new Piece(Is, move(Start), move(Through), move(End), Diameter);
    }

    /// <summary>Closed outlines on one plane at one level: what becomes one sketch.</summary>
    public sealed class Drawing
    {
        public readonly PlaneInfo Plane;
        public readonly double Level;
        public readonly IReadOnlyList<IReadOnlyList<Piece>> Outlines;
        /// <summary>What ties it down, piece for piece as in `Outlines`; null for copies, which SolidWorks ties down itself.</summary>
        public readonly SketchPlan? Plan;

        public Drawing(PlaneInfo plane, double level, IReadOnlyList<IReadOnlyList<Piece>> outlines, SketchPlan? plan = null)
        {
            Plane = plane; Level = level; Outlines = outlines; Plan = plan;
        }
    }

    public static class Outlines
    {
        private static P2 Point(double[] p) => new P2(p[0], p[1]);

        public static IReadOnlyList<Piece> Closed(IReadOnlyList<P2> points) =>
            points.Select((p, i) => Piece.Line(p, points[(i + 1) % points.Count])).ToList();

        public static IReadOnlyList<Piece> Closed(double[][] points) =>
            Closed(points.Select(Point).ToList());

        public static IReadOnlyList<Piece> Of(Outline o, PlaneInfo plane)
        {
            if (o.Pieces != null) return o.Pieces.Select(p => p.Piece()).ToList();
            var at = Point(o.At);
            switch (o.Shape)
            {
                case "circle":
                    return new[] { Piece.Circle(at, o.Diameter) };
                case "points":
                    return Closed(o.Points!);
                case "rectangle":
                    return Rounded(at, o.Length, o.Width, o.Corner);
                case "slot":
                    return o.Along == plane.First
                        ? Rounded(at, o.Length, o.Width, o.Width / 2)
                        : Rounded(at, o.Width, o.Length, o.Width / 2);
                default:
                    throw new DesignException($"This add-in knows no outline “{o.Shape}”. It may need an update.");
            }
        }

        /// <summary>A rectangle whose corners are rounded; a slot is one whose ends are half circles.</summary>
        private static IReadOnlyList<Piece> Rounded(P2 at, double length, double width, double r)
        {
            double l = length / 2, w = width / 2;
            P2 P(double a, double b) => new P2(at.A + a, at.B + b);
            if (r < 1e-9) return Closed(new[] { P(-l, -w), P(l, -w), P(l, w), P(-l, w) });
            var pieces = new List<Piece>();
            // How far a corner's middle is from its two straight ends.
            double k = r * (1 - Math.Sqrt(0.5));
            void Side(P2 a, P2 b) { if (Math.Abs(a.A - b.A) + Math.Abs(a.B - b.B) > 1e-9) pieces.Add(Piece.Line(a, b)); }
            bool endsAreHalfCircles = width - 2 * r < 1e-9, sidesAreHalfCircles = length - 2 * r < 1e-9;
            if (endsAreHalfCircles && sidesAreHalfCircles) return new[] { Piece.Circle(at, 2 * r) };
            if (endsAreHalfCircles)
            {
                Side(P(-l + r, -w), P(l - r, -w));
                pieces.Add(Piece.Arc(P(l - r, -w), P(l, 0), P(l - r, w)));
                Side(P(l - r, w), P(-l + r, w));
                pieces.Add(Piece.Arc(P(-l + r, w), P(-l, 0), P(-l + r, -w)));
                return pieces;
            }
            if (sidesAreHalfCircles)
            {
                Side(P(l, -w + r), P(l, w - r));
                pieces.Add(Piece.Arc(P(l, w - r), P(0, w), P(-l, w - r)));
                Side(P(-l, w - r), P(-l, -w + r));
                pieces.Add(Piece.Arc(P(-l, -w + r), P(0, -w), P(l, -w + r)));
                return pieces;
            }
            Side(P(-l + r, -w), P(l - r, -w));
            pieces.Add(Piece.Arc(P(l - r, -w), P(l - k, -w + k), P(l, -w + r)));
            Side(P(l, -w + r), P(l, w - r));
            pieces.Add(Piece.Arc(P(l, w - r), P(l - k, w - k), P(l - r, w)));
            Side(P(l - r, w), P(-l + r, w));
            pieces.Add(Piece.Arc(P(-l + r, w), P(-l + k, w - k), P(-l, w - r)));
            Side(P(-l, w - r), P(-l, -w + r));
            pieces.Add(Piece.Arc(P(-l, -w + r), P(-l + k, -w + k), P(-l + r, -w)));
            return pieces;
        }
    }
}
