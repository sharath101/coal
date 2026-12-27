using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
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
        private static readonly HttpClient Web = new HttpClient { Timeout = TimeSpan.FromMinutes(10) };
        private readonly ISldWorks app;
        /// <summary>The last change to an open part, to take back at once.</summary>
        private (IModelDoc2 Model, SolidWorksCad Cad, IReadOnlyList<object> Made, IReadOnlyList<Number> Sizes)? last;
        /// <summary>What `Collect` prepared: `Upload` sends these files and no others.</summary>
        private readonly Dictionary<string, string> collected = new Dictionary<string, string>();

        public Actions(ISldWorks app) => this.app = app;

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
            if (model.GetType() != (int)swDocumentTypes_e.swDocPART) throw new DesignException("Open the part itself: this works on parts, not on assemblies or drawings yet.");
            return model;
        }

        public object OpenPart()
        {
            var model = Active();
            return new { part = model != null && model.GetType() == (int)swDocumentTypes_e.swDocPART ? PartReader.Read(app, model) : null };
        }

        // Building

        /// <summary>
        /// A blank part to start from. This computer may have no default chosen (the trial's first
        /// failure), so the folders SolidWorks keeps templates in are looked through too.
        /// </summary>
        private IModelDoc2 NewPart()
        {
            string chosen = app.GetUserPreferenceStringValue((int)swUserPreferenceStringValue_e.swDefaultTemplatePart);
            var folders = (app.GetUserPreferenceStringValue((int)swUserPreferenceStringValue_e.swFileLocationsDocumentTemplates) ?? "")
                .Split(';').Concat(Directory.Exists(@"C:\ProgramData\SolidWorks")
                    ? Directory.GetDirectories(@"C:\ProgramData\SolidWorks", "templates", SearchOption.AllDirectories)
                    : Array.Empty<string>());
            var templates = new[] { chosen }.Concat(folders.Where(Directory.Exists).SelectMany(f => Directory.GetFiles(f, "*.prtdot")));
            foreach (var template in templates.Where(t => !string.IsNullOrEmpty(t) && File.Exists(t)).Distinct())
            {
                if (app.NewDocument(template, 0, 0, 0) is IModelDoc2 model)
                {
                    Log($"New part from {template}");
                    return model;
                }
            }
            throw new DesignException("no blank part to start from was found. In SolidWorks: Tools, Options, Default Templates, choose one for parts.");
        }

        /// <summary>Builds steps in a new part. A part that comes out wrong is closed and never saved.</summary>
        private (IModelDoc2 Model, SolidWorksCad Cad) NewFrom(PartToBuild part)
        {
            var model = NewPart();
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

        public object SelfTest(IReadOnlyList<(string Key, string Name, PartToBuild Part)> parts)
        {
            Log($"=== Self-test of {parts.Count} parts on SolidWorks {app.RevisionNumber()}");
            var results = new List<object>();
            foreach (var part in parts)
            {
                try
                {
                    var (model, cad) = NewFrom(part.Part);
                    results.Add(new { key = part.Key, facts = (object?)Facts(cad), error = (string?)null, notes = cad.Notes() });
                    app.CloseDoc(model.GetTitle());
                    Log($"“{part.Name}” is built");
                }
                catch (Exception e)
                {
                    Log($"“{part.Name}” failed: {e}");
                    results.Add(new { key = part.Key, facts = (object?)null, error = (string?)(e is DesignException ? e.Message : e.GetType().Name + ": " + e.Message), notes = (IReadOnlyList<string>)Array.Empty<string>() });
                }
            }
            return new { results };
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

        public object Collect(string project, string design)
        {
            var model = OpenPartOrRefuse();
            var folder = Files.DesignFolder(project, design);
            string path = model.GetPathName();
            if (string.IsNullOrEmpty(path)) Save(model, path = Files.Free(Path.Combine(folder, SafeNames.Folder(design) + ".SLDPRT")), false);
            else
            {
                int errors = 0, warnings = 0;
                if (!model.Save3((int)swSaveAsOptions_e.swSaveAsOptions_Silent, ref errors, ref warnings))
                    throw new DesignException($"the part could not be saved (error {errors}). Is it read-only?");
            }

            // Copies are sent, made beside each other in a folder of their own: SolidWorks holds the part itself open.
            var outbox = Path.Combine(Path.GetTempPath(), "COAL", Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(outbox);
            var name = Path.GetFileNameWithoutExtension(path);
            var native = Path.Combine(outbox, name + ".SLDPRT");
            File.Copy(path, native);
            var step = Path.Combine(outbox, name + ".STEP");
            Save(model, step, true);
            var files = new List<(string Role, string Path)> { ("native", native), ("step", step) };
            try
            {
                var picture = Path.Combine(outbox, name + ".png");
                Save(model, picture, true);
                files.Add(("picture", picture));
            }
            catch (DesignException e)
            {
                // A version without a picture is still the version.
                Log($"No picture: {e.Message}");
            }
            collected.Clear();
            Log($"=== Collected {files.Count} files of “{name}”");
            return new
            {
                files = files.Select(f =>
                {
                    var key = Guid.NewGuid().ToString("N");
                    collected[key] = f.Path;
                    return new { key, role = f.Role, name = Path.GetFileName(f.Path), size = new FileInfo(f.Path).Length };
                }).ToList(),
            };
        }

        public async Task<object> Upload(string key, Uri url, IReadOnlyDictionary<string, string> headers)
        {
            if (!collected.TryGetValue(key, out var path)) throw new DesignException("that file was not prepared. Press Save to COAL again.");
            using (var file = File.OpenRead(path))
            using (var body = new StreamContent(file))
            using (var request = new HttpRequestMessage(HttpMethod.Put, url) { Content = body })
            {
                body.Headers.ContentLength = file.Length;
                foreach (var h in headers)
                {
                    if (h.Key.Equals("content-length", StringComparison.OrdinalIgnoreCase)) continue;
                    if (!request.Headers.TryAddWithoutValidation(h.Key, h.Value)) body.Headers.TryAddWithoutValidation(h.Key, h.Value);
                }
                using (var answer = await Web.SendAsync(request))
                    if (!answer.IsSuccessStatusCode) throw new DesignException($"the file could not be sent ({(int)answer.StatusCode}).");
            }
            File.Delete(path);
            collected.Remove(key);
            return new { };
        }

        public async Task<object> Open(string project, string design, int version, IReadOnlyList<(string Name, Uri Url)> files)
        {
            if (files.Count == 0) throw new DesignException("this version holds no SolidWorks file.");
            var folder = Path.Combine(Files.DesignFolder(project, design), $"version {version}");
            Directory.CreateDirectory(folder);
            string? main = null;
            foreach (var (name, url) in files)
            {
                // A copy of its own each time: what the designer has there may hold work.
                var path = Files.Free(Path.Combine(folder, SafeNames.PartFile(name)));
                using (var from = await Web.GetStreamAsync(url))
                using (var to = File.Create(path)) await from.CopyToAsync(to);
                main ??= path;
            }
            int errors = 0, warnings = 0;
            if (app.OpenDoc6(main, (int)swDocumentTypes_e.swDocPART, (int)swOpenDocOptions_e.swOpenDocOptions_Silent, "", ref errors, ref warnings) == null)
                throw new DesignException($"the file could not be opened (error {errors}). It is in {folder}.");
            Log($"=== Opened version {version} from {folder}");
            return new { folder };
        }

        public object LogText() => new { text = Files.LogEnd() };
    }
}
