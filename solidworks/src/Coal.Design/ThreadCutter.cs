using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Threading.Tasks;

namespace Coal.Design
{
    /// <summary>One way of making a thread, and what this SolidWorks made of it.</summary>
    public sealed class ThreadTry
    {
        public string Step = "", Way = "";
        /// <summary>Empty when it was right.</summary>
        public string Wrong = "";
        /// <summary>What it took away, and what it should.</summary>
        public double Took, Should, Seconds;
        /// <summary>Everything that was measured, right or wrong.</summary>
        public string Seen = "";
        public override string ToString() => $"“{Step}” {Way}: {(Wrong == "" ? "right" : Wrong)}. {Seconds:0.0} s{(Seen == "" ? "" : "; " + Seen)}";
    }

    /// <summary>
    /// Cuts the threads of a part, when all else of it is made. SolidWorks has more than one way of it, and none is
    /// trusted: each is held to COAL's own build, and to what its own faces say. A part is never refused for a thread:
    /// where no way is right it is marked, as on a drawing, and COAL is told which were really cut.
    /// </summary>
    public sealed class ThreadCutter
    {
        /// <summary>How much of what it takes a thread may be off ⚠: `SAME_THREAD` in shared/src/design/compare.ts.</summary>
        private const double SameThread = 0.005;
        /// <summary>A designer waits no longer than this for the threads of one part ⚠: what is left then is marked.</summary>
        public TimeSpan Longest = TimeSpan.FromMinutes(3);

        private readonly ICad cad;
        private readonly IReadOnlyList<ThreadWay> ways;
        private readonly bool everyWay;
        private readonly Dictionary<string, IReadOnlyList<object>> cut = new Dictionary<string, IReadOnlyList<object>>();
        /// <summary>The numbers of threads that every way was tried for, and of those that none was right for.</summary>
        private readonly HashSet<string> tested = new HashSet<string>(), hopeless = new HashSet<string>();
        private readonly List<string> madeOf = new List<string>(), table = new List<string>(), untried = new List<string>();
        /// <summary>All that the part should have.</summary>
        private IReadOnlyList<ThreadStep> threads = Array.Empty<ThreadStep>();

        /// <summary>
        /// `ways`: in the order they are tried. `first`: the one that was right in this SolidWorks last goes before them.
        /// `everyWay`: the self-test tries them all, and not only the first that is right.
        /// </summary>
        public ThreadCutter(ICad cad, IReadOnlyList<ThreadWay> ways, string? first = null, bool everyWay = false)
        {
            this.cad = cad;
            this.ways = ways;
            this.everyWay = everyWay;
            RightWay = first;
        }

        /// <summary>What became of each way that was tried.</summary>
        public readonly List<ThreadTry> Tries = new List<ThreadTry>();
        /// <summary>The same in words, one line each, and beside it what was not tried, and why: the self-test's log ends with that.</summary>
        public IReadOnlyList<string> Table => table;
        /// <summary>The threads that were really cut, by name. The others are only marked.</summary>
        public IReadOnlyList<string> Cut => cut.Keys.ToList();
        /// <summary>Those that COAL doesn't try here any more, because SolidWorks never came back from one like them.</summary>
        public IReadOnlyList<string> Untried => untried;
        /// <summary>The way that was right last.</summary>
        public string? RightWay { get; private set; }
        /// <summary>What all of them are made of, by its names in the tree and in its order: a rounding that is added to the part later goes in front of them.</summary>
        public IReadOnlyList<string> MadeOf => madeOf;

        /// <summary>`next`: told before each thread, by its number, and before each way of cutting one, which can take as long as all the rest; and waited for.</summary>
        public async Task Make(IReadOnlyList<ThreadStep> threads, Func<int, Task> next)
        {
            if (threads.Count == 0) return;
            this.threads = threads;
            var clock = Stopwatch.StartNew();
            LogTree("before");
            // One that kept SolidWorks for good is not tried in another way either: that asks for the same helix and the same outline.
            // Only when COAL no longer sends the way that did it is it tried again.
            string? Hung(ThreadStep t) => cad.NeverCameBack.Where(h => h.Numbers == NumbersOf(t) && (t.Cut == null || ways.Any(w => w.Name == h.Way)))
                .Select(h => $"SolidWorks never came back from one like it before, {h.Way}").FirstOrDefault();
            string? Not(ThreadStep t) =>
                t.Takes == 0 ? "COAL cut none here"
                : ways.Count == 0 ? "COAL told no way of cutting it"
                : t.Do == "mirror" ? "mirrored it would wind the other way"
                : !t.Sources().All(cut.ContainsKey) ? "what it repeats is not cut"
                : Hung(t) is string hung ? hung
                : t.Cut != null && hopeless.Contains(t.Cut.Numbers) ? "no way was right for one like it"
                : !everyWay && clock.Elapsed > Longest ? $"the threads before it took {clock.Elapsed.TotalMinutes:0.0} minutes"
                : null;
            var stopped = new HashSet<string>();
            for (int i = 0; i < threads.Count; i++)
            {
                var (t, number) = (threads[i], i);
                await next(i);
                var not = Not(t);
                cad.Log($"Thread {i + 1} of {threads.Count}: “{t.Name}”{(t.Cut == null ? "" : $", {t.Cut.Turns:0.#} turns")}{(not == null ? "" : $" is not cut: {not}")}");
                if (not != null) table.Add($"“{t.Name}” is not cut: {not}");
                // The page says to build the part again when a thread isn't cut. That can't help here, so it hears of each, and the designer is told why: once for all that are alike.
                if (not != null && not == Hung(t))
                {
                    untried.Add(t.Name);
                    if (stopped.Add(NumbersOf(t))) cad.Note($"SolidWorks stopped answering once while it cut a thread like “{t.Name}”, so COAL doesn’t try that here again. Please tell us.");
                }
                IReadOnlyList<object>? made = null;
                try { if (not == null) made = await FirstRight(t, () => next(number)); }
                catch (Exception e) when (!(e is StoppedException)) { cad.Log($"  (“{t.Name}” went wrong: {e})"); }
                if (made != null)
                {
                    cut[t.Name] = made;
                    cad.Unfollowed(t.Name, t.Loose);
                    continue;
                }
                if (not == null && t.Cut != null) hopeless.Add(t.Cut.Numbers);
                Mark(t);
            }
            LogTree("after");
        }

        /// <summary>
        /// What is wrong, empty when nothing is. What SolidWorks fails with is that too, and it goes no further than here:
        /// the part is right without its thread, and is never refused for one. Only the designer stops it.
        /// </summary>
        private string Safely(Func<string> wrong)
        {
            try { return wrong(); }
            catch (Exception e) when (!(e is StoppedException))
            {
                // What COAL says itself is all there is of it.
                if (!(e is DesignException)) cad.Log($"  ({e})");
                return e.Message == "" ? e.GetType().Name : e.Message;
            }
        }
        private string Safely(Action what) => Safely(() => { what(); return ""; });

        private void LogTree(string when) => Safely(() => cad.Log($"In the tree {when} the threads: {string.Join(", ", cad.Tree())}"));

        /// <summary>In the log where it happens, and in the table too.</summary>
        private void ToTable(string line)
        {
            table.Add(line);
            cad.Log("  " + line);
        }

        /// <summary>What is cut for it: its own groove, or that of the thread it repeats. Null where COAL told none.</summary>
        private ThreadCut? CutOf(ThreadStep t) => t.Cut ?? t.Sources().Select(name => threads.FirstOrDefault(o => o.Name == name)?.Cut).FirstOrDefault(c => c != null);
        /// <summary>Which thread it is, or how which one is repeated, wherever it stands.</summary>
        private string NumbersOf(ThreadStep t) => t.Cut?.Numbers ?? FormattableString.Invariant($"{CutOf(t)?.Numbers}, {t.Do} {t.Count} {t.Spacing:0.###} {t.Angle:0.###} {t.Turn:0.###}");

        /// <summary>
        /// What the first way that is right made, tied to the sizes; null when none is. In the self-test all of them are
        /// tried, each on the same part, and then the first that was right is made once more.
        /// </summary>
        private async Task<IReadOnlyList<object>?> FirstRight(ThreadStep t, Func<Task> breath)
        {
            bool all = everyWay && (t.Cut == null || tested.Add(t.Cut.Numbers));
            if (everyWay && !all) ToTable($"“{t.Name}”: the first way that is right is enough, for one like it was tried in all of them");
            var numbers = NumbersOf(t);
            var right = new List<(string Name, ThreadWay? Way, Func<IReadOnlyList<object>> Make)>();
            foreach (var way in Ways(t, all))
            {
                string asked = way.Way?.Name ?? way.Name;
                // On one thread it was that thread. On a second one it is the way itself, and it takes no third: each costs the
                // designer whatever is not saved in SolidWorks.
                if (cad.NeverCameBack.Where(h => h.Way == asked).Select(h => h.Numbers).Distinct().Count() > 1)
                {
                    ToTable($"“{t.Name}” {way.Name}: left out, because SolidWorks never came back from it on two other threads");
                    continue;
                }
                await breath();
                using (cad.Trying(numbers, asked))
                {
                    if (!(Tried(t, way.Name, way.Way, way.Make, stays: !all) is IReadOnlyList<object> made)) continue;
                    if (!all) return Kept(made, way.Way);
                    right.Add(way);
                }
            }
            foreach (var way in right.Where(w => w.Way?.OnlyTested != true))
                using (cad.Trying(numbers, way.Way?.Name ?? way.Name))
                    if (Tried(t, way.Name + ", once more", way.Way, way.Make, stays: true) is IReadOnlyList<object> made) return Kept(made, way.Way);
            return null;
        }

        private IReadOnlyList<object> Kept(IReadOnlyList<object> made, ThreadWay? way)
        {
            RightWay = way?.Name ?? RightWay;
            return made;
        }

        /// <summary>
        /// The ways of cutting a thread, or of repeating it: one pattern, as of anything else. It is never drawn copy by
        /// copy, and never mirrored. Its faces are copied first; cut anew in each place, copies have been left out without a word.
        /// </summary>
        private IEnumerable<(string Name, ThreadWay? Way, Func<IReadOnlyList<object>> Make)> Ways(ThreadStep t, bool all)
        {
            var both = new[] { true, false };
            if (t.Cut is ThreadCut thread)
            {
                foreach (var way in ways.Where(w => all || !w.OnlyTested).OrderBy(w => !all && w.Name == RightWay ? 0 : 1))
                {
                    if (way.Goes == "own" && thread.Standard == null)
                    {
                        ToTable($"“{t.Name}” {way.Name}: left out, because SolidWorks has none like it");
                        continue;
                    }
                    foreach (bool faces in both.Take(thread.Starts > 1 ? 2 : 1))
                        yield return (way.Name + (thread.Starts == 1 ? "" : faces ? ", its faces turned round" : ", cut anew all round"), way, () => Grooves(t.Name, thread, way, faces));
                }
                yield break;
            }
            var of = t.Sources().SelectMany(name => cut[name]).ToList();
            foreach (bool faces in both)
                foreach (var (name, make) in PartBuilder.Patterns(cad, t, of, faces))
                    yield return ((faces ? "as a pattern of its faces" : "as a pattern") + name, null, () => make.Select(m => Made(m(), "made no pattern of it")).ToList());
        }

        private static object Made(object? one, string not) => one ?? throw new DesignException("SolidWorks " + not);

        /// <summary>
        /// The first groove; the others, as that one turned round its own line; and what its ends took of a neck, put
        /// back. All of it is one thread, right or taken away together: with half its grooves it would have a ridge too wide.
        /// </summary>
        private IReadOnlyList<object> Grooves(string name, ThreadCut thread, ThreadWay way, bool faces)
        {
            var made = new List<object> { Made(cad.Groove(thread, way, name), "made nothing") };
            if (thread.Starts > 1) made.Add(Made(cad.Turn(new[] { made[0] }, thread.Square, thread.Middle, 360, thread.Starts, false, false, faces, name + " starts"), "did not turn it round its line"));
            for (int i = 0; i < 2; i++)
                if (thread.Ends[i].Circle is SketchPlan circle) made.Add(Made(Neck(name + " neck", thread, thread.Ends[i], circle, up: thread.Sign > 0 == (i == 1)), "put nothing back beyond the step"));
            return made;
        }

        /// <summary>
        /// What the groove took of a neck, put back: a pull from the step on, away from the thread, which is `up` its axis or down.
        /// As with any step SolidWorks may take the other way for forward. Then it fills the groove on the thread's side, or
        /// nothing: that is taken away, and it is pulled the other way round.
        /// </summary>
        private object? Neck(string name, ThreadCut thread, ThreadEnd end, SketchPlan circle, bool up)
        {
            var drawing = new Drawing(thread.Square, end.At, new[] { circle.Pieces.Select(p => p.Piece()).ToList() }, circle);
            var before = cad.Material();
            foreach (bool flipped in new[] { !up, up })
            {
                var neck = cad.Pull(drawing, end.Far, flipped, name);
                if (neck == null) continue;
                bool isBeyond = Change.Between(before, cad.Material()).Middle is P3 filled && filled.On(thread.Axis) > end.At == up;
                if (isBeyond && flipped == up) cad.Log("  (right the other way round)");
                if (isBeyond) return neck;
                cad.Remove(neck);
            }
            return null;
        }

        /// <summary>
        /// One way: what it made when that is right, and otherwise nothing, with nothing left behind. `stays`: it is tied to the
        /// sizes and kept; else it was only tried, and is taken away again, right or not.
        /// </summary>
        private IReadOnlyList<object>? Tried(ThreadStep t, string name, ThreadWay? way, Func<IReadOnlyList<object>> make, bool stays)
        {
            // Said before it is tried, and on the disk at once: should SolidWorks stop here for good, the log says at what.
            cad.Log($"  “{t.Name}” {name}{(way == null ? "" : $" ({way})")}…");
            var clock = Stopwatch.StartNew();
            var tried = new ThreadTry { Step = t.Name, Way = name, Should = t.Takes };
            IReadOnlyList<object> made = Array.Empty<object>();
            // Of right before it, and not of before the first way: between two of them SolidWorks takes the designer's clicks, and what they make is theirs.
            IReadOnlyList<string>? tree = null;
            Condition? before = null;
            tried.Wrong = Safely(() =>
            {
                (tree, before) = (cad.Tree(), cad.Condition());
                made = make();
                (string wrong, tried.Took, tried.Seen) = Look(t, made, before);
                return wrong;
            });
            tried.Seconds = clock.Elapsed.TotalSeconds;
            Tries.Add(tried);
            ToTable(tried.ToString());
            bool isRight = tried.Wrong == "" && (!stays || Safely(() => Follows(t, made, before!)) == "");
            if (isRight && stays)
            {
                Safely(() => madeOf.AddRange(cad.Tree().Except(tree)));
                return made;
            }
            if (tree != null && Safely(() => cad.BackTo(tree)) != "")
                cad.Note($"What was tried for “{t.Name}” could not all be taken away again. Look at the end of the part’s tree, and delete what is left of it.");
            return isRight ? made : null;
        }

        /// <summary>
        /// Everything a thread is held to, and what of it is wrong: empty when nothing is. Nothing is marked as broken by
        /// it, not even a sketch or a plane, for the whole part would be refused for that in the end; the part is as whole
        /// as it was; it takes as much as in COAL's build, from the same place; and its own faces wind and end as they should.
        /// Beside that it says how much it took, and everything that was measured.
        /// </summary>
        private (string Wrong, double Took, string Seen) Look(ThreadStep t, IReadOnlyList<object> made, Condition before)
        {
            var now = cad.Condition();
            var did = Change.Between(before.Material, now.Material);
            var should = new Change(-t.Takes, t.Middle == null ? (P3?)null : new P3(t.Middle[0], t.Middle[1], t.Middle[2]));
            double whole = before.Material.Volume, more = -did.Volume - t.Takes;
            // Faces that can't be read hide nothing of the rest, which is measured already.
            GrooveRead? read = null;
            string unread = Safely(() => { if (t.Cut != null) read = cad.Read(t.Cut, made); });
            var newly = now.Broken.Except(before.Broken).ToList();
            int faults = before.Faults ?? 0;
            string wrong = newly.Count > 0 ? $"SolidWorks marks {string.Join(", ", newly.Select(n => $"“{n}”"))} as broken"
                : now.Pieces > before.Pieces ? $"it leaves the part in {now.Pieces} pieces"
                : now.Faults == null ? "SolidWorks could not look for faults in the part"
                : now.Faults > faults ? $"SolidWorks finds {now.Faults - faults} faults in the part"
                : Math.Abs(more) > Math.Max(Math.Max(0.02, whole * 2e-5), SameThread * t.Takes) ? "it takes another amount"
                : !did.IsAt(should, whole) ? "it is in the wrong place"
                : unread != "" ? $"its faces can’t be read: {unread}"
                : read?.Wrong(t.Cut!) ?? "";
            string seen = $"{(t.Cut == null ? "" : $"{t.Cut.Turns:0.#} turns, ")}took {-did.Volume:0.###} mm3 of {t.Takes:0.###} ({more:+0.###;-0.###;0}, {100 * more / t.Takes:+0.###;-0.###;0} %)";
            if (did.Middle is P3 at && should.Middle is P3 there) seen += $", its middle off by {new P3(at.X - there.X, at.Y - there.Y, at.Z - there.Z)}";
            seen += string.Concat(new[] { $"{now.Pieces} pieces, {now.Faults?.ToString() ?? "unknown"} faults" }.Concat(now.Said.Except(before.Said)).Select(w => "; " + w));
            return (wrong, -did.Volume, seen + (read == null ? "" : "; " + read.InWords(t.Cut!)));
        }

        /// <summary>Ties it to the sizes, and looks at it once more. What came out wrong by that lets go of them. Answers what is wrong even then: that is taken away.</summary>
        private string Follows(ThreadStep t, IReadOnlyList<object> made, Condition before)
        {
            foreach (var one in made) cad.Drive(one, t);
            string wrong = Safely(() => Look(t, made, before).Wrong);
            if (wrong == "") return "";
            ToTable($"“{t.Name}”, tied to the sizes: {wrong}. It lets go of them");
            foreach (var one in made) cad.LetGo(one, t);
            wrong = Safely(() => Look(t, made, before).Wrong);
            if (wrong != "") ToTable($"“{t.Name}” stays wrong: {wrong}. It is taken away");
            return wrong;
        }

        /// <summary>The marks that stand for a thread that isn't cut, each on the round edge where it starts. One that starts on a round side has no such edge, and so no mark.</summary>
        private void Mark(ThreadStep t)
        {
            if (t.Marks.Length == 0) PartBuilder.NotMarked(cad, t.Name, new MissingThread(t.Words, null), CutOf(t) is ThreadCut c ? Math.Abs(c.Ends[1].At - c.Ends[0].At) : (double?)null);
            foreach (var mark in t.Marks)
            {
                var at = new P3(mark.At[0], mark.At[1], mark.At[2]);
                PartBuilder.Mark(cad, t.Name, () => cad.Edges().FirstOrDefault(e => Math.Abs(e.Diameter - mark.Edge) < 1e-3 && e.Middle.DistanceTo(at) < Winding.Near), mark.Width, mark.Long, mark.Words, t.Name, (at, mark.Edge / 2));
            }
        }
    }
}
