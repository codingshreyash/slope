/**
 * Plaid credential setup.
 *
 *   pnpm plaid:setup    prompt for credentials, verify them, write .env.local
 *   pnpm plaid:check    verify whatever is already in .env.local
 *
 * The secret is masked while typing, never printed back, never logged, and is
 * only written to .env.local — which is gitignored and chmod 600.
 *
 * Nothing is written unless Plaid confirms the credentials work. A file left
 * holding keys that were never valid is worse than no file.
 */

import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { checkCredentials, mask, setEnvValue, type PlaidEnv } from './env-file.mjs';

const ENV_PATH = '.env.local';

/** A stdout proxy that can be muted, so a typed secret leaves no echo. */
class MutableOutput extends Writable {
  muted = false;
  _write(chunk: Buffer, _encoding: string, callback: () => void) {
    if (!this.muted) process.stdout.write(chunk);
    callback();
  }
}

function readEnvFile(): string {
  if (!existsSync(ENV_PATH)) {
    console.error(
      `${ENV_PATH} does not exist. Create it first:\n\n  cp .env.example ${ENV_PATH}\n\n` +
        'It also needs DATABASE_URL and SLOPE_ENCRYPTION_KEY — see the README.',
    );
    process.exit(1);
  }
  return readFileSync(ENV_PATH, 'utf8');
}

function envValue(contents: string, key: string): string | null {
  const match = new RegExp(`^${key}\\s*=\\s*"?([^"\\n]*)"?\\s*$`, 'm').exec(contents);
  return match?.[1]?.trim() || null;
}

async function check(): Promise<void> {
  const contents = readEnvFile();
  const clientId = envValue(contents, 'PLAID_CLIENT_ID');
  const secret = envValue(contents, 'PLAID_SECRET');
  const plaidEnv = (envValue(contents, 'PLAID_ENV') ?? 'sandbox') as PlaidEnv;

  if (!clientId || !secret) {
    console.error('\nPLAID_CLIENT_ID or PLAID_SECRET is not set. Run: pnpm plaid:setup\n');
    process.exit(1);
  }

  console.log(`\n  Client ID:   ${mask(clientId)}`);
  console.log(`  Secret:      ${mask(secret)}`);
  console.log(`  Environment: ${plaidEnv}\n`);
  process.stdout.write('  Checking with Plaid… ');

  const result = await checkCredentials(clientId, secret, plaidEnv);
  console.log(result.ok ? 'ok' : 'failed');
  console.log(`  ${result.message}\n`);
  if (!result.ok) process.exit(1);
}

async function setup(): Promise<void> {
  if (!process.stdin.isTTY) {
    console.error(
      '\npnpm plaid:setup needs an interactive terminal — it hides the secret as you type.\n' +
        'Run it directly in your terminal rather than through a pipe or a task runner.\n\n' +
        'To verify credentials already in .env.local, use: pnpm plaid:check\n',
    );
    process.exit(1);
  }

  const output = new MutableOutput();
  const rl = createInterface({ input: process.stdin, output, terminal: true });

  const ask = (question: string): Promise<string> =>
    new Promise((resolve) => rl.question(question, (answer) => resolve(answer.trim())));

  const askSecret = async (question: string): Promise<string> => {
    process.stdout.write(question);
    output.muted = true;
    const answer = await new Promise<string>((resolve) => rl.question('', resolve));
    output.muted = false;
    process.stdout.write('\n');
    return answer.trim();
  };

  try {
    console.log('\nSlope — Plaid setup\n');
    let contents = readEnvFile();

    console.log('Find these under Developers → Keys in the Plaid dashboard.');
    console.log('The secret is hidden as you type and is never printed back.\n');

    const clientId = await ask('  Client ID: ');
    if (!clientId) throw new Error('Client ID is required.');

    const secret = await askSecret('  Secret:    ');
    if (!secret) throw new Error('Secret is required.');

    const answer = (await ask('  Environment [sandbox/production] (sandbox): ')).toLowerCase();
    const plaidEnv: PlaidEnv = answer === 'production' ? 'production' : 'sandbox';

    console.log(`\n  Client ID:   ${mask(clientId)}`);
    console.log(`  Secret:      ${mask(secret)}`);
    console.log(`  Environment: ${plaidEnv}`);

    if (plaidEnv === 'production') {
      console.log(
        '\n  Production connects real accounts. Slope requests only the transactions\n' +
          '  and investments products, and cannot move money.',
      );
    }

    const confirm = (await ask('\n  Save these? [y/N]: ')).toLowerCase();
    if (confirm !== 'y' && confirm !== 'yes') {
      console.log('\nNothing was written.\n');
      return;
    }

    process.stdout.write('\n  Checking the credentials with Plaid… ');
    const result = await checkCredentials(clientId, secret, plaidEnv);
    console.log(result.ok ? 'ok\n' : 'failed\n');

    if (!result.ok) {
      console.error(`  ${result.message}\n`);
      console.error('Nothing was written. Fix the credentials and run this again.\n');
      process.exitCode = 1;
      return;
    }

    contents = setEnvValue(contents, 'PLAID_CLIENT_ID', clientId);
    contents = setEnvValue(contents, 'PLAID_SECRET', secret);
    contents = setEnvValue(contents, 'PLAID_ENV', plaidEnv);
    writeFileSync(ENV_PATH, contents, { mode: 0o600 });
    chmodSync(ENV_PATH, 0o600);

    console.log(`  Written to ${ENV_PATH} (permissions 600).\n`);
    console.log('Next:');
    console.log('  1. Restart the dev server so it picks up the new environment.');
    console.log('  2. Open Slope → More → Accounts → Connect account.');
    console.log('  3. Work through docs/phase-1-verification.md.\n');
  } finally {
    rl.close();
  }
}

const command = process.argv[2] === '--check' ? check : setup;

command().catch((error: unknown) => {
  console.error(`\n${error instanceof Error ? error.message : 'unknown error'}\n`);
  process.exit(1);
});
