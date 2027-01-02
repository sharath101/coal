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
        /// <summary>So far on from here along a direction.</summary>
        public P3 Along(P3 way, double far) => new P3(X + way.X * far, Y + way.Y * far, Z + way.Z * far);
        public double Dot(P3 o) => X * o.X + Y * o.Y + Z * o.Z;
        public P3 Cross(P3 o) => new P3(Y * o.Z - Z * o.Y, Z * o.X - X * o.Z, X * o.Y - Y * o.X);
        /// <summary>The direction of an axis of the part.</summary>
        public static P3 Unit(string axis) => new P3(axis == "X" ? 1 : 0, axis == "Y" ? 1 : 0, axis == "Z" ? 1 : 0);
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
            _ => throw new TooOldException($"the plane {name}"),
        };

        /// <summary>The place in the part of a point drawn on this plane at a level.</summary>
        public P3 At(P2 p, double level) =>
            Name == "XY" ? new P3(p.A, p.B, level)
            : Name == "XZ" ? new P3(p.A, level, p.B)
            : new P3(level, p.A, p.B);
    }

    /// <summary>Where a sketch lies in the part: one place of it, and the two directions that its numbers count along.</summary>
    public readonly struct Frame
    {
        public readonly P3 Origin, First, Second;
        public Frame(P3 origin, P3 first, P3 second) { Origin = origin; First = first; Second = second; }
        public static Frame Of(PlaneInfo plane, double level) => new Frame(plane.At(default, level), P3.Unit(plane.First), P3.Unit(plane.Second));
        public P3 At(P2 p) => Origin.Along(First, p.A).Along(Second, p.B);
        /// <summary>The line that a plane there stands square on, whichever way it looks.</summary>
        public P3 Normal => First.Cross(Second);
    }

    /// <summary>
    /// How a step is tilted (`SolidTilt` in shared/src/design/steps.ts): its plane is one of the part's own, turned about a line
    /// through one place, and for two angles once more about a line of its own. COAL has worked all of it out. A copy of a step is
    /// tilted another way, and has nothing that ties it down.
    /// </summary>
    public sealed class Tilt
    {
        /// <summary>The plane it is turned out of, the place on it that stays where it is, and how far from the part's own that is.</summary>
        public readonly PlaneInfo Plane;
        public readonly P2 About;
        public readonly double Level;
        /// <summary>The side it goes toward, and how far the plane is turned for that, in degrees: one, or two after each other.</summary>
        public readonly IReadOnlyList<(string Toward, double Turn)> Ways;
        /// <summary>What it is drawn along, and the way it goes.</summary>
        public readonly Frame Lies;
        public readonly P3 Way;
        /// <summary>How far it goes on from that place, and how far back.</summary>
        public readonly double On, Back;
        /// <summary>What ties down the line that its plane is turned about, and the one for the second time.</summary>
        public readonly SketchPlan? Start, Again;

        public Tilt(PlaneInfo plane, P2 about, double level, IReadOnlyList<(string, double)> ways, P3 first, P3 second, P3 way, double on, double back, SketchPlan? start = null, SketchPlan? again = null)
        {
            Plane = plane; About = about; Level = level; Ways = ways; Way = way; On = on; Back = back; Start = start; Again = again;
            Lies = new Frame(plane.At(about, level), first, second);
        }

        /// <summary>Whether this one is turned about the same place, as far and to the same sides: then it is one plane.</summary>
        public bool IsAs(Tilt o) => Plane == o.Plane && Lies.Origin.DistanceTo(o.Lies.Origin) < 1e-6 && Ways.Count == o.Ways.Count && Ways.Zip(o.Ways, (a, b) => a.Toward == b.Toward && Math.Abs(a.Turn - b.Turn) < 1e-7).All(same => same);

        /// <summary>How its plane lies when it is turned so many times: the first time only the direction goes along that it is turned toward.</summary>
        public Frame After(int turns) =>
            turns >= Ways.Count ? Lies
            : turns == 0 ? new Frame(Lies.Origin, P3.Unit(Plane.First), P3.Unit(Plane.Second))
            : Ways[0].Toward.Substring(1) == Plane.First ? new Frame(Lies.Origin, Lies.First, P3.Unit(Plane.Second))
            : new Frame(Lies.Origin, P3.Unit(Plane.First), Lies.Second);

        /// <summary>The line that its plane is turned about that time, in the numbers of the sketch it is in: along the direction that stays where it is.</summary>
        public (P2 From, P2 To) Hinge(int turn)
        {
            const double Long = 5;
            bool isAlongFirst = Ways[turn].Toward.Substring(1) != Plane.First;
            var from = turn == 0 ? About : default;
            return (from, isAlongFirst ? new P2(from.A + Long, from.B) : new P2(from.A, from.B + Long));
        }

        /// <summary>The same step somewhere else: each place and each direction of it goes along. Null where it stands square to the part there.</summary>
        public (Tilt? Tilt, Func<P2, P2> Outline, PlaneInfo Plane) Moved(Func<P3, P3> place, Func<P3, P3> way) => Toward(new Frame(place(Lies.Origin), way(Lies.First), way(Lies.Second)), way(Way), On, Back);

        /// <summary>
        /// What goes this way from here, told as COAL tells it: out of which plane of the part it is turned, and by how much. That is the plane it goes
        /// most nearly square to. `lies`: how its outline lay until then. Its own directions are other ones after those turns, so `Outline` says where each of its places is.
        /// </summary>
        public static (Tilt? Tilt, Func<P2, P2> Outline, PlaneInfo Plane) Toward(Frame lies, P3 way, double on, double back)
        {
            const double Radians = Math.PI / 180, None = 1e-9;
            var plane = new[] { PlaneInfo.XY, PlaneInfo.XZ, PlaneInfo.YZ }.OrderByDescending(p => Math.Abs(way.On(p.Out))).First();
            var (first, second, straight) = (P3.Unit(plane.First), P3.Unit(plane.Second), default(P3).Along(P3.Unit(plane.Out), Math.Sign(way.On(plane.Out))));
            var (about, level) = (new P2(lies.Origin.On(plane.First), lies.Origin.On(plane.Second)), lies.Origin.On(plane.Out));
            var ways = new List<(string Toward, double Turn)>();
            P3 goes = straight;
            void Turn(ref P3 own, string axis)
            {
                // As it is seen from the side, and how far that is when it was turned once already.
                double far = way.On(axis) / way.Dot(straight) * (ways.Count > 0 ? Math.Cos(ways[0].Turn * Radians) : 1);
                if (Math.Abs(far) < None) return;
                double by = Math.Atan(Math.Abs(far)), side = Math.Sign(far);
                ways.Add(((side > 0 ? "+" : "-") + axis, by / Radians));
                var (to, was) = (default(P3).Along(own, side), goes);
                own = default(P3).Along(own, Math.Cos(by)).Along(was, -side * Math.Sin(by));
                goes = default(P3).Along(was, Math.Cos(by)).Along(to, Math.Sin(by));
            }
            Turn(ref first, plane.First);
            Turn(ref second, plane.Second);
            var (u, v) = (first, second);
            P2 Seen(P2 p)
            {
                var at = default(P3).Along(lies.First, p.A).Along(lies.Second, p.B);
                return new P2(at.Dot(u), at.Dot(v));
            }
            return ways.Count > 0
                ? (new Tilt(plane, about, level, ways, first, second, goes, on, back), Seen, plane)
                : ((Tilt?)null, p => new P2(about.A + Seen(p).A, about.B + Seen(p).B), plane);
        }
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
        /// <summary>Where it lies. Of a step that is tilted that is no plane of the part, and `Tilt` says how it is turned out of `Plane`.</summary>
        public readonly Frame Lies;
        public readonly Tilt? Tilt;

        public Drawing(PlaneInfo plane, double level, IReadOnlyList<IReadOnlyList<Piece>> outlines, SketchPlan? plan = null)
        {
            Plane = plane; Level = level; Outlines = outlines; Plan = plan; Lies = Frame.Of(plane, level);
        }
        /// <summary>On the plane of a tilted step, once that is turned so many times: by all of its turns, or for its second hinge by one.</summary>
        public Drawing(Tilt tilt, IReadOnlyList<IReadOnlyList<Piece>> outlines, SketchPlan? plan, int turns = int.MaxValue)
        {
            Plane = tilt.Plane; Level = tilt.Level; Outlines = outlines; Plan = plan; Tilt = tilt; Lies = tilt.After(turns);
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
                    throw new TooOldException($"the outline {o.Shape}");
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
