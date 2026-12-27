using System;
using System.Linq;
using Coal.Design;
using Newtonsoft.Json.Linq;
using Xunit;

namespace Coal.AddIn.Tests
{
    /// <summary>What the page may ask for, done on the made-up SolidWorks.</summary>
    public class ActionsTests
    {
        private const string Design = "0b8f6f0e-5a43-4c65-9d0a-3f6f2a0c9d11";

        /// <summary>A part COAL built, still open. The log goes to the add-in's own file, so steps are told apart by the tree.</summary>
        private static (MadeUpSolidWorks Sw, Actions Actions, JObject Answer) Built(string key)
        {
            var part = SolidWorksCadTests.Get(key);
            var sw = SolidWorksCadTests.SolidWorksFor(part);
            var actions = new Actions(sw.App);
            // Each thing that changes the shape belongs to the step of its name; a hole's wider mouth has none of its own.
            int StepOf(MadeUpSolidWorks.Node n) => part.Steps.ToList().FindIndex(s => s.Name == n.Name);
            sw.Effect = n => n.Shapes && StepOf(n) is int i && i >= 0 ? part.Volumes[i] : 0;
            sw.Where = n => StepOf(n) is int i && i >= 0 && part.Centres[i] is double[] c ? new P3(c[0], c[1], c[2]) : default;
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
    }
}
