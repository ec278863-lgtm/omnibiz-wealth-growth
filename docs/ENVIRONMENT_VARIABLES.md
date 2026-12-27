# Settings

`NODE_ENV` must be `development`, `test`, `staging` or `production`. Unset means production.
Any other value stops the app.

## Matrix
| | Development | Staging | Production |
|---|---|---|---|
| Demo sign-in, self "test payment" | If `ALLOW_MOCK_PAYMENTS=true` | Off; setting it stops the start | Off; setting it stops the start |
| Unsigned mock webhooks | Off (automated tests only) | Off | Off |
| Cookies marked Secure | No | Yes | Yes |
| Site password | No | Required | No |
| Database | Local default allowed | Own, name contains `staging`, `sslmode=require` | Own, name without `staging`, `sslmode=require` |
| File storage | `local` | `r2`, bucket contains `staging` | `r2`, bucket without `staging` |
| `PUBLIC_URL` (https) | Optional | Required | Required |
| `TRUST_PROXY` | 0 | 1 or more | 1 or more |
| Payment keys | Test only | Test only | Test only (live not supported yet) |

## Staging
| Name | Value | Secret |
|---|---|---|
| `NODE_ENV` | `staging` | |
| `DATABASE_URL` | staging database address containing `sslmode=require` | yes |
| `PUBLIC_URL` | `https://...` of the staging site, no path | |
| `TRUST_PROXY` | `1` | |
| `STAGING_ACCESS_PASSWORD` | 16+ random characters | yes |
| `STORAGE_PROVIDER` | `r2` | |
| `R2_ACCOUNT_ID` | your Cloudflare account ID, not a name and not a web address, e.g. `0123456789abcdef0123456789abcdef` (made up) | |
| `R2_BUCKET` | the name of the private bucket, e.g. `omnibiz-staging-files`; it must contain `staging` | |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | token limited to that bucket | yes |
| `PAYSTACK_SECRET_KEY` | optional, `sk_test_...` | yes |
| `PAYSTACK_WEBHOOK_SECRET` | optional, `whsec_...` | yes |

## Optional everywhere
`PORT` (set by most hosts), `LOG_LEVEL`, `CORS_ORIGINS` (normally empty), `DOWNLOAD_ACCESS_DAYS` (365),
`DEFAULT_DOWNLOAD_LIMIT` (5), `SIGNED_URL_TTL_SECONDS` (60), `DOWNLOAD_TOKEN_TTL_SECONDS` (3600),
`MAX_UPLOAD_MB` (25), `ALLOWED_UPLOAD_TYPES`, `MAX_PENDING_UPLOADS` (20), `SESSION_MAX_HOURS` (168),
`SESSION_IDLE_HOURS` (24), `AUTH_ATTEMPTS_PER_15_MIN` (10), `RATE_LIMIT_MAX` (100),
`PLATFORM_COMMISSION_BPS` (1200), `EXTERNAL_JWT` with `JWT_SECRET` (32+ characters), `JWT_ISSUER`, `JWT_AUDIENCE`.

Never put real values in the code, git, screenshots or chat messages.
