/**
 * Database client.
 *
 * postgres.js over plain TCP, which works identically against the local
 * container, Neon, or anything else that speaks Postgres. Nothing here is
 * coupled to a hosting provider (spec §15).
 */

import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { env } from '@/lib/env';
import * as schema from './schema';

declare global {
  // eslint-disable-next-line no-var
  var __slopeSql: ReturnType<typeof postgres> | undefined;
}

function createClient() {
  return postgres(env().DATABASE_URL, {
    // Serverless invocations are short-lived; a large pool just exhausts the
    // database's connection limit.
    max: env().NODE_ENV === 'production' ? 1 : 5,
    prepare: false,
    // Never echo query parameters — they carry account numbers and balances.
    onnotice: () => {},
  });
}

// Reused across hot reloads in dev so the connection count stays bounded.
const sql = globalThis.__slopeSql ?? createClient();
if (env().NODE_ENV !== 'production') globalThis.__slopeSql = sql;

export const db = drizzle(sql, { schema });
export { schema, sql };
