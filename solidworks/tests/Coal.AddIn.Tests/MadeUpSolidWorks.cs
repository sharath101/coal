using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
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
    /// not at Jayon. What SolidWorks' own help for 2023 says of a call holds here too, and most of all
    /// where it is awkward: an edge that runs against its curve, a name that is passed over, a body
    /// that is not valid any more, a setting that doesn't count yet, a part that Esc leaves half made.
    /// When a size changes the part is made again from what holds and drives it, and from nothing
    /// else. What SolidWorks itself makes of a right call only SolidWorks can tell.
    /// </summary>
    public sealed partial class MadeUpSolidWorks
    {
        private const double Near = 1e-9;
        /// <summary>A hundred-thousandth of a millimetre, in metres: as somebody measured it, points of a sketch that are so near to each other become one.</summary>
        private const double Together = 1e-8;

        // What a test may choose
        /// <summary>By how much a feature changes the volume, in mm3, and where the middle of that is.</summary>
        public Func<Node, double> Effect = _ => 0;
        public Func<Node, P3> Where = _ => default;
        /// <summary>From where to where the part goes in each direction.</summary>
        public Func<(P3 Min, P3 Max)> Ends = () => default;
        /// <summary>What SolidWorks makes nothing of, by the name of the call.</summary>
        public readonly HashSet<string> Refuses = new();
        /// <summary>Which numbers it neither shows nor finds by their names; and which it only finds so.</summary>
        public Func<Dimension, bool> Hides = _ => false, ShowsNot = _ => false;
        /// <summary>The equations it takes, each as it is written. One that is there already and is written anew stays as it was when it isn't taken, as others measured, and nothing is said.</summary>
        public Func<string, bool> Takes = _ => true;
        /// <summary>
        /// The equations that it can't work out. By its help one that is added with “Solve” off isn't worked out then: so it is
        /// taken all the same, and the number that it should drive stays as it was.
        /// </summary>
        public Func<string, bool> CanNotWorkOut = _ => false;
        /// <summary>How many arcs it draws none of, before it draws one.</summary>
        public int ArcsToRefuse;
        /// <summary>
        /// Whether points that lie together stay as many as were drawn, and one on the part's origin can still be dragged. Others measured
        /// that SolidWorks makes one of them, of the middles of two circles too, and met a middle that it held at the origin by
        /// itself. Somebody also found two ends that had stayed two.
        /// </summary>
        public bool KeepsPointsApart;
        /// <summary>
        /// What a folder of SolidWorks' own says when it is asked whether it is rolled back, and whether it is marked as broken. ⚠ Nobody has
        /// measured the first. While nothing is told here, it is an error.
        /// </summary>
        public Func<bool>? FolderIsRolledBack;
        public Func<bool> FolderIsBroken = () => false;
        /// <summary>What of the part calls itself rolled back though it is made.</summary>
        public Func<Node, bool> SaysRolledBack = _ => false;
        /// <summary>Called when a relation or a dimension is made: a test may move something, as a solver could.</summary>
        public Action<SketchNode, string>? WhenTied;
        /// <summary>Whether it leaves a sketch open that it is asked to close.</summary>
        public Func<bool> KeepsOpen = () => false;
        /// <summary>
        /// Where a plane goes whose distance falls below nothing, by how far it then is from the one it is measured from.
        /// Nobody knows yet what the real one makes of that. Here it goes over to the other side.
        /// </summary>
        public Func<double, double> Below = v => v;
        // How it makes a plane at an angle nobody has seen yet, so every way is tried.
        /// <summary>It turns the other way round the line; the plane looks back; and its own two directions are the other way about.</summary>
        public bool PlanesTurnBack, PlanesFaceBack, PlanesLieOnTheirSide;
        /// <summary>How far its own directions are turned from the line that it goes through, in degrees.</summary>
        public double PlanesLieAskewBy;
        /// <summary>
        /// Told when the part is made again with other numbers, before anything of it is: how much its steps do then, and what
        /// stands round its lines, only the test can say.
        /// </summary>
        public Action? WhenMadeAgain;
        /// <summary>Whether a locked window keeps out what the add-in asks too, and not only the designer's clicks: SolidWorks' help doesn't say.</summary>
        public bool LockStopsAll;
        /// <summary>
        /// Whether the edge from here to there runs against the curve it lies on. About every second one does, always the same
        /// ones: the edges of a plain block do too. SolidWorks tells the two numbers of such an edge swapped and negated.
        /// </summary>
        public Func<P3, P3, bool> RunsAgainst = (a, b) => ((long)Math.Round(Math.Abs(a.X * 7919 + a.Y * 104729 + a.Z * 611953 + b.X * 1299709 + b.Y * 15485863 + b.Z * 32452843)) & 1) == 0;
        /// <summary>How often such an edge was asked for a place of it.</summary>
        public int AskedAgainst;
        /// <summary>
        /// ⚠ What an edge answers that is asked for more than a place of it nobody has measured. Here it, and its curve, leave out the way
        /// it goes there; or the edge answers what its curve does by the same number.
        /// </summary>
        public bool TellsNoWay, EdgeAnswersAsItsCurve;
        /// <summary>The sides of the wall where a groove stops are bent, as those of one with root radii are, and so asked for a place half way.</summary>
        public bool HasBentWalls;
        /// <summary>
        /// The relations of a sketch by their names, as SolidWorks' help for 2023 has them (`IModelDoc2.SketchAddConstraints`).
        /// By any other name it makes none, and says nothing.
        /// </summary>
        public readonly HashSet<string> Relations = new(("sgHORIZONTAL2D sgALONGX3D sgHORIZONTALPOINTS2D sgALONGXPOINTS3D sgVERTICAL2D sgALONGY3D sgVERTICALPOINTS2D sgALONGYPOINTS3D sgALONGZPOINTS3D sgALONGZ3D "
            + "sgCOLINEAR sgCORADIAL sgPERPENDICULAR sgPARALLEL sgTANGENT sgCONCENTRIC sgCOINCIDENT sgSYMMETRIC sgATMIDDLE sgATINTERSECT sgATPIERCE sgFIXED sgANGLE sgARCANG180 sgARCANG270 sgARCANG90 sgARCANGBOTTOM sgARCANGLEFT "
            + "sgARCANGRIGHT sgARCANGTOP sgDIAMETER sgDISTANCE sgSAMELENGTH sgOFFSETEDGE sgSNAPANGLE sgSNAPGRID sgSNAPLENGTH sgUSEEDGE sgMERGEPOINTS").Split(' '));
        /// <summary>
        /// Asked each time the part is made again, by how often that was so far: at what of it Esc is pressed, if it is. By
        /// SolidWorks' help that is still finished, and the rollback bar is put behind it.
        /// </summary>
        public Func<int, Node?> Esc = _ => null;
        public swLengthUnit_e Unit = swLengthUnit_e.swMM;
        public List<object> Faces = new(), SomeEdges = new();
        /// <summary>Whether it tells no curve of the edge that a thread mark is on.</summary>
        public bool MarksHaveNoCurve;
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
        public readonly Dictionary<int, bool> Toggles = new() { [9] = true, [10] = true, [77] = true, [86] = true, [100] = true, [101] = false };
        /// <summary>The person's choices that are a number. When something can't be made any more SolidWorks stops there, as they have it.</summary>
        public readonly Dictionary<int, int> Numbers = new() { [AtAnError] = (int)swStopContinuePrompt_e.swContinueResponse_Stop };
        private const int AtAnError = (int)swUserPreferenceIntegerValue_e.swRebuildErrorAction;
        /// <summary>Whether a box may open about a feature that can't be made.</summary>
        public bool ShowsErrors = true;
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
        /// <summary>How often all of the part was made again, whether it changed or not.</summary>
        public int ForcedRebuilds;
        /// <summary>Whether its window is locked (`Lock`).</summary>
        public bool Locked;
        /// <summary>How far down the tree the part is made; null when it is made to the end.</summary>
        public int? BarAt;
        /// <summary>Which step the builder says it is at: what is made then belongs to it.</summary>
        public int Step = -1;
        private int ids, age;
        /// <summary>How often the part was made again, all of it or only what changed.</summary>
        public int Rebuilds;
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
            Origin = new Point(this, (SketchNode)Tree[3], 0, 0);
            ((SketchNode)Tree[3]).Points.Add(Origin);
        }

        public readonly Point Origin;
        public IEnumerable<Node> Made => Tree.Skip(4);
        /// <summary>What the part is made of now. A thread mark is where the feature is that it hangs under.</summary>
        private IEnumerable<Node> Here => Tree.Where((n, i) => (n.Under == null ? i : Tree.IndexOf(n.Under)) < (BarAt ?? Tree.Count));
        /// <summary>Whether what an edge or a face came with is made: null for one that the part has had from the start.</summary>
        private bool Has(string? since) => since == null || Here.Any(n => n.Name == since);
        /// <summary>Into the tree, at the end of what is made.</summary>
        private void Put(Node node)
        {
            Tree.Insert(BarAt ?? Tree.Count, node);
            BarAt++;
            age++;
        }
        /// <summary>The part was made again, and may have stopped half way: at what Esc was pressed, or at what can't be made. Then the bar is behind that.</summary>
        private void MadeAnew()
        {
            age++;
            var at = Esc(++Rebuilds);
            if (at == null && Numbers[AtAnError] != (int)swStopContinuePrompt_e.swContinueResponse_Continue && Here.FirstOrDefault(n => n.Fault != null || IsBroken(n)) is Node faulty)
                at = Numbers[AtAnError] == (int)swStopContinuePrompt_e.swContinueResponse_Stop ? faulty : throw Wrong("SolidWorks may open a box about what it can’t make, and wait in it");
            if (at != null && Tree.IndexOf(at) + 1 is > 0 and int behind && behind < (BarAt ?? Tree.Count)) BarAt = behind;
        }
        public Node Get(string name) => Tree.Single(n => n.Name == name);
        public SketchNode SketchOf(string step) => (SketchNode)Get(step + " sketch");

        public static Exception Wrong(string what) => new InvalidOperationException("The made-up SolidWorks: " + what);

        // ----- The program and the part

        public sealed class Application
        {
            private readonly MadeUpSolidWorks sw;
            public Application(MadeUpSolidWorks sw) => this.sw = sw;
            public object GetMathUtility() => MadeUp.Of<IMathUtility>(new Maths());
            /// <summary>SolidWorks hands a face over as another object each time it is asked for one: only this says whether it is the same.</summary>
            public int IsSame(object one, object other)
            {
                object Which(object face) => MadeUp.Behind<object>(face) switch { WoundFace wound => wound.Which, FlatFace { Which: object own } => own, Body body => body.Which, var itself => itself };
                return (int)(Which(one).Equals(Which(other)) ? swObjectEquality.swObjectSame : swObjectEquality.swObjectNotSame);
            }
            public bool GetUserPreferenceToggle(int choice) => sw.Toggles[choice];
            public void SetUserPreferenceToggle(int choice, bool on) => sw.Toggles[choice] = on;
            public int GetUserPreferenceIntegerValue(int choice) => sw.Numbers[choice];
            public bool SetUserPreferenceIntegerValue(int choice, int to) { sw.Numbers[choice] = to; return true; }
            public object? ActiveDoc => sw.Front;
            public string RevisionNumber() => "made up";
            public object GetConfigurationNames(string file) => new[] { "M3x0.5", "M4x0.7", "M6x1.0" };
            public string GetUserPreferenceStringValue(int which) => which == (int)swUserPreferenceStringValue_e.swFileLocationsDocumentTemplates ? sw.TemplateFolder : which == (int)swUserPreferenceStringValue_e.swDefaultTemplatePart || which == (int)swUserPreferenceStringValue_e.swDefaultTemplateDrawing ? typeof(MadeUpSolidWorks).Assembly.Location : "";
            public object? NewDocument(string template, int paper, double width, double height)
            {
                // SolidWorks' own blank one has nothing printed on it.
                if (Path.GetExtension(template) == ".drwdot" && Path.GetFileNameWithoutExtension(template) != "Drawing")
                {
                    if (sw.Refuses.Contains("a drawing from a sheet")) return null;
                    var on = new MadeUpDrawing(sw, 0, 0, sw.Forms[Path.GetFileNameWithoutExtension(template)]);
                    sw.Drawings.Add(on);
                    return sw.Show(on.Proxy);
                }
                if (paper != (int)swDwgPaperSizes_e.swDwgPapersUserDefined)
                {
                    // A new part has nothing in it but its own planes and its origin.
                    sw.Tree.RemoveRange(4, sw.Tree.Count - 4);
                    sw.isStale = false;
                    sw.Equations.Clear();
                    sw.Properties.Clear();
                    sw.PartPath = "";
                    return sw.Show(sw.Part);
                }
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
                if (sw.Locked) throw Wrong("a window is closed while it is locked");
                sw.Said.Add("closed");
                var closed = sw.Windows.Where(w => TitleOf(w) == title).ToList();
                sw.Windows.RemoveAll(closed.Contains);
                sw.Front = sw.Windows.LastOrDefault();
            }

            public object? OpenDoc6(string path, int type, int options, string configuration, ref int errors, ref int warnings)
            {
                if (sw.Refuses.Contains("OpenDoc6")) { errors = (int)swFileLoadError_e.swGenericError; return null; }
                if (sw.Refuses.Contains("two files of one name")) { errors = (int)swFileLoadError_e.swFileWithSameTitleAlreadyOpen; return null; }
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
            // In no order that helps: those of a thread stand in front of all that a size could be put on.
            foreach (var l in shape.Free) SomeEdges.Add(new SomeEdge(this, $"winding from {l.From} to {l.To}", 0, l.From, l.To) { Free = true, OfGroove = true }.Proxy);
            foreach (var r in shape.Rings) SomeEdges.Add(new SomeEdge(this, $"{2 * r.R} wide at {r.Middle}", 2 * r.R, r.Middle) { Ring = r }.Proxy);
            foreach (var l in shape.Lines) SomeEdges.Add(new SomeEdge(this, $"from {l.From} to {l.To}", 0, l.From, l.To).Proxy);
        }

        /// <summary>SolidWorks' own bar at the bottom of its window.</summary>
        public sealed class ProgressBar
        {
            public int Steps, At, StopAt = int.MaxValue;
            public bool Open;
            /// <summary>Told when it opens, by its title: each piece of work has one of its own.</summary>
            public Action<string>? WhenStarts;
            public bool Start(int from, int to, string title) { WhenStarts?.Invoke(title); (Steps, At, Open) = (to, 0, true); return true; }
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

        /// <summary>A transform: only what it does to a point, where it has its own middle, and of a plane its two directions and the way it faces.</summary>
        public sealed class Way
        {
            public readonly Func<double[], double[]> Of;
            public object ArrayData { get; }
            public Way(Func<double[], double[]> of, double[] middle, IEnumerable<double>? turned = null) { Of = of; ArrayData = (turned ?? new double[9]).Concat(middle).Concat(new double[] { 1, 0, 0, 0 }).ToArray(); }
        }

        /// <summary>How a plane, and what is drawn on it, lies in the part: its own middle, and its own two directions. It faces the way that a right-handed screw goes in from the first to the second.</summary>
        public readonly record struct Lie(P3 Middle, P3 Across, P3 Up)
        {
            public P3 Faces => Cross(Across, Up);
            /// <summary>So SolidWorks lays out the part's own three planes: Top upside down, and Right on its side.</summary>
            public static Lie Of(PlaneInfo plane, double level)
            {
                var middle = plane.At(new P2(0, 0), level);
                P3 back = Plus(default, One("Z"), -1);
                return plane.Name == "XY" ? new Lie(middle, One("X"), One("Y")) : plane.Name == "XZ" ? new Lie(middle, One("X"), back) : new Lie(middle, back, One("Y"));
            }
            /// <summary>A place of a sketch there, in metres, in the part; and a place of the part there, in metres too. What is beside the plane is seen straight down on it.</summary>
            public P3 InPart(double x, double y) => Plus(Plus(Middle, Across, x * 1000), Up, y * 1000);
            public double[] On(P3 p) { var from = Plus(p, Middle, -1); return new[] { Dot(from, Across) / 1000, Dot(from, Up) / 1000, Dot(from, Faces) / 1000 }; }
        }
        /// <summary>A direction turned round another, as a right-handed screw goes in along that.</summary>
        private static P3 Turned(P3 way, P3 round, double turn) => Plus(Plus(Plus(default, way, Math.Cos(turn)), Cross(round, way), Math.Sin(turn)), round, Dot(way, round) * (1 - Math.Cos(turn)));

        public sealed partial class Model : IMayBeGone
        {
            private readonly MadeUpSolidWorks sw;
            public Model(MadeUpSolidWorks sw) => this.sw = sw;
            bool IMayBeGone.IsGone => !sw.Windows.Contains(sw.Part);
            public void Lock() => sw.Locked = true;
            public void UnLock() => sw.Locked = false;

            public SketchManager SketchManager => MadeUp.Of<SketchManager>(new Drawer(sw));
            public FeatureManager FeatureManager => MadeUp.Of<FeatureManager>(new Maker(sw));
            public ModelDocExtension Extension => MadeUp.Of<ModelDocExtension>(new More(sw));
            public object SelectionManager => MadeUp.Of<SelectionMgr>(new Selection(sw));
            public object? FirstFeature() => MadeUp.Of<Feature>(new History(sw));
            public void ClearSelection2(bool all) => sw.Selected.Clear();
            // A forced rebuild makes every feature again, whether it changed or not: a thread too. Its edges are other ones then.
            public bool ForceRebuild3(bool top) { sw.ForcedRebuilds++; sw.MakeAgain(); sw.TimesCut += sw.Here.Count(n => n.Grooves.Count > 0); sw.MadeAnew(); sw.MakeEdgesAnew(); return true; }
            public bool EditRebuild3() { if (sw.MakeAgain()) sw.TimesCut += sw.Here.Count(n => n.Grooves.Count > 0); sw.MadeAnew(); return true; }
            public bool ShowFeatureErrorDialog { get => sw.ShowsErrors; set => sw.ShowsErrors = value; }
            // Each hides its own kind, and passes over the other without a word.
            public void BlankRefGeom() => Blank(n => !(n is SketchNode));
            public void BlankSketch() => Blank(n => n is SketchNode);
            public void UnblankSketch() => Blank(n => n is SketchNode, false);
            private void Blank(Func<Node, bool> kind, bool isHidden = true) { foreach (var node in sw.Selected.Select(s => s.What).OfType<Node>().Where(kind)) node.Hidden = isHidden; }
            public int Kind() => (int)swDocumentTypes_e.swDocPART;
            public string GetTitle() => sw.PartPath == "" ? "Part1" : Path.GetFileNameWithoutExtension(sw.PartPath);
            public string GetPathName() => sw.PartPath;
            public object? GetNext() => sw.After(sw.Part);
            public int GetFeatureCount() => sw.Tree.Count(n => n.Under == null);
            public int GetUpdateStamp() => sw.Changes;
            public bool Save3(int options, ref int errors, ref int warnings) { sw.Said.Add("saved the part"); return !sw.Refuses.Contains("Save3"); }
            public void ShowNamedView2(string name, int id) { }
            public void ViewZoomtofit2() { }
            public int GetUserPreferenceIntegerValue(int which) => which == (int)swUserPreferenceIntegerValue_e.swUnitsLinear ? (int)sw.Unit : (int)swAngleUnit_e.swDEGREES;
            public EquationMgr GetEquationMgr() => MadeUp.Of<EquationMgr>(new EquationList(sw));
            /// <summary>By SolidWorks' own help it may find none when one of three signs is in the name of the feature.</summary>
            public object? Parameter(string name) => name.Substring(name.IndexOf('@') + 1).IndexOfAny(new[] { '.', '/', '@' }) >= 0 ? null : sw.Dimensions().FirstOrDefault(d => d.FullName.StartsWith(name + "@") && !sw.Hides(d))?.Proxy;

            public void EditDelete() => Delete(true);

            /// <summary>`absorbed`: with what is under it, a sketch or a helix; else that stays, and can be used again.</summary>
            public void Delete(bool absorbed)
            {
                foreach (var (what, _) in sw.Selected.ToList())
                {
                    if (what is Node node) sw.Delete(node, absorbed);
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
                sw.Put(new Node(sw, "Axis" + ++sw.ids, "RefAxis") { Of = sw.Selected.Select(s => (Node)s.What).ToList() });
                return true;
            }

            // Relations and dimensions of the open sketch
            public void SketchAddConstraints(string relation) => sw.Sketching.Relate(relation);
            public object? AddHorizontalDimension2(double x, double y, double z) => sw.Sketching.Between(p => p.X, "AddHorizontalDimension2");
            public object? AddVerticalDimension2(double x, double y, double z) => sw.Sketching.Between(p => p.Y, "AddVerticalDimension2");
            public object? AddRadialDimension2(double x, double y, double z) => sw.Sketching.Across(1, "AddRadialDimension2");
            public object? AddDiameterDimension2(double x, double y, double z) => sw.Sketching.Across(2, "AddDiameterDimension2");

            // The shape
            public object? GetBodies2(int kind, bool visible) => Enumerable.Range(0, sw.Here.Any(n => n.Grooves.Count > 0) ? sw.LoosePieces : 1).Select(i => (object)MadeUp.Of<Body2>(new Body(sw, i > 0)))
                .Concat(sw.Here.Where(n => n.IsBody && !n.UsedUp).Select(n => (object)MadeUp.Of<Body2>(new Body(sw, tool: n)))).ToArray();
        }

        public SketchNode Sketching => Open ?? throw Wrong("no sketch is open");

        /// <summary>By SolidWorks' own help what one holds of a part is not valid any more once the part is made again, or something was made of it.</summary>
        public sealed class Body : IMayBeGone
        {
            private readonly MadeUpSolidWorks sw;
            private readonly bool crumb;
            private readonly int age;
            bool IMayBeGone.IsGone => age != sw.age;
            /// <summary>A groove that is a body of its own.</summary>
            public readonly Node? Tool;
            /// <summary>Which one it is: SolidWorks hands it over as another object each time.</summary>
            public object Which => Tool ?? (object)(crumb ? "a crumb" : "the part");
            public Body(MadeUpSolidWorks sw, bool crumb = false, Node? tool = null) { this.sw = sw; this.crumb = crumb; Tool = tool; age = sw.age; }
            public bool Select2(bool append, object data) => sw.Select(this, append, MadeUp.Behind<Mark1>(data).Mark);
            public object GetMassProperties(double density)
            {
                if (crumb) return new double[] { 0, 0, 0, 1e-15, 1e-10 };
                if (Tool != null) return new[] { Tool.Grooves[0].Middle.X / 1000, Tool.Grooves[0].Middle.Y / 1000, Tool.Grooves[0].Middle.Z / 1000, Tool.Grooves[0].Volume / 1e9, 1e-6 };
                double volume = sw.Here.Sum(n => sw.Does(n));
                double Middle(Func<P3, double> of) => volume == 0 ? 0 : sw.Here.Sum(n => sw.Does(n) * of(sw.At(n))) / volume / 1000;
                return new[] { Middle(p => p.X), Middle(p => p.Y), Middle(p => p.Z), volume / 1e9, 1e-6 };
            }
            /// <summary>A sound one has nothing to tell.</summary>
            public FaultEntity? Check3 => sw.CheckFails() ? throw new COMException("Error HRESULT E_FAIL has been returned from a call to a COM component.") : sw.Faults > 0 && sw.Here.Any(n => n.Grooves.Count > 0) ? MadeUp.Of<FaultEntity>(new Fault(sw.Faults)) : null;
            public object GetFaces() => sw.Faces.Where(f => sw.Has(MadeUp.Behind<FlatFace>(f).Since)).Concat(sw.WoundFaces()).ToArray();
            public object GetEdges() => sw.Refuses.Contains("GetEdges") ? throw new COMException("The server threw an exception.") : sw.SomeEdges.Where(e => MadeUp.Behind<SomeEdge>(e).IsThere).Concat(sw.WoundFaces().Where(f => MadeUp.Behind<object>(f) is WoundFace).SelectMany(f => (object[])((Face2)f).GetEdges()).Distinct()).ToArray();
            public bool GetExtremePoint(double x, double y, double z, out double ax, out double ay, out double az)
            {
                var at = Metres(x + y + z > 0 ? sw.Ends().Max : sw.Ends().Min);
                (ax, ay, az) = (at[0], at[1], at[2]);
                return true;
            }
        }

        public sealed class Fault
        {
            public int Count { get; }
            public Fault(int count) => Count = count;
        }

        /// <summary>What can be picked by its kind, by the names of SolidWorks' help for 2023 (`swSelectType_e`). By another name it picks nothing, and COAL would only hear that there was none.</summary>
        internal static void MustBeKind(string type)
        {
            if (!new[] { "EDGE", "SILHOUETTE", "DRAWINGVIEW", "EXTSKETCHPOINT", "EXTSKETCHSEGMENT" }.Contains(type)) throw Wrong($"there is nothing to pick that is called {type}");
        }

        public sealed class More
        {
            private readonly MadeUpSolidWorks sw;
            public More(MadeUpSolidWorks sw) => this.sw = sw;
            public bool SelectByID2(string name, string type, double x, double y, double z, bool append, int mark, object? callout, int option)
            {
                MustBeKind(type);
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
                    if (IsOutOfSight(first)) return false;
                    sw.Selected.Add((first, mark));
                    return true;
                }
                if (type == "EXTSKETCHPOINT" && name.StartsWith("Point1@"))
                {
                    // The first that was drawn in it.
                    var point = sw.Tree.OfType<SketchNode>().Single(s => s.Name == name.Substring(7)).All.First();
                    if (IsOutOfSight(point)) return false;
                    sw.Selected.Add((point, mark));
                    return true;
                }
                throw Wrong($"selecting {name}, a {type}");
            }
            public bool SaveAs(string path, int version, int options, object? data, ref int errors, ref int warnings)
            {
                bool copy = (options & (int)swSaveAsOptions_e.swSaveAsOptions_Copy) != 0;
                if (copy) sw.MustBeInFront(sw.Part, path);
                if (sw.Refuses.Contains("SaveAs")) { errors = 1; return false; }
                File.WriteAllText(path, $"made-up {Path.GetExtension(path)} of the part");
                if (copy) return true;
                sw.PartPath = path;
                sw.Said.Add("saved as " + path);
                return true;
            }
            public bool DeleteSelection2(int options) { new Model(sw).Delete((options & (int)swDeleteSelectionOptions_e.swDelete_Absorbed) != 0); return true; }
            public CustomPropertyManager get_CustomPropertyManager(string configuration) => MadeUp.Of<CustomPropertyManager>(new Facts(sw.Properties));
        }

        public sealed class Facts
        {
            private readonly Dictionary<string, string> all;
            public Facts(Dictionary<string, string> all) => this.all = all;
            /// <summary>It keeps so much of a text and no more, as others found.</summary>
            public int Add3(string name, int type, string value, int overwrite) { all[name] = value.Length > 1023 ? value.Substring(0, 1023) : value; return 0; }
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
            /// <summary>Of what the designer picked: its edges and its faces.</summary>
            private List<(object Proxy, swSelectType_e Type)> Picked => sw.Selected.SelectMany(s => s.What switch
            {
                SomeEdge e => new[] { (e.Proxy, swSelectType_e.swSelEDGES) },
                WindingEdge e => new[] { (e.Proxy, swSelectType_e.swSelEDGES) },
                WoundFace f => new[] { (f.Proxy, swSelectType_e.swSelFACES) },
                FlatFace f => new[] { (f.Proxy, swSelectType_e.swSelFACES) },
                _ => Array.Empty<(object, swSelectType_e)>(),
            }).ToList();
            public int GetSelectedObjectCount2(int mark) => Picked.Count;
            public int GetSelectedObjectType3(int i, int mark) => (int)Picked[i - 1].Type;
            public object GetSelectedObject6(int i, int mark) => Picked[i - 1].Proxy;
            public object? GetSelectionPoint2(int i, int mark) => null;
        }

        public sealed class Mark1 { public int Mark { get; set; } }

        /// <summary>⚠ Whether a line or a point of a sketch that is out of sight can be picked nobody has measured. Here it can't, and nothing is said.</summary>
        private static bool IsOutOfSight(object what) => (what is Segment s ? s.Of : what is Point p ? p.Of : null)?.Hidden == true;
        private bool Select(object what, bool append, int mark)
        {
            if (IsOutOfSight(what)) return false;
            if (!append) Selected.Clear();
            Selected.Add((what, mark));
            return true;
        }

        // ----- The tree

        /// <summary>
        /// The kinds of features by their names, each looked up in SolidWorks' help for 2023 (`IFeature.GetTypeName2`): the
        /// add-in finds what it looks for by these. The last two are not on that page; others have met them.
        /// </summary>
        private static readonly string[] Kinds = { "RefPlane", "RefAxis", "ProfileFeature", "Helix", "Extrusion", "Cut", "Revolution", "Fillet", "Chamfer", "LPattern", "CirPattern", "MirrorPattern", "CosmeticThread", "Sweep", "SweepCut", "SweepThread", "CombineBodies", "OriginProfileFeature", "HistoryFolder" };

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
                set
                {
                    if (sw.Tree.Any(n => n != this && n.name == value)) throw Wrong($"two features called “{value}”");
                    // An equation goes along with the name of what it drives.
                    for (int i = 0; i < sw.Equations.Count; i++) sw.Equations[i] = sw.Equations[i].Replace($"@{name}\"", $"@{value}\"");
                    name = value;
                }
            }
            /// <summary>Whether it changes the shape: a sketch, a plane, an axis and a thread mark don't.</summary>
            public bool Shapes => !(this is SketchNode) && type != "RefPlane" && type != "RefAxis" && type != "CosmeticThread" && type != "Helix";
            /// <summary>For a plane, and for what is drawn on it: beside which of the part's own it is, and how far. One at an angle is beside none, and `Askew` says how it lies.</summary>
            public PlaneInfo? Plane;
            public double Level;
            public Lie? Askew;
            public virtual Lie Lies => Askew ?? Lie.Of(Plane ?? throw Wrong($"where “{Name}” lies"), Level);
            public bool Hidden;
            /// <summary>What it is made of: a sketch, the features it repeats, the planes of an axis.</summary>
            public List<Node> Of = new();
            /// <summary>For a plane at an angle: the plane and the sketch that it was made by. It takes in neither.</summary>
            public List<Node> By = new();
            /// <summary>For a pull and a cut: how far it goes, how far the other way, and how far it narrows.</summary>
            public Dimension? Deep, Back, Lean;
            /// <summary>For a thread mark: the feature whose edge it is on. It hangs under that, and nowhere else.</summary>
            public Node? Under;
            /// <summary>What it was made with.</summary>
            public Dictionary<string, object> With = new();
            /// <summary>For a helix, how it winds; for a thread or the copies of one, what they take away.</summary>
            public Coil? Coil;
            public List<Groove> Grooves = new();
            /// <summary>For a pull onto the line of a thread: where it is, and what it adds.</summary>
            public Neck? Neck;
            public (double Volume, P3 Middle)? Adds;
            /// <summary>A body of its own beside the part, until it is used up.</summary>
            public bool IsBody, UsedUp;
            /// <summary>Works out anew where it is and what it takes, from what it is made of and from its numbers as they are by now.</summary>
            public Action? Again;
            /// <summary>Why it can't be made any more with those. Then it is broken, and does nothing to the part.</summary>
            public string? Fault;
            /// <summary>For a pattern or a mirror: how each copy is moved from what it repeats.</summary>
            public List<Func<P3, P3>> Moves = new();
            /// <summary>Where every copy of this is, those of a row that was mirrored too.</summary>
            public IEnumerable<Func<P3, P3>> Copies() => sw.Here.Where(n => n.Of.Contains(this)).SelectMany(n => n.Moves.Concat(n.Copies().SelectMany(again => n.Moves.Select<Func<P3, P3>, Func<P3, P3>>(move => p => again(move(p))))));
            public object GetFaces() => sw.FacesOf(this);
            public readonly List<Dimension> Dimensions = new();
            public readonly object Proxy;

            public Node(MadeUpSolidWorks sw, string name, string type)
            {
                this.sw = sw;
                this.name = name;
                this.type = Kinds.Contains(type) ? type : throw Wrong($"there is no kind of feature called {type}");
                Step = sw.Step;
                Proxy = this is SketchNode ? MadeUp.Of<AnySketch>(this) : MadeUp.Of<Feature>(this);
            }

            public string GetTypeName2() => type;
            public bool Select2(bool append, int mark) => sw.Here.Contains(this) ? sw.Select(this, append, mark) : throw Wrong($"“{Name}” is touched {(sw.Tree.Contains(this) ? "while the part is not made as far as it" : "after it was deleted")}");
            /// <summary>A walk through the tree meets no thread mark.</summary>
            public object? GetNextFeature() => sw.Tree.Skip(sw.Tree.IndexOf(this) + 1).FirstOrDefault(n => n.Under == null)?.Proxy;
            /// <summary>What hangs under it: the sketches it took in, which the walk through the tree meets as well, and the thread marks.</summary>
            private List<Node> Below => Of.Where(n => n is SketchNode || n.Coil != null).Concat(sw.Tree.Where(n => n.Under == this)).ToList();
            public object? GetFirstSubFeature() => Below.FirstOrDefault()?.Proxy;
            public object? GetNextSubFeature() => sw.Tree.Select(n => n.Below).First(b => b.Contains(this)).SkipWhile(n => n != this).ElementAtOrDefault(1)?.Proxy;
            public bool IsRolledBack() => !sw.Here.Contains(this) || sw.SaysRolledBack(this);
            public object? GetDefinition() => type == "CosmeticThread" ? MadeUp.Of<CosmeticThreadFeatureData>(new ThreadFacts(this)) : null;
            public object? GetSpecificFeature2() => type == "RefPlane" ? MadeUp.Of<RefPlane>(new PlaneShape(this)) : type == "Helix" ? (sw.HelixIsMute ? null : MadeUp.Of<ReferenceCurve>(new CurveOf(this))) : Proxy;
            private List<Dimension> AllShown() => Dimensions.Where(d => !sw.Hides(d) && !sw.ShowsNot(d)).Concat(Of.Where(n => n is SketchNode || n.Coil != null).SelectMany(n => n.AllShown())).ToList();
            // Those of a feature itself only while SolidWorks shows them; those of a sketch always.
            public object? GetFirstDisplayDimension() => sw.Refuses.Contains("showing the numbers of features") && !(this is SketchNode) ? null : AllShown().FirstOrDefault()?.Shown;
            public object? GetNextDisplayDimension(object shown)
            {
                var all = AllShown();
                return all.ElementAtOrDefault(all.IndexOf(MadeUp.Behind<Display>(shown).Of) + 1)?.Shown;
            }
            public int GetErrorCode2(out bool warning)
            {
                bool broken = Fault != null || sw.IsBroken(this);
                warning = !broken && sw.IsWarned(this);
                return (int)(broken || warning ? swFeatureError_e.swFeatureErrorUnknown : swFeatureError_e.swFeatureErrorNone);
            }

            public Dimension Has(string name, double value, swDimensionParamType_e type = swDimensionParamType_e.swDimensionParamTypeDoubleLinear)
            {
                var made = new Dimension(sw, this, name, value, type);
                Dimensions.Add(made);
                return made;
            }
        }

        /// <summary>SolidWorks' own folder at the top of the tree, with what was worked on last, the newest first: every feature in it stands further down as well.</summary>
        public sealed class History
        {
            private readonly MadeUpSolidWorks sw;
            private readonly Node? of;
            private const int Most = 6;
            /// <summary>`of`: one of those it lists.</summary>
            public History(MadeUpSolidWorks sw, Node? of = null) { this.sw = sw; this.of = of; }
            private List<Node> Last => sw.Made.Where(n => n.Under == null).Reverse().Take(Most).ToList();
            private object? Listed(int i) => Last.ElementAtOrDefault(i) is Node n ? MadeUp.Of<Feature>(new History(sw, n)) : null;
            public string Name => of?.Name ?? "History";
            public string GetTypeName2() => of?.GetTypeName2() ?? "HistoryFolder";
            public object? GetNextFeature() => sw.Tree[0].Proxy;
            public object? GetFirstSubFeature() => of == null ? Listed(0) : null;
            public object? GetNextSubFeature() => Listed(Last.IndexOf(of!) + 1);
            public bool Select2(bool append, int mark) => throw Wrong("a feature is touched in the list of what was worked on last");
            public object? GetFirstDisplayDimension() => null;
            public bool IsRolledBack() => sw.FolderIsRolledBack?.Invoke() ?? throw Wrong("whether SolidWorks' own folder is rolled back");
            public int GetErrorCode2(out bool warning) { warning = false; return (int)(sw.FolderIsBroken() ? swFeatureError_e.swFeatureErrorUnknown : swFeatureError_e.swFeatureErrorNone); }
        }

        public sealed class PlaneShape
        {
            private readonly Node node;
            public PlaneShape(Node node) => this.node = node;
            public MathTransform Transform
            {
                get
                {
                    var at = node.Lies;
                    return MadeUp.Of<MathTransform>(new Way(p => Metres(at.InPart(p[0], p[1])), Metres(at.Middle), new[] { at.Across, at.Up, at.Faces }.SelectMany(w => new[] { w.X, w.Y, w.Z })));
                }
            }
        }

        private void Delete(Node node, bool absorbed = true)
        {
            if (Stays(node)) return;
            foreach (var other in Tree.Where(n => (n.Of.Contains(node) || n.By.Contains(node) || (n as SketchNode)?.On == node) && n != node)) throw Wrong($"“{node.Name}” is deleted while “{other.Name}” still needs it");
            void Out(Node n)
            {
                // The bar stays where it is: between the same two.
                if (Tree.IndexOf(n) is int at && at >= 0 && at < BarAt) BarAt--;
                Tree.Remove(n);
                age++;
            }
            Out(node);
            foreach (var mark in Tree.Where(n => n.Under == node).ToList()) Out(mark);
            foreach (var body in node.Of.Where(n => n.IsBody)) body.UsedUp = false;
            if (!absorbed) return;
            foreach (var under in node.Of.Where(n => n is SketchNode || n.Coil != null))
            {
                Out(under);
                foreach (var sketch in under.Of.OfType<SketchNode>()) Out(sketch);
            }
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
                sw.isStale |= Math.Abs(SystemValue - value) > Hair;
                SystemValue = value;
                return 0;
            }
            /// <summary>What an equation gives it: an angle is rounded to the two decimals that the part shows of one.</summary>
            public double AsGiven(double value) => type == swDimensionParamType_e.swDimensionParamTypeDoubleAngular ? Math.Round(value, 2) : value;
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
                if (sw.Locked && sw.LockStopsAll) return;
                if (sw.Open != null)
                {
                    if (sw.KeepsOpen()) return;
                    sw.Open = null;
                    // By its help it makes the part again with what was drawn.
                    if (rebuild) sw.MadeAnew();
                    return;
                }
                var on = (Node)sw.Selected.Single().What;
                sw.Open = new SketchNode(sw, "Sketch" + ++sw.ids, "ProfileFeature", on.Plane, on.Level) { On = on };
                sw.Put(sw.Open);
            }

            private object Add(Segment s) { if (!sw.adding) throw Wrong("a line drawn while SolidWorks snaps"); sw.Sketching.Segments.Add(s); s.Of = sw.Sketching; return s.Proxy; }
            public object CreateLine(double a, double b, double _, double c, double d, double __) => Add(new Segment(sw, sw.Sketching.PointAt(a, b), sw.Sketching.PointAt(c, d)));
            public object CreateCenterLine(double a, double b, double _, double c, double d, double __) => Add(new Segment(sw, sw.Sketching.PointAt(a, b), sw.Sketching.PointAt(c, d)) { Construction = true });
            public object CreateCircleByRadius(double x, double y, double _, double r) => Add(new Segment(sw, sw.Sketching.PointAt(x, y), r));
            public object? Create3PointArc(double ax, double ay, double _, double bx, double by, double __, double tx, double ty, double ___)
            {
                if (sw.ArcsToRefuse > 0) { sw.ArcsToRefuse--; return null; }
                var ((mx, my), r) = Circle((ax, ay), (tx, ty), (bx, by));
                double Angle(double x, double y) => Math.Atan2(y - my, x - mx);
                double On(double angle) => angle - 2 * Math.PI * Math.Floor(angle / 2 / Math.PI);
                double whole = On(Angle(bx, by) - Angle(ax, ay)), part = On(Angle(tx, ty) - Angle(ax, ay));
                return Add(new Segment(sw, sw.Sketching.PointAt(ax, ay), sw.Sketching.PointAt(bx, by), sw.Sketching.PointAt(mx, my), r) { Turn = part < whole ? whole : whole - 2 * Math.PI });
            }
            public object CreatePoint(double x, double y, double z)
            {
                var p = sw.Sketching.PointAt(x, y);
                if (!sw.Sketching.All.Contains(p)) sw.Sketching.Points.Add(p);
                return p.Proxy;
            }
            public object? AddAlongXDimension(double x, double y, double z) => sw.Sketching.Between(p => p.X, "AddAlongXDimension");
            public object? AddAlongYDimension(double x, double y, double z) => sw.Sketching.Between(p => p.Y, "AddAlongYDimension");
            public int FullyDefineSketch(bool all, bool useRelations, int relations, bool useDimensions, int h, object? hd, int v, object? vd, int hp, int vp)
            {
                // From the part's own origin, or from a point that is no part of this sketch.
                if (sw.Selected.Count != 1 || !(sw.Selected[0].What is Point from) || from.Of == sw.Open || sw.Selected[0].Mark != 6) return (int)swAutodimStatus_e.swAutodimStatusDatumNotSupplied;
                if (sw.Refuses.Contains("FullyDefineSketch")) return (int)swAutodimStatus_e.swAutodimStatusAlgorithmFailed;
                sw.Sketching.HeldBySolidWorks = true;
                return 0;
            }
        }

        private static double Apart(Point p, Point q) => Math.Sqrt((p.X - q.X) * (p.X - q.X) + (p.Y - q.Y) * (p.Y - q.Y));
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
            /// <summary>The sketch it is in. Another one can be tied to it, and never moves it.</summary>
            public readonly SketchNode Of;
            public Point(MadeUpSolidWorks sw, SketchNode of, double x, double y) { this.sw = sw; Of = of; X = x; Y = y; id = ++sw.ids; Proxy = MadeUp.Of<SketchPoint>(this); }
            public double X { get; set; }
            public double Y { get; set; }
            public object GetID() => new[] { 0, id };
            public bool Select4(bool append, object? data) => sw.Select(this, append, data == null ? 0 : MadeUp.Behind<Mark1>(data).Mark);
        }

        public sealed class Segment
        {
            private readonly MadeUpSolidWorks sw;
            public readonly object Proxy;
            public SketchNode? Of;
            public Point? A, B, Middle;
            public double Radius;
            /// <summary>For an arc: how far it turns from its first end to its second, with its sign.</summary>
            public double Turn;
            public bool Construction;
            public Segment(MadeUpSolidWorks sw, Point a, Point b) { this.sw = sw; A = a; B = b; Proxy = MadeUp.Of<AnyLine>(this); }
            public Segment(MadeUpSolidWorks sw, Point middle, double radius) { this.sw = sw; Middle = middle; Radius = radius; Proxy = MadeUp.Of<AnyArc>(this); }
            public Segment(MadeUpSolidWorks sw, Point a, Point b, Point middle, double radius) : this(sw, middle, radius) { A = a; B = b; }
            public bool IsLine => Middle == null;
            public bool IsArc => Middle != null && A != null;
            /// <summary>How far it is from its own middle, as its points are by now.</summary>
            public double Far => IsArc ? Apart(A!, Middle!) : Radius;
            public object? GetStartPoint2() => A?.Proxy;
            public object? GetEndPoint2() => B?.Proxy;
            public object? GetCenterPoint2() => Middle?.Proxy;
            public bool Select4(bool append, object? data) => sw.Select(this, append, data == null ? 0 : MadeUp.Behind<Mark1>(data).Mark);
            /// <summary>For an arc whose points have moved: how wide it is, and how far it turns, the same way round as before.</summary>
            public void Bend()
            {
                double by = Math.Atan2(B!.Y - Middle!.Y, B.X - Middle.X) - Math.Atan2(A!.Y - Middle.Y, A.X - Middle.X);
                by -= 2 * Math.PI * Math.Floor(by / 2 / Math.PI);
                (Radius, Turn) = (Far, Turn > 0 ? by : by - 2 * Math.PI);
            }
            public (double X, double Y) WayAt(Point p) => IsLine ? (B!.X - A!.X, B.Y - A.Y) : (Middle!.Y - p.Y, p.X - Middle.X);
        }

        public sealed partial class SketchNode : Node
        {
            public Node? On;
            public readonly List<Segment> Segments = new();
            public readonly List<Point> Points = new();
            public readonly List<string> Relations = new();
            public bool HeldBySolidWorks;
            private int held;
            /// <summary>What has to come to nothing for each relation and each dimension to be true, and the dimension it is of.</summary>
            private readonly List<(Dimension? Of, Func<double> Off)> rules = new();

            public SketchNode(MadeUpSolidWorks sw, string name, string type, PlaneInfo? plane, double level) : base(sw, name, type) { Plane = plane; Level = level; Again = Settle; }

            public override Lie Lies => On?.Lies ?? base.Lies;
            public MathTransform ModelToSketchTransform => MadeUp.Of<MathTransform>(new Way(p => Lies.On(new P3(p[0] * 1000, p[1] * 1000, p[2] * 1000)), new double[3]));
            /// <summary>Where a point is as it is seen here: one of another sketch straight down on the plane of this one.</summary>
            private (double X, double Y) Seen(Point p) => p.Of == this ? (p.X, p.Y) : Lies.On(p.Of.InPart(p.X, p.Y)) is var at ? (at[0], at[1]) : default;

            /// <summary>The ends of its lines too.</summary>
            public object GetSketchPoints2() => All.Select(p => p.Proxy).ToArray();
            public object GetSketchSegments() => Segments.Select(s => s.Proxy).ToArray();
            public SketchRelationManager RelationManager => MadeUp.Of<SketchRelationManager>(new Counted(this));
            /// <summary>It counts its dimensions among its relations. Two ends that were joined are none: there is one point less.</summary>
            public sealed class Counted
            {
                private readonly SketchNode of;
                public Counted(SketchNode of) => this.of = of;
                public int GetRelationsCount(int which) => which == (int)swSketchRelationFilterType_e.swAll ? of.Relations.Count + of.Dimensions.Count : throw Wrong($"relations of the kind {which}");
            }

            /// <summary>Each point of it once.</summary>
            public IEnumerable<Point> All => Segments.SelectMany(s => new[] { s.A, s.B, s.Middle }).OfType<Point>().Concat(Points).Distinct();
            /// <summary>Those that SolidWorks holds at the part's origin by itself.</summary>
            private readonly HashSet<Point> atTheOrigin = new();
            /// <summary>For something that is drawn there: the point that is there already, or a new one.</summary>
            public Point PointAt(double x, double y)
            {
                bool IsThere(Point p) => Seen(p) is var (a, b) && Math.Sqrt((a - x) * (a - x) + (b - y) * (b - y)) < Together;
                if (!sw.KeepsPointsApart && All.FirstOrDefault(IsThere) is Point known) return known;
                var made = new Point(sw, this, x, y);
                if (!sw.KeepsPointsApart && IsThere(sw.Origin)) atTheOrigin.Add(made);
                return made;
            }

            /// <summary>Everything that can move: each point both ways, each circle's radius; an arc's two ends are as far from its middle.</summary>
            private int Free => All.Count(p => !atTheOrigin.Contains(p)) * 2
                + Segments.Count(s => !s.IsLine && !s.IsArc) - Segments.Count(s => s.IsArc);

            public int GetConstrainedStatus() => (int)(HeldBySolidWorks || held == Free ? swConstrainedStatus_e.swFullyConstrained
                : held > Free ? swConstrainedStatus_e.swOverConstrained : swConstrainedStatus_e.swUnderConstrained);

            public void Relate(string relation)
            {
                // Nothing comes back, whatever happened.
                if (!sw.Relations.Contains(relation) || (relation != "sgMERGEPOINTS" && sw.Refuses.Contains(relation))) return;
                var picked = sw.Selected.Select(s => s.What).ToList();
                var points = picked.OfType<Point>().ToList();
                var segments = picked.OfType<Segment>().ToList();
                static Func<double>[] These(params Func<double>[] all) => all;
                var holds = (relation, points.Count, segments.Count) switch
                {
                    ("sgHORIZONTAL2D", 0, 1) when segments[0].IsLine => These(() => segments[0].A!.Y - segments[0].B!.Y),
                    ("sgVERTICAL2D", 0, 1) when segments[0].IsLine => These(() => segments[0].A!.X - segments[0].B!.X),
                    ("sgHORIZONTALPOINTS2D", 2, 0) => These(() => Seen(points[0]).Y - Seen(points[1]).Y),
                    ("sgVERTPOINTS2D" or "sgVERTICALPOINTS2D", 2, 0) => These(() => Seen(points[0]).X - Seen(points[1]).X),
                    ("sgCONCENTRIC", 0, 2) => These(() => segments[0].Middle!.X - segments[1].Middle!.X, () => segments[0].Middle!.Y - segments[1].Middle!.Y),
                    ("sgSAMELENGTH", 0, 2) => These(() => segments[0].Far - segments[1].Far),
                    ("sgCOINCIDENT", 2, 0) or ("sgMERGEPOINTS", 2, 0) => These(() => Seen(points[0]).X - Seen(points[1]).X, () => Seen(points[0]).Y - Seen(points[1]).Y),
                    ("sgCOINCIDENT", 1, 1) when points[0].Of == this => These(() => Off(points[0], segments[0])),
                    ("sgTANGENT", 0, 2) => These(() => Kink(segments[0], segments[1])),
                    _ => throw Wrong($"{relation} of {points.Count} points and {segments.Count} segments"),
                };
                if (Math.Sqrt(holds.Sum(off => off() * off())) >= (relation == "sgTANGENT" ? 1e-5 : 1e-8)) throw Wrong($"{relation} is not true of the lines of “{Name}” as they are drawn");
                // Between what is one point already, and of one that is held at the origin to that, there is nothing left to do: no relation is made, and nothing said.
                bool IsFixed(Point p) => p.Of != this || atTheOrigin.Contains(p);
                if (segments.Count == 0 && (points[0] == points[1] || points.All(IsFixed))) return;
                // ⚠ Nobody has tried it for two circles round one point. Here it is one relation too many, for COAL needs none.
                if (relation != "sgMERGEPOINTS")
                {
                    held += holds.Length;
                    rules.AddRange(holds.Select(off => ((Dimension?)null, off)));
                    Relations.Add(relation);
                }
                else if (!sw.Refuses.Contains(relation)) Merge(points[0], points[1]);
                sw.WhenTied?.Invoke(this, relation);
            }

            private void Merge(Point stays, Point goes)
            {
                foreach (var s in Segments)
                {
                    if (s.A == goes) s.A = stays;
                    if (s.B == goes) s.B = stays;
                }
                if (atTheOrigin.Remove(goes)) atTheOrigin.Add(stays);
            }

            /// <summary>How far a point is from a line, or from an arc: to one side of it more than nothing, to the other less.</summary>
            private static double Off(Point p, Segment s)
            {
                if (!s.IsLine) return Apart(p, s.Middle!) - s.Far;
                var (x, y) = s.WayAt(p);
                return (x * (p.Y - s.A!.Y) - y * (p.X - s.A.X)) / Math.Sqrt(x * x + y * y);
            }

            private static double Kink(Segment a, Segment b)
            {
                var shared = new[] { a.A, a.B }.FirstOrDefault(p => p == b.A || p == b.B) ?? throw Wrong("two pieces that don’t meet can’t run on smoothly");
                var ((ax, ay), (bx, by)) = (a.WayAt(shared), b.WayAt(shared));
                return (ax * by - ay * bx) / Math.Sqrt((ax * ax + ay * ay) * (bx * bx + by * by));
            }

            /// <summary>`now`: what it measures, as the lines are by then.</summary>
            private object? Measured(Func<double> now, string call)
            {
                if (sw.Toggles[10] || sw.Toggles[100]) throw Wrong("a dimension that asks the designer something");
                if (sw.Refuses.Contains(call)) return null;
                held++;
                var made = Has("D" + (Dimensions.Count + 1), now());
                rules.Add((made, () => now() - made.SystemValue));
                sw.WhenTied?.Invoke(this, call);
                return made.Shown;
            }

            public object? Between(Func<(double X, double Y), double> along, string call)
            {
                var points = sw.Selected.Select(s => s.What as Point ?? throw Wrong("a distance of something that is no point")).ToList();
                if (points.Count != 2) throw Wrong($"a distance between {points.Count} points");
                // The one stays on that side of the other where it is.
                double At(Point p) => along(Seen(p));
                int side = At(points[0]) < At(points[1]) ? -1 : 1;
                return Measured(() => side * (At(points[0]) - At(points[1])), call);
            }

            public object? Across(int times, string call)
            {
                var one = (Segment)sw.Selected.Single().What;
                return one.IsLine ? throw Wrong("a radius of a straight line") : Measured(() => one.Far * times, call);
            }

            /// <summary>
            /// Goes along with its plane, and with its numbers: its lines move until every relation and every dimension is true
            /// again. Newton's way, from where they are (`settle` in shared/src/design/settle.ts). Where they don't hold all of
            /// it, or SolidWorks holds it by plain numbers of its own, it stays as it was drawn.
            /// </summary>
            private void Settle()
            {
                if (On != null) Level = On.Level;
                var arcs = Segments.Where(s => s.IsArc).ToList();
                var free = new List<(Func<double> Get, Action<double> Set)>();
                foreach (var p in All.Where(p => !atTheOrigin.Contains(p)))
                    free.AddRange(new (Func<double>, Action<double>)[] { (() => p.X, v => p.X = v), (() => p.Y, v => p.Y = v) });
                foreach (var s in Segments.Where(s => !s.IsLine && !s.IsArc)) free.Add((() => s.Radius, v => s.Radius = v));
                var all = rules.Where(r => r.Of == null || Dimensions.Contains(r.Of)).Select(r => r.Off)
                    .Concat(arcs.Select(s => (Func<double>)(() => s.Far - Apart(s.B!, s.Middle!)))).ToList();
                if (all.Count != free.Count) return;
                const double Little = 1e-8, Nothing = 1e-12;
                int n = all.Count;
                var before = free.Select(f => f.Get()).ToArray();
                // As in SolidWorks: with numbers that go together no more every line stays where it was.
                Exception Not(string why)
                {
                    for (int c = 0; c < n; c++) free[c].Set(before[c]);
                    return Wrong(why);
                }
                for (int turn = 0; turn < 40; turn++)
                {
                    var m = all.Select(off => { var row = new double[n + 1]; row[n] = -off(); return row; }).ToArray();
                    if (m.All(row => Math.Abs(row[n]) < Nothing))
                    {
                        foreach (var arc in arcs) arc.Bend();
                        return;
                    }
                    for (int c = 0; c < n; c++)
                    {
                        double was = free[c].Get();
                        free[c].Set(was + Little);
                        var more = all.Select(off => off()).ToArray();
                        free[c].Set(was - Little);
                        for (int r = 0; r < n; r++) m[r][c] = (more[r] - all[r]()) / 2 / Little;
                        free[c].Set(was);
                    }
                    // Gauss, with the largest number first.
                    for (int c = 0; c < n; c++)
                    {
                        int best = Enumerable.Range(c, n - c).MaxBy(r => Math.Abs(m[r][c]));
                        (m[c], m[best]) = (m[best], m[c]);
                        if (Math.Abs(m[c][c]) < 1e-9) throw Not($"something in “{Name}” is still loose with these numbers");
                        foreach (var row in m.Where((_, r) => r != c))
                        {
                            double share = row[c] / m[c][c];
                            for (int k = c; k <= n; k++) row[k] -= share * m[c][k];
                        }
                    }
                    for (int c = 0; c < n; c++) free[c].Set(free[c].Get() + m[c][n] / m[c][c]);
                }
                throw Not($"“{Name}” can’t be drawn with these numbers");
            }
        }

        // ----- The features

        public sealed partial class Maker
        {
            private readonly MadeUpSolidWorks sw;
            public Maker(MadeUpSolidWorks sw) => this.sw = sw;

            private Feature? Add(string call, string type, Action<Node> with, params (string Key, object Value)[] made)
            {
                if (sw.Refuses.Contains(call) || (sw.Locked && sw.LockStopsAll)) return null;
                if (sw.Open != null) throw Wrong("a feature while a sketch is open");
                var node = new Node(sw, type + ++sw.ids, type) { Of = sw.Selected.Select(s => s.What).OfType<Node>().ToList(), With = made.ToDictionary(m => m.Key, m => m.Value) };
                node.With["call"] = call;
                with(node);
                sw.Put(node);
                return (Feature)node.Proxy;
            }

            private void OneSketch()
            {
                if (sw.Selected.Count(s => s.What is SketchNode && s.Mark == 0) != 1) throw Wrong("one sketch must be selected");
            }

            public object? InsertRefPlane(int first, double by, int second, double c, int third, double e)
            {
                const int Coincident = 4, Distance = 8, Angle = 16, Flip = 256;
                int side = (first & Flip) != 0 ? -1 : 1;
                if ((first & ~Flip) == Angle && second == Coincident && third == 0) return AtAnAngle(side, by);
                var from = (Node)sw.Selected.Single().What;
                if ((first & ~Flip) != Distance || by <= 0 || second + third != 0) throw Wrong("a plane at no distance");
                if (from.Plane == null) throw Wrong("a plane beside one that is at an angle");
                return Add("InsertRefPlane", "RefPlane", n =>
                {
                    n.Plane = from.Plane;
                    var far = n.Has("D1", by);
                    n.Again = () => n.Level = from.Level + side * 1000 * (far.SystemValue < 0 ? sw.Below(far.SystemValue) : far.SystemValue);
                    n.Again();
                });
            }

            /// <summary>
            /// At an angle to a plane, through a line, as SolidWorks' own example has it: the plane is marked 0 and the line 1. The line has to lie along
            /// the plane, or there is none. ⚠ To which side it is turned, which way it looks and how its own directions lie nobody has measured.
            /// </summary>
            private object? AtAnAngle(int side, double by)
            {
                if (sw.Selected.Count != 2 || !(sw.Selected[0] is ({ } plane, 0) && plane is Node from && from.GetTypeName2() == "RefPlane") || !(sw.Selected[1] is ({ } picked, 1) && picked is Segment { IsLine: true } line)) throw Wrong("a plane at an angle needs a plane, marked 0, and then a line, marked 1");
                if (by <= 0 || by >= Math.PI) throw Wrong($"a plane at {by * 180 / Math.PI} degrees");
                P3 A() => line.Of!.InPart(line.A!.X, line.A.Y);
                P3 Along() => Plus(line.Of!.InPart(line.B!.X, line.B.Y), A(), -1);
                if (sw.Refuses.Contains("a plane at an angle") || Math.Abs(Dot(Along(), from.Lies.Faces)) > 1e-6) return null;
                return Add("InsertRefPlane", "RefPlane", n =>
                {
                    n.By.AddRange(new[] { from, line.Of! });
                    var far = n.Has("D1", by, swDimensionParamType_e.swDimensionParamTypeDoubleAngular);
                    n.Again = () =>
                    {
                        var way = Plus(default, Along(), 1 / Length(Along()));
                        var faces = Turned(from.Lies.Faces, way, far.SystemValue * side * (sw.PlanesTurnBack ? -1 : 1));
                        if (sw.PlanesFaceBack) faces = Plus(default, faces, -1);
                        var across = Turned(way, faces, sw.PlanesLieAskewBy * Math.PI / 180 + (sw.PlanesLieOnTheirSide ? Math.PI / 2 : 0));
                        // Its own middle is somewhere on the line.
                        n.Askew = new Lie(Plus(A(), Along(), 0.3), across, Cross(faces, across));
                    };
                    n.Again();
                });
            }

            /// <summary>How far it goes, and how far the other way when it is told to go both: then, and only then, that has to be told.</summary>
            private static void GoesSoFar(Node x, bool oneWay, double depth, double back)
            {
                if (depth <= 0 || (back > 0) == oneWay || back < 0) throw Wrong("how far it goes, or how far the other way");
                x.Deep = x.Has("D1", depth);
                if (!oneWay) x.Back = x.Has("D2", back);
            }

            public Feature? FeatureExtrusion3(bool sd, bool flip, bool dir, int t1, int t2, double depth, double d2, bool a, bool b, bool c, bool d, double e, double f, bool g, bool h, bool i, bool j, bool k, bool l, bool m, int n, double o, bool p)
            {
                OneSketch();
                var sketch = (SketchNode)sw.Selected.Single(s => s.What is SketchNode).What;
                return Add("FeatureExtrusion3", "Extrusion", x =>
                {
                    GoesSoFar(x, sd, depth, d2);
                    if (sketch.Plane == null) return;
                    x.Again = () => sw.PullOnto(x, sketch, x.Deep!.SystemValue * 1000, dir != sw.PullsBack);
                    x.Again();
                }, ("dir", dir));
            }

            public Feature? FeatureCut4(bool sd, bool flip, bool dir, int t1, int t2, double depth, double d2, bool draft, bool b, bool c, bool d, double angle, double f, bool g, bool h, bool i, bool j, bool k, bool l, bool m, bool n, bool o, bool p, int q, double r, bool s, bool t)
            {
                OneSketch();
                if (b) throw Wrong("a cut that narrows on its way back too");
                return Add("FeatureCut4", "Cut", x =>
                {
                    GoesSoFar(x, sd, depth, d2);
                    // How far it narrows is a number of its own, as in the box of the feature.
                    if (draft) x.Lean = x.Has("D" + (x.Dimensions.Count + 1), angle, swDimensionParamType_e.swDimensionParamTypeDoubleAngular);
                }, ("dir", dir));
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
                (int)swFeatureNameID_e.swFmSweepCut => MadeUp.Of<SweepFeatureData>(new ToldSweep(true)),
                (int)swFeatureNameID_e.swFmSweep => MadeUp.Of<SweepFeatureData>(new ToldSweep(false)),
                (int)swFeatureNameID_e.swFmSweepThread => MadeUp.Of<ThreadFeatureData>(new ToldThread(sw)),
                (int)swFeatureNameID_e.swFmLPattern => MadeUp.Of<LinearPatternFeatureData>(new Told("row")),
                (int)swFeatureNameID_e.swFmCirPattern => MadeUp.Of<CircularPatternFeatureData>(new Told("turn")),
                _ => throw Wrong($"a definition of kind {kind}"),
            };

            public Feature? CreateFeature(object told)
            {
                if (told is SweepFeatureData) return Sweep(MadeUp.Behind<ToldSweep>(told));
                if (told is ThreadFeatureData) return Thread(MadeUp.Behind<ToldThread>(told));
                var t = MadeUp.Behind<Told>(told);
                if (t.Is == "fillet")
                {
                    Edges(1);
                    return Add("fillet", "Fillet", x => x.Has("D1", t.DefaultRadius), ("edges", sw.Selected.Select(s => s.What).ToList()));
                }
                return t.Is == "row"
                    ? Row("row", t.D1TotalInstances, t.D1Spacing, t.D1ReverseDirection, t.GeometryPattern)
                    : Turn("turn", t.TotalInstances, t.Spacing, t.ReverseDirection, t.EqualSpacing, t.Direction2 && t.Symmetric, t.GeometryPattern);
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

            private Feature? Row(string call, int count, double spacing, bool flipped, bool faces)
            {
                var along = Along();
                if (CanNotRepeat(faces)) return null;
                if (along.GetTypeName2() == "RefPlane" && sw.Refuses.Contains("a plane as a direction")) return null;
                return Add(call, "LPattern", x =>
                {
                    var (many, far) = (x.Has("D1", count, swDimensionParamType_e.swDimensionParamTypeInteger), x.Has("D3", spacing));
                    // A plane points the way it faces, and an axis the way neither of its two planes does.
                    string way = along.Plane?.Out ?? "XYZ".Select(c => c.ToString()).Single(c => along.Of.All(p => p.Plane!.Out != c));
                    x.Again = () =>
                    {
                        double by = far.SystemValue * 1000 * (flipped ? -1 : 1);
                        sw.Repeat(x, faces, (int)Math.Round(many.SystemValue), i => p => Plus(p, One(way), by * i), _ => true);
                    };
                    x.Again();
                    if (x.Grooves.Count > 0) sw.TimesCut++;
                }, ("along", along), ("count", count), ("spacing", spacing), ("flipped", flipped), ("faces", faces));
            }

            /// <summary>Whether what is picked to repeat is a thread that this SolidWorks can't cut again. One that was taken away as a body is no feature that can be.</summary>
            private bool CanNotRepeat(bool faces) => sw.Selected.Where(s => s.Mark == 4).Select(s => (Node)s.What)
                .Any(n => n.GetTypeName2() == "CombineBodies" || (n.Grooves.Count > 0 && sw.Refuses.Contains(faces ? "copying the faces of a thread" : "cutting a thread again")));

            private Feature? Turn(string call, int count, double angle, bool flipped, bool equal, bool both, bool faces)
            {
                var round = Along();
                if (CanNotRepeat(faces)) return null;
                if (round.GetTypeName2() != "RefAxis") throw Wrong("a pattern round something that is no axis");
                if (both && sw.Refuses.Contains("both ways")) return null;
                return Add(call, "CirPattern", x =>
                {
                    var (many, far) = (x.Has("D1", count, swDimensionParamType_e.swDimensionParamTypeInteger), x.Has("D2", angle, swDimensionParamType_e.swDimensionParamTypeDoubleAngular));
                    string axis = "XYZ".Select(c => c.ToString()).Single(c => round.Of.All(p => p.Plane!.Out != c));
                    x.Again = () =>
                    {
                        var on = round.Of.Aggregate(default(P3), (at, p) => Plus(at, One(p.Plane!.Out), p.Level));
                        int own = (int)Math.Round(many.SystemValue);
                        double one = (equal ? far.SystemValue / own : far.SystemValue) * (flipped ? -1 : 1);
                        // Both ways, each side counts the one in the middle.
                        double Turn(int i) => (both ? (i % 2 == 1 ? (i + 1) / 2 : -i / 2) : i) * one;
                        sw.Repeat(x, faces, both ? 2 * own - 1 : own, i => p => Turned(p, axis, on, Turn(i)), g => g.Coil.Axis == axis);
                    };
                    x.Again();
                    if (x.Grooves.Count > 0) sw.TimesCut++;
                }, ("round", round), ("count", count), ("angle", angle), ("flipped", flipped), ("equal", equal), ("both", both), ("faces", faces));
            }

            public Feature? FeatureLinearPattern5(int n1, double s1, int n2, double s2, bool flip, bool b, string c, string d, bool faces, bool f, bool g, bool h, bool i, bool j, bool k, bool l, bool m, bool n, double o, double p, bool q, bool r) =>
                n2 == 1 ? Row("FeatureLinearPattern5", n1, s1, flip, faces) : throw Wrong("a row two ways");
            public Feature? FeatureCircularPattern5(int n, double spacing, bool flip, string a, bool faces, bool equal, bool c, bool d, bool both, bool symmetric, int n2, double s2, string e, bool f) =>
                Turn("FeatureCircularPattern5", n, spacing, flip, equal, both && symmetric, faces);

            public Feature? InsertMirrorFeature2(bool body, bool geometry, bool merge, bool knit, int scope)
            {
                if (((Node)sw.Selected.Single(s => s.Mark == 2).What).GetTypeName2() != "RefPlane" || !sw.Selected.Any(s => s.Mark == 1)) throw Wrong("a mirror needs a plane, and something to mirror");
                if (sw.Selected.Any(s => s.Mark == 1 && ((Node)s.What).Grooves.Count > 0)) throw Wrong("a mirrored thread winds the wrong way");
                var plane = ((Node)sw.Selected.Single(s => s.Mark == 2).What).Plane!;
                return Add("InsertMirrorFeature2", "MirrorPattern", x => x.Moves.Add(p => Plus(p, One(plane.Out), -2 * p.On(plane.Out))));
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
                var edge = (SomeEdge)sw.Selected.Single().What;
                return Add("InsertCosmeticThread3", "CosmeticThread", x => x.Under = sw.Here.FirstOrDefault(n => n.Name == edge.Since) ?? sw.Here.First(n => n.Shapes), ("diameter", diameter * 1000), ("depth", depth * 1000), ("note", note), ("edge", edge));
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
            /// <summary>By SolidWorks' own help: how each copy is moved from this one, when what it is on is repeated. The tree shows none of them.</summary>
            public object PatternedTransforms => of.Under!.Copies().Select(move => (object)MadeUp.Of<MathTransform>(new Way(p => Metres(move(new P3(p[0] * 1000, p[1] * 1000, p[2] * 1000))), new double[3]))).ToArray();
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
            public bool GeometryPattern { get; set; }
            public double Spacing { get; set; }
            public int TotalInstances { get; set; }
            public bool EqualSpacing { get; set; }
            public bool ReverseDirection { get; set; }
            public bool Direction2 { get; set; }
            public bool Symmetric { get; set; }
        }

        // ----- Edges of the shape

        /// <summary>The part was made again: it has other edges now. What is picked stays picked, and a mark stays on its own.</summary>
        private void MakeEdgesAnew()
        {
            var anew = new Dictionary<object, SomeEdge>();
            SomeEdge Now(SomeEdge e) => anew.TryGetValue(e.Proxy, out var now) ? now : anew[e.Proxy] = e.Anew();
            object Proxy(object e) => e is AnyEdge && MadeUp.Behind<object>(e) is SomeEdge some ? Now(some).Proxy : e;
            SomeEdges = SomeEdges.Select(Proxy).ToList();
            foreach (var face in Faces) MadeUp.Behind<FlatFace>(face).Take(Proxy);
            for (int i = 0; i < Selected.Count; i++) if (Selected[i].What is SomeEdge picked) Selected[i] = (Now(picked), Selected[i].Mark);
            foreach (var mark in Tree.Where(n => n.With.TryGetValue("edge", out var on) && on is SomeEdge)) mark.With["edge"] = Now((SomeEdge)mark.With["edge"]);
        }

        /// <summary>
        /// The curve under an edge, as SolidWorks' help for 2023 has it (`ICurveParamData`). It goes by numbers of its own: a line by
        /// how far along it is, in metres, a circle by its angle. Where the edge runs against it, the edge's two numbers are told
        /// swapped and negated, and its ends the other way round. Asked with those the curve answers with a place beside the edge, or
        /// with none: only the edge itself knows them. ⚠ Which way it tells it goes there nobody has measured: here as the curve does.
        /// </summary>
        public sealed class Under
        {
            private const double Little = 1e-9;
            private readonly Func<double, P3> at;
            private readonly double from, to;
            private readonly (P3 Middle, P3 Along, double R)? circle;
            private readonly bool isLine;
            public bool Sense { get; }
            private Under(Func<double, P3> at, double from, double to, bool against, bool isLine = false, (P3, P3, double)? circle = null) => (this.at, this.from, this.to, Sense, this.isLine, this.circle) = (at, from, to, !against, isLine, circle);

            public static Under Line(P3 a, P3 b, bool against)
            {
                var (root, way) = against ? (b, Plus(a, b, -1)) : (a, Plus(b, a, -1));
                return new Under(u => Plus(root, way, u * 1000 / Length(way)), 0, Length(way) / 1000, against, isLine: true);
            }
            /// <summary>From the start of the ring to its end, round by its third place. A circle turns left round its own line: so that points the other way where the edge runs against it.</summary>
            public static Under Circle(MadeUpShape.Ring r, bool against)
            {
                double Left(P3 a, P3 b, P3 along) { double turn = Math.Atan2(Dot(Cross(a, b), along), Dot(a, b)); return turn < -1e-9 ? turn + 2 * Math.PI : Math.Max(turn, 0); }
                var (a, by, b) = (Plus(r.From, r.Middle, -1), Plus(r.By, r.Middle, -1), Plus(r.To, r.Middle, -1));
                var along = r.Whole || Left(a, by, r.Along) <= Left(a, b, r.Along) ? r.Along : Plus(default, r.Along, -1);
                double turn = r.Whole ? 2 * Math.PI : Left(a, b, along);
                if (against) (along, a) = (Plus(default, along, -1), b);
                // Counted from somewhere on the circle, as its angle is.
                var zero = Cross(along, Math.Abs(along.X) < 0.9 ? One("X") : One("Y"));
                double start = Left(zero, a, along);
                return new Under(u => Plus(r.Middle, Plus(Plus(default, zero, r.R * Math.Cos(u) / Length(zero)), Cross(along, zero), r.R * Math.Sin(u) / Length(zero))), start, start + turn, against, circle: (r.Middle, along, r.R));
            }
            /// <summary>Any other, from 0 to 1 of the edge: it is there no further than that.</summary>
            public static Under Other(Func<double, P3> edge, bool against) => new Under(against ? u => edge(1 - u) : edge, 0, 1, against);

            public double UMinValue => Sense ? from : -to;
            public double UMaxValue => Sense ? to : -from;
            public object StartPoint => Metres(at(from));
            public object EndPoint => Metres(at(to));
            public bool IsLine() => isLine;
            public bool IsCircle() => circle != null;
            public object? CircleParams => circle is (P3 m, P3 along, double r) ? Metres(m).Concat(new[] { along.X, along.Y, along.Z, r / 1000 }).ToArray() : null;

            /// <summary>The place, and behind it as many times how it goes on from there.</summary>
            public double[]? Evaluate2(double u, int derivatives) => !isLine && circle == null && (u < from - Little || u > to + Little) ? null : Anywhere(u, derivatives);
            /// <summary>Also beyond the ends of the edge, where the curve goes on.</summary>
            public double[] Anywhere(double u, int derivatives)
            {
                const double Step = 1e-7;
                if (derivatives > 1) throw Wrong("more of a curve than its place and its way");
                return derivatives == 0 ? Metres(at(u)) : Metres(at(u)).Concat(Metres(Plus(at(u + Step), at(u - Step), -1)).Select(v => v / 2 / Step)).ToArray();
            }
            /// <summary>The same of the edge, by its own numbers. One more is behind them: a whole number in the place of a broken one, 1 when it went well.</summary>
            public object OfEdge(double u, int derivatives) => u < UMinValue - Little || u > UMaxValue + Little ? throw Wrong("a place beyond the ends of an edge")
                : Evaluate2(Sense ? u : -u, derivatives)!.Append(BitConverter.Int64BitsToDouble(1)).ToArray();
        }

        /// <summary>The same curve, when it tells its places and not which way it goes there.</summary>
        public sealed class Wayless
        {
            private readonly Under own;
            public Wayless(Under own) => this.own = own;
            public bool IsLine() => own.IsLine();
            public bool IsCircle() => own.IsCircle();
            public object? CircleParams => own.CircleParams;
            public double[]? Evaluate2(double u, int derivatives) => own.Evaluate2(u, 0);
        }

        /// <summary>An edge, as far as its curve goes. Where that begins and ends SolidWorks has only worked out once the curve is asked for.</summary>
        public abstract class OnACurve
        {
            private Under? under;
            /// <summary>None where SolidWorks tells no curve of it.</summary>
            protected abstract Under? Lies();
            public object? GetCurve() => (under = Lies()) == null ? null : MadeUp.Of<Curve>(Sw.TellsNoWay ? new Wayless(under) : under);
            private Under Worked => under ?? throw Wrong("where a curve begins and ends, before the curve is asked for");
            protected abstract MadeUpSolidWorks Sw { get; }
            public CurveParamData GetCurveParams3() => MadeUp.Of<CurveParamData>(Worked);
            public object? Evaluate2(double u, int derivatives)
            {
                if (!Worked.Sense) Sw.AskedAgainst++;
                if (Sw.EdgeAnswersAsItsCurve && !Worked.Sense) return Worked.Anywhere(u, derivatives).Append(BitConverter.Int64BitsToDouble(1)).ToArray();
                return Worked.OfEdge(u, Sw.TellsNoWay ? 0 : derivatives);
            }
        }

        public sealed class SomeEdge : OnACurve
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
            /// <summary>Neither straight nor round; and one of a groove, or where one stops, which `HasNoCurve` is asked about.</summary>
            public bool Free, OfGroove;
            public object GetClosestPointOn(double x, double y, double z) { var p = Ring!.Nearest(new P3(x * 1000, y * 1000, z * 1000)); return new[] { p.X / 1000, p.Y / 1000, p.Z / 1000 }; }
            /// <summary>A round edge, or with no diameter a straight one from `middle` to `end`.</summary>
            public SomeEdge(MadeUpSolidWorks sw, string name, double diameter, P3 middle, P3 end = default) { this.sw = sw; Name = name; this.diameter = diameter; this.middle = middle; this.end = diameter > 0 ? middle : end; Proxy = MadeUp.Of<AnyEdge>(this); }
            /// <summary>The part has other edges when it is made again, less far, or further, also where they look the same.</summary>
            public bool Gone;
            public SomeEdge Anew() { Gone = true; return new SomeEdge(sw, Name, diameter, middle, end) { Ring = Ring, Free = Free, OfGroove = OfGroove, Since = Since, Until = Until }; }
            /// <summary>What made it, for one that the part hasn't had from the start; and what cut it to pieces.</summary>
            public string? Since, Until;
            public bool IsThere => sw.Has(Since) && (Until == null || !sw.Has(Until));
            public bool Select4(bool append, object? data) => Gone ? throw Wrong($"the edge {Name} is one of the part as it was before") : sw.Select(this, append, data == null ? 0 : MadeUp.Behind<Mark1>(data).Mark);
            protected override MadeUpSolidWorks Sw => sw;
            protected override Under? Lies()
            {
                if (Gone) throw Wrong($"the edge {Name} is one of the part as it was before");
                if ((OfGroove && sw.HasNoCurve(middle)) || (sw.MarksHaveNoCurve && sw.Tree.Any(n => n.With.TryGetValue("edge", out var on) && on == this))) return null;
                if (diameter == 0) return Free ? Under.Other(u => Plus(middle, Plus(end, middle, -1), u), sw.RunsAgainst(middle, end)) : Under.Line(middle, end, sw.RunsAgainst(middle, end));
                var beside = Plus(middle, One("Y"), diameter / 2);
                var ring = Ring ?? new MadeUpShape.Ring(middle, One("X"), diameter / 2, beside, Plus(middle, One("Y"), -diameter / 2), beside);
                return Under.Circle(ring, sw.RunsAgainst(ring.From, ring.By));
            }
            // A whole round edge has no ends.
            public object? GetStartVertex() => Ring is { Whole: false } r ? new Corner(sw, r.From).Proxy : diameter > 0 ? null : new Corner(sw, middle).Proxy;
            public object? GetEndVertex() => Ring is { Whole: false } r ? new Corner(sw, r.To).Proxy : diameter > 0 ? null : new Corner(sw, end).Proxy;
            public object GetTwoAdjacentFaces2() => new object[] { new FlatFace(new double[] { 1, 0, 0 }).Proxy, new RoundSurface().Proxy };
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
            private object[] edges;
            public readonly object Proxy;
            public void Take(Func<object, object> anew) => edges = edges.Select(anew).ToArray();
            /// <summary>What made it, for one that the part hasn't had from the start, and where it is along the way it looks, in millimetres.</summary>
            public string? Since;
            public double Level;
            public FlatFace(double[] normal, params object[] edges) { this.normal = normal; this.edges = edges; Proxy = MadeUp.Of<Face2>(this); }
            public object GetSurface() => MadeUp.Of<Surface>(this);
            public bool IsPlane() => true;
            public bool IsCylinder() => false;
            public object Normal => HasNoNormal ? throw new COMException("The server threw an exception.") : normal;
            public bool HasNoNormal;
            public object GetLoops() => new object[] { MadeUp.Of<Loop2>(this) };
            public object GetEdges() => edges;
            public bool IsOuter() => true;
            public object GetBox() => Enumerable.Repeat(Level / 1000, 6).ToArray();
            public double GetArea() => 1e-6;
            public Func<object>? Body;
            /// <summary>For the wall of a groove: which one it is.</summary>
            public object? Which;
            public object GetBody() => Body!();
        }

        // ----- Equations

        private double PerUnit => Unit == swLengthUnit_e.swINCHES ? 25.4 : 1;
        private bool deleted;

        public sealed class EquationList
        {
            private readonly MadeUpSolidWorks sw;
            public EquationList(MadeUpSolidWorks sw) => this.sw = sw;
            /// <summary>By SolidWorks' own help it can crash when an equation is deleted while they are walked through: after a deletion they have to be counted anew.</summary>
            public int GetCount() { sw.deleted = false; return sw.Equations.Count; }
            private string At(int i) => sw.deleted ? throw Wrong("an equation is read after another was deleted, in the same walk") : sw.Equations[i];
            public int AngularEquationUnits { get => sw.CountsDegrees ? 1 : 2; set => sw.CountsDegrees = value == (int)swAngularEquationUnits_e.swAngularEquationUnitsDegrees; }
            public string get_Equation(int i) => At(i);
            public void set_Equation(int i, string text) { if (sw.Takes(text)) sw.Equations[i] = text; }
            public bool get_GlobalVariable(int i) => !Left(At(i)).Contains("@");
            public double get_Value(int i) => sw.CanNotWorkOut(At(i)) ? 0 : sw.WorkOut(At(i).Split('=', 2)[1]);
            public int EvaluateAll() { sw.Solve(); return 0; }
            public int Delete(int i) { sw.Equations.RemoveAt(i); sw.deleted = true; return 0; }
            private static string Left(string text) => Regex.Match(text, "^\"([^\"]+)\"").Groups[1].Value;

            public int Add2(int index, string text, bool solve)
            {
                if (!sw.Takes(text)) return -1;
                string left = Left(text);
                if (sw.Equations.Any(e => Left(e) == left)) throw Wrong($"{left} is driven twice");
                if (sw.CanNotWorkOut(text))
                {
                    if (solve) return -1;
                    sw.Equations.Add(text);
                    return sw.Equations.Count - 1;
                }
                double value = sw.WorkOut(text.Split('=', 2)[1]);
                if (left.Contains("@"))
                {
                    var driven = sw.Dimensions().SingleOrDefault(d => d.FullName == left + "@Part1.Part") ?? throw Wrong($"there is no number {left} to drive");
                    if (Math.Abs(driven.AsGiven(driven.InUnits) - driven.AsGiven(value)) > 1e-5) throw Wrong($"{text} gives {value}, and it is {driven.InUnits}");
                }
                sw.Equations.Add(text);
                if (solve && left.Contains("@") && sw.Dimensions().Single(d => d.FullName == left + "@Part1.Part").Owner is Node of
                    && sw.Tree.Any(n => n.Grooves.Count > 0 && (n == of || n.Of.Contains(of) || n.Of.Any(u => u.Of.Contains(of))))) sw.TimesCut++;
                return sw.Equations.Count - 1;
            }
        }

        /// <summary>A change of a number that is none, in metres and in radians: COAL's own are told to a millionth of a millimetre.</summary>
        private const double Hair = 1e-9;
        /// <summary>Whether a number is another one since the part was made last.</summary>
        private bool isStale;

        /// <summary>Every driven number becomes what its equation gives. The part itself follows when it is made again.</summary>
        public void Solve()
        {
            foreach (var text in Equations.Where(e => e.Split('=')[0].Contains("@") && !CanNotWorkOut(e)))
            {
                var driven = Dimensions().Single(d => d.FullName == text.Split('"')[1] + "@Part1.Part");
                double was = driven.SystemValue;
                driven.SystemValue *= driven.InUnits == 0 ? 1 : driven.AsGiven(WorkOut(text.Split('=', 2)[1])) / driven.InUnits;
                isStale |= Math.Abs(driven.SystemValue - was) > Hair;
            }
        }

        /// <summary>
        /// Makes the part again from the top of its tree down, if a number of it is another: its planes, what is drawn on them,
        /// and what is made of that. What can't be made any more is broken. Answers whether there was anything to do.
        /// </summary>
        private bool MakeAgain()
        {
            Solve();
            if (!isStale) return false;
            isStale = false;
            WhenMadeAgain?.Invoke();
            foreach (var node in Tree.ToList())
            {
                node.Fault = null;
                try { node.Again?.Invoke(); }
                catch (InvalidOperationException e)
                {
                    (node.Fault, node.Neck, node.Adds) = (e.Message, null, null);
                    node.Grooves.Clear();
                }
            }
            return true;
        }

        /// <summary>In what a `sin`, a `cos` and a `tan` in an equation take their angle, and an `atn` gives one.</summary>
        public bool CountsDegrees;

        /// <summary>Works an equation out as SolidWorks reads one: names in quotes, the four signs, brackets, `sqr`, `sin`, `cos`, `tan` and its opposite `atn`, `exp` and `log`, the natural one.</summary>
        public double WorkOut(string text)
        {
            var parts = Regex.Matches(text, "\"[^\"]+\"|[\\d.]+(?:E-?\\d+)?|sqr|sin|cos|tan|atn|exp|log|[-+*/()]").Select(m => m.Value).ToList();
            if (string.Concat(parts).Replace(" ", "") != text.Replace(" ", "")) throw Wrong($"it can’t read {text}");
            int i = 0;
            double One()
            {
                string p = parts[i++];
                if (p == "-") return -One();
                if (p == "sqr") return Math.Sqrt(One());
                double per = CountsDegrees ? Math.PI / 180 : 1;
                if (p == "sin") return Math.Sin(One() * per);
                if (p == "cos") return Math.Cos(One() * per);
                if (p == "tan") return Math.Tan(One() * per);
                if (p == "atn") return Math.Atan(One()) / per;
                if (p == "exp") return Math.Exp(One());
                if (p == "log") return Math.Log(One());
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
