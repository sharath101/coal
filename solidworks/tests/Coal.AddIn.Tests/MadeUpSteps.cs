using System;
using System.Collections.Generic;
using System.Linq;
using Coal.Design;

namespace Coal.AddIn.Tests
{
    /// <summary>
    /// What a few kinds of steps do to a part, as the made-up SolidWorks works it out by itself: a hole in solid material with its
    /// wider mouth, every copy of one, and an outline that is turned round a line. As with a thread it goes by what was really
    /// drawn, and by the numbers of the features as they are by now. So whatever stays behind when a size changes comes out as
    /// another volume, or elsewhere. What any other step does the test says.
    /// </summary>
    public sealed partial class MadeUpSolidWorks
    {
        /// <summary>How much this feature adds or takes away, and the middle of that.</summary>
        public (double Volume, P3 Middle) WorkedOut(Node n) => n.GetTypeName2() switch
        {
            "Cut" => Bored(n),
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
            double deep = n.Dimensions[0].SystemValue * 1000, lean = n.Dimensions.Count > 1 ? Math.Tan(n.Dimensions[1].SystemValue) : 0;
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
