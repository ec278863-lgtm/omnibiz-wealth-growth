# Integration guide for main OMNIBIZ (Claude)

## What this module provides

REST API under `/api/v1/*` plus `/webhooks/:provider` and `/health`.

## Shared services the main app MUST supply

1. **Authentication** — issue JWTs this module can verify (see Auth contract).
2. **User profiles** — seller display names, avatars (optional enrichment).
3. **Notifications** — email/push on purchase, payout, moderation (call main app webhook or queue).
4. **KYC status** — optional gate for high-value sellers (`kycStatus` claim).
5. **Analytics** — optional event forwarding.

## Environment variables Claude must configure

See `.env.example`. Critical:

- `DATABASE_URL`
- `JWT_SECRET` (must match main app signing secret or a dedicated module secret)
- `JWT_ISSUER`, `JWT_AUDIENCE`
- Payment keys only when going live: `PAYSTACK_*`, etc.
- `DOWNLOAD_TOKEN_SECRET`
- `PLATFORM_COMMISSION_BPS` (default 1200 = 12%)

## Mounting options

**Option A — reverse proxy path**

```
/wealth/*  →  wealth-growth service :3100
```

**Option B — monorepo import**

Import `app` from this package and mount:

```ts
import wealthApp from '@omnibiz/wealth-growth';
mainApp.use('/api/wealth', wealthApp);
```

## Database

Run migrations against a dedicated schema or database:

```bash
npm run migrate
```

Do not share product tables with other modules without an explicit migration plan.

## Webhook URLs to register with providers

- Paystack: `https://<host>/webhooks/paystack`
- Flutterwave: `https://<host>/webhooks/flutterwave`
- Stripe: `https://<host>/webhooks/stripe`

## Feature flags

`ENABLE_REFERRALS`, `ENABLE_AFFILIATES`, `ENABLE_AI_ASSIST` in env.

## What NOT to do

- Do not implement a pooled wallet or delayed escrow without legal review and provider support.
- Do not hard-code Ghana as the only country.
- Do not skip webhook signature verification.
- Do not use floating-point for money.
