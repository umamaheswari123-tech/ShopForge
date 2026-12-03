// Order helpers shared by the customer pages and the admin dashboard (unit-tested in utils/orders.test.js).
// The server decides what is allowed (order.actions); this file only decides how things are WORDED and DRAWN.
import { money } from "./format";

export const STATUS_LABEL = {
  pending: "Placed",
  paid: "Paid",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
  return_requested: "Return requested",
  returned: "Returned",
};
export const statusText = (s) => STATUS_LABEL[s] || String(s || "").replace(/_/g, " ");

// Same keys as the backend (utils/orderRules.js)
export const RETURN_REASONS = [
  { value: "damaged", label: "Item arrived damaged" },
  { value: "wrong_item", label: "Wrong item received" },
  { value: "not_as_described", label: "Not as described" },
  { value: "quality", label: "Quality not as expected" },
  { value: "size_fit", label: "Size / fit issue" },
  { value: "changed_mind", label: "Changed my mind" },
  { value: "other", label: "Other" },
];
export const reasonText = (value) => (RETURN_REASONS.find((r) => r.value === value) || { label: value || "" }).label;

export const shortId = (order) => String((order && order._id) || "").slice(-8).toUpperCase();

// Steps drawn in the order timeline: [{ key, label, done }]
export const timelineSteps = (order) => {
  const reached = new Set((order.statusHistory || []).map((h) => h.status));
  reached.add(order.status);
  const step = (key, label, done) => ({ key, label, done: !!done });
  const online = order.paymentMethod === "online";

  if (order.status === "cancelled") {
    const steps = [step("pending", "Placed", true)];
    if (order.paidAt) steps.push(step("paid", "Paid", true));
    steps.push(step("cancelled", "Cancelled", true));
    if (order.refund) steps.push(step("refund", order.refund.status === "processed" ? "Refunded" : "Refund", order.refund.status === "processed"));
    return steps;
  }

  const steps = [step("pending", "Placed", true)];
  if (online) steps.push(step("paid", "Paid", reached.has("paid") || !!order.paidAt));
  steps.push(step("shipped", "Shipped", reached.has("shipped")));
  steps.push(step("delivered", "Delivered", reached.has("delivered")));
  if (order.returnRequest) {
    steps.push(step("return_requested", "Return requested", true));
    if (order.returnRequest.status === "rejected") steps.push(step("rejected", "Return declined", true));
    else steps.push(step("returned", "Returned", order.status === "returned"));
  }
  return steps;
};

// One short, customer-friendly line about the money going back (or null when there is no refund)
export const refundText = (order) => {
  const rf = order && order.refund;
  if (!rf) return null;
  const amount = money(rf.amount);
  switch (rf.status) {
    case "processed":
      if (rf.method === "manual") return `${amount} refunded by the store`;
      return `${amount} refunded${rf.method === "demo" ? " (demo payment)" : " to your original payment method"}`;
    case "manual": return `${amount} refund approved. The store will pay it back to you (cash on delivery order)`;
    case "failed": return `Your ${amount} refund is taking longer than usual. We are on it`;
    default: return `${amount} refund is being processed`;
  }
};

export const formatDate = (d) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");
export const formatDateTime = (d) => (d ? new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");

// ---- checkout idempotency ----
// One key per checkout attempt. If the network drops and the customer taps "Place order" again, the SAME key is sent,
// so the server returns the order it already made instead of creating (and charging for) a second one.
// If anything in the order changes (cart, address, coupon, payment), a fresh key is used.
export const makeIdempotencyKey = () => {
  const c = typeof window !== "undefined" ? window.crypto : undefined;
  if (c && typeof c.randomUUID === "function") return `co-${c.randomUUID()}`;
  return `co-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
};

export const checkoutSignature = ({ items, address, payment, coupon }) =>
  JSON.stringify([
    [...items].map((i) => [String(i.productId), Number(i.quantity)]).sort((a, b) => a[0].localeCompare(b[0])),
    [address.fullName, address.phone, address.street, address.city, address.state, address.pincode],
    payment,
    coupon || "",
  ]);

// Keeps {sig, key}: returns the stored key while the order is unchanged, a new one otherwise
export const keyForCheckout = (store, signature) => {
  if (!store.sig || store.sig !== signature) {
    store.sig = signature;
    store.key = makeIdempotencyKey();
  }
  return store.key;
};
