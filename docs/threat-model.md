# Threat model

Reviewed 2026-09-02, Phase 9. Slope is a single-user, self-hosted, read-only
financial dashboard. The trust boundary is one person and one deployment.

## What an attacker would want

Balances and transaction history; the Plaid access tokens, which would let them
read the same data directly and indefinitely; and `SLOPE_ENCRYPTION_KEY`, which
turns a stolen database into readable tokens.

Notably absent: Slope cannot move money. It requests only `transactions` and
`investments`, and a test asserts it never requests `auth`, `transfer`,
`payment_initiation`, `identity`, `assets`, `signal`, `income` or `liabilities`.
The worst outcome of a total compromise is disclosure, not loss of funds — and
that ceiling is a design decision, not luck.

## Attacker positions, and what stops them

### Someone with the phone or laptop, unlocked

Reaches the dashboard if the session is fresh. After five idle minutes the
passkey is required again, and `lastSeenAt` is only advanced by authenticated
requests — viewing the lock screen deliberately does not count as activity.
They cannot extract Plaid tokens: those never leave the server, and a test walks
the import graph to prove no client component can reach them.

### Someone on the network

Everything is HTTPS in production, with HSTS preloaded for two years and
`upgrade-insecure-requests`. The session cookie is `httpOnly`, `SameSite=Lax`
and `Secure` whenever the origin is https.

### Someone who gets a database dump

Plaid tokens are AES-256-GCM ciphertext with a per-operation IV and an AAD
context binding, useless without `SLOPE_ENCRYPTION_KEY` — which lives in the
host's environment, never in the database. Sessions store only a SHA-256 of the
cookie token, so a dump cannot be replayed as a live session. Balances and
transactions ARE readable; that is the residual risk, and the reason the key
lives elsewhere is to keep the tokens from joining them.

### Someone who can make the server issue requests (SSRF)

Three outbound destinations. Plaid and the benchmark are fixed hosts compiled
in. The third — Web Push — takes an endpoint supplied by a browser, so it is
restricted to an allowlist of the four real push services; an `https://` check
alone would have permitted `169.254.169.254` and every internal host.

### Someone who can get script into a page

CSP `script-src` is `'self'` plus a per-request nonce plus `strict-dynamic`,
with `cdn.plaid.com` named for Link. No `'unsafe-inline'`; `'unsafe-eval'`
exists only behind the development flag and a test asserts that. React escapes
by default and there is no `dangerouslySetInnerHTML` or `eval` anywhere.
`frame-ancestors 'none'` and `X-Frame-Options: DENY` prevent clickjacking.

### Someone who can make the browser submit a request (CSRF)

Server actions carry Next's own origin check. API routes call
`assertSameOrigin`, compared in constant time. The cookie is `SameSite=Lax`.

### Someone hammering the auth endpoints

Fixed-window rate limits per endpoint. **This is in-process**, so it bounds one
instance only — the right size for a single-user deployment, and honestly
inadequate if Slope ever runs more than one. That is the known limitation, not
an oversight.

### Someone reading the logs

Logs carry method, path, status and timing. Provider payloads, tokens,
balances, merchant names and connection strings are never logged — a structural
test rejects an interpolated value in any `console.*` call, and specifically
rejects logging an error object whole, because a postgres.js error carries the
connection string.

## Residual risks, accepted knowingly

- **A database dump exposes financial history.** Encrypting it at rest would
  need a key the running app also holds, which moves the problem rather than
  solving it. Tokens are protected because they grant ongoing access; history
  does not.
- **Rate limiting does not survive multiple instances.**
- **The benchmark source is an unofficial endpoint** and may change. It degrades
  freshness, never availability, because prices are stored locally.
- **Web Push delivery is unverified end to end.** It needs HTTPS and an
  installed PWA.

## Procedures

- **Backup:** `pnpm backup --verify` dumps, restores into a scratch database and
  compares every table. Verified 2026-09-02 across 22 tables.
- **Key rotation:** `pnpm key:rotate`. Opens every token under the old key,
  reseals under the new, verifies the new ciphertexts, then writes in one
  transaction. A wrong key aborts before any row changes — tested. Verified end
  to end against a restored copy: 4 tokens re-encrypted, all opening under the
  new key and none under the old.
- **Losing the key** means re-linking every institution. It is not recoverable
  from a backup, by design.

## Claiming a deployment that already holds data

A passkey only authenticates on the domain it was made on, so a database
restored onto a new host has an owner nobody can sign in as. Slope must let
that owner register again or the deployment is permanently locked.

That window is the exposure: the data is real and no credential gates it, so
whoever reaches `/setup` first would own the balances. `SLOPE_CLAIM_SECRET`
closes it — knowledge of a server-side value stands in for the passkey that
cannot work yet. It is compared with a timing-safe equality check and is
required only when a user row already exists; a genuinely empty deployment has
nothing to protect.

Registering this way attaches to the existing owner. It never creates a second
user, and it ignores any name the caller supplies, so a claim cannot rename the
owner or split the data.

Residual risk: anyone holding `SLOPE_CLAIM_SECRET` can register a passkey on a
new domain. It is a deployment secret of the same standing as
`SLOPE_ENCRYPTION_KEY` and is stored the same way.

## Copying the database to a new host

`pnpm deploy:data` moves financial history, not credentials. Sessions,
WebAuthn challenges and push subscriptions are excluded — their rows are bound
to the origin they were created on.

Sessions matter most: a row is the credential, so copying them would leave the
new deployment holding valid logins minted somewhere else, expiring a month
later. The first copy of this deployment did exactly that, and the twelve
localhost sessions it carried across were deleted by hand.

Passkeys are deliberately kept. They are public keys, useless on a domain they
were not made for, and retaining them is what lets the owner adopt the new host
rather than being locked out.
