import type { RouteDefinition } from '@coal/shared';
import type { Executor } from '../../core/db/client';
import type { AppDeps } from '../../core/deps';
import type { Actor } from '../../core/http/context';

/**
 * What follows a route when it changes (docs/route-page.md#projects-under-way). A route's runs
 * belong to a department's module (for the R&D route, projects), which knows what moving one
 * means: its tasks, its dates, its people. That module registers here by the route's key, so the
 * process module, which serves every department, can ask it without knowing it.
 */

/** How many running things a changed route reaches: numbers only, which is all the admin sees. */
export interface RouteReach {
  /** They follow the change at once. */
  now: number;
  /** They follow when the step they are working on, which the change touches, is finished. */
  later: number;
}

/** A thing that runs a route, as the people who may see it know it (a project's code). */
export interface RunLabel {
  id: string;
  label: string;
}

export interface RouteFollower {
  /** What a changed route would reach, without changing anything. */
  count(ex: Executor, orgId: string, candidate: RouteDefinition): Promise<RouteReach>;
  /** Moves everything that can follow to the route in use. `actor` is who changed the route. */
  follow(
    deps: AppDeps,
    orgId: string,
    actor: Actor,
  ): Promise<{ followed: RunLabel[]; waiting: RunLabel[] }>;
}

const followers = new Map<string, RouteFollower>();

export function registerFollower(key: string, follower: RouteFollower): void {
  followers.set(key, follower);
}

export const followerOf = (key: string): RouteFollower | undefined => followers.get(key);
