import { redirect } from 'next/navigation';
import { LockScreen } from '@/components/LockScreen';
import { hasOwner, isUnclaimed } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

export default async function SetupPage() {
  if (!(await isUnclaimed())) redirect('/unlock');

  /*
   * An owner already exists when the database was restored from another host.
   * Their passkey is bound to the old domain and will not work here, so they
   * re-register — proving the deployment is theirs with the claim secret,
   * because the data it holds is already real.
   */
  if (await hasOwner()) {
    return (
      <LockScreen
        mode="adopt"
        subtitle="This deployment already holds your data, but the passkey you have was made on a different domain. Enter the claim secret to add one here."
      />
    );
  }

  return (
    <LockScreen
      mode="setup"
      subtitle="This deployment has no owner yet. Create a passkey to claim it."
    />
  );
}
