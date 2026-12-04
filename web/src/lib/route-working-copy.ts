import { RouteEdits } from '@coal/shared';
import { z } from 'zod';

/**
 * The route page's working copy, kept in this browser so a reload doesn't lose it
 * (docs/route-page.md#the-page). It holds only what the admin may change about the route, never
 * anything of the work. It is kept with the route it was made from: once the route has changed,
 * the copy no longer fits and is dropped.
 */
const Kept = z.object({ basedOn: z.number().int(), edits: RouteEdits });

const placeOf = (route: string) => `coal.route-working-copy.${route}`;

export function readKept(
  route: string,
  version: number,
): { edits: RouteEdits | null; dropped: boolean } {
  try {
    const raw = window.localStorage.getItem(placeOf(route));
    if (!raw) return { edits: null, dropped: false };
    const kept = Kept.safeParse(JSON.parse(raw));
    if (kept.success && kept.data.basedOn === version) {
      return { edits: kept.data.edits, dropped: false };
    }
    window.localStorage.removeItem(placeOf(route));
    return { edits: null, dropped: kept.success };
  } catch {
    // A browser that keeps nothing (private mode, storage turned off): the page works without.
    return { edits: null, dropped: false };
  }
}

export function keep(route: string, version: number, edits: RouteEdits): void {
  try {
    window.localStorage.setItem(placeOf(route), JSON.stringify({ basedOn: version, edits }));
  } catch {
    // Nothing to do: the working copy then lasts only while the page is open.
  }
}

export function forget(route: string): void {
  try {
    window.localStorage.removeItem(placeOf(route));
  } catch {
    // Nothing was kept.
  }
}
