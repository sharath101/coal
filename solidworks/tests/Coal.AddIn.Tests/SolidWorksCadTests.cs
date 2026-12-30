using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using Coal.Design;
using Newtonsoft.Json.Linq;
using SolidWorks.Interop.swconst;
using Xunit;

namespace Coal.AddIn.Tests
{
    /// <summary>
    /// The add-in's own calls, run against a made-up SolidWorks that is stricter than the real one
    /// (MadeUpSolidWorks.cs). The parts are COAL's made-up samples.
    /// </summary>
    public class SolidWorksCadTests
    {
        internal sealed record Sample(string Key, PartToBuild Part);

        internal static readonly IReadOnlyList<Sample> Samples = JArray.Parse(File.ReadAllText("samples.json")).Select(s => new Sample(
            (string)s["key"]!, new PartToBuild(Bridge.Steps(s["steps"]), s["volumes"]!.ToObject<double[]>()!, s["centres"]!.ToObject<double[]?[]>()!, s["sizes"]!.ToObject<SizeValue[]>()!))).ToList();
        public static TheoryData<string> Keys { get { var d = new TheoryData<string>(); foreach (var s in Samples) d.Add(s.Key); return d; } }
        internal static PartToBuild Get(string key) => Samples.Single(s => s.Key == key).Part;

        /// <summary>A SolidWorks in which each step of this part does what it should.</summary>
        internal static MadeUpSolidWorks SolidWorksFor(PartToBuild part)
        {
            var sw = new MadeUpSolidWorks();
            sw.Effect = n => !n.Shapes || n.Step < 0 ? 0 : part.Volumes[n.Step] / sw.Tree.Count(m => m.Shapes && m.Step == n.Step);
            sw.Where = n => n.Step >= 0 && part.Centres[n.Step] is double[] c ? new P3(c[0], c[1], c[2]) : default;
            // Edges for the roundings and the threads: round ones of every width the samples ask for.
            var any = new MadeUpSolidWorks.SomeEdge(sw, "any", 4.5, default).Proxy;
            sw.SomeEdges.Add(any);
            foreach (var (diameter, x) in new[] { (6.0, 29.5), (6.0, 3.0), (2.5, 0.0), (2.5, 8.0) })
                sw.SomeEdges.Add(new MadeUpSolidWorks.SomeEdge(sw, $"{diameter} at {x}", diameter, new P3(x, 0, 0)).Proxy);
            foreach (var end in new[] { new P3(5, 0, 0), new P3(0, 5, 0), new P3(0, 0, 5) })
                sw.SomeEdges.Add(new MadeUpSolidWorks.SomeEdge(sw, $"straight to {end}", 0, default, end).Proxy);
            foreach (int axis in new[] { 0, 1, 2 })
                foreach (int way in new[] { 1, -1 })
                {
                    var normal = new double[3];
                    normal[axis] = way;
                    sw.Faces.Add(new MadeUpSolidWorks.FlatFace(normal, any).Proxy);
                }
            return sw;
        }

        private static SolidWorksCad Build(MadeUpSolidWorks sw, PartToBuild part)
        {
            var cad = new SolidWorksCad(sw.App, sw.Part, words =>
            {
                sw.Said.Add(words);
                var step = Regex.Match(words, @"^Step (\d+) of");
                if (step.Success) sw.Step = int.Parse(step.Groups[1].Value) - 1;
            }, part.Sizes);
            new PartBuilder(cad).Build(part.Steps, part.Volumes, part.Centres);
            return cad;
        }

        private static string Log(MadeUpSolidWorks sw) => string.Join("\n", sw.Said);

        [Theory, MemberData(nameof(Keys))]
        public void Ties_every_sketch_down_by_COALs_plan_and_nothing_else(string key)
        {
            var part = Get(key);
            var sw = SolidWorksFor(part);
            var cad = Build(sw, part);

            var sketches = sw.Made.OfType<MadeUpSolidWorks.SketchNode>().ToList();
            Assert.NotEmpty(sketches);
            foreach (var sketch in sketches)
            {
                Assert.False(sketch.HeldBySolidWorks, $"“{sketch.Name}” was left to SolidWorks\n{Log(sw)}");
                Assert.Equal((int)swConstrainedStatus_e.swFullyConstrained, sketch.GetConstrainedStatus());
            }
            var plans = part.Steps.SelectMany(s => new[] { s.Sketch, s.Top }).Where(p => p != null).ToList();
            Assert.Equal(plans.Count, sketches.Count);
            Assert.Equal(plans.Sum(p => p!.Ties.Count(t => t.Value == 0)), sketches.Sum(s => s.Relations.Count));
            Assert.Equal(plans.Sum(p => p!.Ties.Count(t => t.Value != 0)), sketches.Sum(s => s.Dimensions.Count));
            Assert.Empty(cad.Notes());
            // The person's own choices are back, and what was only made to build with is out of sight.
            Assert.Equal((true, true, false), (sw.Toggles[10], sw.Toggles[100], sw.Toggles[101]));
            Assert.All(sw.Made.Where(n => n.GetTypeName2() is "RefPlane" or "RefAxis"), n => Assert.True(n.Hidden, n.Name));
        }

        [Theory, MemberData(nameof(Keys))]
        public void Lets_every_number_follow_the_sizes(string key)
        {
            var part = Get(key);
            var sw = SolidWorksFor(part);
            Build(sw, part);

            // Every size is a variable of the part, and every measure of every sketch follows one: the
            // made-up SolidWorks refused any equation that did not give the number that was there.
            foreach (var size in part.Sizes) Assert.Contains(sw.Equations, e => e.StartsWith($"\"{size.Name}\" = "));
            var measures = sw.Made.OfType<MadeUpSolidWorks.SketchNode>().SelectMany(s => s.Dimensions).ToList();
            Assert.All(measures, d => Assert.Contains(sw.Equations, e => e.StartsWith($"\"{d.Name}@{d.Owner.Name}\" = ")));
            // And the numbers of the features themselves: depths, roundings, how many and how far apart.
            int linked = part.Steps.Sum(s => s.Links.Count);
            int followed = sw.Equations.Count - part.Sizes.Count - measures.Count;
            Assert.True(followed >= linked * 0.8, $"only {followed} of {linked} follow:\n{string.Join("\n", sw.Equations)}\n{Log(sw)}");
        }

        [Fact]
        public void Moves_the_part_when_a_size_is_changed()
        {
            var part = Get("plate");
            var sw = SolidWorksFor(part);
            Build(sw, part);
            var length = sw.SketchOf(part.Steps[0].Name).Dimensions.Single(d => d.Name == "Length");
            Assert.Equal(0.060, length.SystemValue, 9);
            sw.Equations[sw.Equations.FindIndex(e => e.StartsWith("\"Length\""))] = "\"Length\" = 66";
            sw.Solve();
            Assert.Equal(0.066, length.SystemValue, 9);
        }

        [Fact]
        public void Counts_in_the_parts_own_units()
        {
            var part = Get("sunk-plate");
            var sw = SolidWorksFor(part);
            sw.Unit = swLengthUnit_e.swINCHES;
            Assert.Empty(Build(sw, part).Notes());
            var length = part.Sizes.First(s => s.Unit == "mm");
            Assert.Contains(sw.Equations, e => e.StartsWith($"\"{length.Name}\" = {(length.Value / 25.4).ToString("0.####", System.Globalization.CultureInfo.InvariantCulture)}"));

            // Where the units aren't known, the part is right and says that its sizes don't drive it.
            sw = SolidWorksFor(part);
            sw.Unit = swLengthUnit_e.swFEETINCHES;
            Assert.Contains("not in the part’s Equations", Assert.Single(Build(sw, part).Notes()));
        }

        [Fact]
        public void Repeats_as_a_designer_does()
        {
            var sw = SolidWorksFor(Get("plate"));
            Build(sw, Get("plate"));
            var row = sw.Get("Hole row");
            Assert.Equal(("LPattern", "Right Plane", 4, 0.012, false),
                (row.GetTypeName2(), ((MadeUpSolidWorks.Node)row.With["along"]).Name, (int)row.With["count"], (double)row.With["spacing"], (bool)row.With["flipped"]));

            sw = SolidWorksFor(Get("knob"));
            Build(sw, Get("knob"));
            var rim = sw.Get("Rim");
            Assert.Equal(("CirPattern", true, false), (rim.GetTypeName2(), (bool)rim.With["equal"], (bool)rim.With["both"]));

            // Teeth along a bend: evenly to both sides of the one in the middle, round the bend's own middle.
            sw = SolidWorksFor(Get("curved-cage"));
            Build(sw, Get("curved-cage"));
            var teeth = sw.Get("Teeth");
            Assert.Equal((5, true, false), ((int)teeth.With["count"], (bool)teeth.With["both"], (bool)teeth.With["equal"]));
            Assert.Equal(2.0 / 20, (double)teeth.With["angle"], 6);
            var planes = ((MadeUpSolidWorks.Node)teeth.With["round"]).Of;
            Assert.Equal(new[] { ("YZ", 0.0), ("XY", 20.0) }, planes.Select(p => (p.Plane!.Name, Math.Round(p.Level, 6))));
        }

        [Theory]
        [InlineData("row", "FeatureLinearPattern5", "Right Plane")]
        [InlineData("a plane as a direction", "row", "Hole row axis")]
        public void Tries_another_way_of_the_same_pattern(string refused, string call, string along)
        {
            var sw = SolidWorksFor(Get("plate"));
            sw.Refuses.Add(refused);
            Assert.Empty(Build(sw, Get("plate")).Notes());
            Assert.Equal((call, along), ((string)sw.Get("Hole row").With["call"], ((MadeUpSolidWorks.Node)sw.Get("Hole row").With["along"]).Name));
        }

        [Fact]
        public void Goes_round_a_bend_with_two_patterns_when_one_can_not_go_both_ways()
        {
            var part = Get("curved-cage");
            var sw = SolidWorksFor(part);
            sw.Refuses.Add("both ways");
            Build(sw, part);
            var halves = sw.Made.Where(n => n.Step == part.Steps.ToList().FindIndex(s => s.Name == "Teeth") && n.Shapes).ToList();
            Assert.Equal(new[] { (5, false), (5, true) }, halves.Select(n => ((int)n.With["count"], (bool)n.With["flipped"])));
            Assert.All(halves, n => Assert.Equal(0.1, (double)n.With["angle"], 6));
        }

        [Fact]
        public void Draws_the_copies_when_SolidWorks_makes_no_pattern_and_holds_them_too()
        {
            var part = Get("plate");
            var sw = SolidWorksFor(part);
            foreach (var way in new[] { "row", "FeatureLinearPattern5" }) sw.Refuses.Add(way);
            Assert.Empty(Build(sw, part).Notes());
            Assert.Equal("Cut", sw.Get("Hole row").GetTypeName2());
            var copies = sw.SketchOf("Hole row");
            Assert.Equal((3, true), (copies.Segments.Count, copies.HeldBySolidWorks));
            // Nothing of what was tried first is left behind.
            Assert.DoesNotContain(sw.Made, n => n.GetTypeName2() == "RefAxis");
        }

        [Fact]
        public void Says_which_sketch_is_still_loose()
        {
            var part = Get("plate");
            var sw = SolidWorksFor(part);
            foreach (var way in new[] { "row", "FeatureLinearPattern5", "FullyDefineSketch" }) sw.Refuses.Add(way);
            Assert.Equal("Some lines can still be dragged in the sketch of “Hole row”. Fully define it before you change it.", Assert.Single(Build(sw, part).Notes()));
        }

        [Fact]
        public void Lets_SolidWorks_hold_what_it_would_not_take_from_COAL()
        {
            var part = Get("plate");
            var sw = SolidWorksFor(part);
            sw.Refuses.Add("AddHorizontalDimension2");
            sw.Refuses.Add("AddAlongXDimension");
            Assert.Empty(Build(sw, part).Notes());
            Assert.True(sw.SketchOf(part.Steps[0].Name).HeldBySolidWorks);
            Assert.Contains("a tie was not taken: distance", Log(sw));

            // The other way of measuring the same thing is tried first.
            sw = SolidWorksFor(part);
            sw.Refuses.Add("AddHorizontalDimension2");
            Build(sw, part);
            Assert.False(sw.SketchOf(part.Steps[0].Name).HeldBySolidWorks);
        }

        [Fact]
        public void Draws_a_sketch_again_without_its_ties_when_a_line_moves()
        {
            var part = Get("plate");
            var sw = SolidWorksFor(part);
            bool moved = false;
            sw.WhenTied = (sketch, _) =>
            {
                if (moved || sketch.GetConstrainedStatus() != (int)swConstrainedStatus_e.swFullyConstrained) return;
                moved = true;
                sketch.Segments[0].A!.X += 1e-5;
            };
            Assert.Empty(Build(sw, part).Notes());
            Assert.Contains("a line moved", Log(sw));
            var again = Assert.Single(sw.Made.OfType<MadeUpSolidWorks.SketchNode>(), s => s.Step == 0);
            Assert.Equal((true, 0), (again.HeldBySolidWorks, again.Dimensions.Count));
        }

        [Fact]
        public void Draws_the_arcs_of_a_turned_outline_that_nothing_ties_down()
        {
            // As COAL sends one that it could not tie down: its lines and arcs, the axis first, and nothing to hold them.
            var sample = JArray.Parse(File.ReadAllText("samples.json")).Single(s => (string)s["key"]! == "ball-stud");
            foreach (var step in sample["steps"]!) (step["sketch"]!["points"], step["sketch"]!["ties"]) = (new JArray(), new JArray());
            var part = new PartToBuild(Bridge.Steps(sample["steps"]), Get("ball-stud").Volumes, Get("ball-stud").Centres, Get("ball-stud").Sizes);
            var sw = SolidWorksFor(part);
            Assert.Empty(Build(sw, part).Notes());
            foreach (var step in part.Steps)
            {
                var sketch = sw.SketchOf(step.Name);
                Assert.Equal(step.Sketch!.Pieces.Select(p => p.Arc != null), sketch.Segments.Select(s => s.IsArc));
                Assert.True(sketch.Segments[0].Construction);
                Assert.True(sketch.HeldBySolidWorks);
            }
        }

        [Theory]
        [InlineData(true, false, false)]
        [InlineData(false, true, false)]
        [InlineData(false, false, true)]
        public void Ties_down_however_SolidWorks_names_the_origin_and_joins_ends(bool joins, bool otherLanguage, bool noMerge)
        {
            var part = Get("bracket");
            var sw = SolidWorksFor(part);
            sw.JoinsByItself = joins;
            if (otherLanguage) sw.Refuses.Add("Point1@Origin");
            if (noMerge) sw.Refuses.Add("sgMERGEPOINTS");
            Assert.Empty(Build(sw, part).Notes());
            Assert.All(sw.Made.OfType<MadeUpSolidWorks.SketchNode>(), s => Assert.False(s.HeldBySolidWorks, Log(sw)));
        }

        [Fact]
        public void Marks_threads_on_the_right_edges()
        {
            var part = Get("stud");
            var sw = SolidWorksFor(part);
            Assert.Empty(Build(sw, part).Notes());
            var marks = sw.Made.Where(n => n.GetTypeName2() == "CosmeticThread").ToList();
            // The shaft's from its far end, as wide as the bottom of the thread; the hole's as wide as the thread.
            Assert.Equal(new[] { ("6 at 29.5", 4.773, 18.0, "M6 x 1"), ("2.5 at 0", 3.0, 6.0, "M3 x 0.5") }, marks.Select(m =>
                (((MadeUpSolidWorks.SomeEdge)m.With["edge"]).Name, Math.Round((double)m.With["diameter"], 3), Math.Round((double)m.With["depth"], 3), (string)m.With["note"])));
        }

        [Fact]
        public void Takes_everything_back_when_a_later_step_fails()
        {
            var part = Get("plate");
            var sw = SolidWorksFor(part);
            var right = sw.Effect;
            sw.Effect = n => n.Shapes && n.Step == part.Steps.Count - 1 ? 0 : right(n);
            Assert.Throws<DesignException>(() => Build(sw, part));
            Assert.Empty(sw.Made);
        }
    }
}
