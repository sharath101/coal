using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

namespace Coal.Design.Tests
{
    public class PartBuilderTests
    {
        public sealed record Sample(string Key, IReadOnlyList<Step> Steps, IReadOnlyList<double> Volumes, IReadOnlyList<double[]?> Centres);

        public static readonly IReadOnlyList<Sample> Samples =
            JArray.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "samples.json")))
                .Select(s => new Sample((string)s["key"]!, Bridge.Steps(s["steps"]), s["volumes"]!.ToObject<double[]>()!, s["centres"]!.ToObject<double[]?[]>()!))
                .ToList();
        public static IEnumerable<object[]> Keys => Samples.Select(s => new object[] { s.Key });
        private static Sample Get(string key) => Samples.Single(s => s.Key == key);

        private static void Build(StandInCad cad, Sample s) => new PartBuilder(cad).Build(s.Steps, s.Volumes, s.Centres);

        /// <summary>A stand-in where each step of a sample does what it should and where it should, spread over what it made.</summary>
        private static StandInCad StandIn(Sample s, Func<StandInCad.Asked, double>? turnedWrong = null)
        {
            var cad = new StandInCad();
            var anyEdge = new object();
            foreach (var looks in new[] { "+X", "-X", "+Y", "-Y", "+Z", "-Z" })
                cad.AllFaces.Add(new FaceInfo { Looks = looks, OutsideEdges = new[] { anyEdge }, AllEdges = new[] { anyEdge } });
            cad.AllEdges.Add(new EdgeInfo { Handle = anyEdge, IsLine = true, Start = new P3(0, 0, 0), End = new P3(0, 0, 5) });
            cad.AllEdges.Add(new EdgeInfo { Handle = anyEdge, Diameter = 4.5 });
            // The stud's shaft, from its far end to its collar, and the hole in the other end.
            foreach (var (diameter, x) in new[] { (6.0, 29.5), (6.0, 3.0), (2.5, 0.0), (2.5, 8.0) })
                cad.AllEdges.Add(new EdgeInfo { Handle = (diameter, x), Diameter = diameter, Middle = new P3(x, 0, 0) });
            int Of(StandInCad.Asked asked) => s.Steps.ToList().FindIndex(x => x.Name == asked.Name);
            cad.Effect = asked => Of(asked) is int i && i < 0 ? 0
                : s.Volumes[i] * (turnedWrong?.Invoke(asked) ?? 1) / cad.Made.Count(m => m.Name == asked.Name);
            cad.Where = asked => Of(asked) is int i && i >= 0 && s.Centres[i] is double[] c ? new P3(c[0], c[1], c[2]) : default;
            return cad;
        }

        [Theory, MemberData(nameof(Keys))]
        public void Builds_every_sample_step_by_step(string key)
        {
            var s = Get(key);
            var cad = StandIn(s);
            Build(cad, s);
            Assert.Equal(s.Steps.Select(x => x.Name), cad.Made.Select(m => m.Name.Replace("hole thread", "hole")).Distinct());
            Assert.Equal(s.Volumes.Sum(), cad.Material().Volume, 6);
            // Every step's numbers are tied to the designer's sizes, and nothing was left to say.
            Assert.Equal(s.Steps.Where(x => x.Do != "thread").Select(x => x.Name), cad.Driven.Distinct());
            Assert.Empty(cad.Noted);
        }

        [Theory, MemberData(nameof(Keys))]
        public void Builds_every_sample_without_patterns_where_it_can_be_drawn(string key)
        {
            var s = Get(key);
            var cad = StandIn(s);
            cad.Refuses = asked => asked.What is "row" or "turn" or "mirror";
            // Teeth that stand across the plane of their bend can only be made as a pattern.
            if (key == "curved-cage")
            {
                Assert.Contains("SolidWorks made no pattern", Assert.Throws<DesignException>(() => Build(cad, s)).Message);
                Assert.Empty(cad.Made);
                return;
            }
            Build(cad, s);
            Assert.Equal(s.Volumes.Sum(), cad.Material().Volume, 6);
        }

        /// <summary>
        /// Writes down what SolidWorks would be asked to draw. `backend/test/add-in.test.ts` builds
        /// it with COAL's own CAD kernel and holds it to the same volumes, so the add-in's geometry
        /// is proven without a SolidWorks. Run with COAL_WRITE_PLANNED=1 after a change to it.
        /// </summary>
        [Fact]
        public void Asks_for_what_the_kernel_test_builds()
        {
            object Point(P2 p) => new[] { Math.Round(p.A, 6) + 0.0, Math.Round(p.B, 6) + 0.0 };
            object One(StandInCad cad, StandInCad.Asked m) => m.Drawing == null
                ? new
                {
                    what = m.What,
                    name = m.Name,
                    // What it repeats, by its place in this list.
                    of = m.Of.Select(o => cad.Made.IndexOf((StandInCad.Asked)o)),
                    plane = m.Plane?.Name,
                    axis = m.What == "thread" ? null : m.Axis,
                    about = Point(m.AxisPoint),
                    by = Math.Round(m.Depth, 6),
                    count = m.Count,
                    bothWays = m.BothWays,
                    flipped = m.Flipped,
                }
                : (object)new
                    {
                        what = m.What,
                        name = m.Name,
                        plane = m.Drawing!.Plane.Name,
                        level = Math.Round(m.Drawing.Level, 6),
                        depth = Math.Round(m.Depth, 6),
                        narrows = m.Narrows,
                        // SolidWorks pulls the way the plane faces and cuts the other way.
                        up = m.What == "pull" ? !m.Flipped : m.Flipped,
                        axisPoint = Point(m.AxisPoint),
                        axis = m.Axis,
                        outlines = m.Drawing.Outlines.Select(o => o.Select(p => p.Is switch
                        {
                            Piece.Kind.Circle => (object)new { circle = Point(p.Start), diameter = p.Diameter },
                            Piece.Kind.Arc => new { from = Point(p.Start), through = Point(p.Through), to = Point(p.End) },
                            _ => new { from = Point(p.Start), to = Point(p.End) },
                        })),
                    };
            // As patterns, and once more with every copy drawn, which is what is left when SolidWorks makes none.
            var planned = Samples.SelectMany(s => new[] { false, true }.Where(drawn => !drawn || s.Key != "curved-cage").Select(drawn =>
            {
                var cad = StandIn(s);
                if (drawn) cad.Refuses = asked => asked.What is "row" or "turn" or "mirror";
                Build(cad, s);
                return new { key = s.Key, drawn, made = cad.Made.Select(m => One(cad, m)).ToList() };
            }));
            var text = JsonConvert.SerializeObject(planned, Formatting.Indented) + "\n";
            var file = Path.Combine(AppContext.BaseDirectory, "../../../../planned.json");
            if (Environment.GetEnvironmentVariable("COAL_WRITE_PLANNED") == "1") File.WriteAllText(file, text);
            Assert.Equal(File.ReadAllText(file).Replace("\r\n", "\n"), text.Replace("\r\n", "\n"));
        }

        [Fact]
        public void Draws_a_row_of_holes_as_one_cut()
        {
            var cad = StandIn(Get("plate"));
            cad.Refuses = asked => asked.What == "row";
            Build(cad, Get("plate"));
            var row = Assert.Single(cad.Made, m => m.Name == "Hole row");
            Assert.Equal(new[] { -6.0, 6, 18 }, row.Drawing!.Outlines.Select(o => o[0].Start.A));
        }

        [Fact]
        public void Makes_a_row_as_one_pattern_and_turns_it_when_it_goes_the_wrong_way()
        {
            var s = Get("plate");
            var cad = StandIn(s);
            Build(cad, s);
            var row = Assert.Single(cad.Made, m => m.Name == "Hole row");
            Assert.Equal(("row", "X", 12.0, 4, false), (row.What, row.Axis, row.Depth, row.Count, row.Flipped));
            Assert.Equal(new[] { "First hole" }, row.Of.Select(o => ((StandInCad.Asked)o).Name));

            // This SolidWorks runs the other way: as much is taken, but on the other side of the first hole.
            cad = StandIn(s);
            var right = cad.Where;
            cad.Where = asked => asked.What == "row" && !asked.Flipped ? new P3(-42, 0, 1.5) : right(asked);
            Build(cad, s);
            Assert.True(Assert.Single(cad.Made, m => m.Name == "Hole row").Flipped);
        }

        [Fact]
        public void Draws_the_copies_when_a_pattern_comes_out_wrong()
        {
            var s = Get("sunk-plate");
            var cad = StandIn(s, asked => asked.What == "mirror" ? 0.5 : 1);
            Build(cad, s);
            Assert.All(cad.Made.Where(m => m.Name == "Other end"), m => Assert.Equal("cut", m.What));
            Assert.Contains(cad.Said, w => w.Contains("drawn one by one"));
        }

        [Fact]
        public void Notices_a_step_in_the_wrong_place()
        {
            var s = Get("plate");
            var cad = StandIn(s);
            var right = cad.Where;
            cad.Where = asked => asked.Name == "First hole" ? new P3(18, 0, 1.5) : right(asked);
            var e = Assert.Throws<DesignException>(() => Build(cad, s));
            Assert.Contains("“First hole” came out in the wrong place", e.Message);
            Assert.Empty(cad.Made);
        }

        [Fact]
        public void Lets_a_rounding_differ_by_what_two_programs_differ_but_no_more()
        {
            // At Jayon on 26 December 2026: right in SolidWorks, and refused for 0.02 mm3 too much.
            var steps = Bridge.Steps(JArray.Parse(@"[
                { 'do': 'pull', 'name': 'Body', 'plane': 'XY', 'outline': { 'shape': 'circle', 'at': [0, 0], 'diameter': 6 }, 'from': 0, 'to': 5, 'names': {} },
                { 'do': 'round', 'name': 'Edges', 'edges': [{ 'pick': 'face', 'face': '+Z', 'which': 'all' }], 'radius': 0.6, 'names': {} }
            ]"));
            object? Try(double rounding)
            {
                var cad = new StandInCad { Effect = asked => asked.What == "round" ? rounding : 1945.75 };
                cad.AllFaces.Add(new FaceInfo { Looks = "+Z", AllEdges = new[] { new object() } });
                return new PartBuilder(cad).Build(steps, new[] { 1945.75, -10.17 });
            }
            Assert.NotNull(Try(-10.195));
            Assert.Throws<DesignException>(() => Try(-10.4));
        }

        [Fact]
        public void Marks_threads_where_they_start_and_says_so_when_it_cannot()
        {
            var s = Get("stud");
            var cad = StandIn(s);
            Build(cad, s);
            var marks = cad.Made.Where(m => m.What == "thread").ToList();
            // On the shaft from its far end, as wide as the bottom of the thread; in the hole as wide as the thread.
            Assert.Equal(new[] { ("M6 x 1", 18.0), ("M3 x 0.5", 6.0) }, marks.Select(m => (m.Axis!, m.Depth)));

            cad = StandIn(s);
            cad.Refuses = asked => asked.What == "thread";
            Build(cad, s);
            Assert.Equal(2, cad.Noted.Count);
            Assert.Contains("Add it by hand: M6 x 1, 18 mm", cad.Noted[0]);
        }

        [Fact]
        public void Goes_on_after_a_pattern_that_could_not_be_drawn()
        {
            var s = Get("curved-cage");
            var cad = StandIn(s);
            var hole = Get("plate").Steps[1];
            cad.Effect = asked => asked.Name == hole.Name ? -28.863 : s.Volumes[s.Steps.ToList().FindIndex(x => x.Name == asked.Name)];
            cad.Where = asked => asked.Name == hole.Name ? new P3(-18, 0, 1.5) : new P3(s.Centres[s.Steps.ToList().FindIndex(x => x.Name == asked.Name)]![0], s.Centres[s.Steps.ToList().FindIndex(x => x.Name == asked.Name)]![1], s.Centres[s.Steps.ToList().FindIndex(x => x.Name == asked.Name)]![2]);
            new PartBuilder(cad).Build(s.Steps.Append(hole).ToList(), s.Volumes.Append(-28.863).ToList(), s.Centres.Append(new[] { -18, 0, 1.5 }).ToList());
            Assert.Contains(cad.Made, m => m.Name == hole.Name);
        }

        [Fact]
        public void Mirrors_again_what_was_mirrored()
        {
            // One lobe, across to the other end, and both to the other side: four corners alike.
            var steps = Bridge.Steps(JArray.Parse(@"[
                { 'do': 'pull', 'name': 'Body', 'plane': 'XY', 'outline': { 'shape': 'rectangle', 'at': [0, 0], 'length': 20, 'width': 10, 'corner': 0 }, 'from': 0, 'to': 2, 'names': {} },
                { 'do': 'pull', 'name': 'Lobe one', 'plane': 'XY', 'outline': { 'shape': 'circle', 'at': [10, 5], 'diameter': 6 }, 'from': 0, 'to': 2, 'names': {} },
                { 'do': 'mirror', 'name': 'Lobe two', 'of': ['Lobe one'], 'plane': 'YZ', 'names': {} },
                { 'do': 'mirror', 'name': 'Other side', 'of': ['Lobe one', 'Lobe two'], 'plane': 'XZ', 'names': {} }
            ]"));
            var cad = new StandInCad { Effect = _ => 1 };
            new PartBuilder(cad).Build(steps, null);
            var lobes = cad.Made.Where(m => m.Name != "Body").SelectMany(m => m.Drawing!.Outlines).Select(o => o[0].Start);
            Assert.Equal(new[] { (10.0, 5.0), (-10, 5), (10, -5), (-10, -5) }, lobes.Select(p => (p.A, p.B)));
        }

        [Fact]
        public void Tries_the_other_way_when_a_cut_goes_wrong()
        {
            var s = Get("plate");
            // This SolidWorks cuts the way the plane faces, so the first try misses the part.
            var cad = StandIn(s, asked => asked.What == "cut" && !asked.Flipped ? 0 : 1);
            Build(cad, s);
            Assert.All(cad.Made.Where(m => m.What == "cut"), m => Assert.True(m.Flipped));
            Assert.Equal(3, cad.Made.Count);
        }

        [Fact]
        public void Keeps_nothing_when_a_step_comes_out_wrong()
        {
            var s = Get("plate");
            var cad = StandIn(s, asked => asked.Name == "Hole row" ? 0.5 : 1);
            var e = Assert.Throws<DesignException>(() => Build(cad, s));
            Assert.Contains("“Hole row” came out wrong", e.Message);
            Assert.Empty(cad.Made);
        }

        [Fact]
        public void Keeps_nothing_when_solidworks_refuses_a_step()
        {
            var s = Get("sunk-plate");
            var cad = StandIn(s);
            cad.Refuses = asked => asked.What == "round";
            var e = Assert.Throws<DesignException>(() => Build(cad, s));
            Assert.Contains("can't make that size on these edges", e.Message);
            Assert.Empty(cad.Made);
        }

        [Fact]
        public void Adds_to_an_open_part_with_no_volume_to_go_by()
        {
            var hole = Get("plate").Steps[1];
            var cad = new StandInCad { Effect = asked => asked.Flipped ? -28.9 : 0 };
            Assert.Single(new PartBuilder(cad).Build(new[] { hole }, null));
            cad = new StandInCad();
            var e = Assert.Throws<DesignException>(() => new PartBuilder(cad).Build(new[] { hole }, null));
            Assert.Contains("changed nothing", e.Message);
            Assert.Empty(cad.Made);
        }

        [Fact]
        public void Uses_the_edges_the_designer_selected()
        {
            var edge = new object();
            var cad = new StandInCad { Selected = { edge }, Effect = _ => -1 };
            var round = new Step { Do = "round", Name = "R", Radius = 0.5, Edges = new[] { new EdgePick { Pick = "selected" } } };
            Assert.Single(new PartBuilder(cad).Build(new[] { round }, null));
            cad.Selected.Clear();
            Assert.Throws<DesignException>(() => new PartBuilder(cad).Build(new[] { round }, null));
        }
    }

    public class EdgePickerTests
    {
        private static EdgeInfo Line(object h, P3 a, P3 b) => new EdgeInfo { Handle = h, IsLine = true, Start = a, End = b };

        [Fact]
        public void Finds_edges_by_where_they_are()
        {
            object rim = "rim", hole = "hole", low = "low", upright = "upright", slanted = "slanted";
            var faces = new[]
            {
                new FaceInfo { Looks = "+Z", Level = 3, OutsideEdges = new[] { rim }, AllEdges = new[] { rim, hole } },
                new FaceInfo { Looks = "+Z", Level = 1, OutsideEdges = new[] { low }, AllEdges = new[] { low } },
                new FaceInfo { Looks = null, Level = 9, OutsideEdges = new[] { slanted }, AllEdges = new[] { slanted } },
            };
            var edges = new[]
            {
                Line(upright, new P3(5, 5, 0), new P3(5, 5, 3)),
                Line(slanted, new P3(0, 0, 0), new P3(1, 0, 3)),
                new EdgeInfo { Handle = hole, Diameter = 3.5 },
            };
            IReadOnlyList<object> Pick(EdgePick p) => EdgePicker.Pick(new[] { p }, faces, edges, Array.Empty<object>());
            Assert.Equal(new[] { rim }, Pick(new EdgePick { Pick = "face", Face = "+Z", Which = "outside" }));
            Assert.Equal(new[] { rim, hole }, Pick(new EdgePick { Pick = "face", Face = "+Z", Which = "all" }));
            Assert.Empty(Pick(new EdgePick { Pick = "face", Face = "-X", Which = "all" }));
            Assert.Equal(new[] { upright }, Pick(new EdgePick { Pick = "along", Axis = "Z" }));
            Assert.Equal(new[] { hole }, Pick(new EdgePick { Pick = "circles", Diameter = 3.5 }));
        }
    }

    public class BridgeTests
    {
        private sealed class Actions : IBridgeActions
        {
            public readonly List<string> Asked = new();
            public Exception? Fails;
            private object Do(string what) { Asked.Add(what); return Fails != null ? throw Fails : new { }; }
            public object Hello() => new { bridge = Bridge.Version, addIn = "x", solidworks = "y" };
            public object OpenPart() => Do("openPart");
            public object Build(string n, string d, int p, PartToBuild b) => Do($"build {n} {p} {b.Steps.Count} {b.Volumes.Count} {b.Centres.Count} {string.Join(",", b.Sizes.Select(s => $"{s.Name}={s.Value}{s.Unit}"))}");
            public object Change(IReadOnlyList<Step> s, IReadOnlyList<DimensionChange> d) => Do($"change {s.Count} {d[0].Dimension}={d[0].To}");
            public object Undo() => Do("undo");
            public object Shape(string? known) => Do($"shape {known ?? "unknown"}");
            public object Sheets() => Do("sheets");
            public object Sheet(string name) => Do($"sheet {name}");
            public async System.Threading.Tasks.Task<object> Draw(string p, string d, DrawingPlan plan, Tell tell)
            {
                await tell("views", 0, plan.Views.Length);
                await tell("sizes", 2, plan.Sizes.Length);
                return Do($"draw {d} {plan.Sheet.Width}x{plan.Sheet.Height} {plan.Scale[0]}:{plan.Scale[1]} {string.Join(",", plan.Views.Select(v => v.Key))} {plan.Sizes.Length}");
            }
            public object Collect(string p, string d) => Do("collect");
            public object Piece(string k, long from) => Do($"piece {k} {from}");
            public object Give(string? k, string data) => Do($"give {k ?? "new"} {data}");
            public System.Threading.Tasks.Task<object> Upload(string k, Uri u, IReadOnlyDictionary<string, string> h) => System.Threading.Tasks.Task.FromResult(Do($"upload {k} {u.Host} {h.Count}"));
            public System.Threading.Tasks.Task<object> Open(string p, string d, int v, IReadOnlyList<VersionFile> f) => System.Threading.Tasks.Task.FromResult(Do($"open {string.Join(",", f.Select(x => $"{x.Name}={x.Key ?? x.Url!.Host}"))}"));
            public System.Threading.Tasks.Task<object> SelfTest(IReadOnlyList<(string Key, string Name, PartToBuild Part)> p, IReadOnlyList<(string Key, string Of, DrawingPlan Plan)> d) =>
                System.Threading.Tasks.Task.FromResult(Do($"selfTest {p.Count} {string.Join(",", d.Select(x => $"{x.Key} of {x.Of} {x.Plan.Sizes.Length}"))}"));
            public object LogText() => Do("log");
            public void Log(string words) { }
        }

        // The stand-in's work is done at once, so there is nothing to wait for.
        private static JObject Ask(Actions a, object question, List<string>? said = null) =>
            JObject.Parse(new Bridge(a, m => said?.Add(m)).Answer(JsonConvert.SerializeObject(question)).GetAwaiter().GetResult());

        [Fact]
        public void Answers_with_the_id_it_was_asked_with()
        {
            var r = Ask(new Actions(), new { id = "q7", @do = "hello" });
            Assert.Equal("q7", (string?)r["id"]);
            Assert.True((bool)r["ok"]!);
            Assert.Equal(5, (int)r["result"]!["bridge"]!);
        }

        [Fact]
        public void Does_only_what_is_on_its_list()
        {
            var a = new Actions();
            foreach (var what in new[] { "runMacro", "RunCommand", "delete", "", "Build" })
            {
                var r = Ask(a, new { id = "q", @do = what, path = "C:\\x" });
                Assert.False((bool)r["ok"]!);
            }
            Assert.Empty(a.Asked);
        }

        [Fact]
        public void Passes_the_steps_and_the_numbers_on()
        {
            var a = new Actions();
            var step = new { @do = "cut", name = "C", names = new { } };
            var sizes = new[] { new { name = "Length", value = 60, unit = "mm" }, new { name = "Holes", value = 4, unit = "count" } };
            Ask(a, new { id = "1", @do = "build", name = "Plate", designId = "d", proposal = 3, steps = new[] { step }, volumes = new[] { -1.5 }, centres = new double[]?[] { null }, sizes });
            // A proposal from before there were centres and sizes is built as it was.
            Ask(a, new { id = "2", @do = "build", name = "Old", designId = "d", proposal = 1, steps = new[] { step }, volumes = new[] { -1.5 } });
            Ask(a, new { id = "3", @do = "change", steps = new[] { step }, dimensions = new[] { new { dimension = "D1@S", to = 72 } } });
            Assert.Equal(new[] { "build Plate 3 1 1 1 Length=60mm,Holes=4count", "build Old 1 1 1 0 ", "change 1 D1@S=72" }, a.Asked);
        }

        [Fact]
        public void Passes_a_drawing_on_as_COAL_worked_it_out()
        {
            var a = new Actions();
            var plan = JArray.Parse(System.IO.File.ReadAllText("drawings.json"))[0]["plan"]!;
            var said = new List<string>();
            Ask(a, new { id = "1", @do = "draw", project = "P", design = "Grip", plan }, said);
            // How far it is, with the question's own id and no answer in it.
            Assert.Equal(new[] { "{\"id\":\"1\",\"doing\":\"views\",\"done\":0,\"of\":3}", "{\"id\":\"1\",\"doing\":\"sizes\",\"done\":2,\"of\":11}" }, said);
            Ask(a, new { id = "2", @do = "selfTest", parts = Array.Empty<object>(), drawings = new[] { new { of = "grip", plan } } });
            // A page from before there were drawings tests the parts alone.
            Ask(a, new { id = "3", @do = "selfTest", parts = Array.Empty<object>() });
            Assert.Equal(new[] { "draw Grip 297x210 2:1 side,end,cut 11", "selfTest 0 drawing grip of grip 11", "selfTest 0 " }, a.Asked);
            // Half a drawing is none.
            Assert.False((bool)Ask(a, new { id = "4", @do = "draw", project = "P", design = "Grip" })["ok"]!);
            Assert.False((bool)Ask(a, new { id = "5", @do = "draw", project = "P", design = "Grip", plan = new { scale = new[] { 1, 1 } } })["ok"]!);
            Assert.Equal(3, a.Asked.Count);
        }

        [Fact]
        public void Asks_for_a_sheet_and_for_a_part_that_may_be_known()
        {
            var a = new Actions();
            Ask(a, new { id = "1", @do = "sheets" });
            Ask(a, new { id = "2", @do = "sheet", name = "A2" });
            Assert.False((bool)Ask(a, new { id = "3", @do = "sheet" })["ok"]!);
            Ask(a, new { id = "4", @do = "shape" });
            Ask(a, new { id = "5", @do = "shape", known = "as it was" });
            Assert.Equal(new[] { "sheets", "sheet A2", "shape unknown", "shape as it was" }, a.Asked);
        }

        [Fact]
        public void Sends_and_fetches_files_by_web_addresses_only()
        {
            var a = new Actions();
            foreach (var url in new[] { "file:///C:/secret.txt", "\\\\server\\share", "C:\\x", "ftp://x/y" })
                Assert.False((bool)Ask(a, new { id = "1", @do = "upload", key = "k", url, headers = new { } })["ok"]!);
            Assert.Empty(a.Asked);
            Assert.True((bool)Ask(a, new { id = "1", @do = "upload", key = "k", url = "https://files.example.org/a?b=c", headers = new { a = "b" } })["ok"]!);
            object Version(object file) => new { id = "2", @do = "open", project = "P", design = "Grip", version = 3, files = new[] { file } };
            Assert.False((bool)Ask(a, Version(new { name = "Grip.SLDPRT", url = "file:///C:/secret.txt" }))["ok"]!);
            Ask(a, Version(new { name = "Grip.SLDPRT", url = "https://files.example.org/g" }));
            // The page fetched it, and handed it over before.
            Ask(a, Version(new { name = "Grip.SLDPRT", key = "k7" }));
            Assert.Equal(new[] { "upload k files.example.org 1", "open Grip.SLDPRT=files.example.org", "open Grip.SLDPRT=k7" }, a.Asked);
        }

        /// <summary>A drawing that is not finished until it is told to be.</summary>
        private sealed class Slow : IBridgeActions
        {
            private readonly Actions rest = new();
            public readonly System.Threading.Tasks.TaskCompletionSource<object> Drawing = new();
            public List<string> Asked => rest.Asked;
            public System.Threading.Tasks.Task<object> Draw(string p, string d, DrawingPlan plan, Tell tell) => Drawing.Task;
            public object Hello() => rest.Hello();
            public object OpenPart() => rest.OpenPart();
            public object Build(string n, string d, int p, PartToBuild b) => rest.Build(n, d, p, b);
            public object Change(IReadOnlyList<Step> s, IReadOnlyList<DimensionChange> d) => rest.Change(s, d);
            public object Undo() => rest.Undo();
            public object Shape(string? known) => rest.Shape(known);
            public object Sheets() => rest.Sheets();
            public object Sheet(string name) => rest.Sheet(name);
            public object Collect(string p, string d) => rest.Collect(p, d);
            public object Piece(string k, long from) => rest.Piece(k, from);
            public object Give(string? k, string data) => rest.Give(k, data);
            public System.Threading.Tasks.Task<object> Upload(string k, Uri u, IReadOnlyDictionary<string, string> h) => rest.Upload(k, u, h);
            public System.Threading.Tasks.Task<object> Open(string p, string d, int v, IReadOnlyList<VersionFile> f) => rest.Open(p, d, v, f);
            public System.Threading.Tasks.Task<object> SelfTest(IReadOnlyList<(string Key, string Name, PartToBuild Part)> p, IReadOnlyList<(string Key, string Of, DrawingPlan Plan)> d) => rest.SelfTest(p, d);
            public object LogText() => rest.LogText();
            public void Log(string words) { }
        }

        [Fact]
        public async System.Threading.Tasks.Task Hands_files_over_while_SolidWorks_is_busy_and_does_nothing_else_then()
        {
            var a = new Slow();
            var bridge = new Bridge(a, _ => { });
            async System.Threading.Tasks.Task<JObject> Say(object question) => JObject.Parse(await bridge.Answer(JsonConvert.SerializeObject(question)));
            var plan = JArray.Parse(System.IO.File.ReadAllText("drawings.json"))[0]["plan"]!;
            var drawing = Say(new { id = "1", @do = "draw", project = "P", design = "Grip", plan });
            Assert.True((bool)(await Say(new { id = "2", @do = "piece", key = "k", from = 786432 }))["ok"]!);
            Assert.True((bool)(await Say(new { id = "3", @do = "give", key = (string?)null, data = "AAAA" }))["ok"]!);
            Assert.StartsWith("SolidWorks is still busy", (string?)(await Say(new { id = "4", @do = "undo" }))["error"]);
            Assert.False(drawing.IsCompleted);
            a.Drawing.SetResult(new { });
            Assert.True((bool)(await drawing)["ok"]!);
            Assert.True((bool)(await Say(new { id = "5", @do = "undo" }))["ok"]!);
            Assert.Equal(new[] { "piece k 786432", "give new AAAA", "undo" }, a.Asked);
        }

        [Fact]
        public void Says_what_went_wrong_and_never_throws()
        {
            var r = Ask(new Actions { Fails = new DesignException("No part is open.") }, new { id = "1", @do = "undo" });
            Assert.Equal("No part is open.", (string?)r["error"]);
            r = Ask(new Actions { Fails = new InvalidOperationException("secret path C:\\x") }, new { id = "1", @do = "undo" });
            Assert.DoesNotContain("secret", (string?)r["error"]);
        }

        [Fact]
        public async System.Threading.Tasks.Task Answers_even_what_it_cannot_read() =>
            Assert.False((bool)JObject.Parse(await new Bridge(new Actions(), _ => { }).Answer("not json"))["ok"]!);
    }

    public class SafeNamesTests
    {
        [Theory]
        [InlineData("Six-hole plate", "Six-hole plate")]
        [InlineData("..\\..\\Windows", "Windows")]
        [InlineData("a/b:c*?", "abc")]
        [InlineData("  .. ", "Design")]
        [InlineData("CON", "Design")]
        public void Folder_names_stay_inside_coals_folder(string name, string expected) => Assert.Equal(expected, SafeNames.Folder(name));

        [Fact]
        public void Only_solidworks_files_are_written()
        {
            Assert.Equal("plate.sldprt", SafeNames.PartFile("plate.SLDPRT"));
            Assert.Equal("evil.sldprt", SafeNames.PartFile("..\\evil.sldprt"));
            foreach (var name in new[] { "plate.exe", "plate.sldprt.exe", "plate", "plate.swp", "plate.dll" })
                Assert.Throws<DesignException>(() => SafeNames.PartFile(name));
        }
    }
}
