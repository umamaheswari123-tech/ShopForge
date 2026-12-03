const test = require("node:test");
const assert = require("node:assert");
const r = require("../utils/orderRules");

const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2026-03-20T10:00:00Z");
const daysAgo = (n) => new Date(now.getTime() - n * DAY);
const order = (o = {}) => ({ status: "pending", paymentMethod: "cod", totalAmount: 500, shippingFee: 49, ...o });

test.beforeEach(() => { delete process.env.RETURN_WINDOW_DAYS; });

test("admin can only move orders forward along the allowed path", () => {
  assert.deepStrictEqual(r.adminNextStatuses(order({ status: "pending", paymentMethod: "cod" })), ["shipped", "cancelled"]);
  // unpaid online order: cannot ship before the gateway confirms payment
  assert.deepStrictEqual(r.adminNextStatuses(order({ status: "pending", paymentMethod: "online" })), ["cancelled"]);
  assert.deepStrictEqual(r.adminNextStatuses(order({ status: "paid", paymentMethod: "online" })), ["shipped", "cancelled"]);
  assert.deepStrictEqual(r.adminNextStatuses(order({ status: "shipped" })), ["delivered"]);
  for (const s of ["delivered", "cancelled", "return_requested", "returned"]) {
    assert.deepStrictEqual(r.adminNextStatuses(order({ status: s })), [], s);
  }
});

test("customer can cancel only before shipping", () => {
  assert.ok(r.canCancel(order({ status: "pending" })));
  assert.ok(r.canCancel(order({ status: "paid" })));
  for (const s of ["shipped", "delivered", "cancelled", "return_requested", "returned"]) assert.ok(!r.canCancel(order({ status: s })), s);
});

test("return window is counted from delivery (7 days by default)", () => {
  const delivered = (n) => order({ status: "delivered", deliveredAt: daysAgo(n) });
  assert.strictEqual(r.returnBlockReason(delivered(0), now), null);
  assert.strictEqual(r.returnBlockReason(delivered(6.9), now), null);
  assert.match(r.returnBlockReason(delivered(7.1), now), /7-day return window has ended/);
  assert.ok(r.canRequestReturn(delivered(3), now));
});

test("return window falls back to status history, then updatedAt", () => {
  const viaHistory = order({ status: "delivered", statusHistory: [{ status: "pending", at: daysAgo(20) }, { status: "delivered", at: daysAgo(2) }] });
  assert.strictEqual(r.returnBlockReason(viaHistory, now), null);
  const old = order({ status: "delivered", updatedAt: daysAgo(30) });
  assert.ok(r.returnBlockReason(old, now));
});

test("RETURN_WINDOW_DAYS changes the window; 0 switches returns off", () => {
  process.env.RETURN_WINDOW_DAYS = "30";
  assert.strictEqual(r.returnBlockReason(order({ status: "delivered", deliveredAt: daysAgo(20) }), now), null);
  process.env.RETURN_WINDOW_DAYS = "0";
  assert.match(r.returnBlockReason(order({ status: "delivered", deliveredAt: daysAgo(0) }), now), /not available/);
  process.env.RETURN_WINDOW_DAYS = "abc"; // garbage -> default 7
  assert.strictEqual(r.returnWindowDays(), 7);
});

test("only delivered orders without an earlier request can be returned", () => {
  for (const s of ["pending", "paid", "shipped", "cancelled"]) {
    assert.match(r.returnBlockReason(order({ status: s }), now), /Only delivered/, s);
  }
  for (const s of ["return_requested", "returned"]) {
    assert.match(r.returnBlockReason(order({ status: s, deliveredAt: daysAgo(1) }), now), /already requested/, s);
  }
  // a rejected return goes back to "delivered" but cannot be requested again
  const rejected = order({ status: "delivered", deliveredAt: daysAgo(1), returnRequest: { status: "rejected" } });
  assert.match(r.returnBlockReason(rejected, now), /already requested/);
});

test("default return refund excludes the delivery charge and never goes negative", () => {
  assert.strictEqual(r.refundableOnReturn({ totalAmount: 549, shippingFee: 49 }), 500);
  assert.strictEqual(r.refundableOnReturn({ totalAmount: 500, shippingFee: 0 }), 500);
  assert.strictEqual(r.refundableOnReturn({ totalAmount: 10, shippingFee: 49 }), 0);
  assert.strictEqual(r.refundableOnReturn({}), 0);
});

test("describeOrder attaches the actions the UI may show", () => {
  const d = r.describeOrder(order({ status: "delivered", deliveredAt: daysAgo(1) }), now);
  assert.strictEqual(d.actions.canReturn, true);
  assert.strictEqual(d.actions.canCancel, false);
  assert.ok(d.actions.returnDeadline);
  assert.strictEqual(d.actions.defaultReturnRefund, 451);

  const pending = r.describeOrder(order({ status: "return_requested", returnRequest: { status: "requested" } }), now);
  assert.strictEqual(pending.actions.canResolveReturn, true);
  assert.strictEqual(pending.actions.canReturn, false);

  const failed = r.describeOrder(order({ status: "cancelled", refund: { status: "failed" } }), now);
  assert.strictEqual(failed.actions.canRetryRefund, true);
  const manual = r.describeOrder(order({ status: "returned", refund: { status: "manual" } }), now);
  assert.strictEqual(manual.actions.canMarkRefundPaid, true);
  assert.strictEqual(manual.actions.canRetryRefund, false);
});

test("describeOrder works on mongoose-style documents (toObject)", () => {
  const doc = { toObject: () => order({ status: "paid", paymentMethod: "online" }) };
  assert.deepStrictEqual(r.describeOrder(doc, now).actions.nextStatuses, ["shipped", "cancelled"]);
});
