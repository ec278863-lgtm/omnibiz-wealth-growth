# Security (v0.6.0)

Internal review by the developer assistant on 27 December 2026. It is **not** an independent audit.
Payments are test mode only and nothing is deployed.

## In place
- Passwords hashed with scrypt; server-side sessions; HttpOnly cookie; custom header against CSRF
- Sign-in lock that holds under simultaneous guesses; per-address attempt limit
- Ownership and role checks on every write; moderators cannot approve their own items
- Uploads quarantined until a moderator approves; content, name and archive-structure checks
- Private storage; signed links of 60 seconds (never more than 5 minutes)
- Webhook signatures (Paystack); unsigned mock webhooks only in automated tests
- Only unpaid orders can become paid
- Database and internal error details are not sent to callers
- `npm audit` runs in CI

## Before any deployment
- Run with `NODE_ENV=production` or add a proper staging mode. `development` turns on demo sign-in,
  self-service test payment and cookies without the `Secure` flag.
- Set `TRUST_PROXY` to match the host, or all visitors share one rate limit.
- Set `DATABASE_URL`; use HTTPS only.

## Known risks, not fixed
| Risk | Note |
|---|---|
| No virus scanning | Manual review is not antivirus. PDF scripts inside compressed objects and content nested inside files are not seen. |
| No refund or chargeback handling | A refund at the provider does not remove download access. |
| Email not verified; no 2FA or email reset | Registration reveals whether an email is taken. |
| Anyone can lock an account for 15 minutes | Trade-off of locking after 5 wrong passwords. |
| Rate and upload limits are held in memory | Per server instance, reset on restart. |
| Cover images are outside links | Can change after approval and show the host the visitor's address. |
| Suspending a product keeps earlier buyers' access | Reject the file to stop downloads. |
| Payment messages are stored whole | They contain buyer details; no retention rule yet. |
| Payment `callbackUrl` is not restricted | Buyer chooses it for their own order. |
| Uploads held in memory | Capped at 2 per seller and 6 in total. |

## For an independent reviewer
1. Sign-in, session and recovery design (`services/auth`, `api/middleware/auth.ts`)
2. File checks against crafted ZIP, PDF and Office files (`services/files/inspect.ts`)
3. Real Paystack test-mode webhooks, refunds and reconciliation
4. A real R2 bucket: privacy settings, key permissions, signed links
5. Hosting set-up: HTTPS, proxy, secrets, database access, backups
6. Penetration and load testing of the deployed copy
7. Legal review before holding or paying out any money

## Explicit non-goals
- Holding customer or seller balances as spendable stored value
- Informal escrow without provider and legal support
