import { redirect } from 'next/navigation';
import { LockScreen } from '@/components/LockScreen';
import { isUnclaimed } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

export default async function SetupPage() {
  if (!(await isUnclaimed())) redirect('/unlock');

  return (
    <LockScreen
      mode="setup"
      subtitle="This deployment has no owner yet. Create a passkey to claim it."
    />
  );
}
