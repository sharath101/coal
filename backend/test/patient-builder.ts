import { CadBuilder } from '../src/modules/designs/builder';

/**
 * COAL's own build (docs/designs.md#coals-own-build) for tests that aren't about time, and how long such a test may
 * take. The build server has four slow cores and runs all the test files side by side: what takes ten seconds elsewhere
 * can take a minute there. With the times of the real one, a test would fail by chance.
 */
export const PATIENT = 300_000;
/** A little less than its test has: so a build that hangs is ended, and says so. */
const BUILD_MS = 240_000;
/** Another time for cutting threads, or for finding them, is for a test of just that. */
export const patientBuilder = (threadsMs = BUILD_MS, findMs = BUILD_MS) =>
  new CadBuilder({ buildTimeoutMs: BUILD_MS }, threadsMs, findMs);
