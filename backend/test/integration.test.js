// End-to-end tests against a REAL MongoDB through the real Express app (no mocks of our own code).
//
//   npm run test:integration       (needs TEST_MONGO_URI in backend/.env or the environment)
//
// SAFETY: this file DROPS the database it connects to. It refuses to run unless the database name
// contains "test" (e.g. mongodb://localhost:27017/shopforge_test), so it can never wipe your real shop.
// Without TEST_MONGO_URI the whole file is skipped, so a plain `npm test` still works anywhere.
// The Razorpay gateway is replaced by a tiny stub, so no network and no real keys are used.
require("dotenv").config();
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");

const URI = process.env.TEST_MONGO_URI;
const dbName = ((URI || "").match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^/?]+)/) || [])[1] || "";
const skip = !URI ? "set TEST_MONGO_URI (database name must contain 'test') to run the integration tests" : false;
if (URI && !/test/i.test(dbName)) {
  throw new Error(`Refusing to run: database "${dbName}" does not look like a test database (name must contain "test").`);
}

process.env.JWT_SECRET = "integration-secret";
delete process.env.RAZORPAY_KEY_ID;
delete process.env.RAZORPAY_KEY_SECRET;
delete process.env.RETURN_WINDOW_DAYS;
process.env.ORDER_RATE_MAX = "100000"; // the many test orders must not trip the per-IP limit (it has its own test)
process.env.NODE_ENV = "test"; // mailer just logs
process.env.SMTP_HOST = "";

describe("ShopForge API (real database)", { skip }, () => {
  const mongoose = require("mongoose");
  const app = require("../server");
  const Product = require("../models/Product");
  const User = require("../models/User");
  const Order = require("../models/Order");
  const Coupon = require("../models/Coupon");
  const { expireUnpaidOrders } = require("../controllers/orderController");

  const DAY = 24 * 60 * 60 * 1000;
  const addr = { fullName: "Ravi Kumar", phone: "9876543210", street: "1 Test Street", city: "Hyderabad", state: "TS", pincode: "500001" };
  let server, base, admin, alice, bob, P1, P2, P3, P4;
  const realFetch = global.fetch;

  const call = async (method, path, body, token, headers = {}) => {
    const res = await realFetch(base + path, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = null;
    try { data = await res.json(); } catch { /* empty body */ }
    return { status: res.status, data };
  };
  const stockOf = async (p) => (await Product.findById(p._id)).stock;
  const place = (token, items, extra = {}, headers = {}) =>
    call("POST", "/api/orders", { items, shippingAddress: addr, ...extra }, token, headers);
  const it1 = (p, quantity = 1) => [{ productId: String(p._id), quantity }];
  const register = async (name, email) => (await call("POST", "/api/auth/register", { name, email, password: "secret1234" })).data;
  const advance = async (orderId, ...statuses) => {
    for (const status of statuses) {
      const r = await call("PUT", `/api/orders/${orderId}/status`, { status }, admin.token);
      assert.strictEqual(r.status, 200, `-> ${status}: ${JSON.stringify(r.data)}`);
    }
  };
  // a COD order that has been shipped and delivered, ready for return tests
  const deliveredOrder = async (token, product, qty = 1, extra = {}) => {
    const o = (await place(token, it1(product, qty), extra)).data;
    await advance(o._id, ...(o.status === "pending" && o.paymentMethod === "cod" ? ["shipped", "delivered"] : ["shipped", "delivered"]));
    return o;
  };

  before(async () => {
    await mongoose.connect(URI, { serverSelectionTimeoutMS: 8000 });
    await mongoose.connection.dropDatabase();
    // the stand-in test database has no text-search index support; real MongoDB does, and search here uses regex anyway
    await Promise.all([Order.init(), Product.init().catch(() => {}), User.init(), Coupon.init()]);
    await User.create({ name: "Admin", email: "admin@test.com", password: "adminpass123", role: "admin" });
    [P1, P2, P3, P4] = await Product.create([
      { name: "Alpha Phone", description: "d", price: 1000, discountPercentage: 10, category: "electronics", stock: 50, rating: 4.9, featured: true, imageUrl: "/images/products/1.webp" },
      { name: "Beta Shirt", description: "d", price: 500, category: "fashion", stock: 50, rating: 4.0, imageUrl: "/images/products/2.webp" },
      { name: "Gamma Lamp", description: "d", price: 300, category: "home", stock: 0, rating: 5, featured: true, imageUrl: "/images/products/3.webp" },
      { name: "Delta Mug", description: "d", price: 200, category: "home", stock: 50, rating: 4.5, imageUrl: "/images/products/4.webp" },
    ]);
    server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    base = `http://127.0.0.1:${server.address().port}`;
    admin = (await call("POST", "/api/auth/login", { email: "admin@test.com", password: "adminpass123" })).data;
    alice = await register("Alice", "alice@test.com");
    bob = await register("Bob", "bob@test.com");
  });

  after(async () => {
    global.fetch = realFetch;
    if (server) await new Promise((r) => server.close(r));
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  // ---------------------------------------------------------------- idempotency
  describe("idempotent order placing", () => {
    it("the same Idempotency-Key returns the SAME order and deducts stock once", async () => {
      const before = await stockOf(P2);
      const key = "checkout-" + crypto.randomUUID();
      const a = await place(alice.token, it1(P2, 2), {}, { "Idempotency-Key": key });
      assert.strictEqual(a.status, 201);
      const b = await place(alice.token, it1(P2, 2), {}, { "Idempotency-Key": key });
      assert.strictEqual(b.status, 200);
      assert.strictEqual(b.data.idempotentReplay, true);
      assert.strictEqual(b.data._id, a.data._id);
      assert.strictEqual(await stockOf(P2), before - 2);
      assert.strictEqual(await Order.countDocuments({ idempotencyKey: key }), 1);
    });

    it("reusing a key for a DIFFERENT order is refused and changes nothing", async () => {
      const key = "checkout-" + crypto.randomUUID();
      await place(alice.token, it1(P2, 1), {}, { "Idempotency-Key": key });
      const before = await stockOf(P2);
      const r = await place(alice.token, it1(P2, 3), {}, { "Idempotency-Key": key });
      assert.strictEqual(r.status, 422);
      assert.strictEqual(await stockOf(P2), before);
    });

    it("malformed keys are rejected", async () => {
      for (const key of ["short", "has spaces in it!!", "x".repeat(101)]) {
        assert.strictEqual((await place(alice.token, it1(P2), {}, { "Idempotency-Key": key })).status, 400, key);
      }
    });

    it("keys belong to one user; no key means no de-duplication", async () => {
      const key = "shared-key-" + crypto.randomUUID();
      const a = await place(alice.token, it1(P2), {}, { "Idempotency-Key": key });
      const b = await place(bob.token, it1(P2), {}, { "Idempotency-Key": key });
      assert.strictEqual(b.status, 201);
      assert.notStrictEqual(a.data._id, b.data._id);
      const c1 = await place(bob.token, it1(P2));
      const c2 = await place(bob.token, it1(P2));
      assert.notStrictEqual(c1.data._id, c2.data._id);
    });

    it("5 simultaneous requests with one key create exactly ONE order and ONE stock deduction", async () => {
      const key = "race-" + crypto.randomUUID();
      const before = await stockOf(P4);
      const results = await Promise.all(Array.from({ length: 5 }, () => place(alice.token, it1(P4, 3), {}, { "Idempotency-Key": key })));
      assert.ok(results.every((r) => r.status === 201 || r.status === 200), JSON.stringify(results.map((r) => r.status)));
      assert.strictEqual(new Set(results.map((r) => r.data._id)).size, 1);
      assert.strictEqual(await Order.countDocuments({ idempotencyKey: key }), 1);
      assert.strictEqual(await stockOf(P4), before - 3);
    });

    it("a replayed coupon order does not use the coupon twice", async () => {
      await Coupon.create({ code: "TWICE10", type: "percent", value: 10, usageLimit: 0 });
      const key = "coupon-" + crypto.randomUUID();
      await place(alice.token, it1(P2), { couponCode: "twice10" }, { "Idempotency-Key": key });
      await place(alice.token, it1(P2), { couponCode: "twice10" }, { "Idempotency-Key": key });
      assert.strictEqual((await Coupon.findOne({ code: "TWICE10" })).usedCount, 1);
    });
  });

  // ---------------------------------------------------------------- status rules
  describe("order status rules", () => {
    it("admin must follow pending -> shipped -> delivered and cannot skip or go back", async () => {
      const o = (await place(alice.token, it1(P2))).data;
      assert.strictEqual(o.status, "pending");
      assert.deepStrictEqual(o.actions.nextStatuses, ["shipped", "cancelled"]);

      assert.strictEqual((await call("PUT", `/api/orders/${o._id}/status`, { status: "delivered" }, admin.token)).status, 400); // skip
      assert.strictEqual((await call("PUT", `/api/orders/${o._id}/status`, { status: "paid" }, admin.token)).status, 400); // money is not a status flip
      assert.strictEqual((await call("PUT", `/api/orders/${o._id}/status`, { status: "bogus" }, admin.token)).status, 400);

      let r = await call("PUT", `/api/orders/${o._id}/status`, { status: "shipped" }, admin.token);
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.statusHistory.length, 2);
      // same status again: no-op, no duplicate history entry
      r = await call("PUT", `/api/orders/${o._id}/status`, { status: "shipped" }, admin.token);
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.statusHistory.length, 2);

      assert.strictEqual((await call("PUT", `/api/orders/${o._id}/status`, { status: "pending" }, admin.token)).status, 400); // back
      assert.strictEqual((await call("PUT", `/api/orders/${o._id}/status`, { status: "cancelled" }, admin.token)).status, 400); // shipped can't cancel
      assert.strictEqual((await call("PUT", `/api/orders/${o._id}/cancel`, undefined, alice.token)).status, 400); // nor the customer

      r = await call("PUT", `/api/orders/${o._id}/status`, { status: "delivered" }, admin.token);
      assert.strictEqual(r.status, 200);
      assert.ok(r.data.deliveredAt, "delivery time starts the return window");
      assert.ok(r.data.paidAt, "cash on delivery is paid on delivery");
      assert.deepStrictEqual(r.data.actions.nextStatuses, []);
      assert.strictEqual((await call("PUT", `/api/orders/${o._id}/status`, { status: "shipped" }, admin.token)).status, 400);
    });

    it("an unpaid online order cannot be shipped; a paid (demo) one can", async () => {
      const paid = (await place(alice.token, it1(P2), { paymentMethod: "online" })).data;
      assert.strictEqual(paid.status, "paid");
      assert.ok(paid.paidAt);
      await advance(paid._id, "shipped");
      // unpaid online = pending + online
      const unpaid = await Order.create({ user: alice._id, items: [{ product: P2._id, name: "x", quantity: 1, price: 1 }], totalAmount: 1, paymentMethod: "online", status: "pending", statusHistory: [{ status: "pending" }] });
      const r = await call("PUT", `/api/orders/${unpaid._id}/status`, { status: "shipped" }, admin.token);
      assert.strictEqual(r.status, 400);
      assert.match(r.data.message, /Cannot move an order from pending to shipped/);
    });

    it("customers cannot use admin endpoints", async () => {
      const o = (await place(alice.token, it1(P2))).data;
      assert.strictEqual((await call("PUT", `/api/orders/${o._id}/status`, { status: "shipped" }, alice.token)).status, 403);
      assert.strictEqual((await call("PUT", `/api/orders/${o._id}/return`, { action: "approve" }, alice.token)).status, 403);
      assert.strictEqual((await call("POST", `/api/orders/${o._id}/refund`, {}, alice.token)).status, 403);
      assert.strictEqual((await call("GET", "/api/orders", undefined, alice.token)).status, 403);
    });

    it("cancelling twice at the same moment restores stock only once", async () => {
      const before = await stockOf(P2);
      const o = (await place(alice.token, it1(P2, 4))).data;
      assert.strictEqual(await stockOf(P2), before - 4);
      const rs = await Promise.all([1, 2, 3].map(() => call("PUT", `/api/orders/${o._id}/cancel`, undefined, alice.token)));
      assert.strictEqual(rs.filter((r) => r.status === 200).length, 1, JSON.stringify(rs.map((r) => r.status)));
      assert.strictEqual(await stockOf(P2), before);
    });

    it("cancelled orders cannot be reopened and the admin list can be filtered", async () => {
      const o = (await place(alice.token, it1(P2))).data;
      await call("PUT", `/api/orders/${o._id}/status`, { status: "cancelled" }, admin.token);
      assert.strictEqual((await call("PUT", `/api/orders/${o._id}/status`, { status: "shipped" }, admin.token)).status, 400);
      const list = await call("GET", "/api/orders?status=cancelled", undefined, admin.token);
      assert.ok(list.data.length > 0 && list.data.every((x) => x.status === "cancelled"));
      assert.strictEqual((await call("GET", "/api/orders?status=nonsense", undefined, admin.token)).status, 400);
      assert.strictEqual((await call("GET", "/api/orders?status[$ne]=x", undefined, admin.token)).status, 400); // operator stripped, not injected
    });
  });

  // ---------------------------------------------------------------- cancel + refund
  describe("cancelling a paid order refunds it", () => {
    it("demo online payment: full refund, stock back, no double refund", async () => {
      const before = await stockOf(P1);
      const o = (await place(alice.token, it1(P1, 2), { paymentMethod: "online" })).data;
      const r = await call("PUT", `/api/orders/${o._id}/cancel`, undefined, alice.token);
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.status, "cancelled");
      assert.strictEqual(r.data.cancelledBy, "customer");
      assert.strictEqual(r.data.refund.status, "processed");
      assert.strictEqual(r.data.refund.method, "demo");
      assert.strictEqual(r.data.refund.amount, o.totalAmount);
      assert.strictEqual(await stockOf(P1), before);
      assert.strictEqual((await call("PUT", `/api/orders/${o._id}/cancel`, undefined, alice.token)).status, 400);
    });

    it("cash on delivery cancelled before shipping: nothing to refund", async () => {
      const o = (await place(alice.token, it1(P2))).data;
      const r = await call("PUT", `/api/orders/${o._id}/cancel`, undefined, alice.token);
      assert.strictEqual(r.data.status, "cancelled");
      assert.strictEqual(r.data.refund, undefined);
    });
  });

  // ---------------------------------------------------------------- returns
  describe("returns and refunds", () => {
    it("only a delivered order can be returned, with a valid reason, once", async () => {
      const early = (await place(alice.token, it1(P2))).data;
      assert.strictEqual((await call("POST", `/api/orders/${early._id}/return`, { reason: "damaged" }, alice.token)).status, 400);

      const o = await deliveredOrder(alice.token, P2);
      assert.strictEqual((await call("POST", `/api/orders/${o._id}/return`, { reason: "nope" }, alice.token)).status, 400);
      assert.strictEqual((await call("POST", `/api/orders/${o._id}/return`, {}, alice.token)).status, 400);
      assert.strictEqual((await call("POST", `/api/orders/${o._id}/return`, { reason: "other" }, alice.token)).status, 400); // "other" needs a comment
      assert.strictEqual((await call("POST", `/api/orders/${o._id}/return`, { reason: "damaged" }, bob.token)).status, 404); // not Bob's order

      const r = await call("POST", `/api/orders/${o._id}/return`, { reason: "damaged", comment: "Screen <b>cracked</b>" }, alice.token);
      assert.strictEqual(r.status, 201);
      assert.strictEqual(r.data.status, "return_requested");
      assert.strictEqual(r.data.returnRequest.status, "requested");
      assert.strictEqual(r.data.returnRequest.comment, "Screen cracked");
      assert.strictEqual(r.data.actions.canResolveReturn, true);
      assert.strictEqual((await call("POST", `/api/orders/${o._id}/return`, { reason: "damaged" }, alice.token)).status, 400);
      assert.strictEqual((await call("PUT", `/api/orders/${o._id}/cancel`, undefined, alice.token)).status, 400);
    });

    it("the return window is enforced (RETURN_WINDOW_DAYS, default 7)", async () => {
      const o = await deliveredOrder(alice.token, P2);
      await Order.updateOne({ _id: o._id }, { $set: { deliveredAt: new Date(Date.now() - 10 * DAY) } });
      const r = await call("POST", `/api/orders/${o._id}/return`, { reason: "damaged" }, alice.token);
      assert.strictEqual(r.status, 400);
      assert.match(r.data.message, /return window has ended/);
      const mine = (await call("GET", "/api/orders/myorders", undefined, alice.token)).data.find((x) => x._id === o._id);
      assert.strictEqual(mine.actions.canReturn, false);

      process.env.RETURN_WINDOW_DAYS = "30";
      assert.strictEqual((await call("POST", `/api/orders/${o._id}/return`, { reason: "damaged" }, alice.token)).status, 201);
      delete process.env.RETURN_WINDOW_DAYS;
    });

    it("admin rejects a return: needs a note, order goes back to delivered, cannot be re-requested", async () => {
      const before = await stockOf(P2);
      const o = await deliveredOrder(alice.token, P2);
      await call("POST", `/api/orders/${o._id}/return`, { reason: "changed_mind" }, alice.token);
      assert.strictEqual((await call("PUT", `/api/orders/${o._id}/return`, { action: "reject" }, admin.token)).status, 400);
      assert.strictEqual((await call("PUT", `/api/orders/${o._id}/return`, { action: "maybe" }, admin.token)).status, 400);
      const r = await call("PUT", `/api/orders/${o._id}/return`, { action: "reject", adminNote: "Used item" }, admin.token);
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.status, "delivered");
      assert.strictEqual(r.data.returnRequest.status, "rejected");
      assert.strictEqual(r.data.returnRequest.adminNote, "Used item");
      assert.strictEqual(r.data.refund, undefined);
      assert.strictEqual(await stockOf(P2), before - 1); // item is not back in stock
      assert.strictEqual((await call("POST", `/api/orders/${o._id}/return`, { reason: "damaged" }, alice.token)).status, 400);
      assert.strictEqual((await call("PUT", `/api/orders/${o._id}/return`, { action: "approve" }, admin.token)).status, 400); // nothing pending
    });

    it("approving a COD return: stock back, delivery charge kept, manual payout then marked paid", async () => {
      const before = await stockOf(P2);
      const o = await deliveredOrder(alice.token, P2, 2); // 2 x 500 = 1000 -> free delivery
      const small = await deliveredOrder(alice.token, P4); // 200 + 49 delivery = 249
      await call("POST", `/api/orders/${small._id}/return`, { reason: "quality" }, alice.token);
      const r = await call("PUT", `/api/orders/${small._id}/return`, { action: "approve" }, admin.token);
      assert.strictEqual(r.status, 200, JSON.stringify(r.data));
      assert.strictEqual(r.data.status, "returned");
      assert.strictEqual(r.data.refund.amount, 200); // total 249 minus the 49 delivery charge
      assert.strictEqual(r.data.refund.status, "manual");
      assert.strictEqual(r.data.refund.method, "manual");
      assert.strictEqual(r.data.actions.canMarkRefundPaid, true);

      const paidOut = await call("POST", `/api/orders/${small._id}/refund`, {}, admin.token);
      assert.strictEqual(paidOut.status, 200);
      assert.strictEqual(paidOut.data.refund.status, "processed");
      assert.strictEqual((await call("POST", `/api/orders/${small._id}/refund`, {}, admin.token)).status, 400); // nothing left to do
      assert.strictEqual(await stockOf(P2), before - 2); // `o` (2 units) was never returned
      assert.ok(o);
    });

    it("refund amount is validated and double-approval refunds once", async () => {
      const before = await stockOf(P2);
      const o = await deliveredOrder(alice.token, P2, 1);
      await call("POST", `/api/orders/${o._id}/return`, { reason: "damaged" }, alice.token);
      for (const bad of [0, -5, "abc", o.totalAmount + 1]) {
        assert.strictEqual((await call("PUT", `/api/orders/${o._id}/return`, { action: "approve", refundAmount: bad }, admin.token)).status, 400, String(bad));
      }
      const rs = await Promise.all([1, 2, 3].map(() => call("PUT", `/api/orders/${o._id}/return`, { action: "approve", refundAmount: 300 }, admin.token)));
      assert.strictEqual(rs.filter((r) => r.status === 200).length, 1, JSON.stringify(rs.map((r) => r.status)));
      const final = await Order.findById(o._id);
      assert.strictEqual(final.status, "returned");
      assert.strictEqual(final.refund.amount, 300);
      assert.strictEqual(await stockOf(P2), before); // restored exactly once
    });

    it("returning a demo-online order refunds through the (demo) gateway", async () => {
      const o = (await place(alice.token, it1(P1), { paymentMethod: "online" })).data;
      await advance(o._id, "shipped", "delivered");
      await call("POST", `/api/orders/${o._id}/return`, { reason: "wrong_item" }, alice.token);
      const r = await call("PUT", `/api/orders/${o._id}/return`, { action: "approve", adminNote: "Sorry about that" }, admin.token);
      assert.strictEqual(r.data.status, "returned");
      assert.strictEqual(r.data.refund.method, "demo");
      assert.strictEqual(r.data.refund.status, "processed");
      assert.strictEqual(r.data.returnRequest.adminNote, "Sorry about that");
    });
  });

  // ---------------------------------------------------------------- Razorpay (stub gateway)
  describe("online payments with a stubbed Razorpay", () => {
    const SECRET = "rzp_secret_for_tests";
    let refundCalls, failRefunds, failOrderCreate, orderSeq = 0;
    let gatewayPayments = {}, paymentsLookupDown = false; // razorpayOrderId -> [{id, status, amount}]

    before(() => {
      process.env.RAZORPAY_KEY_ID = "rzp_test_key";
      process.env.RAZORPAY_KEY_SECRET = SECRET;
      global.fetch = async (url, opts = {}) => {
        const u = String(url);
        const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
        if (u === "https://api.razorpay.com/v1/orders") {
          return failOrderCreate ? json(500, { error: { description: "boom" } }) : json(200, { id: `order_TEST${++orderSeq}` });
        }
        if (/^https:\/\/api\.razorpay\.com\/v1\/payments\/[^/]+\/refund$/.test(u)) {
          refundCalls.push({ url: u, headers: opts.headers, body: JSON.parse(opts.body) });
          return failRefunds ? json(502, { error: { description: "gateway down" } }) : json(200, { id: `rfnd_TEST${refundCalls.length}`, status: "pending" });
        }
        const m = u.match(/^https:\/\/api\.razorpay\.com\/v1\/orders\/([^/]+)\/payments$/);
        if (m) return paymentsLookupDown ? json(503, {}) : json(200, { items: gatewayPayments[m[1]] || [] });
        return realFetch(url, opts);
      };
    });
    after(() => {
      global.fetch = realFetch;
      delete process.env.RAZORPAY_KEY_ID;
      delete process.env.RAZORPAY_KEY_SECRET;
    });
    const sign = (orderId, paymentId) => crypto.createHmac("sha256", SECRET).update(`${orderId}|${paymentId}`).digest("hex");
    const payOrder = async (token, product, qty = 1) => {
      const o = (await place(token, it1(product, qty), { paymentMethod: "online" })).data;
      const pid = `pay_${crypto.randomBytes(5).toString("hex")}`;
      const v = await call("POST", `/api/orders/${o._id}/verify`, { razorpay_order_id: o.razorpay.orderId, razorpay_payment_id: pid, razorpay_signature: sign(o.razorpay.orderId, pid) }, token);
      return { order: o, paymentId: pid, verify: v };
    };

    it("order waits for payment, a wrong signature is rejected, a right one marks it paid (and is idempotent)", async () => {
      refundCalls = []; failRefunds = false; failOrderCreate = false;
      const o = (await place(alice.token, it1(P2), { paymentMethod: "online" })).data;
      assert.strictEqual(o.status, "pending");
      assert.strictEqual(o.razorpay.amount, o.totalAmount * 100);
      assert.match(o.razorpay.orderId, /^order_TEST/);

      let r = await call("POST", `/api/orders/${o._id}/verify`, { razorpay_order_id: o.razorpay.orderId, razorpay_payment_id: "pay_x", razorpay_signature: "f".repeat(64) }, alice.token);
      assert.strictEqual(r.status, 400);
      const pid = "pay_good1";
      const body = { razorpay_order_id: o.razorpay.orderId, razorpay_payment_id: pid, razorpay_signature: sign(o.razorpay.orderId, pid) };
      r = await call("POST", `/api/orders/${o._id}/verify`, body, alice.token);
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.status, "paid");
      assert.ok(r.data.paidAt);
      r = await call("POST", `/api/orders/${o._id}/verify`, body, alice.token); // browser retry
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.statusHistory.filter((h) => h.status === "paid").length, 1);
      assert.strictEqual((await call("POST", `/api/orders/${o._id}/verify`, body, bob.token)).status, 404); // someone else's order
    });

    it("if the gateway is down the order is not created and stock is restored", async () => {
      failOrderCreate = true;
      const before = await stockOf(P2);
      const r = await place(alice.token, it1(P2, 3), { paymentMethod: "online" });
      failOrderCreate = false;
      assert.strictEqual(r.status, 502);
      assert.strictEqual(await stockOf(P2), before);
    });

    it("cancelling a paid order refunds through Razorpay with a stable idempotency key", async () => {
      refundCalls = []; failRefunds = false;
      const { order, paymentId } = await payOrder(alice.token, P2, 2);
      const r = await call("PUT", `/api/orders/${order._id}/cancel`, undefined, alice.token);
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.refund.status, "processed");
      assert.strictEqual(r.data.refund.method, "razorpay");
      assert.match(r.data.refund.refundId, /^rfnd_TEST/);
      assert.strictEqual(refundCalls.length, 1);
      assert.ok(refundCalls[0].url.includes(`/payments/${paymentId}/refund`));
      assert.strictEqual(refundCalls[0].body.amount, order.totalAmount * 100); // paise
      assert.strictEqual(refundCalls[0].headers["X-Refund-Idempotency"], `rf_${order._id}_${order.totalAmount * 100}`);
    });

    it("a failed refund is kept, shown to the admin, and can be retried without ever refunding twice", async () => {
      refundCalls = []; failRefunds = true;
      const { order } = await payOrder(alice.token, P2, 1);
      const r = await call("PUT", `/api/orders/${order._id}/cancel`, undefined, alice.token);
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.status, "cancelled");
      assert.strictEqual(r.data.refund.status, "failed");
      assert.match(r.data.refund.error, /gateway down/);
      assert.strictEqual(r.data.actions.canRetryRefund, true);

      failRefunds = false;
      const retry = await call("POST", `/api/orders/${order._id}/refund`, {}, admin.token);
      assert.strictEqual(retry.status, 200);
      assert.strictEqual(retry.data.refund.status, "processed");
      assert.strictEqual(retry.data.refund.error, "");
      assert.strictEqual(refundCalls.length, 2);
      assert.strictEqual(refundCalls[0].headers["X-Refund-Idempotency"], refundCalls[1].headers["X-Refund-Idempotency"]);
      assert.strictEqual((await call("POST", `/api/orders/${order._id}/refund`, {}, admin.token)).status, 400); // already done
      assert.strictEqual(refundCalls.length, 2);
    });

    it("an approved return whose refund fails stays pending, then completes on retry", async () => {
      refundCalls = []; failRefunds = false;
      const { order } = await payOrder(alice.token, P1, 1);
      await advance(order._id, "shipped", "delivered");
      await call("POST", `/api/orders/${order._id}/return`, { reason: "damaged" }, alice.token);
      failRefunds = true;
      let r = await call("PUT", `/api/orders/${order._id}/return`, { action: "approve" }, admin.token);
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.status, "return_requested"); // not "returned" until the money moved
      assert.strictEqual(r.data.returnRequest.status, "approved");
      assert.strictEqual(r.data.refund.status, "failed");
      failRefunds = false;
      r = await call("POST", `/api/orders/${order._id}/refund`, {}, admin.token);
      assert.strictEqual(r.data.status, "returned");
      assert.strictEqual(r.data.refund.status, "processed");
    });

    it("unpaid online orders expire after 30 minutes (stock back); paid ones are never expired", async () => {
      const before = await stockOf(P2);
      const stale = (await place(alice.token, it1(P2, 2), { paymentMethod: "online" })).data;
      const { order: paid } = await payOrder(alice.token, P2, 1);
      const old = new Date(Date.now() - 40 * 60 * 1000);
      // raw driver update: mongoose treats createdAt as immutable and would ignore this
      await Order.collection.updateMany({ _id: { $in: [new mongoose.Types.ObjectId(stale._id), new mongoose.Types.ObjectId(paid._id)] } }, { $set: { createdAt: old } });
      await expireUnpaidOrders();
      const s = await Order.findById(stale._id);
      assert.strictEqual(s.status, "cancelled");
      assert.strictEqual(s.cancelledBy, "system");
      assert.strictEqual(s.refund, undefined); // nothing was paid
      assert.strictEqual((await Order.findById(paid._id)).status, "paid");
      assert.strictEqual(await stockOf(P2), before - 1); // only the paid order still holds stock
    });

    // ---- webhook + reconciliation: a customer who PAID must never end up cancelled without a refund
    describe("webhook and payment reconciliation", () => {
      const WH = "whsec_for_tests";
      const hook = (payload, { secret = WH, signature } = {}) => {
        const raw = JSON.stringify(payload);
        const sig = signature !== undefined ? signature : crypto.createHmac("sha256", secret).update(raw).digest("hex");
        return realFetch(base + "/api/payments/webhook", { method: "POST", headers: { "Content-Type": "application/json", "X-Razorpay-Signature": sig }, body: raw })
          .then(async (r) => ({ status: r.status, data: await r.json().catch(() => null) }));
      };
      const captured = (o, pid, amount = o.totalAmount * 100) => ({ event: "payment.captured", payload: { payment: { entity: { id: pid, order_id: o.razorpay.orderId, amount, status: "captured" } } } });
      const unpaid = async (qty = 1) => (await place(alice.token, it1(P2, qty), { paymentMethod: "online" })).data;
      const age = (o) => Order.collection.updateOne({ _id: new mongoose.Types.ObjectId(o._id) }, { $set: { createdAt: new Date(Date.now() - 40 * 60 * 1000) } });

      before(() => { process.env.RAZORPAY_WEBHOOK_SECRET = WH; });
      after(() => { delete process.env.RAZORPAY_WEBHOOK_SECRET; gatewayPayments = {}; paymentsLookupDown = false; });

      it("rejects a wrong or missing signature and does nothing", async () => {
        refundCalls = [];
        const o = await unpaid();
        assert.strictEqual((await hook(captured(o, "pay_bad1"), { secret: "wrong" })).status, 400);
        assert.strictEqual((await hook(captured(o, "pay_bad1"), { signature: "" })).status, 400);
        assert.strictEqual((await Order.findById(o._id)).status, "pending");
      });

      it("503 when no webhook secret is configured", async () => {
        const saved = process.env.RAZORPAY_WEBHOOK_SECRET;
        delete process.env.RAZORPAY_WEBHOOK_SECRET;
        assert.strictEqual((await hook({ event: "payment.captured" })).status, 503);
        process.env.RAZORPAY_WEBHOOK_SECRET = saved;
      });

      it("payment.captured marks a pending order paid even if the browser never called verify (and is idempotent)", async () => {
        const o = await unpaid();
        let r = await hook(captured(o, "pay_hook1"));
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.data.result, "paid");
        const saved = await Order.findById(o._id);
        assert.strictEqual(saved.status, "paid");
        assert.strictEqual(saved.paymentId, "pay_hook1");
        r = await hook(captured(o, "pay_hook1")); // Razorpay retries deliveries
        assert.strictEqual(r.data.result, "already_paid");
        assert.strictEqual((await Order.findById(o._id)).statusHistory.filter((h) => h.status === "paid").length, 1);
      });

      it("ignores other events, unknown orders and amount mismatches", async () => {
        const o = await unpaid();
        assert.strictEqual((await hook({ event: "payment.failed", payload: {} })).data.ignored, true);
        assert.strictEqual((await hook({ event: "payment.captured", payload: { payment: { entity: { id: "pay_x", order_id: "order_UNKNOWN", amount: 100 } } } })).data.ignored, true);
        assert.strictEqual((await hook(captured(o, "pay_short", 100))).data.result, "amount_mismatch");
        assert.strictEqual((await Order.findById(o._id)).status, "pending");
      });

      it("a payment that arrives AFTER the order was cancelled is refunded in full", async () => {
        refundCalls = []; failRefunds = false;
        const before = await stockOf(P2);
        const o = await unpaid(2);
        await call("PUT", `/api/orders/${o._id}/cancel`, undefined, alice.token);
        assert.strictEqual(await stockOf(P2), before); // stock already restored by the cancel
        const r = await hook(captured(o, "pay_late1"));
        assert.strictEqual(r.data.result, "refunded");
        const saved = await Order.findById(o._id);
        assert.strictEqual(saved.status, "cancelled");
        assert.strictEqual(saved.refund.amount, o.totalAmount);
        assert.strictEqual(refundCalls.length, 1);
        assert.match(refundCalls[0].url, /pay_late1\/refund$/);
        assert.strictEqual(await stockOf(P2), before); // not restored twice
        await hook(captured(o, "pay_late1")); // duplicate delivery
        assert.strictEqual(refundCalls.length, 1);
      });

      it("expiry checks Razorpay first: a captured-but-unverified order becomes PAID, not cancelled", async () => {
        const o = await unpaid();
        gatewayPayments[o.razorpay.orderId] = [{ id: "pay_found1", status: "captured", amount: o.totalAmount * 100 }];
        await age(o);
        await expireUnpaidOrders();
        const saved = await Order.findById(o._id);
        assert.strictEqual(saved.status, "paid");
        assert.strictEqual(saved.paymentId, "pay_found1");
      });

      it("expiry leaves the order alone when Razorpay cannot be reached (no cancel without knowing)", async () => {
        const o = await unpaid();
        await age(o);
        paymentsLookupDown = true;
        await expireUnpaidOrders();
        paymentsLookupDown = false;
        assert.strictEqual((await Order.findById(o._id)).status, "pending");
        await expireUnpaidOrders(); // gateway back, nothing paid -> now it expires
        assert.strictEqual((await Order.findById(o._id)).status, "cancelled");
      });
    });
  });

  // ---------------------------------------------------------------- featured
  describe("featured products", () => {
    it("lists flagged in-stock products first, then the best rated to fill the gap", async () => {
      const r = await call("GET", "/api/products/featured?limit=3");
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.data.length, 3);
      assert.strictEqual(r.data[0].name, "Alpha Phone"); // flagged
      assert.ok(!r.data.some((p) => p.name === "Gamma Lamp"), "out-of-stock products are never shown");
      assert.ok(r.data.every((p) => p.stock > 0));
      assert.strictEqual((await call("GET", "/api/products/featured?limit=1")).data.length, 1);
    });

    it("admin can toggle or set the flag; customers cannot", async () => {
      assert.strictEqual((await call("PUT", `/api/products/${P2._id}/featured`, {}, alice.token)).status, 403);
      let r = await call("PUT", `/api/products/${P2._id}/featured`, {}, admin.token); // toggle
      assert.strictEqual(r.data.featured, true);
      r = await call("PUT", `/api/products/${P2._id}/featured`, { featured: false }, admin.token);
      assert.strictEqual(r.data.featured, false);
      r = await call("PUT", `/api/products/${P2._id}/featured`, { featured: true }, admin.token);
      assert.strictEqual(r.data.featured, true);
      assert.strictEqual((await call("PUT", "/api/products/not-an-id/featured", {}, admin.token)).status, 404);

      const list = await call("GET", "/api/products?featured=true&limit=50");
      const names = list.data.products.map((p) => p.name).sort();
      assert.deepStrictEqual(names, ["Alpha Phone", "Beta Shirt", "Gamma Lamp"]); // the filter shows every flagged product
      const top = await call("GET", "/api/products/featured?limit=2");
      assert.deepStrictEqual(top.data.map((p) => p.name), ["Alpha Phone", "Beta Shirt"]);
    });

    it("featured can be set when creating or editing a product", async () => {
      const mk = { name: "Echo Pen", description: "desc", price: 50, category: "Stationery", stock: 9, featured: true };
      const c = await call("POST", "/api/products", mk, admin.token);
      assert.strictEqual(c.status, 201);
      assert.strictEqual(c.data.featured, true);
      assert.strictEqual(c.data.category, "stationery");
      const u = await call("PUT", `/api/products/${c.data._id}`, { featured: false }, admin.token);
      assert.strictEqual(u.data.featured, false);
    });
  });

  // ---------------------------------------------------------------- sanitizer
  describe("input sanitising", () => {
    it("names, addresses, reviews and product text are stored as clean plain text", async () => {
      const eve = await call("POST", "/api/auth/register", { name: "<script>alert(1)</script>Eve <b>E</b>", email: "eve@test.com", password: "secret1234" });
      assert.strictEqual(eve.data.name, "Eve E");
      assert.strictEqual((await call("POST", "/api/auth/register", { name: "<b></b>", email: "x@test.com", password: "secret1234" })).status, 400);

      const o = await place(eve.data.token, it1(P4), { shippingAddress: { ...addr, fullName: "<b>Ravi</b> K", street: "1 <img src=x onerror=alert(1)>Main St", phone: "98765 43210" } });
      assert.strictEqual(o.status, 201, JSON.stringify(o.data));
      assert.strictEqual(o.data.shippingAddress.fullName, "Ravi K");
      assert.strictEqual(o.data.shippingAddress.street, "1 Main St");
      assert.strictEqual(o.data.shippingAddress.phone, "9876543210");
      const bad = await place(eve.data.token, it1(P4), { shippingAddress: { ...addr, city: "<b></b>" } });
      assert.strictEqual(bad.status, 400);

      const rev = await call("POST", `/api/products/${P4._id}/reviews`, { rating: 5, comment: "Great <script>steal()</script>mug​!" }, eve.data.token);
      assert.strictEqual(rev.status, 201);
      assert.strictEqual(rev.data.comment, "Great mug!");

      const p = await call("POST", "/api/products", { name: "Safe <b>Item</b>", description: "ok <iframe src=//evil></iframe>text", price: 10, category: "Test", stock: 1 }, admin.token);
      assert.strictEqual(p.data.name, "Safe Item");
      assert.strictEqual(p.data.description, "ok text");
    });

    it("unsafe image links are refused, safe ones kept", async () => {
      const base = { name: "Img", description: "d", price: 1, category: "t", stock: 1 };
      assert.strictEqual((await call("POST", "/api/products", { ...base, imageUrl: "javascript:alert(1)" }, admin.token)).status, 400);
      assert.strictEqual((await call("POST", "/api/products", { ...base, imageUrl: "data:text/html;base64,AAAA" }, admin.token)).status, 400);
      const ok = await call("POST", "/api/products", { ...base, imageUrl: "/images/products/x.webp", images: ["/images/products/x.webp", "javascript:1"] }, admin.token);
      assert.strictEqual(ok.status, 201);
      assert.deepStrictEqual(ok.data.images, ["/images/products/x.webp"]);
    });

    it("MongoDB operator injection does not work (login, query string, body)", async () => {
      const login = await call("POST", "/api/auth/login", { email: { $gt: "" }, password: "secret1234" });
      assert.strictEqual(login.status, 401);
      const login2 = await call("POST", "/api/auth/login", { email: "alice@test.com", password: { $ne: "x" } });
      assert.strictEqual(login2.status, 401);
      const all = await call("GET", "/api/products?limit=100");
      const injected = await call("GET", "/api/products?category[$ne]=nothing&limit=100");
      assert.strictEqual(injected.status, 200);
      assert.strictEqual(injected.data.total, all.data.total); // operator was dropped, not applied
      const o = await realFetch(`${base}/api/orders`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${alice.token}` }, body: '{"items":[{"productId":{"$gt":""},"quantity":1}],"shippingAddress":{"fullName":"A"},"__proto__":{"admin":true}}' });
      assert.strictEqual(o.status, 400);
      assert.strictEqual({}.admin, undefined);
    });
  });

  // ---------------------------------------------------------------- rate limit
  describe("order placement rate limit", () => {
    it("blocks a burst of orders from one IP with 429, but still allows reading orders", async () => {
      process.env.ORDER_RATE_MAX = "3";
      try {
        const codes = [];
        for (let i = 0; i < 5; i++) codes.push((await place(bob.token, it1(P4))).status);
        assert.ok(codes.includes(429), codes.join(","));
        assert.strictEqual((await call("GET", "/api/orders/myorders", undefined, bob.token)).status, 200);
      } finally {
        process.env.ORDER_RATE_MAX = "100000";
      }
    });
  });

  // ---------------------------------------------------------------- stats
  describe("admin stats", () => {
    it("revenue ignores cancelled orders and subtracts refunds; returns waiting are counted", async () => {
      await Order.deleteMany({});
      const delivered = (await place(alice.token, it1(P1, 1))).data; // 900, free delivery (still pending: never shipped here)
      const cancelled = (await place(alice.token, it1(P4, 1))).data;
      await call("PUT", `/api/orders/${cancelled._id}/cancel`, undefined, alice.token);
      const returned = (await place(alice.token, it1(P4, 1))).data; // 200 + 49 delivery = 249 -> refund 200, store keeps 49
      await advance(returned._id, "shipped", "delivered");
      await call("POST", `/api/orders/${returned._id}/return`, { reason: "damaged" }, alice.token);
      await call("PUT", `/api/orders/${returned._id}/return`, { action: "approve" }, admin.token);
      const waiting = (await place(alice.token, it1(P2, 1))).data; // 500
      await advance(waiting._id, "shipped", "delivered");
      await call("POST", `/api/orders/${waiting._id}/return`, { reason: "damaged" }, alice.token);

      const r = await call("GET", "/api/orders/stats", undefined, admin.token);
      assert.strictEqual(r.status, 200, JSON.stringify(r.data));
      assert.strictEqual(r.data.orders, 4);
      assert.strictEqual(r.data.pending, 1);
      assert.strictEqual(r.data.returnsPending, 1);
      assert.strictEqual(r.data.refundedTotal, 200);
      assert.strictEqual(r.data.revenue, 900 + 49 + 500); // pending order + delivery kept on the returned order + order awaiting a return decision
      assert.ok(r.data.featured >= 1);
      assert.ok(delivered);
    });
  });
});
