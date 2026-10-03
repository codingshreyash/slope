import { BottomNav } from '@/components/BottomNav';
import { AutoRefresh } from '@/components/AutoRefresh';
import { SideNav } from '@/components/SideNav';
import { SwipeTabs } from '@/components/SwipeTabs';
import { requireUnlocked } from '@/lib/auth/guard';
import { getSyncStatus } from '@/lib/insights';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireUnlocked();

  // Opening any screen is enough to bring the figures up to date.
  const sync = await getSyncStatus();

  return (
    <div className="min-h-dvh">
      {/*
        Installed on an iPhone, the status bar is translucent and content
        scrolls up beneath the clock. This scrim is exactly the inset's height,
        so it exists only there, and keeps figures from running into the time.
      */}
      <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-40 h-[env(safe-area-inset-top)] bg-bg/80 backdrop-blur-xl" />
      <SideNav />
      {/*
        Phone: bottom padding clears the fixed tab bar plus the home indicator.
        Desktop: the sidebar takes the left, and the column widens a little —
        wider than this and a row's label and figure drift too far apart to
        read as one line.
      */}
      <main className="mx-auto max-w-lg gutter pb-[calc(3.5rem+env(safe-area-inset-bottom)+1.5rem)] pt-[calc(env(safe-area-inset-top)+1.5rem)] md:ml-56 md:max-w-none md:px-12 md:pb-16 md:pt-10">
        <div className="md:mx-auto md:max-w-2xl">
          <AutoRefresh lastSyncedAt={sync.lastSynced ? sync.lastSynced.toISOString() : null} />
          <SwipeTabs>{children}</SwipeTabs>
        </div>
      </main>
      <BottomNav />
    </div>
  );
}
