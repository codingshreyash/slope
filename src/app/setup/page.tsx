import { redirect } from 'next/navigation';
import { LockScreen } from '@/components/LockScreen';
import { hasOwner, isUnclaimed } from '@/lib/auth/session';
import { env } from '@/lib/env';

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
        origin={originParts()}
        title={
          <>
            Your data is here.
            <br />
            Your passkey isn&rsquo;t.
          </>
        }
        subtitle="The passkey you have was made on a different domain. Enter the claim secret once to add one for this address."
      />
    );
  }

  return (
    <LockScreen
      mode="setup"
      origin={originParts()}
      title="Claim this deployment"
      subtitle="Nobody owns it yet. Create a passkey on this device and it becomes the only way in."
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
