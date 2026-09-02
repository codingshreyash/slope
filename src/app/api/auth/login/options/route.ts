import { NextResponse } from 'next/server';
import { beginAuthentication } from '@/lib/auth/webauthn';
import { errorResponse, guardRequest } from '@/lib/auth/route-helpers';

export async function POST(request: Request) {
  const blocked = guardRequest(request, 'login:options', 30);
  if (blocked) return blocked;

  try {
    const body = (await request.json().catch(() => ({}))) as { discoverable?: unknown };
    return NextResponse.json(
      await beginAuthentication({ discoverable: body.discoverable === true }),
    );
  } catch (error) {
    return errorResponse(error);
  }
}
