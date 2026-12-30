using System;
using System.Collections.Generic;
using System.Linq;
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
        object Build(string name, string designId, int proposal, PartToBuild part);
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
        Task<object> SelfTest(IReadOnlyList<(string Key, string Name, PartToBuild Part)> parts, IReadOnlyList<(string Key, string Of, DrawingPlan Plan)> drawings);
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

        public PartToBuild(IReadOnlyList<Step> steps, IReadOnlyList<double> volumes, IReadOnlyList<double[]?> centres, IReadOnlyList<SizeValue> sizes)
        {
            Steps = steps; Volumes = volumes; Centres = centres; Sizes = sizes;
        }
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
        public const int Version = 5;
        private readonly IBridgeActions actions;
        private readonly Action<string> say;
        private bool busy;

        /// <summary>`say`: posts a message to the page while a question is still being answered.</summary>
        public Bridge(IBridgeActions actions, Action<string> say)
        {
            this.actions = actions;
            this.say = say;
        }

        /// <summary>Answers one question. Never throws: what went wrong is an answer too.</summary>
        public async Task<string> Answer(string question)
        {
            string? id = null;
            try
            {
                var q = JObject.Parse(question);
                id = (string?)q["id"];
                // A piece of a file is read or written at once, and touches nothing of SolidWorks: it goes on
                // while a drawing is made, and keeps nothing else waiting.
                if ((string?)q["do"] == "piece" || (string?)q["do"] == "give") return Reply(id, true, "result", JToken.FromObject(await Do(q, (_, __, ___) => Task.CompletedTask)));
                if (busy) throw new DesignException("SolidWorks is still busy with the last thing you asked for.");
                busy = true;
                try
                {
                    async Task Tell(string doing, int done, int of)
                    {
                        say(new JObject { ["id"] = id, ["doing"] = doing, ["done"] = done, ["of"] = of }.ToString(Formatting.None));
                        await Task.Delay(1);
                    }
                    return Reply(id, true, "result", JToken.FromObject(await Do(q, Tell)));
                }
                finally { busy = false; }
            }
            catch (DesignException e)
            {
                actions.Log($"Not done: {e.Message}");
                return Reply(id, false, "error", e.Message);
            }
            catch (Exception e)
            {
                actions.Log($"Went wrong: {e}");
                return Reply(id, false, "error", $"something unexpected went wrong ({e.GetType().Name}). The log says more.");
            }
        }

        private static string Reply(string? id, bool ok, string key, JToken value) =>
            new JObject { ["id"] = id, ["ok"] = ok, [key] = value }.ToString(Formatting.None);

        private async Task<object> Do(JObject q, Tell tell)
        {
            string Text(string key) => (string?)q[key] ?? throw new DesignException($"The question has no “{key}”.");
            switch (Text("do"))
            {
                case "hello": return actions.Hello();
                case "openPart": return actions.OpenPart();
                case "build":
                    return actions.Build(Text("name"), Text("designId"), (int)q["proposal"]!, Part(q));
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
                    return await actions.SelfTest(q["parts"]!.Select(p => ((string)p["key"]!, (string)p["name"]!, Part(p))).ToList(),
                        (q["drawings"] ?? new JArray()).Select(d => ($"drawing {(string)d["of"]!}", (string)d["of"]!, Plan(d["plan"]))).ToList());
                case "log": return actions.LogText();
                default: throw new DesignException("This add-in doesn't know how to do that. It may need an update.");
            }
        }

        public static IReadOnlyList<Step> Steps(JToken? steps) => steps?.ToObject<Step[]>() ?? Array.Empty<Step>();
        private static IReadOnlyList<double> Numbers(JToken? numbers) => numbers?.ToObject<double[]>() ?? Array.Empty<double>();
        public static DrawingPlan Plan(JToken? plan) => plan?.ToObject<DrawingPlan>() ?? throw new DesignException("There is no drawing in the question.");
        private static PartToBuild Part(JToken q) => new PartToBuild(
            Steps(q["steps"]), Numbers(q["volumes"]),
            q["centres"]?.ToObject<double[]?[]>() ?? Array.Empty<double[]?>(),
            q["sizes"]?.ToObject<SizeValue[]>() ?? Array.Empty<SizeValue>());

        /// <summary>Files come from and go to web addresses only, never a path on this computer.</summary>
        private static Uri Web(string address) =>
            Uri.TryCreate(address, UriKind.Absolute, out var uri) && (uri.Scheme == "https" || uri.Scheme == "http")
                ? uri
                : throw new DesignException("That is not a web address.");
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
