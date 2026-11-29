/**
 * Back up and restore the database.
 *
 *   pnpm backup            write a timestamped dump
 *   pnpm backup --verify   dump, restore into a scratch database, compare
 *
 * The verify mode exists because an untested backup is a guess. It restores
 * into a throwaway database and compares row counts table by table, so the
 * failure is found now rather than during a recovery.
 *
 * A dump does NOT contain SLOPE_ENCRYPTION_KEY, and that is deliberate: the
 * Plaid tokens inside are ciphertext and stay useless without it. Which also
 * means a backup alone cannot restore a working deployment — the key must be
 * kept somewhere else, and kept.
 */
import { config } from 'dotenv';
config({ path: '.env.local', quiet: true });

import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { promisify } from 'node:util';
import postgres from 'postgres';

const run = promisify(execFile);
const verify = process.argv.includes('--verify');

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}

const parsed = new URL(url);
const dbName = parsed.pathname.replace(/^\//, '');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');

/*
 * Written outside the repository by default.
 *
 * A dump is every balance and every transaction in one readable file. Inside
 * the working tree it is one `git add -f`, one editor search, one folder sync
 * away from somewhere it should not be — and `.gitignore` only stops the
 * first of those. SLOPE_BACKUP_DIR overrides; the default sits beside the
 * project rather than in it.
 */
const dir =
  process.env.SLOPE_BACKUP_DIR ?? join(homedir(), '.slope-backups');
mkdirSync(dir, { recursive: true, mode: 0o700 });
const file = join(dir, `slope-${stamp}.sql`);

/** pg_dump and psql run inside the container, so no client is needed locally. */
async function inContainer(args: string[]) {
  return run('docker', ['exec', 'slope-db', ...args], { maxBuffer: 256 * 1024 * 1024 });
}

try {
  const { stdout } = await inContainer(['pg_dump', '-U', 'slope', '-d', dbName, '--no-owner']);
  // Written directly rather than piped through a shell: execFile has no stdin
  // option, and passing one silently waits forever.
  writeFileSync(file, stdout);
  console.log(`Wrote ${file} (${(stdout.length / 1024).toFixed(0)} kB)`);

  if (!verify) {
    console.log(
      '\nThe dump holds encrypted Plaid tokens, not usable ones. Store SLOPE_ENCRYPTION_KEY\n' +
        'separately — without it this backup cannot restore a working deployment.\n',
    );
    process.exit(0);
  }

  const scratch = `${dbName}_restore_check`;
  await run('docker', [
    'exec', 'slope-db', 'psql', '-U', 'slope', '-d', 'postgres',
    '-c', `drop database if exists ${scratch}`,
  ]);
  await run('docker', [
    'exec', 'slope-db', 'psql', '-U', 'slope', '-d', 'postgres',
    '-c', `create database ${scratch}`,
  ]);
  await run('bash', [
    '-c',
    `docker exec -i slope-db psql -q -U slope -d ${scratch} < ${JSON.stringify(file)}`,
  ]);

  const source = postgres(url, { max: 1, onnotice: () => {} });
  const restoredUrl = new URL(url);
  restoredUrl.pathname = `/${scratch}`;
  const restored = postgres(restoredUrl.toString(), { max: 1, onnotice: () => {} });

  const tables = await source<{ tablename: string }[]>`
    select tablename from pg_tables where schemaname = 'public' order by tablename
  `;

  let mismatches = 0;
  for (const { tablename } of tables) {
    const [a] = await source.unsafe(`select count(*)::int as n from "${tablename}"`);
    const [b] = await restored.unsafe(`select count(*)::int as n from "${tablename}"`);
    const ok = a.n === b.n;
    if (!ok) mismatches += 1;
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${tablename.padEnd(26)} ${a.n} → ${b.n}`);
  }

  await source.end();
  await restored.end();
  await run('docker', [
    'exec', 'slope-db', 'psql', '-U', 'slope', '-d', 'postgres',
    '-c', `drop database ${scratch}`,
  ]);

  if (mismatches > 0) {
    console.error(`\n${mismatches} table(s) did not restore correctly.\n`);
    process.exit(1);
  }
  console.log(`\nRestored ${tables.length} tables identically. Backup verified.\n`);
} catch (error) {
  console.error('Backup failed:', error instanceof Error ? error.message : 'unknown error');
  process.exit(1);
}
