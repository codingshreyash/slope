# Slope

A self-hosted personal financial health dashboard. Net worth, investment
performance, cash flow, and subscriptions — for one person, on their own
infrastructure, with their own Plaid credentials.

Slope is read-only. It cannot move money, and it is not built to.

**Status: Phases 0–9 complete.** Net worth with a trajectory chart, cash flow
with categories and rules, portfolio with contribution-adjusted return maths,
subscription detection, CSV statement import, notifications, and a hardening
pass with a written threat model.

517 tests. See [tasks/todo.md](tasks/todo.md) for what each phase actually
delivered — including what it deliberately refuses to compute — and
[docs/threat-model.md](docs/threat-model.md) for the security review.

See [tasks/todo.md](tasks/todo.md) for the plan, [tasks/spec.md](tasks/spec.md)
for the product specification, and
[docs/phase-1-verification.md](docs/phase-1-verification.md) for the runbook to
follow after connecting a real institution.

---

## Why self-hosted

Every deployment owns its own Plaid credentials, database, encryption key, and
data. There is no Slope-hosted service and no shared multi-tenant database, so
the trust boundary is one person and one machine.

## Requirements

- Node 22+
- pnpm 10+
- Docker (local Postgres) or any Postgres 16 you already run
- A Plaid account (Phase 1 onward)

## Setup

```bash
pnpm install
cp .env.example .env.local
```

Generate the encryption key and paste it into `.env.local` as
`SLOPE_ENCRYPTION_KEY`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

This key encrypts Plaid access tokens at rest with AES-256-GCM. It must live
outside the database — in your hosting provider's environment variables, not in
a table. Losing it means re-linking every institution.

Start Postgres and apply migrations:

```bash
docker compose up -d db
pnpm db:migrate
```

Run it:

```bash
pnpm dev
```

Open http://localhost:3000. The first visit lands on setup, where you create a
passkey and claim the deployment. On a Mac that is Touch ID; on iPhone, Face ID.

### Connecting an institution

Add your Plaid credentials:

```bash
pnpm plaid:setup
```

It prompts for the client ID and secret (hidden as you type), confirms them
against Plaid before writing anything, and saves them to `.env.local` with
permissions `600`. If the keys are wrong it says why and writes nothing.

To re-check credentials later without retyping them:

```bash
pnpm plaid:check
```

Slope requests `transactions` as its only required product and takes
`investments` where the institution offers them. It has no access to payment
initiation, transfers, or account and routing numbers, and it cannot move money.

Requiring both would be a mistake: Plaid Link hides any institution missing a
required product, so an ordinary bank with no brokerage arm becomes impossible
to connect.

Then go to **More → Accounts → Connect account**. After linking, **Sync** pulls
fresh balances, incremental transactions, and holdings. Running it twice is a
no-op — that property is what `tests/plaid-sync.test.ts` exists to defend.

## Scripts

| Command | What it does |
|---|---|
| `pnpm dev` | Development server |
| `pnpm build` | Production build |
| `pnpm test` | Vitest — unit plus integration against real Postgres |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm lint` | ESLint |
| `pnpm db:generate` | Generate a migration from schema changes |
| `pnpm db:migrate` | Apply migrations |
| `pnpm db:test` | Create and migrate the test database (run automatically by `pnpm test`) |

### Operations

| Command | What it does |
|---|---|
| `pnpm backup` | Write a timestamped dump |
| `pnpm backup --verify` | Dump, restore into a scratch database, compare every table |
| `pnpm key:rotate` | Re-encrypt Plaid tokens under a new key, atomically |
| `pnpm key:rotate --dry-run` | Prove every token opens, change nothing |
| `pnpm push:keys` | Generate a VAPID keypair for Web Push |

Losing `SLOPE_ENCRYPTION_KEY` means re-linking every institution. It is not
recoverable from a backup — the dump holds ciphertext, and that is the point.

### The daily job

`POST /api/cron/daily` with `Authorization: Bearer $CRON_SECRET` syncs every
institution, records a balance snapshot per account, re-runs classification, and
prunes expired sessions. `vercel.json` schedules it for 09:00 UTC.

It matters more than it looks. An investment balance cannot be reconstructed
from transactions — a market move is not a deposit — so its history is exactly
the set of days Slope recorded it. A missed day is a permanent gap, because
there is no honest way to fill it in afterwards.
| `pnpm db:studio` | Drizzle Studio |
| `pnpm icons` | Regenerate PNG app icons from the SVG sources |
| `pnpm plaid:setup` | Prompt for Plaid credentials, verify them, write `.env.local` |
| `pnpm plaid:check` | Verify the credentials already in `.env.local` |
| `pnpm dev:seed` | Insert demo financial data for looking at the UI (dev only) |
| `pnpm dev:clear` | Remove all financial data, keeping users and passkeys |
| `pnpm dev:session` | Mint a session without a passkey, for desktop browsers (dev only) |

Tests run against their own database — `DATABASE_URL` with `_test` appended —
created and migrated automatically by `pnpm test`. They truncate between cases,
so this separation is what keeps `pnpm test` from deleting real financial
history. A guard in the test harness refuses to truncate any database whose name
does not end in `_test`, so a misconfiguration fails loudly instead of quietly.

## Architecture

```
src/
  app/            Routes. (app)/ is the authenticated shell; /setup and /unlock are not.
  components/     UI. Client components are the exception, not the default.
  db/             Drizzle schema, client, migration runner.
  lib/
    money.ts      Exact minor-unit arithmetic. The only place money is computed.
    crypto.ts     AES-256-GCM seal/open for secrets at rest.
    env.ts        Fail-fast environment validation.
    auth/         Passkeys, sessions, the idle lock.
    plaid/
      client.ts     Six endpoints, on fetch + zod. No SDK.
      normalize.ts  Plaid shapes → Slope records. The sign flip lives here.
      sync.ts       Linking and idempotent synchronization.
      token.ts      Sealing and opening access tokens.
drizzle/          Generated SQL migrations.
docs/             Verification runbooks.
tests/            Integration tests and structural boundary guards.
```

Business logic lives in `src/lib` as pure functions with no framework or
hosting coupling, so the deployment target stays replaceable.

## Security

- **Read-only.** Only Plaid products Slope actually needs. No payment
  initiation, no transfers, no account/routing numbers.
- **Passkeys.** WebAuthn with required user verification and discoverable
  credentials. The OS owns the biometric; Slope never draws a fake one.
- **Idle lock.** Five minutes without an authenticated request and the passkey
  is required again. Unlocking restamps the session rather than replacing it.
- **Sessions.** The cookie holds a random token; the database holds only its
  SHA-256, so a database dump cannot be replayed as a live session.
- **Encryption at rest.** Plaid tokens are sealed with AES-256-GCM, a fresh IV
  per operation, an AAD context binding, and a version prefix for key rotation.
- **The cache holds no financial data.** The service worker caches immutable
  build assets and icons. Never HTML, never RSC payloads, never `/api`. A test
  enforces this.
- **No client component can reach a server secret.** A test walks the import
  graph and fails if one ever does.

## Correctness

Financial software earns trust by being right, so the tests that matter are the
ones that catch a wrong number:

- Money is `bigint` minor units with an explicit currency. No floats, ever.
  `1.005` parses to `101`, not `100`.
- Splitting `$10.00` three ways yields `$3.34 / $3.33 / $3.33`, and the parts
  always sum back to the original — verified across many amounts and split counts.
- Adding USD to EUR throws rather than guessing a rate. An amount that arrives
  from Plaid with no currency is refused, not defaulted to USD.
- The idle lock is tested by injecting time, not by waiting.
- Plaid's sign convention is inverted exactly once, at the adapter boundary. A
  purchase Plaid reports as `+24.50` is stored as `-2450`.
- Syncing twice leaves the database identical to syncing once, including when a
  page is replayed and when a pending charge posts under a new id.

## License

Personal project. No license granted.
