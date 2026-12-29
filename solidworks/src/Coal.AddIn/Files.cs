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
            if (!File.Exists(Settings)) throw new DesignException($"There is no {Settings}: install the add-in with install.ps1.");
            var address = new Uri((string?)JObject.Parse(File.ReadAllText(Settings))["address"] ?? "", UriKind.Absolute);
            bool here = address.IsLoopback;
            if (address.Scheme != "https" && !here) throw new DesignException("COAL's address must start with https.");
            return address;
        }

        public static void Log(string words)
        {
            try
            {
                Directory.CreateDirectory(Own);
                if (File.Exists(LogFile) && new FileInfo(LogFile).Length > LogBytes)
                {
                    File.Copy(LogFile, LogFile + ".old", true);
                    File.Delete(LogFile);
                }
                File.AppendAllText(LogFile, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss}  {words}{Environment.NewLine}");
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }

        /// <summary>The end of the log: enough to see what happened last.</summary>
        public static string LogEnd() =>
            File.Exists(LogFile) ? string.Join(Environment.NewLine, File.ReadLines(LogFile).Reverse().Take(400).Reverse()) : "";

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
