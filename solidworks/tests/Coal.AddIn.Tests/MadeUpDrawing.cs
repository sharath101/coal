using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Coal.Design;
using Newtonsoft.Json.Linq;
using SolidWorks.Interop.sldworks;
using SolidWorks.Interop.swconst;

namespace Coal.AddIn.Tests
{
    public interface AnyDrawing : ModelDoc2, DrawingDoc { }
    public interface AnyCorner : Vertex, Entity { }

    /// <summary>
    /// A finished part as COAL reads it (drawings.json): what its drawing is made of. A round one lies
    /// along X and is told by its profile, any other by the corners of its box.
    /// </summary>
    public sealed class MadeUpShape
    {
        /// <summary>One side of the profile: how far along and how far from the middle line, at its start, its middle and its end.</summary>
        public sealed record Side(bool Outside, P2 From, P2 Middle, P2 To)
        {
            public bool IsArc => Math.Abs((To.A - From.A) * (Middle.B - From.B) - (To.B - From.B) * (Middle.A - From.A)) > 1e-6;
        }

        public readonly P3 Middle;
        public readonly List<Side> Sides = new();
        public readonly List<(double At, double R)> Rings = new();
        public readonly List<P3> Corners;

        public MadeUpShape(JToken s)
        {
            P3 Place(JToken p) => new P3((double)p[0]!, (double)p[1]!, (double)p[2]!);
            P2 Spot(JToken p) => new P2((double)p[0]!, (double)p[1]!);
            P3 min = Place(s["min"]!), max = Place(s["max"]!);
            Middle = new P3((min.X + max.X) / 2, (min.Y + max.Y) / 2, (min.Z + max.Z) / 2);
            Corners = s["corners"]!.Select(Place).ToList();
            if (Corners.Count > 0) return;
            foreach (var f in s["rounds"]!) Sides.Add(new Side((bool)f["outside"]!, Spot(f["ends"]![0]!), Spot(f["middle"]!), Spot(f["ends"]![1]!)));
            foreach (var f in s["flats"]!)
            {
                double at = (double)f["at"]! * (double)f["looks"]![0]!;
                var radii = f["rings"]!.Select(r => (double)r["radius"]!).Append(f["rings"]!.Count() == 1 ? 0 : double.NaN).Where(r => !double.IsNaN(r)).OrderBy(r => r).ToList();
                Sides.Add(new Side(true, new P2(at, radii[0]), new P2(at, (radii[0] + radii[1]) / 2), new P2(at, radii[1])));
            }
            foreach (var e in Sides.SelectMany(x => new[] { x.From, x.To }).Where(e => e.B > 0))
                if (!Rings.Any(r => Math.Abs(r.At - e.A) + Math.Abs(r.R - e.B) < 1e-6)) Rings.Add((e.A, e.B));
        }
    }

    /// <summary>
    /// A drawing in the made-up SolidWorks: as strict as its parts. A size measures what is really
    /// selected in that view, a view is folded out to the side it is put on, and a cut goes along a
    /// line that is drawn in the view, through the middle of the part.
    /// </summary>
    public sealed class MadeUpDrawing
    {
        private readonly MadeUpSolidWorks sw;
        private readonly MadeUpShape shape;
        public readonly object Proxy;
        public readonly string Name;
        public string Path = "";
        public double Width, Height;
        public double[] Scale = { 1, 1 };
        public bool Plain;
        public readonly List<View> Views = new();
        public readonly List<Shown> Sizes = new();
        public readonly List<Words> Notes = new();
        private readonly List<object> selected = new();
        private readonly List<CutLine> lines = new();
        private View? active;

        public MadeUpDrawing(MadeUpSolidWorks sw, double width, double height)
        {
            this.sw = sw;
            shape = sw.Shape ?? throw Wrong("a drawing of a part the test gave no shape");
            Width = width;
            Height = height;
            Name = "Draw" + (sw.Drawings.Count + 1);
            Proxy = MadeUp.Of<AnyDrawing>(this);
        }

        private static Exception Wrong(string what) => MadeUpSolidWorks.Wrong(what);
        private bool Refuses(string call, View? view = null) => sw.Refuses.Contains(call) || (view != null && sw.Refuses.Contains($"{call} in {view.Kind}"));

        // ----- The document

        public int Kind() => (int)swDocumentTypes_e.swDocDRAWING;
        public string GetTitle() => (Path == "" ? Name : System.IO.Path.GetFileName(Path)) + " - Sheet1";
        public string GetPathName() => Path;
        public object? GetNext() => sw.After(Proxy);
        public ModelDocExtension Extension => MadeUp.Of<ModelDocExtension>(new More(this));
        public SketchManager SketchManager => MadeUp.Of<SketchManager>(new Drawer(this));
        public object SelectionManager => MadeUp.Of<SelectionMgr>(new Selection(this));
        public void ClearSelection2(bool all) => selected.Clear();
        public bool EditRebuild3() => true;
        public void ViewZoomtofit2() { }
        public bool Save3(int options, ref int errors, ref int warnings) { sw.Said.Add($"saved {GetTitle()}"); return true; }

        public void EditDelete()
        {
            if (selected.Count == 0) throw Wrong("nothing is selected to delete");
            foreach (var one in selected)
                if (!(one is Shown s ? Sizes.Remove(s) : one is Words w ? Notes.Remove(w) : one is CutLine l && lines.Remove(l))) throw Wrong($"deleting {one}");
            selected.Clear();
        }

        public bool SetupSheet5(string name, int paper, int template, double a, double b, bool firstAngle, string file, double width, double height, string from, bool remove)
        {
            if (name != "Sheet1" || paper != (int)swDwgPaperSizes_e.swDwgPapersUserDefined || firstAngle) throw Wrong("another sheet than was asked for");
            Plain = template == (int)swDwgTemplates_e.swDwgTemplateNone;
            (Width, Height, Scale) = (width, height, new[] { a, b });
            return true;
        }

        public object GetCurrentSheet() => MadeUp.Of<Sheet>(new Page(this));

        public sealed class Page
        {
            private readonly MadeUpDrawing d;
            public Page(MadeUpDrawing d) => this.d = d;
            public string GetName() => "Sheet1";
            public object GetProperties2() => new[] { 12.0, d.Plain ? 13 : 8, d.Scale[0], d.Scale[1], 0, d.Width, d.Height, 1 };
        }

        // ----- The views

        /// <summary>A line of a view: straight, or an arc through its middle. In metres on the sheet.</summary>
        internal sealed record Drawn(string Type, P2 From, P2 Middle, P2 To, MadeUpShape.Side? Side)
        {
            public double Off(double x, double y)
            {
                double best = double.MaxValue;
                // Close enough for a pick: the arc in short straight pieces.
                P2 At(double t) => Side?.IsArc == true
                    ? new P2((1 - t) * (1 - t) * From.A + 2 * t * (1 - t) * (2 * Middle.A - (From.A + To.A) / 2) + t * t * To.A, (1 - t) * (1 - t) * From.B + 2 * t * (1 - t) * (2 * Middle.B - (From.B + To.B) / 2) + t * t * To.B)
                    : new P2(From.A + t * (To.A - From.A), From.B + t * (To.B - From.B));
                for (int i = 0; i <= 400; i++) { var p = At(i / 400.0); best = Math.Min(best, Math.Sqrt((p.A - x) * (p.A - x) + (p.B - y) * (p.B - y))); }
                return best;
            }
        }

        public sealed class View
        {
            private readonly MadeUpDrawing d;
            public readonly string Kind, Name;
            public readonly View? Parent;
            private double[] right, up;
            private double angle, scale;
            /// <summary>Where the middle of the part is. SolidWorks counts another place as the middle of the view, a little to the right.</summary>
            private double x, y;
            private const double Beside = 0.0013;
            public bool Reversed;
            public int Lines, Marks;
            public readonly object Proxy;

            public View(MadeUpDrawing d, string kind, View? parent, double[] right, double[] up, double x, double y)
            {
                this.d = d; Kind = kind; Parent = parent; this.right = right; this.up = up;
                Name = (kind == "cut" ? "Section View" : "Drawing View") + (d.Views.Count + 1);
                // A view scales itself when SolidWorks is left to choose.
                scale = d.sw.Toggles[86] ? 0.37 : parent?.scale ?? d.Scale[0] / d.Scale[1];
                // It is put with that middle at the place asked for, unless it hangs level with its parent.
                (this.x, this.y) = (parent != null && x == parent.x ? x : x - Beside, y);
                Proxy = MadeUp.Of<SolidWorks.Interop.sldworks.View>(this);
            }

            public double[] Right => right;
            public double[] Up => up;
            public string GetName2() => Name;
            public double ScaleDecimal => scale;
            public object ScaleRatio { get => d.Scale; set => scale = ((double[])value)[0] / ((double[])value)[1]; }
            public double Angle
            {
                get => angle;
                set
                {
                    double by = (value - angle) * (d.Refuses("the way a view turns") ? -1 : 1), c = Math.Cos(by), s = Math.Sin(by);
                    var (r, u) = (right, up);
                    right = r.Select((v, i) => c * v - s * u[i]).ToArray();
                    up = r.Select((v, i) => s * v + c * u[i]).ToArray();
                    angle = value;
                }
            }
            public object Position
            {
                get => new[] { x + Beside, y };
                set
                {
                    var to = (double[])value;
                    // A view that hangs on another moves only along the line that keeps them level.
                    if (Parent == null || Parent.y == y) x = to[0] - Beside;
                    if (Parent == null || Parent.x == x) y = to[1];
                }
            }

            private static double Dot(P3 p, double[] way) => p.X * way[0] + p.Y * way[1] + p.Z * way[2];
            public P2 On(P3 p)
            {
                var m = d.shape.Middle;
                var from = new P3(p.X - m.X, p.Y - m.Y, p.Z - m.Z);
                return new P2(x + Dot(from, right) * scale / 1000, y + Dot(from, up) * scale / 1000);
            }

            public MathTransform ModelToViewTransform => MadeUp.Of<MathTransform>(new MadeUpSolidWorks.Way(p =>
            {
                var at = On(new P3(p[0] * 1000, p[1] * 1000, p[2] * 1000));
                return new[] { at.A, at.B, 0 };
            }, new double[3]));

            /// <summary>A view's own sketch counts in the part's size, from the part's own middle point.</summary>
            public object GetSketch() => MadeUp.Of<Sketch>(new OfView(this));
            public double[] InSketch(double[] p) { var o = On(default); return new[] { (p[0] - o.A) / scale, (p[1] - o.B) / scale, 0 }; }
            public sealed class OfView
            {
                private readonly View v;
                public OfView(View v) => this.v = v;
                public MathTransform ModelToSketchTransform => MadeUp.Of<MathTransform>(new MadeUpSolidWorks.Way(
                    p => v.d.Refuses("the view's own sketch") ? new double[3] : v.InSketch(p), new double[3]));
            }

            public object? GetSection() => Kind == "cut" ? MadeUp.Of<DrSection>(this) : null;
            public bool GetReversedCutDirection() => Reversed;
            public void SetReversedCutDirection(bool to) { if (to != Reversed) up = up.Select(v => -v).ToArray(); Reversed = to; }

            public string GetReferencedModelName() => d.sw.PartPath;
            public ModelDoc2 ReferencedDocument => (ModelDoc2)(object)d.sw.Part;
            public object? GetNextView() => d.Views.ElementAtOrDefault(d.Views.IndexOf(this) + 1)?.Proxy;

            /// <summary>Whether a round edge is seen from its side here: as a line across the part.</summary>
            public bool FromItsSide => Math.Abs(right[0]) > 0.999 || Math.Abs(up[0]) > 0.999;

            public bool SelectEntity(object entity, bool more)
            {
                if (d.Refuses("SelectEntity", this)) return false;
                object real = ((MadeUp)entity).Real;
                if (real is MadeUpSolidWorks.SomeEdge || real is MadeUpSolidWorks.Corner || real is MadeUpSolidWorks.RoundSurface) return d.Select(new Chosen(this, real, null), more);
                throw Wrong($"selecting {real} in a view");
            }
            public object? GetCorrespondingEntity(object entity) => null;

            internal IEnumerable<Drawn> Shows()
            {
                var s = d.shape;
                P3 In(double at, double r, double[] way) => new P3(at + r * way[0], r * way[1], r * way[2]);
                if (!FromItsSide || s.Sides.Count == 0) yield break;
                var across = Math.Abs(right[0]) > 0.999 ? up : right;
                foreach (int sign in new[] { 1, -1 })
                {
                    var way = across.Select(v => v * sign).ToArray();
                    // A cut makes edges of everything it goes through. From outside the sides of round faces are only outlines.
                    foreach (var side in s.Sides.Where(side => Kind == "cut" || (side.Outside && side.From.A != side.To.A)))
                        yield return new Drawn(Kind == "cut" ? "EDGE" : "SILHOUETTE", On(In(side.From.A, side.From.B, way)), On(In(side.Middle.A, side.Middle.B, way)), On(In(side.To.A, side.To.B, way)), side);
                }
                if (Kind != "cut")
                    foreach (var (at, r) in s.Rings.Where(r => s.Sides.Any(side => side.Outside && side.From.A != side.To.A && new[] { side.From, side.To }.Any(e => e.A == r.At && e.B == r.R))))
                        yield return new Drawn("EDGE", On(In(at, r, across)), On(In(at, 0, across)), On(In(at, -r, across)), null);
            }

            public object? GetFirstCenterLine() => Lines > 0 ? Proxy : null;
            public int GetCenterMarkCount2(ref int size) => Marks;
            public bool AutoInsertCenterMarks2(int type, int option, bool a, bool b, bool defaults, double size, double gap, bool extended, bool font, double turn) { Marks++; return true; }
        }

        public object GetFirstView() => MadeUp.Of<SolidWorks.Interop.sldworks.View>(new TheSheet(this));
        /// <summary>SolidWorks counts the sheet itself as the first view.</summary>
        public sealed class TheSheet
        {
            private readonly MadeUpDrawing d;
            public TheSheet(MadeUpDrawing d) => this.d = d;
            public object? GetNextView() => d.Views.FirstOrDefault()?.Proxy;
        }

        public bool ActivateView(string name) => (active = Views.SingleOrDefault(v => v.Name == name)) != null;

        private object Add(View view) { Views.Add(view); return view.Proxy; }
        private static double[] Not(double[] way) => way.Select(v => v == 0 ? 0 : -v).ToArray();
        private static double[] Out(View v) => new[] { v.Right[1] * v.Up[2] - v.Right[2] * v.Up[1], v.Right[2] * v.Up[0] - v.Right[0] * v.Up[2], v.Right[0] * v.Up[1] - v.Right[1] * v.Up[0] };

        public object? CreateDrawViewFromModelView3(string path, string name, double x, double y, double z)
        {
            if (path == "" || path != sw.PartPath || Refuses("CreateDrawViewFromModelView3")) return null;
            double s = Math.Sqrt(0.5), t = Math.Sqrt(1 / 6.0);
            var (right, up) = name switch
            {
                "*Front" => (new double[] { 1, 0, 0 }, new double[] { 0, 1, 0 }),
                "*Back" => (new double[] { -1, 0, 0 }, new double[] { 0, 1, 0 }),
                "*Right" => (new double[] { 0, 0, -1 }, new double[] { 0, 1, 0 }),
                "*Left" => (new double[] { 0, 0, 1 }, new double[] { 0, 1, 0 }),
                "*Top" => (new double[] { 1, 0, 0 }, new double[] { 0, 0, -1 }),
                "*Isometric" => (new[] { s, 0, -s }, new[] { -t, 2 * t, -t }),
                _ => throw Wrong($"there is no view called {name}"),
            };
            return Add(new View(this, "named", null, right, up, x, y));
        }

        /// <summary>The view on a side of another shows the part from that side: as on a sheet of the third angle.</summary>
        public object? CreateUnfoldedViewAt3(double x, double y, double z, bool loose)
        {
            if (selected.Count != 1 || !(selected[0] is View from)) throw Wrong("a view to fold out of must be selected");
            if (Refuses("CreateUnfoldedViewAt3")) return null;
            var at = from.On(shape.Middle);
            bool level = Math.Abs(x - at.A) > Math.Abs(y - at.B);
            var (right, up) = level
                ? (x > at.A ? Not(Out(from)) : Out(from), from.Up)
                : (from.Right, y > at.B ? Not(Out(from)) : Out(from));
            return Add(new View(this, "beside", from, right, up, level ? x : at.A, level ? at.B : y));
        }

        public object? CreateSectionViewAt5(double x, double y, double z, string letter, int options, object? left, double depth)
        {
            if (selected.Count != 1 || !(selected[0] is CutLine line)) throw Wrong("a cut needs the line it goes along");
            if (Refuses("CreateSectionViewAt5")) return null;
            var from = line.In;
            var middle = from.InSketch(new[] { from.On(shape.Middle).A, from.On(shape.Middle).B, 0 });
            // Not through the middle, or not from end to end: SolidWorks would cut something else, or nothing.
            if (Math.Abs(line.From.B - middle[1]) > 1e-7 || Math.Abs(line.To.B - middle[1]) > 1e-7) return null;
            double length = shape.Sides.Max(s => s.To.A) / 1000;
            if (Math.Max(line.From.A, line.To.A) - middle[0] < length / 2 || middle[0] - Math.Min(line.From.A, line.To.A) < length / 2) return null;
            if (letter != "A") throw Wrong($"a cut called {letter}");
            var at = from.On(shape.Middle);
            bool below = y < at.B;
            var view = new View(this, "cut", from, from.Right, below != Refuses("the way a cut looks") ? Out(from) : Not(Out(from)), at.A, y);
            return Add(view);
        }

        // ----- What is selected

        public sealed record Chosen(View In, object? Entity, object? Line);
        public sealed class CutLine
        {
            private readonly MadeUpDrawing d;
            public readonly View In;
            public readonly P2 From, To;
            public CutLine(MadeUpDrawing d, View view, P2 from, P2 to) { this.d = d; In = view; From = from; To = to; }
            public bool Select4(bool more, object? data) => d.Select(this, more);
        }

        private bool Select(object what, bool more)
        {
            if (!more) selected.Clear();
            // Selected once more is selected no more.
            if (selected.Contains(what)) { selected.Remove(what); return true; }
            selected.Add(what);
            return true;
        }

        private bool Nearest(double x, double y, double within, string type, bool more)
        {
            var near = Views.SelectMany(v => v.Shows().Where(l => l.Type == type).Select(l => (View: v, Line: l, Off: l.Off(x, y)))).Where(l => l.Off < within).OrderBy(l => l.Off).ToList();
            if (near.Count == 0 || Refuses("a pick by place", near[0].View)) return false;
            return Select(new Chosen(near[0].View, null, near[0].Line), more);
        }

        public sealed class Selection
        {
            private readonly MadeUpDrawing d;
            public Selection(MadeUpDrawing d) => this.d = d;
            public int GetSelectedObjectCount2(int mark) => d.selected.Count;
        }

        public sealed class More
        {
            private readonly MadeUpDrawing d;
            public More(MadeUpDrawing d) => this.d = d;
            public readonly Dictionary<int, object> Choices = new();
            public bool SetUserPreferenceToggle(int which, int option, bool on) => true;
            public bool SetUserPreferenceInteger(int which, int option, int to) => true;

            public bool SelectByID2(string name, string type, double x, double y, double z, bool more, int mark, object? callout, int option)
            {
                if (type == "DRAWINGVIEW") return d.Views.SingleOrDefault(v => v.Name == name) is View v && d.Select(v, more);
                if (name != "") throw Wrong($"selecting {name}, a {type}");
                return d.Nearest(x, y, 0.0005, type, more);
            }

            public bool SelectByRay(double x, double y, double z, double dx, double dy, double dz, double radius, int type, bool more, int mark, int option)
            {
                if (dx != 0 || dy != 0 || dz != -1 || type != (int)swSelectType_e.swSelEDGES) throw Wrong("a ray that is not straight down on an edge");
                return !d.Refuses("SelectByRay") && d.Nearest(x, y, radius, "EDGE", more);
            }

            public object? AddSpecificDimension(double x, double y, double z, int kind, ref int error)
            {
                var made = d.Refuses("AddSpecificDimension") ? null : d.Size((swDimensionType_e)kind, x, y);
                error = made == null ? (int)swAddSpecificDimension_e.swAddSpecificDimension_DimTypeMismatch : 0;
                return made;
            }

            public bool SaveAs(string path, int version, int options, object? data, ref int errors, ref int warnings)
            {
                d.sw.MustBeInFront(d.Proxy, path);
                File.WriteAllText(path, $"made-up {System.IO.Path.GetExtension(path)} of {d.Name}");
                if (path.EndsWith(".SLDDRW") && (options & (int)swSaveAsOptions_e.swSaveAsOptions_Copy) == 0) d.Path = path;
                return true;
            }
        }

        public sealed class Drawer
        {
            private readonly MadeUpDrawing d;
            private static bool exactly;
            public Drawer(MadeUpDrawing d) => this.d = d;
            public bool AddToDB { get => exactly; set => exactly = value; }
            public object CreateLine(double ax, double ay, double az, double bx, double by, double bz)
            {
                if (!exactly) throw Wrong("a line drawn while SolidWorks snaps");
                var line = new CutLine(d, d.active ?? throw Wrong("a line in no view"), new P2(ax, ay), new P2(bx, by));
                d.lines.Add(line);
                return MadeUp.Of<AnyLine>(line);
            }
        }

        // ----- The sizes

        public object? AddHorizontalDimension2(double x, double y, double z) => Older(swDimensionType_e.swHorLinearDimension, x, y);
        public object? AddVerticalDimension2(double x, double y, double z) => Older(swDimensionType_e.swVertLinearDimension, x, y);
        public object? AddDiameterDimension2(double x, double y, double z) => Older(swDimensionType_e.swDiameterDimension, x, y);
        public object? AddRadialDimension2(double x, double y, double z) => Older(swDimensionType_e.swRadialDimension, x, y);
        public object? AddChamferDim(double x, double y, double z) => Older(swDimensionType_e.swChamferDimension, x, y);
        private object? Older(swDimensionType_e kind, double x, double y) => Refuses("the older calls") ? null : Size(kind, x, y);

        private object? Size(swDimensionType_e kind, double x, double y)
        {
            if (sw.Toggles[10]) throw Wrong("a size that asks the designer something");
            var picks = selected.Cast<Chosen>().ToList();
            if (picks.Count == 0) throw Wrong("a size of nothing");
            if (picks.Any(p => p.In != picks[0].In) || active != picks[0].In) throw Wrong("a size in another view than the one that is active");
            selected.Clear();
            var measured = Refuses(kind.ToString()) ? null : Measured(kind, picks);
            if (measured == null) return null;
            var made = new Shown(this, picks[0].In, kind, sw.Misreads(measured.Value), x, y);
            Sizes.Add(made);
            return made.Proxy;
        }

        /// <summary>What the selected things are apart, or how large they are, in metres of the part.</summary>
        private double? Measured(swDimensionType_e kind, List<Chosen> picks)
        {
            var view = picks[0].In;
            double k = Scale[0] / Scale[1];
            double? Along(Chosen p, int axis)
            {
                double Of(P2 q) => axis == 0 ? q.A : q.B;
                if (p.Line is Drawn l) return Math.Abs(Of(l.From) - Of(l.To)) < 1e-9 ? Of(l.From) : (double?)null;
                // A round edge seen from its side lies at one place along the part, and at none across it.
                if (p.Entity is MadeUpSolidWorks.SomeEdge ring) return Math.Abs((axis == 0 ? view.Right : view.Up)[0]) > 0.999 ? Of(view.On(ring.Middle)) : (double?)null;
                return Of(view.On(((MadeUpSolidWorks.Corner)p.Entity!).At));
            }
            var edge = picks[0].Entity as MadeUpSolidWorks.SomeEdge;
            switch (kind)
            {
                case swDimensionType_e.swHorLinearDimension:
                case swDimensionType_e.swVertLinearDimension:
                    int axis = kind == swDimensionType_e.swHorLinearDimension ? 0 : 1;
                    if (picks.Count == 1) return edge != null && view.FromItsSide && Along(picks[0], axis) == null ? edge.Diameter / 1000 : (double?)null;
                    return Along(picks[0], axis) is double a && Along(picks[1], axis) is double b ? Math.Abs(a - b) / k : (double?)null;
                case swDimensionType_e.swDiameterDimension:
                    return picks.Count == 1 && edge != null && !view.FromItsSide ? edge.Diameter / 1000 : (double?)null;
                case swDimensionType_e.swRadialDimension:
                    return picks.Count == 1 && picks[0].Line is Drawn { Side: { IsArc: true } side } ? Math.Abs(side.To.A - side.From.A) / 1000 : (double?)null;
                case swDimensionType_e.swChamferDimension:
                    return picks.Count == 2 && picks[0].Line is Drawn { Side: { } slanted } && picks[1].Line is Drawn { Side: { } wall } && slanted.From.A != slanted.To.A && slanted.From.B != slanted.To.B && wall.From.A == wall.To.A
                        ? Math.Abs(slanted.To.A - slanted.From.A) / 1000 : (double?)null;
                default:
                    throw Wrong($"a size of kind {kind}");
            }
        }

        public sealed class Shown
        {
            private readonly MadeUpDrawing d;
            public readonly View In;
            public readonly swDimensionType_e Is;
            public readonly double Reads;
            public double X, Y;
            public string Before = "";
            public readonly object Proxy;
            public Shown(MadeUpDrawing d, View view, swDimensionType_e kind, double reads, double x, double y)
            {
                this.d = d; In = view; Is = kind; Reads = reads; X = x; Y = y;
                Proxy = MadeUp.Of<DisplayDimension>(this);
            }
            public Dimension GetDimension2(int index) => MadeUp.Of<Dimension>(this);
            public double SystemValue => Reads;
            public bool Diametric { get; set; }
            public string GetText(int part) => Before;
            public void SetText(int part, string text) { if (part != (int)swDimensionTextParts_e.swDimensionTextPrefix) throw Wrong("words in place of the number"); Before = text; }
            public object GetAnnotation() => MadeUp.Of<Annotation>(this);
            public bool SetPosition2(double x, double y, double z) { (X, Y) = (x, y); return true; }
            public bool IsDangling() => d.sw.Refuses.Contains("what sizes hang on");
            public bool Select3(bool more, object? data) => d.Select(this, more);
        }

        /// <summary>Words with a line to what was selected.</summary>
        public sealed class Words
        {
            private readonly MadeUpDrawing d;
            public readonly string Text;
            public Words(MadeUpDrawing d, string text) { this.d = d; Text = text; }
            public object GetAnnotation() => MadeUp.Of<Annotation>(this);
            public int SetLeader3(int style, int side, bool arrow, bool square, bool round, bool dashed) => 0;
            public bool SetPosition2(double x, double y, double z) => true;
            public bool Select3(bool more, object? data) => d.Select(this, more);
        }

        public object? InsertNote(string text)
        {
            if (selected.Count != 1 || !(selected[0] is Chosen)) throw Wrong("words on nothing");
            selected.Clear();
            if (Refuses("InsertNote")) return null;
            var words = new Words(this, text);
            Notes.Add(words);
            return MadeUp.Of<Note>(words);
        }

        public object? InsertCenterLine2()
        {
            if (selected.Count != 1 || !(selected[0] is Chosen { Entity: MadeUpSolidWorks.RoundSurface } on)) throw Wrong("a middle line of nothing round");
            on.In.Lines++;
            return on.In.Proxy;
        }
    }
}
