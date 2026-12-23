using System;
using System.Collections.Generic;
using System.Linq;

namespace Coal.Design
{
    /// <summary>
    /// The few things asked of SolidWorks. `flipped` turns a pull or a cut the other way: which way
    /// is "forward" has caught people out before, so the builder checks and never trusts it.
    /// Each returns what was made, to take away again, or null when SolidWorks made nothing.
    /// </summary>
    public interface ICad
    {
        object? Pull(Drawing drawing, double depth, bool flipped, string name);
        object? Cut(Drawing drawing, double depth, double narrows, bool flipped, string name);
        object? Spin(Drawing drawing, P2 axisPoint, string axis, bool cut, string name);
        object? Round(IReadOnlyList<object> edges, double radius, string name);
        object? Bevel(IReadOnlyList<object> edges, double size, string name);
        /// <summary>Gives a number of what was made the designer's own name for it. Never fails the build.</summary>
        void NameSizes(object made, Step step);
        void Remove(object made);
        /// <summary>The part's volume in cubic millimetres; 0 when it is empty.</summary>
        double Volume();
        IReadOnlyList<FaceInfo> Faces();
        IReadOnlyList<EdgeInfo> Edges();
        IReadOnlyList<object> SelectedEdges();
        void Log(string words);
    }

    /// <summary>
    /// Builds steps with SolidWorks, one at a time, and holds each to what it should do to the
    /// part's volume. A step that did something else is taken back and tried the other way round;
    /// if that is wrong too, the whole build stops and says at which step.
    /// </summary>
    public sealed class PartBuilder
    {
        /// <summary>A thousandth of the step, and never finer than SolidWorks' own rounding ⚠.</summary>
        private static double Allowed(double expected) => Math.Max(0.02, Math.Abs(expected) * 0.002);

        private readonly ICad cad;
        public PartBuilder(ICad cad) => this.cad = cad;

        /// <summary>
        /// `volumes`: how much each step should add or take away, from COAL's own build; null for a
        /// change to an open part, which COAL can't build. Returns everything made, in order.
        /// </summary>
        public IReadOnlyList<object> Build(IReadOnlyList<Step> steps, IReadOnlyList<double>? volumes)
        {
            var made = new List<object>();
            var shapes = new Dictionary<string, IReadOnlyList<Shape>>();
            // The edges the designer selected, read before the first step changes the selection.
            var selected = cad.SelectedEdges();
            try
            {
                for (int i = 0; i < steps.Count; i++)
                {
                    var step = steps[i];
                    double? expected = volumes != null && i < volumes.Count ? volumes[i] : (double?)null;
                    cad.Log($"Step {i + 1} of {steps.Count}: {step.Do} “{step.Name}”{(expected.HasValue ? $", should change the volume by {expected:0.##} mm3" : "")}");
                    if (step.Do == "round" || step.Do == "bevel") made.Add(OnEdges(step, selected, expected));
                    else
                    {
                        var own = Shapes.Of(step, shapes);
                        made.AddRange(Make(step, own, expected));
                        // A later mirror of a row is a mirror of all of it, the first one included.
                        shapes[step.Name] = step.Do.StartsWith("repeat_", StringComparison.Ordinal)
                            ? shapes[step.Sources()[0]].Concat(own).ToList()
                            : own;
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

        private IReadOnlyList<object> Make(Step step, IReadOnlyList<Shape> shapes, double? expected)
        {
            double before = cad.Volume(), changed = 0;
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
                changed = cad.Volume() - before;
                if (all && Right(changed, expected, shapes[0].Adds))
                {
                    if (flipped) cad.Log("  (right the other way round)");
                    foreach (var one in made) cad.NameSizes(one, step);
                    return made;
                }
                cad.Log($"  (this way {(all ? $"it changed the volume by {changed:0.##} mm3" : "SolidWorks made nothing")})");
                for (int i = made.Count - 1; i >= 0; i--) cad.Remove(made[i]);
            }
            throw Wrong(step, changed, expected);
        }

        private object OnEdges(Step step, IReadOnlyList<object> selected, double? expected)
        {
            var edges = EdgePicker.Pick(step.Edges!, cad.Faces(), cad.Edges(), selected);
            if (edges.Count == 0) throw new DesignException($"“{step.Name}”: the part has no such edges.");
            double before = cad.Volume();
            var made = step.Do == "round" ? cad.Round(edges, step.Radius, step.Name) : cad.Bevel(edges, step.Size, step.Name);
            double changed = cad.Volume() - before;
            if (made != null && (expected.HasValue ? Math.Abs(changed - expected.Value) <= Allowed(expected.Value) : Math.Abs(changed) > 1e-6))
            {
                cad.NameSizes(made, step);
                return made;
            }
            if (made != null) cad.Remove(made);
            throw made == null
                ? new DesignException($"“{step.Name}”: SolidWorks can't make that size on these edges.")
                : Wrong(step, changed, expected);
        }

        private static DesignException Wrong(Step step, double changed, double? expected) =>
            new DesignException(expected.HasValue
                ? $"“{step.Name}” came out wrong: it changed the volume by {changed:0.##} mm3 and should change it by {expected:0.##}. Nothing was kept."
                : $"“{step.Name}” changed nothing in the part. Nothing was kept.");

        private static bool Right(double changed, double? expected, bool adds) =>
            expected.HasValue ? Math.Abs(changed - expected.Value) <= Allowed(expected.Value)
            : adds ? changed > 1e-4 : changed < -1e-4;

        /// <summary>Shapes alike but for their place on the plane go in one sketch: six holes are one cut, as a designer draws them.</summary>
        private static IEnumerable<IReadOnlyList<Shape>> Together(IReadOnlyList<Shape> shapes) =>
            shapes.GroupBy(s => s.SpinAxis != null
                    ? (object)s
                    : (s.Adds, s.Plane.Name, Math.Round(s.From, 6), Math.Round(s.To, 6), Math.Round(s.Narrows, 6)))
                .Select(g => (IReadOnlyList<Shape>)g.ToList());

        private object? One(IReadOnlyList<Shape> group, bool flipped, string name)
        {
            var s = group[0];
            var drawing = new Drawing(s.Plane, s.From, group.Select(x => x.Outline).ToList());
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
