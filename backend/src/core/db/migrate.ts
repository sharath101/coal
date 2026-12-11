import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { loadOrgCatalogue } from '../../modules/org/service';
import { placeUnplacedUsers } from '../../modules/users/service';
import { backfillRunRoutes } from '../../modules/process/backfill';
import { loadProcessVersions } from '../../modules/process/service';
import { loadDocumentTypes } from '../../modules/templates/service';
import { loadProductLines } from '../../modules/rnd/service';
import { loadResearchSources } from '../../modules/research/service';
import { loadDashboardViews } from '../../modules/widgets/views';
import { loadAiLimits } from '../../modules/ai/allowance';
import { createDb } from './client';

export const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../../migrations', import.meta.url));

/** Runs the migrations, then loads the reference data (departments, roles, product lines, routes, document types, the default research sources, the starting Dashboard views, the starting AI limit). */
export async function migrateAndSeed(databaseUrl: string, orgId: string): Promise<void> {
  const { db, pool } = createDb(databaseUrl, 1);
  try {
    await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
    await db.transaction(async (tx) => {
      await loadOrgCatalogue(tx, orgId);
      await placeUnplacedUsers(tx, orgId);
      await loadProductLines(tx, orgId);
      await loadProcessVersions(tx, orgId);
      // One-off, for runs from before the next-stage rule (P166): see `backfillRunRoutes`.
      await backfillRunRoutes(tx, orgId);
      await loadDocumentTypes(tx, orgId);
      await loadResearchSources(tx, orgId);
      await loadDashboardViews(tx, orgId);
      await loadAiLimits(tx, orgId);
    });
  } finally {
    await pool.end();
  }
}
