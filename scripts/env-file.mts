/**
 * Helpers for editing .env.local in place. Pure functions so they can be
 * tested — the alternative is finding out they were wrong by corrupting the
 * file that holds the encryption key.
 */

/**
 * Replace a key's value if the key exists, append it if not. Every other line
 * — comments, blank lines, unrelated keys, ordering — is preserved exactly.
 */
export function setEnvValue(contents: string, key: string, value: string): string {
  if (!/^[A-Z][A-Z0-9_]*$/.test(key)) {
    throw new Error(`Refusing to write an unexpected env key: ${key}`);
  }
  if (/[\r\n"]/.test(value)) {
    throw new Error(`Refusing to write a value containing quotes or newlines for ${key}`);
  }

  const line = `${key}="${value}"`;
  const pattern = new RegExp(`^${key}\\s*=.*$`, 'm');
  if (pattern.test(contents)) return contents.replace(pattern, line);

  const separator = contents.length === 0 || contents.endsWith('\n') ? '' : '\n';
  return `${contents}${separator}${line}\n`;
}

/** Show enough of a credential to recognize it, never enough to use it. */
export function mask(value: string): string {
  if (value.length <= 8) return '•'.repeat(value.length);
  return `${value.slice(0, 4)}${'•'.repeat(value.length - 8)}${value.slice(-4)}`;
}

const BASE_URL = {
  sandbox: 'https://sandbox.plaid.com',
  production: 'https://production.plaid.com',
} as const;

export type PlaidEnv = keyof typeof BASE_URL;

export interface CheckResult {
  ok: boolean;
  /** Safe to print. Never contains the secret. */
  message: string;
}

/**
 * Prove a credential pair works by asking for a Link token. Wrong keys are
 * otherwise discovered much later, as an opaque failure inside Plaid Link.
 */
export async function checkCredentials(
  clientId: string,
  secret: string,
  plaidEnv: PlaidEnv,
): Promise<CheckResult> {
  let response: Response;
  try {
    response = await fetch(`${BASE_URL[plaidEnv]}/link/token/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: clientId,
        secret,
        user: { client_user_id: 'slope-setup-check' },
        client_name: 'Slope',
        language: 'en',
        country_codes: ['US'],
        products: ['transactions', 'investments'],
      }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return { ok: false, message: `Could not reach ${BASE_URL[plaidEnv]}. Check your network.` };
  }

  const body = (await response.json().catch(() => null)) as
    | { link_token?: string; error_code?: string; error_message?: string }
    | null;

  if (response.ok && body?.link_token) {
    return { ok: true, message: `Credentials work against ${plaidEnv}.` };
  }

  const code = body?.error_code ?? `HTTP ${response.status}`;
  const detail = body?.error_message ?? 'no detail returned';
  return { ok: false, message: `${code}: ${detail}${hintFor(code, plaidEnv)}` };
}

function hintFor(code: string, plaidEnv: PlaidEnv): string {
  switch (code) {
    case 'INVALID_API_KEYS':
      return (
        `\n  These keys are not valid for "${plaidEnv}". Sandbox and Production have ` +
        `different secrets — check which one you copied from the Plaid dashboard.`
      );
    case 'INVALID_PRODUCT':
    case 'PRODUCTS_NOT_SUPPORTED':
      return (
        '\n  This Plaid account is not enabled for transactions and/or investments. ' +
        'Request them in the Plaid dashboard.'
      );
    case 'INVALID_FIELD':
      return '\n  Plaid rejected the request shape. This is a Slope bug, not your credentials.';
    default:
      return '';
  }
}
