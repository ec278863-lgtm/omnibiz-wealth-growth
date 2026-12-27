# Security review notes (v0.1.0)

## Implemented

- JWT auth contract with role checks
- Seller ownership checks on product mutations
- Zod input validation on key routes
- Parameterized SQL (pg) — no string concatenation of user input
- Rate limiting (express-rate-limit)
- Helmet headers
- Webhook HMAC verification (Paystack + mock)
- Idempotent webhook event store
- Transactional order+payment+ledger updates
- Download tokens hashed at rest; single-use style clear of hash after redeem
- Integer-only money math
- Secrets via environment variables only

## Not yet production-hardened

- Full CORS allowlist (currently permissive for dev)
- Real virus/malware scanning of uploads (interface only)
- Watermarking (feature flag off)
- Flutterwave/Stripe live signature paths
- Penetration test / load test
- Field-level encryption for sensitive metadata

## Explicit non-goals

- Holding customer or seller balances as spendable stored value
- Informal escrow without provider + legal support
