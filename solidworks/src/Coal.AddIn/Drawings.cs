using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using SolidWorks.Interop.sldworks;
using SolidWorks.Interop.swconst;

namespace Coal.AddIn
{
    /// <summary>
    /// The windows of SolidWorks go by their names, and a part and its drawing often share one: asked
    /// for a name alone, SolidWorks may bring forward the other. So what came is looked at.
    /// </summary>
    public static class Windows
    {
        private static bool Same(object? one, IModelDoc2 other) =>
            one is IModelDoc2 model && model.GetType() == other.GetType() && string.Equals(model.GetTitle(), other.GetTitle(), StringComparison.Ordinal);

        /// <summary>Whether it was closed. SolidWorks then answers nothing that is asked of it any more, not even its name.</summary>
        public static bool IsGone(IModelDoc2 model)
        {
            try { model.GetTitle(); return false; }
            catch (Exception) { return true; }
        }

        /// <summary>Closes it as it is, unless the designer has.</summary>
        public static void Close(ISldWorks app, IModelDoc2 model)
        {
            if (!IsGone(model)) app.CloseDoc(model.GetTitle());
        }

        public static bool IsInFront(ISldWorks app, IModelDoc2 model) => Same(app.ActiveDoc, model);

        public static bool BringForward(ISldWorks app, IModelDoc2 model)
        {
            string path = model.GetPathName();
            var names = string.IsNullOrEmpty(path) ? new[] { model.GetTitle() } : new[] { Path.GetFileName(path), path, model.GetTitle() };
            return names.Any(name =>
            {
                int errors = 0;
                return Same(app.ActivateDoc3(name, false, (int)swRebuildOnActivation_e.swDontRebuildActiveDoc, ref errors), model);
            });
        }
    }

    /// <summary>Which drawing shows which part, among what is open in SolidWorks.</summary>
    public static class Drawings
    {
        public static bool Is(IModelDoc2 model, swDocumentTypes_e kind) => model.GetType() == (int)kind;

        private static IEnumerable<IView> Views(IModelDoc2 drawing)
        {
            // The first is the sheet itself.
            for (var v = ((IView?)((IDrawingDoc)drawing).GetFirstView())?.GetNextView() as IView; v != null; v = v.GetNextView() as IView) yield return v;
        }

        /// <summary>The part a drawing shows, or null when it shows none, or an assembly.</summary>
        public static IModelDoc2? PartOf(IModelDoc2 drawing) =>
            Views(drawing).Select(v => (IModelDoc2?)v.ReferencedDocument).FirstOrDefault(m => m != null && Is(m, swDocumentTypes_e.swDocPART));

        /// <summary>The open drawings of a part.</summary>
        public static IReadOnlyList<IModelDoc2> Of(ISldWorks app, IModelDoc2 part)
        {
            var found = new List<IModelDoc2>();
            string path = part.GetPathName();
            if (string.IsNullOrEmpty(path)) return found;
            for (var d = app.GetFirstDocument() as IModelDoc2; d != null; d = d.GetNext() as IModelDoc2)
                if (Is(d, swDocumentTypes_e.swDocDRAWING) && Views(d).Any(v => string.Equals(v.GetReferencedModelName(), path, StringComparison.OrdinalIgnoreCase))) found.Add(d);
            return found;
        }

        /// <summary>The drawing that lies beside a part under the part's own name, where SolidWorks itself puts one.</summary>
        public static string? Beside(IModelDoc2 part)
        {
            string path = part.GetPathName();
            if (string.IsNullOrEmpty(path)) return null;
            var drawing = Path.ChangeExtension(path, ".SLDDRW");
            return File.Exists(drawing) ? drawing : null;
        }
    }
}
