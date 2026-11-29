/**
 * Boundary guards.
 *
 * These do not test behavior — they test that two structural invariants from
 * the spec cannot be broken by a later edit without a test going red:
 *
 *   1. No client component can reach server secrets (spec §18, Principle 2).
 *   2. The service worker cannot cache financial responses (spec §19).
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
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

function importsOf(file: string): string[] {
  const source = readFileSync(file, 'utf8');
  const specifiers: string[] = [];
  const pattern = /(?:^|\n)\s*import[\s\S]*?from\s+['"]([^'"]+)['"]/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) specifiers.push(match[1]);
  const bare = /(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g;
  while ((match = bare.exec(source)) !== null) specifiers.push(match[1]);
  return specifiers;
}

function resolveSpecifier(from: string, specifier: string): string | null {
  let base: string;
  if (specifier.startsWith('@/')) base = join(SRC, specifier.slice(2));
  else if (specifier.startsWith('.')) base = resolve(dirname(from), specifier);
  else return null;

  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, 'index.ts'),
    join(base, 'index.tsx'),
  ]) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      /* keep looking */
    }
  }
  return null;
}

function isClientModule(file: string): boolean {
  const head = readFileSync(file, 'utf8').slice(0, 200);
  return /^\s*['"]use client['"]/.test(head);
}

/**
 * A `'use server'` module is a boundary, not a leak.
 *
 * Next replaces such an import with an RPC reference in the client bundle, so
 * the server code behind it never ships. Traversal stops there — but the
 * module is still checked for being a real server-action file, because that
 * marker is the only thing making the import safe.
 */
function isServerActionModule(file: string): boolean {
  const head = readFileSync(file, 'utf8').slice(0, 200);
  return /^\s*['"]use server['"]/.test(head);
}

/**
 * Every module reachable from `entry`, following only in-repo imports and
 * stopping at server-action boundaries.
 */
function reachable(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    if (file !== entry && isServerActionModule(file)) continue;
    for (const spec of importsOf(file)) {
      const target = resolveSpecifier(file, spec);
      if (target && !seen.has(target)) queue.push(target);
    }
  }
  return seen;
}

describe('client components cannot reach server secrets', () => {
  const clientModules = FILES.filter(isClientModule);

  it('finds the client components, so this test is not vacuous', () => {
    expect(clientModules.length).toBeGreaterThan(0);
  });

  const forbidden = [
    join(SRC, 'lib/env.ts'),
    join(SRC, 'lib/crypto.ts'),
    join(SRC, 'db/index.ts'),
    join(SRC, 'db/schema.ts'),
    join(SRC, 'lib/auth/session.ts'),
    join(SRC, 'lib/auth/session-core.ts'),
    join(SRC, 'lib/auth/webauthn.ts'),
  ];

  it.each(clientModules.map((f) => [f.replace(`${SRC}/`, ''), f] as const))(
    '%s stays on the client side of the boundary',
    (_label, file) => {
      const graph = reachable(file);
      const breaches = forbidden.filter((f) => graph.has(f));
      expect(breaches.map((f) => f.replace(`${SRC}/`, ''))).toEqual([]);
    },
  );

  it('no client module imports server-only, which would fail at build time', () => {
    for (const file of clientModules) {
      expect(importsOf(file)).not.toContain('server-only');
    }
  });

  it('every server module a client component imports is marked "use server"', () => {
    // That marker is the entire reason the import is safe. Without it the
    // module would be bundled for the browser, secrets and all.
    for (const file of clientModules) {
      for (const spec of importsOf(file)) {
        const target = resolveSpecifier(file, spec);
        if (!target || isClientModule(target)) continue;
        const reachesServer = reachable(target).has(join(SRC, 'db/index.ts'));
        if (reachesServer) {
          expect(
            isServerActionModule(target),
            `${target.replace(`${SRC}/`, '')} reaches the database from a client component ` +
              `but is not a "use server" module`,
          ).toBe(true);
        }
      }
    }
  });
});

describe('the service worker cannot cache financial responses', () => {
  const source = readFileSync(resolve('public/sw.js'), 'utf8');

  const patterns: RegExp[] = (() => {
    const match = /const CACHEABLE = \[([\s\S]*?)\];/.exec(source);
    if (!match) throw new Error('Could not find the CACHEABLE list in public/sw.js');
    return match[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((literal) => {
        const parsed = /^\/(.*)\/([a-z]*)$/.exec(literal);
        if (!parsed) throw new Error(`Not a regex literal: ${literal}`);
        return new RegExp(parsed[1], parsed[2]);
      });
  })();

  const cacheable = (path: string) => patterns.some((p) => p.test(path));

  it('parsed the real patterns', () => {
    expect(patterns.length).toBeGreaterThan(0);
  });

  it('caches immutable build assets', () => {
    expect(cacheable('/_next/static/chunks/main.js')).toBe(true);
    expect(cacheable('/icons/icon-512.png')).toBe(true);
  });

  it.each([
    '/',
    '/cash-flow',
    '/portfolio',
    '/more',
    '/api/auth/login/options',
    '/api/accounts',
    '/api/transactions?month=2026-03',
    '/transactions',
  ])('refuses to cache %s', (path) => {
    expect(cacheable(path)).toBe(false);
  });

  it('writes to the cache in exactly one place', () => {
    expect(source.match(/cache\.put\(/g) ?? []).toHaveLength(1);
  });
});

describe('the test harness truncates every table', () => {
  const harness = readFileSync(resolve('tests/helpers/db.ts'), 'utf8');
  const schema = readFileSync(join(SRC, 'db/schema.ts'), 'utf8');

  /**
   * A table in the schema but not in resetDatabase leaks rows between tests.
   * The failures that produces look like bugs in the code under test, so this
   * guard turns a confusing debugging session into a clear one.
   */
  const tables = [...schema.matchAll(/pgTable\(\s*'([a-z_]+)'/g)].map((m) => m[1]);

  it('found the tables, so this test is not vacuous', () => {
    expect(tables.length).toBeGreaterThan(5);
  });

  it.each(tables)('truncates %s', (table) => {
    expect(harness).toContain(table);
  });
});
