import { desc, sql } from 'drizzle-orm';
import { db } from '@/db';
import { categorizationRules, users, webauthnCredentials } from '@/db/schema';
import { ListGroup, ListRow } from '@/components/ListRow';
import { SignOutButton } from '@/components/SignOutButton';
import { TransferNamesForm } from '@/components/TransferNamesForm';
import { BackLink } from '@/components/BackLink';
import { env } from '@/lib/env';
import { formatDay } from '@/lib/format';
import { todayInTimeZone } from '@/lib/dates';

export const dynamic = 'force-dynamic';

/**
 * Settings: how Slope behaves, and who can get in.
 *
 * Deliberately short. Everything here is something the owner might actually
 * change; nothing is here to make the screen look complete.
 */
export default async function SettingsPage() {
  const tz = env().SLOPE_TZ;
  const today = todayInTimeZone(tz);
  const [passkeys, [rules], [owner]] = await Promise.all([
    db
      .select({
        id: webauthnCredentials.id,
        label: webauthnCredentials.label,
        deviceType: webauthnCredentials.deviceType,
        backedUp: webauthnCredentials.backedUp,
        createdAt: webauthnCredentials.createdAt,
        lastUsedAt: webauthnCredentials.lastUsedAt,
      })
      .from(webauthnCredentials)
      .orderBy(desc(webauthnCredentials.lastUsedAt)),
    db.select({ n: sql<number>`count(*)::int` }).from(categorizationRules),
    db.select({ names: users.transferNames }).from(users).limit(1),
  ]);

  const day = (d: Date) => formatDay(todayInTimeZone(tz, d), today);

  return (
    <>
      <BackLink href="/more">More</BackLink>
      <h1 className="text-metric font-semibold tracking-tight text-text">Settings</h1>

      <div className="mt-6 space-y-8">
        <ListGroup>
          <ListRow href="/notifications" title="Notifications" detail="What Slope tells you, and on which device" />
          <ListRow
            href="/settings/rules"
            title="Categorization rules"
            detail="Always file a merchant under a category"
            valueDetail={rules.n > 0 ? String(rules.n) : undefined}
          />
          <ListRow href="/import" title="Import a statement" detail="Add older history from a CSV file" />
        </ListGroup>

        <ListGroup title="Transfers to yourself">
          <TransferNamesForm names={owner?.names ?? []} />
        </ListGroup>

        <ListGroup title="Security">
          {passkeys.length === 0 ? (
            <ListRow title="No passkey on this deployment" detail="Sign-in is not protected" />
          ) : (
            passkeys.map((key) => (
              <ListRow
                key={key.id}
                title={key.label ?? (key.deviceType === 'multiDevice' ? 'Synced passkey' : 'Passkey')}
                detail={`Added ${day(key.createdAt)}${key.lastUsedAt ? ` · last used ${day(key.lastUsedAt)}` : ''}`}
                valueDetail={key.backedUp ? 'Backed up' : 'This device only'}
              />
            ))
          )}
          <SignOutButton />
        </ListGroup>

        <p className="px-1 text-[13px] leading-relaxed text-text-muted">
          Slope reads balances and transactions. It cannot move money, and your bank sign-in never
          reaches it. Dates follow {tz.replace('_', ' ')} time.
        </p>
      </div>
    </>
  );
}
