using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using Xunit;

namespace Coal.Design.Tests
{
    /// <summary>How a thread is cut and what it is held to, whatever CAD program is behind it.</summary>
    public class ThreadCutTests
    {
        private static readonly double[] Steps = { 565.49 };
        /// <summary>A shaft with a thread from its end, and the same once more along it.</summary>
        private static IReadOnlyList<ThreadStep> Threads(Action<JArray>? change = null)
        {
            var threads = JArray.Parse(@"[
                { 'do': 'thread', 'name': 'Thread', 'volume': -60, 'middle': [15, 0, 0],
                  'cut': { 'plane': 'XY', 'way': '-X', 'from': 21, 'diameter': 5.5, 'lead': 1, 'long': 12, 'starts': 1,
                           'profile': { 'pieces': [{ 'line': [[20.6, 3.05], [20.9, 2.4]] }, { 'line': [[20.9, 2.4], [21.1, 2.4]] }, { 'line': [[21.1, 2.4], [21.4, 3.05]] }, { 'line': [[21.4, 3.05], [20.6, 3.05]] }] }, 'circle': {}, 'line': {},
                           'ends': [{ 'at': 20, 'how': 'free' }, { 'at': 8.6, 'how': 'shut' }] },
                  'marks': [{ 'at': [20, 0, 0], 'edge': 6, 'width': 4.8, 'long': 11, 'words': 'M6 x 1' }] },
                { 'do': 'repeat_row', 'name': 'Threads', 'of': ['Thread'], 'axis': 'X', 'spacing': -30, 'count': 2, 'volume': -60, 'middle': [-15, 0, 0],
                  'marks': [{ 'at': [-10, 0, 0], 'edge': 6, 'width': 4.8, 'long': 11, 'words': 'M6 x 1' }] }
            ]");
            change?.Invoke(threads);
            return Bridge.Threads(threads);
        }
        private static ThreadWay Way(string name) => new ThreadWay { Name = name, Goes = "helix" };
        private static readonly ThreadWay[] Ways = { Way("one way"), Way("another way") };

        /// <summary>A stand-in with the shaft made, in which each thread does what it should.</summary>
        private static StandInCad StandIn(IReadOnlyList<ThreadStep> threads, Func<StandInCad.Asked, double>? times = null)
        {
            var cad = new StandInCad();
            ThreadStep? Of(StandInCad.Asked m) => threads.FirstOrDefault(t => m.What != "thread" && (m.Name == t.Name || m.Name.StartsWith(t.Name + " ")));
            // What belongs to one thread shares what it takes.
            cad.Effect = m => m.What == "pull" && m.Name == "Shaft" ? Steps[0] : Of(m) is ThreadStep t ? -t.Takes * (times?.Invoke(m) ?? 1) / cad.Made.Count(x => Of(x) == t) : 0;
            cad.Where = m => Of(m)?.Middle is double[] c ? new P3(c[0], c[1], c[2]) : default;
            foreach (var x in new[] { -10, 0, 20 }) cad.AllEdges.Add(new EdgeInfo { Handle = x, Diameter = 6, Middle = new P3(x, 0, 0) });
            cad.Pull(new Drawing(PlaneInfo.YZ, 0, Array.Empty<IReadOnlyList<Piece>>()), 20, false, "Shaft");
            return cad;
        }

        private static ThreadCutter Build(StandInCad cad, IReadOnlyList<ThreadStep> threads, bool everyWay = false, string? first = null, Action<ThreadCutter>? with = null)
        {
            var cutter = new ThreadCutter(cad, Ways, first, everyWay);
            with?.Invoke(cutter);
            cutter.Make(threads, _ => Task.CompletedTask).GetAwaiter().GetResult();
            return cutter;
        }

        [Fact]
        public void Keeps_the_first_way_that_is_right_and_repeats_what_it_made()
        {
            var threads = Threads();
            var cad = StandIn(threads);
            var cutter = Build(cad, threads);
            Assert.Equal(new[] { "pull", "thread cut", "row" }, cad.Made.Select(m => m.What));
            Assert.Same(cad.Made[1], Assert.Single(cad.Made[2].Of));
            Assert.Equal(("X", true, true), (cad.Made[2].Axis!, cad.Made[2].Flipped, cad.Made[2].Faces));
            Assert.Equal(new[] { ("one way", ""), ("as a pattern of its faces", "") }, cutter.Tries.Select(t => (t.Way, t.Wrong)));
            Assert.Equal(new[] { "Thread", "Threads" }, cad.Driven);
            Assert.Equal(new[] { "Thread", "Threads" }, cutter.Cut);
            // What a later rounding has to go in front of.
            Assert.Equal(new[] { "Thread", "Threads" }, cutter.MadeOf);
            Assert.Empty(cad.Noted);
        }

        [Fact]
        public void Goes_on_to_the_next_way_for_each_thing_that_can_be_wrong()
        {
            var threads = Threads();
            foreach (var (spoil, says) in new (Action<StandInCad>, string)[]
            {
                (c => c.Refuses = m => m.Way == "one way", "SolidWorks made nothing"),
                (c => c.Fails = m => m.Way == "one way" ? "the call failed" : null, "the call failed"),
                (c => { var right = c.Effect; c.Effect = m => right(m) * (m.Way == "one way" ? 0.98 : 1); }, "it takes another amount"),
                (c => { var right = c.Where; c.Where = m => m.Way == "one way" ? new P3(12, 0, 0) : right(m); }, "it is in the wrong place"),
                (c => c.Hand = m => m.Way == "one way" ? -1 : 1, "it winds the other way"),
                (c => c.InPieces = () => c.Made.Any(m => m.Way == "one way") ? 3 : 1, "it leaves the part in 3 pieces"),
                (c => c.InFaults = () => c.Made.Any(m => m.Way == "one way") ? 2 : 0, "SolidWorks finds 2 faults in the part"),
                (c => c.InFaults = () => c.Made.Any(m => m.Way == "one way") ? null : 0, "SolidWorks could not look for faults in the part"),
                (c => c.IsBroken = m => m.Way == "one way" || m.Name == "Shaft", "SolidWorks marks “Thread” as broken"),
            })
            {
                var cad = StandIn(threads);
                spoil(cad);
                var cutter = Build(cad, threads);
                Assert.Equal((says, ""), (cutter.Tries[0].Wrong, cutter.Tries[1].Wrong));
                Assert.Equal("another way", Assert.Single(cad.Made, m => m.What == "thread cut").Way);
                Assert.Equal("another way", cutter.RightWay);
            }
            // Where COAL tells no middle, there is no place to hold it to.
            threads = Threads(t => t[0]!["middle"] = null);
            var elsewhere = StandIn(threads);
            elsewhere.Where = _ => new P3(12, 0, 0);
            Assert.Equal("", Build(elsewhere, threads).Tries[0].Wrong);
        }

        [Fact]
        public void Marks_what_COAL_only_marks_and_what_no_way_was_right_for()
        {
            var threads = Threads(t => t.Insert(0, JObject.Parse("{ 'do': 'thread', 'name': 'Only marked', 'volume': 0, 'middle': null, 'marks': [{ 'at': [0, 0, 0], 'edge': 6, 'width': 3, 'long': 5, 'words': 'Ø6 x 2.5' }] }")));
            var cad = StandIn(threads);
            var cutter = Build(cad, threads);
            Assert.Equal(new[] { "Thread", "Threads" }, cutter.Cut);
            Assert.Equal("Ø6 x 2.5", Assert.Single(cad.Made, m => m.What == "thread").Axis);

            cad = StandIn(threads);
            cad.Refuses = m => m.What == "thread cut";
            cutter = Build(cad, threads);
            Assert.Empty(cutter.Cut);
            Assert.Empty(cutter.MadeOf);
            // Its copies too, and none of them is tried.
            Assert.Equal(new[] { "Only marked", "Thread", "Threads" }, cad.Made.Where(m => m.What == "thread").Select(m => m.Name));
            Assert.All(cutter.Tries, t => Assert.Equal("Thread", t.Step));
            // The page tells it, by the names of those that were cut.
            Assert.Empty(cad.Noted);

            // Not even a mark: the part is still built, and only the designer can add one.
            cad = StandIn(threads);
            cad.Refuses = m => m.What != "pull";
            Build(cad, threads);
            Assert.Equal("pull", Assert.Single(cad.Made).What);
            Assert.Equal(3, cad.Noted.Count);
            Assert.Equal("“Thread”: SolidWorks put no thread mark here. Add it by hand: M6 x 1, 11 mm.", cad.Noted[1]);
            // The drawing knows by its place which one is still missing: the others may have the same name. COAL tells it, also where SolidWorks finds no such edge.
            var lost = new[] { "Ø6 x 2.5 @ 0, 0, 0, 3", "M6 x 1 @ 20, 0, 0, 3", "M6 x 1 @ -10, 0, 0, 3" };
            Assert.Equal(lost, cad.Lost);
            cad = StandIn(threads);
            cad.Refuses = m => m.What == "thread cut";
            cad.AllEdges.Clear();
            Build(cad, threads);
            Assert.Equal(lost, cad.Lost);
        }

        [Fact]
        public void Reads_a_missing_thread_as_the_part_has_kept_it()
        {
            foreach (var thread in new[]
            {
                new MissingThread("Ø4.50 × 1.75 PITCH LH, 2 STARTS, CORE Ø3.00, FIRST 10.00 PLAIN", (new P3(-12.34567, 0, 1e-9), 2.25)), new MissingThread("1/4-20", (new P3(0, 3, 8), 2.55)), new MissingThread("M3 × 0.5", null),
            })
            {
                var again = MissingThread.Read(thread.ToString());
                Assert.Equal((thread.Name, thread.Edge == null, thread.Edge?.Radius), (again.Name, again.Edge == null, again.Edge?.Radius));
                if (thread.Edge is (P3 at, _)) Assert.True(at.DistanceTo(again.Edge!.Value.Middle) < 1e-4);
            }
            Assert.Equal("1/4-20 @ 0, 3, 8, 2.55", new MissingThread("1/4-20", (new P3(0, 3, 8), 2.55)).ToString());
            // It stands among the part's properties, where anybody can write.
            foreach (var odd in new[] { "M4 × 0.7 @ here", "M4 × 0.7 @ 1, 2, 3", "M4 × 0.7 @ 1, 2, 3, 4 @ 5, 6, 7, 8", "@" }) Assert.Equal((odd, true), (MissingThread.Read(odd).Name, MissingThread.Read(odd).Edge == null));
        }

        [Fact]
        public void Tells_the_designer_of_a_thread_that_is_neither_cut_nor_marked()
        {
            // They start on a round side, where there is no round edge for a mark: COAL tells none. How long the last one is nobody tells.
            var threads = Threads(all =>
            {
                all.Add(JObject.Parse("{ 'do': 'thread', 'name': 'As asked', 'words': 'M3 × 0.5', 'volume': 0, 'middle': null }"));
                foreach (var t in all.Take(2)) (t["marks"], t["words"]) = (new JArray(), "M6 × 1");
            });
            var cad = StandIn(threads);
            Build(cad, threads);
            Assert.Equal("“As asked”: SolidWorks put no thread mark here. Add it by hand: M3 × 0.5.", Assert.Single(cad.Noted));

            cad = StandIn(threads);
            cad.Refuses = m => m.What == "thread cut";
            Build(cad, threads);
            Assert.Equal(new[]
            {
                "“Thread”: SolidWorks put no thread mark here. Add it by hand: M6 × 1, 11.4 mm.",
                "“Threads”: SolidWorks put no thread mark here. Add it by hand: M6 × 1, 11.4 mm.",
                "“As asked”: SolidWorks put no thread mark here. Add it by hand: M3 × 0.5.",
            }, cad.Noted);
            // For its drawing, where nothing else would show that there is to be a thread.
            Assert.Equal(new[] { "M6 × 1", "M6 × 1", "M3 × 0.5" }, cad.Lost);
        }

        [Fact]
        public async Task Marks_every_thread_when_COAL_tells_no_way_of_cutting_one()
        {
            var threads = Threads();
            var cad = StandIn(threads);
            var cutter = new ThreadCutter(cad, Array.Empty<ThreadWay>());
            await cutter.Make(threads, _ => Task.CompletedTask);
            Assert.Equal((0, 0), (cutter.Cut.Count, cutter.Tries.Count));
            Assert.Equal(new[] { "pull", "thread", "thread" }, cad.Made.Select(m => m.What));
            Assert.Contains(cad.Said, w => w.Contains("“Thread”, 12 turns is not cut: COAL told no way of cutting it"));
        }

        [Fact]
        public void Tries_nothing_again_for_a_thread_alike_and_all_of_it_for_one_that_winds_the_other_way()
        {
            var threads = Threads(t =>
            {
                t.RemoveAt(1);
                foreach (var (name, left) in new[] { ("Alike", false), ("Left", true) })
                {
                    var more = t[0].DeepClone();
                    (more["name"], more["cut"]!["left"]) = (name, left);
                    t.Add(more);
                }
            });
            var cad = StandIn(threads);
            cad.Refuses = m => m.Cut?.Hand == 1;
            var cutter = Build(cad, threads);
            Assert.Equal("Left", Assert.Single(cutter.Cut));
            Assert.Equal(new[] { "Thread", "Thread", "Left" }, cutter.Tries.Select(t => t.Step));
        }

        [Fact]
        public void Never_refuses_a_part_for_what_goes_wrong_with_a_thread()
        {
            var threads = Threads();
            // Looking at the part fails once: before the first way is tried, when it is looked at, and when it follows the sizes.
            foreach (int when in new[] { 1, 2, 3 })
            {
                var (cad, asked) = (StandIn(threads), 0);
                cad.InPieces = () => ++asked == when ? throw new InvalidOperationException("SolidWorks is gone for a moment") : 1;
                var cutter = Build(cad, threads);
                Assert.Equal(new[] { "Thread", "Threads" }, cutter.Cut);
                Assert.Equal(when < 3 ? "SolidWorks is gone for a moment" : "", cutter.Tries[0].Wrong);
                // All of the error is in the log, with where it was.
                Assert.Contains(cad.Said, w => w.Contains("System.InvalidOperationException: SolidWorks is gone for a moment") && w.Contains(" at Coal.Design."));
                Assert.Equal(new[] { "pull", "thread cut", "row" }, cad.Made.Select(m => m.What));
            }
            // It fails each time, or no edge can be looked for: then the threads are marked, or the designer is told to.
            var blind = StandIn(threads);
            blind.InPieces = () => throw new InvalidOperationException("SolidWorks is gone");
            Assert.Empty(Build(blind, threads).Cut);
            Assert.Equal(new[] { "pull", "thread", "thread" }, blind.Made.Select(m => m.What));
            blind = StandIn(threads);
            blind.Refuses = m => m.What == "thread cut";
            blind.AllEdges = null!;
            Build(blind, threads);
            Assert.Equal(2, blind.Noted.Count(n => n.Contains("Add it by hand: M6 x 1, 11 mm.")));
            // What it can't take away again is told, and costs the part neither.
            var stuck = StandIn(threads);
            stuck.Hand = _ => -1;
            stuck.Stays = true;
            Assert.Empty(Build(stuck, threads).Cut);
            Assert.Contains("What was tried for “Thread” could not all be taken away again. Look at the end of the part’s tree, and delete what is left of it.", stuck.Noted);
            // Only the designer stops it.
            var stopped = StandIn(threads);
            Assert.Throws<StoppedException>(() => new ThreadCutter(stopped, Ways).Make(threads, i => i == 1 ? throw new StoppedException("Esc") : Task.CompletedTask).GetAwaiter().GetResult());
            // Also when SolidWorks is stopped while it is at one: before a way, when it is looked at, and when it follows the sizes.
            foreach (int when in new[] { 1, 2, 3 })
            {
                var (cad, asked) = (StandIn(threads), 0);
                cad.InPieces = () => ++asked == when ? throw new StoppedException("Esc") : 1;
                Assert.Throws<StoppedException>(() => Build(cad, threads));
                Assert.Empty(cad.Noted);
            }
        }

        [Fact]
        public void Tells_what_was_measured_also_when_the_faces_can_not_be_read()
        {
            var threads = Threads(t => t.RemoveAt(1));
            var cad = StandIn(threads);
            cad.CanNotBeRead = true;
            var cutter = Build(cad, threads);
            Assert.All(cutter.Tries, t => Assert.Equal(("its faces can’t be read: SolidWorks tells no faces", 60.0), (t.Wrong, Math.Round(t.Took, 6))));
            Assert.All(cutter.Tries, t => Assert.Matches(@"took 60 mm3 of 60 \(0, 0 %\), its middle off by \(.*\); 1 pieces, 0 faults$", t.Seen));
            Assert.Empty(cutter.Cut);
        }

        [Fact]
        public async Task Leaves_what_came_between_two_ways_and_holds_a_thread_to_the_part_as_it_was_then()
        {
            // SolidWorks answers the designer's clicks there: they round something of the new part.
            var threads = Threads(t => t.RemoveAt(1));
            var cad = StandIn(threads);
            var right = cad.Effect;
            cad.Effect = m => m.Name == "My fillet" ? -5 : right(m);
            cad.Hand = m => m.Way == "one way" ? -1 : 1;
            int waited = 0;
            var cutter = new ThreadCutter(cad, Ways);
            await cutter.Make(threads, _ =>
            {
                // Before the thread, before its first way, and before the second.
                if (++waited > 1) cad.Round(Array.Empty<object>(), 1, "My fillet");
                return Task.CompletedTask;
            });
            Assert.Equal(3, waited);
            Assert.Equal(new[] { "Shaft", "My fillet", "My fillet", "Thread" }, cad.Made.Select(m => m.Name));
            Assert.Equal(new[] { "it winds the other way", "" }, cutter.Tries.Select(t => t.Wrong));
            Assert.Equal(new[] { "Thread" }, cutter.MadeOf);
        }

        [Fact]
        public void Keeps_a_thread_that_is_only_warned_about_and_says_so_in_the_log()
        {
            var threads = Threads();
            var cad = StandIn(threads);
            cad.IsWarned = m => m.What == "thread cut" || m.Name == "Shaft";
            var cutter = Build(cad, threads);
            Assert.Equal(2, cutter.Cut.Count);
            Assert.Contains("; “Thread”: a warning; ", cutter.Tries[0].Seen);
            // What was so before is no word about this one.
            Assert.DoesNotContain("Shaft", cutter.Tries[0].Seen);
            Assert.DoesNotContain("“Thread”: a warning", cutter.Tries[1].Seen);
        }

        [Fact]
        public void Tries_every_way_when_asked_and_keeps_one()
        {
            var threads = Threads();
            var cad = StandIn(threads);
            var cutter = Build(cad, threads, everyWay: true);
            Assert.Equal(new[] { "one way", "another way", "one way, once more", "as a pattern of its faces", "as a pattern of its faces, the other way round", "as a pattern", "as a pattern, the other way round", "as a pattern of its faces, once more" }, cutter.Tries.Select(t => t.Way));
            Assert.Equal("one way", Assert.Single(cad.Made, m => m.What == "thread cut").Way);
            Assert.Single(cad.Made, m => m.What == "row");
        }

        [Fact]
        public void Looks_again_once_it_follows_the_sizes()
        {
            var threads = Threads();
            // Wrong only while it follows them.
            var cad = StandIn(threads);
            cad.InFaults = () => cad.Driven.Contains("Thread") ? 1 : 0;
            Assert.Equal(new[] { "Thread", "Threads" }, Build(cad, threads).Cut);
            Assert.DoesNotContain("Thread", cad.Driven);
            // Wrong for good since it did: it goes, and the next way is tried.
            cad = StandIn(threads);
            StandInCad.Asked? spoilt = null;
            cad.IsBroken = m => m == (spoilt ??= cad.Driven.Contains("Thread") ? cad.Made.Last() : null);
            var cutter = Build(cad, threads);
            Assert.Equal("another way", Assert.Single(cad.Made, m => m.What == "thread cut").Way);
            Assert.Equal(2, cutter.Cut.Count);
        }

        [Fact]
        public void Tells_which_sizes_a_thread_does_not_follow_only_where_it_is_cut()
        {
            var threads = Threads(t => t[0]!["loose"] = new JArray("Length", "Core"));
            var cad = StandIn(threads);
            Build(cad, threads);
            Assert.Equal(new[] { "Thread: Length", "Thread: Core" }, cad.NotFollowed);
            cad = StandIn(threads);
            cad.Refuses = m => m.What == "thread cut";
            Build(cad, threads);
            Assert.Empty(cad.NotFollowed);
        }

        [Fact]
        public void Writes_down_which_thread_it_tries_in_which_way_and_never_tries_one_again_that_did_not_come_back()
        {
            var threads = Threads();
            var cad = StandIn(threads);
            Build(cad, threads);
            string groove = threads[0].Cut!.Numbers, row = groove + ", repeat_row 2 -30 0 0";
            Assert.Equal(new[] { "one way | " + groove, "/one way | " + groove, "as a pattern of its faces | " + row, "/as a pattern of its faces | " + row }, cad.Tried);

            // The thread itself, in no other way either; and what repeats it goes with it.
            cad = StandIn(threads);
            cad.NeverCameBack = new[] { (groove, "one way") };
            var cutter = Build(cad, threads);
            Assert.Equal((0, 0), (cutter.Tries.Count, cutter.Cut.Count));
            Assert.Equal(new[] { "“Thread” is not cut: SolidWorks never came back from one like it before, one way", "“Threads” is not cut: what it repeats is not cut" }, cutter.Table);

            // Once COAL has taken that way off its list it is tried again: or nobody could ever mend it from afar.
            cad = StandIn(threads);
            cad.NeverCameBack = new[] { (groove, "a way that COAL sends no more") };
            Assert.Equal(new[] { "Thread", "Threads" }, Build(cad, threads).Cut);

            // Only what repeats it.
            cad = StandIn(threads);
            cad.NeverCameBack = new[] { (row, "as a pattern of its faces") };
            cutter = Build(cad, threads);
            Assert.Equal("Thread", Assert.Single(cutter.Cut));
            Assert.Equal("“Threads” is not cut: SolidWorks never came back from one like it before, as a pattern of its faces", cutter.Table.Last());
        }

        [Fact]
        public void Tells_the_designer_once_where_SolidWorks_stopped_answering_at_a_thread_like_this()
        {
            // The page says to build a part again when its thread isn't cut. Here that can't help, and only the log would say why.
            string Stopped(string name) => $"SolidWorks stopped answering once while it cut a thread like “{name}”, so COAL doesn’t try that here again. Please tell us.";
            var threads = Threads(t =>
            {
                var alike = t[0]!.DeepClone();
                alike["name"] = "Alike";
                t.Add(alike);
            });
            string groove = threads[0].Cut!.Numbers;
            var row = (groove + ", repeat_row 2 -30 0 0", "as a pattern of its faces");
            IReadOnlyList<string> untried = Array.Empty<string>();
            List<string> After(params (string, string)[] hangs)
            {
                var cad = StandIn(threads);
                cad.NeverCameBack = hangs;
                untried = Build(cad, threads).Untried;
                return cad.Noted;
            }
            // One word for all that are alike. What repeats it isn't cut because of that, and has no more to say. The page hears of each by its
            // name: under those it must not say to build the part again.
            Assert.Equal(new[] { Stopped("Thread") }, After((groove, "one way")));
            Assert.Equal(new[] { "Thread", "Alike" }, untried);
            Assert.Equal(new[] { Stopped("Thread") }, After((groove, "one way"), row));
            Assert.Equal(new[] { "Thread", "Alike" }, untried);
            Assert.Equal(new[] { Stopped("Threads") }, After(row));
            Assert.Equal(new[] { "Threads" }, untried);
            // Nothing where it is tried again, or where another way cuts it.
            Assert.Empty(After((groove, "a way that COAL sends no more")));
            Assert.Empty(After(("another thread 1", "one way"), ("another thread 2", "one way")));
            Assert.Empty(untried);
        }

        [Fact]
        public void Keeps_a_way_that_one_odd_thread_hung_in_and_gives_it_up_after_a_second_one()
        {
            var threads = Threads();
            (string, string) Odd(int which) => ($"another thread {which}", "one way");
            string[] After(params (string, string)[] hangs)
            {
                var cad = StandIn(threads);
                cad.NeverCameBack = hangs;
                var cutter = Build(cad, threads);
                Assert.Equal(2, cutter.Cut.Count);
                return cutter.Table.TakeWhile(l => !l.Contains("Threads")).Select(l => l.Split('.', ';')[0]).ToArray();
            }
            Assert.Equal(new[] { "“Thread” one way: right" }, After(Odd(1)));
            // The same thread, in two SolidWorks that ran at once, is still one.
            Assert.Equal(new[] { "“Thread” one way: right" }, After(Odd(1), Odd(1)));
            Assert.Equal(new[] { "“Thread” one way: left out, because SolidWorks never came back from it on two other threads", "“Thread” another way: right" }, After(Odd(1), Odd(2)));
            // Each in a way of its own says nothing of either.
            Assert.Equal(new[] { "“Thread” one way: right" }, After(Odd(1), ("another thread 2", "another way")));
        }

        [Fact]
        public void Knows_threads_that_are_alike_by_all_that_SolidWorks_is_asked_for()
        {
            string Of(Action<JToken>? change = null) => Cut(change).Numbers;
            // Wherever it stands, and whichever way it goes: the same groove, seen from where it begins.
            void Move(JToken cut, double by, int way)
            {
                (cut["from"], cut["way"]) = (way * 21 + by, way > 0 ? "-X" : "+X");
                foreach (var end in cut["ends"]!) end["at"] = way * (double)end["at"]! + by;
                foreach (var place in cut["profile"]!["pieces"]!.SelectMany(p => p["line"]!)) place[0] = way * (double)place[0]! + by;
            }
            Assert.Equal(Of(), Of(c => Move(c, 0.1 + 0.2, 1)));
            Assert.Equal(Of(), Of(c => Move(c, -7.3, -1)));
            // COAL rounds where a winding begins to a millionth. A corner 0.1875 from there is neither 0.187 for the one thread and 0.188 for the other.
            string From(double from) => Of(c => { c["from"] = from; foreach (var i in new[] { 0, 1 }) c["profile"]!["pieces"]![i]!["line"]![1 - i]![0] = 20.8125; });
            Assert.Equal(From(21), From(21 + 4e-7));
            Assert.Equal(From(21), From(21 - 4e-7));
            foreach (var change in new Action<JToken>[]
            {
                c => c["left"] = true, c => c["starts"] = 2, c => c["long"] = 12.5, c => c["lead"] = 1.1, c => c["ends"]![1]!["how"] = "free",
                // As wide and as long, with a steeper side: what hung on the one may well cut the other.
                c => { foreach (var i in new[] { 0, 1 }) c["profile"]!["pieces"]![i]!["line"]![1 - i]![0] = 20.8; },
            }) Assert.NotEqual(Of(), Of(change));
        }

        [Fact]
        public void Starts_with_the_way_that_was_right_last_and_marks_what_would_take_too_long()
        {
            var threads = Threads();
            Assert.Equal("another way", Build(StandIn(threads), threads, first: "another way").Tries[0].Way);
            var cad = StandIn(threads);
            cad.Refuses = m => { if (m.What == "thread cut") Thread.Sleep(30); return false; };
            var cutter = Build(cad, threads, with: c => c.Longest = TimeSpan.FromMilliseconds(20));
            Assert.Equal("Thread", Assert.Single(cutter.Cut));
            Assert.Contains(cad.Said, w => w.Contains("“Threads” is not cut: the threads before it took"));
        }

        // What its faces say

        private static ThreadCut Cut(Action<JToken>? change = null) => Threads(t => change?.Invoke(t[0]!["cut"]!))[0].Cut!;
        /// <summary>An edge that winds round the line of this cut, from one place along it to another.</summary>
        private static Winding Edge(double from, double to, double radius = 3, double lead = 1, int hand = 1)
        {
            // A right-handed screw along X turns from Y to Z.
            P3 At(double x) { double turn = hand * 2 * Math.PI * x / lead; return new P3(x, radius * Math.Cos(turn), radius * Math.Sin(turn)); }
            double half = (from + to) / 2, a = hand * 2 * Math.PI * half / lead, by = hand * 2 * Math.PI / lead;
            return Winding.Of(At(from), At(to), At(half), new P3(1, -radius * Math.Sin(a) * by, radius * Math.Cos(a) * by), default, "X")!;
        }
        private static GrooveRead Read((double, double)[] walls, params Winding[] winds) => new GrooveRead(winds, walls);

        [Fact]
        public void Holds_a_groove_to_what_its_own_faces_say()
        {
            // Free at 20, and shut at 8.6: the wall there reaches from 8.6 to 9.4.
            var wall = new[] { (8.6, 9.4) };
            var (one, two) = (Edge(8.6, 20), Edge(20, 9.4, 2.4));
            string Says(GrooveRead read, Action<JToken>? change = null) => read.Wrong(Cut(change));
            Assert.Equal("", Says(Read(wall, one, two)));
            // An edge that runs out over a bevel gets as far in a turn as the bevel lets it, and says nothing.
            Assert.Equal("", Says(Read(wall, one, two, Edge(19, 20, 2.7, 1.3, -1))));
            // One alone may be anything; and one that can't be told from none is not right either.
            Assert.Equal("no edges can be read of it that get 1 further in a turn", Says(Read(wall, one)));
            Assert.StartsWith("no edges can be read", Says(Read(wall, Edge(8.6, 20, lead: 1.01), Edge(9.4, 20, lead: 1.01))));
            Assert.Equal("it winds the other way", Says(Read(wall, Edge(8.6, 20, hand: -1), Edge(9.4, 20, hand: -1))));
            Assert.Equal("it winds the other way", Says(Read(wall, one, two, Edge(9, 20, hand: -1))));
            Assert.Equal("", Says(Read(wall, Edge(8.6, 20, hand: -1), Edge(9.4, 20, hand: -1)), c => c["left"] = true));

            // Where it ends.
            Assert.Equal("at its end it goes 0.1 further than 8.6", Says(Read(new[] { (8.5, 9.3) }, Edge(8.5, 20), two)));
            Assert.Equal("", Says(Read(new[] { (8.585, 9.385) }, Edge(8.585, 20), two)));
            Assert.Equal("at its end it stops 0.1 before 8.6", Says(Read(new[] { (8.7, 9.5) }, Edge(8.7, 20), two)));
            Assert.Equal("at its start it goes 0.4 further than 20", Says(Read(wall, Edge(8.6, 20.4), two)));
            Assert.Equal("at its start it stops on 1 flat walls, and not 0", Says(Read(new[] { (8.6, 9.4), (19, 19.8) }, one, two)));
            Assert.Equal("at its end it stops on 0 flat walls, and not 1", Says(Read(Array.Empty<(double, double)>(), one, two)));
            // One wall for each groove.
            Assert.Equal("at its end it stops on 1 flat walls, and not 2", Says(Read(wall, one, two), c => c["starts"] = 2));
            Assert.Equal("", Says(Read(new[] { (8.6, 9.4), (8.61, 9.4) }, one, two), c => c["starts"] = 2));
            // Flush with a step it has none, and its faces end there.
            Assert.Equal("", Says(Read(Array.Empty<(double, double)>(), one, two), c => c["ends"]![1]!["how"] = "flush"));
            Assert.Equal("at its end it stops on 1 flat walls, and not 0", Says(Read(wall, one, two), c => c["ends"]![1]!["how"] = "flush"));
        }

        [Fact]
        public void Says_where_the_corners_of_a_groove_came_out()
        {
            // Half way up its line, seen from the plane it was drawn on: the edge at the corner 0.4 beside the middle, and one that isn't at any.
            P3 On(double x, double r, double turn) => new P3(x, r * Math.Cos(turn), r * Math.Sin(turn));
            Winding At(double beside, double r)
            {
                double Turn(double x) => 2 * Math.PI * (x - 21 - beside);
                double half = 14.3, a = Turn(half);
                return Winding.Of(On(9, r, Turn(9)), On(19.6, r, Turn(19.6)), On(half, r, a), new P3(1, -2 * Math.PI * r * Math.Sin(a), 2 * Math.PI * r * Math.Cos(a)), default, "X")!;
            }
            var cut = Cut();
            foreach (var (beside, r) in new[] { (-0.4, 3.05), (0.4, 3.05), (-0.1, 2.4), (0.1, 2.4) })
            {
                var (at, isDrawn) = cut.Corner(At(beside, r));
                Assert.Equal((beside, r, true), (Math.Round(at.A, 6), Math.Round(at.B, 6), isDrawn));
            }
            Assert.False(cut.Corner(At(0.3, 2.4)).IsDrawn);
            // With its sides swapped it would take as much, from the same place.
            Assert.Contains("not at the corners that were drawn: (0.3, 2.4)", Read(new[] { (8.6, 9.4) }, At(-0.1, 2.4), At(0.3, 2.4)).InWords(cut));
            Assert.Contains("2 edges wind right-handed by 1, as far from the line all along to 0, all at the corners that were drawn; from 9 to 19.6 (told: free at 20, shut at 8.6); flat walls 8.6 to 9.4", Read(new[] { (8.6, 9.4) }, At(-0.1, 2.4), At(0.1, 2.4)).InWords(cut));
        }

        [Theory]
        // Up a screw that is right-handed it turns to the left, whichever way it is followed.
        [InlineData("Z", 1, 1, 1)]
        [InlineData("Z", -1, 1, 1)]
        [InlineData("X", 1, -1, -1)]
        [InlineData("Y", -1, -1, -1)]
        public void Tells_how_a_curve_winds(string axis, int way, int hand, int says)
        {
            // Round a line at 4, 5: two turns and a half of 0.7 each, told by its ends and by one place between them.
            var (a, b) = axis == "X" ? (1, 2) : axis == "Y" ? (2, 0) : (0, 1);
            int along = 3 - a - b;
            P3 Place(double x, double y, double z) { var p = new double[3]; (p[a], p[b], p[along]) = (x, y, z); return new P3(p[0], p[1], p[2]); }
            P3 At(double t) => Place(4 + 2 * Math.Cos(t), 5 + hand * way * 2 * Math.Sin(t), way * 0.7 * t / (2 * Math.PI));
            P3 On(double t) => Place(-2 * Math.Sin(t), hand * way * 2 * Math.Cos(t), way * 0.7 / (2 * Math.PI));
            var line = Place(4, 5, 0);
            var w = Winding.Of(At(0), At(5 * Math.PI), At(8), On(8), line, axis)!;
            Assert.Equal((says, 2.0, 0.7, way * 1.75), (w.Hand, Math.Round(w.Radius, 9), Math.Round(w.Lead, 9), Math.Round(w.Along, 9)));
            // Seen from its other end it is the same screw.
            Assert.Equal((says, -way * 1.75), (w.FromItsEnd().Hand, Math.Round(w.FromItsEnd().Along, 9)));
            // A line along the axis, and one round it, wind round nothing.
            Assert.Null(Winding.Of(At(0), At(1), At(0.5), Place(0, 0, 1), line, axis));
            Assert.Null(Winding.Of(At(0), At(1), At(0), Place(0, 1, 0), line, axis));
        }

        [Fact]
        public void Reads_the_ways_as_COAL_sends_them()
        {
            var ways = PartBuilderTests.Ways;
            Assert.Equal(("along a helix", "helix", "older", true, 0), (ways[0].Name, ways[0].Goes, ways[0].Call, ways[0].ToFaces, ways[0].Align));
            // SolidWorks' own help: with a twist a sweep can't be aligned with the end faces.
            Assert.All(ways.Where(w => w.Goes == "line"), w => Assert.False(w.ToFaces));
            Assert.Contains(ways, w => w.OnlyTested && w.Turned);
            Assert.Contains(ways, w => w.Body && !w.OnlyTested);
        }
    }
}
