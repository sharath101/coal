using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json;

namespace Coal.Design
{
    /// <summary>
    /// A part's 2D drawing as COAL worked it out (`DrawingPlan` in shared/src/design/drawing.ts):
    /// the sheet, the views, the sizes and where each goes. Places on the sheet are millimetres from
    /// its lower left corner; places in the part are in the part's own frame.
    /// </summary>
    public sealed class DrawingPlan
    {
        [JsonProperty("sheet", Required = Required.Always)] public SheetSize Sheet = new SheetSize();
        /// <summary>2 to 1 is twice as large as the part.</summary>
        [JsonProperty("scale", Required = Required.Always)] public double[] Scale = { 1, 1 };
        [JsonProperty("views", Required = Required.Always)] public DrawnView[] Views = Array.Empty<DrawnView>();
        [JsonProperty("sizes", Required = Required.Always)] public DrawnSize[] Sizes = Array.Empty<DrawnSize>();
        /// <summary>What stands beside the drawing itself, such as what the critical marks mean.</summary>
        [JsonProperty("notes")] public SheetNote[] Notes = Array.Empty<SheetNote>();
    }

    public sealed class SheetSize
    {
        [JsonProperty("width")] public double Width;
        [JsonProperty("height")] public double Height;
        /// <summary>The company's own sheet it is drawn on, by the name of its file. None: a plain one.</summary>
        [JsonProperty("form")] public string? Form;
        /// <summary>How high the text of a size is on it.</summary>
        [JsonProperty("text")] public double Text = 3.5;
        /// <summary>What goes into its title block.</summary>
        [JsonProperty("fill")] public SheetFill[] Fill = Array.Empty<SheetFill>();
    }

    /// <summary>One line of the title block: into a property its text follows, over a note, or as a new note.</summary>
    public sealed class SheetFill
    {
        [JsonProperty("text", Required = Required.Always)] public string Text = "";
        [JsonProperty("into", Required = Required.Always)] public FillPlace Into = new FillPlace();
    }

    public sealed class FillPlace
    {
        [JsonProperty("property")] public string? Property;
        /// <summary>Whose property it is: `part` or `drawing`.</summary>
        [JsonProperty("of")] public string? Of;
        [JsonProperty("note")] public string? Note;
        /// <summary>The lower left corner of a new note, and how high its text is.</summary>
        [JsonProperty("at")] public double[]? At;
        [JsonProperty("high")] public double High;
    }

    /// <summary>`at`: the middle of its foot.</summary>
    public sealed class SheetNote
    {
        [JsonProperty("text", Required = Required.Always)] public string Text = "";
        [JsonProperty("at", Required = Required.Always)] public double[] At = new double[2];
    }

    public sealed class DrawnView
    {
        [JsonProperty("key", Required = Required.Always)] public string Key = "";
        [JsonProperty("make", Required = Required.Always)] public HowMade Make = new HowMade();
        /// <summary>Which way of the part is to the right in it, and which is up.</summary>
        [JsonProperty("right", Required = Required.Always)] public double[] Right = new double[3];
        [JsonProperty("up", Required = Required.Always)] public double[] Up = new double[3];
        /// <summary>The place in the part that is the middle of the view, and where on the sheet that is.</summary>
        [JsonProperty("middle", Required = Required.Always)] public double[] Middle = new double[3];
        [JsonProperty("at", Required = Required.Always)] public double[] At = new double[2];
        /// <summary>Its own scale, where that is not the sheet's.</summary>
        [JsonProperty("scale")] public double[]? Scale;
        /// <summary>Shaded, as a picture of the part.</summary>
        [JsonProperty("shaded")] public bool Shaded;
    }

    /// <summary>`named`: one SolidWorks has a name for. `beside`: folded out of another. `cut`: through another.</summary>
    public sealed class HowMade
    {
        [JsonProperty("how", Required = Required.Always)] public string How = "";
        [JsonProperty("name")] public string? Name;
        /// <summary>Turned on the sheet, in degrees, the way a clock's hands don't go.</summary>
        [JsonProperty("turned")] public double Turned;
        [JsonProperty("of")] public string? Of;
        [JsonProperty("from")] public double[]? From;
        [JsonProperty("to")] public double[]? To;
        [JsonProperty("letter")] public string? Letter;
    }

    /// <summary>How far a size may be off, as the designer said: above and below.</summary>
    public sealed class SizeTolerance
    {
        [JsonProperty("upper", Required = Required.Always)] public double Upper;
        [JsonProperty("lower", Required = Required.Always)] public double Lower;
        public bool IsEven => Math.Abs(Upper + Lower) < 5e-4 && Upper > 0;

        private static string Signed(double n) =>
            Math.Abs(n) < 5e-4 ? "0.00" : (n > 0 ? "+" : "-") + Math.Abs(n).ToString("0.00", CultureInfo.InvariantCulture);
        /// <summary>In one line, as COAL writes it in a list.</summary>
        public override string ToString() =>
            IsEven ? "±" + Upper.ToString("0.00", CultureInfo.InvariantCulture) : $"{Signed(Upper)}/{Signed(Lower)}";
    }

    public sealed class DrawnSize
    {
        [JsonProperty("key", Required = Required.Always)] public string Key = "";
        /// <summary>What it must read, in millimetres.</summary>
        [JsonProperty("value", Required = Required.Always)] public double Value;
        /// <summary>`length`, `diameter`, `radius`, `bevel`, `square`, `hex`, or `words` alone: the name of a thread.</summary>
        [JsonProperty("what", Required = Required.Always)] public string What = "";
        [JsonProperty("angle")] public double? Angle;
        [JsonProperty("words")] public string? Words;
        /// <summary>What comes after the number: how deep a hole goes.</summary>
        [JsonProperty("after")] public string? After;
        [JsonProperty("count")] public int Count = 1;
        [JsonProperty("tolerance")] public SizeTolerance? Tolerance;
        /// <summary>For QC to inspect.</summary>
        [JsonProperty("critical")] public bool Critical;
        /// <summary>The first way is where it belongs. The others are for when SolidWorks refuses that.</summary>
        [JsonProperty("ways", Required = Required.Always)] public DrawnWay[] Ways = Array.Empty<DrawnWay>();

        /// <summary>What comes before SolidWorks' own number: whether QC looks at it, how many there are, and what kind of width it is.</summary>
        public string Before => (Critical ? "● " : "") + (Count > 1 ? $"{Count}x " : "") + (What == "square" ? "□" : What == "hex" ? "HEX " : "");

        /// <summary>What the drawing says there, as on COAL's own picture of it (`textOf` in shared/src/design/drawing.ts).</summary>
        public string Text =>
            Before
            + (What == "words" ? Words
                : (What == "diameter" ? "Ø" : What == "radius" ? "R" : "")
                    + Value.ToString("0.00", CultureInfo.InvariantCulture)
                    + (What == "bevel" ? $" X {(Angle ?? 45).ToString("0.##", CultureInfo.InvariantCulture)}°" : ""))
            + (Tolerance == null ? "" : " " + Tolerance)
            + After;
    }

    public sealed class DrawnWay
    {
        [JsonProperty("view", Required = Required.Always)] public string View = "";
        /// <summary>`across`, `up`, `circle`, `radius`, `bevel`, or `note` for the text alone.</summary>
        [JsonProperty("as", Required = Required.Always)] public string As = "";
        [JsonProperty("on", Required = Required.Always)] public DrawnPick[] On = Array.Empty<DrawnPick>();
        [JsonProperty("at", Required = Required.Always)] public double[] At = new double[2];
    }

    /// <summary>What a size is put on: a round edge, the end of a straight one, an arc, or whatever line the view shows there.</summary>
    public sealed class DrawnPick
    {
        [JsonProperty("ring")] public double[]? Ring;
        [JsonProperty("radius")] public double Radius;
        [JsonProperty("corner")] public double[]? Corner;
        [JsonProperty("line")] public double[]? Line;
        /// <summary>The middle of an arc, and a place on it.</summary>
        [JsonProperty("arc")] public double[]? Arc;
        [JsonProperty("by")] public double[]? By;
        /// <summary>What of the arc is measured to: its `middle`, or its side that is `near` or `far`.</summary>
        [JsonProperty("to")] public string? To;

        public static P3 Place(double[] p) => new P3(p[0], p[1], p[2]);

        public override string ToString() =>
            Ring != null ? $"the round edge {2 * Radius:0.###} wide at {Place(Ring)}"
            : Arc != null ? $"the arc of {Radius:0.###} round {Place(Arc)}"
            : Corner != null ? $"the corner at {Place(Corner)}"
            : $"the line at {Place(Line!)}";
    }
}
