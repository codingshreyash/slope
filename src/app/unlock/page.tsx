import { redirect } from 'next/navigation';
import { LockScreen } from '@/components/LockScreen';
import { getSessionState, isUnclaimed } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

export default async function UnlockPage() {
  if (await isUnclaimed()) redirect('/setup');

  // Do not touch: reading the lock screen must not slide the idle window.
  const state = await getSessionState({ touch: false });
  if (state.status === 'unlocked') redirect('/');

  return (
    <LockScreen
      mode="unlock"
      subtitle={
        state.status === 'locked'
          ? 'Locked after five minutes in the background.'
          : 'Sign in with your passkey.'
      }
    />
  );
}
