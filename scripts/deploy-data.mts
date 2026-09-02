/**
 * Copy this deployment's data to another Postgres.
 *
 *   TARGET_DATABASE_URL=... pnpm deploy:data
 *
 * Moving rather than starting fresh matters for one reason above all: the
 * account snapshots. An investment balance cannot be reconstructed after the
 * fact, so every day of net-worth history that exists is a day Slope observed
 * and can never observe again. Starting the hosted deployment empty would
 * throw that away permanently.
 *
 * The Plaid tokens come across as ciphertext and keep working only if the new
 * host is given the SAME SLOPE_ENCRYPTION_KEY. With a different key they are
 * unreadable and every institution must be linked again.
 *
 * Refuses to run against a target that already holds data.
 */
import { config } from 'dotenv';
config({ path: '.env.local', quiet: true });

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import postgres from 'postgres';

const run = promisify(execFile);

const source = process.env.DATABASE_URL;
const target = process.env.TARGET_DATABASE_URL;

if (!source || !target) {
  console.error('Set DATABASE_URL (in .env.local) and TARGET_DATABASE_URL.');
  process.exit(1);
}
if (source === target) {
  console.error('Source and target are the same database.');
  process.exit(1);
}

const sourceName = new URL(source).pathname.replace(/^\//, '');

async function main() {
  const remote = postgres(target as string, { max: 1, onnotice: () => {} });

  try {
    // Never overwrite a database that already holds something.
    const existing = await remote<{ tablename: string }[]>`
      select tablename from pg_tables where schemaname = 'public'
    `;
    if (existing.length > 0) {
      console.error(
        `\nThe target already has ${existing.length} table(s). Refusing to write over it.\n` +
          'Point at an empty database, or drop its public schema first.\n',
      );
      process.exit(1);
    }

    console.log('Dumping the local database…');
    const { stdout: dump } = await run(
      'docker',
      ['exec', 'slope-db', 'pg_dump', '-U', 'slope', '-d', sourceName, '--no-owner', '--no-acl'],
      { maxBuffer: 512 * 1024 * 1024 },
    );
    console.log(`  ${(dump.length / 1024).toFixed(0)} kB`);

    console.log('Restoring into the target…');
    // psql runs from the container so no local client is needed; the target
    // URL is passed through the environment, never the command line, so it
    // cannot appear in a process listing.
    await run(
      'docker',
      ['exec', '-i', '-e', 'PGURL', 'slope-db', 'sh', '-c', 'psql -q -v ON_ERROR_STOP=1 "$PGURL"'],
      { env: { ...process.env, PGURL: target as string }, maxBuffer: 512 * 1024 * 1024, input: dump } as never,
    );

    const tables = await remote<{ tablename: string }[]>`
      select tablename from pg_tables where schemaname = 'public' order by tablename
    `;

    const local = postgres(source as string, { max: 1, onnotice: () => {} });
    let mismatches = 0;
    for (const { tablename } of tables) {
      const [a] = await local.unsafe(`select count(*)::int as n from "${tablename}"`);
      const [b] = await remote.unsafe(`select count(*)::int as n from "${tablename}"`);
      if (a.n !== b.n) mismatches += 1;
      console.log(`  ${a.n === b.n ? 'ok  ' : 'FAIL'} ${tablename.padEnd(26)} ${a.n} → ${b.n}`);
    }
    await local.end();

    if (mismatches > 0) {
      console.error(`\n${mismatches} table(s) did not copy correctly.\n`);
      process.exit(1);
    }

    console.log(`\nCopied ${tables.length} tables.`);
    console.log(
      '\nGive the new host the SAME SLOPE_ENCRYPTION_KEY, or the Plaid tokens that came\n' +
        'across are unreadable and every institution must be linked again.\n',
    );
  } finally {
    await remote.end();
  }
}

main().catch((error: unknown) => {
  console.error('Copy failed:', error instanceof Error ? error.message : 'unknown error');
  process.exit(1);
});
