import { ApiError, createApiClient } from '@coal/shared';
import { createStore } from './store';

/** Counts the answers that nobody is signed in any more. Some pages then go to sign in (`useSignInAgain`). */
export const notSignedIn = createStore(0);

/**
 * Asks COAL. Every question of the website goes this way, also the one whose answer is read as it is written: the session
 * can end at any of them, and in SolidWorks there is no address bar to sign in again by.
 */
export const ask: typeof fetch = async (...question) => {
  const answer = await fetch(...question);
  if (answer.status === 401) notSignedIn.set(notSignedIn.now() + 1);
  return answer;
};

/** The typed API client, built from the endpoint contracts in shared/. Same origin: /api/v1. */
export const api = createApiClient({ fetch: ask });

/** That nobody is signed in any more. The page goes to sign in by itself, and after that it is no fault to be told of. */
export const isSignedOut = (error: unknown): boolean =>
  error instanceof ApiError && error.code === 'NOT_SIGNED_IN';
