/**
 * The .env.local editor.
 *
 * Worth testing directly: this function writes to the file holding the
 * encryption key and the database URL. Getting it wrong corrupts a file the
 * app cannot start without, and the failure would look like an unrelated bug.
 */

import { describe, expect, it } from 'vitest';
import { mask, setEnvValue } from '../scripts/env-file.mjs';

const SAMPLE = `# Slope environment
DATABASE_URL="postgresql://slope:slope@localhost:5433/slope"

SLOPE_ENCRYPTION_KEY="abc123"
PLAID_CLIENT_ID=""
PLAID_SECRET=""
PLAID_ENV="sandbox"
`;

describe('setEnvValue', () => {
  it('replaces an existing key in place', () => {
    const result = setEnvValue(SAMPLE, 'PLAID_CLIENT_ID', '65f0ab');
    expect(result).toContain('PLAID_CLIENT_ID="65f0ab"');
    expect(result.match(/^PLAID_CLIENT_ID=/gm)).toHaveLength(1);
  });

  it('leaves every other line untouched', () => {
    const result = setEnvValue(SAMPLE, 'PLAID_SECRET', 'shhh');
    expect(result).toContain('# Slope environment');
    expect(result).toContain('DATABASE_URL="postgresql://slope:slope@localhost:5433/slope"');
    expect(result).toContain('SLOPE_ENCRYPTION_KEY="abc123"');
    expect(result.split('\n')).toHaveLength(SAMPLE.split('\n').length);
  });

  it('appends a key that is not present', () => {
    const result = setEnvValue('DATABASE_URL="x"\n', 'PLAID_ENV', 'production');
    expect(result).toBe('DATABASE_URL="x"\nPLAID_ENV="production"\n');
  });

  it('appends cleanly when the file has no trailing newline', () => {
    const result = setEnvValue('DATABASE_URL="x"', 'PLAID_ENV', 'sandbox');
    expect(result).toBe('DATABASE_URL="x"\nPLAID_ENV="sandbox"\n');
  });

  it('handles an empty file', () => {
    expect(setEnvValue('', 'PLAID_ENV', 'sandbox')).toBe('PLAID_ENV="sandbox"\n');
  });

  it('does not match a key that merely shares a prefix', () => {
    const contents = 'PLAID_ENV_OVERRIDE="keep"\n';
    const result = setEnvValue(contents, 'PLAID_ENV', 'sandbox');
    expect(result).toContain('PLAID_ENV_OVERRIDE="keep"');
    expect(result).toContain('PLAID_ENV="sandbox"');
  });

  it('rewrites a key that was set without quotes', () => {
    const result = setEnvValue('PLAID_ENV=sandbox\n', 'PLAID_ENV', 'production');
    expect(result).toBe('PLAID_ENV="production"\n');
  });

  it('refuses a value that would break the file', () => {
    // A newline or quote would silently truncate or corrupt everything after it.
    expect(() => setEnvValue(SAMPLE, 'PLAID_SECRET', 'a"b')).toThrow(/quotes or newlines/);
    expect(() => setEnvValue(SAMPLE, 'PLAID_SECRET', 'a\nDATABASE_URL="evil"')).toThrow();
  });

  it('refuses an unexpected key name', () => {
    expect(() => setEnvValue(SAMPLE, 'plaid_secret', 'x')).toThrow(/unexpected env key/);
    expect(() => setEnvValue(SAMPLE, 'A B', 'x')).toThrow();
  });
});

describe('mask', () => {
  it('shows enough to recognize a credential, never enough to use it', () => {
    expect(mask('65f0ab12cd34ef56ab78')).toBe('65f0' + '\u2022'.repeat(12) + 'ab78');
    expect(mask('65f0ab12cd34ef56ab78')).not.toContain('12cd34');
  });

  it('hides a short value entirely', () => {
    expect(mask('short')).toBe('•••••');
    expect(mask('12345678')).toBe('••••••••');
  });

  it('handles an empty value', () => {
    expect(mask('')).toBe('');
  });
});
