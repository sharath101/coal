using System;
using System.Collections.Generic;
using System.Linq;
using Coal.Design;
using SolidWorks.Interop.sldworks;
using SolidWorks.Interop.swconst;

namespace Coal.AddIn
{
    /// <summary>
    /// The calls that make shapes in one open part. The ones for new parts, sketches, pulls, cuts
    /// and spins are those that worked at the trial of 15 December 2026 (docs/solidworks.md). ⚠ The
    /// others (planes at a level, rounding, bevels, narrowing cuts) have not run on a real
    /// SolidWorks yet: the self-test in the panel is what proves them. SolidWorks counts in metres.
    /// </summary>
    public sealed class SolidWorksCad : ICad
    {
        private const double Metre = 1000;
        private readonly ISldWorks app;
        private readonly IModelDoc2 model;
        private readonly Action<string> log;
        private readonly IMathUtility maths;

        public SolidWorksCad(ISldWorks app, IModelDoc2 model, Action<string> log)
        {
            this.app = app;
            this.model = model;
            this.log = log;
            maths = (IMathUtility)app.GetMathUtility();
        }

        public void Log(string words) => log(words);

        // Planes and sketches

        private IEnumerable<IFeature> Features()
        {
            for (var f = (IFeature?)model.FirstFeature(); f != null; f = (IFeature?)f.GetNextFeature()) yield return f;
        }

        /// <summary>
        /// The part's own three planes are the first three in its tree, whatever language they are
        /// named in. At another level a plane is made, hidden, and kept with the step that uses it.
        /// </summary>
        private IFeature PlaneAt(PlaneInfo plane, double level, string name, List<IFeature> made)
        {
            var own = Features().Where(f => f.GetTypeName2() == "RefPlane").Take(3).ElementAtOrDefault(plane.Number - 1)
                ?? throw new DesignException("The part's own planes were not found.");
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
                    model.ClearSelection2(true);
                    feature.Select2(false, 0);
                    model.BlankRefGeom();
                    made.Add(feature);
                    return feature;
                }
                Delete(feature);
            }
            throw new DesignException($"SolidWorks made no plane {level:0.###} mm from the part's middle.");
        }

        /// <summary>
        /// Draws outlines as one sketch. Each point is given as a place in the part and turned into
        /// the sketch's own directions by SolidWorks, so nothing here assumes which way they run.
        /// </summary>
        private IFeature Sketch(Drawing drawing, string name, List<IFeature> made, (P2 From, P2 To)? axis = null)
        {
            var plane = PlaneAt(drawing.Plane, drawing.Level, name, made);
            model.ClearSelection2(true);
            plane.Select2(false, 0);
            var drawer = model.SketchManager;
            drawer.InsertSketch(true);
            var sketch = (ISketch?)drawer.ActiveSketch ?? throw new DesignException("SolidWorks opened no sketch.");
            bool wasAdding = drawer.AddToDB;
            drawer.AddToDB = true;
            try
            {
                var into = sketch.ModelToSketchTransform;
                double[] At(P2 p)
                {
                    var q = drawing.Plane.At(p, drawing.Level);
                    var point = (IMathPoint)maths.CreatePoint(new[] { q.X / Metre, q.Y / Metre, q.Z / Metre });
                    return (double[])((IMathPoint)point.MultiplyTransform(into)).ArrayData;
                }
                // The centre line first, so that it is the sketch's first line.
                if (axis.HasValue)
                {
                    double[] a = At(axis.Value.From), b = At(axis.Value.To);
                    drawer.CreateCenterLine(a[0], a[1], 0, b[0], b[1], 0);
                }
                foreach (var piece in drawing.Outlines.SelectMany(o => o))
                {
                    double[] a = At(piece.Start), b = At(piece.End), t = At(piece.Through);
                    object? drawn = piece.Is switch
                    {
                        Piece.Kind.Circle => drawer.CreateCircleByRadius(a[0], a[1], 0, piece.Diameter / 2 / Metre),
                        Piece.Kind.Arc => drawer.Create3PointArc(a[0], a[1], 0, b[0], b[1], 0, t[0], t[1], 0),
                        _ => drawer.CreateLine(a[0], a[1], 0, b[0], b[1], 0),
                    };
                    if (drawn == null) throw new DesignException($"“{name}”: SolidWorks drew no {piece.Is.ToString().ToLowerInvariant()} in the sketch.");
                }
            }
            finally
            {
                drawer.AddToDB = wasAdding;
                model.ClearSelection2(true);
                drawer.InsertSketch(true);
            }
            var feature = (IFeature)sketch;
            Rename(feature, name + " sketch");
            return feature;
        }

        // The features

        /// <summary>What one step made: its feature, and the planes made for it.</summary>
        private sealed class Made
        {
            public readonly List<IFeature> Planes = new List<IFeature>();
            public IFeature? Sketch;
            public IFeature? Feature;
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
            var made = new Made();
            made.Sketch = Sketch(drawing, name, made.Planes);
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
            var made = new Made();
            made.Sketch = Sketch(drawing, name, made.Planes);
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
            made.Sketch = Sketch(drawing, name, made.Planes, (On(from), On(to)));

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
            var made = new Made();
            if (!SelectEdges(edges, 1)) return null;
            object? feature = null;
            try
            {
                var data = (ISimpleFilletFeatureData2)model.FeatureManager.CreateDefinition((int)swFeatureNameID_e.swFmFillet);
                data.Initialize((int)swSimpleFilletType_e.swConstRadiusFillet);
                data.Edges = edges.ToArray();
                data.DefaultRadius = radius / Metre;
                feature = model.FeatureManager.CreateFeature(data);
            }
            catch (Exception e)
            {
                log($"  (the first way of rounding failed: {e.Message})");
            }
            if (feature == null && SelectEdges(edges, 1))
            {
                feature = model.FeatureManager.FeatureFillet3(
                    (int)(swFeatureFilletOptions_e.swFeatureFilletPropagate | swFeatureFilletOptions_e.swFeatureFilletUniformRadius),
                    radius / Metre, 0, 0, (int)swFeatureFilletType_e.swFeatureFilletType_Simple,
                    (int)swFilletOverFlowType_e.swFilletOverFlowType_Default,
                    (int)swFeatureFilletProfileType_e.swFeatureFilletCircular,
                    null, null, null, null, null, null, null);
            }
            return Finish(made, feature, name);
        }

        public object? Bevel(IReadOnlyList<object> edges, double size, string name)
        {
            if (!SelectEdges(edges, 0)) return null;
            var feature = model.FeatureManager.InsertFeatureChamfer(
                (int)swFeatureChamferOption_e.swFeatureChamferTangentPropagation,
                (int)swChamferType_e.swChamferAngleDistance, size / Metre, Math.PI / 4, 0, 0, 0, 0);
            return Finish(new Made(), feature, name);
        }

        // Names, and taking things away

        private void Rename(IFeature feature, string name)
        {
            // Two features can't share a name: the second keeps the one SolidWorks gave it.
            try { feature.Name = name; }
            catch (Exception e) { log($"  (the name “{name}” was not taken: {e.Message})"); }
        }

        /// <summary>
        /// The depth of a pull or a cut, the radius of a rounding and the size of a bevel get the
        /// designer's own word for them, so the part reads like the brief. ⚠ Sizes inside a sketch
        /// are drawn exactly and not named yet.
        /// </summary>
        public void NameSizes(object made, Step step)
        {
            string name = step.Do == "round" ? step.NameOf("radius")
                : step.Do == "bevel" ? step.NameOf("size")
                : step.Do == "pull" || step.Do == "cut" ? (step.NameOf("to") != "" ? step.NameOf("to") : step.NameOf("from"))
                : "";
            if (name == "" || !(((Made)made).Feature is IFeature feature)) return;
            try
            {
                if (!(feature.GetFirstDisplayDimension() is IDisplayDimension shown)) return;
                var dimension = (IDimension)shown.GetDimension2(0);
                double wanted = step.Do == "round" ? step.Radius : step.Do == "bevel" ? step.Size : Math.Abs(step.To - step.From);
                // Only when the number is that size itself: a depth from 2 to 5 is not “Thickness”.
                bool same = step.Do == "round" || step.Do == "bevel" || Math.Abs(step.From) < 1e-9 || Math.Abs(step.To) < 1e-9;
                if (same && Math.Abs(dimension.SystemValue * Metre - wanted) < 1e-6) dimension.Name = name;
            }
            catch (Exception e)
            {
                log($"  (the size “{name}” could not be named: {e.Message})");
            }
        }

        private void Delete(IFeature feature)
        {
            model.ClearSelection2(true);
            if (feature.Select2(false, 0))
                model.Extension.DeleteSelection2((int)swDeleteSelectionOptions_e.swDelete_Absorbed);
        }

        /// <summary>Takes away what a step made: the feature with its sketch, then the plane made for it.</summary>
        public void Remove(object what)
        {
            var made = (Made)what;
            if (made.Feature != null) Delete(made.Feature);
            else if (made.Sketch != null) Delete(made.Sketch);
            foreach (var plane in made.Planes) Delete(plane);
            model.ClearSelection2(true);
            model.ForceRebuild3(false);
        }

        // Reading the part

        private IBody2? Body() =>
            (((IPartDoc)model).GetBodies2((int)swBodyType_e.swSolidBody, false) as object[])?.OfType<IBody2>().FirstOrDefault();

        private IEnumerable<IBody2> Bodies() =>
            (((IPartDoc)model).GetBodies2((int)swBodyType_e.swSolidBody, false) as object[])?.OfType<IBody2>() ?? Enumerable.Empty<IBody2>();

        public double Volume() =>
            Bodies().Sum(b => ((double[])b.GetMassProperties(1))[3]) * Metre * Metre * Metre;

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
            return new EdgeInfo
            {
                Handle = edge,
                IsLine = curve.IsLine(),
                Diameter = curve.IsCircle() ? ((double[])curve.CircleParams)[6] * 2 * Metre : 0,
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
            foreach (var f in Features())
            {
                int code = f.GetErrorCode2(out bool warning);
                if (code != (int)swFeatureError_e.swFeatureErrorNone && !warning) found.Add(f.Name);
            }
            return found;
        }
    }
}
