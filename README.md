# Slope

Slope is a self-hosted, single-user, read-only financial health dashboard.
It connects to your banks and brokerages through Plaid.
It stores all data in your own Postgres database.
Slope cannot move money.

## Features

- **Net Worth**: Slope sums every account balance daily. It groups accounts so the total matches the rows below. It shows only days where every account balance is known.
- **Portfolio**: Slope calculates Time-Weighted Return (TWR) and Money-Weighted Return (XIRR). It separates market gains from deposits and compares performance against the S&P 500.
- **Cash Flow**: Slope tracks monthly income and spending by category. It matches transfers between your own accounts so they net to zero.
- **Subscriptions**: Slope detects recurring charges from payment regularity.
- **Multi-signal Swipe Triage**: Slope groups transactions that need review, such as large shared dinners, potential transfers, and recurring charges. You can swipe or use keyboard shortcuts to classify them.
- **Passkey Auth**: Slope protects your data with WebAuthn passkeys and an idle session lock.

## Prerequisites

Install these tools before you start:

- Node.js 22
- pnpm 10
- Postgres 16 (or Docker to run the local database)
- Plaid developer keys (`PLAID_CLIENT_ID` and `PLAID_SECRET`)

## Quick Start

1. Clone the repository and open the folder:

   ```bash
   git clone <repository-url>
   cd slope
   ```

2. Install the dependencies:

   ```bash
   pnpm install
   ```

3. Copy the example environment file:

   ```bash
   cp .env.example .env.local
   ```

4. Generate a 32-byte base64 key for `SLOPE_ENCRYPTION_KEY`:

   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```

5. Open `.env.local` and set `SLOPE_ENCRYPTION_KEY`, `DATABASE_URL`, `PLAID_CLIENT_ID`, `PLAID_SECRET`, and `CRON_SECRET`.

6. Start Postgres if you use Docker:

   ```bash
   docker compose up -d db
   ```

7. Run the database migrations:

   ```bash
   pnpm db:migrate
   ```

8. Start the development server:

   ```bash
   pnpm dev
   ```

9. Open `http://localhost:3000/setup` in your browser to create your passkey.

If you do not have Plaid keys yet, run `pnpm dev:seed` to load demo data.

## Testing

Run type checks, lint checks, and the test suite with this command:

```bash
pnpm typecheck && pnpm lint && pnpm test
```

The test runner creates and migrates a separate test database automatically.

## Deploying to Vercel

Slope runs on Vercel with a managed Postgres database such as Neon.
Read [docs/deploy.md](docs/deploy.md) for the full deployment steps.

Set the same `SLOPE_ENCRYPTION_KEY` in Vercel that you used locally if you migrate an existing database.
Set `SLOPE_ORIGIN` and `SLOPE_RP_ID` to match your production domain.

## Contributing

1. Read [docs/engineering-principles.md](docs/engineering-principles.md) and [docs/threat-model.md](docs/threat-model.md) before you make changes.
2. Keep financial calculations as pure functions in `src/lib/`.
3. Write tests for correctness rules before you change the UI.
4. Run `pnpm typecheck && pnpm lint && pnpm test` before you open a pull request.
