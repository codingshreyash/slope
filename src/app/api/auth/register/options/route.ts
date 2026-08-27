import { NextResponse } from 'next/server';
import { getSessionState, isUnclaimed } from '@/lib/auth/session';
import { beginRegistration, claimDeployment } from '@/lib/auth/webauthn';
import { errorResponse, guardRequest } from '@/lib/auth/route-helpers';

/**
 * Registration is allowed in exactly two situations:
 *
 *   1. The deployment has no user yet — first-run setup claims it.
 *   2. An unlocked session is adding another device.
 *
 * Any other request is refused. Slope is single-user by design (spec §2), so
 * an open registration endpoint would be a way to hand someone else the
 * dashboard.
 */
export async function POST(request: Request) {
  const blocked = guardRequest(request, 'register:options', 10);
  if (blocked) return blocked;

  try {
    const unclaimed = await isUnclaimed();

    if (unclaimed) {
      const body = (await request.json().catch(() => ({}))) as {
        handle?: unknown;
        displayName?: unknown;
      };
      const handle = typeof body.handle === 'string' ? body.handle.trim() : '';
      if (handle.length < 1 || handle.length > 64) {
        return NextResponse.json({ error: 'Choose a name between 1 and 64 characters.' }, { status: 400 });
      }
      const displayName =
        typeof body.displayName === 'string' && body.displayName.trim() ? body.displayName.trim() : handle;

      const user = await claimDeployment(handle, displayName);
      const options = await beginRegistration({
        userId: user.id,
        handle: user.handle,
        displayName: user.displayName,
      });
      return NextResponse.json(options);
    }

    const state = await getSessionState();
    if (state.status !== 'unlocked') {
      return NextResponse.json({ error: 'This deployment already has an owner.' }, { status: 403 });
    }

    const options = await beginRegistration({
      userId: state.user.id,
      handle: state.user.handle,
      displayName: state.user.displayName,
    });
    return NextResponse.json(options);
  } catch (error) {
    return errorResponse(error);
  }
}
