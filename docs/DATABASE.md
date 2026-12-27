# Database documentation

PostgreSQL schema version `001_initial`.

## Core tables

- `products` — digital goods; status workflow; SHA-256 file hash
- `storefronts` — seller public pages
- `orders` / `order_items` — purchase records
- `payments` — provider references, idempotency keys
- `webhook_events` — duplicate protection
- `ledger_entries` — signed amounts, running balance per account
- `download_entitlements` — limits, token hash, revocation
- `referral_codes` / `referral_attributions`
- `moderation_reports` / `seller_strikes`
- `refund_requests` / `disputes`
- `audit_logs`
- `categories`
- `schema_migrations`

All monetary columns are `INTEGER` (minor units).

## Migration

```bash
npm run migrate
```

SQL source: `src/db/schema/001_initial.sql`
