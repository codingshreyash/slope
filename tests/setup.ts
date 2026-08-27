import { config } from 'dotenv';

// Tests read .env.local so the DB harness points at the local container.
// Anything missing is filled with a deterministic test value below.
config({ path: '.env.local', quiet: true });

Object.defineProperty(process.env, 'NODE_ENV', {
  value: 'test',
  writable: true,
  enumerable: true,
  configurable: true,
});
process.env.SLOPE_TZ ??= 'America/New_York';
process.env.SLOPE_ORIGIN ??= 'http://localhost:3000';
process.env.SLOPE_RP_ID ??= 'localhost';
process.env.SLOPE_RP_NAME ??= 'Slope';
// Fixed 32-byte key. Test-only; never used outside vitest.
process.env.SLOPE_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
