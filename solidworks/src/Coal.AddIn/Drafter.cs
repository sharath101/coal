using System;
using System.Collections.Generic;
using System.Linq;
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
        private readonly bool everyWay;
        private readonly IMathUtility maths;
        private readonly List<IEdge> edges;

        private IModelDoc2 sheet = null!;
        private IDrawingDoc drawing = null!;
        private readonly Dictionary<string, IView> views = new Dictionary<string, IView>();
        private readonly List<(DrawnSize Size, IDisplayDimension Shown)> placed = new List<(DrawnSize, IDisplayDimension)>();
        private readonly List<string> notes = new List<string>();
        /// <summary>The sizes that are not on the drawing, and those that are there only as words.</summary>
        private readonly HashSet<DrawnSize> refused = new HashSet<DrawnSize>(), written = new HashSet<DrawnSize>();

        /// <summary>`everyWay`: the self-test tries each way of every size, so that its log says what this SolidWorks takes.</summary>
        public Drafter(ISldWorks app, IModelDoc2 part, DrawingPlan plan, Action<string> log, bool everyWay = false)
        {
            this.app = app;
            this.part = part;
            this.plan = plan;
            this.log = log;
            this.everyWay = everyWay;
            maths = (IMathUtility)app.GetMathUtility();
            edges = ((((IPartDoc)part).GetBodies2((int)swBodyType_e.swSolidBody, false) as object[]) ?? Array.Empty<object>())
                .OfType<IBody2>().SelectMany(b => (b.GetEdges() as object[] ?? Array.Empty<object>()).OfType<IEdge>()).ToList();
        }

        /// <summary>The drawing, left open and not saved, and how many of its sizes SolidWorks took. One without a view is closed again.</summary>
        public (IModelDoc2 Drawing, int Sizes, IReadOnlyList<string> Notes) Make()
        {
            log($"=== Drawing of “{part.GetTitle()}”: {plan.Views.Length} views, {plan.Sizes.Length} sizes");
            using (new Unasked(app, (swUserPreferenceToggle_e.swAutomaticScaling3ViewDrawings, false)))
            {
                sheet = Blank.Drawing(app, log, plan.Sheet.Width / Metre, plan.Sheet.Height / Metre);
                drawing = (IDrawingDoc)sheet;
                try
                {
                    SetUp();
                    foreach (var view in plan.Views) Place(view);
                    sheet.EditRebuild3();
                    sheet.ViewZoomtofit2();
                    foreach (var size in plan.Sizes)
                        if (!Put(size)) refused.Add(size);
                    MiddleLines();
                    sheet.ClearSelection2(true);
                    sheet.EditRebuild3();
                    foreach (var (size, shown) in placed)
                        if (((IAnnotation)shown.GetAnnotation()).IsDangling()) refused.Add(size);
                    sheet.ViewZoomtofit2();
                }
                catch
                {
                    app.CloseDoc(sheet.GetTitle());
                    throw;
                }
            }
            int sizes = plan.Sizes.Length - refused.Count;
            log($"=== Drawn, with {sizes} of {plan.Sizes.Length} sizes");
            return (sheet, sizes, Notes());
        }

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
            // A plain sheet, with no frame, on which the view to the right shows the part from the right.
            drawing.SetupSheet5(((ISheet)drawing.GetCurrentSheet()).GetName(), (int)swDwgPaperSizes_e.swDwgPapersUserDefined, (int)swDwgTemplates_e.swDwgTemplateNone,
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
                _ => throw new DesignException("This add-in doesn't know that kind of view. It may need an update."),
            };
            if (made == null)
            {
                if (views.Count == 0) throw new DesignException("SolidWorks placed no view of the part. Has the part been saved?");
                notes.Add(v.Make.How == "cut" ? "SolidWorks made no cut through the part. Add it by hand." : "SolidWorks left one view out. Add it by hand.");
                return;
            }
            views[v.Key] = made;
            if (v.Make.Turned != 0) made.Angle = v.Make.Turned * Math.PI / 180;
            double scale = plan.Scale[0] / plan.Scale[1];
            if (Math.Abs(made.ScaleDecimal - scale) > 1e-9) made.ScaleRatio = new[] { plan.Scale[0], plan.Scale[1] };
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
            double k = Far / Metre * plan.Scale[0] / plan.Scale[1];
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
                        if (wrong == "" && made is IDisplayDimension shown) wrong = Reads(shown, size, way);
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
                        else written.Add(size);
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
                _ => throw new DesignException("This add-in doesn't know that kind of size. It may need an update."),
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
                if (!(pick.Line != null ? ByPlace(view, pick.Line, i > 0) : Itself(view, pick, i > 0))) return $"{pick} can't be selected";
                if (((ISelectionMgr)sheet.SelectionManager).GetSelectedObjectCount2(-1) != i + 1) return $"{pick} is what was selected before it";
            }
            return "";
        }

        /// <summary>The part's own edge or corner, selected in the view.</summary>
        private bool Itself(IView view, DrawnPick pick, bool more)
        {
            var own = pick.Ring != null ? RingAt(pick) : CornerAt(DrawnPick.Place(pick.Corner!));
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

        private IEdge? RingAt(DrawnPick pick) => edges.FirstOrDefault(e =>
        {
            var edge = SolidWorksCad.Edge(e);
            return Math.Abs(edge.Diameter / 2 - pick.Radius) < Same && edge.Diameter > 0 && edge.Middle.DistanceTo(DrawnPick.Place(pick.Ring!)) < Same;
        });

        private object? CornerAt(P3 place) => edges.SelectMany(e => new[] { e.GetStartVertex(), e.GetEndVertex() }).OfType<IVertex>().FirstOrDefault(v =>
        {
            var p = (double[])v.GetPoint();
            return new P3(p[0] * Metre, p[1] * Metre, p[2] * Metre).DistanceTo(place) < Same;
        });

        /// <summary>Holds a size to what COAL says it is. Empty when it reads that.</summary>
        private static string Reads(IDisplayDimension shown, DrawnSize size, DrawnWay way)
        {
            if (way.As == "radius" && shown.Diametric) shown.Diametric = false;
            double reads = ((IDimension)shown.GetDimension2(0)).SystemValue * Metre;
            return Math.Abs(reads - size.Value) < Same ? "" : $"it reads {reads:0.###}";
        }

        private static void Finish(IDisplayDimension shown, DrawnSize size, DrawnWay way)
        {
            const int Before = (int)swDimensionTextParts_e.swDimensionTextPrefix;
            string was = shown.GetText(Before) ?? "", text = was;
            // A round face seen from its side: SolidWorks may give it as a plain distance.
            if (size.What == "diameter" && text.IndexOf("DIAM", StringComparison.OrdinalIgnoreCase) < 0) text = "<MOD-DIAM>" + text;
            if (size.Count > 1) text = $"{size.Count} × {text}";
            if (text != was) shown.SetText(Before, text);
            ((IAnnotation)shown.GetAnnotation()).SetPosition2(way.At[0] / Metre, way.At[1] / Metre, 0);
        }

        /// <summary>The size as words on a line to its edge, for when SolidWorks measures no such thing.</summary>
        private object? Note(DrawnSize size, double x, double y)
        {
            if (!(sheet.InsertNote(size.Text) is INote note)) return null;
            var on = (IAnnotation)note.GetAnnotation();
            on.SetLeader3((int)swLeaderStyle_e.swSTRAIGHT, (int)swLeaderSide_e.swLS_SMART, true, false, false, false);
            // A note is placed by its upper left corner.
            on.SetPosition2(x - size.Text.Length * 0.0012, y + 0.0045, 0);
            return note;
        }

        private void Remove(object made)
        {
            sheet.ClearSelection2(true);
            var on = (IAnnotation)(made is INote note ? note.GetAnnotation() : ((IDisplayDimension)made).GetAnnotation());
            if (on.Select3(false, null)) sheet.EditDelete();
        }

        // The thin lines through the middle

        /// <summary>SolidWorks may have drawn them by itself. A drawing without them is still right, so nothing is said when it won't.</summary>
        private void MiddleLines()
        {
            var ring = plan.Sizes.Where(s => s.What == "diameter").SelectMany(s => s.Ways).SelectMany(w => w.On).FirstOrDefault(p => p.Ring != null);
            var face = ring == null ? null : (RingAt(ring)?.GetTwoAdjacentFaces2() as object[])?.OfType<IFace2>().FirstOrDefault(f => ((ISurface)f.GetSurface()).IsCylinder());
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
            foreach (var key in new[] { "side", "cut" })
                Attempt(key, v => v.GetFirstCenterLine() != null, v => face != null && v.SelectEntity(face, false) && drawing.InsertCenterLine2() != null);
            Attempt("end", v => { int size = 0; return v.GetCenterMarkCount2(ref size) > 0; }, v => v.AutoInsertCenterMarks2(
                (int)swAutoInsertCenterMarkTypes_e.swAutoInsertCenterMarkType_Hole, (int)swCenterMarkConnectionLine_e.swCenterMark_ShowNoConnectLines,
                false, false, true, 0, 0, true, true, 0));
        }
    }
}
