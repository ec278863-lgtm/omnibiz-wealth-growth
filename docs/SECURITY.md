# Security (v0.7.0)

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

## Added in 0.7.0
- Staging mode behind a site password, with required settings and no demo or fake payments
- Server-side confirmation with Paystack before granting access; correct SHA512 signatures
- Refund, dispute and chargeback handling; 365-day access
- Password-change guesses count toward the account lock
- Once deployed, the payment page can only return buyers to this site

## Open risks
| Risk | Note |
|---|---|
| **No virus scanning** | Manual review is not antivirus. Compressed PDF objects and nested content are not inspected. |
| **No email verification** | Also no email password reset. Registration reveals whether an email is taken. |
| **No two-step sign-in** | |
| **Paystack not verified** | Built from the documentation; tests simulate Paystack's replies. |
| **R2 not verified** | No real bucket has been used. Privacy depends on the bucket and token settings. |
| **B2 not verified** | No real bucket has been used. Tests simulate Backblaze's replies. |
| **Hosting not verified** | Proxy depth, HTTPS, logs and database access need checking on the real host. |
| **No penetration test** | An independent one is required. |
| Shared staging password | One password for all testers; change it when someone leaves. |
| Staging and production separation | Names are checked by the app; the providers' permissions must enforce it. |
| Account lockout | Anyone can lock an account for 15 minutes with 5 wrong passwords. |
| Limits held in memory | Per instance, reset on restart. |
| Cover images are outside links | Can change after approval and show the host the visitor's address. |
| Suspending a product keeps earlier buyers' access | Reject the file to stop downloads. |
| Issued links | Stay usable for up to 60 seconds after a refund. |
| Payment messages stored whole | Contain buyer details; no retention rule yet. |

## For an independent reviewer
1. Sign-in, session and recovery design (`services/auth`, `api/middleware/auth.ts`)
2. File checks against crafted ZIP, PDF and Office files (`services/files/inspect.ts`)
3. Real Paystack test-mode webhooks, refunds and reconciliation
4. A real R2 or B2 bucket: privacy settings, key permissions, signed links
5. Hosting set-up: HTTPS, proxy, secrets, database access, backups
6. Penetration and load testing of the deployed copy
7. Legal review before holding or paying out any money

## Explicit non-goals
- Holding customer or seller balances as spendable stored value
- Informal escrow without provider and legal support
