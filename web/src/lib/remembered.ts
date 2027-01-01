import { useSyncExternalStore } from 'react';
import { useMe } from './queries';
import { createStore } from './store';

const memory = createStore<ReadonlyMap<string, unknown>>(new Map());

/**
 * Something only the page knows: what SolidWorks is at, a number that was typed. It is remembered for as long
 * as the page is open, and not by the button or the tab it began in: there can be two of those, they come and
 * go, and SolidWorks can be at a part for minutes. The second value changes it. The third tells what it is by now, for
 * what was begun minutes ago.
 */
export function useRemembered<T>(about: string, first: T) {
  // Someone else who signs in on the same page begins anew.
  const key = `${useMe().data?.id} ${about}`;
  const read = () => (memory.now().has(key) ? (memory.now().get(key) as T) : first);
  // At once, and not a moment later as from the query cache: in a box that is typed in, the cursor would jump.
  const now = useSyncExternalStore(memory.watch, read, () => first);
  const remember = (next: (was: T) => T) =>
    memory.set(new Map(memory.now()).set(key, next(read())));
  return [now, remember, read] as const;
}
