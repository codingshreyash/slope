import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      'server-only': fileURLToPath(new URL('./tests/stubs/server-only.ts', import.meta.url)),
    },
  },
  test: {
    /*
     * Node by default — almost everything here is a pure function over money
     * and dates, and a DOM would only slow it down. A component test opts in
     * with `// @vitest-environment jsdom` at the top of its file.
     */
    environment: 'node',
    /*
     * `.tsx` is included deliberately. It was not, and a component test could
     * be written, committed and never collected: no error, no warning, a green
     * run. Every client component was untested for that reason.
     */
    include: ['src/**/*.test.{ts,tsx}', 'tests/**/*.test.{ts,tsx}'],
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
