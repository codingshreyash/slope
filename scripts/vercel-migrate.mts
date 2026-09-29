/**
 * Apply database migrations as part of a Vercel production build.
 *
 * Runs before `next build` (see the `vercel-build` script), so new code is
 * never served against a schema that lacks what it reads. If a migration
 * fails, this exits non-zero, the build fails, and the deployment already
 * live keeps serving — a failed deploy is recoverable, a half-migrated one
 * serving errors is not.
 *
 * Production only. A preview build of an unmerged branch must never change
 * the real database, even when previews are configured with the same URL.
 *
 * Because the old deployment keeps serving until the new one is promoted,
 * every migration has to be safe for the previous code to run against:
 * add columns and tables freely; rename or drop only in a later deploy, once
 * nothing reads the old shape.
 */
import { spawnSync } from 'node:child_process';

const target = process.env.VERCEL_ENV;

if (target !== 'production') {
  console.log(`[migrate] skipped: VERCEL_ENV is ${target ?? 'unset'}, not production.`);
  process.exit(0);
}

/*
 * Neon's integration also provides a direct, unpooled URL. A migration runs a
 * multi-statement transaction, which a transaction-mode pooler is not built
 * for, so the direct connection is preferred when it exists.
 */
const direct = process.env.DATABASE_URL_UNPOOLED ?? process.env.POSTGRES_URL_NON_POOLING;
const env = { ...process.env, ...(direct ? { DATABASE_URL: direct } : {}) };

if (!env.DATABASE_URL) {
  console.error('[migrate] DATABASE_URL is not set for production builds.');
  process.exit(1);
}

console.log(`[migrate] applying migrations (${direct ? 'direct' : 'pooled'} connection)…`);
const result = spawnSync('pnpm', ['exec', 'tsx', 'src/db/migrate.ts'], { stdio: 'inherit', env });
process.exit(result.status ?? 1);
