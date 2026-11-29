/**
 * Plaid Link loader.
 *
 * Link must run from Plaid's own CDN — the script is the integration, and
 * self-hosting it is unsupported. This is a thin wrapper around the global it
 * installs: load once, open, tear down on close.
 *
 * A React wrapper package would add a dependency to do the same three things.
 */

const SCRIPT_URL = 'https://cdn.plaid.com/link/v2/stable/link-initialize.js';

interface PlaidHandler {
  open(): void;
  exit(options?: { force?: boolean }): void;
  destroy(): void;
}

interface PlaidLinkGlobal {
  create(config: {
    token: string;
    onSuccess(publicToken: string, metadata: unknown): void;
    onExit(error: { error_code?: string } | null, metadata: unknown): void;
  }): PlaidHandler;
}

declare global {
  interface Window {
    Plaid?: PlaidLinkGlobal;
  }
}

let loading: Promise<PlaidLinkGlobal> | null = null;

function loadScript(): Promise<PlaidLinkGlobal> {
  if (window.Plaid) return Promise.resolve(window.Plaid);
  if (loading) return loading;

  loading = new Promise<PlaidLinkGlobal>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      if (window.Plaid) resolve(window.Plaid);
      else reject(new Error('Plaid Link loaded but did not initialize.'));
    };
    script.onerror = () => {
      loading = null;
      reject(new Error('Could not load Plaid Link. Check your network connection.'));
    };
    document.head.appendChild(script);
  });

  return loading;
}

/**
 * Open Link and resolve with the public token, or null if the user closed it.
 * Rejects only on a genuine failure.
 */
export async function openPlaidLink(linkToken: string): Promise<string | null> {
  const Plaid = await loadScript();

  return new Promise<string | null>((resolve, reject) => {
    const handler = Plaid.create({
      token: linkToken,
      onSuccess: (publicToken) => {
        handler.destroy();
        resolve(publicToken);
      },
      onExit: (error) => {
        handler.destroy();
        // A user closing the dialog is not an error worth reporting.
        if (error?.error_code) reject(new Error(error.error_code));
        else resolve(null);
      },
    });
    handler.open();
  });
}
