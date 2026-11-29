import { mkdirSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectReports, renderReports } from '../modules/ai/reports';
import { createRuntime } from '../runtime';

/**
 * Collects the assistant's replies that are worth a second look: those a person marked with a
 * thumbs down (with what they said was wrong), and those that failed or whose look on the web
 * failed or was cut short (docs/ai-issues.md#how-a-report-reaches-the-register).
 *
 *   pnpm --filter @coal/backend ai:reports                      the last 14 days
 *   pnpm --filter @coal/backend ai:reports --since=2026-12-01   from a day on
 *   pnpm --filter @coal/backend ai:reports --out=<folder>       somewhere other than private/ai-reports/
 *
 * It reads the database in DATABASE_URL (the test deployment's: docs/demo-hosting.md). The file
 * holds what people typed, so it goes to `private/`, which is never committed.
 */
const REPO_ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const DAY_MS = 24 * 60 * 60 * 1000;

const arg = (name: string) =>
  process.argv
    .slice(2)
    .find((a) => a.startsWith(`--${name}=`))
    ?.slice(name.length + 3);

const now = new Date();
const since = arg('since') ? new Date(`${arg('since')}T00:00:00Z`) : new Date(+now - 14 * DAY_MS);
if (Number.isNaN(+since)) {
  console.error('--since must be a day, such as --since=2026-12-01');
  process.exit(1);
}
const folder = resolve(arg('out') ?? `${REPO_ROOT}/private/ai-reports`);

const runtime = await createRuntime();
try {
  const reports = await collectReports(runtime.deps.db, runtime.deps.config.orgId, since);
  mkdirSync(folder, { recursive: true });
  const file = `${folder}/ai-reports-${now.toISOString().slice(0, 10)}`;
  writeFileSync(`${file}.md`, renderReports(reports, since, now));
  writeFileSync(`${file}.json`, `${JSON.stringify({ since, until: now, reports }, null, 2)}\n`);
  console.log(
    `${reports.length} replies to look into since ${since.toISOString().slice(0, 10)}: ${relative(REPO_ROOT, file)}.md`,
  );
  if (!relative(REPO_ROOT, folder).startsWith('private')) {
    console.log('This file holds what people typed. Keep it out of git.');
  }
} finally {
  await runtime.pool.end();
}
