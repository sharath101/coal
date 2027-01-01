using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Coal.Design;
using Newtonsoft.Json.Linq;
using SolidWorks.Interop.swconst;
using Xunit;

namespace Coal.AddIn.Tests
{
    /// <summary>
    /// The add-in's own calls for a 2D drawing, on the made-up SolidWorks. The drawings are worked out by
    /// COAL (drawings.json): of a round part, of a plate and of one with cut threads on a plain sheet, and of the
    /// round part on a company's sheet, with everything a designer can say.
    /// </summary>
    public class DrafterTests
    {
        private static readonly JArray All = JArray.Parse(File.ReadAllText("drawings.json"));
        private static readonly JArray Cut = JArray.Parse(File.ReadAllText("cut-drawings.json"));
        private static JToken Of(string key) => All.Concat(Cut).Single(x => (string?)x["key"] == key);
        internal static (MadeUpShape Shape, DrawingPlan Plan) Get(string key) => (new MadeUpShape(Of(key)["shape"]!, Of(key)["seen"]), Bridge.Plan(Of(key)["plan"]));

        private readonly MadeUpSolidWorks sw = new();
        private readonly List<string> log = new();

        /// <summary>Puts the company's sheet of the samples in a folder of its own, as SolidWorks has them.</summary>
        internal static void GiveSheets(MadeUpSolidWorks sw, params string[] others)
        {
            sw.TemplateFolder = Directory.CreateDirectory(Path.Combine(Path.GetTempPath(), "coal-sheets-" + Guid.NewGuid().ToString("N"))).FullName;
            void Put(string name) => File.WriteAllText(Path.Combine(sw.TemplateFolder, name + ".drwdot"), "a made-up sheet");
            foreach (var name in others.Append("MADE-UP A2"))
            {
                sw.Forms[name] = Of("grip on a sheet")["form"]!;
                Put(name);
            }
            // SolidWorks' own blank one lies beside them.
            Put("Drawing");
        }

        private (MadeUpDrawing Drawing, int Sizes, IReadOnlyList<string> Notes, DrawingPlan Plan) Draw(string key = "grip", bool everyWay = false, Tell? tell = null, Action<DrawingPlan>? but = null)
        {
            var (shape, plan) = Get(key);
            but?.Invoke(plan);
            sw.PartPath = "/made-up/part.SLDPRT";
            sw.Finish(shape);
            if (plan.Sheet.Form != null) GiveSheets(sw);
            var (_, sizes, notes) = new Drafter(sw.App, sw.Part, plan, log.Add, new Comfort(log.Add), everyWay, tell).Make().GetAwaiter().GetResult();
            return (sw.Drawings.Single(), sizes, notes, plan);
        }

        private static void IsAsPlanned(MadeUpDrawing drawing, DrawingPlan plan)
        {
            Assert.Equal((plan.Sheet.Width / 1000, plan.Sheet.Height / 1000, plan.Sheet.Form == null), (drawing.Width, drawing.Height, drawing.Plain));
            Assert.Equal(plan.Views.Length, drawing.Views.Count);
            foreach (var (v, made) in plan.Views.Zip(drawing.Views))
            {
                // The middle of the part is where COAL has it, whatever SolidWorks counts as the middle of a view.
                var at = made.On(DrawnPick.Place(v.Middle));
                Assert.Equal(v.At[0] / 1000, at.A, 6);
                Assert.Equal(v.At[1] / 1000, at.B, 6);
                var scale = v.Scale ?? plan.Scale;
                Assert.Equal(scale[0] / scale[1], made.ScaleDecimal, 9);
                Assert.Equal((int)(v.Shaded ? swDisplayMode_e.swSHADED : swDisplayMode_e.swHIDDEN), made.Mode);
                Assert.True(v.Right.Zip(made.Right).All(p => Math.Abs(p.First - p.Second) < 1e-6), $"{v.Key} lies as planned");
                Assert.True(v.Up.Zip(made.Up).All(p => Math.Abs(p.First - p.Second) < 1e-6), $"{v.Key} is the right way up");
            }
        }

        [Theory]
        [InlineData("grip", "named beside cut")]
        [InlineData("sunk-plate", "named beside named")]
        [InlineData("tapped-plate", "named beside named")]
        public void Draws_a_part_as_COAL_planned_it(string key, string views)
        {
            var (drawing, sizes, notes, plan) = Draw(key);
            Assert.Empty(notes);
            Assert.Equal(plan.Sizes.Length, sizes);
            IsAsPlanned(drawing, plan);
            Assert.Equal(views.Split(' '), drawing.Views.Select(v => v.Kind));
            foreach (var (size, shown) in plan.Sizes.Zip(drawing.Sizes))
            {
                Assert.Equal(size.Value / 1000, shown.Reads, 6);
                Assert.Equal((size.Ways[0].At[0] / 1000, size.Ways[0].At[1] / 1000), (shown.X, shown.Y));
                Assert.Equal(size.Before + (size.What == "diameter" ? "<MOD-DIAM>" : ""), shown.Before);
                Assert.Equal(size.After ?? "", shown.Behind);
                Assert.Equal(2, shown.Places);
            }
            // Each of them went on by the first way there is: nothing had to be tried twice.
            Assert.Equal(plan.Sizes.Length, log.Count(l => l.Contains(" view by ")));
            Assert.All(log.Where(l => l.Contains(" view by ")), l => Assert.EndsWith("by its kind: right", l));
            Assert.Empty(drawing.Notes);
            Assert.False(sw.Bar.Open);
        }

        public static TheoryData<string> CutParts()
        {
            var all = new TheoryData<string>();
            foreach (var d in Cut) all.Add((string)d["key"]!);
            return all;
        }

        /// <summary>
        /// Edges that go all round and are neither round nor straight where they are seen: over a sharp
        /// corner, and round a window from above. SolidWorks has nothing to measure there, so they are
        /// words on a line, and the designer is told. These two are all there are.
        /// </summary>
        private static readonly Dictionary<string, string> Written = new()
        {
            ["a plate with holes, every edge of its upper side rounded"] = "R0.50 ALL ROUND",
            ["a frame whose window has a slanted edge all round"] = "0.60 X 45° ALL ROUND",
        };

        /// <summary>Holes, slots, windows, flats, bosses, grooves, slants and cut threads: each edge is found where COAL says it is, and never one behind another.</summary>
        [Theory, MemberData(nameof(CutParts))]
        public void Finds_every_edge_of_a_part_with_something_cut_into_it(string key)
        {
            var (drawing, sizes, notes, plan) = Draw(key);
            Written.TryGetValue(key, out string? written);
            Assert.Equal(written == null ? Array.Empty<string>() : new[] { $"Written as text, so it will not follow the part: “{written}”." }, notes);
            Assert.Equal(plan.Sizes.Length, sizes);
            IsAsPlanned(drawing, plan);
            // The name of a thread is words on a line, and nothing else is.
            var names = plan.Sizes.Where(s => s.What == "words" || s.Text == written).Select(s => s.Text).ToList();
            Assert.All(plan.Sizes.Where(s => !names.Contains(s.Text)).Zip(drawing.Sizes), s => Assert.Equal(s.First.Value / 1000, s.Second.Reads, 6));
            Assert.Equal(plan.Sizes.Length - names.Count, drawing.Sizes.Count());
            Assert.Equal(names, drawing.Notes.Select(n => n.GetText()));
            // Each by the first way there is. What is written is measured first, where there could be an edge for it.
            var lines = log.Where(l => l.Contains(" view by ")).ToLookup(l => written != null && l.StartsWith($"  {written}, "));
            Assert.All(lines[false], l => Assert.EndsWith(names.Any(n => l.StartsWith($"  {n}, ")) ? "by a note: right" : "by its kind: right", l));
            if (written != null) Assert.EndsWith("by a note: right", lines[true].Last());
        }

        [Fact]
        public void Draws_a_part_though_SolidWorks_tells_no_curve_of_its_threads()
        {
            // No size is on one of those edges, and one that can't be read hides none of the others.
            sw.HasNoCurve = _ => true;
            var (drawing, sizes, notes, plan) = Draw("a screw with a hex socket, its thread really cut");
            Assert.Empty(notes);
            Assert.Equal(plan.Sizes.Length, sizes);
            IsAsPlanned(drawing, plan);
            Assert.Contains(drawing.Views, v => v.Lines > 0);
            Assert.Contains(log, l => Regex.IsMatch(l, @"^  \([1-9]\d* of \d+ edges could not be read\)$"));
        }

        [Theory]
        // Tapped holes and threaded posts, and what is measured to their middles.
        [InlineData("a plate with holes for screw heads")]
        [InlineData("a plate with two studs, and a pin right through it")]
        [InlineData("sunk-plate")]
        public async Task Measures_to_the_middle_of_a_round_edge_of_which_a_thread_has_left_only_a_piece(string key)
        {
            var (shape, plan) = Get(key);
            var middles = plan.Sizes.SelectMany(s => s.Ways).SelectMany(w => w.On).Where(p => p.To == "middle").ToList();
            Assert.NotEmpty(middles);
            foreach (var pick in middles)
            {
                // COAL tells one place on it, so that no other arc round the same middle is taken for it. Mostly that is where the thread went through: here a
                // quarter is left on the other side, at both ends of a hole or a post.
                P3 middle = DrawnPick.Place(pick.Arc!), way = MadeUpShape.Minus(DrawnPick.Place(pick.By!), middle);
                for (int i = 0; i < shape.Rings.Count; i++)
                {
                    var ring = shape.Rings[i];
                    var off = MadeUpShape.Minus(ring.Middle, middle);
                    if (Math.Abs(ring.R - pick.Radius) > 1e-3 || MadeUpShape.Length(MadeUpShape.Cross(off, ring.Along)) > 1e-3 || Math.Abs(MadeUpShape.Dot(way, ring.Along)) > 1e-3) continue;
                    P3 Back(double degrees)
                    {
                        double turn = (180 + degrees) * Math.PI / 180;
                        return MadeUpShape.Plus(ring.Middle, MadeUpShape.Plus(MadeUpShape.Times(way, Math.Cos(turn)), MadeUpShape.Times(MadeUpShape.Cross(ring.Along, way), Math.Sin(turn))));
                    }
                    shape.Rings[i] = ring with { From = Back(-45), By = Back(0), To = Back(45) };
                }
            }
            sw.PartPath = "/made-up/part.SLDPRT";
            sw.Finish(shape);
            var (_, sizes, notes) = await new Drafter(sw.App, sw.Part, plan, log.Add, new Comfort(log.Add)).Make();
            Assert.Empty(notes);
            Assert.Equal(plan.Sizes.Length, sizes);
            Assert.All(log.Where(l => l.Contains(" view by ")), l => Assert.EndsWith("by its kind: right", l));
        }

        [Fact]
        public void Needs_a_newer_COAL_for_a_view_or_a_size_it_has_never_heard_of()
        {
            string Says(Action<DrawingPlan> but) => Assert.Throws<TooOldException>(() => Draw(but: but)).Message;
            string Needs(string what) => $"COAL in SolidWorks needs an update for this: it doesn’t know {what} yet. Ask us for it.";
            Assert.Equal(Needs("one of the views"), Says(p => p.Views[1].Make.How = "broken out"));
            string which = Get("grip").Plan.Sizes[2].Text;
            Assert.Equal(Needs($"the size “{which}”"), Says(p => p.Sizes[2].Ways[0].As = "spiral"));
            // Nothing of it stays open.
            Assert.Same(sw.Part, Assert.Single(sw.Windows));
        }

        [Fact]
        public void Draws_the_thin_lines_through_the_middle_of_a_round_part()
        {
            var (drawing, _, _, _) = Draw();
            // In the side view and the cut, and a cross on the end.
            Assert.Equal(new[] { (1, 0), (0, 1), (1, 0) }, drawing.Views.Select(v => (v.Lines, v.Marks)));
        }

        // The company's own sheet

        [Fact]
        public void Draws_on_the_companys_sheet_and_leaves_it_as_it_is()
        {
            var (drawing, sizes, notes, plan) = Draw("grip on a sheet");
            Assert.Equal(plan.Sizes.Length, sizes);
            IsAsPlanned(drawing, plan);
            Assert.Equal(plan.Scale, drawing.Scale);
            Assert.False(drawing.InTemplate);
            // The part's own property was written, and the designer is told so.
            Assert.Equal("This sheet shows the part's own properties, so these were written into the part: Material.", Assert.Single(notes));
        }

        [Fact]
        public void Fills_in_the_title_block_where_each_line_belongs()
        {
            var (drawing, _, _, plan) = Draw("grip on a sheet");
            Assert.Equal("Ti-6Al-4V", sw.Properties["Material"]);
            Assert.Equal("Grip", drawing.Properties["Drawing name"]);
            string Printed(string id) => drawing.OnSheet.Single(n => n.GetName() == id).GetText();
            Assert.Equal(("Ti-6Al-4V", "Grip", "Handles"), (Printed("Material 1"), Printed("Name 1"), Printed("Set 1")));
            // Where there was nothing to write over: a note by its upper left corner, as high as the sheet's own.
            var number = drawing.Written.Single(w => w.Text == "MU 1000/00");
            var place = plan.Sheet.Fill.Single(f => f.Text == "MU 1000/00").Into;
            Assert.Equal((place.At![0] / 1000, (place.At[1] + place.High) / 1000, place.High / 1000), (number.X, number.Y, number.High));
            Assert.Contains(drawing.Written, w => w.Text == $"{plan.Scale[0]} : {plan.Scale[1]}");
            // What the dot means, over the middle of its place.
            var legend = drawing.Written.Single(w => w.Text.StartsWith("●"));
            Assert.Equal(plan.Notes[0].At[0] / 1000, legend.X + legend.Text.Length * legend.High * 0.35, 6);
        }

        [Fact]
        public void Leaves_a_property_alone_that_says_it_already()
        {
            sw.Properties["Material"] = "Ti-6Al-4V";
            var (_, _, notes, _) = Draw("grip on a sheet");
            Assert.Empty(notes);
        }

        [Fact]
        public void Names_the_lines_that_could_not_be_written()
        {
            sw.Refuses.Add("SetText");
            sw.Refuses.Add("CreateText2");
            var (drawing, sizes, notes, plan) = Draw("grip on a sheet");
            Assert.Equal(plan.Sizes.Length, sizes);
            Assert.Contains(notes, n => n.StartsWith("Not written on the sheet:") && n.Contains("“Handles”") && n.Contains("“MU 1000/00”"));
            Assert.False(drawing.InTemplate);
        }

        [Fact]
        public void Draws_nothing_on_a_sheet_of_the_first_angle()
        {
            sw.Refuses.Add("the third angle");
            var e = Assert.Throws<DesignException>(() => Draw("grip on a sheet"));
            Assert.Equal("“MADE-UP A2” is a sheet for first-angle drawings, and COAL draws in the third angle. Choose another.", e.Message);
            Assert.Same(sw.Part, Assert.Single(sw.Windows));
        }

        // What the designer said of a size

        [Fact]
        public void Gives_each_size_the_tolerance_the_designer_said()
        {
            var (drawing, _, _, plan) = Draw("grip on a sheet");
            MadeUpDrawing.Shown For(string text) => drawing.Sizes[plan.Sizes.Where(s => s.What != "words").ToList().FindIndex(s => s.Text == text)];
            var even = For("4.00 ±0.20").Tolerates;
            Assert.Equal(((int)swTolType_e.swTolSYMMETRIC, 0.0002), (even.Type, even.Upper));
            var other = For("● 9.00 +0.05/0.00");
            Assert.Equal(((int)swTolType_e.swTolBILAT, 0.00005, 0.0), (other.Tolerates.Type, other.Tolerates.Upper, other.Tolerates.Lower));
            Assert.Equal("● ", other.Before);
            Assert.Equal("● <MOD-DIAM>", For("● Ø18.00").Before);
            // The others have none: COAL makes none up.
            Assert.Equal(2, drawing.Sizes.Count(s => s.Tolerates.Type != 0));
        }

        [Fact]
        public void Writes_a_tolerance_as_text_when_SolidWorks_takes_none()
        {
            sw.Refuses.Add("tolerances");
            var (drawing, sizes, _, plan) = Draw("grip on a sheet");
            Assert.Equal(plan.Sizes.Length, sizes);
            Assert.Equal(new[] { " ±0.20", " +0.05/0.00" }, drawing.Sizes.Select(s => s.Behind).Where(b => b != ""));
            // And not a wrong one beside it.
            Assert.All(drawing.Sizes, s => Assert.Equal((int)swTolType_e.swTolNONE, s.Tolerates.Type));
        }

        [Fact]
        public void Names_a_thread_in_words_on_the_shaft_it_is_on()
        {
            var (drawing, _, notes, _) = Draw("grip on a sheet");
            // Its mark is 10 long from the round edge it is on. A drawing counts from the end of the shaft, with the bevel there.
            Assert.Equal("M24 X 2 THREAD X 10.50 LONG", Assert.Single(drawing.Notes).Text);
            // That is no size that failed.
            Assert.DoesNotContain(notes, n => n.StartsWith("Written as text"));
        }

        [Fact]
        public void Tries_the_other_sides_of_an_arc_until_it_reads_right()
        {
            var (_, _, _, plan) = Draw("sunk-plate");
            // The slot is measured over its round ends: from one's far side to the other's.
            Assert.Contains(plan.Sizes, s => s.Text == "12.00" && s.Ways[0].On.All(p => p.Arc != null && p.To != "middle"));
            var again = new DrafterTests();
            var (drawing, sizes, notes, _) = again.Draw("sunk-plate", but: p =>
            {
                // COAL's word for the side was wrong: the number says what is meant.
                foreach (var pick in p.Sizes.SelectMany(s => s.Ways).SelectMany(w => w.On).Where(o => o.To == "near" || o.To == "far")) pick.To = pick.To == "near" ? "far" : "near";
            });
            Assert.Empty(notes);
            Assert.Equal(plan.Sizes.Length, sizes);
            Assert.All(plan.Sizes.Zip(drawing.Sizes), s => Assert.Equal(s.First.Value / 1000, s.Second.Reads, 6));
        }

        // How far it is

        [Fact]
        public void Says_how_far_it_is_and_lets_SolidWorks_answer_in_between()
        {
            var said = new List<string>();
            Task Tell(string doing, int done, int of)
            {
                said.Add($"{doing} {done + 1}/{of}");
                // The designer clicks on the part meanwhile: the drawing comes back in front for the next step.
                sw.App.ActivateDoc3("part.SLDPRT", false, 0, 0);
                return Task.CompletedTask;
            }
            var (_, sizes, notes, plan) = Draw(tell: Tell);
            Assert.Empty(notes);
            Assert.Equal(plan.Sizes.Length, sizes);
            Assert.Equal(
                new[] { "sheet 1/1" }.Concat(Enumerable.Range(1, 3).Select(i => $"views {i}/3")).Concat(Enumerable.Range(1, plan.Sizes.Length).Select(i => $"sizes {i}/{plan.Sizes.Length}")).Append("title 1/1"),
                said);
            Assert.Equal((sw.Bar.Steps, false), (sw.Bar.At, sw.Bar.Open));
        }

        [Fact]
        public void Stops_when_the_designer_presses_Esc_and_closes_what_is_unfinished()
        {
            sw.Bar.StopAt = 6;
            var e = Assert.Throws<StoppedException>(() => Draw());
            Assert.Equal("you stopped it, so the unfinished drawing was closed again.", e.Message);
            Assert.Same(sw.Part, Assert.Single(sw.Windows));
            Assert.False(sw.Bar.Open);
        }

        [Fact]
        public void Says_so_when_the_drawing_is_closed_before_it_is_finished()
        {
            Task Tell(string doing, int done, int of)
            {
                if (doing == "sizes" && done == 3) sw.App.CloseDoc(sw.Drawings.Single().GetTitle());
                return Task.CompletedTask;
            }
            Assert.StartsWith("the drawing was closed before it was finished.", Assert.Throws<StoppedException>(() => Draw(tell: Tell)).Message);
        }

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Turns_a_view_a_quarter_round_whichever_way_SolidWorks_counts(bool backwards)
        {
            if (backwards) sw.Refuses.Add("the way a view turns");
            var (shape, plan) = Get("sunk-plate");
            sw.PartPath = "/made-up/part.SLDPRT";
            sw.Finish(shape);
            // A part that stands up: its length goes to the right all the same.
            var front = plan.Views[0];
            (front.Make.Turned, front.Right, front.Up) = (-90, new double[] { 0, 1, 0 }, new double[] { -1, 0, 0 });
            (plan.Views, plan.Sizes) = (new[] { front }, Array.Empty<DrawnSize>());
            var (_, _, notes) = await new Drafter(sw.App, sw.Part, plan, log.Add, new Comfort(log.Add)).Make();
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
        [InlineData("the side of an arc that is meant")]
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
            Assert.Equal(new[] { "2x 0.50 X 45°", "R1.00" }, drawing.Notes.Select(n => n.Text).OrderBy(t => t));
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
            Assert.Equal("SolidWorks made no section view of the part. Add it by hand.", notes[0]);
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
            Assert.Equal("SolidWorks placed no view of the part. Save the part, and try again.", e.Message);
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
            foreach (var d in All.Concat(Cut)) Assert.Equal(d["texts"]!.Select(t => (string)t!), Bridge.Plan(d["plan"]).Sizes.Select(s => s.Text));
        }
    }
}
