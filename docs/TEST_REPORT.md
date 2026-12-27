# Test report, 27 December 2026 (v0.7.0)

## Baseline before changes (commit 42beb78)
110/110 tests in 17 suites; build passed; `npm audit` 0 vulnerabilities; GitHub Actions run 52144491815 passed.

## After
| Check | Result |
|---|---|
| `npm test` | 151/151 tests, 19 suites |
| `npm run build` | passed |
| `npm audit` | 0 vulnerabilities |
| Lint | **not run**: the `lint` script exists but no linter is installed or configured |
| Migrations on an empty database | passed |
| Upgrade of a database filled by the 0.6.0 tests | passed: 12 download rights extended to 365 days, 2 excluded (details below) |
| Built app started with made-up staging settings | closed without password, `/health` open, opened with password |
| Built app with settings missing (staging, production) | refused to start |

## Upgrade of earlier purchases (migration 008)
Re-run on 27 December 2026: a new database was built and filled by the 110 tests of 0.6.0
(commit 42beb78), then migrated. This is made-up test data, not real customers.
A "download right" is one row in `download_entitlements`: one buyer, one product, one order.

| Orders with download rights | Orders | Download rights | Access before | After migration |
|---|---|---|---|---|
| Paid and confirmed (`fulfilled`) | 7 | 12 | 24 hours | **365 days from payment** (8760 hours) |
| Refunded (excluded) | 2 | 2 | 24 hours | not extended, and now revoked |
| **Total** | **9** | **14** | | |

Three more orders were still awaiting payment. They had no download rights and got none.
Unchanged: the number of rows in every table (apart from the one new migration record), order
statuses, and the ledger (40 entries, same sum). The new refunds table starts empty.

The automated test `purchases made before this version` separately checks that an unconfirmed
payment is not extended, a refunded order is revoked, and running the statements twice is safe.

New tests: `integration/entitlements.test.ts` (20) and `integration/staging.test.ts` (21).
No earlier test was removed or changed.

## Not tested
Real Paystack, real R2, any host, a real Android phone, load, screen reader, penetration testing.
Paystack replies in tests are simulated in the documented shape.

## Run again
    npm ci && npm run migrate && npm test && npm run build && npm audit
