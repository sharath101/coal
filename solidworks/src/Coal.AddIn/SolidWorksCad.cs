using System;
using System.Collections.Generic;
using System.Linq;
using Coal.Design;
using SolidWorks.Interop.sldworks;
using SolidWorks.Interop.swconst;

namespace Coal.AddIn
{
    /// <summary>
    /// The calls that make shapes in one open part. Sketches, pulls, cuts, spins, planes at a level,
    /// rounding and bevels have worked on a real SolidWorks (docs/solidworks.md#what-has-been-tried).
    /// ⚠ Patterns, mirrors, thread marks and what ties a part to its sizes have not run there yet:
    /// the self-test in the panel is what proves them. SolidWorks counts in metres.
    /// </summary>
    public sealed class SolidWorksCad : ICad
    {
        private const double Metre = 1000;
        private readonly ISldWorks app;
        private readonly IModelDoc2 model;
        private readonly Action<string> log;
        private readonly SizeLinks sizes;
        /// <summary>What the designer should know though the part is right, and the steps it is about.</summary>
        private readonly List<string> notes = new List<string>(), loose = new List<string>(), unfollowed = new List<string>();

        /// <summary>`sizes`: the designer's own, for a new part. A change to a part someone else made adds none to it.</summary>
        public SolidWorksCad(ISldWorks app, IModelDoc2 model, Action<string> log, IReadOnlyList<SizeValue>? sizes = null)
        {
            this.app = app;
            this.model = model;
            this.log = log;
            this.sizes = new SizeLinks(model, sizes ?? Array.Empty<SizeValue>(), log);
        }

        public void Log(string words) => log(words);

        public void Note(string words)
        {
            notes.Add(words);
            log("  (" + words + ")");
        }

        public IReadOnlyList<string> Notes()
        {
            string Named(IEnumerable<string> steps) => string.Join(", ", steps.Distinct().Select(n => $"“{n}”"));
            var all = new List<string>(notes);
            if (loose.Count > 0) all.Add($"Some lines can still be dragged in the sketch of {Named(loose)}. Fully define it before you change it.");
            if (sizes.Missing.Count > 0) all.Add($"These sizes are not in the part’s Equations: {Named(sizes.Missing)}. Change their numbers by hand.");
            if (unfollowed.Count > 0) all.Add($"These steps don’t follow the sizes in Equations: {Named(unfollowed)}. Change their numbers by hand.");
            return all;
        }

        // Planes and sketches

        public static IEnumerable<IFeature> FeaturesOf(IModelDoc2 model)
        {
            for (var f = (IFeature?)model.FirstFeature(); f != null; f = (IFeature?)f.GetNextFeature()) yield return f;
        }

        /// <summary>The part's own three planes are the first three in its tree, whatever language they are named in.</summary>
        private IFeature Own(PlaneInfo plane) =>
            FeaturesOf(model).Where(f => f.GetTypeName2() == "RefPlane").Take(3).ElementAtOrDefault(plane.Number - 1)
                ?? throw new DesignException("The part's own planes were not found.");

        private void Hide(IFeature feature)
        {
            model.ClearSelection2(true);
            feature.Select2(false, 0);
            model.BlankRefGeom();
            model.ClearSelection2(true);
        }

        /// <summary>A plane at a level: made, hidden, and kept with the step that uses it.</summary>
        private IFeature PlaneAt(PlaneInfo plane, double level, string name, List<IFeature> made)
        {
            var own = Own(plane);
            if (Math.Abs(level) < 1e-6) return own;
            foreach (bool flip in new[] { level < 0, level > 0 })
            {
                model.ClearSelection2(true);
                own.Select2(false, 0);
                int constraint = (int)swRefPlaneReferenceConstraints_e.swRefPlaneReferenceConstraint_Distance
                    | (flip ? (int)swRefPlaneReferenceConstraints_e.swRefPlaneReferenceConstraint_OptionFlip : 0);
                if (!(model.FeatureManager.InsertRefPlane(constraint, Math.Abs(level) / Metre, 0, 0, 0, 0) is IFeature feature)) continue;
                var placed = (double[])((IRefPlane)feature.GetSpecificFeature2()).Transform.ArrayData;
                double at = placed[plane.Out == "X" ? 9 : plane.Out == "Y" ? 10 : 11] * Metre;
                if (Math.Abs(at - level) < 1e-4)
                {
                    Rename(feature, name + " level");
                    Hide(feature);
                    made.Add(feature);
                    return feature;
                }
                Delete(feature);
            }
            throw new DesignException($"SolidWorks made no plane {level:0.###} mm from the part's middle.");
        }

        private IFeature Sketch(Drawing drawing, string name, Made made, (P2 From, P2 To)? axis = null)
        {
            var plane = PlaneAt(drawing.Plane, drawing.Level, name, made.Planes);
            var feature = new Sketcher(app, model, log, drawing, name).Draw(plane, axis, made.Held, out made.Loose);
            made.Plan = drawing.Plan;
            Rename(feature, name + " sketch");
            return feature;
        }

        // The features

        /// <summary>What one step made: its feature, and the planes and the axis made for it.</summary>
        private sealed class Made
        {
            public readonly List<IFeature> Planes = new List<IFeature>();
            public IFeature? Sketch;
            public IFeature? Feature;
            /// <summary>The dimensions that hold its sketch, what they come from, and whether something in it is still loose.</summary>
            public readonly List<Held> Held = new List<Held>();
            public SketchPlan? Plan;
            public bool Loose;
            public double Depth;
        }

        /// <summary>More than one way of asking for the same thing: the first that makes something.</summary>
        private object? Tried(string what, params Func<object?>[] ways)
        {
            foreach (var way in ways)
            {
                try
                {
                    if (way() is object feature) return feature;
                }
                catch (Exception e)
                {
                    log($"  (one way of {what} failed: {e.Message})");
                }
            }
            return null;
        }

        private object? Finish(Made made, object? feature, string name)
        {
            made.Feature = feature as IFeature;
            if (made.Feature == null)
            {
                Remove(made);
                return null;
            }
            Rename(made.Feature, name);
            model.ForceRebuild3(false);
            return made;
        }

        public object? Pull(Drawing drawing, double depth, bool flipped, string name)
        {
            var made = new Made { Depth = depth };
            made.Sketch = Sketch(drawing, name, made);
            model.ClearSelection2(true);
            made.Sketch.Select2(false, 0);
            var feature = model.FeatureManager.FeatureExtrusion3(
                true, false, flipped,
                (int)swEndConditions_e.swEndCondBlind, (int)swEndConditions_e.swEndCondBlind, depth / Metre, 0,
                false, false, false, false, 0, 0, false, false, false, false,
                true, true, true,
                (int)swStartConditions_e.swStartSketchPlane, 0, false);
            return Finish(made, feature, name);
        }

        public object? Cut(Drawing drawing, double depth, double narrows, bool flipped, string name)
        {
            var made = new Made { Depth = depth };
            made.Sketch = Sketch(drawing, name, made);
            model.ClearSelection2(true);
            made.Sketch.Select2(false, 0);
            var feature = model.FeatureManager.FeatureCut4(
                true, false, flipped,
                (int)swEndConditions_e.swEndCondBlind, (int)swEndConditions_e.swEndCondBlind, depth / Metre, 0,
                narrows > 0, false, false, false, narrows * Math.PI / 180, 0,
                false, false, false, false, false,
                true, true, true, true, false,
                (int)swStartConditions_e.swStartSketchPlane, 0, false, false);
            return Finish(made, feature, name);
        }

        public object? Spin(Drawing drawing, P2 axisPoint, string axis, bool cut, string name)
        {
            // The centre line runs a little past the outline, along the direction it turns round.
            var points = drawing.Outlines.SelectMany(o => o).SelectMany(p => new[] { p.Start, p.End }).ToList();
            bool alongFirst = axis == drawing.Plane.First;
            double Place(P2 p) => alongFirst ? p.A : p.B;
            P2 On(double v) => alongFirst ? new P2(v, axisPoint.B) : new P2(axisPoint.A, v);
            double from = points.Min(Place), to = points.Max(Place);
            var made = new Made();
            made.Sketch = Sketch(drawing, name, made, (On(from), On(to)));

            // Three ways of pointing at the centre line: the first one worked at the trial.
            var middle = drawing.Plane.At(On((from + to) / 2), drawing.Level);
            for (int way = 1; way <= 3; way++)
            {
                model.ClearSelection2(true);
                made.Sketch.Select2(false, 0);
                if (way < 3)
                {
                    model.Extension.SelectByID2(
                        way == 1 ? "Line1@" + made.Sketch.Name : "", "EXTSKETCHSEGMENT",
                        middle.X / Metre, middle.Y / Metre, middle.Z / Metre, true, way == 1 ? 16 : 4, null, 0);
                }
                var feature = model.FeatureManager.FeatureRevolve2(
                    true, true, false, cut, false, false,
                    (int)swEndConditions_e.swEndCondBlind, (int)swEndConditions_e.swEndCondBlind, 2 * Math.PI, 0,
                    false, false, 0.01, 0.01, 0, 0, 0, true, true, true);
                if (feature == null) continue;
                if (way > 1) log($"  (spun with way {way} of pointing at the centre line)");
                return Finish(made, feature, name);
            }
            return Finish(made, null, name);
        }

        private bool SelectEdges(IReadOnlyList<object> edges, int mark)
        {
            model.ClearSelection2(true);
            var data = (ISelectData)((ISelectionMgr)model.SelectionManager).CreateSelectData();
            data.Mark = mark;
            return edges.All(e => ((IEntity)e).Select4(true, (SelectData)data));
        }

        public object? Round(IReadOnlyList<object> edges, double radius, string name)
        {
            var feature = Tried("rounding",
                () =>
                {
                    if (!SelectEdges(edges, 1)) return null;
                    var data = (ISimpleFilletFeatureData2)model.FeatureManager.CreateDefinition((int)swFeatureNameID_e.swFmFillet);
                    data.Initialize((int)swSimpleFilletType_e.swConstRadiusFillet);
                    data.Edges = edges.ToArray();
                    data.DefaultRadius = radius / Metre;
                    return model.FeatureManager.CreateFeature(data);
                },
                () => !SelectEdges(edges, 1) ? null : model.FeatureManager.FeatureFillet3(
                    (int)(swFeatureFilletOptions_e.swFeatureFilletPropagate | swFeatureFilletOptions_e.swFeatureFilletUniformRadius),
                    radius / Metre, 0, 0, (int)swFeatureFilletType_e.swFeatureFilletType_Simple,
                    (int)swFilletOverFlowType_e.swFilletOverFlowType_Default,
                    (int)swFeatureFilletProfileType_e.swFeatureFilletCircular,
                    null, null, null, null, null, null, null));
            return Finish(new Made(), feature, name);
        }

        public object? Bevel(IReadOnlyList<object> edges, double size, string name)
        {
            if (!SelectEdges(edges, 0)) return null;
            var feature = model.FeatureManager.InsertFeatureChamfer(
                (int)swFeatureChamferOption_e.swFeatureChamferTangentPropagation,
                (int)swChamferType_e.swChamferAngleDistance, size / Metre, Math.PI / 4, 0, 0, 0, 0);
            return Finish(new Made(), feature, name);
        }

        // Repeating what was made, as a designer does: one pattern, whose number and spacing can be changed

        /// <summary>A pattern command takes what is selected: along or round what, marked 1, and what to repeat, marked 4.</summary>
        private bool SelectPattern(IFeature along, IReadOnlyList<object> of)
        {
            model.ClearSelection2(true);
            return along.Select2(false, 1) && of.All(o => ((Made)o).Feature is IFeature f && f.Select2(true, 4));
        }

        public object? Row(IReadOnlyList<object> of, string axis, double spacing, int count, bool flipped, string name)
        {
            var made = new Made();
            // A plane of the part's own points the way it faces, and is always there: an edge may not be.
            var plane = axis == "X" ? PlaneInfo.YZ : axis == "Y" ? PlaneInfo.XZ : PlaneInfo.XY;
            Func<object?>[] Along(Func<IFeature?> direction) => new Func<object?>[]
            {
                () =>
                {
                    if (!(direction() is IFeature along) || !SelectPattern(along, of)) return null;
                    var data = (ILinearPatternFeatureData)model.FeatureManager.CreateDefinition((int)swFeatureNameID_e.swFmLPattern);
                    data.D1EndCondition = (int)swPatternEndCondition_e.swPatternEndCondition_SpacingAndInstances;
                    data.D1Spacing = spacing / Metre;
                    data.D1TotalInstances = count;
                    data.D1ReverseDirection = flipped;
                    return model.FeatureManager.CreateFeature(data);
                },
                () => !(direction() is IFeature along) || !SelectPattern(along, of) ? null : model.FeatureManager.FeatureLinearPattern5(
                    count, spacing / Metre, 1, 0, flipped, false, "NULL", "NULL",
                    false, false, false, false, true, true, false, false, false, false, 0, 0, false, false),
            };
            IFeature? line = null;
            var feature = Tried("repeating in a row", Along(() => Own(plane)))
                ?? Tried("repeating along an axis", Along(() => line ??= AxisAt(plane, default, name, made.Planes)));
            return Finish(made, feature, name);
        }

        public object? Turn(IReadOnlyList<object> of, PlaneInfo plane, P2 about, double degrees, int count, bool bothWays, bool flipped, string name)
        {
            var made = new Made();
            var axis = AxisAt(plane, about, name, made.Planes);
            bool whole = !bothWays && Math.Abs(degrees - 360) < 1e-9;
            // From one to the next; for a whole circle all of it, so that another number spreads out again.
            double angle = (whole || bothWays ? degrees : degrees / (count - 1)) * Math.PI / 180;
            // Both ways, each side counts the one in the middle.
            int each = bothWays ? (count + 1) / 2 : count;
            var feature = axis == null ? null : Tried("repeating round an axis",
                () =>
                {
                    if (!SelectPattern(axis, of)) return null;
                    var data = (ICircularPatternFeatureData)model.FeatureManager.CreateDefinition((int)swFeatureNameID_e.swFmCirPattern);
                    data.EqualSpacing = whole;
                    data.Spacing = angle;
                    data.TotalInstances = each;
                    data.ReverseDirection = flipped;
                    if (bothWays)
                    {
                        data.Direction2 = true;
                        data.Symmetric = true;
                    }
                    return model.FeatureManager.CreateFeature(data);
                },
                () => !SelectPattern(axis, of) ? null : model.FeatureManager.FeatureCircularPattern5(
                    each, angle, flipped, "NULL", false, whole, false, false, bothWays, bothWays, each, angle, "NULL", false));
            return Finish(made, feature, name);
        }

        /// <summary>
        /// The line where two planes meet, hidden and kept with its pattern: it stands on a place of
        /// `plane` and runs the way that plane faces.
        /// </summary>
        private IFeature? AxisAt(PlaneInfo plane, P2 about, string name, List<IFeature> made)
        {
            var (one, other) = plane.Name == "XY" ? (PlaneInfo.YZ, PlaneInfo.XZ) : plane.Name == "XZ" ? (PlaneInfo.YZ, PlaneInfo.XY) : (PlaneInfo.XZ, PlaneInfo.XY);
            var (first, second) = (PlaneAt(one, about.A, name, made), PlaneAt(other, about.B, name, made));
            int Axes() => FeaturesOf(model).Count(f => f.GetTypeName2() == "RefAxis");
            int before = Axes();
            model.ClearSelection2(true);
            if (!first.Select2(false, 0) || !second.Select2(true, 0) || !model.InsertAxis2(true) || Axes() == before) return null;
            var axis = FeaturesOf(model).Last(f => f.GetTypeName2() == "RefAxis");
            Rename(axis, name + " axis");
            Hide(axis);
            made.Add(axis);
            return axis;
        }

        public object? Mirror(IReadOnlyList<object> of, PlaneInfo plane, string name)
        {
            model.ClearSelection2(true);
            bool picked = of.All(o => ((Made)o).Feature is IFeature f && f.Select2(true, 1)) && Own(plane).Select2(true, 2);
            var feature = !picked ? null : Tried("mirroring",
                () => model.FeatureManager.InsertMirrorFeature2(false, false, false, false, (int)swFeatureScope_e.swFeatureScope_AllBodies));
            return Finish(new Made(), feature, name);
        }

        public object? Thread(EdgeInfo edge, double diameter, double length, string words, string name)
        {
            var feature = Tried("marking a thread", () => !SelectEdges(new[] { edge.Handle }, 0) ? null : model.FeatureManager.InsertCosmeticThread3(
                (int)swCosmeticStandardType_e.swStandardType_StandardNone, "", "", diameter / Metre,
                (int)swCosmeticEndConditions_e.swEndConditionBlind, length / Metre, words));
            return Finish(new Made(), feature, name);
        }

        // Names, and taking things away

        public static void Rename(IDimension dimension, string name, Action<string> log)
        {
            try { dimension.Name = name; }
            catch (Exception e) { log($"  (the size “{name}” could not be named: {e.Message})"); }
        }

        private void Rename(IFeature feature, string name)
        {
            // Two features can't share a name: the second keeps the one SolidWorks gave it.
            try { feature.Name = name; }
            catch (Exception e) { log($"  (the name “{name}” was not taken: {e.Message})"); }
        }

        /// <summary>
        /// Gives what a step made the designer's own words for its numbers, and lets them follow the
        /// sizes. The part is right already: should a number come out different, it is let go of again.
        /// </summary>
        public void Drive(object what, Step step)
        {
            var made = (Made)what;
            if (made.Loose) loose.Add(step.Name);
            try
            {
                var numbers = made.Held.Where(h => h.Tie.Equation != null)
                    .Select(h => (h.Dimension, Equation: h.Tie.Equation!, Value: h.Tie.Value / Metre, Angle: false)).Concat(NumbersOf(made, step))
                    .Where(n => sizes.Holds(n.Equation, n.Angle)).ToList();
                if (numbers.Count == 0) return;
                double before = Volume();
                var taken = sizes.Drive(numbers.Select(n => (n.Dimension, n.Equation)));
                if (taken.Count < numbers.Count) unfollowed.Add(step.Name);
                if (taken.Count == 0) return;
                model.EditRebuild3();
                if (Math.Abs(Volume() - before) <= Math.Max(0.02, before * 2e-5) && numbers.All(n => Math.Abs(n.Dimension.SystemValue - n.Value) < 1e-6)) return;
                sizes.LetGo(taken);
                foreach (var n in numbers) n.Dimension.SetSystemValue3(n.Value, (int)swSetValueInConfiguration_e.swSetValue_InThisConfiguration, null);
                model.ForceRebuild3(false);
                unfollowed.Add(step.Name);
                log($"  (“{step.Name}” came out different once it followed the sizes, so it doesn't)");
            }
            catch (Exception e)
            {
                unfollowed.Add(step.Name);
                log($"  (“{step.Name}” could not be made to follow the sizes: {e.Message})");
            }
        }

        /// <summary>The numbers of the feature itself, such as its depth, as far as a size drives them.</summary>
        private List<(IDimension Dimension, string Equation, double Value, bool Angle)> NumbersOf(Made made, Step step)
        {
            var found = new List<(IDimension, string, double, bool)>();
            void Own(IFeature? on, string key, double value, swDimensionParamType_e type, string form = "{0}")
            {
                if (on == null || !step.Links.TryGetValue(key, out var link) || link.Equation == null) return;
                foreach (var dimension in DimensionsOf(on))
                {
                    if (dimension.GetType() != (int)type || Math.Abs(dimension.SystemValue - value) > 1e-7) continue;
                    if (link.Name != null && form == "{0}") Rename(dimension, link.Name, log);
                    found.Add((dimension, string.Format(form, link.Equation), value, type == swDimensionParamType_e.swDimensionParamTypeDoubleAngular));
                    return;
                }
            }
            const swDimensionParamType_e Length = swDimensionParamType_e.swDimensionParamTypeDoubleLinear,
                Angle = swDimensionParamType_e.swDimensionParamTypeDoubleAngular, Count = swDimensionParamType_e.swDimensionParamTypeInteger;
            switch (step.Do)
            {
                case "pull":
                case "cut":
                case "hole":
                    Own(made.Feature, made.Plan != null && ReferenceEquals(made.Plan, step.Top) ? "topDepth" : "depth", made.Depth / Metre, Length);
                    Own(made.Planes.FirstOrDefault(), "level", Math.Abs(step.From) / Metre, Length);
                    break;
                case "repeat_row":
                    Own(made.Feature, "spacing", Math.Abs(step.Spacing) / Metre, Length);
                    Own(made.Feature, "count", step.Count, Count);
                    break;
                case "repeat_circle":
                    Own(made.Feature, "count", step.Count, Count);
                    break;
                case "repeat_curve":
                    // Each side of the first counts it too.
                    Own(made.Feature, "count", (step.Count + 1) / 2, Count, "({0} + 1) / 2");
                    Own(made.Feature, "turn", step.Turn * Math.PI / 180, Angle);
                    double radius = step.Spacing / (step.Turn * Math.PI / 180);
                    foreach (var plane in made.Planes) Own(plane, "radius", radius / Metre, Length);
                    break;
                case "round":
                    Own(made.Feature, "radius", step.Radius / Metre, Length);
                    break;
                case "bevel":
                    Own(made.Feature, "size", step.Size / Metre, Length);
                    break;
            }
            return found;
        }

        /// <summary>A feature's own dimensions, and not those of the sketch inside it.</summary>
        private static List<IDimension> DimensionsOf(IFeature feature)
        {
            var found = new List<IDimension>();
            for (var shown = (IDisplayDimension?)feature.GetFirstDisplayDimension(); shown != null; shown = (IDisplayDimension?)feature.GetNextDisplayDimension(shown))
                if (shown.GetDimension2(0) is IDimension d && d.FullName.Split('@').ElementAtOrDefault(1) == feature.Name) found.Add(d);
            return found;
        }

        private void Delete(IFeature feature)
        {
            model.ClearSelection2(true);
            if (feature.Select2(false, 0))
                model.Extension.DeleteSelection2((int)swDeleteSelectionOptions_e.swDelete_Absorbed);
        }

        /// <summary>Takes away what a step made: the feature with its sketch, then the axis and the planes made for it.</summary>
        public void Remove(object what)
        {
            var made = (Made)what;
            if (made.Feature != null) Delete(made.Feature);
            else if (made.Sketch != null) Delete(made.Sketch);
            for (int i = made.Planes.Count - 1; i >= 0; i--) Delete(made.Planes[i]);
            model.ClearSelection2(true);
            model.ForceRebuild3(false);
        }

        // Reading the part

        private IBody2? Body() =>
            (((IPartDoc)model).GetBodies2((int)swBodyType_e.swSolidBody, false) as object[])?.OfType<IBody2>().FirstOrDefault();

        private IEnumerable<IBody2> Bodies() =>
            (((IPartDoc)model).GetBodies2((int)swBodyType_e.swSolidBody, false) as object[])?.OfType<IBody2>() ?? Enumerable.Empty<IBody2>();

        public Material Material()
        {
            double volume = 0, x = 0, y = 0, z = 0;
            foreach (var m in Bodies().Select(b => (double[])b.GetMassProperties(1)))
            {
                volume += m[3];
                x += m[0] * m[3];
                y += m[1] * m[3];
                z += m[2] * m[3];
            }
            return volume > 0
                ? new Material(volume * Metre * Metre * Metre, new P3(x / volume * Metre, y / volume * Metre, z / volume * Metre))
                : default;
        }

        public double Volume() => Material().Volume;

        /// <summary>
        /// The part's true ends in each direction. SolidWorks' quick box is loose on round shapes
        /// (0.67 mm at the trial), so each end is asked for by itself.
        /// </summary>
        public (P3 Min, P3 Max)? Box()
        {
            var bodies = Bodies().ToList();
            if (bodies.Count == 0) return null;
            double End(int axis, int way)
            {
                return bodies.Select(b =>
                {
                    b.GetExtremePoint(axis == 0 ? way : 0, axis == 1 ? way : 0, axis == 2 ? way : 0, out double x, out double y, out double z);
                    return (axis == 0 ? x : axis == 1 ? y : z) * Metre;
                }).Aggregate(way > 0 ? (Func<double, double, double>)Math.Max : Math.Min);
            }
            return (new P3(End(0, -1), End(1, -1), End(2, -1)), new P3(End(0, 1), End(1, 1), End(2, 1)));
        }

        public static string? Looks(double[] normal)
        {
            var names = new[] { "X", "Y", "Z" };
            for (int i = 0; i < 3; i++)
                if (Math.Abs(normal[i]) > 1 - 1e-6) return (normal[i] > 0 ? "+" : "-") + names[i];
            return null;
        }

        public IReadOnlyList<FaceInfo> Faces()
        {
            var found = new List<FaceInfo>();
            foreach (IFace2 face in (Body()?.GetFaces() as object[] ?? Array.Empty<object>()).Cast<IFace2>())
            {
                if (!((ISurface)face.GetSurface()).IsPlane()) continue;
                var looks = Looks((double[])face.Normal);
                if (looks == null) continue;
                var loops = (face.GetLoops() as object[] ?? Array.Empty<object>()).Cast<ILoop2>().ToList();
                object[] Of(ILoop2 loop) => loop.GetEdges() as object[] ?? Array.Empty<object>();
                var box = (double[])face.GetBox();
                found.Add(new FaceInfo
                {
                    Looks = looks,
                    Level = box[looks[1] == 'X' ? 0 : looks[1] == 'Y' ? 1 : 2] * Metre,
                    OutsideEdges = loops.Where(l => l.IsOuter()).SelectMany(Of).ToList(),
                    AllEdges = loops.SelectMany(Of).ToList(),
                });
            }
            return found;
        }

        public IReadOnlyList<EdgeInfo> Edges() =>
            (Body()?.GetEdges() as object[] ?? Array.Empty<object>()).Select(e => Edge((IEdge)e)).ToList();

        public static EdgeInfo Edge(IEdge edge)
        {
            var curve = (ICurve)edge.GetCurve();
            var ends = (ICurveParamData)edge.GetCurveParams3();
            P3 Point(object p) { var v = (double[])p; return new P3(v[0] * Metre, v[1] * Metre, v[2] * Metre); }
            // A circle is told as its middle, the way it faces, and its radius.
            var circle = curve.IsCircle() ? (double[])curve.CircleParams : null;
            return new EdgeInfo
            {
                Handle = edge,
                IsLine = curve.IsLine(),
                Diameter = circle == null ? 0 : circle[6] * 2 * Metre,
                Middle = circle == null ? default : Point(circle),
                Start = Point(ends.StartPoint),
                End = Point(ends.EndPoint),
            };
        }

        public IReadOnlyList<object> SelectedEdges()
        {
            var selection = (ISelectionMgr)model.SelectionManager;
            return Enumerable.Range(1, selection.GetSelectedObjectCount2(-1))
                .Where(i => selection.GetSelectedObjectType3(i, -1) == (int)swSelectType_e.swSelEDGES)
                .Select(i => selection.GetSelectedObject6(i, -1))
                .ToList();
        }

        /// <summary>Whether anything in the part's tree is broken or warned about, in SolidWorks' own list.</summary>
        public IReadOnlyList<string> Broken()
        {
            var found = new List<string>();
            foreach (var f in FeaturesOf(model))
            {
                int code = f.GetErrorCode2(out bool warning);
                if (code != (int)swFeatureError_e.swFeatureErrorNone && !warning) found.Add(f.Name);
            }
            return found;
        }
    }
}
