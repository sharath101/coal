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
            IReadOnlyList<object> selected)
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
                        found.AddRange(selected);
                        break;
                    default:
                        throw new DesignException($"This add-in can't find edges by “{pick.Pick}”. It may need an update.");
                }
            }
            return found.Distinct().ToList();
        }

        private static bool Along(EdgeInfo e, string axis) =>
            Math.Abs(e.End.On(axis) - e.Start.On(axis)) > Near
            && new[] { "X", "Y", "Z" }.Where(a => a != axis).All(a => Math.Abs(e.End.On(a) - e.Start.On(a)) < Near);
    }
}
