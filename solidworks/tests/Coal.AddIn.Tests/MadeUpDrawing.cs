using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Coal.Design;
using Newtonsoft.Json.Linq;
using static Coal.AddIn.Tests.MadeUpShape;
using SolidWorks.Interop.sldworks;
using SolidWorks.Interop.swconst;

namespace Coal.AddIn.Tests
{
    public interface AnyDrawing : ModelDoc2, DrawingDoc { }
    public interface AnyCorner : Vertex, Entity { }

    /// <summary>
    /// A drawing in the made-up SolidWorks: as strict as its parts. A size measures what is really
    /// selected in that view, and nothing that is hidden there can be; a view is folded out to the side
    /// it is put on; a cut goes along a line that is drawn in the view, through the middle of the part;
    /// and what is printed on a company's sheet is changed only in the sheet's own layer.
    /// </summary>
    public sealed class MadeUpDrawing : IMayBeGone
    {
        private readonly MadeUpSolidWorks sw;
        bool IMayBeGone.IsGone => !sw.Windows.Contains(Proxy);
        private readonly MadeUpShape? shapeOf;
        private MadeUpShape shape => shapeOf ?? throw Wrong("a drawing of a part the test gave no shape");
        /// <summary>The company's sheet it was started from, if it was.</summary>
        private readonly JToken? form;
        public readonly object Proxy;
        public readonly string Name;
        public string Path = "";
        public double Width, Height;
        public double[] Scale = { 1, 1 };
        public bool Plain;
        public readonly List<View> Views = new();
        public readonly List<Shown> Sizes = new();
        public readonly List<Words> Notes = new();
        /// <summary>What was written on the sheet itself: the title block, and what the critical marks mean.</summary>
        public readonly List<Words> Written = new();
        public readonly List<Printed> OnSheet = new();
        public readonly Dictionary<string, string> Properties = new();
        /// <summary>Whether the sheet's own layer is open.</summary>
        public bool InTemplate;
        private readonly List<object> selected = new();
        private readonly List<CutLine> lines = new();
        private View? active;

        public MadeUpDrawing(MadeUpSolidWorks sw, double width, double height, JToken? form = null)
        {
            this.sw = sw;
            this.form = form;
            shapeOf = sw.Shape;
            Width = form == null ? width : (double)form["width"]! / 1000;
            Height = form == null ? height : (double)form["height"]! / 1000;
            var words = (form?["words"] ?? new JArray()).ToList();
            for (int i = 0; i < words.Count; i++) OnSheet.Add(new Printed(this, words[i], i >= words.Count - 6));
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
            if (form != null) throw Wrong("a company's sheet is set up anew");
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
            public object GetProperties2() => new[] { 12.0, d.Plain ? 13 : 8, d.Scale[0], d.Scale[1], d.Refuses("the third angle") ? 1 : 0, d.Width, d.Height, 1 };
            public bool SetScale(double a, double b, bool moves, bool grows) { d.Scale = new[] { a, b }; return true; }
            public bool SheetFormatVisible { get; set; } = true;
            public Sketch? GetTemplateSketch() => d.form == null ? null : MadeUp.Of<Sketch>(new Lines(d));
        }

        /// <summary>The lines printed on a company's sheet: the first ones as a block, with the last notes in it, which was drawn elsewhere and put here larger.</summary>
        public sealed class Lines
        {
            private readonly MadeUpDrawing d;
            private readonly List<double[]> all;
            private const int InBlock = 4;
            public Lines(MadeUpDrawing d)
            {
                this.d = d;
                all = d.form!["lines"]!.Select(l => l.Select(v => (double)v / 1000).ToArray()).ToList();
            }
            /// <summary>A place of the sheet where the block was drawn: half as large and a quarter turned, round a corner of its own.</summary>
            internal static (double X, double Y) Inside(double x, double y) => ((y - 0.02) / 2, -(x - 0.03) / 2);
            private static object Line(double[] l) => MadeUp.Of<AnyLine>(new Printed4(l));
            public object GetSketchSegments() => all.Skip(InBlock).Select(Line).ToArray();
            public object GetSketchBlockInstances() => new object[] { MadeUp.Of<SketchBlockInstance>(new Block(d, all.Take(InBlock).ToList())) };
            public sealed class Block
            {
                private readonly MadeUpDrawing d;
                private readonly List<double[]> lines;
                public Block(MadeUpDrawing d, List<double[]> lines) { this.d = d; this.lines = lines; }
                public object GetNotes() => d.OnSheet.Where(n => n.InBlock).Select(n => (object)MadeUp.Of<Note>(n)).ToArray();
                public SketchBlockDefinition Definition => MadeUp.Of<SketchBlockDefinition>(this);
                public Sketch GetSketch() => MadeUp.Of<Sketch>(this);
                public object GetSketchSegments() => lines.Select(l => (From: Inside(l[0], l[1]), To: Inside(l[2], l[3]))).Select(l => Line(new[] { l.From.X, l.From.Y, l.To.X, l.To.Y })).ToArray();
                public MathTransform BlockToSketchTransform => MadeUp.Of<MathTransform>(this);
                public object ArrayData => new[] { 0.0, 1, 0, -1, 0, 0, 0, 0, 1, 0.03, 0.02, 0, 2, 0, 0, 0 };
            }
            public sealed class Printed4
            {
                private readonly double[] l;
                public Printed4(double[] l) => this.l = l;
                public int Kind() => (int)swSketchSegments_e.swSketchLINE;
                public bool ConstructionGeometry => false;
                public object GetStartPoint2() => MadeUp.Of<SketchPoint>(new Spot(l[0], l[1]));
                public object GetEndPoint2() => MadeUp.Of<SketchPoint>(new Spot(l[2], l[3]));
            }
            public sealed class Spot { public double X { get; } public double Y { get; } public Spot(double x, double y) { X = x; Y = y; } }
        }

        /// <summary>A table on the sheet, placed by the corner it hangs from. In metres.</summary>
        public sealed class Table
        {
            private readonly double[] at, columns, rows;
            public int AnchorType { get; }
            public bool TitleVisible { get; }
            public Table(double[] at, int corner, double[] columns, double[] rows, bool titled = false) => (this.at, AnchorType, this.columns, this.rows, TitleVisible) = (at, corner, columns, rows, titled);
            public int ColumnCount => columns.Length;
            public int RowCount => rows.Length;
            public double GetColumnWidth(int i) => columns[i];
            public double GetRowHeight(int i) => rows[i];
            public Annotation GetAnnotation() => MadeUp.Of<Annotation>(this);
            public object GetPosition() => new[] { at[0], at[1], 0 };
        }

        /// <summary>A note of the sheet itself. One that follows a property shows what that says now.</summary>
        public sealed class Printed
        {
            private readonly MadeUpDrawing d;
            private readonly string id, linked;
            private readonly double[] box;
            private string text;
            public readonly bool InBlock;
            public Printed(MadeUpDrawing d, JToken w, bool inBlock)
            {
                this.d = d;
                InBlock = inBlock;
                (id, text, linked) = ((string)w["id"]!, (string)w["text"]!, (string)w["linked"]!);
                box = w["box"]!.Select(v => (double)v / 1000).ToArray();
            }
            public string GetName() => id;
            public string PropertyLinkedText => linked;
            public string GetText()
            {
                foreach (var (start, of) in new[] { ("$PRPSHEET:\"", d.sw.Properties), ("$PRP:\"", d.Properties) })
                    if (linked.StartsWith(start)) return of.TryGetValue(linked.Substring(start.Length).TrimEnd('"'), out var v) ? v : text;
                return text;
            }
            public object GetExtent()
            {
                if (!InBlock) return new[] { box[0], box[1], 0, box[2], box[3], 0 };
                var (p, q) = (Lines.Inside(box[0], box[1]), Lines.Inside(box[2], box[3]));
                return new[] { p.X, p.Y, 0, q.X, q.Y, 0 };
            }
            public bool SetText(string to)
            {
                if (!d.InTemplate) throw Wrong("a note of the sheet is changed outside the sheet's own layer");
                if (d.Refuses("SetText")) return false;
                text = to;
                return true;
            }
        }

        public void EditTemplate() => InTemplate = true;
        public void EditSheet() => InTemplate = false;

        public object? CreateText2(string text, double x, double y, double z, double high, double turn)
        {
            if (InTemplate) throw Wrong("words written into the company's own sheet");
            if (Refuses("CreateText2")) return null;
            var words = new Words(this, text, high) { X = x, Y = y };
            Written.Add(words);
            return MadeUp.Of<Note>(words);
        }

        // ----- The views

        /// <summary>A line of a view: straight, or part of a circle. In metres on the sheet.</summary>
        internal sealed record Drawn(string Type, P2 From, P2 By, P2 To, P2? Centre, double R)
        {
            private static double Far(P2 p, double x, double y) => Math.Sqrt((p.A - x) * (p.A - x) + (p.B - y) * (p.B - y));
            public double Off(double x, double y)
            {
                if (Centre is not P2 c)
                {
                    double u = To.A - From.A, v = To.B - From.B, l = u * u + v * v;
                    double t = l < 1e-18 ? 0 : Math.Clamp(((x - From.A) * u + (y - From.B) * v) / l, 0, 1);
                    return Far(new P2(From.A + t * u, From.B + t * v), x, y);
                }
                double TurnOf(P2 p) { double a = Math.Atan2(p.B - c.B, p.A - c.A) - Math.Atan2(From.B - c.B, From.A - c.A); return a < -1e-9 ? a + 2 * Math.PI : Math.Max(a, 0); }
                bool whole = Far(From, To.A, To.B) < 1e-6, ahead = TurnOf(By) <= TurnOf(To);
                double at = TurnOf(new P2(x, y)), end = TurnOf(To);
                bool within = whole || (ahead ? at <= end + 1e-6 : at >= end - 1e-6);
                return within ? Math.Abs(Far(c, x, y) - R) : Math.Min(Far(From, x, y), Far(To, x, y));
            }
        }

        public sealed class View
        {
            private readonly MadeUpDrawing d;
            public readonly string Kind, Name;
            public readonly View? Parent;
            private double[] right, up;
            public int Mode = -1;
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
            public P3 ToRight => new P3(right[0], right[1], right[2]);
            public P3 ToTop => new P3(up[0], up[1], up[2]);
            public P3 ToViewer => Cross(ToRight, ToTop);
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

            private static double Share(P3 p, double[] way) => p.X * way[0] + p.Y * way[1] + p.Z * way[2];
            public P2 On(P3 p)
            {
                var m = d.shape.Middle;
                var from = new P3(p.X - m.X, p.Y - m.Y, p.Z - m.Z);
                return new P2(x + Share(from, right) * scale / 1000, y + Share(from, up) * scale / 1000);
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

            public object? GetCorrespondingEntity(object entity) => null;
            public bool SetDisplayMode4(bool parents, int mode, bool faceted, bool edges, bool threads) { Mode = mode; return true; }

            public bool SelectEntity(object entity, bool more)
            {
                if (d.Refuses("SelectEntity", this)) return false;
                object real = ((MadeUp)entity).Real;
                bool Any(params P3[] places) => places.Any(p => { var at = On(p); return IsSeen(at.A, at.B); });
                bool there = real switch
                {
                    MadeUpSolidWorks.SomeEdge e when e.Ring != null => Any(new[] { ToRight, ToTop, Times(ToRight, -1), Times(ToTop, -1), Minus(e.Ring.By, e.Ring.Middle) }
                        .Select(way => e.Ring.Nearest(Plus(e.Ring.Middle, Times(way, e.Ring.R)))).ToArray()),
                    MadeUpSolidWorks.Corner c => Any(c.At),
                    MadeUpSolidWorks.RoundSurface => true,
                    _ => throw Wrong($"selecting {real} in a view"),
                };
                return there && d.Select(new Chosen(this, real, null), more);
            }

            /// <summary>Whether a line is seen at a place of the sheet, by COAL's own look at the part from this side.</summary>
            internal bool IsSeen(double x, double y)
            {
                var own = d.shape.Views.FirstOrDefault(v => v.Cut == (Kind == "cut") && Dot(Cross(v.Right, v.Up), ToViewer) > 1 - 1e-6);
                if (own == null) return d.shape.Views.Count == 0;
                // Back from the sheet to the part, and from there to the way that look lies.
                var o = On(default);
                var p = Plus(Times(ToRight, (x - o.A) * 1000 / scale), Times(ToTop, (y - o.B) * 1000 / scale));
                double u = Dot(p, own.Right), v2 = Dot(p, own.Up), close = 2e-3 * Length(Minus(d.shape.Max, d.shape.Min)) + 0.02;
                return own.Lines.Any(line => line.Zip(line.Skip(1).DefaultIfEmpty(line[0])).Any(e => new Drawn("", e.First, e.First, e.Second, null, 0).Off(u, v2) < close));
            }

            internal IEnumerable<Drawn> Shows()
            {
                var (s, k, viewer) = (d.shape, scale / 1000, ToViewer);
                Drawn Line(string type, P3 a, P3 b) => new Drawn(type, On(a), On(a), On(b), null, 0);
                bool Facing(P3 along) => Math.Abs(Dot(along, viewer)) > 1 - 1e-6;
                bool FromSide(P3 along) => Math.Abs(Dot(along, viewer)) < 1e-6;
                foreach (var l in s.Lines) yield return Line("EDGE", l.From, l.To);
                foreach (var r in s.Rings)
                {
                    if (Facing(r.Along)) yield return new Drawn("EDGE", On(r.From), On(r.By), On(r.To), On(r.Middle), r.R * k);
                    else if (FromSide(r.Along) && r.Whole)
                    {
                        var way = Times(Cross(r.Along, viewer), r.R);
                        yield return Line("EDGE", Plus(r.Middle, way), Minus(r.Middle, way));
                    }
                    else if (FromSide(r.Along)) yield return Line("EDGE", r.From, r.To);
                }
                // Along itself a hole looks round, also where it goes into a shaft.
                foreach (var m in s.Mouths.Where(m => Facing(m.Along)))
                {
                    var (c, way) = (On(m.Foot), Plus(m.Foot, Times(ToRight, m.Middle.B)));
                    yield return new Drawn("EDGE", On(way), On(way), On(way), c, m.Middle.B * k);
                }
                // The sides of round faces. A cut makes edges of everything it goes through.
                foreach (var f in s.Faces.Where(f => FromSide(f.Along) && (f.Outside || Kind == "cut")))
                {
                    string type = Kind == "cut" ? "EDGE" : "SILHOUETTE";
                    foreach (int sign in new[] { 1, -1 })
                    {
                        var way = Times(Cross(f.Along, viewer), sign);
                        if (!f.IsArc) { yield return Line(type, f.At(f.From, way), f.At(f.To, way)); continue; }
                        // The circle through its profile.
                        double x1 = f.Middle.A - f.From.A, y1 = f.Middle.B - f.From.B, x2 = f.To.A - f.From.A, y2 = f.To.B - f.From.B, n = 2 * (x1 * y2 - y1 * x2);
                        double p = x1 * x1 + y1 * y1, q = x2 * x2 + y2 * y2, cx = (y2 * p - y1 * q) / n, cy = (x1 * q - x2 * p) / n;
                        yield return new Drawn(type, On(f.At(f.From, way)), On(f.At(f.Middle, way)), On(f.At(f.To, way)), On(f.At(new P2(f.From.A + cx, f.From.B + cy), way)), Math.Sqrt(cx * cx + cy * cy) * k);
                    }
                }
                if (Kind != "cut") yield break;
                foreach (var (middle, looks, radii) in s.Walls.Where(w => FromSide(w.Looks)))
                {
                    var edges = radii.Length % 2 == 1 ? new[] { 0.0 }.Concat(radii).ToArray() : radii;
                    for (int i = 0; i + 1 < edges.Length; i += 2)
                        foreach (int sign in new[] { 1, -1 })
                        {
                            var way = Times(Cross(looks, viewer), sign);
                            yield return Line("EDGE", Plus(middle, Times(way, edges[i])), Plus(middle, Times(way, edges[i + 1])));
                        }
                }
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
            public object GetNotes() => d.OnSheet.Where(n => !n.InBlock).Select(n => (object)MadeUp.Of<Note>(n)).ToArray();
            public object? GetTableAnnotations() => d.form == null || d.sw.Tables.Count == 0 ? null : d.sw.Tables.Select(t => (object)MadeUp.Of<TableAnnotation>(t)).ToArray();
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
                "*Bottom" => (new double[] { 1, 0, 0 }, new double[] { 0, 0, 1 }),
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
            double length = Math.Abs(Dot(Minus(shape.Max, shape.Min), from.ToRight)) / 1000;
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
            // What lies behind something else is not there to be selected.
            var near = Views.SelectMany(v => v.Shows().Where(l => l.Type == type).Select(l => (View: v, Line: l, Off: l.Off(x, y)))).Where(l => l.Off < within && l.View.IsSeen(x, y)).OrderBy(l => l.Off).ToList();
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
            public TextFormat GetUserPreferenceTextFormat(int which, int option) => MadeUp.Of<TextFormat>(this);
            public double CharHeight => (double)(d.form?["text"] ?? 3.5) / 1000;
            public CustomPropertyManager get_CustomPropertyManager(string configuration) => MadeUp.Of<CustomPropertyManager>(new MadeUpSolidWorks.Facts(d.Properties));

            public bool SelectByID2(string name, string type, double x, double y, double z, bool more, int mark, object? callout, int option)
            {
                MadeUpSolidWorks.MustBeKind(type);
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

        /// <summary>Whether lines go exactly where they are drawn. Each drawing has its own: tests run side by side.</summary>
        private bool exactly;

        public sealed class Drawer
        {
            private readonly MadeUpDrawing d;
            public Drawer(MadeUpDrawing d) => this.d = d;
            public bool AddToDB { get => d.exactly; set => d.exactly = value; }
            public object CreateLine(double ax, double ay, double az, double bx, double by, double bz)
            {
                if (!d.exactly) throw Wrong("a line drawn while SolidWorks snaps");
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
            var made = new Shown(this, picks, kind, x, y);
            if (Refuses(kind.ToString()) || made.Measured() == null) return null;
            Sizes.Add(made);
            return made.Proxy;
        }

        public sealed class Shown
        {
            private readonly MadeUpDrawing d;
            private readonly List<Chosen> picks;
            /// <summary>What of an arc is measured to. SolidWorks starts with its middle.</summary>
            private readonly swArcEndCondition_e[] ends = { swArcEndCondition_e.swArcEndConditionCenter, swArcEndCondition_e.swArcEndConditionCenter };
            public readonly View In;
            public readonly swDimensionType_e Is;
            public double X, Y;
            public string Before = "", Behind = "";
            public int Places = -1;
            public readonly Allowed Tolerates;
            public readonly object Proxy;
            public Shown(MadeUpDrawing d, List<Chosen> picks, swDimensionType_e kind, double x, double y)
            {
                this.d = d; this.picks = picks; In = picks[0].In; Is = kind; X = x; Y = y;
                Tolerates = new Allowed(d);
                Diametric = kind == swDimensionType_e.swDiameterDimension;
                Proxy = MadeUp.Of<DisplayDimension>(this);
            }

            public double Reads => d.sw.Misreads(Measured()!.Value);

            private static bool Facing(View view, Ring ring) => Math.Abs(Dot(ring.Along, view.ToViewer)) > 1 - 1e-6;

            /// <summary>Where one of the two things is along an axis of the sheet; null when it has no one place there.</summary>
            private double? Along(int i, int axis)
            {
                double Of(P2 q) => axis == 0 ? q.A : q.B;
                double Arc(int n, P2 centre, double r)
                {
                    if (ends[n] == swArcEndCondition_e.swArcEndConditionCenter) return Of(centre);
                    // The side of it that is nearer to the other thing, or further from it.
                    double towards = Math.Sign(Middle(1 - n, axis) - Of(centre));
                    return Of(centre) + (ends[n] == swArcEndCondition_e.swArcEndConditionMin ? 1 : -1) * towards * r;
                }
                var p = picks[i];
                if (p.Line is Drawn l) return l.Centre is P2 c ? Arc(i, c, l.R) : Math.Abs(Of(l.From) - Of(l.To)) < 1e-9 ? Of(l.From) : (double?)null;
                if (p.Entity is MadeUpSolidWorks.SomeEdge { Ring: { } ring })
                {
                    if (Facing(In, ring)) return Arc(i, In.On(ring.Middle), ring.R * In.ScaleDecimal / 1000);
                    // Seen from its side it lies at one place along its own line, and at none across it.
                    return Math.Abs(Dot(ring.Along, axis == 0 ? In.ToRight : In.ToTop)) > 0.999 ? Of(In.On(ring.Middle)) : (double?)null;
                }
                return Of(In.On(((MadeUpSolidWorks.Corner)p.Entity!).At));
            }
            private double Middle(int i, int axis)
            {
                var p = picks[i];
                var at = p.Line is Drawn l ? l.Centre ?? l.From : p.Entity is MadeUpSolidWorks.SomeEdge { Ring: { } r } ? In.On(r.Middle) : In.On(((MadeUpSolidWorks.Corner)p.Entity!).At);
                return axis == 0 ? at.A : at.B;
            }

            /// <summary>What the selected things are apart, or how large they are, in metres of the part.</summary>
            internal double? Measured()
            {
                double k = In.ScaleDecimal;
                var ring = (picks[0].Entity as MadeUpSolidWorks.SomeEdge)?.Ring;
                switch (Is)
                {
                    case swDimensionType_e.swHorLinearDimension:
                    case swDimensionType_e.swVertLinearDimension:
                        int axis = Is == swDimensionType_e.swHorLinearDimension ? 0 : 1;
                        // One whole round edge, seen from its side: how wide it is.
                        if (picks.Count == 1) return ring is { Whole: true } && !Facing(In, ring) && Along(0, axis) == null ? 2 * ring.R / 1000 : (double?)null;
                        return Along(0, axis) is double a && Along(1, axis) is double b ? Math.Abs(a - b) / k : (double?)null;
                    case swDimensionType_e.swDiameterDimension:
                    case swDimensionType_e.swRadialDimension:
                        if (picks.Count != 1) return null;
                        double? r = ring != null ? (Facing(In, ring) ? ring.R / 1000 : (double?)null) : picks[0].Line is Drawn { Centre: not null } arc ? arc.R / k : (double?)null;
                        return Is == swDimensionType_e.swDiameterDimension ? 2 * r : r;
                    case swDimensionType_e.swChamferDimension:
                        if (picks.Count != 2 || picks[0].Line is not Drawn { Centre: null } slanted || picks[1].Line is not Drawn { Centre: null } wall) return null;
                        double du = Math.Abs(slanted.To.A - slanted.From.A), dv = Math.Abs(slanted.To.B - slanted.From.B);
                        if (du < 1e-9 || dv < 1e-9) return null;
                        return Math.Abs(wall.From.A - wall.To.A) < 1e-9 ? du / k : Math.Abs(wall.From.B - wall.To.B) < 1e-9 ? dv / k : (double?)null;
                    default:
                        throw Wrong($"a size of kind {Is}");
                }
            }

            public Dimension GetDimension2(int index) => MadeUp.Of<Dimension>(this);
            public double SystemValue => Reads;
            public int SetArcEndCondition(int index, int condition)
            {
                var p = picks.ElementAtOrDefault(index - 1);
                bool isArc = p != null && (p.Line is Drawn { Centre: not null } || (p.Entity is MadeUpSolidWorks.SomeEdge { Ring: { } r } && Facing(In, r)));
                if (!isArc) return 1;
                if (!d.Refuses("the side of an arc that is meant") || condition != (int)swArcEndCondition_e.swArcEndConditionMin) ends[index - 1] = (swArcEndCondition_e)condition;
                return 0;
            }
            public DimensionTolerance Tolerance => MadeUp.Of<DimensionTolerance>(Tolerates);
            public bool Diametric { get; set; }
            public int SetPrecision3(int places, int dual, int tolerance, int dualTolerance) { Places = places; return 0; }
            public string GetText(int part) => part == (int)swDimensionTextParts_e.swDimensionTextSuffix ? Behind : Before;
            public void SetText(int part, string text)
            {
                if (part == (int)swDimensionTextParts_e.swDimensionTextPrefix) Before = text;
                else if (part == (int)swDimensionTextParts_e.swDimensionTextSuffix) Behind = text;
                else throw Wrong("words in place of the number");
            }
            public object GetAnnotation() => MadeUp.Of<Annotation>(this);
            public bool SetPosition2(double x, double y, double z) { (X, Y) = (x, y); return true; }
            public bool IsDangling() => d.sw.Refuses.Contains("what sizes hang on");
            public bool Select3(bool more, object? data) => d.Select(this, more);
        }

        /// <summary>How far a size may be off, in metres. One that is the same both ways is told by its upper value.</summary>
        public sealed class Allowed
        {
            private readonly MadeUpDrawing d;
            public double Upper, Lower;
            public Allowed(MadeUpDrawing d) => this.d = d;
            public int Type { get; set; }
            public bool SetValues2(double min, double max, int which, object? names)
            {
                if (Type == (int)swTolType_e.swTolNONE) throw Wrong("a tolerance of no kind");
                if (!d.Refuses("tolerances")) (Lower, Upper) = (min, max);
                return true;
            }
            public int GetMaxValue2(out double value) { value = Upper; return 0; }
            public int GetMinValue2(out double value) { value = Lower; return 0; }
        }

        /// <summary>Words with a line to what was selected.</summary>
        public sealed class Words
        {
            private readonly MadeUpDrawing d;
            public readonly string Text;
            /// <summary>Its upper left corner, and how high it is.</summary>
            public double X, Y;
            public readonly double High;
            public Words(MadeUpDrawing d, string text, double high = 0.0035) { this.d = d; Text = text; High = high; }
            public string GetText() => Text;
            public object GetExtent() => new[] { X, Y - High, 0, X + Text.Length * High * 0.7, Y, 0 };
            public object GetAnnotation() => MadeUp.Of<Annotation>(this);
            public int SetLeader3(int style, int side, bool arrow, bool square, bool round, bool dashed) => 0;
            public bool SetPosition2(double x, double y, double z) { (X, Y) = (x, y); return true; }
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
