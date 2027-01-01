using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Runtime.InteropServices;
using Coal.Design;
using SolidWorks.Interop.sldworks;
using SolidWorks.Interop.swconst;

namespace Coal.AddIn.Tests
{
    using Stretches = IEnumerable<(double From, double To)>;

    /// <summary>
    /// The threads of the made-up SolidWorks: the helix, the sweep that cuts, what it takes away and the faces it leaves.
    /// All of that is worked out from what was really drawn and selected, and never from what a test says it should be: a
    /// groove in the wrong place, a helix on another circle or half a turn too few comes out as another volume, ends
    /// elsewhere, or is refused at once.
    /// </summary>
    public sealed partial class MadeUpSolidWorks
    {
        /// <summary>Where there is material round a line of the part: how far along it, this far from it. Only what is in it is cut.</summary>
        public Func<string, P3, double, Stretches> Round = (_, _, _) => Array.Empty<(double, double)>();
        /// <summary>A flat side of the part beside a line of it, where there is one: which way it looks, and how far from the line it is. Beyond it there is nothing.</summary>
        public Func<string, P3, (P3 Looks, double Far)?> Flat = (_, _) => null;

        // How this SolidWorks understands a helix and a twist. The real one is not known yet, so every way is tried.
        /// <summary>`Reversed` goes the way the sketch looks, and not away from it.</summary>
        public bool HelixRunsBack;
        /// <summary>“Clockwise” is told along the way the helix goes, and not as somebody sees it who looks at the sketch.</summary>
        public bool ClockwiseGoesAlong;
        /// <summary>Where on its circle a helix starts that is told to start at 0, in radians.</summary>
        public double FirstTurnAt;
        /// <summary>It counts that angle the other way round than its own sketch does.</summary>
        public bool CountsBackwards;
        /// <summary>Told what SolidWorks' own thread is to be, right before it is made.</summary>
        public Action<ToldThread>? WhenThreaded;
        /// <summary>The helix can't be read back: it tells nothing of itself, or fails with an error.</summary>
        public bool HelixIsMute, HelixFails;
        /// <summary>A twist that isn't turned round makes a left-handed thread.</summary>
        public bool TwistIsLeft;
        /// <summary>A pull goes against the way its plane faces.</summary>
        public bool PullsBack;
        /// <summary>By SolidWorks' own help a face can belong to several features: a pattern then tells those of what it repeats, too.</summary>
        public bool SharesFaces;

        // What may go wrong with a sweep
        public sealed record Asked(string Goes, string Call, bool ToFaces, int Align, bool Body);
        /// <summary>The sweeps that this SolidWorks makes something of.</summary>
        public Func<Asked, bool> Sweeps = _ => true;
        /// <summary>What a sweep takes, for what it should.</summary>
        public Func<double, double> Cuts = v => v;
        /// <summary>How much further a sweep goes on than its path.</summary>
        public double GoesOnBy;
        /// <summary>Aligned with the end faces, a groove that stops inside the part is carried on to the next face.</summary>
        public bool CarriesOn;
        /// <summary>A pattern that is worked out anew in each place leaves out the last copy, and says nothing.</summary>
        public bool LeavesOneOut;
        /// <summary>What is marked as broken in the tree, what is only warned about, and what stays in it when it is to be deleted.</summary>
        public Func<Node, bool> IsBroken = _ => false, IsWarned = _ => false, Stays = _ => false;
        /// <summary>In how many pieces a thread leaves the part, and with how many faults.</summary>
        public int LoosePieces = 1, Faults;
        /// <summary>Whether looking for faults fails itself.</summary>
        public Func<bool> CheckFails = () => false;
        /// <summary>Which edges of a groove SolidWorks tells no curve of, by where they start.</summary>
        public Func<P3, bool> HasNoCurve = _ => false;
        /// <summary>Whether it tells no surface of a face that winds.</summary>
        public bool HasNoSurface;
        /// <summary>How often a thread was cut, the first time and again with every rebuild: each time costs the designer seconds.</summary>
        public int TimesCut;

        private static P3 Plus(P3 p, P3 q, double times = 1) => new P3(p.X + q.X * times, p.Y + q.Y * times, p.Z + q.Z * times);
        private static double Dot(P3 p, P3 q) => p.X * q.X + p.Y * q.Y + p.Z * q.Z;
        private static P3 Cross(P3 p, P3 q) => new P3(p.Y * q.Z - p.Z * q.Y, p.Z * q.X - p.X * q.Z, p.X * q.Y - p.Y * q.X);
        private static double Length(P3 p) => Math.Sqrt(Dot(p, p));
        private static P3 One(string axis) => axis == "X" ? new P3(1, 0, 0) : axis == "Y" ? new P3(0, 1, 0) : new P3(0, 0, 1);
        private static double[] Metres(P3 p) => new[] { p.X / 1000, p.Y / 1000, p.Z / 1000 };
        /// <summary>A place turned round a line along one direction of the part, as a right-handed screw goes in along it.</summary>
        private static P3 Turned(P3 p, string axis, P3 about, double turn)
        {
            var (along, from) = (One(axis), Plus(p, about, -1));
            return Plus(about, Plus(Plus(Plus(default, from, Math.Cos(turn)), Cross(along, from), Math.Sin(turn)), along, Dot(along, from) * (1 - Math.Cos(turn))));
        }

        /// <summary>A line that something winds round: where it starts on its circle, which way it goes, and how.</summary>
        public sealed class Coil
        {
            public readonly P3 Middle, Start;
            public readonly string Axis;
            /// <summary>1 along the axis or -1 back; 1 right-handed or -1 left.</summary>
            public readonly int Way, Hand;
            public readonly double Lead, Long;
            private readonly P3 out0, out90;
            public double Radius => Length(out0);
            public double Turned => 2 * Math.PI * Long / Lead;
            public double PerTurn => Way * Lead / 2 / Math.PI;

            public Coil(P3 middle, string axis, int way, int hand, double lead, double @long, P3 start)
            {
                (Middle, Axis, Way, Hand, Lead, Long, Start) = (middle, axis, way, hand, lead, @long, start);
                out0 = Plus(start, middle, -1);
                // A right-handed screw turns round the way it goes: from the first of these to the second.
                out90 = Cross(new P3(One(axis).X * way * hand, One(axis).Y * way * hand, One(axis).Z * way * hand), out0);
            }

            /// <summary>The way out from the line, after so much of a turn.</summary>
            public P3 Outward(double turned) => Plus(Plus(default, out0, Math.Cos(turned) / Radius), out90, Math.Sin(turned) / Radius);
            public P3 At(double turned) => Plus(Plus(Middle, One(Axis), PerTurn * turned), Outward(turned), Radius);
            /// <summary>The same winding for another place of what goes along it: this far along from its middle, and from the line.</summary>
            public Coil Beside(double along, double far)
            {
                var middle = Plus(Middle, One(Axis), along);
                return new Coil(middle, Axis, Way, Hand, Lead, Long, Plus(middle, Outward(0), far));
            }
            public Coil Moved(Func<P3, P3> move) => new Coil(move(Middle), Axis, Way, Hand, Lead, Long, move(Start));
        }

        /// <summary>An edge that winds, as SolidWorks tells one: from one turn to another of it.</summary>
        public sealed class WindingEdge : OnACurve
        {
            private readonly MadeUpSolidWorks sw;
            private readonly Coil coil;
            private readonly double from, to;
            private readonly bool isHelix;
            public readonly object Proxy;
            public WindingEdge(MadeUpSolidWorks sw, Coil coil, double from, double to, bool isHelix = false) { this.sw = sw; this.coil = coil; this.from = from; this.to = to; this.isHelix = isHelix; Proxy = MadeUp.Of<AnyEdge>(this); }
            private P3 On(double u) => coil.At(from + (to - from) * u);
            protected override MadeUpSolidWorks Sw => sw;
            protected override Under? Lies() => !isHelix && sw.HasNoCurve(On(0)) ? null : Under.Other(On, sw.RunsAgainst(On(0), On(1)));
        }

        /// <summary>A helix, when it is read back.</summary>
        public sealed class CurveOf
        {
            private readonly Node node;
            public CurveOf(Node node) => this.node = node;
            // SolidWorks need not give an edge from the end the helix starts at.
            public object GetFirstSegment() => node.Sw.HelixFails ? throw new COMException("The server threw an exception.") : new WindingEdge(node.Sw, node.Coil!, node.Coil!.Turned, 0, isHelix: true).Proxy;
            public bool SetVisible(bool on) { node.Hidden = !on; return true; }
        }

        /// <summary>
        /// What an outline takes away that winds round a line. A flat outline that is screwed along sweeps r dr dz dθ, so
        /// the sum over the outline is exact, however it was cut: it owes nothing to COAL's own build.
        /// </summary>
        public sealed class Groove
        {
            public readonly Coil Coil;
            /// <summary>Along the line from the middle of the winding, and out from the line, where it starts. The corners are where its lines and arcs meet.</summary>
            private readonly IReadOnlyList<(double Along, double Out, bool IsCorner)> outline;
            /// <summary>What there was round its line before it was cut.</summary>
            public readonly Func<double, Stretches> Material;
            /// <summary>A flat side of the part beside its line: after how much of a turn it winds straight under that, and how far from the line it is.</summary>
            private readonly (double At, double Far)? flat;
            public readonly double Volume;
            public readonly P3 Middle;
            private readonly MadeUpSolidWorks sw;

            public Groove(MadeUpSolidWorks sw, Coil coil, IReadOnlyList<(double, double, bool)> outline)
            {
                (this.sw, Coil, this.outline, Material) = (sw, coil, outline, r => sw.Round(coil.Axis, coil.Middle, r));
                if (sw.Flat(coil.Axis, coil.Middle) is (P3 looks, double far)) flat = (Math.Atan2(Dot(looks, coil.Outward(Math.PI / 2)), Dot(looks, coil.Outward(0))), far);
                (Volume, Middle) = In(Material);
            }

            public Groove Moved(Func<P3, P3> move) => new Groove(sw, Coil.Moved(move), outline);

            /// <summary>What of a stretch of its winding, from one turn to another, no flat side of the part cut off so far from the line.</summary>
            private IEnumerable<(double From, double To)> Beside(double from, double to, double r)
            {
                if (flat is not (double at, double far) || r <= far) return new[] { (from, to) };
                double half = Math.Acos(far / r), whole = 2 * Math.PI;
                int first = (int)Math.Floor((from - at) / whole) - 1, last = (int)Math.Ceiling((to - at) / whole);
                return Enumerable.Range(first, last - first + 1).Select(k => (From: Math.Max(from, at + k * whole + half), To: Math.Min(to, at + (k + 1) * whole - half))).Where(s => s.To > s.From);
            }

            /// <summary>From where to where it is at this distance from the line, where it starts.</summary>
            private List<(double From, double To)> Across(double r)
            {
                var at = outline.Select((p, k) => (p, q: outline[(k + 1) % outline.Count])).Where(s => s.p.Out < r != s.q.Out < r)
                    .Select(s => s.p.Along + (r - s.p.Out) / (s.q.Out - s.p.Out) * (s.q.Along - s.p.Along)).OrderBy(v => v).ToList();
                return Enumerable.Range(0, at.Count / 2).Select(k => (at[2 * k], at[2 * k + 1])).ToList();
            }
            private double Low => outline.Min(p => p.Out);
            private double High => outline.Max(p => p.Out);

            /// <summary>How much of it lies in this, and where the middle of that is.</summary>
            public (double Volume, P3 Middle) In(Func<double, Stretches> material)
            {
                const int Slices = 4000, Parts = 24;
                double thick = (High - Low) / Slices, zero = Coil.Middle.On(Coil.Axis), per = Coil.PerTurn;
                double sum = 0, along = 0, first = 0, later = 0;
                for (int i = 0; i < Slices; i++)
                {
                    double r = Low + (i + 0.5) * thick;
                    foreach (var (one, other) in Across(r))
                    {
                        double wide = (other - one) / Parts;
                        foreach (var (from, to) in material(r))
                            for (int j = 0; j < Parts; j++)
                            {
                                double at = zero + one + (j + 0.5) * wide, t1 = (from - at) / per, t2 = (to - at) / per;
                                double start = Math.Max(0, Math.Min(t1, t2)), end = Math.Min(Coil.Turned, Math.Max(t1, t2)), of = r * thick * wide;
                                if (end <= start) continue;
                                if (flat == null) Take(start, end);
                                else foreach (var (a, b) in Beside(start, end, r)) Take(a, b);
                                void Take(double a, double b)
                                {
                                    sum += of * (b - a);
                                    along += of * (at * (b - a) + per * (b * b - a * a) / 2);
                                    first += of * r * (Math.Sin(b) - Math.Sin(a));
                                    later += of * r * (Math.Cos(a) - Math.Cos(b));
                                }
                            }
                    }
                }
                return (sum, sum == 0 ? default : Plus(Plus(Plus(Coil.Middle, One(Coil.Axis), along / sum - zero), Coil.Outward(0), first / sum), Coil.Outward(Math.PI / 2), later / sum));
            }

            /// <summary>
            /// Its faces: one between every two corners of its outline, with the edges that wind there wherever those run
            /// along material; and a flat one where it stops inside. `there`: what there is round its line by now.
            /// </summary>
            public IEnumerable<object> Faces(Func<double, Stretches> there, Func<object> body)
            {
                const double Little = 1e-6;
                double zero = Coil.Middle.On(Coil.Axis);
                var edges = outline.Where(p => p.IsCorner).Select(c =>
                {
                    var turns = new[] { c.Out - Little, c.Out + Little }.SelectMany(there).Select(m => new[] { (m.From - zero - c.Along) / Coil.PerTurn, (m.To - zero - c.Along) / Coil.PerTurn }.OrderBy(t => t).ToArray())
                        .Select(t => (From: Math.Max(0, t[0]), To: Math.Min(Coil.Turned, t[1]))).Where(t => t.To - t.From > Little).OrderBy(t => t.From).ToList();
                    var joined = new List<(double From, double To)>();
                    foreach (var t in turns)
                        if (joined.Count > 0 && t.From <= joined[^1].To + Little) joined[^1] = (joined[^1].From, Math.Max(joined[^1].To, t.To));
                        else joined.Add(t);
                    var coil = Coil.Beside(c.Along, c.Out);
                    return joined.SelectMany(t => Beside(t.From, t.To, c.Out)).Where(t => t.To - t.From > Little).Select(t => new WindingEdge(sw, coil, t.From, t.To).Proxy).ToArray();
                }).ToList();
                for (int k = 0; k < edges.Count; k++)
                    if (edges[k].Concat(edges[(k + 1) % edges.Count]).ToArray() is { Length: > 0 } sides) yield return new WoundFace(sw, sides, body, (this, k)).Proxy;
                foreach (double turned in new[] { 0, Coil.Turned })
                {
                    double off = Coil.PerTurn * turned;
                    const int Slices = 1000;
                    var cut = Enumerable.Range(0, Slices).Select(i => Low + (i + 0.5) * (High - Low) / Slices).Where(r => Beside(turned - Little, turned + Little, r).Any()).SelectMany(r => Across(r).SelectMany(a => there(r).Select(m =>
                        (R: r, From: Math.Max(zero + a.From + off, m.From), To: Math.Min(zero + a.To + off, m.To))))).Where(s => s.To - s.From > Little).ToList();
                    if (cut.Count == 0) continue;
                    P3 At(double along, double r) => Plus(Plus(Coil.Middle, One(Coil.Axis), along - zero), Coil.Outward(turned), r);
                    var (first, last, deep) = (cut.MinBy(s => s.From), cut.MaxBy(s => s.To), cut.MinBy(s => s.To - s.From));
                    var corners = new[] { At(first.From, first.R), At(last.To, last.R), At((deep.From + deep.To) / 2, deep.R) };
                    var normal = Cross(One(Coil.Axis), Coil.Outward(turned));
                    yield return new FlatFace(new[] { normal.X, normal.Y, normal.Z }, corners.Select((c, i) => new SomeEdge(sw, "the side of a wall", 0, c, corners[(i + 1) % 3]) { OfGroove = true, Free = sw.HasBentWalls }.Proxy).ToArray()) { Body = body, Which = (this, turned) }.Proxy;
                }
            }
        }

        /// <summary>A face that winds.</summary>
        public sealed class WoundFace
        {
            private readonly MadeUpSolidWorks sw;
            private readonly object[] edges;
            private readonly Func<object> body;
            /// <summary>Which face it is: of what groove, and which of that.</summary>
            public readonly object Which;
            public readonly object Proxy;
            public WoundFace(MadeUpSolidWorks sw, object[] edges, Func<object> body, object which) { this.sw = sw; this.edges = edges; this.body = body; Which = which; Proxy = MadeUp.Of<Face2>(this); }
            public object? GetSurface() => sw.HasNoSurface ? null : MadeUp.Of<Surface>(this);
            public bool IsPlane() => false;
            public object GetEdges() => edges;
            public object GetBody() => body();
            public double GetArea() => 1e-6;
            public object GetBox() => new[] { 0, -0.002, -0.002, 0.012, 0.002, 0.002 };
        }

        /// <summary>A ring that was pulled onto a part with grooves in it: round which line, between how far from that and how far, and from where to where along it. A whole cylinder has nothing within.</summary>
        public sealed record Neck(string Axis, P3 On, double Inner, double Radius, double From, double To)
        {
            public bool IsRound(Coil coil) => coil.Axis == Axis && Length(Cross(Plus(coil.Middle, On, -1), One(Axis))) < 1e-6;
            public bool Holds(double r) => r > Inner && r < Radius;
        }

        private static Stretches Less(Stretches all, double from, double to) =>
            all.SelectMany(s => new[] { (s.From, To: Math.Min(s.To, from)), (From: Math.Max(s.From, to), s.To) }).Where(s => s.To > s.From);
        private static Stretches Only(Stretches all, double from, double to) =>
            all.Select(s => (From: Math.Max(s.From, from), To: Math.Min(s.To, to))).Where(s => s.To > s.From);

        /// <summary>What there is round a groove's line by now, for what was put back of it later: there it has no faces any more.</summary>
        private Func<double, Stretches> There(Groove groove) => r =>
            Here.Where(n => n.Neck != null && n.Neck.IsRound(groove.Coil) && n.Neck.Holds(r)).Aggregate(groove.Material(r), (all, n) => Less(all, n.Neck!.From, n.Neck.To));

        /// <summary>
        /// A pull onto the line of a groove, of one circle or of the ring between two round one middle. What it adds: what the
        /// groove took there, and what was never there. What lies within the smaller circle stays as it is, a bore too.
        /// </summary>
        private void PullOnto(Node node, SketchNode sketch, double depth, bool back)
        {
            (node.Neck, node.Adds) = (null, null);
            var circles = sketch.Segments.OrderBy(s => s.Radius).ToList();
            if (circles.Count is 0 or > 2 || circles.Any(s => s.IsLine || s.IsArc) || Apart(circles[0].Middle!, circles[^1].Middle!) > Near) return;
            var on = sketch.InPart(circles[0].Middle!.X, circles[0].Middle!.Y);
            string axis = sketch.Plane!.Out;
            double wide = circles[^1].Radius * 1000, inner = circles.Count == 1 ? 0 : circles[0].Radius * 1000;
            var neck = new Neck(axis, on, inner, wide, back ? sketch.Level - depth : sketch.Level, back ? sketch.Level : sketch.Level + depth);
            // What is cut later than this it doesn't fill.
            var grooves = Here.TakeWhile(n => n != node).Where(n => !n.IsBody).SelectMany(n => n.Grooves).Where(g => neck.IsRound(g.Coil)).ToList();
            if (grooves.Count == 0) return;
            const int Slices = 4000;
            double sum = 0, along = 0;
            for (int i = 0; i < Slices; i++)
            {
                double thick = (wide - inner) / Slices, r = inner + (i + 0.5) * thick, of = 2 * Math.PI * r * thick;
                foreach (var (from, to) in Round(axis, on, r).Aggregate((Stretches)new[] { (neck.From, neck.To) }, (left, m) => Less(left, m.From, m.To)))
                {
                    sum += of * (to - from);
                    along += of * (to * to - from * from) / 2;
                }
            }
            var middle = Plus(Plus(on, One(axis), -on.On(axis)), One(axis), sum == 0 ? 0 : along / sum);
            var all = grooves.Select(g => g.In(r => neck.Holds(r) ? Only(There(g)(r), neck.From, neck.To) : Array.Empty<(double, double)>())).Append((Volume: sum, Middle: middle)).ToList();
            node.Neck = neck;
            node.Adds = (all.Sum(a => a.Volume), all.Aggregate(default(P3), (p, a) => Plus(p, a.Middle, a.Volume / Math.Max(all.Sum(x => x.Volume), 1e-12))));
        }

        /// <summary>
        /// The copies that a pattern makes, `all` of them with the first one: how each is moved from that, and its grooves, each
        /// worked out where it lands. None where their line itself is turned: then the test says what they take.
        /// </summary>
        private void Repeat(Node pattern, bool faces, int all, Func<int, Func<P3, P3>> move, Func<Groove, bool> keepsItsLine)
        {
            pattern.Moves = Enumerable.Range(1, all - 1).Select(move).ToList();
            pattern.Grooves.Clear();
            var of = pattern.Of.SelectMany(n => n.Grooves).ToList();
            if (of.All(keepsItsLine)) pattern.Grooves.AddRange(pattern.Moves.SkipLast(LeavesOneOut && !faces ? 1 : 0).SelectMany(m => of.Select(g => g.Moved(m))));
        }

        public sealed partial class Model
        {
            /// <summary>Opens the sketch that is picked.</summary>
            public void EditSketch() => sw.Open = sw.Open == null && sw.Selected.Count == 1 && sw.Selected[0].What is SketchNode on ? on : throw Wrong("a sketch is opened that is not picked, or while another is open");

            /// <summary>Of a real one nothing comes back, whatever happened. Here what isn't true is refused.</summary>
            public void InsertHelix(bool reversed, bool clockwise, bool tapered, bool outward, int by, double height, double pitch, double turns, double taper, double start)
            {
                // Of the sketch that is open, or of the one that is picked; not every SolidWorks may take both.
                if (sw.Open == null && (sw.Selected.Count != 1 || !(sw.Selected[0].What is SketchNode))) throw Wrong("a helix needs one sketch selected, and nothing else");
                var on = sw.Open ?? (SketchNode)sw.Selected[0].What;
                if (sw.Refuses.Contains(sw.Open == null ? "a helix of a sketch that is picked" : "a helix of a sketch that is open")) return;
                if (on.Segments.Count != 1 || on.Segments[0].IsLine || on.Segments[0].IsArc) throw Wrong("a helix needs a sketch with one circle in it, and nothing else");
                if (by != (int)swHelixDefinedBy_e.swHelixDefinedByHeightAndPitch || tapered) throw Wrong("a helix told in another way than by its height and its pitch");
                if (height <= 0 || pitch <= 0) throw Wrong("a helix that goes nowhere");
                if (sw.Refuses.Contains("InsertHelix")) return;
                if (sw.Refuses.Contains("InsertHelix, with an error")) throw new COMException("The server threw an exception.");
                // It takes the sketch, and closes it.
                sw.Open = null;
                var circle = on.Segments[0];
                // It starts within one turn: what is asked for below that or beyond it is cut off there, as others found.
                start = Math.Max(0, Math.Min(2 * Math.PI, start));
                double at = (sw.CountsBackwards ? -start : start) + sw.FirstTurnAt;
                int way = reversed != sw.HelixRunsBack ? -1 : 1;
                // Seen along the way it goes, clockwise is right-handed. Seen from in front of the sketch, that is so only for one that goes away.
                int hand = (clockwise ? 1 : -1) * (!sw.ClockwiseGoesAlong && way > 0 ? -1 : 1);
                var node = new Node(sw, "Helix/Spiral" + ++sw.ids, "Helix") { Of = { on } };
                var (far, lead) = (node.Has("D3", height), sw.Refuses.Contains("the pitch of a helix as a number of it") ? null : node.Has("D4", pitch));
                node.Again = () => node.Coil = new Coil(on.InPart(circle.Middle!.X, circle.Middle.Y), on.Plane!.Out, way, hand, (lead?.SystemValue ?? pitch) * 1000, far.SystemValue * 1000,
                    on.InPart(circle.Middle.X + circle.Radius * Math.Cos(at), circle.Middle.Y + circle.Radius * Math.Sin(at)));
                node.Again();
                sw.Put(node);
            }
        }

        public sealed partial class SketchNode
        {
            /// <summary>A place of the sketch in the part: the other way round than `ModelToSketchTransform`.</summary>
            public P3 InPart(double x, double y) => Plane!.Name == "XY" ? new P3(x * 1000, y * 1000, Level) : Plane.Name == "XZ" ? new P3(x * 1000, Level, -y * 1000) : new P3(Level, y * 1000, -x * 1000);

            /// <summary>The closed outline it holds, place after place, its arcs in small pieces; the corners are where its pieces meet. `spun`: it has a centre line too, which is no side of it.</summary>
            public IReadOnlyList<(P3 At, bool IsCorner)> Outline(int pieces = 48, bool spun = false)
            {
                var left = Segments.Where(s => !spun || !s.Construction).ToList();
                var places = new List<(P3, bool)>();
                bool Meet(Point p, Point q) => p == q || Math.Abs(p.X - q.X) + Math.Abs(p.Y - q.Y) < 1e-9;
                if (left.Count < 3 || left.Any(s => s.A == null || s.Construction)) throw Wrong($"“{Name}” is no outline of lines and arcs");
                Point first = left[0].A!, at = first;
                while (left.Count > 0)
                {
                    var next = left.FirstOrDefault(s => Meet(s.A!, at) || Meet(s.B!, at)) ?? throw Wrong($"the outline of “{Name}” has a gap");
                    left.Remove(next);
                    bool on = Meet(next.A!, at);
                    var (from, to) = on ? (next.A!, next.B!) : (next.B!, next.A!);
                    int steps = next.IsArc ? pieces : 1;
                    double a = next.IsArc ? Math.Atan2(from.Y - next.Middle!.Y, from.X - next.Middle.X) : 0, by = next.IsArc ? next.Turn * (on ? 1 : -1) : 0;
                    for (int i = 0; i < steps; i++)
                        places.Add((next.IsArc ? InPart(next.Middle!.X + next.Radius * Math.Cos(a + by * i / steps), next.Middle.Y + next.Radius * Math.Sin(a + by * i / steps)) : InPart(from.X, from.Y), i == 0));
                    at = to;
                }
                return Meet(at, first) ? places : throw Wrong($"the outline of “{Name}” is not closed");
            }
        }

        /// <summary>What a sweep is told before it is made. As SolidWorks counts: some of its numbers are short ones.</summary>
        public sealed class ToldSweep
        {
            public readonly bool IsCut;
            public ToldSweep(bool isCut) => IsCut = isCut;
            // What SolidWorks begins with, or may: whatever matters has to be said.
            public bool AlignWithEndFaces { get; set; } = true;
            public bool MaintainTangency { get; set; } = true;
            public bool AdvancedSmoothing { get; set; } = true;
            public bool TangentPropagation { get; set; } = true;
            public bool MergeSmoothFaces { get; set; }
            public bool AutoSelect { get; set; }
            public bool FeatureScope { get; set; }
            public bool Merge { get; set; } = true;
            public bool ThinFeature { get; set; }
            public bool CircularProfile { get; set; }
            public short StartTangencyType { get; set; }
            public short EndTangencyType { get; set; }
            public int Direction { get; set; }
            public short TwistControlType { get; set; }
            public int PathAlignmentType { get; set; }
            public bool D1ReverseTwistDir { get; set; }
            /// <summary>The sign of it is not looked at: only `D1ReverseTwistDir` turns it round.</summary>
            public double Twist;
            public void SetTwistAngle(double by) => Twist = by;
        }

        public sealed partial class Maker
        {
            public Feature? InsertCutSwept5(bool propagate, bool alignment, int control, bool tangent, bool smooth, int startType, int endType, bool thin, double t1, double t2, int thinType, int align, bool scope, bool auto, double twist, bool merge, bool b1, bool b2, bool b3, bool round, double wide, int direction) =>
                thin || round || tangent || smooth || !auto ? throw Wrong("a thin sweep, a round one, one that may make arcs into other curves, or one of bodies that are not selected") : Sweep("older", control, align, alignment, twist, false, isCut: true);

            public Feature? InsertProtrusionSwept4(bool propagate, bool alignment, int control, bool tangent, bool smooth, int startType, int endType, bool thin, double t1, double t2, int thinType, int align, bool merge, bool scope, bool auto, double twist, bool smoothFaces, bool round, double wide, int direction) =>
                thin || round || tangent || smooth || merge ? throw Wrong("a groove that is melted into the part, or none of the kind that was meant") : Sweep("older", control, align, alignment, twist, false, isCut: false);

            /// <summary>How long SolidWorks takes over each feature at a rebuild, by its own clock.</summary>
            public FeatureStatistics FeatureStatistics => MadeUp.Of<FeatureStatistics>(new Clock(sw));

            private Feature? Sweep(ToldSweep told)
            {
                if (told.CircularProfile || told.ThinFeature) throw Wrong("a round profile, or a thin one");
                if (told.MaintainTangency || told.AdvancedSmoothing) throw Wrong("a sweep that may make arcs into other curves");
                if (told.IsCut && !told.AutoSelect) throw Wrong("a cut of bodies that are not picked");
                if (!told.IsCut && told.Merge) throw Wrong("a groove that is melted into the part");
                return Sweep("newer", told.TwistControlType, told.PathAlignmentType, told.AlignWithEndFaces, told.Twist, told.D1ReverseTwistDir, told.IsCut);
            }

            /// <summary>A way of cutting that fails may open a box of SolidWorks' own, and then all of it waits until somebody clicks.</summary>
            private void NoBoxes()
            {
                if (sw.ShowsErrors || sw.Toggles[77]) throw Wrong("SolidWorks may open a box about what it can’t make, and wait in it");
            }

            /// <summary>SolidWorks' own Thread, as its help has it: a profile of the standard, hung on the edge, or on the width it is told in place of that.</summary>
            private Feature? Thread(ToldThread told)
            {
                NoBoxes();
                if (!told.Ready) throw Wrong("a thread that was not made ready first");
                sw.WhenThreaded?.Invoke(told);
                if (sw.Refuses.Contains("SolidWorks' own thread")) return null;
                var edge = (SomeEdge)((MadeUp)told.Edge!).Real;
                double Number(string text) => double.Parse(text, CultureInfo.InvariantCulture);
                double pitch = Number(told.Size.Split('x')[1]);
                bool tap = told.Type.EndsWith("Metric Tap.sldlfp");
                double deep = 0.541266 * pitch, foot = pitch / (tap ? 8 : 4), side = tap ? 1 : -1, r = (told.DiameterOverride ? told.Diameter * 1000 : edge.Diameter) / 2, past = edge.Diameter / 2 - side * 0.05;
                double Half(double at) => foot / 2 + Math.Max(0, side * (r + side * deep - at)) * Math.Tan(Math.PI / 6);
                // From the edge into the part, along the line it stands square on.
                string axis = sw.EdgesStandOn(edge.Middle);
                int way = sw.Round(axis, edge.Middle, edge.Diameter / 2 + side * 0.01).Any(m => m.To > edge.Middle.On(axis) + 1e-6) ? 1 : -1;
                // An offset goes into the part, or turned round out of it. The thread is as long from there, or from the edge all the same.
                double off = told.Offset ? told.OffsetDistance * 1000 * (told.ReverseOffset ? -1 : 1) : 0, goes = told.BlindDepth * 1000 - (told.MaintainThreadLength ? off : 0);
                var middle = Plus(edge.Middle, One(axis), way * off);
                var coil = new Coil(middle, axis, way, told.RightHanded ? 1 : -1, pitch, goes, Plus(middle, One(axis == "X" ? "Y" : "X"), r));
                var outline = new[] { (-Half(past), past, true), (-foot / 2, r + side * deep, true), (foot / 2, r + side * deep, true), (Half(past), past, true) };
                var made = Cut("SolidWorks' own", "SweepThread", new Groove(sw, coil, outline));
                if (made != null) MadeUp.Behind<Node>(made).Has("D1", told.BlindDepth);
                return made;
            }

            private Feature? Cut(string call, string type, Groove groove, params Node[] of)
            {
                if (groove.Volume < 1e-9) return null;
                sw.TimesCut++;
                var node = new Node(sw, type + ++sw.ids, type) { Of = of.ToList(), Grooves = { groove }, With = { ["call"] = call } };
                sw.Put(node);
                return (Feature)node.Proxy;
            }

            /// <summary>Combine: the part that stays is marked 1, and what is taken from it 2.</summary>
            public Feature? InsertCombineFeature(int how, object? main, object? tools)
            {
                if (how != (int)swBodyOperationType_e.SWBODYCUT || main != null || tools != null) throw Wrong("bodies combined in another way, or named and picked both");
                var (keep, take) = (sw.Selected.Where(s => s.Mark == 1).Select(s => (Body)s.What).ToList(), sw.Selected.Where(s => s.Mark == 2).Select(s => (Body)s.What).ToList());
                if (keep.Count != 1 || keep[0].Tool != null || take.Count != 1 || take[0].Tool == null || sw.Selected.Count != 2) throw Wrong("the part has to be marked 1, and the groove 2");
                if (sw.Refuses.Contains("taking a body away")) return null;
                var tool = take[0].Tool!;
                tool.UsedUp = true;
                var node = new Node(sw, "Combine" + ++sw.ids, "CombineBodies") { Of = { tool }, With = { ["call"] = "a body" } };
                node.Again = () => node.Grooves = tool.Grooves.ToList();
                node.Again();
                sw.Put(node);
                return (Feature)node.Proxy;
            }

            /// <summary>The groove is marked 1, and its path 4. What isn't so SolidWorks passes over in silence, or makes something else of.</summary>
            private Feature? Sweep(string call, int control, int align, bool toFaces, double twist, bool turnedRound, bool isCut)
            {
                NoBoxes();
                if (sw.Open != null) throw Wrong("a sweep while a sketch is open");
                List<Node> Marked(int mark) => sw.Selected.Where(s => s.Mark == mark).Select(s => (Node)s.What).ToList();
                var (profiles, paths) = (Marked(1), Marked(4));
                if (profiles.Count != 1 || !(profiles[0] is SketchNode profile)) throw Wrong("the profile of a sweep is one sketch, marked 1");
                if (paths.Count != 1) throw Wrong("the path of a sweep is one curve, marked 4");
                if (sw.Selected.Count != 2) throw Wrong("something is selected for a sweep that has no part in it");
                bool twisted = control == (int)swTwistControlType_e.swTwistControlConstantTwistAlongPath;
                if (!twisted && (control != 0 || twist != 0)) throw Wrong($"a sweep turned in the way {control} by {twist}");
                // By SolidWorks' own help a sweep with a twist can't be lengthened to the end faces, and the least twist is there for a path in space only.
                if (twisted && toFaces) throw Wrong("a sweep that is lengthened to the end faces: with a twist it can’t be made");
                if (align != 0 && (align != (int)swTangencyType_e.swMinimumTwist || twisted)) throw Wrong($"a sweep held in the way {align}");
                var path = paths[0];

                // How it winds, and its outline. All of this is held against each other again when the part is made again: its sketches and its numbers are others by then.
                (Coil Coil, List<(double Along, double Out, bool IsCorner)> Outline) Wound(double by)
                {
                    var flat = profile.Plane!;
                    Coil coil;
                    if (!twisted) coil = path.Coil ?? throw Wrong("a sweep along something that doesn't wind, without a twist, is no thread");
                    else
                    {
                        if (!(path is SketchNode line) || line.Segments.Count != 1 || !line.Segments[0].IsLine || line.Segments[0].Construction) throw Wrong("a twist needs one straight line to go along");
                        if (by == 0) throw Wrong("a twist of nothing");
                        var (a, b) = (line.InPart(line.Segments[0].A!.X, line.Segments[0].A!.Y), line.InPart(line.Segments[0].B!.X, line.Segments[0].B!.Y));
                        var axis = new[] { "X", "Y", "Z" }.SingleOrDefault(x => Math.Abs(b.On(x) - a.On(x)) > 1e-6 && Length(Plus(b, a, -1)) - Math.Abs(b.On(x) - a.On(x)) < 1e-9) ?? throw Wrong("a line that runs along none of the part's directions");
                        // From the end that lies on the profile's side: SolidWorks starts at the one the profile is at.
                        var places = profile.Outline().Select(p => p.At).ToList();
                        double reach = places.Average(p => p.On(axis));
                        var (from, to) = Math.Abs(a.On(axis) - reach) < Math.Abs(b.On(axis) - reach) ? (a, b) : (b, a);
                        var across = axis == flat.First ? flat.Second : flat.First;
                        double @long = Length(Plus(to, from, -1));
                        int hand = turnedRound != sw.TwistIsLeft ? -1 : 1;
                        coil = new Coil(from, axis, to.On(axis) > from.On(axis) ? 1 : -1, hand, @long * 2 * Math.PI / Math.Abs(by), @long, Plus(from, One(across), places[0].On(across) > from.On(across) ? 1 : -1));
                    }

                    // A sweep is a thread only when its profile lies in a plane through the line it winds round.
                    if (flat.Out == coil.Axis) throw Wrong("the profile lies square to the line it winds round, not along it");
                    if (Math.Abs(coil.Middle.On(flat.Out) - profile.Level) > 1e-6) throw Wrong($"the profile does not lie in a plane through the line it winds round: it is {Math.Abs(coil.Middle.On(flat.Out) - profile.Level):0.###} mm beside it");
                    if (Math.Abs(coil.Start.On(flat.Out) - profile.Level) > 1e-6) throw Wrong("the path does not start on the plane of the profile");
                    var side = coil.Axis == flat.First ? flat.Second : flat.First;
                    int up = coil.Start.On(side) > coil.Middle.On(side) ? 1 : -1;
                    double zero = coil.Middle.On(coil.Axis);
                    var outline = profile.Outline().Select(p => (Along: p.At.On(coil.Axis) - zero, Out: (p.At.On(side) - coil.Middle.On(side)) * up, p.IsCorner)).ToList();
                    if (outline.Any(p => p.Out < -1e-9)) throw Wrong("the profile reaches over the line it winds round, or is on the other side of it than its path");
                    var (inner, outer) = (outline.Min(p => p.Out), outline.Max(p => p.Out));
                    var (low, high) = (zero + Math.Min(0, coil.Way * coil.Long), zero + Math.Max(0, coil.Way * coil.Long));
                    bool HasMaterial(double r) => Only(sw.Round(coil.Axis, coil.Middle, r), low, high).Any();
                    // Its mouth has to stand clear of the part. One that ends just at the surface leaves a skin as thin as nothing.
                    if (HasMaterial(inner + 0.01) && HasMaterial(outer - 0.01)) throw Wrong("the profile does not reach out of the part: a skin would stay over the groove");
                    double[] Across(double r) => outline.Select((p, k) => (p, q: outline[(k + 1) % outline.Count])).Where(s => s.p.Out < r != s.q.Out < r)
                        .Select(s => s.p.Along + (r - s.p.Out) / (s.q.Out - s.p.Out) * (s.q.Along - s.p.Along)).ToArray();
                    if (!twisted)
                    {
                        // The path starts in the middle of the groove: half way between the two corners of its mouth, and inside its outline.
                        double open = HasMaterial(outer - 0.01) ? inner : outer;
                        var mouth = outline.Where(p => p.IsCorner && Math.Abs(p.Out - open) < 1e-9).Select(p => p.Along).ToList();
                        var beside = Across(coil.Radius);
                        double off = mouth.Count < 2 ? double.NaN : Math.Abs(mouth.Min() + mouth.Max()) / 2;
                        if (!(off <= 1e-6) || beside.Length != 2 || !(beside.Min() < 0 && beside.Max() > 0)) throw Wrong($"the helix does not go through the middle of the profile: it winds on another circle, or starts elsewhere ({off:0.###} mm)");
                    }
                    double widest = Enumerable.Range(1, 400).Select(i => Across(inner + (outer - inner) * (i - 0.5) / 400)).Where(at => at.Length > 0).Max(at => at.Max() - at.Min());
                    if (widest >= coil.Lead) throw Wrong($"the profile is {widest:0.###} mm wide and goes on by {coil.Lead:0.###} in a turn: it runs into itself");
                    double more = sw.GoesOnBy;
                    if (toFaces && sw.CarriesOn)
                    {
                        double end = zero + coil.Way * coil.Long;
                        var (from, to) = sw.Round(coil.Axis, coil.Middle, (inner + outer) / 2).FirstOrDefault(m => m.From < end && end < m.To);
                        if (to > from) more += widest + (coil.Way > 0 ? to - end : end - from);
                    }
                    return (more == 0 ? coil : new Coil(coil.Middle, coil.Axis, coil.Way, coil.Hand, coil.Lead, coil.Long + more, coil.Start), outline);
                }

                var (own, drawn) = Wound(twist);
                if (!sw.Sweeps(new Asked(twisted ? "line" : "helix", call, toFaces, align, !isCut))) return null;
                if (Cut(isCut ? $"the {call} sweep" : "a body", isCut ? "SweepCut" : "Sweep", new Groove(sw, own, drawn), profile, path) is not Feature made) return null;
                var node = MadeUp.Behind<Node>(made);
                node.IsBody = !isCut;
                var turn = twisted ? node.Has("D1", Math.Abs(twist), swDimensionParamType_e.swDimensionParamTypeDoubleAngular) : null;
                node.Again = () =>
                {
                    var (coil, outline) = Wound(turn?.SystemValue ?? 0);
                    node.Grooves = new List<Groove> { new Groove(sw, coil, outline) };
                    if (node.Grooves[0].Volume < 1e-9) throw Wrong($"“{node.Name}” takes nothing any more");
                };
                return made;
            }

            /// <summary>Goes back in the tree to before a feature, or on to its end. What is made meanwhile comes in front of what is behind.</summary>
            public bool EditRollback(int to, string name)
            {
                bool isEnd = to == (int)swMoveRollbackBarTo_e.swMoveRollbackBarToEnd;
                // To no thread mark: that stands nowhere in the tree by itself.
                int at = sw.Tree.FindIndex(n => n.Name == name && n.Under == null);
                if (sw.Refuses.Contains(isEnd ? "going on" : "going back")) return false;
                if (!isEnd && (to != (int)swMoveRollbackBarTo_e.swMoveRollbackBarToBeforeFeature || at < 0)) return false;
                sw.BarAt = isEnd ? null : at;
                sw.Selected.Clear();
                sw.MadeAnew();
                sw.MakeEdgesAnew();
                return !sw.Refuses.Contains("saying that the bar was moved");
            }
        }

        public sealed class Clock
        {
            private readonly MadeUpSolidWorks sw;
            public Clock(MadeUpSolidWorks sw) => this.sw = sw;
            public bool Refresh() => true;
            public object FeatureNames => sw.Made.Select(n => n.Name).ToArray();
            public object FeatureUpdateTimes => sw.Made.Select(n => n.Grooves.Count > 0 ? 1.25 : 0.01).ToArray();
            public double TotalRebuildTime => sw.Made.Sum(n => n.Grooves.Count > 0 ? 1.25 : 0.01);
        }

        /// <summary>
        /// What SolidWorks' own thread is told. By its help some of it counts only once something else is so
        /// (`IThreadFeatureData`): here what is told before that is passed over, without a word.
        /// </summary>
        public sealed class ToldThread
        {
            private readonly MadeUpSolidWorks sw;
            private string type = "";
            private double wide, by, deep = 0.01;
            private bool turned, keeps;
            public ToldThread(MadeUpSolidWorks sw) => this.sw = sw;
            public bool Ready;
            public void InitializeThreadData() => (Ready, EndCondition) = (true, Blind);
            private const int Blind = (int)swThreadEndCondition_e.swThreadEndCondition_Blind;
            private static void Told<T>(ref T it, T to, bool counts) { if (counts) it = to; }
            public Edge? Edge { get; set; }
            /// <summary>The files that SolidWorks brings with it. It answers with the one it found, or with nothing.</summary>
            private static readonly string[] Profiles = { "Inch Die", "Inch Tap", "Metric Die", "Metric Tap", "SP4xx Bottle" };
            public string Type { get => sw.Refuses.Contains("thread profiles") || !Profiles.Contains(type) ? "" : $"C:\\Thread Profiles\\{type}.sldlfp"; set => type = value; }
            public string Size { get; set; } = "";
            public bool DiameterOverride { get; set; }
            public double Diameter { get => wide; set => Told(ref wide, value, DiameterOverride); }
            public int ThreadMethod { get; set; } = 1;
            public bool RightHanded { get; set; } = true;
            public bool Offset { get; set; }
            public double OffsetDistance { get => by; set => Told(ref by, value, Offset); }
            public bool ReverseOffset { get => turned; set => Told(ref turned, value, Offset); }
            public bool MaintainThreadLength { get => keeps; set => Told(ref keeps, value, Offset && EndCondition != (int)swThreadEndCondition_e.swThreadEndCondition_UpToSelection); }
            public int EndCondition { get; set; } = -1;
            public double BlindDepth { get => deep; set => Told(ref deep, value, EndCondition == Blind); }
        }

        /// <summary>The line a round edge stands square on.</summary>
        public Func<P3, string> EdgesStandOn = _ => "Z";

        /// <summary>What a feature does to the part: a thread what its own groove takes, a neck what it puts back, anything else what the test says.</summary>
        private double Does(Node n) => n.IsBody ? 0 : n.Grooves.Count > 0 ? -Cuts(n.Grooves.Sum(g => g.Volume)) : n.Adds?.Volume ?? Effect(n);
        private P3 At(Node n)
        {
            double all = n.Grooves.Sum(g => g.Volume);
            return all > 0 ? n.Grooves.Aggregate(default(P3), (p, g) => Plus(p, g.Middle, g.Volume / all)) : n.Adds?.Middle ?? Where(n);
        }
        /// <summary>A Combine does not say which faces it made: they are the part's.</summary>
        private object[] FacesOf(Node n) => n.GetTypeName2() == "CombineBodies" ? Array.Empty<object>() : (SharesFaces ? n.Of.SelectMany(o => o.Grooves) : Array.Empty<Groove>()).Concat(n.Grooves).SelectMany(g => g.Faces(There(g), () => MadeUp.Of<Body2>(new Body(this, tool: n.IsBody ? n : null)))).ToArray();
        private IEnumerable<object> WoundFaces() => Here.Where(n => !n.IsBody).SelectMany(n => n.Grooves).SelectMany(g => g.Faces(There(g), () => MadeUp.Of<Body2>(new Body(this))));
    }
}
