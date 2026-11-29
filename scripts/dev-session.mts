/**
 * Development helper: mints a session without a passkey so the authenticated
 * shell can be inspected in a desktop browser that has no platform
 * authenticator. Refuses to run in production.
 */
import { config } from 'dotenv';
config({ path: '.env.local', quiet: true });

if (process.env.NODE_ENV === 'production') {
  console.error('dev-session is not available in production.');
  process.exit(1);
}

const { db } = await import('../src/db/index.js');
const { users } = await import('../src/db/schema.js');
const { issueSession } = await import('../src/lib/auth/session-core.js');
const { sql } = await import('../src/db/index.js');

const handle = process.argv[2] ?? 'dev';
const existing = await db.select().from(users).limit(1);
const user =
  existing[0] ??
  (await db.insert(users).values({ handle, displayName: handle }).returning())[0];

const { token } = await issueSession(user.id, null);
console.log(token);
await sql.end();
