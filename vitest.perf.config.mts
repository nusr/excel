import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Timing budgets live outside the default suite: they are environment sensitive and would
// compete with the unit tests for CPU. CI still runs them in a dedicated step.
export default defineConfig({
  root: fileURLToPath(new URL('./packages/excel-collab', import.meta.url)),
  test: {
    globals: true,
    clearMocks: true,
    testTimeout: 120_000,
    environment: 'jsdom',
    pool: 'vmThreads',
    css: {
      modules: { classNameStrategy: 'non-scoped' },
    },
    environmentOptions: {
      jsdom: { url: 'http://localhost/' },
    },
    include: ['src/**/__tests__/**/*.perf.ts'],
    setupFiles: [fileURLToPath(new URL('./scripts/vitest.setup.ts', import.meta.url))],
    isolate: true,
    maxWorkers: 1,
  },
});
