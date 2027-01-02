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
            public bool BothWays, Faces;
            /// <summary>Of a mark: the edge it is on, and how wide it is.</summary>
            public EdgeInfo? Edge;
            public double Width;
            /// <summary>How far it goes the other way as well, for one that is tilted.</summary>
            public double Back;
            /// <summary>For a thread that is cut: all of it, and in which way.</summary>
            public ThreadCut? Cut;
            public string Way = "";
        }

        public readonly List<Asked> Made = new();
        public readonly List<string> Said = new();
        public readonly List<string> Noted = new();
        /// <summary>The threads of which there is nothing in the part, each as that keeps it.</summary>
        public readonly List<string> Lost = new();
        /// <summary>What does not follow which of the designer's sizes.</summary>
        public readonly List<string> NotFollowed = new();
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
            if (Fails(asked) is string why) throw new InvalidOperationException(why);
            if (Refuses(asked)) return null;
            Made.Add(asked);
            return asked;
        }

        public object? Pull(Drawing d, double depth, bool flipped, string name, double back = 0) => Keep(new Asked("pull", d, depth, 0, flipped, name) { Back = back });
        public object? Cut(Drawing d, double depth, double narrows, bool flipped, string name, double back = 0) => Keep(new Asked("cut", d, depth, narrows, flipped, name) { Back = back });
        public object? Spin(Drawing d, P2 point, string axis, bool cut, string name) => Keep(new Asked(cut ? "groove" : "spin", d, 0, 0, false, name, point, axis));
        public object? Round(IReadOnlyList<object> edges, double radius, string name) => Keep(new Asked("round", null, radius, 0, false, name));
        public object? Bevel(IReadOnlyList<object> edges, double size, string name) => Keep(new Asked("bevel", null, size, 0, false, name));
        public object? Row(IReadOnlyList<object> of, string axis, double spacing, int count, bool flipped, bool faces, string name) =>
            Keep(new Asked("row", null, spacing, 0, flipped, name, default, axis) { Of = of, Count = count, Faces = faces });
        public object? Turn(IReadOnlyList<object> of, PlaneInfo plane, P2 about, double degrees, int count, bool bothWays, bool flipped, bool faces, string name) =>
            Keep(new Asked("turn", null, degrees, 0, flipped, name, about, plane.Out) { Of = of, Plane = plane, Count = count, BothWays = bothWays, Faces = faces });
        public object? Mirror(IReadOnlyList<object> of, PlaneInfo plane, string name) =>
            Keep(new Asked("mirror", null, 0, 0, false, name) { Of = of, Plane = plane });
        public object? Thread(EdgeInfo edge, double diameter, double length, string words, string name) =>
            Keep(new Asked("thread", null, length, 0, false, name, default, words) { Edge = edge, Width = diameter });
        /// <summary>Which way a thread winds that was cut in this way; and how the part is by now.</summary>
        public Func<Asked, int> Hand = asked => asked.Cut!.Hand;
        public Func<int> InPieces = () => 1;
        public Func<int?> InFaults = () => 0;
        public Func<Asked, bool> IsBroken = _ => false, IsWarned = _ => false;
        public bool CanNotBeRead;
        /// <summary>What a call fails with, for one that doesn't just make nothing.</summary>
        public Func<Asked, string?> Fails = _ => null;
        public object? Groove(ThreadCut cut, ThreadWay way, string name) =>
            Keep(new Asked("thread cut", new Drawing(cut.On, cut.Level, new[] { cut.Profile.Pieces.Select(p => p.Piece()).ToList() }, cut.Profile), cut.Long, 0, false, name, default, cut.Way) { Cut = cut, Way = way.Name });
        /// <summary>Of a groove that ends where it should: an edge at the middle of it and one beside that, and a wall for each start where it stops inside.</summary>
        public GrooveRead Read(ThreadCut cut, IReadOnlyList<object> made)
        {
            if (CanNotBeRead) throw new InvalidOperationException("SolidWorks tells no faces");
            var (a, b) = Winding.Across(cut.Axis);
            P3 Place(double first, double second, double along)
            {
                double On(string axis) => axis == a ? first : axis == b ? second : along;
                return new P3(On("X"), On("Y"), On("Z"));
            }
            double from = cut.Ends[0].At, to = cut.Ends[1].At, half = (from + to) / 2, turn = Hand((Asked)made[0]) * 2 * Math.PI / cut.Lead;
            var line = cut.At(0, 0);
            Winding Edge(double off)
            {
                P3 At(double along) => Place(line.On(a) + off * Math.Cos(turn * along), line.On(b) + off * Math.Sin(turn * along), along);
                return Winding.Of(At(from), At(to), At(half), Place(-off * turn * Math.Sin(turn * half), off * turn * Math.Cos(turn * half), 1), line, cut.Axis)!;
            }
            (double, double) Wall(int end)
            {
                double at = cut.Ends[end].At, other = at + (end == 0 ? 1 : -1) * cut.Sign * 0.5 * cut.Lead / cut.Starts;
                return (Math.Min(at, other), Math.Max(at, other));
            }
            return new GrooveRead(new[] { Edge(cut.Diameter / 2), Edge(cut.Diameter / 2 - 0.1) },
                new[] { 0, 1 }.Where(i => cut.Ends[i].How == "shut").SelectMany(i => Enumerable.Repeat(Wall(i), cut.Starts)).ToList());
        }
        public void Drive(object made, Step step) => Driven.Add(step.Name);
        public void LetGo(object made, Step step) => Driven.Remove(step.Name);
        public void Remove(object made) => Made.Remove((Asked)made);
        public Condition Condition() => new Condition(Material(), InPieces(), InFaults(), Made.Where(IsBroken).Select(m => m.Name).ToList(), Made.Where(m => IsBroken(m) || IsWarned(m)).Select(m => $"“{m.Name}”: {(IsBroken(m) ? "broken" : "a warning")}").ToList());
        /// <summary>Two things of one name are told apart by their place.</summary>
        public IReadOnlyList<string> Tree() => Made.Select((m, i) => Made.Take(i).Any(x => x.Name == m.Name) ? $"{m.Name} {i}" : m.Name).ToList();
        public void BackTo(IReadOnlyList<string> tree)
        {
            if (Stays) throw new InvalidOperationException("SolidWorks takes nothing away");
            Made.RemoveRange(tree.Count, Made.Count - tree.Count);
        }
        public bool Stays;
        /// <summary>What was written down, and with a stroke when it came back.</summary>
        public readonly List<string> Tried = new();
        public IDisposable Trying(string numbers, string way) { Tried.Add($"{way} | {numbers}"); return new Back(() => Tried.Add($"/{way} | {numbers}")); }
        private sealed class Back : IDisposable { private readonly Action then; public Back(Action then) => this.then = then; public void Dispose() => then(); }
        public IReadOnlyList<(string Numbers, string Way)> NeverCameBack { get; set; } = Array.Empty<(string, string)>();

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
        public void Missing(MissingThread thread) => Lost.Add(thread.ToString());
        public void Unfollowed(string step, IReadOnlyList<string> sizes) => NotFollowed.AddRange(sizes.Select(size => $"{step}: {size}"));
    }
}
