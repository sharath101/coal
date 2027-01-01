using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using Coal.Design;
using SolidWorks.Interop.sldworks;
using SolidWorks.Interop.swconst;

namespace Coal.AddIn
{
    /// <summary>
    /// Threads that are really cut: a groove, drawn on a plane through the line it winds round, and swept along a helix or
    /// along that line itself with a twist. ⚠ None of it has run on a real SolidWorks here: the self-test in the panel
    /// tries every way there is, and its log says which of them that one takes.
    /// </summary>
    public sealed partial class SolidWorksCad
    {
        /// <summary>Everything a groove takes, sketches, planes and all, is made for it. What is left of one that fails is taken away by `BackTo`.</summary>
        public object? Groove(ThreadCut cut, ThreadWay way, string name)
        {
            var made = new Made();
            var clock = Stopwatch.StartNew();
            void Took(string what)
            {
                log($"  ({what} in {clock.Elapsed.TotalSeconds:0.0} s)");
                clock.Restart();
            }
            if (way.Goes == "own") made.Feature = OwnThread(cut) as IFeature;
            else
            {
                // Its path first, as a designer does.
                if (way.Goes == "helix" && (made.Path = Helix(cut, name, made)) == null) return null;
                var plane = PlaneAt(cut.On, cut.Level, name + " plane", made.Planes);
                made.Path ??= Sketch(Drawn(cut.On, cut.Level, cut.Line), plane, name + " line", name, made);
                made.Sketch = Sketch(Drawn(cut.On, cut.Level, cut.Profile), plane, name + " sketch", name, made);
                Took("drawn");
                made.Feature = (way.Body ? BodyTakenAway(cut, way, made, name) : Sweep(cut, way, made)) as IFeature;
            }
            Took("cut");
            if (made.Feature == null) return null;
            Rename(made.Feature, name);
            if (made.Circle != null) HideCurve(made.Path!);
            threaded = true;
            Rebuild(all: false, Volume());
            Took("rebuilt");
            return made;
        }

        private static Drawing Drawn(PlaneInfo plane, double level, SketchPlan plan) =>
            new Drawing(plane, level, new[] { plan.Pieces.Select(p => p.Piece()).ToList() }, plan);

        /// <summary>
        /// The groove is marked 1, and what it goes along 4. Everything is said: a sweep starts with SolidWorks' own
        /// choices, and some of those make a rounded bottom into another curve, or pick no body to cut.
        /// </summary>
        private object? Sweep(ThreadCut cut, ThreadWay way, Made made)
        {
            const int Groove = 1, Path = 4;
            const short None = (short)swTangencyType_e.swTangencyNone;
            bool twisted = way.Goes == "line";
            int control = (int)(twisted ? swTwistControlType_e.swTwistControlConstantTwistAlongPath : swTwistControlType_e.swTwistControlFollowPath);
            double twist = twisted ? 2 * Math.PI * cut.Turns : 0;
            model.ClearSelection2(true);
            if (!made.Sketch!.Select2(false, Groove) || !made.Path!.Select2(true, Path)) return null;
            var maker = model.FeatureManager;
            if (way.Call == "older")
                return way.Body
                    ? maker.InsertProtrusionSwept4(false, way.ToFaces, control, false, false, None, None, false, 0, 0, 0, way.Align, false, true, true, twist, true, false, 0, 0)
                    : maker.InsertCutSwept5(false, way.ToFaces, control, false, false, None, None, false, 0, 0, 0, way.Align, true, true, twist, true, false, false, false, false, 0, 0);
            if (!(maker.CreateDefinition((int)(way.Body ? swFeatureNameID_e.swFmSweep : swFeatureNameID_e.swFmSweepCut)) is ISweepFeatureData data))
            {
                log("  (SolidWorks gave no settings for a sweep)");
                return null;
            }
            data.CircularProfile = data.ThinFeature = data.TangentPropagation = data.MaintainTangency = data.AdvancedSmoothing = false;
            data.MergeSmoothFaces = true;
            data.AlignWithEndFaces = way.ToFaces;
            data.StartTangencyType = data.EndTangencyType = None;
            data.Direction = (int)swSweepDirection_e.swSweepDirection1;
            data.TwistControlType = (short)control;
            data.PathAlignmentType = way.Align;
            if (way.Body) data.Merge = false;
            data.FeatureScope = data.AutoSelect = true;
            if (twisted)
            {
                // Others have measured that it turns right-handed unless it is told to turn round, whatever the angle's sign.
                data.SetTwistAngle(twist);
                data.D1ReverseTwistDir = way.Turned == (cut.Hand > 0);
            }
            return maker.CreateFeature(data);
        }

        /// <summary>The groove as a body of its own, and that taken away from the part: Combine, Subtract.</summary>
        private object? BodyTakenAway(ThreadCut cut, ThreadWay way, Made made, string name)
        {
            const int KeepThis = 1, TakeThisAway = 2;
            made.Body = Sweep(cut, way, made) as IFeature;
            if (made.Body == null) return null;
            Rename(made.Body, name + " groove");
            if (!(List<IFace2>(made.Body.GetFaces()).FirstOrDefault()?.GetBody() is IBody2 groove)) return null;
            // Fetched only now: by SolidWorks' own help what one holds of a part is not valid any more once something was made. The one that isn't the groove is the part.
            var part = Bodies().FirstOrDefault(b => app.IsSame(b, groove) != (int)swObjectEquality.swObjectSame);
            var selection = (ISelectionMgr)model.SelectionManager;
            bool Pick(IBody2 body, bool more, int mark)
            {
                var data = selection.CreateSelectData();
                data.Mark = mark;
                return body.Select2(more, data);
            }
            model.ClearSelection2(true);
            if (part == null || !Pick(part, false, KeepThis) || !Pick(groove, true, TakeThisAway)) return null;
            log($"  (the groove by itself is {((double[])groove.GetMassProperties(1))[3] * Metre * Metre * Metre:0.###} mm3)");
            // Both are picked, so neither is named.
            return model.FeatureManager.InsertCombineFeature((int)swBodyOperationType_e.SWBODYCUT, null!, null!);
        }

        /// <summary>
        /// Insert, Features, Thread. It takes its form from SolidWorks' own file, by the name of the size, and hangs it on
        /// the edge it is given: on that of a hole, which is drilled wider than its core, only by a width of its own.
        /// Where it puts its ends is written nowhere, so it is only tried, for what the log then says.
        /// </summary>
        private object? OwnThread(ThreadCut cut)
        {
            var of = cut.Standard!;
            var at = new P3(of.At[0], of.At[1], of.At[2]);
            var edge = Edges().Where(e => Math.Abs(e.Diameter - of.Edge) < 1e-3).OrderBy(e => e.Middle.DistanceTo(at)).FirstOrDefault();
            if (edge == null) { log("  (there is no round edge for it to start at)"); return null; }
            model.ClearSelection2(true);
            if (!(model.FeatureManager.CreateDefinition((int)swFeatureNameID_e.swFmSweepThread) is IThreadFeatureData data)) { log("  (SolidWorks gave no settings for a thread)"); return null; }
            // First: it sets every other one to what SolidWorks begins with.
            data.InitializeThreadData();
            data.Edge = (Edge)edge.Handle;
            data.Type = of.Inside ? "Metric Tap" : "Metric Die";
            string file = data.Type;
            // A size that isn't in the file is taken without a word, and cuts something senseless.
            if (string.IsNullOrEmpty(file) || !List<string>(app.GetConfigurationNames(file)).Contains(of.Size))
            {
                log($"  (SolidWorks has no thread profile of its own for {of.Size} here)");
                return null;
            }
            data.Size = of.Size;
            if (of.Inside)
            {
                data.DiameterOverride = true;
                data.Diameter = of.Core / Metre;
            }
            data.ThreadMethod = (int)swThreadMethod_e.swThreadMethod_Cut;
            data.RightHanded = !cut.Left;
            data.EndCondition = (int)swThreadEndCondition_e.swThreadEndCondition_Blind;
            data.BlindDepth = of.Long / Metre;
            // Where it runs out it starts outside the part, as far as COAL's does, and that comes on top of how long it is.
            bool runsOut = cut.Ends[0].How == "free";
            data.Offset = runsOut;
            if (runsOut)
            {
                // Only now, one after the other: by its help each of these counts only once there is an offset, and the last with that end only.
                data.OffsetDistance = Math.Abs(cut.From - at.On(cut.Axis)) / Metre;
                data.ReverseOffset = true;
                data.MaintainThreadLength = true;
            }
            return model.FeatureManager.CreateFeature(data);
        }

        // The helix

        /// <summary>
        /// The helix a groove goes along, on a circle of its own. Which way is forward, what clockwise means and where its
        /// first turn starts are SolidWorks' to say, and have caught people out: so each helix is read back, and made again
        /// until it is the one that was meant. One that can't be read is left to what it cuts.
        /// </summary>
        private IFeature? Helix(ThreadCut cut, string name, Made made)
        {
            var square = PlaneAt(cut.Square, cut.From, name + " start", made.Planes);
            made.Circle = Sketch(Drawn(cut.Square, cut.From, cut.Circle), square, name + " circle", name, made);
            // Clockwise is as somebody sees it who looks at the sketch: away from them that is a right-handed screw.
            bool back = cut.Sign < 0, clockwise = back != cut.Left;
            double wanted = AngleOf((ISketch)made.Circle, cut, cut.Start), start = wanted;
            (double Told, double Came)? before = null;
            for (int turn = 0; turn < 6; turn++)
            {
                var helix = NewHelix(made.Circle, () => model.InsertHelix(back, clockwise, false, false, (int)swHelixDefinedBy_e.swHelixDefinedByHeightAndPitch, cut.Long / Metre, cut.Lead / Metre, cut.Turns, 0, WithinOneTurn(start)));
                if (helix == null)
                {
                    log("  (SolidWorks made no helix)");
                    return null;
                }
                Rename(helix, name + " helix");
                var read = WindingOf(helix, cut);
                if (read == null)
                {
                    log("  (the helix can't be read back: what it cuts will tell)");
                    return helix;
                }
                bool forward = read.Along * cut.Sign > 0, hand = read.Hand == cut.Hand, there = read.Start.DistanceTo(cut.Start) < 1e-3;
                bool measures = Math.Abs(Math.Abs(read.Along) - cut.Long) < 5e-3 && Math.Abs(read.Lead - cut.Lead) < 1e-3 && Math.Abs(read.Radius - cut.Diameter / 2) < 5e-3;
                log($"  helix {turn + 1}: {read}{(forward && hand && there && measures ? "" : $" (not as meant: {string.Join(", ", new[] { forward ? "" : "the other way", hand ? "" : "the other hand", there ? "" : $"should start at {cut.Start}", measures ? "" : "other measures" }.Where(w => w != ""))})")}");
                if (forward && hand && there && measures) return helix;
                Delete(helix, withSketches: false);
                if (!measures) return null;
                if (!forward) back = !back;
                else if (!hand) clockwise = !clockwise;
                else
                {
                    // From two of them it shows which way round SolidWorks counts the angle.
                    double came = AngleOf((ISketch)made.Circle, cut, read.Start), half = Math.PI;
                    double On(double angle) => angle - 2 * half * Math.Round(angle / (2 * half));
                    int sense = before is (double t, double c) && Math.Abs(On(came - c + start - t)) < Math.Abs(On(came - c - start + t)) ? -1 : 1;
                    before = (start, came);
                    start += sense * On(wanted - came);
                }
            }
            log("  (no helix came out as it was meant)");
            return null;
        }

        /// <summary>
        /// The call answers nothing: whether there is one helix more says whether it worked. It is asked with the circle
        /// picked, as in the menu, and then with its sketch open, as in SolidWorks' own example.
        /// </summary>
        private IFeature? NewHelix(IFeature circle, Action insert)
        {
            foreach (bool open in new[] { false, true })
            {
                model.ClearSelection2(true);
                if (!circle.Select2(false, 0)) return null;
                if (open) model.EditSketch();
                if (New("Helix", insert) is IFeature helix) return helix;
                // One that made nothing leaves the sketch as it was: open.
                if (model.SketchManager.ActiveSketch != null) model.SketchManager.InsertSketch(true);
            }
            return null;
        }

        /// <summary>From nothing to one whole turn. SolidWorks holds the angle that a helix starts at to that: others asked for more, and it began at 360 degrees.</summary>
        private static double WithinOneTurn(double angle)
        {
            double within = angle % (2 * Math.PI);
            return within < -1e-9 ? within + 2 * Math.PI : Math.Max(within, 0);
        }

        /// <summary>Where on its circle a place lies, as the sketch itself is turned.</summary>
        private double AngleOf(ISketch sketch, ThreadCut cut, P3 place)
        {
            var (middle, at) = (Moved(app, cut.At(cut.From, 0), sketch.ModelToSketchTransform), Moved(app, place, sketch.ModelToSketchTransform));
            return Math.Atan2(at.Y - middle.Y, at.X - middle.X);
        }

        /// <summary>Where a place goes when it is moved as SolidWorks tells it.</summary>
        public static P3 Moved(ISldWorks app, P3 place, IMathTransform by)
        {
            var from = (IMathPoint)((IMathUtility)app.GetMathUtility()).CreatePoint(new[] { place.X / Metre, place.Y / Metre, place.Z / Metre });
            return Place(((IMathPoint)from.MultiplyTransform(by)).ArrayData);
        }

        /// <summary>A curve on its way through the part is in the designer's way: the helix goes out of sight, as the planes do.</summary>
        private void HideCurve(IFeature curve)
        {
            if (!comfort.Ask("putting a helix out of sight", false, () => curve.GetSpecificFeature2() is IReferenceCurve shown && shown.SetVisible(false))) Hide(curve);
        }

        // Reading what was cut

        /// <summary>
        /// From the faces of what was made itself, and not from the part: another thread on the same line would answer
        /// for this one. Only a Combine need not say which faces it made, and where nothing tells any it is the same: then they
        /// are the part's, where this groove is.
        /// </summary>
        public GrooveRead Read(ThreadCut cut, IReadOnlyList<object> made)
        {
            var of = made.Cast<Made>().ToList();
            isEdgeTold = false;
            bool isCombined = of.Any(m => m.Body != null);
            var faces = isCombined ? new List<IFace2>() : comfort.Ask("which faces a groove has", new List<IFace2>(), () => of.SelectMany(m => List<IFace2>(m.Feature!.GetFaces())).ToList());
            bool isOwn = faces.Count > 0;
            if (!isOwn)
            {
                if (!isCombined) log("  (SolidWorks tells no faces of it: they are looked for in the part)");
                faces = Bodies().SelectMany(b => List<IFace2>(b.GetFaces())).ToList();
            }
            bool IsHere(IReadOnlyList<P3> places) => isOwn || cut.Reaches(places);
            var edges = Readable(faces, "faces", f => List<IEdge>(f.GetEdges()).ToList()).SelectMany(e => e);
            // Each edge is that of two faces, and counts once.
            var winds = Readable(edges, "edges", e => WindingOf(e, cut)).OfType<Winding>()
                .Where(w => IsHere(new[] { w.Start, w.End })).GroupBy(w => w.ToString()).Select(g => g.First()).ToList();
            // So does each wall. By SolidWorks' own help a face can belong to several features, and a pattern may tell those of what it
            // repeats too; and the walls of two starts are at one place along the line. So only SolidWorks can say which is which.
            var walls = new List<(IFace2 Face, IReadOnlyList<P3> Places)>();
            foreach (var wall in Readable(faces, "faces", f => (Face: f, Places: WallOf(f, cut))).Where(w => w.Places.Count > 0 && IsHere(w.Places)))
                if (!walls.Any(w => app.IsSame(w.Face, wall.Face) == (int)swObjectEquality.swObjectSame)) walls.Add(wall);
            return new GrooveRead(winds, walls.Select(w => (w.Places.Min(p => p.On(cut.Axis)), w.Places.Max(p => p.On(cut.Axis)))).ToList());
        }

        /// <summary>Whether the log has one of these edges by now that SolidWorks didn't tell of at the first try: one for each thread that is read says enough.</summary>
        private bool isEdgeTold;
        private void TellOfEdge(string words)
        {
            if (!isEdgeTold) log($"  (an edge that could not be read at once: {words})");
            isEdgeTold = true;
        }
        private static DesignException TellsNoPlace() => new DesignException("SolidWorks tells no place half way along it");

        /// <summary>How an edge winds round this thread's line; null for one that doesn't.</summary>
        private Winding? WindingOf(IEdge edge, ThreadCut cut)
        {
            var curve = CurveOf(edge);
            if (curve.IsLine() || curve.IsCircle()) return null;
            var ends = (ICurveParamData)edge.GetCurveParams3();
            var (start, end) = (Place(ends.StartPoint), Place(ends.EndPoint));
            double low = Math.Min(start.On(cut.Axis), end.On(cut.Axis)) - Winding.Near, high = Math.Max(start.On(cut.Axis), end.On(cut.Axis)) + Winding.Near;
            var half = HalfWay(edge, ends, 1, p => p.On(cut.Axis) >= low && p.On(cut.Axis) <= high, TellOfEdge) ?? throw TellsNoPlace();
            return Winding.Of(start, end, Place(half), Place(half, 3), cut.At(0, 0), cut.Axis);
        }

        /// <summary>The places that show how far an edge goes: its ends, and of a bent one half way between them too. That one lies no further from either end than these do from each other, or it is beyond them.</summary>
        private P3[] PlacesOn(IEdge edge)
        {
            bool isStraight = CurveOf(edge).IsLine();
            var ends = (ICurveParamData)edge.GetCurveParams3();
            var (start, end) = (Place(ends.StartPoint), Place(ends.EndPoint));
            if (isStraight) return new[] { start, end };
            double far = start.DistanceTo(end) + Winding.Near;
            return new[] { start, end, Place(HalfWay(edge, ends, 0, p => p.DistanceTo(start) <= far && p.DistanceTo(end) <= far, TellOfEdge) ?? throw TellsNoPlace()) };
        }

        /// <summary>How a helix really runs, from where its circle is. Null when it can't be read.</summary>
        private Winding? WindingOf(IFeature helix, ThreadCut cut)
        {
            isEdgeTold = false;
            try
            {
                if (!((helix.GetSpecificFeature2() as IReferenceCurve)?.GetFirstSegment() is IEdge edge)) return null;
                var winds = WindingOf(edge, cut);
                // An edge need not be told from the end where the helix starts.
                double Off(P3 p) => Math.Abs(p.On(cut.Axis) - cut.From);
                return winds != null && Off(winds.End) < Off(winds.Start) ? winds.FromItsEnd() : winds;
            }
            catch (Exception e)
            {
                log($"  ({e})");
                return null;
            }
        }

        /// <summary>The places round a flat face that the thread's line lies in: there a groove stops. None for any other: an end face or a shoulder stands square to it.</summary>
        private IReadOnlyList<P3> WallOf(IFace2 face, ThreadCut cut)
        {
            var none = Array.Empty<P3>();
            if (!((ISurface)face.GetSurface()).IsPlane()) return none;
            var normal = (double[])face.Normal;
            if (Math.Abs(normal["XYZ".IndexOf(cut.Axis)]) >= 1e-3) return none;
            var (places, on) = (Readable(List<IEdge>(face.GetEdges()), "edges of a flat face", PlacesOn).SelectMany(p => p).ToList(), cut.At(0, 0));
            double Out(P3 p) => (p.X - on.X) * normal[0] + (p.Y - on.Y) * normal[1] + (p.Z - on.Z) * normal[2];
            return places.Count == 0 || Math.Abs(Out(places[0])) >= Winding.Near ? none : (IReadOnlyList<P3>)places;
        }

        public Condition Condition()
        {
            var faulty = Faulty(FeaturesOf(model)).ToList();
            return new Condition(Material(), Bodies().Count(), Faults(), faulty.Where(f => !f.IsWarning).Select(f => f.Name).ToList(),
                faulty.Select(f => $"“{f.Name}”: {f.Code}{(f.IsWarning ? ", a warning" : "")}").ToList());
        }

        /// <summary>How many SolidWorks finds in the part; null when it can't look for any, which must not hide all the rest.</summary>
        private int? Faults()
        {
            try { return Bodies().Sum(b => b.Check3?.Count ?? 0); }
            catch (Exception e)
            {
                log($"  (SolidWorks could not look for faults: {e})");
                return null;
            }
        }

        /// <summary>Which thread is being cut, wherever it stands, and in which way. A sweep can keep SolidWorks busy for good, and nothing in it can stop that.</summary>
        private const string ThreadWays = "thread-ways.txt";
        public IDisposable Trying(string numbers, string way) => new UnderWay(ThreadWays, new[] { new[] { numbers, way } });
        // Of another SolidWorks that is still running too: it may be standing still at it right now, with nobody to end it yet.
        public IReadOnlyList<(string Numbers, string Way)> NeverCameBack { get; } =
            UnderWay.OfOthers(ThreadWays).Where(what => what.Length == 2).Select(what => (what[0], what[1])).ToList();

        /// <summary>
        /// For the self-test's log of a part with threads: whether SolidWorks' own measure of the part can be trusted (the
        /// faces must add up to the surface), what each feature costs at a rebuild by its own clock, and how much of the
        /// computer's memory it has by now.
        /// </summary>
        public IReadOnlyList<string> Report()
        {
            var said = new List<string>();
            void Ask(string what, Func<string> answer)
            {
                try { said.Add($"{what}: {answer()}"); }
                catch (Exception e) { said.Add($"{what}: not told ({e.GetType().Name}: {e.Message})"); }
            }
            Ask("the part’s surface, and its faces together", () => string.Join("; ", Bodies().Select(b =>
            {
                var faces = List<IFace2>(b.GetFaces()).Select(f => f.GetArea() * Metre * Metre).ToList();
                return $"{((double[])b.GetMassProperties(1))[4] * Metre * Metre:0.###} and {faces.Sum():0.###} mm2, {faces.Count} faces, {faces.Count(f => f < 1e-6)} of them next to nothing";
            })));
            Ask("seconds at a rebuild", () =>
            {
                var clock = model.FeatureManager.FeatureStatistics;
                clock.Refresh();
                var (names, times) = ((string[])clock.FeatureNames, (double[])clock.FeatureUpdateTimes);
                return string.Join(", ", names.Zip(times, (n, t) => (n, t)).OrderByDescending(x => x.t).Take(6).Select(x => $"{x.n} {x.t:0.00}")) + $"; in all {clock.TotalRebuildTime:0.00}";
            });
            Ask("memory", () => $"{System.Environment.WorkingSet / 1e9:0.0} GB");
            return said;
        }

        // A thread in the part of a designer, who asks for more

        /// <summary>
        /// Goes to where in the part a step belongs that is added to it. `threads`: what those of the part are made of, by name.
        /// A thread cuts the round edges it touches to pieces, and a rounding or a bevel would find none of them whole: so
        /// those two go in front of all threads, as in COAL's own build. Everything else comes at the end, as in any part: in
        /// front, the thread would go on into what it adds, and what the designer made since would lie over what it takes away.
        /// </summary>
        public void GoTo(Step step, IReadOnlyList<string> threads)
        {
            threaded = threads.Count > 0;
            GoOn();
            if (!threaded || step.Edges == null) return;
            // Whatever the designer calls it now: what was made of a thread's sketch is that thread's.
            bool IsOfThreads(IFeature f) => threads.Contains(f.Name) || Under(f, comfort).Any(u => threads.Contains(u.Name));
            var behind = FeaturesOf(model).SkipWhile(f => !IsOfThreads(f)).ToList();
            // Where the designer has put the bar somewhere, it is theirs.
            if (behind.Count == 0 || theirs != null) return;
            if (HasItsEdgesInFront(step, behind.Where(IsOfThreads).Select(f => f.Name).ToList(), behind.FirstOrDefault(f => !IsOfThreads(f))?.Name)) return;
            log("  (its edges are not found in front of the threads: so at the end)");
            GoOn();
        }

        /// <summary>
        /// Goes in front of the threads, and answers whether the edges are there that this step works on. `other`: the first
        /// thing behind them that is no thread's, a designer's own work or a hole that COAL added. That can have edges of its
        /// own, or have moved the face that is meant: then there are others in front, or none. So the edges have to be the
        /// same ones without it.
        /// </summary>
        private bool HasItsEdgesInFront(Step step, IReadOnlyList<string> threads, string? other)
        {
            if (other != null)
            {
                var meant = EdgesOf(step);
                if (meant == null || !GoBefore(other)) return false;
                var without = EdgesOf(step);
                if (without == null || meant.Count != without.Count || !meant.All(e => without.Any(e.IsAt))) return false;
            }
            return threads.Any(GoBefore) && EdgesOf(step)?.Count > 0;
        }

        /// <summary>The edges a step works on in the part as far as it is made now: none when one that was selected isn't there, and null when they can't be read, for then nobody can say.</summary>
        private IReadOnlyList<EdgeInfo>? EdgesOf(Step step)
        {
            try { return EdgePicker.Pick(step.Edges!, Faces(), Edges(), SelectedEdges).Select(e => Edge((IEdge)e)).ToList(); }
            catch (DesignException e)
            {
                log($"  ({e.Message})");
                return Array.Empty<EdgeInfo>();
            }
            catch (Exception e)
            {
                log($"  ({e})");
                return null;
            }
        }

        /// <summary>Whether nothing in the tree shows where the bar is, though SolidWorks says that it moved it.</summary>
        private bool isBarHidden;
        private bool GoBefore(string feature)
        {
            if (isBarHidden) return false;
            bool says = comfort.Ask("going back in the tree to before a feature", false, () => model.FeatureManager.EditRollback((int)swMoveRollbackBarTo_e.swMoveRollbackBarToBeforeFeature, feature));
            // Not by what it answers: that can be no though it went.
            if (!FeaturesOf(model).Any(f => f.Name == feature && IsBehindTheBar(f)))
            {
                // It may have gone all the same. Then the designer's own part would stay rolled back, and nobody would move the bar on again.
                isBarHidden = says;
                log($"  (nothing shows that SolidWorks went to before “{feature}”: the bar is put back)");
                PutTheBar();
                return false;
            }
            log($"  (in front of “{feature}”)");
            bar = feature;
            (isMadeAnew, measured) = (true, null);
            MustBeMade();
            return true;
        }
    }
}
