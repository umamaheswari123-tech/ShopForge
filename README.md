# ShopForge - Full-Stack E-Commerce Platform

A complete online store: React storefront, Node/Express REST API, MongoDB database and a small Python (Flask)
service for "similar products". Built to behave like a real shop: safe checkout, returns and refunds, an admin
panel and a tested backend.

## Features

**Shopping**
- ~190 real products across categories, with real product images stored inside the project
- Homepage with hero banner and a **Featured** section (admin-controlled, best rated fills any gap)
- Search, category filter, sorting, pagination, image gallery, discounts, stock status
- Reviews and ratings (one per user, "verified purchase" badge), wishlist, persistent cart
- "You may also like" recommendations (ML service, automatic same-category fallback)

**Checkout and orders**
- Shipping address, delivery charge (free above a set amount), coupon codes
- Cash on Delivery, or real online payments with Razorpay (UPI / cards / netbanking) once you add keys
- **No double orders:** every checkout carries an `Idempotency-Key`, so a retry or double tap returns the same order
- **Strict order flow:** the server only allows pending → shipped → delivered; the website shows only allowed buttons
- Cancel before shipping (stock and coupon use restored, paid orders refunded automatically)
- **Returns and refunds:** customers return delivered orders within a window (default 7 days) with a reason;
  admin approves (full or partial refund) or rejects with a note. Razorpay refunds use refund idempotency keys;
  failed refunds can be retried, Cash on Delivery refunds are tracked as manual payouts
- Order timeline, printable invoice (shows refunds), confirmation / cancellation / return emails

**Accounts**
- Register / login (JWT), profile (change name and password), forgot / reset password by email

**Admin panel**
- Sales stats (revenue after refunds), returns waiting, low stock, featured count
- Products: add / edit / delete, upload images, ★ feature toggle
- Orders: filter by status, ship / deliver / cancel, review returns, retry or confirm refunds
- Coupons: percent or flat, minimum order, cap, expiry, usage limit

**Reliability and security**
- Stock is deducted atomically (no overselling) and rolled back if an order fails
- Prices, discounts and totals are always recalculated on the server
- Payment signatures verified server-side; unpaid online orders auto-cancel after 30 minutes
- All typed text is cleaned (HTML, scripts, invisible characters); MongoDB operator injection is blocked
- helmet, rate limiting, CORS whitelist, password hashing, hashed reset tokens
- Uploads accept only real JPG / PNG / WEBP / GIF (checked by file bytes, max 2 MB, no SVG)
- Graceful shutdown, DB reconnect, request timeouts, React error boundary, retry while a free host wakes up

More detail: [`docs/ORDER_FLOW.md`](docs/ORDER_FLOW.md) (rules, returns, refunds, idempotency) and
[`docs/API.md`](docs/API.md) (endpoints).

## Project structure
```
backend/      Express API (controllers, models, routes, utils, tests, scripts)
frontend/     React app (pages, components, context)
ml-service/   Flask recommendation service (optional)
docs/         Order flow and API notes
```

## Run it locally

Needs Node 18+ and MongoDB (local, or a free MongoDB Atlas cluster).

```bash
# 1) Backend
cd backend
cp .env.example .env          # Windows: copy .env.example .env  - then fill in the values
npm install
npm run setup-data            # ONE TIME: downloads the product catalog + images, fills the database
npm run dev                   # API on http://localhost:5000

# 2) Frontend (new terminal)
cd frontend
cp .env.example .env
npm install
npm start                     # http://localhost:3000
```

`.env` values you must set: `MONGO_URI`, `JWT_SECRET` (any long random text), and for the admin account
`ADMIN_EMAIL` + `ADMIN_PASSWORD` (8+ characters). `setup-data` creates that admin for you.

`npm run setup-data` needs internet. It saves the images into `frontend/public/images/products` and the catalog into
`backend/data/products.json`, and auto-features the best products. **Commit both** so the deployed site never depends
on outside image servers. To re-seed later: `npm run seed`.

### Optional: recommendation service
```bash
cd ml-service
python -m venv venv && venv\Scripts\activate      # Mac/Linux: source venv/bin/activate
pip install -r requirements.txt
python app.py                                      # http://localhost:5001  (set ML_SERVICE_URL in backend/.env)
```
If it is off or asleep, the site simply shows same-category products instead.

## Optional features

**Real online payments (Razorpay)** - create a free Razorpay account, switch to *Test mode*, copy the Key Id and
Key Secret into `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` in `backend/.env`. Without keys, "Online payment" runs as a
clearly-labelled demo (no money moves, refunds are demo too). Go live later with Live keys.

**Payment safety net (webhook)** - in Razorpay Dashboard > Webhooks add `https://<your-api>/api/payments/webhook`, tick
`payment.captured` and `order.paid`, choose a secret and put it in `RAZORPAY_WEBHOOK_SECRET`. If a customer pays but closes the
browser before confirmation, the webhook still marks the order paid. Even without it, the 30-minute check asks Razorpay
before cancelling an unpaid order, so a paying customer is never cancelled without a refund.

**Emails** - set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`. For Gmail use `smtp.gmail.com`,
port `587` and a Google *App password*. Without SMTP the store works normally; emails are printed in the server console.

**Store rules** - `FREE_SHIPPING_ABOVE`, `SHIPPING_FEE`, `RETURN_WINDOW_DAYS` (0 turns returns off).

## Testing
```bash
cd backend
npm test                  # 47 unit tests always; +32 integration tests when TEST_MONGO_URI is set (see below)
npm run test:integration  # only the integration tests
npm run smoke             # ~100 end-to-end checks against a RUNNING API + seeded database (npm run dev first)

cd ../frontend
npm test                  # 20 component / helper tests
```
**Integration tests** run the real Express app against a real MongoDB: duplicate checkout taps and parallel
cancel / approve clicks, the order rules, returns, Razorpay refunds with a stubbed gateway (success, failure, retry),
featured products, input cleaning and stats. Put a separate database in `backend/.env`:
`TEST_MONGO_URI=mongodb://localhost:27017/shopforge_test`. The tests **wipe that database**, so its name must contain
"test" or they refuse to run. Without `TEST_MONGO_URI` they are skipped.

GitHub Actions (`.github/workflows/ci.yml`) runs everything (with a MongoDB service) plus the frontend build on every push.
To smoke-test a live site: `API_URL=https://<your-api>/api npm run smoke` (PowerShell: `$env:API_URL="..."; npm run smoke`).

## Deploy (free tier)

1. **Database - MongoDB Atlas:** free M0 cluster -> Database Access (user + password) ->
   **Network Access -> add `0.0.0.0/0`** (most common deploy failure) -> copy the connection string and put the
   database name in it (`...mongodb.net/shopforge`).
2. **API - Render:** New Web Service (or New > Blueprint, `render.yaml` is included). Root `backend`, build
   `npm install`, start `npm start`. Variables: `MONGO_URI`, `JWT_SECRET`, `CLIENT_URL` (frontend URL, no trailing
   slash), `NODE_ENV=production`, plus optional Razorpay / SMTP / `ML_SERVICE_URL`.
   `https://<api>.onrender.com/health` should show `{"status":"ok","db":"connected"}`.
3. **Fill the production database once** from your computer: put the Atlas `MONGO_URI` in `backend/.env`, run `npm run seed`.
4. **Website - Vercel:** import the repo, root `frontend`, framework Create React App, variable
   `REACT_APP_API_URL=https://<api>.onrender.com/api`. `vercel.json` makes page refresh work on routes like `/cart`
   (Netlify: `public/_redirects` is included).
5. **Recommendations (optional) - Render:** root `ml-service`, Python 3.11, start command from `Procfile`; then set `ML_SERVICE_URL`.
6. Run `npm run smoke` against the live API.

Free hosts sleep when idle, so the first visit can take 30-60 seconds; the site shows a spinner and retries automatically.

## Security notes
- In production the server refuses to start with a weak `JWT_SECRET` (under 32 characters or a placeholder). Generate one with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`.
- Order placement is rate limited per IP (`ORDER_RATE_MAX`, default 30 per 10 minutes) on top of the global and login limits.
- Never commit `.env`. If a database password ever appeared in a commit or screenshot, rotate it in Atlas.
- The login token is stored in the browser's localStorage (common for SPAs). Keep dependencies updated.
- Use Razorpay *Test* keys until you have verified the whole flow, including a test refund.
