using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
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
        /// <summary>`Marks`: where its threads start. The part is without them, as from before they were cut: its steps mark them (ThreadTests.cs has the others).</summary>
        internal sealed record Sample(string Key, PartToBuild Part, IReadOnlyList<ThreadMark> Marks);

        private static IEnumerable<JToken> Read() => JArray.Parse(File.ReadAllText("samples.json"));
        private static PartToBuild Part(JToken s) => new PartToBuild(Bridge.Steps(s["steps"]), s["volumes"]!.ToObject<double[]>()!, s["centres"]!.ToObject<double[]?[]>()!, s["sizes"]!.ToObject<SizeValue[]>()!);
        internal static readonly IReadOnlyList<Sample> Samples = Read().Select(s => new Sample((string)s["key"]!, Part(s), Bridge.Threads(s["threads"]).SelectMany(t => t.Marks).ToList())).ToList();
        public static TheoryData<string> Keys { get { var d = new TheoryData<string>(); foreach (var s in Samples) d.Add(s.Key); return d; } }
        internal static PartToBuild Get(string key) => Samples.Single(s => s.Key == key).Part;
        /// <summary>The stud, with these marks on its two threads; none as a page from before sends it.</summary>
        internal static PartToBuild Stud(params (string Words, double Width)[] marks)
        {
            var stud = Read().Single(s => (string)s["key"]! == "stud");
            var threads = stud["steps"]!.Where(s => (string)s["do"]! == "thread" || s["thread"] != null).ToList();
            for (int i = 0; i < threads.Count; i++) threads[i]["mark"] = marks.Length == 0 ? null : JObject.FromObject(new { words = marks[i].Words, width = marks[i].Width });
            return Part(stud);
        }

        /// <summary>A SolidWorks in which each step of this part does what it should.</summary>
        internal static MadeUpSolidWorks SolidWorksFor(PartToBuild part)
        {
            var sw = new MadeUpSolidWorks();
            sw.Effect = n => !n.Shapes || n.Step < 0 ? 0 : part.Volumes[n.Step] / sw.Tree.Count(m => m.Shapes && m.Step == n.Step);
            sw.Where = n => n.Step >= 0 && part.Centres[n.Step] is double[] c ? new P3(c[0], c[1], c[2]) : default;
            GiveEdges(sw);
            // And round ones for the threads, of every width the samples ask for.
            foreach (var (diameter, x) in new[] { (6.0, 29.5), (6.0, 3.0), (2.5, 0.0), (2.5, 8.0) })
                sw.SomeEdges.Add(new MadeUpSolidWorks.SomeEdge(sw, $"{diameter} at {x}", diameter, new P3(x, 0, 0)).Proxy);
            foreach (var mark in Samples.FirstOrDefault(s => s.Part == part)?.Marks ?? Array.Empty<ThreadMark>())
                sw.SomeEdges.Add(new MadeUpSolidWorks.SomeEdge(sw, $"{mark.Edge} where a thread starts", mark.Edge, new P3(mark.At[0], mark.At[1], mark.At[2])).Proxy);
            return sw;
        }

        /// <summary>Flat faces that look each way and edges that run each way, and a round one: for the roundings and the bevels of the samples.</summary>
        internal static void GiveEdges(MadeUpSolidWorks sw)
        {
            var any = new MadeUpSolidWorks.SomeEdge(sw, "any", 4.5, default).Proxy;
            sw.SomeEdges.Add(any);
            foreach (var end in new[] { new P3(5, 0, 0), new P3(0, 5, 0), new P3(0, 0, 5) })
                sw.SomeEdges.Add(new MadeUpSolidWorks.SomeEdge(sw, $"straight to {end}", 0, default, end).Proxy);
            foreach (int axis in new[] { 0, 1, 2 })
                foreach (int way in new[] { 1, -1 })
                {
                    var normal = new double[3];
                    normal[axis] = way;
                    sw.Faces.Add(new MadeUpSolidWorks.FlatFace(normal, any).Proxy);
                }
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

        public static TheoryData<string, bool> InBothWorlds { get { var d = new TheoryData<string, bool>(); foreach (var s in Samples) foreach (bool apart in new[] { false, true }) d.Add(s.Key, apart); return d; } }

        [Theory, MemberData(nameof(InBothWorlds))]
        // Whether SolidWorks makes one of points that lie together, and holds one on the origin, or leaves them as they were drawn: each has been met.
        public void Ties_every_sketch_down_by_COALs_plan_and_nothing_else(string key, bool keepsPointsApart)
        {
            var part = Get(key);
            var sw = SolidWorksFor(part);
            sw.KeepsPointsApart = keepsPointsApart;
            var cad = Build(sw, part);

            var sketches = sw.Made.OfType<MadeUpSolidWorks.SketchNode>().ToList();
            Assert.NotEmpty(sketches);
            foreach (var sketch in sketches)
            {
                Assert.False(sketch.HeldBySolidWorks, $"“{sketch.Name}” was left to SolidWorks\n{Log(sw)}");
                Assert.Equal((int)swConstrainedStatus_e.swFullyConstrained, sketch.GetConstrainedStatus());
            }
            var plans = PlansOf(part).ToList();
            Assert.Equal(plans.Count, sketches.Count);
            // What SolidWorks has done by itself has nothing left to do. The log says so: it looked like a tie that was not taken, in up to half of all sketches, and whoever reads it looked for a fault that isn't there.
            int Told(string pattern) => Regex.Matches(Log(sw), pattern).Sum(m => int.Parse(m.Groups[1].Value));
            int idle = Told(@"(\d+) with nothing to do"), relations = plans.Sum(p => p!.Ties.Count(t => t.Value == 0));
            Assert.Equal(relations, sketches.Sum(s => s.Relations.Count) + idle);
            Assert.Equal(relations, Told(@"sketch: (\d+) relations"));
            // What is drawn for a tilted step is tied to a place of another sketch, and nothing holds it there by itself.
            var tilted = part.Steps.Where(s => s.Tilt != null).SelectMany(s => new[] { s.Sketch, s.Top, s.Stands!.Again }).ToList();
            Assert.Equal(keepsPointsApart ? 0 : plans.Sum(p => p!.Ties.Count(t => (t.Kind == "origin" && !tilted.Contains(p)) || (t.Kind == "concentric" && IsOne(p, t)))), idle);
            Assert.DoesNotContain("not taken", Log(sw));
            Assert.Equal(plans.Sum(p => p!.Ties.Count(t => t.Value != 0)), sketches.Sum(s => s.Dimensions.Count));
            Assert.Empty(cad.Notes());
            // The person's own choices are back, and what was only made to build with is out of sight.
            Assert.Equal((true, true, false), (sw.Toggles[10], sw.Toggles[100], sw.Toggles[101]));
            Assert.All(sw.Made.Where(n => n.GetTypeName2() is "RefPlane" or "RefAxis"), n => Assert.True(n.Hidden, n.Name));
        }

        /// <summary>What ties down each sketch that COAL draws for a part: with those of the lines that a tilted step is turned about.</summary>
        private static IEnumerable<SketchPlan?> PlansOf(PartToBuild part) =>
            part.Steps.SelectMany(s => new[] { s.Sketch, s.Top, s.Stands?.Again }.Concat(s.Stands?.Starts ?? Array.Empty<SketchPlan>())).Where(p => p != null);

        /// <summary>Whether two circles go round one place.</summary>
        private static bool IsOne(SketchPlan plan, Tie tie)
        {
            var (a, b) = (Middle(tie.Pieces[0]), Middle(tie.Pieces[1]));
            return Math.Abs(a[0] - b[0]) + Math.Abs(a[1] - b[1]) < 1e-6;
            double[] Middle(int piece) => plan.Points.Single(p => p.Is == "middle" && p.Of == piece).At;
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
            // But for how long the line is that a plane is turned about: that is nobody's size.
            int plain = PlansOf(part).Sum(p => p!.Ties.Count(t => t.Value != 0 && t.Equation == null));
            Assert.Equal(part.Steps.Any(s => s.Tilt != null), plain > 0);
            Assert.Equal(plain, measures.RemoveAll(d => !sw.Equations.Any(e => e.StartsWith($"\"{d.Name}@{d.Owner.Name}\" = "))));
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

            // Where the units aren't known, the part is right and says that its sizes don't drive it: of this one every size is a length.
            part = Get("grip");
            sw = SolidWorksFor(part);
            sw.Unit = swLengthUnit_e.swFEETINCHES;
            Assert.Contains("not in the part’s Equations", Assert.Single(Build(sw, part).Notes()));
        }

        [Fact]
        public void Names_the_sizes_that_a_step_does_not_follow_each_once()
        {
            var part = Get("plate");
            IReadOnlyList<string> Notes(Func<string, bool> takes, bool isOpen = false)
            {
                var sw = SolidWorksFor(part);
                sw.Takes = takes;
                return Build(sw, isOpen ? new PartToBuild(part.Steps, part.Volumes, part.Centres, Array.Empty<SizeValue>()) : part).Notes();
            }
            bool IsOf(string equation, string sizes) => Regex.IsMatch(equation, $"@.* = .*\"({sizes})\"");
            // Two numbers of the body come from its length. Where the first hole is comes from two sizes together.
            Assert.Equal(new[]
            {
                "“Body” doesn’t follow “Length” in Equations: change its numbers by hand too.",
                "“First hole” doesn’t follow “Hole spacing”, “Holes” in Equations: change its numbers by hand too.",
                "“Hole row” doesn’t follow “Hole spacing” in Equations: change its numbers by hand too.",
            }, Notes(e => !IsOf(e, "Length|Hole spacing")));
            // A size that isn't in Equations at all is told once for the whole part. What else such a number comes from is there, and is not followed either.
            const string Missing = "These sizes are not in the part’s Equations: “Holes”. Change their numbers by hand.";
            Assert.Equal(new[] { Missing, "“First hole” doesn’t follow “Hole spacing” in Equations: change its numbers by hand too." }, Notes(e => !e.StartsWith("\"Holes\" = ")));
            // One that fails tells no less than one that is not taken.
            Assert.Equal("“Body” doesn’t follow “Length”, “Width”, “Thickness” in Equations: change its numbers by hand too.",
                Assert.Single(Notes(e => e.Contains("@Body") ? throw new COMException("The server threw an exception.") : true)));
            // A part that is open has none of these sizes: there is nothing in its Equations to follow.
            Assert.Empty(Notes(_ => true, isOpen: true));
        }

        /// <summary>The plate, with this for the name of its first hole, and as thick as this.</summary>
        private static PartToBuild PlateWith(string hole = "First hole", double thick = 3)
        {
            var plate = Read().Single(s => (string)s["key"]! == "plate");
            plate["sizes"]!.Single(s => (string)s["name"]! == "Thickness")["value"] = thick;
            foreach (var step in plate["steps"]!)
            {
                if ((string)step["name"]! == "First hole") step["name"] = hole;
                if ((string?)step["of"] == "First hole") step["of"] = hole;
                foreach (var end in new[] { "from", "to" }) if ((double?)step[end] == 3) step[end] = thick;
            }
            return Part(plate);
        }

        [Theory]
        // By SolidWorks' own help a number may not be found by its name when one of the first three is in that of its feature. A quotation mark ends a name in an equation.
        [InlineData("M4 x 0.7 hole", "M4 x 0·7 hole")]
        [InlineData("1/4-20 hole", "1⁄4-20 hole")]
        [InlineData("Hole @ end", "Hole at end")]
        [InlineData("1/2\" hole", "1⁄2″ hole")]
        public void Has_no_sign_in_a_features_name_that_keeps_its_numbers_from_being_found(string name, string inTree)
        {
            var part = PlateWith(name);
            var sw = SolidWorksFor(part);
            // SolidWorks shows none of the numbers of features, so they are asked for by their names.
            sw.Refuses.Add("showing the numbers of features");
            Assert.Empty(Build(sw, part).Notes());
            Assert.Equal(new[] { $"{inTree} level", $"{inTree} sketch", inTree }, sw.Made.Select(n => n.Name).Where(n => n.StartsWith(inTree)));
            foreach (var number in new[] { $"Thickness@{inTree}", $"Thickness@{inTree} level", $"Hole@{inTree} sketch" })
                Assert.Contains(sw.Equations, e => e.StartsWith($"\"{number}\" = "));

            // What is said of it goes by the designer's own name for it.
            sw = SolidWorksFor(part);
            sw.Takes = e => !e.Contains($"@{inTree}\" = ");
            Assert.Equal($"“{name}” doesn’t follow “Thickness” in Equations: change its numbers by hand too.", Assert.Single(Build(sw, part).Notes()));
        }

        [Fact]
        public void Tells_of_a_number_that_SolidWorks_shows_nowhere_of_every_kind_of_step()
        {
            foreach (var (key, step, number, sizes) in new[]
            {
                ("plate", "Body", "D1", "“Thickness”"), ("plate", "First hole", "D1", "“Thickness”"), ("plate", "First hole level", "D1", "“Thickness”"), ("plate", "Hole row", "D1", "“Holes”"), ("plate", "Hole row", "D3", "“Hole spacing”"),
                ("knob", "Rim", "D1", "“Rim holes”"), ("knob", "Hub edge", "D1", "“Bevel”"), ("curved-cage", "Outer edges", "D1", "“Edge round”"), ("curved-cage", "Teeth", "D2", "“Tooth pitch”, “Bend radius”"), ("curved-cage", "Teeth level", "D1", "“Bend radius”"),
            })
            {
                var part = Get(key);
                var sw = SolidWorksFor(part);
                sw.Hides = d => d.Owner.Name == step && d.Name == number;
                string about = step.Replace(" level", "");
                Assert.Equal($"“{about}” doesn’t follow {sizes} in Equations: change its numbers by hand too.", Assert.Single(Build(sw, part).Notes()));
                Assert.Matches($"SolidWorks shows no number of “({step}|{about})” that could follow ", Log(sw));
            }
        }

        [Fact]
        public void Finds_a_number_that_SolidWorks_shows_nowhere_by_its_name_and_tells_us_what_there_is()
        {
            // It shows how deep the cone goes, and not how far it narrows: COAL asked for numbers by their names only where a feature shows none at all.
            var part = Get("sunk-plate");
            var sw = SolidWorksFor(part);
            sw.ShowsNot = d => d.Name == "D2" && d.Owner.GetTypeName2() == "Cut";
            Assert.Empty(Build(sw, part).Notes());
            Assert.Contains("\"D2@End hole 2\" = \"Cone angle\" / 2", sw.Equations);
            // Where it isn't found so either, the log has all that there is instead: another visit would be needed to hear that.
            sw = SolidWorksFor(part);
            sw.Hides = d => d.Name == "D2" && d.Owner.GetTypeName2() == "Cut";
            Assert.NotEmpty(Build(sw, part).Notes());
            Assert.Matches(@"\(SolidWorks shows no number of “End hole 2” that could follow ""Cone angle"" / 2; what it has: D1 = [\d.]+ mm\)", Log(sw));
            // A pattern counts, and its copies are so far from each other.
            part = Get("plate");
            sw = SolidWorksFor(part);
            sw.Hides = d => d.Owner.Name == "Hole row" && d.Name == "D3";
            Build(sw, part);
            Assert.Contains("that could follow \"Hole spacing\"; what it has: D1 = 4 count)", Log(sw));
        }

        /// <summary>Has one of the designer's sizes be another one in a finished part, and makes that again.</summary>
        internal static void Change(MadeUpSolidWorks sw, string size, double to)
        {
            sw.Equations[sw.Equations.FindIndex(e => e.StartsWith($"\"{size}\" = "))] = FormattableString.Invariant($"\"{size}\" = {to}");
            ((SolidWorks.Interop.sldworks.IModelDoc2)sw.Part).EditRebuild3();
        }

        /// <summary>The plate with holes for screw heads, with a cone that opens so far.</summary>
        private static PartToBuild SunkBy(double angle)
        {
            var plate = Read().Single(s => (string)s["key"]! == "sunk-plate");
            plate["sizes"]!.Single(s => (string)s["name"]! == "Cone angle")["value"] = angle;
            plate["steps"]!.Single(s => (string)s["name"]! == "End hole")["countersink"]!["angle"] = angle;
            return Part(plate);
        }

        [Fact]
        public void Has_a_countersink_go_by_its_width_its_hole_and_its_angle()
        {
            var part = SunkBy(82);
            var sw = SolidWorksFor(part);
            Assert.Empty(Build(sw, part).Notes());
            var hole = part.Steps.Single(s => s.Name == "End hole");
            void IsAsCOALs()
            {
                // The hole comes first, and then its wider mouth. How far that narrows is half the angle of its cone.
                var cone = Shapes.Of(hole, _ => throw new InvalidOperationException()).Last();
                var made = sw.Get("End hole 2");
                Assert.Equal(Math.Abs(cone.To - cone.From), made.Dimensions[0].InUnits, 6);
                Assert.Equal(cone.Narrows, made.Dimensions[1].InUnits, 2);
                Assert.Equal(hole.Countersink!.Diameter, ((MadeUpSolidWorks.SketchNode)sw.Get("End hole sketch 2")).Segments[0].Radius * 2000, 6);
            }
            IsAsCOALs();
            // Wider alone it would stay as deep: a step all round would be left where the hole begins.
            Change(sw, "Countersink", hole.Countersink!.Diameter = 9);
            IsAsCOALs();
            Change(sw, "Cone angle", hole.Countersink.Angle = 100);
            IsAsCOALs();
            Change(sw, "Hole", hole.Diameter = 3.4);
            IsAsCOALs();
            // Where SolidWorks shows no such number the designer reads which size it doesn't follow.
            sw = SolidWorksFor(part = SunkBy(82));
            sw.Hides = d => d.Owner.Name == "End hole 2" && d.Name == "D2";
            Assert.Equal("“End hole” doesn’t follow “Cone angle” in Equations: change its numbers by hand too.", Assert.Single(Build(sw, part).Notes()));
        }

        [Theory]
        // Over a part of the circle by a size, by a plain number, and all the way round.
        [InlineData(120, true)]
        [InlineData(180, false)]
        [InlineData(360, false)]
        public void Spreads_a_ring_of_holes_out_again_when_their_number_or_their_angle_changes(double over, bool isSize)
        {
            var knob = Read().Single(s => (string)s["key"]! == "knob");
            var ring = knob["steps"]!.Single(s => (string)s["name"]! == "Rim");
            ring["angle"] = over;
            if (isSize)
            {
                ((JArray)knob["sizes"]!).Add(JObject.FromObject(new { name = "Spread", value = over, unit = "deg" }));
                ring["links"]!["angle"] = JObject.FromObject(new { name = "Spread", equation = "\"Spread\"" });
            }
            var part = Part(knob);
            var sw = SolidWorksFor(part);
            Assert.Empty(Build(sw, part).Notes());
            var rim = part.Steps.Single(s => s.Name == "Rim");
            void IsAsCOALs()
            {
                // Where the copies of a hole at 11, 0 are, and where COAL would make them anew.
                var first = new Shape { Plane = PlaneInfo.XY, Outline = new[] { Piece.Circle(new P2(11, 0), 3) } };
                var should = Shapes.Of(rim, _ => new[] { first }).Select(c => c.Outline[0].Start).ToList();
                var are = sw.Get("Rim").Moves.Select(move => move(new P3(11, 0, 0))).ToList();
                Assert.Equal(should.Count, are.Count);
                // SolidWorks rounds the angle from one to the next to a hundredth of a degree.
                Assert.All(should.Zip(are, (s, i) => (s, i)), p => Assert.True(p.i.DistanceTo(new P3(p.s.A, p.s.B, 0)) < 0.01, $"{p.i} and not {p.s}"));
            }
            IsAsCOALs();
            Change(sw, "Rim holes", rim.Count = 5);
            IsAsCOALs();
            Change(sw, "Rim holes", rim.Count = 8);
            IsAsCOALs();
            if (!isSize) return;
            Change(sw, "Spread", rim.Angle = 90);
            IsAsCOALs();
            // Where it can't go by them both are told, and only once.
            sw = SolidWorksFor(part);
            (rim.Count, rim.Angle) = (6, over);
            sw.Hides = d => d.Owner.Name == "Rim" && d.Name == "D2";
            Assert.Equal("“Rim” doesn’t follow “Spread”, “Rim holes” in Equations: change its numbers by hand too.", Assert.Single(Build(sw, part).Notes()));
        }

        [Fact]
        public void Tells_of_a_step_which_sizes_COAL_knows_no_way_for()
        {
            // The middle of a bend that doesn't stand at the part's own, and one that isn't in Equations at all: that is told of the whole part.
            var cage = Read().Single(s => (string)s["key"]! == "curved-cage");
            cage["steps"]!.Single(s => (string)s["name"]! == "Teeth")["loose"] = new JArray("Bend radius", "Tooth pitch");
            var part = Part(cage);
            Assert.Equal("“Teeth” doesn’t follow “Bend radius”, “Tooth pitch” in Equations: change its numbers by hand too.", Assert.Single(Build(SolidWorksFor(part), part).Notes()));
            var sw = SolidWorksFor(part);
            sw.Takes = e => !e.StartsWith("\"Tooth pitch\" = ");
            Assert.Contains("“Teeth” doesn’t follow “Bend radius” in Equations: change its numbers by hand too.", Build(sw, part).Notes());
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

        private const string OneByOne = "“Hole row”: SolidWorks made no copies of “First hole”, so COAL drew them one by one. They do not follow your sizes: change them by hand too.";

        [Fact]
        public void Draws_the_copies_when_SolidWorks_makes_no_pattern_and_holds_them_too()
        {
            var part = Get("plate");
            var sw = SolidWorksFor(part);
            foreach (var way in new[] { "row", "FeatureLinearPattern5" }) sw.Refuses.Add(way);
            Assert.Equal(new[] { OneByOne }, Build(sw, part).Notes());
            Assert.Equal("Cut", sw.Get("Hole row").GetTypeName2());
            var copies = sw.SketchOf("Hole row");
            Assert.Equal((3, true), (copies.Segments.Count, copies.HeldBySolidWorks));
            // They have no number of a row, and that is told by then. Nor is one of theirs taken for it: these are as deep as they are apart.
            sw = SolidWorksFor(PlateWith(thick: 12));
            foreach (var way in new[] { "row", "FeatureLinearPattern5" }) sw.Refuses.Add(way);
            Assert.Equal(new[] { OneByOne }, Build(sw, PlateWith(thick: 12)).Notes());
            Assert.DoesNotContain(sw.Equations, e => e.Contains("@Hole row"));
            // Nothing of what was tried first is left behind.
            Assert.DoesNotContain(sw.Made, n => n.GetTypeName2() == "RefAxis");
        }

        [Fact]
        public void Says_which_sketch_is_still_loose()
        {
            var part = Get("plate");
            var sw = SolidWorksFor(part);
            foreach (var way in new[] { "row", "FeatureLinearPattern5", "FullyDefineSketch" }) sw.Refuses.Add(way);
            Assert.Equal(new[] { OneByOne, "Some lines can still be dragged in the sketch of “Hole row”. Fully define it before you change it." }, Build(sw, part).Notes());
        }

        [Fact]
        public void Lets_SolidWorks_hold_what_it_would_not_take_from_COAL()
        {
            var part = Get("plate");
            var sw = SolidWorksFor(part);
            sw.Refuses.Add("AddHorizontalDimension2");
            sw.Refuses.Add("AddAlongXDimension");
            // Those are no numbers of theirs, and stay when one of theirs is changed.
            Assert.Equal(new[] { PlainPart("Body", "First hole") }, Build(sw, part).Notes());
            Assert.True(sw.SketchOf(part.Steps[0].Name).HeldBySolidWorks);
            Assert.Contains("a tie was not taken: distance", Log(sw));
            Assert.Matches(@"“Body” sketch: \d+ relations and \d+ dimensions, \d+ not taken; SolidWorks holds the rest with plain numbers", Log(sw));

            // The other way of measuring the same thing is tried first.
            sw = SolidWorksFor(part);
            sw.Refuses.Add("AddHorizontalDimension2");
            Build(sw, part);
            Assert.False(sw.SketchOf(part.Steps[0].Name).HeldBySolidWorks);
        }

        private static string PlainPart(params string[] steps) =>
            $"Part of the sketch of {string.Join(", ", steps.Select(s => $"“{s}”"))} doesn’t follow your sizes: SolidWorks holds it with plain numbers. When you change a size, change those by hand too.";

        [Theory]
        // By what is drawn, one stands above the other in the window of a sleeve, in the grip of a knob, in a bent cage and in a turned stud.
        [InlineData("sgVERTICALPOINTS2D", "sleeve", "Window")]
        [InlineData("sgVERTICALPOINTS2D", "knob", "Stop hole", "Grip")]
        [InlineData("sgVERTICALPOINTS2D", "curved-cage", "Body", "Left window", "Tooth")]
        [InlineData("sgVERTICALPOINTS2D", "ball-stud", "Stud", "Ring groove")]
        [InlineData("sgTANGENT", "ball-stud", "Stud", "Ring groove")]
        [InlineData("sgHORIZONTAL2D", "plate", "Body")]
        public void Sees_that_a_relation_was_not_made_and_tells_whose_sketch_follows_only_in_part(string relation, string key, params string[] steps)
        {
            // As for a name that it doesn't know, SolidWorks says nothing. COAL took that for done, and wrote “all tied down”.
            var part = Get(key);
            var sw = SolidWorksFor(part);
            sw.Relations.Remove(relation);
            Assert.Equal(new[] { PlainPart(steps) }, Build(sw, part).Notes());
            foreach (var step in steps)
            {
                Assert.True(sw.SketchOf(step).HeldBySolidWorks);
                Assert.Matches($@"“{step}” sketch: \d+ relations and \d+ dimensions(, \d+ with nothing to do)?, \d+ not taken; SolidWorks holds the rest with plain numbers", Log(sw));
            }
            // Only what COAL's numbers hold follows the sizes, and that still does.
            Assert.Contains(sw.Equations, e => e.Contains($"@{steps[0]} sketch\" = "));
            // In a part that has none of these sizes nothing follows them anyway.
            sw = SolidWorksFor(part);
            sw.Relations.Remove(relation);
            Assert.Empty(Build(sw, new PartToBuild(part.Steps, part.Volumes, part.Centres, Array.Empty<SizeValue>())).Notes());
        }

        [Fact]
        public void Asks_by_the_older_name_where_SolidWorks_knows_only_that()
        {
            foreach (var key in new[] { "sleeve", "knob", "curved-cage", "ball-stud" })
            {
                var sw = SolidWorksFor(Get(key));
                sw.Relations.Remove("sgVERTICALPOINTS2D");
                sw.Relations.Add("sgVERTPOINTS2D");
                Assert.Empty(Build(sw, Get(key)).Notes());
                Assert.All(sw.Made.OfType<MadeUpSolidWorks.SketchNode>(), s => Assert.False(s.HeldBySolidWorks, Log(sw)));
                Assert.DoesNotContain("not taken", Log(sw));
            }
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
            // None of its numbers is COAL's any more: so it is known which sizes it goes by no longer.
            Assert.Equal("“Body” doesn’t follow “Length”, “Width” in Equations: change its numbers by hand too.", Assert.Single(Build(sw, part).Notes()));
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
            sw.KeepsPointsApart = !joins;
            if (otherLanguage) sw.Refuses.Add("Point1@Origin");
            if (noMerge) sw.Refuses.Add("sgMERGEPOINTS");
            Assert.Empty(Build(sw, part).Notes());
            Assert.All(sw.Made.OfType<MadeUpSolidWorks.SketchNode>(), s => Assert.False(s.HeldBySolidWorks, Log(sw)));
        }

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public void Knows_the_two_halves_of_a_circle_apart_whichever_way_each_runs(bool against)
        {
            // They have the same ends. Asked with the edge's own numbers, the circle under one that runs against it answers with a place on the other.
            var sw = new MadeUpSolidWorks { RunsAgainst = (_, _) => against };
            // Askew to where the circle counts from: else the wrong place could fall on the right one.
            P3 On(double degrees) => new P3(1, 2 + 4 * Math.Cos(degrees * Math.PI / 180), 3 + 4 * Math.Sin(degrees * Math.PI / 180));
            P3 middle = new P3(1, 2, 3), one = On(20), other = On(200), front = On(110), back = On(290);
            EdgeInfo Half(P3 from, P3 by, P3 to) => SolidWorksCad.Edge((SolidWorks.Interop.sldworks.IEdge)new MadeUpSolidWorks.SomeEdge(sw, "half", 8, middle) { Ring = new MadeUpShape.Ring(middle, new P3(1, 0, 0), 4, from, by, to) }.Proxy);
            foreach (var (half, by) in new[] { (Half(one, front, other), front), (Half(other, back, one), back), (Half(one, back, other), back) })
                Assert.True(half.Half is P3 at && at.DistanceTo(by) < 1e-6, $"{half.Half}");
            Assert.True(Half(one, front, other).IsAt(Half(other, front, one)));
            Assert.False(Half(one, front, other).IsAt(Half(one, back, other)));
            // Of a straight one its ends tell all.
            Assert.Null(SolidWorksCad.Edge((SolidWorks.Interop.sldworks.IEdge)new MadeUpSolidWorks.SomeEdge(sw, "straight", 0, one, other).Proxy).Half);
        }

        [Fact]
        public void Marks_threads_on_the_right_edges()
        {
            (string, double, double, string)[] Marks(PartToBuild part)
            {
                var sw = SolidWorksFor(part);
                Assert.Empty(Build(sw, part).Notes());
                return sw.Made.Where(n => n.GetTypeName2() == "CosmeticThread").Select(m =>
                    (((MadeUpSolidWorks.SomeEdge)m.With["edge"]).Name, Math.Round((double)m.With["diameter"], 3), Math.Round((double)m.With["depth"], 3), (string)m.With["note"])).ToArray();
            }
            // The shaft's from its far end, and the hole's: as wide as COAL draws them, and with its words.
            Assert.Equal(new[] { ("6 at 29.5", 4.917, 18.0, "M6 × 1"), ("2.5 at 0", 3.0, 6.0, "M3 × 0.5") }, Marks(Stud(("M6 × 1", 4.917), ("M3 × 0.5", 3))));
            // Of a page from before: by its numbers, as wide as the bottom of the thread on the shaft, and as the thread in the hole.
            Assert.Equal(new[] { ("6 at 29.5", 4.773, 18.0, "Ø6 x 1"), ("2.5 at 0", 3.0, 6.0, "Ø3 x 0.5") }, Marks(Stud()));
        }

        [Fact]
        public void Names_the_step_that_SolidWorks_opens_no_sketch_for()
        {
            var sw = SolidWorksFor(Get("plate"));
            (sw.Locked, sw.LockStopsAll) = (true, true);
            Assert.Equal("“Body”: SolidWorks opened no sketch.", Assert.Throws<DesignException>(() => Build(sw, Get("plate"))).Message);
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
