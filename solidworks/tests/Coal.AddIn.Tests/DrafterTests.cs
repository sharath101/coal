using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Coal.Design;
using Newtonsoft.Json.Linq;
using SolidWorks.Interop.swconst;
using Xunit;

namespace Coal.AddIn.Tests
{
    /// <summary>
    /// The add-in's own calls for a 2D drawing, on the made-up SolidWorks. The two drawings are worked
    /// out by COAL (drawings.json): of a round part with every kind of size, and of a plate.
    /// </summary>
    public class DrafterTests
    {
        private static readonly JArray All = JArray.Parse(File.ReadAllText("drawings.json"));
        internal static (MadeUpShape Shape, DrawingPlan Plan) Get(string key)
        {
            var d = All.Single(x => (string?)x["key"] == key);
            return (new MadeUpShape(d["shape"]!), Bridge.Plan(d["plan"]));
        }

        private readonly MadeUpSolidWorks sw = new();
        private readonly List<string> log = new();

        private (MadeUpDrawing Drawing, int Sizes, IReadOnlyList<string> Notes, DrawingPlan Plan) Draw(string key = "grip", bool everyWay = false)
        {
            var (shape, plan) = Get(key);
            sw.PartPath = "/made-up/part.SLDPRT";
            sw.Finish(shape);
            var (_, sizes, notes) = new Drafter(sw.App, sw.Part, plan, log.Add, everyWay).Make();
            return (sw.Drawings.Single(), sizes, notes, plan);
        }

        private static void IsAsPlanned(MadeUpDrawing drawing, DrawingPlan plan)
        {
            Assert.Equal((plan.Sheet.Width / 1000, plan.Sheet.Height / 1000, true), (drawing.Width, drawing.Height, drawing.Plain));
            Assert.Equal(plan.Views.Length, drawing.Views.Count);
            foreach (var (v, made) in plan.Views.Zip(drawing.Views))
            {
                // The middle of the part is where COAL has it, whatever SolidWorks counts as the middle of a view.
                var at = made.On(DrawnPick.Place(v.Middle));
                Assert.Equal(v.At[0] / 1000, at.A, 6);
                Assert.Equal(v.At[1] / 1000, at.B, 6);
                Assert.Equal(plan.Scale[0] / plan.Scale[1], made.ScaleDecimal, 9);
                Assert.True(v.Right.Zip(made.Right).All(p => Math.Abs(p.First - p.Second) < 1e-9), $"{v.Key} lies as planned");
                Assert.True(v.Up.Zip(made.Up).All(p => Math.Abs(p.First - p.Second) < 1e-9), $"{v.Key} is the right way up");
            }
        }

        [Fact]
        public void Draws_a_round_part_as_COAL_planned_it()
        {
            var (drawing, sizes, notes, plan) = Draw();
            Assert.Empty(notes);
            Assert.Equal(plan.Sizes.Length, sizes);
            IsAsPlanned(drawing, plan);
            Assert.Equal(new[] { "named", "beside", "cut" }, drawing.Views.Select(v => v.Kind));
            foreach (var (size, shown) in plan.Sizes.Zip(drawing.Sizes))
            {
                Assert.Equal(size.Value / 1000, shown.Reads, 9);
                Assert.Equal((size.Ways[0].At[0] / 1000, size.Ways[0].At[1] / 1000), (shown.X, shown.Y));
                Assert.Equal((size.Count > 1 ? $"{size.Count} × " : "") + (size.What == "diameter" ? "<MOD-DIAM>" : ""), shown.Before);
            }
            // Each of them went on by the first way there is: nothing had to be tried twice.
            Assert.Equal(plan.Sizes.Length, log.Count(l => l.Contains(" view by ")));
            Assert.All(log.Where(l => l.Contains(" view by ")), l => Assert.EndsWith("by its kind: right", l));
            // The thin lines through the middle: in the side view and the cut, and a cross on the end.
            Assert.Equal(new[] { (1, 0), (0, 1), (1, 0) }, drawing.Views.Select(v => (v.Lines, v.Marks)));
            Assert.Empty(drawing.Notes);
        }

        [Fact]
        public void Draws_any_other_part_with_its_overall_size()
        {
            var (drawing, sizes, notes, plan) = Draw("plate");
            Assert.Empty(notes);
            Assert.Equal(3, sizes);
            IsAsPlanned(drawing, plan);
            Assert.Equal(new[] { 0.06, 0.012, 0.003 }, drawing.Sizes.Select(s => Math.Round(s.Reads, 9)));
        }

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public void Turns_a_view_a_quarter_round_whichever_way_SolidWorks_counts(bool backwards)
        {
            if (backwards) sw.Refuses.Add("the way a view turns");
            var (shape, plan) = Get("plate");
            sw.PartPath = "/made-up/part.SLDPRT";
            sw.Finish(shape);
            // A part that stands up: its length goes to the right all the same.
            var front = plan.Views[0];
            (front.Make.Turned, front.Right, front.Up) = (-90, new double[] { 0, 1, 0 }, new double[] { -1, 0, 0 });
            (plan.Views, plan.Sizes) = (new[] { front }, Array.Empty<DrawnSize>());
            var (_, _, notes) = new Drafter(sw.App, sw.Part, plan, log.Add).Make();
            Assert.Empty(notes);
            IsAsPlanned(sw.Drawings.Single(), plan);
        }

        [Fact]
        public void Leaves_the_designers_own_choices_as_they_were()
        {
            var before = sw.Toggles.ToDictionary(t => t.Key, t => t.Value);
            Draw();
            Assert.Equal(before, sw.Toggles);
        }

        [Theory]
        // Each of these alone has another way that gives the whole drawing.
        [InlineData("AddSpecificDimension")]
        [InlineData("the older calls")]
        [InlineData("SelectEntity in cut")]
        [InlineData("SelectByRay")]
        [InlineData("the view's own sketch")]
        [InlineData("the way a cut looks")]
        public void Finds_another_way_when_SolidWorks_refuses_one(string refused)
        {
            sw.Refuses.Add(refused);
            var (drawing, sizes, notes, plan) = Draw();
            Assert.Empty(notes);
            Assert.Equal(plan.Sizes.Length, sizes);
            Assert.Empty(drawing.Notes);
            Assert.All(drawing.Views.Zip(plan.Views), v => Assert.True(v.First.Up.SequenceEqual(v.Second.Up) || v.Second.Up.Zip(v.First.Up).All(p => Math.Abs(p.First - p.Second) < 1e-9)));
        }

        [Fact]
        public void Puts_a_diameter_elsewhere_when_the_cut_takes_none()
        {
            sw.Refuses.Add("SelectEntity in cut");
            sw.Refuses.Add("a pick by place in cut");
            var (drawing, sizes, notes, plan) = Draw();
            // The outside diameters are on the side view then, and the hole's on its circle in the end view.
            Assert.All(plan.Sizes.Where(s => s.What == "diameter"), s => Assert.Contains(drawing.Sizes, d => Math.Abs(d.Reads - s.Value / 1000) < 1e-9 && d.In.Kind != "cut"));
            Assert.DoesNotContain(drawing.Sizes, d => d.In.Kind == "cut");
            // What only the cut shows is named to the designer, and is not counted.
            var lost = plan.Sizes.Where(s => s.Ways.All(w => w.View == "cut")).ToList();
            Assert.Equal(plan.Sizes.Length - lost.Count, sizes);
            Assert.Equal($"SolidWorks did not take these sizes: {string.Join(", ", lost.Select(s => $"“{s.Text}”"))}. Add them by hand.", Assert.Single(notes));
            Assert.Contains("“15.00”", notes[0]);
        }

        [Fact]
        public void Writes_a_small_edge_in_words_when_SolidWorks_measures_none_and_says_so()
        {
            sw.Refuses.Add("swChamferDimension");
            sw.Refuses.Add("swRadialDimension");
            var (drawing, sizes, notes, plan) = Draw();
            Assert.Equal(plan.Sizes.Length, sizes);
            Assert.Equal(new[] { "2 × 0.50 × 45°", "R1.00" }, drawing.Notes.Select(n => n.Text).OrderBy(t => t));
            Assert.StartsWith("Written as text, so it will not follow the part:", Assert.Single(notes));
        }

        [Fact]
        public void Keeps_no_size_that_reads_something_else()
        {
            // SolidWorks measures the widest thing it finds wrongly, whatever is asked for.
            sw.Misreads = v => Math.Abs(v - 0.028) < 1e-9 ? 0.027 : v;
            var (drawing, sizes, notes, plan) = Draw();
            Assert.Equal(plan.Sizes.Length - 1, sizes);
            Assert.Contains("“Ø28.00”", Assert.Single(notes));
            Assert.DoesNotContain(drawing.Sizes, s => Math.Abs(s.Reads - 0.027) < 1e-9);
            Assert.Contains(log, l => l.Contains("it reads 27"));
        }

        [Fact]
        public void Goes_on_without_the_cut_when_SolidWorks_makes_none()
        {
            sw.Refuses.Add("CreateSectionViewAt5");
            var (drawing, _, notes, _) = Draw();
            Assert.Equal(new[] { "named", "beside" }, drawing.Views.Select(v => v.Kind));
            Assert.Equal("SolidWorks made no cut through the part. Add it by hand.", notes[0]);
            Assert.Contains("“15.00”", notes[1]);
            Assert.DoesNotContain("Ø28.00", notes[1]);
        }

        [Fact]
        public void Asks_for_a_side_by_its_name_when_nothing_can_be_folded_out()
        {
            sw.Refuses.Add("CreateUnfoldedViewAt3");
            var (drawing, sizes, notes, plan) = Draw();
            Assert.Empty(notes);
            Assert.Equal(plan.Sizes.Length, sizes);
            IsAsPlanned(drawing, plan);
        }

        [Fact]
        public void Says_when_a_size_lost_what_it_hung_on()
        {
            sw.Refuses.Add("what sizes hang on");
            var (_, sizes, notes, _) = Draw();
            Assert.Equal(0, sizes);
            Assert.StartsWith("SolidWorks did not take these sizes", Assert.Single(notes));
        }

        [Fact]
        public void Closes_a_drawing_with_no_view_on_it()
        {
            sw.Refuses.Add("CreateDrawViewFromModelView3");
            var e = Assert.Throws<DesignException>(() => Draw());
            Assert.StartsWith("SolidWorks placed no view of the part.", e.Message);
            Assert.Same(sw.Part, Assert.Single(sw.Windows));
        }

        [Fact]
        public void Tries_every_way_in_the_self_test_and_keeps_one_of_each()
        {
            var (drawing, sizes, notes, plan) = Draw(everyWay: true);
            Assert.Empty(notes);
            Assert.Equal(plan.Sizes.Length, sizes);
            Assert.Equal(plan.Sizes.Length, drawing.Sizes.Count);
            Assert.Empty(drawing.Notes);
            // Every way of every size is in the log, with what came of it.
            foreach (var size in plan.Sizes)
                foreach (var way in size.Ways)
                    Assert.Contains(log, l => l.StartsWith($"  {size.Text}, {way.As} on the {way.View} view by"));
        }

        [Fact]
        public void Says_what_a_drawing_says_as_COAL_does()
        {
            Assert.Equal(
                new[] { "Ø18.00", "Ø28.00", "Ø8.00", "Ø24.00", "15.00", "R1.00", "2 × 0.50 × 45°", "4.00", "9.00", "20.00", "48.00" }.OrderBy(t => t, StringComparer.Ordinal),
                Get("grip").Plan.Sizes.Select(s => s.Text).OrderBy(t => t, StringComparer.Ordinal));
        }
    }
}
