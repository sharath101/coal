using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Coal.Design
{
    /// <summary>
    /// Says how far a long piece of work is (`BridgeProgress` in shared/src/design/bridge.ts), and lets
    /// SolidWorks answer its own windows before the next step: `await` it between two of them.
    /// </summary>
    public delegate Task Tell(string doing, int done, int of);

    /// <summary>
    /// The add-in's side of the bridge (shared/src/design/bridge.ts): the actions COAL's page may
    /// ask for, and no others. The page is trusted only by its address, which `Panel` checks first.
    /// </summary>
    public interface IBridgeActions
    {
        object Hello();
        object OpenPart();
        Task<object> Build(string name, string designId, int proposal, PartToBuild part, Tell tell);
        object Change(IReadOnlyList<Step> steps, IReadOnlyList<DimensionChange> dimensions);
        object Undo();
        object Shape(string? known);
        object Sheets();
        object Sheet(string name);
        Task<object> Draw(string project, string design, DrawingPlan plan, Tell tell);
        object Collect(string project, string design);
        object Piece(string key, long from);
        object Give(string? key, string data);
        Task<object> Upload(string key, Uri url, IReadOnlyDictionary<string, string> headers);
        Task<object> Open(string project, string design, int version, IReadOnlyList<VersionFile> files);
        Task<object> SelfTest(IReadOnlyList<TestPart> parts, IReadOnlyList<(string Key, string Of, DrawingPlan Plan)> drawings, Tell tell);
        object LogText();
        void Log(string words);
    }

    /// <summary>A whole part: its steps, the designer's sizes, and what each step does in COAL's own build.</summary>
    public sealed class PartToBuild
    {
        public readonly IReadOnlyList<Step> Steps;
        public readonly IReadOnlyList<double> Volumes;
        /// <summary>The middle of what each step adds or takes away. Older proposals don't have it.</summary>
        public readonly IReadOnlyList<double[]?> Centres;
        public readonly IReadOnlyList<SizeValue> Sizes;
        /// <summary>
        /// Every thread of the part, for when all the steps are made: so no step is held to a part that has a thread in
        /// it. A page from before there were any sends none, and the threads its steps tell of are marked.
        /// </summary>
        public readonly IReadOnlyList<ThreadStep> Threads;
        /// <summary>The ways of cutting one, in the order they are tried. Where none is told, all are marked.</summary>
        public readonly IReadOnlyList<ThreadWay> Ways;

        public PartToBuild(IReadOnlyList<Step> steps, IReadOnlyList<double> volumes, IReadOnlyList<double[]?> centres, IReadOnlyList<SizeValue> sizes, IReadOnlyList<ThreadStep>? threads = null, IReadOnlyList<ThreadWay>? ways = null)
        {
            Steps = steps; Volumes = volumes; Centres = centres; Sizes = sizes; Threads = threads ?? Array.Empty<ThreadStep>(); Ways = ways ?? Array.Empty<ThreadWay>();
        }
    }

    /// <summary>A part of the self-test.</summary>
    public sealed class TestPart
    {
        public readonly string Key, Name;
        public readonly PartToBuild Part;
        /// <summary>Every way of cutting its threads is tried, and not only the first that is right.</summary>
        public readonly bool EveryWay;
        /// <summary>Sizes to change in the finished part, one at a time: whether all of it follows them.</summary>
        public readonly IReadOnlyList<SizeChange> Changes;

        public TestPart(string key, string name, PartToBuild part, bool everyWay = false, IReadOnlyList<SizeChange>? changes = null)
        {
            Key = key; Name = name; Part = part; EveryWay = everyWay; Changes = changes ?? Array.Empty<SizeChange>();
        }
    }

    public sealed class SizeChange
    {
        [JsonProperty("size", Required = Required.Always)] public string Size = "";
        [JsonProperty("to", Required = Required.Always)] public double To;
        /// <summary>What COAL's own build of the part holds with that size, and where the middle of it is.</summary>
        [JsonProperty("volumeMm3", Required = Required.Always)] public double VolumeMm3;
        [JsonProperty("middle", Required = Required.Always)] public double[] Middle = { 0, 0, 0 };
    }

    /// <summary>One file of a version: the page handed it over before (`Give`), or it is fetched from a one-time link.</summary>
    public sealed class VersionFile
    {
        public readonly string Name;
        public readonly string? Key;
        public readonly Uri? Url;

        public VersionFile(string name, string? key, Uri? url) { Name = name; Key = key; Url = url; }
    }

    public sealed class Bridge
    {
        /// <summary>`BRIDGE_VERSION` in shared/src/design/bridge.ts.</summary>
        public const int Version = 7;
        /// <summary>
        /// What touches no part, so that it is answered while SolidWorks is at one, and keeps nothing else waiting: a piece of a
        /// file is read or written at once, a page that is loaded again asks whether it is in SolidWorks, and the log is
        /// wanted most when something takes long.
        /// </summary>
        private static readonly string[] AtAnyTime = { "hello", "log", "piece", "give" };
        private readonly IBridgeActions actions;
        private readonly Action<string> say;
        private readonly Home? home;
        private bool busy;

        /// <summary>`say`: posts a message to the page, also while a question is still being answered. `home`: where work that waited goes on.</summary>
        public Bridge(IBridgeActions actions, Action<string> say, Home? home = null)
        {
            this.actions = actions;
            this.say = say;
            this.home = home;
        }

        /// <summary>Answers one question to the page itself. Asked on SolidWorks' own thread, all of it is done there. Never throws.</summary>
        public async Task Take(string question)
        {
            if (home != null) SynchronizationContext.SetSynchronizationContext(home);
            ToPage(await Answer(question));
        }

        /// <summary>A page that can't be told any more, for its window is gone, stops nothing: what SolidWorks is at goes on.</summary>
        private void ToPage(string message)
        {
            try { say(message); }
            catch (Exception e) { actions.Log($"The page was not told: {e}"); }
        }

        /// <summary>Answers one question. Never throws: what went wrong is an answer too.</summary>
        public async Task<string> Answer(string question)
        {
            string? id = null;
            try
            {
                var q = JObject.Parse(question);
                id = (string?)q["id"];
                if (AtAnyTime.Contains((string?)q["do"])) return Reply(id, true, "result", JToken.FromObject(await Do(q, (_, __, ___) => Task.CompletedTask)));
                if (busy) throw new StoppedException("SolidWorks is still busy with the last thing you asked for. Wait until it is done.");
                busy = true;
                try
                {
                    // A page from before there was a 6 takes a word it doesn't know for a refusal: it is told only what it asks to be told.
                    bool asked = (string?)q["do"] == "draw" || (bool?)q["progress"] == true;
                    async Task Tell(string doing, int done, int of)
                    {
                        if (asked) ToPage(new JObject { ["id"] = id, ["doing"] = doing, ["done"] = done, ["of"] = of }.ToString(Formatting.None));
                        await Task.Delay(1);
                    }
                    return Reply(id, true, "result", JToken.FromObject(await Do(q, Tell)));
                }
                finally { busy = false; }
            }
            catch (DesignException e)
            {
                actions.Log($"Not done: {e.Message}{(e is TooOldException old ? $" ({old.Unknown})" : "")}");
                return Reply(id, false, "error", e.Message, e is StoppedException ? "stopped" : null);
            }
            catch (Exception e)
            {
                actions.Log($"Went wrong: {e}");
                // Nobody foresaw it, so it is a fault of ours: COAL takes it for no refusal of the part.
                return Reply(id, false, "error", DesignException.InWords(e), "unexpected");
            }
        }

        private static string Reply(string? id, bool ok, string key, JToken value, string? reason = null)
        {
            var reply = new JObject { ["id"] = id, ["ok"] = ok, [key] = value };
            if (reason != null) reply["reason"] = reason;
            return reply.ToString(Formatting.None);
        }

        private async Task<object> Do(JObject q, Tell tell)
        {
            string Text(string key) => (string?)q[key] ?? throw new TooOldException($"asked with no “{key}”");
            switch (Text("do"))
            {
                case "hello": return actions.Hello();
                case "openPart": return actions.OpenPart();
                case "build":
                    return await actions.Build(Text("name"), Text("designId"), (int)q["proposal"]!, Part(q, Ways(q)), tell);
                case "change":
                    return actions.Change(Steps(q["steps"]), q["dimensions"]!.ToObject<DimensionChange[]>()!);
                case "undo": return actions.Undo();
                case "shape": return actions.Shape((string?)q["known"]);
                case "sheets": return actions.Sheets();
                case "sheet": return actions.Sheet(Text("name"));
                case "draw": return await actions.Draw(Text("project"), Text("design"), Plan(q["plan"]), tell);
                case "collect": return actions.Collect(Text("project"), Text("design"));
                case "piece": return actions.Piece(Text("key"), (long?)q["from"] ?? 0);
                case "give": return actions.Give((string?)q["key"], Text("data"));
                case "upload":
                    return await actions.Upload(Text("key"), Web(Text("url")), q["headers"]!.ToObject<Dictionary<string, string>>()!);
                case "open":
                    return await actions.Open(Text("project"), Text("design"), (int)q["version"]!,
                        q["files"]!.Select(f => new VersionFile((string)f["name"]!, (string?)f["key"], f["key"] == null ? Web((string)f["url"]!) : null)).ToList());
                case "selfTest":
                    return await actions.SelfTest(q["parts"]!.Select(p => new TestPart((string)p["key"]!, (string)p["name"]!, Part(p, Ways(q)), (bool?)p["everyWay"] == true, p["changes"]?.ToObject<SizeChange[]>())).ToList(),
                        (q["drawings"] ?? new JArray()).Select(d => ($"drawing {(string)d["of"]!}", (string)d["of"]!, Plan(d["plan"]))).ToList(), tell);
                case "log": return actions.LogText();
                default: throw new TooOldException($"to do “{(string?)q["do"]}”");
            }
        }

        public static IReadOnlyList<Step> Steps(JToken? steps) => steps?.ToObject<Step[]>() ?? Array.Empty<Step>();
        private static IReadOnlyList<double> Numbers(JToken? numbers) => numbers?.ToObject<double[]>() ?? Array.Empty<double>();
        public static DrawingPlan Plan(JToken? plan) => plan?.ToObject<DrawingPlan>() ?? throw new TooOldException("a drawing with no plan");
        private static PartToBuild Part(JToken q, IReadOnlyList<ThreadWay>? ways) => new PartToBuild(
            Steps(q["steps"]), Numbers(q["volumes"]),
            q["centres"]?.ToObject<double[]?[]>() ?? Array.Empty<double[]?>(),
            q["sizes"]?.ToObject<SizeValue[]>() ?? Array.Empty<SizeValue>(),
            Threads(q["threads"]), ways);
        public static IReadOnlyList<ThreadStep> Threads(JToken? threads) => threads?.ToObject<ThreadStep[]>() ?? Array.Empty<ThreadStep>();
        private static IReadOnlyList<ThreadWay>? Ways(JToken q) => q["ways"]?.ToObject<ThreadWay[]>();

        /// <summary>Files come from and go to web addresses only, never a path on this computer.</summary>
        private static Uri Web(string address) =>
            Uri.TryCreate(address, UriKind.Absolute, out var uri) && (uri.Scheme == "https" || uri.Scheme == "http")
                ? uri
                : throw new DesignException("the file is not at an address on the web. Please tell us.");
    }

    /// <summary>
    /// Brings work that waited back to SolidWorks' own thread: neither SolidWorks nor the page may be touched from another.
    /// By itself .NET goes by a context that is kept with the thread, and another add-in that opens and closes a window takes
    /// WinForms' own away. This one is put there anew each time that work goes on. `bring`: has something done on that thread.
    /// </summary>
    public sealed class Home : SynchronizationContext
    {
        private readonly Action<Action> bring;
        public Home(Action<Action> bring) => this.bring = bring;
        public override SynchronizationContext CreateCopy() => this;
        public override void Post(SendOrPostCallback then, object? state) => bring(() =>
        {
            var was = Current;
            SetSynchronizationContext(this);
            try { then(state); }
            finally { SetSynchronizationContext(was); }
        });
    }

    /// <summary>Names of files and folders, made safe: they come from a web page.</summary>
    public static class SafeNames
    {
        private static readonly char[] Barred = "<>:\"/\\|?*".ToCharArray();
        private static readonly string[] Reserved =
            { "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "LPT1", "LPT2", "LPT3" };
        private static readonly string[] Parts = { ".sldprt", ".sldasm", ".slddrw" };

        public static string Folder(string name)
        {
            var kept = new string(name.Where(c => c >= ' ' && !Barred.Contains(c)).ToArray()).Trim(' ', '.');
            if (kept.Length > 60) kept = kept.Substring(0, 60).Trim(' ', '.');
            return kept.Length == 0 || Reserved.Contains(kept.ToUpperInvariant()) ? "Design" : kept;
        }

        /// <summary>A SolidWorks file's name, or a refusal: nothing else is ever written and opened.</summary>
        public static string PartFile(string name)
        {
            int dot = name.LastIndexOf('.');
            string ending = dot < 0 ? "" : name.Substring(dot).ToLowerInvariant();
            if (!Parts.Contains(ending)) throw new DesignException($"“{name}” is not a SolidWorks file.");
            return Folder(name.Substring(0, dot)) + ending;
        }
    }
}
