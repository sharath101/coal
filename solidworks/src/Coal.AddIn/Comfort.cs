using System;
using System.Collections.Generic;
using Coal.Design;

namespace Coal.AddIn
{
    /// <summary>
    /// What no part needs for its shape: what only tells something, makes it nicer, or looks whether all is well. One odd
    /// answer of SolidWorks there must not cost the part, and still less a whole self-test. So each of these fails by
    /// itself: the log says it, once for each, and the work goes on without.
    /// </summary>
    public sealed class Comfort
    {
        private readonly Action<string> log;
        private readonly HashSet<string> said = new HashSet<string>();
        public Comfort(Action<string> log) => this.log = log;

        /// <summary>`what`: in words, for the log. `without`: what is gone by where there is no answer.</summary>
        public T Ask<T>(string what, T without, Func<T> ask)
        {
            try { return ask(); }
            // Only the designer stops it.
            catch (Exception e) when (!(e is StoppedException))
            {
                if (said.Add(what)) log($"  (SolidWorks failed at this, and COAL goes on without it: {what}. {(e is DesignException ? e.Message : $"{e.GetType().Name}: {e.Message}")})");
                return without;
            }
        }

        public void Do(string what, Action act) => Ask(what, false, () => { act(); return true; });
    }
}
