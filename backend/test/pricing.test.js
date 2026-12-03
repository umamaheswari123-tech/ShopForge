const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const p = require("../utils/pricing");
const pay = require("../utils/payment");
const { detectImageType } = require("../utils/image");
const h = require("../utils/helpers");

test("shipping is free at/above threshold, charged below, zero for empty", () => {
  assert.strictEqual(p.calcShipping(498), 49);
  assert.strictEqual(p.calcShipping(499), 0);
  assert.strictEqual(p.calcShipping(0), 0);
});

test("coupon rules: expiry, min order, limits, inactive", () => {
  const base = { active: true, type: "percent", value: 10, minOrder: 0, usageLimit: 0, usedCount: 0 };
  assert.strictEqual(p.couponError(base, 100), null);
  assert.ok(p.couponError(null, 100));
  assert.ok(p.couponError({ ...base, active: false }, 100));
  assert.ok(p.couponError({ ...base, expiresAt: new Date(Date.now() - 1000) }, 100));
  assert.ok(p.couponError({ ...base, minOrder: 500 }, 100));
  assert.ok(p.couponError({ ...base, usageLimit: 2, usedCount: 2 }, 100));
});

test("discount maths: percent cap, flat never exceeds cart", () => {
  assert.strictEqual(p.couponDiscount({ type: "percent", value: 20, maxDiscount: 0 }, 1000), 200);
  assert.strictEqual(p.couponDiscount({ type: "percent", value: 20, maxDiscount: 150 }, 1000), 150);
  assert.strictEqual(p.couponDiscount({ type: "flat", value: 500 }, 300), 300);
});

test("computeTotals adds shipping after discount", () => {
  assert.deepStrictEqual(p.computeTotals(600, 150), { subtotal: 600, discount: 150, shipping: 49, total: 499 });
  assert.deepStrictEqual(p.computeTotals(1000, 0), { subtotal: 1000, discount: 0, shipping: 0, total: 1000 });
});

test("Razorpay signature verification (valid, tampered, missing)", () => {
  const secret = "s3cret";
  const sig = crypto.createHmac("sha256", secret).update("order_1|pay_1").digest("hex");
  assert.ok(pay.verifySignature("order_1", "pay_1", sig, secret));
  assert.ok(!pay.verifySignature("order_1", "pay_2", sig, secret));
  assert.ok(!pay.verifySignature("order_1", "pay_1", "abc", secret));
  assert.ok(!pay.verifySignature("order_1", "pay_1", "", secret));
  assert.ok(!pay.verifySignature("order_1", "pay_1", sig, ""));
});

test("image type is detected from bytes; SVG/text/short buffers rejected", () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(10)]);
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20)]);
  const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(8)]);
  assert.strictEqual(detectImageType(png), "image/png");
  assert.strictEqual(detectImageType(jpg), "image/jpeg");
  assert.strictEqual(detectImageType(webp), "image/webp");
  assert.strictEqual(detectImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  assert.strictEqual(detectImageType(Buffer.from("hi")), null);
  assert.strictEqual(detectImageType("not a buffer"), null);
});

test("pickCouponFields validation", () => {
  assert.ok(h.pickCouponFields({ code: "a", type: "flat", value: 5 }).error);
  assert.ok(h.pickCouponFields({ code: "SAVE10", type: "percent", value: 95 }).error);
  assert.ok(h.pickCouponFields({ code: "SAVE10", type: "weird", value: 5 }).error);
  const ok = h.pickCouponFields({ code: " save10 ", type: "percent", value: 10, minOrder: "300" });
  assert.strictEqual(ok.data.code, "SAVE10");
  assert.strictEqual(ok.data.minOrder, 300);
});
