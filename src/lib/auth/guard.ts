import 'server-only';
import { redirect } from 'next/navigation';
import { getSessionState, isUnclaimed } from './session';
import type { User } from '@/db/schema';

/**
 * Gate for every authenticated surface.
 *
 * Three outcomes, deliberately distinct:
 *   - deployment unclaimed → /setup, create the passkey
 *   - no session           → /unlock, sign in
 *   - idle past the lock    → /unlock, re-present the passkey (still signed in)
 */
export async function requireUnlocked(): Promise<User> {
  const state = await getSessionState();

  if (state.status === 'anonymous') {
    redirect((await isUnclaimed()) ? '/setup' : '/unlock');
  }
  if (state.status === 'locked') {
    redirect('/unlock');
  }
  return state.user;
}
