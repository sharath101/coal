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
        public static IModelDoc2 Part(ISldWorks app, Action<string> log, Comfort comfort)
        {
            return First(app, log, new[] { Chosen(app, swUserPreferenceStringValue_e.swDefaultTemplatePart, comfort) }.Concat(Templates(app, "*.prtdot", comfort)), 0, 0, 0)
                ?? throw new DesignException("no blank part to start from was found. In SolidWorks: Tools, Options, Default Templates, choose one for parts.");
        }

        /// <summary>A sheet of this size, in metres. SolidWorks' own plain one comes first: a company's sheets bring their frame with them.</summary>
        public static IModelDoc2 Drawing(ISldWorks app, Action<string> log, Comfort comfort, double width, double height)
        {
            string chosen = Chosen(app, swUserPreferenceStringValue_e.swDefaultTemplateDrawing, comfort);
            var there = Templates(app, "*.drwdot", comfort).ToList();
            var plain = there.Where(t => string.Equals(Path.GetFileNameWithoutExtension(t), "Drawing", StringComparison.OrdinalIgnoreCase));
            return First(app, log, plain.Concat(new[] { chosen }).Concat(there), (int)swDwgPaperSizes_e.swDwgPapersUserDefined, width, height)
                ?? throw new DesignException("no blank sheet to start from was found. In SolidWorks: Tools, Options, Default Templates, choose one for drawings.");
        }

        // There is more than one place to look in: one that can't be asked, or that Windows keeps shut, is not the end of it.
        private static string Chosen(ISldWorks app, swUserPreferenceStringValue_e which, Comfort comfort) =>
            comfort.Ask<string?>("which templates are chosen in SolidWorks", null, () => app.GetUserPreferenceStringValue((int)which)) ?? "";

        internal static IEnumerable<string> Templates(ISldWorks app, string ending, Comfort comfort)
        {
            const string Beside = @"C:\ProgramData\SolidWorks";
            var folders = Chosen(app, swUserPreferenceStringValue_e.swFileLocationsDocumentTemplates, comfort).Split(';').Concat(
                comfort.Ask("the folders with SolidWorks’ own templates", Array.Empty<string>(), () => Directory.Exists(Beside) ? Directory.GetDirectories(Beside, "templates", SearchOption.AllDirectories) : Array.Empty<string>()));
            return folders.Where(Directory.Exists).SelectMany(f => comfort.Ask("a folder with templates", Array.Empty<string>(), () => Directory.GetFiles(f, ending)));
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
