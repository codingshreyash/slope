/**
 * The router a component test gets.
 *
 * Components here call `router.refresh()` and `router.replace()` after doing
 * something; the test wants to assert that happened, not to run a router.
 */
import { vi } from 'vitest';

export const routerMock = {
  refresh: vi.fn(),
  replace: vi.fn(),
  push: vi.fn(),
  back: vi.fn(),
  forward: vi.fn(),
  prefetch: vi.fn(),
};

export const useRouter = () => routerMock;
export const usePathname = () => '/';
export const useSearchParams = () => new URLSearchParams();
