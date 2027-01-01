using System;
using System.Collections.Generic;
using System.Linq;
using Coal.Design;
using Newtonsoft.Json.Linq;

namespace Coal.AddIn.Tests
{
    /// <summary>
    /// A finished part as COAL reads it (drawings.json): its edges and its round faces, and what is
    /// seen of it from each side. A drawing of the made-up SolidWorks is made of these.
    /// </summary>
    public sealed class MadeUpShape
    {
        private const double Near = 2e-3;

        /// <summary>A straight edge.</summary>
        public sealed record Straight(P3 From, P3 To);
        /// <summary>A round edge, whole or from one place to another by way of a third.</summary>
        public sealed record Ring(P3 Middle, P3 Along, double R, P3 From, P3 By, P3 To)
        {
            public bool Whole => From.DistanceTo(To) < Near;
            /// <summary>The place on it that is nearest to another.</summary>
            public P3 Nearest(P3 p)
            {
                var from = Minus(p, Middle);
                var flat = Minus(from, Times(Along, Dot(from, Along)));
                double far = Length(flat);
                var on = far < 1e-9 ? From : Plus(Middle, Times(flat, R / far));
                return Whole || Turn(on) <= Turn(To) + 1e-6 ? on : new[] { From, To }.OrderBy(e => e.DistanceTo(p)).First();
            }
            /// <summary>How far round it a place is from its start, the way it goes.</summary>
            private double Turn(P3 p)
            {
                double Of(P3 q)
                {
                    var (a, b) = (Minus(From, Middle), Minus(q, Middle));
                    double turn = Math.Atan2(Dot(Cross(a, b), Along), Dot(a, b));
                    return turn < -1e-9 ? turn + 2 * Math.PI : Math.Max(turn, 0);
                }
                return Of(By) <= Of(To) ? Of(p) : (2 * Math.PI - Of(p)) % (2 * Math.PI);
            }
        }
        /// <summary>A round face by its profile: how far along its line and how far from it, at its start, its middle and its end.</summary>
        public sealed record Turned(P3 Foot, P3 Along, string Kind, bool Outside, P3 Side, double Turn, P2 From, P2 Middle, P2 To)
        {
            public P3 At(P2 spot, P3 way) => Plus(Plus(Foot, Times(Along, spot.A)), Times(way, spot.B));
            public bool IsArc => Kind == "ring" || Kind == "ball";
        }
        /// <summary>How the part looks from one side: lines that are seen, in its own millimetres.</summary>
        public sealed record Seen(P3 Right, P3 Up, bool Cut, List<P2[]> Lines);

        public readonly P3 Min, Max, Middle;
        public readonly List<Straight> Lines = new();
        public readonly List<Ring> Rings = new();
        /// <summary>Edges that are neither, as those of a thread that winds: there is nothing of them to measure to but their ends.</summary>
        public readonly List<Straight> Free = new();
        public readonly List<Turned> Faces = new();
        /// <summary>Where a hole goes into a round face: an edge that only looks round along the hole.</summary>
        public readonly List<Turned> Mouths = new();
        /// <summary>Flat faces with round edges, by where they are and how wide those are.</summary>
        public readonly List<(P3 Middle, P3 Looks, double[] Radii)> Walls = new();
        public readonly List<Seen> Views;

        public static double Dot(P3 a, P3 b) => a.X * b.X + a.Y * b.Y + a.Z * b.Z;
        public static P3 Plus(P3 a, P3 b) => new P3(a.X + b.X, a.Y + b.Y, a.Z + b.Z);
        public static P3 Minus(P3 a, P3 b) => new P3(a.X - b.X, a.Y - b.Y, a.Z - b.Z);
        public static P3 Times(P3 a, double n) => new P3(a.X * n, a.Y * n, a.Z * n);
        public static P3 Cross(P3 a, P3 b) => new P3(a.Y * b.Z - a.Z * b.Y, a.Z * b.X - a.X * b.Z, a.X * b.Y - a.Y * b.X);
        public static double Length(P3 a) => Math.Sqrt(Dot(a, a));

        public MadeUpShape(JToken s, JToken? seen = null)
        {
            P3 Place(JToken p) => new P3((double)p[0]!, (double)p[1]!, (double)p[2]!);
            P2 Spot(JToken p) => new P2((double)p[0]!, (double)p[1]!);
            (Min, Max) = (Place(s["min"]!), Place(s["max"]!));
            Middle = Times(Plus(Min, Max), 0.5);
            var faces = new Dictionary<int, Turned>();
            foreach (var f in s["rounds"]!)
            {
                P3 on = Place(f["on"]!), along = Place(f["along"]!);
                Faces.Add(faces[(int)f["id"]!] = new Turned(Minus(on, Times(along, Dot(on, along))), along, (string)f["kind"]!, (bool)f["outside"]!,
                    Place(f["side"]!), (double)f["turn"]!, Spot(f["ends"]![0]!), Spot(f["middle"]!), Spot(f["ends"]![1]!)));
            }
            // The flanks of a thread, and whatever else winds.
            var winding = new HashSet<int>(s["others"]!.Where(f => f["winds"] != null).Select(f => (int)f["id"]!));
            foreach (var f in s["flats"]!.Where(f => f["rings"]!.Any()))
                Walls.Add((Place(f["rings"]![0]!["middle"]!), Place(f["looks"]!), f["rings"]!.Select(r => (double)r["radius"]!).OrderBy(r => r).ToArray()));
            foreach (var seam in s["seams"]!)
            {
                P3 from = Place(seam["from"]!), to = Place(seam["to"]!);
                var beside = seam["of"]!.Select(id => faces.TryGetValue((int)id, out var f) ? f : null).Where(f => f != null).ToList();
                if ((string?)seam["runs"] == "line") Lines.Add(new Straight(from, to));
                else if ((string?)seam["runs"] == "ring")
                {
                    // It runs round the line of one of the round faces beside it: with a flat one beside it, the way that looks.
                    var flat = seam["of"]!.SelectMany(id => s["flats"]!.Where(f => (int)f["id"]! == (int)id)).FirstOrDefault();
                    var ring = beside.Where(f => flat == null || Math.Abs(Dot(Place(flat["looks"]!), f!.Along)) > 1 - 1e-6)
                        .Select(f => (Face: f, Middle: Plus(f!.Foot, Times(f.Along, Dot(from, f.Along)))))
                        .FirstOrDefault(r => from.DistanceTo(r.Middle) > Near && Math.Abs(from.DistanceTo(r.Middle) - to.DistanceTo(r.Middle)) < Near && Math.Abs(Dot(Minus(to, from), r.Face!.Along)) < Near);
                    if (ring.Face == null)
                    {
                        // Where a flat is cut into a ball the edge goes round the flat's own line, and no round face beside it has that one.
                        if (flat == null) continue;
                        var own = flat["rings"]!.Select(r => (Along: Place(flat["looks"]!), Middle: Place(r["middle"]!), R: (double)r["radius"]!))
                            .FirstOrDefault(r => Math.Abs(from.DistanceTo(r.Middle) - r.R) < Near && Math.Abs(to.DistanceTo(r.Middle) - r.R) < Near);
                        if (own.R == 0) continue;
                        // In two halves each goes the way it runs; anything shorter goes the short way.
                        var middle = Minus(Times(Plus(from, to), 0.5), own.Middle);
                        if (Length(middle) < Near) middle = Cross(own.Along, Minus(from, own.Middle));
                        Rings.Add(new Ring(own.Middle, own.Along, own.R, from, Plus(own.Middle, Times(middle, own.R / Length(middle))), to));
                        continue;
                    }
                    double radius = from.DistanceTo(ring.Middle);
                    var half = Minus(Times(Plus(from, to), 0.5), ring.Middle);
                    // The end of a round face goes by that face's own middle, and as far round as the face. What was
                    // cut into one goes the short way, and so does the end of one that is in two pieces.
                    bool isEnd = new[] { ring.Face.From, ring.Face.To }.Any(e => Math.Abs(e.A - Dot(from, ring.Face.Along)) < Near && Math.Abs(e.B - radius) < Near)
                        && Math.Abs(from.DistanceTo(to) / 2 - radius * Math.Abs(Math.Sin(ring.Face.Turn * Math.PI / 360))) < Near;
                    var way = isEnd || Length(half) < Near ? ring.Face.Side : Times(half, 1 / Length(half));
                    Rings.Add(new Ring(ring.Middle, ring.Face.Along, radius, from, Plus(ring.Middle, Times(way, radius)), to));
                }
                else
                {
                    Free.Add(new Straight(from, to));
                    // The edge of a thread in a hole looks round along that too, but it has no middle that a size could be put on.
                    if (!seam["of"]!.Any(id => winding.Contains((int)id))) Mouths.AddRange(beside.Where(f => f!.Kind == "cylinder" && !f.Outside)!);
                }
            }
            Views = (seen ?? new JArray()).Select(v => new Seen(Place(v["right"]!), Place(v["up"]!), v["cut"] != null, v["lines"]!.Select(l => l.Select(Spot).ToArray()).ToList())).ToList();
        }
    }
}
