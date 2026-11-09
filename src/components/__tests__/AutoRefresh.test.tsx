// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { AutoRefresh } from '../AutoRefresh';
import { routerMock } from '../../../tests/stubs/next-navigation';

vi.mock('next/navigation', async () => await import('../../../tests/stubs/next-navigation'));

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue({ ok: true });
  vi.stubGlobal('fetch', fetchMock);
  routerMock.refresh.mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

const becomeVisible = (state: DocumentVisibilityState) => {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
};

describe('AutoRefresh', () => {
  it('refreshes when the data is stale', async () => {
    render(<AutoRefresh lastSyncedAt={hoursAgo(3)} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0][0]).toBe('/api/plaid/sync');
    // Cached balances: seconds rather than most of a minute, and nobody is
    // waiting on it.
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ live: false });
    await waitFor(() => expect(routerMock.refresh).toHaveBeenCalled());
  });

  it('leaves fresh data alone', async () => {
    render(<AutoRefresh lastSyncedAt={new Date().toISOString()} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refreshes again when the page is returned to', async () => {
    // iOS restores a backgrounded PWA rather than reloading it, so a check
    // that only runs on load never runs again.
    render(<AutoRefresh lastSyncedAt={hoursAgo(3)} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    becomeVisible('hidden');
    becomeVisible('visible');
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it('does not start a second sync while one is in flight', async () => {
    let release: (v: unknown) => void = () => {};
    fetchMock.mockReturnValue(new Promise((resolve) => { release = resolve; }));

    render(<AutoRefresh lastSyncedAt={hoursAgo(3)} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    becomeVisible('visible');
    becomeVisible('visible');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    release({ ok: true });
  });

  it('says so when a refresh fails rather than looking current', async () => {
    fetchMock.mockResolvedValue({ ok: false });
    const { container } = render(<AutoRefresh lastSyncedAt={hoursAgo(3)} />);
    await waitFor(() => expect(container.textContent).toMatch(/could not refresh/i));
  });
});
