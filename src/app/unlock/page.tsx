import { redirect } from 'next/navigation';
import { LockScreen } from '@/components/LockScreen';
import { getSessionState, isUnclaimed } from '@/lib/auth/session';
import { env } from '@/lib/env';

export const dynamic = 'force-dynamic';

export default async function UnlockPage() {
  if (await isUnclaimed()) redirect('/setup');

  // Do not touch: reading the lock screen must not slide the idle window.
  const state = await getSessionState({ touch: false });
  if (state.status === 'unlocked') redirect('/');

  return (
    <LockScreen
      mode="unlock"
      origin={originParts()}
      title={state.status === 'locked' ? 'Locked' : 'Welcome back'}
      subtitle={
        state.status === 'locked'
          ? 'Locked after five minutes in the background.'
          : 'Sign in with your passkey.'
      }
    />
  );
}

/** The address Slope is actually being served from, for the footer line. */
function originParts(): { host: string; protocol: string } | null {
  try {
    const url = new URL(env().SLOPE_ORIGIN);
    return { host: url.host, protocol: url.protocol };
  } catch {
    return null;
  }
}
