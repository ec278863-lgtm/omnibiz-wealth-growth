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
| Upgrade of a database filled by the 0.6.0 tests | passed: row counts and ledger sum unchanged; 12 short purchases became 0 |
| Built app started with made-up staging settings | closed without password, `/health` open, opened with password |
| Built app with settings missing (staging, production) | refused to start |

New tests: `integration/entitlements.test.ts` (20) and `integration/staging.test.ts` (21).
No earlier test was removed or changed.

## Not tested
Real Paystack, real R2, any host, a real Android phone, load, screen reader, penetration testing.
Paystack replies in tests are simulated in the documented shape.

## Run again
    npm ci && npm run migrate && npm test && npm run build && npm audit
