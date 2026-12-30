using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Coal.Design;
using SolidWorks.Interop.sldworks;
using SolidWorks.Interop.swconst;

namespace Coal.AddIn
{
    /// <summary>
    /// Blank documents to start from. This computer may have no default chosen (the trial's first
    /// failure), so the folders SolidWorks keeps templates in are looked through too.
    /// </summary>
    public static class Blank
    {
        public static IModelDoc2 Part(ISldWorks app, Action<string> log)
        {
            string chosen = app.GetUserPreferenceStringValue((int)swUserPreferenceStringValue_e.swDefaultTemplatePart);
            return First(app, log, new[] { chosen }.Concat(Templates(app, "*.prtdot")), 0, 0, 0)
                ?? throw new DesignException("no blank part to start from was found. In SolidWorks: Tools, Options, Default Templates, choose one for parts.");
        }

        /// <summary>A sheet of this size, in metres. SolidWorks' own plain one comes first: a company's sheets bring their frame with them.</summary>
        public static IModelDoc2 Drawing(ISldWorks app, Action<string> log, double width, double height)
        {
            string chosen = app.GetUserPreferenceStringValue((int)swUserPreferenceStringValue_e.swDefaultTemplateDrawing);
            var there = Templates(app, "*.drwdot").ToList();
            var plain = there.Where(t => string.Equals(Path.GetFileNameWithoutExtension(t), "Drawing", StringComparison.OrdinalIgnoreCase));
            return First(app, log, plain.Concat(new[] { chosen }).Concat(there), (int)swDwgPaperSizes_e.swDwgPapersUserDefined, width, height)
                ?? throw new DesignException("no blank sheet to start from was found. In SolidWorks: Tools, Options, Default Templates, choose one for drawings.");
        }

        internal static IEnumerable<string> Templates(ISldWorks app, string ending)
        {
            var folders = (app.GetUserPreferenceStringValue((int)swUserPreferenceStringValue_e.swFileLocationsDocumentTemplates) ?? "")
                .Split(';').Concat(Directory.Exists(@"C:\ProgramData\SolidWorks")
                    ? Directory.GetDirectories(@"C:\ProgramData\SolidWorks", "templates", SearchOption.AllDirectories)
                    : Array.Empty<string>());
            return folders.Where(Directory.Exists).SelectMany(f => Directory.GetFiles(f, ending));
        }

        private static IModelDoc2? First(ISldWorks app, Action<string> log, IEnumerable<string> templates, int paper, double width, double height)
        {
            foreach (var template in templates.Where(t => !string.IsNullOrEmpty(t) && File.Exists(t)).Distinct())
            {
                if (app.NewDocument(template, paper, width, height) is IModelDoc2 model)
                {
                    log($"New from {template}");
                    return model;
                }
            }
            return null;
        }
    }
}
