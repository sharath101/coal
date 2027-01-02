using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

namespace Coal.Design.Tests
{
    public class PartBuilderTests
    {
        public sealed record Sample(string Key, IReadOnlyList<Step> Steps, IReadOnlyList<double> Volumes, IReadOnlyList<double[]?> Centres, IReadOnlyList<ThreadStep> Threads);

        private static IReadOnlyList<Sample> Read(string file) =>
            JArray.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, file)))
                .Select(s => new Sample((string)s["key"]!, Bridge.Steps(s["steps"]), s["volumes"]!.ToObject<double[]>()!, s["centres"]!.ToObject<double[]?[]>()!, Bridge.Threads(s["threads"])))
                .ToList();
        public static readonly IReadOnlyList<Sample> Samples = Read("samples.json");
        public static IEnumerable<object[]> Keys => Samples.Select(s => new object[] { s.Key });
        private static Sample Get(string key) => Samples.Single(s => s.Key == key);
        /// <summary>The ways of cutting a thread as the page sends them.</summary>
        internal static readonly IReadOnlyList<ThreadWay> Ways = JsonConvert.DeserializeObject<ThreadWay[]>(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "thread-ways.json")))!;

        private static void Build(StandInCad cad, Sample s)
        {
            new PartBuilder(cad, marks: s.Threads.Count == 0).Build(s.Steps, s.Volumes, s.Centres);
            new ThreadCutter(cad, Ways).Make(s.Threads, _ => System.Threading.Tasks.Task.CompletedTask).GetAwaiter().GetResult();
        }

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
            foreach (var mark in s.Threads.SelectMany(t => t.Marks))
                cad.AllEdges.Add(new EdgeInfo { Handle = mark, Diameter = mark.Edge, Middle = new P3(mark.At[0], mark.At[1], mark.At[2]) });
            int Of(StandInCad.Asked asked) => s.Steps.ToList().FindIndex(x => x.Name == asked.Name);
            // A thread may be made of more than one thing: they share what it takes.
            ThreadStep? Thread(StandInCad.Asked asked) => asked.What == "thread" ? null : s.Threads.FirstOrDefault(t => asked.Name == t.Name || asked.Name == t.Name + " starts");
            // What it takes of a neck beyond a step, 1 mm3 at each, is put back by a pull from there on, the way that goes.
            bool IsNeck(StandInCad.Asked asked) => asked.What == "pull" && asked.Name.EndsWith(" neck");
            List<P3> Necks(ThreadStep t) => t.Cut!.Ends.Where(e => e.Circle != null).Select(e => t.Cut.At(e.At + (e == t.Cut.Ends[1] ? 1 : -1) * t.Cut.Sign * e.Far / 2, 0)).ToList();
            P3 Groove(ThreadStep t)
            {
                var (middle, necks) = (t.Middle!, t.Cut == null ? new List<P3>() : Necks(t));
                double Of(double own, Func<P3, double> of) => (own * t.Takes + necks.Sum(of)) / (t.Takes + necks.Count);
                return new P3(Of(middle[0], p => p.X), Of(middle[1], p => p.Y), Of(middle[2], p => p.Z));
            }
            cad.Effect = asked => IsNeck(asked) ? 1
                : Thread(asked) is ThreadStep t ? -(t.Takes + (t.Cut == null ? 0 : Necks(t).Count)) / cad.Made.Count(m => Thread(m) == t)
                : Of(asked) is int i && i < 0 ? 0
                : s.Volumes[i] * (turnedWrong?.Invoke(asked) ?? 1) / cad.Made.Count(m => m.Name == asked.Name);
            cad.Where = asked => IsNeck(asked) ? asked.Drawing!.Plane.At(asked.Drawing.Outlines[0][0].Start, asked.Drawing.Level + (asked.Flipped ? -1 : 1) * asked.Depth / 2)
                : Thread(asked) is ThreadStep t ? Groove(t)
                : Of(asked) is int i && i >= 0 && s.Centres[i] is double[] c ? new P3(c[0], c[1], c[2]) : default;
            return cad;
        }

        [Theory, MemberData(nameof(Keys))]
        public void Builds_every_sample_step_by_step(string key)
        {
            var s = Get(key);
            var cad = StandIn(s);
            Build(cad, s);
            // Its threads come behind all the steps. One of them can be more than one thing.
            var inOrder = s.Steps.Where(x => x.Do != "thread").Select(x => x.Name).Concat(s.Threads.Select(t => t.Name)).ToList();
            Assert.Equal(inOrder, cad.Made.Select(m => Regex.Replace(m.Name, " (starts|neck)$", "")).Distinct());
            Assert.Equal(s.Volumes.Sum() - s.Threads.Sum(t => t.Takes), cad.Material().Volume, 6);
            // Every number is tied to the designer's sizes, and nothing was left to say.
            Assert.Equal(inOrder, cad.Driven.Distinct());
            Assert.Empty(cad.Noted);
        }

        [Theory, MemberData(nameof(Keys))]
        public void Builds_every_sample_without_patterns_where_it_can_be_drawn(string key)
        {
            var s = Get(key);
            var cad = StandIn(s);
            cad.Refuses = asked => asked.What is "row" or "turn" or "mirror";
            Build(cad, s);
            // A thread is never drawn copy by copy: what repeats one is marked, and so is one whose starts can't be turned round.
            var cut = s.Threads.Where(t => t.Cut?.Starts == 1).ToList();
            Assert.Equal(s.Volumes.Sum() - cut.Sum(t => t.Takes), cad.Material().Volume, 6);
            Assert.Equal(s.Threads.Except(cut).Select(t => t.Name), cad.Made.Where(m => m.What == "thread").Select(m => m.Name).Distinct());
        }

        /// <summary>What SolidWorks is asked to draw for each of these parts, as `backend/test/planned-parts.mjs` reads it.</summary>
        private static string Planned(IEnumerable<Sample> samples)
        {
            object Point(P2 p) => new[] { Math.Round(p.A, 6) + 0.0, Math.Round(p.B, 6) + 0.0 };
            double[] Place(P3 p) => new[] { p.X, p.Y, p.Z }.Select(v => Math.Round(v, 9) + 0.0).ToArray();
            object Outlines(StandInCad.Asked m) => m.Drawing!.Outlines.Select(o => o.Select(p => p.Is switch
            {
                Piece.Kind.Circle => (object)new { circle = Point(p.Start), diameter = p.Diameter },
                Piece.Kind.Arc => new { from = Point(p.Start), through = Point(p.Through), to = Point(p.End) },
                _ => new { from = Point(p.Start), to = Point(p.End) },
            }));
            object One(StandInCad cad, StandInCad.Asked m) => m.Cut is ThreadCut cut
                // A groove that winds: its outline on a plane through its line, where on that plane the line is, where along it the winding begins, and how it goes on.
                ? new { what = m.What, name = m.Name, plane = cut.Plane, level = cut.Level, way = cut.Way, about = cut.About, from = cut.From, lead = cut.Lead, @long = cut.Long, left = cut.Left, outlines = Outlines(m) }
                : m.Drawing?.Tilt is Tilt tilt
                // On a plane of its own: where that is and what its outline counts along, which way it goes from there, how far, and how far back.
                ? new
                {
                    what = m.What,
                    name = m.Name,
                    lies = new[] { tilt.Lies.Origin, tilt.Lies.First, tilt.Lies.Second }.Select(Place),
                    way = Place(default(P3).Along(tilt.Way, (m.What == "pull") == m.Flipped ? -1 : 1)),
                    depth = Math.Round(m.Depth, 6),
                    back = Math.Round(m.Back, 6),
                    narrows = m.Narrows,
                    outlines = Outlines(m),
                }
                : m.Drawing == null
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
                        outlines = Outlines(m),
                    };
            // As patterns, and once more with every copy drawn, which is what is left when SolidWorks makes none. The threads are the same both times: once is enough.
            var planned = samples.SelectMany(s => new[] { false, true }.Select(drawn =>
            {
                var cad = StandIn(s);
                if (drawn) cad.Refuses = asked => asked.What is "row" or "turn" or "mirror";
                Build(cad, drawn ? s with { Threads = Array.Empty<ThreadStep>() } : s);
                return new { key = s.Key, drawn, made = cad.Made.Select(m => One(cad, m)).ToList() };
            }));
            return JsonConvert.SerializeObject(planned, Formatting.Indented) + "\n";
        }

        /// <summary>
        /// Writes down what SolidWorks would be asked to draw, the grooves of threads too. `backend/test/add-in.test.ts`
        /// builds it with COAL's own CAD kernel and holds it to the same volumes, so the add-in's geometry
        /// is proven without a SolidWorks. Run with COAL_WRITE_PLANNED=1 after a change to it.
        /// </summary>
        [Fact]
        public void Asks_for_what_the_kernel_test_builds()
        {
            var text = Planned(Samples);
            var file = Path.Combine(AppContext.BaseDirectory, "../../../../planned.json");
            if (Environment.GetEnvironmentVariable("COAL_WRITE_PLANNED") == "1") File.WriteAllText(file, text);
            Assert.Equal(File.ReadAllText(file).Replace("\r\n", "\n"), text.Replace("\r\n", "\n"));
        }

        [Fact]
        public void Plans_the_grooves_of_threads_with_all_that_it_takes_to_build_them()
        {
            var samples = Read("thread-samples.json");
            var planned = JArray.Parse(Planned(samples)).Where(p => !(bool)p["drawn"]!).ToDictionary(p => (string)p["key"]!, p => p["made"]!);
            JToken Made(string key, string what) => planned[key].Single(m => (string)m["what"]! == what);
            var screw = Made("bone screw", "thread cut");
            Assert.Equal("XY 0 +X 0 -0.9125 1.75 11.9125 False", string.Join(" ", new[] { "plane", "level", "way", "about", "from", "lead", "long", "left" }.Select(k => screw[k]!.ToString())));
            // Its outline as it is drawn: straight out from the surface, both walls, the two roundings and the flat between them.
            Assert.Equal(new[] { 2, 2, 3, 2, 3, 2, 2, 2 }, screw["outlines"]![0]!.Select(p => p.Count()));
            // The second start is the first groove turned round its line, and what is put back beyond a step is one pull.
            var starts = Made("two starts in a hole", "turn");
            Assert.Equal(("XY", 2, 360.0, "-9,3"), ((string)starts["plane"]!, (int)starts["count"]!, (double)starts["by"]!, string.Join(",", starts["about"]!.Select(v => (double)v))));
            Assert.Equal("thread cut", (string)planned["two starts in a hole"][(int)starts["of"]![0]!]!["what"]!);
            var neck = Made("partly threaded screw", "pull");
            var end = samples.Single(s => s.Key == "partly threaded screw").Threads[0].Cut!.Ends[1];
            Assert.Equal(("YZ", 16.0, end.Far, false), ((string)neck["plane"]!, (double)neck["level"]!, (double)neck["depth"]!, (bool)neck["up"]!));
            // Its circles, the one as wide as the neck first.
            Assert.Equal(end.Circle!.Pieces.Select(p => p.Diameter), neck["outlines"]![0]!.Select(p => (double)p["diameter"]!));
            Assert.Equal(2.6, end.Circle.Pieces[0].Diameter);
            Assert.Equal(new[] { "row", "row", "row" }, planned["plate with rows"].Select(m => (string)m["what"]!).Where(w => w == "row"));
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
            // They are right, but only as the sizes are now.
            Assert.Equal(new[] { "“Other end”: SolidWorks made no copies of “End hole”, so COAL drew them one by one. They do not follow your sizes: change them by hand too." }, cad.Noted);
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
            // As a page sends it that is from before threads were cut.
            var s = Read("samples.json").Single(x => x.Key == "stud") with { Threads = Array.Empty<ThreadStep>() };
            foreach (var step in s.Steps) step.Mark = null;
            var cad = StandIn(s);
            Build(cad, s);
            var marks = cad.Made.Where(m => m.What == "thread").ToList();
            // On the shaft from its far end, as wide as the bottom of the thread; in the hole as wide as the thread.
            Assert.Equal(new[] { ("Ø6 x 1", 18.0), ("Ø3 x 0.5", 6.0) }, marks.Select(m => (m.Axis!, m.Depth)));
            Assert.Empty(cad.Lost);

            cad = StandIn(s);
            cad.Refuses = asked => asked.What == "thread";
            Build(cad, s);
            Assert.Equal(new[] { "“Outside thread”: SolidWorks put no thread mark here. Add it by hand: Ø6 x 1, 18 mm.", "“Tapped hole”: SolidWorks put no thread mark here. Add it by hand: Ø3 x 0.5, 6 mm." }, cad.Noted);
            // For its drawing, each with the round edge that it would start at.
            Assert.Equal(new[] { "Ø6 x 1 @ 29.5, 0, 0, 3", "Ø3 x 0.5 @ 0, 0, 0, 1.25" }, cad.Lost);

            // Where every thread comes behind the steps, the steps mark none.
            cad = StandIn(s);
            new PartBuilder(cad, marks: false).Build(s.Steps, s.Volumes, s.Centres);
            Assert.DoesNotContain(cad.Made, m => m.What == "thread");
        }

        [Theory]
        // What a drawing calls a thread only COAL knows: a bone screw's by its core too, and one in inches by its own name.
        [InlineData(4, 1.75, "'mark': { 'words': 'Ø4.00 × 1.75 PITCH, CORE Ø1.90, FIRST 2.00 PLAIN', 'width': 1.9 }", "Ø4.00 × 1.75 PITCH, CORE Ø1.90, FIRST 2.00 PLAIN", 1.9)]
        [InlineData(6.35, 1.27, "'mark': { 'words': '1/4-20', 'width': 6.35 }", "1/4-20", 6.35)]
        // A page from before tells none: then it goes by its numbers, and is as wide as a machine thread, over its core on a shaft and outside in a hole.
        [InlineData(6, 1, "", "Ø6 x 1", null)]
        [InlineData(4.5, 1.75, "", "Ø4.5 x 1.75", null)]
        public void Writes_on_a_mark_what_COAL_tells_of_it(double diameter, double pitch, string mark, string words, double? width)
        {
            string told = mark == "" ? "" : ", " + mark;
            var steps = Bridge.Steps(JArray.Parse(FormattableString.Invariant($@"[
                {{ 'do': 'thread', 'name': 'On a shaft', 'face': '+X', 'at': [[3, 0], [-3, 0]], 'skip': 2, 'length': 10, 'diameter': {diameter}, 'pitch': {pitch}{told} }},
                {{ 'do': 'hole', 'name': 'In a hole', 'plane': 'YZ', 'at': [[0, 0]], 'from': 20, 'to': 0, 'diameter': 1, 'thread': {{ 'depth': 6, 'diameter': {diameter}, 'pitch': {pitch} }}{told} }}
            ]")));
            var cad = new StandInCad { Effect = _ => -1 };
            foreach (var (wide, at) in new[] { (diameter, new P3(20, 3, 0)), (diameter, new P3(20, -3, 0)), (diameter, new P3(24, 9, 0)), (1, new P3(20, 0, 0)) }) cad.AllEdges.Add(new EdgeInfo { Handle = at, Diameter = wide, Middle = at });
            new PartBuilder(cad).Build(steps, null);
            var marks = cad.Made.Where(m => m.What == "thread").ToList();
            Assert.All(marks, m => Assert.Equal(words, m.Axis));
            // On each of the two shafts that were meant and not on the one that reaches further, from its end to where the thread ends.
            Assert.Equal(new[] { (new P3(20, 3, 0), 12.0), (new P3(20, -3, 0), 12), (new P3(20, 0, 0), 6) }, marks.Select(m => (m.Edge!.Middle, m.Depth)));
            double core = width ?? diameter - 1.226869 * pitch;
            Assert.Equal(new[] { core, core, width ?? diameter }, marks.Select(m => m.Width));
            Assert.Empty(cad.Noted);
        }

        [Fact]
        public void Marks_every_copy_of_a_tapped_hole_that_it_draws()
        {
            // Onto an open part copies are drawn one by one. SolidWorks carries a mark along with a pattern, and there is none here: without marks of their own they would be plain holes, on the drawing too.
            var steps = Bridge.Steps(JArray.Parse(@"[
                { 'do': 'hole', 'name': 'Tapped', 'plane': 'XY', 'at': [[-9, 3]], 'from': 8, 'to': 0, 'diameter': 3.3, 'counterbore': { 'diameter': 6, 'depth': 2 }, 'thread': { 'diameter': 4, 'pitch': 0.7, 'depth': 5 }, 'mark': { 'words': 'M4 × 0.7', 'width': 4 } },
                { 'do': 'hole', 'name': 'Plain', 'plane': 'XY', 'at': [[-9, 6]], 'from': 8, 'to': 0, 'diameter': 3.3 },
                { 'do': 'repeat_row', 'name': 'Row', 'of': 'Tapped', 'axis': 'X', 'spacing': 9, 'count': 3 },
                { 'do': 'mirror', 'name': 'Other side', 'of': ['Row', 'Plain'], 'plane': 'XZ' },
                { 'do': 'mirror', 'name': 'From below', 'of': ['Tapped'], 'plane': 'XY' }
            ]"));
            P3[] Mouths(params (double, double, double)[] at) => at.Select(p => new P3(p.Item1, p.Item2, p.Item3)).ToArray();
            var mouths = Mouths((-9, 3, 6), (0, 3, 6), (9, 3, 6), (-9, -3, 6), (0, -3, 6), (9, -3, 6), (-9, 3, -6));
            var cad = new StandInCad { Effect = _ => -1 };
            // Each hole has a round edge at its other end too, and the plain ones have edges as wide.
            foreach (var at in mouths.Concat(mouths.Select(p => new P3(p.X, p.Y, 0))).Concat(Mouths((-9, 6, 8), (-9, -6, 8)))) cad.AllEdges.Add(new EdgeInfo { Handle = at, Diameter = 3.3, Middle = at });
            var made = new PartBuilder(cad).Build(steps, null);
            var marks = cad.Made.Where(m => m.What == "thread").ToList();
            Assert.Equal(mouths, marks.Select(m => m.Edge!.Middle));
            Assert.All(marks, m => Assert.Equal(("M4 × 0.7", 4.0, 5.0), (m.Axis!, m.Width, m.Depth)));
            Assert.Equal(new[] { "Tapped thread", "Row thread", "Row thread", "Other side thread", "Other side thread", "Other side thread", "From below thread" }, marks.Select(m => m.Name));
            Assert.Empty(cad.Noted);
            // All of it goes when it is taken back.
            Assert.All(marks, m => Assert.Contains(m, made));

            // Where a copy has no edge for its mark, that is told of it as of any other.
            cad = new StandInCad { Effect = _ => -1, AllEdges = cad.AllEdges.Where(e => e.Middle.X < 5).ToList() };
            new PartBuilder(cad).Build(steps, null);
            Assert.Equal(new[] { "“Row”: SolidWorks put no thread mark here. Add it by hand: M4 × 0.7, 5 mm.", "“Other side”: SolidWorks put no thread mark here. Add it by hand: M4 × 0.7, 5 mm." }, cad.Noted);
            // There is none that it could start at.
            Assert.Equal(new[] { "M4 × 0.7", "M4 × 0.7" }, cad.Lost);
        }

        [Fact]
        public void Leaves_the_marks_of_a_pattern_to_SolidWorks()
        {
            // A part from before threads were cut: its steps mark them, and its copies are one pattern, with which SolidWorks takes the mark along.
            var s = Read("samples.json").Single(x => x.Key == "tapped-plate") with { Threads = Array.Empty<ThreadStep>() };
            var cad = StandIn(s);
            foreach (var x in new[] { -10, 0, 10 }) foreach (var y in new[] { 5, -5 }) cad.AllEdges.Add(new EdgeInfo { Handle = (x, y), Diameter = 2.5, Middle = new P3(x, y, 4) });
            Build(cad, s);
            Assert.Equal(new[] { "row", "mirror" }, cad.Made.Select(m => m.What).Where(w => w is "row" or "mirror"));
            Assert.Equal(new P3(-10, 5, 4), Assert.Single(cad.Made, m => m.What == "thread").Edge!.Middle);
            // Where SolidWorks makes none, each copy that is drawn has its own.
            cad = StandIn(s);
            cad.Refuses = asked => asked.What is "row" or "mirror";
            foreach (var x in new[] { -10, 0, 10 }) foreach (var y in new[] { 5, -5 }) cad.AllEdges.Add(new EdgeInfo { Handle = (x, y), Diameter = 2.5, Middle = new P3(x, y, 4) });
            Build(cad, s);
            Assert.Equal(6, cad.Made.Where(m => m.What == "thread").Select(m => m.Edge!.Middle).Distinct().Count());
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
            Assert.Matches(@"^“Hole row” came out wrong: it changed the volume by -43\.\d+ mm³ and should change it by -86\.\d+\. Nothing was kept\.$", e.Message);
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
        public void Keeps_nothing_of_the_step_it_was_stopped_at_or_failed_in_either()
        {
            // The hole itself is cut, and then its wider mouth fails. In the designer's own part that hole would stay, and nobody would say so.
            var s = Get("knob");
            foreach (var fails in new Exception[] { new StoppedException("you stopped it"), new InvalidOperationException("SolidWorks is gone for a moment") })
            {
                var cad = StandIn(s);
                int cuts = 0;
                cad.Refuses = asked => asked.Name == "Shaft hole" && ++cuts == 2 ? throw fails : false;
                Assert.Same(fails, Assert.ThrowsAny<Exception>(() => Build(cad, s)));
                Assert.Equal(2, cuts);
                Assert.Empty(cad.Made);
            }
        }

        [Fact]
        public void Takes_a_stop_at_a_mark_for_no_mark_that_could_not_be_made()
        {
            var s = Get("stud");
            var cad = StandIn(s);
            cad.Refuses = asked => asked.What == "thread" ? throw new StoppedException("you stopped it") : false;
            Assert.Throws<StoppedException>(() => new PartBuilder(cad).Build(s.Steps, s.Volumes, s.Centres));
            Assert.Empty(cad.Noted);
        }

        [Theory]
        // Another kind of step, and what one can hold: the plane it is drawn on, its outline, a piece of that, and the edges it works on.
        [InlineData("'do': 'loft'", "the step loft")]
        [InlineData("'do': 'cut', 'plane': 'ZX', 'outline': { 'shape': 'circle', 'diameter': 2 }, 'from': 5, 'to': 0", "the plane ZX")]
        [InlineData("'do': 'cut', 'plane': 'XY', 'outline': { 'shape': 'star' }, 'from': 5, 'to': 0", "the outline star")]
        [InlineData("'do': 'cut', 'plane': 'XY', 'outline': { 'shape': 'curve', 'pieces': [{ 'spline': [[0, 0], [1, 1]] }] }, 'from': 5, 'to': 0", "a piece that is no line, arc or circle")]
        [InlineData("'do': 'round', 'edges': [{ 'pick': 'longest' }], 'radius': 1", "edges by longest")]
        public void Names_the_step_that_only_a_newer_COAL_can_make_and_keeps_nothing(string step, string unknown)
        {
            var steps = Bridge.Steps(JArray.Parse($"[{{ 'do': 'pull', 'name': 'Body', 'plane': 'XY', 'outline': {{ 'shape': 'circle', 'diameter': 6 }}, 'from': 0, 'to': 5 }}, {{ 'name': 'New one', {step} }}]"));
            var cad = new StandInCad { Effect = _ => 1 };
            var e = Assert.Throws<TooOldException>(() => new PartBuilder(cad).Build(steps, null));
            Assert.Equal("COAL in SolidWorks needs an update for this: it doesn’t know the step “New one” yet. Ask us for it.", e.Message);
            // What of it is new here is for us.
            Assert.Equal(unknown, e.Unknown);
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
        public void Marks_the_thread_of_a_hole_that_is_there_already()
        {
            // “Tap this hole M4”, said of one that the designer has drilled: that hole once more, with its thread. SolidWorks has nothing to take away then.
            IReadOnlyList<Step> Tap(string more = "'thread': { 'diameter': 4, 'pitch': 0.7, 'depth': 5 }, 'mark': { 'words': 'M4 × 0.7', 'width': 4 }") => Bridge.Steps(JArray.Parse(
                $"[{{ 'do': 'hole', 'name': 'Tap', 'plane': 'XY', 'at': [[-9, 3], [9, 3]], 'from': 8, 'to': 2, 'diameter': 3.3{(more == "" ? "" : ", " + more)} }}, {{ 'do': 'mirror', 'name': 'Other side', 'of': ['Tap'], 'plane': 'XZ' }}]"));
            EdgeInfo Edge(double x, double y, double z, double wide = 3.3) => new EdgeInfo { Handle = (x, y, z), Diameter = wide, Middle = new P3(x, y, z) };
            // Each has an edge where it opens, one of them behind a bevel, and one at its floor.
            EdgeInfo[] Holes(double y) => new[] { Edge(-9, y, 2), Edge(-9, y, 7.5), Edge(9, y, 2), Edge(9, y, 8), Edge(9, y, 8, 5) };
            StandInCad Cad(params EdgeInfo[] edges) => new StandInCad { AllEdges = edges.ToList() };
            foreach (bool refuses in new[] { false, true })
            {
                var cad = Cad(Holes(3).Concat(Holes(-3)).ToArray());
                // SolidWorks makes no such cut at all, or one that does nothing.
                cad.Refuses = asked => refuses && asked.What == "cut";
                var made = new PartBuilder(cad).Build(Tap(), null);
                Assert.Equal(new[] { new P3(-9, 3, 7.5), new P3(9, 3, 8), new P3(-9, -3, 7.5), new P3(9, -3, 8) }, made.Select(m => ((StandInCad.Asked)m).Edge!.Middle));
                Assert.Equal(made, cad.Made);
                Assert.All(cad.Made, m => Assert.Equal(("thread", "M4 × 0.7", 4.0, 5.0), (m.What, m.Axis!, m.Width, m.Depth)));
                Assert.Empty(cad.Noted);
            }
            // Where SolidWorks takes no mark they add it themselves, as for any thread: nothing is wrong with what was asked for.
            var stubborn = Cad(Holes(3).Concat(Holes(-3)).ToArray());
            stubborn.Refuses = asked => asked.What == "thread";
            Assert.Empty(new PartBuilder(stubborn).Build(Tap(), null));
            Assert.Equal(4, stubborn.Lost.Count);
            Assert.Equal("“Tap”: SolidWorks put no thread mark here. Add it by hand: M4 × 0.7, 5 mm.", stubborn.Noted[0]);

            void Refused(StandInCad cad, IReadOnlyList<Step> steps, IReadOnlyList<double>? volumes = null)
            {
                Assert.Contains("“Tap” c", Assert.Throws<DesignException>(() => new PartBuilder(cad).Build(steps, volumes)).Message);
                Assert.Empty(cad.Made);
            }
            // One of the two isn't there; or only something that ends where the hole would end; or one that is wider.
            Refused(Cad(Holes(3).Take(2).ToArray()), Tap());
            Refused(Cad(Edge(-9, 3, 2), Edge(9, 3, 2)), Tap());
            Refused(Cad(Edge(-9, 3, 8, 3.4), Edge(9, 3, 8, 3.4)), Tap());
            // A hole without a thread has nothing to add, and in a whole part COAL knows what each step has to take.
            Refused(Cad(Holes(3)), Tap(""));
            Refused(Cad(Holes(3)), Tap(), new[] { -102.6, -102.6 });
        }

        [Fact]
        public void Tells_which_sizes_a_step_does_not_follow()
        {
            // COAL knows of these that nothing of the step can follow them: the designer reads so, of a pattern and of what works on edges too.
            var s = Read("samples.json").Single(x => x.Key == "knob");
            foreach (var (step, i) in s.Steps.Select((x, i) => (x, i))) step.Loose = i % 2 == 0 ? new[] { $"Size {i}", "Another" } : Array.Empty<string>();
            string[] Loose(Func<Step, bool> of) => s.Steps.Where(of).SelectMany(x => x.Loose.Select(size => $"{x.Name}: {size}")).ToArray();
            var cad = StandIn(s);
            Build(cad, s);
            Assert.Equal(Loose(_ => true), cad.NotFollowed);
            Assert.Contains("Rim: Size 4", cad.NotFollowed);
            Assert.Contains("Hub edge: Size 8", cad.NotFollowed);
            // Copies that are drawn one by one follow no size at all, and that is told by then.
            cad = StandIn(s);
            cad.Refuses = asked => asked.What == "turn";
            Build(cad, s);
            Assert.Equal(Loose(x => x.Do != "repeat_circle"), cad.NotFollowed);
            Assert.Equal(new[] { "Rim", "Stops" }, cad.Noted.Select(n => Regex.Match(n, "^“(.+)”: SolidWorks made no copies of “.+”, so COAL drew them one by one\\.").Groups[1].Value));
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

        [Fact]
        public void Takes_nothing_back_by_itself_in_a_part_that_is_thrown_away_whole()
        {
            var s = Get("plate");
            var cad = StandIn(s, asked => asked.Name == "Hole row" ? 0.5 : 1);
            Assert.Throws<DesignException>(() => new PartBuilder(cad, isNew: true).Build(s.Steps, s.Volumes, s.Centres));
            Assert.Equal(new[] { "Body", "First hole" }, cad.Made.Select(m => m.Name));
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
            IReadOnlyList<object> Pick(EdgePick p) => EdgePicker.Pick(new[] { p }, faces, edges, () => Array.Empty<object>());
            Assert.Equal(new[] { rim }, Pick(new EdgePick { Pick = "face", Face = "+Z", Which = "outside" }));
            Assert.Equal(new[] { rim, hole }, Pick(new EdgePick { Pick = "face", Face = "+Z", Which = "all" }));
            Assert.Empty(Pick(new EdgePick { Pick = "face", Face = "-X", Which = "all" }));
            Assert.Equal(new[] { upright }, Pick(new EdgePick { Pick = "along", Axis = "Z" }));
            Assert.Equal(new[] { hole }, Pick(new EdgePick { Pick = "circles", Diameter = 3.5 }));
        }

        [Fact]
        public void Knows_an_edge_again_by_where_it_is()
        {
            var (left, right, top, low) = (new P3(-3, 0, 4), new P3(3, 0, 4), new P3(0, 3, 4), new P3(0, -3, 4));
            EdgeInfo Arc(string h, P3 from, P3 to, P3? half) => new EdgeInfo { Handle = h, Diameter = 6, Middle = new P3(0, 0, 4), Start = from, End = to, Half = half };
            string? Again(EdgeInfo one, params EdgeInfo[] now) => (string?)one.Among(now)?.Handle;
            var side = Line("a side", left, right);
            Assert.Equal("the same side", Again(side, Line("another", left, top), Line("the same side", right, left)));
            Assert.Null(Again(side, Line("a shorter one", left, new P3(2, 0, 4)), Arc("bent", left, right, top)));
            // Two halves of one circle have the same two ends.
            var (upper, lower) = (Arc("the upper half", left, right, top), Arc("the lower half", right, left, low));
            Assert.Equal("the lower half", Again(Arc("picked", left, right, low), upper, lower));
            // Of a piece the whole circle, where it is whole; and never another piece.
            var whole = Arc("whole", right, right, null);
            Assert.Equal("whole", Again(upper, side, whole));
            Assert.Null(Again(Arc("a quarter", top, right, null), upper, lower));
            // Where a whole one begins is nothing to go by.
            Assert.Equal("whole", Again(Arc("picked", left, left, null), upper, whole));
            Assert.Null(Again(whole, new EdgeInfo { Handle = "wider", Diameter = 8, Middle = new P3(0, 0, 4), Start = right, End = right }));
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
            public System.Threading.Tasks.Task<object> Build(string n, string d, int p, PartToBuild b, Tell tell) => System.Threading.Tasks.Task.FromResult(Built(n, p, b));
            private object Built(string n, int p, PartToBuild b) => Do($"build {n} {p} {b.Steps.Count} {b.Volumes.Count} {b.Centres.Count} {string.Join(",", b.Sizes.Select(s => $"{s.Name}={s.Value}{s.Unit}"))}");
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
            public IReadOnlyList<TestPart> Tested = Array.Empty<TestPart>();
            public async System.Threading.Tasks.Task<object> SelfTest(IReadOnlyList<TestPart> p, IReadOnlyList<(string Key, string Of, DrawingPlan Plan)> d, Tell tell)
            {
                Tested = p;
                for (int i = 0; i < p.Count; i++) await tell("parts", i, p.Count);
                return await System.Threading.Tasks.Task.FromResult(Do($"selfTest {p.Count} {string.Join(",", d.Select(x => $"{x.Key} of {x.Of} {x.Plan.Sizes.Length}"))}"));
            }
            public object LogText() => Do("log");
            public readonly List<string> Logged = new();
            public void Log(string words) => Logged.Add(words);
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
            Assert.Equal(7, (int)r["result"]!["bridge"]!);
        }

        /// <summary>What a designer reads where the page asks for something that this COAL in SolidWorks has never heard of.</summary>
        private const string NeedsUpdate = "COAL in SolidWorks needs an update before it can do this. Ask us for it.";

        [Fact]
        public void Does_only_what_is_on_its_list()
        {
            var a = new Actions();
            foreach (var what in new[] { "runMacro", "RunCommand", "delete", "", "Build" })
            {
                var r = Ask(a, new { id = "q", @do = what, path = "C:\\x" });
                Assert.False((bool)r["ok"]!);
                Assert.Equal(NeedsUpdate, (string?)r["error"]);
            }
            Assert.Empty(a.Asked);
        }

        [Fact]
        public void Asks_for_an_update_where_the_page_leaves_out_what_it_needs()
        {
            var a = new Actions();
            foreach (var question in new object[] { new { id = "1" }, new { id = "1", @do = "sheet" }, new { id = "1", @do = "draw", project = "P", design = "Grip" } })
                Assert.Equal(NeedsUpdate, (string?)Ask(a, question)["error"]);
            Assert.Empty(a.Asked);
            Assert.Equal(new[] { "asked with no “do”", "asked with no “name”", "a drawing with no plan" }.Select(what => $"Not done: {NeedsUpdate} ({what})"), a.Logged);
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
        public void Reads_the_threads_the_ways_and_the_changes_of_a_test_part()
        {
            var a = new Actions();
            var question = JObject.Parse(@"{ 'id': '1', 'do': 'selfTest', 'ways': [{ 'name': 'a way', 'goes': 'line', 'call': 'newer', 'turned': true, 'onlyTested': true }],
                'parts': [{ 'key': 'k', 'name': 'n', 'steps': [{ 'do': 'pull', 'name': 'Shaft' }], 'volumes': [100], 'everyWay': true, 'changes': [{ 'size': 'Length', 'to': 45, 'volumeMm3': 12.5, 'middle': [4, 5, 6] }],
                    'threads': [{ 'do': 'thread', 'name': 'T', 'volume': -7, 'middle': [1, 2, 3], 'links': {}, 'marks': [], 'loose': ['Length'] },
                                { 'do': 'repeat_curve', 'name': 'R', 'of': ['T'], 'plane': 'XY', 'centre': [0, -40], 'turn': 20, 'count': 3, 'volume': -14, 'middle': null, 'links': {}, 'marks': [] }] },
                    { 'key': 'plain', 'name': 'p', 'steps': [], 'volumes': [] }] }");
            Assert.True((bool)Ask(a, question)["ok"]!);
            var (part, plain) = (a.Tested[0], a.Tested[1]);
            Assert.Equal((true, "Length", 45.0, 12.5, "4,5,6"), (part.EveryWay, part.Changes[0].Size, part.Changes[0].To, part.Changes[0].VolumeMm3, string.Join(",", part.Changes[0].Middle)));
            // The middle of a bend, and the middle of what its copies take, are two things.
            var (one, bend) = (part.Part.Threads[0], part.Part.Threads[1]);
            Assert.Equal((7.0, "1,2,3", "Length"), (one.Takes, string.Join(",", one.Middle!), one.Loose[0]));
            Assert.Equal((14.0, null, "0,-40", "T"), (bend.Takes, bend.Middle, string.Join(",", bend.Centre!), bend.Sources()[0]));
            var way = Assert.Single(part.Part.Ways);
            Assert.Equal(("a way", "line", "newer", true, true, false), (way.Name, way.Goes, way.Call, way.Turned, way.OnlyTested, way.Body));
            Assert.Equal((false, 0, 0), (plain.EveryWay, plain.Changes.Count, plain.Part.Threads.Count));
            // The add-in has none of its own: where the page tells none, its threads are marked.
            question.Remove("ways");
            Ask(a, question);
            Assert.Empty(a.Tested[0].Part.Ways);
        }

        [Fact]
        public void Says_how_far_it_is_only_to_a_page_that_asks()
        {
            var a = new Actions();
            var part = new { key = "k", name = "n", steps = Array.Empty<object>(), volumes = Array.Empty<double>() };
            var said = new List<string>();
            // An older page takes what it doesn't know for a refusal: it hears nothing until the answer.
            Ask(a, new { id = "1", @do = "selfTest", parts = new object[] { part } }, said);
            Assert.Empty(said);
            Ask(a, new { id = "2", @do = "selfTest", progress = true, parts = new object[] { part, part } }, said);
            Assert.Equal(new[] { "{\"id\":\"2\",\"doing\":\"parts\",\"done\":0,\"of\":2}", "{\"id\":\"2\",\"doing\":\"parts\",\"done\":1,\"of\":2}" }, said);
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
                Assert.Equal("the file is not at an address on the web. Please tell us.", (string?)Ask(a, new { id = "1", @do = "upload", key = "k", url, headers = new { } })["error"]);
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
            public System.Threading.Tasks.Task<object> Build(string n, string d, int p, PartToBuild b, Tell tell) => rest.Build(n, d, p, b, tell);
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
            public System.Threading.Tasks.Task<object> SelfTest(IReadOnlyList<TestPart> p, IReadOnlyList<(string Key, string Of, DrawingPlan Plan)> d, Tell tell) => rest.SelfTest(p, d, tell);
            public object LogText() => rest.LogText();
            public void Log(string words) { }
        }

        [Fact]
        public async System.Threading.Tasks.Task Answers_what_touches_no_part_while_SolidWorks_is_busy_and_does_nothing_else_then()
        {
            var a = new Slow();
            var bridge = new Bridge(a, _ => { });
            async System.Threading.Tasks.Task<JObject> Say(object question) => JObject.Parse(await bridge.Answer(JsonConvert.SerializeObject(question)));
            var plan = JArray.Parse(System.IO.File.ReadAllText("drawings.json"))[0]["plan"]!;
            var drawing = Say(new { id = "1", @do = "draw", project = "P", design = "Grip", plan });
            Assert.True((bool)(await Say(new { id = "2", @do = "piece", key = "k", from = 786432 }))["ok"]!);
            Assert.True((bool)(await Say(new { id = "3", @do = "give", key = (string?)null, data = "AAAA" }))["ok"]!);
            // A page that is loaded again in the middle of it knows that it is in SolidWorks, and somebody who wonders what goes on reads the log.
            Assert.Equal(7, (int)(await Say(new { id = "3a", @do = "hello" }))["result"]!["bridge"]!);
            Assert.True((bool)(await Say(new { id = "3b", @do = "log" }))["ok"]!);
            foreach (var other in new[] { "undo", "openPart", "shape", "sheets", "collect" })
            {
                var busy = await Say(new { id = "4", @do = other, project = "P", design = "Grip" });
                Assert.Equal("SolidWorks is still busy with the last thing you asked for. Wait until it is done.", (string?)busy["error"]);
                // That is no refusal of what was asked: the page keeps nothing of it.
                Assert.Equal("stopped", (string?)busy["reason"]);
            }
            Assert.False(drawing.IsCompleted);
            a.Drawing.SetResult(new { });
            Assert.True((bool)(await drawing)["ok"]!);
            Assert.True((bool)(await Say(new { id = "5", @do = "undo" }))["ok"]!);
            Assert.Equal(new[] { "piece k 786432", "give new AAAA", "log", "undo" }, a.Asked);
        }

        [Fact]
        public void Says_what_went_wrong_and_never_throws()
        {
            var r = Ask(new Actions { Fails = new DesignException("No part is open.") }, new { id = "1", @do = "undo" });
            Assert.Equal("No part is open.", (string?)r["error"]);
            Assert.Null(r["reason"]);
            r = Ask(new Actions { Fails = new StoppedException("you stopped it") }, new { id = "1", @do = "undo" });
            Assert.Equal(("you stopped it", "stopped"), ((string?)r["error"], (string?)r["reason"]));
            // What nobody foresaw is a fault of ours. Taken for a refusal, the assistant would change a sound part for it.
            r = Ask(new Actions { Fails = new InvalidOperationException("secret path C:\\x") }, new { id = "1", @do = "undo" });
            Assert.Equal(("something unexpected went wrong (InvalidOperationException). The log says more.", "unexpected"), ((string?)r["error"], (string?)r["reason"]));
            // What only a newer one can do is none, and has words of its own.
            r = Ask(new Actions { Fails = new TooOldException("the step loft", "the step “Loft”") }, new { id = "1", @do = "undo" });
            Assert.Null(r["reason"]);
        }

        [Fact]
        public async System.Threading.Tasks.Task Answers_even_what_it_cannot_read()
        {
            var answer = JObject.Parse(await new Bridge(new Actions(), _ => { }).Answer("not json"));
            Assert.Equal((false, "unexpected"), ((bool)answer["ok"]!, (string?)answer["reason"]));
        }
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
