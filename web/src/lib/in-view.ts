/**
 * What came of a press is said under its button. In a low panel that can be below the edge of the box that scrolls, and
 * then the press seems to have done nothing. For the `ref` of such a box: what comes into it is brought into view, from
 * its first line on.
 */
const broughtIntoView =
  (counts: (said: HTMLElement, view: DOMRect) => boolean) => (own: HTMLElement | null) => {
    if (!own) return;
    const watcher = new MutationObserver((changes) => {
      const said = changes
        .flatMap(({ addedNodes }) => [...addedNodes])
        .filter((node) => node instanceof HTMLElement && node.offsetHeight > 0) as HTMLElement[];
      const view = own.getBoundingClientRect();
      if (!said.some((one) => counts(one, view))) return;
      const boxes = said.map((one) => one.getBoundingClientRect());
      const above = Math.min(...boxes.map((box) => box.top)) - view.top;
      const below = Math.max(...boxes.map((box) => box.bottom)) - view.bottom;
      own.scrollTop += Math.min(above, Math.max(below, 0));
    });
    watcher.observe(own, { childList: true, subtree: true });
    return () => watcher.disconnect();
  };

/** For a small box: whatever comes into it. */
export const saidInView = broughtIntoView(() => true);

/** How far below the top of its button a refusal begins, at most. */
const UNDER = 52;
/**
 * For a long one, where they may be reading or typing elsewhere by then: only a refusal, and only where something of its
 * button is still in view.
 */
export const refusedInView = broughtIntoView((said, view) => {
  const { top } = said.getBoundingClientRect();
  return said.role === 'alert' && top > view.top && top - UNDER < view.bottom;
});
