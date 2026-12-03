# ShopForge API

Base URL: `http://localhost:5000/api`. Send the login token as `Authorization: Bearer <token>`.
Errors are always `{ "message": "..." }`.

## Auth
| Method | Path | Notes |
|---|---|---|
| POST | `/auth/register` | `{ name, email, password (8+) }` → user + token |
| POST | `/auth/login` | `{ email, password }` |
| PUT | `/auth/profile` | change name / password (needs current password) |
| POST | `/auth/forgot-password`, `/auth/reset-password/:token` | email reset link |

## Products
| Method | Path | Notes |
|---|---|---|
| GET | `/products` | `search, category, minPrice, maxPrice, sort, page, limit, featured=true` |
| GET | `/products/featured?limit=8` | flagged in-stock products, best rated fill the gap |
| GET | `/products/categories` | `[{ name, count }]` |
| GET | `/products/:id`, `/products/:id/recommendations` | |
| POST / PUT / DELETE | `/products`, `/products/:id` | admin |
| PUT | `/products/:id/featured` | admin. `{ featured: true|false }`, or no body to toggle |
| GET / POST | `/products/:id/reviews` | one review per user (comment is cleaned) |
| DELETE | `/reviews/:id` | own review (admin: any) |

## Orders
Every order in a response includes `actions` (what the current user may do next).

| Method | Path | Who | Notes |
|---|---|---|---|
| POST | `/orders` | customer | `{ items:[{productId,quantity}], shippingAddress, paymentMethod: cod|online, couponCode }`. Header `Idempotency-Key` (8-100 chars: letters, digits, `- _ . :`) makes retries safe |
| GET | `/orders/myorders` | customer | |
| GET | `/orders/:id` | owner / admin | invoice data |
| GET | `/orders/:id/pay`, POST `/orders/:id/verify` | owner | resume / confirm a Razorpay payment |
| PUT | `/orders/:id/cancel` | owner | only `pending` / `paid`; refunds a paid order |
| POST | `/orders/:id/return` | owner | `{ reason, comment }`. Reasons: `damaged, wrong_item, not_as_described, quality, size_fit, changed_mind, other` |
| GET | `/orders?status=` | admin | |
| PUT | `/orders/:id/status` | admin | `shipped`, `delivered` or `cancelled`, only forward |
| PUT | `/orders/:id/return` | admin | `{ action: approve|reject, adminNote, refundAmount? }` |
| POST | `/orders/:id/refund` | admin | retry a `failed` refund, or mark a `manual` one paid |
| GET | `/orders/stats` | admin | revenue (after refunds), pending, returnsPending, refundedTotal, featured … |

Status codes you will see on orders: `200` replayed order, `201` created, `400` rule broken, `404` not yours / not found,
`409` someone updated it a moment ago, `422` idempotency key reused for a different order, `502` payment service down.

## Payments webhook
`POST /api/payments/webhook` (Razorpay -> server, no login). Verified with `X-Razorpay-Signature` = HMAC-SHA256 of the raw body using `RAZORPAY_WEBHOOK_SECRET`
(`400` bad signature, `503` secret not set). Handles `payment.captured` / `order.paid`: a pending order becomes **paid** even if the browser never called `/verify`;
a payment that lands on an already-cancelled order is **refunded in full**. Safe to receive twice. Non-2xx answers make Razorpay retry.

## Other
`GET /api/config` (payment mode, shipping rules, `returnWindowDays`), `GET /health`, coupons under `/coupons` (`POST /coupons/validate` previews a code; list / create / edit / delete are admin),
wishlist under `/wishlist`, admin image upload `POST /uploads`.
