import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // A few work through thousands of threads: on a busy computer that takes longer than the usual five seconds.
    testTimeout: 30_000,
  },
});
