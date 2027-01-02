using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using Coal.Design;

namespace Coal.AddIn.Tests
{
    using Stretches = IEnumerable<(double From, double To)>;

    /// <summary>
    /// What a few kinds of steps do to a part, as the made-up SolidWorks works it out by itself: a hole in solid material with its
    /// wider mouth, every copy of one, and an outline that is turned round a line. As with a thread it goes by what was really
    /// drawn, and by the numbers of the features as they are by now. So whatever stays behind when a size changes comes out as
    /// another volume, or elsewhere. What any other step does the test says.
    ///
    /// In a part with something at an angle a hole takes what there really is on its way, and a round bar adds what wasn't there
    /// yet (`GoesByWhatIsThere`): line by line along it, through all that was pulled and cut before.
    /// </summary>
    public sealed partial class MadeUpSolidWorks
    {
        /// <summary>How much this feature adds or takes away, and the middle of that.</summary>
        public (double Volume, P3 Middle) WorkedOut(Node n) => n.GetTypeName2() switch
        {
            "Cut" => GoesByWhatIsThere ? Crossed(n) : Bored(n),
            "Extrusion" when GoesByWhatIsThere => Crossed(n),
            "Revolution" => Spun(n),
            "LPattern" or "CirPattern" or "MirrorPattern" => AllOf(n.Of.Where(o => o.Shapes).Select(WorkedOut).SelectMany(one => n.Moves.Select(move => (one.Volume, move(one.Middle))))),
            var other => throw Wrong($"it can’t work out what a {other} does"),
        };

        private static (double Volume, P3 Middle) AllOf(IEnumerable<(double Volume, P3 Middle)> each)
        {
            var all = each.ToList();
            double volume = all.Sum(one => one.Volume);
            return (volume, volume == 0 ? default : all.Aggregate(default(P3), (p, one) => Plus(p, one.Middle, one.Volume / volume)));
        }

        /// <summary>A hole for each circle, straight or narrower on its way in. What an earlier hole on the same line took is gone already.</summary>
        private (double Volume, P3 Middle) Bored(Node n)
        {
            static SketchNode SketchOf(Node cut) => cut.Of.OfType<SketchNode>().Single();
            static IEnumerable<(P3 On, double R)> Circles(SketchNode s) => s.Segments.Select(c => c.IsLine || c.IsArc ? throw Wrong($"“{s.Name}” is no hole") : (s.InPart(c.Middle!.X, c.Middle.Y), c.Radius * 1000));
            var sketch = SketchOf(n);
            string axis = sketch.Plane!.Out;
            double deep = n.Deep!.SystemValue * 1000, lean = n.Lean == null ? 0 : Math.Tan(n.Lean.SystemValue);
            // It goes against the way its plane faces, unless it is told to turn round.
            int way = (bool)n.With["dir"] ? 1 : -1;
            var before = Here.TakeWhile(m => m != n).Where(m => m.GetTypeName2() == "Cut").Select(SketchOf).Where(s => s.Plane!.Out == axis).SelectMany(Circles).ToList();
            return AllOf(Circles(sketch).Select(c =>
            {
                double gone = before.Where(b => Length(Cross(Plus(b.On, c.On, -1), One(axis))) < 1e-6).Select(b => b.R).DefaultIfEmpty(0).Max();
                // Where it gets as narrow as that there is nothing more for it to take.
                double to = lean == 0 ? deep : Math.Min(deep, (c.R - gone) / lean), solid = c.R * c.R - gone * gone;
                double volume = Math.PI * (solid * to - c.R * lean * to * to + lean * lean * to * to * to / 3);
                double along = Math.PI * (solid * to * to / 2 - 2 * c.R * lean * to * to * to / 3 + lean * lean * to * to * to * to / 4);
                return (-volume, Plus(c.On, One(axis), way * along / volume));
            }));
        }

        /// <summary>What a hole takes goes by what there is where it is, and so does what a round bar adds. Else a hole is in solid material.</summary>
        public bool GoesByWhatIsThere;
        /// <summary>By every number that it hangs on: the same hole in the same part is worked out once for all tests.</summary>
        private static readonly ConcurrentDictionary<string, (double Volume, P3 Middle)> crossed = new();

        /// <summary>The way a pull or a cut goes from its sketch. A cut goes against the way that its plane faces, unless it is told to turn round.</summary>
        private P3 Goes(Node n) => Plus(default, n.Of.OfType<SketchNode>().Single().Lies.Faces, (bool)n.With["dir"] == (n.GetTypeName2() == "Cut") ? 1 : -1);

        /// <summary>From where to where a line of the part, from a place of it on and along a direction, goes through what was pulled or cut here. What it is drawn by is circles, or one outline with no hollow in it.</summary>
        private IEnumerable<(double From, double To)> Through(Node n, P3 at, P3 way)
        {
            const double Little = 1e-12, Far = 1e6;
            var sketch = n.Of.OfType<SketchNode>().Single();
            var (lies, goes) = (sketch.Lies, Goes(n));
            var from = Plus(at, lies.Middle, -1);
            double deep = n.Deep!.SystemValue * 1000, back = (n.Back?.SystemValue ?? 0) * 1000, lean = n.Lean == null ? 0 : Math.Tan(n.Lean.SystemValue);
            // Where its place, which grows by so much along the line, stays below this.
            static (double From, double To) Below(double value, double grows, double most) => Math.Abs(grows) < Little ? (value < most ? (-Far, Far) : (0, 0)) : grows > 0 ? (-Far, (most - value) / grows) : ((most - value) / grows, Far);
            static (double From, double To) Both((double From, double To) a, (double From, double To) b) => (Math.Max(a.From, b.From), Math.Min(a.To, b.To));
            double In(P3 v) => Dot(v, goes);
            var ends = Both(Below(In(from), In(way), deep), Below(-In(from), -In(way), back));
            double x = Dot(from, lies.Across), y = Dot(from, lies.Up), wx = Dot(way, lies.Across), wy = Dot(way, lies.Up);
            if (sketch.Segments.All(s => !s.IsLine && !s.IsArc))
                return sketch.Segments.SelectMany(c => Narrowing(c, 0, Both(ends, Below(In(from), In(way), lean == 0 ? deep : 0))).Concat(lean == 0 ? Array.Empty<(double, double)>() : Narrowing(c, lean, Both(ends, Below(-In(from), -In(way), 0))))).ToList();
            // A cone, or with no lean a cylinder, between its two ends: it bulges everywhere, so a line goes through one stretch of it.
            IEnumerable<(double From, double To)> Narrowing(Segment c, double narrows, (double From, double To) within)
            {
                double r = c.Radius * 1000 - narrows * In(from), less = narrows * In(way), px = x - c.Middle!.X * 1000, py = y - c.Middle.Y * 1000;
                // How much further out than its surface, each squared: less than nothing is inside.
                double a = wx * wx + wy * wy - less * less, b = px * wx + py * wy + r * less, off = px * px + py * py - r * r, root = b * b - a * off;
                var turns = (Math.Abs(a) < Little ? (Math.Abs(b) < Little ? Array.Empty<double>() : new[] { -off / 2 / b }) : root <= 0 ? Array.Empty<double>() : new[] { (-b - Math.Sqrt(root)) / a, (-b + Math.Sqrt(root)) / a })
                    .Where(t => t > within.From && t < within.To).Append(within.From).Append(within.To).OrderBy(t => t).ToList();
                return turns.Zip(turns.Skip(1), (one, next) => (From: one, To: next)).Where(s => s.To > s.From && (s.From + s.To) / 2 is var m && a * m * m + 2 * b * m + off < 0 && r - less * m > 0);
            }
            var outline = sketch.Outline(pieces: 12).Select(p => Plus(p.At, lies.Middle, -1)).Select(p => (X: Dot(p, lies.Across), Y: Dot(p, lies.Up))).ToList();
            int turns = Math.Sign(outline.Select((p, i) => (P: p, Q: outline[(i + 1) % outline.Count])).Sum(s => s.P.X * s.Q.Y - s.Q.X * s.P.Y));
            for (int i = 0; i < outline.Count; i++)
            {
                var (p, q) = (outline[i], outline[(i + 1) % outline.Count]);
                // On the inner side of each of its sides.
                double ax = (q.Y - p.Y) * turns, ay = (p.X - q.X) * turns;
                ends = Both(ends, Below(ax * (x - p.X) + ay * (y - p.Y), ax * wx + ay * wy, 0));
            }
            return ends.To > ends.From ? new[] { ends } : Array.Empty<(double, double)>();
        }

        /// <summary>How much of a round bar is in what was there before it, and the middle of that; of one that is pulled, how much of it is not. A whole number of lines along it is looked at, closer and closer to its edge.</summary>
        private (double Volume, P3 Middle) Crossed(Node n)
        {
            const int Rings = 100, Round = 96;
            var before = Here.TakeWhile(m => m != n).Where(m => m.GetTypeName2() is "Cut" or "Extrusion").ToList();
            var sketch = n.Of.OfType<SketchNode>().Single();
            if (sketch.Segments.Any(s => s.IsLine || s.IsArc)) throw Wrong($"“{sketch.Name}” is no round bar");
            string Told(Node m) => string.Join(" ", new[] { m.Of.OfType<SketchNode>().Single() }.SelectMany(s => new[] { s.Lies.Middle, s.Lies.Across, s.Lies.Up, Goes(m) }.SelectMany(p => new[] { p.X, p.Y, p.Z }).Concat(s.All.SelectMany(p => new[] { p.X * 1000, p.Y * 1000 })).Concat(s.Segments.Select(c => c.Radius * 1000)))
                .Concat(m.Dimensions.Select(d => d.SystemValue * 1000)).Select(v => Math.Round(v, 6) + 0.0));
            string key = string.Join("|", before.Append(n).Select(m => m.GetTypeName2() + " " + Told(m)));
            if (crossed.TryGetValue(key, out var known)) return known;
            var (lies, goes, sum, middle) = (sketch.Lies, Goes(n), 0.0, default(P3));
            bool adds = n.GetTypeName2() == "Extrusion";
            foreach (var c in sketch.Segments)
            {
                double r = c.Radius * 1000;
                var line = lies.InPart(c.Middle!.X, c.Middle.Y);
                // Where another bar round the same line ends, what there is ends at once: no ring of this one may lie across that.
                var ends = before.Select(m => m.Of.OfType<SketchNode>().Single()).SelectMany(s => s.Segments.Where(o => !o.IsLine && !o.IsArc && Length(Cross(s.Lies.Faces, goes)) < 1e-9 && Length(Cross(Plus(s.InPart(o.Middle!.X, o.Middle.Y), line, -1), goes)) < 1e-6))
                    .Select(o => o.Radius * 1000).Where(o => o < r - 1e-6).Append(0).Append(r).Distinct().OrderBy(o => o).ToList();
                foreach (var (inner, outer) in ends.Zip(ends.Skip(1)))
                for (int i = 0; i < Rings; i++)
                    for (int j = 0; j < Round; j++)
                    {
                        double thick = (outer - inner) / Rings, far = inner + (i + 0.5) * thick, turn = (j + 0.5) / Round * 2 * Math.PI, of = far * thick * 2 * Math.PI / Round;
                        var at = Plus(Plus(line, lies.Across, far * Math.Cos(turn)), lies.Up, far * Math.Sin(turn));
                        var own = Through(n, at, goes).ToList();
                        // What was pulled there and not cut away again since.
                        Stretches there = before.Aggregate((Stretches)Array.Empty<(double, double)>(), (all, m) => Through(m, at, goes).Aggregate(all, (left, s) => m.GetTypeName2() == "Cut" ? Less(left, s.From, s.To) : Less(left, s.From, s.To).Append(s)).ToList());
                        foreach (var (from, to) in adds ? there.Aggregate((Stretches)own, (left, s) => Less(left, s.From, s.To)) : own.SelectMany(s => Only(there, s.From, s.To)))
                        {
                            sum += of * (to - from);
                            middle = Plus(middle, Plus(at, goes, (from + to) / 2), of * (to - from));
                        }
                    }
            }
            return crossed[key] = (adds ? sum : -sum, sum == 0 ? default : Plus(default, middle, 1 / sum));
        }

        /// <summary>A body as its outline goes round its centre line, from place to place of it.</summary>
        private (double Volume, P3 Middle) Spun(Node n)
        {
            var sketch = n.Of.OfType<SketchNode>().Single();
            var line = sketch.Segments.Single(s => s.Construction);
            P3 from = sketch.InPart(line.A!.X, line.A.Y), to = sketch.InPart(line.B!.X, line.B.Y);
            var way = Plus(default, Plus(to, from, -1), 1 / Length(Plus(to, from, -1)));
            var places = sketch.Outline(pieces: 1000, spun: true).Select(p => Plus(p.At, from, -1)).Select(p => (Along: Dot(p, way), Out: Length(Cross(p, way)))).ToList();
            double volume = 0, along = 0;
            for (int i = 0; i < places.Count; i++)
            {
                var ((a, r), (b, s)) = (places[i], places[(i + 1) % places.Count]);
                double own = (b - a) * Math.PI / 6, half = (r + s) * (r + s);
                volume += own * (r * r + half + s * s);
                along += own * (a * r * r + (a + b) / 2 * half + b * s * s);
            }
            return (Math.Abs(volume), Plus(from, way, along / volume));
        }
    }
}
