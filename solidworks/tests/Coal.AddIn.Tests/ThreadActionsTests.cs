using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Coal.Design;
using Newtonsoft.Json.Linq;
using Xunit;
using static Coal.AddIn.Tests.ThreadSamples;

namespace Coal.AddIn.Tests
{
    /// <summary>What the page asks for of a part with threads, done on the made-up SolidWorks: to build one, to add to one, and the self-test.</summary>
    [Collection(ActionsTests.OneLog)]
    public class ThreadActionsTests
    {
        private const string Bone = "bone screw", Neck = "partly threaded screw", Turnbuckle = "turnbuckle", Helix = "along a helix";
        private static readonly Tell Quietly = (_, _, _) => Task.CompletedTask;
        private static JObject Json(object o) => JObject.FromObject(o);
        private static async Task<JObject> Built(MadeUpSolidWorks sw, string key, Tell? tell = null) => Json(await new Actions(sw.App).Build("Made up", Guid.NewGuid().ToString(), 1, Get(key), tell ?? Quietly));
        /// <summary>The same as the page asks for it.</summary>
        private static JObject Question(string key)
        {
            var part = JObject.FromObject(new { id = "q1", @do = "build", name = "Screw", designId = Guid.NewGuid().ToString(), proposal = 1, progress = true, ways = JArray.Parse(File.ReadAllText("thread-ways.json")) });
            part.Merge(JArray.Parse(File.ReadAllText("thread-samples.json")).Single(s => (string)s["key"]! == key));
            return part;
        }
        /// <summary>With the answer the page gets, also when it fails. `at` is told each time how far it is.</summary>
        private static async Task<JObject> Asked(MadeUpSolidWorks sw, Action<int>? at = null, string key = Bone, Action<JObject>? with = null)
        {
            var question = Question(key);
            with?.Invoke(question);
            return JObject.Parse(await new Bridge(new Actions(sw.App), m => { if (JObject.Parse(m)["done"] is JToken done) at?.Invoke((int)done); }).Answer(question.ToString()));
        }
        private static (bool Ok, string Error, string? Reason) Said(JObject answer) => ((bool)answer["ok"]!, (string)answer["error"]!, (string?)answer["reason"]);
        private static List<string> Names(MadeUpSolidWorks sw) => sw.Tree.Select(n => n.Name).ToList();
        private static bool IsInFront(MadeUpSolidWorks sw, string one, string other) => Names(sw).IndexOf(one) is var at && at >= 0 && at < Names(sw).IndexOf(other);
        private static int Marks(MadeUpSolidWorks sw) => sw.Made.Count(n => n.GetTypeName2() == "CosmeticThread");
        private static double Volume(MadeUpSolidWorks sw) => new SolidWorksCad(sw.App, sw.Part, _ => { }).Volume();
        internal static string LogText() => string.Join("\n", ((string)Json(new Actions(new MadeUpSolidWorks().App).LogText())["text"]!).Split('\n').Select(l => l.TrimEnd()));

        // Building

        [Fact]
        public async Task Says_which_threads_were_cut_so_that_COAL_holds_the_part_to_those()
        {
            var sw = SolidWorksFor("cut and marked");
            var told = new List<string>();
            var answer = await Built(sw, "cut and marked", (doing, done, of) => { told.Add($"{doing} {done} of {of}"); return Task.CompletedTask; });
            Assert.Equal(new[] { "Outside" }, answer["threads"]!.Select(t => (string)t!));
            Assert.Empty(answer["untried"]!);
            Assert.Empty(answer["notes"]!);
            var part = Get("cut and marked");
            Assert.Equal(part.Volumes.Sum() - part.Threads.Sum(t => t.Takes), (double)answer["facts"]!["volumeMm3"]!, 1);
            // A word before each step and each thread, and before each way of cutting one: a page that waits knows that it is still at it.
            Assert.Equal(new[] { 0, 1, 2, 3, 4, 5, 5 }.Select(i => $"steps {i} of 6"), told);

            // Without its thread the part is what COAL says it is with none cut.
            sw = SolidWorksFor(Bone).WithNoWay();
            answer = await Built(sw, Bone);
            Assert.Empty(answer["threads"]!);
            Assert.Equal(Get(Bone).Volumes.Sum(), (double)answer["facts"]!["volumeMm3"]!, 3);
        }

        [Theory]
        [InlineData("Bone thread", 0)]
        [InlineData("Bone thread sketch", 0)]
        // Only a helix needs this one: along its own line the thread is cut without it.
        [InlineData("Bone thread start", 1)]
        public async Task Refuses_no_part_for_something_of_a_thread_that_is_broken(string which, int cut)
        {
            var sw = SolidWorksFor(Bone);
            sw.IsBroken = n => n.Name == which && n.GetTypeName2() != "CosmeticThread";
            var answer = await Built(sw, Bone);
            Assert.Equal(cut, answer["threads"]!.Count());
            Assert.Single(sw.Windows);
            // What is broken before the first thread refuses it as ever, and no thread is tried.
            sw = SolidWorksFor(Bone);
            sw.IsBroken = n => n.Name == "Head";
            Assert.Equal("SolidWorks marks “Head” as broken.", (await Assert.ThrowsAsync<DesignException>(() => Built(sw, Bone))).Message);
            Assert.Empty(sw.Windows);
            Assert.Equal(0, sw.TimesCut);
            // What it only warns of refuses nothing.
            sw = SolidWorksFor(Bone);
            sw.IsWarned = n => n.Name == "Head";
            Assert.Single((await Built(sw, Bone))["threads"]!);
        }

        [Fact]
        public async Task Keeps_SolidWorks_own_boxes_shut_while_it_builds_and_puts_them_back()
        {
            // This SolidWorks refuses every sweep while one of them may open.
            foreach (bool on in new[] { true, false })
            {
                var sw = SolidWorksFor(Bone);
                (sw.Toggles[77], sw.ShowsErrors) = (on, on);
                Assert.Single((await Built(sw, Bone))["threads"]!);
                Assert.Equal((on, on), (sw.Toggles[77], sw.ShowsErrors));
            }
        }

        [Theory]
        [InlineData(1)]
        [InlineData(2)]
        [InlineData(3)]
        public async Task Takes_no_way_that_breaks_something_for_a_stop_whatever_the_person_has_chosen_for_that(int stopContinueOrAsk)
        {
            // As a person may have it, SolidWorks stops at what it can't make, with the rest rolled back; or it asks, and waits. While COAL builds it goes on.
            const int Choice = (int)SolidWorks.Interop.swconst.swUserPreferenceIntegerValue_e.swRebuildErrorAction;
            var sw = SolidWorksFor(Bone);
            sw.Numbers[Choice] = stopContinueOrAsk;
            MadeUpSolidWorks.Node? broken = null;
            sw.IsBroken = n => n == (broken ??= n.Name == "Bone thread" ? n : null);
            var answer = await Asked(sw);
            Assert.Equal("Bone thread", (string)Assert.Single(answer["result"]!["threads"]!)!);
            Assert.NotNull(broken);
            // And a step that is broken is a fault of the part, and nobody's stop.
            sw.IsBroken = n => n.Name == "Head";
            Assert.Equal((false, "SolidWorks marks “Head” as broken.", null), Said(await Asked(sw)));
            Assert.Equal(stopContinueOrAsk, sw.Numbers[Choice]);
        }

        [Fact]
        public async Task Says_when_something_broke_that_nobody_foresaw()
        {
            // A call of SolidWorks fails in the middle of a step, and one that a shape can't do without: how much the part holds. COAL would keep that as a refusal of the part, and the assistant would change it.
            var sw = SolidWorksFor(Bone);
            sw.Effect = _ => throw new COMException("The server threw an exception.");
            Assert.Equal((false, "something unexpected went wrong (COMException). The log says more.", "unexpected"), Said(await Asked(sw)));
            Assert.Empty(sw.Windows);
        }

        [Fact]
        public async Task Calls_it_no_refusal_when_Esc_is_pressed_or_the_window_is_gone()
        {
            // Between two ways of cutting its thread too.
            foreach (int stop in new[] { 2, 5 })
            {
                var sw = SolidWorksFor(Bone);
                sw.Bar.StopAt = stop;
                Assert.Equal((false, "you stopped it, so the unfinished part was closed again.", "stopped"), Said(await Asked(sw)));
                Assert.Empty(sw.Windows);
                Assert.False(sw.Bar.Open);
            }
            // After the first step, and while the thread is cut: from then on nothing of it answers any more.
            foreach (int at in new[] { 1, 4 })
            {
                var closed = SolidWorksFor(Bone);
                // It is true of the self-test too, where there is no Build to press.
                Assert.Equal((false, "the new part was closed before it was finished. Start it again.", "stopped"),
                    Said(await Asked(closed, done => { if (done == at) { closed.Windows.Clear(); closed.Front = null; } })));
            }
            // And what really went wrong is one.
            var broken = SolidWorksFor(Bone);
            broken.IsBroken = n => n.Name == "Head";
            Assert.Null((await Asked(broken))["reason"]);
        }

        [Theory]
        [InlineData(Bone, 1)]
        [InlineData("plate with rows", 6)]
        public async Task Calls_it_a_stop_when_Esc_breaks_off_what_SolidWorks_makes_again(string key, int inStepsOf)
        {
            // It stops behind the feature it is at: here the first of the part. A step made just now was then missing, and the part was called wrong for it.
            var whole = SolidWorksFor(key);
            await Asked(whole, key: key);
            int left = 0;
            for (int at = 1; at <= whole.Rebuilds; at += inStepsOf)
            {
                var sw = SolidWorksFor(key);
                sw.Esc = n => n == at ? sw.Made.FirstOrDefault(m => m.Shapes) : null;
                var answer = await Asked(sw, key: key);
                if ((bool)answer["ok"]!)
                {
                    // There was nothing yet behind that.
                    left++;
                    Assert.Equal(whole.Tree.Select(n => n.Name), Names(sw));
                    Assert.DoesNotContain(sw.Tree, n => n.IsRolledBack());
                    continue;
                }
                Assert.Equal((false, "you stopped it, so the unfinished part was closed again.", "stopped"), Said(answer));
                Assert.Empty(sw.Windows);
            }
            // Each sketch that is closed, each step, and all that is tied to the sizes: only at the first of them there is nothing yet to be missing.
            Assert.InRange(left, 1, 4);
            Assert.True(whole.Rebuilds > 10, $"{whole.Rebuilds}");
        }

        /// <summary>What became of each part that Esc is pressed in, once in each of its rebuilds, or in each so many: how many were told as a stop. All others are as whole as without it.</summary>
        private static async Task<(int Stopped, int All)> Pressed(string key, Action<MadeUpSolidWorks> with, int inStepsOf = 1)
        {
            var whole = SolidWorksFor(key);
            with(whole);
            Assert.True((bool)(await Asked(whole, key: key))["ok"]!);
            int stopped = 0, all = 0;
            for (int at = 1; at <= whole.Rebuilds; at += inStepsOf, all++)
            {
                var (sw, pressed) = (SolidWorksFor(key), false);
                with(sw);
                sw.Esc = n =>
                {
                    if (n != at || pressed) return null;
                    pressed = true;
                    return sw.Made.FirstOrDefault(m => m.Shapes);
                };
                var answer = await Asked(sw, key: key);
                if ((bool)answer["ok"]!) Assert.Equal((whole.Tree.Select(n => n.Name), Volume(whole), (int?)null), (Names(sw), Volume(sw), sw.BarAt), new SameParts());
                else Assert.Equal((false, "you stopped it, so the unfinished part was closed again.", "stopped"), Said(answer));
                stopped += (bool)answer["ok"]! ? 0 : 1;
            }
            return (stopped, all);
        }
        private sealed class SameParts : IEqualityComparer<(IEnumerable<string> Tree, double Volume, int? Bar)>
        {
            public bool Equals((IEnumerable<string> Tree, double Volume, int? Bar) a, (IEnumerable<string> Tree, double Volume, int? Bar) b) => a.Tree.SequenceEqual(b.Tree) && Math.Abs(a.Volume - b.Volume) < 1e-6 && a.Bar == b.Bar;
            public int GetHashCode((IEnumerable<string> Tree, double Volume, int? Bar) of) => 0;
        }
        private static string LastBuild() { var log = LogText(); return log.Substring(log.LastIndexOf("=== Build", StringComparison.Ordinal)); }

        [Theory]
        // From the start COAL took that for the place where the designer had the bar, and never saw a stop again. Once there is a body it was a stop of every part, in a whole self-test too.
        [InlineData(Bone, 1, false)]
        [InlineData(Bone, 1, true)]
        [InlineData("plate with rows", 3, false)]
        [InlineData("plate with rows", 3, true)]
        public async Task Goes_by_no_word_of_SolidWorks_own_folders_when_it_looks_for_a_stop(string key, int inStepsOf, bool onceThereIsABody)
        {
            var (stopped, all) = await Pressed(key, sw => sw.FolderIsRolledBack = () => !onceThereIsABody || sw.Made.Any(m => m.Shapes), inStepsOf);
            // As many as where no folder says anything: only the first few fall where nothing is behind them yet.
            Assert.InRange(stopped, all - 4, all - 1);
            Assert.Equal((stopped, all), await Pressed(key, _ => { }, inStepsOf));
        }

        [Fact]
        public async Task Says_in_the_log_what_SolidWorks_calls_rolled_back_in_a_blank_part()
        {
            await Asked(SolidWorksFor(Bone));
            Assert.Contains("(in the blank part there are HistoryFolder, RefPlane, RefPlane, RefPlane, OriginProfileFeature; rolled back, as SolidWorks has it: HistoryFolder (InvalidOperationException))\n", LastBuild());
            var sw = SolidWorksFor(Bone);
            sw.FolderIsRolledBack = () => true;
            await Asked(sw);
            Assert.Contains("; rolled back, as SolidWorks has it: HistoryFolder (rolled back))\n", LastBuild());
            sw = SolidWorksFor(Bone);
            sw.FolderIsRolledBack = () => false;
            await Asked(sw);
            Assert.Contains("; rolled back, as SolidWorks has it: none)\n", LastBuild());
        }

        public static TheoryData<string> Kinds => new() { "Extrusion", "Chamfer", "ProfileFeature", "RefPlane", "Helix", "SweepCut", "everything" };
        [Theory, MemberData(nameof(Kinds))]
        public async Task Throws_no_part_away_for_what_SolidWorks_says_of_a_step_alone(string kind)
        {
            // It is made, and the part holds as much as it should, and still it is called rolled back.
            void Odd(MadeUpSolidWorks sw) => sw.SaysRolledBack = n => kind == "everything" || n.GetTypeName2() == kind;
            var (right, odd) = (SolidWorksFor(Bone), SolidWorksFor(Bone));
            await Asked(right);
            Odd(odd);
            var answer = await Asked(odd);
            Assert.True((bool)answer["ok"]!, answer.ToString());
            Assert.Equal("Bone thread", (string)Assert.Single(answer["result"]!["threads"]!)!);
            Assert.Empty(answer["result"]!["notes"]!);
            Assert.Equal((right.Tree.Select(n => n.Name), Volume(right), (int?)null), (Names(odd), Volume(odd), odd.BarAt), new SameParts());
            // A plane and a helix are never the last of what is made, and aren't asked.
            Assert.Equal(!(kind is "RefPlane" or "Helix"), Regex.IsMatch(LastBuild(), @"\(SolidWorks calls “[^”]+” rolled back, and it isn’t: nothing of the part is missing"));
            // Whatever else there is still shows a stop.
            if (kind != "everything") Assert.InRange((await Pressed(Bone, Odd)).Stopped, 8, 20);
        }

        /// <summary>After each time that the part is made again its last step calls itself rolled back, until the rollback bar is moved. Nobody knows of a SolidWorks that does, and none may cost a part.</summary>
        internal static IDisposable LastIsRolledBackUntilTheBarMoves(MadeUpSolidWorks sw, string? andFails = null)
        {
            bool isOdd = false;
            sw.SaysRolledBack = n => isOdd && n == sw.Made.LastOrDefault();
            return MadeUp.Answers(call =>
            {
                if (call is "ModelDoc2.ForceRebuild3" or "ModelDoc2.EditRebuild3" or "SketchManager.InsertSketch") isOdd = true;
                if (call == "FeatureManager.EditRollback") isOdd = false;
                return call == andFails ? Answer.Error : Answer.Right;
            });
        }

        [Theory]
        [InlineData(Bone)]
        [InlineData("plate with rows")]
        public async Task Goes_on_where_nothing_was_missing_once_the_bar_is_at_its_place(string key)
        {
            var (right, odd) = (SolidWorksFor(key), SolidWorksFor(key));
            await Asked(right, key: key);
            using (LastIsRolledBackUntilTheBarMoves(odd))
            {
                var answer = await Asked(odd, key: key);
                Assert.True((bool)answer["ok"]!, answer.ToString());
                Assert.Empty(answer["result"]!["notes"]!);
                Assert.Equal((right.Tree.Select(n => n.Name), Volume(right), (int?)null), (Names(odd), Volume(odd), odd.BarAt), new SameParts());
            }
            Assert.Matches("\\(SolidWorks called “[^”]+” rolled back, and nothing of the part was missing: COAL goes on\\)", LastBuild());
            // A step that fails while it is drawn says why, and not that somebody stopped it: that would be the end of a whole self-test.
            odd = SolidWorksFor(key);
            using (LastIsRolledBackUntilTheBarMoves(odd, andFails: "SketchManager.CreateCircleByRadius"))
                Assert.Equal((false, "something unexpected went wrong (COMException). The log says more.", "unexpected"), Said(await Asked(odd, key: key)));
        }

        [Fact]
        public async Task Changes_the_designers_part_too_where_nothing_was_missing_once_the_bar_is_at_its_place()
        {
            var (sw, actions, tree) = await Opened();
            using (LastIsRolledBackUntilTheBarMoves(sw))
            {
                actions.Change(new[] { Bevelled("{ 'pick': 'circles', 'diameter': 8 }"), Hole }, To("Shaft length", 12.1));
                Assert.Equal((null, "Cross hole"), (sw.BarAt, sw.Tree.Last().Name));
                actions.Undo();
                Assert.Equal((null, string.Join(", ", tree)), (sw.BarAt, string.Join(", ", Names(sw))));
            }
            // A step that fails while it is drawn is no stop: nothing was missing then either.
            using (LastIsRolledBackUntilTheBarMoves(sw, andFails: "SketchManager.CreateCircleByRadius"))
                Assert.Throws<COMException>(() => actions.Change(new[] { Hole }, NoSizes));
            Assert.Equal((null, string.Join(", ", tree)), (sw.BarAt, string.Join(", ", Names(sw))));
        }

        [Fact]
        public async Task Tells_what_failed_and_no_stop_where_SolidWorks_only_says_so()
        {
            // The second step fails on its way, and the plane that it has just made calls itself rolled back. That is no Esc: a self-test would end there, with all that was still to come.
            var sw = SolidWorksFor(Bone);
            sw.SaysRolledBack = n => n.Name == "Head level";
            using (MadeUp.Answers(call => call == "SketchManager.InsertSketch" && Names(sw).Contains("Head level") ? Answer.Nothing : Answer.Right))
                Assert.Equal((false, "“Head”: SolidWorks opened no sketch.", null), Said(await Asked(sw)));
            // With Esc it is one: what was rolled back is made once the bar is at the end.
            sw = SolidWorksFor(Bone);
            using (MadeUp.Answers(call =>
            {
                if (call != "SketchManager.InsertSketch" || !Names(sw).Contains("Head level")) return Answer.Right;
                sw.BarAt ??= Names(sw).IndexOf("Shaft");
                return Answer.Error;
            }))
                Assert.Equal((false, "you stopped it, so the unfinished part was closed again.", "stopped"), Said(await Asked(sw)));
        }

        [Theory]
        [InlineData(false)]
        // With one way there is no other to come, before which it is asked. There the thread looked like one that can't be cut, and the part was told as refused.
        [InlineData(true)]
        public async Task Says_that_the_window_is_gone_at_whatever_moment_it_is_closed(bool hasOneWay)
        {
            async Task<(JObject Answer, int Moments)> ClosedAt(int at)
            {
                var (sw, now) = (SolidWorksFor(Bone), 0);
                bool Moment()
                {
                    if (++now == at) { sw.Windows.Clear(); sw.Front = null; }
                    return true;
                }
                sw.WhenTied = (_, _) => Moment();
                sw.Sweeps = _ => Moment();
                sw.Esc = _ => { Moment(); return null; };
                return (await Asked(sw, _ => Moment(), with: q => { if (hasOneWay) q["ways"] = new JArray(q["ways"]![0]!); }), now);
            }
            int all = (await ClosedAt(0)).Moments;
            Assert.True(all > 40);
            for (int at = 1; at <= all; at++)
            {
                Assert.Equal((false, "the new part was closed before it was finished. Start it again.", "stopped"), Said((await ClosedAt(at)).Answer));
                // Before the next way it is asked first: a call to a part that is gone would look like a fault of the thread.
                var log = LogText();
                Assert.DoesNotContain("“Bone thread” went wrong", log.Substring(log.LastIndexOf("=== Build", StringComparison.Ordinal)));
            }
        }

        [Fact]
        public async Task Says_that_the_window_is_gone_wherever_that_shows()
        {
            // In the middle of a step, where every call fails from one moment to the next.
            var sw = SolidWorksFor(Bone);
            sw.WhenTied = (sketch, _) => { if (sw.Made.Contains(sketch) && Names(sw).Contains("Shaft")) { sw.Windows.Clear(); sw.Front = null; } };
            var said = Said(await Asked(sw));
            Assert.StartsWith("the new part was closed before it was finished", said.Error);
            Assert.Equal("stopped", said.Reason);
            Assert.DoesNotContain("closed", sw.Said);
        }

        [Fact]
        public async Task Closes_the_window_as_it_is_and_takes_nothing_away_first()
        {
            // Step by step it would make all that is left again after each: SolidWorks would stand still that much longer after Esc.
            var sw = SolidWorksFor("plate with rows");
            sw.Bar.StopAt = 4;
            await Asked(sw, key: "plate with rows");
            Assert.Empty(sw.Windows);
            Assert.Equal(new[] { "Body", "Inserter", "Inserters" }, sw.Made.Where(n => n.Shapes).Select(n => n.Name));
        }

        [Theory]
        [InlineData(1)]
        [InlineData(3)]
        [InlineData(4)]
        public async Task Stops_when_a_sketch_is_opened_in_the_new_part_and_says_so(int at)
        {
            var sw = SolidWorksFor(Bone);
            bool opened = false;
            var said = Said(await Asked(sw, done =>
            {
                if (done != at || opened) return;
                opened = true;
                sw.Open = sw.Made.OfType<MadeUpSolidWorks.SketchNode>().First();
            }));
            // Nothing is wrong with the part: SolidWorks would close that sketch, and COAL would draw its own nowhere.
            Assert.Equal((false, "a sketch was opened in the new part while COAL was building it. Start it again, and don’t click in SolidWorks until it is done.", "stopped"), said);
            Assert.Empty(sw.Windows);
        }

        [Fact]
        public async Task Takes_a_sketch_that_a_failed_call_left_open_for_no_click_of_the_designer()
        {
            // SolidWorks doesn't close the sketches of the first way: that costs this way and perhaps the next, and never the part.
            var sw = SolidWorksFor(Bone);
            int told = 0;
            sw.KeepsOpen = () => told == 2;
            bool wasOpen = false;
            var answer = await Asked(sw, done => { if (done == 4 && ++told == 3) wasOpen = sw.Open != null; });
            Assert.True(wasOpen);
            Assert.True((bool)answer["ok"]!, answer.ToString());
            Assert.Equal("Bone thread", (string)Assert.Single(answer["result"]!["threads"]!)!);
        }

        [Fact]
        public async Task Keeps_what_the_designer_made_while_the_thread_was_cut()
        {
            // SolidWorks answers their clicks between two ways of cutting: here they round something, and the next way fails.
            var sw = SolidWorksFor(Bone);
            var effect = sw.Effect;
            sw.Effect = n => n.Name == "My fillet" ? -1.5 : effect(n);
            sw.Sweeps = a => a.Call == "newer";
            int told = 0;
            var answer = await Asked(sw, done => { if (done == 4 && ++told == 2) sw.Tree.Add(new MadeUpSolidWorks.Node(sw, "My fillet", "Fillet")); });
            Assert.Contains("My fillet", Names(sw));
            // A way is held to the part as it was right before it, so theirs is in no thread's way.
            Assert.Equal("Bone thread", (string)Assert.Single(answer["result"]!["threads"]!)!);
            Assert.DoesNotContain("My fillet", sw.Properties["COAL threads"]);
        }

        [Fact]
        public async Task Keeps_the_part_when_SolidWorks_can_not_look_for_faults_in_it()
        {
            // What is asked before the first thread costs no part either. Without an answer nobody knows whether a thread is sound: it is marked.
            var sw = SolidWorksFor(Bone);
            sw.CheckFails = () => true;
            var answer = await Asked(sw);
            Assert.True((bool)answer["ok"]!, answer.ToString());
            Assert.Empty(answer["result"]!["threads"]!);
            Assert.Equal((1, 1), (sw.Windows.Count, Marks(sw)));
            Assert.Contains("could not look for faults in the part. ", LogText());
            // Once is no reason to give it up.
            sw = SolidWorksFor(Bone);
            int asked = 0;
            sw.CheckFails = () => asked++ == 0;
            Assert.Equal("Bone thread", (string)Assert.Single((await Asked(sw))["result"]!["threads"]!)!);
        }

        [Theory]
        // Where the thread that is cut winds, edges have no curve; or none can be had at all.
        [InlineData(false)]
        [InlineData(true)]
        public async Task Keeps_the_part_when_the_edge_for_a_mark_can_not_be_looked_for(bool none)
        {
            var sw = SolidWorksFor("cut and marked");
            bool marking = false;
            sw.HasNoCurve = _ => marking;
            // The one that is cut comes first, and is right.
            var answer = await Asked(sw, done =>
            {
                if (done != 5) return;
                marking = true;
                if (none) sw.Refuses.Add("GetEdges");
            }, "cut and marked", q => q["threads"] = new JArray(((JArray)q["threads"]!).Reverse()));
            Assert.True((bool)answer["ok"]!, answer.ToString());
            Assert.Equal("Outside", (string)Assert.Single(answer["result"]!["threads"]!)!);
            Assert.Equal(none ? new[] { "“Inside hole thread”: SolidWorks put no thread mark here. Add it by hand: M3 × 0.5, 6 mm." } : Array.Empty<string>(), answer["result"]!["notes"]!.Select(n => (string)n!));
            Assert.Equal((1, none ? 0 : 1), (sw.Windows.Count, Marks(sw)));
        }

        [Fact]
        public void Stays_on_SolidWorks_own_thread_when_another_window_took_its_context_away()
        {
            // As WinForms leaves the thread when the last window of another add-in is closed: with a context that brings nothing back.
            var (seen, own, answer) = (new HashSet<int>(), 0, "");
            var solidworks = new Thread(() =>
            {
                own = Environment.CurrentManagedThreadId;
                SynchronizationContext.SetSynchronizationContext(new SynchronizationContext());
                using var todo = new BlockingCollection<Action>();
                var sw = SolidWorksFor(Bone);
                void Seen() { lock (seen) seen.Add(Environment.CurrentManagedThreadId); }
                sw.WhenTied = (_, _) => Seen();
                sw.Sweeps = _ => { Seen(); return true; };
                var asked = new Bridge(new Actions(sw.App), m => { Seen(); answer = m; }, new Home(todo.Add)).Take(Question(Bone).ToString());
                while (!asked.IsCompleted) if (todo.TryTake(out var work, 50)) work();
                Assert.IsNotType<Home>(SynchronizationContext.Current);
            });
            solidworks.Start();
            solidworks.Join();
            // Its steps, its thread, and every word to the page: none of them may be touched from elsewhere.
            Assert.Equal(new[] { own }, seen);
            Assert.True((bool)JObject.Parse(answer)["ok"]!, answer);
        }

        [Fact]
        public async Task Goes_on_when_the_page_can_not_be_told_any_more()
        {
            var sw = SolidWorksFor(Bone);
            await new Bridge(new Actions(sw.App), _ => throw new InvalidOperationException("The page is gone")).Take(Question(Bone).ToString());
            Assert.Equal((1, true), (sw.Windows.Count, sw.Properties["COAL threads"].EndsWith("Bone thread")));
            Assert.Contains("The page was not told: System.InvalidOperationException: The page is gone", LogText());
        }

        [Fact]
        public async Task Remembers_the_way_that_was_right_for_the_next_part()
        {
            const string Twist = "along its line with a twist";
            var sw = SolidWorksFor(Bone).Only(Twist);
            var actions = new Actions(sw.App);
            await actions.Build("One", Guid.NewGuid().ToString(), 1, Get(Bone), Quietly);
            int ways = 0;
            var takes = sw.Sweeps;
            sw.Sweeps = a => { ways++; return takes(a); };
            await actions.Build("Two", Guid.NewGuid().ToString(), 1, Get(Bone), Quietly);
            Assert.Equal(1, ways);
        }

        // A part that is open

        private static readonly DimensionChange[] NoSizes = Array.Empty<DimensionChange>();
        private static readonly Step[] NoSteps = Array.Empty<Step>();
        private static Step One(string step) => Bridge.Steps(JArray.Parse($"[{step}]"))[0];
        private static Step Hole => One("{ 'do': 'cut', 'name': 'Cross hole', 'plane': 'XY', 'outline': { 'shape': 'circle', 'at': [13, 0], 'diameter': 1 }, 'from': 0, 'to': 5, 'names': {} }");
        private static Step Rounded => One("{ 'do': 'round', 'name': 'Soft edge', 'edges': [{ 'pick': 'selected' }], 'radius': 0.2, 'names': {} }");
        private static Step Bevelled(string pick) => One($"{{ 'do': 'bevel', 'name': 'Slant', 'edges': [{pick}], 'size': 0.2, 'names': {{}} }}");
        private static Step Mark => One("{ 'do': 'thread', 'name': 'Extra thread', 'face': '-X', 'diameter': 4.5, 'pitch': 0.5, 'length': 6, 'names': {} }");
        /// <summary>A screw COAL built, still open, onto which these can be made.</summary>
        private static async Task<(MadeUpSolidWorks Sw, Actions Actions, List<string> Tree)> Opened(string key = Bone, bool isCut = true)
        {
            var sw = SolidWorksFor(key);
            var effect = sw.Effect;
            sw.Effect = n => n.Name is "Cross hole" or "Soft edge" or "Slant" ? -1.5 : n.Name == "Along a bend" ? -3 : effect(n);
            // The round edge that the head stands on.
            sw.SomeEdges.Add(new MadeUpSolidWorks.SomeEdge(sw, "8 at 12, 0, 0", 8, new P3(12, 0, 0)).Proxy);
            var actions = new Actions(sw.App);
            // One whose steps mark its threads, as a page from before sends it.
            await actions.Build("Made up", Guid.NewGuid().ToString(), 1, Get(key, isCut ? null : s => s["threads"] = new JArray()), Quietly);
            return (sw, actions, Names(sw));
        }
        /// <summary>The designer goes on by hand, at the end of the part.</summary>
        private static void ByHand(MadeUpSolidWorks sw, string name) => sw.Tree.Add(new MadeUpSolidWorks.Node(sw, name, "Extrusion"));
        private static void Pick(MadeUpSolidWorks sw, params MadeUpSolidWorks.SomeEdge[] edges)
        {
            sw.Selected.Clear();
            foreach (var edge in edges) sw.Selected.Add((edge, 0));
        }
        private static MadeUpSolidWorks.SomeEdge EdgeOf(MadeUpSolidWorks sw, string name) => sw.SomeEdges.Select(e => MadeUp.Behind<MadeUpSolidWorks.SomeEdge>(e)).Single(e => e.Name == name);

        [Theory]
        [InlineData(Bone)]
        [InlineData(Neck)]
        [InlineData(Turnbuckle)]
        public async Task Adds_a_step_to_an_open_part_at_its_end(string key)
        {
            var (sw, actions, tree) = await Opened(key);
            actions.Change(new[] { Hole }, NoSizes);
            Assert.Equal(tree.Concat(new[] { "Cross hole sketch", "Cross hole" }), Names(sw));
            actions.Undo();
            Assert.Equal(tree, Names(sw));
            // A size is changed where it is: by a little, for with much more of it the thread would break.
            var size = Get(key).Sizes[0];
            actions.Change(Array.Empty<Step>(), new[] { new DimensionChange { Dimension = size.Name, To = size.Value * 1.01 } });
            Assert.Equal(tree, Names(sw));
        }

        [Fact]
        public async Task Cuts_the_threads_of_an_open_part_again_as_seldom_as_it_can()
        {
            // Each time costs seconds, in which SolidWorks looks stuck: once for all that is added, and once when it is taken back.
            var (sw, actions, _) = await Opened();
            sw.TimesCut = 0;
            actions.Change(new[] { Hole, Bevelled("{ 'pick': 'circles', 'diameter': 8 }"), Mark }, NoSizes);
            Assert.Equal(1, sw.TimesCut);
            actions.Undo();
            Assert.Equal(2, sw.TimesCut);
        }

        [Fact]
        public async Task Cuts_no_thread_into_what_is_added_to_a_part()
        {
            // The head made two millimetres thicker, over the end of the thread. Pulled last it fills the groove there; in front of the thread the groove would go on in it.
            var (sw, actions, _) = await Opened();
            var effect = sw.Effect;
            double collar = Math.PI / 4 * (8 * 8 - 4.5 * 4.5) * 2, before = Volume(sw);
            sw.Effect = n => n.Name == "Thicker head" ? collar : effect(n);
            actions.Change(new[] { One("{ 'do': 'pull', 'name': 'Thicker head', 'plane': 'YZ', 'outline': { 'shape': 'circle', 'at': [0, 0], 'diameter': 8 }, 'from': 10, 'to': 12, 'names': {} }") }, NoSizes);
            double filled = sw.Get("Bone thread").Grooves[0].In(r => r < 2.25 ? new[] { (10.0, 12.0) } : Array.Empty<(double, double)>()).Volume;
            Assert.True(filled > 5);
            Assert.Equal(before + collar + filled, Volume(sw), 2);
        }

        [Theory]
        [InlineData(true)]
        [InlineData(false)]
        public async Task Takes_a_hole_out_of_what_the_designer_made_by_hand_too(bool isCut)
        {
            var (sw, actions, _) = await Opened(isCut: isCut);
            const double Quarter = Math.PI / 4;
            // A collar 12 wide over the head of 8. A hole of 1 right through is 12 long then; made before the collar it is 8 long, and the collar fills it again.
            var effect = sw.Effect;
            sw.Effect = n => n.Name == "Cross hole" ? -Quarter * (IsInFront(sw, "My collar", "Cross hole") ? 12 : 8)
                : n.Name == "My collar" ? Quarter * (12 * 12 - 8 * 8) * 2 + (IsInFront(sw, "Cross hole", "My collar") ? Quarter * 8 : 0) : effect(n);
            ByHand(sw, "My collar");
            double before = Volume(sw);
            actions.Change(new[] { One("{ 'do': 'cut', 'name': 'Cross hole', 'plane': 'XY', 'outline': { 'shape': 'circle', 'at': [13, 0], 'diameter': 1 }, 'from': -10, 'to': 10, 'names': {} }") }, NoSizes);
            Assert.Equal(-9.425, Volume(sw) - before, 3);
        }

        [Fact]
        public async Task Takes_a_change_back_whole_when_the_thread_is_in_its_way()
        {
            var (sw, actions, tree) = await Opened();
            sw.IsBroken = n => n.Name == "Bone thread" && Names(sw).Contains("Cross hole");
            // Something is broken all the while that it is taken back: SolidWorks would tell so in a box, and wait in it.
            sw.Toggles[77] = sw.ShowsErrors = true;
            var boxes = new List<bool>();
            sw.Stays = _ => { boxes.Add(sw.Toggles[77] || sw.ShowsErrors); return false; };
            Assert.Equal("it breaks “Bone thread”, a later step of this part. Everything was taken back.", Assert.Throws<DesignException>(() => actions.Change(new[] { Hole }, NoSizes)).Message);
            Assert.Equal(tree, Names(sw));
            Assert.NotEmpty(boxes);
            Assert.DoesNotContain(true, boxes);
            Assert.True(sw.Toggles[77] && sw.ShowsErrors);
        }

        [Theory]
        // When the bevel fails the part is made only as far as its threads, and what was made at its end has to go all the same.
        [InlineData(true)]
        [InlineData(false)]
        public async Task Takes_all_of_a_change_back_when_a_later_step_fails(bool isBevelLast)
        {
            var (sw, actions, tree) = await Opened();
            sw.Refuses.Add(isBevelLast ? "InsertFeatureChamfer" : "FeatureCut4");
            var steps = new[] { Hole, Mark, Bevelled("{ 'pick': 'circles', 'diameter': 8 }") };
            Assert.Throws<DesignException>(() => actions.Change(isBevelLast ? steps : Enumerable.Reverse(steps).ToArray(), NoSizes));
            Assert.Equal(tree, Names(sw));
            // The part is made to its end again, thread and all.
            Assert.Null(sw.BarAt);
        }

        private const string AllBack = "you stopped it, so everything was taken back.";

        [Fact]
        public async Task Takes_a_change_back_whole_when_Esc_breaks_it_off()
        {
            var (sw, actions, tree) = await Opened();
            double volume = Volume(sw);
            var steps = new[] { Hole, Bevelled("{ 'pick': 'circles', 'diameter': 8 }"), Mark };
            var longer = new[] { new DimensionChange { Dimension = "Shaft length", To = 12.1 } };
            int from = sw.Rebuilds;
            actions.Change(steps, longer);
            int all = sw.Rebuilds - from;
            actions.Undo();
            Assert.True(all > 5, $"{all}");
            for (int at = 1; at <= all; at++)
                // And pressed twice more while it is taken back.
                foreach (int more in new[] { 0, 2 })
                {
                    int before = sw.Rebuilds;
                    sw.Esc = n => n - before >= at && n - before <= at + more ? sw.Get("Shaft") : null;
                    var stop = Record.Exception(() => actions.Change(steps, longer));
                    Assert.True(stop is StoppedException && stop.Message == AllBack, $"Esc at {at} of {all}, and {more} times more: {stop?.ToString() ?? "nothing"}");
                    sw.Esc = _ => null;
                    // Nothing of it is left, no part of a step either; the part is made to its end, and the size is what it was.
                    Assert.Equal(tree, Names(sw));
                    Assert.Null(sw.BarAt);
                    Assert.Equal(volume, Volume(sw), 9);
                    Assert.Equal("There is nothing of COAL's to take back.", Assert.Throws<DesignException>(() => actions.Undo()).Message);
                }
            // The page hears that it was a stop, and keeps it as no refusal.
            int now = sw.Rebuilds;
            sw.Esc = n => n == now + 2 ? sw.Get("Shaft") : null;
            var answer = JObject.Parse(await new Bridge(actions, _ => { }).Answer("{ 'id': 'q2', 'do': 'change', 'steps': [{ 'do': 'cut', 'name': 'Cross hole', 'plane': 'XY', 'outline': { 'shape': 'circle', 'at': [13, 0], 'diameter': 1 }, 'from': 0, 'to': 5, 'names': {} }], 'dimensions': [] }"));
            Assert.Equal((false, AllBack, "stopped"), Said(answer));
            // And it can be done after all.
            sw.Esc = _ => null;
            actions.Change(steps, longer);
            actions.Undo();
            Assert.Equal(tree, Names(sw));
        }

        [Fact]
        public async Task Takes_back_all_of_a_change_whatever_is_pressed_meanwhile()
        {
            var (sw, actions, tree) = await Opened();
            foreach (int at in Enumerable.Range(1, 6))
            {
                actions.Change(new[] { Hole, Mark }, NoSizes);
                int before = sw.Rebuilds;
                sw.Esc = n => n == before + at ? sw.Get("Shaft") : null;
                actions.Undo();
                sw.Esc = _ => null;
                Assert.Equal(tree, Names(sw));
                Assert.Null(sw.BarAt);
            }
            // For one who keeps it down there is an end to that: they read what is left to do.
            const string Left = "SolidWorks did not go on to the end of the part. Drag the rollback bar in its tree down to the end.";
            actions.Change(new[] { Hole }, NoSizes);
            sw.Esc = _ => sw.Get("Shaft");
            Assert.Equal(Left, Assert.Throws<DesignException>(() => actions.Undo()).Message);
            // So they do where a size is changed, and nobody knows how much the part should hold by then: that is not done.
            sw.Esc = _ => null;
            (sw, actions, _) = await Opened();
            sw.Esc = _ => sw.Get("Shaft");
            Assert.Equal(Left, Assert.Throws<DesignException>(() => actions.Change(NoSteps, To("Shaft length", 12.1))).Message);
        }

        [Fact]
        public async Task Takes_a_thread_mark_back_which_hangs_under_the_shaft_it_is_on()
        {
            var (sw, actions, tree) = await Opened(isCut: false);
            actions.Change(new[] { Mark }, NoSizes);
            Assert.Equal(tree.Append("Extra thread"), Names(sw));
            actions.Undo();
            Assert.Equal(tree, Names(sw));
            // In a change that failed after it, too.
            sw.Refuses.Add("FeatureCut4");
            Assert.Throws<DesignException>(() => actions.Change(new[] { Mark, Hole }, NoSizes));
            Assert.Equal(tree, Names(sw));
        }

        [Fact]
        public async Task Tells_the_designer_what_SolidWorks_does_not_take_away_again()
        {
            var (sw, actions, tree) = await Opened(isCut: false);
            actions.Change(new[] { Mark, Hole }, NoSizes);
            sw.Stays = n => n.Name == "Extra thread";
            // “Undone.” would not be true. What can go is gone.
            const string Left = "SolidWorks did not take “Extra thread” away again. Delete it by hand.";
            Assert.Equal(Left, Assert.Throws<DesignException>(() => actions.Undo()).Message);
            Assert.Equal(tree.Append("Extra thread"), Names(sw));
            // Nor would it be that nothing of a change that failed was kept.
            sw.Get("Extra thread").Name = "One of before";
            sw.Refuses.Add("FeatureCut4");
            Assert.Equal("“Cross hole” changed nothing in the part. Nothing was kept. " + Left, Assert.Throws<DesignException>(() => actions.Change(new[] { Mark, Hole }, NoSizes)).Message);
        }

        private static DimensionChange[] To(string size, double value) => new[] { new DimensionChange { Dimension = size, To = value } };

        [Fact]
        public async Task Reads_back_whether_SolidWorks_took_a_size()
        {
            // Others measured that one which isn't taken leaves the old one as it was, without a word. “Done”, said COAL, and “Undone”.
            var (sw, actions, _) = await Opened();
            string Pitch() => sw.Equations.Single(e => e.StartsWith("\"Pitch\" = "));
            sw.Takes = e => !e.StartsWith("\"Pitch\" = ");
            Assert.Equal("SolidWorks did not take 1.9 for Pitch.", Assert.Throws<DesignException>(() => actions.Change(NoSteps, To("Pitch", 1.9))).Message);
            Assert.Equal("\"Pitch\" = 1.75", Pitch());
            sw.Takes = _ => true;
            actions.Change(NoSteps, To("Pitch", 1.9));
            Assert.Equal("\"Pitch\" = 1.9", Pitch());
            actions.Undo();
            Assert.Equal("\"Pitch\" = 1.75", Pitch());

            // What doesn't go back is told as what stayed, and all else of the change goes.
            var tree = Names(sw);
            foreach (bool fails in new[] { false, true })
            {
                actions.Change(new[] { Hole }, To("Pitch", 1.9).Concat(To("Core", 2.95)).ToArray());
                sw.Takes = e => !e.StartsWith("\"Pitch\" = ") ? true : fails ? throw new COMException("The server threw an exception.") : false;
                Assert.Equal("SolidWorks did not take “Pitch” back to 1.75. Change it by hand.", Assert.Throws<DesignException>(() => actions.Undo()).Message);
                Assert.Equal((string.Join(", ", tree), "\"Pitch\" = 1.9", "\"Core\" = 3"), (string.Join(", ", Names(sw)), Pitch(), sw.Equations.Single(e => e.StartsWith("\"Core\" = "))));
                sw.Takes = _ => true;
                actions.Change(NoSteps, To("Pitch", 1.75));
            }
            // So is a change that failed after it. Nothing of that is called taken back which isn't.
            sw.Takes = e => !e.StartsWith("\"Pitch\" = ") || e.EndsWith("1.9");
            sw.IsBroken = n => n.Name == "Bone thread" && Pitch().EndsWith("1.9");
            Assert.Equal("it breaks “Bone thread”, a later step of this part. Everything was taken back. SolidWorks did not take “Pitch” back to 1.75. Change it by hand.",
                Assert.Throws<DesignException>(() => actions.Change(NoSteps, To("Pitch", 1.9))).Message);
        }

        [Theory]
        [InlineData(Answer.Error)]
        [InlineData(Answer.Nothing)]
        public async Task Takes_a_size_back_to_what_its_equation_says_and_not_to_what_SolidWorks_has_worked_out(Answer workedOut)
        {
            // Read as 0 the pitch was taken back to 0, and that was “undone”: their own part was another one.
            var (sw, actions, _) = await Opened();
            using (MadeUp.Answers("EquationMgr.get_Value", workedOut))
            {
                Assert.Equal(1.75, (double)JObject.FromObject(actions.OpenPart())["part"]!["dimensions"]!.Single(d => (string)d["name"]! == "Pitch")["value"]!);
                actions.Change(NoSteps, To("Pitch", 1.9));
                actions.Undo();
            }
            Assert.Contains("\"Pitch\" = 1.75", sw.Equations);
            // One that the designer has made a sum of is what that comes to.
            sw.Equations[sw.Equations.IndexOf("\"Pitch\" = 1.75")] = "\"Pitch\" = 1 + 0.75";
            Assert.Equal(1.75, (double)JObject.FromObject(actions.OpenPart())["part"]!["dimensions"]!.Single(d => (string)d["name"]! == "Pitch")["value"]!);
        }

        [Fact]
        public async Task Tells_a_size_and_a_step_that_stayed_together()
        {
            var (sw, actions, _) = await Opened();
            actions.Change(new[] { Hole }, To("Pitch", 1.9).Concat(To("Core", 2.95)).ToArray());
            sw.Takes = e => !Regex.IsMatch(e, "^\"(Pitch|Core)\" = ");
            sw.Stays = n => n.Name == "Cross hole";
            Assert.Equal("SolidWorks did not take “Pitch” back to 1.75, “Core” back to 3. Change them by hand. SolidWorks did not take “Cross hole sketch”, “Cross hole” away again. Delete them by hand.", Assert.Throws<DesignException>(() => actions.Undo()).Message);
        }

        [Fact]
        public async Task Tells_what_stayed_of_a_change_that_failed_for_a_reason_nobody_foresaw()
        {
            // The page asks for a photo then, and shows what stands in the brackets. That something of it is still in their own part the designer read nowhere.
            var (sw, actions, tree) = await Opened();
            var effect = sw.Effect;
            sw.Effect = n => n.Name == "Cross hole" ? throw new COMException("The server threw an exception.") : effect(n);
            async Task<(bool, string?, string?)> Changed() => Said(JObject.Parse(await new Bridge(actions, _ => { }).Answer("{ 'id': 'q2', 'do': 'change', 'steps': [{ 'do': 'cut', 'name': 'Cross hole', 'plane': 'XY', 'outline': { 'shape': 'circle', 'at': [13, 0], 'diameter': 1 }, 'from': 0, 'to': 5, 'names': {} }], 'dimensions': [] }")));
            Assert.Equal((false, "something unexpected went wrong (COMException). The log says more.", "unexpected"), await Changed());
            Assert.Equal(string.Join(", ", tree), string.Join(", ", Names(sw)));
            sw.Stays = n => n.Name == "Cross hole";
            Assert.Equal((false, "something unexpected went wrong (COMException. SolidWorks did not take “Cross hole sketch”, “Cross hole” away again. Delete them by hand.). The log says more.", "unexpected"), await Changed());
        }

        [Theory]
        [InlineData("ModelDoc2.get_SketchManager")]
        [InlineData("SketchManager.get_ActiveSketch")]
        public async Task Takes_a_change_back_though_nobody_can_say_whether_a_sketch_is_still_open(string call)
        {
            var (sw, actions, tree) = await Opened();
            using (MadeUp.Answers(call, Answer.Error)) Assert.ThrowsAny<Exception>(() => actions.Change(new[] { Bevelled("{ 'pick': 'circles', 'diameter': 8 }"), Hole }, NoSizes));
            Assert.Equal(string.Join(", ", tree), string.Join(", ", Names(sw)));
        }

        [Fact]
        public async Task Has_nothing_to_take_back_once_the_part_is_closed()
        {
            var (sw, actions, _) = await Opened();
            actions.Change(new[] { Hole }, NoSizes);
            sw.App.CloseDoc(sw.Part.GetTitle());
            Assert.Equal("There is nothing of COAL's to take back.", Assert.Throws<DesignException>(() => actions.Undo()).Message);
        }

        [Theory]
        // SolidWorks makes nothing of a cut that has nothing to take away, or a feature that does nothing.
        [InlineData(true)]
        [InlineData(false)]
        public async Task Marks_the_thread_of_a_hole_that_the_designer_has_drilled(bool refused)
        {
            // “Tap this hole M4”, said of a part that they have drawn: the page sends that very hole once more, with its thread.
            var (sw, actions, tree) = await Opened(isCut: false);
            foreach (var z in new[] { 4, -4 }) sw.SomeEdges.Add(new MadeUpSolidWorks.SomeEdge(sw, $"their hole at {z}", 3.3, new P3(13, 0, z)).Proxy);
            var effect = sw.Effect;
            sw.Effect = n => n.Name == "Tap" ? 0 : effect(n);
            if (refused) sw.Refuses.Add("FeatureCut4");
            double before = Volume(sw);
            Step Tap(double at) => One(FormattableString.Invariant($"{{ 'do': 'hole', 'name': 'Tap', 'plane': 'XY', 'at': [[{at}, 0]], 'from': 4, 'to': -4, 'diameter': 3.3, 'thread': {{ 'diameter': 4, 'pitch': 0.7, 'depth': 8 }}, 'mark': {{ 'words': 'M4 × 0.7', 'width': 4 }}, 'names': {{}} }}"));
            var answer = Json(actions.Change(new[] { Tap(13) }, NoSizes));
            Assert.Equal((1, 0), ((int)answer["steps"]!, answer["notes"]!.Count()));
            // Nothing but the mark is new, on the edge where the hole opens, and the drawing hears of it.
            Assert.Equal(tree.Append("Tap thread"), Names(sw));
            Assert.Equal("their hole at 4", ((MadeUpSolidWorks.SomeEdge)sw.Get("Tap thread").With["edge"]).Name);
            Assert.Contains("M4 × 0.7 at 13, 0, 4", MarkedAt(actions));
            Assert.Equal(before, Volume(sw), 9);
            Assert.Empty(Missing(actions));
            actions.Undo();
            Assert.Equal(tree, Names(sw));
            // Where there is no such hole it is refused as ever: nobody would find a mark in the air.
            Assert.Equal("“Tap” changed nothing in the part. Nothing was kept.", Assert.Throws<DesignException>(() => actions.Change(new[] { Tap(12) }, NoSizes)).Message);
            Assert.Equal(tree, Names(sw));
        }

        // What a drawing is told of its threads

        private static JObject Shape(Actions actions) => Json(actions.Shape(null));
        /// <summary>Each missing thread as the page reads it: what a drawing calls it, and the round edge that it would start at.</summary>
        private static string[] Missing(Actions actions) => Shape(actions)["missing"]!.Select(m =>
        {
            Assert.Equal(new[] { "name", "middle", "radius" }, ((JObject)m).Properties().Select(p => p.Name));
            Assert.Equal(m["middle"]!.Type == JTokenType.Null, m["radius"]!.Type == JTokenType.Null);
            return m["name"] + (m["middle"]!.Type == JTokenType.Null ? "" : $" at {string.Join(", ", m["middle"]!.Select(v => Math.Round((double)v, 4) + 0.0))}, {Math.Round((double)m["radius"]!, 4)}");
        }).ToArray();
        /// <summary>A set screw's hole, from the round side of a part: where it opens there is no round edge.</summary>
        private static Step SetScrew => One("{ 'do': 'hole', 'name': 'Set screw', 'plane': 'XY', 'at': [[13, 0]], 'from': 4, 'to': 0, 'diameter': 2.5, 'thread': { 'diameter': 3, 'pitch': 0.5, 'depth': 4 }, 'mark': { 'words': 'M3 × 0.5', 'width': 3 }, 'names': {} }");

        [Fact]
        public async Task Marks_a_thread_that_is_added_by_the_name_that_COAL_tells()
        {
            var (sw, actions, _) = await Opened();
            sw.SomeEdges.Add(new MadeUpSolidWorks.SomeEdge(sw, "the mouth", 5.1, new P3(15, 0, 0)).Proxy);
            var effect = sw.Effect;
            sw.Effect = n => n.Name == "Tapped" ? -100 : effect(n);
            const string Long = "Ø4.50 × 1.75 PITCH LH, 2 STARTS, CORE Ø3.00, FIRST 10.00 PLAIN";
            actions.Change(new[]
            {
                One("{ 'do': 'hole', 'name': 'Tapped', 'plane': 'YZ', 'at': [[0, 0]], 'from': 15, 'to': 9, 'diameter': 5.1, 'thread': { 'diameter': 6.35, 'pitch': 1.27, 'depth': 5 }, 'mark': { 'words': '1/4-20', 'width': 6.35 }, 'names': {} }"),
                One($"{{ 'do': 'thread', 'name': 'Extra thread', 'face': '-X', 'skip': 10, 'length': 2, 'diameter': 4.5, 'pitch': 1.75, 'mark': {{ 'words': '{Long}', 'width': 3 }}, 'names': {{}} }}"),
            }, NoSizes);
            Assert.Equal(("1/4-20", 6.35), ((string)sw.Get("Tapped thread").With["note"], Math.Round((double)sw.Get("Tapped thread").With["diameter"], 6)));
            Assert.Equal((Long, 3.0), ((string)sw.Get("Extra thread").With["note"], Math.Round((double)sw.Get("Extra thread").With["diameter"], 6)));
            // The drawing goes by what the marks say, and has to be told all of it: cut off at its end, the long one would not say what stays plain.
            Assert.Equal(new[] { "1/4-20", Long }, Shape(actions)["threads"]!.Select(t => (string)t["name"]!));
        }

        [Theory]
        // SolidWorks refuses the mark, or there is no round edge for one.
        [InlineData(true)]
        [InlineData(false)]
        public async Task Remembers_in_the_part_what_is_neither_cut_nor_marked(bool refused)
        {
            var part = Get("plate with rows", s =>
            {
                foreach (var t in s["threads"]!) t["words"] = "M4 × 0.7";
                if (!refused) foreach (var t in s["threads"]!) t["marks"] = new JArray();
            });
            var sw = SolidWorksFor("plate with rows").WithNoWay();
            if (refused) sw.Refuses.Add("InsertCosmeticThread3");
            var actions = new Actions(sw.App);
            var answer = Json(await actions.Build("Made up", Guid.NewGuid().ToString(), 1, part, Quietly));
            Assert.Empty(answer["threads"]!);
            // Six threads, four of them copies: each thing is said once.
            Assert.Equal(new[] { "Inserter thread", "Inserters threads", "Other side thread", "Other side threads" }.Select(t => $"“{t}”: SolidWorks put no thread mark here. Add it by hand: M4 × 0.7, 8 mm."), answer["notes"]!.Select(n => (string)n!));
            // Each by where it would start, for the drawing knows by that which of them the designer has made since. Where there is no such edge only the name is left, and
            // that once. And another one that looks at the part knows it as well.
            var expected = refused ? new[] { 3, -3 }.SelectMany(y => new[] { -9, 0, 9 }.Select(x => $"M4 × 0.7 at {x}, {y}, 8, 1.65")).ToArray() : new[] { "M4 × 0.7" };
            Assert.Equal(expected, Missing(actions));
            Assert.Equal(expected, Missing(new Actions(sw.App)));
            Assert.Empty(Shape(actions)["threads"]!);
        }

        [Fact]
        public async Task Tells_which_of_two_threads_of_one_name_is_missing()
        {
            // SolidWorks cuts the one at the left end of the rod, and can do nothing for the one at its right end. By the name alone it would look as if that were there.
            var part = Get(Turnbuckle, s =>
            {
                s["threads"]![1]!["cut"]!.Parent!.Remove();
                foreach (var t in s["threads"]!) t["marks"]![0]!["words"] = "M8 × 1.25";
            });
            var sw = SolidWorksFor(Turnbuckle);
            sw.Refuses.Add("InsertCosmeticThread3");
            var actions = new Actions(sw.App);
            var answer = Json(await actions.Build("Made up", Guid.NewGuid().ToString(), 1, part, Quietly));
            Assert.Equal("Right thread", (string)Assert.Single(answer["threads"]!)!);
            var mark = part.Threads[1].Marks[0];
            Assert.Equal($"M8 × 1.25 at {string.Join(", ", mark.At)}, {mark.Edge / 2}", Assert.Single(Missing(actions)));
        }

        [Fact]
        public async Task Keeps_whole_threads_only_where_SolidWorks_does_not_hold_all_that_are_missing()
        {
            // It keeps a little over a thousand characters. Half of a thread would be one of another name.
            string words = "M4 × 0.7 " + new string('X', 220);
            var part = Get("plate with rows", s => { foreach (var m in s["threads"]!.SelectMany(t => t["marks"]!)) m["words"] = words; });
            var sw = SolidWorksFor("plate with rows").WithNoWay();
            sw.Refuses.Add("InsertCosmeticThread3");
            var actions = new Actions(sw.App);
            await actions.Build("Made up", Guid.NewGuid().ToString(), 1, part, Quietly);
            Assert.InRange(sw.Properties["COAL threads missing"].Length, 900, 1000);
            Assert.Equal(new[] { "-9, 3", "0, 3", "9, 3", "-9, -3" }.Select(at => $"{words} at {at}, 8, 1.65"), Missing(actions));
        }

        [Fact]
        public async Task Has_nothing_missing_where_every_thread_is_cut_or_marked()
        {
            var (_, actions, _) = await Opened("cut and marked");
            Assert.Empty(Missing(actions));
            (_, actions, _) = await Opened(isCut: false);
            Assert.Empty(Missing(actions));
        }

        [Fact]
        public async Task Remembers_a_thread_that_is_added_and_can_not_be_marked_until_it_is_taken_back()
        {
            var (sw, actions, _) = await Opened();
            var effect = sw.Effect;
            sw.Effect = n => n.Name == "Set screw" ? -15 : effect(n);
            var answer = Json(actions.Change(new[] { SetScrew }, NoSizes));
            Assert.Equal("“Set screw”: SolidWorks put no thread mark here. Add it by hand: M3 × 0.5, 4 mm.", (string)Assert.Single(answer["notes"]!)!);
            Assert.Equal(new[] { "M3 × 0.5" }, Missing(actions));
            // A change that adds no thread leaves it as it is.
            actions.Change(new[] { Hole }, NoSizes);
            Assert.Equal(new[] { "M3 × 0.5" }, Missing(actions));
            actions.Undo();
            Assert.Equal(new[] { "M3 × 0.5" }, Missing(actions));

            (sw, actions, _) = await Opened();
            effect = sw.Effect;
            sw.Effect = n => n.Name == "Set screw" ? -15 : effect(n);
            actions.Change(new[] { SetScrew }, NoSizes);
            actions.Undo();
            Assert.Empty(Missing(actions));
            // Nor is it there after a change that failed.
            sw.Refuses.Add("fillet");
            sw.Refuses.Add("FeatureFillet3");
            Pick(sw, EdgeOf(sw, "8 at 12, 0, 0"));
            Assert.Throws<DesignException>(() => actions.Change(new[] { SetScrew, Rounded }, NoSizes));
            Assert.Empty(Missing(actions));
        }

        private static string[] MarkedAt(Actions actions) => Shape(actions)["threads"]!.Select(t => $"{t["name"]} at {string.Join(", ", t["middle"]!.Select(v => Math.Round((double)v, 3) + 0.0))}").OrderBy(t => t, StringComparer.Ordinal).ToArray();

        [Fact]
        public async Task Tells_the_marks_of_copies_too_which_stand_nowhere_in_the_tree()
        {
            // A row of tapped holes put onto an open part, and the same on its other side. The mark is on the first of them, and goes along with it.
            var (sw, actions, _) = await Opened("cut and marked", isCut: false);
            sw.SomeEdges.Add(new MadeUpSolidWorks.SomeEdge(sw, "the first mouth", 3.3, new P3(2, 4, 8)) { Since = "Tapped" }.Proxy);
            var effect = sw.Effect;
            sw.Effect = n => n.Name is "Tapped" or "Row" or "Other side" ? -20 : effect(n);
            var before = MarkedAt(actions);
            actions.Change(new[]
            {
                One("{ 'do': 'hole', 'name': 'Tapped', 'plane': 'XY', 'at': [[2, 4]], 'from': 8, 'to': 0, 'diameter': 3.3, 'thread': { 'diameter': 4, 'pitch': 0.7, 'depth': 8 }, 'mark': { 'words': 'M4 × 0.7', 'width': 4 }, 'names': {} }"),
            }, NoSizes);
            // SolidWorks makes a pattern of what is there: here by hand, for a change draws its copies one by one.
            var maker = ((SolidWorks.Interop.sldworks.IModelDoc2)sw.Part).FeatureManager;
            void Repeat(string along, string[] of, string name, Func<object?> make)
            {
                sw.Get(along).Select2(false, along == "Top Plane" ? 2 : 1);
                foreach (var one in of) sw.Get(one).Select2(true, along == "Top Plane" ? 1 : 4);
                MadeUp.Behind<MadeUpSolidWorks.Node>(make()).Name = name;
            }
            Repeat("Right Plane", new[] { "Tapped" }, "Row", () => maker.FeatureLinearPattern5(3, 0.009, 1, 0, false, false, "NULL", "NULL", false, false, false, false, true, true, false, false, false, false, 0, 0, false, false));
            Assert.Equal(before.Concat(new[] { 2, 11, 20 }.Select(x => $"M4 × 0.7 at {x}, 4, 8")).OrderBy(t => t, StringComparer.Ordinal), MarkedAt(actions));
            Repeat("Top Plane", new[] { "Tapped", "Row" }, "Other side", () => maker.InsertMirrorFeature2(false, false, false, false, 0));
            Assert.Equal(before.Concat(new[] { 2, 11, 20 }.SelectMany(x => new[] { 4, -4 }.Select(y => $"M4 × 0.7 at {x}, {y}, 8"))).OrderBy(t => t, StringComparer.Ordinal), MarkedAt(actions));
            // More than COAL takes are told as threads that can't be read: or it would take nothing of the part.
            Repeat("Front Plane", new[] { "Tapped" }, "Many", () => maker.FeatureLinearPattern5(200, 0.001, 1, 0, false, false, "NULL", "NULL", false, false, false, false, true, true, false, false, false, false, 0, 0, false, false));
            Assert.True((bool)Shape(actions)["threads"]!);
        }

        [Fact]
        public async Task Tells_a_mark_once_where_a_copy_has_one_of_its_own()
        {
            // Of a whole part COAL marks every copy by itself, when all the steps are made. The mark of the first is on a hole that is repeated and mirrored: SolidWorks has it at each of them as well.
            var sw = SolidWorksFor("plate with rows").WithNoWay();
            EdgeOf(sw, "3.3 at -9, 3, 8").Since = "Inserter";
            var actions = new Actions(sw.App);
            await actions.Build("Made up", Guid.NewGuid().ToString(), 1, Get("plate with rows"), Quietly);
            Assert.Equal((6, 5), (Marks(sw), sw.Get("Inserter").Copies().Count()));
            Assert.Equal(new[] { -9, 0, 9 }.SelectMany(x => new[] { 3, -3 }.Select(y => $"M4 × 0.7 at {x}, {y}, 8")).OrderBy(t => t, StringComparer.Ordinal), MarkedAt(actions));
            Assert.Contains("(threads marked: 6 times M4 × 0.7)", LogText());
        }

        [Fact]
        public async Task Says_that_one_mark_can_not_be_read_and_gives_the_part_all_the_same()
        {
            var (sw, actions, _) = await Opened(isCut: false);
            Assert.Single(Shape(actions)["threads"]!);
            // What it is on has no curve that SolidWorks tells: the drawing says then that the threads are missing.
            sw.MarksHaveNoCurve = true;
            var shape = Shape(actions);
            Assert.True((bool)shape["threads"]!);
            Assert.True((long)shape["size"]! > 0);
        }

        // A thread cuts the round edges it touches to pieces: what works on edges goes in front of it

        /// <summary>The rim that the thread runs out over: in front of the thread it is whole, and behind it there are these two pieces.</summary>
        private static MadeUpSolidWorks.SomeEdge[] PiecesOfTheRim(MadeUpSolidWorks sw, string thread)
        {
            EdgeOf(sw, "4.5 at 0.6, 0, 0").Until = thread;
            P3 tip = new P3(0.6, 0, 0), one = new P3(0.6, 2.25, 0), other = new P3(0.6, -2.25, 0);
            var pieces = new[] { (From: one, By: new P3(0.6, 0, 2.25), To: other), (From: other, By: new P3(0.6, 0, -2.25), To: one) }
                .Select(p => new MadeUpSolidWorks.SomeEdge(sw, "a piece", 4.5, tip) { Since = thread, Ring = new MadeUpShape.Ring(tip, new P3(1, 0, 0), 2.25, p.From, p.By, p.To) }).ToArray();
            sw.SomeEdges.AddRange(pieces.Select(p => p.Proxy));
            return pieces;
        }

        [Fact]
        public async Task Finds_the_edges_that_were_selected_again_in_front_of_the_thread()
        {
            var (sw, actions, tree) = await Opened();
            Pick(sw, EdgeOf(sw, "8 at 12, 0, 0"));
            actions.Change(new[] { Rounded }, NoSizes);
            Assert.True(IsInFront(sw, "Soft edge", "Bone thread start"));
            Assert.Null(sw.BarAt);
            actions.Undo();

            Pick(sw, PiecesOfTheRim(sw, "Bone thread"));
            actions.Change(new[] { Rounded }, NoSizes);
            Assert.True(IsInFront(sw, "Soft edge", "Bone thread start"));
            Assert.Equal("4.5 at 0.6, 0, 0", ((MadeUpSolidWorks.SomeEdge)Assert.Single((IEnumerable<object>)sw.Get("Soft edge").With["edges"])).Name);
            actions.Undo();

            // One that is there only since the thread was cut: what is made of it comes behind the thread.
            var late = new MadeUpSolidWorks.SomeEdge(sw, "late", 0, new P3(5, 2, 0), new P3(5, 2, 1)) { Since = "Bone thread" };
            sw.SomeEdges.Add(late.Proxy);
            Pick(sw, late);
            actions.Change(new[] { Rounded }, NoSizes);
            Assert.Equal("Soft edge", sw.Tree.Last().Name);
            Assert.Null(sw.BarAt);
            actions.Undo();
            Assert.Equal(tree, Names(sw));
        }

        [Fact]
        public async Task Puts_each_step_of_a_change_where_it_belongs()
        {
            var (sw, actions, tree) = await Opened();
            // The rim of the hole is there only when the hole is made, at the end of the part.
            sw.SomeEdges.Add(new MadeUpSolidWorks.SomeEdge(sw, "the rim of the hole", 1, new P3(13, 0, 4)) { Since = "Cross hole" }.Proxy);
            Pick(sw, EdgeOf(sw, "8 at 12, 0, 0"));
            var steps = new[] { Hole, Rounded, Bevelled("{ 'pick': 'circles', 'diameter': 1 }") };
            actions.Change(steps, NoSizes);
            Assert.True(IsInFront(sw, "Soft edge", "Bone thread start"));
            Assert.Equal(new[] { "Bone thread", "Cross hole sketch", "Cross hole", "Slant" }, Names(sw).TakeLast(4));
            actions.Undo();
            Assert.Equal(tree, Names(sw));
        }

        [Fact]
        public async Task Works_on_the_edges_that_are_meant_where_the_designer_went_on_by_hand()
        {
            var (sw, actions, tree) = await Opened();
            // A collar over the end of the head: the part's last face is another one now, and so are its edges.
            MadeUpSolidWorks.FlatFace Last(string edge, double at, string? since)
            {
                var rim = new MadeUpSolidWorks.SomeEdge(sw, edge, double.Parse(edge.Split(' ')[0]), new P3(at, 0, 0)) { Since = since };
                sw.SomeEdges.Add(rim.Proxy);
                return new MadeUpSolidWorks.FlatFace(new[] { 1.0, 0, 0 }, rim.Proxy) { Level = at, Since = since };
            }
            sw.Faces.Add(Last("8 at the end of the head", 15, null).Proxy);
            sw.Faces.Add(Last("12 at the end of my collar", 17, "My collar").Proxy);
            var end = Bevelled("{ 'pick': 'face', 'face': '+X', 'which': 'outside' }");
            actions.Change(new[] { end }, NoSizes);
            Assert.True(IsInFront(sw, "Slant", "Bone thread start"));
            actions.Undo();

            ByHand(sw, "My collar");
            // In front of the thread there is no collar: another edge would be bevelled, and the collar would lie over it.
            actions.Change(new[] { end }, NoSizes);
            Assert.Equal("Slant", sw.Tree.Last().Name);
            actions.Undo();
            Pick(sw, EdgeOf(sw, "12 at the end of my collar"));
            actions.Change(new[] { Rounded }, NoSizes);
            Assert.Equal("Soft edge", sw.Tree.Last().Name);
            actions.Undo();
            // What the collar has no part in still goes in front.
            Pick(sw, EdgeOf(sw, "8 at 12, 0, 0"));
            actions.Change(new[] { Rounded, Bevelled("{ 'pick': 'circles', 'diameter': 4.5 }") }, NoSizes);
            Assert.True(IsInFront(sw, "Soft edge", "Bone thread start") && IsInFront(sw, "Slant", "Bone thread start"));
            actions.Undo();
            Assert.Equal(tree.Append("My collar"), Names(sw));
            Assert.Null(sw.BarAt);
        }

        [Fact]
        public async Task Works_on_a_part_whose_thread_tells_nothing_of_itself()
        {
            var (sw, actions, tree) = await Opened();
            ByHand(sw, "My collar");
            // No face and no edge that winds can be read: no step asks for one of those.
            (sw.HasNoSurface, sw.HasNoCurve) = (true, _ => true);
            Pick(sw, EdgeOf(sw, "8 at 12, 0, 0"));
            actions.Change(new[] { Bevelled("{ 'pick': 'face', 'face': '-X', 'which': 'outside' }"), Rounded, Mark }, NoSizes);
            Assert.True(IsInFront(sw, "Slant", "Bone thread start") && IsInFront(sw, "Soft edge", "Bone thread start"));
            Assert.Equal("Extra thread", sw.Tree.Last().Name);
            actions.Undo();
            Assert.Equal(tree.Append("My collar"), Names(sw));
            // But a flat face that can't be read may be the one that is meant. One that is there only with the thread too: nobody can say then whether the collar has it.
            foreach (var since in new[] { null, "Bone thread" })
            {
                var mute = new MadeUpSolidWorks.FlatFace(new[] { 1.0, 0, 0 }) { HasNoNormal = true, Since = since }.Proxy;
                sw.Faces.Add(mute);
                Assert.ThrowsAny<Exception>(() => actions.Change(new[] { Bevelled("{ 'pick': 'face', 'face': '-X', 'which': 'outside' }") }, NoSizes));
                Assert.Equal(tree.Append("My collar"), Names(sw));
                sw.Faces.Remove(mute);
            }
        }

        [Fact]
        public async Task Reads_a_part_whose_thread_is_selected_though_nothing_is_told_of_it()
        {
            var (sw, actions, _) = await Opened();
            MadeUpSolidWorks.FlatFace Flat(bool mute) => new MadeUpSolidWorks.FlatFace(new[] { 1.0, 0, 0 }) { HasNoNormal = mute };
            sw.HasNoSurface = true;
            sw.Selected.Clear();
            // The flank of the thread, the flat end of its groove with no way that it looks, and an ordinary face.
            foreach (var face in new object[] { new MadeUpSolidWorks.WoundFace(sw, Array.Empty<object>(), () => sw, "flank"), Flat(true), Flat(false) }) sw.Selected.Add((face, 0));
            var read = Json(actions.OpenPart())["part"]!["selection"]!;
            Assert.Equal(new[] { ("face", null), ("face", "+X") }, read.Select(s => ((string)s["kind"]!, (string?)s["faces"])));
            Assert.Equal(new[] { 12.0, 2, 2 }, read[0]!["max"]!.Select(v => (double)v));
        }

        [Fact]
        public async Task Tells_the_middle_of_a_round_edge_that_is_selected()
        {
            var (sw, actions, _) = await Opened();
            // A hole is drawn round its middle. Where its edge begins and ends is only on the rim.
            Pick(sw, PiecesOfTheRim(sw, "Bone thread").Append(new MadeUpSolidWorks.SomeEdge(sw, "straight", 0, new P3(1, 2, 3), new P3(4, 2, 3))).ToArray());
            var read = Json(actions.OpenPart())["part"]!["selection"]!;
            double[] Place(int i, string what) => read[i]![what]!.Select(v => (double)v).ToArray();
            Assert.Equal(4.5, (double)read[0]!["diameter"]!);
            Assert.Equal(new[] { 0.6, 0, 0 }, Place(0, "middle"));
            // From which end it is told is SolidWorks' to say.
            Assert.Contains(string.Join(" ", Place(0, "from").Select(v => Math.Round(v, 6) + 0.0)), new[] { "0.6 2.25 0", "0.6 -2.25 0" });
            Assert.Equal(new[] { JTokenType.Null, JTokenType.Null }, new[] { read[2]!["diameter"]!.Type, read[2]!["middle"]!.Type });
        }

        [Fact]
        public async Task Leaves_the_bar_where_the_designer_put_it()
        {
            var (sw, actions, tree) = await Opened();
            sw.BarAt = Names(sw).IndexOf("Tip");
            Pick(sw, EdgeOf(sw, "8 at 12, 0, 0"));
            actions.Change(new[] { Rounded, Hole }, NoSizes);
            Assert.Equal(new[] { "Soft edge", "Cross hole sketch", "Cross hole", "Tip" }, Names(sw).Skip(tree.IndexOf("Tip")).Take(4));
            Assert.Equal(Names(sw).IndexOf("Tip"), sw.BarAt);
            actions.Undo();
            Assert.Equal((tree.IndexOf("Tip"), string.Join(", ", tree)), (sw.BarAt, string.Join(", ", Names(sw))));
            // After Esc too: what is behind it is there because they put it there, and is no sign of a stop.
            int before = sw.Rebuilds;
            sw.Esc = n => n == before + 2 ? sw.Get("Shaft") : null;
            Assert.Equal(AllBack, Assert.Throws<StoppedException>(() => actions.Change(new[] { Hole }, NoSizes)).Message);
            Assert.Equal((tree.IndexOf("Tip"), string.Join(", ", tree)), (sw.BarAt, string.Join(", ", Names(sw))));
        }

        [Fact]
        public async Task Knows_a_thread_that_the_designer_calls_something_else()
        {
            var (sw, actions, _) = await Opened();
            // What is left of its names still tells where it begins, and that it is no work of theirs.
            sw.Get("Bone thread start").Name = "My plane";
            sw.Get("Bone thread").Name = "My thread";
            Pick(sw, PiecesOfTheRim(sw, "My thread"));
            actions.Change(new[] { Bevelled("{ 'pick': 'selected' }") }, NoSizes);
            Assert.True(IsInFront(sw, "Slant", "Bone thread circle"));
        }

        [Fact]
        public async Task Works_on_edges_at_the_end_where_SolidWorks_does_not_go_back()
        {
            var (sw, actions, _) = await Opened();
            sw.Refuses.Add("going back");
            actions.Change(new[] { Bevelled("{ 'pick': 'circles', 'diameter': 8 }") }, NoSizes);
            Assert.Equal("Slant", sw.Tree.Last().Name);
        }

        [Fact]
        public async Task Goes_by_where_the_bar_is_and_not_by_what_SolidWorks_answers()
        {
            // It can say no though it went. Taken at its word the part in front of its threads would look like one that Esc left half made.
            var (sw, actions, tree) = await Opened();
            sw.Refuses.Add("saying that the bar was moved");
            actions.Change(new[] { Bevelled("{ 'pick': 'circles', 'diameter': 8 }"), Hole }, NoSizes);
            Assert.True(IsInFront(sw, "Slant", "Bone thread start"));
            Assert.Equal("Cross hole", sw.Tree.Last().Name);
            Assert.Null(sw.BarAt);
            actions.Undo();
            Assert.Equal(tree, Names(sw));
        }

        [Theory]
        [InlineData(Answer.Nothing)]
        [InlineData(Answer.Error)]
        public async Task Leaves_the_bar_at_the_end_where_nothing_shows_that_it_moved(Answer isRolledBack)
        {
            // SolidWorks goes to in front of the thread, and no feature says so. COAL took it that the bar hadn't moved, and nobody moved it on again: “done”, and the thread was gone until somebody dragged the bar down.
            var (sw, actions, tree) = await Opened();
            double before = Volume(sw);
            using (MadeUp.Answers("Feature.IsRolledBack", isRolledBack))
            {
                foreach (var steps in new[] { new[] { Bevelled("{ 'pick': 'circles', 'diameter': 8 }") }, new[] { Bevelled("{ 'pick': 'circles', 'diameter': 8 }"), Hole } })
                {
                    actions.Change(steps, NoSizes);
                    Assert.Null(sw.BarAt);
                    // It is made where the bar is: at the end, as in any part.
                    Assert.True(IsInFront(sw, "Bone thread", "Slant"));
                    Assert.Equal(before - 1.5 * steps.Length, Volume(sw), 6);
                    actions.Undo();
                    Assert.Equal((null, string.Join(", ", tree)), (sw.BarAt, string.Join(", ", Names(sw))));
                }
            }
            // Moving the bar is what fails: then it is at the end too.
            using (MadeUp.Answers("FeatureManager.EditRollback", isRolledBack)) actions.Change(new[] { Bevelled("{ 'pick': 'circles', 'diameter': 8 }") }, NoSizes);
            Assert.Equal((null, "Slant"), (sw.BarAt, sw.Tree.Last().Name));
        }

        [Fact]
        public async Task Takes_nothing_that_is_made_for_the_place_where_the_designer_has_the_bar()
        {
            // Behind the bar everything is rolled back, down to the last. One that calls itself so in the middle of what is made is mistaken: gone back to there, their part would lose all that is behind it.
            var (sw, actions, tree) = await Opened();
            sw.SaysRolledBack = n => n.Name is "Shaft sketch" or "Head";
            actions.Change(new[] { Bevelled("{ 'pick': 'circles', 'diameter': 8 }"), Hole }, NoSizes);
            Assert.True(IsInFront(sw, "Slant", "Bone thread start"));
            Assert.Equal((null, "Cross hole"), (sw.BarAt, sw.Tree.Last().Name));
            Assert.Contains("(the rollback bar is at the end of the part; “Shaft sketch”, “Head” would be behind it too, by SolidWorks’ word, and isn’t)", LogText());
            actions.Undo();
            Assert.Equal((null, string.Join(", ", tree)), (sw.BarAt, string.Join(", ", Names(sw))));
            // And Esc is seen all the same.
            int before = sw.Rebuilds;
            sw.Esc = n => n == before + 3 ? sw.Get("Shaft") : null;
            Assert.Equal(AllBack, Assert.Throws<StoppedException>(() => actions.Change(new[] { Hole }, NoSizes)).Message);
            Assert.Equal((null, string.Join(", ", tree)), (sw.BarAt, string.Join(", ", Names(sw))));
        }

        [Fact]
        public async Task Says_how_to_get_to_the_end_of_the_part_where_SolidWorks_does_not_go_on()
        {
            var (sw, actions, _) = await Opened();
            sw.Refuses.Add("going on");
            Assert.Equal("SolidWorks did not go on to the end of the part. Drag the rollback bar in its tree down to the end.",
                Assert.Throws<DesignException>(() => actions.Change(new[] { Bevelled("{ 'pick': 'circles', 'diameter': 8 }") }, NoSizes)).Message);
        }

        [Fact]
        public async Task Remembers_what_all_threads_are_made_of_as_far_as_SolidWorks_keeps_it()
        {
            var (sw, _, _) = await Opened("plate with rows");
            var all = sw.Properties["COAL threads"].Split(" | ");
            Assert.Equal(sw.Made.Where(n => n.Name.Contains(" thread")).Select(n => n.Name), all);
            Assert.Contains("Other side threads", all);

            // It keeps a little over a thousand characters: whole names, and of the first thread all.
            var part = Get("plate with rows", s =>
            {
                foreach (var t in s["threads"]!)
                {
                    t["name"] = Long((string)t["name"]!);
                    if (t["of"] is JArray of) for (int i = 0; i < of.Count; i++) of[i] = Long((string)of[i]!);
                }
                string Long(string name) => name + new string('x', 60);
            });
            sw = SolidWorksFor("plate with rows");
            await new Actions(sw.App).Build("Made up", Guid.NewGuid().ToString(), 1, part, Quietly);
            var kept = sw.Properties["COAL threads"];
            Assert.InRange(kept.Length, 800, 1000);
            Assert.All(kept.Split(" | "), n => Assert.Contains(n, Names(sw)));
        }

        [Fact]
        public async Task Takes_the_axis_it_has_just_made_and_not_that_of_the_thread()
        {
            // The second groove of this thread is turned round an axis of its own.
            var (sw, actions, tree) = await Opened("two starts in a hole");
            var bend = One("{ 'do': 'repeat_curve', 'name': 'Along a bend', 'of': 'Cross hole', 'plane': 'XY', 'centre': [0, -40], 'turn': 5, 'spacing': 3.49, 'count': 3, 'names': {} }");
            actions.Change(new[] { Hole, bend }, NoSizes);
            Assert.Equal("Along a bend axis", ((MadeUpSolidWorks.Node)sw.Get("Along a bend").With["round"]).Name);
            actions.Undo();
            Assert.Equal(tree, Names(sw));
        }

        // The self-test

        private static TestPart Test(string key, bool everyWay = false) => new TestPart(key, "Made-up " + key, Get(key), everyWay);
        private static async Task<JToken> Tested(MadeUpSolidWorks sw, TestPart part) =>
            Assert.Single(Json(await new Actions(sw.App).SelfTest(new[] { part }, Array.Empty<(string, string, DrawingPlan)>(), Quietly))["results"]!);

        [Fact]
        public async Task Logs_what_became_of_every_way_and_keeps_the_part_as_a_file_and_a_picture()
        {
            var sw = SolidWorksFor(Bone);
            sw.Sweeps = a => a.Goes == "line";
            var result = await Tested(sw, Test(Bone, everyWay: true));
            Assert.Equal((JTokenType.Null, "Bone thread"), (result["error"]!.Type, (string)Assert.Single(result["threads"]!)!));
            // The ways are for us: they are in the log, which the same box asks to copy.
            Assert.Null(result["ways"]);

            var log = LogText();
            Assert.Matches(@"=== Self-test of 1 parts on SolidWorks made up, with COAL \d+\.\d+\.\d+\n", log);
            var end = log.Substring(log.LastIndexOf("=== Threads on SolidWorks made up", StringComparison.Ordinal));
            // One line for each way there is, in their order, and what was kept in the end; the one that was not tried says why.
            Assert.Equal(Ways.Select(w => w.Name).Append("along its line with a twist, once more"), Regex.Matches(end, "\n  “Bone thread” ([^:\n]+): ").Select(m => m.Groups[1].Value));
            Assert.Contains("“Bone thread” with SolidWorks’ own Thread: left out, because SolidWorks has none like it", end);
            Assert.Contains("“Bone thread” along a helix: SolidWorks made nothing.", end);
            // Everything there is to go by of each way: how much, where, whole, how it winds and where it ends.
            Assert.Matches(@"“Bone thread” along its line with a twist: right\. \d+\.\d s; 6\.8 turns, took 70\.6\d* mm3 of 70\.688 \(.* %\), its middle off by \(.*\); 1 pieces, 0 faults; 6 edges wind right-handed by 1\.75, as far from the line all along to 0, all at the corners that were drawn; from -?0 to 11\.825 \(told: free at 0, shut at 11\.825\); flat walls 10\.175 to 11\.825", end);
            // In degrees, and every feature with its own: a plane, a pull, a bevel.
            Assert.Matches(@"numbers of “Bone thread”: \w+ = 24\d\d\.\d+ deg\n", end);
            foreach (var numbers in new[] { "“Head level”: [^=\n]+ = 12 mm", "“Head”: [^=\n]+ = 3 mm", "“Tip”: [^=\n]+ = 0\\.6 mm, D2 = 45 deg" }) Assert.Matches($"numbers of {numbers}\n", end);
            Assert.Matches(@"the part’s surface, and its faces together: [\d.]+ and [\d.]+ mm2, \d+ faces, 0 of them next to nothing", end);
            Assert.Contains("seconds at a rebuild: Bone thread 1.25", end);
            Assert.Matches(@"memory: \d+\.\d GB", end);
            var kept = Regex.Match(end, @"kept as (.*\.STEP), [\d.]+ MB in [\d.]+ s, and as a picture beside it").Groups[1].Value;
            Assert.Contains(Path.Combine("COAL", "Self-test") + Path.DirectorySeparatorChar, kept);
            Assert.True(File.Exists(kept) && File.Exists(Path.ChangeExtension(kept, ".png")));
            // What it was asked stands before each try, and the tree before the first and after the last.
            Assert.Contains("“Bone thread” along a helix, with minimum twist (older call, to the end faces, path alignment 10)…", log);
            Assert.Contains("In the tree before the threads: History, Front Plane, Top Plane, Right Plane, Origin, Shaft sketch, Shaft,", log);
            Assert.EndsWith("Tip, Bone thread line, Bone thread sketch, Bone thread", log.Split('\n').Last(l => l.Contains("In the tree after the threads: ")));
            Assert.Empty(sw.Windows);
        }

        /// <summary>The log that was kept last in the folders of the self-test.</summary>
        private static string LastKept() =>
            Directory.GetFiles(Path.GetDirectoryName(Files.DesignFolder("Self-test", "any"))!, "log*.txt", SearchOption.AllDirectories).OrderByDescending(File.GetLastWriteTimeUtc).First();

        [Fact]
        public async Task Keeps_its_log_beside_the_parts_so_that_one_folder_is_all_there_is_to_send()
        {
            var answer = Json(await new Actions(SolidWorksFor(Bone).App).SelfTest(new[] { Test(Bone, everyWay: true) }, Array.Empty<(string, string, DrawingPlan)>(), Quietly));
            var (folder, log) = ((string)answer["kept"]!, LastKept());
            Assert.Equal(folder, Path.GetDirectoryName(log));
            Assert.NotEmpty(Directory.GetFiles(folder, "*.STEP"));
            var text = File.ReadAllText(log);
            // All of this test: how it began, the table, and what was tried last.
            text = text.Substring(text.LastIndexOf(Files.SelfTestStarts, StringComparison.Ordinal));
            Assert.Contains("“Bone thread” along a helix: right.", text.Substring(text.LastIndexOf("=== Threads on SolidWorks", StringComparison.Ordinal)));
            Assert.Contains("While its window is locked SolidWorks is asked for a step", text);

            // Where nothing can be kept the test is as good: the page then asks for the log itself.
            var all = Path.GetDirectoryName(folder)!;
            Directory.Move(all, all + " before");
            File.WriteAllText(all, "a file where the folder should be");
            try
            {
                answer = Json(await new Actions(SolidWorksFor(Bone).App).SelfTest(new[] { Test(Bone, everyWay: true) }, Array.Empty<(string, string, DrawingPlan)>(), Quietly));
                Assert.Equal((JTokenType.Null, JTokenType.Null), (answer["kept"]!.Type, Assert.Single(answer["results"]!)["error"]!.Type));
            }
            finally
            {
                File.Delete(all);
                Directory.Move(all + " before", all);
            }
        }

        [Fact]
        public async Task Says_in_the_table_which_threads_were_not_cut_at_all_and_why()
        {
            // Six of a plate, four of them copies: the second hole is like the first, and what repeats a hole can't be cut without it.
            await Tested(SolidWorksFor("plate with rows").WithNoWay(), Test("plate with rows", everyWay: true));
            var log = LogText();
            var end = log.Substring(log.LastIndexOf("“Made-up plate with rows”\n", StringComparison.Ordinal));
            Assert.Contains("“Inserter thread” along a helix: SolidWorks made nothing.", end);
            foreach (var line in new[] { "“Inserters threads” is not cut: what it repeats is not cut", "“Other side thread” is not cut: no way was right for one like it", "“Other side threads” is not cut: what it repeats is not cut" })
                Assert.Contains("\n  " + line, end);

            // One that is like another is not tried in every way again.
            await Tested(SolidWorksFor("plate with rows"), Test("plate with rows", everyWay: true));
            log = LogText();
            end = log.Substring(log.LastIndexOf("“Made-up plate with rows”\n", StringComparison.Ordinal));
            Assert.Contains("\n  “Other side thread”: the first way that is right is enough, for one like it was tried in all of them\n  “Other side thread” along a helix: right.", end);
        }

        /// <summary>The whole self-test of these, on this SolidWorks. `at`: told how far it is.</summary>
        private static async Task<JObject> Tested(MadeUpSolidWorks sw, IReadOnlyList<TestPart> parts, Action<int>? at = null, DrawingPlan? plan = null) =>
            Json(await new Actions(sw.App).SelfTest(parts, plan == null ? Array.Empty<(string, string, DrawingPlan)>() : new[] { ("drawing " + parts[0].Key, parts[0].Key, plan) }, (_, done, _) => { at?.Invoke(done); return Task.CompletedTask; }));
        private static TestPart Named(string key) => new TestPart(key, "Made-up " + key, Get(Bone));

        [Fact]
        public async Task Tells_what_it_has_by_then_when_Esc_stops_the_self_test()
        {
            var sw = SolidWorksFor(Bone);
            var told = 0;
            var answer = await Tested(sw, new[] { Named("one"), Named("two"), Named("three") }, done =>
            {
                if (done == 1 && told++ == 0) sw.Bar.StopAt = 1;
            });
            // The part before is worth as much as in a whole test. Of the one that it was at there is nothing to say, and the third was never begun.
            Assert.True((bool)answer["stopped"]!);
            var only = Assert.Single(answer["results"]!);
            Assert.Equal(("one", JTokenType.Null, "Bone thread"), ((string)only["key"]!, only["error"]!.Type, (string)Assert.Single(only["threads"]!)!));
            Assert.True((double)only["facts"]!["volumeMm3"]! > 0);
            Assert.Empty(sw.Windows);
            // They read where the folder is that we wait for, and the log is in it.
            Assert.Equal((string)answer["kept"]!, Path.GetDirectoryName(LastKept()));
            foreach (var log in new[] { LogText(), File.ReadAllText(LastKept()) })
            {
                var end = log.Substring(log.LastIndexOf(Files.SelfTestStarts, StringComparison.Ordinal));
                Assert.Contains("The self-test is stopped at “two”: you stopped it, so the unfinished part was closed again.", end);
                Assert.Contains("“Bone thread” along a helix: right.", end.Substring(end.LastIndexOf("=== Threads on SolidWorks", StringComparison.Ordinal)));
                // Whoever stops it wants SolidWorks back: nothing more is tried.
                Assert.DoesNotContain("While its window is locked", end);
            }
            // One that nobody stops says nothing of it.
            Assert.Null((await Tested(SolidWorksFor(Bone), new[] { Named("one") }))["stopped"]);
        }

        [Fact]
        public async Task Says_what_stopped_the_self_test_when_nobody_pressed_Esc()
        {
            foreach (var (click, says) in new (Action<MadeUpSolidWorks>, string)[]
            {
                (sw => sw.Open = sw.Made.OfType<MadeUpSolidWorks.SketchNode>().First(), "a sketch was opened in the new part while COAL was building it. Start it again, and don’t click in SolidWorks until it is done."),
                (sw => { sw.Windows.Clear(); sw.Front = null; }, "the new part was closed before it was finished. Start it again."),
            })
            {
                var sw = SolidWorksFor(Bone);
                var told = 0;
                // While the second part has its second step to come.
                var answer = await Tested(sw, new[] { Named("one"), Named("two"), Named("three") }, done => { if (done == 1 && ++told == 2) click(sw); });
                Assert.True((bool)answer["stopped"]!);
                Assert.Equal(new[] { ("one", null), ("two", says) }, answer["results"]!.Select(r => ((string)r["key"]!, (string?)r["error"])));
            }
        }

        [Fact]
        public async Task Stops_the_self_test_when_Esc_breaks_off_the_change_of_a_size()
        {
            var whole = SolidWorksFor(Bone);
            await Built(whole, Bone);
            var sw = SolidWorksFor(Bone);
            // The part is built, and one of its sizes changed: that is what SolidWorks makes next.
            sw.Esc = n => n == whole.Rebuilds + 1 ? sw.Get("Shaft") : null;
            var part = new TestPart(Bone, "Bone screw", Get(Bone), changes: new[] { new SizeChange { Size = "Shaft length", To = 12.1, VolumeMm3 = 268, Middle = new[] { 9.7, 0, 0 } } });
            var answer = await Tested(sw, new[] { part, Test(Bone) });
            Assert.Equal((true, 0), ((bool)answer["stopped"]!, answer["results"]!.Count()));
            Assert.Empty(sw.Windows);
        }

        [Fact]
        public async Task Turns_its_log_over_only_where_a_piece_of_work_begins()
        {
            const int Full = 2_000_000, Line = 100;
            long Bytes() => new FileInfo(Files.LogFile).Length;
            var before = File.Exists(Files.LogFile) ? File.ReadAllText(Files.LogFile) : "";
            Directory.CreateDirectory(Path.GetDirectoryName(Files.LogFile)!);
            try
            {
                // It gets full in the middle of the test: the log that we are sent begins with the test all the same.
                File.WriteAllText(Files.LogFile, string.Concat(Enumerable.Repeat(new string('x', Line - 1) + "\n", (Full - 3000) / Line)));
                await Tested(SolidWorksFor(Bone), Test(Bone, everyWay: true));
                Assert.True(Bytes() > Full);
                foreach (var log in new[] { LogText(), File.ReadAllText(LastKept()) })
                {
                    var test = log.Substring(log.LastIndexOf(Files.SelfTestStarts, StringComparison.Ordinal));
                    foreach (var says in new[] { "with COAL ", "Step 1 of ", "“Bone thread” along a helix (older call", "=== Threads on SolidWorks" }) Assert.Contains(says, test);
                }
                // The next piece of work has one of its own.
                await Built(SolidWorksFor(Bone), Bone);
                Assert.InRange(Bytes(), 1, Full / 10);
                Assert.Matches("^[^\n]*=== Build “Made up”", File.ReadAllText(Files.LogFile));
                Assert.Contains(Files.SelfTestStarts, File.ReadAllText(Files.LogFile + ".old"));
            }
            finally { File.WriteAllText(Files.LogFile, before); }
        }

        [Fact]
        public async Task Leaves_no_window_open_when_Esc_stops_the_self_test_while_it_draws()
        {
            var sw = SolidWorksFor(Bone);
            // A drawing has a bar of its own.
            sw.Bar.WhenStarts = title => sw.Bar.StopAt = title.Contains("drawing") ? 1 : int.MaxValue;
            var plan = Bridge.Plan(JToken.Parse("{ 'sheet': { 'width': 297, 'height': 210, 'text': 3.5, 'fill': [] }, 'scale': [1, 1], 'views': [], 'sizes': [], 'notes': [] }"));
            var answer = await Tested(sw, new[] { Test(Bone), Named("another") }, plan: plan);
            Assert.True((bool)answer["stopped"]!);
            // The part itself was right by then.
            Assert.Equal((Bone, JTokenType.Null), ((string)Assert.Single(answer["results"]!)["key"]!, answer["results"]![0]!["error"]!.Type));
            Assert.Empty(sw.Windows);
        }

        [Theory]
        [InlineData(false, "it is made, 392.7 mm3")]
        [InlineData(true, "it is not made")]
        public async Task Tries_whether_a_locked_window_still_does_what_COAL_asks_and_only_logs_it(bool stopsAll, string says)
        {
            var sw = SolidWorksFor(Bone);
            sw.LockStopsAll = stopsAll;
            var effect = sw.Effect;
            sw.Effect = n => n.Name == "Step in a locked window" ? 392.7 : effect(n);
            var result = await Tested(sw, Test(Bone));
            Assert.Equal((JTokenType.Null, "Bone thread"), (result["error"]!.Type, (string)Assert.Single(result["threads"]!)!));
            Assert.Contains($"While its window is locked SolidWorks is asked for a step: {says}", LogText());
            // Whatever comes of it, nothing stays locked, and nothing stays open.
            Assert.Equal((false, 0), (sw.Locked, sw.Windows.Count));
        }

        [Fact]
        public async Task Reads_the_question_as_the_page_asks_it()
        {
            var sw = SolidWorksFor(Bone);
            var part = JArray.Parse(File.ReadAllText("thread-samples.json")).Single(s => (string)s["key"]! == Bone);
            (part["name"], part["everyWay"], part["changes"]) = ("Bone screw", true, JArray.Parse("[{ 'size': 'Shaft length', 'to': 12, 'volumeMm3': 267.6, 'middle': [9.7, 0, 0] }]"));
            var question = new JObject { ["id"] = "q3", ["do"] = "selfTest", ["progress"] = true, ["ways"] = JArray.Parse("[{ 'name': 'the only way', 'goes': 'helix', 'call': 'newer', 'toFaces': true, 'align': 0 }]"), ["parts"] = new JArray(part) };
            var said = new List<string>();
            var answer = JObject.Parse(await new Bridge(new Actions(sw.App), said.Add).Answer(question.ToString()));
            Assert.True((bool)answer["ok"]!, answer.ToString());
            Assert.Contains("{\"id\":\"q3\",\"doing\":\"parts\",\"done\":0,\"of\":1}", said);
            var result = answer["result"]!["results"]![0]!;
            Assert.Matches("“Bone thread” the only way: right\\. .*\n  “Bone thread” the only way, once more: right\\. ", LogText());
            Assert.Equal("Shaft length", (string)result["changes"]![0]!["size"]!);
        }
    }
}
