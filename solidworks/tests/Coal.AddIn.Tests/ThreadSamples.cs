using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Coal.Design;
using Newtonsoft.Json.Linq;

namespace Coal.AddIn.Tests
{
    /// <summary>
    /// Made-up parts with threads, as COAL sends them (thread-samples.json), and a made-up SolidWorks for each: its steps do
    /// what COAL says, and its threads what they really take out of what is there round their lines.
    /// </summary>
    internal static class ThreadSamples
    {
        private static readonly JArray All = JArray.Parse(File.ReadAllText("thread-samples.json"));
        /// <summary>The ways of cutting a thread as the page sends them (thread-ways.json, `THREAD_WAYS` in thread-cuts.ts).</summary>
        public static readonly IReadOnlyList<ThreadWay> Ways = JArray.Parse(File.ReadAllText("thread-ways.json")).ToObject<ThreadWay[]>()!;
        public static IReadOnlyList<string> Keys => All.Select(s => (string)s["key"]!).ToList();

        private static JToken Json(string key, Action<JToken>? change)
        {
            var s = All.Single(s => (string)s["key"]! == key).DeepClone();
            change?.Invoke(s);
            return s;
        }

        public static PartToBuild Get(string key, Action<JToken>? change = null, IReadOnlyList<ThreadWay>? ways = null)
        {
            var s = Json(key, change);
            return new PartToBuild(Bridge.Steps(s["steps"]), s["volumes"]!.ToObject<double[]>()!, s["centres"]!.ToObject<double[]?[]>()!, s["sizes"]!.ToObject<SizeValue[]>()!, Bridge.Threads(s["threads"]), ways ?? Ways);
        }

        /// <summary>
        /// What puts the neck back where a thread is cut off flush (`ThreadEnd` in thread-cuts.ts): the ring between two circles,
        /// or the one whole circle that a page from before sends.
        /// </summary>
        public static Action<JToken> Flush(bool ring) => s =>
        {
            double core = (double)s["sizes"]!.Single(z => (string)z["name"]! == "Core")["value"]! - 0.05;
            foreach (var circle in s["threads"]!.SelectMany(t => t["cut"]!["ends"]!).Select(e => e["circle"]).OfType<JObject>())
            {
                var (at, neck) = (circle["points"]![0]!["at"]!, circle["ties"]!.Where(t => (string)t["tie"]! != "concentric" && ((int?)t["piece"] ?? 0) == 0).ToList());
                var inner = new[] { JObject.FromObject(new { tie = "diameter", piece = 1, value = core, equation = "\"Core\" - 0.05" }) };
                circle["pieces"] = new JArray(circle["pieces"]!.Take(1).Concat(ring ? new[] { new JObject { ["circle"] = at, ["diameter"] = core } } : Array.Empty<JToken>()));
                circle["points"] = new JArray(Enumerable.Range(0, ring ? 2 : 1).Select(i => new JObject { ["at"] = at, ["is"] = "middle", ["of"] = i }));
                circle["ties"] = new JArray(ring ? neck.Prepend(JObject.Parse("{ 'tie': 'concentric', 'pieces': [0, 1] }")).Concat(inner) : neck);
            }
        };

        /// <summary>What stands round one line of a part, as an outline of places [along, out]; `Flat`: how far from the line a flat side cuts it off (`Around` in backend/test/thread-parts.ts).</summary>
        internal sealed record Line(string Axis, double[] On, double[][] Outline, double? Flat = null)
        {
            /// <summary>A copy along a bend is beside its place by what SolidWorks rounds the angle of that to, a hundredth of a degree.</summary>
            private const double Beside = 3e-3;
            public bool Holds(string axis, P3 p) => axis == Axis && new[] { "X", "Y", "Z" }.Select((a, i) => a == axis ? 0 : Math.Abs(p.On(a) - On[i])).Max() < Beside;

            /// <summary>From where to where it goes in each direction.</summary>
            public (double From, double To)[] Box => On.Select((v, i) => i == "XYZ".IndexOf(Axis) ? (Outline.Min(p => p[0]), Outline.Max(p => p[0])) : (v - Outline.Max(p => p[1]), v + Outline.Max(p => p[1]))).ToArray();

            /// <summary>From where to where it is crossed at this distance from its line.</summary>
            public IEnumerable<(double From, double To)> Crossed(double r)
            {
                var at = Outline.Select((p, i) => (p, q: Outline[(i + 1) % Outline.Length])).Where(s => s.p[1] < r != s.q[1] < r)
                    .Select(s => s.p[0] + (r - s.p[1]) / (s.q[1] - s.p[1]) * (s.q[0] - s.p[0])).OrderBy(v => v).ToList();
                return Enumerable.Range(0, at.Count / 2).Select(k => (at[2 * k], at[2 * k + 1]));
            }
        }

        /// <summary>What a part is with some sizes: what each of its steps does, and what stands round the lines of its threads.</summary>
        internal sealed record Stage(double[] Volumes, double[]?[] Centres, Line[] Round);

        /// <summary>A step's name as it stands in the tree: a point is another sign there, for by one with a point SolidWorks may find no number.</summary>
        internal static string InTree(string name) => name.Replace('.', '·');

        /// <summary>Has this SolidWorks make this part, and no other any more: its steps do what `now` says, and its threads what they really take out of what is there.</summary>
        internal static void Play(MadeUpSolidWorks sw, PartToBuild part, Func<Stage> now)
        {
            Line? At(string axis, P3 p) => now().Round.FirstOrDefault(l => l.Holds(axis, p));
            // Where no line of a thread is, there is nothing but solid material.
            sw.Round = (axis, p, r) => At(axis, p)?.Crossed(r) ?? new[] { (-1000.0, 1000.0) };
            // On the side where COAL begins to wind.
            sw.Flat = (axis, p) => At(axis, p)?.Flat is double far ? (axis == "X" ? new P3(0, 1, 0) : new P3(1, 0, 0), far) : null;
            sw.EdgesStandOn = p => part.Threads.First(t => t.Cut?.Standard is StandardThread of && p.DistanceTo(new P3(of.At[0], of.At[1], of.At[2])) < 1e-3).Cut!.Axis;
            // By name: the self-test builds with no log to tell the steps apart by.
            int Of(MadeUpSolidWorks.Node n) => part.Steps.ToList().FindIndex(x => InTree(x.Name) == n.Name);
            sw.Effect = n => n.Shapes && Of(n) is int i && i >= 0 ? now().Volumes[i] : 0;
            sw.Where = n => Of(n) is int i && i >= 0 && now().Centres[i] is double[] c ? new P3(c[0], c[1], c[2]) : default;
            // It goes as far as what stands round its lines.
            sw.Ends = () =>
            {
                var boxes = now().Round.Select(l => l.Box).ToList();
                P3 End(Func<IEnumerable<(double From, double To)>, double> furthest) => boxes.Count == 0 ? default : new P3(furthest(boxes.Select(b => b[0])), furthest(boxes.Select(b => b[1])), furthest(boxes.Select(b => b[2])));
                return (End(all => all.Min(s => s.From)), End(all => all.Max(s => s.To)));
            };
            sw.SomeEdges.Clear();
            sw.Faces.Clear();
            foreach (var mark in part.Threads.SelectMany(t => t.Marks))
                sw.SomeEdges.Add(new MadeUpSolidWorks.SomeEdge(sw, $"{mark.Edge:0.###} at {mark.At[0]:0.###}, {mark.At[1]:0.###}, {mark.At[2]:0.###}", mark.Edge, new P3(mark.At[0], mark.At[1], mark.At[2])).Proxy);
        }

        /// <summary>`change`: as for `Get`, where it changes what the steps do or what stands round the lines.</summary>
        public static MadeUpSolidWorks SolidWorksFor(string key, Action<JToken>? change = null)
        {
            var (sw, part, s) = (new MadeUpSolidWorks(), Get(key, change), Json(key, change));
            var stage = new Stage(part.Volumes.ToArray(), part.Centres.ToArray(), s["round"]!.ToObject<Line[]>()!);
            Play(sw, part, () => stage);
            // The faces whose edges are bevelled.
            foreach (var looks in part.Steps.SelectMany(x => x.Edges ?? Array.Empty<EdgePick>()).Select(e => e.Face!))
                sw.Faces.Add(new MadeUpSolidWorks.FlatFace("XYZ".Select(a => a == looks[1] ? (looks[0] == '+' ? 1.0 : -1) : 0).ToArray(), sw.SomeEdges[0]).Proxy);
            return sw;
        }

        /// <summary>Builds a part as `Actions` does, and says what came of its threads.</summary>
        public static (SolidWorksCad Cad, ThreadCutter Cutter) Build(MadeUpSolidWorks sw, PartToBuild part, bool everyWay = false, string? first = null, TimeSpan? longest = null)
        {
            using (new Unasked(sw.App, sw.Part, new Comfort(sw.Said.Add)))
            {
                var cad = new SolidWorksCad(sw.App, sw.Part, words =>
                {
                    sw.Said.Add(words);
                    var step = Regex.Match(words, @"^Step (\d+) of");
                    if (step.Success) sw.Step = int.Parse(step.Groups[1].Value) - 1;
                }, part.Sizes);
                new PartBuilder(cad, marks: part.Threads.Count == 0).Build(part.Steps, part.Volumes, part.Centres);
                var cutter = new ThreadCutter(cad, part.Ways, first, everyWay);
                if (longest is TimeSpan time) cutter.Longest = time;
                cutter.Make(part.Threads, _ => Task.CompletedTask).GetAwaiter().GetResult();
                return (cad, cutter);
            }
        }

        public static string Log(MadeUpSolidWorks sw) => string.Join("\n", sw.Said);
        public static ThreadWay Way(string name) => Ways.Single(w => w.Name == name);

        /// <summary>A SolidWorks that takes this way and no other.</summary>
        public static MadeUpSolidWorks Only(this MadeUpSolidWorks sw, params string[] ways)
        {
            sw.Sweeps = a => ways.Select(Way).Any(w => a == new MadeUpSolidWorks.Asked(w.Goes, w.Call, w.ToFaces, w.Align, w.Body));
            return sw;
        }
        public static MadeUpSolidWorks WithNoWay(this MadeUpSolidWorks sw)
        {
            sw.Sweeps = _ => false;
            return sw;
        }
    }
}
