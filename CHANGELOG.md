# Changelog

## 0.1.0 — 2026-12-26

### Added
- Complete domain types for products, orders, payments, ledger, referrals, moderation, delivery
- PostgreSQL schema and migration runner
- Product service (CRUD, search, moderation workflow, duplicate hash detection)
- Order + checkout service with payment initiation
- Mock and Paystack payment adapters with webhook verification
- Ledger service with sale/refund posting and seller earnings summary
- Secure download entitlement + expiring token flow
- Referral codes, attribution, reward posting, reversal
- Moderation reports, strikes, AI assist interfaces
- REST API routes for products, orders, entitlements, webhooks, earnings
- Auth middleware (JWT contract with main app)
- Unit tests for money arithmetic, crypto, mock payments
- Environment configuration, architecture and integration docs

### Known limitations
- Flutterwave and Stripe adapters are stubs (interface only)
- No live payment credentials; mock is default
- No real object-storage signed URL implementation (mock URLs)
- No frontend UI (API-only by design for Phase 1)
- Integration tests require a running PostgreSQL instance
- File scanning / virus scan is an interface placeholder only
