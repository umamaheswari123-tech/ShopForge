import {
  timelineSteps, refundText, reasonText, statusText, shortId, makeIdempotencyKey, checkoutSignature, keyForCheckout, RETURN_REASONS,
} from "./orders";

const labels = (o) => timelineSteps(o).map((s) => `${s.label}${s.done ? "+" : "-"}`);

test("COD order timeline has no Paid step; online has one", () => {
  expect(labels({ status: "shipped", paymentMethod: "cod", statusHistory: [{ status: "pending" }, { status: "shipped" }] }))
    .toEqual(["Placed+", "Shipped+", "Delivered-"]);
  expect(labels({ status: "paid", paymentMethod: "online", paidAt: "2026-01-01", statusHistory: [{ status: "paid" }] }))
    .toEqual(["Placed+", "Paid+", "Shipped-", "Delivered-"]);
});

test("cancelled order shows Cancelled and the refund step", () => {
  expect(labels({ status: "cancelled", paymentMethod: "online", paidAt: "2026-01-01", refund: { status: "processed" } }))
    .toEqual(["Placed+", "Paid+", "Cancelled+", "Refunded+"]);
  expect(labels({ status: "cancelled", paymentMethod: "cod" })).toEqual(["Placed+", "Cancelled+"]);
  expect(labels({ status: "cancelled", paymentMethod: "online", paidAt: "x", refund: { status: "failed" } }).pop()).toBe("Refund-");
});

test("return steps follow the return request", () => {
  const base = { paymentMethod: "cod", statusHistory: [{ status: "shipped" }, { status: "delivered" }] };
  expect(labels({ ...base, status: "return_requested", returnRequest: { status: "requested" } }))
    .toEqual(["Placed+", "Shipped+", "Delivered+", "Return requested+", "Returned-"]);
  expect(labels({ ...base, status: "returned", returnRequest: { status: "approved" } }).pop()).toBe("Returned+");
  expect(labels({ ...base, status: "delivered", returnRequest: { status: "rejected" } }).pop()).toBe("Return declined+");
});

test("refund text for every refund state", () => {
  expect(refundText({})).toBeNull();
  expect(refundText({ refund: { status: "processing", amount: 500 } })).toMatch(/₹500 refund is being processed/);
  expect(refundText({ refund: { status: "processed", amount: 1500, method: "razorpay" } })).toMatch(/₹1,500 refunded to your original payment method/);
  expect(refundText({ refund: { status: "processed", amount: 10, method: "demo" } })).toMatch(/demo payment/);
  expect(refundText({ refund: { status: "processed", amount: 200, method: "manual" } })).toBe("₹200 refunded by the store");
  expect(refundText({ refund: { status: "manual", amount: 200 } })).toMatch(/store will pay it back/);
  expect(refundText({ refund: { status: "failed", amount: 200 } })).toMatch(/taking longer than usual/);
});

test("labels and ids", () => {
  expect(statusText("return_requested")).toBe("Return requested");
  expect(statusText("weird_new_status")).toBe("weird new status");
  expect(reasonText("damaged")).toBe("Item arrived damaged");
  expect(reasonText("something_else")).toBe("something_else");
  expect(shortId({ _id: "507f1f77bcf86cd799439011" })).toBe("CD799439011".slice(-8));
  expect(shortId(null)).toBe("");
  expect(RETURN_REASONS.map((r) => r.value)).toEqual(["damaged", "wrong_item", "not_as_described", "quality", "size_fit", "changed_mind", "other"]);
});

test("idempotency keys are valid for the server and unique", () => {
  const a = makeIdempotencyKey();
  expect(a).toMatch(/^[A-Za-z0-9_.:-]{8,100}$/);
  expect(makeIdempotencyKey()).not.toBe(a);
});

test("same order => same key (safe retry); changed order => new key", () => {
  const input = { items: [{ productId: "b", quantity: 1 }, { productId: "a", quantity: 2 }], address: { fullName: "R", phone: "1", street: "s", city: "c", state: "t", pincode: "5" }, payment: "cod", coupon: "" };
  const reordered = { ...input, items: [...input.items].reverse() };
  expect(checkoutSignature(input)).toBe(checkoutSignature(reordered));
  const store = {};
  const k1 = keyForCheckout(store, checkoutSignature(input));
  expect(keyForCheckout(store, checkoutSignature(reordered))).toBe(k1);
  expect(keyForCheckout(store, checkoutSignature({ ...input, payment: "online" }))).not.toBe(k1);
  expect(keyForCheckout({}, checkoutSignature({ ...input, coupon: "SAVE10" }))).not.toBe(k1);
});
