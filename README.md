# OMNIBIZ Wealth & Growth (v0.7.0)

Digital-product store module for OMNIBIZ: sellers, moderated uploads, bundles, checkout,
one-year downloads and an earnings ledger.

**Payments are test mode only. Nothing is deployed. It is not production-ready.**

## What works
- Mobile web app: store, product, bundle, shop, account, purchases, selling, moderation
- Own accounts and sessions; optional tokens from the main OMNIBIZ app
- File upload with quarantine and moderator approval (local, Cloudflare R2 or Backblaze B2)
- Mock payments in development; Paystack adapter for test keys (not yet tried against Paystack)
- Refund, dispute and chargeback messages; compensating ledger entries
- Break-even calculator

## Not built
Referral and affiliate routes (only internal code), UGC campaigns, analytics, AI generators
(the draft helper is a mock), ratings and reviews, payouts, Flutterwave and Stripe adapters.

## Run and test
Needs Node 22 and PostgreSQL 16.

    cp .env.example .env
    npm ci
    npm run migrate
    npm test          # all tests (needs the database)
    npm run build
    npm audit

`npm run demo` starts a demo store with Docker (for example in GitHub Codespaces); this script
has not been tested there.

## Documents
| File | About |
|---|---|
| [docs/STAGING.md](docs/STAGING.md) | Private test copy, step by step from a phone |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Build, start, check and roll back |
| [docs/ENVIRONMENT_VARIABLES.md](docs/ENVIRONMENT_VARIABLES.md) | Every setting, per environment |
| [docs/PAYMENTS.md](docs/PAYMENTS.md) | Paystack, refunds, disputes, ledger |
| [docs/DOWNLOAD_ENTITLEMENTS.md](docs/DOWNLOAD_ENTITLEMENTS.md) | The 365-day rule |
| [docs/SECURITY.md](docs/SECURITY.md) | Protections and open risks |
| [docs/TEST_REPORT.md](docs/TEST_REPORT.md) | What was tested, and what was not |
| [docs/UPLOADS.md](docs/UPLOADS.md), [API](docs/API.md), [Database](docs/DATABASE.md), [Integration](docs/INTEGRATION.md) | Details |
