using System;
using System.Collections.Generic;
using System.Linq;
using SolidWorks.Interop.sldworks;
using SolidWorks.Interop.swconst;

namespace Coal.AddIn
{
    /// <summary>
    /// While it is held, SolidWorks asks nothing: a new dimension opens no box for its value, and one
    /// too many becomes a reference instead of a question. The person's own choices come back after.
    /// </summary>
    public sealed class Unasked : IDisposable
    {
        private readonly ISldWorks app;
        private readonly List<(int Choice, bool Was)> was = new List<(int, bool)>();

        /// <summary>`also`: other choices of the person's that must be so meanwhile.</summary>
        public Unasked(ISldWorks app, params (swUserPreferenceToggle_e Choice, bool On)[] also)
        {
            this.app = app;
            foreach (var (choice, on) in new[]
            {
                (swUserPreferenceToggle_e.swInputDimValOnCreate, false),
                (swUserPreferenceToggle_e.swSketchOverdefiningDimsPromptToSetState, false),
                (swUserPreferenceToggle_e.swSketchOverdefiningDimsSetDrivenByDefault, true),
            }.Concat(also))
            {
                was.Add(((int)choice, app.GetUserPreferenceToggle((int)choice)));
                app.SetUserPreferenceToggle((int)choice, on);
            }
        }

        public void Dispose()
        {
            foreach (var (choice, on) in was) app.SetUserPreferenceToggle(choice, on);
        }
    }
}
