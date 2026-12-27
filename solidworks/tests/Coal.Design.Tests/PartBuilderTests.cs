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
        public sealed record Sample(string Key, IReadOnlyList<Step> Steps, IReadOnlyList<double> Volumes);

        public static readonly IReadOnlyList<Sample> Samples =
            JArray.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "samples.json")))
                .Select(s => new Sample((string)s["key"]!, Bridge.Steps(s["steps"]), s["volumes"]!.ToObject<double[]>()!))
                .ToList();
        public static IEnumerable<object[]> Keys => Samples.Select(s => new object[] { s.Key });
        private static Sample Get(string key) => Samples.Single(s => s.Key == key);

        /// <summary>A stand-in where each step of a sample does to the volume what it should, spread over what it made.</summary>
        private static StandInCad StandIn(Sample s, Func<StandInCad.Asked, double>? turnedWrong = null)
        {
            var cad = new StandInCad();
            var anyEdge = new object();
            foreach (var looks in new[] { "+Z", "-Z" })
                cad.AllFaces.Add(new FaceInfo { Looks = looks, OutsideEdges = new[] { anyEdge }, AllEdges = new[] { anyEdge } });
            cad.AllEdges.Add(new EdgeInfo { Handle = anyEdge, IsLine = true, Start = new P3(0, 0, 0), End = new P3(0, 0, 5) });
            cad.AllEdges.Add(new EdgeInfo { Handle = anyEdge, Diameter = 4.5 });
            cad.Effect = asked =>
            {
                int i = s.Steps.ToList().FindIndex(x => x.Name == asked.Name);
                return s.Volumes[i] * (turnedWrong?.Invoke(asked) ?? 1) / cad.Made.Count(m => m.Name == asked.Name);
            };
            return cad;
        }

        [Theory, MemberData(nameof(Keys))]
        public void Builds_every_sample_step_by_step(string key)
        {
            var s = Get(key);
            var cad = StandIn(s);
            new PartBuilder(cad).Build(s.Steps, s.Volumes);
            Assert.Equal(s.Steps.Select(x => x.Name), cad.Made.Select(m => m.Name).Distinct());
            Assert.Equal(s.Volumes.Sum(), cad.Volume(), 6);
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
            var planned = Samples.Select(s =>
            {
                var cad = StandIn(s);
                new PartBuilder(cad).Build(s.Steps, s.Volumes);
                return new
                {
                    key = s.Key,
                    made = cad.Made.Where(m => m.Drawing != null).Select(m => new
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
                    }),
                };
            });
            var text = JsonConvert.SerializeObject(planned, Formatting.Indented) + "\n";
            var file = Path.Combine(AppContext.BaseDirectory, "../../../../planned.json");
            if (Environment.GetEnvironmentVariable("COAL_WRITE_PLANNED") == "1") File.WriteAllText(file, text);
            Assert.Equal(File.ReadAllText(file).Replace("\r\n", "\n"), text.Replace("\r\n", "\n"));
        }

        [Fact]
        public void Draws_a_row_of_holes_as_one_cut()
        {
            var cad = StandIn(Get("plate"));
            new PartBuilder(cad).Build(Get("plate").Steps, Get("plate").Volumes);
            var row = Assert.Single(cad.Made, m => m.Name == "Hole row");
            Assert.Equal(new[] { -6.0, 6, 18 }, row.Drawing!.Outlines.Select(o => o[0].Start.A));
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
            new PartBuilder(cad).Build(s.Steps, s.Volumes);
            Assert.All(cad.Made.Where(m => m.What == "cut"), m => Assert.True(m.Flipped));
            Assert.Equal(3, cad.Made.Count);
        }

        [Fact]
        public void Keeps_nothing_when_a_step_comes_out_wrong()
        {
            var s = Get("plate");
            var cad = StandIn(s, asked => asked.Name == "Hole row" ? 0.5 : 1);
            var e = Assert.Throws<DesignException>(() => new PartBuilder(cad).Build(s.Steps, s.Volumes));
            Assert.Contains("“Hole row” came out wrong", e.Message);
            Assert.Empty(cad.Made);
        }

        [Fact]
        public void Keeps_nothing_when_solidworks_refuses_a_step()
        {
            var s = Get("sunk-plate");
            var cad = StandIn(s);
            cad.Refuses = asked => asked.What == "round";
            var e = Assert.Throws<DesignException>(() => new PartBuilder(cad).Build(s.Steps, s.Volumes));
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
            public object Build(string n, string d, int p, IReadOnlyList<Step> s, IReadOnlyList<double> v) => Do($"build {n} {p} {s.Count} {v.Count}");
            public object Change(IReadOnlyList<Step> s, IReadOnlyList<DimensionChange> d) => Do($"change {s.Count} {d[0].Dimension}={d[0].To}");
            public object Undo() => Do("undo");
            public object Collect(string p, string d) => Do("collect");
            public System.Threading.Tasks.Task<object> Upload(string k, Uri u, IReadOnlyDictionary<string, string> h) => System.Threading.Tasks.Task.FromResult(Do($"upload {k} {u.Host} {h.Count}"));
            public System.Threading.Tasks.Task<object> Open(string p, string d, int v, IReadOnlyList<(string Name, Uri Url)> f) => System.Threading.Tasks.Task.FromResult(Do($"open {f.Count}"));
            public object SelfTest(IReadOnlyList<(string Key, string Name, IReadOnlyList<Step> Steps, IReadOnlyList<double> Volumes)> p) => Do($"selfTest {p.Count}");
            public object LogText() => Do("log");
            public void Log(string words) { }
        }

        // The stand-in's work is done at once, so there is nothing to wait for.
        private static JObject Ask(Actions a, object question) =>
            JObject.Parse(new Bridge(a).Answer(JsonConvert.SerializeObject(question)).GetAwaiter().GetResult());

        [Fact]
        public void Answers_with_the_id_it_was_asked_with()
        {
            var r = Ask(new Actions(), new { id = "q7", @do = "hello" });
            Assert.Equal("q7", (string?)r["id"]);
            Assert.True((bool)r["ok"]!);
            Assert.Equal(1, (int)r["result"]!["bridge"]!);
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
            Ask(a, new { id = "1", @do = "build", name = "Plate", designId = "d", proposal = 3, steps = new[] { step }, volumes = new[] { -1.5 } });
            Ask(a, new { id = "2", @do = "change", steps = new[] { step }, dimensions = new[] { new { dimension = "D1@S", to = 72 } } });
            Assert.Equal(new[] { "build Plate 3 1 1", "change 1 D1@S=72" }, a.Asked);
        }

        [Fact]
        public void Sends_and_fetches_files_by_web_addresses_only()
        {
            var a = new Actions();
            foreach (var url in new[] { "file:///C:/secret.txt", "\\\\server\\share", "C:\\x", "ftp://x/y" })
                Assert.False((bool)Ask(a, new { id = "1", @do = "upload", key = "k", url, headers = new { } })["ok"]!);
            Assert.Empty(a.Asked);
            Assert.True((bool)Ask(a, new { id = "1", @do = "upload", key = "k", url = "https://files.example.org/a?b=c", headers = new { a = "b" } })["ok"]!);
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
            Assert.False((bool)JObject.Parse(await new Bridge(new Actions()).Answer("not json"))["ok"]!);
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
