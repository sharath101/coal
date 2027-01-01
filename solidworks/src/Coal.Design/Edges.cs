using System;
using System.Collections.Generic;
using System.Linq;

namespace Coal.Design
{
    /// <summary>An edge of the part as it is now, as the add-in read it.</summary>
    public sealed class EdgeInfo
    {
        /// <summary>SolidWorks' own edge.</summary>
        public object Handle = new object();
        public bool IsLine;
        /// <summary>For a round edge; 0 for any other.</summary>
        public double Diameter;
        /// <summary>For a round edge: the middle of its circle.</summary>
        public P3 Middle;
        public P3 Start, End;
        /// <summary>A place half way along one that isn't straight, where it is known: two halves of one circle have the same ends.</summary>
        public P3? Half;

        private static bool Near(P3 a, P3 b) => a.DistanceTo(b) < 1e-3;
        /// <summary>A round edge that goes all the way round.</summary>
        public bool IsWhole => Diameter > 0 && Near(Start, End);
        private bool HasTheCircleOf(EdgeInfo other) => Diameter > 0 && Math.Abs(Diameter - other.Diameter) < 1e-3 && Near(Middle, other.Middle);

        /// <summary>Whether it is where another one is. Only places stay: SolidWorks has other edges each time the part is made again.</summary>
        public bool IsAt(EdgeInfo other)
        {
            if (IsLine != other.IsLine || Diameter > 0 != other.Diameter > 0) return false;
            if (Diameter > 0 && !HasTheCircleOf(other)) return false;
            if (IsWhole && other.IsWhole) return true;
            bool hasItsEnds = (Near(Start, other.Start) && Near(End, other.End)) || (Near(Start, other.End) && Near(End, other.Start));
            return hasItsEnds && (Half == null || other.Half == null || Near(Half.Value, other.Half.Value));
        }

        /// <summary>The same edge among those the part has now. Of a round one, of which a thread leaves only pieces, the whole one where that is there.</summary>
        public EdgeInfo? Among(IReadOnlyList<EdgeInfo> edges) => edges.FirstOrDefault(IsAt) ?? edges.FirstOrDefault(e => e.IsWhole && e.HasTheCircleOf(this));
    }

    /// <summary>A flat face, and which of the part's six directions it looks in, if any.</summary>
    public sealed class FaceInfo
    {
        /// <summary>`+X`, `-Z`…, or null for a flat face that is not square to the part.</summary>
        public string? Looks;
        /// <summary>Where it sits along that direction.</summary>
        public double Level;
        public IReadOnlyList<object> OutsideEdges = Array.Empty<object>();
        public IReadOnlyList<object> AllEdges = Array.Empty<object>();
    }

    /// <summary>
    /// The edges a rounding or a bevel names, found by where they are and never by SolidWorks' own
    /// numbering. The same rules as COAL's own build (`edgesOf` in build-worker.mjs).
    /// </summary>
    public static class EdgePicker
    {
        private const double Near = 1e-4;

        public static IReadOnlyList<object> Pick(
            IEnumerable<EdgePick> picks,
            IReadOnlyList<FaceInfo> faces,
            IReadOnlyList<EdgeInfo> edges,
            Func<IReadOnlyList<object>> selected)
        {
            var found = new List<object>();
            foreach (var pick in picks)
            {
                switch (pick.Pick)
                {
                    case "face":
                        var looking = faces.Where(f => f.Looks == pick.Face).ToList();
                        if (looking.Count == 0) break;
                        int sign = pick.Face![0] == '+' ? 1 : -1;
                        double furthest = looking.Max(f => f.Level * sign);
                        foreach (var f in looking.Where(f => f.Level * sign > furthest - Near))
                            found.AddRange(pick.Which == "all" ? f.AllEdges : f.OutsideEdges);
                        break;
                    case "along":
                        found.AddRange(edges.Where(e => e.IsLine && Along(e, pick.Axis!)).Select(e => e.Handle));
                        break;
                    case "circles":
                        found.AddRange(edges.Where(e => Math.Abs(e.Diameter - pick.Diameter) < 1e-3).Select(e => e.Handle));
                        break;
                    case "selected":
                        found.AddRange(selected());
                        break;
                    default:
                        throw new TooOldException($"edges by {pick.Pick}");
                }
            }
            return found.Distinct().ToList();
        }

        private static bool Along(EdgeInfo e, string axis) =>
            Math.Abs(e.End.On(axis) - e.Start.On(axis)) > Near
            && new[] { "X", "Y", "Z" }.Where(a => a != axis).All(a => Math.Abs(e.End.On(a) - e.Start.On(a)) < Near);
    }
}
