import { designSubscriptions } from '../modules/documents/design';
import { OutboxDispatcher, startOutboxListener } from '../modules/events/dispatcher';
import { SUBSCRIPTIONS } from '../modules/events/subscriptions';
import { researchSubscriptions } from '../modules/research/jobs';
import { registerImplementations } from '../core/http/endpoint';
import { IMPLEMENTATIONS } from '../modules';
import { tellWhatHappened } from '../modules/whatsapp/tick';
import type { createRuntime } from '../runtime';
import { sendConvert, sendResearch, startJobs } from '.';

/** Background work: the job queue and the outbox. Run one or more copies beside the API. */
export async function startWorker(runtime: Awaited<ReturnType<typeof createRuntime>>) {
  const { deps, log } = runtime;
  // What COAL tells on WhatsApp is read through the endpoints, as the person it is for.
  registerImplementations(IMPLEMENTATIONS);
  const boss = await startJobs(deps, log);
  // A confirmed research run and a saved model go to the job queue, which only this process holds.
  const dispatcher = new OutboxDispatcher(
    deps.db,
    [
      ...SUBSCRIPTIONS,
      ...researchSubscriptions((runId) => sendResearch(boss, runId)),
      // A saved STEP file gets its 3D view.
      ...designSubscriptions((fileId) => sendConvert(boss, fileId)),
    ],
    log,
  );
  const stopOutbox = await startOutboxListener(dispatcher, deps.config.databaseUrl, {
    pollMs: deps.config.outboxPollMs,
    log,
    afterDelivery: async () => {
      await tellWhatHappened(deps);
    },
  });
  log.info('worker started');

  return async function stop() {
    await stopOutbox();
    await boss.stop({ graceful: true });
  };
}
