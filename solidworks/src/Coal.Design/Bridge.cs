using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Coal.Design
{
    /// <summary>
    /// The add-in's side of the bridge (shared/src/design/bridge.ts): the actions COAL's page may
    /// ask for, and no others. The page is trusted only by its address, which `Panel` checks first.
    /// </summary>
    public interface IBridgeActions
    {
        object Hello();
        object OpenPart();
        object Build(string name, string designId, int proposal, IReadOnlyList<Step> steps, IReadOnlyList<double> volumes);
        object Change(IReadOnlyList<Step> steps, IReadOnlyList<DimensionChange> dimensions);
        object Undo();
        object Collect(string project, string design);
        Task<object> Upload(string key, Uri url, IReadOnlyDictionary<string, string> headers);
        Task<object> Open(string project, string design, int version, IReadOnlyList<(string Name, Uri Url)> files);
        object SelfTest(IReadOnlyList<(string Key, string Name, IReadOnlyList<Step> Steps, IReadOnlyList<double> Volumes)> parts);
        object LogText();
        void Log(string words);
    }

    public sealed class Bridge
    {
        /// <summary>`BRIDGE_VERSION` in shared/src/design/bridge.ts.</summary>
        public const int Version = 1;
        private readonly IBridgeActions actions;
        private bool busy;
        public Bridge(IBridgeActions actions) => this.actions = actions;

        /// <summary>Answers one question. Never throws: what went wrong is an answer too.</summary>
        public async Task<string> Answer(string question)
        {
            string? id = null;
            try
            {
                var q = JObject.Parse(question);
                id = (string?)q["id"];
                if (busy) throw new DesignException("SolidWorks is still busy with the last thing you asked for.");
                busy = true;
                try
                {
                    return Reply(id, true, "result", JToken.FromObject(await Do(q)));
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

        private async Task<object> Do(JObject q)
        {
            string Text(string key) => (string?)q[key] ?? throw new DesignException($"The question has no “{key}”.");
            switch (Text("do"))
            {
                case "hello": return actions.Hello();
                case "openPart": return actions.OpenPart();
                case "build":
                    return actions.Build(Text("name"), Text("designId"), (int)q["proposal"]!, Steps(q["steps"]), Numbers(q["volumes"]));
                case "change":
                    return actions.Change(Steps(q["steps"]), q["dimensions"]!.ToObject<DimensionChange[]>()!);
                case "undo": return actions.Undo();
                case "collect": return actions.Collect(Text("project"), Text("design"));
                case "upload":
                    return await actions.Upload(Text("key"), Web(Text("url")), q["headers"]!.ToObject<Dictionary<string, string>>()!);
                case "open":
                    return await actions.Open(Text("project"), Text("design"), (int)q["version"]!,
                        q["files"]!.Select(f => ((string)f["name"]!, Web((string)f["url"]!))).ToList());
                case "selfTest":
                    return actions.SelfTest(q["parts"]!.Select(p => ((string)p["key"]!, (string)p["name"]!, Steps(p["steps"]), Numbers(p["volumes"]))).ToList());
                case "log": return actions.LogText();
                default: throw new DesignException("This add-in doesn't know how to do that. It may need an update.");
            }
        }

        public static IReadOnlyList<Step> Steps(JToken? steps) => steps?.ToObject<Step[]>() ?? Array.Empty<Step>();
        private static IReadOnlyList<double> Numbers(JToken? numbers) => numbers?.ToObject<double[]>() ?? Array.Empty<double>();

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
