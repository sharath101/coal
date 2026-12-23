import { defineConfig } from 'vitest/config';

// Its own databases, so `pnpm test` can run while the exam is under way (test/databases.ts). Two
// runs at once (the exam and the questions, or parts of the questions) each need their own prefix,
// or one clears the other's databases as it starts: COAL_TEST_DB_PREFIX=coal_qa pnpm eval:questions
const prefix = process.env.COAL_TEST_DB_PREFIX ?? 'coal_eval';
process.env.COAL_TEST_DB_PREFIX = prefix;

/**
 * The AI's exam and the day-to-day questions, against the real model: `pnpm eval:ai` and
 * `pnpm eval:questions`. Not part of `pnpm test` or CI.
 */
export default defineConfig({
  test: {
    include: ['eval/**/*.eval.ts'],
    globalSetup: ['test/global-setup.ts'],
    env: { NODE_ENV: 'test', COAL_TEST_DB_PREFIX: prefix },
    reporters: ['verbose'],
    fileParallelism: false,
    testTimeout: 900_000,
    maxConcurrency: 5,
    hookTimeout: 180_000,
  },
});
