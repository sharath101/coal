using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;

namespace Coal.Design
{
    /// <summary>How much material the part has, in cubic millimetres, and where its middle is.</summary>
    public readonly struct Material
    {
        public readonly double Volume;
        public readonly P3 Middle;
        public Material(double volume, P3 middle) { Volume = volume; Middle = middle; }
    }

    /// <summary>
    /// The few things asked of SolidWorks. `flipped` turns a pull, a cut or a row the other way:
    /// which way is "forward" has caught people out before, so the builder checks and never trusts
    /// it. Each returns what was made, to take away again, or null when SolidWorks made nothing.
    /// </summary>
    public interface ICad
    {
        object? Pull(Drawing drawing, double depth, bool flipped, string name);
        object? Cut(Drawing drawing, double depth, double narrows, bool flipped, string name);
        object? Spin(Drawing drawing, P2 axisPoint, string axis, bool cut, string name);
        object? Round(IReadOnlyList<object> edges, double radius, string name);
        object? Bevel(IReadOnlyList<object> edges, double size, string name);
        /// <summary>Repeats what was made as a designer does it: one pattern, whose number and spacing can be changed.</summary>
        object? Row(IReadOnlyList<object> of, string axis, double spacing, int count, bool flipped, string name);
        /// <summary>`count` in all. `bothWays`: evenly to both sides of the first, `degrees` from one to the next; else spread over `degrees`.</summary>
        object? Turn(IReadOnlyList<object> of, PlaneInfo plane, P2 about, double degrees, int count, bool bothWays, bool flipped, string name);
        object? Mirror(IReadOnlyList<object> of, PlaneInfo plane, string name);
        /// <summary>Marks a thread that starts at a round edge: what a drawing shows, not cut material.</summary>
        object? Thread(EdgeInfo edge, double diameter, double length, string words, string name);
        /// <summary>Names the numbers of what was made and ties them to the designer's sizes. Never fails the build.</summary>
        void Drive(object made, Step step);
        void Remove(object made);
        Material Material();
        IReadOnlyList<FaceInfo> Faces();
        IReadOnlyList<EdgeInfo> Edges();
        IReadOnlyList<object> SelectedEdges();
        void Log(string words);
        /// <summary>Something the designer should know, though the part is right.</summary>
        void Note(string words);
    }

    /// <summary>
    /// Builds steps with SolidWorks, one at a time, and holds each to COAL's own build: how much it
    /// adds or takes away, and where. A step that did something else is taken back and tried another
    /// way; if no way is right, the whole build stops and says at which step.
    /// </summary>
    public sealed class PartBuilder
    {
        /// <summary>
        /// How far a step's volume may be off. SolidWorks' own measure of a whole part is good to
        /// about a hundred-thousandth (it was 0.02 off in 1935 mm3 at Jayon on 26 December 2026,
        /// after a rounding that was right), and rounded edges meet in a corner a little differently
        /// in every CAD program ⚠.
        /// </summary>
        private static double Allowed(Step step, double expected, double whole) =>
            Math.Max(Math.Max(0.02, whole * 2e-5), Math.Abs(expected) * (step.Do == "round" || step.Do == "bevel" ? 0.01 : 0.002));

        private readonly ICad cad;
        public PartBuilder(ICad cad) => this.cad = cad;

        /// <summary>What a step should do to the part, and what it did.</summary>
        private readonly struct Change
        {
            public readonly double Volume;
            public readonly P3? Middle;
            public Change(double volume, P3? middle) { Volume = volume; Middle = middle; }

            public static Change Between(Material before, Material after)
            {
                double by = after.Volume - before.Volume;
                double Part(double b, double a) => (a * after.Volume - b * before.Volume) / by;
                return new Change(by, Math.Abs(by) < 1e-6 ? (P3?)null : new P3(
                    Part(before.Middle.X, after.Middle.X), Part(before.Middle.Y, after.Middle.Y), Part(before.Middle.Z, after.Middle.Z)));
            }
        }

        /// <summary>
        /// `volumes`: how much each step should add or take away, from COAL's own build, and `centres`
        /// the middle of it; null for a change to an open part, which COAL can't build. Returns
        /// everything made, in order.
        /// </summary>
        public IReadOnlyList<object> Build(IReadOnlyList<Step> steps, IReadOnlyList<double>? volumes, IReadOnlyList<double[]?>? centres = null)
        {
            var made = new List<object>();
            var shapes = new Dictionary<string, Func<IReadOnlyList<Shape>>>();
            var parts = new Dictionary<string, IReadOnlyList<object>>();
            T Earlier<T>(Dictionary<string, T> from, string name) => from.TryGetValue(name, out var found) ? found
                : throw new DesignException($"There is no earlier step called “{name}”.");
            // The edges the designer selected, read before the first step changes the selection.
            var selected = cad.SelectedEdges();
            try
            {
                for (int i = 0; i < steps.Count; i++)
                {
                    var step = steps[i];
                    Change? expected = volumes == null || i >= volumes.Count ? (Change?)null
                        : new Change(volumes[i], centres != null && i < centres.Count && centres[i] is double[] c ? new P3(c[0], c[1], c[2]) : (P3?)null);
                    cad.Log($"Step {i + 1} of {steps.Count}: {step.Do} “{step.Name}”{(expected.HasValue ? $", should change the volume by {expected.Value.Volume:0.##} mm3" : "")}");
                    if (step.Do == "round" || step.Do == "bevel") made.Add(OnEdges(step, selected, expected));
                    else if (step.Do == "thread") made.AddRange(Threads(step));
                    else
                    {
                        // Worked out only when they are needed: some copies can only be made as a pattern.
                        var own = new Lazy<IReadOnlyList<Shape>>(() => Shapes.Of(step, name => Earlier(shapes, name)()));
                        bool again = step.Do == "mirror" || step.Do.StartsWith("repeat_", StringComparison.Ordinal);
                        var one = again
                            ? Again(step, step.Sources().SelectMany(name => Earlier(parts, name)).ToList(), () => own.Value, expected)
                            : Make(step, own.Value, expected);
                        made.AddRange(one);
                        if (step.Do.StartsWith("repeat_", StringComparison.Ordinal))
                        {
                            // A later mirror of a row is a mirror of all of it, the first one included.
                            var first = step.Sources()[0];
                            shapes[step.Name] = () => shapes[first]().Concat(own.Value).ToList();
                            parts[step.Name] = parts[first].Concat(one).ToList();
                        }
                        else
                        {
                            shapes[step.Name] = () => own.Value;
                            parts[step.Name] = one;
                        }
                        made.AddRange(Threads(step));
                    }
                }
                return made;
            }
            catch
            {
                // All of it or none: a designer never gets half a request.
                for (int i = made.Count - 1; i >= 0; i--) cad.Remove(made[i]);
                throw;
            }
        }

        private IReadOnlyList<object> Make(Step step, IReadOnlyList<Shape> shapes, Change? expected)
        {
            var before = cad.Material();
            var did = new Change(0, null);
            foreach (bool flipped in new[] { false, true })
            {
                var made = new List<object>();
                bool all = true;
                foreach (var group in Together(shapes))
                {
                    var one = One(group, flipped, step.Name);
                    if (one == null) { all = false; break; }
                    made.Add(one);
                }
                did = Change.Between(before, cad.Material());
                if (all && Right(step, did, expected, shapes[0].Adds, before))
                {
                    if (flipped) cad.Log("  (right the other way round)");
                    foreach (var one in made) cad.Drive(one, step);
                    return made;
                }
                cad.Log($"  (this way {(all ? Told(did) : "SolidWorks made nothing")})");
                for (int i = made.Count - 1; i >= 0; i--) cad.Remove(made[i]);
            }
            throw Wrong(step, did, expected);
        }

        /// <summary>
        /// A row, a turn or a mirror: as one pattern, the way a designer makes it, so that its number
        /// and its spacing can be changed. Where SolidWorks makes none, or makes something else, the
        /// copies are drawn one by one. With nothing from COAL to hold it to, copies are drawn at
        /// once: they can't go the wrong way.
        /// </summary>
        private IReadOnlyList<object> Again(Step step, IReadOnlyList<object> of, Func<IReadOnlyList<Shape>> drawn, Change? expected)
        {
            if (!expected.HasValue && step.Do != "repeat_curve") return Make(step, drawn(), expected);
            var before = cad.Material();
            bool? adds = expected.HasValue ? expected.Value.Volume > 0 : (bool?)null;
            foreach (var way in Patterns(step, of))
            {
                var made = new List<object>();
                foreach (var pattern in way)
                {
                    if (!(pattern() is object one)) break;
                    made.Add(one);
                }
                var did = Change.Between(before, cad.Material());
                if (made.Count == way.Length && Right(step, did, expected, adds ?? did.Volume > 0, before))
                {
                    foreach (var one in made) cad.Drive(one, step);
                    return made;
                }
                if (made.Count > 0) cad.Log($"  (as a pattern {Told(did)})");
                for (int i = made.Count - 1; i >= 0; i--) cad.Remove(made[i]);
            }
            cad.Log("  (no pattern of it: the copies are drawn one by one)");
            return Make(step, drawn(), expected);
        }

        /// <summary>The ways of repeating something, the one a designer would choose first. Each is one pattern, or two that belong together.</summary>
        private IEnumerable<Func<object?>[]> Patterns(Step step, IReadOnlyList<object> of)
        {
            switch (step.Do)
            {
                case "repeat_row":
                    foreach (bool flipped in new[] { false, true })
                        yield return new Func<object?>[] { () => cad.Row(of, step.Axis!, Math.Abs(step.Spacing), step.Count, step.Spacing < 0 != flipped, step.Name) };
                    break;
                case "repeat_circle":
                    foreach (bool flipped in new[] { false, true })
                        yield return new Func<object?>[] { () => cad.Turn(of, Facing(step.Axis!), default, step.Angle, step.Count, false, flipped, step.Name) };
                    break;
                case "repeat_curve":
                    var plane = PlaneInfo.Of(step.Plane);
                    var middle = new P2(step.Centre![0], step.Centre[1]);
                    yield return new Func<object?>[] { () => cad.Turn(of, plane, middle, step.Turn, step.Count, true, false, step.Name) };
                    // One pattern each way, both from the first, which stands in the middle.
                    int each = (step.Count + 1) / 2;
                    Func<object?> Half(bool flipped) => () => cad.Turn(of, plane, middle, step.Turn * (each - 1), each, false, flipped, step.Name);
                    yield return new[] { Half(false), Half(true) };
                    break;
                case "mirror":
                    yield return new Func<object?>[] { () => cad.Mirror(of, PlaneInfo.Of(step.Plane), step.Name) };
                    break;
            }
        }

        private static PlaneInfo Facing(string axis) => axis == "Z" ? PlaneInfo.XY : axis == "Y" ? PlaneInfo.XZ : PlaneInfo.YZ;

        private object OnEdges(Step step, IReadOnlyList<object> selected, Change? expected)
        {
            var edges = EdgePicker.Pick(step.Edges!, cad.Faces(), cad.Edges(), selected);
            if (edges.Count == 0) throw new DesignException($"“{step.Name}”: the part has no such edges.");
            var before = cad.Material();
            var made = step.Do == "round" ? cad.Round(edges, step.Radius, step.Name) : cad.Bevel(edges, step.Size, step.Name);
            var did = Change.Between(before, cad.Material());
            if (made != null && (expected.HasValue ? Right(step, did, expected, false, before) : Math.Abs(did.Volume) > 1e-6))
            {
                cad.Drive(made, step);
                return made;
            }
            if (made != null) cad.Remove(made);
            throw made == null
                ? new DesignException($"“{step.Name}”: SolidWorks can't make that size on these edges.")
                : Wrong(step, did, expected);
        }

        /// <summary>
        /// The thread marks of a step: on a shaft, or in each of its holes. A mark is not the shape, so
        /// a part without one is still right: the designer is told to add it.
        /// </summary>
        private IReadOnlyList<object> Threads(Step step)
        {
            var made = new List<object>();
            var starts = new List<(EdgeInfo? Edge, double Width, double Length, string Words)>();
            string Name(double diameter, double pitch) => string.Format(CultureInfo.InvariantCulture, "M{0:0.###} x {1:0.###}", diameter, pitch);
            if (step.Do == "thread")
            {
                string axis = step.Face!.Substring(1);
                int sign = step.Face[0] == '+' ? 1 : -1;
                var edge = cad.Edges().Where(e => Math.Abs(e.Diameter - step.Diameter) < 1e-3)
                    .OrderByDescending(e => e.Middle.On(axis) * sign).FirstOrDefault();
                // On a shaft the mark is as wide as the bottom of the thread, in a hole as its outside.
                starts.Add((edge, step.Diameter - 1.226869 * step.Pitch, step.Length, Name(step.Diameter, step.Pitch)));
            }
            else if (step.Thread is ThreadData thread)
            {
                var plane = PlaneInfo.Of(step.Plane);
                var round = cad.Edges().Where(e => Math.Abs(e.Diameter - step.Diameter) < 1e-3).ToList();
                foreach (var at in step.At!)
                {
                    var mouth = plane.At(new P2(at[0], at[1]), step.From);
                    var edge = round.Where(e => Math.Abs(e.Middle.On(plane.First) - at[0]) < 1e-3 && Math.Abs(e.Middle.On(plane.Second) - at[1]) < 1e-3)
                        .OrderBy(e => e.Middle.DistanceTo(mouth)).FirstOrDefault();
                    starts.Add((edge, thread.Diameter, thread.Depth, Name(thread.Diameter, thread.Pitch)));
                }
            }
            foreach (var (edge, width, length, words) in starts)
            {
                var mark = edge == null ? null : cad.Thread(edge, width, length, words, step.Do == "thread" ? step.Name : step.Name + " thread");
                if (mark != null) made.Add(mark);
                else cad.Note($"“{step.Name}”: SolidWorks put no thread mark here. Add it by hand: {words}, {length.ToString("0.##", CultureInfo.InvariantCulture)} mm.");
            }
            return made;
        }

        private static string Told(Change did) =>
            $"it changed the volume by {did.Volume:0.##} mm3{(did.Middle is P3 at ? $" at {at}" : "")}";

        private static DesignException Wrong(Step step, Change did, Change? expected)
        {
            if (!expected.HasValue) return new DesignException($"“{step.Name}” changed nothing in the part. Nothing was kept.");
            bool elsewhere = Math.Abs(did.Volume - expected.Value.Volume) <= Allowed(step, expected.Value.Volume, 0);
            return new DesignException(elsewhere
                ? $"“{step.Name}” came out in the wrong place: at {did.Middle}, and should be at {expected.Value.Middle}. Nothing was kept."
                : $"“{step.Name}” came out wrong: it changed the volume by {did.Volume:0.##} mm3 and should change it by {expected.Value.Volume:0.##}. Nothing was kept.");
        }

        private static bool Right(Step step, Change did, Change? expected, bool adds, Material before)
        {
            if (!expected.HasValue) return adds ? did.Volume > 1e-4 : did.Volume < -1e-4;
            double volume = expected.Value.Volume, whole = Math.Max(before.Volume, before.Volume + volume);
            if (Math.Abs(did.Volume - volume) > Allowed(step, volume, whole)) return false;
            if (!(expected.Value.Middle is P3 where) || !(did.Middle is P3 at)) return true;
            // The smaller the step beside the part, the less surely its place can be told from the whole.
            return at.DistanceTo(where) <= 0.15 + 50 * whole * 2e-5 / Math.Max(Math.Abs(volume), 1e-3);
        }

        /// <summary>Shapes alike but for their place on the plane go in one sketch: six holes are one cut, as a designer draws them.</summary>
        private static IEnumerable<IReadOnlyList<Shape>> Together(IReadOnlyList<Shape> shapes) =>
            shapes.GroupBy(s => s.SpinAxis != null
                    ? (object)s
                    : (s.Adds, s.Plane.Name, Math.Round(s.From, 6), Math.Round(s.To, 6), Math.Round(s.Narrows, 6)))
                .Select(g => (IReadOnlyList<Shape>)g.ToList());

        private object? One(IReadOnlyList<Shape> group, bool flipped, string name)
        {
            var s = group[0];
            var drawing = new Drawing(s.Plane, s.From, group.Select(x => x.Outline).ToList(), s.Plan);
            if (s.SpinAxis != null) return flipped ? null : cad.Spin(drawing, s.AxisPoint, s.SpinAxis, !s.Adds, name);
            double depth = Math.Abs(s.To - s.From);
            bool up = s.To > s.From;
            // SolidWorks pulls the way the plane faces and cuts the other way, unless it is told to flip.
            return s.Adds
                ? cad.Pull(drawing, depth, up == flipped, name)
                : cad.Cut(drawing, depth, s.Narrows, up != flipped, name);
        }
    }
}
