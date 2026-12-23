using System.Collections.Generic;
using System.Linq;

namespace Coal.Design.Tests
{
    /// <summary>
    /// Stands in for SolidWorks: writes down what it is asked to draw, and changes its volume by
    /// what each step should. It can be told to pull or cut the wrong way first, as SolidWorks may.
    /// </summary>
    public sealed class StandInCad : ICad
    {
        public sealed record Asked(string What, Drawing? Drawing, double Depth, double Narrows, bool Flipped, string Name, P2 AxisPoint = default, string? Axis = null);

        public readonly List<Asked> Made = new();
        public readonly List<string> Said = new();
        public readonly List<string> Named = new();
        public List<FaceInfo> AllFaces = new();
        public List<EdgeInfo> AllEdges = new();
        public List<object> Selected = new();
        /// <summary>By how much each thing made changes the volume.</summary>
        public System.Func<Asked, double> Effect = _ => 0;
        /// <summary>What SolidWorks refuses to make.</summary>
        public System.Func<Asked, bool> Refuses = _ => false;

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
        public void NameSizes(object made, Step step) => Named.Add(step.Name);
        public void Remove(object made) => Made.Remove((Asked)made);
        public double Volume() => Made.Sum(Effect);
        public IReadOnlyList<FaceInfo> Faces() => AllFaces;
        public IReadOnlyList<EdgeInfo> Edges() => AllEdges;
        public IReadOnlyList<object> SelectedEdges() => Selected;
        public void Log(string words) => Said.Add(words);
    }
}
