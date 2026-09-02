/**
 * Rotate SLOPE_ENCRYPTION_KEY.
 *
 *   pnpm key:rotate            generate a new key and re-encrypt
 *   pnpm key:rotate --dry-run  verify every token opens, change nothing
 *
 * Every Plaid access token is sealed under the current key. Rotating means
 * opening each with the old key and resealing with the new one — and the whole
 * thing must be atomic. A half-finished rotation leaves some tokens under a
 * key that no longer exists, and those institutions can only be recovered by
 * linking them again.
 *
 * So: every token is opened and resealed in memory first, the writes happen in
 * one transaction, and any failure aborts before a single row changes.
 */
import { config } from 'dotenv';
config({ path: '.env.local', quiet: true });

import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { open, seal } from '../src/lib/crypto.js';

const TOKEN_CONTEXT = 'plaid_access_token';
const dryRun = process.argv.includes('--dry-run');

const url = process.env.DATABASE_URL;
const currentKey = process.env.SLOPE_ENCRYPTION_KEY;

if (!url || !currentKey) {
  console.error('DATABASE_URL and SLOPE_ENCRYPTION_KEY must both be set.');
  process.exit(1);
}

const newKey = randomBytes(32).toString('base64');
const sql = postgres(url, { max: 1, onnotice: () => {} });

try {
  const rows = await sql<{ id: string; access_token: string }[]>`
    select id, access_token from plaid_items
  `;

  if (rows.length === 0) {
    console.log('No stored tokens. Rotating the key needs no re-encryption.');
  }

  // Open everything BEFORE writing anything. A token that cannot be opened
  // means the current key is wrong, and stopping here leaves the data intact.
  const resealed: { id: string; token: string }[] = [];
  for (const row of rows) {
    let plaintext: string;
    try {
      plaintext = open(row.access_token, TOKEN_CONTEXT, currentKey);
    } catch {
      console.error(
        `\nFailed to decrypt the token for item ${row.id} with the current key.\n` +
          'Nothing has been changed. Check SLOPE_ENCRYPTION_KEY is the key these were sealed with.\n',
      );
      process.exit(1);
    }
    resealed.push({ id: row.id, token: seal(plaintext, TOKEN_CONTEXT, newKey) });
  }

  // Prove the new ciphertexts open under the new key before trusting them.
  for (const item of resealed) {
    open(item.token, TOKEN_CONTEXT, newKey);
  }
  console.log(`Verified ${resealed.length} token(s) open under both keys.`);

  if (dryRun) {
    console.log('\nDry run — nothing was written.\n');
  } else {
    await sql.begin(async (tx) => {
      for (const item of resealed) {
        await tx`update plaid_items set access_token = ${item.token} where id = ${item.id}`;
      }
    });

    console.log(`\nRe-encrypted ${resealed.length} token(s).`);
    console.log('\nReplace SLOPE_ENCRYPTION_KEY in .env.local with:\n');
    console.log(`SLOPE_ENCRYPTION_KEY="${newKey}"`);
    console.log(
      '\nThe app will not be able to reach Plaid until you do. Keep the old key until you\n' +
        'have confirmed a sync works — it is the only way back if something is wrong.\n',
    );
  }
} finally {
  await sql.end();
}
