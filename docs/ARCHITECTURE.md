# Architecture — OMNIBIZ Wealth & Growth v0.1.0

## Principles

1. **Independent module** — can run and be tested without the main app (uses JWT contract).
2. **No informal wallet** — ledger is accounting only; money movement via licensed PSPs.
3. **Integer money** — all amounts in minor units; BigInt-safe commission math.
4. **Provider adapters** — Paystack / Flutterwave / Stripe behind a common interface.
5. **Idempotent webhooks** — event store prevents double processing.
6. **Secure delivery** — entitlements + hashed tokens + signed URL interface.

## Package layout

```
src/
  config/          # env-based configuration
  types/           # domain types
  domain/          # (reserved)
  db/              # client, migrations, schema SQL
  utils/           # money, crypto, logger
  adapters/
    payments/      # mock, paystack, (flutterwave/stripe stubs)
    storage/       # signed URL interface (mock)
    ai/            # AI provider interface
  services/
    products/
    orders/
    payments/      # (orchestration lives in orders + webhooks)
    ledger/
    delivery/
    referrals/
    moderation/
    ai/
    storefront/
  api/
    middleware/    # auth, errors, rate limit
    routes/        # products, orders, webhooks
  tests/
    unit/
    integration/
    security/
```

## Financial flow

```
Buyer checkout → Order (awaiting_payment) + Payment (initiated)
             → Provider redirect / authorization URL
             → Provider webhook (signature verified)
             → Payment success + Order paid
             → Ledger entries (commission, seller net, GMV)
             → Download entitlement created
             → Order fulfilled
```

Settlement of seller funds is performed by the payment provider (subaccounts / split payments where supported). The ledger records expected net earnings for dashboards and reconciliation only.

## Auth contract

Main app issues JWTs with:

- `sub` / `userId`
- `roles[]` (user, seller, admin, moderator)
- optional: `email`, `kycStatus`, `country`

This module verifies with shared `JWT_SECRET`, `issuer`, `audience`.

## Extension points (Phase 2)

- Memberships / newsletters
- Micro-consulting
- B2B quote matching
- Additional AI providers via `setAIProvider`
