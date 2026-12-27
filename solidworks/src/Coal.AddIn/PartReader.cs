using System;
using System.Collections.Generic;
using System.Linq;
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

        public static object Read(ISldWorks app, IModelDoc2 model)
        {
            var box = new SolidWorksCad(app, model, _ => { }).Box();
            var steps = new List<object>();
            // The sizes COAL gave the part come first, by their own names. A dimension that follows
            // them can't be set itself, so it is left out: the size is what to change.
            var dimensions = SizeLinks.Of(model)
                .Select(s => (object)new { name = Short(s.Name), value = Math.Round(s.Value, 6), unit = s.Unit }).ToList();
            var seen = new HashSet<string>(SizeLinks.Following(model));
            for (var f = (IFeature?)model.FirstFeature(); f != null; f = (IFeature?)f.GetNextFeature())
            {
                var kind = f.GetTypeName2();
                if (steps.Count < MostSteps && IsStep(kind)) steps.Add(new { name = Short(f.Name), kind = Short(kind) });
                for (var shown = (IDisplayDimension?)f.GetFirstDisplayDimension(); shown != null; shown = (IDisplayDimension?)f.GetNextDisplayDimension(shown))
                {
                    if (dimensions.Count >= MostDimensions) break;
                    var d = (IDimension)shown.GetDimension2(0);
                    var name = SizeLinks.NameIn(d);
                    if (!seen.Add(name)) continue;
                    var type = (swDimensionParamType_e)d.GetType();
                    bool angle = type == swDimensionParamType_e.swDimensionParamTypeDoubleAngular;
                    bool count = type == swDimensionParamType_e.swDimensionParamTypeInteger;
                    dimensions.Add(new
                    {
                        name = Short(name),
                        value = Math.Round(d.SystemValue * (angle ? 180 / Math.PI : count ? 1 : Metre), 6),
                        unit = angle ? "deg" : count ? "count" : "mm",
                    });
                }
            }
            return new
            {
                title = Short(model.GetTitle()),
                builtFrom = BuiltFrom(model),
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

        private static IEnumerable<object> Selection(IModelDoc2 model)
        {
            var selection = (ISelectionMgr)model.SelectionManager;
            for (int i = 1; i <= selection.GetSelectedObjectCount2(-1); i++)
            {
                switch ((swSelectType_e)selection.GetSelectedObjectType3(i, -1))
                {
                    case swSelectType_e.swSelFACES:
                    {
                        var face = (IFace2)selection.GetSelectedObject6(i, -1);
                        var box = (double[])face.GetBox();
                        bool flat = ((ISurface)face.GetSurface()).IsPlane();
                        yield return new
                        {
                            kind = "face",
                            faces = flat ? SolidWorksCad.Looks((double[])face.Normal) : null,
                            min = Mm(box[0], box[1], box[2]),
                            max = Mm(box[3], box[4], box[5]),
                            clicked = selection.GetSelectionPoint2(i, -1) is double[] p && p.Length >= 3 ? Mm(p[0], p[1], p[2]) : null,
                        };
                        break;
                    }
                    case swSelectType_e.swSelEDGES:
                    {
                        var e = SolidWorksCad.Edge((IEdge)selection.GetSelectedObject6(i, -1));
                        yield return new
                        {
                            kind = "edge",
                            from = new[] { e.Start.X, e.Start.Y, e.Start.Z },
                            to = new[] { e.End.X, e.End.Y, e.End.Z },
                            diameter = e.Diameter > 0 ? e.Diameter : (double?)null,
                        };
                        break;
                    }
                }
            }
        }
    }
}
