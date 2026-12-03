const { describe, it } = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { verifyWebhookSignature, verifySignature } = require("../utils/payment");

const sign = (body, secret) => crypto.createHmac("sha256", secret).update(body).digest("hex");

describe("payment signatures", () => {
  it("accepts a webhook signed with the right secret over the exact bytes", () => {
    const raw = Buffer.from('{"event":"payment.captured"}');
    assert.strictEqual(verifyWebhookSignature(raw, sign(raw, "s3"), "s3"), true);
  });
  it("rejects wrong secret, changed body, empty signature and missing secret", () => {
    const raw = Buffer.from('{"a":1}');
    assert.strictEqual(verifyWebhookSignature(raw, sign(raw, "other"), "s3"), false);
    assert.strictEqual(verifyWebhookSignature(Buffer.from('{"a":2}'), sign(raw, "s3"), "s3"), false);
    assert.strictEqual(verifyWebhookSignature(raw, "", "s3"), false);
    assert.strictEqual(verifyWebhookSignature(raw, sign(raw, "s3"), ""), false);
    assert.strictEqual(verifyWebhookSignature(undefined, "x", "s3"), false);
  });
  it("checkout signature still verifies order_id|payment_id", () => {
    assert.strictEqual(verifySignature("order_1", "pay_1", sign("order_1|pay_1", "k"), "k"), true);
    assert.strictEqual(verifySignature("order_1", "pay_2", sign("order_1|pay_1", "k"), "k"), false);
  });
});
