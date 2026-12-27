# API Reference (v0.1.0)

Base path: `/api/v1`

Auth: `Authorization: Bearer <JWT>` unless noted.

## Products

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST | /products | seller | Create product (draft) |
| GET | /products/search | public | Search approved products |
| GET | /products/:id | public* | Get product |
| PATCH | /products/:id | owner | Update product |
| POST | /products/:id/submit | owner | Submit for review |
| POST | /products/:id/file | owner | Attach file metadata + hash |
| GET | /products/seller/me | seller | List my products |
| POST | /products/:id/moderate | admin/mod | Approve/reject/suspend |
| POST | /products/ai/draft | seller | AI description assist |

## Orders & delivery

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST | /orders/checkout | buyer | Create order + initiate payment |
| GET | /orders/me | buyer | Purchase history |
| GET | /orders/:id | buyer/admin | Order detail |
| GET | /orders/entitlements/me | buyer | My download entitlements |
| POST | /orders/entitlements/:id/token | buyer | Issue download token |
| POST | /orders/download/redeem | public | Redeem token → signed URL |
| GET | /orders/earnings/me | seller | Earnings summary + ledger |

## Webhooks

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST | /webhooks/:provider | signature | Payment provider events |

## Health

`GET /health` — module status and configured payment adapters.
