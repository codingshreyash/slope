import { BottomNav } from '@/components/BottomNav';
import { AutoRefresh } from '@/components/AutoRefresh';
import { CommandPalette } from '@/components/CommandPalette';
import { SideNav } from '@/components/SideNav';
import { SwipeTabs } from '@/components/SwipeTabs';
import { requireUnlocked } from '@/lib/auth/guard';
import { getShellStatus, getSyncStatus } from '@/lib/insights';
import { formatAgo } from '@/lib/format';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUnlocked();

  // Opening any screen is enough to bring the figures up to date.
  const [sync, shell] = await Promise.all([getSyncStatus(), getShellStatus()]);

  return (
    <div className="min-h-dvh">
      {/*
        Installed on an iPhone, the status bar is translucent and content
        scrolls up beneath the clock. This scrim is exactly the inset's height,
        so it exists only there, and keeps figures from running into the time.
      */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-x-0 top-0 z-40 bg-bg/80 backdrop-blur-xl md:hidden"
        style={{ height: 'var(--safe-top)' }}
      />
      <SideNav
        name={user.displayName ?? user.handle ?? null}
        syncedAgo={sync.lastSynced ? formatAgo(sync.lastSynced) : null}
        needsReview={shell.needsReview}
        securityNeedsAttention={shell.securityNeedsAttention}
      />
      {/*
        Phone: a 20px gutter, and bottom padding that clears the fixed tab bar
        plus the home indicator.

        Laptop: the sidebar takes the left; the column is wide (1120px) because
        the laptop screens are composed as hairline-divided columns rather than
        a phone layout stretched — a narrow centred column would leave the
        composition nowhere to go.
      */}
      <main className="gutter mx-auto max-w-lg pb-[calc(84px+var(--safe-bottom)+1.5rem)] md:ml-[220px] md:max-w-none md:px-14 md:pb-14 md:pt-8">
        <div className="md:mx-auto md:max-w-[1120px]">
          <AutoRefresh lastSyncedAt={sync.lastSynced ? sync.lastSynced.toISOString() : null} />
          <SwipeTabs>{children}</SwipeTabs>
        </div>
      </main>
      <BottomNav />
      <CommandPalette />
    </div>
  );
}
