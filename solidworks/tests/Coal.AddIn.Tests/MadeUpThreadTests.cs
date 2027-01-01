using System;
using System.Linq;
using Coal.Design;
using Newtonsoft.Json.Linq;
using SolidWorks.Interop.sldworks;
using SolidWorks.Interop.swconst;
using Xunit;
using static Coal.AddIn.Tests.ThreadSamples;

namespace Coal.AddIn.Tests
{
    /// <summary>What the made-up SolidWorks makes of a thread, and what it refuses: so that the add-in is held to it.</summary>
    public class MadeUpThreadTests
    {
        private const string Bone = "bone screw";
        private const int Follow = (int)swTwistControlType_e.swTwistControlFollowPath, Turning = (int)swTwistControlType_e.swTwistControlConstantTwistAlongPath, LeastTwist = (int)swTangencyType_e.swMinimumTwist, Held = (int)swTangencyType_e.swTangencyDirectionVector;

        /// <summary>The bone screw with everything that its thread was made from, and without the thread.</summary>
        private static (MadeUpSolidWorks Sw, MadeUpSolidWorks.Node Sketch, MadeUpSolidWorks.Node Path) Drawn(string way = "along a helix")
        {
            var sw = SolidWorksFor(Bone).Only(way);
            Build(sw, Get(Bone));
            sw.Sweeps = _ => true;
            sw.Equations.Clear();
            var cut = sw.Get("Bone thread");
            cut.Select2(false, 0);
            ((IModelDoc2)sw.Part).Extension.DeleteSelection2(0);
            (sw.Toggles[77], sw.ShowsErrors) = (false, false);
            Assert.Equal(2, cut.Of.Count(sw.Made.Contains));
            return (sw, cut.Of[0], cut.Of[1]);
        }

        /// <summary>Asks for the sweep by both calls, and answers with what each says: nothing when it is made.</summary>
        private static string[] Swept(MadeUpSolidWorks sw, Action pick, int control = Follow, int align = 0, bool toFaces = false, double twist = 0)
        {
            var maker = ((IModelDoc2)sw.Part).FeatureManager;
            string Says(Func<object?> make)
            {
                pick();
                try { return make() == null ? "nothing was made" : ""; }
                catch (InvalidOperationException e) { return e.Message.Replace("The made-up SolidWorks: ", ""); }
            }
            return new[]
            {
                Says(() => maker.InsertCutSwept5(false, toFaces, control, false, false, 0, 0, false, 0, 0, 0, align, true, true, twist, true, false, false, false, false, 0, 0)),
                Says(() =>
                {
                    var data = (ISweepFeatureData)maker.CreateDefinition((int)swFeatureNameID_e.swFmSweepCut);
                    data.MaintainTangency = data.AdvancedSmoothing = false;
                    data.AutoSelect = true;
                    (data.AlignWithEndFaces, data.TwistControlType, data.PathAlignmentType) = (toFaces, (short)control, align);
                    if (twist != 0) data.SetTwistAngle(twist);
                    return maker.CreateFeature(data);
                }),
            };
        }

        // The four rules that are other ones than before threads were cut on it

        [Theory]
        // Through the middle of the mouth, on any circle inside the groove; through a corner of it no longer.
        [InlineData("diameter", 3.75, "")]
        [InlineData("diameter", 4.4, "")]
        [InlineData("diameter", 1.875, "does not go through the middle of the profile")]
        [InlineData("diameter", 4.7, "does not go through the middle of the profile")]
        [InlineData("from", -0.0875, "does not go through the middle of the profile")]
        [InlineData("from", -0.4625, "does not go through the middle of the profile")]
        [InlineData("from", -0.91251, "does not go through the middle of the profile")]
        [InlineData("level", 0.3, "does not lie in a plane through the line")]
        [InlineData("about", 0.5, "does not lie in a plane through the line")]
        [InlineData("lead", 1.6, "it runs into itself")]
        [InlineData("mouth", 2.2, "a skin would stay over the groove")]
        public void Takes_a_helix_through_the_middle_of_the_groove_and_no_other(string what, double value, string says)
        {
            // The part says one thing and its sketches another: whoever draws what is wrong is told.
            var part = Get(Bone, s =>
            {
                var cut = s["threads"]![0]!["cut"]!;
                if (what == "mouth") foreach (var place in cut["profile"]!["pieces"]!.SelectMany(p => (JArray?)p["line"] ?? new JArray())) { if ((double)place[1]! > value) place[1] = value; }
                else cut[what] = value;
                if (what == "diameter") cut["circle"]!["pieces"]![0]!["diameter"] = value;
                if (what == "about") cut["circle"]!["pieces"]![0]!["circle"] = new JArray(0, value);
                foreach (var plan in new[] { "circle", "profile", "line" }) (cut[plan]!["points"], cut[plan]!["ties"]) = (new JArray(), new JArray());
            }, new[] { Way("along a helix") });
            var sw = SolidWorksFor(Bone);
            // A helix beside its own line is seen when it is read back. Here the sweep itself has to refuse it.
            sw.HelixIsMute = what is "level" or "about";
            var (_, cutter) = Build(sw, part);
            if (says == "") Assert.Equal("", Assert.Single(cutter.Tries).Wrong);
            else Assert.Contains(says, Assert.Single(cutter.Tries).Wrong);
        }

        [Fact]
        public void Aligns_with_the_end_faces_along_a_helix_and_not_with_a_twist()
        {
            var (sw, sketch, helix) = Drawn();
            void Pick() { sketch.Select2(false, 1); helix.Select2(true, 4); }
            Assert.Equal(new[] { "", "" }, Swept(sw, Pick, toFaces: true));
            Assert.Equal(new[] { "", "" }, Swept(sw, Pick));
            // Carried on to the next face it is another groove, by either call.
            double Longest() => sw.Made.Where(n => n.Grooves.Count > 0).TakeLast(2).Min(n => n.Grooves[0].Coil.Long);
            Assert.Equal(11.9125, Longest(), 6);
            sw.CarriesOn = true;
            Swept(sw, Pick, toFaces: true);
            Assert.True(Longest() > 14);

            var (turning, profile, line) = Drawn("along its line with a twist");
            void PickLine() { profile.Select2(false, 1); line.Select2(true, 4); }
            Assert.All(Swept(turning, PickLine, Turning, toFaces: true, twist: 40), s => Assert.StartsWith("a sweep that is lengthened to the end faces", s));
            Assert.Equal(new[] { "", "" }, Swept(turning, PickLine, Turning, twist: 43));
        }

        [Fact]
        public void Takes_the_least_twist_along_a_helix_only()
        {
            var (sw, sketch, helix) = Drawn();
            void Pick() { sketch.Select2(false, 1); helix.Select2(true, 4); }
            Assert.Equal(new[] { "", "" }, Swept(sw, Pick, align: LeastTwist));
            // Any other way of holding it is not one that is known to cut a thread.
            foreach (int align in new[] { Held, 1, 5 }) Assert.All(Swept(sw, Pick, align: align), s => Assert.StartsWith($"a sweep held in the way {align}", s));
            var (turning, profile, line) = Drawn("along its line with a twist");
            Assert.All(Swept(turning, () => { profile.Select2(false, 1); line.Select2(true, 4); }, Turning, LeastTwist, twist: 40), s => Assert.StartsWith("a sweep held in the way 10", s));
        }

        [Theory]
        // The two corners of the mouth, and those of the bottom with its two roundings; of what is drawn beyond the surface there is none.
        [InlineData(Bone, 6)]
        [InlineData("blind hole", 4)]
        [InlineData("turnbuckle", 8)]
        [InlineData("two starts", 8)]
        public void Leaves_an_edge_at_every_corner_of_a_groove(string key, int edges)
        {
            var sw = SolidWorksFor(key);
            Build(sw, Get(key));
            var body = (Body2)((object[])sw.Part.GetBodies2(0, false))[0];
            Assert.Equal(edges, ((object[])body.GetEdges()).OfType<Edge>().Count(e => !((Curve)e.GetCurve()).IsCircle()));
        }

        [Fact]
        public void Fills_all_that_a_whole_circle_goes_over_and_only_what_lies_between_two()
        {
            // A bore so narrow that a thread could be off by as much as fills it: whoever pulls a whole circle over it is not told by the thread's volume, and has to see it here.
            (double Volume, double Far) PutBack(bool ring, double bore)
            {
                var (sw, part) = (bore == 0 ? SolidWorksFor("partly threaded screw") : ThreadTests.Hollow(bore), Get("partly threaded screw", Flush(ring)));
                Build(sw, part);
                return (sw.Get("Bone thread neck").Adds!.Value.Volume, part.Threads[0].Cut!.Ends[1].Far);
            }
            var (solid, far) = PutBack(ring: false, 0);
            // It adds that up in thin slices, and one of them lies half in the bore.
            Assert.Equal(solid + Math.PI * 0.2 * 0.2 * far, PutBack(ring: false, 0.4).Volume, 1e-3);
            Assert.Equal(solid, PutBack(ring: true, 0).Volume, 1e-9);
            Assert.Equal(solid, PutBack(ring: true, 0.4).Volume, 1e-9);
        }

        // What it holds to SolidWorks' help

        [Fact]
        public void Tells_of_an_edge_that_runs_against_its_curve_as_SolidWorks_help_has_it()
        {
            P3 a = new P3(0, 20, 10), b = new P3(0, 0, 10);
            (IEdge Edge, ICurve Curve, ICurveParamData Is) Read(bool against, MadeUpShape.Ring? ring = null)
            {
                var edge = (IEdge)new MadeUpSolidWorks.SomeEdge(new MadeUpSolidWorks { RunsAgainst = (_, _) => against }, "one", ring == null ? 0 : 2 * ring.R, ring?.Middle ?? a, b) { Ring = ring }.Proxy;
                var curve = (ICurve)edge.GetCurve();
                return (edge, curve, (ICurveParamData)edge.GetCurveParams3());
            }
            double[] Mm(object? of) => ((double[])of!).Take(3).Select(v => Math.Round(v * 1000, 6) + 0.0).ToArray();
            // As somebody measured it on the edge of a block: from -0.02 to 0, and asked for those its line answers 20 mm beside the edge.
            var (edge, line, by) = Read(true);
            Assert.Equal((false, -0.02, 0.0), (by.Sense, Math.Round(by.UMinValue, 9), by.UMaxValue));
            Assert.Equal(new double[] { 0, 0, 10, 0, 20, 10 }, Mm(by.StartPoint).Concat(Mm(by.EndPoint)));
            Assert.Equal(new double[] { 0, -20, 10, 0, 0, 10 }, Mm(line.Evaluate2(by.UMinValue, 0)).Concat(Mm(line.Evaluate2(by.UMaxValue, 0))));
            Assert.Equal(new double[] { 0, 10, 10 }, Mm(edge.Evaluate2(-0.01, 0)));
            // Behind the numbers there is one more, which says that it went well.
            Assert.Equal((4, 7, 1L), (((double[])edge.Evaluate2(-0.01, 0)).Length, ((double[])edge.Evaluate2(-0.01, 1)).Length, BitConverter.DoubleToInt64Bits(((double[])edge.Evaluate2(-0.01, 1))[6])));
            Assert.Throws<InvalidOperationException>(() => edge.Evaluate2(0.01, 0));
            (edge, line, by) = Read(false);
            Assert.Equal((true, 0.0, 0.02), (by.Sense, by.UMinValue, Math.Round(by.UMaxValue, 9)));
            Assert.Equal(Mm(edge.Evaluate2(0.01, 0)), Mm(line.Evaluate2(0.01, 0)));

            // A quarter of a circle: the place half way lies on another quarter when the circle is asked.
            double root = Math.Sqrt(0.5) * 4;
            var ring = new MadeUpShape.Ring(default, new P3(0, 0, 1), 4, new P3(4, 0, 0), new P3(root, root, 0), new P3(0, 4, 0));
            foreach (bool against in new[] { false, true })
            {
                var (arc, circle, on) = Read(against, ring);
                double half = (on.UMinValue + on.UMaxValue) / 2;
                Assert.Equal(new[] { root, root, 0 }.Select(v => Math.Round(v, 6)), Mm(arc.Evaluate2(half, 0)));
                Assert.Equal(!against, Mm(circle.Evaluate2(half, 0)).SequenceEqual(Mm(arc.Evaluate2(half, 0))));
                Assert.Equal(4, Math.Round(((double[])circle.CircleParams)[6] * 1000, 6));
            }

            // One that winds is there no further than its ends.
            var sw = SolidWorksFor(Bone);
            sw.RunsAgainst = (_, _) => true;
            Build(sw, Get(Bone));
            var wound = ((object[])((Body2)((object[])sw.Part.GetBodies2(0, false))[0]).GetEdges()).OfType<IEdge>().First(e => { var c = (ICurve)e.GetCurve(); return !c.IsLine() && !c.IsCircle(); });
            var from = (ICurveParamData)wound.GetCurveParams3();
            Assert.Null(((ICurve)wound.GetCurve()).Evaluate2((from.UMinValue + from.UMaxValue) / 2, 0));
            Assert.NotNull(wound.Evaluate2((from.UMinValue + from.UMaxValue) / 2, 1));
        }

        [Fact]
        public void Stops_where_Esc_is_pressed_or_where_something_can_not_be_made_as_the_person_has_chosen()
        {
            var sw = SolidWorksFor(Bone);
            Build(sw, Get(Bone));
            var part = (IModelDoc2)sw.Part;
            string[] Behind() => sw.Tree.Where(n => n.IsRolledBack()).Select(n => n.Name).ToArray();
            foreach (var again in new Action[] { () => part.EditRebuild3(), () => part.ForceRebuild3(false), () => part.FeatureManager.EditRollback((int)swMoveRollbackBarTo_e.swMoveRollbackBarToEnd, "") })
            {
                sw.Esc = _ => sw.Get("Shaft");
                again();
                Assert.Equal("Head level", Behind()[0]);
                sw.Esc = _ => null;
                part.FeatureManager.EditRollback((int)swMoveRollbackBarTo_e.swMoveRollbackBarToEnd, "");
                Assert.Empty(Behind());
            }
            // Pressed at the last there is nothing left to be made.
            sw.Esc = _ => sw.Tree.Last();
            part.ForceRebuild3(false);
            Assert.Empty(Behind());
            sw.Esc = _ => null;

            const int Choice = (int)swUserPreferenceIntegerValue_e.swRebuildErrorAction;
            sw.IsBroken = n => n.Name == "Tip";
            sw.Numbers[Choice] = (int)swStopContinuePrompt_e.swContinueResponse_Continue;
            part.EditRebuild3();
            Assert.Empty(Behind());
            sw.Numbers[Choice] = (int)swStopContinuePrompt_e.swContinueResponse_Prompt;
            Assert.Contains("may open a box", Assert.Throws<InvalidOperationException>(() => part.EditRebuild3()).Message);
            sw.Numbers[Choice] = (int)swStopContinuePrompt_e.swContinueResponse_Stop;
            part.EditRebuild3();
            Assert.Equal("Bone thread start", Behind()[0]);
        }

        [Fact]
        public void Lets_go_of_a_body_once_something_is_made_and_knows_no_name_that_is_not_in_the_help()
        {
            var sw = SolidWorksFor(Bone);
            Build(sw, Get(Bone));
            var body = (Body2)((object[])sw.Part.GetBodies2(0, false))[0];
            Assert.NotNull(body.GetMassProperties(1));
            ((IModelDoc2)sw.Part).ForceRebuild3(false);
            Assert.Contains("disconnected", Assert.Throws<System.Runtime.InteropServices.COMException>(() => body.GetMassProperties(1)).Message);

            // A relation by the name of before 2023: nothing is made, and nothing said.
            var sketch = sw.SketchOf("Shaft");
            (sw.Open, int before) = (sketch, sketch.Relations.Count);
            ((IModelDoc2)sw.Part).SketchAddConstraints("sgVERTPOINTS2D");
            Assert.Equal((before, 39), (sketch.Relations.Count, sw.Relations.Count));
            Assert.Contains("no kind of feature called Loft", Assert.Throws<InvalidOperationException>(() => new MadeUpSolidWorks.Node(sw, "One", "Loft")).Message);
        }

        // What is refused as before

        [Theory]
        [InlineData(1, 4, 0, "")]
        [InlineData(0, 4, 0, "the profile of a sweep is one sketch, marked 1")]
        [InlineData(1, 0, 0, "the path of a sweep is one curve, marked 4")]
        [InlineData(4, 1, 0, "the profile of a sweep is one sketch, marked 1")]
        [InlineData(1, 4, 128, "something is selected for a sweep that has no part in it")]
        [InlineData(1, 4, 5, "something is selected for a sweep that has no part in it")]
        public void Refuses_a_sweep_whose_parts_are_marked_wrong(int profile, int path, int way, string says)
        {
            var (sw, sketch, helix) = Drawn();
            Assert.Equal(new[] { says, says }, Swept(sw, () =>
            {
                sketch.Select2(false, profile);
                helix.Select2(true, path);
                if (way != 0) sw.Get("Bone thread start").Select2(true, way);
            }));
        }

        [Fact]
        public void Refuses_a_sweep_while_a_box_may_open_and_one_that_is_not_told_all()
        {
            var (sw, sketch, helix) = Drawn();
            void Pick() { sketch.Select2(false, 1); helix.Select2(true, 4); }
            foreach (var (toggle, shows) in new[] { (true, false), (false, true) })
            {
                (sw.Toggles[77], sw.ShowsErrors) = (toggle, shows);
                Assert.All(Swept(sw, Pick), s => Assert.StartsWith("SolidWorks may open a box", s));
            }
            (sw.Toggles[77], sw.ShowsErrors) = (false, false);
            // As SolidWorks begins, a sweep may make arcs into other curves, and picks no body.
            var maker = ((IModelDoc2)sw.Part).FeatureManager;
            var data = (ISweepFeatureData)maker.CreateDefinition((int)swFeatureNameID_e.swFmSweepCut);
            Pick();
            Assert.Contains("other curves", Assert.Throws<InvalidOperationException>(() => maker.CreateFeature(data)).Message);
            data.MaintainTangency = data.AdvancedSmoothing = false;
            Assert.Contains("bodies that are not picked", Assert.Throws<InvalidOperationException>(() => maker.CreateFeature(data)).Message);
        }

        [Fact]
        public void Refuses_to_mirror_a_thread_and_to_touch_what_is_not_made_yet()
        {
            var sw = SolidWorksFor(Bone);
            Build(sw, Get(Bone));
            var maker = ((IModelDoc2)sw.Part).FeatureManager;
            sw.Get("Bone thread").Select2(false, 1);
            sw.Get("Front Plane").Select2(true, 2);
            Assert.Contains("winds the wrong way", Assert.Throws<InvalidOperationException>(() => maker.InsertMirrorFeature2(false, false, false, false, 0)).Message);

            var edge = (IEntity)sw.SomeEdges[0];
            double whole = Volume();
            Assert.False(maker.EditRollback((int)swMoveRollbackBarTo_e.swMoveRollbackBarToBeforeFeature, "No such thing"));
            Assert.True(maker.EditRollback((int)swMoveRollbackBarTo_e.swMoveRollbackBarToBeforeFeature, "Bone thread start"));
            // The part as it was before its thread, with edges of its own.
            Assert.Equal(whole + 70.6878, Volume(), 1);
            Assert.Contains("while the part is not made as far as it", Assert.Throws<InvalidOperationException>(() => sw.Get("Bone thread").Select2(false, 0)).Message);
            Assert.Contains("one of the part as it was before", Assert.Throws<InvalidOperationException>(() => edge.Select4(false, null)).Message);
            Assert.True(maker.EditRollback((int)swMoveRollbackBarTo_e.swMoveRollbackBarToEnd, ""));
            Assert.Equal(whole, Volume(), 6);
            double Volume() => ((double[])((Body2)((object[])sw.Part.GetBodies2(0, false))[0]).GetMassProperties(1))[3] * 1e9;
        }
    }
}
