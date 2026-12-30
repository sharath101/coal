using System;
using SolidWorks.Interop.sldworks;
using SolidWorks.Interop.swconst;

namespace Coal.AddIn
{
    /// <summary>SolidWorks' own bar at the bottom of its window, for work that takes a while. Esc stops it. A SolidWorks that gives none is only a little less friendly.</summary>
    internal sealed class StatusBar : IDisposable
    {
        private readonly IUserProgressBar? bar;
        private int at;

        public StatusBar(ISldWorks app, string title, int steps, Action<string> log)
        {
            try
            {
                if (app.GetUserProgressBar(out UserProgressBar made) && ((IUserProgressBar)made).Start(0, steps, title)) bar = (IUserProgressBar)made;
            }
            catch (Exception e) { log($"  (no bar in SolidWorks: {e.Message})"); }
        }

        /// <summary>One step further. False when the person pressed Esc.</summary>
        public bool Next() => bar == null || bar.UpdateProgress(++at) != (int)swUpdateProgressError_e.swUpdateProgressError_UserCancel;

        public void Dispose() => bar?.End();
    }
}
