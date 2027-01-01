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
        private readonly Comfort comfort;
        private readonly IReadOnlyList<SizeValue> sizes;
        private readonly HashSet<string> known = new HashSet<string>();
        /// <summary>The sizes SolidWorks did not take.</summary>
        public readonly List<string> Missing = new List<string>();

        /// <summary>No part needs its sizes in it for its shape: one that SolidWorks fails at is told as one that it didn't take.</summary>
        public SizeLinks(IModelDoc2 model, IReadOnlyList<SizeValue> sizes, Action<string> log, Comfort comfort)
        {
            this.model = model;
            this.log = log;
            this.comfort = comfort;
            this.sizes = sizes;
            // COAL's formulas count angles in degrees, in a `tan( )` too.
            if (sizes.Count > 0) comfort.Do("that the part’s Equations count angles in degrees", () => model.GetEquationMgr().AngularEquationUnits = (int)swAngularEquationUnits_e.swAngularEquationUnitsDegrees);
            foreach (var size in sizes)
            {
                if (comfort.Ask("the sizes in the part’s Equations", false, () => UnitOf(model, size.Unit) is double one && one > 0 && model.GetEquationMgr().Add2(-1, Text(size.Name, size.Value / one), true) >= 0)) known.Add(size.Name);
                else
                {
                    Missing.Add(size.Name);
                    log($"  (the size “{size.Name}” could not be put in the part)");
                }
            }
            if (known.Count > 0)
            {
                comfort.Do("what each size counts in, kept in the part", () => model.Extension.CustomPropertyManager[""].Add3(Property, (int)swCustomInfoType_e.swCustomInfoText,
                    string.Join("; ", sizes.Where(s => known.Contains(s.Name)).Select(s => $"{s.Name}={s.Unit}")),
                    (int)swCustomPropertyAddOption_e.swCustomPropertyReplaceValue));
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

        /// <summary>`D1@Sketch1@part.SLDPRT`: the file's name says nothing here. A name that the designer has given can hold such a sign too.</summary>
        public static string NameIn(IDimension dimension)
        {
            var parts = dimension.FullName.Split('@');
            return string.Join("@", parts.Take(Math.Max(2, parts.Length - 1)));
        }

        /// <summary>What a number of the part is in COAL's units, and which those are.</summary>
        public static (double Value, string Unit) Told(IDimension dimension)
        {
            var type = (swDimensionParamType_e)dimension.GetType();
            return type == swDimensionParamType_e.swDimensionParamTypeDoubleAngular ? (dimension.SystemValue * 180 / Math.PI, "deg")
                : type == swDimensionParamType_e.swDimensionParamTypeInteger ? (dimension.SystemValue, "count")
                : (dimension.SystemValue * 1000, "mm");
        }

        /// <summary>For the log: its name, its value and what that counts in.</summary>
        public static string InWords(IDimension dimension)
        {
            var ((value, unit), kind) = (Told(dimension), dimension.GetType());
            return FormattableString.Invariant($"{dimension.Name} = {value:0.######} {unit}{(kind is >= 0 and <= 2 ? "" : $" (of the kind {kind})")}");
        }

        private static IEnumerable<string> NamesIn(string equation) => InQuotes.Matches(equation).Cast<Match>().Select(m => m.Groups[1].Value);
        /// <summary>The sizes that this comes from, of those the part has.</summary>
        public IEnumerable<string> In(string equation) => NamesIn(equation).Where(known.Contains);
        /// <summary>Whether the part holds every size this comes from, in units an equation can count in.</summary>
        public bool Holds(string equation, bool angle) => (!angle || UnitOf(model, "deg") > 0) && NamesIn(equation).All(known.Contains);

        /// <summary>
        /// Ties numbers of the part to its sizes. Returns the ones SolidWorks took. `atOnce`: each is worked out as it
        /// is added; a thread would be cut again for every one of them, so its numbers wait for the next rebuild.
        /// </summary>
        public IReadOnlyList<string> Drive(IEnumerable<(IDimension Dimension, string Equation)> numbers, bool atOnce = true)
        {
            var taken = new List<string>();
            foreach (var (dimension, equation) in numbers)
            {
                string own = NameIn(dimension);
                // Each by itself: of one that failed in the middle of them nobody would know which are taken by then.
                if (comfort.Ask("the equations of the part’s own numbers", -1, () => model.GetEquationMgr().Add2(-1, $"\"{own}\" = {equation}", atOnce)) >= 0) taken.Add(own);
                else log($"  (SolidWorks did not take “{own}” = {equation})");
            }
            return taken;
        }

        public void LetGo(IReadOnlyList<string> numbers) => LetGo(numbers.Contains);
        /// <summary>Every number of these features and sketches.</summary>
        public void LetGoOf(IReadOnlyList<string> features) => LetGo(number => number.Contains("@") && features.Contains(number.Split('@').Last()));

        private void LetGo(Func<string, bool> goes)
        {
            // All are read before the first one goes: by SolidWorks' own help it could crash when they are still being walked through.
            var equations = model.GetEquationMgr();
            var going = Enumerable.Range(0, equations.GetCount()).Where(i => goes(LeftOf(equations.Equation[i]))).ToList();
            foreach (int i in going.OrderByDescending(i => i)) equations.Delete(i);
        }

        private static string LeftOf(string equation) => InQuotes.Match(equation).Groups[1].Value;

        /// <summary>
        /// For the log alone: how many equations there are, and those that SolidWorks has worked out to something else than the
        /// number that they stand for. One that it takes and can't work out it says nothing of, and the number stays as it was.
        /// </summary>
        public (int Count, IReadOnlyList<string> Others) WorkedOut()
        {
            var equations = model.GetEquationMgr();
            var (count, others) = (equations.GetCount(), new List<string>());
            for (int i = 0; i < count; i++)
            {
                string text = "";
                try
                {
                    text = equations.Equation[i];
                    string name = LeftOf(text);
                    var size = equations.GlobalVariable[i] ? sizes.FirstOrDefault(s => s.Name == name) : null;
                    var should = size != null ? (size.Value, size.Unit) : model.Parameter(name) is IDimension number ? Told(number) : ((double, string)?)null;
                    if (!(should is (double value, string unit))) { others.Add($"{text}: the part has no such number"); continue; }
                    double has = equations.Value[i] * UnitOf(model, unit);
                    // An angle is rounded to a hundredth of a degree.
                    if (Math.Abs(has - value) > (unit == "deg" ? 0.0101 : 1e-4)) others.Add(FormattableString.Invariant($"{text}: that is {has:0.######} {unit}, and the number is {value:0.######}"));
                }
                catch (Exception e) { others.Add($"{text}: not told ({e.GetType().Name}: {e.Message})"); }
            }
            return (count, others);
        }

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
                string text = equations.Equation[i], name = LeftOf(text);
                if (!equations.GlobalVariable[i] || !units.TryGetValue(name, out var unit)) continue;
                double one = UnitOf(model, unit);
                // A plain number is read where it stands. What SolidWorks has worked out is asked only of a sum: this is what Undo goes back to.
                if (one > 0) found.Add((name, (double.TryParse(text.Substring(text.LastIndexOf('=') + 1), NumberStyles.Float, CultureInfo.InvariantCulture, out double plain) ? plain : equations.Value[i]) * one, unit));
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

        /// <summary>Whether SolidWorks took it. The call doesn't say: one that isn't taken leaves the old one as it was, without a word. So it is read back.</summary>
        public static bool Set(IModelDoc2 model, string name, double value)
        {
            var size = Of(model).FirstOrDefault(s => s.Name == name);
            var equations = model.GetEquationMgr();
            for (int i = 0; size.Name != null && i < equations.GetCount(); i++)
            {
                if (!equations.GlobalVariable[i] || LeftOf(equations.Equation[i]) != name) continue;
                double to = value / UnitOf(model, size.Unit);
                equations.Equation[i] = Text(name, to);
                equations.EvaluateAll();
                // It may write one its own way, and it may work it out only when the part is made again: either will do.
                string Bare(string text) => text.Replace(" ", "");
                return Bare(equations.Equation[i]) == Bare(Text(name, to)) || Math.Abs(equations.Value[i] - to) <= 1e-6 * Math.Max(1, Math.Abs(to));
            }
            return false;
        }
    }
}
