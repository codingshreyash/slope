/**
 * Web Push delivery.
 *
 * Uses the `web-push` library rather than hand-rolling RFC 8291. Slope avoids
 * dependencies (docs/engineering-principles.md), and this is the exception that proves the rule:
 * the payload encryption is ECDH + HKDF + AES128GCM against a browser's keys,
 * and an implementation that is subtly wrong fails silently on some devices
 * and not others. That is not a thing to write without test vectors.
 *
 * Delivery is best-effort. A push that fails must never break the daily job —
 * the notification is already recorded and visible in the app, and the push is
 * only how it arrives sooner.
 */

import webpush from 'web-push';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { pushSubscriptions } from '@/db/schema';
import { env } from '@/lib/env';

/**
 * Why push cannot be used here, or null when it can.
 *
 * Written as a reason rather than a boolean because both causes are things the
 * operator has to act on, and "push is off" without saying why sends them
 * looking in the wrong place.
 */
export function pushUnavailableReason(): string | null {
  const { SLOPE_VAPID_PUBLIC_KEY, SLOPE_VAPID_PRIVATE_KEY, SLOPE_ORIGIN } = env();

  if (!SLOPE_VAPID_PUBLIC_KEY || !SLOPE_VAPID_PRIVATE_KEY) return 'no-keys';

  /*
   * The VAPID subject must be https or mailto. SLOPE_ORIGIN is http on a local
   * deployment, and web-push throws on it rather than declining — which turned
   * a missing feature into a crash inside sendPush, taking the daily job down
   * with it. Browsers restrict push to secure origins anyway, so there is
   * nothing to lose by declining early and saying so.
   */
  if (!SLOPE_ORIGIN.startsWith('https://')) return 'insecure-origin';

  return null;
}

export function isPushConfigured(): boolean {
  return pushUnavailableReason() === null;
}

function configure(): boolean {
  const { SLOPE_VAPID_PUBLIC_KEY, SLOPE_VAPID_PRIVATE_KEY, SLOPE_ORIGIN } = env();
  if (pushUnavailableReason() !== null) return false;

  // The subject identifies this deployment to the push service. A URL is used
  // rather than an email so no personal address leaves the machine.
  webpush.setVapidDetails(SLOPE_ORIGIN, SLOPE_VAPID_PUBLIC_KEY!, SLOPE_VAPID_PRIVATE_KEY!);
  return true;
}

export interface PushPayload {
  title: string;
  body: string;
  url: string;
}

/**
 * Send to every registered device.
 *
 * A 404 or 410 means the browser has discarded that subscription — the device
 * was wiped, or notifications were revoked — so the row is deleted rather than
 * retried forever. Any other failure is recorded and left alone.
 */
export async function sendPush(payload: PushPayload): Promise<{ sent: number; failed: number }> {
  if (!configure()) return { sent: 0, failed: 0 };

  const targets = await db.select().from(pushSubscriptions);
  let sent = 0;
  let failed = 0;

  for (const target of targets) {
    try {
      await webpush.sendNotification(
        {
          endpoint: target.endpoint,
          keys: { p256dh: target.p256dh, auth: target.auth },
        },
        JSON.stringify(payload),
        { TTL: 60 * 60 * 24 },
      );
      sent += 1;
    } catch (error) {
      failed += 1;
      const status = (error as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) {
        await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, target.id));
      } else {
        await db
          .update(pushSubscriptions)
          .set({ lastFailureAt: new Date() })
          .where(eq(pushSubscriptions.id, target.id));
      }
    }
  }

  return { sent, failed };
}

/**
 * Push services Slope will talk to.
 *
 * The endpoint arrives from the browser, so it is attacker-influenced input
 * that the server then requests — a server-side request forgery surface. An
 * `https://` check alone would still permit an internal host. Restricting to
 * the real push services means a registered endpoint can only ever reach
 * Apple, Google, Mozilla or Microsoft.
 */
const ALLOWED_PUSH_HOSTS = [
  /^[a-z0-9-]+\.push\.apple\.com$/,
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/,
];

export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  return ALLOWED_PUSH_HOSTS.some((pattern) => pattern.test(url.hostname));
}

export async function registerPushSubscription(input: {
  endpoint: string;
  p256dh: string;
  auth: string;
}): Promise<void> {
  if (!isAllowedPushEndpoint(input.endpoint)) {
    throw new Error('That push endpoint is not a recognised push service.');
  }
  await db
    .insert(pushSubscriptions)
    .values(input)
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: { p256dh: input.p256dh, auth: input.auth, lastFailureAt: null },
    });
}
