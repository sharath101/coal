using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.RegularExpressions;
using Coal.Design;
using SolidWorks.Interop.sldworks;
using SolidWorks.Interop.swconst;

namespace Coal.AddIn
{
    /// <summary>
    /// The designer's sizes inside the part (docs/designs.md#tied-down). Each is one of the part's own
    /// variables (Tools, Equations), and the numbers that come from it follow it: “Length” is changed
    /// once, and everything it means moves. ⚠ Not run on a real SolidWorks yet.
    /// </summary>
    public sealed class SizeLinks
    {
        /// <summary>The part's own property that says what each size counts in, for reading them again later.</summary>
        private const string Property = "COAL sizes";
        private static readonly Regex InQuotes = new Regex("\"([^\"]+)\"");

        private readonly IModelDoc2 model;
        private readonly Action<string> log;
        private readonly HashSet<string> known = new HashSet<string>();
        /// <summary>The sizes SolidWorks did not take.</summary>
        public readonly List<string> Missing = new List<string>();

        public SizeLinks(IModelDoc2 model, IReadOnlyList<SizeValue> sizes, Action<string> log)
        {
            this.model = model;
            this.log = log;
            foreach (var size in sizes)
            {
                double one = UnitOf(model, size.Unit);
                if (one > 0 && model.GetEquationMgr().Add2(-1, Text(size.Name, size.Value / one), true) >= 0) known.Add(size.Name);
                else
                {
                    Missing.Add(size.Name);
                    log($"  (the size “{size.Name}” could not be put in the part)");
                }
            }
            if (known.Count > 0)
            {
                model.Extension.CustomPropertyManager[""].Add3(Property, (int)swCustomInfoType_e.swCustomInfoText,
                    string.Join("; ", sizes.Where(s => known.Contains(s.Name)).Select(s => $"{s.Name}={s.Unit}")),
                    (int)swCustomPropertyAddOption_e.swCustomPropertyReplaceValue);
            }
        }

        /// <summary>What one unit of the part is in COAL's own (mm, degrees): an equation counts in the part's units. 0 when it isn't known here.</summary>
        private static double UnitOf(IModelDoc2 model, string unit)
        {
            if (unit == "count") return 1;
            if (unit == "deg")
                return model.GetUserPreferenceIntegerValue((int)swUserPreferenceIntegerValue_e.swUnitsAngular) == (int)swAngleUnit_e.swDEGREES ? 1 : 0;
            switch ((swLengthUnit_e)model.GetUserPreferenceIntegerValue((int)swUserPreferenceIntegerValue_e.swUnitsLinear))
            {
                case swLengthUnit_e.swMM: return 1;
                case swLengthUnit_e.swCM: return 10;
                case swLengthUnit_e.swMETER: return 1000;
                case swLengthUnit_e.swINCHES: return 25.4;
                default: return 0;
            }
        }

        private static string Text(string name, double value) =>
            $"\"{name}\" = {value.ToString("0.##########", CultureInfo.InvariantCulture)}";

        /// <summary>`D1@Sketch1@part.SLDPRT`: the file's name says nothing here.</summary>
        public static string NameIn(IDimension dimension) => string.Join("@", dimension.FullName.Split('@').Take(2));

        /// <summary>Whether the part holds every size this comes from, in units an equation can count in.</summary>
        public bool Holds(string equation, bool angle) =>
            (!angle || UnitOf(model, "deg") > 0) && InQuotes.Matches(equation).Cast<Match>().All(m => known.Contains(m.Groups[1].Value));

        /// <summary>Ties numbers of the part to its sizes. Returns the ones SolidWorks took.</summary>
        public IReadOnlyList<string> Drive(IEnumerable<(IDimension Dimension, string Equation)> numbers)
        {
            var taken = new List<string>();
            foreach (var (dimension, equation) in numbers)
            {
                string own = NameIn(dimension);
                if (model.GetEquationMgr().Add2(-1, $"\"{own}\" = {equation}", true) >= 0) taken.Add(own);
                else log($"  (SolidWorks did not take “{own}” = {equation})");
            }
            return taken;
        }

        public void LetGo(IReadOnlyList<string> numbers)
        {
            var equations = model.GetEquationMgr();
            for (int i = equations.GetCount() - 1; i >= 0; i--)
                if (numbers.Contains(LeftOf(equations.Equation[i]))) equations.Delete(i);
        }

        private static string LeftOf(string equation) => InQuotes.Match(equation).Groups[1].Value;

        // Reading and changing the sizes of a part COAL built before

        /// <summary>The sizes COAL gave this part, as they are now, in COAL's units.</summary>
        public static IReadOnlyList<(string Name, double Value, string Unit)> Of(IModelDoc2 model)
        {
            model.Extension.CustomPropertyManager[""].Get6(Property, false, out _, out string kept, out _, out _);
            var units = (kept ?? "").Split(';').Select(p => p.Trim().Split('=')).Where(p => p.Length == 2).ToDictionary(p => p[0], p => p[1]);
            var found = new List<(string, double, string)>();
            var equations = units.Count == 0 ? null : model.GetEquationMgr();
            for (int i = 0; equations != null && i < equations.GetCount(); i++)
            {
                string name = LeftOf(equations.Equation[i]);
                if (!equations.GlobalVariable[i] || !units.TryGetValue(name, out var unit)) continue;
                double one = UnitOf(model, unit);
                if (one > 0) found.Add((name, equations.Value[i] * one, unit));
            }
            return found;
        }

        /// <summary>The numbers of the part that follow an equation: they can't be set themselves.</summary>
        public static ISet<string> Following(IModelDoc2 model)
        {
            var equations = model.GetEquationMgr();
            return new HashSet<string>(Enumerable.Range(0, equations?.GetCount() ?? 0)
                .Where(i => !equations!.GlobalVariable[i]).Select(i => LeftOf(equations!.Equation[i])));
        }

        public static bool Set(IModelDoc2 model, string name, double value)
        {
            var size = Of(model).FirstOrDefault(s => s.Name == name);
            var equations = model.GetEquationMgr();
            for (int i = 0; size.Name != null && i < equations.GetCount(); i++)
            {
                if (!equations.GlobalVariable[i] || LeftOf(equations.Equation[i]) != name) continue;
                equations.Equation[i] = Text(name, value / UnitOf(model, size.Unit));
                equations.EvaluateAll();
                return true;
            }
            return false;
        }
    }
}
