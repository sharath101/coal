using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Coal.Design;
using Newtonsoft.Json.Linq;
using Xunit;
using static Coal.AddIn.Tests.ThreadActionsTests;
using static Coal.AddIn.Tests.ThreadSamples;

namespace Coal.AddIn.Tests
{
    /// <summary>
    /// A rehearsal of the one press of Test SolidWorks on the designers' computer: the question as the page asks it, answered
    /// by a made-up SolidWorks that does as COAL means it. How much each step does is told (samples.json), and so is what
    /// stands round the lines of the threads, with a size changed too (sample-rounds.json). What a thread takes there, and in a
    /// part without one what its holes take and what is turned holds, and where all of that goes when a size is changed, that
    /// SolidWorks works out itself, from what is really drawn and driven.
    /// </summary>
    [Collection(ActionsTests.OneLog)]
    public class SelfTestTests
    {
        private static JArray Read(string file) => JArray.Parse(File.ReadAllText(file));
        private static readonly JArray Samples = Read("samples.json"), Rounds = Read("sample-rounds.json");
        internal static JToken Sample(string key) => Samples.Single(s => (string)s["key"]! == key);
        /// <summary>The parts whose drawings are made as well (`sampleDrawings` in shared/src/design/sample-shape.ts), and the drawings.</summary>
        private static readonly Dictionary<string, JToken> Drawn = Read("drawings.json").Where(d => Samples.Any(s => (string)s["key"]! == (string)d["key"]!)).ToDictionary(d => (string)d["key"]!, d => d["plan"]!);
        private static bool HasThreads(JToken sample) => sample["threads"]?.Any() == true;
        /// <summary>Those with a size that is changed, and with a thread that has to follow it.</summary>
        private static IEnumerable<JToken> WithThreads => Samples.Where(s => s["changes"] != null && HasThreads(s));
        private static TheoryData<string> Keys(IEnumerable<JToken> samples) { var d = new TheoryData<string>(); foreach (var s in samples) d.Add((string)s["key"]!); return d; }
        public static TheoryData<string> Changed => Keys(WithThreads);
        public static TheoryData<string> ChangedWithNoThread => Keys(Samples.Where(s => s["changes"] != null && !HasThreads(s)));

        /// <summary>Has this SolidWorks make a sample, by its sizes as they are by now: as told, or with one of them changed as COAL tells of it.</summary>
        internal static void Play(MadeUpSolidWorks sw, JToken sample)
        {
            string key = (string)sample["key"]!;
            var part = new PartToBuild(Bridge.Steps(sample["steps"]), sample["volumes"]!.ToObject<double[]>()!, sample["centres"]!.ToObject<double[]?[]>()!, sample["sizes"]!.ToObject<SizeValue[]>()!, Bridge.Threads(sample["threads"]));
            var round = Rounds.FirstOrDefault(r => (string)r["key"]! == key);
            var asTold = new Stage(part.Volumes.ToArray(), part.Centres.ToArray(), round?["round"]!.ToObject<Line[]>() ?? Array.Empty<Line>());
            var changed = ChangesOf(Sample(key)).Zip(round?["changes"]!.ToObject<Stage[]>() ?? Array.Empty<Stage>()).ToList();
            var now = asTold;
            ThreadSamples.Play(sw, part, () => now);
            if (part.Threads.Count == 0)
            {
                // A hole and its wider mouth, which is a cut of its own, every copy of one, and what is turned. And a round bar at an angle: of a part with one each of them goes by what there is where it is.
                sw.GoesByWhatIsThere = part.Steps.Any(s => s.Tilt != null);
                bool WorksOut(Step step) => step.Do is "hole" or "spin" || (step.Tilt != null && step.Outline?.Shape == "circle") || (step.Sources().Count > 0 && step.Sources().All(of => part.Steps.First(s => s.Name == of) is var first && first.Do != "spin" && WorksOut(first)));
                bool Knows(MadeUpSolidWorks.Node n) => n.Shapes && part.Steps.FirstOrDefault(s => n.Name == InTree(s.Name) || n.Name == InTree(s.Name) + " 2") is Step step && WorksOut(step);
                var (told, where) = (sw.Effect, sw.Where);
                sw.Effect = n => Knows(n) ? sw.WorkedOut(n).Volume : told(n);
                sw.Where = n => Knows(n) ? sw.WorkedOut(n).Middle : where(n);
            }
            SolidWorksCadTests.GiveEdges(sw);
            if (Drawn.ContainsKey(key)) sw.Finish(DrafterTests.Get(key).Shape);
            sw.WhenMadeAgain = () =>
            {
                bool IsSo(string? other, double to) => part.Sizes.All(s => Math.Abs(sw.WorkOut($"\"{s.Name}\"") - (s.Name == other ? to : s.Value)) < 1e-9);
                now = IsSo(null, 0) ? asTold : changed.First(c => IsSo(c.First.Size, c.First.To)).Second;
            };
        }
        private static IReadOnlyList<SizeChange> ChangesOf(JToken sample) => sample["changes"]?.ToObject<SizeChange[]>() ?? Array.Empty<SizeChange>();

        /// <summary>
        /// Asks for the self-test of these parts as the page does (web/src/components/design/self-test-dialog.tsx). `with`: what is
        /// odd about this SolidWorks. `begins`: told of each part, by its key, when its first step is to be made.
        /// </summary>
        private static async Task<(MadeUpSolidWorks Sw, JToken Result)> Answered(IEnumerable<JToken> samples, Action<MadeUpSolidWorks>? with = null, Action<MadeUpSolidWorks, string>? begins = null)
        {
            var (sw, parts, at) = (new MadeUpSolidWorks(), samples.ToList(), -1);
            with?.Invoke(sw);
            var question = new JObject
            {
                ["id"] = "q1",
                ["do"] = "selfTest",
                ["progress"] = true,
                ["ways"] = Read("thread-ways.json"),
                ["parts"] = new JArray(parts),
                ["drawings"] = new JArray(parts.Select(p => (string)p["key"]!).Where(Drawn.ContainsKey).Select(of => new JObject { ["of"] = of, ["plan"] = Drawn[of].DeepClone() })),
            };
            // Before the first step of each part the page hears which one it is: from then on this SolidWorks makes that one.
            Exception? failed = null;
            void Said(string message)
            {
                if (!((int?)JObject.Parse(message)["done"] is int done) || done == at) return;
                try
                {
                    Play(sw, parts[at = done]);
                    begins?.Invoke(sw, (string)parts[at]["key"]!);
                }
                catch (Exception e) { failed ??= e; }
            }
            var answer = JObject.Parse(await new Bridge(new Actions(sw.App), Said).Answer(question.ToString()));
            Assert.Null(failed);
            Assert.True((bool)answer["ok"]!, answer.ToString());
            return (sw, answer["result"]!);
        }
        internal static async Task<(MadeUpSolidWorks Sw, IReadOnlyList<JToken> Results)> Asked(IEnumerable<JToken> samples, Action<MadeUpSolidWorks>? with = null, Action<MadeUpSolidWorks, string>? begins = null)
        {
            var (sw, result) = await Answered(samples, with, begins);
            return (sw, result["results"]!.ToList());
        }
        /// <summary>What the answer to a whole test is about: each part, and behind it its drawing.</summary>
        private static IEnumerable<string> Answers => Samples.Select(s => (string)s["key"]!).SelectMany(key => Drawn.ContainsKey(key) ? new[] { key, "drawing " + key } : new[] { key });

        /// <summary>What the self-test wrote that was asked for last.</summary>
        internal static string LastLog()
        {
            var all = LogText();
            return all.Substring(all.LastIndexOf(Files.SelfTestStarts, StringComparison.Ordinal));
        }
        internal static string[] Wrongs(JToken result) => result["changes"]!.Select(c => (string)c["wrong"]!).ToArray();

        [Fact]
        public async Task Is_right_in_every_part_every_thread_every_change_of_a_size_and_every_drawing()
        {
            var began = new List<(string Key, int Against)>();
            var (sw, results) = await Asked(Samples, begins: (sw, key) => began.Add((key, sw.AskedAgainst)));
            Assert.Equal(Answers, results.Select(r => (string)r["key"]!));
            // There is nothing to say of any of them, and nothing is left behind.
            Assert.All(results, r => Assert.True(r["error"]!.Type == JTokenType.Null && !r["notes"]!.Any(), r.ToString()));
            Assert.Empty(sw.Windows);
            foreach (var sample in Samples)
            {
                var (key, result) = ((string)sample["key"]!, results.Single(r => (string)r["key"]! == (string)sample["key"]!));
                var cut = Bridge.Threads(sample["threads"]).Where(t => t.Takes > 0).ToList();
                Assert.Equal(cut.Select(t => t.Name), result["threads"]!.Select(t => (string)t!));
                // A tenth of what the page lets the threads be off, and nothing for all else.
                void IsAsCOALs(double volume, double should, double more = 0) => Assert.True(Math.Abs(volume - should) < 0.01 + (0.0005 + more) * cut.Sum(t => t.Takes), $"{key} holds {volume}, and COAL's {should}");
                IsAsCOALs((double)result["facts"]!["volumeMm3"]!, sample["volumes"]!.Sum(v => (double)v) - cut.Sum(t => t.Takes));
                Assert.Equal(ChangesOf(sample).Select(_ => ""), Wrongs(result));
                // At so fine a pitch the two roundings at the root of the bone screw have to give way. COAL lets them meet then. A sketch that has a flat between them today keeps two hundredths of it, and
                // a third of a percent more is taken.
                foreach (var (change, did) in ChangesOf(sample).Zip(result["changes"]!)) IsAsCOALs((double)did["volume"]!, change.VolumeMm3, (key, change.Size, change.To) == ("bone-screw", "Pitch", 1.35) ? 0.003 : 0);
            }
            // Every helix was the one that was meant, and no thread had to let go of the sizes.
            Assert.DoesNotContain("lets go of them", LastLog());
            Assert.DoesNotContain("not as meant", LastLog());
            // Where its threads wind and end is read off edges that run against their curve too, in every part that has one.
            began.Add(("", sw.AskedAgainst));
            for (int i = 0; i + 1 < began.Count; i++)
                if (HasThreads(Sample(began[i].Key))) Assert.True(began[i + 1].Against > began[i].Against, began[i].Key);
        }

        [Theory]
        // While a step of a part is to come, one more way of a thread is tried, a size is changed, and a drawing is made.
        [InlineData("knob", "steps", "drawing sunk-plate")]
        [InlineData("tapped-block", "way", "bone-screw")]
        [InlineData("bone-screw", "size", "angled-barrel")]
        [InlineData("tapped-plate", "drawing", "tapped-plate")]
        public async Task Tells_all_that_it_has_when_Esc_stops_the_whole_test_in_the_middle(string at, string what, string last)
        {
            var (sw, answer) = await Answered(Samples, begins: (sw, key) =>
            {
                if (key != at) return;
                if (what == "steps") sw.Bar.StopAt = 4;
                // Esc breaks off whatever SolidWorks makes again by then.
                if (what == "way") sw.Esc = _ => LastLog().Contains("“Hole thread” along its line with a twist (") ? sw.Get("Block") : null;
                if (what == "size") sw.Esc = _ => sw.Equations.Contains("\"Core\" = 2.7") ? sw.Get("Shaft") : null;
                if (what == "drawing") sw.Bar.WhenStarts = title => sw.Bar.StopAt = title.Contains("drawing") ? 6 : int.MaxValue;
            });
            // Whatever was done by then is told, and is right. Of what it was at there is nothing to say.
            Assert.True((bool)answer["stopped"]!);
            Assert.Equal(Answers.TakeWhile(key => key != last).Append(last), answer["results"]!.Select(r => (string)r["key"]!));
            Assert.All(answer["results"]!, r => Assert.True(r["error"]!.Type == JTokenType.Null && !r["notes"]!.Any() && (r["changes"] == null || Wrongs(r).All(w => w == "")), r.ToString()));
            Assert.Empty(sw.Windows);
            // The log in the folder that we are sent has all of it, from the first words of the test to where it was stopped, and the table of the parts that were done.
            var kept = File.ReadAllText(Directory.GetFiles((string)answer["kept"]!, "log*.txt").OrderByDescending(File.GetLastWriteTimeUtc).First());
            foreach (var log in new[] { LastLog(), kept.Substring(kept.LastIndexOf(Files.SelfTestStarts, StringComparison.Ordinal)) })
            {
                Assert.Contains($"The self-test is stopped at “{(what == "drawing" ? "drawing " + at : at)}”: you stopped it, so the unfinished {(what == "drawing" ? "drawing" : "part")} was closed again.", log);
                Assert.Contains("“Cone angle” changed to 60: right", log.Substring(log.LastIndexOf("=== Threads on SolidWorks", StringComparison.Ordinal)));
                Assert.DoesNotContain("While its window is locked", log);
            }
        }

        [Theory, MemberData(nameof(ThreadTests.ForParts), MemberType = typeof(ThreadTests))]
        public async Task Follows_every_change_whichever_way_of_cutting_this_SolidWorks_has(string way)
        {
            // Along its own line a thread has no plane that it begins on and no helix, but a line, and an angle that it turns by.
            var (_, results) = await Asked(WithThreads, sw => sw.Only(way));
            Assert.All(results, r => Assert.True(r["threads"]!.Any() && !r["notes"]!.Any() && Wrongs(r).All(w => w == ""), $"{way}: {r}"));
        }

        [Theory]
        [InlineData(1.0047)]
        [InlineData(0.9953)]
        public async Task Lets_a_thread_be_off_by_as_much_after_a_change_as_before(double times)
        {
            // Half a percent is what one may be off when it is cut. On a slim screw that moves the middle of the part more than on a thick one.
            var (_, results) = await Asked(WithThreads, sw => sw.Cuts = v => v * times);
            Assert.All(results, r => Assert.True(r["threads"]!.Any() && Wrongs(r).All(w => w == ""), r.ToString()));
        }

        [Theory, MemberData(nameof(Changed))]
        public async Task Tells_of_every_change_that_its_thread_does_not_follow(string key)
        {
            // Every number of the thread stays what it is, and all else of the part goes along.
            var threads = Bridge.Threads(Sample(key)["threads"]).Select(t => Regex.Escape(InTree(t.Name))).ToList();
            bool IsOfThread(string equation) => threads.Any(t => Regex.IsMatch(equation, $"^\"[^\"]+@{t}( [a-z ]+)?\" = "));
            var refused = new List<string>();
            var (_, results) = await Asked(new[] { Sample(key) }, sw => sw.Takes = e => { if (IsOfThread(e)) refused.Add(e); return !IsOfThread(e); });
            Assert.NotEmpty(results[0]["notes"]!);
            // But for one that no number of the thread comes from, as the bore right through it: with that the part is right all the same.
            bool IsOfOne(string size) => refused.Any(e => e.Contains($"\"{size}\""));
            Assert.Equal(ChangesOf(Sample(key)).Select(c => (c.Size, IsOfOne(c.Size))), ChangesOf(Sample(key)).Zip(Wrongs(results[0]), (c, wrong) => (c.Size, wrong != "")));
        }

        [Theory, MemberData(nameof(ChangedWithNoThread))]
        public async Task Tells_of_every_number_that_stays_behind_by_itself_when_a_size_is_changed(string key)
        {
            // How deep a cone goes and how far it opens, how many copies there are and how far from one to the next, a ball and where it ends: each of them is worth nothing without the other.
            var sizes = ChangesOf(Sample(key)).Select(c => c.Size).ToList();
            var driven = new List<string>();
            var (_, results) = await Asked(new[] { Sample(key) }, sw => sw.Takes = e => { if (e.Split('=')[0].Contains('@') && sizes.Any(size => e.Contains($"\"{size}\""))) driven.Add(e); return true; });
            Assert.All(Wrongs(results[0]), wrong => Assert.Equal("", wrong));
            // How far back a slanted hole begins is about twice what it needs: one that stays so takes as much, and the designer is told all the same.
            var spare = Bridge.Steps(Sample(key)["steps"]).Select(s => s.Links.TryGetValue("back", out var back) ? back.Equation : null).OfType<string>().ToList();
            bool IsSpare(string equation) => spare.Contains(equation.Split(new[] { " = " }, 2, StringSplitOptions.None)[1]);
            Assert.Equal(key switch { "angled-plate" => 4, "angled-nail" => 1, _ => 2 }, driven.Distinct().Count());
            foreach (var stays in driven.Distinct())
            {
                (_, results) = await Asked(new[] { Sample(key) }, sw => sw.Takes = e => e != stays);
                var follows = sizes.Select(size => stays.Contains($"\"{size}\"")).ToList();
                // Of two angles the second turn hangs on the first as well, by next to nothing: where that alone is changed nobody can tell.
                var wrongs = Wrongs(results[0]).Select(wrong => wrong != "").ToList();
                Assert.Equal(!IsSpare(stays), wrongs.Any(w => w));
                Assert.DoesNotContain(wrongs.Zip(follows), one => one.First && !one.Second);
                var note = Assert.Single(results[0]["notes"]!).ToString();
                Assert.All(sizes.Where((_, i) => follows[i]), size => Assert.Contains($"“{size}”", note));
            }
        }

        [Fact]
        public async Task Cuts_no_thread_whose_shank_would_come_back_with_its_bore_filled()
        {
            // One whole circle, as COAL asked for it before it knew of bores: what is put back behind the groove goes right over the bore of the partly threaded screw.
            var screw = Sample("lag-screw").DeepClone();
            Flush(ring: false)(screw);
            var (_, results) = await Asked(new[] { screw });
            Assert.Empty(results[0]["threads"]!);
        }

        [Fact]
        public async Task Tells_when_SolidWorks_can_not_work_out_the_root_radii()
        {
            // Their equations hold `exp` and `log`. Without those the radii stay as they are, and only at the finer pitch there is no room for them.
            var (_, results) = await Asked(new[] { Sample("bone-screw") }, sw => sw.Takes = e => !e.Contains("exp"));
            Assert.Equal(ChangesOf(Sample("bone-screw")).Select(c => c.To == 1.35), Wrongs(results[0]).Select(w => w != ""));
            var note = (string)Assert.Single(results[0]["notes"]!)!;
            Assert.All(new[] { "“Bone thread” doesn’t follow", "“Root radius”", "“Steep radius”" }, says => Assert.Contains(says, note));
        }

        /// <summary>What the log says of the equations once a part is built.</summary>
        private static string[] OfEquations() => Regex.Matches(LastLog(), @"\((?:equations|an equation is worked out to another number): .*\)").Select(m => m.Value).ToArray();

        [Fact]
        public async Task Tells_us_which_equations_SolidWorks_has_not_worked_out_and_what_they_cost()
        {
            // Nobody knows yet whether it works out `exp`, `log` and `tan`, and others found that equations can cost it a lot of time. One that a thread adds it takes unseen, and says nothing of it.
            await Asked(new[] { Sample("bone-screw"), Sample("sunk-plate") });
            Assert.All(OfEquations(), l => Assert.Matches(@"^\(equations: each of the \d+ is worked out to the number that it stands for\. Making all of the part again took \d+\.\d s the last time, with \d+ of them\)$", l));
            Assert.Equal(2, OfEquations().Length);

            var (_, results) = await Asked(new[] { Sample("bone-screw") }, sw => sw.CanNotWorkOut = e => e.Contains("exp"));
            // That is for us alone: the part is right, and nothing is done for it. Only the finer pitch shows it, where the radii should give way.
            Assert.Empty(results[0]["notes"]!);
            Assert.Equal(ChangesOf(Sample("bone-screw")).Select(c => c.To == 1.35), Wrongs(results[0]).Select(w => w != ""));
            var told = OfEquations();
            Assert.All(told.SkipLast(1), l => Assert.Matches(@"^\(an equation is worked out to another number: ""D\d+@Bone thread sketch"" = .*exp.*: that is 0 mm, and the number is [\d.]+\)$", l));
            Assert.InRange(told.Length, 3, 12);
            Assert.Matches($@"^\(equations: {told.Length - 1} of \d+ are not worked out to the number that they stand for\. Making all of the part again took ", told.Last());
        }

        [Fact]
        public async Task Logs_the_numbers_of_every_feature_of_a_part_without_threads_too()
        {
            // How SolidWorks 2023 shows the angle of a cone, or that from one hole to the next, nobody has seen yet.
            await Asked(new[] { Sample("sunk-plate") });
            Assert.Matches(@"numbers of “End hole 2”: [^\n]* = [\d.]+ mm, [^\n]* = 4\d(\.\d+)? deg\n", LastLog() + "\n");
        }

        [Fact]
        public async Task Keeps_its_answer_and_its_table_when_the_folder_for_its_files_can_not_be_thrown_away()
        {
            // SolidWorks still holds a file in it, and Windows says that access is denied: the page got no result of any part, and the table that the test is pressed for was not written.
            foreach (var says in ActionsTests.StillThere)
                using (ActionsTests.NothingIsDeleted(says))
                {
                    var (_, answer) = await Answered(new[] { Sample("bone-screw"), Sample("sunk-plate") });
                    Assert.Equal(new[] { "bone-screw", "sunk-plate", "drawing sunk-plate" }, answer["results"]!.Select(r => (string)r["key"]!));
                    var kept = File.ReadAllText(Directory.GetFiles((string)answer["kept"]!, "log*.txt").OrderByDescending(File.GetLastWriteTimeUtc).First());
                    Assert.Contains("“Bone thread” along a helix: right.", kept.Substring(kept.LastIndexOf("=== Threads on SolidWorks", StringComparison.Ordinal)));
                    Assert.Contains($" is still there: {says.Message})", LastLog());
                }
        }

        [Theory]
        [InlineData(Answer.Error)]
        [InlineData(Answer.Nothing)]
        public async Task Goes_through_all_of_its_parts_whatever_fails_beside_them(Answer how)
        {
            // Which SolidWorks it is, the company's sheets, a window that doesn't close, a picture: for none of them is a visit lost, and none makes a right part a wrong one.
            var parts = new[] { Sample("bone-screw"), Sample("sunk-plate") }.Select(p => p.DeepClone()).ToList();
            foreach (var part in parts)
            {
                // One way and one other size will do here.
                ((JObject)part).Remove("everyWay");
                part["changes"] = new JArray(part["changes"]!.Take(1));
            }
            foreach (var call in new[] { "SldWorks.RevisionNumber", "SldWorks.CloseDoc", "ModelDoc2.ShowNamedView2", "ModelDoc2.ViewZoomtofit2", "FeatureManager.get_FeatureStatistics", "Face2.GetArea", "Feature.GetFirstDisplayDimension", "ModelDoc2.Lock", "UserProgressBar.UpdateProgress" })
            {
                IReadOnlyList<JToken> results;
                using (MadeUp.Answers(call, how)) (_, results) = await Asked(parts);
                Assert.Equal(new[] { "bone-screw", "sunk-plate", "drawing sunk-plate" }, results.Select(r => (string)r["key"]!));
                Assert.All(results, r => Assert.True(r["error"]!.Type == JTokenType.Null, $"{call} {how}: {r}"));
                Assert.Contains("“Bone thread” along a helix: right.", LastLog().Substring(LastLog().LastIndexOf("=== Threads on SolidWorks", StringComparison.Ordinal)));
            }
            // Where the folders of the sheets can't be asked for there is no blank part either, unless one is chosen: that is what has to be there.
            using (MadeUp.Answers("SldWorks.GetUserPreferenceStringValue", how)) Assert.All((await Asked(new[] { Sample("sunk-plate") })).Results, r => Assert.StartsWith("no blank part to start from was found", (string)r["error"]!));
        }

        [Fact]
        public async Task Is_ended_by_no_word_of_SolidWorks_that_a_step_is_rolled_back_where_nothing_is_missing()
        {
            // Each part, each changed size and each part that fails would be a stop, and with that the end of the whole test.
            var (_, answer) = await Answered(new[] { Sample("sleeve"), Sample("bone-screw"), Sample("sunk-plate") }, sw =>
            {
                ThreadActionsTests.LastIsRolledBackUntilTheBarMoves(sw);
                sw.Refuses.Add("FeatureRevolve2");
            });
            Assert.Null(answer["stopped"]);
            Assert.Equal(new[] { "sleeve", "bone-screw", "sunk-plate", "drawing sunk-plate" }, answer["results"]!.Select(r => (string)r["key"]!));
            Assert.Contains("“Sleeve”", (string)answer["results"]![0]!["error"]!);
            Assert.All(answer["results"]!.Skip(1), r => Assert.Equal(JTokenType.Null, r["error"]!.Type));
            Assert.All(new[] { 1, 2 }, i => Assert.Equal("", string.Concat(Wrongs(answer["results"]![i]!))));
        }

        [Fact]
        public async Task Tells_of_a_part_by_then_all_that_was_seen_when_something_fails_behind_its_threads()
        {
            // How large it is can't be read: the part fails for that, and what every way of its thread came to is still in the table.
            IReadOnlyList<JToken> results;
            using (MadeUp.Answers("Body2.GetExtremePoint", Answer.Error)) (_, results) = await Asked(new[] { Sample("bone-screw") });
            Assert.StartsWith("something unexpected went wrong", (string)Assert.Single(results)["error"]!);
            Assert.Contains("“Bone thread” along a helix: right.", LastLog().Substring(LastLog().LastIndexOf("=== Threads on SolidWorks", StringComparison.Ordinal)));
        }

        [Fact]
        public async Task Builds_a_part_whose_Equations_SolidWorks_marks_as_broken_and_says_so()
        {
            // That is a folder of its own, and nothing of the part's shape.
            var (_, results) = await Asked(new[] { Sample("sunk-plate") }, sw => sw.FolderIsBroken = () => sw.Equations.Any(e => e.StartsWith("\"D1@")));
            Assert.Equal(JTokenType.Null, results[0]["error"]!.Type);
            Assert.Equal("SolidWorks marks “History” as broken. The shape of the part is right all the same. Look what it says there before you change a size.", Assert.Single(results[0]["notes"]!));
            // Of one that is so in a blank part there is nothing to say.
            (_, results) = await Asked(new[] { Sample("sunk-plate") }, sw => sw.FolderIsBroken = () => true);
            Assert.True(results[0]["error"]!.Type == JTokenType.Null && !results[0]["notes"]!.Any());
        }

        [Fact]
        public async Task Sends_all_of_its_log_even_when_every_way_of_every_thread_fails_with_an_error()
        {
            // Of a log that is too long the first words are cut off, and with them which SolidWorks and which COAL it was.
            await Asked(Samples, sw => sw.Sweeps = _ => throw new COMException("The server threw an exception."));
            Assert.Contains(Files.SelfTestStarts, Files.LogEnd());
            Assert.InRange(LastLog().Split('\n').Length, 500, 2500);
        }

        [Fact]
        public async Task Tells_of_a_relation_that_SolidWorks_did_not_make()
        {
            // That one place stands straight over another COAL once asked for by a name that SolidWorks doesn't know, and SolidWorks says nothing then. The stud with a ball head is held by
            // plain numbers without it, and its ball gets no wider.
            var (_, results) = await Asked(new[] { Sample("ball-stud") }, sw => sw.Relations.Remove("sgVERTICALPOINTS2D"));
            Assert.NotEqual("", Assert.Single(Wrongs(results[0])));
            Assert.NotEmpty(results[0]["notes"]!);
        }

        [Fact]
        public async Task Holds_one_changed_size_at_a_time_to_COALs_part_and_puts_it_back()
        {
            var screw = Sample("bone-screw").DeepClone();
            JObject Change(Action<JObject> but)
            {
                var one = (JObject)screw["changes"]![0]!.DeepClone();
                but(one);
                return one;
            }
            async Task<JToken> Tested(Action<MadeUpSolidWorks>? with, params JObject[] changes)
            {
                var part = screw.DeepClone();
                part["changes"] = new JArray(changes);
                return Assert.Single((await Asked(new[] { part }, with)).Results);
            }
            var longer = Change(_ => { });
            // What COAL says of the last three is not true of this part: so much less, a little further on, and a size that it hasn't got.
            var result = await Tested(null, longer, Change(c => c["volumeMm3"] = (double)c["volumeMm3"]! - 29), Change(c => c["middle"]![0] = (double)c["middle"]![0]! + 0.03), Change(c => c["size"] = "Nothing"));
            Assert.Equal(new[] { "", "it holds 347.9 mm³, and COAL’s 318.89", "something of it is in the wrong place: its middle is 0.03 mm from where COAL’s is", "The part has no size called Nothing." }, Wrongs(result));
            Assert.Equal(new[] { 348, 348, 348, 0 }, result["changes"]!.Select(c => (int)Math.Round((double)c["volume"]!)));
            // Each is said before it is made: should SolidWorks stand still at one, the log ends with it.
            Assert.Equal(new[] { "“Length” is changed to 19…", "“Length” is changed to 19…", "“Length” is changed to 19…", "“Nothing” is changed to 19…" }, Regex.Matches(LastLog(), "“[^“”]+” is changed to .*").Select(m => m.Value));
            Assert.Matches(@"“Length” changed to 19: right; 347\.896 mm3 of 347\.89, its middle off by \(-?0(\.00\d)?, -?0(\.00\d)?, -?0(\.00\d)?\), \d+\.\d s; put back 268\.374 mm3\n", LastLog());

            // What breaks by it is told, and comes right again.
            result = await Tested(sw => sw.IsBroken = n => n.Name == "Bone thread" && sw.Equations.Contains("\"Length\" = 19"), longer);
            Assert.Equal("SolidWorks marks “Bone thread” as broken", Assert.Single(Wrongs(result)));
            Assert.Equal("Bone thread", (string)result["threads"]![0]!);

            // Of what nobody foresaw only the kind is told: the rest is no word for a designer, and in the log.
            result = await Tested(sw => sw.Esc = _ => sw.Equations.Contains("\"Length\" = 19") ? throw new COMException("The server threw an exception.") : null, longer);
            Assert.Equal("something unexpected went wrong (COMException). The log says more.", Assert.Single(Wrongs(result)));
            Assert.Contains("(“Length” was changed: System.Runtime.InteropServices.COMException", LastLog());
        }

        [Theory]
        // It goes over to the other side of the part's own plane: that is right.
        [InlineData("over", "")]
        // It stays on its side, as far from there: the helix would start where the groove isn't.
        [InlineData("back", "SolidWorks marks “Half thread” as broken")]
        [InlineData("not at all", "SolidWorks marks “Half thread start”, “Half thread” as broken")]
        public async Task Says_what_becomes_of_a_plane_whose_distance_falls_below_nothing(string goes, string says)
        {
            // Nobody knows yet what the real one does. The longer rod takes the plane over the middle of the part, the shorter one doesn't.
            var (_, results) = await Asked(new[] { Sample("middle-rod") }, sw => sw.Below = v => goes == "over" ? v : goes == "back" ? -v : throw MadeUpSolidWorks.Wrong("a plane at less than no distance"));
            Assert.Equal(new[] { says, "" }, Wrongs(results[0]));
        }
    }
}
