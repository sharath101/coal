using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json;

namespace Coal.Design
{
    /// <summary>
    /// A thread of the part, or a repeat of ones before it (`ThreadForSolidWorks` in shared/src/design/thread-cuts.ts).
    /// COAL sends all of them, for when every step is made: one that it only marks has nothing to cut.
    /// </summary>
    public sealed class ThreadStep : Step
    {
        [JsonProperty("cut")] public ThreadCut? Cut;
        /// <summary>What a drawing calls it, for when there is nothing of it in the part.</summary>
        [JsonProperty("words")] public string Words = "";
        /// <summary>What it changes in COAL's own build, and the middle of that. 0 for one that is only marked.</summary>
        [JsonProperty("volume")] public double Volume;
        [JsonProperty("middle")] public double[]? Middle;
        [JsonIgnore] public double Takes => Math.Abs(Volume);
        /// <summary>What stands for it, or for its copies, where it isn't cut.</summary>
        [JsonProperty("marks")] public ThreadMark[] Marks = Array.Empty<ThreadMark>();
    }

    /// <summary>
    /// What is cut for a thread (`ThreadCut` in thread-cuts.ts): a groove on a plane through the line it winds round,
    /// and how it winds. COAL works all of it out; here it is carried out, and checked.
    /// </summary>
    public sealed class ThreadCut
    {
        /// <summary>The plane the groove is drawn on. It goes through the line; `Level` is how far it is from the part's own.</summary>
        [JsonProperty("plane", Required = Required.Always)] public string Plane = "";
        [JsonProperty("level")] public double Level;
        /// <summary>The way it goes, `+X`, `-Z`…, and where on that plane its line is, across it.</summary>
        [JsonProperty("way", Required = Required.Always)] public string Way = "";
        [JsonProperty("about")] public double About;
        /// <summary>Where along the line its winding begins, and how wide the circle of a helix is: it goes through the middle of the groove.</summary>
        [JsonProperty("from")] public double From;
        [JsonProperty("diameter", Required = Required.Always)] public double Diameter;
        /// <summary>How far one groove gets in a turn, and in all.</summary>
        [JsonProperty("lead", Required = Required.Always)] public double Lead;
        [JsonProperty("long", Required = Required.Always)] public double Long;
        [JsonProperty("left")] public bool Left;
        /// <summary>How many grooves wind side by side. They are one thread: right together, or taken away together.</summary>
        [JsonProperty("starts")] public int Starts = 1;
        /// <summary>What is drawn, each with what ties it down: the groove, the circle of a helix, and the line itself.</summary>
        [JsonProperty("profile", Required = Required.Always)] public SketchPlan Profile = new SketchPlan();
        [JsonProperty("circle", Required = Required.Always)] public SketchPlan Circle = new SketchPlan();
        [JsonProperty("line", Required = Required.Always)] public SketchPlan Line = new SketchPlan();
        /// <summary>How it ends, at its start and at its end.</summary>
        [JsonProperty("ends", Required = Required.Always)] public ThreadEnd[] Ends = Array.Empty<ThreadEnd>();
        /// <summary>For a metric thread: SolidWorks has a feature of its own for those.</summary>
        [JsonProperty("standard")] public StandardThread? Standard;

        [JsonIgnore] public string Axis => Way.Substring(1);
        /// <summary>1 when it goes the way its axis points, -1 when it goes back.</summary>
        [JsonIgnore] public int Sign => Way[0] == '+' ? 1 : -1;
        /// <summary>1 as a right-handed screw, -1 the other way.</summary>
        [JsonIgnore] public int Hand => Left ? -1 : 1;
        [JsonIgnore] public PlaneInfo On => PlaneInfo.Of(Plane);
        /// <summary>The plane its line stands square on, and where.</summary>
        [JsonIgnore] public PlaneInfo Square => Axis == "X" ? PlaneInfo.YZ : Axis == "Y" ? PlaneInfo.XZ : PlaneInfo.XY;
        [JsonIgnore] public P2 Middle => new P2(At(0, 0).On(Square.First), At(0, 0).On(Square.Second));
        [JsonIgnore] public double Turns => Long / Lead;
        /// <summary>
        /// All that SolidWorks is asked for, its outline too, wherever it stands: a way that isn't right for one of two alike
        /// isn't for the other. Each number is moved by a hair, for one such as 0.1875 would be rounded up here and down there.
        /// </summary>
        [JsonIgnore]
        public string Numbers => string.Join(" ", new[] { Diameter, Lead, Long }.Concat(Outline.SelectMany(p => new[] { p.A * Sign, p.B }))
            .Select(n => Math.Round(n + 1e-5, 3).ToString(CultureInfo.InvariantCulture))) + $" {Hand} {Starts} {Ends[0].How} {Ends[1].How}";

        /// <summary>A place on the groove's plane: this far along the line, and this far from it.</summary>
        public P3 At(double along, double off) =>
            On.At(Axis == On.First ? new P2(along, About + off) : new P2(About + off, along), Level);
        /// <summary>Where a helix starts.</summary>
        [JsonIgnore] public P3 Start => At(From, Diameter / 2);
        /// <summary>The places of the groove's outline, an arc's own middle too: how far along from where its winding begins, and how far from the line.</summary>
        private IEnumerable<P2> Outline => Profile.Pieces.SelectMany(p => p.Line ?? p.Arc!).Select(Seen);
        private P2 Seen(double[] p) => Axis == On.First ? new P2(p[0] - From, Math.Abs(p[1] - About)) : new P2(p[1] - From, Math.Abs(p[0] - About));

        /// <summary>
        /// Whether this lies where the groove is: in its stretch of the line, and between its bottom and its mouth, with a little
        /// more each way. Another thread round the same line has its faces nearer to it, or further from it.
        /// </summary>
        public bool Reaches(IEnumerable<P3> places)
        {
            double low = Ends.Min(e => e.At) - Lead, high = Ends.Max(e => e.At) + Lead;
            double near = Outline.Min(p => p.B), far = Outline.Max(p => p.B), more = (far - near) / 10;
            return places.All(p =>
            {
                double along = p.On(Axis), off = p.DistanceTo(At(along, 0));
                return along > low && along < high && off > near - more && off < far + more;
            });
        }

        /// <summary>
        /// Where an edge that winds as this groove does passes the plane the groove was drawn on: how far along from the
        /// groove's middle, and how far from the line. Whether that is a corner of the groove shows which side came out steep.
        /// </summary>
        public (P2 At, bool IsDrawn) Corner(Winding edge)
        {
            var (a, b) = Winding.Across(Axis);
            P3 on = At(0, 0);
            double Angle(P3 p) => Math.Atan2(p.On(b) - on.On(b), p.On(a) - on.On(a));
            double along = edge.Start.On(Axis) - From + edge.Hand * edge.Lead * (Angle(Start) - Angle(edge.Start)) / (2 * Math.PI), ridge = Lead / Starts;
            var at = new P2(along - ridge * Math.Round(along / ridge), edge.Radius);
            return (at, Profile.Pieces.SelectMany(p => p.Line ?? new[] { p.Arc![0], p.Arc[2] }).Select(Seen).Any(p =>
                Math.Abs(p.A - at.A) < Winding.Near && Math.Abs(p.B - at.B) < Winding.Near));
        }
    }

    /// <summary>
    /// How a groove ends, and where along its line: it runs out into the air (`free`); it stops on a flat wall, with its
    /// furthest edge there (`shut`); or it is cut off at a step (`flush`): then it winds on over what is narrower than the
    /// thread, and what it took there is put back.
    /// </summary>
    public sealed class ThreadEnd
    {
        [JsonProperty("at", Required = Required.Always)] public double At;
        [JsonProperty("how", Required = Required.Always)] public string How = "";
        /// <summary>
        /// The ring that is pulled from the step on, so far, to put that back: from a circle as wide as what follows there to
        /// one a little inside the groove's bottom. What lies within stays as it is, such as the bore of a hollow screw. A page
        /// from before sends the outer circle alone.
        /// </summary>
        [JsonProperty("circle")] public SketchPlan? Circle;
        [JsonProperty("far")] public double Far;
        [JsonProperty("links")] public Dictionary<string, Link> Links = new Dictionary<string, Link>();
    }

    /// <summary>A thread of the standard, by the name SolidWorks' own file has it by.</summary>
    public sealed class StandardThread
    {
        /// <summary>`M4x0.7`.</summary>
        [JsonProperty("size", Required = Required.Always)] public string Size = "";
        [JsonProperty("inside")] public bool Inside;
        /// <summary>The width over its core: what the hole of an inside thread would be by the standard, however it was drilled.</summary>
        [JsonProperty("core", Required = Required.Always)] public double Core;
        /// <summary>The round edge it starts at, how wide that is, and how far the thread goes from there.</summary>
        [JsonProperty("at", Required = Required.Always)] public double[] At = { 0, 0, 0 };
        [JsonProperty("edge", Required = Required.Always)] public double Edge;
        [JsonProperty("long", Required = Required.Always)] public double Long;
    }

    /// <summary>A thread that is only marked, as on a drawing: the round edge it starts at, and what the mark says.</summary>
    public sealed class ThreadMark
    {
        [JsonProperty("at", Required = Required.Always)] public double[] At = { 0, 0, 0 };
        [JsonProperty("edge", Required = Required.Always)] public double Edge;
        [JsonProperty("width", Required = Required.Always)] public double Width;
        [JsonProperty("long", Required = Required.Always)] public double Long;
        [JsonProperty("words", Required = Required.Always)] public string Words = "";
    }

    /// <summary>
    /// A thread of which there is nothing in the part (`MissingThread` in shared/src/design/shape.ts): what a drawing calls it,
    /// and the round edge it would start at. By its place it is known again once the designer has made it: another end of the
    /// same shaft can have a thread of the same name.
    /// </summary>
    public sealed class MissingThread
    {
        public readonly string Name;
        /// <summary>None for one that starts on a round side, or whose edge nobody knows.</summary>
        public readonly (P3 Middle, double Radius)? Edge;

        public MissingThread(string name, (P3 Middle, double Radius)? edge) { Name = name; Edge = edge; }

        private const string At = " @ ";
        /// <summary>As the part keeps it: `M4 × 0.7 @ 12, 0, 5, 1.65`.</summary>
        public override string ToString() => Edge is (P3 p, double r) ? Name + At + FormattableString.Invariant($"{p.X:0.####}, {p.Y:0.####}, {p.Z:0.####}, {r:0.####}") : Name;
        /// <summary>What isn't written so, as when somebody has changed it, is a name.</summary>
        public static MissingThread Read(string kept)
        {
            var parts = kept.Split(new[] { At }, StringSplitOptions.None);
            var n = parts.Last().Split(',').Select(v => double.TryParse(v, NumberStyles.Float, CultureInfo.InvariantCulture, out double number) ? number : (double?)null).OfType<double>().ToList();
            return parts.Length == 2 && n.Count == 4 ? new MissingThread(parts[0], (new P3(n[0], n[1], n[2]), n[3])) : new MissingThread(kept, null);
        }
    }

    /// <summary>
    /// One way of cutting a groove (`ThreadWay` in thread-cuts.ts). COAL sends the ways in the order they are tried:
    /// which of them a SolidWorks takes only that SolidWorks can tell. There is no list of them here: where none is sent,
    /// threads are marked.
    /// </summary>
    public sealed class ThreadWay
    {
        [JsonProperty("name", Required = Required.Always)] public string Name = "";
        /// <summary>Along a `helix`; along the straight `line` itself, turning as it goes; or by SolidWorks' `own` Thread.</summary>
        [JsonProperty("goes", Required = Required.Always)] public string Goes = "";
        /// <summary>By the `newer` call (`CreateDefinition`), or by the `older` one from before SolidWorks 2018.</summary>
        [JsonProperty("call")] public string Call = "older";
        /// <summary>Align with end faces, and the path alignment: 0 as it is, 10 with minimum twist.</summary>
        [JsonProperty("toFaces")] public bool ToFaces;
        [JsonProperty("align")] public int Align;
        /// <summary>Along the straight line: the twist turned round.</summary>
        [JsonProperty("turned")] public bool Turned;
        /// <summary>The groove as a body of its own, which is then taken away.</summary>
        [JsonProperty("body")] public bool Body;
        /// <summary>Only in the self-test, for what it tells: no part keeps it.</summary>
        [JsonProperty("onlyTested")] public bool OnlyTested;

        /// <summary>For the log: SolidWorks gives no reason when it makes nothing, so what it was asked is all there is to go by.</summary>
        public override string ToString() => Goes == "own" ? "its own dialog’s settings"
            : $"{Call} call, {(ToFaces ? "" : "not ")}to the end faces, path alignment {Align}{(Turned ? ", twist turned round" : "")}";
    }

    /// <summary>How a curve winds round a line of the part, told from its ends and from one place between them.</summary>
    public sealed class Winding
    {
        /// <summary>Two places nearer than this are one, in millimetres.</summary>
        public const double Near = 0.02;
        /// <summary>How far it is from the line, how far it goes in one turn, and how far along in all, with its sign.</summary>
        public readonly double Radius, Lead, Along;
        /// <summary>How much nearer to the line or further from it its ends are.</summary>
        public readonly double Sways;
        /// <summary>1 as a right-handed screw, -1 the other way.</summary>
        public readonly int Hand;
        public readonly P3 Start, End;

        private Winding(double radius, double lead, double along, double sways, int hand, P3 start, P3 end) { Radius = radius; Lead = lead; Along = along; Sways = sways; Hand = hand; Start = start; End = end; }

        /// <summary>The same curve, followed from its other end: it goes back, and winds with the same hand.</summary>
        public Winding FromItsEnd() => new Winding(Radius, Lead, -Along, Sways, Hand, End, Start);

        /// <summary>The two directions across a line: a turn from the first to the second goes round it as a right-handed screw.</summary>
        public static (string First, string Second) Across(string axis) => axis == "X" ? ("Y", "Z") : axis == "Y" ? ("Z", "X") : ("X", "Y");

        /// <summary>`place`: somewhere on it, and `way`: the way it goes there, however long. Null for a curve that doesn't wind round this line.</summary>
        public static Winding? Of(P3 start, P3 end, P3 place, P3 way, P3 on, string axis)
        {
            var (a, b) = Across(axis);
            double Off(P3 p) => Math.Sqrt(Math.Pow(p.On(a) - on.On(a), 2) + Math.Pow(p.On(b) - on.On(b), 2));
            double x = place.On(a) - on.On(a), y = place.On(b) - on.On(b), far = Off(place);
            double round = x * way.On(b) - y * way.On(a), along = way.On(axis), speed = Math.Sqrt(way.On(a) * way.On(a) + way.On(b) * way.On(b) + along * along);
            if (far < 1e-3 || speed == 0 || Math.Abs(round) < 1e-6 * speed * far || Math.Abs(along) < 1e-6 * speed) return null;
            return new Winding(far, 2 * Math.PI * Math.Abs(along) * far * far / Math.Abs(round), end.On(axis) - start.On(axis),
                Math.Max(Math.Abs(Off(start) - far), Math.Abs(Off(end) - far)), Math.Sign(round * along), start, end);
        }

        public override string ToString() => $"{(Hand > 0 ? "right" : "left")}-handed, {2 * Radius:0.###} wide, {Lead:0.####} a turn, from {Start} on for {Along:0.###}";
    }

    /// <summary>
    /// What the faces of a groove say of it. Its volume and the middle of that can't tell a left-handed thread from a
    /// right-handed one, nor one that runs a little into the head.
    /// </summary>
    public sealed class GrooveRead
    {
        /// <summary>The edges that wind round its line.</summary>
        public readonly IReadOnlyList<Winding> Winds;
        /// <summary>The flat faces its line lies in, from where to where along it: there the groove stops inside the part.</summary>
        public readonly IReadOnlyList<(double From, double To)> Walls;

        public GrooveRead(IReadOnlyList<Winding> winds, IReadOnlyList<(double From, double To)> walls) { Winds = winds; Walls = walls; }

        /// <summary>Those that get as far in a turn as they should. Where a groove runs out over a bevel or a ball its edge there winds in its own way.</summary>
        private List<Winding> Told(ThreadCut cut) => Winds.Where(w => Math.Abs(w.Lead - cut.Lead) <= 0.005 * cut.Lead).ToList();

        /// <summary>What is wrong with it; empty when nothing is.</summary>
        public string Wrong(ThreadCut cut)
        {
            var winds = Told(cut);
            if (winds.Count < 2) return $"no edges can be read of it that get {cut.Lead:0.###} further in a turn";
            if (winds.Any(w => w.Hand != cut.Hand)) return "it winds the other way";
            for (int i = 0; i < 2; i++)
            {
                var (end, name) = (cut.Ends[i], i == 0 ? "start" : "end");
                // How far past the told place, away from the thread.
                double Past(double along) => (along - end.At) * (i == 0 ? -cut.Sign : cut.Sign);
                double past = winds.SelectMany(w => new[] { w.Start.On(cut.Axis), w.End.On(cut.Axis) }).Concat(Walls.SelectMany(w => new[] { w.From, w.To })).Max(Past);
                if (past > Winding.Near) return $"at its {name} it goes {past:0.###} further than {end.At:0.###}";
                var walls = Walls.Where(w => IsAt(i, w, cut)).Select(w => Math.Max(Past(w.From), Past(w.To))).ToList();
                int should = end.How == "shut" ? cut.Starts : 0;
                if (walls.Count != should) return $"at its {name} it stops on {walls.Count} flat walls, and not {should}";
                if (walls.Any(w => w < -Winding.Near)) return $"at its {name} it stops {-walls.Min():0.###} before {end.At:0.###}";
            }
            return "";
        }

        private static bool IsAt(int end, (double From, double To) wall, ThreadCut cut)
        {
            double Off(int i) => Math.Abs((wall.From + wall.To) / 2 - cut.Ends[i].At);
            return Off(end) < Off(1 - end);
        }

        /// <summary>All of it, for the log.</summary>
        public string InWords(ThreadCut cut)
        {
            var winds = Told(cut);
            if (winds.Count == 0) return $"{Winds.Count} edges wind, none by {cut.Lead:0.###}";
            var corners = winds.Select(cut.Corner).ToList();
            var elsewhere = corners.Where(c => !c.IsDrawn).Select(c => c.At.ToString()).Distinct().ToList();
            var reach = winds.SelectMany(w => new[] { w.Start.On(cut.Axis), w.End.On(cut.Axis) }).ToList();
            return $"{winds.Count} edges wind {string.Join(" and ", winds.Select(w => w.Hand > 0 ? "right-handed" : "left-handed").Distinct())} by {winds.Average(w => w.Lead):0.####}, as far from the line all along to {winds.Max(w => w.Sways):0.####}, "
                + (elsewhere.Count == 0 ? "all at the corners that were drawn" : $"not at the corners that were drawn: {string.Join(" ", elsewhere)}")
                + $"; from {reach.Min():0.###} to {reach.Max():0.###} (told: {string.Join(", ", cut.Ends.Select(e => $"{e.How} at {e.At:0.###}"))})"
                + (Walls.Count == 0 ? "; no flat wall" : $"; flat walls {string.Join(", ", Walls.Select(w => $"{w.From:0.###} to {w.To:0.###}"))}");
        }
    }
}
