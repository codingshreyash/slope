/**
 * Database client.
 *
 * postgres.js over plain TCP, which works identically against the local
 * container, Neon, or anything else that speaks Postgres. Nothing here is
 * coupled to a hosting provider (spec §15).
 *
 * The connection is created on FIRST USE, not at import.
 *
 * That distinction is load-bearing. Next evaluates every route module while
 * collecting page data at build time, so an eager client made importing this
 * file a side effect that read the environment — and a build with no
 * DATABASE_URL failed with "Slope will not start with a configuration it
 * cannot trust", which is true at runtime and nonsense at build time. Env
 * validation should fail on the request that needs the value, with a message
 * about that request.
 */

import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { env } from '@/lib/env';
import * as schema from './schema';

type Sql = ReturnType<typeof postgres>;
type Db = ReturnType<typeof drizzle<typeof schema>>;

declare global {
  var __slopeSql: Sql | undefined;
  var __slopeDb: Db | undefined;
}

function connect(): Sql {
  // Reused across hot reloads in dev so the connection count stays bounded.
  if (globalThis.__slopeSql) return globalThis.__slopeSql;

  const client = postgres(env().DATABASE_URL, {
    // Serverless invocations are short-lived; a large pool just exhausts the
    // database's connection limit.
    max: env().NODE_ENV === 'production' ? 1 : 5,
    prepare: false,
    // Never echo query parameters — they carry account numbers and balances.
    onnotice: () => {},
  });

  if (env().NODE_ENV !== 'production') globalThis.__slopeSql = client;
  return client;
}

function instance(): Db {
  if (!globalThis.__slopeDb) {
    globalThis.__slopeDb = drizzle(connect(), { schema });
  }
  return globalThis.__slopeDb;
}

/**
 * Behaves exactly like the drizzle client, but nothing connects until a query
 * is actually made. Methods are bound to the real instance so `this` survives
 * the indirection.
 */
export const db: Db = new Proxy({} as Db, {
  get(_target, property, receiver) {
    const real = instance() as unknown as Record<string | symbol, unknown>;
    const value = Reflect.get(real, property, receiver);
    return typeof value === 'function' ? value.bind(real) : value;
  },
});

/** The raw postgres.js client, for the few places that need SQL directly. */
export const sql: Sql = new Proxy((() => {}) as unknown as Sql, {
  get(_target, property, receiver) {
    const real = connect() as unknown as Record<string | symbol, unknown>;
    const value = Reflect.get(real, property, receiver);
    return typeof value === 'function' ? value.bind(real) : value;
  },
  apply(_target, _thisArg, args) {
    return (connect() as unknown as (...a: unknown[]) => unknown)(...args);
  },
});

export { schema };
