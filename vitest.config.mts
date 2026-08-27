import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      'server-only': fileURLToPath(new URL('./tests/stubs/server-only.ts', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
    setupFiles: ['./tests/setup.ts'],
    /*
     * Integration tests share one Postgres database and truncate between
     * tests, so two test FILES running at once delete each other's rows. The
     * failure is nondeterministic and looks like a bug in the code under test,
     * which is the worst kind. Sequential files keep the suite honest; it runs
     * in a few seconds either way.
     */
    fileParallelism: false,
  },
});
