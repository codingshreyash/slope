import { BottomNav } from '@/components/BottomNav';
import { SideNav } from '@/components/SideNav';
import { SwipeTabs } from '@/components/SwipeTabs';
import { requireUnlocked } from '@/lib/auth/guard';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireUnlocked();

  return (
    <div className="min-h-dvh">
      <SideNav />
      {/*
        Phone: bottom padding clears the fixed tab bar plus the home indicator.
        Desktop: the sidebar takes the left, and the column widens a little —
        wider than this and a row's label and figure drift too far apart to
        read as one line.
      */}
      <main className="mx-auto max-w-lg gutter pb-[calc(3.5rem+env(safe-area-inset-bottom)+1.5rem)] pt-[calc(env(safe-area-inset-top)+1.5rem)] md:ml-56 md:max-w-none md:px-12 md:pb-16 md:pt-10">
        <div className="md:mx-auto md:max-w-2xl">
          <SwipeTabs>{children}</SwipeTabs>
        </div>
      </main>
      <BottomNav />
    </div>
  );
}
