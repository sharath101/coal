/** A value that belongs to no component, such as what SolidWorks is at. `watch` is for `useSyncExternalStore`. */
export function createStore<T>(first: T) {
  let value = first;
  const watchers = new Set<() => void>();
  return {
    now: () => value,
    set: (next: T) => {
      value = next;
      for (const changed of watchers) changed();
    },
    watch: (changed: () => void) => {
      watchers.add(changed);
      return () => watchers.delete(changed);
    },
  };
}
