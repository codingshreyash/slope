import { NextResponse } from 'next/server';
import { getSessionState } from '@/lib/auth/session';
import { beginRegistration, claimDeployment } from '@/lib/auth/webauthn';
import { authorizeRegistration } from '@/lib/auth/registration';
import type { RegistrationRequest } from '@/lib/auth/registration';
import { errorResponse, guardRequest } from '@/lib/auth/route-helpers';

/**
 * Registration is refused unless authorizeRegistration says otherwise — an
 * open registration endpoint would be a way to hand someone else the
 * dashboard. That decision lives in lib so it can be tested without a request
 * scope; this route only carries it out.
 */
export async function POST(request: Request) {
  const blocked = guardRequest(request, 'register:options', 10);
  if (blocked) return blocked;

  try {
    const body = (await request.json().catch(() => ({}))) as RegistrationRequest;
    const decision = await authorizeRegistration(body, await getSessionState());

    if (decision.kind === 'refused') {
      return NextResponse.json({ error: decision.error }, { status: decision.status });
    }

    const user =
      decision.kind === 'create'
        ? await claimDeployment(decision.handle, decision.displayName)
        : decision.user;

    const options = await beginRegistration({
      userId: user.id,
      handle: user.handle,
      displayName: user.displayName,
    });
    return NextResponse.json(options);
  } catch (error) {
    return errorResponse(error);
  }
}
