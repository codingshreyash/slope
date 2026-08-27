import { NextResponse } from 'next/server';
import { destroySession } from '@/lib/auth/session';
import { errorResponse, guardRequest } from '@/lib/auth/route-helpers';

export async function POST(request: Request) {
  const blocked = guardRequest(request, 'logout', 30);
  if (blocked) return blocked;

  try {
    await destroySession();
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
