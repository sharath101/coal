using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Threading.Tasks;
using Coal.Design;
using SolidWorks.Interop.sldworks;
using SolidWorks.Interop.swconst;

namespace Coal.AddIn
{
    /// <summary>What COAL's page may ask for, done in SolidWorks. Everything here follows a press of a button in the panel.</summary>
    public sealed class Actions : IBridgeActions
    {
        /// <summary>The add-in's own way to COAL's storage, for a page that doesn't fetch and send the files itself (`Piece`, `Give`).</summary>
        private static readonly HttpClient Web = OwnWeb();
        /// <summary>How much of a file goes in one message. In threes, as it is written: nothing is left over between two pieces.</summary>
        private const int PieceBytes = 3 * 256 * 1024;
        /// <summary>More than any part, and less than would fill a disk.</summary>
        private const long MostBytes = 500L * 1024 * 1024;
        private readonly ISldWorks app;
        /// <summary>The last change to an open part, to take back at once. `Missing`: which threads were missing in it before; null when that couldn't be read.</summary>
        private (IModelDoc2 Model, SolidWorksCad Cad, IReadOnlyList<object> Made, IReadOnlyList<Number> Sizes, IReadOnlyList<string>? Missing)? last;
        /// <summary>The way of cutting a thread that was right in this SolidWorks last: it is tried first from then on.</summary>
        private string? threadWay;
        /// <summary>The part COAL was last given to read, as SolidWorks measured it then.</summary>
        private Material? looked;
        /// <summary>The files on their way to COAL, or from there: `Piece` and `Upload` give these and no others.</summary>
        private readonly Dictionary<string, string> collected = new Dictionary<string, string>();
        /// <summary>For whatever is not needed of SolidWorks: a new one for each piece of work, so that its log says what failed in it.</summary>
        private Comfort comfort;

        /// <summary>Made once, when SolidWorks starts.</summary>
        public Actions(ISldWorks app)
        {
            this.app = app;
            comfort = new Comfort(Log);
            Unasked.GiveBack(app, Log);
        }

        private static HttpClient OwnWeb()
        {
            // SolidWorks is no .NET program, so .NET takes COAL for one of ten years ago, and offers only a kind
            // of secure connection (TLS 1.0) that no storage takes today. The one that all take is added.
#pragma warning disable SYSLIB0014 // It is how .NET Framework is told; the tests run on a newer .NET.
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
#pragma warning restore SYSLIB0014
            // A company's proxy wants to know who asks: it is told what the browser tells it.
            return new HttpClient(new HttpClientHandler { DefaultProxyCredentials = CredentialCache.DefaultCredentials }) { Timeout = TimeSpan.FromMinutes(10) };
        }

        /// <summary>Where storage can't be reached the designer is told so in words, and the log has all of it.</summary>
        private async Task<T> Reached<T>(Func<Task<T>> work)
        {
            try { return await work(); }
            catch (Exception e) when (e is HttpRequestException || e is TaskCanceledException || e is IOException)
            {
                Log($"COAL's storage was not reached: {e}");
                throw new DesignException($"SolidWorks could not reach COAL's file storage: {e.GetBaseException().Message.Trim()}");
            }
        }

        public void Log(string words) => Files.Log(words);
        /// <summary>Before a piece of work.</summary>
        private void Begin()
        {
            Files.TurnOver();
            comfort = new Comfort(Log);
        }
        /// <summary>The first words of a piece of work.</summary>
        private void LogStart(string words)
        {
            Begin();
            Log(words);
        }

        private static string Version => typeof(Actions).Assembly.GetName().Version!.ToString(3);
        private string Revision() => comfort.Ask<string?>("which SolidWorks it is", null, () => app.RevisionNumber()) ?? "of an unknown version";
        public object Hello() => new
        {
            bridge = Bridge.Version,
            addIn = Version,
            solidworks = Revision(),
        };

        private IModelDoc2? Active() => app.ActiveDoc as IModelDoc2;

        private IModelDoc2 OpenPartOrRefuse()
        {
            var model = Active() ?? throw new DesignException("No part is open. Open the part first.");
            if (!Drawings.Is(model, swDocumentTypes_e.swDocPART)) throw new DesignException("Open the part itself: this works on parts, not on assemblies or drawings.");
            return model;
        }

        /// <summary>The part the designer is at: the one in front, or the one the drawing in front shows.</summary>
        private IModelDoc2? PartInFront()
        {
            var model = Active();
            if (model == null || Drawings.Is(model, swDocumentTypes_e.swDocPART)) return model;
            return Drawings.Is(model, swDocumentTypes_e.swDocDRAWING) ? Drawings.PartOf(model) : null;
        }

        private IModelDoc2 PartInFrontOrRefuse() => PartInFront() ?? throw new DesignException("Open the part first: this works on parts, not on assemblies.");

        /// <summary>SolidWorks exports only what is in front. What was there before comes back.</summary>
        private void InFront(IModelDoc2 model, Action work)
        {
            var before = Active();
            bool there = Windows.IsInFront(app, model);
            if (!there && !Windows.BringForward(app, model)) throw new DesignException($"“{model.GetTitle()}” could not be brought to the front. Click on its window, and try again.");
            try { work(); }
            finally { if (!there && before != null) comfort.Do("the window that was in front before", () => Windows.BringForward(app, before)); }
        }

        private void Close(IModelDoc2 model) => comfort.Do("closing a window of COAL’s own", () => Windows.Close(app, model));
        /// <summary>The part from its corner, and all of it.</summary>
        private void Show(IModelDoc2 model) => comfort.Do("showing the part from its corner", () =>
        {
            model.ShowNamedView2("*Isometric", (int)swStandardViews_e.swIsometricView);
            model.ViewZoomtofit2();
        });

        public object OpenPart()
        {
            var part = PartInFront();
            return new { part = part != null ? PartReader.Read(app, part, comfort) : null };
        }

        // Building

        /// <summary>
        /// Builds a new part: its steps, and then its threads. One that comes out wrong is closed and never saved. Between
        /// two steps SolidWorks answers its own windows, so it looks stuck only while it works on one; Esc stops it.
        /// </summary>
        private async Task<(IModelDoc2 Model, SolidWorksCad Cad, ThreadCutter Threads)> NewFrom(PartToBuild part, Func<int, Task> tell, bool everyWay = false)
        {
            const string Stopped = "you stopped it, so the unfinished part was closed again.";
            StoppedException Closed() => new StoppedException("the new part was closed before it was finished. Start it again.", isMeant: false);
            var model = Blank.Part(app, Log, comfort);
            SolidWorksCad? cad = null;
            try
            {
                using (new Unasked(app, model, comfort))
                using (var bar = new StatusBar(app, "COAL is building the part", part.Steps.Count + part.Threads.Count, comfort))
                {
                    async Task Next(int i)
                    {
                        if (!bar.At(i + 1)) throw new StoppedException(Stopped);
                        // Before anything else is asked of it: once its window is gone it answers nothing.
                        if (Windows.IsGone(model)) throw Closed();
                        bool IsInSketch() => comfort.Ask("whether a sketch is open", false, () => model.SketchManager.ActiveSketch != null);
                        // One that is open by now is COAL's own, left by a call that failed: that is no click of theirs.
                        bool was = IsInSketch();
                        await tell(i);
                        // The designer can click elsewhere meanwhile: what is made next has to be made in this part, and in no sketch of theirs.
                        if (Windows.IsGone(model) || !comfort.Ask("which window is in front", true, () => Windows.IsInFront(app, model) || Windows.BringForward(app, model))) throw Closed();
                        if (!was && IsInSketch())
                            throw new StoppedException("a sketch was opened in the new part while COAL was building it. Start it again, and don’t click in SolidWorks until it is done.", isMeant: false);
                    }
                    cad = new SolidWorksCad(app, model, Log, part.Sizes) { Stopped = Stopped };
                    cad.ReadTheBar();
                    var ofOld = cad.Broken();
                    await new PartBuilder(cad, marks: part.Threads.Count == 0, isNew: true).Build(part.Steps, part.Volumes, part.Centres, Next);
                    var broken = cad.Broken(onlySteps: true);
                    if (broken.Count > 0) throw new DesignException($"SolidWorks marks “{broken[0]}” as broken.");
                    // A folder of SolidWorks' own, such as its Equations, is nothing of the part's shape.
                    foreach (var folder in cad.Broken().Except(ofOld)) cad.Note($"SolidWorks marks “{folder}” as broken. The shape of the part is right all the same. Look what it says there before you change a size.");
                    // A thread that would break something is only marked: from here on nothing refuses the part.
                    var threads = new ThreadCutter(cad, part.Ways, threadWay, everyWay);
                    await threads.Make(part.Threads, i => Next(part.Steps.Count + i));
                    // To the last thread it looks like a way that failed.
                    if (Windows.IsGone(model)) throw Closed();
                    threadWay = threads.RightWay;
                    cad.LogEquations();
                    return (model, cad, threads);
                }
            }
            catch (Exception e) when (!(e is StoppedException) && Windows.IsGone(model))
            {
                // Whatever it was that failed, it failed for that.
                Log($"  (the window of the new part is gone: {e})");
                throw Closed();
            }
            catch (Exception e) when (!(e is StoppedException))
            {
                bool isStopped = cad?.WasStopped() == true;
                if (isStopped) Log($"  (SolidWorks was stopped while it made the part again: {e})");
                Close(model);
                if (isStopped) throw new StoppedException(Stopped);
                throw;
            }
            catch
            {
                Close(model);
                throw;
            }
        }

        private static object Facts(SolidWorksCad cad)
        {
            var box = cad.Box() ?? throw new DesignException("The part is empty.");
            return new
            {
                sizeMm = new { x = box.Max.X - box.Min.X, y = box.Max.Y - box.Min.Y, z = box.Max.Z - box.Min.Z },
                volumeMm3 = cad.Volume(),
            };
        }

        public async Task<object> Build(string name, string designId, int proposal, PartToBuild part, Tell tell)
        {
            LogStart($"=== Build “{name}”, proposal {proposal}: {part.Steps.Count} steps, {part.Threads.Count} threads");
            var clock = Stopwatch.StartNew();
            var (model, cad, threads) = await NewFrom(part, i => tell("steps", i, part.Steps.Count + part.Threads.Count));
            // So the part is known again when it is saved to COAL, or asked about; and so are its threads, when something is added to it or it is drawn.
            Remember(model, "COAL design", new[] { designId });
            Remember(model, "COAL proposal", new[] { proposal.ToString() });
            Remember(model, ThreadsOfPart, threads.MadeOf);
            Remember(model, MissingInPart, cad.MissingThreads.Select(t => t.ToString()));
            Show(model);
            Log($"=== Built in {clock.Elapsed.TotalSeconds:0} s");
            // `threads`: those that were really cut. COAL holds the part to what it is with these and no others. `untried`: those that to build it again can't help.
            return new { facts = Facts(cad), notes = cad.Notes(), threads = threads.Cut, untried = threads.Untried };
        }

        /// <summary>The part's own properties that say what its threads are made of, by name in the tree; and which are neither cut nor marked in it, each with where it would start.</summary>
        private const string ThreadsOfPart = "COAL threads", MissingInPart = "COAL threads missing", Between = " | ";
        /// <summary>
        /// Keeps names in a property of the part, each once. As others found, SolidWorks cuts one off after 1023 characters. So
        /// what is too much is left out by whole names: of what a thread is made of, one that isn't there counts as the
        /// designer's own, and is looked at more closely; and of threads that are missing it keeps the first thirty or so.
        /// </summary>
        private void Remember(IModelDoc2 part, string property, IEnumerable<string> names)
        {
            const int Most = 1000;
            int length = 0;
            var text = string.Join(Between, names.Distinct().TakeWhile(n => (length += n.Length + Between.Length) <= Most));
            if (text == "" && !(Remembered(part, property)?.Count > 0)) return;
            comfort.Do("what COAL knows a part by later, kept in it", () => part.Extension.CustomPropertyManager[""].Add3(property, (int)swCustomInfoType_e.swCustomInfoText, text, (int)swCustomPropertyAddOption_e.swCustomPropertyReplaceValue));
        }

        /// <summary>Null when it can't be read.</summary>
        private IReadOnlyList<string>? Remembered(IModelDoc2 part, string property) => comfort.Ask<IReadOnlyList<string>?>("what COAL knows a part by, as the part has kept it", null, () =>
        {
            part.Extension.CustomPropertyManager[""].Get6(property, false, out _, out string kept, out _, out _);
            return (kept ?? "").Split(new[] { Between }, StringSplitOptions.RemoveEmptyEntries);
        });

        /// <summary>A number of an open part that can be set: a dimension, or one of the sizes COAL gave the part.</summary>
        private sealed class Number
        {
            public readonly string Name;
            /// <summary>In the units its own `set` takes.</summary>
            public readonly double Was;
            private readonly Func<double, bool> set;
            private readonly Func<double, double> own;

            public Number(string name, double was, Func<double, bool> set, Func<double, double> own)
            {
                Name = name; Was = was; this.set = set; this.own = own;
            }

            /// <summary>`to` in COAL's units: millimetres, degrees or a count.</summary>
            public void Set(double to)
            {
                if (!set(own(to))) throw new DesignException($"SolidWorks did not take {to} for {Name}.");
            }

            /// <summary>Whether SolidWorks took it back.</summary>
            public bool Back() => set(Was);
            /// <summary>What it was, as the designer knows it.</summary>
            public override string ToString() => FormattableString.Invariant($"“{Name}” back to {Was / own(1):0.####}");
        }

        private static Number Find(IModelDoc2 model, string name)
        {
            if (!name.Contains("@"))
            {
                var size = SizeLinks.Of(model).FirstOrDefault(s => s.Name == name);
                if (size.Name == null) throw new DesignException($"The part has no size called {name}.");
                return new Number(name, size.Value, to => SizeLinks.Set(model, name, to), to => to);
            }
            // By SolidWorks' own help it may find none by its name when one of three signs is in that of the feature, as in “Hole 3.5”. So then it is looked for as it was read for the list.
            var found = (IDimension?)model.Parameter(name) ?? PartReader.NumbersOf(model).Where(n => n.Name == name).Select(n => n.Is).FirstOrDefault() ?? throw new DesignException($"The part has no size called {name}.");
            var type = (swDimensionParamType_e)found.GetType();
            return new Number(name, found.SystemValue,
                to => found.SetSystemValue3(to, (int)swSetValueInConfiguration_e.swSetValue_InThisConfiguration, null) == (int)swSetValueReturnStatus_e.swSetValue_Successful,
                to => type == swDimensionParamType_e.swDimensionParamTypeDoubleAngular ? to * Math.PI / 180
                    : type == swDimensionParamType_e.swDimensionParamTypeInteger ? to
                    : to / 1000);
        }

        public object Change(IReadOnlyList<Step> steps, IReadOnlyList<DimensionChange> dimensions)
        {
            var model = OpenPartOrRefuse();
            LogStart($"=== Change “{model.GetTitle()}”: {steps.Count} steps, {dimensions.Count} sizes");
            var cad = new SolidWorksCad(app, model, Log);
            cad.ReadTheBar();
            var broken = new HashSet<string>(cad.Broken());
            // All of them must be there before the first one is touched.
            var sizes = dimensions.Select(d => Find(model, d.Dimension)).ToList();
            var (threads, missing, tree) = (Remembered(model, ThreadsOfPart) ?? Array.Empty<string>(), Remembered(model, MissingInPart), cad.Tree());
            IReadOnlyList<object> made = Array.Empty<object>();
            try
            {
                using (new Unasked(app, model, comfort))
                {
                    made = new PartBuilder(cad).Build(steps, null, null, i => { cad.GoTo(steps[i], threads); return Task.CompletedTask; }).GetAwaiter().GetResult();
                    cad.GoOn();
                    for (int i = 0; i < sizes.Count; i++) sizes[i].Set(dimensions[i].To);
                    cad.Rebuild(all: true);
                }
                var spoilt = cad.Broken().FirstOrDefault(b => !broken.Contains(b));
                if (spoilt != null) throw new DesignException($"it breaks “{spoilt}”, a later step of this part. Everything was taken back.");
                // Where nobody can say what stands there by now it stays as it is.
                if (missing != null) Remember(model, MissingInPart, missing.Concat(cad.MissingThreads.Select(t => t.ToString())));
            }
            catch (Exception e)
            {
                bool isStopped = e is StoppedException || cad.WasStopped();
                // Half of a step too, which is in nobody's list of what was made.
                string left = string.Concat(Restore(model, cad, sizes, () => cad.BackTo(tree)).Select(words => " " + words));
                if (isStopped) throw new StoppedException(cad.Stopped + left);
                if (e is DesignException && left != "") throw new DesignException(e.Message + left);
                if (left != "") e.Data[DesignException.Stayed] = left;
                throw;
            }
            last = (model, cad, made, sizes, missing);
            Log("=== Changed");
            return new { steps = steps.Count + dimensions.Count, notes = cad.Notes() };
        }

        /// <summary>Answers what stayed though it was to be taken back, in words for the designer: the sizes, and the features.</summary>
        private IReadOnlyList<string> Restore(IModelDoc2 model, SolidWorksCad cad, IReadOnlyList<Number> sizes, Action takeAway)
        {
            var stayed = new List<string>();
            using (new Unasked(app, model, comfort))
                cad.TakeBack(() =>
                {
                    // One that fails keeps nothing else from going back.
                    stayed.AddRange(sizes.Where(size => !comfort.Ask("taking a size back", false, size.Back)).Select(size => size.ToString()));
                    takeAway();
                });
            var left = new List<string>();
            if (stayed.Count > 0) left.Add($"SolidWorks did not take {string.Join(", ", stayed)}. Change {(stayed.Count == 1 ? "it" : "them")} by hand.");
            if (cad.Left() is string features) left.Add(features);
            return left;
        }

        public object Undo()
        {
            if (!last.HasValue || Windows.IsGone(last.Value.Model)) throw new DesignException("There is nothing of COAL's to take back.");
            var (model, cad, made, sizes, missing) = last.Value;
            if (!ReferenceEquals(Active(), model) && Active()?.GetTitle() != model.GetTitle())
                throw new DesignException($"Go back to “{model.GetTitle()}” first.");
            // The designer may have moved it since.
            cad.ReadTheBar();
            // One by one: what they made since is theirs, and stays.
            var left = Restore(model, cad, sizes, () => { foreach (var one in made.Reverse()) cad.Remove(one); });
            if (missing != null) Remember(model, MissingInPart, missing);
            last = null;
            if (left.Count > 0) throw new DesignException(string.Join(" ", left));
            Log("=== Taken back");
            return new { steps = made.Count + sizes.Count };
        }

        /// <summary>Of a folder full of them the log of the self-test has only the first.</summary>
        private const int MostSheets = 8;

        public async Task<object> SelfTest(IReadOnlyList<TestPart> parts, IReadOnlyList<(string Key, string Of, DrawingPlan Plan)> drawings, Tell tell)
        {
            LogStart($"{Files.SelfTestStarts} {parts.Count} parts on SolidWorks {Revision()}, with COAL {Version}");
            var results = new List<object>();
            var threads = new List<string>();
            int done = 0;
            // What it is at, by its key; and whether it goes no further than that.
            string at = "";
            bool stopped = false;
            // Only a part with a file can be drawn: that one is saved here, and thrown away after.
            var (folder, kept) = (Outbox(), $"{DateTime.Now:yyyy-MM-dd HH.mm}");
            string? log = null;
            // Beside the parts that are kept: one folder is then all there is to send. It is written again when there is more to tell.
            string? KeepLog()
            {
                try
                {
                    log ??= Files.Free(Path.Combine(Files.DesignFolder("Self-test", kept), "log.txt"));
                    File.WriteAllText(log, Files.LogEnd());
                    return Path.GetDirectoryName(log);
                }
                catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
                {
                    Log($"  (no log was kept beside the parts: {e.Message})");
                    return null;
                }
            }
            try
            {
                foreach (var part in parts)
                {
                    at = part.Key;
                    try
                    {
                        // Each step tells the page that it is still at it: with every way of a thread one part can take minutes.
                        var (model, cad, cutter) = await NewFrom(part.Part, _ => tell("parts", done, parts.Count), part.EveryWay);
                        // What the table at the end says of it, whatever fails from here on.
                        var seen = cutter.Table.ToList();
                        try
                        {
                            // Which numbers SolidWorks shows of a feature every part can tell.
                            var numbers = cad.Numbers();
                            if (seen.Count > 0) seen.AddRange(numbers.Concat(cad.Report()));
                            else foreach (var line in numbers) Log("  " + line);
                            if (part.EveryWay) seen.Add(KeepFiles(model, kept, part.Name));
                            var facts = Facts(cad);
                            var changes = new List<(string Size, string Wrong, double Volume, string Words)>();
                            foreach (var change in part.Changes)
                            {
                                changes.Add(Changed(model, cad, part.Part, change));
                                seen.Add(changes.Last().Words);
                            }
                            results.Add(new
                            {
                                key = part.Key,
                                facts = (object?)facts,
                                error = (string?)null,
                                notes = cad.Notes(),
                                threads = cutter.Cut,
                                changes = changes.Select(c => new { size = c.Size, wrong = c.Wrong, volume = c.Volume }).ToList(),
                            });
                            foreach (var (key, _, plan) in drawings.Where(d => d.Of == part.Key))
                            {
                                at = key;
                                results.Add(await TestDrawing(model, key, plan, folder));
                            }
                        }
                        // Also when Esc stops its drawing: its file is thrown away below.
                        finally
                        {
                            if (seen.Count > 0) threads.Add($"“{part.Name}”\n  {string.Join("\n  ", seen)}");
                            Close(model);
                        }
                        Log($"“{part.Name}” is built");
                    }
                    catch (Exception e) when (!(e is StoppedException))
                    {
                        Log($"“{part.Name}” failed: {e}");
                        results.Add(Failed(part.Key, e));
                    }
                    done++;
                }
                // How the company's own sheets are made is no part of the test, but the log says it.
                foreach (var (name, _, _) in comfort.Ask<IReadOnlyList<(string, string, string)>>("the company’s own sheets", Array.Empty<(string, string, string)>(), () => AddIn.Sheets.All(app, comfort)).Take(MostSheets))
                {
                    try { AddIn.Sheets.Read(app, Log, comfort, name, inFull: true); }
                    catch (Exception e) { Log($"The sheet “{name}” was not read: {e.Message}"); }
                }
            }
            catch (StoppedException e)
            {
                // What it has by now is told all the same: it took minutes on this computer, and is what we wait for.
                stopped = true;
                Log($"The self-test is stopped at “{at}”: {e.Message}");
                // After Esc they know why. What they did without meaning to stop it they read there.
                if (!e.IsMeant) results.Add(Failed(at, e));
            }
            finally
            {
                // Together, also when Esc stopped it: this is what the test is pressed for, and what is copied last is read first. So it comes before anything that can still fail.
                if (threads.Count > 0) Log($"=== Threads on SolidWorks {Revision()}\n{string.Join("\n", threads)}");
                KeepLog();
                Files.Drop(folder);
            }
            if (stopped) return new { results, kept = KeepLog(), stopped };
            TryLock();
            return new { results, kept = KeepLog() };
        }

        /// <summary>
        /// Whether SolidWorks still does what COAL asks while a window is locked: then a part could be built with the
        /// designer's clicks kept out of it. Its help doesn't say, so it is tried on a part of its own, after all the
        /// rest is done and logged. Whatever comes of it is no fault: only the log tells it.
        /// </summary>
        private void TryLock()
        {
            void Try(Action what)
            {
                try { what(); }
                catch (Exception e) { Log($"  (with a locked window: {e})"); }
            }
            IModelDoc2? model = null;
            string said = "it is not made";
            Try(() =>
            {
                model = Blank.Part(app, Log, comfort);
                using (new Unasked(app, model, comfort))
                {
                    var cad = new SolidWorksCad(app, model, Log);
                    model.Lock();
                    try
                    {
                        if (cad.Pull(new Drawing(PlaneInfo.XY, 0, new[] { new[] { Design.Piece.Circle(default, 10) } }), 5, false, "Step in a locked window") != null)
                            said = $"it is made, {cad.Volume():0.#} mm3";
                    }
                    finally { model.UnLock(); }
                }
            });
            Try(() => { if (model != null) Windows.Close(app, model); });
            Log($"While its window is locked SolidWorks is asked for a step: {said}");
        }

        /// <summary>
        /// Changes one size of a finished part, as a designer would in Equations, and holds the part to COAL's own build
        /// of it with that size; then changes it back. The margin is that of COAL's last comparison (`buildDifferences`).
        /// And its middle has to be where COAL's is: a thread that stays behind on a longer shaft takes just as much there.
        /// </summary>
        private (string Size, string Wrong, double Volume, string Words) Changed(IModelDoc2 model, SolidWorksCad cad, PartToBuild part, SizeChange change)
        {
            // On the disk before it is made: should SolidWorks stand still at it, the log says at what.
            Log($"  “{change.Size}” is changed to {change.To}…");
            string wrong;
            double volume = 0, seconds = 0;
            P3 off = default;
            using (new Unasked(app, model, comfort))
            {
                try
                {
                    var (size, clock, before) = (Find(model, change.Size), Stopwatch.StartNew(), cad.Condition());
                    try
                    {
                        size.Set(change.To);
                        cad.Rebuild(all: true);
                        var now = cad.Condition();
                        (volume, seconds) = (now.Material.Volume, clock.Elapsed.TotalSeconds);
                        off = new P3(now.Material.Middle.X - change.Middle[0], now.Material.Middle.Y - change.Middle[1], now.Material.Middle.Z - change.Middle[2]);
                        double allowed = 0.001 * change.VolumeMm3 + 0.005 * part.Threads.Sum(t => t.Takes);
                        // How far that would move the middle, were all of it at the end of the part ⚠.
                        double beside = cad.Box() is (P3 min, P3 max) ? allowed * min.DistanceTo(max) / 2 / change.VolumeMm3 : 0;
                        wrong = now.Broken.Count > 0 ? $"SolidWorks marks {string.Join(", ", now.Broken.Select(b => $"“{b}”"))} as broken"
                            : now.Pieces > before.Pieces ? $"it is in {now.Pieces} pieces"
                            : Math.Abs(volume - change.VolumeMm3) > allowed ? $"it holds {volume:0.##} mm³, and COAL’s {change.VolumeMm3:0.##}"
                            : off.DistanceTo(default) > Math.Max(Winding.Near, beside) ? $"something of it is in the wrong place: its middle is {off.DistanceTo(default):0.###} mm from where COAL’s is"
                            : "";
                    }
                    finally
                    {
                        // What is changed after it would be held to a part that is another one.
                        if (!size.Back()) Log($"  (SolidWorks did not take {size}: whatever is changed from here on in this part comes out wrong)");
                        cad.Rebuild(all: true);
                    }
                }
                catch (Exception e) when (!(e is StoppedException))
                {
                    wrong = DesignException.InWords(e);
                    if (!(e is DesignException)) Log($"  (“{change.Size}” was changed: {e})");
                }
            }
            return (change.Size, wrong, volume, $"“{change.Size}” changed to {change.To}: {(wrong == "" ? "right" : wrong)}; {volume:0.###} mm3 of {change.VolumeMm3:0.###}, its middle off by {off}, {seconds:0.0} s; put back {cad.Volume():0.###} mm3");
        }

        /// <summary>
        /// A part whose threads were cut in every way stays on this computer as a STEP file and as a picture: how
        /// SolidWorks writes a face that winds, and how a thread ends, only they show.
        /// </summary>
        private string KeepFiles(IModelDoc2 model, string test, string name)
        {
            try
            {
                var folder = Files.DesignFolder("Self-test", test);
                var (path, clock) = (Files.Free(Path.Combine(folder, SafeNames.Folder(name) + ".STEP")), Stopwatch.StartNew());
                Save(model, path, true);
                double seconds = clock.Elapsed.TotalSeconds;
                Show(model);
                Save(model, Path.ChangeExtension(path, ".png"), true);
                return $"kept as {path}, {new FileInfo(path).Length / 1e6:0.0} MB in {seconds:0.0} s, and as a picture beside it";
            }
            catch (Exception e) { return $"no file of it was kept: {e.Message}"; }
        }

        private static object Failed(string key, Exception e) => new
        {
            key,
            facts = (object?)null,
            error = (string?)DesignException.InWords(e),
            notes = (IReadOnlyList<string>)Array.Empty<string>(),
        };

        /// <summary>The drawing of one of the self-test's parts, with every way of each size tried: the log then says what this SolidWorks takes.</summary>
        private async Task<object> TestDrawing(IModelDoc2 part, string key, DrawingPlan plan, string folder)
        {
            try
            {
                Save(part, Path.Combine(folder, $"COAL self-test {SafeNames.Folder(key)}.SLDPRT"), false);
                var (drawing, sizes, notes) = await new Drafter(app, part, plan, Log, comfort, everyWay: true).Make();
                Close(drawing);
                return new { key, facts = (object?)null, error = (string?)null, notes };
            }
            catch (Exception e) when (!(e is StoppedException))
            {
                Log($"The drawing failed: {e}");
                return Failed(key, e);
            }
        }

        // Drawings

        /// <summary>What tells a part from itself as it was before: SolidWorks counts every change that needs a rebuild.</summary>
        private static string Stamp(IModelDoc2 part) => $"{part.GetPathName()}|{part.GetTitle()}|{part.GetFeatureCount()}|{part.GetUpdateStamp()}";

        /// <summary>
        /// The open part as a STEP file, for the page to send. Nothing of the designer's is saved or changed. `known`:
        /// what it was when the page read it last; when it is still that, nothing is made again.
        /// </summary>
        public object Shape(string? known)
        {
            var part = PartInFrontOrRefuse();
            var stamp = Stamp(part);
            if (known == stamp && IsAsLookedAt(part)) return new { same = true };
            var step = Path.Combine(Outbox(), SafeNames.Folder(Path.GetFileNameWithoutExtension(part.GetTitle())) + ".STEP");
            InFront(part, () => Save(part, step, true));
            looked = new SolidWorksCad(app, part, Log).Material();
            var key = Keep(step);
            double[] Place(P3 p) => new[] { p.X, p.Y, p.Z };
            var kept = Remembered(part, MissingInPart);
            var missing = (kept ?? Array.Empty<string>()).Select(MissingThread.Read).Select(t => new { name = t.Name, middle = t.Edge is (P3 at, _) ? Place(at) : null, radius = t.Edge?.Radius }).ToList();
            // Where nobody can say which threads are missing it is as with a mark that can't be read: the drawing says that there may be some.
            return new { key, name = Path.GetFileName(step), size = new FileInfo(step).Length, threads = kept == null ? (object)true : Threads(part), missing, stamp };
        }

        /// <summary>How many threads COAL takes, and how long the name of one may be (`shape` in shared/src/design/bridge.ts). A mark that also says how much stays plain has the longest.</summary>
        private const int MostThreads = 200, LongestName = 80;

        /// <summary>
        /// The threads marked on a part, by their names and where each starts; `true` when there is one that can't be read, or
        /// more than COAL takes: a drawing then says that they are missing.
        /// </summary>
        private object Threads(IModelDoc2 part)
        {
            var found = new List<(string Name, P3 Middle, double Radius, double? Long)>();
            foreach (var feature in SolidWorksCad.AllOf(part, comfort).Where(f => f.GetTypeName2() == "CosmeticThread").ToList())
            {
                try
                {
                    // A copy can have a mark of its own beside the one that came along with the first.
                    foreach (var one in Marked(part, feature))
                        if (!found.Any(f => f.Name == one.Name && f.Middle.DistanceTo(one.Middle) < 1e-3)) found.Add(one);
                }
                catch (Exception e)
                {
                    Log($"  (the thread {feature.Name} could not be read: {e})");
                    return true;
                }
            }
            if (found.Count > 0) Log($"  (threads marked: {string.Join(", ", found.GroupBy(f => f.Name).Select(g => $"{g.Count()} times {g.Key}"))})");
            if (found.Count > MostThreads) return true;
            return found.Select(f => new { name = f.Name, middle = new[] { f.Middle.X, f.Middle.Y, f.Middle.Z }, radius = f.Radius, @long = f.Long }).ToList();
        }

        /// <summary>
        /// A mark, and what came of it where the hole it is in is repeated: SolidWorks takes it along with the pattern. Its tree
        /// shows only the first, which tells how each of the others is moved from there.
        /// </summary>
        private IReadOnlyList<(string Name, P3 Middle, double Radius, double? Long)> Marked(IModelDoc2 part, IFeature feature)
        {
            if (!(feature.GetDefinition() is ICosmeticThreadFeatureData thread) || !thread.AccessSelections(part, null)) throw new DesignException("SolidWorks does not open it");
            try
            {
                var edge = SolidWorksCad.Edge(thread.Edge as IEdge ?? throw new DesignException("SolidWorks tells no edge of it"));
                string name = (thread.ThreadCallout ?? "").Trim();
                if (name == "") name = (thread.Size ?? "").Trim();
                // One that the designer marked by hand, with no standard and no words. By SolidWorks' own help the mark tells how wide a thread on a
                // shaft is at its bottom, and one in a hole outside: there it is the edge, and here the mark, that is as wide as the thread.
                if (name == "") name = FormattableString.Invariant($"M{Math.Max(thread.Diameter * 1000, edge.Diameter):0.##}");
                if (name.Length > LongestName) name = name.Substring(0, LongestName);
                double? @long = thread.ApplyThread == (int)swCosmeticThreadType_e.swApplyCosmeticThread_Blind ? thread.BlindDepth * 1000 : (double?)null;
                var moves = (thread.PatternedTransforms as object[] ?? Array.Empty<object>()).OfType<IMathTransform>();
                return moves.Select(m => SolidWorksCad.Moved(app, edge.Middle, m)).Prepend(edge.Middle).Select(at => (name, at, edge.Diameter / 2, @long)).ToList();
            }
            finally { thread.ReleaseSelectionAccess(); }
        }

        public object Sheets() => new { sheets = AddIn.Sheets.All(app, comfort).Select(s => new { name = s.Name, changed = s.Changed }) };

        public object Sheet(string name) => AddIn.Sheets.Read(app, Log, comfort, name);

        public async Task<object> Draw(string project, string design, DrawingPlan plan, Tell tell)
        {
            var part = PartInFrontOrRefuse();
            Begin();
            if (!IsAsLookedAt(part)) throw new DesignException("The part has changed since COAL looked at it. Press Make drawing again.");
            // SolidWorks draws only what has a file.
            if (string.IsNullOrEmpty(part.GetPathName())) SaveNew(part, project, design);
            var (_, sizes, notes) = await new Drafter(app, part, plan, Log, comfort, tell: tell).Make();
            return new { sizes, notes };
        }

        /// <summary>
        /// SolidWorks is held to its own measure here, and not to COAL's: where rounded edges meet, two
        /// programs can differ on a part that nobody touched.
        /// </summary>
        private bool IsAsLookedAt(IModelDoc2 part)
        {
            if (!(looked is Material was)) return false;
            var now = new SolidWorksCad(app, part, Log).Material();
            return Math.Abs(now.Volume - was.Volume) <= Math.Max(0.01, was.Volume * 2e-5) && now.Middle.DistanceTo(was.Middle) <= 0.01;
        }

        // Files

        private void Save(IModelDoc2 model, string path, bool copy)
        {
            int errors = 0, warnings = 0;
            int options = (int)swSaveAsOptions_e.swSaveAsOptions_Silent | (copy ? (int)swSaveAsOptions_e.swSaveAsOptions_Copy : 0);
            model.ClearSelection2(true);
            bool saved = model.Extension.SaveAs(path, (int)swSaveAsVersion_e.swSaveAsCurrentVersion, options, null, ref errors, ref warnings);
            if (!saved || !File.Exists(path)) throw new DesignException($"the file {Path.GetFileName(path)} was not saved (error {errors}). Try again. If it stays so, please tell us.");
        }

        /// <summary>A part that has no file yet gets one, in COAL's folder on this computer.</summary>
        private string SaveNew(IModelDoc2 part, string project, string design)
        {
            var path = Files.Free(Path.Combine(Files.DesignFolder(project, design), SafeNames.Folder(design) + ".SLDPRT"));
            Save(part, path, false);
            return path;
        }

        /// <summary>A folder of its own for files on their way to COAL.</summary>
        private static string Outbox()
        {
            var folder = Path.Combine(Path.GetTempPath(), "COAL", Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(folder);
            return folder;
        }

        /// <summary>Remembers a file by a key: the page can ask for no other.</summary>
        private string Keep(string path)
        {
            var key = Guid.NewGuid().ToString("N");
            collected[key] = path;
            return key;
        }

        private static void SaveAgain(IModelDoc2 model, string what)
        {
            int errors = 0, warnings = 0;
            if (!model.Save3((int)swSaveAsOptions_e.swSaveAsOptions_Silent, ref errors, ref warnings))
                throw new DesignException($"the {what} could not be saved (error {errors}). Is it read-only?");
        }

        public object Collect(string project, string design)
        {
            var part = PartInFrontOrRefuse();
            string path = part.GetPathName();
            if (string.IsNullOrEmpty(path)) path = SaveNew(part, project, design);
            else SaveAgain(part, "part");

            // Copies are sent, made beside each other in a folder of their own: SolidWorks holds the part itself open.
            var outbox = Outbox();
            var name = Path.GetFileNameWithoutExtension(path);
            var native = Path.Combine(outbox, name + ".SLDPRT");
            File.Copy(path, native);
            var step = Path.Combine(outbox, name + ".STEP");
            var files = new List<(string Role, string Path)> { ("native", native), ("step", step) };
            InFront(part, () =>
            {
                Save(part, step, true);
                try
                {
                    var picture = Path.Combine(outbox, name + ".png");
                    Save(part, picture, true);
                    files.Add(("picture", picture));
                }
                catch (DesignException e)
                {
                    // A version without a picture is still the version.
                    Log($"No picture: {e.Message}");
                }
            });
            files.AddRange(DrawingsOf(part, outbox));
            Log($"=== Collected {files.Count} files of “{name}”");
            return new
            {
                files = files.Select(f => new { key = Keep(f.Path), role = f.Role, name = Path.GetFileName(f.Path), size = new FileInfo(f.Path).Length }).ToList(),
            };
        }

        /// <summary>
        /// The part's drawings, each as SolidWorks' own file and as a PDF: those that are open, or the one
        /// that lies beside the part. A drawing that has no file yet gets one there.
        /// </summary>
        private IEnumerable<(string Role, string Path)> DrawingsOf(IModelDoc2 part, string outbox)
        {
            var open = Drawings.Of(app, part);
            IModelDoc2? opened = null;
            if (open.Count == 0 && Drawings.Beside(part) is string beside)
            {
                int errors = 0, warnings = 0;
                opened = app.OpenDoc6(beside, (int)swDocumentTypes_e.swDocDRAWING, (int)(swOpenDocOptions_e.swOpenDocOptions_Silent | swOpenDocOptions_e.swOpenDocOptions_ReadOnly), "", ref errors, ref warnings);
                if (opened == null) throw new DesignException($"the drawing {Path.GetFileName(beside)} could not be opened (error {errors}). Open it yourself, and save again.");
                open = new[] { opened };
            }
            var files = new List<(string, string)>();
            foreach (var drawing in open)
            {
                string path = drawing.GetPathName();
                if (string.IsNullOrEmpty(path)) Save(drawing, path = Files.Free(Path.ChangeExtension(part.GetPathName(), ".SLDDRW")), false);
                else if (drawing != opened) SaveAgain(drawing, "drawing");
                var native = Files.Free(Path.Combine(outbox, Path.GetFileName(path)));
                File.Copy(path, native);
                var pdf = Files.Free(Path.Combine(outbox, Path.GetFileNameWithoutExtension(path) + ".pdf"));
                InFront(drawing, () => Save(drawing, pdf, true));
                files.Add(("native", native));
                files.Add(("drawing", pdf));
            }
            if (opened != null)
            {
                Close(opened);
                comfort.Do("the part’s window in front again", () => Windows.BringForward(app, part));
            }
            return files;
        }

        private string Prepared(string key) =>
            collected.TryGetValue(key, out var path) ? path : throw new DesignException("that file is not ready any more. Press the button again.");

        private void Forget(string key)
        {
            Files.Drop(collected[key]);
            collected.Remove(key);
        }

        /// <summary>
        /// A piece of a prepared file, from this byte on. The page puts them together and sends the file to
        /// COAL itself: it reaches COAL, or it wouldn't be here, whatever stands between this computer and the
        /// internet. After the last piece the file is gone.
        /// </summary>
        public object Piece(string key, long from)
        {
            var bytes = new byte[PieceBytes];
            int got = 0;
            bool end;
            using (var file = File.OpenRead(Prepared(key)))
            {
                file.Position = Math.Max(0, Math.Min(from, file.Length));
                for (int n; got < bytes.Length && (n = file.Read(bytes, got, bytes.Length - got)) > 0;) got += n;
                end = file.Position >= file.Length;
            }
            if (end) Forget(key);
            return new { data = Convert.ToBase64String(bytes, 0, got), end };
        }

        /// <summary>The other way round: a file of a version that the page fetched, piece after piece. `Open` takes it by the key this gives.</summary>
        public object Give(string? key, string data)
        {
            key ??= Keep(Path.Combine(Outbox(), "file"));
            using (var file = new FileStream(Prepared(key), FileMode.Append, FileAccess.Write))
            {
                var bytes = Convert.FromBase64String(data);
                if (file.Position + bytes.Length > MostBytes) throw new DesignException("that file is too large.");
                file.Write(bytes, 0, bytes.Length);
            }
            return new { key };
        }

        public async Task<object> Upload(string key, Uri url, IReadOnlyDictionary<string, string> headers)
        {
            using (var file = File.OpenRead(Prepared(key)))
            using (var body = new StreamContent(file))
            using (var request = new HttpRequestMessage(HttpMethod.Put, url) { Content = body })
            {
                body.Headers.ContentLength = file.Length;
                foreach (var h in headers)
                {
                    if (h.Key.Equals("content-length", StringComparison.OrdinalIgnoreCase)) continue;
                    if (!request.Headers.TryAddWithoutValidation(h.Key, h.Value)) body.Headers.TryAddWithoutValidation(h.Key, h.Value);
                }
                using (var answer = await Reached(() => Web.SendAsync(request)))
                    if (!answer.IsSuccessStatusCode) throw new DesignException($"the file could not be sent ({(int)answer.StatusCode}).");
            }
            Forget(key);
            return new { };
        }

        public async Task<object> Open(string project, string design, int version, IReadOnlyList<VersionFile> files)
        {
            // A folder of its own each time: what the designer has in another may hold work, and a
            // drawing looks for its part by name, beside itself.
            var folder = Files.FreeFolder(Path.Combine(Files.DesignFolder(project, design), $"version {version}"));
            string? part = null;
            var drawings = new List<string>();
            foreach (var file in files)
            {
                var path = Path.Combine(folder, SafeNames.PartFile(file.Name));
                if (file.Key != null)
                {
                    File.Move(Prepared(file.Key), path);
                    collected.Remove(file.Key);
                }
                else await Reached(async () =>
                {
                    using (var from = await Web.GetStreamAsync(file.Url))
                    using (var to = File.Create(path)) await from.CopyToAsync(to);
                    return true;
                });
                if (path.EndsWith(".slddrw", StringComparison.OrdinalIgnoreCase)) drawings.Add(path);
                else part ??= path;
            }
            if (part == null) throw new DesignException("this version holds no SolidWorks file.");
            var model = OpenFile(part, swDocumentTypes_e.swDocPART, folder);
            foreach (var drawing in drawings)
            {
                PointAt(drawing, part);
                OpenFile(drawing, swDocumentTypes_e.swDocDRAWING, folder);
            }
            // The part in front: it is what the panel talks about.
            if (drawings.Count > 0) comfort.Do("the part’s window in front of its drawing", () => Windows.BringForward(app, model));
            Log($"=== Opened version {version} from {folder}");
            return new { folder };
        }

        private IModelDoc2 OpenFile(string path, swDocumentTypes_e kind, string folder)
        {
            int errors = 0, warnings = 0;
            if (app.OpenDoc6(path, (int)kind, (int)swOpenDocOptions_e.swOpenDocOptions_Silent, "", ref errors, ref warnings) is IModelDoc2 model) return model;
            throw new DesignException((errors & (int)swFileLoadError_e.swFileWithSameTitleAlreadyOpen) != 0
                ? $"{Path.GetFileName(path)} is already open from another folder. Close it, and open this version again."
                : $"the file could not be opened (error {errors}). Open it yourself: it is in {folder}.");
        }

        /// <summary>A drawing remembers where its part was when it was saved. Here it is told where that part is now.</summary>
        private void PointAt(string drawing, string part)
        {
            var known = (app.GetDocumentDependencies2(drawing, false, false, false) as object[] ?? Array.Empty<object>()).OfType<string>();
            foreach (var was in known.Where(k => k.EndsWith(".sldprt", StringComparison.OrdinalIgnoreCase) && Path.IsPathRooted(k)).Distinct().ToList())
                if (!app.ReplaceReferencedDocument(drawing, was, part)) Log($"  ({Path.GetFileName(drawing)} still points at {was})");
        }

        public object LogText() => new { text = Files.LogEnd() };
    }
}
