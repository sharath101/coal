using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Coal.Design;
using SolidWorks.Interop.sldworks;
using SolidWorks.Interop.swconst;

namespace Coal.AddIn
{
    /// <summary>
    /// Makes a part's 2D drawing in SolidWorks as COAL worked it out (docs/drawings.md). COAL
    /// says which views there are, what each size is put on and what it must read; here each is made,
    /// and every number is read back. A size that SolidWorks refuses, or that reads something else,
    /// is tried another way, and named to the designer when none works.
    /// ⚠ Not run on a real SolidWorks yet: the self-test in the panel is what proves it.
    /// </summary>
    public sealed class Drafter
    {
        private const double Metre = 1000;
        /// <summary>A thousandth of a millimetre: further off than that is another size, or another place.</summary>
        private const double Same = 1e-3;
        /// <summary>How far from a place a line may be to be the one that is meant, in metres on the sheet.</summary>
        private const double Reach = 1.5e-4;

        private readonly ISldWorks app;
        private readonly IModelDoc2 part;
        private readonly DrawingPlan plan;
        private readonly Action<string> log;
        private readonly Comfort comfort;
        private readonly bool everyWay;
        private readonly Tell? tell;
        private readonly IMathUtility maths;
        private readonly List<IEdge> edges;
        /// <summary>The round ones among them.</summary>
        private readonly List<(IEdge Own, EdgeInfo Is)> rounds = new List<(IEdge, EdgeInfo)>();

        /// <summary>Null until there is one.</summary>
        private IModelDoc2 sheet = null!;
        private IDrawingDoc drawing = null!;
        private readonly Dictionary<string, IView> views = new Dictionary<string, IView>();
        private readonly List<(DrawnSize Size, IDisplayDimension Shown)> placed = new List<(DrawnSize, IDisplayDimension)>();
        private readonly List<string> notes = new List<string>();
        /// <summary>The sizes that are not on the drawing, and those that are there only as words.</summary>
        private readonly HashSet<DrawnSize> refused = new HashSet<DrawnSize>(), written = new HashSet<DrawnSize>();

        /// <summary>`everyWay`: the self-test tries each way of every size, so that its log says what this SolidWorks takes.</summary>
        public Drafter(ISldWorks app, IModelDoc2 part, DrawingPlan plan, Action<string> log, Comfort comfort, bool everyWay = false, Tell? tell = null)
        {
            this.tell = tell;
            this.comfort = comfort;
            this.app = app;
            this.part = part;
            this.plan = plan;
            this.log = log;
            this.everyWay = everyWay;
            maths = (IMathUtility)app.GetMathUtility();
            edges = ((((IPartDoc)part).GetBodies2((int)swBodyType_e.swSolidBody, false) as object[]) ?? Array.Empty<object>())
                .OfType<IBody2>().SelectMany(b => (b.GetEdges() as object[] ?? Array.Empty<object>()).OfType<IEdge>()).ToList();
        }

        /// <summary>
        /// The drawing, left open and not saved, and how many of its sizes SolidWorks took. One without a
        /// view is closed again. Between its steps SolidWorks answers its own windows, so it never looks stuck.
        /// </summary>
        public async Task<(IModelDoc2 Drawing, int Sizes, IReadOnlyList<string> Notes)> Make()
        {
            log($"=== Drawing of “{part.GetTitle()}”{(plan.Sheet.Form == null ? "" : $" on “{plan.Sheet.Form}”")}: {plan.Views.Length} views, {plan.Sizes.Length} sizes");
            ReadRounds();
            StoppedException Closed() => new StoppedException("the drawing was closed before it was finished. Press Make it in SolidWorks again.", isMeant: false);
            using (new Unasked(app, comfort, (swUserPreferenceToggle_e.swAutomaticScaling3ViewDrawings, false)))
            using (var bar = new StatusBar(app, "COAL is making the drawing", plan.Views.Length + plan.Sizes.Length + 2, comfort))
            {
                async Task Next(string doing, int done, int of)
                {
                    if (!bar.Next()) throw new StoppedException("you stopped it, so the unfinished drawing was closed again.");
                    if (tell == null) return;
                    await tell(doing, done, of);
                    // The designer can click elsewhere meanwhile: what is picked next has to be in this drawing.
                    if (sheet != null && (Windows.IsGone(sheet) || !comfort.Ask("which window is in front", true, () => Windows.IsInFront(app, sheet) || Windows.BringForward(app, sheet)))) throw Closed();
                }
                try
                {
                    await Next("sheet", 0, 1);
                    sheet = plan.Sheet.Form == null ? Blank.Drawing(app, log, comfort, plan.Sheet.Width / Metre, plan.Sheet.Height / Metre) : Sheets.New(app, log, comfort, plan.Sheet.Form);
                    drawing = (IDrawingDoc)sheet;
                    SetUp();
                    for (int i = 0; i < plan.Views.Length; i++)
                    {
                        await Next("views", i, plan.Views.Length);
                        Place(plan.Views[i]);
                    }
                    sheet.EditRebuild3();
                    Show();
                    for (int i = 0; i < plan.Sizes.Length; i++)
                    {
                        await Next("sizes", i, plan.Sizes.Length);
                        if (!Put(plan.Sizes[i])) refused.Add(plan.Sizes[i]);
                    }
                    await Next("title", 0, 1);
                    FillIn();
                    MiddleLines();
                    sheet.ClearSelection2(true);
                    sheet.EditRebuild3();
                    foreach (var (size, shown) in placed)
                        if (((IAnnotation)shown.GetAnnotation()).IsDangling()) refused.Add(size);
                    Show();
                }
                catch (Exception e) when (sheet != null && !(e is StoppedException) && Windows.IsGone(sheet))
                {
                    log($"  (the window of the drawing is gone: {e})");
                    throw Closed();
                }
                catch
                {
                    if (sheet != null) comfort.Do("closing the drawing that is not finished", () => Windows.Close(app, sheet));
                    throw;
                }
            }
            int sizes = plan.Sizes.Length - refused.Count;
            log($"=== Drawn, with {sizes} of {plan.Sizes.Length} sizes");
            return (sheet, sizes, Notes());
        }

        private void Show() => comfort.Do("showing all of a drawing", () => sheet.ViewZoomtofit2());

        private IReadOnlyList<string> Notes()
        {
            string Named(IEnumerable<DrawnSize> sizes) => string.Join(", ", sizes.Select(s => $"“{s.Text}”"));
            var all = new List<string>(notes);
            if (refused.Count > 0) all.Add($"SolidWorks did not take these sizes: {Named(refused)}. Add them by hand.");
            if (written.Count > 0) all.Add($"Written as text, so it will not follow the part: {Named(written)}.");
            return all;
        }

        // The sheet and the views

        private void SetUp()
        {
            var x = sheet.Extension;
            const int All = (int)swUserPreferenceOption_e.swDetailingNoOptionSpecified;
            // The part's own dimensions stay out: COAL says which sizes a drawing has.
            x.SetUserPreferenceToggle((int)swUserPreferenceToggle_e.swDetailingAutoInsertDimsMarkedForDrawing, All, false);
            x.SetUserPreferenceInteger((int)swUserPreferenceIntegerValue_e.swUnitSystem, All, (int)swUnitSystem_e.swUnitSystem_MMGS);
            double width = plan.Sheet.Width / Metre, height = plan.Sheet.Height / Metre;
            var page = (ISheet)drawing.GetCurrentSheet();
            if (plan.Sheet.Form != null)
            {
                // The company's sheet stays as it is: only how large the part is on it is said.
                Sheets.MustBeThirdAngle(sheet, plan.Sheet.Form);
                page.SetScale(plan.Scale[0], plan.Scale[1], false, false);
            }
            // A plain sheet, with no frame, on which the view to the right shows the part from the right.
            else drawing.SetupSheet5(page.GetName(), (int)swDwgPaperSizes_e.swDwgPapersUserDefined, (int)swDwgTemplates_e.swDwgTemplateNone,
                plan.Scale[0], plan.Scale[1], false, "", width, height, "", true);
            var facts = (double[])((ISheet)drawing.GetCurrentSheet()).GetProperties2();
            log($"  sheet of {facts[5] * Metre:0.#} x {facts[6] * Metre:0.#} mm, scale {facts[2]}:{facts[3]}, first angle {facts[4]}");
            if (Math.Abs(facts[5] - width) > 1e-6 || Math.Abs(facts[6] - height) > 1e-6)
                notes.Add("The sheet is not the size COAL asked for: look whether every view is on it.");
        }

        private void Place(DrawnView v)
        {
            double x = v.At[0] / Metre, y = v.At[1] / Metre;
            IView? made = v.Make.How switch
            {
                "named" => Named(v.Make.Name, x, y),
                "beside" => Beside(v, x, y),
                "cut" => Cut(v, x, y),
                _ => throw new TooOldException($"a view made by {v.Make.How}", "one of the views"),
            };
            if (made == null)
            {
                if (views.Count == 0) throw new DesignException("SolidWorks placed no view of the part. Save the part, and try again.");
                notes.Add(v.Make.How == "cut" ? "SolidWorks made no section view of the part. Add it by hand." : "SolidWorks left one view out. Add it by hand.");
                return;
            }
            views[v.Key] = made;
            if (v.Make.Turned != 0) made.Angle = v.Make.Turned * Math.PI / 180;
            var scale = ScaleOf(v);
            if (Math.Abs(made.ScaleDecimal - scale[0] / scale[1]) > 1e-9) made.ScaleRatio = new[] { scale[0], scale[1] };
            // As on COAL's own picture of it: no hidden lines, and the part from its corner as a picture.
            comfort.Do("whether a view shows hidden lines", () => made.SetDisplayMode4(false, (int)(v.Shaded ? swDisplayMode_e.swSHADED : swDisplayMode_e.swHIDDEN), false, v.Shaded, true));
            sheet.EditRebuild3();
            if (!Lies(v, made))
            {
                // A quarter turn the other way, or a cut looked at from its other side.
                if (v.Make.Turned != 0) made.Angle = -made.Angle;
                else if (v.Make.How == "cut" && made.GetSection() is IDrSection section) section.SetReversedCutDirection(!section.GetReversedCutDirection());
                sheet.EditRebuild3();
            }
            bool lies = Lies(v, made);
            Settle(v, made);
            log($"  {v.Key} view: {made.GetName2()}, {(lies ? "as planned" : "it lies another way than planned")}");
            if (!lies && v.Key != "whole") notes.Add("One of the views shows the part from another side than COAL meant. Look at them before you go on.");
        }

        private double[] ScaleOf(DrawnView v) => v.Scale ?? plan.Scale;

        private IView? Named(string? name, double x, double y) => drawing.CreateDrawViewFromModelView3(part.GetPathName(), name, x, y, 0);

        private IView? Beside(DrawnView v, double x, double y)
        {
            if (!views.TryGetValue(v.Make.Of ?? "", out var from)) return null;
            sheet.ClearSelection2(true);
            if (sheet.Extension.SelectByID2(from.GetName2(), "DRAWINGVIEW", 0, 0, 0, false, 0, null, 0)
                && drawing.CreateUnfoldedViewAt3(x, y, 0, false) is IView made) return made;
            // SolidWorks has names for the six sides: the same view, though not lined up by itself.
            var name = Sides.FirstOrDefault(s => s.Right.SequenceEqual(v.Right) && s.Up.SequenceEqual(v.Up)).Name;
            log($"  (nothing was folded out for the {v.Key} view; asking for {name ?? "no other"})");
            return name == null ? null : Named(name, x, y);
        }

        private static readonly (string Name, double[] Right, double[] Up)[] Sides =
        {
            ("*Front", new double[] { 1, 0, 0 }, new double[] { 0, 1, 0 }), ("*Back", new double[] { -1, 0, 0 }, new double[] { 0, 1, 0 }),
            ("*Right", new double[] { 0, 0, -1 }, new double[] { 0, 1, 0 }), ("*Left", new double[] { 0, 0, 1 }, new double[] { 0, 1, 0 }),
            ("*Top", new double[] { 1, 0, 0 }, new double[] { 0, 0, -1 }), ("*Bottom", new double[] { 1, 0, 0 }, new double[] { 0, 0, 1 }),
        };

        /// <summary>A cut follows a line drawn in the view it goes through.</summary>
        private IView? Cut(DrawnView v, double x, double y)
        {
            if (!views.TryGetValue(v.Make.Of ?? "", out var through)) return null;
            foreach (bool byScale in new[] { false, true })
            {
                drawing.ActivateView(through.GetName2());
                sheet.ClearSelection2(true);
                var ends = new[] { v.Make.From!, v.Make.To! }.Select(p => InSketch(through, DrawnPick.Place(p), byScale)).ToArray();
                var drawer = sheet.SketchManager;
                bool was = drawer.AddToDB;
                // Drawn exactly there: SolidWorks would snap to what is near.
                drawer.AddToDB = true;
                ISketchSegment? line;
                try { line = drawer.CreateLine(ends[0][0], ends[0][1], 0, ends[1][0], ends[1][1], 0); }
                finally { drawer.AddToDB = was; }
                if (line == null || !line.Select4(false, null)) continue;
                if (drawing.CreateSectionViewAt5(x, y, 0, v.Make.Letter, 0, null, 0) is IView made) return made;
                log("  (no cut along the line; drawing it another way)");
                sheet.ClearSelection2(true);
                if (line.Select4(false, null)) sheet.EditDelete();
            }
            return null;
        }

        /// <summary>A place of the part in a view's own sketch: as SolidWorks works it out, or in the part's own size from the part's own middle point.</summary>
        private double[] InSketch(IView view, P3 p, bool byScale)
        {
            var (x, y) = OnSheet(view, p);
            if (byScale)
            {
                var (ox, oy) = OnSheet(view, default);
                return new[] { (x - ox) / view.ScaleDecimal, (y - oy) / view.ScaleDecimal };
            }
            var on = (IMathPoint)maths.CreatePoint(new[] { x, y, 0 });
            return (double[])((IMathPoint)on.MultiplyTransform(((ISketch)view.GetSketch()).ModelToSketchTransform)).ArrayData;
        }

        /// <summary>Where a place of the part is on the sheet in this view, in metres.</summary>
        private (double X, double Y) OnSheet(IView view, P3 p)
        {
            var point = (IMathPoint)maths.CreatePoint(new[] { p.X / Metre, p.Y / Metre, p.Z / Metre });
            var at = (double[])((IMathPoint)point.MultiplyTransform(view.ModelToViewTransform)).ArrayData;
            return (at[0], at[1]);
        }

        /// <summary>Whether what COAL has to the right and up in a view is so on the sheet too.</summary>
        private bool Lies(DrawnView v, IView view)
        {
            const double Far = 10;
            P3 From(double[] way) => new P3(v.Middle[0] + way[0] * Far, v.Middle[1] + way[1] * Far, v.Middle[2] + way[2] * Far);
            var (x, y) = OnSheet(view, DrawnPick.Place(v.Middle));
            var (rx, ry) = OnSheet(view, From(v.Right));
            var (ux, uy) = OnSheet(view, From(v.Up));
            double k = Far / Metre * ScaleOf(v)[0] / ScaleOf(v)[1];
            return new[] { rx - x - k, ry - y, ux - x, uy - y - k }.All(off => Math.Abs(off) < k * 1e-3);
        }

        /// <summary>Moves a view until the middle of the part is where COAL has it: SolidWorks can count another middle.</summary>
        private void Settle(DrawnView v, IView view)
        {
            var (x, y) = OnSheet(view, DrawnPick.Place(v.Middle));
            double dx = v.At[0] / Metre - x, dy = v.At[1] / Metre - y;
            if (Math.Abs(dx) + Math.Abs(dy) < 1e-6) return;
            var now = (double[])view.Position;
            view.Position = new[] { now[0] + dx, now[1] + dy };
            sheet.EditRebuild3();
        }

        // The sizes

        private bool Put(DrawnSize size)
        {
            bool done = false;
            foreach (var way in size.Ways)
            {
                if (!views.TryGetValue(way.View, out var view)) continue;
                foreach (var (by, make) in Makers(size, way))
                {
                    if (done && !everyWay) return true;
                    object? made = null;
                    string wrong = "";
                    try
                    {
                        drawing.ActivateView(view.GetName2());
                        sheet.ClearSelection2(true);
                        wrong = Pick(view, way);
                        if (wrong == "" && (made = make()) == null) wrong = "SolidWorks made nothing";
                        if (wrong == "" && made is IDisplayDimension shown)
                        {
                            MeasureArcs(shown, size, way);
                            wrong = Reads(shown, size, way);
                        }
                    }
                    catch (Exception e)
                    {
                        wrong = e.Message;
                    }
                    log($"  {size.Text}, {way.As} on the {way.View} view by {by}: {(wrong == "" ? "right" : wrong)}");
                    if (wrong == "" && !done)
                    {
                        done = true;
                        if (made is IDisplayDimension kept)
                        {
                            Finish(kept, size, way);
                            placed.Add((size, kept));
                        }
                        // The name of a thread is words to begin with.
                        else if (size.What != "words") written.Add(size);
                    }
                    else if (made != null) Remove(made);
                }
            }
            return done;
        }

        /// <summary>The ways SolidWorks has of making a size of this kind from what is selected.</summary>
        private IEnumerable<(string By, Func<object?> Make)> Makers(DrawnSize size, DrawnWay way)
        {
            double x = way.At[0] / Metre, y = way.At[1] / Metre;
            if (way.As == "note") return new (string, Func<object?>)[] { ("a note", () => Note(size, x, y)) };
            var (kind, older) = way.As switch
            {
                "across" => (swDimensionType_e.swHorLinearDimension, (Func<object?>)(() => sheet.AddHorizontalDimension2(x, y, 0))),
                "up" => (swDimensionType_e.swVertLinearDimension, () => sheet.AddVerticalDimension2(x, y, 0)),
                "circle" => (swDimensionType_e.swDiameterDimension, () => sheet.AddDiameterDimension2(x, y, 0)),
                "radius" => (swDimensionType_e.swRadialDimension, () => sheet.AddRadialDimension2(x, y, 0)),
                "bevel" => (swDimensionType_e.swChamferDimension, () => drawing.AddChamferDim(x, y, 0)),
                _ => throw new TooOldException($"a size put on as {way.As}", $"the size “{size.Text}”"),
            };
            return new (string, Func<object?>)[]
            {
                ("its kind", () => { int error = 0; return sheet.Extension.AddSpecificDimension(x, y, 0, (int)kind, ref error); }),
                ("the older call", older),
            };
        }

        /// <summary>Selects what a size is put on. Empty when that worked, or what did not.</summary>
        private string Pick(IView view, DrawnWay way)
        {
            for (int i = 0; i < way.On.Length; i++)
            {
                var pick = way.On[i];
                // Where a hole goes into a round face its edge is no circle of the part, and only looks like one here.
                bool picked = pick.Line != null ? ByPlace(view, pick.Line, i > 0) : Itself(view, pick, i > 0) || (pick.By != null && ByPlace(view, pick.By, i > 0));
                if (!picked) return $"{pick} can't be selected";
                if (((ISelectionMgr)sheet.SelectionManager).GetSelectedObjectCount2(-1) != i + 1) return $"{pick} is what was selected before it";
            }
            return "";
        }

        /// <summary>The part's own edge or corner, selected in the view.</summary>
        private bool Itself(IView view, DrawnPick pick, bool more)
        {
            // A thread that is cut through the edge of its hole leaves only some of it, and mostly not the place that COAL tells. To the middle any piece of it is as good.
            IEdge? Arc() => RingAt(pick.Arc!, pick.Radius, pick.By) ?? (pick.To == "middle" ? RingAt(pick.Arc!, pick.Radius, null) : null);
            var own = pick.Ring != null ? RingAt(pick.Ring, pick.Radius, null) : pick.Arc != null ? Arc() : CornerAt(DrawnPick.Place(pick.Corner!));
            return own != null && (view.SelectEntity(own, more)
                || (view.GetCorrespondingEntity(own) is IEntity there && there.Select4(more, null)));
        }

        private bool ByPlace(IView view, double[] place, bool more)
        {
            var (x, y) = OnSheet(view, DrawnPick.Place(place));
            var by = sheet.Extension;
            return by.SelectByRay(x, y, 0, 0, 0, -1, Reach, (int)swSelectType_e.swSelEDGES, more, 0, (int)swSelectOption_e.swSelectOptionDefault)
                || by.SelectByID2("", "EDGE", x, y, 0, more, 0, null, 0)
                || by.SelectByID2("", "SILHOUETTE", x, y, 0, more, 0, null, 0);
        }

        /// <summary>Of an edge that winds, as those of a thread, SolidWorks need not tell the curve. No size is on it, and it keeps none from being found.</summary>
        private void ReadRounds()
        {
            int unread = 0;
            foreach (var edge in edges)
            {
                try { if (SolidWorksCad.Edge(edge) is var e && e.Diameter > 0) rounds.Add((edge, e)); }
                catch (Exception) { unread++; }
            }
            if (unread > 0) log($"  ({unread} of {edges.Count} edges could not be read)");
        }

        /// <summary>The round edge with this middle. Of several arcs round one middle, the one that goes through `by`.</summary>
        private IEdge? RingAt(double[] middle, double radius, double[]? by) => rounds.FirstOrDefault(e =>
        {
            if (Math.Abs(e.Is.Diameter / 2 - radius) >= Same || e.Is.Middle.DistanceTo(DrawnPick.Place(middle)) >= Same) return false;
            if (by == null) return true;
            var near = (double[])e.Own.GetClosestPointOn(by[0] / Metre, by[1] / Metre, by[2] / Metre);
            return new P3(near[0] * Metre, near[1] * Metre, near[2] * Metre).DistanceTo(DrawnPick.Place(by)) < 0.01;
        }).Own;

        private object? CornerAt(P3 place) => edges.SelectMany(e => new[] { e.GetStartVertex(), e.GetEndVertex() }).OfType<IVertex>().FirstOrDefault(v =>
        {
            var p = (double[])v.GetPoint();
            return new P3(p[0] * Metre, p[1] * Metre, p[2] * Metre).DistanceTo(place) < Same;
        });

        /// <summary>
        /// To an arc SolidWorks measures from its middle, or from the side of it that is nearer or further.
        /// COAL says which is meant; when that reads something else, the others are tried.
        /// </summary>
        private static void MeasureArcs(IDisplayDimension shown, DrawnSize size, DrawnWay way)
        {
            if (way.As != "across" && way.As != "up") return;
            var arcs = Enumerable.Range(0, way.On.Length).Where(i => way.On[i].Arc != null).ToList();
            if (arcs.Count == 0) return;
            var measured = (IDimension)shown.GetDimension2(0);
            var wanted = arcs.Select(i => way.On[i].To == "near" ? swArcEndCondition_e.swArcEndConditionMin : way.On[i].To == "far" ? swArcEndCondition_e.swArcEndConditionMax : swArcEndCondition_e.swArcEndConditionCenter).ToList();
            var all = new[] { swArcEndCondition_e.swArcEndConditionCenter, swArcEndCondition_e.swArcEndConditionMin, swArcEndCondition_e.swArcEndConditionMax };
            var tries = new[] { wanted }.Concat(arcs.Count == 1
                ? all.Select(a => new List<swArcEndCondition_e> { a })
                : all.SelectMany(a => all.Select(b => new List<swArcEndCondition_e> { a, b })));
            foreach (var one in tries)
            {
                for (int i = 0; i < arcs.Count; i++) measured.SetArcEndCondition(arcs[i] + 1, (int)one[i]);
                if (Math.Abs(measured.SystemValue * Metre - size.Value) < Same) return;
            }
        }

        /// <summary>Holds a size to what COAL says it is. Empty when it reads that.</summary>
        private static string Reads(IDisplayDimension shown, DrawnSize size, DrawnWay way)
        {
            if (way.As == "radius" && shown.Diametric) shown.Diametric = false;
            if (way.As == "circle" && !shown.Diametric) shown.Diametric = true;
            double reads = ((IDimension)shown.GetDimension2(0)).SystemValue * Metre;
            // Of a circle SolidWorks tells how wide it is, or how wide half of it is.
            if (way.As == "circle" && Math.Abs(2 * reads - size.Value) < Same) return "";
            return Math.Abs(reads - size.Value) < Same ? "" : $"it reads {reads:0.###}";
        }

        private void Finish(IDisplayDimension shown, DrawnSize size, DrawnWay way)
        {
            const int Before = (int)swDimensionTextParts_e.swDimensionTextPrefix, Behind = (int)swDimensionTextParts_e.swDimensionTextSuffix;
            string was = shown.GetText(Before) ?? "", text = was;
            // A round face seen from its side: SolidWorks may give it as a plain distance.
            if (size.What == "diameter" && text.IndexOf("DIAM", StringComparison.OrdinalIgnoreCase) < 0) text = "<MOD-DIAM>" + text;
            text = size.Before + text;
            if (text != was) shown.SetText(Before, text);
            // Two places behind the point, as on COAL's own picture.
            shown.SetPrecision3(2, 2, 2, 2);
            string behind = size.After ?? "";
            if (size.Tolerance != null && !Tolerate((IDimension)shown.GetDimension2(0), size.Tolerance))
            {
                log($"  ({size.Text}: SolidWorks took no tolerance, so it stands there as text)");
                behind = $" {size.Tolerance}{behind}";
            }
            if (behind != "") shown.SetText(Behind, behind);
            ((IAnnotation)shown.GetAnnotation()).SetPosition2(way.At[0] / Metre, way.At[1] / Metre, 0);
        }

        /// <summary>Gives a size its tolerance, and reads it back: a wrong one is worse than none.</summary>
        private static bool Tolerate(IDimension measured, SizeTolerance by)
        {
            var tolerance = (IDimensionTolerance)measured.Tolerance;
            tolerance.Type = (int)(by.IsEven ? swTolType_e.swTolSYMMETRIC : swTolType_e.swTolBILAT);
            tolerance.SetValues2(by.Lower / Metre, by.Upper / Metre, (int)swInConfigurationOpts_e.swThisConfiguration, null);
            tolerance.GetMaxValue2(out double upper);
            tolerance.GetMinValue2(out double lower);
            // One that is the same both ways is told by its upper value alone.
            bool right = Math.Abs(upper * Metre - by.Upper) < Same && (by.IsEven || Math.Abs(lower * Metre - by.Lower) < Same);
            if (!right) tolerance.Type = (int)swTolType_e.swTolNONE;
            return right;
        }

        /// <summary>The size as words on a line to its edge: a thread's name, or what SolidWorks measures no such thing of.</summary>
        private object? Note(DrawnSize size, double x, double y)
        {
            if (!(sheet.InsertNote(size.Text) is INote note)) return null;
            var on = (IAnnotation)note.GetAnnotation();
            on.SetLeader3((int)swLeaderStyle_e.swSTRAIGHT, (int)swLeaderSide_e.swLS_SMART, true, false, false, false);
            PutText(note, x, y);
            return note;
        }

        /// <summary>A note is placed by its upper left corner, and COAL counts from the middle of its foot.</summary>
        private void PutText(INote note, double x, double y)
        {
            double high = plan.Sheet.Text / Metre, wide = note.GetText().Length * high * 0.68;
            if (note.GetExtent() is double[] box && Math.Abs(box[3] - box[0]) > 1e-4) (wide, high) = (Math.Abs(box[3] - box[0]), Math.Abs(box[4] - box[1]));
            ((IAnnotation)note.GetAnnotation()).SetPosition2(x - wide / 2, y + high * 1.2, 0);
        }

        private void Remove(object made)
        {
            sheet.ClearSelection2(true);
            var on = (IAnnotation)(made is INote note ? note.GetAnnotation() : ((IDisplayDimension)made).GetAnnotation());
            if (on.Select3(false, null)) sheet.EditDelete();
        }

        // The title block

        /// <summary>Writes what COAL and the designer said into the sheet's own title block, and what stands beside the drawing.</summary>
        private void FillIn()
        {
            var left = new List<string>();
            var intoPart = new List<string>();
            foreach (var fill in plan.Sheet.Fill)
            {
                bool done = false;
                string how = fill.Into.Property != null ? $"the {fill.Into.Of}'s property {fill.Into.Property}" : fill.Into.Note != null ? $"over the note {fill.Into.Note}" : "as a new note";
                try
                {
                    done = fill.Into.Property != null ? Into(fill, intoPart) : fill.Into.Note != null ? Over(fill.Into.Note, fill.Text) : Write(fill.Text, fill.Into.At!, fill.Into.High);
                }
                catch (Exception e)
                {
                    how += $": {e.Message}";
                }
                log($"  title block: “{fill.Text}” {how}{(done ? "" : ", not taken")}");
                if (!done) left.Add($"“{fill.Text}”");
            }
            foreach (var note in plan.Notes)
            {
                if (drawing.CreateText2(note.Text, note.At[0] / Metre, (note.At[1] + plan.Sheet.Text) / Metre, 0, plan.Sheet.Text / Metre, 0) is INote made) PutText(made, note.At[0] / Metre, note.At[1] / Metre);
                else left.Add($"“{note.Text}”");
            }
            if (intoPart.Count > 0) notes.Add($"This sheet shows the part's own properties, so these were written into the part: {string.Join(", ", intoPart)}.");
            if (left.Count > 0) notes.Add($"Not written on the sheet: {string.Join(", ", left)}. Add it by hand.");
        }

        /// <summary>A property the title block follows. What the part has already is left alone.</summary>
        private bool Into(SheetFill fill, List<string> intoPart)
        {
            string name = fill.Into.Property!;
            bool ofPart = fill.Into.Of == "part";
            var all = (ofPart ? part : sheet).Extension.CustomPropertyManager[""];
            string Now()
            {
                string typed = "", shown = "";
                bool resolved = false;
                all.Get6(name, false, out typed, out shown, out resolved, out _);
                return shown ?? "";
            }
            if (Now() == fill.Text) return true;
            all.Add3(name, (int)swCustomInfoType_e.swCustomInfoText, fill.Text, (int)swCustomPropertyAddOption_e.swCustomPropertyReplaceValue);
            if (Now() != fill.Text) return false;
            if (ofPart) intoPart.Add(name);
            return true;
        }

        /// <summary>A note of the sheet itself is changed as somebody would by hand: in the sheet's own layer, and out of it again.</summary>
        private bool Over(string name, string text)
        {
            drawing.EditTemplate();
            try
            {
                var note = Sheets.Notes(drawing).Select(n => n.Note).FirstOrDefault(n => n.GetName() == name);
                return note != null && note.SetText(text) && note.GetText() == text;
            }
            finally { drawing.EditSheet(); }
        }

        /// <summary>`at`: the lower left corner. SolidWorks counts from the upper one.</summary>
        private bool Write(string text, double[] at, double high) =>
            drawing.CreateText2(text, at[0] / Metre, (at[1] + high) / Metre, 0, high / Metre, 0) is INote;

        // The thin lines through the middle

        /// <summary>SolidWorks may have drawn them by itself. A drawing without them is still right, so nothing is said when it won't.</summary>
        private void MiddleLines()
        {
            var ring = plan.Sizes.Where(s => s.What == "diameter").SelectMany(s => s.Ways).SelectMany(w => w.On).FirstOrDefault(p => p.Ring != null);
            var face = ring == null ? null : comfort.Ask<IFace2?>("which face a middle line goes through", null, () => (RingAt(ring.Ring!, ring.Radius, null)?.GetTwoAdjacentFaces2() as object[])?.OfType<IFace2>().FirstOrDefault(f => ((ISurface)f.GetSurface()).IsCylinder()));
            void Attempt(string key, Func<IView, bool> has, Func<IView, bool> make)
            {
                if (!views.TryGetValue(key, out var view)) return;
                try
                {
                    if (has(view)) return;
                    drawing.ActivateView(view.GetName2());
                    sheet.ClearSelection2(true);
                    log($"  middle line of the {key} view: {(make(view) ? "drawn" : "SolidWorks drew none")}");
                }
                catch (Exception e)
                {
                    log($"  (no middle line in the {key} view: {e.Message})");
                }
            }
            foreach (var key in new[] { "side", "over", "cut" })
                Attempt(key, v => v.GetFirstCenterLine() != null, v => face != null && v.SelectEntity(face, false) && drawing.InsertCenterLine2() != null);
            foreach (var key in new[] { "end", "start" })
                Attempt(key, v => { int size = 0; return v.GetCenterMarkCount2(ref size) > 0; }, v => v.AutoInsertCenterMarks2(
                    (int)swAutoInsertCenterMarkTypes_e.swAutoInsertCenterMarkType_Hole, (int)swCenterMarkConnectionLine_e.swCenterMark_ShowNoConnectLines,
                    false, false, true, 0, 0, true, true, 0));
        }
    }
}
