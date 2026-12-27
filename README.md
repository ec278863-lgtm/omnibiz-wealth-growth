# OMNIBIZ Wealth & Growth Module v0.1.0

Standalone, production-oriented digital products marketplace module for the OMNIBIZ platform.

**Status:** Phase 1 complete for core domain, payments interfaces, ledger, delivery, referrals, moderation and AI interfaces. Payment provider live credentials are **not** bundled; mock adapter is fully functional for tests.

## Features (Phase 1)

| Area | Status |
|------|--------|
| Digital product CRUD, status workflow, search | Complete |
| Storefront data model | Schema ready |
| Integer minor-unit pricing & commission | Complete + tested |
| Orders, checkout, payment initiation | Complete (mock + Paystack adapter) |
| Webhook signature verification & idempotency | Complete |
| Ledger / earnings accounting (not a wallet) | Complete |
| Secure download entitlements & tokens | Complete |
| Referral codes, attribution, rewards, clawback | Complete |
| Product reporting & moderation queue | Complete |
| AI draft & moderation assist interfaces | Complete (mock) |
| Paystack / Flutterwave / Stripe adapters | Interface + Paystack implementation (unverified live) |
| Unit tests (money, crypto, mock payments) | Complete |

## Stack

- TypeScript + Node.js 18+
- Express REST API
- PostgreSQL
- Zod validation
- Jest tests

## Quick start

```bash
cp .env.example .env
# Edit DATABASE_URL and JWT_SECRET at minimum

npm install
# Ensure PostgreSQL is running and database exists
npm run migrate
npm run test
npm run dev
```

Health check: `GET http://localhost:3100/health`

## Security notes

- All money is integer minor units — no floating point.
- Webhooks require signature verification before state changes.
- Download tokens are hashed at rest; signed storage URLs do not expose credentials.
- Module does **not** hold customer funds; settlement is via licensed payment providers.
- Main OMNIBIZ app owns auth, profiles, notifications, KYC.

## Integration with main OMNIBIZ

See `docs/INTEGRATION.md` for the exact contract Claude should use.

## Licence

UNLICENSED — proprietary OMNIBIZ module.

## Status on 27 December 2026 (v0.3.0)

Tested against PostgreSQL 16 with mock payments: create, review, approve, checkout, webhook, delivery, seller earnings. Break-even calculator: open `public/breakeven.html`.

Not working or not built: real Paystack test, file upload and storage (download links are mock), refunds, referral/affiliate and moderation routes, referral rewards on sales, analytics, CRO checklist, ad angles, content generator, UGC campaigns, real AI. Paystack payments collect into one account; seller payouts are not implemented. Not connected to any main OMNIBIZ app.

Do not take real money with this version.

Bundles (API only, under `/api/v1/bundles`): multi-product bundles with moderation, quantity discounts, free gifts over a spending threshold, and a profit check. Bundles and gifts cover digital products only, so there is no stock count.

## Web app (v0.3.0)

The server serves a phone-first web app at `/`: store with search and filters, product, bundle and shop pages, purchases and a seller dashboard. Paystack accepts `sk_test_` keys only.

Try the demo (needs Docker; in GitHub Codespaces run `npm run demo`, then open the forwarded port 3100 and keep it private). The demo sign-in exists only when `NODE_ENV` is development or test and `ALLOW_MOCK_PAYMENTS=true`. Never enable it on a public server.

Missing: ratings and reviews.

## Accounts (v0.4.0)

Email and password accounts with server-side sessions (HttpOnly cookie), one-time recovery codes, and buyer, seller and moderator roles. Make someone a moderator on the server: `npm run grant-moderator -- person@example.com`. Changing requests made with the cookie must send `X-Requested-With: omnibiz`.

Not built: email verification and email reset (no email service), two-factor sign-in, account deletion, link to a main OMNIBIZ app. A security review is needed before public use.

## Files (v0.5.0)

Sellers upload files; they stay in quarantine until a moderator approves them (`#/moderate`). Storage is local disk for development and testing; `STORAGE_PROVIDER=r2` selects Cloudflare R2, which has not been tried against a real account. **Manual review is not antivirus scanning.** See `docs/UPLOADS.md`.

Next task: an independent security review and a private test deployment.
