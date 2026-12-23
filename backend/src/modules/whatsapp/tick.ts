import type { AppDeps } from '../../core/deps';
import { tellLate, tellNow } from './alerts';
import { sendWaiting } from './messages';
import { handleLeftOver } from './receive';
import { sendSummaries } from './summaries';

/** What just happened is told: run after COAL's notifications are written. */
export async function tellWhatHappened(deps: AppDeps): Promise<number> {
  if (!deps.whatsapp) return 0;
  const told = await tellNow(deps);
  await sendWaiting(deps);
  return told;
}

/**
 * Every minute: the summaries whose time has come, late work brought up again, what waited for the
 * hours to begin, and whatever a stopped process left behind. Safe to run twice at once: each
 * message is kept under a key, and taken by one sender.
 */
export async function tickWhatsApp(deps: AppDeps): Promise<{ summaries: number; late: number }> {
  if (!deps.whatsapp) return { summaries: 0, late: 0 };
  const summaries = await sendSummaries(deps);
  const late = await tellLate(deps);
  await tellNow(deps);
  await sendWaiting(deps);
  await handleLeftOver(deps);
  return { summaries, late };
}
