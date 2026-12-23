using System;
using System.Collections.Generic;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Coal.Design
{
    /// <summary>
    /// The building steps COAL sends, with every number worked out (`SolidStep` in
    /// shared/src/design/steps.ts, which says what each kind means). They were checked before they
    /// came; what is read here is only that they are steps this add-in knows.
    /// </summary>
    public sealed class Step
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
        /// <summary>Which of its numbers are a named size, by where they are.</summary>
        [JsonProperty("names")] public Dictionary<string, string> Names = new Dictionary<string, string>();

        public string NameOf(string where) => Names.TryGetValue(where, out var name) ? name : "";

        public IReadOnlyList<string> Sources() =>
            Of is JArray many ? many.ToObject<string[]>()!
            : Of != null ? new[] { (string)Of! }
            : Array.Empty<string>();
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
    public sealed class DesignException : Exception
    {
        public DesignException(string message) : base(message) { }
        public DesignException(string message, Exception inner) : base(message, inner) { }
    }
}
