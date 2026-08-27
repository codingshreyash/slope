import { NextResponse } from 'next/server';
import type { RegistrationResponseJSON } from '@simplewebauthn/server';
import { createSession } from '@/lib/auth/session';
import { finishRegistration } from '@/lib/auth/webauthn';
import { errorResponse, guardRequest } from '@/lib/auth/route-helpers';

export async function POST(request: Request) {
  const blocked = guardRequest(request, 'register:verify', 10);
  if (blocked) return blocked;

  try {
    const body = (await request.json()) as {
      response?: RegistrationResponseJSON;
      label?: unknown;
    };
    if (!body.response) {
      return NextResponse.json({ error: 'Missing credential.' }, { status: 400 });
    }

    const label = typeof body.label === 'string' ? body.label.slice(0, 64) : undefined;
    const { userId, credentialId } = await finishRegistration(body.response, label);
    await createSession(userId, credentialId);

    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
