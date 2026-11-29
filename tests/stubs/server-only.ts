/**
 * `server-only` throws when imported outside Next's react-server condition,
 * which includes vitest. Aliasing it to this no-op lets server modules be
 * tested directly; the real guard still applies in the Next build, and
 * tests/boundaries.test.ts independently proves no client module imports one.
 */
export {};
