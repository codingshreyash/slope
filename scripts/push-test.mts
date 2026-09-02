/**
 * Send one notification to every registered device.
 *
 * Push has more failure points than anything else in Slope — a key pair, a
 * service worker, an OS permission, an endpoint held by Apple or Google — and
 * none of them report back until something is actually delivered. This proves
 * the whole chain in one go.
 *
 *   pnpm push:test                    # this deployment
 *   DATABASE_URL=<neon url> pnpm push:test
 */
import { config } from 'dotenv';

config({ path: '.env.local', quiet: true });

const { sendPush, pushUnavailableReason } = await import('../src/lib/notifications/push.js');
const { db, sql } = await import('../src/db/index.js');
const { pushSubscriptions } = await import('../src/db/schema.js');

async function main() {
  const reason = pushUnavailableReason();
  if (reason === 'no-keys') {
    console.error('\nNo VAPID keys. Run `pnpm push:keys` and set both halves.\n');
    process.exit(1);
  }
  if (reason === 'insecure-origin') {
    console.error(
      '\nSLOPE_ORIGIN is not https, so the VAPID subject would be rejected.\n' +
        'Testing a deployed instance from here needs its origin:\n\n' +
        '  DATABASE_URL=<url> SLOPE_ORIGIN=https://your-host pnpm push:test\n',
    );
    process.exit(1);
  }

  const subs = await db.select().from(pushSubscriptions);
  if (subs.length === 0) {
    console.error(
      '\nNo devices are registered.\n' +
        'On iPhone the app must be on the home screen and opened from that icon\n' +
        'before Safari will offer notifications at all.\n',
    );
    process.exit(1);
  }

  for (const s of subs) {
    console.log(`  device at ${new URL(s.endpoint).host}${s.lastFailureAt ? ' (last send failed)' : ''}`);
  }

  const result = await sendPush({
    title: 'Slope',
    body: 'Notifications are working.',
    url: '/',
  });

  console.log(`\nsent ${result.sent}, failed ${result.failed}`);
  if (result.failed > 0) {
    console.error('\nA device rejected the push. A 410 means it unsubscribed and the row is stale.\n');
    process.exit(1);
  }
  console.log('Look at the phone.\n');
}

await main();
await sql.end();
