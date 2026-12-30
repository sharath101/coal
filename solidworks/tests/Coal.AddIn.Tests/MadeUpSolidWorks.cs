using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using Coal.Design;
using SolidWorks.Interop.sldworks;
using SolidWorks.Interop.swconst;

namespace Coal.AddIn.Tests
{
    public interface AnyPart : ModelDoc2, PartDoc { }
    public interface AnySketch : Sketch, Feature { }
    public interface AnyLine : SketchSegment, SketchLine { }
    public interface AnyArc : SketchSegment, SketchArc { }
    public interface AnyEdge : Edge, Entity { }

    /// <summary>
    /// A made-up SolidWorks with one part in it: enough of it to run the add-in's own calls, in the
    /// order it makes them. It is strict where the real one is silent. A relation must be true of the
    /// lines as they are drawn, a dimension measures what is really selected, and an equation must
    /// give the number that is there: so a wrong pick or a sketch lying on its side is found here and
    /// not at Jayon. What SolidWorks itself makes of a right call only SolidWorks can tell.
    /// </summary>
    public sealed class MadeUpSolidWorks
    {
        private const double Near = 1e-9;

        // What a test may choose
        /// <summary>By how much a feature changes the volume, in mm3, and where the middle of that is.</summary>
        public Func<Node, double> Effect = _ => 0;
        public Func<Node, P3> Where = _ => default;
        /// <summary>What SolidWorks makes nothing of, by the name of the call.</summary>
        public readonly HashSet<string> Refuses = new();
        /// <summary>Whether lines drawn end to end share their ends at once.</summary>
        public bool JoinsByItself;
        /// <summary>Called when a relation or a dimension is made: a test may move something, as a solver could.</summary>
        public Action<SketchNode, string>? WhenTied;
        public swLengthUnit_e Unit = swLengthUnit_e.swMM;
        public List<object> Faces = new(), SomeEdges = new();
        /// <summary>The finished part, for its drawings.</summary>
        public MadeUpShape? Shape;
        /// <summary>What a size on a drawing reads, for what it should.</summary>
        public Func<double, double> Misreads = v => v;
        /// <summary>The part each drawing file says it is of. One that came from another computer remembers a place there.</summary>
        public readonly Dictionary<string, string> PointsAt = new();
        public string MadeElsewhereOf = "";

        // What was made
        public readonly List<Node> Tree = new();
        public readonly List<string> Said = new();
        public readonly List<string> Equations = new();
        public readonly Dictionary<string, string> Properties = new();
        public readonly Dictionary<int, bool> Toggles = new() { [9] = true, [10] = true, [86] = true, [100] = true, [101] = false };
        public readonly List<(object What, int Mark)> Selected = new();
        public SketchNode? Open;
        /// <summary>The windows, in the order they were opened, and the one in front.</summary>
        public readonly List<object> Windows = new();
        public object? Front;
        public readonly List<MadeUpDrawing> Drawings = new();
        public string PartPath = "";
        public readonly ProgressBar Bar = new();
        /// <summary>The folder with the company's own sheets, and what is printed on each.</summary>
        public string TemplateFolder = "";
        public readonly Dictionary<string, Newtonsoft.Json.Linq.JToken> Forms = new();
        /// <summary>The tables that lie on every one of them.</summary>
        public readonly List<MadeUpDrawing.Table> Tables = new();
        /// <summary>How often something of the part changed that needs a rebuild.</summary>
        public int Changes;
        /// <summary>Which step the builder says it is at: what is made then belongs to it.</summary>
        public int Step = -1;
        private int ids;
        private bool adding;

        public readonly ISldWorks App;
        public readonly AnyPart Part;

        public MadeUpSolidWorks()
        {
            App = MadeUp.Of<ISldWorks>(new Application(this));
            Part = MadeUp.Of<AnyPart>(new Model(this));
            Show(Part);
            foreach (var name in new[] { "Front Plane", "Top Plane", "Right Plane" })
                Tree.Add(new Node(this, name, "RefPlane") { Plane = name[0] == 'F' ? PlaneInfo.XY : name[0] == 'T' ? PlaneInfo.XZ : PlaneInfo.YZ });
            Tree.Add(new SketchNode(this, "Origin", "OriginProfileFeature", PlaneInfo.XY, 0));
            Origin = new Point(this, 0, 0);
            ((SketchNode)Tree[3]).Points.Add(Origin);
        }

        public readonly Point Origin;
        public IEnumerable<Node> Made => Tree.Skip(4);
        public Node Get(string name) => Tree.Single(n => n.Name == name);
        public SketchNode SketchOf(string step) => (SketchNode)Get(step + " sketch");

        public static Exception Wrong(string what) => new InvalidOperationException("The made-up SolidWorks: " + what);

        // ----- The program and the part

        public sealed class Application
        {
            private readonly MadeUpSolidWorks sw;
            public Application(MadeUpSolidWorks sw) => this.sw = sw;
            public object GetMathUtility() => MadeUp.Of<IMathUtility>(new Maths());
            public bool GetUserPreferenceToggle(int choice) => sw.Toggles[choice];
            public void SetUserPreferenceToggle(int choice, bool on) => sw.Toggles[choice] = on;
            public object? ActiveDoc => sw.Front;
            public string RevisionNumber() => "made up";
            public string GetUserPreferenceStringValue(int which) => which == (int)swUserPreferenceStringValue_e.swFileLocationsDocumentTemplates ? sw.TemplateFolder : which == (int)swUserPreferenceStringValue_e.swDefaultTemplatePart || which == (int)swUserPreferenceStringValue_e.swDefaultTemplateDrawing ? typeof(MadeUpSolidWorks).Assembly.Location : "";
            public object? NewDocument(string template, int paper, double width, double height)
            {
                // SolidWorks' own blank one has nothing printed on it.
                if (Path.GetExtension(template) == ".drwdot" && Path.GetFileNameWithoutExtension(template) != "Drawing")
                {
                    var on = new MadeUpDrawing(sw, 0, 0, sw.Forms[Path.GetFileNameWithoutExtension(template)]);
                    sw.Drawings.Add(on);
                    return sw.Show(on.Proxy);
                }
                if (paper != (int)swDwgPaperSizes_e.swDwgPapersUserDefined) return sw.Show(sw.Part);
                var drawing = new MadeUpDrawing(sw, width, height);
                sw.Drawings.Add(drawing);
                return sw.Show(drawing.Proxy);
            }
            public object? GetFirstDocument() => sw.Windows.FirstOrDefault();
            public bool GetUserProgressBar(out UserProgressBar bar) { bar = MadeUp.Of<UserProgressBar>(sw.Bar); return true; }

            /// <summary>By a window's own name. By a name with no ending it takes the first file called that, whichever kind it is.</summary>
            public object? ActivateDoc3(string name, bool own, int option, ref int errors)
            {
                var found = sw.Windows.FirstOrDefault(w => PathOf(w) != "" && (PathOf(w) == name || Path.GetFileName(PathOf(w)) == name))
                    ?? sw.Windows.FirstOrDefault(w => TitleOf(w) == name);
                return found == null ? null : sw.Show(found);
            }

            public void CloseDoc(string title)
            {
                sw.Said.Add("closed");
                sw.Windows.RemoveAll(w => TitleOf(w) == title);
                sw.Front = sw.Windows.LastOrDefault();
            }

            public object? OpenDoc6(string path, int type, int options, string configuration, ref int errors, ref int warnings)
            {
                if (sw.Refuses.Contains("OpenDoc6")) { errors = (int)swFileLoadError_e.swFileWithSameTitleAlreadyOpen; return null; }
                if (type == (int)swDocumentTypes_e.swDocPART) { sw.PartPath = path; return sw.Show(sw.Part); }
                if (sw.PointsAt.TryGetValue(path, out var of) && of != sw.PartPath) throw Wrong($"{path} is opened while it points at {of}");
                var drawing = new MadeUpDrawing(sw, 0.297, 0.21) { Path = path };
                drawing.CreateDrawViewFromModelView3(sw.PartPath, "*Front", 0.1, 0.1, 0);
                sw.Drawings.Add(drawing);
                return sw.Show(drawing.Proxy);
            }
            public object GetDocumentDependencies2(string path, bool all, bool search, bool more)
            {
                if (!sw.PointsAt.TryGetValue(path, out var of)) sw.PointsAt[path] = of = sw.MadeElsewhereOf;
                return of == "" ? Array.Empty<object>() : new object[] { Path.GetFileNameWithoutExtension(of), of };
            }
            public bool ReplaceReferencedDocument(string drawing, string was, string now) { sw.PointsAt[drawing] = sw.PointsAt[drawing] == was ? now : throw Wrong($"{drawing} is not of {was}"); return true; }
        }

        private static string PathOf(object window) => ((IModelDoc2)window).GetPathName();
        /// <summary>Windows hides the endings of files it knows, so a part and its drawing can go by one name.</summary>
        private static string TitleOf(object window) => ((IModelDoc2)window).GetTitle();
        private object Show(object window)
        {
            if (!Windows.Contains(window)) Windows.Add(window);
            return Front = window;
        }
        internal object? After(object window) => Windows.ElementAtOrDefault(Windows.IndexOf(window) + 1);
        internal void MustBeInFront(object window, string path) { if (Front != window) throw Wrong($"{Path.GetFileName(path)} is exported from a window that is not in front"); }

        /// <summary>The part as it is when it is finished: with this shape's own edges, and nothing left of the ones a test made up.</summary>
        public void Finish(MadeUpShape shape)
        {
            Shape = shape;
            SomeEdges.Clear();
            foreach (var r in shape.Rings) SomeEdges.Add(new SomeEdge(this, $"{2 * r.R} wide at {r.Middle}", 2 * r.R, r.Middle) { Ring = r }.Proxy);
            foreach (var l in shape.Lines) SomeEdges.Add(new SomeEdge(this, $"from {l.From} to {l.To}", 0, l.From, l.To).Proxy);
            foreach (var l in shape.Free) SomeEdges.Add(new SomeEdge(this, $"winding from {l.From} to {l.To}", 0, l.From, l.To) { Free = true }.Proxy);
        }

        /// <summary>SolidWorks' own bar at the bottom of its window.</summary>
        public sealed class ProgressBar
        {
            public int Steps, At, StopAt = int.MaxValue;
            public bool Open;
            public bool Start(int from, int to, string title) { (Steps, At, Open) = (to, 0, true); return true; }
            public int UpdateProgress(int to)
            {
                if (!Open || to > Steps) throw Wrong($"step {to} of {Steps}");
                At = to;
                return (int)(to >= StopAt ? swUpdateProgressError_e.swUpdateProgressError_UserCancel : swUpdateProgressError_e.swUpdateProgressError_Success);
            }
            public bool End() { Open = false; return true; }
        }

        public sealed class Maths
        {
            public object CreatePoint(object xyz) => MadeUp.Of<IMathPoint>(new MathPlace((double[])xyz));
        }

        public sealed class MathPlace
        {
            public object ArrayData { get; }
            public MathPlace(double[] xyz) => ArrayData = xyz;
            public object MultiplyTransform(object by) => MadeUp.Of<IMathPoint>(new MathPlace(MadeUp.Behind<Way>(by).Of((double[])ArrayData)));
        }

        /// <summary>A transform: only what it does to a point, and where it has its own middle.</summary>
        public sealed class Way
        {
            public readonly Func<double[], double[]> Of;
            public object ArrayData { get; }
            public Way(Func<double[], double[]> of, double[] middle) { Of = of; ArrayData = new double[9].Concat(middle).Concat(new double[4]).ToArray(); }
        }

        public sealed class Model
        {
            private readonly MadeUpSolidWorks sw;
            public Model(MadeUpSolidWorks sw) => this.sw = sw;

            public SketchManager SketchManager => MadeUp.Of<SketchManager>(new Drawer(sw));
            public FeatureManager FeatureManager => MadeUp.Of<FeatureManager>(new Maker(sw));
            public ModelDocExtension Extension => MadeUp.Of<ModelDocExtension>(new More(sw));
            public object SelectionManager => MadeUp.Of<SelectionMgr>(new Selection(sw));
            public object? FirstFeature() => sw.Tree[0].Proxy;
            public void ClearSelection2(bool all) => sw.Selected.Clear();
            public bool ForceRebuild3(bool top) => true;
            public bool EditRebuild3() { sw.Solve(); return true; }
            public void BlankRefGeom() => ((Node)sw.Selected.Single().What).Hidden = true;
            public int Kind() => (int)swDocumentTypes_e.swDocPART;
            public string GetTitle() => sw.PartPath == "" ? "Part1" : Path.GetFileNameWithoutExtension(sw.PartPath);
            public string GetPathName() => sw.PartPath;
            public object? GetNext() => sw.After(sw.Part);
            public int GetFeatureCount() => sw.Tree.Count;
            public int GetUpdateStamp() => sw.Changes;
            public bool Save3(int options, ref int errors, ref int warnings) { sw.Said.Add("saved the part"); return !sw.Refuses.Contains("Save3"); }
            public void ShowNamedView2(string name, int id) { }
            public void ViewZoomtofit2() { }
            public int GetUserPreferenceIntegerValue(int which) => which == (int)swUserPreferenceIntegerValue_e.swUnitsLinear ? (int)sw.Unit : (int)swAngleUnit_e.swDEGREES;
            public EquationMgr GetEquationMgr() => MadeUp.Of<EquationMgr>(new EquationList(sw));
            public object? Parameter(string name) => sw.Dimensions().FirstOrDefault(d => d.FullName.StartsWith(name + "@"))?.Proxy;

            public void EditDelete()
            {
                foreach (var (what, _) in sw.Selected.ToList())
                {
                    if (what is Node node) sw.Delete(node);
                    else if (what is Dimension dimension) dimension.Owner.Dimensions.Remove(dimension);
                    else throw Wrong($"deleting {what}");
                }
                sw.Selected.Clear();
            }

            public bool InsertAxis2(bool auto)
            {
                var planes = sw.Selected.Select(s => ((Node)s.What).Plane ?? throw Wrong("an axis of something that is no plane")).ToList();
                if (planes.Count != 2 || planes[0].Name == planes[1].Name) throw Wrong("an axis needs two planes that cross");
                if (sw.Refuses.Contains("InsertAxis2")) return false;
                sw.Tree.Add(new Node(sw, "Axis" + ++sw.ids, "RefAxis") { Of = sw.Selected.Select(s => (Node)s.What).ToList() });
                return true;
            }

            // Relations and dimensions of the open sketch
            public void SketchAddConstraints(string relation) => sw.Sketching.Relate(relation);
            public object? AddHorizontalDimension2(double x, double y, double z) => sw.Sketching.Between(p => p.X, "AddHorizontalDimension2");
            public object? AddVerticalDimension2(double x, double y, double z) => sw.Sketching.Between(p => p.Y, "AddVerticalDimension2");
            public object? AddRadialDimension2(double x, double y, double z) => sw.Sketching.Across(1, "AddRadialDimension2");
            public object? AddDiameterDimension2(double x, double y, double z) => sw.Sketching.Across(2, "AddDiameterDimension2");

            // The shape
            public object? GetBodies2(int kind, bool visible) => new object[] { MadeUp.Of<Body2>(new Body(sw)) };
        }

        public SketchNode Sketching => Open ?? throw Wrong("no sketch is open");

        public sealed class Body
        {
            private readonly MadeUpSolidWorks sw;
            public Body(MadeUpSolidWorks sw) => this.sw = sw;
            public object GetMassProperties(double density)
            {
                double volume = sw.Tree.Sum(n => sw.Effect(n));
                double Middle(Func<P3, double> of) => volume == 0 ? 0 : sw.Tree.Sum(n => sw.Effect(n) * of(sw.Where(n))) / volume / 1000;
                return new[] { Middle(p => p.X), Middle(p => p.Y), Middle(p => p.Z), volume / 1e9 };
            }
            public object GetFaces() => sw.Faces.ToArray();
            public object GetEdges() => sw.SomeEdges.ToArray();
            public bool GetExtremePoint(double x, double y, double z, out double ax, out double ay, out double az) { ax = ay = az = 0; return true; }
        }

        public sealed class More
        {
            private readonly MadeUpSolidWorks sw;
            public More(MadeUpSolidWorks sw) => this.sw = sw;
            public bool SelectByID2(string name, string type, double x, double y, double z, bool append, int mark, object? callout, int option)
            {
                if (!append) sw.Selected.Clear();
                if (type == "EXTSKETCHPOINT" && name == "Point1@Origin")
                {
                    if (sw.Refuses.Contains("Point1@Origin")) return false;
                    sw.Selected.Add((sw.Origin, mark));
                    return true;
                }
                if (type == "EXTSKETCHSEGMENT" && name.StartsWith("Line1@"))
                {
                    var first = sw.Tree.OfType<SketchNode>().Single(s => s.Name == name.Substring(6)).Segments.First(s => s.IsLine);
                    if (!first.Construction) throw Wrong("the first line is no centre line");
                    sw.Selected.Add((first, mark));
                    return true;
                }
                throw Wrong($"selecting {name}, a {type}");
            }
            public bool SaveAs(string path, int version, int options, object? data, ref int errors, ref int warnings)
            {
                bool copy = (options & (int)swSaveAsOptions_e.swSaveAsOptions_Copy) != 0;
                if (copy) sw.MustBeInFront(sw.Part, path);
                File.WriteAllText(path, $"made-up {Path.GetExtension(path)} of the part");
                if (!copy) sw.PartPath = path;
                return true;
            }
            public bool DeleteSelection2(int options) { new Model(sw).EditDelete(); return true; }
            public CustomPropertyManager get_CustomPropertyManager(string configuration) => MadeUp.Of<CustomPropertyManager>(new Facts(sw.Properties));
        }

        public sealed class Facts
        {
            private readonly Dictionary<string, string> all;
            public Facts(Dictionary<string, string> all) => this.all = all;
            public int Add3(string name, int type, string value, int overwrite) { all[name] = value; return 0; }
            public int Get6(string name, bool cached, out string value, out string resolved, out bool was, out bool link)
            {
                value = resolved = all.TryGetValue(name, out var found) ? found : "";
                was = link = false;
                return 0;
            }
        }

        public sealed class Selection
        {
            private readonly MadeUpSolidWorks sw;
            public Selection(MadeUpSolidWorks sw) => this.sw = sw;
            public SelectData CreateSelectData() => MadeUp.Of<SelectData>(new Mark1());
            public int GetSelectedObjectCount2(int mark) => 0;
        }

        public sealed class Mark1 { public int Mark { get; set; } }

        private bool Select(object what, bool append, int mark)
        {
            if (!append) Selected.Clear();
            Selected.Add((what, mark));
            return true;
        }

        // ----- The tree

        public class Node
        {
            protected readonly MadeUpSolidWorks sw;
            internal MadeUpSolidWorks Sw => sw;
            private readonly string type;
            private string name;
            public readonly int Step;
            public string Name
            {
                get => name;
                set => name = sw.Tree.Any(n => n != this && n.name == value) ? throw Wrong($"two features called “{value}”") : value;
            }
            /// <summary>Whether it changes the shape: a sketch, a plane, an axis and a thread mark don't.</summary>
            public bool Shapes => !(this is SketchNode) && type != "RefPlane" && type != "RefAxis" && type != "CosmeticThread";
            public PlaneInfo? Plane;
            public double Level;
            public bool Hidden;
            /// <summary>What it is made of: a sketch, the features it repeats, the planes of an axis.</summary>
            public List<Node> Of = new();
            /// <summary>What it was made with.</summary>
            public Dictionary<string, object> With = new();
            public readonly List<Dimension> Dimensions = new();
            public readonly object Proxy;

            public Node(MadeUpSolidWorks sw, string name, string type)
            {
                this.sw = sw;
                this.name = name;
                this.type = type;
                Step = sw.Step;
                Proxy = this is SketchNode ? MadeUp.Of<AnySketch>(this) : MadeUp.Of<Feature>(this);
            }

            public string GetTypeName2() => type;
            public bool Select2(bool append, int mark) => sw.Select(this, append, mark);
            public object? GetNextFeature() => sw.Tree.ElementAtOrDefault(sw.Tree.IndexOf(this) + 1)?.Proxy;
            public object? GetFirstSubFeature() => null;
            public object? GetDefinition() => type == "CosmeticThread" ? MadeUp.Of<CosmeticThreadFeatureData>(new ThreadFacts(this)) : null;
            public object GetSpecificFeature2() => type == "RefPlane" ? MadeUp.Of<RefPlane>(new PlaneShape(this)) : Proxy;
            public object? GetFirstDisplayDimension() => Dimensions.Concat(Of.OfType<SketchNode>().SelectMany(s => s.Dimensions)).FirstOrDefault()?.Shown;
            public object? GetNextDisplayDimension(object shown)
            {
                var all = Dimensions.Concat(Of.OfType<SketchNode>().SelectMany(s => s.Dimensions)).ToList();
                return all.ElementAtOrDefault(all.IndexOf(MadeUp.Behind<Display>(shown).Of) + 1)?.Shown;
            }
            public int GetErrorCode2(out bool warning) { warning = false; return 0; }

            public Dimension Has(string name, double value, swDimensionParamType_e type = swDimensionParamType_e.swDimensionParamTypeDoubleLinear)
            {
                var made = new Dimension(sw, this, name, value, type);
                Dimensions.Add(made);
                return made;
            }
        }

        public sealed class PlaneShape
        {
            private readonly Node node;
            public PlaneShape(Node node) => this.node = node;
            public MathTransform Transform
            {
                get
                {
                    var at = node.Plane!.At(new P2(0, 0), node.Level);
                    return MadeUp.Of<MathTransform>(new Way(p => p, new[] { at.X / 1000, at.Y / 1000, at.Z / 1000 }));
                }
            }
        }

        private void Delete(Node node)
        {
            foreach (var other in Tree.Where(n => n.Of.Contains(node) && n != node)) throw Wrong($"“{node.Name}” is deleted while “{other.Name}” still needs it");
            Tree.Remove(node);
            foreach (var sketch in node.Of.OfType<SketchNode>()) Tree.Remove(sketch);
        }

        private IEnumerable<Dimension> Dimensions() => Tree.SelectMany(n => n.Dimensions);

        public sealed class Dimension
        {
            private readonly MadeUpSolidWorks sw;
            public MadeUpSolidWorks World => sw;
            public readonly Node Owner;
            private readonly swDimensionParamType_e type;
            public readonly object Proxy, Shown;
            private string name;
            public Dimension(MadeUpSolidWorks sw, Node owner, string name, double value, swDimensionParamType_e type)
            {
                this.sw = sw; Owner = owner; this.name = name; SystemValue = value; this.type = type;
                Proxy = MadeUp.Of<SolidWorks.Interop.sldworks.Dimension>(this);
                Shown = MadeUp.Of<DisplayDimension>(new Display(this));
            }
            public string Name
            {
                get => name;
                set
                {
                    if (Owner.Dimensions.Any(d => d != this && d.name == value)) throw Wrong($"two dimensions called “{value}” in “{Owner.Name}”");
                    name = value;
                }
            }
            public string FullName => $"{Name}@{Owner.Name}@Part1.Part";
            public double SystemValue { get; set; }
            public int DrivenState { get; set; } = (int)swDimensionDrivenState_e.swDimensionDriving;
            public int Kind() => (int)type;
            public int SetSystemValue3(double value, int which, object? names)
            {
                if (sw.Equations.Any(e => e.StartsWith($"\"{Name}@{Owner.Name}\" ="))) return (int)swSetValueReturnStatus_e.swSetValue_DrivenDimension;
                SystemValue = value;
                return 0;
            }
            /// <summary>In the part's own units, as an equation counts.</summary>
            public double InUnits => type == swDimensionParamType_e.swDimensionParamTypeInteger ? SystemValue
                : type == swDimensionParamType_e.swDimensionParamTypeDoubleAngular ? SystemValue * 180 / Math.PI
                : SystemValue * 1000 / sw.PerUnit;
        }

        public sealed class Display
        {
            public readonly Dimension Of;
            public Display(Dimension of) => Of = of;
            public SolidWorks.Interop.sldworks.Dimension GetDimension2(int index) => (SolidWorks.Interop.sldworks.Dimension)Of.Proxy;
            public object GetAnnotation() => MadeUp.Of<Annotation>(new Mark(Of));
        }

        public sealed class Mark
        {
            private readonly Dimension of;
            public Mark(Dimension of) => this.of = of;
            public bool Select3(bool append, object? data) => of.World.Select(of, append, 0);
        }

        // ----- Sketches

        public sealed class Drawer
        {
            private readonly MadeUpSolidWorks sw;
            public Drawer(MadeUpSolidWorks sw) => this.sw = sw;
            public bool AddToDB { get => sw.adding; set => sw.adding = value; }
            public Sketch? ActiveSketch => (Sketch?)sw.Open?.Proxy;

            public void InsertSketch(bool rebuild)
            {
                if (sw.Open != null) { sw.Open = null; return; }
                var on = (Node)sw.Selected.Single().What;
                sw.Open = new SketchNode(sw, "Sketch" + ++sw.ids, "ProfileFeature", on.Plane!, on.Level) { On = on };
                sw.Tree.Add(sw.Open);
            }

            private object Add(Segment s) { if (!sw.adding) throw Wrong("a line drawn while SolidWorks snaps"); sw.Sketching.Segments.Add(s); return s.Proxy; }
            public object CreateLine(double a, double b, double _, double c, double d, double __) => Add(new Segment(sw, sw.Sketching.End(a, b), sw.Sketching.End(c, d)));
            public object CreateCenterLine(double a, double b, double _, double c, double d, double __) => Add(new Segment(sw, sw.Sketching.End(a, b), sw.Sketching.End(c, d)) { Construction = true });
            public object CreateCircleByRadius(double x, double y, double _, double r) => Add(new Segment(sw, new Point(sw, x, y), r));
            public object Create3PointArc(double ax, double ay, double _, double bx, double by, double __, double tx, double ty, double ___)
            {
                var ((mx, my), r) = Circle((ax, ay), (tx, ty), (bx, by));
                return Add(new Segment(sw, sw.Sketching.End(ax, ay), sw.Sketching.End(bx, by), new Point(sw, mx, my), r));
            }
            public object CreatePoint(double x, double y, double z)
            {
                var p = new Point(sw, x, y);
                sw.Sketching.Points.Add(p);
                return p.Proxy;
            }
            public object? AddAlongXDimension(double x, double y, double z) => sw.Sketching.Between(p => p.X, "AddAlongXDimension");
            public object? AddAlongYDimension(double x, double y, double z) => sw.Sketching.Between(p => p.Y, "AddAlongYDimension");
            public int FullyDefineSketch(bool all, bool useRelations, int relations, bool useDimensions, int h, object? hd, int v, object? vd, int hp, int vp)
            {
                if (sw.Selected.Count != 1 || sw.Selected[0].What != sw.Origin || sw.Selected[0].Mark != 6) return (int)swAutodimStatus_e.swAutodimStatusDatumNotSupplied;
                if (sw.Refuses.Contains("FullyDefineSketch")) return (int)swAutodimStatus_e.swAutodimStatusAlgorithmFailed;
                sw.Sketching.HeldBySolidWorks = true;
                return 0;
            }
        }

        private static ((double X, double Y) Middle, double Radius) Circle((double X, double Y) a, (double X, double Y) b, (double X, double Y) c)
        {
            double bx = b.X - a.X, by = b.Y - a.Y, cx = c.X - a.X, cy = c.Y - a.Y, d = 2 * (bx * cy - by * cx), bb = bx * bx + by * by, cc = cx * cx + cy * cy;
            double x = (cy * bb - by * cc) / d, y = (bx * cc - cx * bb) / d;
            return ((a.X + x, a.Y + y), Math.Sqrt(x * x + y * y));
        }

        public sealed class Point
        {
            private readonly MadeUpSolidWorks sw;
            private readonly int id;
            public readonly object Proxy;
            public Point(MadeUpSolidWorks sw, double x, double y) { this.sw = sw; X = x; Y = y; id = ++sw.ids; Proxy = MadeUp.Of<SketchPoint>(this); }
            public double X { get; set; }
            public double Y { get; set; }
            public object GetID() => new[] { 0, id };
            public bool Select4(bool append, object? data) => sw.Select(this, append, data == null ? 0 : MadeUp.Behind<Mark1>(data).Mark);
        }

        public sealed class Segment
        {
            private readonly MadeUpSolidWorks sw;
            public readonly object Proxy;
            public Point? A, B, Middle;
            public double Radius;
            public bool Construction;
            public Segment(MadeUpSolidWorks sw, Point a, Point b) { this.sw = sw; A = a; B = b; Proxy = MadeUp.Of<AnyLine>(this); }
            public Segment(MadeUpSolidWorks sw, Point middle, double radius) { this.sw = sw; Middle = middle; Radius = radius; Proxy = MadeUp.Of<AnyArc>(this); }
            public Segment(MadeUpSolidWorks sw, Point a, Point b, Point middle, double radius) : this(sw, middle, radius) { A = a; B = b; }
            public bool IsLine => Middle == null;
            public bool IsArc => Middle != null && A != null;
            public object? GetStartPoint2() => A?.Proxy;
            public object? GetEndPoint2() => B?.Proxy;
            public object? GetCenterPoint2() => Middle?.Proxy;
            public bool Select4(bool append, object? data) => sw.Select(this, append, data == null ? 0 : MadeUp.Behind<Mark1>(data).Mark);
            public (double X, double Y) WayAt(Point p) => IsLine ? (B!.X - A!.X, B.Y - A.Y) : (Middle!.Y - p.Y, p.X - Middle.X);
        }

        public sealed class SketchNode : Node
        {
            public Node? On;
            public readonly List<Segment> Segments = new();
            public readonly List<Point> Points = new();
            public readonly List<string> Relations = new();
            public bool HeldBySolidWorks;
            private int held;

            public SketchNode(MadeUpSolidWorks sw, string name, string type, PlaneInfo plane, double level) : base(sw, name, type) { Plane = plane; Level = level; }

            /// <summary>How SolidWorks lays the three planes out: Top upside down, and Right on its side.</summary>
            public MathTransform ModelToSketchTransform => MadeUp.Of<MathTransform>(new Way(
                p => Plane!.Name == "XY" ? new[] { p[0], p[1], 0 } : Plane.Name == "XZ" ? new[] { p[0], -p[2], 0 } : new[] { -p[2], p[1], 0 }, new double[3]));

            public object GetSketchPoints2() => Points.Select(p => p.Proxy).ToArray();

            public Point End(double x, double y)
            {
                var known = Segments.SelectMany(s => new[] { s.A, s.B }).FirstOrDefault(p => p != null && Math.Abs(p.X - x) < Near && Math.Abs(p.Y - y) < Near);
                return sw.JoinsByItself && known != null ? known : new Point(sw, x, y);
            }

            /// <summary>Everything that can move: each point both ways, each circle's radius; an arc's two ends are as far from its middle.</summary>
            private int Free => Segments.SelectMany(s => new[] { s.A, s.B, s.Middle }).Where(p => p != null).Concat(Points).Distinct().Count() * 2
                + Segments.Count(s => !s.IsLine && !s.IsArc) - Segments.Count(s => s.IsArc);

            public int GetConstrainedStatus() => (int)(HeldBySolidWorks || held == Free ? swConstrainedStatus_e.swFullyConstrained
                : held > Free ? swConstrainedStatus_e.swOverConstrained : swConstrainedStatus_e.swUnderConstrained);

            public void Relate(string relation)
            {
                var picked = sw.Selected.Select(s => s.What).ToList();
                bool Close(double a, double b) => Math.Abs(a - b) < 1e-8;
                var points = picked.OfType<Point>().ToList();
                var segments = picked.OfType<Segment>().ToList();
                double Apart(Point p, Point q) => Math.Sqrt((p.X - q.X) * (p.X - q.X) + (p.Y - q.Y) * (p.Y - q.Y));
                (bool True, int Holds) = (relation, points.Count, segments.Count) switch
                {
                    ("sgHORIZONTAL2D", 0, 1) => (segments[0].IsLine && Close(segments[0].A!.Y, segments[0].B!.Y), 1),
                    ("sgVERTICAL2D", 0, 1) => (segments[0].IsLine && Close(segments[0].A!.X, segments[0].B!.X), 1),
                    ("sgHORIZONTALPOINTS2D", 2, 0) => (Close(points[0].Y, points[1].Y), 1),
                    ("sgVERTPOINTS2D", 2, 0) => (Close(points[0].X, points[1].X), 1),
                    ("sgCONCENTRIC", 0, 2) => (Apart(segments[0].Middle!, segments[1].Middle!) < 1e-8, 2),
                    ("sgSAMELENGTH", 0, 2) => (Close(segments[0].Radius, segments[1].Radius), 1),
                    ("sgCOINCIDENT", 2, 0) => (Apart(points[0], points[1]) < 1e-8, 2),
                    ("sgCOINCIDENT", 1, 1) => (Off(points[0], segments[0]) < 1e-8, 1),
                    ("sgTANGENT", 0, 2) => (Kink(segments[0], segments[1]) < 1e-5, 1),
                    ("sgMERGEPOINTS", 2, 0) => (Apart(points[0], points[1]) < 1e-8, 0),
                    _ => throw Wrong($"{relation} of {points.Count} points and {segments.Count} segments"),
                };
                if (!True) throw Wrong($"{relation} is not true of the lines of “{Name}” as they are drawn");
                if (relation == "sgMERGEPOINTS" && !sw.Refuses.Contains(relation)) Merge(points[0], points[1]);
                held += Holds;
                if (relation != "sgMERGEPOINTS") Relations.Add(relation);
                sw.WhenTied?.Invoke(this, relation);
            }

            private void Merge(Point stays, Point goes)
            {
                foreach (var s in Segments)
                {
                    if (s.A == goes) s.A = stays;
                    if (s.B == goes) s.B = stays;
                }
            }

            private static double Off(Point p, Segment s)
            {
                if (!s.IsLine) return Math.Abs(Math.Sqrt(Math.Pow(p.X - s.Middle!.X, 2) + Math.Pow(p.Y - s.Middle.Y, 2)) - s.Radius);
                var (x, y) = s.WayAt(p);
                return Math.Abs(x * (p.Y - s.A!.Y) - y * (p.X - s.A.X)) / Math.Sqrt(x * x + y * y);
            }

            private static double Kink(Segment a, Segment b)
            {
                var shared = new[] { a.A, a.B }.FirstOrDefault(p => p == b.A || p == b.B) ?? throw Wrong("two pieces that don’t meet can’t run on smoothly");
                var ((ax, ay), (bx, by)) = (a.WayAt(shared), b.WayAt(shared));
                return Math.Abs(ax * by - ay * bx) / Math.Sqrt((ax * ax + ay * ay) * (bx * bx + by * by));
            }

            private object? Measured(double value, string call)
            {
                if (sw.Toggles[10] || sw.Toggles[100]) throw Wrong("a dimension that asks the designer something");
                if (sw.Refuses.Contains(call)) return null;
                held++;
                var made = Has("D" + (Dimensions.Count + 1), value);
                sw.WhenTied?.Invoke(this, call);
                return made.Shown;
            }

            public object? Between(Func<Point, double> along, string call)
            {
                var points = sw.Selected.Select(s => s.What as Point ?? throw Wrong("a distance of something that is no point")).ToList();
                return points.Count == 2 ? Measured(Math.Abs(along(points[0]) - along(points[1])), call) : throw Wrong($"a distance between {points.Count} points");
            }

            public object? Across(int times, string call)
            {
                var one = (Segment)sw.Selected.Single().What;
                return one.IsLine ? throw Wrong("a radius of a straight line") : Measured(one.Radius * times, call);
            }
        }

        // ----- The features

        public sealed class Maker
        {
            private readonly MadeUpSolidWorks sw;
            public Maker(MadeUpSolidWorks sw) => this.sw = sw;

            private Feature? Add(string call, string type, Action<Node> with, params (string Key, object Value)[] made)
            {
                if (sw.Refuses.Contains(call)) return null;
                if (sw.Open != null) throw Wrong("a feature while a sketch is open");
                var node = new Node(sw, type + ++sw.ids, type) { Of = sw.Selected.Select(s => s.What).OfType<Node>().ToList(), With = made.ToDictionary(m => m.Key, m => m.Value) };
                node.With["call"] = call;
                with(node);
                sw.Tree.Add(node);
                return (Feature)node.Proxy;
            }

            private void OneSketch()
            {
                if (sw.Selected.Count(s => s.What is SketchNode && s.Mark == 0) != 1) throw Wrong("one sketch must be selected");
            }

            public object? InsertRefPlane(int first, double by, int b, double c, int d, double e)
            {
                var from = (Node)sw.Selected.Single().What;
                if ((first & 8) == 0 || by <= 0) throw Wrong("a plane at no distance");
                double level = from.Level + ((first & 256) != 0 ? -1 : 1) * by * 1000;
                return Add("InsertRefPlane", "RefPlane", n => { n.Plane = from.Plane; n.Level = level; n.Has("D1", by); });
            }

            public Feature? FeatureExtrusion3(bool sd, bool flip, bool dir, int t1, int t2, double depth, double d2, bool a, bool b, bool c, bool d, double e, double f, bool g, bool h, bool i, bool j, bool k, bool l, bool m, int n, double o, bool p)
            {
                OneSketch();
                return Add("FeatureExtrusion3", "Extrusion", x => x.Has("D1", depth), ("dir", dir));
            }

            public Feature? FeatureCut4(bool sd, bool flip, bool dir, int t1, int t2, double depth, double d2, bool draft, bool b, bool c, bool d, double angle, double f, bool g, bool h, bool i, bool j, bool k, bool l, bool m, bool n, bool o, bool p, int q, double r, bool s, bool t)
            {
                OneSketch();
                return Add("FeatureCut4", "Cut", x => x.Has("D1", depth), ("dir", dir));
            }

            public Feature? FeatureRevolve2(bool a, bool b, bool c, bool cut, bool d, bool e, int f, int g, double angle, double h, bool i, bool j, double k, double l, int m, double n, double o, bool p, bool q, bool r)
            {
                OneSketch();
                if (!sw.Selected.Any(s => s.What is Segment line && line.Construction)) return null;
                return Add("FeatureRevolve2", "Revolution", x => x.Has("D1", angle, swDimensionParamType_e.swDimensionParamTypeDoubleAngular));
            }

            public object CreateDefinition(int kind) => kind switch
            {
                (int)swFeatureNameID_e.swFmFillet => MadeUp.Of<SimpleFilletFeatureData2>(new Told("fillet")),
                (int)swFeatureNameID_e.swFmLPattern => MadeUp.Of<LinearPatternFeatureData>(new Told("row")),
                (int)swFeatureNameID_e.swFmCirPattern => MadeUp.Of<CircularPatternFeatureData>(new Told("turn")),
                _ => throw Wrong($"a definition of kind {kind}"),
            };

            public Feature? CreateFeature(object told)
            {
                var t = MadeUp.Behind<Told>(told);
                if (t.Is == "fillet")
                {
                    Edges(1);
                    return Add("fillet", "Fillet", x => x.Has("D1", t.DefaultRadius));
                }
                return t.Is == "row"
                    ? Row("row", t.D1TotalInstances, t.D1Spacing, t.D1ReverseDirection)
                    : Turn("turn", t.TotalInstances, t.Spacing, t.ReverseDirection, t.EqualSpacing, t.Direction2 && t.Symmetric);
            }

            private void Edges(int mark)
            {
                if (sw.Selected.Count == 0 || sw.Selected.Any(s => !(s.What is SomeEdge) || s.Mark != mark)) throw Wrong("edges must be selected");
            }

            /// <summary>What is repeated is marked 4, and what it runs along or round 1.</summary>
            private Node Along()
            {
                if (!sw.Selected.Any(s => s.Mark == 4) || sw.Selected.Where(s => s.Mark == 4).Any(s => ((Node)s.What).Dimensions.Count + ((Node)s.What).Of.Count == 0)) throw Wrong("nothing to repeat");
                return (Node)sw.Selected.Single(s => s.Mark == 1).What;
            }

            private Feature? Row(string call, int count, double spacing, bool flipped)
            {
                var along = Along();
                if (along.GetTypeName2() == "RefPlane" && sw.Refuses.Contains("a plane as a direction")) return null;
                return Add(call, "LPattern", x =>
                {
                    x.Has("D1", count, swDimensionParamType_e.swDimensionParamTypeInteger);
                    x.Has("D3", spacing);
                }, ("along", along), ("count", count), ("spacing", spacing), ("flipped", flipped));
            }

            private Feature? Turn(string call, int count, double angle, bool flipped, bool equal, bool both)
            {
                var round = Along();
                if (round.GetTypeName2() != "RefAxis") throw Wrong("a pattern round something that is no axis");
                if (both && sw.Refuses.Contains("both ways")) return null;
                return Add(call, "CirPattern", x =>
                {
                    x.Has("D1", count, swDimensionParamType_e.swDimensionParamTypeInteger);
                    x.Has("D2", angle, swDimensionParamType_e.swDimensionParamTypeDoubleAngular);
                }, ("round", round), ("count", count), ("angle", angle), ("flipped", flipped), ("equal", equal), ("both", both));
            }

            public Feature? FeatureLinearPattern5(int n1, double s1, int n2, double s2, bool flip, bool b, string c, string d, bool e, bool f, bool g, bool h, bool i, bool j, bool k, bool l, bool m, bool n, double o, double p, bool q, bool r) =>
                n2 == 1 ? Row("FeatureLinearPattern5", n1, s1, flip) : throw Wrong("a row two ways");
            public Feature? FeatureCircularPattern5(int n, double spacing, bool flip, string a, bool b, bool equal, bool c, bool d, bool both, bool symmetric, int n2, double s2, string e, bool f) =>
                Turn("FeatureCircularPattern5", n, spacing, flip, equal, both && symmetric);

            public Feature? InsertMirrorFeature2(bool body, bool geometry, bool merge, bool knit, int scope)
            {
                if (((Node)sw.Selected.Single(s => s.Mark == 2).What).GetTypeName2() != "RefPlane" || !sw.Selected.Any(s => s.Mark == 1)) throw Wrong("a mirror needs a plane, and something to mirror");
                return Add("InsertMirrorFeature2", "MirrorPattern", _ => { });
            }

            public object? FeatureFillet3(int options, double radius, double b, double c, int d, int e, int f, object? g, object? h, object? i, object? j, object? k, object? l, object? m)
            {
                Edges(1);
                return Add("FeatureFillet3", "Fillet", x => x.Has("D1", radius));
            }

            public Feature? InsertFeatureChamfer(int options, int type, double width, double angle, double a, double b, double c, double d)
            {
                Edges(0);
                return Add("InsertFeatureChamfer", "Chamfer", x => { x.Has("D1", width); x.Has("D2", angle, swDimensionParamType_e.swDimensionParamTypeDoubleAngular); });
            }

            public Feature? InsertCosmeticThread3(int standard, string type, string size, double diameter, int end, double depth, string note)
            {
                Edges(0);
                return Add("InsertCosmeticThread3", "CosmeticThread", _ => { }, ("diameter", diameter * 1000), ("depth", depth * 1000), ("note", note), ("edge", sw.Selected.Single().What));
            }
        }

        /// <summary>What a thread mark says of itself. What it is on is told only while it is opened for that.</summary>
        public sealed class ThreadFacts
        {
            private readonly Node of;
            private bool open;
            public ThreadFacts(Node of) => this.of = of;
            public bool AccessSelections(object model, object? component) => open = !of.Sw.Refuses.Contains("reading a thread");
            public void ReleaseSelectionAccess() => open = false;
            public string ThreadCallout => (string)of.With["note"];
            public string Size => "";
            public double Diameter => (double)of.With["diameter"] / 1000;
            public double BlindDepth => (double)of.With["depth"] / 1000;
            public int ApplyThread => (int)swCosmeticThreadType_e.swApplyCosmeticThread_Blind;
            public Edge? Edge => open ? (Edge)((SomeEdge)of.With["edge"]).Proxy : throw Wrong("a thread's edge before it is opened");
        }

        /// <summary>What a definition is told before its feature is made.</summary>
        public sealed class Told
        {
            public readonly string Is;
            public Told(string what) => Is = what;
            public bool Initialize(int kind) => true;
            public object? Edges { get; set; }
            public double DefaultRadius { get; set; }
            public int D1EndCondition { get; set; }
            public double D1Spacing { get; set; }
            public int D1TotalInstances { get; set; }
            public bool D1ReverseDirection { get; set; }
            public double Spacing { get; set; }
            public int TotalInstances { get; set; }
            public bool EqualSpacing { get; set; }
            public bool ReverseDirection { get; set; }
            public bool Direction2 { get; set; }
            public bool Symmetric { get; set; }
        }

        // ----- Edges of the shape

        public sealed class SomeEdge
        {
            private readonly MadeUpSolidWorks sw;
            public readonly string Name;
            private readonly double diameter;
            private readonly P3 middle, end;
            public double Diameter => diameter;
            public P3 Middle => middle;
            public readonly object Proxy;
            /// <summary>Of a finished part: the round edge itself, which may go only part of the way round.</summary>
            public MadeUpShape.Ring? Ring;
            /// <summary>Neither straight nor round.</summary>
            public bool Free;
            public object GetClosestPointOn(double x, double y, double z) { var p = Ring!.Nearest(new P3(x * 1000, y * 1000, z * 1000)); return new[] { p.X / 1000, p.Y / 1000, p.Z / 1000 }; }
            /// <summary>A round edge, or with no diameter a straight one from `middle` to `end`.</summary>
            public SomeEdge(MadeUpSolidWorks sw, string name, double diameter, P3 middle, P3 end = default) { this.sw = sw; Name = name; this.diameter = diameter; this.middle = middle; this.end = diameter > 0 ? middle : end; Proxy = MadeUp.Of<AnyEdge>(this); }
            public bool Select4(bool append, object? data) => sw.Select(this, append, data == null ? 0 : MadeUp.Behind<Mark1>(data).Mark);
            public object GetCurve() => MadeUp.Of<Curve>(this);
            public CurveParamData GetCurveParams3() => MadeUp.Of<CurveParamData>(this);
            public object StartPoint => new[] { middle.X / 1000, middle.Y / 1000, middle.Z / 1000 };
            public object EndPoint => new[] { end.X / 1000, end.Y / 1000, end.Z / 1000 };
            public bool IsLine() => diameter == 0 && !Free;
            public bool IsCircle() => diameter > 0;
            // A whole round edge has no ends.
            public object? GetStartVertex() => Ring is { Whole: false } r ? new Corner(sw, r.From).Proxy : diameter > 0 ? null : new Corner(sw, middle).Proxy;
            public object? GetEndVertex() => Ring is { Whole: false } r ? new Corner(sw, r.To).Proxy : diameter > 0 ? null : new Corner(sw, end).Proxy;
            public object GetTwoAdjacentFaces2() => new object[] { new FlatFace(new double[] { 1, 0, 0 }).Proxy, new RoundSurface().Proxy };
            public object CircleParams => new[] { middle.X / 1000, middle.Y / 1000, middle.Z / 1000, 1, 0, 0, diameter / 2000 };
        }

        public sealed class Corner
        {
            private readonly MadeUpSolidWorks sw;
            public readonly P3 At;
            public readonly object Proxy;
            public Corner(MadeUpSolidWorks sw, P3 at) { this.sw = sw; At = at; Proxy = MadeUp.Of<AnyCorner>(this); }
            public object GetPoint() => new[] { At.X / 1000, At.Y / 1000, At.Z / 1000 };
            public bool Select4(bool append, object? data) => sw.Select(this, append, 0);
        }

        public sealed class RoundSurface
        {
            public readonly object Proxy;
            public RoundSurface() => Proxy = MadeUp.Of<Face2>(this);
            public object GetSurface() => MadeUp.Of<Surface>(this);
            public bool IsCylinder() => true;
        }

        public sealed class FlatFace
        {
            private readonly double[] normal;
            private readonly object[] edges;
            public readonly object Proxy;
            public FlatFace(double[] normal, params object[] edges) { this.normal = normal; this.edges = edges; Proxy = MadeUp.Of<Face2>(this); }
            public object GetSurface() => MadeUp.Of<Surface>(this);
            public bool IsPlane() => true;
            public bool IsCylinder() => false;
            public object Normal => normal;
            public object GetLoops() => new object[] { MadeUp.Of<Loop2>(this) };
            public object GetEdges() => edges;
            public bool IsOuter() => true;
            public object GetBox() => new double[6];
        }

        // ----- Equations

        private double PerUnit => Unit == swLengthUnit_e.swINCHES ? 25.4 : 1;

        public sealed class EquationList
        {
            private readonly MadeUpSolidWorks sw;
            public EquationList(MadeUpSolidWorks sw) => this.sw = sw;
            public int GetCount() => sw.Equations.Count;
            public string get_Equation(int i) => sw.Equations[i];
            public void set_Equation(int i, string text) => sw.Equations[i] = text;
            public bool get_GlobalVariable(int i) => !Left(sw.Equations[i]).Contains("@");
            public double get_Value(int i) => sw.WorkOut(sw.Equations[i].Split('=', 2)[1]);
            public int EvaluateAll() { sw.Solve(); return 0; }
            public int Delete(int i) { sw.Equations.RemoveAt(i); return 0; }
            private static string Left(string text) => Regex.Match(text, "^\"([^\"]+)\"").Groups[1].Value;

            public int Add2(int index, string text, bool solve)
            {
                if (sw.Refuses.Contains("Add2")) return -1;
                string left = Left(text);
                if (sw.Equations.Any(e => Left(e) == left)) throw Wrong($"{left} is driven twice");
                double value = sw.WorkOut(text.Split('=', 2)[1]);
                if (left.Contains("@"))
                {
                    var driven = sw.Dimensions().SingleOrDefault(d => d.FullName == left + "@Part1.Part") ?? throw Wrong($"there is no number {left} to drive");
                    if (Math.Abs(driven.InUnits - value) > 1e-5) throw Wrong($"{text} gives {value}, and it is {driven.InUnits}");
                }
                sw.Equations.Add(text);
                return sw.Equations.Count - 1;
            }
        }

        /// <summary>Every driven number becomes what its equation gives.</summary>
        public void Solve()
        {
            foreach (var text in Equations.Where(e => e.Split('=')[0].Contains("@")))
            {
                var driven = Dimensions().Single(d => d.FullName == text.Split('"')[1] + "@Part1.Part");
                driven.SystemValue *= driven.InUnits == 0 ? 1 : WorkOut(text.Split('=', 2)[1]) / driven.InUnits;
            }
        }

        /// <summary>Works an equation out as SolidWorks reads one: names in quotes, the four signs, brackets and `sqr`.</summary>
        public double WorkOut(string text)
        {
            var parts = Regex.Matches(text, "\"[^\"]+\"|[\\d.]+(?:E-?\\d+)?|sqr|[-+*/()]").Select(m => m.Value).ToList();
            if (string.Concat(parts).Replace(" ", "") != text.Replace(" ", "")) throw Wrong($"it can’t read {text}");
            int i = 0;
            double One()
            {
                string p = parts[i++];
                if (p == "-") return -One();
                if (p == "sqr") return Math.Sqrt(One());
                if (p == "(") { double v = Sum(); if (parts[i++] != ")") throw Wrong($"a bracket in {text}"); return v; }
                if (p[0] == '"')
                {
                    var own = Equations.SingleOrDefault(e => e.StartsWith(p + " =")) ?? throw Wrong($"it has no {p}");
                    return WorkOut(own.Split('=', 2)[1]);
                }
                return double.Parse(p, CultureInfo.InvariantCulture);
            }
            double Product() { double v = One(); while (i < parts.Count && (parts[i] == "*" || parts[i] == "/")) v = parts[i++] == "*" ? v * One() : v / One(); return v; }
            double Sum() { double v = Product(); while (i < parts.Count && (parts[i] == "+" || parts[i] == "-")) v = parts[i++] == "+" ? v + Product() : v - Product(); return v; }
            double all = Sum();
            return i == parts.Count ? all : throw Wrong($"it can’t read {text}");
        }
    }
}
