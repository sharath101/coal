using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Coal.Design;
using Newtonsoft.Json.Linq;
using Xunit;
using static Coal.AddIn.Tests.ThreadActionsTests;

namespace Coal.AddIn.Tests
{
    /// <summary>
    /// One odd answer of SolidWorks must never cost a part, and still less the one test on the designers' computer. What a shape
    /// needs of SolidWorks stands here by name. Everything else that is asked while a part is built may fail with an error, or
    /// do nothing and answer nothing: the part is built all the same. So a call that is added is a comfort (`Comfort`), or it has
    /// to come onto this list, with a reason.
    /// </summary>
    [Collection(ActionsTests.OneLog)]
    public class ComfortTests
    {
        private static HashSet<string> Names(string names) => new(Regex.Split(names.Trim(), @"\s+"));

        /// <summary>A new part and the template it begins with, where its sketches lie, what is drawn in them, what is made of that, and how much it holds after: each step is held to that.</summary>
        private static readonly HashSet<string> Shape = Names(@"
            SldWorks.GetUserPreferenceStringValue SldWorks.NewDocument SldWorks.GetMathUtility ModelDoc2.GetTitle ModelDoc2.get_SketchManager ModelDoc2.get_FeatureManager ModelDoc2.get_Extension ModelDoc2.get_SelectionManager
            ModelDoc2.ClearSelection2 ModelDoc2.ForceRebuild3
            ModelDoc2.FirstFeature Feature.GetNextFeature Feature.GetTypeName2 Feature.get_Name Feature.set_Name Feature.Select2
            FeatureManager.InsertRefPlane Feature.GetSpecificFeature2 RefPlane.get_Transform MathTransform.get_ArrayData
            SketchManager.InsertSketch SketchManager.get_ActiveSketch SketchManager.set_AddToDB Sketch.get_ModelToSketchTransform MathUtility.CreatePoint MathPoint.MultiplyTransform MathPoint.get_ArrayData
            SketchManager.CreateLine SketchManager.CreateCircleByRadius SketchManager.Create3PointArc SketchManager.CreateCenterLine
            FeatureManager.FeatureExtrusion3 FeatureManager.FeatureCut4 FeatureManager.FeatureRevolve2 FeatureManager.InsertFeatureChamfer
            PartDoc.GetBodies2 Body2.GetMassProperties Body2.GetExtremePoint
            Body2.GetFaces Body2.GetEdges Face2.GetSurface Surface.IsPlane Face2.get_Normal Face2.GetLoops Face2.GetBox Loop2.IsOuter Loop2.GetEdges
            Curve.IsCircle Curve.get_CircleParams Edge.GetCurveParams3 CurveParamData.get_StartPoint CurveParamData.get_EndPoint
            SelectionMgr.CreateSelectData SelectData.set_Mark Entity.Select4");

        /// <summary>And what a thread needs on top of that: without it the part is right, and its thread is only marked.</summary>
        private static readonly HashSet<string> Thread = Names(@"
            FeatureManager.CreateDefinition FeatureManager.CreateFeature FeatureManager.InsertCutSwept5 ModelDoc2.InsertHelix ModelDoc2.EditRebuild3 Body2.get_Check3 Face2.GetEdges Edge.GetCurve Curve.IsLine CurveParamData.get_UMinValue CurveParamData.get_UMaxValue");

        /// <summary>The person's own options that no box opens by. One that SolidWorks doesn't let COAL ask or set stays as it is: so here they have them so already.</summary>
        private static readonly HashSet<string> Options = Names("SldWorks.GetUserPreferenceToggle SldWorks.SetUserPreferenceToggle SldWorks.GetUserPreferenceIntegerValue SldWorks.SetUserPreferenceIntegerValue ModelDoc2.get_ShowFeatureErrorDialog ModelDoc2.set_ShowFeatureErrorDialog");

        /// <summary>What was new since 0.4.1 and cost every part when it failed, one without a thread too. Here so that this test can't come to miss them.</summary>
        private static readonly HashSet<string> Before = Names(@"
            Sketch.get_RelationManager SketchRelationManager.GetRelationsCount UserProgressBar.UpdateProgress UserProgressBar.End SldWorks.GetUserPreferenceIntegerValue SldWorks.SetUserPreferenceIntegerValue
            ModelDoc2.get_ShowFeatureErrorDialog ModelDoc2.set_ShowFeatureErrorDialog EquationMgr.set_AngularEquationUnits Feature.GetFirstSubFeature CustomPropertyManager.Get6");

        private sealed record Came(string Error, double Volume, int Cut, string Notes)
        {
            public override string ToString() => $"{(Error == "" ? $"{Volume:0.###} mm3, {Cut} threads cut" : Error)}{(Notes == "" ? "" : ", told: " + Notes)}";
        }

        /// <summary>Has this sample built as the page asks for it, by a SolidWorks that answers each call so.</summary>
        private static async Task<Came> Built(JToken sample, Func<string, Answer> how, bool hasShutBoxes = false)
        {
            var sw = new MadeUpSolidWorks();
            SelfTestTests.Play(sw, sample);
            if (hasShutBoxes)
            {
                sw.ShowsErrors = false;
                foreach (int choice in new[] { 10, 77, 100 }) sw.Toggles[choice] = false;
                sw.Toggles[101] = true;
            }
            var bridge = new Bridge(new Actions(sw.App), _ => { });
            var question = new JObject { ["id"] = "q1", ["do"] = "build", ["name"] = "Made up", ["designId"] = Guid.NewGuid().ToString(), ["proposal"] = 1, ["progress"] = true, ["ways"] = JArray.Parse(File.ReadAllText("thread-ways.json")) };
            foreach (var part in new[] { "steps", "volumes", "centres", "sizes", "threads" }) question[part] = sample[part];
            using (MadeUp.Answers(how))
            {
                var answer = JObject.Parse(await bridge.Answer(question.ToString()));
                var result = answer["result"];
                return (bool)answer["ok"]! ? new Came("", Math.Round((double)result!["facts"]!["volumeMm3"]!, 3), result["threads"]!.Count(), string.Join(" | ", result["notes"]!)) : new Came((string)answer["error"]!, 0, 0, "");
            }
        }

        [Theory]
        // Pulled and cut, with a pattern and a mirror; turned round a line, which has to be pointed at; rounded, and with copies both ways along a bend. And one with a thread that is really cut.
        [InlineData("sunk-plate", "")]
        [InlineData("sleeve", "ModelDocExtension.SelectByID2")]
        // Without an axis or a mirror its copies are drawn one by one.
        [InlineData("curved-cage", "ModelDoc2.InsertAxis2 FeatureManager.InsertMirrorFeature2")]
        [InlineData("bone-screw", "")]
        // On planes at an angle, each through a line that has to be pointed at.
        [InlineData("angled-plate", "")]
        public async Task Builds_a_part_all_the_same_whatever_fails_that_its_shape_does_not_need(string key, string needs)
        {
            var sample = SelfTestTests.Sample(key);
            var asked = new HashSet<string>();
            var right = await Built(sample, call => { lock (asked) asked.Add(call); return Answer.Right; });
            Assert.Equal("", right.Error + right.Notes);
            Assert.Superset(Before, asked);
            var wrong = new List<string>();
            var odd = asked.Except(Shape).Except(Names(needs)).SelectMany(call => new[] { Answer.Error, Answer.Nothing }.Select(how => (Call: call, How: how)));
            await Parallel.ForEachAsync(odd, new ParallelOptions { MaxDegreeOfParallelism = 4 }, async (one, _) =>
            {
                var came = await Built(sample, call => call == one.Call ? one.How : Answer.Right, hasShutBoxes: Options.Contains(one.Call));
                // The designer may have something to read then, as which sizes a step doesn't follow.
                bool isCut = came.Cut == right.Cut;
                // An angle that an equation gives is rounded to a hundredth of a degree, and a hole at that angle takes so much more or less.
                if (came.Error != "" || (isCut ? Math.Abs(came.Volume - right.Volume) > 0.002 : !Thread.Contains(one.Call))) lock (wrong) wrong.Add($"{one.Call} {one.How}: {came}");
            });
            // An option that could not be set back waits there for SolidWorks' next start.
            File.Delete(Path.Combine(Path.GetDirectoryName(Files.LogFile)!, "options.txt"));
            Assert.True(wrong.Count == 0, $"{right}, but for\n{string.Join("\n", wrong.OrderBy(w => w))}");
        }
    }
}
