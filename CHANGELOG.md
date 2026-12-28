# Changelog

## Unreleased
### Added
- Backblaze B2 as a second file storage provider (`STORAGE_PROVIDER=b2`, `B2_*` settings). Not yet
  tried against a real bucket. R2 behaves as before.

## 0.7.0 — 2026-12-27 (staging preparation)

### Changed
- Buyers keep download access for 365 days from payment (was 24 hours); migration 008 repairs earlier purchases
- A refund (full or partial) or chargeback revokes access; refunds under way and disputes hold it
- `NODE_ENV` accepts only four values

### Added
- Staging mode: site password, required settings, no demo or fake payments, STAGING banner
- Compensating ledger entries for refunds and chargebacks; `start:migrated` and `migrate:built` scripts

### Fixed
- Paystack signatures were checked with SHA256; Paystack uses SHA512, so every real message would have been refused
- Success messages are now confirmed with Paystack before access is granted
- Separate Paystack refunds could be mistaken for duplicates
- Running ledger balances could be wrong when sales happened together
- Password-change guesses did not count toward the account lock
- The built app could not run migrations (database files were not copied)
- Processing fee estimate now uses whole-number arithmetic

## 0.6.0 — 2026-12-27 (security pass)

### Fixed
- Dependencies: Zod 3.25.76 to 4.6.7; `uuid` removed (Node's own `randomUUID`); unused `multer` and `dayjs` removed
- Sign-in lock could be cleared by simultaneous guesses
- Seller could lift a suspension by deleting the file; could edit a product during review
- Currency-only edits skipped checks
- Main-app tokens without an expiry were accepted; demo sessions outlived demo mode
- Archive and PDF checks could be bypassed
- Local links could be forged with a secret written in the code; no upper limit on link lifetime
- A repeat payment message could revive a refunded order
- Sales failed once totals passed 2,147,483,647 minor units (migration 007)
- Database error text was sent to callers; very large lists produced very large errors
- Review-queue limit could be raced; no limit on simultaneous uploads

### Changed
- JSON request limit 200 KB; highest price 200,000,000 minor units
- `DATABASE_URL` is required outside development and test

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

## 0.1.1 - 2026-12-27
- Fixed: paid orders failed in the ledger; unsigned mock webhooks could mark orders paid; no amount check on webhooks; sellers could attach others' files; unapproved products were public; download tokens never expired; ledger writes were outside the order transaction; invalid Paystack reference format; wrong seller earnings totals.
- Added: break-even calculator, database migration 002, integration tests, GitHub Actions workflow.

## 0.2.0 - 2026-12-27
- Added: bundles with gift items, quantity discounts, spend-threshold free gifts, bundle profit check, migration 003, tests.
- Changed: checkout accepts `bundleId` or `productId`; orders can have several items.
- Fixed: the processing fee would have been recorded once per order line.

## 0.3.0 - 2026-12-27
- Added: mobile web app, shop profiles, categories (migration 004), search filters and sorting, public bundle list, product image links and benefits, demo mode with fictional data, browser tests.
- Changed: live Paystack keys are refused.
- Fixed: invalid search limits caused server errors.

## 0.4.0 - 2026-12-27
- Added: registration, sign-in, sign-out, sessions, recovery codes, password change, roles, moderator grant script, demo account separation, migration 005, upload design.
- Changed: seller endpoints need the seller role; downloads need the signed-in buyer; tokens from another app are off unless EXTERNAL_JWT=true.
- Fixed: any website could make signed-in requests (open CORS); moderators could approve their own listings.

## 0.5.0 - 2026-12-27
- Added: file uploads with quarantine and moderator approval, local and R2 storage adapters, 60-second signed downloads, file history, upload and moderation screens, migration 006.
- Changed: the old endpoint that trusted seller-supplied file details is removed; products need an approved file to be sold; previously approved products without one return to review.
