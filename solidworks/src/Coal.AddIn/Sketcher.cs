using System;
using System.Collections.Generic;
using System.Linq;
using Coal.Design;
using SolidWorks.Interop.sldworks;
using SolidWorks.Interop.swconst;

namespace Coal.AddIn
{
    /// <summary>A dimension that holds a sketch, and what COAL says drives it.</summary>
    public sealed class Held
    {
        public readonly IDimension Dimension;
        public readonly Tie Tie;
        public Held(IDimension dimension, Tie tie) { Dimension = dimension; Tie = tie; }
    }

    /// <summary>
    /// Draws one sketch and ties it down (docs/designs.md#tied-down). COAL says which relations and
    /// dimensions hold it, exactly enough of them; here they are made, one by one. When a line moves
    /// under them the sketch is drawn again without, since the shape comes before the ties.
    /// ⚠ Not run on a real SolidWorks yet: the self-test in the panel is what proves it.
    /// </summary>
    public sealed class Sketcher
    {
        private const double Metre = 1000;
        /// <summary>Half a thousandth of a millimetre, in metres: further than that is another place.</summary>
        private const double Same = 5e-7;

        private readonly ISldWorks app;
        private readonly IModelDoc2 model;
        private readonly Action<string> log;
        private readonly Drawing drawing;
        private readonly string name;
        private readonly IMathUtility maths;

        // The sketch being drawn.
        private IMathTransform into = null!;
        private readonly List<ISketchSegment> segments = new List<ISketchSegment>();
        private readonly Dictionary<int, ISketchPoint> guides = new Dictionary<int, ISketchPoint>();
        private readonly HashSet<string> named = new HashSet<string>();
        private readonly int[] texts = new int[2];
        private int relations, missed;
        /// <summary>Whether the plane's first direction runs across the sketch: SolidWorks lays some sketches on their side.</summary>
        private bool firstIsAcross;

        public Sketcher(ISldWorks app, IModelDoc2 model, Action<string> log, Drawing drawing, string name)
        {
            this.app = app;
            this.model = model;
            this.log = log;
            this.drawing = drawing;
            this.name = name;
            maths = (IMathUtility)app.GetMathUtility();
        }

        /// <summary>`axis`: the line an outline is turned round, where no plan holds it. `loose`: whether a line of it can still be dragged.</summary>
        public IFeature Draw(IFeature plane, (P2 From, P2 To)? axis, List<Held> held, out bool loose)
        {
            var plan = drawing.Plan;
            foreach (bool tying in plan != null ? new[] { true, false } : new[] { false })
            {
                Clear();
                held.Clear();
                model.ClearSelection2(true);
                plane.Select2(false, 0);
                var drawer = model.SketchManager;
                drawer.InsertSketch(true);
                var sketch = (ISketch?)drawer.ActiveSketch ?? throw new DesignException("SolidWorks opened no sketch.");
                bool stays;
                int status;
                try
                {
                    into = sketch.ModelToSketchTransform;
                    Pieces(drawer, plan, axis);
                    using (new Unasked(app))
                    {
                        if (tying) TieDown(plan!, held);
                        // Copies have no plan, and SolidWorks may not have taken every tie: it can hold what is left itself.
                        if (sketch.GetConstrainedStatus() == (int)swConstrainedStatus_e.swUnderConstrained) HoldTheRest(drawer);
                    }
                    status = sketch.GetConstrainedStatus();
                    stays = plan == null || Stays(plan);
                }
                finally
                {
                    model.ClearSelection2(true);
                    drawer.InsertSketch(true);
                }
                loose = status != (int)swConstrainedStatus_e.swFullyConstrained;
                bool sound = stays && status != (int)swConstrainedStatus_e.swOverConstrained
                    && status != (int)swConstrainedStatus_e.swNoSolution && status != (int)swConstrainedStatus_e.swInvalidSolution;
                if (tying)
                {
                    log($"  “{name}” sketch: {relations} relations and {held.Count} dimensions{(missed > 0 ? $", {missed} not taken" : "")}; "
                        + (!stays ? "a line moved" : loose ? $"still loose (state {status})" : "all tied down"));
                }
                if (sound || !tying) return (IFeature)sketch;
                log("  (drawn again without its ties)");
                ((IFeature)sketch).Select2(false, 0);
                model.EditDelete();
            }
            throw new DesignException($"“{name}”: SolidWorks drew no sketch.");
        }

        private void Clear()
        {
            segments.Clear();
            guides.Clear();
            named.Clear();
            texts[0] = texts[1] = 0;
            relations = missed = 0;
        }

        /// <summary>
        /// While it is held, SolidWorks asks nothing: a new dimension opens no box for its value, and
        /// one too many becomes a reference instead of a question. The person's own choices come back after.
        /// </summary>
        private sealed class Unasked : IDisposable
        {
            private readonly ISldWorks app;
            private readonly List<(int Choice, bool Was)> was = new List<(int, bool)>();

            public Unasked(ISldWorks app)
            {
                this.app = app;
                foreach (var (choice, on) in new[]
                {
                    (swUserPreferenceToggle_e.swInputDimValOnCreate, false),
                    (swUserPreferenceToggle_e.swSketchOverdefiningDimsPromptToSetState, false),
                    (swUserPreferenceToggle_e.swSketchOverdefiningDimsSetDrivenByDefault, true),
                })
                {
                    was.Add(((int)choice, app.GetUserPreferenceToggle((int)choice)));
                    app.SetUserPreferenceToggle((int)choice, on);
                }
            }

            public void Dispose()
            {
                foreach (var (choice, on) in was) app.SetUserPreferenceToggle(choice, on);
            }
        }

        // The lines

        /// <summary>A place of the plane in the sketch's own directions, in metres. SolidWorks works it out, so nothing here assumes which way they run.</summary>
        private (double X, double Y) At(P2 p)
        {
            var q = drawing.Plane.At(p, drawing.Level);
            var point = (IMathPoint)maths.CreatePoint(new[] { q.X / Metre, q.Y / Metre, q.Z / Metre });
            var v = (double[])((IMathPoint)point.MultiplyTransform(into)).ArrayData;
            return (v[0], v[1]);
        }

        private static P2 Place(double[] p) => new P2(p[0], p[1]);

        private void Pieces(ISketchManager drawer, SketchPlan? plan, (P2 From, P2 To)? axis)
        {
            // Straight into the sketch, where SolidWorks would otherwise snap each line to what is near.
            bool wasAdding = drawer.AddToDB;
            drawer.AddToDB = true;
            try
            {
                // The centre line comes first, so that it is the sketch's first line.
                if (plan == null && axis.HasValue) CentreLine(drawer, axis.Value.From, axis.Value.To);
                var pieces = plan == null
                    ? drawing.Outlines.SelectMany(o => o).Select(p => (Piece: p, Centre: false))
                    : plan.Pieces.Select(p => (Piece: p.Piece(), p.Centre));
                foreach (var (piece, centre) in pieces)
                {
                    var (a, b, t) = (At(piece.Start), At(piece.End), At(piece.Through));
                    object? drawn = centre ? CentreLine(drawer, piece.Start, piece.End) : piece.Is switch
                    {
                        Piece.Kind.Circle => drawer.CreateCircleByRadius(a.X, a.Y, 0, piece.Diameter / 2 / Metre),
                        Piece.Kind.Arc => drawer.Create3PointArc(a.X, a.Y, 0, b.X, b.Y, 0, t.X, t.Y, 0),
                        _ => drawer.CreateLine(a.X, a.Y, 0, b.X, b.Y, 0),
                    };
                    segments.Add(drawn as ISketchSegment
                        ?? throw new DesignException($"“{name}”: SolidWorks drew no {piece.Is.ToString().ToLowerInvariant()} in the sketch."));
                }
                for (int i = 0; plan != null && i < plan.Points.Length; i++)
                {
                    if (plan.Points[i].Is != "guide") continue;
                    var at = At(Place(plan.Points[i].At));
                    if (drawer.CreatePoint(at.X, at.Y, 0) is ISketchPoint point) guides[i] = point;
                }
            }
            finally
            {
                drawer.AddToDB = wasAdding;
                model.ClearSelection2(true);
            }
        }

        private object? CentreLine(ISketchManager drawer, P2 from, P2 to)
        {
            var (a, b) = (At(from), At(to));
            return drawer.CreateCenterLine(a.X, a.Y, 0, b.X, b.Y, 0);
        }

        // The points: asked for anew each time, since joining two ends does away with one of them

        private static double Apart(ISketchPoint p, (double X, double Y) q) => Math.Sqrt((p.X - q.X) * (p.X - q.X) + (p.Y - q.Y) * (p.Y - q.Y));

        private List<ISketchPoint> EndsAt((double X, double Y) place)
        {
            var ends = segments.SelectMany((s, i) =>
                s is ISketchLine line ? new[] { line.GetStartPoint2(), line.GetEndPoint2() }
                : drawing.Plan!.Pieces[i].Arc != null && s is ISketchArc arc ? new[] { arc.GetStartPoint2(), arc.GetEndPoint2() }
                : Array.Empty<object>());
            return ends.OfType<ISketchPoint>().Where(p => Apart(p, place) < Same).ToList();
        }

        private ISketchPoint? PointOf(int i)
        {
            var p = drawing.Plan!.Points[i];
            return p.Is == "guide" ? (guides.TryGetValue(i, out var guide) ? guide : null)
                : p.Is == "middle" ? (segments[p.Of] as ISketchArc)?.GetCenterPoint2() as ISketchPoint
                : EndsAt(At(Place(p.At))).FirstOrDefault();
        }

        /// <summary>Whether everything is still where it was drawn.</summary>
        private bool Stays(SketchPlan plan) => Enumerable.Range(0, plan.Points.Length).All(i =>
            PointOf(i) is ISketchPoint p ? Apart(p, At(Place(plan.Points[i].At))) < Same : plan.Points[i].Is == "guide");

        private static string Id(ISketchPoint p) => string.Join(",", ((Array)p.GetID()).Cast<object>());

        /// <summary>Ends that meet become one point, so that no side can be pulled off its neighbour.</summary>
        private void Join(SketchPlan plan)
        {
            foreach (var at in plan.Points.Where(p => p.Is == "end").Select(p => At(Place(p.At))).ToList())
            {
                var beside = new HashSet<string>();
                // Three at most meet in one place: two sides and the line they are turned round.
                for (int turn = 0; turn < 3; turn++)
                {
                    var here = EndsAt(at);
                    var other = here.Skip(1).FirstOrDefault(p => Id(p) != Id(here[0]) && !beside.Contains(Id(p)));
                    if (other == null) break;
                    string id = Id(other);
                    Relate("sgMERGEPOINTS", here[0], other);
                    // Where the two stay two, they are held in the same place instead.
                    here = EndsAt(at);
                    if (here.All(p => Id(p) != id) || here.All(p => Id(p) == id)) continue;
                    Relate("sgCOINCIDENT", here.First(p => Id(p) != id), here.First(p => Id(p) == id));
                    beside.Add(id);
                }
            }
        }

        // The ties

        private void TieDown(SketchPlan plan, List<Held> held)
        {
            var (zero, along) = (At(new P2(0, 0)), At(new P2(1, 0)));
            firstIsAcross = Math.Abs(along.X - zero.X) > Math.Abs(along.Y - zero.Y);
            Join(plan);
            foreach (var tie in plan.Ties)
            {
                bool measure = tie.Kind == "distance" || tie.Kind == "radius" || tie.Kind == "diameter";
                if (measure ? Measure(plan, tie, held) : Relate(plan, tie))
                {
                    if (!measure) relations++;
                }
                else
                {
                    missed++;
                    log($"  (“{name}” sketch: a tie was not taken: {tie.Kind} {(tie.Piece >= 0 ? $"of piece {tie.Piece} " : "")}{string.Join(", ", tie.Pieces)}{string.Join(", ", tie.Points.Select(p => p?.ToString() ?? "origin"))})");
                }
            }
            model.ClearSelection2(true);
        }

        /// <summary>The part's own origin, which is no point of the sketch.</summary>
        private static readonly object Origin = new object();
        private object? PointOf(int? i) => i.HasValue ? PointOf(i.Value) : Origin;

        private bool Pick(object? what) => ReferenceEquals(what, Origin) ? PickOrigin(0)
            : what is ISketchPoint point ? point.Select4(true, null)
            : what is ISketchSegment segment && segment.Select4(true, null);

        /// <summary>Selects these and nothing else.</summary>
        private bool PickOnly(params object?[] what)
        {
            model.ClearSelection2(true);
            return what.All(Pick);
        }

        private bool Relate(string relation, params object?[] what)
        {
            if (!PickOnly(what)) return false;
            model.SketchAddConstraints(relation);
            return true;
        }

        private bool PickOrigin(int mark)
        {
            var origin = SolidWorksCad.FeaturesOf(model).FirstOrDefault(f => f.GetTypeName2() == "OriginProfileFeature");
            if (origin == null) return false;
            if (model.Extension.SelectByID2("Point1@" + origin.Name, "EXTSKETCHPOINT", 0, 0, 0, true, mark, null, 0)) return true;
            // In another language the point may have another name. It is the only one the origin has.
            var point = ((origin.GetSpecificFeature2() as ISketch)?.GetSketchPoints2() as object[])?.OfType<ISketchPoint>().FirstOrDefault();
            if (point == null) return false;
            var data = (SelectData)((ISelectionMgr)model.SelectionManager).CreateSelectData();
            data.Mark = mark;
            return point.Select4(true, data);
        }

        private bool Relate(SketchPlan plan, Tie tie)
        {
            switch (tie.Kind)
            {
                case "level":
                    var line = plan.Pieces[tie.Piece].Line!;
                    var (a, b) = (At(Place(line[0])), At(Place(line[1])));
                    return Relate(Math.Abs(b.X - a.X) > Math.Abs(b.Y - a.Y) ? "sgHORIZONTAL2D" : "sgVERTICAL2D", segments[tie.Piece]);
                case "concentric": return Relate("sgCONCENTRIC", segments[tie.Pieces[0]], segments[tie.Pieces[1]]);
                case "tangent": return Relate("sgTANGENT", segments[tie.Pieces[0]], segments[tie.Pieces[1]]);
                case "equal": return Relate("sgSAMELENGTH", segments[tie.Pieces[0]], segments[tie.Pieces[1]]);
                case "on": return Relate("sgCOINCIDENT", PointOf(tie.Point), segments[tie.Piece]);
                case "origin": return Relate("sgCOINCIDENT", PointOf(tie.Point), Origin);
                case "aligned":
                    // The same place across means that one stands straight above the other.
                    return Relate(tie.Way == 0 == firstIsAcross ? "sgVERTPOINTS2D" : "sgHORIZONTALPOINTS2D", PointOf(tie.Points[0]), PointOf(tie.Points[1]));
                default: return false;
            }
        }

        private bool Measure(SketchPlan plan, Tie tie, List<Held> held)
        {
            var (x, y, z) = TextPlace(plan, tie);
            var ways =
                tie.Kind == "radius" ? new Func<object?>[] { () => model.AddRadialDimension2(x, y, z) }
                : tie.Kind == "diameter" ? new Func<object?>[] { () => model.AddDiameterDimension2(x, y, z) }
                : tie.Way == 0 == firstIsAcross
                    ? new Func<object?>[] { () => model.AddHorizontalDimension2(x, y, z), () => model.SketchManager.AddAlongXDimension(x, y, z) }
                    : new Func<object?>[] { () => model.AddVerticalDimension2(x, y, z), () => model.SketchManager.AddAlongYDimension(x, y, z) };
            foreach (var way in ways)
            {
                if (!(tie.Kind == "distance" ? PickOnly(PointOf(tie.Points[0]), PointOf(tie.Points[1])) : PickOnly(segments[tie.Piece]))) return false;
                if (!(way() is IDisplayDimension shown)) continue;
                var dimension = (IDimension)shown.GetDimension2(0);
                if (Math.Abs(dimension.SystemValue - tie.Value / Metre) < Same && dimension.DrivenState != (int)swDimensionDrivenState_e.swDimensionDriven)
                {
                    if (tie.Name != null && named.Add(tie.Name)) SolidWorksCad.Rename(dimension, tie.Name, log);
                    held.Add(new Held(dimension, tie));
                    return true;
                }
                // Not the measure that was meant: it must not stay and hold something else.
                model.ClearSelection2(true);
                if (((IAnnotation)shown.GetAnnotation()).Select3(false, null)) model.EditDelete();
            }
            return false;
        }

        /// <summary>Where a dimension's number stands: outside the outline, each a little further out than the last, so that they can be read.</summary>
        private (double X, double Y, double Z) TextPlace(SketchPlan plan, Tie tie)
        {
            var all = plan.Points.Select(p => p.At).ToList();
            double Most(int k) => all.Max(p => p[k]);
            double Least(int k) => all.Min(p => p[k]);
            double step = Math.Max(2, 0.08 * Math.Max(Most(0) - Least(0), Most(1) - Least(1)));
            double[] at;
            if (tie.Kind == "distance")
            {
                double[] From(int? i) => i.HasValue ? plan.Points[i.Value].At : new double[] { 0, 0 };
                int other = 1 - tie.Way;
                at = new double[2];
                at[tie.Way] = (From(tie.Points[0])[tie.Way] + From(tie.Points[1])[tie.Way]) / 2;
                at[other] = Most(other) + step * ++texts[tie.Way];
            }
            else
            {
                var piece = plan.Pieces[tie.Piece].Piece();
                var middle = plan.Points.First(p => p.Is == "middle" && p.Of == tie.Piece).At;
                at = piece.Is == Piece.Kind.Circle
                    ? new[] { middle[0] + piece.Diameter * 0.6, middle[1] + piece.Diameter * 0.6 }
                    : new[] { middle[0] + (piece.Through.A - middle[0]) * 1.2, middle[1] + (piece.Through.B - middle[1]) * 1.2 };
            }
            var q = drawing.Plane.At(Place(at), drawing.Level);
            return (q.X / Metre, q.Y / Metre, q.Z / Metre);
        }

        /// <summary>SolidWorks' own “Fully define sketch”, measured from the origin: plain numbers, but nothing can be dragged.</summary>
        private void HoldTheRest(ISketchManager drawer)
        {
            const int Everything = 1023, BothDirections = 6;
            model.ClearSelection2(true);
            if (!PickOrigin(BothDirections)) return;
            int answer = drawer.FullyDefineSketch(true, true, Everything, true,
                (int)swAutodimScheme_e.swAutodimSchemeBaseline, null, (int)swAutodimScheme_e.swAutodimSchemeBaseline, null,
                (int)swAutodimHorizontalPlacement_e.swAutodimHorizontalPlacementAbove, (int)swAutodimVerticalPlacement_e.swAutodimVerticalPlacementRight);
            if (answer != (int)swAutodimStatus_e.swAutodimStatusSuccess) log($"  (“{name}” sketch: SolidWorks could not hold the rest of it: {answer})");
            model.ClearSelection2(true);
        }
    }
}
