using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Coal.Design;
using Newtonsoft.Json.Linq;
using SolidWorks.Interop.swconst;
using Xunit;
using static Coal.AddIn.Tests.ThreadSamples;

namespace Coal.AddIn.Tests
{
    /// <summary>
    /// Threads that are really cut, on a made-up SolidWorks that works out for itself what each takes away and which faces
    /// it leaves. What each should take was summed up apart from this.
    /// </summary>
    public class ThreadTests
    {
        private const string Bone = "bone screw", Blind = "blind hole", Rows = "plate with rows", Neck = "partly threaded screw", Starts = "two starts", Turnbuckle = "turnbuckle", Rod = "rod with a tapped end";
        private const string Helix = "along a helix", Newer = Helix + ", by the newer call", NotToFaces = Helix + ", not to the faces", Twist = "along its line with a twist", Body = Helix + ", as a body that is taken away";
        private const string Faces = "as a pattern of its faces", Pattern = "as a pattern";

        public static TheoryData<string> Every { get { var d = new TheoryData<string>(); foreach (var k in Keys) d.Add(k); return d; } }
        public static TheoryData<string> ForParts { get { var d = new TheoryData<string>(); foreach (var w in Ways.Where(w => !w.OnlyTested)) d.Add(w.Name); return d; } }

        private static IEnumerable<MadeUpSolidWorks.Node> Cut(MadeUpSolidWorks sw) => sw.Made.Where(n => n.Grooves.Count > 0 && !n.IsBody);
        internal static int Marks(MadeUpSolidWorks sw) => sw.Made.Count(n => n.GetTypeName2() == "CosmeticThread");
        /// <summary>What every way is right about in the end: nothing to tell the designer, and nothing left behind.</summary>
        private static void Clean(MadeUpSolidWorks sw, SolidWorksCad cad)
        {
            Assert.True(cad.Notes().Count == 0, string.Join("\n", cad.Notes()) + "\n" + Log(sw));
            // Whatever is in the tree is part of something that shapes the part.
            Assert.All(sw.Made.Where(n => n is MadeUpSolidWorks.SketchNode || n.GetTypeName2() is "Helix" or "RefAxis"), n => Assert.Contains(sw.Made, m => m.Of.Contains(n)));
        }

        // What is cut

        [Theory, MemberData(nameof(Every))]
        public void Cuts_every_part_as_COAL_does_at_the_first_try(string key)
        {
            var (sw, part) = (SolidWorksFor(key), Get(key));
            var (cad, cutter) = Build(sw, part);
            Clean(sw, cad);
            Assert.Equal(part.Threads.Where(t => t.Takes > 0).Select(t => t.Name), cutter.Cut);
            Assert.All(cutter.Tries, t => Assert.Equal(("", true), (t.Wrong, t.Way is Helix or Faces || t.Way == Helix + ", its faces turned round")));
            Assert.DoesNotContain("not as meant", Log(sw));
            // Two sums that know nothing of each other: this SolidWorks' own, from what was drawn, and the part's. The cutter allows twenty-five times as much.
            Assert.All(cutter.Tries, t => Assert.True(Math.Abs(t.Took - t.Should) < t.Should / 5000, $"{t}"));
            double volume = part.Volumes.Sum(), took = part.Threads.Sum(t => t.Takes);
            var is_ = cad.Material();
            foreach (var axis in new[] { "X", "Y", "Z" })
            {
                double Of(double[]? at) => at == null ? 0 : at["XYZ".IndexOf(axis)];
                double steps = part.Volumes.Select((v, i) => v * Of(part.Centres[i])).Sum(), should = part.Threads.Sum(t => t.Takes * Of(t.Middle)) / took;
                Assert.True(Math.Abs((steps - is_.Middle.On(axis) * is_.Volume) / (volume - is_.Volume) - should) < 0.02, $"the middle of the threads along {axis}: {Log(sw)}");
            }
            // Which way each winds is in no sum.
            foreach (var t in part.Threads.Where(t => t.Cut != null)) Assert.Equal(t.Cut!.Hand, sw.Get(t.Name).Grooves[0].Coil.Hand);
            Assert.All(cutter.Tries.Where(t => part.Threads.Single(x => x.Name == t.Step).Cut != null), t => Assert.Contains("all at the corners that were drawn", t.Seen));
        }

        [Theory]
        // In every other test about every second edge runs against the curve it lies on: here all of them, or none.
        [InlineData(true)]
        [InlineData(false)]
        public void Reads_where_a_thread_ends_whichever_way_its_edges_run(bool against)
        {
            // Asked with the edge's own numbers, a curve that runs the other way answers with a place beyond the edge: a groove that stops where it should seemed to go on into the head.
            foreach (var key in Keys)
            {
                var (sw, part) = (SolidWorksFor(key), Get(key));
                sw.RunsAgainst = (_, _) => against;
                var (cad, cutter) = Build(sw, part);
                Clean(sw, cad);
                Assert.Equal(part.Threads.Where(t => t.Takes > 0).Select(t => t.Name), cutter.Cut);
                Assert.All(cutter.Tries, t => Assert.Equal("", t.Wrong));
            }
            // What is taken away as a body is read off the part itself.
            foreach (var key in new[] { Bone, Blind, Rod })
            {
                var sw = SolidWorksFor(key).Only(Body);
                sw.RunsAgainst = (_, _) => against;
                var (cad, cutter) = Build(sw, Get(key));
                Clean(sw, cad);
                Assert.Equal(Body, cutter.RightWay);
            }
        }

        [Theory, MemberData(nameof(ForParts))]
        public void Takes_whichever_way_this_SolidWorks_has(string way)
        {
            // What is taken away as a body can't be turned round or repeated.
            foreach (var key in new[] { Bone, Blind, "-Z left", "+Y right", Neck, Turnbuckle }.Concat(way.Contains("body") ? Array.Empty<string>() : new[] { Starts, Rows, "two starts in a hole" }))
            {
                var (sw, part) = (SolidWorksFor(key).Only(way), Get(key));
                var (cad, cutter) = Build(sw, part);
                Clean(sw, cad);
                Assert.Equal(part.Threads.Count, cutter.Cut.Count);
                Assert.Equal(way, cutter.RightWay);
            }
        }

        [Fact]
        public void Leaves_a_tree_a_designer_can_read()
        {
            var sw = SolidWorksFor(Bone);
            Build(sw, Get(Bone));
            Assert.Equal(new[] { "Shaft sketch", "Shaft", "Head level", "Head sketch", "Head", "Tip", "Bone thread start", "Bone thread circle", "Bone thread helix", "Bone thread sketch", "Bone thread" }, sw.Made.Select(n => n.Name));
            var cut = sw.Get("Bone thread");
            Assert.Equal(("SweepCut", "Bone thread sketch, Bone thread helix"), (cut.GetTypeName2(), string.Join(", ", cut.Of.Select(n => n.Name))));
            Assert.Equal("Bone thread circle", sw.Get("Bone thread helix").Of.Single().Name);
            // What it was only made with is out of sight, and nothing can be dragged.
            Assert.True(sw.Get("Bone thread helix").Hidden && sw.Get("Bone thread start").Hidden);
            Assert.All(sw.Made.OfType<MadeUpSolidWorks.SketchNode>(), s => Assert.Equal((false, (int)swConstrainedStatus_e.swFullyConstrained), (s.HeldBySolidWorks, s.GetConstrainedStatus())));
        }

        [Theory]
        [InlineData(false, false, 0.0, false)]
        [InlineData(true, false, 0.0, false)]
        [InlineData(false, true, 0.0, true)]
        [InlineData(true, true, 90.0, false)]
        [InlineData(true, true, 180.0, true)]
        [InlineData(false, true, -90.0, false)]
        [InlineData(true, true, 37.0, true)]
        public void Finds_the_helix_that_was_meant_however_SolidWorks_understands_one(bool runsBack, bool along, double first, bool backwards)
        {
            foreach (var key in new[] { Bone, "-X left", "+Y left", "-Y right", "-Z right", Blind })
            {
                var sw = SolidWorksFor(key);
                (sw.HelixRunsBack, sw.ClockwiseGoesAlong, sw.FirstTurnAt, sw.CountsBackwards) = (runsBack, along, first * Math.PI / 180, backwards);
                var (cad, cutter) = Build(sw, Get(key));
                Clean(sw, cad);
                Assert.Equal((Helix, ""), (Assert.Single(cutter.Tries).Way, cutter.Tries[0].Wrong));
                // Every sketch is there once, also when the helix was made again.
                Assert.Single(sw.Made, n => n.GetTypeName2() == "Helix");
                Assert.Single(sw.Made, n => n.Name.EndsWith(" circle"));
            }
        }

        [Fact]
        public void Asks_for_a_helix_that_starts_within_one_turn_wherever_nothing_lies_for_SolidWorks()
        {
            // What is asked for below that or beyond it SolidWorks cuts off, and the helix starts elsewhere each time that it is asked for.
            foreach (double first in new[] { 90.0, 180, 270 })
                foreach (bool backwards in new[] { false, true })
                    foreach (var key in new[] { Bone, "-X left", "+Y left", "-Y right", "-Z right", Blind })
                    {
                        var sw = SolidWorksFor(key).Only(Helix);
                        (sw.FirstTurnAt, sw.CountsBackwards) = (first * Math.PI / 180, backwards);
                        var (cad, cutter) = Build(sw, Get(key));
                        Clean(sw, cad);
                        Assert.Equal(Helix, cutter.RightWay);
                    }
        }

        [Theory]
        [InlineData("a helix of a sketch that is picked")]
        [InlineData("a helix of a sketch that is open")]
        public void Asks_for_a_helix_in_more_than_one_way(string refused)
        {
            var sw = SolidWorksFor(Bone);
            sw.Refuses.Add(refused);
            var (cad, cutter) = Build(sw, Get(Bone));
            Clean(sw, cad);
            Assert.Equal(Helix, Assert.Single(cutter.Tries).Way);
            Assert.Null(sw.Open);
        }

        [Fact]
        public void Goes_on_without_a_helix_it_can_not_read()
        {
            // One that happens to be right is cut along, and what it cut is looked at.
            MadeUpSolidWorks sw;
            foreach (bool fails in new[] { false, true })
            {
                sw = SolidWorksFor(Bone);
                (sw.HelixIsMute, sw.HelixFails) = (!fails, fails);
                var (cad, cutter) = Build(sw, Get(Bone));
                Clean(sw, cad);
                Assert.Equal((Helix, ""), (Assert.Single(cutter.Tries).Way, cutter.Tries[0].Wrong));
                Assert.Contains("can't be read back", Log(sw));
            }
            // One that isn't is told by what it takes, or by how it winds; then the thread goes along its own line.
            foreach (var (back, first, says) in new[] { (true, 0.0, "SolidWorks made nothing"), (false, 0.0, "it winds the other way"), (false, 90.0, "The made-up SolidWorks: the path does not start on the plane of the profile") })
            {
                sw = SolidWorksFor(Bone);
                (sw.HelixIsMute, sw.HelixRunsBack, sw.ClockwiseGoesAlong, sw.FirstTurnAt) = (true, back, true, first * Math.PI / 180);
                var (cad, cutter) = Build(sw, Get(Bone));
                Clean(sw, cad);
                Assert.Equal((says, Twist, ""), (cutter.Tries[0].Wrong, cutter.Tries.Last().Way, cutter.Tries.Last().Wrong));
            }
        }

        // What a cut is held to

        [Theory]
        // A groove that takes a little too much or too little, and one that takes as much as real ones were off.
        [InlineData(0.99, "it takes another amount")]
        [InlineData(1.01, "it takes another amount")]
        [InlineData(1.002, "")]
        public void Holds_a_thread_to_what_COAL_took(double times, string wrong)
        {
            var sw = SolidWorksFor(Bone);
            sw.Cuts = v => v * times;
            var (_, cutter) = Build(sw, Get(Bone));
            Assert.All(cutter.Tries, t => Assert.Equal(wrong, t.Wrong));
            Assert.Equal(wrong == "" ? 1 : 0, cutter.Cut.Count);
        }

        [Theory]
        // By the margin there is none of these takes another amount: they go on before the head, and into it, and nothing but its own faces tells.
        [InlineData(Bone, 0.05, "at its end it goes 0.05 further than 11.825")]
        [InlineData("long screw", 0.1, "at its end it goes 0.1 further than 39.825")]
        [InlineData("long screw", 0.19, "at its end it goes 0.19 further than 39.825")]
        [InlineData("long screw", -0.1, "at its end it stops 0.1 before 39.825")]
        [InlineData("long screw", 0.015, "")]
        public void Sees_a_groove_that_ends_elsewhere(string key, double by, string wrong)
        {
            var sw = SolidWorksFor(key);
            sw.GoesOnBy = by;
            var (_, cutter) = Build(sw, Get(key));
            Assert.Equal(wrong, cutter.Tries[0].Wrong);
            Assert.Equal(wrong == "" ? 1 : 0, cutter.Cut.Count);
            Assert.True(Math.Abs(cutter.Tries[0].Took - cutter.Tries[0].Should) < 0.005 * cutter.Tries[0].Should);
        }

        [Fact]
        public void Passes_over_a_way_that_carries_the_groove_on_to_the_next_face()
        {
            var sw = SolidWorksFor(Bone);
            sw.CarriesOn = true;
            var (cad, cutter) = Build(sw, Get(Bone));
            Clean(sw, cad);
            Assert.All(cutter.Tries.SkipLast(1), t => Assert.NotEqual("", t.Wrong));
            Assert.Equal((NotToFaces, ""), (cutter.Tries.Last().Way, cutter.Tries.Last().Wrong));
        }

        [Fact]
        public void Reads_a_thread_from_its_own_faces_and_lets_no_other_answer_for_it()
        {
            // The same line, the same pitch, and the other hand: read off the part, one of the two would be called wrong.
            var sw = SolidWorksFor(Turnbuckle);
            var (cad, cutter) = Build(sw, Get(Turnbuckle));
            Clean(sw, cad);
            Assert.Equal(new[] { "Right thread", "Left thread" }, cutter.Cut);
            Assert.Contains("wind right-handed by 1,", cutter.Tries[0].Seen);
            Assert.Contains("wind left-handed by 1,", cutter.Tries[1].Seen);
            // A Combine names none of its faces: they are looked for in the part, only where this thread goes. A flat side of the part is no end of it.
            sw = SolidWorksFor(Turnbuckle).Only(Body);
            sw.Faces.Add(new MadeUpSolidWorks.FlatFace(new[] { 0.0, 1, 0 }, new MadeUpSolidWorks.SomeEdge(sw, "a flat side", 0, new P3(1, 2.5, 0), new P3(3, 2.5, 0)).Proxy).Proxy);
            (cad, cutter) = Build(sw, Get(Turnbuckle));
            Clean(sw, cad);
            Assert.Equal(2, cutter.Cut.Count);
        }

        [Fact]
        public void Takes_the_end_of_a_thread_inside_for_no_end_of_the_one_round_it()
        {
            // Both go round one line and stop in the same stretch of it. How far from that line a face is tells whose it is.
            foreach (var way in new[] { Helix, Body })
            {
                var sw = SolidWorksFor(Rod).Only(way);
                var (cad, cutter) = Build(sw, Get(Rod));
                Clean(sw, cad);
                Assert.Equal(new[] { "Rod thread", "Bore thread" }, cutter.Cut);
                foreach (var (thread, says) in new[] { ("Bore thread", "wind left-handed by 0.8,.*; flat walls 12 to [0-9.]+$"), ("Rod thread", "wind right-handed by 1.5,.*; flat walls 8 to [0-9.]+$") })
                    Assert.Matches(says, cutter.Tries.Last(t => t.Step == thread).Seen);
            }
        }

        [Fact]
        public void Keeps_no_thread_that_leaves_crumbs_or_faults()
        {
            foreach (var (spoil, wrong) in new (Action<MadeUpSolidWorks>, string)[] { (s => s.LoosePieces = 2, "it leaves the part in 2 pieces"), (s => s.Faults = 3, "SolidWorks finds 3 faults in the part") })
            {
                var sw = SolidWorksFor(Bone);
                spoil(sw);
                var (_, cutter) = Build(sw, Get(Bone));
                Assert.All(cutter.Tries, t => Assert.Equal(wrong, t.Wrong));
                Assert.Empty(cutter.Cut);
                Assert.Equal(1, Marks(sw));
            }
        }

        [Theory]
        [InlineData(Bone)]
        [InlineData(Blind)]
        public void Passes_over_an_edge_that_can_not_be_read_and_tells_all_else_that_was_measured(string key)
        {
            // One that winds, and one of the wall where it stops: the others tell enough of how it winds and where it ends.
            var part = Get(key);
            var stop = part.Threads[0].Cut!.Ends[1];
            MadeUpSolidWorks sw;
            foreach (bool wall in new[] { false, true })
            {
                sw = SolidWorksFor(key);
                P3? mute = null;
                sw.HasNoCurve = at => Math.Abs(at.On(part.Threads[0].Cut!.Axis) - stop.At) < 2 == wall && at.DistanceTo(mute ??= at) < 1e-6;
                var (cad, only) = Build(sw, part);
                Clean(sw, cad);
                Assert.Equal("", Assert.Single(only.Tries).Wrong);
                Assert.Matches(wall ? @"\(1 of 3 edges of a flat face could not be read: SolidWorks tells no curve of it\)" : @"\(2 of \d+ edges could not be read: SolidWorks tells no curve of it\)", Log(sw));
            }

            // All of them: nobody can say that it winds as it should, so it is a mark. The log has the rest of what was measured, for whoever reads it.
            sw = SolidWorksFor(key);
            sw.HasNoCurve = _ => true;
            var (_, cutter) = Build(sw, part);
            Assert.Empty(cutter.Cut);
            Assert.Equal(1, Marks(sw));
            Assert.All(cutter.Tries, t =>
            {
                Assert.StartsWith("no edges can be read of it", t.Wrong);
                Assert.Equal(t.Should, t.Took, 1);
                Assert.Matches(@"took [\d.]+ mm3 of .*, its middle off by .*; 1 pieces, 0 faults; ", t.Seen);
            });
        }

        [Theory]
        [InlineData(Answer.Error)]
        [InlineData(Answer.Nothing)]
        public void Asks_the_curve_where_the_edge_of_a_groove_tells_nothing(Answer edge)
        {
            // Every thread was cut right in every way, and thrown away again: nobody could read it. About every second edge runs against its curve, which then has other numbers than the edge.
            foreach (var key in new[] { Bone, Blind, Rod, Starts, "-X left" })
                foreach (var way in new[] { Helix, Twist }.Concat(key is Bone or Blind or Rod ? new[] { Body } : Array.Empty<string>()))
                {
                    var (sw, part) = (SolidWorksFor(key).Only(way), Get(key));
                    // The walls where it stops are asked for such a place too, as those with root radii are.
                    sw.HasBentWalls = true;
                    using (MadeUp.Answers("Edge.Evaluate2", edge))
                    {
                        var (cad, cutter) = Build(sw, part);
                        Clean(sw, cad);
                        Assert.Equal(part.Threads.Select(t => t.Name), cutter.Cut);
                        Assert.Equal(way, cutter.RightWay);
                    }
                }
        }

        [Theory]
        [InlineData(Answer.Error)]
        [InlineData(Answer.Nothing)]
        public void Looks_for_the_faces_of_a_groove_in_the_part_where_SolidWorks_tells_none_of_it(Answer faces)
        {
            // As of a Combine. Of a thread on the same line, or of one round it, none may answer for this one.
            foreach (var key in new[] { Bone, Blind, Turnbuckle, Rod, Starts })
            {
                var (sw, part) = (SolidWorksFor(key), Get(key));
                using (MadeUp.Answers("Feature.GetFaces", faces))
                {
                    var (cad, cutter) = Build(sw, part);
                    Clean(sw, cad);
                    Assert.Equal(part.Threads.Select(t => t.Name), cutter.Cut);
                    Assert.Contains("(SolidWorks tells no faces of it: they are looked for in the part)", Log(sw));
                }
            }
            // It still has to end where it should.
            var longer = SolidWorksFor("long screw");
            longer.GoesOnBy = 0.1;
            using (MadeUp.Answers("Feature.GetFaces", faces)) Assert.Equal("at its end it goes 0.1 further than 39.825", Build(longer, Get("long screw")).Cutter.Tries[0].Wrong);
        }

        [Fact]
        public void Goes_by_two_places_of_an_edge_where_nothing_tells_which_way_it_goes()
        {
            // Another project has asked the edge of a helix for places, and nobody anything for the way it goes there.
            var (sw, part) = (SolidWorksFor(Bone), Get(Bone));
            sw.TellsNoWay = true;
            var (cad, cutter) = Build(sw, part);
            Clean(sw, cad);
            Assert.Equal((Helix, ""), (Assert.Single(cutter.Tries).Way, cutter.Tries[0].Wrong));
            Assert.Matches(@"6 edges wind right-handed by 1\.75, .*all at the corners that were drawn", cutter.Tries[0].Seen);
        }

        [Fact]
        public void Takes_no_place_for_one_of_an_edge_that_lies_beyond_its_ends()
        {
            // The edge answers as its curve would: where it runs against that, with a place beyond the edge. By one of a bent edge in its wall a groove would end elsewhere.
            foreach (var key in new[] { Bone, Blind, Neck, "-Z left" })
            {
                var (sw, part) = (SolidWorksFor(key), Get(key));
                (sw.EdgeAnswersAsItsCurve, sw.HasBentWalls, sw.RunsAgainst) = (true, true, (_, _) => true);
                var (cad, cutter) = Build(sw, part);
                Clean(sw, cad);
                Assert.Equal(part.Threads.Select(t => t.Name), cutter.Cut);
                Assert.All(cutter.Tries, t => Assert.Equal("", t.Wrong));
                Assert.Matches(@"\(an edge that could not be read at once: .* against its curve\. Half way the edge answers \S+( \S+ \S+.*, status 1)?; its curve answers .*, and COAL goes by that\)", Log(sw));
            }
        }

        [Theory]
        [InlineData(Answer.Error, "COMException: The server threw an exception\\.")]
        [InlineData(Answer.Nothing, "nothing")]
        public void Says_once_for_each_way_all_that_came_back_of_an_edge_that_can_not_be_read(Answer nobody, string says)
        {
            // One visit has to be enough to mend it: what was asked, which way the edge runs, and what each one answered.
            var (sw, part) = (SolidWorksFor(Bone), Get(Bone));
            using (MadeUp.Answers(call => call is "Edge.Evaluate2" or "Curve.Evaluate2" ? nobody : Answer.Right))
            {
                var (_, cutter) = Build(sw, part);
                Assert.Empty(cutter.Cut);
                Assert.Equal(1, Marks(sw));
                // One line for each groove that was read, and one for each helix.
                var told = sw.Said.Where(l => l.Contains("an edge that could not be read at once")).ToList();
                Assert.InRange(told.Count, cutter.Tries.Count, 2 * cutter.Tries.Count);
                Assert.All(told, l => Assert.Matches(@"^  \(an edge that could not be read at once: from \(.*\) to \(.*\), with the numbers \S+ to \S+ (along|against) its curve\. Half way the edge answers " + says + "; its curve answers " + says + "; two places of the edge answers .*\\)$", l));
                Assert.Contains("edges could not be read: SolidWorks tells no place half way along it", Log(sw));
            }
            // What it did answer stands there too, with what it says of that itself.
            sw = SolidWorksFor(Bone);
            sw.TellsNoWay = true;
            Build(sw, part);
            // And which answer COAL then went by: should that one be wrong, we see it.
            Assert.Matches(@"Half way the edge answers \S+ \S+ \S+, status 1; its curve answers \S+ \S+ \S+; two places of the edge answers \S+ \S+ \S+ \S+ \S+ \S+, and COAL goes by that\)", Log(sw));
        }

        [Fact]
        public void Logs_all_of_an_error_and_not_only_its_words()
        {
            var sw = SolidWorksFor(Bone);
            sw.Refuses.UnionWith(new[] { "a helix of a sketch that is picked", "InsertHelix, with an error" });
            Build(sw, Get(Bone));
            Assert.Matches(@"System\.Runtime\.InteropServices\.COMException[^\n]*The server threw an exception\.\n(.*\n)*.* at Coal\.AddIn\.SolidWorksCad\.", Log(sw));
        }

        [Theory]
        [InlineData("Bone thread")]
        [InlineData("Bone thread sketch")]
        [InlineData("Bone thread start")]
        [InlineData("Bone thread circle")]
        [InlineData("Bone thread helix")]
        public void Takes_no_way_that_leaves_something_broken_in_the_tree(string which)
        {
            // Only the first of that name: the part would be refused for it in the end, however right the thread is.
            var sw = SolidWorksFor(Bone);
            MadeUpSolidWorks.Node? broken = null;
            sw.IsBroken = n => n == (broken ??= n.Name == which ? n : null);
            var (cad, cutter) = Build(sw, Get(Bone));
            Clean(sw, cad);
            Assert.Equal($"SolidWorks marks “{which}” as broken", cutter.Tries[0].Wrong);
            Assert.Equal((Newer, ""), (cutter.Tries[1].Way, cutter.Tries[1].Wrong));
        }

        // Several starts, and an end that is flush with a neck

        [Fact]
        public void Turns_the_first_groove_round_its_own_line_and_keeps_all_of_it_or_none()
        {
            var sw = SolidWorksFor("two starts in a hole");
            var (cad, cutter) = Build(sw, Get("two starts in a hole"));
            Clean(sw, cad);
            var turned = sw.Get("Hole thread starts");
            Assert.Equal((2, true, true), ((int)turned.With["count"], (bool)turned.With["equal"], (bool)turned.With["faces"]));
            // Round the hole's own line, beside the middle of the part, and that line follows the sizes.
            Assert.Equal(new[] { ("YZ", -9.0), ("XZ", 3.0) }, ((MadeUpSolidWorks.Node)turned.With["round"]).Of.Select(p => (p.Plane!.Name, Math.Round(p.Level, 6))));
            Assert.Equal("Hole thread", Assert.Single(cutter.Cut));

            // Where its faces can't be copied it is cut anew.
            sw = SolidWorksFor("two starts in a hole");
            sw.Refuses.Add("copying the faces of a thread");
            (cad, cutter) = Build(sw, Get("two starts in a hole"));
            Clean(sw, cad);
            Assert.Equal(new[] { "SolidWorks did not turn it round its line", "" }, cutter.Tries.Select(t => t.Wrong));
            Assert.False((bool)sw.Get("Hole thread starts").With["faces"]);

            // One groove of two is no thread: a ridge far too wide would be left.
            sw = SolidWorksFor("two starts in a hole");
            sw.Refuses.UnionWith(new[] { "copying the faces of a thread", "cutting a thread again" });
            (_, cutter) = Build(sw, Get("two starts in a hole"));
            Assert.Empty(cutter.Cut);
            Assert.Empty(Cut(sw));
            Assert.Equal(1, Marks(sw));
        }

        [Fact]
        public void Has_a_wall_for_each_start_where_the_thread_stops_inside()
        {
            var sw = SolidWorksFor(Starts);
            var (cad, cutter) = Build(sw, Get(Starts));
            Clean(sw, cad);
            Assert.Equal(4, Regex.Matches(cutter.Tries[0].Seen, @"[\d.]+ to [\d.]+(,|$)").Count);
            // Left out without a word, the second groove would be missed by the amount already.
            sw = SolidWorksFor(Starts);
            sw.LeavesOneOut = true;
            sw.Refuses.Add("copying the faces of a thread");
            (_, cutter) = Build(sw, Get(Starts));
            Assert.Contains(cutter.Tries, t => t.Wrong == "it takes another amount");
            Assert.Empty(cutter.Cut);
        }

        [Fact]
        public void Counts_a_wall_once_however_many_features_tell_it()
        {
            // The pattern that turns the first groove round tells the faces of that as its own too: SolidWorks' help allows for it.
            var sw = SolidWorksFor(Starts);
            sw.SharesFaces = true;
            var (cad, cutter) = Build(sw, Get(Starts));
            Clean(sw, cad);
            Assert.Equal("", Assert.Single(cutter.Tries).Wrong);
            Assert.Equal(4, Regex.Matches(cutter.Tries[0].Seen, @"[\d.]+ to [\d.]+(,|$)").Count);
        }

        [Fact]
        public void Winds_on_over_a_neck_and_puts_back_what_it_took_there()
        {
            var sw = SolidWorksFor(Neck);
            var (cad, cutter) = Build(sw, Get(Neck));
            Clean(sw, cad);
            var neck = sw.Get("Bone thread neck");
            // From the step on, away from the thread, over all that the groove took of the neck.
            double far = Get(Neck).Threads[0].Cut!.Ends[1].Far;
            Assert.Equal(("X", 1.3, Math.Round(16 - far, 6), 16.0), (neck.Neck!.Axis, neck.Neck.Radius, Math.Round(neck.Neck.From, 6), Math.Round(neck.Neck.To, 6)));
            Assert.True(neck.Adds!.Value.Volume > 1);
            Assert.Contains("flush at 16", cutter.Tries[0].Seen);
            Assert.Contains("; no flat wall", cutter.Tries[0].Seen);

            // Where nothing can be put back, none of it stays.
            sw = SolidWorksFor(Neck);
            sw.Refuses.Add("FeatureExtrusion3");
            (_, cutter) = Build(sw, Get(Neck));
            Assert.All(cutter.Tries, t => Assert.Equal("SolidWorks put nothing back beyond the step", t.Wrong));
            Assert.Empty(cutter.Cut);
            Assert.Equal(new[] { "Screw sketch", "Screw", "Bone thread" }, sw.Made.Select(n => n.Name));
        }

        [Theory]
        // At its end, and at its start, where it is put back the other way: as a ring, or as the whole circle of a page from before.
        [InlineData(Neck, 16.0, -1, true)]
        [InlineData(Neck, 16.0, -1, false)]
        [InlineData("pilot in front", 0.0, -1, true)]
        [InlineData("pilot in front", 0.0, -1, false)]
        public void Puts_a_neck_back_whichever_way_SolidWorks_pulls(string key, double step, int way, bool ring)
        {
            foreach (bool back in new[] { false, true })
            {
                var (sw, part) = (SolidWorksFor(key), Get(key, Flush(ring)));
                double to = step + way * part.Threads[0].Cut!.Ends.Single(e => e.Circle != null).Far;
                sw.PullsBack = back;
                var (cad, cutter) = Build(sw, part);
                Clean(sw, cad);
                Assert.Equal((Helix, ""), (Assert.Single(cutter.Tries).Way, cutter.Tries[0].Wrong));
                // From the step on, away from the thread. Nothing is left of the one that went the wrong way.
                var neck = Assert.Single(sw.Made, n => n.Neck != null);
                Assert.Equal(("Bone thread neck", Math.Round(Math.Min(step, to), 6), Math.Round(Math.Max(step, to), 6)), (neck.Name, Math.Round(neck.Neck!.From, 6), Math.Round(neck.Neck.To, 6)));
                Assert.Equal(back, Log(sw).Contains("right the other way round"));
            }
        }

        /// <summary>The partly threaded screw, bored right through.</summary>
        internal static MadeUpSolidWorks Hollow(double bore)
        {
            var sw = SolidWorksFor(Neck);
            var solid = sw.Round;
            sw.Round = (axis, p, r) => r < bore / 2 ? Array.Empty<(double, double)>() : solid(axis, p, r);
            return sw;
        }

        [Theory]
        // As wide as a bore can be behind this groove; and so narrow that half a percent of the thread would hide what fills it.
        [InlineData(1.8)]
        [InlineData(0.4)]
        public void Leaves_the_bore_of_a_hollow_screw_open_where_it_puts_the_neck_back(double bore)
        {
            double PutBack(MadeUpSolidWorks sw)
            {
                var (cad, cutter) = Build(sw, Get(Neck, Flush(ring: true)));
                Clean(sw, cad);
                Assert.Equal((Helix, ""), (Assert.Single(cutter.Tries).Way, cutter.Tries[0].Wrong));
                var neck = sw.Get("Bone thread neck");
                // From as wide as the neck to a little inside the bottom of the groove: what lies within stays as it is.
                Assert.Equal((1.3, 0.925), (Math.Round(neck.Neck!.Radius, 6), Math.Round(neck.Neck.Inner, 6)));
                Assert.False(neck.Neck.Holds(bore / 2));
                return neck.Adds!.Value.Volume;
            }
            // Just what the groove took of the neck, as in a screw with no bore.
            Assert.Equal(PutBack(SolidWorksFor(Neck)), PutBack(Hollow(bore)), 9);
        }

        [Fact]
        public void Has_the_ring_go_along_when_the_core_or_the_neck_gets_another_size()
        {
            foreach (var (size, value, wide, inner) in new[] { ("Core", 2.0, 2.6, 1.95), ("Shank width", 2.4, 2.4, 1.85) })
            {
                var sw = SolidWorksFor(Neck);
                var before = sw.Round;
                Clean(sw, Build(sw, Get(Neck, Flush(ring: true))).Cad);
                // Between the head and the step there is nothing further out than the neck by then.
                sw.Round = (axis, p, r) => r < wide / 2 || r >= 1.3 ? before(axis, p, r) : new[] { (-2.5, 0.0), (16, before(axis, p, r).Last().To) };
                SolidWorksCadTests.Change(sw, size, value);
                var neck = sw.Get("Bone thread neck");
                Assert.Equal((null, wide / 2, inner / 2), (neck.Fault, Math.Round(neck.Neck!.Radius, 6), Math.Round(neck.Neck.Inner, 6)));
            }
        }

        // Again: in a row, along a bend, on the other side

        [Fact]
        public void Repeats_a_thread_with_its_holes_and_cuts_it_anew_on_the_other_side()
        {
            var sw = SolidWorksFor(Rows);
            var (cad, cutter) = Build(sw, Get(Rows));
            Clean(sw, cad);
            Assert.Equal(new[] { ("Inserter thread", Helix), ("Inserters threads", Faces), ("Other side thread", Helix), ("Other side threads", Faces) }, cutter.Tries.Select(t => (t.Step, t.Way)));
            // A mirror image of the first would be left-handed.
            Assert.All(Cut(sw).SelectMany(n => n.Grooves), g => Assert.Equal(1, g.Coil.Hand));
            foreach (var row in new[] { "Inserters threads", "Other side threads" })
            {
                Assert.Equal(("LPattern", 3, 2), (sw.Get(row).GetTypeName2(), (int)sw.Get(row).With["count"], sw.Get(row).Grooves.Count));
                Assert.Contains(sw.Equations, e => Regex.IsMatch(e, $"^\"[^\"]+@{row}\" = \"Holes\""));
            }

            // Along a bend it is turned round the bend's own middle, evenly to both sides.
            sw = SolidWorksFor("along a bend");
            (cad, _) = Build(sw, Get("along a bend"));
            Clean(sw, cad);
            var bend = sw.Get("Along the bend threads");
            Assert.Equal((2, true, ("YZ", 0.0), ("XZ", -40.0)), ((int)bend.With["count"], (bool)bend.With["both"], Level(0), Level(1)));
            (string, double) Level(int i) { var p = ((MadeUpSolidWorks.Node)bend.With["round"]).Of[i]; return (p.Plane!.Name, Math.Round(p.Level, 6)); }
        }

        [Fact]
        public void Has_the_threads_of_a_ring_of_holes_go_along_with_them()
        {
            // Three tapped holes over a part of a circle, whose number and whose angle are sizes.
            void Ring(JToken s)
            {
                ((JArray)s["sizes"]!).Add(JObject.FromObject(new { name = "Spread", value = 180, unit = "deg" }));
                foreach (var list in new[] { "steps", "threads" })
                {
                    var all = (JArray)s[list]!;
                    foreach (var other in all.Where(t => ((string)t["name"]!).StartsWith("Other side")).ToList()) other.Remove();
                    var row = all.Last!;
                    (row["do"], row["axis"], row["angle"]) = ("repeat_circle", "Z", 180);
                    row["links"] = JObject.Parse("{ 'count': { 'name': 'Holes', 'equation': '\"Holes\"' }, 'angle': { 'name': 'Spread', 'equation': '\"Spread\"' } }");
                }
                // A quarter turn on, and another.
                (s["centres"]![2], s["threads"]![1]!["middle"]) = (new JArray(3, -6, 4), new JArray(3.0014, -6.0227, 4));
                foreach (var (x, y) in new[] { (-3, -9), (9, -3) })
                {
                    var line = s["round"]![0]!.DeepClone();
                    line["on"] = new JArray(x, y, 0);
                    ((JArray)s["round"]!).Add(line);
                }
            }
            var sw = SolidWorksFor(Rows, Ring);
            var (cad, cutter) = Build(sw, Get(Rows, Ring));
            Clean(sw, cad);
            Assert.Equal(new[] { "Inserter thread", "Inserters threads" }, cutter.Cut);
            void Are(params (double X, double Y)[] places)
            {
                foreach (var ring in new[] { "Inserters", "Inserters threads" })
                    Assert.Equal(places, sw.Get(ring).Moves.Select(move => move(new P3(-9, 3, 0))).Select(p => (Math.Round(p.X, 2), Math.Round(p.Y, 2))));
            }
            Are((-3, -9), (9, -3));
            SolidWorksCadTests.Change(sw, "Spread", 90);
            Are((-8.49, -4.24), (-3, -9));
            SolidWorksCadTests.Change(sw, "Holes", 2);
            Are((-3, -9));
        }

        [Fact]
        public void Tries_the_copied_faces_and_the_plain_pattern_and_holds_both_to_COALs_numbers()
        {
            // Its faces can't be copied: the plain pattern does it.
            var sw = SolidWorksFor(Rows);
            sw.Refuses.Add("copying the faces of a thread");
            var (cad, cutter) = Build(sw, Get(Rows));
            Clean(sw, cad);
            Assert.Contains((Pattern, ""), cutter.Tries.Select(t => (t.Way, t.Wrong)));

            // The plain one leaves a copy out and says nothing. It is never taken for right, and never keeps the other from being tried.
            sw = SolidWorksFor(Rows);
            sw.LeavesOneOut = true;
            (cad, cutter) = Build(sw, Get(Rows));
            Clean(sw, cad);
            Assert.Equal(4, cutter.Cut.Count);
            sw = SolidWorksFor(Rows);
            sw.LeavesOneOut = true;
            sw.Refuses.Add("copying the faces of a thread");
            (_, cutter) = Build(sw, Get(Rows));
            Assert.Equal(new[] { "SolidWorks made no pattern of it", "SolidWorks made no pattern of it", "it takes another amount", "it takes another amount" }, cutter.Tries.Where(t => t.Step == "Inserters threads").Select(t => t.Wrong));
            // The holes that are threaded stay so, and the copies are marked.
            Assert.Equal(new[] { "Inserter thread", "Other side thread" }, cutter.Cut);
            Assert.Equal(4, Marks(sw));
        }

        [Fact]
        public void Never_mirrors_a_thread()
        {
            var part = Get(Rows, s => ((JArray)s["threads"]!).Add(JObject.Parse("{ 'do': 'mirror', 'name': 'Wrong', 'of': ['Inserter thread'], 'plane': 'XZ', 'volume': -12.98, 'middle': [-9, -3, 4], 'marks': [{ 'at': [-9, -3, 8], 'edge': 3.3, 'width': 4, 'long': 8, 'words': 'M4 x 0.7' }] }")));
            var sw = SolidWorksFor(Rows);
            var (_, cutter) = Build(sw, part);
            Assert.DoesNotContain("Wrong", cutter.Cut);
            Assert.DoesNotContain(sw.Made, n => n.Name.StartsWith("Wrong") && n.GetTypeName2() == "MirrorPattern");
            Assert.Contains("“Wrong” is not cut: mirrored it would wind the other way", Log(sw));
        }

        // Marks

        [Fact]
        public void Marks_what_COAL_only_marks_beside_what_it_cuts()
        {
            var sw = SolidWorksFor("cut and marked");
            var (cad, cutter) = Build(sw, Get("cut and marked"));
            Clean(sw, cad);
            Assert.Equal("Outside", Assert.Single(cutter.Cut));
            Assert.Contains("“Inside hole thread” is not cut: COAL cut none here", Log(sw));
            var mark = Assert.Single(sw.Made, n => n.GetTypeName2() == "CosmeticThread");
            Assert.Equal(("Inside hole thread", "2.5 at 0, 0, 24", 3.0, 6.0, "M3 × 0.5"), (mark.Name, ((MadeUpSolidWorks.SomeEdge)mark.With["edge"]).Name, Math.Round((double)mark.With["diameter"], 6), Math.Round((double)mark.With["depth"], 6), (string)mark.With["note"]));
        }

        [Fact]
        public void Marks_a_thread_that_no_way_cuts_and_refuses_no_part_for_it()
        {
            var sw = SolidWorksFor(Bone).WithNoWay();
            var (cad, cutter) = Build(sw, Get(Bone));
            // The page says it: the answer names the threads that were cut, and this one is not among them.
            Assert.Empty(cad.Notes());
            Assert.Empty(cutter.Cut);
            Assert.Equal(Ways.Where(w => !w.OnlyTested).Select(w => w.Name), cutter.Tries.Select(t => t.Way));
            // The part and the mark, and nothing of what was tried.
            Assert.Equal(new[] { "Shaft sketch", "Shaft", "Head level", "Head sketch", "Head", "Tip", "Bone thread" }, sw.Made.Select(n => n.Name));
            Assert.Equal(("CosmeticThread", 3.0, 11.4, "Ø4.50 × 1.75 PITCH, CORE Ø3.00"), (sw.Get("Bone thread").GetTypeName2(), Math.Round((double)sw.Get("Bone thread").With["diameter"], 6), Math.Round((double)sw.Get("Bone thread").With["depth"], 6), (string)sw.Get("Bone thread").With["note"]));

            // Where it takes no mark either, only the designer can put one there.
            sw = SolidWorksFor(Bone).WithNoWay();
            sw.Refuses.Add("InsertCosmeticThread3");
            (cad, _) = Build(sw, Get(Bone));
            Assert.Equal("“Bone thread”: SolidWorks put no thread mark here. Add it by hand: Ø4.50 × 1.75 PITCH, CORE Ø3.00, 11.4 mm.", Assert.Single(cad.Notes()));
        }

        [Fact]
        public void Puts_a_mark_only_on_the_edge_where_its_thread_starts()
        {
            // The edge is gone, and there is another as wide: a mark there would be a thread that nobody asked for.
            var sw = SolidWorksFor(Rows).WithNoWay();
            sw.SomeEdges.RemoveAt(0);
            var (cad, _) = Build(sw, Get(Rows));
            Assert.Equal(5, Marks(sw));
            Assert.StartsWith("“Inserter thread”: SolidWorks put no thread mark here.", Assert.Single(cad.Notes()));
        }

        [Fact]
        public void Tries_no_way_twice_for_threads_that_are_alike()
        {
            var sw = SolidWorksFor(Rows).WithNoWay();
            var (_, cutter) = Build(sw, Get(Rows));
            Assert.All(cutter.Tries, t => Assert.Equal("Inserter thread", t.Step));
            Assert.Contains("“Other side thread”, 12.2 turns is not cut: no way was right for one like it", Log(sw));
            Assert.Contains("“Inserters threads” is not cut: what it repeats is not cut", Log(sw));
            Assert.Equal(6, Marks(sw));
        }

        [Fact]
        public void Marks_the_rest_when_the_threads_of_a_part_take_too_long()
        {
            var sw = SolidWorksFor(Turnbuckle);
            sw.Sweeps = _ => { Thread.Sleep(400); return true; };
            var (_, cutter) = Build(sw, Get(Turnbuckle), longest: TimeSpan.FromMilliseconds(400));
            Assert.Equal("Right thread", Assert.Single(cutter.Cut));
            Assert.Matches(@"“Left thread”, 8\.\d turns is not cut: the threads before it took \d\.\d minutes", Log(sw));
            Assert.Equal(1, Marks(sw));
            // The self-test waits for all of them.
            (_, cutter) = Build(SolidWorksFor(Turnbuckle), Get(Turnbuckle), everyWay: true, longest: TimeSpan.Zero);
            Assert.Equal(2, cutter.Cut.Count);
        }

        // The sizes

        [Theory, MemberData(nameof(Every))]
        public void Lets_every_number_of_a_thread_follow_the_sizes(string key)
        {
            foreach (var way in new[] { Helix, Twist })
            {
                var (sw, part) = (SolidWorksFor(key).Only(way), Get(key));
                Clean(sw, Build(sw, part).Cad);
                var own = sw.Made.Where(n => part.Threads.Any(t => n.Name.StartsWith(t.Name))).SelectMany(n => n.Dimensions.Select(d => $"{d.Name}@{n.Name}")).ToList();
                Assert.NotEmpty(own);
                // The whole circle that starts go evenly round is no size of theirs.
                Assert.DoesNotContain(own, d => !sw.Equations.Any(e => e.StartsWith($"\"{d}\" = ")) && !Regex.IsMatch(d, "^D2@.* starts$"));
                Assert.True(sw.CountsDegrees);
            }
        }

        [Fact]
        public void Moves_a_whole_thread_when_a_size_is_changed_and_cuts_it_as_seldom_as_it_can()
        {
            var sw = SolidWorksFor("two starts in a hole");
            Build(sw, Get("two starts in a hole"));
            // Two grooves, one of them as copied faces. Tied to its sizes one by one, all of it would be cut again for each.
            Assert.Equal(2, sw.TimesCut);
            void To(string size, double value) => sw.Equations[sw.Equations.FindIndex(e => e.StartsWith($"\"{size}\""))] = $"\"{size}\" = {value}";
            (string, double)[] was = Numbers();
            To("Along", 11);
            To("Aside", 4);
            To("Starts", 3);
            sw.Solve();
            // The planes that its line is found by, for the groove and for turning it; and how many there are.
            Assert.Equal(new[] { ("Hole thread plane", 4.0), ("Hole thread starts", 3.0), ("Hole thread starts level", 11.0), ("Hole thread starts level 2", 4.0) },
                Numbers().Except(was).OrderBy(n => n.Item1, StringComparer.Ordinal));
            (string, double)[] Numbers() => sw.Made.Where(n => n.Name is "Hole thread plane" or "Hole thread starts" || n.Name.StartsWith("Hole thread starts level")).Select(n => (n.Name, Math.Round(n.Dimensions[0].SystemValue * (n.Dimensions[0].Kind() == (int)swDimensionParamType_e.swDimensionParamTypeInteger ? 1 : 1000), 6))).ToArray();
        }

        /// <summary>Holds a note to be the one about the sizes that the bone screw's thread doesn't follow: these, and each once. Which comes first hangs on what is drawn first.</summary>
        private static void DoesNotFollow(IEnumerable<string> sizes, string note)
        {
            var says = Regex.Match(note, "^“Bone thread” doesn’t follow (.*) in Equations: change its numbers by hand too\\.$");
            Assert.True(says.Success, note);
            Assert.Equal(sizes.Select(s => $"“{s}”").OrderBy(s => s, StringComparer.Ordinal), says.Groups[1].Value.Split(", ").OrderBy(s => s, StringComparer.Ordinal));
        }

        [Fact]
        public void Tells_which_sizes_a_thread_does_not_follow()
        {
            var part = Get(Bone, s => s["threads"]![0]!["loose"] = new JArray("Shaft length", "Core"));
            var sw = SolidWorksFor(Bone);
            var (cad, _) = Build(sw, part);
            Assert.Equal("“Bone thread” doesn’t follow “Shaft length”, “Core” in Equations: change its numbers by hand too.", Assert.Single(cad.Notes()));

            // COAL has no formula for those, and SolidWorks doesn't take the one for how far its helix goes. The designer reads one sentence, with each size once.
            sw = SolidWorksFor(Bone);
            sw.Takes = e => !e.StartsWith("\"D3@Bone thread helix\" = ");
            (cad, _) = Build(sw, part);
            DoesNotFollow(new[] { "Shaft length", "Pitch", "Core" }, Assert.Single(cad.Notes()));

            // One that isn't in Equations at all is told for the whole part, and not again for the thread.
            sw = SolidWorksFor(Bone);
            sw.Takes = e => !e.StartsWith("\"Core\" = ");
            (cad, _) = Build(sw, part);
            Assert.Equal(2, cad.Notes().Count);
            Assert.Equal("These sizes are not in the part’s Equations: “Core”. Change their numbers by hand.", cad.Notes()[0]);
            // What else stands in a formula with it is there, and is not followed either.
            var cut = part.Threads[0].Cut!;
            var with = new[] { cut.Profile, cut.Circle, cut.Line }.SelectMany(s => s.Ties).Select(t => t.Equation).Concat(part.Threads[0].Links.Values.Select(l => l.Equation)).OfType<string>().Where(e => e.Contains("\"Core\""));
            var beside = with.SelectMany(e => Regex.Matches(e, "\"([^\"]+)\"").Select(m => m.Groups[1].Value)).Distinct().Where(name => name != "Core").ToList();
            Assert.Superset(new HashSet<string> { "Outside", "Pitch", "Crest", "Steep side", "Slanted side" }, beside.ToHashSet());
            DoesNotFollow(beside.Append("Shaft length").Distinct(), cad.Notes()[1]);
        }

        [Fact]
        public void Tells_of_a_number_that_SolidWorks_shows_nowhere_and_keeps_what_SolidWorks_only_warns_of()
        {
            var sw = SolidWorksFor(Bone);
            sw.Refuses.Add("the pitch of a helix as a number of it");
            sw.IsWarned = n => n.Name == "Bone thread";
            var (cad, cutter) = Build(sw, Get(Bone));
            Assert.Equal("Bone thread", Assert.Single(cutter.Cut));
            Assert.Equal("“Bone thread” doesn’t follow “Pitch” in Equations: change its numbers by hand too.", Assert.Single(cad.Notes()));
            // What it has instead is all there is to go by for us: which numbers SolidWorks shows of a helix only it can tell.
            Assert.Matches(@"\(SolidWorks shows no number of “Bone thread helix” that could follow ""Pitch""; what it has: D3 = 11\.9\d* mm\)", Log(sw));
            // The others follow all the same.
            Assert.Contains(sw.Equations, e => e.StartsWith("\"D3@Bone thread helix\" = "));
            Assert.Contains("“Bone thread”: swFeatureErrorUnknown, a warning", Assert.Single(cutter.Tries).Seen);
        }

        [Fact]
        public void Looks_once_more_when_a_thread_follows_the_sizes_and_lets_go_of_them_or_of_the_thread()
        {
            // A sketch that is broken only while it follows them: it is let go of, and the thread stays.
            var sw = SolidWorksFor(Bone);
            bool Follows() => sw.Equations.Any(e => e.Contains("@Bone thread sketch"));
            sw.IsBroken = n => n.Name == "Bone thread sketch" && Follows();
            var (cad, cutter) = Build(sw, Get(Bone));
            Assert.Equal("Bone thread", Assert.Single(cutter.Cut));
            // All that it is made from: every size of the screw but those of its tip and its head.
            DoesNotFollow(Get(Bone).Sizes.Select(s => s.Name).Except(new[] { "Tip bevel", "Head width", "Head height" }), Assert.Single(cad.Notes()));
            Assert.DoesNotContain(sw.Equations, e => e.Contains("@Bone thread"));
            Assert.Single(cutter.Tries);
            // The end of the self-test's log says it too: whether a thread follows the sizes is what it is asked for.
            Assert.Equal("“Bone thread”, tied to the sizes: SolidWorks marks “Bone thread sketch” as broken. It lets go of them", cutter.Table.Last());

            // One that stays broken goes, and the next way is tried.
            sw = SolidWorksFor(Bone);
            // Its sketch was loose too.
            sw.Refuses.UnionWith(new[] { "AddRadialDimension2", "FullyDefineSketch" });
            MadeUpSolidWorks.Node? broken = null;
            sw.IsBroken = n =>
            {
                if (broken == null && n.Name == "Bone thread sketch" && Follows()) { broken = n; sw.Refuses.Clear(); }
                return n == broken;
            };
            (cad, cutter) = Build(sw, Get(Bone));
            Assert.Equal(new[] { Helix, Newer }, cutter.Tries.Select(t => t.Way));
            Assert.Contains("“Bone thread” sketch: SolidWorks could not hold the rest of it", Log(sw));
            // The one that stays is tied down and follows all of them: what was said of the one that went is no word about this one.
            Clean(sw, cad);
            Assert.Equal(Newer, cutter.RightWay);
            Assert.Contains("“Bone thread” stays wrong: SolidWorks marks “Bone thread sketch” as broken. It is taken away", Log(sw));
            Assert.Equal(new[] { "“Bone thread” along a helix: right", "“Bone thread”, tied to the sizes: SolidWorks marks “Bone thread sketch” as broken", "“Bone thread” stays wrong: SolidWorks marks “Bone thread sketch” as broken", "“Bone thread” along a helix, by the newer call: right" },
                cutter.Table.Select(l => l.Split('.')[0]));
            Assert.Single(sw.Made, n => n.Name.StartsWith("Bone thread sketch"));
        }

        [Fact]
        public void Forgets_what_was_said_of_a_way_that_went_whatever_signs_are_in_its_name()
        {
            // In SolidWorks' tree it is called “Bone thread 0·7”.
            const string Name = "Bone thread 0.7";
            var sw = SolidWorksFor(Bone);
            sw.Refuses.UnionWith(new[] { "AddRadialDimension2", "FullyDefineSketch" });
            MadeUpSolidWorks.Node? broken = null;
            sw.IsBroken = n =>
            {
                if (broken == null && n.Name == "Bone thread 0·7 sketch" && sw.Equations.Any(e => e.Contains($"@{n.Name}"))) { broken = n; sw.Refuses.Clear(); }
                return n == broken;
            };
            var (cad, cutter) = Build(sw, Get(Bone, s => s["threads"]![0]!["name"] = Name));
            Assert.Equal((Name, 2), (Assert.Single(cutter.Cut), cutter.Tries.Count));
            // The first way had a loose sketch and let go of its sizes. The one that stays has neither.
            Clean(sw, cad);
            Assert.Equal(new[] { "start", "circle", "helix", "sketch" }.Select(w => $"Bone thread 0·7 {w}").Append("Bone thread 0·7"), cutter.MadeOf);
        }

        // What a way that failed leaves behind

        [Fact]
        public void Leaves_nothing_behind_of_a_sketch_that_failed_while_it_was_drawn()
        {
            var (sw, clean) = (SolidWorksFor(Bone), SolidWorksFor(Bone));
            sw.ArcsToRefuse = 1;
            var (cad, cutter) = Build(sw, Get(Bone));
            Build(clean, Get(Bone));
            Clean(sw, cad);
            Assert.Equal("“Bone thread”: SolidWorks drew no arc in the sketch.", cutter.Tries[0].Wrong);
            Assert.Equal(clean.Made.Select(n => n.Name), sw.Made.Select(n => n.Name));
            Assert.Null(sw.Open);
        }

        [Fact]
        public void Closes_a_sketch_that_a_call_failed_in()
        {
            var sw = SolidWorksFor(Bone);
            sw.Refuses.UnionWith(new[] { "a helix of a sketch that is picked", "InsertHelix, with an error" });
            var (cad, cutter) = Build(sw, Get(Bone));
            Clean(sw, cad);
            Assert.Equal(("The server threw an exception.", Twist, ""), (cutter.Tries[0].Wrong, cutter.Tries.Last().Way, cutter.Tries.Last().Wrong));
            Assert.Null(sw.Open);
        }

        [Fact]
        public void Says_what_SolidWorks_does_not_take_away_again()
        {
            var sw = SolidWorksFor(Bone).WithNoWay();
            sw.Stays = n => n.Name == "Bone thread start";
            var (cad, _) = Build(sw, Get(Bone));
            const string Left = "SolidWorks did not take “Bone thread start” away again. Delete it by hand.";
            Assert.Equal(Left, Assert.Single(cad.Notes()));
            // Where it fails with an error all the others go too.
            sw = SolidWorksFor(Bone).WithNoWay();
            sw.Stays = n => n.Name == "Bone thread start" ? throw new COMException("The server threw an exception.") : false;
            (cad, _) = Build(sw, Get(Bone));
            Assert.Equal(Left, Assert.Single(cad.Notes()));
            Assert.Equal(new[] { "Bone thread start", "Bone thread" }, sw.Made.Select(n => n.Name).Where(n => n.StartsWith("Bone thread")));
        }

        internal static ThreadWay Named(string name, Action<ThreadWay>? with = null)
        {
            var way = new ThreadWay { Name = name, Goes = "helix", ToFaces = true };
            with?.Invoke(way);
            return way;
        }

        // The order

        [Fact]
        public void Starts_with_the_way_that_was_right_last()
        {
            var sw = SolidWorksFor(Turnbuckle).Only(Twist);
            var (_, cutter) = Build(sw, Get(Turnbuckle));
            // Within the part too: the second thread does not go through the ways that this SolidWorks doesn't take.
            Assert.Equal(new[] { 5, 1 }, cutter.Tries.GroupBy(t => t.Step).Select(g => g.Count()));
            Assert.Equal(Twist, cutter.RightWay);
            (_, cutter) = Build(SolidWorksFor(Bone).Only(Twist), Get(Bone), first: Twist);
            Assert.Equal(Twist, Assert.Single(cutter.Tries).Way);
        }

        [Fact]
        public void Takes_the_ways_and_their_order_from_COAL()
        {
            var (sw, ways) = (SolidWorksFor(Bone), new[] { Named("with the least twist", w => (w.Align, w.Call) = (10, "newer")), Named("as COAL says next") });
            sw.Sweeps = a => a.Align == 0;
            var (_, cutter) = Build(sw, Get(Bone, ways: ways));
            Assert.Equal(new[] { ("with the least twist", "SolidWorks made nothing"), ("as COAL says next", "") }, cutter.Tries.Select(t => (t.Way, t.Wrong)));
            Assert.Contains("“Bone thread” with the least twist (newer call, to the end faces, path alignment 10)…", Log(sw));
        }

        // The self-test

        [Fact]
        public void Tries_every_way_when_it_is_asked_to_and_keeps_the_first_that_is_right()
        {
            var sw = SolidWorksFor(Blind);
            sw.Sweeps = a => a.Goes == "line" || a.Body;
            var (cad, cutter) = Build(sw, Get(Blind), everyWay: true);
            Clean(sw, cad);
            const string Nothing = "SolidWorks made nothing";
            Assert.Equal(new[]
            {
                (Helix, Nothing), (Newer, Nothing), (NotToFaces, Nothing), (Helix + ", with minimum twist", Nothing), (Twist, ""), (Twist + " the other way", "it winds the other way"),
                (Body, ""), (Twist + ", as a body that is taken away", ""), ("with SolidWorks’ own Thread", cutter.Tries[8].Wrong), (Twist + ", once more", ""),
            }, cutter.Tries.Select(t => (t.Way, t.Wrong)));
            Assert.Equal((Twist, "SweepCut"), (cutter.RightWay, sw.Get("Inserter thread").GetTypeName2()));
            Assert.Matches(@"“Inserter thread” along its line with a twist: right\. \d+\.\d s; 8\.6 turns, took 9\.\d+ mm3 of 9\.34 .*; 4 edges wind right-handed by 0\.7, as far from the line all along to 0, all at the corners", Log(sw));
        }

        [Fact]
        public void Tells_SolidWorks_own_thread_each_setting_once_it_counts()
        {
            // By its help some of them count only with another one: told before that they are passed over, and its thread would begin inside the part and be too short.
            foreach (var key in new[] { Blind, "cut and marked" })
            {
                var (sw, cut) = (SolidWorksFor(key), Get(key).Threads.First(t => t.Cut?.Standard != null).Cut!);
                var of = cut.Standard!;
                MadeUpSolidWorks.ToldThread? told = null;
                sw.WhenThreaded = t => told ??= t;
                Build(sw, Get(key), everyWay: true);
                double Mm(double metres) => Math.Round(metres * 1000, 6);
                Assert.Equal((true, true, true), (told!.Offset, told.ReverseOffset, told.MaintainThreadLength));
                Assert.Equal((Math.Round(Math.Abs(cut.From - new P3(of.At[0], of.At[1], of.At[2]).On(cut.Axis)), 6), Math.Round(of.Long, 6)), (Mm(told.OffsetDistance), Mm(told.BlindDepth)));
                Assert.Equal((of.Inside, of.Inside ? Math.Round(of.Core, 6) : 0), (told.DiameterOverride, Mm(told.Diameter)));
            }
        }

        [Fact]
        public void Keeps_no_way_that_is_only_there_to_be_tested()
        {
            // Right through a plate SolidWorks' own Thread comes out right. A designer's part would have a mark all the same, and so has this one.
            var sw = SolidWorksFor(Rows).WithNoWay();
            var (_, cutter) = Build(sw, Get(Rows), everyWay: true);
            Assert.Contains(("with SolidWorks’ own Thread", ""), cutter.Tries.Select(t => (t.Way, t.Wrong)));
            Assert.Empty(cutter.Cut);
            Assert.Equal(6, Marks(sw));
            (_, cutter) = Build(SolidWorksFor(Rows), Get(Rows));
            Assert.DoesNotContain(cutter.Tries, t => t.Way == "with SolidWorks’ own Thread");
        }

        [Fact]
        public void Tries_both_kinds_of_pattern_in_the_self_test_and_every_way_once_for_threads_alike()
        {
            var sw = SolidWorksFor(Rows);
            var (cad, cutter) = Build(sw, Get(Rows), everyWay: true);
            Clean(sw, cad);
            foreach (var row in new[] { "Inserters threads", "Other side threads" })
                Assert.Equal(new[] { (Faces, ""), (Faces + ", the other way round", "no"), (Pattern, ""), (Pattern + ", the other way round", "no"), (Faces + ", once more", "") },
                    cutter.Tries.Where(t => t.Step == row).Select(t => (t.Way, t.Wrong == "" ? "" : "no")));
            Assert.Equal((10, 1), (cutter.Tries.Count(t => t.Step == "Inserter thread"), cutter.Tries.Count(t => t.Step == "Other side thread")));
        }
    }

    /// <summary>
    /// What is written on the disk while a thread is cut, and while the person's options are other ones. Every test that cuts a
    /// thread writes there. These read that by themselves, and change it: so nothing else runs meanwhile.
    /// </summary>
    [Collection(Alone)]
    public class TryingTests
    {
        internal const string Alone = "alone";
        private const string Bone = "bone screw", Blind = "blind hole";
        private static readonly string Note = Path.Combine(Path.GetDirectoryName(Files.LogFile)!, "thread-ways.txt");
        /// <summary>With nothing under way there is no such file.</summary>
        private static string[] Written(string file) => File.Exists(file) ? File.ReadAllLines(file) : Array.Empty<string>();

        /// <summary>What stands on the disk while this part is tried in these ways, for one after the other of its tries.</summary>
        private static List<string> WrittenFor(string key, params ThreadWay[] ways)
        {
            var (sw, seen) = (SolidWorksFor(key), new List<string>());
            sw.Sweeps = _ => { seen.AddRange(Written(Note).Where(l => l.EndsWith(ways[0].Name))); return true; };
            Build(sw, Get(key, ways: ways));
            // It came back, so it is gone again.
            Assert.DoesNotContain(Written(Note), l => l.EndsWith(ways[0].Name));
            return seen;
        }
        /// <summary>SolidWorks was ended in the middle of each of these, and started again.</summary>
        private static void AfterHangs(IEnumerable<string> written, Action then)
        {
            var left = written.Select(l => Regex.Replace(l, @"^\S+", "another-start")).ToList();
            File.AppendAllLines(Note, left);
            try
            {
                then();
                // For good: it would hang the next time too.
                Assert.All(left, l => Assert.Contains(l, Written(Note)));
            }
            finally { File.WriteAllLines(Note, Written(Note).Except(left)); }
        }

        [Fact]
        public void Never_tries_a_thread_again_that_SolidWorks_did_not_come_back_from_and_keeps_the_way_for_all_others()
        {
            var ways = new[] { ThreadTests.Named("a way that hung once"), ThreadTests.Named("a way that comes back") };
            AfterHangs(WrittenFor(Bone, ways).Take(1), () =>
            {
                var sw = SolidWorksFor(Bone);
                var (cad, cutter) = Build(sw, Get(Bone, ways: ways));
                // Not in the next way either: that asks for the same helix and the same outline.
                Assert.Equal((0, 0, 1), (cutter.Tries.Count, cutter.Cut.Count, ThreadTests.Marks(sw)));
                Assert.Equal("SolidWorks stopped answering once while it cut a thread like “Bone thread”, so COAL doesn’t try that here again. Please tell us.", Assert.Single(cad.Notes()));
                Assert.Contains("“Bone thread”, 6.8 turns is not cut: SolidWorks never came back from one like it before, a way that hung once", Log(sw));
                // The page is told which: under its note stood that building the part again could help.
                var answer = JObject.FromObject(new Actions(SolidWorksFor(Bone).App).Build("One", Guid.NewGuid().ToString(), 1, Get(Bone, ways: ways), (_, _, _) => Task.CompletedTask).GetAwaiter().GetResult());
                Assert.Equal(("Bone thread", 0), ((string)Assert.Single(answer["untried"]!)!, answer["threads"]!.Count()));

                // One odd screw takes no way from any other thread, nor from itself once its numbers are others.
                foreach (var part in new[] { Get(Blind, ways: ways), Get("long screw", ways: ways) })
                {
                    var (others, other) = Build(SolidWorksFor(part.Threads[0].Name == "Bone thread" ? "long screw" : Blind), part);
                    Assert.Equal(("a way that hung once", ""), (Assert.Single(other.Tries).Way, other.Tries[0].Wrong));
                    Assert.Empty(others.Notes());
                }
            });
        }

        /// <summary>Another SolidWorks that is running, and how it calls itself on the disk.</summary>
        private static (Process Is, string Name) Another()
        {
            var one = Process.Start(new ProcessStartInfo("sleep", "120") { UseShellExecute = false })!;
            return (one, $"{one.Id}-{one.StartTime.ToFileTimeUtc()}");
        }

        [Fact]
        public void Tries_no_thread_that_another_SolidWorks_is_still_at()
        {
            // That one may be standing still at it, and nobody has ended it yet. They start a second one, and build the same part.
            var ways = new[] { ThreadTests.Named("a way that takes its time") };
            var (other, name) = Another();
            var line = Regex.Replace(Assert.Single(WrittenFor(Bone, ways)), @"^\S+", name);
            File.AppendAllLines(Note, new[] { line });
            try { Assert.Empty(Build(SolidWorksFor(Bone), Get(Bone, ways: ways)).Cutter.Cut); }
            finally
            {
                other.Kill();
                File.WriteAllLines(Note, Written(Note).Where(l => l != line));
            }
        }

        [Fact]
        public void Takes_its_line_out_though_another_program_holds_the_file_for_a_moment()
        {
            // One that looks for viruses does that. The line stayed, and at the next start that thread counted as one that SolidWorks never came back from: it was never cut again.
            var sw = SolidWorksFor(Bone);
            string[] seen = Array.Empty<string>();
            var ways = new[] { ThreadTests.Named("a way while somebody looks") };
            sw.Sweeps = _ =>
            {
                seen = Written(Note);
                var held = new FileStream(Note, FileMode.Open, FileAccess.ReadWrite, FileShare.None);
                new Thread(() => { Thread.Sleep(60); held.Dispose(); }).Start();
                return false;
            };
            Build(sw, Get(Bone, ways: ways));
            Assert.Contains(seen, l => l.EndsWith(ways[0].Name));
            Assert.DoesNotContain(Written(Note), l => l.EndsWith(ways[0].Name));
        }

        private static readonly string Options = Path.Combine(Path.GetDirectoryName(Files.LogFile)!, "options.txt");

        [Theory]
        // Each of the calls that the person's options are asked and set by, and the two for SolidWorks' box in the part itself.
        [InlineData("SldWorks.GetUserPreferenceToggle")]
        [InlineData("SldWorks.SetUserPreferenceToggle")]
        [InlineData("SldWorks.GetUserPreferenceIntegerValue")]
        [InlineData("SldWorks.SetUserPreferenceIntegerValue")]
        [InlineData("ModelDoc2.get_ShowFeatureErrorDialog")]
        [InlineData("ModelDoc2.set_ShowFeatureErrorDialog")]
        public async Task Leaves_none_of_the_persons_options_changed_when_the_last_of_them_fails(string call)
        {
            // The others were other ones by then, and nobody was there yet who would put them back: until SolidWorks was started again it asked no value for a new dimension, and showed no errors.
            static string Choices(MadeUpSolidWorks sw) => string.Join(" ", sw.Toggles.Select(t => $"{t.Key}:{t.Value}").Concat(sw.Numbers.Select(n => $"{n.Key}:{n.Value}"))) + sw.ShowsErrors;
            foreach (int from in new[] { 1, 3 })
            {
                var (sw, asked) = (SolidWorksFor(Bone), 0);
                string own = Choices(sw);
                // It fails from the first time on, or from the third; once the part is built it works again, for it may also fail only once.
                bool isBuilding = true;
                sw.Bar.WhenStarts = _ => isBuilding = false;
                using (MadeUp.Answers(c => c == call && isBuilding && ++asked >= from ? Answer.Error : Answer.Right))
                    await new Actions(sw.App).Build("One", Guid.NewGuid().ToString(), 1, Get(Bone), (_, _, _) => Task.CompletedTask);
                Assert.Equal((own, false), (Choices(sw), File.Exists(Options)));
            }
        }

        [Fact]
        public void Puts_back_what_is_changed_by_then_when_setting_up_breaks_off_for_any_other_reason()
        {
            var sw = SolidWorksFor(Bone);
            var (own, numbers) = (new Dictionary<int, bool>(sw.Toggles), new Dictionary<int, int>(sw.Numbers));
            using (MadeUp.Answers("ModelDoc2.set_ShowFeatureErrorDialog", Answer.Error))
                Assert.Throws<InvalidOperationException>(() => new Unasked(sw.App, sw.Part, new Comfort(_ => throw new InvalidOperationException("nothing can be said any more"))));
            Assert.Equal(own, sw.Toggles);
            Assert.Equal(numbers, sw.Numbers);
            Assert.False(File.Exists(Options));
        }

        [Fact]
        public async Task Gives_the_person_their_options_back_when_SolidWorks_was_ended_while_they_were_other_ones()
        {
            // SolidWorks keeps them from one start to the next: no box would open any more for the number of a dimension of their own, and nobody would say why.
            static string Choices(MadeUpSolidWorks sw) => string.Join(" ", sw.Toggles.Select(t => $"{t.Key}:{t.Value}").Concat(sw.Numbers.Select(n => $"{n.Key}:{n.Value}")));
            var sw = SolidWorksFor(Bone);
            string own = Choices(sw);
            (Dictionary<int, bool> Toggles, Dictionary<int, int> Numbers, string[] Lines)? hung = null;
            sw.Sweeps = _ => { hung ??= (new Dictionary<int, bool>(sw.Toggles), new Dictionary<int, int>(sw.Numbers), Written(Options)); return true; };
            await new Actions(sw.App).Build("One", Guid.NewGuid().ToString(), 1, Get(Bone), (_, _, _) => Task.CompletedTask);
            Assert.Equal((own, false), (Choices(sw), File.Exists(Options)));
            var (toggles, numbers, lines) = hung!.Value;
            Assert.Equal(5, lines.Length);

            // It is ended in that sweep, and started again.
            MadeUpSolidWorks Started(string left, Action<MadeUpSolidWorks>? before = null)
            {
                File.WriteAllLines(Options, lines.Select(l => Regex.Replace(l, @"^\S+", left)));
                var next = SolidWorksFor(Bone);
                foreach (var (which, on) in toggles) next.Toggles[which] = on;
                foreach (var (which, to) in numbers) next.Numbers[which] = to;
                Assert.NotEqual(own, Choices(next));
                before?.Invoke(next);
                _ = new Actions(next.App);
                return next;
            }
            try
            {
                Assert.Equal((own, false), (Choices(Started("another-start")), File.Exists(Options)));
                // What they have changed themselves since is their own choice.
                Assert.True(Started("another-start", next => next.Toggles[101] = false).Toggles[10]);
                const int AtAnError = (int)swUserPreferenceIntegerValue_e.swRebuildErrorAction, Asks = (int)swStopContinuePrompt_e.swContinueResponse_Prompt;
                Assert.Equal(Asks, Started("another-start", next => next.Numbers[AtAnError] = Asks).Numbers[AtAnError]);
                // A second SolidWorks that is started while the first one builds has them as that left them, too. The first still needs what is written.
                var (other, name) = Another();
                try
                {
                    Assert.Equal((own, true), (Choices(Started(name)), File.Exists(Options)));
                }
                finally { other.Kill(); }
                other.WaitForExit();
                _ = new Actions(SolidWorksFor(Bone).App);
                Assert.False(File.Exists(Options));
            }
            finally { File.Delete(Options); }
        }
    }

    [CollectionDefinition(TryingTests.Alone, DisableParallelization = true)]
    public sealed class Alone { }
}
