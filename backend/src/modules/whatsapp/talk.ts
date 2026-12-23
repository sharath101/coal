import type { Saying, WaMessage } from '@coal/shared';
import type { AppDeps } from '../../core/deps';
import { AppError } from '../../core/http/errors';
import { updateLink, type LinkedPerson } from './links';
import { queueMessage, sendWaiting } from './messages';
import type { Flow } from './flow';
import type { MessageAbout } from './tables';

/** One message of a person's being answered: who they are, and how COAL answers. */
export interface Talk {
  deps: AppDeps;
  person: LinkedPerson;
  s: Saying;
  /** Sends an answer. */
  say: (message: WaMessage, about?: MessageAbout) => Promise<void>;
  /** Remembers what COAL has just asked, or that it waits for nothing. */
  ask: (flow: WithoutTime<Flow> | null) => Promise<void>;
}
type WithoutTime<T> = T extends unknown ? Omit<T, 'at'> : never;

export function talkOf(deps: AppDeps, person: LinkedPerson, s: Saying): Talk {
  return {
    deps,
    person,
    s,
    async say(message, about) {
      await queueMessage(deps.db, deps.config.orgId, deps.now(), {
        userId: person.actor.userId,
        waUserId: person.link.waUserId,
        message,
        purpose: 'answer',
        ...(about && { about }),
      });
      await sendWaiting(deps, { waUserId: person.link.waUserId });
    },
    async ask(flow) {
      const next = flow && { ...flow, at: deps.now().toISOString() };
      person.link.flow = next;
      await updateLink(deps.db, person.link.id, { flow: next });
    },
  };
}

export const NEVER_MIND = { id: 'never', title: 'Never mind' } as const;

/** A page of COAL, as a link button. Only pages of COAL's own. */
export const opens = (body: string, path: string, button = 'Open COAL'): WaMessage => ({
  type: 'link',
  body,
  button,
  path: path.startsWith('/') && !path.startsWith('//') ? path : '/dashboard',
});

/** What went wrong, in words a person can use: COAL's own refusals say who can and what is missing. */
export function sorry(error: unknown): string {
  if (error instanceof AppError && error.status < 500) return error.message;
  return 'Something went wrong here, and nothing was changed. Try again, or open COAL.';
}

/**
 * Writes down an unexpected failure for whoever runs COAL: what kind and where in the code. Never
 * its message, which may hold the words of a chat or the values of a query.
 */
export function noteFailure(what: string, error: unknown): void {
  if (error instanceof AppError && error.status < 500) return;
  const kind = error instanceof Error ? error.name : typeof error;
  const at =
    error instanceof Error ? (error.stack ?? '').split('\n').filter((l) => /^\s+at /.test(l)) : [];
  console.error(`WhatsApp: ${what} failed (${kind})\n${at.slice(0, 6).join('\n')}`);
}
