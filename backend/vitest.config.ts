import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    globalSetup: ['test/global-setup.ts'],
    env: { NODE_ENV: 'test' },
    // Three times what the longest takes on four cores while other files build parts for real (test/patient-builder.ts).
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
