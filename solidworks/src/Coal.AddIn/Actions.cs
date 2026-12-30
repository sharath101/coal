using System;
using System.Collections.Generic;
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
        /// <summary>The last change to an open part, to take back at once.</summary>
        private (IModelDoc2 Model, SolidWorksCad Cad, IReadOnlyList<object> Made, IReadOnlyList<Number> Sizes)? last;
        /// <summary>The part COAL was last given to read, as SolidWorks measured it then.</summary>
        private Material? looked;
        /// <summary>The files on their way to COAL, or from there: `Piece` and `Upload` give these and no others.</summary>
        private readonly Dictionary<string, string> collected = new Dictionary<string, string>();

        public Actions(ISldWorks app) => this.app = app;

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

        public object Hello() => new
        {
            bridge = Bridge.Version,
            addIn = typeof(Actions).Assembly.GetName().Version.ToString(3),
            solidworks = app.RevisionNumber(),
        };

        private IModelDoc2? Active() => app.ActiveDoc as IModelDoc2;

        private IModelDoc2 OpenPartOrRefuse()
        {
            var model = Active() ?? throw new DesignException("No part is open.");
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
            finally { if (!there && before != null) Windows.BringForward(app, before); }
        }

        public object OpenPart()
        {
            var part = PartInFront();
            return new { part = part != null ? PartReader.Read(app, part) : null };
        }

        // Building

        /// <summary>Builds steps in a new part. A part that comes out wrong is closed and never saved.</summary>
        private (IModelDoc2 Model, SolidWorksCad Cad) NewFrom(PartToBuild part)
        {
            var model = Blank.Part(app, Log);
            try
            {
                var cad = new SolidWorksCad(app, model, Log, part.Sizes);
                new PartBuilder(cad).Build(part.Steps, part.Volumes, part.Centres);
                var broken = cad.Broken();
                if (broken.Count > 0) throw new DesignException($"SolidWorks marks “{broken[0]}” as broken.");
                return (model, cad);
            }
            catch
            {
                app.CloseDoc(model.GetTitle());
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

        public object Build(string name, string designId, int proposal, PartToBuild part)
        {
            Log($"=== Build “{name}”, proposal {proposal}: {part.Steps.Count} steps");
            var (model, cad) = NewFrom(part);
            // So the part is known again when it is saved to COAL, or asked about.
            var facts = model.Extension.CustomPropertyManager[""];
            foreach (var (key, value) in new[] { ("COAL design", designId), ("COAL proposal", proposal.ToString()) })
                facts.Add3(key, (int)swCustomInfoType_e.swCustomInfoText, value, (int)swCustomPropertyAddOption_e.swCustomPropertyReplaceValue);
            model.ShowNamedView2("*Isometric", (int)swStandardViews_e.swIsometricView);
            model.ViewZoomtofit2();
            Log("=== Built");
            return new { facts = Facts(cad), notes = cad.Notes() };
        }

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

            public void Back() => set(Was);
        }

        private static Number Find(IModelDoc2 model, string name)
        {
            if (!name.Contains("@"))
            {
                var size = SizeLinks.Of(model).FirstOrDefault(s => s.Name == name);
                if (size.Name == null) throw new DesignException($"The part has no size called {name}.");
                return new Number(name, size.Value, to => SizeLinks.Set(model, name, to), to => to);
            }
            var found = (IDimension?)model.Parameter(name) ?? throw new DesignException($"The part has no size called {name}.");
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
            Log($"=== Change “{model.GetTitle()}”: {steps.Count} steps, {dimensions.Count} sizes");
            var cad = new SolidWorksCad(app, model, Log);
            var broken = new HashSet<string>(cad.Broken());
            // All of them must be there before the first one is touched.
            var sizes = dimensions.Select(d => Find(model, d.Dimension)).ToList();
            IReadOnlyList<object> made = Array.Empty<object>();
            try
            {
                made = new PartBuilder(cad).Build(steps, null);
                for (int i = 0; i < sizes.Count; i++) sizes[i].Set(dimensions[i].To);
                model.ForceRebuild3(false);
                var spoilt = cad.Broken().FirstOrDefault(b => !broken.Contains(b));
                if (spoilt != null) throw new DesignException($"it breaks “{spoilt}”, a later step of this part. Everything was taken back.");
            }
            catch
            {
                Restore(model, cad, made, sizes);
                throw;
            }
            last = (model, cad, made, sizes);
            Log("=== Changed");
            return new { steps = steps.Count + dimensions.Count };
        }

        private static void Restore(IModelDoc2 model, SolidWorksCad cad, IReadOnlyList<object> made, IReadOnlyList<Number> sizes)
        {
            foreach (var size in sizes) size.Back();
            foreach (var one in made.Reverse()) cad.Remove(one);
            model.ForceRebuild3(false);
        }

        public object Undo()
        {
            if (!last.HasValue) throw new DesignException("There is nothing of COAL's to take back.");
            var (model, cad, made, sizes) = last.Value;
            if (!ReferenceEquals(Active(), model) && Active()?.GetTitle() != model.GetTitle())
                throw new DesignException($"Go back to “{model.GetTitle()}” first.");
            Restore(model, cad, made, sizes);
            last = null;
            Log("=== Taken back");
            return new { steps = made.Count + sizes.Count };
        }

        /// <summary>Of a folder full of them the log of the self-test has only the first.</summary>
        private const int MostSheets = 8;

        public async Task<object> SelfTest(IReadOnlyList<(string Key, string Name, PartToBuild Part)> parts, IReadOnlyList<(string Key, string Of, DrawingPlan Plan)> drawings)
        {
            Log($"=== Self-test of {parts.Count} parts on SolidWorks {app.RevisionNumber()}");
            var results = new List<object>();
            // Only a part with a file can be drawn: that one is saved here, and thrown away after.
            var folder = Outbox();
            foreach (var part in parts)
            {
                try
                {
                    var (model, cad) = NewFrom(part.Part);
                    results.Add(new { key = part.Key, facts = (object?)Facts(cad), error = (string?)null, notes = cad.Notes() });
                    foreach (var (key, _, plan) in drawings.Where(d => d.Of == part.Key)) results.Add(await TestDrawing(model, key, plan, folder));
                    app.CloseDoc(model.GetTitle());
                    Log($"“{part.Name}” is built");
                }
                catch (Exception e)
                {
                    Log($"“{part.Name}” failed: {e}");
                    results.Add(Failed(part.Key, e));
                }
            }
            try { Directory.Delete(folder, true); }
            catch (IOException e) { Log($"  ({folder} is still there: {e.Message})"); }
            // How the company's own sheets are made is no part of the test, but the log says it.
            foreach (var (name, _, _) in AddIn.Sheets.All(app).Take(MostSheets))
            {
                try { AddIn.Sheets.Read(app, Log, name, inFull: true); }
                catch (Exception e) { Log($"The sheet “{name}” was not read: {e.Message}"); }
            }
            return new { results };
        }

        private static object Failed(string key, Exception e) => new
        {
            key,
            facts = (object?)null,
            error = (string?)(e is DesignException ? e.Message : e.GetType().Name + ": " + e.Message),
            notes = (IReadOnlyList<string>)Array.Empty<string>(),
        };

        /// <summary>The drawing of one of the self-test's parts, with every way of each size tried: the log then says what this SolidWorks takes.</summary>
        private async Task<object> TestDrawing(IModelDoc2 part, string key, DrawingPlan plan, string folder)
        {
            try
            {
                Save(part, Path.Combine(folder, $"COAL self-test {SafeNames.Folder(key)}.SLDPRT"), false);
                var (drawing, sizes, notes) = await new Drafter(app, part, plan, Log, everyWay: true).Make();
                app.CloseDoc(drawing.GetTitle());
                return new { key, facts = (object?)null, error = (string?)null, notes };
            }
            catch (Exception e)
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
            return new { key, name = Path.GetFileName(step), size = new FileInfo(step).Length, threads = Threads(part), stamp };
        }

        /// <summary>The threads marked on a part, by their names and where each starts; `true` when there is one that can't be read.</summary>
        private object Threads(IModelDoc2 part)
        {
            var found = new List<object>();
            foreach (var feature in SolidWorksCad.FeaturesOf(part).SelectMany(ThreadsOf).ToList())
            {
                var thread = feature.GetDefinition() as ICosmeticThreadFeatureData;
                if (thread == null || !thread.AccessSelections(part, null))
                {
                    Log($"  (the thread {feature.Name} could not be read)");
                    return true;
                }
                try
                {
                    if (!(thread.Edge is IEdge on)) return true;
                    var edge = SolidWorksCad.Edge(on);
                    string name = (thread.ThreadCallout ?? "").Trim();
                    if (name == "") name = (thread.Size ?? "").Trim();
                    if (name == "") name = $"M{thread.Diameter * 1000:0.##}";
                    found.Add(new
                    {
                        name = name.Length > 60 ? name.Substring(0, 60) : name,
                        middle = new[] { edge.Middle.X, edge.Middle.Y, edge.Middle.Z },
                        radius = edge.Diameter / 2,
                        @long = thread.ApplyThread == (int)swCosmeticThreadType_e.swApplyCosmeticThread_Blind ? thread.BlindDepth * 1000 : (double?)null,
                    });
                }
                finally { thread.ReleaseSelectionAccess(); }
            }
            return found;
        }

        /// <summary>A thread mark stands by itself, or hangs under the hole or the shaft it is on.</summary>
        private static IEnumerable<IFeature> ThreadsOf(IFeature feature)
        {
            if (feature.GetTypeName2() == "CosmeticThread") yield return feature;
            for (var f = feature.GetFirstSubFeature() as IFeature; f != null; f = f.GetNextSubFeature() as IFeature)
                if (f.GetTypeName2() == "CosmeticThread") yield return f;
        }

        public object Sheets() => new { sheets = AddIn.Sheets.All(app).Select(s => new { name = s.Name, changed = s.Changed }) };

        public object Sheet(string name) => AddIn.Sheets.Read(app, Log, name);

        public async Task<object> Draw(string project, string design, DrawingPlan plan, Tell tell)
        {
            var part = PartInFrontOrRefuse();
            if (!IsAsLookedAt(part)) throw new DesignException("The part has changed since COAL looked at it. Press Make drawing again.");
            // SolidWorks draws only what has a file.
            if (string.IsNullOrEmpty(part.GetPathName())) SaveNew(part, project, design);
            var (_, sizes, notes) = await new Drafter(app, part, plan, Log, tell: tell).Make();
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
            if (!saved || !File.Exists(path)) throw new DesignException($"the file {Path.GetFileName(path)} was not saved (error {errors}).");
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
                app.CloseDoc(opened.GetTitle());
                Windows.BringForward(app, part);
            }
            return files;
        }

        private string Prepared(string key) =>
            collected.TryGetValue(key, out var path) ? path : throw new DesignException("that file is not ready any more. Press the button again.");

        private void Forget(string key)
        {
            File.Delete(collected[key]);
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
            if (drawings.Count > 0) Windows.BringForward(app, model);
            Log($"=== Opened version {version} from {folder}");
            return new { folder };
        }

        private IModelDoc2 OpenFile(string path, swDocumentTypes_e kind, string folder)
        {
            int errors = 0, warnings = 0;
            if (app.OpenDoc6(path, (int)kind, (int)swOpenDocOptions_e.swOpenDocOptions_Silent, "", ref errors, ref warnings) is IModelDoc2 model) return model;
            throw new DesignException((errors & (int)swFileLoadError_e.swFileWithSameTitleAlreadyOpen) != 0
                ? $"{Path.GetFileName(path)} is already open from another folder. Close it, and open this version again."
                : $"the file could not be opened (error {errors}). It is in {folder}.");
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
