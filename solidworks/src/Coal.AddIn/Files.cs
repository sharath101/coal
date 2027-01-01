using System;
using System.IO;
using System.Linq;
using Coal.Design;
using Newtonsoft.Json.Linq;

namespace Coal.AddIn
{
    /// <summary>Where the add-in keeps things on the designer's computer: their COAL folder, the log and its one setting.</summary>
    public static class Files
    {
        private static readonly string Own =
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "COAL");
        public static readonly string LogFile = Path.Combine(Own, "solidworks.log");
        public static readonly string BrowserFolder = Path.Combine(Own, "panel");
        /// <summary>Written by the installer beside the add-in, so a designer can't be pointed elsewhere by a file of their own.</summary>
        private static readonly string Settings =
            Path.Combine(Path.GetDirectoryName(typeof(Files).Assembly.Location)!, "coal.json");
        private const long LogBytes = 2_000_000;

        public static Uri PanelAddress()
        {
            if (!File.Exists(Settings)) throw new DesignException($"COAL in SolidWorks isn’t set up right: {Settings} is missing. Please tell us.");
            var address = new Uri((string?)JObject.Parse(File.ReadAllText(Settings))["address"] ?? "", UriKind.Absolute);
            bool here = address.IsLoopback;
            if (address.Scheme != "https" && !here) throw new DesignException($"COAL in SolidWorks isn’t set up right: the address in {Settings} doesn’t start with https. Please tell us.");
            return address;
        }

        public static void Log(string words)
        {
            try
            {
                Directory.CreateDirectory(Own);
                File.AppendAllText(LogFile, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss}  {words}{Environment.NewLine}");
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }

        /// <summary>
        /// Puts a log that is full aside. Only for where a piece of work begins: turned over in the middle of one, what a designer
        /// sends us would have nothing of how it began.
        /// </summary>
        public static void TurnOver()
        {
            try
            {
                if (!File.Exists(LogFile) || new FileInfo(LogFile).Length <= LogBytes) return;
                File.Copy(LogFile, LogFile + ".old", true);
                File.Delete(LogFile);
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }

        public const string SelfTestStarts = "=== Self-test of";
        private const int LastLines = 400, MostLines = 3000;

        /// <summary>The end of the log: enough to see what happened last, and all of a self-test when that was it.</summary>
        public static string LogEnd()
        {
            if (!File.Exists(LogFile)) return "";
            var lines = File.ReadLines(LogFile).ToList();
            int test = lines.FindLastIndex(l => l.Contains(SelfTestStarts));
            int from = Math.Max(lines.Count - MostLines, test < 0 ? lines.Count - LastLines : Math.Min(test, lines.Count - LastLines));
            return string.Join(Environment.NewLine, lines.Skip(Math.Max(0, from)));
        }

        /// <summary>How Windows is asked to delete one. A test has it refuse that.</summary>
        internal static Action<string> Delete = path =>
        {
            if (Directory.Exists(path)) Directory.Delete(path, true);
            else File.Delete(path);
        };

        /// <summary>
        /// Throws a file or a whole folder of COAL's own away. SolidWorks may still hold some of it, and Windows says so with either
        /// of two errors. Then it stays: nobody's answer is worth less for it.
        /// </summary>
        public static void Drop(string path)
        {
            try { Delete(path); }
            catch (Exception e) when (e is IOException || e is UnauthorizedAccessException) { Log($"  ({path} is still there: {e.Message})"); }
        }

        /// <summary>`Documents\COAL\project\design`, made when it is needed.</summary>
        public static string DesignFolder(string project, string design)
        {
            var folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "COAL",
                SafeNames.Folder(project), SafeNames.Folder(design));
            Directory.CreateDirectory(folder);
            return folder;
        }

        /// <summary>A folder nothing is in yet, made at once.</summary>
        public static string FreeFolder(string path)
        {
            var free = path;
            for (int i = 2; Directory.Exists(free); i++) free = $"{path} ({i})";
            Directory.CreateDirectory(free);
            return free;
        }

        /// <summary>A name no file has yet: nothing on the designer's computer is ever written over.</summary>
        public static string Free(string path)
        {
            string folder = Path.GetDirectoryName(path)!, name = Path.GetFileNameWithoutExtension(path), ending = Path.GetExtension(path);
            for (int i = 2; File.Exists(path); i++) path = Path.Combine(folder, $"{name} ({i}){ending}");
            return path;
        }
    }
}
