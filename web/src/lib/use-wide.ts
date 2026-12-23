import { useSyncExternalStore } from 'react';

/** From here there is room for two columns side by side (Tailwind's `lg`). */
const WIDE = '(min-width: 1024px)';

const subscribe = (changed: () => void) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
};

/** Whether the window is wide, for a page that shows more then, and not only elsewhere. */
export const useWide = (): boolean =>
  useSyncExternalStore(
    subscribe,
    () => window.matchMedia(WIDE).matches,
    () => false,
  );
