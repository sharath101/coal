import pino from 'pino';
import { loadConfig } from './core/config';
import { createDb } from './core/db/client';
import type { AppDeps } from './core/deps';
import { createProvider } from './modules/ai/gateway';
import { CadBuilder } from './modules/designs/builder';
import { OcctConverter } from './modules/documents/model';
import { GotenbergRenderer } from './modules/documents/pdf';
import { ClamdScanner } from './modules/files/scanner';
import { S3FileStorage } from './modules/files/storage';
import { createWhatsApp } from './modules/whatsapp/provider';

/** Builds what the API and the worker both need. */
export async function createRuntime() {
  const config = loadConfig();
  const log = pino({ level: config.logLevel });
  const { db, pool } = createDb(config.databaseUrl, 10, (error) =>
    log.error({ err: error }, 'idle database connection failed'),
  );
  const storage = new S3FileStorage(config.storage);
  if (config.storage.createBucket) await storage.ensureBucket();
  const deps: AppDeps = {
    config,
    db,
    storage,
    pdf: new GotenbergRenderer(config.pdf),
    models: new OcctConverter(config.models),
    designs: new CadBuilder(config.designs),
    scanner: config.scan ? new ClamdScanner(config.scan) : null,
    ai: createProvider(config),
    whatsapp: createWhatsApp(config),
    now: () => new Date(),
    fetchOutside: globalThis.fetch,
  };
  return { deps, pool, log };
}
