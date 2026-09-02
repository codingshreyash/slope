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
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

/*
 * Tables whose rows are bound to the host they were made on and must not
 * travel with the data.
 *
 * A session row IS the credential — anyone holding the matching token
 * authenticates — so copying sessions hands the new deployment a set of live
 * logins minted somewhere else. Challenges are single-use and already expired.
 * Push subscriptions are tied to the origin's service worker and can only fail
 * against a different one.
 *
 * The schema still copies; only the rows are left behind.
 */
const EPHEMERAL = ['sessions', 'webauthn_challenges', 'push_subscriptions'];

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
      [
        'exec',
        'slope-db',
        'pg_dump',
        '-U',
        'slope',
        '-d',
        sourceName,
        '--no-owner',
        '--no-acl',
        ...EPHEMERAL.map((t) => `--exclude-table-data=public.${t}`),
      ],
      { maxBuffer: 512 * 1024 * 1024 },
    );
    console.log(`  ${(dump.length / 1024).toFixed(0)} kB`);

    console.log('Restoring into the target…');
    /*
     * The dump goes to a temp file and is redirected in by the shell.
     * `execFile` has no stdin option — passing one silently waits forever,
     * which is exactly how this hung the first time.
     *
     * psql runs inside the container so no local client is needed, and the
     * target URL travels in the environment rather than the command line, so
     * it never appears in a process listing.
     */
    const scratch = mkdtempSync(join(tmpdir(), 'slope-deploy-'));
    const dumpFile = join(scratch, 'dump.sql');
    try {
      writeFileSync(dumpFile, dump, { mode: 0o600 });
      await run(
        'bash',
        [
          '-c',
          'docker exec -i -e PGURL slope-db psql -q -v ON_ERROR_STOP=1 "$PGURL" < "$1"',
          'bash',
          dumpFile,
        ],
        { env: { ...process.env, PGURL: target as string }, maxBuffer: 512 * 1024 * 1024 },
      );
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }

    const tables = await remote<{ tablename: string }[]>`
      select tablename from pg_tables where schemaname = 'public' order by tablename
    `;

    const local = postgres(source as string, { max: 1, onnotice: () => {} });
    let mismatches = 0;
    for (const { tablename } of tables) {
      const [a] = await local.unsafe(`select count(*)::int as n from "${tablename}"`);
      const [b] = await remote.unsafe(`select count(*)::int as n from "${tablename}"`);

      if (EPHEMERAL.includes(tablename)) {
        const ok = b.n === 0;
        if (!ok) mismatches += 1;
        console.log(
          `  ${ok ? 'skip' : 'FAIL'} ${tablename.padEnd(26)} ${a.n} → ${b.n} (not copied)`,
        );
        continue;
      }

      if (a.n !== b.n) mismatches += 1;
      console.log(`  ${a.n === b.n ? 'ok  ' : 'FAIL'} ${tablename.padEnd(26)} ${a.n} → ${b.n}`);
    }
    await local.end();

    if (mismatches > 0) {
      console.error(`\n${mismatches} table(s) did not copy correctly.\n`);
      process.exit(1);
    }

    console.log(`\nCopied ${tables.length - EPHEMERAL.length} tables.`);
    console.log(`Left behind rows in: ${EPHEMERAL.join(', ')} — sign in on the new host.`);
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
