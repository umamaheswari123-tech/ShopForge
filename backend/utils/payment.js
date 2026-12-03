const crypto = require("crypto");

// Real payments are on only when both keys are present; otherwise "online" is a clearly-labelled demo.
const isRazorpayEnabled = () => !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);

// Razorpay checkout signature: HMAC_SHA256(order_id + "|" + payment_id, key_secret)
const verifySignature = (orderId, paymentId, signature, secret = process.env.RAZORPAY_KEY_SECRET) => {
  if (!orderId || !paymentId || !signature || !secret) return false;
  const expected = crypto.createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

const createRazorpayOrder = async (amountRupees, receipt) => {
  const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString("base64");
  const res = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify({ amount: Math.round(amountRupees * 100), currency: "INR", receipt: String(receipt).slice(0, 40) }),
  });
  if (!res.ok) throw new Error(`Razorpay HTTP ${res.status}`);
  return res.json();
};

// "Online" payments without Razorpay keys are marked paid with a DEMO- id; refunds for them are demo too.
const isDemoPayment = (paymentId) => String(paymentId || "").startsWith("DEMO-");

// Refund (part of) a captured payment. The X-Refund-Idempotency header makes retries safe:
// the same key + same amount can never refund the customer twice (Razorpay replays the first result).
const createRazorpayRefund = async (paymentId, amountRupees, idempotencyKey) => {
  const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString("base64");
  const res = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/refund`, {
    method: "POST",
    headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json", "X-Refund-Idempotency": idempotencyKey },
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({ amount: Math.round(amountRupees * 100), speed: "normal" }),
  });
  if (!res.ok) {
    let detail = "";
    try { detail = ((await res.json()).error || {}).description || ""; } catch { /* no JSON body */ }
    throw new Error(`Razorpay refund failed (HTTP ${res.status})${detail ? `: ${detail}` : ""}`);
  }
  return res.json(); // { id: "rfnd_...", status: "pending" | "processed" | "failed", ... }
};

// Webhook signature: HMAC_SHA256(raw request body, webhook secret) - must use the exact bytes Razorpay sent
const verifyWebhookSignature = (rawBody, signature, secret = process.env.RAZORPAY_WEBHOOK_SECRET) => {
  if (!rawBody || !signature || !secret) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

// Asks Razorpay whether an order was actually paid (used before auto-cancelling an unpaid order).
// Returns the captured payment { id, amount(paise) } or null. Throws on network/HTTP errors so callers can skip safely.
const findCapturedPayment = async (razorpayOrderId) => {
  const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString("base64");
  const res = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(razorpayOrderId)}/payments`, {
    headers: { Authorization: `Basic ${auth}` },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Razorpay HTTP ${res.status}`);
  const body = await res.json();
  return (body.items || []).find((p) => p.status === "captured") || null;
};

module.exports = { verifyWebhookSignature, findCapturedPayment, isRazorpayEnabled, verifySignature, createRazorpayOrder, createRazorpayRefund, isDemoPayment };
