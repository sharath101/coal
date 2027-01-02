using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Coal.Design
{
    /// <summary>
    /// The building steps COAL sends, with every number worked out (`SolidStep` in
    /// shared/src/design/steps.ts, which says what each kind means). They were checked before they
    /// came; what is read here is only that they are steps this add-in knows.
    /// </summary>
    public class Step
    {
        [JsonProperty("do", Required = Required.Always)] public string Do = "";
        [JsonProperty("name", Required = Required.Always)] public string Name = "";
        [JsonProperty("plane")] public string? Plane;
        [JsonProperty("outline")] public Outline? Outline;
        [JsonProperty("from")] public double From;
        [JsonProperty("to")] public double To;
        [JsonProperty("axis")] public string? Axis;
        [JsonProperty("points")] public double[][]? Points;
        [JsonProperty("at")] public double[][]? At;
        [JsonProperty("diameter")] public double Diameter;
        [JsonProperty("countersink")] public Countersink? Countersink;
        [JsonProperty("counterbore")] public Counterbore? Counterbore;
        /// <summary>One name for a repeat, a list for a mirror.</summary>
        [JsonProperty("of")] public JToken? Of;
        [JsonProperty("spacing")] public double Spacing;
        [JsonProperty("count")] public int Count;
        [JsonProperty("angle")] public double Angle;
        [JsonProperty("edges")] public EdgePick[]? Edges;
        [JsonProperty("radius")] public double Radius;
        [JsonProperty("size")] public double Size;
        /// <summary>For a repeat along a bend: the middle of its circle, and how far each copy is turned from the last.</summary>
        [JsonProperty("centre")] public double[]? Centre;
        [JsonProperty("turn")] public double Turn;
        /// <summary>A thread in a hole; for a thread on a shaft, `face`, `at` and `length` say where it is, and the step itself what it is.</summary>
        [JsonProperty("thread")] public ThreadData? Thread;
        [JsonProperty("face")] public string? Face;
        [JsonProperty("pitch")] public double Pitch;
        /// <summary>How much of the shaft stays plain before the thread begins, and how long the thread is from there.</summary>
        [JsonProperty("skip")] public double Skip;
        [JsonProperty("length")] public double Length;
        /// <summary>What its thread is marked with. A page from before COAL told that sends none.</summary>
        [JsonProperty("mark")] public MarkData? Mark;
        /// <summary>What it draws and what ties that down; `Top` for the wider mouth of a hole. Older proposals have none.</summary>
        [JsonProperty("sketch")] public SketchPlan? Sketch;
        [JsonProperty("top")] public SketchPlan? Top;
        /// <summary>How a hole, a cut or a pull is tilted; and what ties down the lines that its plane is turned about.</summary>
        [JsonProperty("tilt")] public TiltData? Tilt;
        [JsonProperty("stands")] public StandsData? Stands;
        /// <summary>What drives the numbers of the feature itself, such as its `depth`.</summary>
        [JsonProperty("links")] public Dictionary<string, Link> Links = new Dictionary<string, Link>();
        /// <summary>The designer's sizes that something of it should follow and can't.</summary>
        [JsonProperty("loose")] public string[] Loose = Array.Empty<string>();

        public IReadOnlyList<string> Sources() =>
            Of is JArray many ? many.ToObject<string[]>()!
            : Of != null ? new[] { (string)Of! }
            : Array.Empty<string>();
    }

    /// <summary>`SolidTilt` in shared/src/design/steps.ts: every number of a tilt, worked out by COAL.</summary>
    public sealed class TiltData
    {
        /// <summary>The place on its plane that a cut or a pull is turned about; a hole has its own places.</summary>
        [JsonProperty("about")] public double[] About = { 0, 0 };
        [JsonProperty("level")] public double Level;
        [JsonProperty("ways", Required = Required.Always)] public TiltWay[] Ways = Array.Empty<TiltWay>();
        [JsonProperty("on", Required = Required.Always)] public double On;
        [JsonProperty("back")] public double Back;
        [JsonProperty("first", Required = Required.Always)] public double[] First = { 0, 0, 0 };
        [JsonProperty("second", Required = Required.Always)] public double[] Second = { 0, 0, 0 };
        [JsonProperty("way", Required = Required.Always)] public double[] Way = { 0, 0, 0 };
    }

    public sealed class TiltWay
    {
        [JsonProperty("toward", Required = Required.Always)] public string Toward = "";
        /// <summary>As somebody sees it from the side, for the words; and how far the plane is turned for it.</summary>
        [JsonProperty("by")] public double By;
        [JsonProperty("turn", Required = Required.Always)] public double Turn;
    }

    /// <summary>`Stands` in shared/src/design/ties.ts: the line that a plane is turned about, for each place of a hole, and the one for the second time.</summary>
    public sealed class StandsData
    {
        [JsonProperty("starts")] public SketchPlan[] Starts = Array.Empty<SketchPlan>();
        [JsonProperty("again")] public SketchPlan? Again;
    }

    public sealed class Outline
    {
        [JsonProperty("shape", Required = Required.Always)] public string Shape = "";
        [JsonProperty("at")] public double[] At = { 0, 0 };
        [JsonProperty("length")] public double Length;
        [JsonProperty("width")] public double Width;
        [JsonProperty("corner")] public double Corner;
        [JsonProperty("diameter")] public double Diameter;
        [JsonProperty("along")] public string? Along;
        [JsonProperty("points")] public double[][]? Points;
        /// <summary>The lines and arcs of an outline that turns smoothly, whatever kind it is: COAL worked them out.</summary>
        [JsonProperty("pieces")] public PieceData[]? Pieces;
    }

    /// <summary>One piece as COAL sends it: a straight side, an arc through three places, or a whole circle.</summary>
    public sealed class PieceData
    {
        [JsonProperty("line")] public double[][]? Line;
        [JsonProperty("arc")] public double[][]? Arc;
        [JsonProperty("circle")] public double[]? Circle;
        [JsonProperty("diameter")] public double Diameter;
        /// <summary>The line an outline is turned round, not a side of it.</summary>
        [JsonProperty("centre")] public bool Centre;

        public Piece Piece()
        {
            P2 At(double[] p) => new P2(p[0], p[1]);
            return Line != null ? Design.Piece.Line(At(Line[0]), At(Line[1]))
                : Arc != null ? Design.Piece.Arc(At(Arc[0]), At(Arc[1]), At(Arc[2]))
                : Circle != null ? Design.Piece.Circle(At(Circle), Diameter)
                : throw new TooOldException("a piece that is no line, arc or circle");
        }
    }

    /// <summary>
    /// A sketch with everything that holds it in place (`Sketch` in shared/src/design/ties.ts). COAL
    /// works out which relations and dimensions it needs, exactly enough of them: here they are only
    /// carried out.
    /// </summary>
    public sealed class SketchPlan
    {
        [JsonProperty("pieces")] public PieceData[] Pieces = Array.Empty<PieceData>();
        [JsonProperty("points")] public PlanPoint[] Points = Array.Empty<PlanPoint>();
        [JsonProperty("ties")] public Tie[] Ties = Array.Empty<Tie>();
    }

    public sealed class PlanPoint
    {
        [JsonProperty("at", Required = Required.Always)] public double[] At = { 0, 0 };
        /// <summary>`end` of a piece, `middle` of the piece `Of`, or a `guide` that is only there to be measured to.</summary>
        [JsonProperty("is", Required = Required.Always)] public string Is = "";
        [JsonProperty("of")] public int Of = -1;
    }

    public sealed class Tie
    {
        [JsonProperty("tie", Required = Required.Always)] public string Kind = "";
        [JsonProperty("piece")] public int Piece = -1;
        [JsonProperty("pieces")] public int[] Pieces = Array.Empty<int>();
        [JsonProperty("point")] public int Point = -1;
        /// <summary>Two points; null is the part's own origin.</summary>
        [JsonProperty("points")] public int?[] Points = Array.Empty<int?>();
        /// <summary>The plane's first direction (0) or its second (1).</summary>
        [JsonProperty("way")] public int Way;
        [JsonProperty("value")] public double Value;
        [JsonProperty("name")] public string? Name;
        [JsonProperty("equation")] public string? Equation;
    }

    /// <summary>What drives a number: a size by its name, or a formula over the sizes.</summary>
    public sealed class Link
    {
        [JsonProperty("name")] public string? Name;
        [JsonProperty("equation")] public string? Equation;
    }

    /// <summary>One of the designer's sizes.</summary>
    public sealed class SizeValue
    {
        [JsonProperty("name", Required = Required.Always)] public string Name = "";
        [JsonProperty("value", Required = Required.Always)] public double Value;
        [JsonProperty("unit")] public string Unit = "mm";
    }

    public sealed class ThreadData
    {
        [JsonProperty("diameter")] public double Diameter;
        [JsonProperty("pitch")] public double Pitch;
        [JsonProperty("depth")] public double Depth;
    }

    /// <summary>
    /// What is written on the mark that stands for a thread, and how wide it is drawn. A drawing takes the thread's name
    /// from there, and only COAL knows what one is called (`markWords` in shared/src/design/threads.ts).
    /// </summary>
    public sealed class MarkData
    {
        [JsonProperty("words", Required = Required.Always)] public string Words = "";
        [JsonProperty("width", Required = Required.Always)] public double Width;
    }

    public sealed class Countersink
    {
        [JsonProperty("diameter")] public double Diameter;
        [JsonProperty("angle")] public double Angle;
    }

    public sealed class Counterbore
    {
        [JsonProperty("diameter")] public double Diameter;
        [JsonProperty("depth")] public double Depth;
    }

    public sealed class EdgePick
    {
        [JsonProperty("pick", Required = Required.Always)] public string Pick = "";
        [JsonProperty("face")] public string? Face;
        [JsonProperty("which")] public string? Which;
        [JsonProperty("axis")] public string? Axis;
        [JsonProperty("diameter")] public double Diameter;
    }

    public sealed class DimensionChange
    {
        [JsonProperty("dimension", Required = Required.Always)] public string Dimension = "";
        [JsonProperty("to")] public double To;
    }

    /// <summary>Something could not be done, in words for the designer.</summary>
    public class DesignException : Exception
    {
        public DesignException(string message) : base(message) { }

        /// <summary>Under this an error that nobody foresaw has the sentences on what stayed in the designer's own part (`Data`).</summary>
        public const string Stayed = "stayed";

        /// <summary>
        /// What went wrong, for the designer. Of what nobody foresaw only its kind is told, the one word of it that helps us; the log has
        /// all of it. What stayed in their own part stands behind that word: the page shows what is in the brackets.
        /// </summary>
        public static string InWords(Exception e) => e is DesignException ? e.Message : $"something unexpected went wrong ({e.GetType().Name}{(e.Data[Stayed] is string stayed ? "." + stayed : "")}). The log says more.";
    }

    /// <summary>
    /// The page asks for something that came after this COAL in SolidWorks. `Unknown`: what that is, for the log. The designer
    /// reads what of theirs it is about, such as the step, by the name they know it by.
    /// </summary>
    public sealed class TooOldException : DesignException
    {
        public readonly string Unknown;
        public TooOldException(string unknown, string? about = null) : base(about == null
            ? "COAL in SolidWorks needs an update before it can do this. Ask us for it."
            : $"COAL in SolidWorks needs an update for this: it doesn’t know {about} yet. Ask us for it.") => Unknown = unknown;
    }

    /// <summary>Nothing went wrong: the designer stopped it, or SolidWorks is still at something else. COAL takes that for no refusal of the part.</summary>
    public sealed class StoppedException : DesignException
    {
        /// <summary>Whether they pressed Esc for it. A window that they close, or a click, stops it too.</summary>
        public readonly bool IsMeant;
        public StoppedException(string message, bool isMeant = true) : base(message) => IsMeant = isMeant;
    }
}
