import { describe, expect, it } from 'vitest';
import { EncryptionError, decodeKey, open, safeEqual, seal } from '../crypto';

const KEY = Buffer.alloc(32, 3).toString('base64');
const OTHER_KEY = Buffer.alloc(32, 9).toString('base64');
const CTX = 'plaid_access_token';
const TOKEN = 'access-sandbox-8ab976e6-64bc-4b38-98f7-731e7a349970';

describe('seal / open', () => {
  it('round-trips a secret', () => {
    expect(open(seal(TOKEN, CTX, KEY), CTX, KEY)).toBe(TOKEN);
  });

  it('round-trips empty and unicode payloads', () => {
    expect(open(seal('', CTX, KEY), CTX, KEY)).toBe('');
    expect(open(seal('café — 数字', CTX, KEY), CTX, KEY)).toBe('café — 数字');
  });

  it('uses a fresh IV every time, so identical secrets differ on disk', () => {
    const seen = new Set(Array.from({ length: 50 }, () => seal(TOKEN, CTX, KEY)));
    expect(seen.size).toBe(50);
  });

  it('never contains the plaintext', () => {
    expect(seal(TOKEN, CTX, KEY)).not.toContain(TOKEN);
    expect(seal(TOKEN, CTX, KEY)).not.toContain('access-sandbox');
  });

  it('is versioned so the key can be rotated later', () => {
    expect(seal(TOKEN, CTX, KEY).startsWith('v1.')).toBe(true);
    expect(seal(TOKEN, CTX, KEY).split('.')).toHaveLength(4);
  });
});

describe('authentication', () => {
  it('rejects a wrong key', () => {
    const sealed = seal(TOKEN, CTX, KEY);
    expect(() => open(sealed, CTX, OTHER_KEY)).toThrow(EncryptionError);
  });

  it('rejects a different context, so a ciphertext cannot be replayed', () => {
    const sealed = seal(TOKEN, CTX, KEY);
    expect(() => open(sealed, 'webhook_secret', KEY)).toThrow(EncryptionError);
  });

  it('rejects a tampered ciphertext', () => {
    const [v, iv, tag, ct] = seal(TOKEN, CTX, KEY).split('.');
    const flipped = Buffer.from(ct, 'base64url');
    flipped[0] ^= 0xff;
    expect(() => open([v, iv, tag, flipped.toString('base64url')].join('.'), CTX, KEY)).toThrow(
      EncryptionError,
    );
  });

  it('rejects a tampered auth tag', () => {
    const [v, iv, tag, ct] = seal(TOKEN, CTX, KEY).split('.');
    const flipped = Buffer.from(tag, 'base64url');
    flipped[0] ^= 0xff;
    expect(() => open([v, iv, flipped.toString('base64url'), ct].join('.'), CTX, KEY)).toThrow(
      EncryptionError,
    );
  });

  it('rejects malformed input rather than half-decrypting it', () => {
    expect(() => open('nonsense', CTX, KEY)).toThrow(EncryptionError);
    expect(() => open('v1.a.b', CTX, KEY)).toThrow(EncryptionError);
    expect(() => open('v2.a.b.c', CTX, KEY)).toThrow(EncryptionError);
    const [, iv, tag, ct] = seal(TOKEN, CTX, KEY).split('.');
    expect(() => open(['v1', iv.slice(0, 8), tag, ct].join('.'), CTX, KEY)).toThrow(EncryptionError);
  });

  it('does not leak which check failed', () => {
    const sealed = seal(TOKEN, CTX, KEY);
    const wrongKey = (() => {
      try {
        open(sealed, CTX, OTHER_KEY);
      } catch (e) {
        return (e as Error).message;
      }
    })();
    const wrongCtx = (() => {
      try {
        open(sealed, 'other', KEY);
      } catch (e) {
        return (e as Error).message;
      }
    })();
    expect(wrongKey).toBe(wrongCtx);
  });

  it('requires a context on both sides', () => {
    expect(() => seal(TOKEN, '', KEY)).toThrow(EncryptionError);
    expect(() => open(seal(TOKEN, CTX, KEY), '', KEY)).toThrow(EncryptionError);
  });
});

describe('decodeKey', () => {
  it('accepts a 32-byte base64 key', () => {
    expect(decodeKey(KEY)).toHaveLength(32);
  });

  it('refuses a short key with actionable guidance', () => {
    expect(() => decodeKey(Buffer.alloc(16).toString('base64'))).toThrow(/exactly 32 bytes/);
  });

  it('refuses a long key', () => {
    expect(() => decodeKey(Buffer.alloc(64).toString('base64'))).toThrow(EncryptionError);
  });
});

describe('safeEqual', () => {
  it('compares equal and unequal secrets', () => {
    expect(safeEqual('abc123', 'abc123')).toBe(true);
    expect(safeEqual('abc123', 'abc124')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
    expect(safeEqual('', '')).toBe(true);
  });
});
