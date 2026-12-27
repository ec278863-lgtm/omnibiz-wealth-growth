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

## Bundles (`/api/v1/bundles`)
- `POST /` {title, priceMinor, items: [{productId, isGift?}]} (seller; starts pending review)
- `GET /mine`, `GET /:id` (public when available), `POST /:id/archive`
- `POST /:id/moderate` {decision: approve|reject} (moderator)
- `GET /:id/profit?otherCostMinor=&refundBps=` (owner)
- `PUT|GET /tiers/:productId` {tiers: [{minQuantity, discountBps}]}
- `POST /gift-offers` {giftProductId, thresholdMinor}, `GET /gift-offers/:sellerId`, `DELETE /gift-offers/:id`
- Checkout: `POST /api/v1/orders/checkout` takes `bundleId` instead of `productId`.

## Accounts (`/api/v1/auth`)
`POST /register` {email, password, seller?}, `POST /login`, `POST /logout`, `GET /me`, `POST /recover` {email, code, newPassword}, `POST /password` {currentPassword, newPassword}, `POST /become-seller`
