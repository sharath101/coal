using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using Coal.Design;
using Newtonsoft.Json;
using SolidWorks.Interop.sldworks;
using SolidWorks.Interop.swconst;

namespace Coal.AddIn
{
    /// <summary>
    /// The company's own drawing sheets: the templates in SolidWorks' folders on this computer
    /// (docs/drawings.md#the-sheet). COAL is told what is printed on one, and never keeps the file.
    /// ⚠ Not run on a real SolidWorks yet.
    /// </summary>
    public static class Sheets
    {
        private const double Metre = 1000;
        /// <summary>More than this no sheet has, and the page takes no more (`SheetForm` in shared/src/design/sheet.ts).</summary>
        private const int MostLines = 3000, MostWords = 600;

        public static IReadOnlyList<(string Name, string Path, string Changed)> All(ISldWorks app, Comfort comfort) =>
            Blank.Templates(app, "*.drwdot", comfort)
                // SolidWorks' own blank one is no company's sheet.
                .Where(p => !string.Equals(Path.GetFileNameWithoutExtension(p), "Drawing", StringComparison.OrdinalIgnoreCase))
                .GroupBy(p => Path.GetFileNameWithoutExtension(p), StringComparer.OrdinalIgnoreCase)
                .Select(g => (g.Key, g.First(), File.GetLastWriteTimeUtc(g.First()).ToString("s", CultureInfo.InvariantCulture)))
                .OrderBy(s => s.Key, StringComparer.OrdinalIgnoreCase).ToList();

        /// <summary>A new drawing on one of them, as it lies in the template.</summary>
        public static IModelDoc2 New(ISldWorks app, Action<string> log, Comfort comfort, string name)
        {
            var path = All(app, comfort).FirstOrDefault(s => string.Equals(s.Name, name, StringComparison.OrdinalIgnoreCase)).Path
                ?? throw new DesignException($"the sheet “{name}” is not in SolidWorks’ template folders on this computer. Choose another.");
            if (!(app.NewDocument(path, 0, 0, 0) is IModelDoc2 model)) throw new DesignException($"SolidWorks made no drawing from the sheet “{name}”. Choose another.");
            log($"New from {path}");
            return model;
        }

        /// <summary>COAL draws in the third angle, and a sheet says on it which it is in: on one of the first, every view would be read wrong.</summary>
        public static void MustBeThirdAngle(IModelDoc2 model, string name)
        {
            if (((double[])((ISheet)((IDrawingDoc)model).GetCurrentSheet()).GetProperties2())[4] != 0)
                throw new DesignException($"“{name}” is a sheet for first-angle drawings, and COAL draws in the third angle. Choose another.");
        }

        /// <summary>
        /// What is printed on a sheet, in millimetres from its lower left corner. It opens for a moment, and is
        /// closed again. `inFull`: all of it goes in the log too, so that COAL can be tried on it elsewhere.
        /// </summary>
        public static object Read(ISldWorks app, Action<string> log, Comfort comfort, string name, bool inFull = false)
        {
            var before = app.ActiveDoc as IModelDoc2;
            var model = New(app, log, comfort, name);
            try
            {
                MustBeThirdAngle(model, name);
                var drawing = (IDrawingDoc)model;
                var sheet = (ISheet)drawing.GetCurrentSheet();
                // Notes that are not shown have no place.
                if (!sheet.SheetFormatVisible) sheet.SheetFormatVisible = true;
                var facts = (double[])sheet.GetProperties2();
                double width = facts[5] * Metre, height = facts[6] * Metre;
                var tables = Tables(drawing).ToList();
                var lines = Lines(sheet, width, height, facts[3] / facts[2], log).Concat(tables.SelectMany(t => t)).ToList();
                var words = Notes(drawing).Select(Word).ToList();
                var format = (ITextFormat)model.Extension.GetUserPreferenceTextFormat(
                    (int)swUserPreferenceTextFormat_e.swDetailingDimensionTextFormat, (int)swUserPreferenceOption_e.swDetailingNoOptionSpecified);
                double text = format.CharHeight * Metre;
                log($"=== Sheet “{name}”: {width:0.#} x {height:0.#} mm, {lines.Count} lines, {words.Count} notes, {tables.Count} tables, sizes {text:0.##} mm high");
                var form = new
                {
                    name, width, height,
                    text = text > 0.5 ? text : 3.5,
                    lines = lines.Take(MostLines).Select(l => l.Select(Short)),
                    words = words.Take(MostWords),
                };
                if (inFull) log("  " + JsonConvert.SerializeObject(form));
                return new { form };
            }
            finally
            {
                comfort.Do("closing a sheet that was only looked at", () =>
                {
                    app.CloseDoc(model.GetTitle());
                    if (before != null) Windows.BringForward(app, before);
                });
            }
        }

        /// <summary>The printed lines, those of blocks too. An arc counts as the line between its ends: only where there is something matters.</summary>
        private static List<double[]> Lines(ISheet sheet, double width, double height, double perMillimetre, Action<string> log)
        {
            var found = new List<double[]>();
            if (!(sheet.GetTemplateSketch() is ISketch sketch)) return found;
            void Add(object? segments, Func<double, double, (double X, double Y)> on)
            {
                foreach (var s in (segments as object[] ?? Array.Empty<object>()).OfType<ISketchSegment>())
                {
                    if (s.ConstructionGeometry) continue;
                    var (from, to) = s switch
                    {
                        ISketchLine l when s.GetType() == (int)swSketchSegments_e.swSketchLINE => ((ISketchPoint)l.GetStartPoint2(), (ISketchPoint)l.GetEndPoint2()),
                        ISketchArc a when s.GetType() == (int)swSketchSegments_e.swSketchARC => ((ISketchPoint)a.GetStartPoint2(), (ISketchPoint)a.GetEndPoint2()),
                        _ => ((ISketchPoint?)null, (ISketchPoint?)null),
                    };
                    if (from == null || to == null) continue;
                    var (p, q) = (on(from.X, from.Y), on(to.X, to.Y));
                    found.Add(new[] { p.X * Metre, p.Y * Metre, q.X * Metre, q.Y * Metre });
                }
            }
            Add(sketch.GetSketchSegments(), (x, y) => (x, y));
            foreach (var (block, on) in Blocks(sheet)) Add(((ISketch)block.Definition.GetSketch()).GetSketchSegments(), on);
            // Should a sheet count in the size of the part, its lines reach far past its own edge.
            double reach = found.SelectMany(l => new[] { l[0] / width, l[2] / width, l[1] / height, l[3] / height }).DefaultIfEmpty(0).Max();
            if (reach > 1.05 && perMillimetre != 1)
            {
                log($"  (the sheet's lines reach {reach:0.##} times as far as the sheet; taken by its scale)");
                foreach (var l in found) for (int i = 0; i < 4; i++) l[i] /= perMillimetre;
            }
            return found;
        }

        /// <summary>
        /// The tables on a sheet, such as that of its revisions, which are neither lines nor notes: of each its
        /// frame, and the lines between its rows. Nothing is drawn there.
        /// </summary>
        private static IEnumerable<List<double[]>> Tables(IDrawingDoc drawing)
        {
            foreach (var table in (((IView)drawing.GetFirstView()).GetTableAnnotations() as object[] ?? Array.Empty<object>()).OfType<ITableAnnotation>())
            {
                // It is placed by the corner it hangs from.
                if (!(((IAnnotation)table.GetAnnotation()).GetPosition() is double[] at)) continue;
                var corner = (swBOMConfigurationAnchorType_e)table.AnchorType;
                bool fromRight = corner == swBOMConfigurationAnchorType_e.swBOMConfigurationAnchor_TopRight || corner == swBOMConfigurationAnchorType_e.swBOMConfigurationAnchor_BottomRight;
                bool fromBelow = corner == swBOMConfigurationAnchorType_e.swBOMConfigurationAnchor_BottomLeft || corner == swBOMConfigurationAnchorType_e.swBOMConfigurationAnchor_BottomRight;
                double wide = Enumerable.Range(0, table.ColumnCount).Sum(table.GetColumnWidth) * Metre;
                var rows = Enumerable.Range(0, table.RowCount).Select(i => table.GetRowHeight(i) * Metre).ToList();
                // SolidWorks doesn't say whether a title is one of its rows: room for one more.
                if (table.TitleVisible && rows.Count > 0) rows.Insert(fromBelow ? 0 : rows.Count, rows.Max());
                double left = at[0] * Metre - (fromRight ? wide : 0), top = at[1] * Metre + (fromBelow ? rows.Sum() : 0), low = top - rows.Sum();
                var levels = rows.Aggregate(new List<double> { top }, (all, high) => { all.Add(all[all.Count - 1] - high); return all; });
                yield return levels.Select(y => new[] { left, y, left + wide, y })
                    .Concat(new[] { left, left + wide }.Select(x => new[] { x, low, x, top })).ToList();
            }
        }

        /// <summary>The blocks on a sheet, as many a title block is one, and where a place of each is on the sheet.</summary>
        private static IEnumerable<(ISketchBlockInstance Block, Func<double, double, (double X, double Y)> On)> Blocks(ISheet sheet)
        {
            if (!(sheet.GetTemplateSketch() is ISketch sketch)) yield break;
            foreach (var block in (sketch.GetSketchBlockInstances() as object[] ?? Array.Empty<object>()).OfType<ISketchBlockInstance>())
            {
                // What is in it is where the block was drawn, and lies turned, moved and larger where it was put.
                var m = (double[])block.BlockToSketchTransform.ArrayData;
                double k = m[12] == 0 ? 1 : m[12];
                yield return (block, (x, y) => (k * (x * m[0] + y * m[3]) + m[9], k * (x * m[1] + y * m[4]) + m[10]));
            }
        }

        /// <summary>The notes printed on a sheet, those of its blocks too, each with the box it stands in: from its lower left to its upper right, in metres.</summary>
        internal static IEnumerable<(INote Note, double[] Box)> Notes(IDrawingDoc drawing)
        {
            IEnumerable<INote> Of(object? notes) => (notes as object[] ?? Array.Empty<object>()).OfType<INote>();
            double[] Box(INote note, Func<double, double, (double X, double Y)> on)
            {
                var e = (double[])note.GetExtent();
                var (p, q) = (on(e[0], e[1]), on(e[3], e[4]));
                return new[] { Math.Min(p.X, q.X), Math.Min(p.Y, q.Y), Math.Max(p.X, q.X), Math.Max(p.Y, q.Y) };
            }
            foreach (var note in Of(((IView)drawing.GetFirstView()).GetNotes())) yield return (note, Box(note, (x, y) => (x, y)));
            foreach (var (block, on) in Blocks((ISheet)drawing.GetCurrentSheet()))
                foreach (var note in Of(block.Definition.GetNotes())) yield return (note, Box(note, on));
        }

        private static object Word((INote Note, double[] Box) n) => new
        {
            id = n.Note.GetName(),
            text = n.Note.GetText() ?? "",
            linked = n.Note.PropertyLinkedText ?? "",
            box = n.Box.Select(v => Short(v * Metre)).ToArray(),
        };

        /// <summary>To a thousandth of a millimetre.</summary>
        private static double Short(double millimetres) => Math.Round(millimetres, 3);
    }
}
