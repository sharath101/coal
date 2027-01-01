using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading;

namespace Coal.AddIn
{
    /// <summary>
    /// What is under way, as lines in a small file in COAL's own folder until it is over. SolidWorks can stand still for good and
    /// have to be ended: what it was at then is found here when it is started again. A file with nothing left in it is gone.
    /// </summary>
    internal sealed class UnderWay : IDisposable
    {
        private static readonly string Folder = Path.GetDirectoryName(Files.LogFile)!;
        /// <summary>This start of SolidWorks: what it is at itself has not failed to come back.</summary>
        private static readonly string Now = NameOf(Process.GetCurrentProcess());
        private static readonly object OneAtATime = new object();
        private readonly string file;
        private readonly IReadOnlyList<string> lines;

        /// <summary>`what`: one or more things, each in its parts. A tab is between two of them, so there is none in any.</summary>
        public UnderWay(string file, IEnumerable<string[]> what)
        {
            this.file = file;
            lines = what.Select(parts => string.Join("\t", parts.Prepend(Now))).ToList();
            if (lines.Count > 0) Keep(file, all => all.Concat(lines));
        }

        public void Dispose()
        {
            if (lines.Count > 0) Keep(file, all =>
            {
                var left = all.ToList();
                foreach (var line in lines) left.Remove(line);
                return left;
            });
        }

        /// <summary>What other starts of SolidWorks have written there. Mostly they never came back from it; a second SolidWorks may also be at it just now.</summary>
        public static IReadOnlyList<string[]> OfOthers(string file) =>
            Keep(file, all => all).Select(l => l.Split('\t')).Where(l => l[0] != Now).Select(l => l.Skip(1).ToArray()).ToList();

        /// <summary>Takes away what was written by starts that are over. One that is running still needs it.</summary>
        public static void Forget(string file) => Keep(file, all => all.Where(l => IsRunning(l.Split('\t')[0])));

        /// <summary>By its number, and by when it began: Windows gives the number of one that is over to another.</summary>
        private static string NameOf(Process one) => $"{one.Id}-{one.StartTime.ToFileTimeUtc()}";
        private static bool IsRunning(string start)
        {
            if (start == Now) return true;
            try { return int.TryParse(start.Split('-')[0], out int id) && NameOf(Process.GetProcessById(id)) == start; }
            // There is none of that number, or it is none of this person's.
            catch (Exception) { return false; }
        }

        private static IReadOnlyList<string> Keep(string file, Func<IReadOnlyList<string>, IEnumerable<string>> change)
        {
            const int Tries = 6;
            lock (OneAtATime)
            {
                for (int i = 1; ; i++)
                {
                    try
                    {
                        var path = Path.Combine(Folder, file);
                        var was = File.Exists(path) ? File.ReadAllLines(path) : Array.Empty<string>();
                        var now = change(was).ToList();
                        if (now.SequenceEqual(was)) return now;
                        Directory.CreateDirectory(Folder);
                        if (now.Count > 0) File.WriteAllLines(path, now);
                        else File.Delete(path);
                        return now;
                    }
                    catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
                    {
                        // Another program can hold it for a moment, as one that looks for viruses does. A line that stayed for that would
                        // count as a thread that SolidWorks never came back from, and it would never be cut again.
                        if (i == Tries) return Array.Empty<string>();
                        Thread.Sleep(20);
                    }
                }
            }
        }
    }
}
