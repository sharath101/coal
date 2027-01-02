using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;

namespace Coal.Design
{
    /// <summary>How much material the part has, in cubic millimetres, and where its middle is.</summary>
    public readonly struct Material
    {
        public readonly double Volume;
        public readonly P3 Middle;
        public Material(double volume, P3 middle) { Volume = volume; Middle = middle; }
    }

    /// <summary>How the part is: what is looked at before and after each way of cutting a thread.</summary>
    public sealed class Condition
    {
        public readonly Material Material;
        /// <summary>In how many pieces it is, and how many faults the CAD program itself finds in them: null when it could not look for any.</summary>
        public readonly int Pieces;
        public readonly int? Faults;
        /// <summary>What the CAD program marks as broken, by name; and all it says of anything, what it only warns of too, for the log.</summary>
        public readonly IReadOnlyList<string> Broken, Said;
        public Condition(Material material, int pieces, int? faults, IReadOnlyList<string> broken, IReadOnlyList<string> said) { Material = material; Pieces = pieces; Faults = faults; Broken = broken; Said = said; }
    }

    /// <summary>
    /// The few things asked of SolidWorks. `flipped` turns a pull, a cut or a row the other way:
    /// which way is "forward" has caught people out before, so the builder checks and never trusts
    /// it. Each returns what was made, to take away again, or null when SolidWorks made nothing.
    /// </summary>
    public interface ICad
    {
        /// <summary>`back`: how far it also goes the other way from its sketch. On the plane of a tilted step forward is the way that goes, whichever way the plane came to face.</summary>
        object? Pull(Drawing drawing, double depth, bool flipped, string name, double back = 0);
        object? Cut(Drawing drawing, double depth, double narrows, bool flipped, string name, double back = 0);
        object? Spin(Drawing drawing, P2 axisPoint, string axis, bool cut, string name);
        object? Round(IReadOnlyList<object> edges, double radius, string name);
        object? Bevel(IReadOnlyList<object> edges, double size, string name);
        /// <summary>
        /// Repeats what was made as a designer does it: one pattern, whose number and spacing can be changed. `faces`:
        /// its faces are copied as they are, and not worked out anew in each place.
        /// </summary>
        object? Row(IReadOnlyList<object> of, string axis, double spacing, int count, bool flipped, bool faces, string name);
        /// <summary>`count` in all. `bothWays`: evenly to both sides of the first, `degrees` from one to the next; else spread over `degrees`.</summary>
        object? Turn(IReadOnlyList<object> of, PlaneInfo plane, P2 about, double degrees, int count, bool bothWays, bool flipped, bool faces, string name);
        object? Mirror(IReadOnlyList<object> of, PlaneInfo plane, string name);
        /// <summary>Marks a thread that starts at a round edge: what a drawing shows, not cut material.</summary>
        object? Thread(EdgeInfo edge, double diameter, double length, string words, string name);
        /// <summary>Cuts one groove of a thread, in this way.</summary>
        object? Groove(ThreadCut cut, ThreadWay way, string name);
        /// <summary>What the faces of these say of the grooves round the thread's line.</summary>
        GrooveRead Read(ThreadCut cut, IReadOnlyList<object> made);
        /// <summary>Names the numbers of what was made and ties them to the designer's sizes. Never fails the build.</summary>
        void Drive(object made, Step step);
        /// <summary>Takes those ties off again, and tells the designer.</summary>
        void LetGo(object made, Step step);
        void Remove(object made);
        Material Material();
        Condition Condition();
        /// <summary>Everything in the part's tree, by name.</summary>
        IReadOnlyList<string> Tree();
        /// <summary>Takes away all that came into the tree since, finished or not.</summary>
        void BackTo(IReadOnlyList<string> tree);
        /// <summary>
        /// Writes on the disk that a thread of these numbers is cut in this way, until it is disposed of: one that keeps
        /// SolidWorks busy for good is then known the next time, and is among those it never came back from.
        /// </summary>
        IDisposable Trying(string numbers, string way);
        IReadOnlyList<(string Numbers, string Way)> NeverCameBack { get; }
        IReadOnlyList<FaceInfo> Faces();
        IReadOnlyList<EdgeInfo> Edges();
        /// <summary>What the designer had selected when it was asked for first, as those edges are now. Refused when one of them isn't there any more.</summary>
        IReadOnlyList<object> SelectedEdges();
        void Log(string words);
        /// <summary>Something the designer should know, though the part is right.</summary>
        void Note(string words);
        /// <summary>This step should follow these of the designer's sizes, and doesn't: they are told so, of each once.</summary>
        void Unfollowed(string step, IReadOnlyList<string> sizes);
        /// <summary>There is nothing in the part of this thread: it is neither cut nor marked, and a drawing has to say so.</summary>
        void Missing(MissingThread thread);
    }

    /// <summary>What a step should do to the part, or what it did.</summary>
    internal readonly struct Change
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

        /// <summary>Whether this happened where it should. The smaller it is beside the part, the less surely its place can be told from the whole.</summary>
        public bool IsAt(Change should, double whole) =>
            !(should.Middle is P3 where) || !(Middle is P3 at) || at.DistanceTo(where) <= 0.15 + 50 * whole * 2e-5 / Math.Max(Math.Abs(should.Volume), 1e-3);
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
        private readonly bool marks, isNew;
        /// <summary>
        /// `marks`: the threads its steps tell of are marked; not where all threads come behind the steps (`ThreadCutter`).
        /// `isNew`: the part is thrown away whole when a step fails, so nothing is taken back by itself.
        /// </summary>
        public PartBuilder(ICad cad, bool marks = true, bool isNew = false)
        {
            this.cad = cad;
            this.marks = marks;
            this.isNew = isNew;
        }

        /// <summary>
        /// `volumes`: how much each step should add or take away, from COAL's own build, and `centres`
        /// the middle of it; null for a change to an open part, which COAL can't build. Returns
        /// everything made, in order.
        /// </summary>
        public IReadOnlyList<object> Build(IReadOnlyList<Step> steps, IReadOnlyList<double>? volumes, IReadOnlyList<double[]?>? centres = null) =>
            // With nobody to tell there is nothing to wait for.
            Build(steps, volumes, centres, _ => Task.CompletedTask).GetAwaiter().GetResult();

        /// <summary>`next`: told before each step, by its number, and waited for: SolidWorks answers its own windows meanwhile.</summary>
        public async Task<IReadOnlyList<object>> Build(IReadOnlyList<Step> steps, IReadOnlyList<double>? volumes, IReadOnlyList<double[]?>? centres, Func<int, Task> next)
        {
            var made = new List<object>();
            var shapes = new Dictionary<string, Func<IReadOnlyList<Shape>>>();
            var parts = new Dictionary<string, IReadOnlyList<object>>();
            T Earlier<T>(Dictionary<string, T> from, string name) => from.TryGetValue(name, out var found) ? found
                : throw new DesignException($"There is no earlier step called “{name}”.");
            // Asked for before the first step changes the selection.
            cad.SelectedEdges();
            var before = isNew ? null : cad.Tree();
            string at = "";
            try
            {
                for (int i = 0; i < steps.Count; i++)
                {
                    var step = steps[i];
                    at = step.Name;
                    await next(i);
                    Change? expected = volumes == null || i >= volumes.Count ? (Change?)null
                        : new Change(volumes[i], centres != null && i < centres.Count && centres[i] is double[] c ? new P3(c[0], c[1], c[2]) : (P3?)null);
                    cad.Log($"Step {i + 1} of {steps.Count}: {step.Do} “{step.Name}”{(expected.HasValue ? $", should change the volume by {expected.Value.Volume:0.##} mm3" : "")}");
                    bool isDrawnAgain = false;
                    if (step.Do == "round" || step.Do == "bevel") made.Add(OnEdges(step, expected));
                    else if (step.Do == "thread") made.AddRange(Threads(step, Array.Empty<Shape>()));
                    else
                    {
                        // Worked out only when they are needed: some copies can only be made as a pattern.
                        var own = new Lazy<IReadOnlyList<Shape>>(() => Shapes.Of(step, name => Earlier(shapes, name)()));
                        bool again = step.Do == "mirror" || step.Do.StartsWith("repeat_", StringComparison.Ordinal), drawn = !again;
                        var one = again
                            ? Again(step, step.Sources().SelectMany(name => Earlier(parts, name)).ToList(), () => { var copies = own.Value; drawn = true; return copies; }, expected)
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
                        // With a pattern SolidWorks takes the mark of a hole along. A copy that is drawn is a hole of its own.
                        if (drawn) made.AddRange(Threads(step, own.Value));
                        isDrawnAgain = again && drawn;
                    }
                    // Of copies that were drawn one by one it is told by then that they follow no size at all.
                    if (!isDrawnAgain) cad.Unfollowed(step.Name, step.Loose);
                }
                return made;
            }
            catch (Exception e)
            {
                // All of it or none: a designer never gets half a request, nor half of the step it failed at.
                if (before != null) cad.BackTo(before);
                // Whatever of a step it is that a newer COAL knows, the designer knows only the step.
                if (e is TooOldException old) throw new TooOldException(old.Unknown, $"the step “{at}”");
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
            if (!expected.HasValue && AreThere(shapes))
            {
                cad.Log("  (what it would drill is there already: only its thread is marked)");
                return Array.Empty<object>();
            }
            throw Wrong(step, did, expected);
        }

        /// <summary>
        /// Whether the holes that a step would drill for its threads are in the part already, as one that the designer has drilled:
        /// each has the round edge then that its thread starts at. One at the floor alone is that of something else.
        /// </summary>
        private bool AreThere(IReadOnlyList<Shape> shapes)
        {
            var tapped = shapes.Where(s => s.Tapped != null).ToList();
            if (tapped.Count == 0) return false;
            var edges = cad.Edges();
            return tapped.All(hole => MouthsOf(hole, edges).FirstOrDefault() is EdgeInfo mouth && hole.Along(mouth.Middle) < Math.Abs(hole.To - (hole.Tilt == null ? hole.From : 0)) - 1e-3);
        }

        /// <summary>The round edges of a threaded hole, as wide as that is: first the one where it opens, or where its wider mouth ends.</summary>
        private static IEnumerable<EdgeInfo> MouthsOf(Shape hole, IEnumerable<EdgeInfo> edges)
        {
            var opens = hole.Opens;
            bool IsOnItsLine(EdgeInfo e) => hole.Tilt == null ? IsOn(e, hole.Plane, hole.Outline[0].Start) : e.Middle.DistanceTo(opens.Along(hole.Tilt.Way, hole.Along(e.Middle))) < 1e-3;
            return edges.Where(e => Math.Abs(e.Diameter - hole.Tapped!.Diameter) < 1e-3 && IsOnItsLine(e)).OrderBy(e => e.Middle.DistanceTo(opens));
        }

        /// <summary>
        /// A row, a turn or a mirror: as one pattern, the way a designer makes it, so that its number
        /// and its spacing can be changed. Where SolidWorks makes none, or makes something else, the
        /// copies are drawn one by one. With nothing from COAL to hold it to, copies are drawn at
        /// once: they can't go the wrong way.
        /// </summary>
        private IReadOnlyList<object> Again(Step step, IReadOnlyList<object> of, Func<IReadOnlyList<Shape>> drawn, Change? expected)
        {
            if (!expected.HasValue && step.Do != "repeat_curve")
            {
                IReadOnlyList<Shape>? copies = null;
                // What is turned itself can't be drawn so round another line. All the way round its copies can't go wrong as a pattern either.
                try { copies = drawn(); }
                catch (DesignException) when (step.Do == "repeat_circle" && Math.Abs(step.Angle - 360) < 1e-9) { }
                if (copies != null) return Make(step, copies, expected);
            }
            var before = cad.Material();
            bool? adds = expected.HasValue ? expected.Value.Volume > 0 : (bool?)null;
            foreach (var (_, way) in Patterns(cad, step, of))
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
            var byHand = Make(step, drawn(), expected);
            // Only a new part has sizes that anything follows.
            if (expected.HasValue) cad.Note($"“{step.Name}”: SolidWorks made no copies of {string.Join(" and ", step.Sources().Select(s => $"“{s}”"))}, so COAL drew them one by one. They do not follow your sizes: change them by hand too.");
            return byHand;
        }

        /// <summary>The ways of repeating something, the one a designer would choose first. Each is one pattern, or two that belong together.</summary>
        internal static IEnumerable<(string Name, Func<object?>[] Make)> Patterns(ICad cad, Step step, IReadOnlyList<object> of, bool faces = false)
        {
            (string, Func<object?>[]) Way(string name, params Func<object?>[] make) => (name, make);
            const string Other = ", the other way round";
            switch (step.Do)
            {
                case "repeat_row":
                    foreach (bool flipped in new[] { false, true })
                        yield return Way(flipped ? Other : "", () => cad.Row(of, step.Axis!, Math.Abs(step.Spacing), step.Count, step.Spacing < 0 != flipped, faces, step.Name));
                    break;
                case "repeat_circle":
                    foreach (bool flipped in new[] { false, true })
                        yield return Way(flipped ? Other : "", () => cad.Turn(of, Facing(step.Axis!), default, step.Angle, step.Count, false, flipped, faces, step.Name));
                    break;
                case "repeat_curve":
                    var plane = PlaneInfo.Of(step.Plane);
                    var middle = new P2(step.Centre![0], step.Centre[1]);
                    yield return Way("", () => cad.Turn(of, plane, middle, step.Turn, step.Count, true, false, faces, step.Name));
                    // One pattern each way, both from the first, which stands in the middle.
                    int each = (step.Count + 1) / 2;
                    Func<object?> Half(bool flipped) => () => cad.Turn(of, plane, middle, step.Turn * (each - 1), each, false, flipped, faces, step.Name);
                    yield return Way(", one each way", Half(false), Half(true));
                    break;
                case "mirror":
                    yield return Way("", () => cad.Mirror(of, PlaneInfo.Of(step.Plane), step.Name));
                    break;
            }
        }

        private static PlaneInfo Facing(string axis) => axis == "Z" ? PlaneInfo.XY : axis == "Y" ? PlaneInfo.XZ : PlaneInfo.YZ;

        private object OnEdges(Step step, Change? expected)
        {
            var edges = EdgePicker.Pick(step.Edges!, cad.Faces(), cad.Edges(), cad.SelectedEdges);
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
        /// The thread marks of a step: on a shaft, or in each of the holes it draws, the copies too. A mark is not the shape,
        /// so a part without one is still right: the designer is told to add it.
        /// </summary>
        private IReadOnlyList<object> Threads(Step step, IReadOnlyList<Shape> holes)
        {
            var made = new List<object>();
            if (!marks) return made;
            // On the first of these edges. They are looked for right before the mark is made: after every mark SolidWorks has other ones.
            void Put(string name, MarkData mark, double length, Func<IEnumerable<EdgeInfo>> edges)
            {
                if (Mark(cad, step.Name, () => edges().FirstOrDefault(), mark.Width, length, mark.Words, name) is object one) made.Add(one);
            }
            // Where COAL tells nothing of a mark it goes by the thread's numbers, and is as wide as a machine thread: on a shaft as its bottom, in a hole as its outside.
            MarkData ByNumbers(double diameter, double pitch, double width) => new MarkData { Words = FormattableString.Invariant($"Ø{diameter:0.###} x {pitch:0.###}"), Width = width };
            if (step.Do == "thread")
            {
                string axis = step.Face!.Substring(1);
                int sign = step.Face[0] == '+' ? 1 : -1;
                var mark = step.Mark ?? ByNumbers(step.Diameter, step.Pitch, step.Diameter - 1.226869 * step.Pitch);
                // It starts at a round edge, whatever stays plain there.
                foreach (var at in step.At ?? new double[]?[] { null })
                    Put(step.Name, mark, step.Skip + step.Length, () => cad.Edges().Where(e => Math.Abs(e.Diameter - step.Diameter) < 1e-3 && (at == null || IsOn(e, Facing(axis), new P2(at[0], at[1])))).OrderByDescending(e => e.Middle.On(axis) * sign));
            }
            foreach (var hole in holes)
            {
                if (!(hole.Tapped is Step of)) continue;
                var thread = of.Thread!;
                Put(step.Name + " thread", of.Mark ?? ByNumbers(thread.Diameter, thread.Pitch, thread.Diameter), thread.Depth, () => MouthsOf(hole, cad.Edges()));
            }
            return made;
        }

        private static bool IsOn(EdgeInfo edge, PlaneInfo plane, P2 at) =>
            Math.Abs(edge.Middle.On(plane.First) - at.A) < 1e-3 && Math.Abs(edge.Middle.On(plane.Second) - at.B) < 1e-3;

        /// <summary>
        /// One thread mark, on the edge that is looked for now. Where SolidWorks makes none, whatever the reason, the part is right all
        /// the same, and the designer is told to add it. `told`: where COAL's own build has that edge, for when it isn't found.
        /// </summary>
        internal static object? Mark(ICad cad, string step, Func<EdgeInfo?> edge, double width, double length, string words, string name, (P3 Middle, double Radius)? told = null)
        {
            object? mark = null;
            try
            {
                if (edge() is EdgeInfo on)
                {
                    told ??= (on.Middle, on.Diameter / 2);
                    mark = cad.Thread(on, width, length, words, name);
                }
            }
            catch (Exception e) when (!(e is StoppedException)) { cad.Log($"  (“{name}” was not marked: {e})"); }
            if (mark == null) NotMarked(cad, step, new MissingThread(words, told), length);
            return mark;
        }

        /// <summary>A thread that is neither cut nor marked: only the designer can put it there. `length`: null where nobody tells it.</summary>
        internal static void NotMarked(ICad cad, string step, MissingThread thread, double? length)
        {
            cad.Missing(thread);
            cad.Note($"“{step}”: SolidWorks put no thread mark here. Add it by hand: {thread.Name}{(length == null ? "" : FormattableString.Invariant($", {length:0.##} mm"))}.");
        }

        private static string Told(Change did) =>
            $"it changed the volume by {did.Volume:0.##} mm3{(did.Middle is P3 at ? $" at {at}" : "")}";

        private static DesignException Wrong(Step step, Change did, Change? expected)
        {
            if (!expected.HasValue) return new DesignException($"“{step.Name}” changed nothing in the part. Nothing was kept.");
            bool elsewhere = Math.Abs(did.Volume - expected.Value.Volume) <= Allowed(step, expected.Value.Volume, 0);
            return new DesignException(elsewhere
                ? $"“{step.Name}” came out in the wrong place: at {did.Middle}, and should be at {expected.Value.Middle}. Nothing was kept."
                : $"“{step.Name}” came out wrong: it changed the volume by {did.Volume:0.##} mm³ and should change it by {expected.Value.Volume:0.##}. Nothing was kept.");
        }

        private static bool Right(Step step, Change did, Change? expected, bool adds, Material before)
        {
            if (!expected.HasValue) return adds ? did.Volume > 1e-4 : did.Volume < -1e-4;
            double volume = expected.Value.Volume, whole = Math.Max(before.Volume, before.Volume + volume);
            if (Math.Abs(did.Volume - volume) > Allowed(step, volume, whole)) return false;
            return did.IsAt(expected.Value, whole);
        }

        /// <summary>
        /// Shapes alike but for their place on the plane go in one sketch: six holes are one cut, as a designer draws them. One
        /// that is tilted has a plane to itself.
        /// </summary>
        private static IEnumerable<IReadOnlyList<Shape>> Together(IReadOnlyList<Shape> shapes) =>
            shapes.GroupBy(s => s.SpinAxis != null || s.Tilt != null
                    ? (object)s
                    : (s.Adds, s.Plane.Name, Math.Round(s.From, 6), Math.Round(s.To, 6), Math.Round(s.Narrows, 6)))
                .Select(g => (IReadOnlyList<Shape>)g.ToList());

        private object? One(IReadOnlyList<Shape> group, bool flipped, string name)
        {
            var s = group[0];
            var outlines = group.Select(x => x.Outline).ToList();
            var drawing = s.Tilt != null ? new Drawing(s.Tilt, outlines, s.Plan) : new Drawing(s.Plane, s.From, outlines, s.Plan);
            if (s.SpinAxis != null) return flipped ? null : cad.Spin(drawing, s.AxisPoint, s.SpinAxis, !s.Adds, name);
            // One that is tilted is drawn at the place that it is turned about, and goes both ways from there.
            var (depth, back) = s.Tilt != null ? (s.To, -s.From) : (Math.Abs(s.To - s.From), 0);
            bool up = s.To > s.From;
            // SolidWorks pulls the way the plane faces and cuts the other way, unless it is told to flip.
            return s.Adds
                ? cad.Pull(drawing, depth, up == flipped, name, back)
                : cad.Cut(drawing, depth, s.Narrows, up != flipped, name, back);
        }
    }
}
