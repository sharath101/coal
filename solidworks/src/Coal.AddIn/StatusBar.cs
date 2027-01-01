using System;
using SolidWorks.Interop.sldworks;
using SolidWorks.Interop.swconst;

namespace Coal.AddIn
{
    /// <summary>SolidWorks' own bar at the bottom of its window, for work that takes a while. Esc stops it. A SolidWorks that gives none is only a little less friendly.</summary>
    internal sealed class StatusBar : IDisposable
    {
        private const string What = "the bar at the bottom of its window, which says how far it is";
        private readonly Comfort comfort;
        private readonly IUserProgressBar? bar;
        /// <summary>One that failed once is no bar any more.</summary>
        private bool moves;
        private int at;

        public StatusBar(ISldWorks app, string title, int steps, Comfort comfort)
        {
            this.comfort = comfort;
            bar = comfort.Ask<IUserProgressBar?>(What, null, () => app.GetUserProgressBar(out UserProgressBar made) && ((IUserProgressBar)made).Start(0, steps, title) ? (IUserProgressBar)made : null);
            moves = bar != null;
        }

        /// <summary>One step further. False when the person pressed Esc.</summary>
        public bool Next() => At(at + 1);
        /// <summary>At this step, also when it is there already.</summary>
        public bool At(int step)
        {
            at = step;
            var answer = moves ? comfort.Ask<int?>(What, null, () => bar!.UpdateProgress(step)) : null;
            moves &= answer != null;
            return answer != (int)swUpdateProgressError_e.swUpdateProgressError_UserCancel;
        }

        public void Dispose() { if (bar != null) comfort.Do(What, () => bar.End()); }
    }
}
