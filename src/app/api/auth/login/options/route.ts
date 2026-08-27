import { NextResponse } from 'next/server';
import { beginAuthentication } from '@/lib/auth/webauthn';
import { errorResponse, guardRequest } from '@/lib/auth/route-helpers';

export async function POST(request: Request) {
  const blocked = guardRequest(request, 'login:options', 30);
  if (blocked) return blocked;

  try {
    return NextResponse.json(await beginAuthentication());
  } catch (error) {
    return errorResponse(error);
  }
}
