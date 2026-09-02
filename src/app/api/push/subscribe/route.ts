import { NextResponse } from 'next/server';
import { requireUnlockedApi } from '@/lib/auth/api-guard';
import { registerPushSubscription } from '@/lib/notifications/push';

/**
 * Register this device for push.
 *
 * The values are the browser's own public key material for one endpoint. They
 * let Slope encrypt to that device and nothing else — but they still identify
 * a device, so the endpoint is behind the same session guard as everything.
 */
export async function POST(request: Request) {
  const guard = await requireUnlockedApi(request, 'push:subscribe', 20);
  if ('response' in guard) return guard.response;

  try {
    const body = (await request.json()) as {
      endpoint?: unknown;
      keys?: { p256dh?: unknown; auth?: unknown };
    };

    const endpoint = typeof body.endpoint === 'string' ? body.endpoint : '';
    const p256dh = typeof body.keys?.p256dh === 'string' ? body.keys.p256dh : '';
    const auth = typeof body.keys?.auth === 'string' ? body.keys.auth : '';

    if (!endpoint || !p256dh || !auth) {
      return NextResponse.json({ error: 'Incomplete subscription.' }, { status: 400 });
    }
    // registerPushSubscription enforces the host allowlist; an unrecognised
    // endpoint is a bad request, not a server error.
    await registerPushSubscription({ endpoint, p256dh, auth });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof Error && error.message.includes('push service')) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return NextResponse.json({ error: 'Could not register.' }, { status: 500 });
  }
}
