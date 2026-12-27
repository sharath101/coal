using System;
using System.Collections.Generic;
using System.Linq;

namespace Coal.Design.Tests
{
    /// <summary>
    /// Stands in for SolidWorks: writes down what it is asked to draw, and changes its material by
    /// what each step should. It can be told to pull or cut the wrong way first, as SolidWorks may,
    /// and to make no patterns.
    /// </summary>
    public sealed class StandInCad : ICad
    {
        public sealed record Asked(string What, Drawing? Drawing, double Depth, double Narrows, bool Flipped, string Name, P2 AxisPoint = default, string? Axis = null)
        {
            /// <summary>For a pattern: what it repeats, on which plane, and how often.</summary>
            public IReadOnlyList<object> Of = Array.Empty<object>();
            public PlaneInfo? Plane;
            public int Count;
            public bool BothWays;
        }

        public readonly List<Asked> Made = new();
        public readonly List<string> Said = new();
        public readonly List<string> Noted = new();
        public readonly List<string> Driven = new();
        public List<FaceInfo> AllFaces = new();
        public List<EdgeInfo> AllEdges = new();
        public List<object> Selected = new();
        /// <summary>By how much each thing made changes the volume, and where the middle of that is.</summary>
        public Func<Asked, double> Effect = _ => 0;
        public Func<Asked, P3> Where = _ => default;
        /// <summary>What SolidWorks refuses to make.</summary>
        public Func<Asked, bool> Refuses = _ => false;

        private object? Keep(Asked asked)
        {
            if (Refuses(asked)) return null;
            Made.Add(asked);
            return asked;
        }

        public object? Pull(Drawing d, double depth, bool flipped, string name) => Keep(new Asked("pull", d, depth, 0, flipped, name));
        public object? Cut(Drawing d, double depth, double narrows, bool flipped, string name) => Keep(new Asked("cut", d, depth, narrows, flipped, name));
        public object? Spin(Drawing d, P2 point, string axis, bool cut, string name) => Keep(new Asked(cut ? "groove" : "spin", d, 0, 0, false, name, point, axis));
        public object? Round(IReadOnlyList<object> edges, double radius, string name) => Keep(new Asked("round", null, radius, 0, false, name));
        public object? Bevel(IReadOnlyList<object> edges, double size, string name) => Keep(new Asked("bevel", null, size, 0, false, name));
        public object? Row(IReadOnlyList<object> of, string axis, double spacing, int count, bool flipped, string name) =>
            Keep(new Asked("row", null, spacing, 0, flipped, name, default, axis) { Of = of, Count = count });
        public object? Turn(IReadOnlyList<object> of, PlaneInfo plane, P2 about, double degrees, int count, bool bothWays, bool flipped, string name) =>
            Keep(new Asked("turn", null, degrees, 0, flipped, name, about, plane.Out) { Of = of, Plane = plane, Count = count, BothWays = bothWays });
        public object? Mirror(IReadOnlyList<object> of, PlaneInfo plane, string name) =>
            Keep(new Asked("mirror", null, 0, 0, false, name) { Of = of, Plane = plane });
        public object? Thread(EdgeInfo edge, double diameter, double length, string words, string name) =>
            Keep(new Asked("thread", null, length, 0, false, name, default, words));
        public void Drive(object made, Step step) => Driven.Add(step.Name);
        public void Remove(object made) => Made.Remove((Asked)made);

        public Material Material()
        {
            double volume = Made.Sum(Effect);
            double Middle(Func<P3, double> of) => volume == 0 ? 0 : Made.Sum(m => Effect(m) * of(Where(m))) / volume;
            return new Material(volume, new P3(Middle(p => p.X), Middle(p => p.Y), Middle(p => p.Z)));
        }

        public IReadOnlyList<FaceInfo> Faces() => AllFaces;
        public IReadOnlyList<EdgeInfo> Edges() => AllEdges;
        public IReadOnlyList<object> SelectedEdges() => Selected;
        public void Log(string words) => Said.Add(words);
        public void Note(string words) => Noted.Add(words);
    }
}
