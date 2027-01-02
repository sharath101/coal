using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using System.Text.RegularExpressions;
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
    /// What a shape needs is asked strictly. All else is a comfort (`Comfort`), and fails by itself.
    /// </summary>
    public sealed partial class SolidWorksCad : ICad
    {
        private const double Metre = 1000;
        private readonly ISldWorks app;
        private readonly IModelDoc2 model;
        private readonly Action<string> log;
        private readonly Comfort comfort;
        private readonly SizeLinks sizes;
        /// <summary>What the designer should know though the part is right, and the steps it is about: a sketch with loose lines, or one that goes by the sizes only in part; and what was to be taken away and stayed.</summary>
        private readonly List<string> notes = new List<string>(), loose = new List<string>(), partly = new List<string>(), stayed = new List<string>();
        private readonly List<MissingThread> missing = new List<MissingThread>();
        /// <summary>Which of the designer's sizes a step should follow and doesn't.</summary>
        private readonly List<(string Step, string Size)> unfollowed = new List<(string, string)>();

        /// <summary>`sizes`: the designer's own, for a new part. A change to a part someone else made adds none to it.</summary>
        public SolidWorksCad(ISldWorks app, IModelDoc2 model, Action<string> log, IReadOnlyList<SizeValue>? sizes = null)
        {
            this.app = app;
            this.model = model;
            this.log = log;
            comfort = new Comfort(log);
            this.sizes = new SizeLinks(model, sizes ?? Array.Empty<SizeValue>(), log, comfort);
        }

        public void Log(string words) => log(words);

        public void Note(string words)
        {
            notes.Add(words);
            log("  (" + words + ")");
        }

        public void Unfollowed(string step, IReadOnlyList<string> sizes)
        {
            if (sizes.Count == 0) return;
            unfollowed.AddRange(sizes.Select(size => (step, size)));
            log($"  (“{step}” does not follow {Named(sizes)})");
        }

        public void Missing(MissingThread thread) => missing.Add(thread);
        /// <summary>Each thread that is neither cut nor marked.</summary>
        public IReadOnlyList<MissingThread> MissingThreads => missing;

        private static string Named(IEnumerable<string> names) => string.Join(", ", names.Distinct().Select(n => $"“{n}”"));

        /// <summary>What SolidWorks did not take away again, in words for the designer; null when nothing of that is there any more.</summary>
        public string? Left()
        {
            var there = stayed.Count == 0 ? stayed : Tree().Intersect(stayed).ToList();
            return there.Count == 0 ? null : $"SolidWorks did not take {Named(there)} away again. Delete {(there.Count == 1 ? "it" : "them")} by hand.";
        }

        public IReadOnlyList<string> Notes()
        {
            // Of a row of holes each copy may have the same to say.
            var all = notes.Distinct().ToList();
            if (Left() is string left) all.Add(left);
            if (loose.Count > 0) all.Add($"Some lines can still be dragged in the sketch of {Named(loose)}. Fully define it before you change it.");
            if (partly.Count > 0) all.Add($"Part of the sketch of {Named(partly)} doesn’t follow your sizes: SolidWorks holds it with plain numbers. When you change a size, change those by hand too.");
            if (sizes.Missing.Count > 0) all.Add($"These sizes are not in the part’s Equations: {Named(sizes.Missing)}. Change their numbers by hand.");
            // What isn't there at all no step can follow: that is said already.
            foreach (var step in unfollowed.Where(u => !sizes.Missing.Contains(u.Size)).GroupBy(u => u.Step, u => u.Size))
                all.Add($"“{step.Key}” doesn’t follow {Named(step)} in Equations: change its numbers by hand too.");
            return all;
        }

        // The part's tree

        /// <summary>The tree from the top down, as SolidWorks walks through it. What hangs under a feature is not all in it: `AllOf`.</summary>
        public static IEnumerable<IFeature> FeaturesOf(IModelDoc2 model)
        {
            for (var f = (IFeature?)model.FirstFeature(); f != null; f = (IFeature?)f.GetNextFeature()) yield return f;
        }

        /// <summary>What hangs under a feature. SolidWorks' own list of what was worked on last says nothing new: all of that stands in the tree itself.</summary>
        private static IEnumerable<IFeature> Under(IFeature feature, Comfort comfort)
        {
            IFeature? Asked(Func<object?> which) => comfort.Ask("what hangs under a feature in the tree", null, which) as IFeature;
            if (feature.GetTypeName2() == "HistoryFolder") yield break;
            for (var f = Asked(() => feature.GetFirstSubFeature()); f != null; f = Asked(() => f.GetNextSubFeature())) yield return f;
        }

        /// <summary>
        /// All of it, with what hangs under each feature: a thread mark is found only there, under the hole or the shaft it is
        /// on. A sketch is met twice, in the tree and under what was made of it, so each counts once, by its name. What hangs
        /// under a feature comes before it, as its sketch does: so from the last to the first, all of it can be taken away.
        /// </summary>
        public static IEnumerable<IFeature> AllOf(IModelDoc2 model, Comfort comfort)
        {
            var seen = new HashSet<string>();
            IEnumerable<IFeature> With(IFeature one)
            {
                if (!seen.Add(one.Name)) yield break;
                foreach (var f in Under(one, comfort).SelectMany(With)) yield return f;
                yield return one;
            }
            return FeaturesOf(model).SelectMany(With);
        }

        /// <summary>
        /// What was made in the part, in its order: all that stands behind the Origin. In front of that are SolidWorks' own folders
        /// and the part's three planes, and what those say of themselves tells nothing. A folder can stand further down as well.
        /// </summary>
        private IEnumerable<IFeature> Built()
        {
            var all = FeaturesOf(model).Select(f => (Feature: f, Kind: f.GetTypeName2())).ToList();
            return all.Skip(all.FindIndex(f => f.Kind == "OriginProfileFeature") + 1).Where(f => !f.Kind.EndsWith("Folder", StringComparison.Ordinal)).Select(f => f.Feature);
        }

        /// <summary>What a call made that doesn't hand it back: the one of this kind that wasn't there before.</summary>
        private IFeature? New(string type, Action make)
        {
            IEnumerable<IFeature> All() => FeaturesOf(model).Where(f => f.GetTypeName2() == type);
            var before = new HashSet<string>(All().Select(f => f.Name));
            make();
            return All().FirstOrDefault(f => !before.Contains(f.Name));
        }

        // Planes and sketches

        /// <summary>The part's own three planes are the first three in its tree, whatever language they are named in.</summary>
        private IFeature Own(PlaneInfo plane) =>
            FeaturesOf(model).Where(f => f.GetTypeName2() == "RefPlane").Take(3).ElementAtOrDefault(plane.Number - 1)
                ?? throw new DesignException("The part's own planes were not found.");

        private void Hide(IFeature feature) => With(feature, "putting a plane, an axis or a curve out of sight", () => model.BlankRefGeom());
        private void HideSketch(IFeature sketch) => With(sketch, "putting a sketch out of sight", () => model.BlankSketch());
        private void ShowSketch(IFeature sketch) => With(sketch, "showing a sketch again", () => model.UnblankSketch());
        /// <summary>Does this with a feature picked, and nothing else.</summary>
        private void With(IFeature feature, string what, Action act) => comfort.Do(what, () =>
        {
            model.ClearSelection2(true);
            feature.Select2(false, 0);
            act();
            model.ClearSelection2(true);
        });

        /// <summary>A plane at a level: made, hidden, and kept with the step that uses it.</summary>
        private IFeature PlaneAt(PlaneInfo plane, double level, string called, List<(IFeature Feature, PlaneInfo? Beside)> made)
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
                    Rename(feature, called);
                    Hide(feature);
                    made.Add((feature, plane));
                    return feature;
                }
                Delete(feature);
            }
            throw new DesignException($"SolidWorks made no plane {level:0.###} mm from the part's middle.");
        }

        private IFeature Sketch(Drawing drawing, string name, Made made, (P2 From, P2 To)? axis = null)
        {
            var stand = drawing.Tilt == null ? null : StandOf(drawing.Tilt, name, made);
            made.FacesBack = stand?.FacesBack == true;
            var feature = Sketch(drawing, stand?.Plane ?? PlaneAt(drawing.Plane, drawing.Level, name + " level", made.Planes), name + " sketch", name, made, axis, stand?.Lines[0]);
            made.Plan = drawing.Plan;
            foreach (var line in stand?.Lines ?? Array.Empty<IFeature>()) HideSketch(line);
            return feature;
        }

        // A plane at an angle

        /// <summary>What a tilted step is drawn on: its plane, which way that faces, and the sketches with the lines that it was turned about, one after the other.</summary>
        private sealed class Stand
        {
            public readonly IFeature Plane;
            public readonly IReadOnlyList<IFeature> Lines;
            public readonly string Name;
            public readonly bool FacesBack;
            public Stand(IFeature plane, IReadOnlyList<IFeature> lines, bool facesBack) { Plane = plane; Lines = lines; FacesBack = facesBack; Name = plane.Name; }
        }
        /// <summary>A hole and its wider mouth stand on one: it is made with the first, and goes with that.</summary>
        private readonly Dictionary<Tilt, Stand> stands = new Dictionary<Tilt, Stand>();

        /// <summary>
        /// The plane of a tilted step, made as a designer does it: a sketch with the place that it is turned about, and a line from there; a
        /// plane through that line at the angle; and for two angles a line on that plane, and a plane through it. All of it is kept out of sight,
        /// but a sketch only once nothing of it has to be picked any more: a designer can't pick what is hidden, and maybe a program can't either.
        /// </summary>
        private Stand StandOf(Tilt tilt, string name, Made made)
        {
            if (stands.TryGetValue(tilt, out var there))
            {
                ShowSketch(there.Lines[0]);
                return there;
            }
            var lines = new List<IFeature>();
            var plane = PlaneAt(tilt.Plane, tilt.Level, name + " level", made.Planes);
            bool facesBack = false;
            for (int turn = 0; turn < tilt.Ways.Count; turn++)
            {
                var (plan, none) = (turn == 0 ? tilt.Start : tilt.Again, Array.Empty<IReadOnlyList<Piece>>());
                var drawing = turn == 0 ? new Drawing(tilt.Plane, tilt.Level, none, plan) : new Drawing(tilt, none, plan, turn);
                var line = Sketch(drawing, plane, name + (turn == 0 ? " start" : " turn"), name, made, tilt.Hinge(turn), lines.FirstOrDefault());
                lines.Add(line);
                made.Planes.Add((line, null));
                bool isLast = turn == tilt.Ways.Count - 1;
                plane = PlaneThrough(line, plane, tilt.Ways[turn].Turn, tilt.After(turn + 1), tilt.Way, name, isLast ? " plane" : " first plane", out facesBack);
                made.Planes.Add((plane, null));
                made.Turned.Add(plane);
            }
            return stands[tilt] = new Stand(plane, lines, facesBack);
        }

        /// <summary>
        /// A plane through the line of a sketch, at an angle to the plane that the line is on. To which side it is turned SolidWorks decides by
        /// the way the line was drawn and both planes face: so it is read back how the new one stands, and the other side is tried. Others who did
        /// it by program had to do the same.
        /// </summary>
        private IFeature PlaneThrough(IFeature line, IFeature from, double degrees, Design.Frame lies, P3 way, string name, string which, out bool facesBack)
        {
            const int Flip = (int)swRefPlaneReferenceConstraints_e.swRefPlaneReferenceConstraint_OptionFlip;
            var middle = lies.Origin;
            bool PickLine()
            {
                // By its name, as the centre line of what is turned was picked at the trial; or itself.
                if (comfort.Ask("picking a line by its name", false, () => model.Extension.SelectByID2("Line1@" + line.Name, "EXTSKETCHSEGMENT", middle.X / Metre, middle.Y / Metre, middle.Z / Metre, true, 1, null, 0))) return true;
                var data = (SelectData)((ISelectionMgr)model.SelectionManager).CreateSelectData();
                data.Mark = 1;
                return List<ISketchSegment>((line.GetSpecificFeature2() as ISketch)?.GetSketchSegments()).FirstOrDefault()?.Select4(true, data) == true;
            }
            // Beyond a right angle it is the same plane from behind: then its angle is no size of the designer's, and they are told.
            foreach (var (angle, flip) in new[] { (degrees, 0), (degrees, Flip), (180 - degrees, 0), (180 - degrees, Flip) })
            {
                model.ClearSelection2(true);
                if (!from.Select2(false, 0) || !PickLine()) break;
                if (!(model.FeatureManager.InsertRefPlane((int)swRefPlaneReferenceConstraints_e.swRefPlaneReferenceConstraint_Angle | flip, angle * Math.PI / 180,
                    (int)swRefPlaneReferenceConstraints_e.swRefPlaneReferenceConstraint_Coincident, 0, 0, 0) is IFeature feature)) continue;
                var placed = (double[])((IRefPlane)feature.GetSpecificFeature2()).Transform.ArrayData;
                // Its own two directions, the way it faces, and a place on it.
                P3 Row(int i) => new P3(placed[i], placed[i + 1], placed[i + 2]);
                var (faces, on) = (Row(6), Place(placed, 9));
                log(FormattableString.Invariant($"  (“{name}{which}” at {angle:0.###}°{(flip == 0 ? "" : ", turned round")}: along {Row(0)} and {Row(3)}, facing {faces})"));
                if (Math.Abs(faces.Dot(lies.Normal)) > 1 - 1e-8 && Math.Abs(on.Along(middle, -1).Dot(lies.Normal)) < 1e-4)
                {
                    Rename(feature, name + which);
                    Hide(feature);
                    facesBack = faces.Dot(way) < 0;
                    return feature;
                }
                // Where SolidWorks doesn't take it away again the part is right all the same, and the designer is told of it.
                stayed.Add(feature.Name);
                comfort.Do("taking away a plane that is turned the other way", () => Delete(feature));
            }
            throw new DesignException(FormattableString.Invariant($"“{name}”: SolidWorks made no plane at {degrees:0.##}° for it."));
        }

        /// <summary>
        /// Picks the place that a tilted step is turned about, with a mark: the end of its first line that lies there. By itself, or by the name
        /// that SolidWorks gives the first point of a sketch.
        /// </summary>
        private Func<SelectData, bool> TurnedAbout(IFeature start, P3 place) => data =>
        {
            bool isPicked = comfort.Ask("picking a point of another sketch", false, () =>
            {
                if (!(start.GetSpecificFeature2() is ISketch sketch)) return false;
                var at = Moved(app, place, sketch.ModelToSketchTransform);
                return List<ISketchPoint>(sketch.GetSketchPoints2()).OrderBy(p => Math.Abs(p.X * Metre - at.X) + Math.Abs(p.Y * Metre - at.Y)).FirstOrDefault()?.Select4(true, data) == true;
            });
            return isPicked || comfort.Ask("picking a point of another sketch by its name", false, () =>
                model.Extension.SelectByID2("Point1@" + start.Name, "EXTSKETCHPOINT", place.X / Metre, place.Y / Metre, place.Z / Metre, true, data.Mark, null, 0));
        };

        /// <summary>`called`: its own name; `name` is the step's, for the log. `start`: for a sketch of a tilted step, the one with the place that it is turned about.</summary>
        private IFeature Sketch(Drawing drawing, IFeature plane, string called, string name, Made made, (P2 From, P2 To)? axis = null, IFeature? start = null)
        {
            // A list of its own: what is drawn again lets go of what held it before, and a thread has two sketches.
            var held = new List<Held>();
            // To measure a part with threads takes SolidWorks a while: it was done right before, mostly.
            double whole = measured ?? Volume();
            var zero = start == null ? null : TurnedAbout(start, drawing.Lies.Origin);
            var feature = new Sketcher(app, model, log, comfort, drawing, name, zero).Draw(plane, axis, held, out bool loose, out bool isHeldPlainly);
            made.Held.AddRange(held);
            made.Loose |= loose;
            if (isHeldPlainly && !loose)
            {
                var formulas = drawing.Plan!.Ties.Select(t => t.Equation).OfType<string>().ToList();
                // With none of COAL's own numbers left in it, it is known which sizes it goes by no more.
                if (held.Count == 0) made.Plain.AddRange(formulas);
                else made.IsPartlyPlain |= formulas.SelectMany(sizes.In).Any();
            }
            Rename(feature, called);
            // Closing it makes the part again. What is drawn in it changes nothing of how much that holds.
            MustBeMade(whole);
            return feature;
        }

        // The features

        /// <summary>What one step made: its feature, and the planes and the axis made for it.</summary>
        private sealed class Made
        {
            /// <summary>Each beside one of the part's own planes. An axis is beside none.</summary>
            public readonly List<(IFeature Feature, PlaneInfo? Beside)> Planes = new List<(IFeature, PlaneInfo?)>();
            public IFeature? Sketch;
            /// <summary>For the groove of a thread: what it goes along, a helix or a straight line; the circle of the helix; and the groove as a body of its own, where it was made as one.</summary>
            public IFeature? Path, Circle, Body;
            public IFeature? Feature;
            /// <summary>The dimensions that hold its sketch, what they come from, and whether something in it is still loose.</summary>
            public readonly List<Held> Held = new List<Held>();
            /// <summary>The numbers of it that follow the sizes by now, by which formula, and what they were before.</summary>
            public readonly List<(IDimension Dimension, string Equation, double Was)> Driven = new List<(IDimension, string, double)>();
            public SketchPlan? Plan;
            /// <summary>Of a step that is tilted: the planes that were turned for it, one after the other, and whether the last faces against the way that it goes.</summary>
            public readonly List<IFeature> Turned = new List<IFeature>();
            public bool FacesBack;
            public bool Loose;
            /// <summary>Whether SolidWorks holds some of its sketch with plain numbers; or, where it holds all of it so, the formulas those come from.</summary>
            public bool IsPartlyPlain;
            public readonly List<string> Plain = new List<string>();
            /// <summary>How deep it goes, and how far the other way.</summary>
            public double Depth, Back;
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
                catch (Exception e) when (!(e is StoppedException))
                {
                    log($"  (one way of {what} failed: {e})");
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
            Rebuild(all: !threaded, Volume());
            return made;
        }

        /// <summary>Whether threads are cut in this part. A forced rebuild makes everything again, and each thread costs seconds: from then on only what changed is.</summary>
        private bool threaded;
        private void Rebuild() => Rebuild(all: !threaded);
        /// <summary>How long SolidWorks took to make all of the part again last, and how many equations there were in it.</summary>
        private (double Seconds, int Equations)? forced;
        /// <summary>
        /// `all`: every step of the part, whether it changed or not. `whole`: how much the part holds right now, where it has to hold
        /// as much after. A stop when Esc keeps it from being made to its end.
        /// </summary>
        public void Rebuild(bool all, double? whole = null)
        {
            (isMadeAnew, measured) = (true, null);
            var clock = Stopwatch.StartNew();
            if (all) model.ForceRebuild3(false);
            else model.EditRebuild3();
            if (all) forced = (clock.Elapsed.TotalSeconds, comfort.Ask("how many equations the part has", 0, () => model.GetEquationMgr().GetCount()));
            MustBeMade(whole);
        }

        // How far down its tree the part is made: to its end, or to where the rollback bar is

        /// <summary>In front of which feature the bar belongs now, and where the designer had it themselves: null for the end of the part.</summary>
        private string? bar, theirs;
        private bool isStopped, isTakingBack;
        /// <summary>What calls itself rolled back though it is made. Its word on that means nothing.</summary>
        private readonly HashSet<string> mistaken = new HashSet<string>();
        /// <summary>What the designer reads when they stopped it.</summary>
        public string Stopped = "you stopped it, so everything was taken back.";

        /// <summary>
        /// To be asked before anything is made or changed in a part: from then on the bar is elsewhere because COAL put it there, or
        /// because of Esc. All that is behind the bar is rolled back, down to the last. So what calls itself that in front of
        /// something that is made is mistaken.
        /// </summary>
        public void ReadTheBar()
        {
            var built = Built().ToList();
            var says = built.Select(IsBehindTheBar).ToList();
            int made = says.LastIndexOf(false) + 1;
            bar = theirs = made < built.Count ? built[made].Name : null;
            mistaken.Clear();
            mistaken.UnionWith(built.Take(made).Where((_, i) => says[i]).Select(f => f.Name));
            if (built.Count == 0) comfort.Do("what there is in a blank part", LogBlank);
            else log($"  (the rollback bar is {(bar == null ? "at the end of the part" : $"in front of “{bar}”")}{(mistaken.Count == 0 ? "" : $"; {Named(mistaken)} would be behind it too, by SolidWorks’ word, and isn’t")})");
        }

        /// <summary>For us: what SolidWorks says of its own folders, and of the planes and the Origin. COAL goes by none of it.</summary>
        private void LogBlank()
        {
            string Says(IFeature f)
            {
                try { return f.IsRolledBack() ? "rolled back" : "not"; }
                catch (Exception e) { return e.GetType().Name; }
            }
            var all = FeaturesOf(model).Select(f => (Kind: f.GetTypeName2(), Says: Says(f))).ToList();
            log($"  (in the blank part there are {string.Join(", ", all.Select(f => f.Kind))}; rolled back, as SolidWorks has it: {string.Join(", ", all.Where(f => f.Says != "not").Select(f => $"{f.Kind} ({f.Says})").DefaultIfEmpty("none"))})");
        }

        /// <summary>The last of what should be made by now: when that is, all before it is as well.</summary>
        private IFeature? Last() => Built().TakeWhile(f => f.Name != bar).LastOrDefault(f => !mistaken.Contains(f.Name));
        /// <summary>
        /// Whether the part is made less far than it should be, by SolidWorks' word. By its own help Esc stops it while it makes a part
        /// again: it finishes the feature it is at, and puts the rollback bar behind that.
        /// </summary>
        private bool IsHalfMade => Last() is IFeature last && IsBehindTheBar(last);

        /// <summary>What can't tell isn't: so often is this asked that no part may fail for it.</summary>
        private bool IsBehindTheBar(IFeature f) => comfort.Ask("whether a feature is rolled back", false, () => f.IsRolledBack());

        /// <summary>
        /// After each time that the part is made again. What was made just now would be missing from a half made one, and a right step look
        /// wrong: so that is a stop, and no fault of the step. But no part is thrown away for SolidWorks' word alone: where nothing of it was
        /// missing (`whole`: how much it held right before) the work goes on. An Esc that is missed so, behind a sketch or a plane, can be
        /// pressed again, and whatever is missing in the end shows: COAL holds the part to its own.
        /// </summary>
        private void MustBeMade(double? whole = null)
        {
            for (int again = 0; IsHalfMade; again++)
            {
                string last = Last()!.Name, far = Built().LastOrDefault(f => !mistaken.Contains(f.Name) && !IsBehindTheBar(f))?.Name ?? "";
                if (!isTakingBack && HadAll(whole))
                {
                    if (!IsHalfMade)
                    {
                        log($"  (SolidWorks called “{last}” rolled back, and nothing of the part was missing: COAL goes on)");
                        return;
                    }
                    // It says so even with the bar at its place: then its word on this one means nothing.
                    mistaken.Add(last);
                    log($"  (SolidWorks calls “{last}” rolled back, and it isn’t: nothing of the part is missing. What it says of that doesn’t count)");
                    continue;
                }
                log($"  (SolidWorks was stopped while it made the part again: it was made as far as “{far}”)");
                isStopped = !isTakingBack;
                if (isStopped) throw new StoppedException(Stopped);
                // Pressed again and again: that is told in the end.
                if (again == 3) return;
                PutTheBar();
            }
        }

        /// <summary>Puts the bar where it belongs, and answers whether the part held as much before that as it does then. One that holds less than it should (`whole`) is left as it is.</summary>
        private bool HadAll(double? whole)
        {
            double had = Volume();
            if (whole is double before && !IsSame(had, before)) return false;
            PutTheBar();
            // Where nobody knows how much it should hold it may have been stopped once more: then it also has to be made to its end by SolidWorks' word.
            return IsSame(Volume(), had) && (whole != null || !IsHalfMade);
        }
        private static bool IsSame(double volume, double other) => Math.Abs(volume - other) <= Math.Max(0.02, other * 2e-5);

        /// <summary>When something failed: whether it did because SolidWorks was stopped half way. Then something was missing, and it is made once the bar is where it belongs.</summary>
        public bool WasStopped() => comfort.Ask("whether it was stopped half way", false, () =>
        {
            if (!IsHalfMade) return false;
            CloseSketch();
            return !HadAll(null) && !IsHalfMade;
        });

        private bool PutTheBar()
        {
            var to = bar == null ? swMoveRollbackBarTo_e.swMoveRollbackBarToEnd : swMoveRollbackBarTo_e.swMoveRollbackBarToBeforeFeature;
            (isMadeAnew, measured) = (true, null);
            return comfort.Ask("putting the rollback bar where it belongs", false, () => model.FeatureManager.EditRollback((int)to, bar ?? ""));
        }
        private static DesignException DoesNotGoOn() => new DesignException("SolidWorks did not go on to the end of the part. Drag the rollback bar in its tree down to the end.");

        /// <summary>On again to where the designer had the bar, from in front of the threads or from where Esc stopped it. Mostly that is the end, thread and all.</summary>
        public void GoOn()
        {
            if (bar == theirs && !isStopped) return;
            (bar, isStopped) = (theirs, false);
            // It can answer no, as others found, and have done it all the same.
            if (!PutTheBar() && !isTakingBack && IsHalfMade) throw DoesNotGoOn();
            MustBeMade();
        }

        /// <summary>Has all of this taken back, and makes the part again as far as it was made before. Esc stops none of that: the designer's own part would stay half changed.</summary>
        public void TakeBack(Action what)
        {
            isTakingBack = true;
            try
            {
                GoOn();
                what();
                Rebuild(all: true);
                if (IsHalfMade) throw DoesNotGoOn();
            }
            finally { isTakingBack = false; }
        }

        /// <summary>So little is no second direction: the cut of a hole whose tilt is next to nothing.</summary>
        private const double NoWayBack = 1e-4;

        public object? Pull(Drawing drawing, double depth, bool flipped, string name, double back = 0)
        {
            var made = new Made { Depth = depth, Back = back < NoWayBack ? 0 : back };
            made.Sketch = Sketch(drawing, name, made);
            model.ClearSelection2(true);
            made.Sketch.Select2(false, 0);
            // By SolidWorks' own help the second direction is always the other way than the first.
            var feature = model.FeatureManager.FeatureExtrusion3(
                made.Back == 0, false, flipped != made.FacesBack,
                (int)swEndConditions_e.swEndCondBlind, (int)swEndConditions_e.swEndCondBlind, depth / Metre, made.Back / Metre,
                false, false, false, false, 0, 0, false, false, false, false,
                true, true, true,
                (int)swStartConditions_e.swStartSketchPlane, 0, false);
            return Finish(made, feature, name);
        }

        public object? Cut(Drawing drawing, double depth, double narrows, bool flipped, string name, double back = 0)
        {
            var made = new Made { Depth = depth, Back = back < NoWayBack ? 0 : back };
            made.Sketch = Sketch(drawing, name, made);
            model.ClearSelection2(true);
            made.Sketch.Select2(false, 0);
            // Only the way in narrows: the other is as wide as the mouth.
            var feature = model.FeatureManager.FeatureCut4(
                made.Back == 0, false, flipped != made.FacesBack,
                (int)swEndConditions_e.swEndCondBlind, (int)swEndConditions_e.swEndCondBlind, depth / Metre, made.Back / Metre,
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
                // The third points at none, so one that fails is not the end of it.
                if (way < 3)
                {
                    comfort.Do("pointing at the centre line of a sketch", () => model.Extension.SelectByID2(
                        way == 1 ? "Line1@" + made.Sketch.Name : "", "EXTSKETCHSEGMENT",
                        middle.X / Metre, middle.Y / Metre, middle.Z / Metre, true, way == 1 ? 16 : 4, null, 0));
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

        public object? Row(IReadOnlyList<object> of, string axis, double spacing, int count, bool flipped, bool faces, string name)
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
                    data.GeometryPattern = faces;
                    return model.FeatureManager.CreateFeature(data);
                },
                () => !(direction() is IFeature along) || !SelectPattern(along, of) ? null : model.FeatureManager.FeatureLinearPattern5(
                    count, spacing / Metre, 1, 0, flipped, false, "NULL", "NULL",
                    faces, false, false, false, true, true, false, false, false, false, 0, 0, false, false),
            };
            IFeature? line = null;
            var feature = Tried("repeating in a row", Along(() => Own(plane)))
                ?? Tried("repeating along an axis", Along(() => line ??= AxisAt(plane, default, name, made.Planes)));
            return Finish(made, feature, name);
        }

        private static bool IsAllRound(double degrees) => Math.Abs(degrees - 360) < 1e-9;

        public object? Turn(IReadOnlyList<object> of, PlaneInfo plane, P2 about, double degrees, int count, bool bothWays, bool flipped, bool faces, string name)
        {
            var made = new Made();
            // Without one there is no pattern, and the copies are drawn one by one.
            var axis = Tried("making an axis", () => AxisAt(plane, about, name, made.Planes)) as IFeature;
            bool whole = !bothWays && IsAllRound(degrees);
            // By SolidWorks' own help the angle is that from one to the next, and all of it where they are spread evenly: so another number of them spreads out again by itself.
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
                    data.GeometryPattern = faces;
                    return model.FeatureManager.CreateFeature(data);
                },
                () => !SelectPattern(axis, of) ? null : model.FeatureManager.FeatureCircularPattern5(
                    each, angle, flipped, "NULL", faces, whole, false, false, bothWays, bothWays, each, angle, "NULL", false));
            return Finish(made, feature, name);
        }

        /// <summary>
        /// The line where two planes meet, hidden and kept with its pattern: it stands on a place of
        /// `plane` and runs the way that plane faces.
        /// </summary>
        private IFeature? AxisAt(PlaneInfo plane, P2 about, string name, List<(IFeature Feature, PlaneInfo? Beside)> made)
        {
            var (one, other) = plane.Name == "XY" ? (PlaneInfo.YZ, PlaneInfo.XZ) : plane.Name == "XZ" ? (PlaneInfo.YZ, PlaneInfo.XY) : (PlaneInfo.XZ, PlaneInfo.XY);
            var (first, second) = (PlaneAt(one, about.A, name + " level", made), PlaneAt(other, about.B, name + " level", made));
            model.ClearSelection2(true);
            if (!first.Select2(false, 0) || !second.Select2(true, 0) || !(New("RefAxis", () => model.InsertAxis2(true)) is IFeature axis)) return null;
            Rename(axis, name + " axis");
            Hide(axis);
            made.Add((axis, null));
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

        /// <summary>
        /// A step's name as its feature has it. By SolidWorks' own help a number may not be found by its name when a point, a
        /// slash or an at sign is in that of the feature, and a quotation mark would end it too early in an equation. So each of
        /// them is another sign there that reads the same: “M4 x 0·7 hole”.
        /// </summary>
        private static string InTree(string name) => Regex.Replace(name, @"\s*@\s*", " at ").Replace('.', '·').Replace('/', '⁄').Replace('"', '″').Trim();

        /// <summary>
        /// Two features can't share a name, and SolidWorks says nothing when it doesn't take one: so the second of a
        /// step, such as the wider mouth of a hole, is called “… 2”, and what came of it is read back.
        /// </summary>
        private void Rename(IFeature feature, string name)
        {
            name = InTree(name);
            string was = feature.Name;
            for (int i = 1; i < 100; i++)
            {
                string wanted = i == 1 ? name : $"{name} {i}";
                if (was == wanted) return;
                if (AllOf(model, comfort).Any(f => f.Name == wanted)) continue;
                try { feature.Name = wanted; }
                catch (Exception e) { log($"  (the name “{wanted}” was not taken: {e.Message})"); return; }
                if (feature.Name == wanted) return;
            }
            log($"  (“{was}” could not be called “{name}”)");
        }

        /// <summary>
        /// Gives what a step made the designer's own words for its numbers, and lets them follow the
        /// sizes. The part is right already: should a number come out different, it is let go of again.
        /// </summary>
        public void Drive(object what, Step step)
        {
            var made = (Made)what;
            if (made.Loose) loose.Add(step.Name);
            if (made.IsPartlyPlain) partly.Add(step.Name);
            Unfollowed(step, made.Plain);
            try
            {
                var all = made.Held.Where(h => h.Tie.Equation != null)
                    .Select(h => (h.Dimension, Equation: h.Tie.Equation!, Value: h.Tie.Value / Metre, Angle: false)).Concat(NumbersOf(made, step)).ToList();
                var numbers = all.Where(n => sizes.Holds(n.Equation, n.Angle)).ToList();
                Unfollowed(step, all.Except(numbers).Select(n => n.Equation));
                if (numbers.Count == 0) return;
                double before = Volume();
                var taken = sizes.Drive(numbers.Select(n => (n.Dimension, n.Equation)), atOnce: !threaded);
                bool Follows(IDimension number) => taken.Contains(SizeLinks.NameIn(number));
                made.Driven.AddRange(numbers.Where(n => Follows(n.Dimension)).Select(n => (n.Dimension, n.Equation, n.Value)));
                Unfollowed(step, numbers.Where(n => !Follows(n.Dimension)).Select(n => n.Equation));
                if (taken.Count == 0) return;
                Rebuild(all: false);
                // SolidWorks rounds an angle that an equation gives: a hundredth of a degree is still the same.
                if (IsSame(Volume(), before) && numbers.All(n => Math.Abs(n.Dimension.SystemValue - n.Value) < (n.Angle ? 2e-4 : 1e-6))) return;
                LetGo(made, step);
                log($"  (“{step.Name}” came out different once it followed the sizes, so it doesn't)");
            }
            catch (Exception e) when (!(e is StoppedException))
            {
                log($"  (“{step.Name}” could not be made to follow the sizes: {e})");
                // Which of its numbers do by now nobody knows.
                Unfollowed(step, made.Held.Select(h => h.Tie.Equation).Concat(step.Links.Values.Select(l => l.Equation)));
            }
        }

        /// <summary>That what these formulas give stays as it is when one of its sizes is changed.</summary>
        private void Unfollowed(Step step, IEnumerable<string?> equations) => Unfollowed(step.Name, equations.OfType<string>().SelectMany(sizes.In).ToList());

        public void LetGo(object what, Step step)
        {
            var made = (Made)what;
            if (made.Driven.Count == 0) return;
            Unfollowed(step, made.Driven.Select(d => d.Equation));
            sizes.LetGo(made.Driven.Select(d => SizeLinks.NameIn(d.Dimension)).ToList());
            foreach (var (dimension, _, was) in made.Driven) dimension.SetSystemValue3(was, (int)swSetValueInConfiguration_e.swSetValue_InThisConfiguration, null);
            made.Driven.Clear();
            Rebuild();
        }

        /// <summary>The numbers of the feature itself, such as its depth, as far as a size drives them.</summary>
        private List<(IDimension Dimension, string Equation, double Value, bool Angle)> NumbersOf(Made made, Step step)
        {
            var found = new List<(IDimension, string, double, bool)>();
            void Own(IFeature? on, string key, double value, swDimensionParamType_e type, string form = "{0}") =>
                By(on, Told(step.Links, key), value, type, form);
            Link? Told(Dictionary<string, Link> links, string key) => links.TryGetValue(key, out var link) ? link : null;
            // Two numbers of a feature can be alike today, such as a thread of one turn: each has its own.
            IDimension? NumberOf(IFeature? on, double value, swDimensionParamType_e type) => on == null ? null
                : DimensionsOf(on).FirstOrDefault(d => d.GetType() == (int)type && Math.Abs(d.SystemValue - value) <= 1e-7 && found.All(f => f.Item1.FullName != d.FullName));
            // `on`: nothing where there is no such feature, as for a level that is that of the part's own plane today.
            void By(IFeature? on, Link? link, double value, swDimensionParamType_e type, string form = "{0}")
            {
                if (link?.Equation == null) return;
                if (NumberOf(on, value, type) is IDimension dimension)
                {
                    // How far a slanted hole goes each way can be one size: the second keeps the name SolidWorks gives it.
                    if (link.Name != null && form == "{0}" && !found.Any(f => SizeLinks.NameIn(f.Item1) == $"{link.Name}@{on!.Name}")) Rename(dimension, link.Name, log);
                    found.Add((dimension, string.Format(form, link.Equation), value, type == swDimensionParamType_e.swDimensionParamTypeDoubleAngular));
                    return;
                }
                // Which numbers SolidWorks shows of a feature is not known for all of them: one that is missing is told, and the log has those that there are.
                log($"  (SolidWorks shows no number of {(on == null ? $"“{step.Name}”" : $"“{on.Name}”")} that could follow {link.Equation}{(on == null ? "" : $"; what it has: {NumbersIn(on)}")})");
                Unfollowed(step, new[] { link.Equation });
            }
            const swDimensionParamType_e Length = swDimensionParamType_e.swDimensionParamTypeDoubleLinear,
                Angle = swDimensionParamType_e.swDimensionParamTypeDoubleAngular, Count = swDimensionParamType_e.swDimensionParamTypeInteger;
            // Copies that had to be drawn one by one are no pattern, and have no number of one. The designer has read that they follow nothing.
            if (step.Do.StartsWith("repeat_", StringComparison.Ordinal) && made.Sketch != null) return found;
            switch (step.Do)
            {
                case "pull":
                case "cut":
                case "hole":
                    bool isMouth = made.Plan != null && ReferenceEquals(made.Plan, step.Top);
                    Own(made.Feature, isMouth ? "topDepth" : "depth", made.Depth / Metre, Length);
                    if (made.Back > 0) Own(made.Feature, "back", made.Back / Metre, Length);
                    // How far the cut of a cone narrows is half the angle of that.
                    if (isMouth && step.Countersink != null) Own(made.Feature, "topAngle", step.Countersink.Angle / 2 * Math.PI / 180, Angle);
                    // The wider mouth of a tilted hole is on the plane of the hole itself.
                    if (step.Tilt != null && made.Turned.Count == 0) break;
                    Own(made.Planes.FirstOrDefault().Feature, "level", Math.Abs(step.Tilt?.Level ?? step.From) / Metre, Length);
                    for (int i = 0; i < made.Turned.Count; i++) Own(made.Turned[i], i == 0 ? "tilt" : "tiltAgain", step.Tilt!.Ways[i].Turn * Math.PI / 180, Angle);
                    break;
                case "repeat_row":
                    Own(made.Feature, "spacing", Math.Abs(step.Spacing) / Metre, Length);
                    Own(made.Feature, "count", step.Count, Count);
                    break;
                case "repeat_circle":
                    Own(made.Feature, "count", step.Count, Count);
                    var (spread, many) = (Told(step.Links, "angle"), Told(step.Links, "count"));
                    if (IsAllRound(step.Angle) || (spread ?? many) == null) break;
                    // From one to the next, as `Turn` makes them: that hangs on how many there are too, or a fifth would go on beyond the last of four.
                    string Or(Link? link, double plain) => link?.Equation ?? plain.ToString("0.######", CultureInfo.InvariantCulture);
                    By(made.Feature, new Link { Equation = $"({Or(spread, step.Angle)}) / (({Or(many, step.Count)}) - 1)" }, step.Angle / (step.Count - 1) * Math.PI / 180, Angle);
                    break;
                case "repeat_curve":
                    // Each side of the first counts it too.
                    Own(made.Feature, "count", (step.Count + 1) / 2, Count, "({0} + 1) / 2");
                    Own(made.Feature, "turn", step.Turn * Math.PI / 180, Angle);
                    double radius = step.Spacing / (step.Turn * Math.PI / 180) / Metre;
                    // Of the two planes that its middle is found by it is the one that is as far away.
                    Own(made.Planes.Select(p => p.Feature).FirstOrDefault(p => NumberOf(p, radius, Length) != null), "radius", radius, Length);
                    break;
                case "thread" when step is ThreadStep { Cut: ThreadCut cut }:
                    var neck = cut.Ends.FirstOrDefault(e => e.Circle != null && ReferenceEquals(e.Circle, made.Plan));
                    // Where its line is across: the circle of its helix is tied down there.
                    Link? Across(PlaneInfo beside) => cut.Circle.Ties.Where(t => t.Kind == "distance" && t.Way == (beside.Out == cut.Square.First ? 0 : 1))
                        .Select(t => new Link { Equation = t.Equation }).FirstOrDefault();
                    // Its planes go along with the sizes: a longer shaft would leave its helix behind.
                    foreach (var (plane, beside) in made.Planes.Where(p => p.Beside != null))
                    {
                        var (link, at) = beside!.Out == cut.On.Out ? (Told(step.Links, "level"), cut.Level)
                            : beside.Out != cut.Axis ? (Across(beside), cut.About)
                            : neck != null ? (Told(neck.Links, "at"), neck.At)
                            : (Told(step.Links, "from"), cut.From);
                        By(plane, link, Math.Abs(at) / Metre, Length);
                    }
                    if (neck != null) By(made.Feature, Told(neck.Links, "far"), made.Depth / Metre, Length);
                    else if (made.Path == null) Own(made.Feature, "starts", cut.Starts, Count);
                    else if (made.Circle == null) Own(made.Body ?? made.Feature, "turn", cut.Turns * 2 * Math.PI, Angle);
                    else
                    {
                        Own(made.Path, "lead", cut.Lead / Metre, Length);
                        Own(made.Path, "long", cut.Long / Metre, Length);
                    }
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

        /// <summary>
        /// A feature's own dimensions, and not those of the sketch inside it. SolidWorks tells them only while it shows
        /// them, by its own help: so first those, and behind them the others, by the names it gives them itself.
        /// </summary>
        private IEnumerable<IDimension> DimensionsOf(IFeature feature)
        {
            const int Most = 12;
            var found = new HashSet<string>();
            for (var shown = (IDisplayDimension?)feature.GetFirstDisplayDimension(); shown != null; shown = (IDisplayDimension?)feature.GetNextDisplayDimension(shown))
            {
                if (!(shown.GetDimension2(0) is IDimension own) || own.FullName.Split('@').ElementAtOrDefault(1) != feature.Name) continue;
                found.Add(own.FullName);
                yield return own;
            }
            for (int i = 1; i <= Most; i++)
                if (model.Parameter($"D{i}@{feature.Name}") is IDimension hidden && found.Add(hidden.FullName)) yield return hidden;
        }

        /// <summary>For the log: each number a feature has, by its name, in COAL's units.</summary>
        private string NumbersIn(IFeature feature) =>
            comfort.Ask("the numbers of a feature", "nobody can say", () => string.Join(", ", DimensionsOf(feature).Select(SizeLinks.InWords).DefaultIfEmpty("none")));

        /// <summary>For the log: the numbers of all that was made, but for those of its sketches, which COAL gives them itself. What SolidWorks shows of each only it can tell.</summary>
        public IReadOnlyList<string> Numbers() => comfort.Ask<IReadOnlyList<string>>("the numbers of the part", Array.Empty<string>(), () =>
            Built().Where(f => f.GetTypeName2() != "ProfileFeature").Select(f => $"numbers of “{f.Name}”: {NumbersIn(f)}").ToList());

        /// <summary>
        /// For the log alone, once the part is built: whether SolidWorks has worked each equation out to the number that it stands for, and how
        /// long it took to make all of the part again with so many of them. It says nothing by itself of one that it can't work out.
        /// </summary>
        public void LogEquations() => comfort.Do("what the equations are worked out to", () =>
        {
            var (count, others) = sizes.WorkedOut();
            foreach (var other in others) log($"  (an equation is worked out to another number: {other})");
            log($"  (equations: {(count == 0 ? "none" : others.Count == 0 ? $"each of the {count} is worked out to the number that it stands for" : $"{others.Count} of {count} are not worked out to the number that they stand for")}"
                + $"{(forced is (double seconds, int with) ? $". Making all of the part again took {seconds:0.0} s the last time, with {with} of them" : "")})");
        });

        private void Delete(IFeature feature, bool withSketches = true)
        {
            measured = null;
            model.ClearSelection2(true);
            if (feature.Select2(false, 0))
                model.Extension.DeleteSelection2(withSketches ? (int)swDeleteSelectionOptions_e.swDelete_Absorbed : 0);
        }

        /// <summary>
        /// Takes away what a step made: the feature with its sketch, then what was made for it. What went with something
        /// else must not be touched again: so each is looked for by its name, which no two features share.
        /// </summary>
        public void Remove(object what)
        {
            var made = (Made)what;
            // It may stand behind the bar, where nothing can be touched.
            GoOn();
            TakeAway(new[] { made.Feature, made.Sketch }.Concat(made.Planes.Select(p => p.Feature).Reverse()).OfType<IFeature>().Select(f => f.Name).ToList());
        }

        public IReadOnlyList<string> Tree() => AllOf(model, comfort).Select(f => f.Name).ToList();

        /// <summary>A sketch that went wrong while it was drawn is still open.</summary>
        private void CloseSketch() { if (model.SketchManager.ActiveSketch != null) model.SketchManager.InsertSketch(true); }

        public void BackTo(IReadOnlyList<string> tree)
        {
            comfort.Do("closing a sketch that is still open", CloseSketch);
            GoOn();
            var more = Tree().Except(tree).Reverse().ToList();
            if (more.Count > 0) TakeAway(more);
        }

        private void TakeAway(IReadOnlyList<string> names)
        {
            // One that fails keeps none of the others from going.
            void Try(Action what)
            {
                try { what(); }
                catch (Exception e) { log($"  (while it was taken away: {e})"); }
            }
            // What was said of them goes with them: what is made in their place may well follow.
            bool Goes(string step) => names.Contains(InTree(step));
            unfollowed.RemoveAll(u => Goes(u.Step));
            loose.RemoveAll(Goes);
            partly.RemoveAll(Goes);
            foreach (var gone in stands.Where(s => names.Contains(s.Value.Name)).Select(s => s.Key).ToList()) stands.Remove(gone);
            // Before their numbers go: an equation for one that is gone would be marked as broken.
            Try(() => sizes.LetGoOf(names));
            foreach (var name in names)
                Try(() => { if (AllOf(model, comfort).FirstOrDefault(f => f.Name == name) is IFeature there) Delete(there); });
            model.ClearSelection2(true);
            Rebuild();
            var left = Tree().Intersect(names).ToList();
            if (left.Count == 0) return;
            stayed.AddRange(left);
            log($"  (SolidWorks did not take {Named(left)} away again)");
        }

        // Reading the part

        private IBody2? Body() =>
            (((IPartDoc)model).GetBodies2((int)swBodyType_e.swSolidBody, false) as object[])?.OfType<IBody2>().FirstOrDefault();

        private IEnumerable<IBody2> Bodies() =>
            (((IPartDoc)model).GetBodies2((int)swBodyType_e.swSolidBody, false) as object[])?.OfType<IBody2>() ?? Enumerable.Empty<IBody2>();

        /// <summary>How much the part held when it was measured last, in mm3, as long as nothing was made, taken away or made again since.</summary>
        private double? measured;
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
            measured = volume * Metre * Metre * Metre;
            return volume > 0
                ? new Material(measured.Value, new P3(x / volume * Metre, y / volume * Metre, z / volume * Metre))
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

        /// <summary>SolidWorks gives a list, or nothing where there is none.</summary>
        private static IEnumerable<T> List<T>(object? found) => (found as object[] ?? Array.Empty<object>()).OfType<T>();

        /// <summary>What can be read of these. One that can't is passed over, so that it doesn't hide what all the others say, and the log tells how many there were.</summary>
        private List<TRead> Readable<T, TRead>(IEnumerable<T> all, string what, Func<T, TRead> read)
        {
            var (found, failed, count) = (new List<TRead>(), new List<Exception>(), 0);
            foreach (var one in all)
            {
                count++;
                try { found.Add(read(one)); }
                catch (Exception e) { failed.Add(e); }
            }
            if (failed.Count > 0) log($"  ({failed.Count} of {count} {what} could not be read: {(failed[0] is DesignException known ? known.Message : failed[0].ToString())})");
            return found;
        }

        // What a step works on is flat, or straight or round, and none of those may be missing in silence. SolidWorks need not
        // tell the surface or the curve of what winds: that is passed over, for no step asks for it.

        public IReadOnlyList<FaceInfo> Faces() => Readable(List<IFace2>(Body()?.GetFaces()), "faces", f => (Face: f, IsFlat: ((ISurface)f.GetSurface()).IsPlane()))
            .Where(f => f.IsFlat).Select(f => Face(f.Face)).OfType<FaceInfo>().ToList();

        public IReadOnlyList<EdgeInfo> Edges() => Readable(List<IEdge>(Body()?.GetEdges()), "edges", e => (Edge: e, IsPlain: CurveOf(e) is var c && (c.IsLine() || c.IsCircle())))
            .Where(e => e.IsPlain).Select(e => Edge(e.Edge)).ToList();

        /// <summary>A flat face that is square to the part; null for one that isn't.</summary>
        private static FaceInfo? Face(IFace2 face)
        {
            var looks = Looks((double[])face.Normal);
            if (looks == null) return null;
            var loops = List<ILoop2>(face.GetLoops()).ToList();
            var box = (double[])face.GetBox();
            return new FaceInfo
            {
                Looks = looks,
                Level = box[looks[1] == 'X' ? 0 : looks[1] == 'Y' ? 1 : 2] * Metre,
                OutsideEdges = loops.Where(l => l.IsOuter()).SelectMany(l => List<object>(l.GetEdges())).ToList(),
                AllEdges = loops.SelectMany(l => List<object>(l.GetEdges())).ToList(),
            };
        }

        public static EdgeInfo Edge(IEdge edge)
        {
            var curve = CurveOf(edge);
            var ends = (ICurveParamData)edge.GetCurveParams3();
            // A circle is told as its middle, the way it faces, and its radius.
            var circle = curve.IsCircle() ? (double[])curve.CircleParams : null;
            var one = new EdgeInfo
            {
                Handle = edge,
                IsLine = curve.IsLine(),
                Diameter = circle == null ? 0 : circle[6] * 2 * Metre,
                Middle = circle == null ? default : Place(circle),
                Start = Place(ends.StartPoint),
                End = Place(ends.EndPoint),
            };
            // Only where its ends don't tell which it is; and without it the edge is still what it is.
            try { if (!one.IsLine && !one.IsWhole && HalfWay(edge, ends, 0) is double[] half) one.Half = Place(half); }
            catch (Exception) { }
            return one;
        }

        /// <summary>
        /// The place half way along an edge, and with 1 the way it goes there behind it; null when nothing tells it. The edge itself
        /// is asked first, for the two numbers are its own. Then the curve it lies on: where the edge runs against that they are told
        /// swapped and negated, by SolidWorks' own help, and the curve would answer with a place beyond the edge, so they are turned
        /// back. And for the way it goes two places close together will do as well: nobody knows yet whether a groove's edge tells
        /// more than its places. A straight one needs none of this: its ends are all there is to it.
        /// `isOn`: whether the edge can go through there. `tell`: all that came back, where the first answer would not do.
        /// </summary>
        private static double[]? HalfWay(IEdge edge, ICurveParamData ends, int ways, Func<P3, bool>? isOn = null, Action<string>? tell = null)
        {
            double from = ends.UMinValue, to = ends.UMaxValue, half = (from + to) / 2;
            double[] PlaceAt(double u) => ((double[])edge.Evaluate2(u, 0)).Take(3).ToArray();
            var asked = new List<(string Who, Func<object?> Ask)> { ("the edge", () => edge.Evaluate2(half, ways)), ("its curve", () => CurveOf(edge).Evaluate2(ends.Sense ? half : -half, ways)) };
            if (ways > 0) asked.Add(("two places of the edge", () => PlaceAt(half).Concat(PlaceAt(half + (to - from) / 1e4).Zip(PlaceAt(half - (to - from) / 1e4), (b, a) => b - a)).ToArray()));
            int length = 3 * (ways + 1);
            bool IsTold(double[] v) => v.Length >= length && v.Take(length).All(n => !double.IsNaN(n) && !double.IsInfinity(n)) && (ways == 0 || v.Skip(3).Take(3).Any(n => n != 0));
            double[]? first = null;
            bool isDone = false;
            var came = new List<string>();
            foreach (var (who, ask) in asked)
            {
                string answer;
                try
                {
                    var v = ask() as double[];
                    isDone = v != null && IsTold(v) && (isOn == null || isOn(Place(v)));
                    if (isDone) first = v;
                    else if (v != null && IsTold(v)) first ??= v;
                    // Behind the edge's own numbers there is one more: two whole numbers in the place of a broken one, and the lower of them is 1 when it went well.
                    bool hasStatus = v?.Length % 3 == 1;
                    answer = v == null ? "nothing" : string.Join(" ", v.Take(v.Length - (hasStatus ? 1 : 0)).Select(n => n.ToString("G6", CultureInfo.InvariantCulture))) + (hasStatus ? $", status {BitConverter.DoubleToInt64Bits(v.Last()) & 0xffffffff}" : "");
                }
                catch (Exception e) { answer = $"{e.GetType().Name}: {e.Message}"; }
                came.Add($"{who} answers {answer}{(isDone ? ", and COAL goes by that" : "")}");
                if (isDone) break;
            }
            if (!isDone || came.Count > 1) tell?.Invoke(FormattableString.Invariant($"from {Place(ends.StartPoint)} to {Place(ends.EndPoint)}, with the numbers {from:G6} to {to:G6} {(ends.Sense ? "along" : "against")} its curve. Half way {string.Join("; ", came)}"));
            return first;
        }

        /// <summary>It is asked for first of all: until then SolidWorks hasn't worked out where the edge begins and ends.</summary>
        private static ICurve CurveOf(IEdge edge) => (ICurve?)edge.GetCurve() ?? throw new DesignException("SolidWorks tells no curve of it");

        private static P3 Place(object of, int from = 0) { var v = (double[])of; return new P3(v[from] * Metre, v[from + 1] * Metre, v[from + 2] * Metre); }

        private IReadOnlyList<EdgeInfo>? selected;
        /// <summary>Whether the part was made again since they were selected: SolidWorks has other edges then, and the same ones are where those were.</summary>
        private bool isMadeAnew;
        public IReadOnlyList<object> SelectedEdges()
        {
            // One that can't be read is found nowhere again, and then the designer is told so.
            EdgeInfo One(object edge)
            {
                try { return Edge((IEdge)edge); }
                catch (Exception e) { log($"  (an edge that is selected could not be read: {e})"); return new EdgeInfo { Handle = edge }; }
            }
            // Asked before the first step of every change, and only a step that works on them needs it: where nobody can say, that one finds none.
            selected ??= comfort.Ask<IReadOnlyList<EdgeInfo>>("which edges are selected", Array.Empty<EdgeInfo>(), () =>
            {
                var selection = (ISelectionMgr)model.SelectionManager;
                return Enumerable.Range(1, selection.GetSelectedObjectCount2(-1))
                    .Where(i => selection.GetSelectedObjectType3(i, -1) == (int)swSelectType_e.swSelEDGES)
                    .Select(i => One(selection.GetSelectedObject6(i, -1)))
                    .ToList();
            });
            if (!isMadeAnew || selected.Count == 0) return selected.Select(e => e.Handle).ToList();
            var now = Readable(Bodies().SelectMany(b => List<IEdge>(b.GetEdges())), "edges", Edge);
            return selected.Select(e => e.Among(now)?.Handle ?? throw new DesignException("the edges you selected were not found again. Select them once more.")).ToList();
        }

        /// <summary>What of these is broken, or only warned about, in SolidWorks' own list. One that it says nothing of is not known to be.</summary>
        private IEnumerable<(string Name, swFeatureError_e Code, bool IsWarning)> Faulty(IEnumerable<IFeature> of)
        {
            foreach (var f in of)
            {
                var (code, warning) = comfort.Ask("whether a feature is broken", (swFeatureError_e.swFeatureErrorNone, false), () => ((swFeatureError_e)f.GetErrorCode2(out bool isWarning), isWarning));
                if (code != swFeatureError_e.swFeatureErrorNone) yield return (f.Name, code, warning);
            }
        }

        /// <summary>`onlySteps`: of what was made, and not of a folder of SolidWorks' own, such as its Equations.</summary>
        public IReadOnlyList<string> Broken(bool onlySteps = false) => Faulty(onlySteps ? Built() : FeaturesOf(model)).Where(f => !f.IsWarning).Select(f => f.Name).ToList();
    }
}
