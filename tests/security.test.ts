/**
 * Structural security guarantees.
 *
 * These do not test behaviour — they assert properties of the source that a
 * later edit could quietly break, and that no runtime test would notice:
 * an unguarded route, a log line carrying a balance, a secret reachable from
 * the browser.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve('src');

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry) && !full.includes('__tests__')) out.push(full);
  }
  return out;
}

const FILES = walk(SRC);
const read = (file: string) => readFileSync(file, 'utf8');
const name = (file: string) => relative(SRC, file);

describe('every API route authenticates', () => {
  const routes = FILES.filter((f) => /app\/api\/.*route\.ts$/.test(f));

  it('found the routes, so this is not vacuous', () => {
    expect(routes.length).toBeGreaterThan(5);
  });

  it.each(routes.map((f) => [name(f), f] as const))('%s checks the caller', (_label, file) => {
    const source = read(file);

    /*
     * Three legitimate shapes:
     *   requireUnlockedApi — an authenticated session
     *   guardRequest       — origin + rate limit, for the unauthenticated
     *                        passkey endpoints, which cannot require a session
     *   safeEqual          — the cron's shared secret, called by no human
     */
    const guarded =
      source.includes('requireUnlockedApi') ||
      source.includes('guardRequest') ||
      source.includes('safeEqual');

    expect(guarded, `${name(file)} has no authentication check`).toBe(true);
  });
});

describe('every server action authenticates', () => {
  const actionFiles = FILES.filter((f) => /^\s*['"]use server['"]/.test(read(f).slice(0, 200)));

  it('found the action files', () => {
    expect(actionFiles.length).toBeGreaterThan(0);
  });

  it.each(actionFiles.map((f) => [name(f), f] as const))(
    '%s guards every exported action',
    (_label, file) => {
      const source = read(file);
      const exported = [...source.matchAll(/export async function (\w+)/g)].map((m) => m[1]);
      expect(exported.length).toBeGreaterThan(0);

      // A server action is its own entry point; it cannot rely on a page
      // render having checked the session earlier.
      for (const fn of exported) {
        const body = source.slice(source.indexOf(`export async function ${fn}`));
        const end = body.indexOf('\nexport ');
        const scoped = end === -1 ? body : body.slice(0, end);
        expect(scoped, `${name(file)}#${fn} does not call requireUnlocked`).toContain(
          'requireUnlocked',
        );
      }
    },
  );
});

describe('nothing logs financial data or secrets', () => {
  const logging = FILES.filter((f) => /console\.(log|info|warn|error|debug)/.test(read(f)));

  it.each(logging.map((f) => [name(f), f] as const))('%s logs no values', (_label, file) => {
    const source = read(file);
    const calls = [...source.matchAll(/console\.\w+\(([^;]*)\)/g)].map((m) => m[1]);

    for (const call of calls) {
      /*
       * Interpolating an object into a log is how a Plaid payload, a
       * connection string or a balance ends up on disk. Error *names* and
       * literal strings are fine; the values themselves are not.
       */
      expect(call, `${name(file)} logs an interpolated value`).not.toMatch(
        /\b(amount|balance|token|accessToken|secret|password|merchant|description|payload|body|row|rows)\b/i,
      );
    }
  });

  it('never logs an error object whole', () => {
    for (const file of logging) {
      const source = read(file);
      // `console.error('x:', error)` prints everything the error carries,
      // which for postgres.js includes the connection string.
      expect(source, name(file)).not.toMatch(/console\.\w+\([^)]*,\s*error\s*\)/);
    }
  });
});

describe('secrets stay on the server', () => {
  it('no client component reads process.env beyond NEXT_PUBLIC_', () => {
    const clientFiles = FILES.filter((f) => /^\s*['"]use client['"]/.test(read(f).slice(0, 200)));
    for (const file of clientFiles) {
      const uses = [...read(file).matchAll(/process\.env\.(\w+)/g)].map((m) => m[1]);
      for (const key of uses) {
        expect(key.startsWith('NEXT_PUBLIC_') || key === 'NODE_ENV', `${name(file)}: ${key}`).toBe(
          true,
        );
      }
    }
  });

  it('the VAPID private key is never referenced outside server code', () => {
    for (const file of FILES) {
      if (!read(file).includes('SLOPE_VAPID_PRIVATE_KEY')) continue;
      expect(name(file)).toMatch(/^lib\/|^app\/api\//);
    }
  });
});

describe('the security headers stay in place', () => {
  const middleware = read(join(SRC, 'middleware.ts'));

  it.each([
    'Content-Security-Policy',
    'X-Content-Type-Options',
    'X-Frame-Options',
    'Referrer-Policy',
    'Permissions-Policy',
    'Strict-Transport-Security',
  ])('sets %s', (header) => {
    expect(middleware).toContain(header);
  });

  it('never allows inline or eval script in production', () => {
    // 'unsafe-inline' in script-src would make the whole policy decorative.
    expect(middleware).not.toMatch(/script-src[^`]*'unsafe-inline'/);
    // unsafe-eval appears only behind the development flag.
    const evalUses = [...middleware.matchAll(/'unsafe-eval'/g)];
    expect(evalUses).toHaveLength(1);
    expect(middleware).toMatch(/isDev \? " 'unsafe-eval'" : ''/);
  });

  it('refuses to be framed', () => {
    expect(middleware).toContain("frame-ancestors 'none'");
  });
});

describe('importing a module must not read the environment', () => {
  /**
   * Next evaluates every route module while collecting page data at build
   * time. A client created at module scope made importing the database a side
   * effect that validated the environment, so a build without DATABASE_URL
   * failed with a runtime message — true at request time, nonsense at build
   * time.
   */
  it('the database client connects lazily, not at import', () => {
    const source = read(join(SRC, 'db/index.ts'));

    // No top-level statement may call env() or construct the client.
    const topLevel = source
      .split('\n')
      .filter((line) => /^(const|let|var)\s/.test(line) || /^if\s*\(/.test(line));

    for (const line of topLevel) {
      expect(line, 'db/index.ts reads the environment at import').not.toMatch(/env\(\)/);
      expect(line, 'db/index.ts connects at import').not.toMatch(/postgres\(|drizzle\(/);
    }
  });
});

describe('moving the data does not move the credentials', () => {
  /*
   * A session row is a bearer credential: hold the matching token and you are
   * signed in. The first deploy copied the whole database, so sessions minted
   * on localhost arrived on the public host still valid, with a month left to
   * run. Rows bound to one origin must not travel to another.
   */
  const script = read('scripts/deploy-data.mts');

  for (const table of ['sessions', 'webauthn_challenges', 'push_subscriptions']) {
    it(`leaves ${table} rows behind`, () => {
      expect(script).toMatch(new RegExp(`EPHEMERAL[\\s\\S]{0,400}'${table}'`));
    });
  }

  it('turns that list into pg_dump exclusions rather than only naming it', () => {
    expect(script).toContain('--exclude-table-data=public.${t}');
  });

  it('still copies the passkeys, which are what make the new host claimable', () => {
    expect(script).not.toMatch(/EPHEMERAL[\s\S]{0,400}'webauthn_credentials'/);
  });
});
