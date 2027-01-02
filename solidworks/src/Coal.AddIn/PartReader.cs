using System;
using System.Collections.Generic;
using System.Linq;
using Coal.Design;
using SolidWorks.Interop.sldworks;
using SolidWorks.Interop.swconst;

namespace Coal.AddIn
{
    /// <summary>
    /// What COAL is told of the open part (`OpenPart` in shared/src/design/open-part.ts): its steps,
    /// its sizes and what is selected. Never the file itself.
    /// </summary>
    public static class PartReader
    {
        private const double Metre = 1000;
        private const int MostSteps = 200, MostDimensions = 400, MostSelected = 20;
        private static string Short(string? s) => s == null ? "" : s.Length > 120 ? s.Substring(0, 120) : s;
        private static double[] Mm(double x, double y, double z) =>
            new[] { Math.Round(x * Metre, 4), Math.Round(y * Metre, 4), Math.Round(z * Metre, 4) };

        /// <summary>
        /// The numbers of the part's features that SolidWorks shows, by the names they are told by. One is told by each feature it is
        /// in, as that of a sketch is.
        /// </summary>
        public static IEnumerable<(string Name, IDimension Is)> NumbersOf(IModelDoc2 model) => SolidWorksCad.FeaturesOf(model).SelectMany(NumbersIn);
        private static IEnumerable<(string Name, IDimension Is)> NumbersIn(IFeature f)
        {
            for (var shown = (IDisplayDimension?)f.GetFirstDisplayDimension(); shown != null; shown = (IDisplayDimension?)f.GetNextDisplayDimension(shown))
                if (shown.GetDimension2(0) is IDimension d) yield return (Short(SizeLinks.NameIn(d)), d);
        }

        /// <summary>What can't be read of it is left out: the assistant works with the rest.</summary>
        public static object Read(ISldWorks app, IModelDoc2 model, Comfort comfort)
        {
            var box = comfort.Ask<(P3 Min, P3 Max)?>("how large the open part is", null, () => new SolidWorksCad(app, model, _ => { }).Box());
            var steps = new List<object>();
            // The sizes COAL gave the part come first, by their own names. A dimension that follows
            // them can't be set itself, so it is left out: the size is what to change.
            var dimensions = comfort.Ask<IReadOnlyList<(string Name, double Value, string Unit)>>("the sizes of the open part", Array.Empty<(string, double, string)>(), () => SizeLinks.Of(model))
                .Select(s => (object)new { name = Short(s.Name), value = Math.Round(s.Value, 6), unit = s.Unit }).ToList();
            var seen = new HashSet<string>(comfort.Ask("what follows the sizes of the open part", Array.Empty<string>(), () => SizeLinks.Following(model).Select(Short).ToArray()));
            foreach (var f in SolidWorksCad.FeaturesOf(model))
            {
                var kind = f.GetTypeName2();
                if (steps.Count < MostSteps && IsStep(kind)) steps.Add(new { name = Short(f.Name), kind = Short(kind) });
                comfort.Do("the numbers of a feature of the open part", () =>
                {
                    foreach (var (name, d) in NumbersIn(f).TakeWhile(_ => dimensions.Count < MostDimensions))
                    {
                        if (!seen.Add(name)) continue;
                        var (value, unit) = SizeLinks.Told(d);
                        dimensions.Add(new { name, value = Math.Round(value, 6), unit });
                    }
                });
            }
            return new
            {
                title = Short(model.GetTitle()),
                builtFrom = comfort.Ask<object?>("what the open part was built from", null, () => BuiltFrom(model)),
                sizeMm = box == null ? null : new { x = box.Value.Max.X - box.Value.Min.X, y = box.Value.Max.Y - box.Value.Min.Y, z = box.Value.Max.Z - box.Value.Min.Z },
                min = box == null ? null : new[] { box.Value.Min.X, box.Value.Min.Y, box.Value.Min.Z },
                max = box == null ? null : new[] { box.Value.Max.X, box.Value.Max.Y, box.Value.Max.Z },
                steps,
                dimensions,
                selection = Selection(model).Take(MostSelected).ToList(),
            };
        }

        /// <summary>The tree also lists folders, lights and the part's own planes: those are not steps.</summary>
        private static bool IsStep(string kind) =>
            !(kind.EndsWith("Folder", StringComparison.Ordinal) || kind == "RefPlane" || kind == "RefAxis" || kind == "OriginProfileFeature"
              || kind == "DetailCabinet" || kind == "MaterialFolder" || kind == "HistoryFolder" || kind == "SelectionSetFolder");

        private static object? BuiltFrom(IModelDoc2 model)
        {
            var facts = model.Extension.CustomPropertyManager[""];
            facts.Get6("COAL design", false, out _, out string design, out _, out _);
            facts.Get6("COAL proposal", false, out _, out string proposal, out _, out _);
            return Guid.TryParse(design, out var id) && int.TryParse(proposal, out int n)
                ? new { designId = id.ToString(), proposal = n }
                : null;
        }

        /// <summary>What is selected, as far as SolidWorks tells of it: of a thread's faces and edges it may tell nothing.</summary>
        private static IEnumerable<object> Selection(IModelDoc2 model)
        {
            var selection = (ISelectionMgr)model.SelectionManager;
            for (int i = 1; i <= selection.GetSelectedObjectCount2(-1); i++)
            {
                object? told = null;
                try { told = Selected(selection, i); }
                catch (Exception) { }
                if (told != null) yield return told;
            }
        }

        private static object? Selected(ISelectionMgr selection, int i)
        {
            switch ((swSelectType_e)selection.GetSelectedObjectType3(i, -1))
            {
                case swSelectType_e.swSelFACES:
                    var face = (IFace2)selection.GetSelectedObject6(i, -1);
                    var box = (double[])face.GetBox();
                    var normal = face.GetSurface() is ISurface surface && surface.IsPlane() ? (double[])face.Normal : null;
                    var looks = normal == null ? null : SolidWorksCad.Looks(normal);
                    return new
                    {
                        kind = "face",
                        faces = looks,
                        // One that is flat and not square to the part: what goes straight into it is at an angle.
                        normal = looks == null ? normal?.Take(3).Select(v => Math.Round(v, 9)).ToArray() : null,
                        min = Mm(box[0], box[1], box[2]),
                        max = Mm(box[3], box[4], box[5]),
                        clicked = selection.GetSelectionPoint2(i, -1) is double[] p && p.Length >= 3 ? Mm(p[0], p[1], p[2]) : null,
                    };
                case swSelectType_e.swSelEDGES:
                    var e = SolidWorksCad.Edge((IEdge)selection.GetSelectedObject6(i, -1));
                    return new
                    {
                        kind = "edge",
                        from = new[] { e.Start.X, e.Start.Y, e.Start.Z },
                        to = new[] { e.End.X, e.End.Y, e.End.Z },
                        diameter = e.Diameter > 0 ? e.Diameter : (double?)null,
                        middle = e.Diameter > 0 ? new[] { e.Middle.X, e.Middle.Y, e.Middle.Z } : null,
                    };
                default:
                    return null;
            }
        }
    }
}
