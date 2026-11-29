import { NotFoundScreen } from '@/components/NotFoundScreen';

/**
 * An address that matches no route at all.
 *
 * This is the one that actually catches a mistyped URL: a route group's
 * not-found only covers a notFound() thrown by a screen inside it, so with
 * only that file a bad path fell through to the framework's own page.
 *
 * It is outside the authenticated shell, so it renders no nav — someone who
 * is not signed in can land here too, and it must not imply a session.
 */
export default function RootNotFound() {
  return (
    <main className="gutter mx-auto min-h-dvh max-w-lg md:max-w-2xl">
      <NotFoundScreen />
    </main>
  );
}
