using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Threading.Tasks;
using Coal.Design;
using Newtonsoft.Json.Linq;
using Xunit;

namespace Coal.AddIn.Tests
{
    /// <summary>What the page may ask for, done on the made-up SolidWorks.</summary>
    public class ActionsTests
    {
        private const string Design = "0b8f6f0e-5a43-4c65-9d0a-3f6f2a0c9d11";

        /// <summary>A SolidWorks ready for this part. The log goes to the add-in's own file, so steps are told apart by the tree.</summary>
        private static (MadeUpSolidWorks Sw, Actions Actions, PartToBuild Part) Ready(string key)
        {
            var part = SolidWorksCadTests.Get(key);
            var sw = SolidWorksCadTests.SolidWorksFor(part);
            // Each thing that changes the shape belongs to the step of its name; a hole's wider mouth has none of its own.
            int StepOf(MadeUpSolidWorks.Node n) => part.Steps.ToList().FindIndex(s => s.Name == n.Name);
            sw.Effect = n => n.Shapes && StepOf(n) is int i && i >= 0 ? part.Volumes[i] : 0;
            sw.Where = n => StepOf(n) is int i && i >= 0 && part.Centres[i] is double[] c ? new P3(c[0], c[1], c[2]) : default;
            return (sw, new Actions(sw.App), part);
        }

        /// <summary>A part COAL built, still open.</summary>
        private static (MadeUpSolidWorks Sw, Actions Actions, JObject Answer) Built(string key)
        {
            var (sw, actions, part) = Ready(key);
            return (sw, actions, JObject.FromObject(actions.Build("Made up", Design, 3, part)));
        }

        private static JToken Read(Actions actions) => JObject.FromObject(actions.OpenPart())["part"]!;

        [Fact]
        public void Builds_a_part_and_remembers_what_it_was_built_from()
        {
            var (sw, _, answer) = Built("plate");
            Assert.Empty(answer["notes"]!);
            Assert.True((double)answer["facts"]!["volumeMm3"]! > 0);
            Assert.Equal((Design, "3"), (sw.Properties["COAL design"], sw.Properties["COAL proposal"]));
            Assert.Contains("Length=mm", sw.Properties["COAL sizes"]);
            Assert.Contains("=count", sw.Properties["COAL sizes"]);
        }

        [Fact]
        public void Reads_the_designers_sizes_first_and_leaves_out_what_follows_them()
        {
            var (_, actions, _) = Built("plate");
            var dimensions = Read(actions)["dimensions"]!.Select(d => (Name: (string)d["name"]!, Value: (double)d["value"]!, Unit: (string)d["unit"]!)).ToList();
            Assert.Equal(("Length", 60.0, "mm"), dimensions[0]);
            Assert.Contains(dimensions, d => d.Unit == "count" && d.Value == 4);
            Assert.DoesNotContain(dimensions, d => d.Name.Contains("@"));
        }

        [Fact]
        public void Changes_a_size_by_its_name_and_takes_it_back()
        {
            var (sw, actions, _) = Built("plate");
            double Length() => (double)Read(actions)["dimensions"]!.First(d => (string?)d["name"] == "Length")["value"]!;
            actions.Change(Array.Empty<Step>(), new[] { new DimensionChange { Dimension = "Length", To = 72.5 } });
            Assert.Equal(72.5, Length());
            Assert.Equal(0.0725, sw.Made.OfType<MadeUpSolidWorks.SketchNode>().First().Dimensions.Single(d => d.Name == "Length").SystemValue, 9);
            actions.Undo();
            Assert.Equal(60, Length());
        }

        [Fact]
        public void Changes_nothing_when_one_of_the_sizes_is_not_there()
        {
            var (_, actions, _) = Built("plate");
            var e = Assert.Throws<DesignException>(() => actions.Change(Array.Empty<Step>(), new[]
            {
                new DimensionChange { Dimension = "Length", To = 72 }, new DimensionChange { Dimension = "No such size", To = 1 },
            }));
            Assert.Equal("The part has no size called No such size.", e.Message);
            Assert.Equal(60, (double)Read(actions)["dimensions"]![0]!["value"]!);
        }

        // Drawings

        /// <summary>The grip, built, finished and looked at by COAL: what it reads of it is what its drawing is made from.</summary>
        private static (MadeUpSolidWorks Sw, Actions Actions, DrawingPlan Plan) Finished()
        {
            var (sw, actions, _) = Built("grip");
            var (shape, plan) = DrafterTests.Get("grip");
            sw.Finish(shape);
            actions.Shape();
            return (sw, actions, plan);
        }

        /// <summary>A name of its own for each test: they share one folder of documents.</summary>
        private static string NewDesign() => "Grip " + Guid.NewGuid().ToString("N").Substring(0, 8);
        private static List<(string Role, string Name)> Files(object collected) =>
            JObject.FromObject(collected)["files"]!.Select(f => ((string)f["role"]!, (string)f["name"]!)).ToList();

        [Fact]
        public void Gives_COAL_the_open_part_to_read_and_saves_nothing_of_the_designers()
        {
            var (sw, actions, _) = Finished();
            var shape = JObject.FromObject(actions.Shape());
            Assert.Equal("Part1.STEP", (string)shape["name"]!);
            Assert.True((long)shape["size"]! > 0);
            Assert.False((bool)shape["threads"]!);
            Assert.Equal("", sw.PartPath);
            Assert.DoesNotContain("saved the part", sw.Said);
            // A thread is a mark on the part. The file doesn't hold it, so it is told.
            Assert.True((bool)JObject.FromObject(Built("stud").Actions.Shape())["threads"]!);
        }

        [Fact]
        public void Draws_the_open_part_and_gives_it_a_file_first()
        {
            var (sw, actions, plan) = Finished();
            var design = NewDesign();
            var answer = JObject.FromObject(actions.Draw("MU-1", design, plan));
            Assert.Equal(plan.Sizes.Length, (int)answer["sizes"]!);
            Assert.Empty(answer["notes"]!);
            Assert.EndsWith(Path.Combine("COAL", "MU-1", design, design + ".SLDPRT"), sw.PartPath);
            // The drawing is left open, in front, and not saved: that is for the designer.
            Assert.Same(sw.Drawings.Single().Proxy, sw.Front);
            Assert.Equal("", sw.Drawings.Single().Path);
        }

        [Fact]
        public void Draws_nothing_when_the_part_is_not_the_one_COAL_looked_at()
        {
            var (sw, actions, plan) = Finished();
            var (effect, where) = (sw.Effect, sw.Where);
            void Refused(Actions by)
            {
                var e = Assert.Throws<DesignException>(() => by.Draw("MU-1", NewDesign(), plan));
                Assert.StartsWith("The part has changed since COAL looked at it.", e.Message);
                Assert.Empty(sw.Drawings);
            }
            // A little of it gone, or as much of it but a little to one side: a hole that was moved.
            sw.Effect = n => effect(n) * 0.9999;
            Refused(actions);
            sw.Effect = effect;
            sw.Where = n => new P3(where(n).X + 0.02, where(n).Y, where(n).Z);
            Refused(actions);
            sw.Where = where;
            // Nor when COAL has looked at none.
            Refused(new Actions(sw.App));
            Assert.Equal(plan.Sizes.Length, (int)JObject.FromObject(actions.Draw("MU-1", NewDesign(), plan))["sizes"]!);
        }

        [Fact]
        public void Knows_the_part_by_the_drawing_in_front_of_it()
        {
            var (sw, actions, plan) = Finished();
            actions.Draw("MU-1", NewDesign(), plan);
            Assert.NotEmpty(Read(actions)["steps"]!);
            actions.Shape();
            // What the designer was looking at is in front again.
            Assert.Same(sw.Drawings.Single().Proxy, sw.Front);
            // A change is made to the part itself, so that one has to be in front.
            Assert.StartsWith("Open the part itself", Assert.Throws<DesignException>(() => actions.Change(Array.Empty<Step>(), Array.Empty<DimensionChange>())).Message);
        }

        [Fact]
        public void Sends_the_drawing_and_its_PDF_with_the_part()
        {
            var (sw, actions, plan) = Finished();
            var design = NewDesign();
            actions.Draw("MU-1", design, plan);
            var expected = new[] { ("native", design + ".SLDPRT"), ("step", design + ".STEP"), ("picture", design + ".png"), ("native", design + ".SLDDRW"), ("drawing", design + ".pdf") };
            Assert.Equal(expected, Files(actions.Collect("MU-1", design)));
            // It lies beside its part now, under the part's name.
            Assert.Equal(Path.ChangeExtension(sw.PartPath, ".SLDDRW"), sw.Drawings.Single().Path);
            Assert.Same(sw.Drawings.Single().Proxy, sw.Front);

            // The designer closes it, and saves the part again: it still goes with it, and is closed again after.
            sw.App.CloseDoc(sw.Drawings.Single().GetTitle());
            sw.App.ActivateDoc3(Path.GetFileName(sw.PartPath), false, 0, 0);
            Assert.Equal(expected, Files(actions.Collect("MU-1", design)));
            Assert.Same(sw.Part, Assert.Single(sw.Windows));
        }

        [Fact]
        public void Sends_a_part_that_has_no_drawing_as_before()
        {
            var (_, actions, _) = Finished();
            Assert.Equal(new[] { "native", "step", "picture" }, Files(actions.Collect("MU-1", NewDesign())).Select(f => f.Role));
        }

        [Fact]
        public async Task Opens_a_version_in_a_folder_of_its_own_with_the_drawing_pointing_at_its_part()
        {
            var (sw, actions, _) = Finished();
            sw.MadeElsewhereOf = "/another/computer/Grip.SLDPRT";
            var design = NewDesign();
            using var web = new HttpListener();
            int port = 20000 + Environment.ProcessId % 20000;
            web.Prefixes.Add($"http://localhost:{port}/");
            web.Start();
            var serving = Task.Run(async () =>
            {
                for (int i = 0; i < 4; i++)
                {
                    var asked = await web.GetContextAsync();
                    asked.Response.OutputStream.Write(new byte[] { 1, 2, 3 });
                    asked.Response.Close();
                }
            });
            // Whichever comes first in the version.
            var files = new[] { "Grip.SLDDRW", "Grip.SLDPRT" }.Select(n => (n, new Uri($"http://localhost:{port}/{n}"))).ToList();
            string Folder(object answer) => (string)JObject.FromObject(answer)["folder"]!;
            var first = Folder(await actions.Open("MU-1", design, 3, files));
            Assert.EndsWith("version 3", first);
            Assert.Equal(Path.Combine(first, "Grip.sldprt"), sw.PartPath);
            Assert.Equal(sw.PartPath, sw.PointsAt[Path.Combine(first, "Grip.slddrw")]);
            Assert.Same(sw.Part, sw.Front);
            // Opened again it is another copy: the first may hold work by now.
            Assert.EndsWith("version 3 (2)", Folder(await actions.Open("MU-1", design, 3, files)));
            await serving;
        }

        /// <summary>The self-test of the grip and its drawing alone, on a SolidWorks that refuses this.</summary>
        private static (MadeUpSolidWorks Sw, JObject Answer) Tested(params string[] refused)
        {
            var (sw, actions, part) = Ready("grip");
            var (shape, plan) = DrafterTests.Get("grip");
            sw.Finish(shape);
            sw.Refuses.UnionWith(refused);
            return (sw, JObject.FromObject(actions.SelfTest(new[] { ("grip", "Turned grip", part) }, ("grip", plan))));
        }

        [Fact]
        public void Draws_one_part_of_the_self_test_and_leaves_nothing_behind()
        {
            var (sw, answer) = Tested();
            var results = answer["results"]!;
            Assert.Equal(new[] { "grip", "drawing" }, results.Select(r => (string)r["key"]!));
            Assert.All(results, r => Assert.Equal(JTokenType.Null, r["error"]!.Type));
            Assert.Empty(results[1]!["notes"]!);
            Assert.Empty(sw.Windows);
            Assert.False(File.Exists(sw.PartPath));
        }

        [Fact]
        public void Says_what_went_wrong_with_the_drawing_and_goes_on_with_the_test()
        {
            var (_, answer) = Tested("CreateDrawViewFromModelView3");
            Assert.StartsWith("SolidWorks placed no view of the part.", (string)answer["results"]![1]!["error"]!);
        }
    }
}
