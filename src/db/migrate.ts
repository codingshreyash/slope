/**
 * Migration runner. Used locally (`pnpm db:migrate`) and in the deploy step.
 * Uses its own single-use connection so it never touches the app pool.
 */

import { config } from 'dotenv';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

async function main(): Promise<void> {
  config({ path: '.env.local', quiet: true });

  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is not set. Copy .env.example to .env.local.');
    process.exit(1);
  }

  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await migrate(drizzle(sql), { migrationsFolder: './drizzle' });
    console.log('migrations applied');
  } finally {
    await sql.end();
  }

  // The system categories are part of the schema contract — every transaction
  // points at one — so seeding belongs here rather than in application code
  // that may or may not run.
  const { seedCategories } = await import('@/lib/categories/seed');
  const { sql: appSql } = await import('@/db');
  await seedCategories();
  await appSql.end();
  console.log('categories seeded');
}

main().catch((error: unknown) => {
  // Print the message only. A connection error from postgres.js can carry the
  // full connection string in its properties (spec §18, Principle 4).
  console.error('migration failed:', error instanceof Error ? error.message : 'unknown error');
  process.exit(1);
});
