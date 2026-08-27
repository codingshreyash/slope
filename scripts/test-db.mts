/**
 * Derives the test database URL and makes sure it exists and is migrated.
 *
 * Tests truncate. If they ran against the development database, the first
 * `pnpm test` after connecting a real institution would delete real financial
 * history. So tests get their own database — `<name>_test` — created here and
 * enforced by a guard in tests/helpers/db.ts that refuses to truncate anything
 * whose name does not end in `_test`.
 */
import postgres from 'postgres';

/** `…/slope` → `…/slope_test`. Honours TEST_DATABASE_URL if set explicitly. */
export function testDatabaseUrl(databaseUrl: string, override?: string): string {
  if (override) return override;
  const url = new URL(databaseUrl);
  const name = url.pathname.replace(/^\//, '');
  if (!name) throw new Error('DATABASE_URL has no database name.');
  if (name.endsWith('_test')) return url.toString();
  url.pathname = `/${name}_test`;
  return url.toString();
}

async function main(): Promise<void> {
  const { config } = await import('dotenv');
  config({ path: '.env.local', quiet: true });

  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL is not set. Copy .env.example to .env.local.');
    process.exit(1);
  }

  const target = testDatabaseUrl(process.env.DATABASE_URL, process.env.TEST_DATABASE_URL);
  const url = new URL(target);
  const name = url.pathname.replace(/^\//, '');

  // Connect to the maintenance database to create the test one if needed.
  const adminUrl = new URL(target);
  adminUrl.pathname = '/postgres';
  const admin = postgres(adminUrl.toString(), { max: 1, onnotice: () => {} });
  try {
    const existing = await admin`select 1 from pg_database where datname = ${name}`;
    if (existing.length === 0) {
      await admin.unsafe(`create database "${name}"`);
      console.log(`created test database ${name}`);
    }
  } finally {
    await admin.end();
  }

  const { drizzle } = await import('drizzle-orm/postgres-js');
  const { migrate } = await import('drizzle-orm/postgres-js/migrator');
  const sql = postgres(target, { max: 1, onnotice: () => {} });
  try {
    await migrate(drizzle(sql), { migrationsFolder: './drizzle' });
  } finally {
    await sql.end();
  }
}

// Only run when invoked directly, so the helper can be imported by tests.
if (process.argv[1]?.endsWith('test-db.mts')) {
  main().catch((error: unknown) => {
    console.error(
      'test database setup failed:',
      error instanceof Error ? error.message : 'unknown error',
    );
    process.exit(1);
  });
}
