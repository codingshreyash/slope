/**
 * Environment validation. Fails loudly at first access rather than producing a
 * wrong number three screens later.
 *
 * Deliberately NOT importing `server-only`: this module is also loaded by
 * migration and cron scripts running under plain Node. The guard against
 * leaking it into a client bundle is the test in __tests__/no-secret-leaks.test.ts,
 * which fails the build if a "use client" module reaches this file.
 */

import { z } from 'zod';
import { decodeKey } from './crypto';

const base64Key = z.string().min(1, 'SLOPE_ENCRYPTION_KEY is required').superRefine((v, ctx) => {
  try {
    decodeKey(v);
  } catch (e) {
    ctx.addIssue({ code: 'custom', message: (e as Error).message });
  }
});

const ianaTimeZone = z.string().superRefine((v, ctx) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: v });
  } catch {
    ctx.addIssue({ code: 'custom', message: `${v} is not a valid IANA time zone.` });
  }
});

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  SLOPE_ENCRYPTION_KEY: base64Key,
  SLOPE_TZ: ianaTimeZone.default('America/New_York'),
  SLOPE_ORIGIN: z.string().url('SLOPE_ORIGIN must be an absolute URL'),
  SLOPE_RP_ID: z.string().min(1),
  SLOPE_RP_NAME: z.string().min(1).default('Slope'),

  // Phase 1. Optional until Plaid is wired so Phase 0 can boot without them.
  PLAID_CLIENT_ID: z.string().optional(),
  PLAID_SECRET: z.string().optional(),
  PLAID_ENV: z.enum(['sandbox', 'production']).default('sandbox'),
  /*
   * Required only for OAuth institutions, which most large US banks now are.
   * Plaid sends the browser here after the bank's own login, so it must be
   * registered verbatim in the Plaid dashboard under Developers → API. Leave
   * unset and Link still works for non-OAuth institutions.
   */
  PLAID_REDIRECT_URI: z.string().url('PLAID_REDIRECT_URI must be an absolute URL').optional(),

  CRON_SECRET: z.string().min(16, 'CRON_SECRET must be at least 16 characters').optional(),

  /*
   * Authorises registering a passkey on a new domain for a deployment that
   * already holds data. A passkey is bound to the domain it was made on, so
   * moving Slope to a new host leaves the owner unable to sign in; this is how
   * they prove the deployment is theirs. Not needed for a genuinely empty
   * first run.
   */
  SLOPE_CLAIM_SECRET: z
    .string()
    .min(16, 'SLOPE_CLAIM_SECRET must be at least 16 characters')
    .optional(),

  /*
   * Web Push (Phase 8). Optional: without them Slope still records
   * notifications and shows them in the app, it just cannot deliver one to a
   * device. Generate with `pnpm push:keys`.
   */
  SLOPE_VAPID_PUBLIC_KEY: z.string().optional(),
  SLOPE_VAPID_PRIVATE_KEY: z.string().optional(),
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

export function env(): Env {
  if (cached) return cached;

  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `  ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(
      `Invalid environment. Slope will not start with a configuration it cannot trust.\n${details}\n` +
        `See .env.example.`,
    );
  }
  cached = parsed.data;
  return cached;
}

/** Test-only. Clears the memoized parse so a test can vary process.env. */
export function resetEnvCache(): void {
  cached = undefined;
}
