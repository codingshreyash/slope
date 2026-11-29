import { describe, expect, it } from 'vitest';
import {
  isAllowedPushEndpoint,
  isPushConfigured,
  pushUnavailableReason,
  sendPush,
} from '../push';
import { resetEnvCache } from '@/lib/env';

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

describe('push declines rather than throwing when it cannot work', () => {
  const KEYS = {
    SLOPE_VAPID_PUBLIC_KEY: 'BKjmSpublic',
    SLOPE_VAPID_PRIVATE_KEY: 'PmYagprivate',
  };

  function withEnv(vars: Record<string, string | undefined>, run: () => void) {
    const saved: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(vars)) {
      saved[k] = process.env[k];
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetEnvCache();
    try {
      run();
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      resetEnvCache();
    }
  }

  it('reports missing keys', () => {
    withEnv(
      {
        SLOPE_VAPID_PUBLIC_KEY: undefined,
        SLOPE_VAPID_PRIVATE_KEY: undefined,
        SLOPE_ORIGIN: 'https://slope.example.com',
      },
      () => {
        expect(pushUnavailableReason()).toBe('no-keys');
        expect(isPushConfigured()).toBe(false);
      },
    );
  });

  it('refuses an http origin, because web-push throws on that subject', () => {
    // This crashed sendPush, and with it the daily job, rather than skipping.
    withEnv({ ...KEYS, SLOPE_ORIGIN: 'http://localhost:3000' }, () => {
      expect(pushUnavailableReason()).toBe('insecure-origin');
      expect(isPushConfigured()).toBe(false);
    });
  });

  it('is available on a real https deployment', () => {
    withEnv({ ...KEYS, SLOPE_ORIGIN: 'https://slope.example.com' }, () => {
      expect(pushUnavailableReason()).toBeNull();
      expect(isPushConfigured()).toBe(true);
    });
  });

  it('sends nothing instead of throwing when unavailable', async () => {
    const saved = { ...process.env };
    Object.assign(process.env, KEYS, { SLOPE_ORIGIN: 'http://localhost:3000' });
    resetEnvCache();
    try {
      await expect(sendPush({ title: 'x', body: 'y', url: '/' })).resolves.toEqual({
        sent: 0,
        failed: 0,
      });
    } finally {
      process.env = saved;
      resetEnvCache();
    }
  });
});
