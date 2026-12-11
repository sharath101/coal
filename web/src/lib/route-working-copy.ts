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

/**
 * Why a kept working copy was not brought back: the route `changed` since it was made, or it can
 * no longer be `read` (COAL itself has changed what a working copy holds).
 */
export type Dropped = 'changed' | 'unusable';

export function readKept(
  route: string,
  version: number,
): { edits: RouteEdits | null; dropped: Dropped | null } {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(placeOf(route));
  } catch {
    // A browser that keeps nothing (private mode, storage turned off): the page works without.
    return { edits: null, dropped: null };
  }
  if (!raw) return { edits: null, dropped: null };
  let kept: ReturnType<typeof Kept.safeParse> | null = null;
  try {
    kept = Kept.safeParse(JSON.parse(raw));
  } catch {
    // Not what the page wrote.
  }
  if (kept?.success && kept.data.basedOn === version) {
    return { edits: kept.data.edits, dropped: null };
  }
  forget(route);
  return { edits: null, dropped: kept?.success ? 'changed' : 'unusable' };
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
