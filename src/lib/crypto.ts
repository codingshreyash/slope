/**
 * Authenticated encryption for secrets at rest (spec §18, Principle 3).
 *
 * Only Plaid access tokens use this today. AES-256-GCM, a fresh 12-byte IV per
 * operation, and an AAD context string so a ciphertext sealed for one purpose
 * cannot be replayed as another.
 *
 * Wire format:  v1.<iv>.<tag>.<ciphertext>   (each segment base64url)
 *
 * The version prefix exists so a future key rotation can decrypt v1 with the
 * old key while writing v2 with the new one. Do not remove it.
 *
 * Implemented on node:crypto. No dependencies (spec §18, Principle 5).
 */

import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
const VERSION = 'v1';

export class EncryptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EncryptionError';
  }
}

/** Decode and validate a base64 key. Exported so env validation can reuse it. */
export function decodeKey(base64Key: string): Buffer {
  let key: Buffer;
  try {
    key = Buffer.from(base64Key, 'base64');
  } catch {
    throw new EncryptionError('SLOPE_ENCRYPTION_KEY is not valid base64.');
  }
  if (key.length !== KEY_BYTES) {
    throw new EncryptionError(
      `SLOPE_ENCRYPTION_KEY must decode to exactly ${KEY_BYTES} bytes, got ${key.length}. ` +
        `Generate one with: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`,
    );
  }
  return key;
}

/**
 * Encrypt a secret.
 *
 * @param plaintext the secret. Never log this, never return it to a client.
 * @param context   binds the ciphertext to its purpose, e.g. "plaid_access_token".
 *                  Decryption with a different context fails.
 */
export function seal(plaintext: string, context: string, base64Key: string): string {
  if (!context) throw new EncryptionError('seal() requires a non-empty context');
  const key = decodeKey(base64Key);
  const iv = randomBytes(IV_BYTES);

  const cipher = createCipheriv(ALGORITHM, key, iv);
  cipher.setAAD(Buffer.from(`${VERSION}:${context}`, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [VERSION, b64u(iv), b64u(tag), b64u(ciphertext)].join('.');
}

/**
 * Decrypt a secret. Throws if the ciphertext was tampered with, sealed under a
 * different key, or sealed for a different context.
 */
export function open(sealed: string, context: string, base64Key: string): string {
  if (!context) throw new EncryptionError('open() requires a non-empty context');
  const parts = sealed.split('.');
  if (parts.length !== 4) {
    throw new EncryptionError('Malformed ciphertext: expected 4 dot-separated segments.');
  }
  const [version, ivPart, tagPart, ctPart] = parts;
  if (version !== VERSION) {
    throw new EncryptionError(`Unsupported ciphertext version ${JSON.stringify(version)}.`);
  }

  const key = decodeKey(base64Key);
  const iv = unb64u(ivPart);
  const tag = unb64u(tagPart);
  const ciphertext = unb64u(ctPart);

  if (iv.length !== IV_BYTES) throw new EncryptionError('Malformed ciphertext: bad IV length.');
  if (tag.length !== TAG_BYTES) throw new EncryptionError('Malformed ciphertext: bad tag length.');

  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAAD(Buffer.from(`${VERSION}:${context}`, 'utf8'));
  decipher.setAuthTag(tag);

  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    // Deliberately opaque: never leak whether the key, the context, or the
    // ciphertext was the problem.
    throw new EncryptionError('Decryption failed: ciphertext is not authentic.');
  }
}

/** Constant-time comparison for shared secrets (cron tokens, webhook checks). */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

function b64u(buf: Buffer): string {
  return buf.toString('base64url');
}

function unb64u(s: string): Buffer {
  return Buffer.from(s, 'base64url');
}
