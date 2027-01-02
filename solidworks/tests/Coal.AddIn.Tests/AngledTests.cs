using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Coal.Design;
using Newtonsoft.Json.Linq;
using Xunit;

namespace Coal.AddIn.Tests
{
    /// <summary>
    /// Steps at an angle (docs/designs.md#at-an-angle). Nobody has seen yet how SolidWorks makes a plane through a line: to which
    /// side it is turned, which way it looks and how its own directions lie. So each of COAL's parts is made in every way, and has
    /// to come out right, with its angles changed too. What each step takes there the made-up SolidWorks works out by itself.
    /// </summary>
    [Collection(ActionsTests.OneLog)]
    public class AngledTests
    {
        private static readonly string[] Parts = { "angled-plate", "angled-nail", "angled-barrel" };
        private static Task<(MadeUpSolidWorks Sw, IReadOnlyList<JToken> Results)> Made(Action<MadeUpSolidWorks> with) => SelfTestTests.Asked(Parts.Select(SelfTestTests.Sample), with);
        private static string Said(JToken result) => $"{result["error"]}{string.Concat(result["notes"]!)}{string.Concat(result["changes"] == null ? Array.Empty<string>() : SelfTestTests.Wrongs(result))}";
        private static double Volume(string key) => SelfTestTests.Sample(key)["volumes"]!.Sum(v => (double)v);

        public static TheoryData<bool, bool, bool> EveryWay
        {
            get
            {
                var d = new TheoryData<bool, bool, bool>();
                foreach (bool back in new[] { false, true }) foreach (bool faces in new[] { false, true }) foreach (bool side in new[] { false, true }) d.Add(back, faces, side);
                return d;
            }
        }

        [Theory, MemberData(nameof(EveryWay))]
        public async Task Is_right_in_every_way_that_SolidWorks_may_make_its_planes(bool turnsBack, bool facesBack, bool onItsSide)
        {
            var (_, results) = await Made(sw => (sw.PlanesTurnBack, sw.PlanesFaceBack, sw.PlanesLieOnTheirSide) = (turnsBack, facesBack, onItsSide));
            Assert.All(results, r => Assert.Equal("", Said(r)));
            // For us: how each of them came.
            Assert.Equal(7, Regex.Matches(SelfTestTests.LastLog(), @"\(“[^”]+ plane” at [\d.]+°(, turned round)?: along \(.*\) and \(.*\), facing \(.*\)\)").Select(m => m.Value.Split('”')[0]).Distinct().Count() + 2);
        }

        [Fact]
        public async Task Is_right_where_the_sketch_on_such_a_plane_lies_askew()
        {
            // Nothing that is level in COAL's plan is level there then. The circles are held by their middles all the same, and follow the sizes.
            var (_, results) = await Made(sw => sw.PlanesLieAskewBy = 20);
            Assert.All(results, r => Assert.Equal("", Said(r)));
        }

        [Fact]
        public async Task Draws_each_copy_on_a_plane_of_its_own_where_SolidWorks_makes_no_pattern()
        {
            var (_, results) = await SelfTestTests.Asked(Parts.Take(2).Select(key =>
            {
                // A copy that is drawn follows no size.
                var part = SelfTestTests.Sample(key).DeepClone();
                ((JObject)part).Remove("changes");
                return part;
            }), sw => sw.Refuses.UnionWith(new[] { "InsertMirrorFeature2", "turn", "FeatureCircularPattern5" }));
            foreach (var (key, result) in Parts.Zip(results))
            {
                Assert.True(result["error"]!.Type == JTokenType.Null, SelfTestTests.LastLog());
                Assert.InRange((double)result["facts"]!["volumeMm3"]! - Volume(key), -0.01, 0.01);
                Assert.Contains("so COAL drew them one by one", Assert.Single(result["notes"]!).ToString());
            }
        }

        private static (MadeUpSolidWorks Sw, Func<SolidWorksCad> Build) Ready(string key, Action<MadeUpSolidWorks>? with = null)
        {
            var part = SolidWorksCadTests.Get(key);
            var sw = SolidWorksCadTests.SolidWorksFor(part);
            with?.Invoke(sw);
            return (sw, () =>
            {
                var cad = new SolidWorksCad(sw.App, sw.Part, words =>
                {
                    sw.Said.Add(words);
                    if (Regex.Match(words, @"^Step (\d+) of") is { Success: true } step) sw.Step = int.Parse(step.Groups[1].Value) - 1;
                }, part.Sizes);
                new PartBuilder(cad).Build(part.Steps, part.Volumes, part.Centres);
                return cad;
            });
        }
        private static IEnumerable<string> Names(MadeUpSolidWorks sw, string step) => sw.Made.Select(n => n.Name).Where(n => n.StartsWith(step));

        [Fact]
        public void Keeps_what_a_slanted_step_stands_on_out_of_sight_and_gives_it_the_name_of_the_step()
        {
            var (sw, build) = Ready("angled-plate");
            Assert.Empty(build().Notes());
            // The place and the first line, the plane that is turned once, the second line, and the plane that the hole and its seat are both drawn on.
            Assert.Equal(new[] { "level", "start", "first plane", "turn", "plane", "sketch", "", "sketch 2", "2" }, Names(sw, "Right seat").Select(n => n.Substring("Right seat".Length).Trim()));
            Assert.All(new[] { "level", "start", "first plane", "turn", "plane" }, what => Assert.True(sw.Get("Right seat " + what).Hidden, what));
            // What a designer changes first is the angle, and it has its own name there.
            Assert.Equal("Angle up", Assert.Single(sw.Get("Right seat first plane").Dimensions).Name);
            Assert.Contains("\"Angle up@Right seat first plane\" = \"Angle up\"", sw.Equations);
        }

        [Theory]
        [InlineData("angled-plate")]
        [InlineData("angled-nail")]
        [InlineData("angled-barrel")]
        public void Ties_every_number_of_a_slanted_step_to_its_sizes(string key)
        {
            // How thick the plate is moves the level that a hole is turned about, and how deep it goes. Nothing in the self-test changes that.
            var (sw, build) = Ready(key);
            Assert.Empty(build().Notes());
            var links = SolidWorksCadTests.Get(key).Steps.SelectMany(s => s.Links.Select(l => $"{l.Key} of {s.Name} = {l.Value.Equation}")).ToList();
            Assert.Contains(links, l => l.StartsWith("level of"));
            Assert.All(links, l => Assert.Contains(sw.Equations, e => e.EndsWith(l.Substring(l.IndexOf(" = ", StringComparison.Ordinal)))));
            // Its angles are those of its planes, and its level that of the plane that those are turned out of.
            Assert.All(links.Where(l => l.StartsWith("tilt")), l => Assert.Contains(sw.Equations, e => Regex.IsMatch(e, "@[^\"]* plane\" = ") && e.EndsWith(l.Substring(l.IndexOf(" = ", StringComparison.Ordinal)))));
            Assert.All(links.Where(l => l.StartsWith("level")), l => Assert.Contains(sw.Equations, e => Regex.IsMatch(e, "@[^\"]* level\" = ") && e.EndsWith(l.Substring(l.IndexOf(" = ", StringComparison.Ordinal)))));
        }

        [Fact]
        public void Has_a_copy_of_a_hole_and_of_its_seat_stand_on_one_plane()
        {
            var (sw, build) = Ready("angled-plate", sw => sw.Refuses.Add("InsertMirrorFeature2"));
            build();
            Assert.Equal(new[] { "level", "start", "first plane", "turn", "plane", "sketch", "", "sketch 2", "2" }, Names(sw, "Left seat").Select(n => n.Substring("Left seat".Length).Trim()));
        }

        [Fact]
        public void Says_which_step_it_is_when_SolidWorks_makes_no_such_plane_and_leaves_nothing_behind()
        {
            var (sw, build) = Ready("angled-barrel", sw => sw.Refuses.Add("a plane at an angle"));
            Assert.Equal("“Barrel”: SolidWorks made no plane at 30° for it.", Assert.Throws<DesignException>(() => build()).Message);
            Assert.Empty(sw.Made);
            Assert.DoesNotContain(sw.Equations, e => e.Contains('@'));
        }

        /// <summary>A slanted hole with a seat, as COAL sends one for a part that somebody else made: with plain numbers.</summary>
        private static Step Hole => Bridge.Steps(SelfTestTests.Sample("angled-plate")["steps"]).Single(s => s.Name == "Right seat");

        [Fact]
        public void Adds_a_slanted_hole_to_the_open_part_and_takes_all_of_it_back()
        {
            var (sw, actions, _) = ActionsTests.Built("plate");
            var before = sw.Tree.Select(n => n.Name).ToList();
            sw.Effect = n => !n.Shapes ? 0 : before.Contains(n.Name) ? 100 : -1;
            var answer = JObject.FromObject(actions.Change(new[] { Hole }, Array.Empty<DimensionChange>()));
            Assert.Empty(answer["notes"]!);
            Assert.Equal(9, sw.Tree.Count - before.Count);
            actions.Undo();
            Assert.Equal(before, sw.Tree.Select(n => n.Name));
        }

        [Fact]
        public void Tells_COAL_which_way_a_slanted_face_looks_that_is_selected()
        {
            var (sw, actions, _) = ActionsTests.Built("plate");
            JToken Selected(params double[] normal)
            {
                sw.Selected.Clear();
                sw.Selected.Add((new MadeUpSolidWorks.FlatFace(normal), 0));
                return Assert.Single(JObject.FromObject(actions.OpenPart())["part"]!["selection"]!);
            }
            var slanted = Selected(Math.Sin(Math.PI / 6), 0, Math.Cos(Math.PI / 6));
            Assert.Equal(JTokenType.Null, slanted["faces"]!.Type);
            Assert.Equal(new[] { 0.5, 0, 0.866025404 }, slanted["normal"]!.Select(v => (double)v));
            // One that is square to the part is told by its name, as before.
            var square = Selected(0, 0, -1);
            Assert.Equal(("-Z", JTokenType.Null), ((string)square["faces"]!, square["normal"]!.Type));
        }
    }
}
