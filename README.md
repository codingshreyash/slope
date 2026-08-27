# Slope

A self-hosted personal financial health dashboard. Net worth, investment
performance, cash flow, and subscriptions — for one person, on their own
infrastructure, with their own Plaid credentials.

Slope is read-only. It cannot move money, and it is not built to.

**Status: Phase 0 (foundation) complete.** Authentication, the database layer,
the money primitives, and the PWA shell are in place. No financial data yet —
Plaid integration is Phase 1. See [tasks/todo.md](tasks/todo.md) for the plan
and [tasks/spec.md](tasks/spec.md) for the product specification.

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
| `pnpm db:studio` | Drizzle Studio |
| `pnpm icons` | Regenerate PNG app icons from the SVG sources |

Tests talk to the database in `.env.local`. Run them against a scratch database,
not one holding real financial history — `resetDatabase()` truncates.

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
drizzle/          Generated SQL migrations.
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
- Adding USD to EUR throws rather than guessing a rate.
- The idle lock is tested by injecting time, not by waiting.

## License

Personal project. No license granted.
