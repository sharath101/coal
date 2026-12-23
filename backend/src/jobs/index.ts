import { PgBoss } from 'pg-boss';
import type { Logger } from 'pino';
import type { Db } from '../core/db/client';
import type { AppDeps } from '../core/deps';
import { deleteOldIdempotencyKeys } from '../core/http/idempotency';
import { systemContext } from '../core/http/context';
import { verifyAuditChain } from '../modules/audit/service';
import { stepFilesOfDesigns } from '../modules/designs/service';
import { convertModel, sweepModels } from '../modules/documents/design';
import { scanPending } from '../modules/files/service';
import { runReminders } from '../modules/notifications/reminders';
import { runResearch } from '../modules/research/assistant';
import { sweepResearch } from '../modules/research/jobs';
import { recomputeAll } from '../modules/schedule/nightly';
import { tellWhatHappened, tickWhatsApp } from '../modules/whatsapp/tick';

/**
 * Background jobs (docs/architecture.md#background-jobs). Each job is safe to run twice.
 */
export const JOBS = {
  auditChainCheck: 'audit.verify-chain',
  idempotencyCleanup: 'platform.idempotency-cleanup',
  scanPendingFiles: 'files.scan-pending',
  recomputeSchedules: 'schedule.recompute',
  sendReminders: 'notifications.reminders',
  runResearch: 'research.run',
  sweepResearch: 'research.sweep',
  convertModel: 'documents.convert-model',
  sweepModels: 'documents.sweep-models',
  whatsapp: 'whatsapp.tick',
} as const;

export async function runAuditChainCheck(db: Db, log: Logger) {
  const result = await verifyAuditChain(db);
  if (result.ok) log.info({ checked: result.checked }, 'audit chain intact');
  else log.error(result, 'AUDIT CHAIN BROKEN');
  return result;
}

/** Queues a research run once: a second send for the same run is dropped. */
export async function sendResearch(boss: PgBoss, runId: string): Promise<void> {
  await boss.send(JOBS.runResearch, { runId }, { singletonKey: runId });
}

/** Queues the 3D view of a STEP file. A file is converted once, whoever sends it (`convertModel`). */
export async function sendConvert(boss: PgBoss, fileId: string): Promise<void> {
  await boss.send(JOBS.convertModel, { fileId }, { singletonKey: fileId });
}

export async function startJobs(deps: AppDeps, log: Logger) {
  const boss = new PgBoss({
    connectionString: deps.config.databaseUrl,
    application_name: 'coal-jobs',
  });
  boss.on('error', (error) => log.error({ err: error }, 'job queue error'));
  await boss.start();

  await boss.createQueue(JOBS.auditChainCheck);
  await boss.createQueue(JOBS.idempotencyCleanup);
  await boss.createQueue(JOBS.scanPendingFiles);
  await boss.createQueue(JOBS.recomputeSchedules);
  await boss.createQueue(JOBS.sendReminders);
  // A research run is taken only while it is queued, so a repeat does nothing.
  await boss.createQueue(JOBS.runResearch, {
    retryLimit: 0,
    expireInSeconds: Math.ceil(deps.config.research.timeoutMs / 1000) + 120,
  });
  await boss.createQueue(JOBS.sweepResearch);
  // A file's conversion is taken by one worker at a time, so a repeat does nothing.
  await boss.createQueue(JOBS.convertModel, {
    retryLimit: 0,
    expireInSeconds: Math.ceil(deps.config.models.timeoutMs / 1000) + 120,
  });
  await boss.createQueue(JOBS.sweepModels);
  await boss.createQueue(JOBS.whatsapp, { retryLimit: 0 });
  await boss.schedule(JOBS.auditChainCheck, '30 2 * * *', null, { tz: 'Asia/Kolkata' });
  await boss.schedule(JOBS.idempotencyCleanup, '0 * * * *', null, { tz: 'Asia/Kolkata' });
  // Uploads whose scan didn't finish (the scanner was down) are tried again.
  await boss.schedule(JOBS.scanPendingFiles, '* * * * *', null, { tz: 'Asia/Kolkata' });
  // Time passing makes steps late: dates and health are worked out again after midnight, and
  // the day's reminders go out at the start of the working day.
  await boss.schedule(JOBS.recomputeSchedules, '10 0 * * *', null, { tz: 'Asia/Kolkata' });
  await boss.schedule(JOBS.sendReminders, '30 8 * * *', null, { tz: 'Asia/Kolkata' });
  await boss.schedule(JOBS.sweepResearch, '* * * * *', null, { tz: 'Asia/Kolkata' });
  await boss.schedule(JOBS.sweepModels, '* * * * *', null, { tz: 'Asia/Kolkata' });
  // The summaries come at the minute the admin set (docs/whatsapp-messages.md#summaries).
  if (deps.whatsapp) await boss.schedule(JOBS.whatsapp, '* * * * *', null, { tz: 'Asia/Kolkata' });
  else await boss.unschedule(JOBS.whatsapp);

  await boss.work(JOBS.auditChainCheck, async () => {
    await runAuditChainCheck(deps.db, log);
  });
  await boss.work(JOBS.idempotencyCleanup, async () => {
    await deleteOldIdempotencyKeys(deps.db);
  });
  await boss.work(JOBS.scanPendingFiles, async () => {
    const scanned = await scanPending(deps, systemContext(deps.config.orgId, 'job'));
    if (scanned > 0) log.info({ scanned }, 'scanned waiting uploads');
  });
  await boss.work(JOBS.recomputeSchedules, async () => {
    const projects = await recomputeAll(deps, deps.config.orgId);
    log.info({ projects }, 'worked out the schedules again');
  });
  await boss.work(JOBS.sendReminders, async () => {
    // Dates first, so a midnight run that was missed (the computer was off) is made up for.
    await recomputeAll(deps, deps.config.orgId);
    const sent = await runReminders(deps, deps.config.orgId);
    if (sent > 0) log.info({ sent }, 'sent reminders');
    await tellWhatHappened(deps);
  });
  await boss.work<{ runId: string }>(JOBS.runResearch, { localConcurrency: 2 }, async (jobs) => {
    for (const job of jobs) {
      const status = await runResearch(deps, job.data.runId);
      log.info({ runId: job.data.runId, status }, 'research run ended');
    }
  });
  await boss.work(JOBS.sweepResearch, async () => {
    const swept = await sweepResearch(deps, (runId) => sendResearch(boss, runId));
    if (swept.resent + swept.abandoned > 0) log.info(swept, 'swept research runs');
  });

  // One model at a time: a large one takes hundreds of megabytes while it is read.
  await boss.work<{ fileId: string }>(JOBS.convertModel, async (jobs) => {
    for (const job of jobs) {
      const status = await convertModel(deps, job.data.fileId);
      log.info({ fileId: job.data.fileId, status }, '3D view made');
    }
  });
  await boss.work(JOBS.whatsapp, async () => {
    const told = await tickWhatsApp(deps);
    if (told.summaries + told.late > 0) log.info(told, 'told people on WhatsApp');
  });
  await boss.work(JOBS.sweepModels, async () => {
    const sent = await sweepModels(
      deps,
      (fileId) => sendConvert(boss, fileId),
      await stepFilesOfDesigns(deps.db, deps.config.orgId),
    );
    if (sent > 0) log.info({ sent }, 'sent models that had no 3D view');
  });

  // Starting up also makes up for a missed midnight run.
  try {
    await recomputeAll(deps, deps.config.orgId);
  } catch (error) {
    log.warn({ err: error }, 'could not work the schedules out at start');
  }

  return boss;
}
