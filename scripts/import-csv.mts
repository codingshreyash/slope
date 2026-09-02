/**
 * Import a statement CSV from the command line.
 *
 * Uses the same stage → review → apply path as the import screen, so
 * duplicate detection, sign convention and date-order handling are identical.
 * Previews by default; nothing is written without --apply.
 *
 *   pnpm import:csv <file> --account <mask-or-name> [--profile <id>] [--apply]
 */
import { config } from 'dotenv';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

config({ path: '.env.local', quiet: true });

const { db, sql } = await import('../src/db/index.js');
const { accounts } = await import('../src/db/schema.js');
const { detectProfiles, stageImport, applyImport, discardImport } = await import(
  '../src/lib/import/service.js'
);

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? undefined : args[i + 1];
};
const apply = args.includes('--apply');
const includePossible = args.includes('--include-possible');

if (!file) {
  console.error('\nUsage: pnpm import:csv <file> --account <mask-or-name> [--apply]\n');
  process.exit(1);
}

const csv = readFileSync(file, 'utf8');
const { profiles, headers } = detectProfiles(csv);

const wanted = flag('account');
const all = await db.select().from(accounts);
const matches = wanted
  ? all.filter(
      (a) =>
        a.mask === wanted ||
        a.name.toLowerCase().includes(wanted.toLowerCase()) ||
        (a.mask ? wanted.endsWith(a.mask) : false),
    )
  : [];

if (matches.length !== 1) {
  console.error(`\n${matches.length === 0 ? 'No account matched' : 'That matched several accounts'}.`);
  console.error('\nAccounts:');
  for (const a of all) console.error(`  ${String(a.mask ?? '—').padEnd(8)} ${a.name}`);
  console.error('');
  process.exit(1);
}
const account = matches[0];

const profileId = flag('profile') ?? (profiles.length === 1 ? profiles[0].id : undefined);
if (!profileId) {
  console.error(`\nHeaders: ${headers.join(', ')}`);
  console.error(
    profiles.length === 0
      ? '\nNo import profile fits this file.\n'
      : `\nSeveral profiles fit; choose one with --profile: ${profiles.map((p) => p.id).join(', ')}\n`,
  );
  process.exit(1);
}

const { importId, staged } = await stageImport({
  filename: basename(file),
  csv,
  profileId,
  accountId: account.id,
  dateOrder: flag('date-order') as 'mdy' | 'dmy' | undefined,
});

const counts = { new: 0, duplicate: 0, possible: 0 };
for (const row of staged.rows) counts[row.verdict.kind] += 1;

console.log(`\n${basename(file)} → ${account.name} (${profileId})`);
console.log(`  parsed        ${staged.rows.length}`);
console.log(`  new           ${counts.new}`);
console.log(`  duplicates    ${counts.duplicate}   (already present; skipped)`);
console.log(`  possible      ${counts.possible}   (near match; skipped unless --include-possible)`);
if (staged.problems.length) console.log(`  problems      ${staged.problems.length}`);
if (staged.malformed.length) console.log(`  malformed     ${staged.malformed.length}`);
if (staged.dateOrderAmbiguous) console.log('  DATE ORDER AMBIGUOUS — pass --date-order mdy|dmy');

for (const p of staged.problems.slice(0, 10)) console.log(`    line ${p.line}: ${p.reason}`);

const dates = staged.rows.map((r) => r.candidate.date).sort();
if (dates.length) console.log(`  range         ${dates[0]} → ${dates[dates.length - 1]}`);

const sample = flag('sample');
if (sample) {
  console.log(`\n  first ${sample} rows as Slope read them (negative = money out):`);
  for (const row of staged.rows.slice(0, Number(sample))) {
    const a = Number(row.candidate.amount) / 100;
    console.log(
      `    ${row.candidate.date}  ${a.toFixed(2).padStart(11)}  ${row.verdict.kind.padEnd(9)} ${row.candidate.description.slice(0, 44)}`,
    );
  }
}

if (!apply) {
  await discardImport(importId);
  console.log('\nPreview only. Re-run with --apply to write.\n');
} else if (staged.dateOrderAmbiguous && !flag('date-order')) {
  await discardImport(importId);
  console.error('\nRefusing to apply an ambiguous date order.\n');
  process.exit(1);
} else {
  const result = await applyImport(importId, includePossible);
  console.log(`\nimported ${result.imported}, skipped ${result.skipped}\n`);
}

await sql.end();
