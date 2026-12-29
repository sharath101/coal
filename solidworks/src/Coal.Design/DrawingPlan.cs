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
    }

    public sealed class SheetSize
    {
        [JsonProperty("width")] public double Width;
        [JsonProperty("height")] public double Height;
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

    public sealed class DrawnSize
    {
        [JsonProperty("key", Required = Required.Always)] public string Key = "";
        /// <summary>What it must read, in millimetres.</summary>
        [JsonProperty("value", Required = Required.Always)] public double Value;
        [JsonProperty("what", Required = Required.Always)] public string What = "";
        [JsonProperty("angle")] public double? Angle;
        [JsonProperty("count")] public int Count = 1;
        /// <summary>The first way is where it belongs. The others are for when SolidWorks refuses that.</summary>
        [JsonProperty("ways", Required = Required.Always)] public DrawnWay[] Ways = Array.Empty<DrawnWay>();

        /// <summary>What the drawing says there, as on COAL's own picture of it.</summary>
        public string Text =>
            (Count > 1 ? $"{Count} × " : "")
            + (What == "diameter" ? "Ø" : What == "radius" ? "R" : "")
            + Value.ToString("0.00", CultureInfo.InvariantCulture)
            + (What == "bevel" ? $" × {(Angle ?? 45).ToString("0.##", CultureInfo.InvariantCulture)}°" : "");
    }

    public sealed class DrawnWay
    {
        [JsonProperty("view", Required = Required.Always)] public string View = "";
        /// <summary>`across`, `up`, `circle`, `radius`, `bevel`, or `note` for the text alone.</summary>
        [JsonProperty("as", Required = Required.Always)] public string As = "";
        [JsonProperty("on", Required = Required.Always)] public DrawnPick[] On = Array.Empty<DrawnPick>();
        [JsonProperty("at", Required = Required.Always)] public double[] At = new double[2];
    }

    /// <summary>What a size is put on: a round edge, the end of a straight one, or whatever line the view shows there.</summary>
    public sealed class DrawnPick
    {
        [JsonProperty("ring")] public double[]? Ring;
        [JsonProperty("radius")] public double Radius;
        [JsonProperty("corner")] public double[]? Corner;
        [JsonProperty("line")] public double[]? Line;

        public static P3 Place(double[] p) => new P3(p[0], p[1], p[2]);

        public override string ToString() =>
            Ring != null ? $"the round edge {2 * Radius:0.###} wide at {Place(Ring)}"
            : Corner != null ? $"the corner at {Place(Corner)}"
            : $"the line at {Place(Line!)}";
    }
}
