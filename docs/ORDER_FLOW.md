# How orders work in ShopForge

All order rules live in one file: `backend/utils/orderRules.js`. The API attaches an `actions` object to every
order it returns, so the website only shows buttons the server allows (it never copies the rules).

## Status flow

```
pending ──► paid ──► shipped ──► delivered ──► return_requested ──► returned
   │         │                       ▲               │
   └─────────┴──► cancelled          └───────────────┘  (return rejected: back to "delivered")
```

| Payment | How the order moves |
|---|---|
| **Cash on Delivery** | `pending` → `shipped` → `delivered`. Cash is collected on delivery, which also marks it paid. |
| **Online (Razorpay)** | `pending` = payment not done yet. It becomes `paid` only after the payment signature is verified. An unpaid order is auto-cancelled after 30 minutes and its stock is released. |
| **Online (demo, no keys)** | Marked `paid` straight away with a `DEMO-` id. No real money moves. |

Rules the server enforces:
- Admin can only go **forward**: pending → shipped → delivered. No skipping, no going back.
- An admin cannot flip an order to `paid` or `returned` by hand. Payment, returns and refunds have their own endpoints, so money never moves by a status change.
- The customer can cancel only while the order is `pending` or `paid` (before shipping).
- Cancelling puts stock and the coupon use back. Two cancel clicks at the same moment still restore stock **once**.

## Returns and refunds

1. Customer: **Return order** (only `delivered`, inside the window, one request per order, with a reason).
   Window = `RETURN_WINDOW_DAYS` (default 7) counted from the delivery time. `0` turns returns off.
2. Admin: **Review return**.
   - **Reject** needs a note for the customer. The order goes back to `delivered` and cannot be re-requested.
   - **Approve** puts stock back and starts the refund. Default refund = order total minus the delivery charge; the admin can type a different amount (never above the order total).
3. The refund:

| Order was paid by | What happens |
|---|---|
| Razorpay | Refunded through the Razorpay API. |
| Demo online payment | Marked refunded (demo). |
| Cash on Delivery | Status `manual`: the store pays the customer by hand, then the admin clicks **Mark refund paid**. |

The order becomes `returned` only after the refund really went through (or a manual payout is recorded).
If Razorpay is down, the refund is saved as `failed` and the admin sees **Retry refund**.

### Why a refund can never happen twice
- Only one refund can ever be created per order (the database claims the slot atomically).
- Razorpay refunds send `X-Refund-Idempotency: rf_<orderId>_<paise>`, the same key on every retry.
- Approving a return twice at the same moment: only one click wins, the other gets a "just updated" message.

## Idempotent checkout (no double orders)

The website sends one `Idempotency-Key` header per checkout attempt. If the network drops and the customer taps
**Place order** again, the same key is sent and the server returns the order it already created
(`200`, `idempotentReplay: true`) instead of making a second one.

- Same key + same cart/address/payment/coupon → same order. Stock and coupon are used once.
- Same key + a different order → `422`.
- Five identical requests at the same instant still create exactly one order (unique database index).
- No header → the request works as before, with no de-duplication.

## Featured products

Admins flag products with the ★ button (or the checkbox in the product form). The homepage "Featured for you"
section shows flagged, in-stock products first and fills any gap with the best rated ones.
`npm run seed` auto-features the top rated / most discounted products (max 3 per category).

## Input cleaning

Everything customers or admins type (names, addresses, reviews, return comments, product text) is stored as clean
plain text: HTML tags and scripts, invisible/direction-override characters and control characters are removed.
Request bodies and query strings drop MongoDB operators (`$gt`, `$ne`, dotted keys, `__proto__`), which stops
NoSQL injection. Image links must be your own `/images/...` / uploaded paths or `http(s)` links; `javascript:` and
`data:` links are refused. Code: `backend/utils/sanitize.js`.
