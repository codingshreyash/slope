import { describe, expect, it } from 'vitest';
import { isAllowedPushEndpoint } from '../push';

describe('push endpoints are an SSRF surface', () => {
  it('accepts the real push services', () => {
    expect(isAllowedPushEndpoint('https://web.push.apple.com/abc123')).toBe(true);
    expect(isAllowedPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(
      isAllowedPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc'),
    ).toBe(true);
    expect(isAllowedPushEndpoint('https://sin.notify.windows.com/w/?token=abc')).toBe(true);
  });

  it('refuses internal and loopback hosts', () => {
    // The endpoint comes from the browser and the server then requests it.
    // An https-only check would still permit every one of these.
    expect(isAllowedPushEndpoint('https://localhost/push')).toBe(false);
    expect(isAllowedPushEndpoint('https://127.0.0.1/push')).toBe(false);
    expect(isAllowedPushEndpoint('https://169.254.169.254/latest/meta-data/')).toBe(false);
    expect(isAllowedPushEndpoint('https://10.0.0.5/internal')).toBe(false);
    expect(isAllowedPushEndpoint('https://db.internal:5432/')).toBe(false);
  });

  it('refuses a lookalike domain', () => {
    expect(isAllowedPushEndpoint('https://fcm.googleapis.com.evil.test/x')).toBe(false);
    expect(isAllowedPushEndpoint('https://push.apple.com.attacker.test/x')).toBe(false);
    expect(isAllowedPushEndpoint('https://notfcm.googleapis.com/x')).toBe(false);
  });

  it('refuses non-https and malformed URLs', () => {
    expect(isAllowedPushEndpoint('http://fcm.googleapis.com/x')).toBe(false);
    expect(isAllowedPushEndpoint('file:///etc/passwd')).toBe(false);
    expect(isAllowedPushEndpoint('not a url')).toBe(false);
    expect(isAllowedPushEndpoint('')).toBe(false);
  });
});
