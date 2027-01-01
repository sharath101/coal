using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using SolidWorks.Interop.sldworks;
using SolidWorks.Interop.swconst;

namespace Coal.AddIn
{
    /// <summary>
    /// While it is held, SolidWorks asks nothing: a new dimension opens no box for its value, and one
    /// too many becomes a reference instead of a question. The person's own choices come back after.
    /// Each of them is a comfort: one that can't be asked stays as it is.
    /// </summary>
    public sealed class Unasked : IDisposable
    {
        /// <summary>
        /// The choices that are other ones meanwhile, on the disk before they are. By its own help SolidWorks keeps them from one
        /// start to the next: should it never come back from here, the person would find them changed, and nobody to put them back.
        /// </summary>
        private const string Changed = "options.txt";
        private const string Options = "the person’s own options that are other ones while COAL works", Boxes = "its box about what it can’t make in this part";
        private readonly ISldWorks app;
        private readonly Comfort comfort;
        /// <summary>What puts each of them back.</summary>
        private readonly List<Action> back = new List<Action>();

        /// <summary>`also`: other choices of the person's that must be so meanwhile.</summary>
        public Unasked(ISldWorks app, Comfort comfort, params (swUserPreferenceToggle_e Choice, bool On)[] also) : this(app, comfort, also, Array.Empty<(swUserPreferenceIntegerValue_e, int)>(), null) { }

        /// <summary>
        /// While something is built in this part: SolidWorks' own boxes about what it can't make stay shut too. It would
        /// wait in one until somebody clicks, and a way of cutting a thread may well fail. Nor does it stop at such a thing
        /// when it makes the part again, as a person may have chosen: that would look as if they had stopped it.
        /// </summary>
        public Unasked(ISldWorks app, IModelDoc2 part, Comfort comfort) : this(app, comfort, new[] { (swUserPreferenceToggle_e.swShowErrorsEveryRebuild, false) },
            new[] { (swUserPreferenceIntegerValue_e.swRebuildErrorAction, (int)swStopContinuePrompt_e.swContinueResponse_Continue) }, part) { }

        private Unasked(ISldWorks app, Comfort comfort, IEnumerable<(swUserPreferenceToggle_e Choice, bool On)> also, IEnumerable<(swUserPreferenceIntegerValue_e Choice, int To)> numbers, IModelDoc2? part)
        {
            (this.app, this.comfort) = (app, comfort);
            try
            {
                foreach (var (choice, on) in new[]
                {
                    (swUserPreferenceToggle_e.swInputDimValOnCreate, false),
                    (swUserPreferenceToggle_e.swSketchOverdefiningDimsPromptToSetState, false),
                    (swUserPreferenceToggle_e.swSketchOverdefiningDimsSetDrivenByDefault, true),
                }.Concat(also)) Have(false, (int)choice, on ? 1 : 0);
                foreach (var (choice, to) in numbers) Have(true, (int)choice, to);
                if (part != null) ShutBoxesOf(part);
            }
            // Nobody else would put back by then what is another one already.
            catch { Dispose(); throw; }
        }

        private void Have(bool isNumber, int which, int to)
        {
            int was = comfort.Ask(Options, to, () => Is(app, isNumber, which));
            if (was == to) return;
            var written = new UnderWay(Changed, new[] { new[] { isNumber ? 1 : 0, which, was, to }.Select(n => n.ToString(CultureInfo.InvariantCulture)).ToArray() });
            // One that does not go back stays on the disk, for when SolidWorks starts again.
            back.Add(() => comfort.Do(Options, () => { Set(app, isNumber, which, was); written.Dispose(); }));
            comfort.Do(Options, () => Set(app, isNumber, which, to));
        }

        private void ShutBoxesOf(IModelDoc2 part)
        {
            // Where SolidWorks doesn't say, it is as SolidWorks begins with it.
            bool shown = comfort.Ask(Boxes, true, () => part.ShowFeatureErrorDialog);
            // The designer may have closed it meanwhile.
            back.Add(() => { if (!Windows.IsGone(part)) comfort.Do(Boxes, () => part.ShowFeatureErrorDialog = shown); });
            comfort.Do(Boxes, () => part.ShowFeatureErrorDialog = false);
        }

        public void Dispose()
        {
            foreach (var one in back) one();
            back.Clear();
        }

        // On and off are 1 and 0 here.
        private static int Is(ISldWorks app, bool isNumber, int which) => isNumber ? app.GetUserPreferenceIntegerValue(which) : app.GetUserPreferenceToggle(which) ? 1 : 0;
        private static void Set(ISldWorks app, bool isNumber, int which, int to)
        {
            if (isNumber) app.SetUserPreferenceIntegerValue(which, to);
            else app.SetUserPreferenceToggle(which, to == 1);
        }

        /// <summary>
        /// For when SolidWorks starts: what one that was ended had changed is the person's own again. Where it isn't as COAL left
        /// it any more they have chosen something else themselves.
        /// </summary>
        public static void GiveBack(ISldWorks app, Action<string> log)
        {
            try
            {
                foreach (var line in UnderWay.OfOthers(Changed))
                {
                    var n = line.Select(v => int.TryParse(v, NumberStyles.Integer, CultureInfo.InvariantCulture, out int number) ? number : -1).ToList();
                    if (n.Count != 4 || n.Contains(-1) || Is(app, n[0] == 1, n[1]) != n[3]) continue;
                    Set(app, n[0] == 1, n[1], n[2]);
                    log($"SolidWorks' option {n[1]} is {n[2]} again: it was still as COAL had it when SolidWorks was ended.");
                }
                UnderWay.Forget(Changed);
            }
            // COAL starts all the same.
            catch (Exception e) { log($"SolidWorks' options could not be put back: {e}"); }
        }
    }
}
