import { BottomNav } from '@/components/BottomNav';
import { requireUnlocked } from '@/lib/auth/guard';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireUnlocked();

  return (
    <div className="min-h-dvh">
      {/* Bottom padding clears the fixed nav plus the home indicator. */}
      <main className="mx-auto max-w-lg gutter pb-[calc(3.5rem+env(safe-area-inset-bottom)+1.5rem)] pt-[calc(env(safe-area-inset-top)+1.5rem)]">
        {children}
      </main>
      <BottomNav />
    </div>
  );
}
