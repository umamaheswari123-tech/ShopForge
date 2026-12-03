// Order lifecycle rules in ONE place (pure functions, unit-tested in test/orderRules.test.js).
// The API attaches `actions` (from describeOrder) to every order it returns, so the frontend only
// renders what the server allows and never has to copy these rules.
//
//   pending ──► paid ──► shipped ──► delivered ──► return_requested ──► returned
//      │         │                       │               │
//      └─────────┴──► cancelled          └───────────────┴──► back to delivered (return rejected)
//
//   COD:    pending ──► shipped (cash is collected on delivery, which also marks it paid)
//   Online: pending means "payment not done yet"; it can only be paid (via gateway verify) or cancelled.

const STATUSES = ["pending", "paid", "shipped", "delivered", "cancelled", "return_requested", "returned"];

const RETURN_REASONS = {
  damaged: "Item arrived damaged",
  wrong_item: "Wrong item received",
  not_as_described: "Not as described",
  quality: "Quality not as expected",
  size_fit: "Size / fit issue",
  changed_mind: "Changed my mind",
  other: "Other",
};

const DAY_MS = 24 * 60 * 60 * 1000;

// 0 switches returns off completely
const returnWindowDays = () => {
  const n = Number(process.env.RETURN_WINDOW_DAYS);
  return process.env.RETURN_WINDOW_DAYS !== undefined && process.env.RETURN_WINDOW_DAYS !== "" && Number.isFinite(n) && n >= 0 ? n : 7;
};

const deliveredAtOf = (order) => {
  if (order.deliveredAt) return new Date(order.deliveredAt);
  const entry = (order.statusHistory || []).filter((h) => h.status === "delivered").pop();
  return new Date(entry ? entry.at : order.updatedAt || order.createdAt || Date.now());
};

const returnDeadline = (order, days = returnWindowDays()) => new Date(deliveredAtOf(order).getTime() + days * DAY_MS);

// Statuses an ADMIN may set through PUT /orders/:id/status.
// Payment (verify), returns and refunds have their own endpoints so money never moves by a status flip.
const adminNextStatuses = (order) => {
  switch (order.status) {
    case "pending": return order.paymentMethod === "cod" ? ["shipped", "cancelled"] : ["cancelled"];
    case "paid": return ["shipped", "cancelled"];
    case "shipped": return ["delivered"];
    default: return [];
  }
};

const canCancel = (order) => order.status === "pending" || order.status === "paid";

// null when a return may be requested, otherwise a customer-friendly reason why not
const returnBlockReason = (order, now = new Date(), days = returnWindowDays()) => {
  if (days <= 0) return "Returns are not available";
  if (order.returnRequest || order.status === "return_requested" || order.status === "returned") {
    return "A return was already requested for this order";
  }
  if (order.status !== "delivered") return "Only delivered orders can be returned";
  if (now.getTime() > returnDeadline(order, days).getTime()) return `The ${days}-day return window has ended`;
  return null;
};

const canRequestReturn = (order, now, days) => returnBlockReason(order, now, days) === null;

// Default refund for an approved return: everything except the delivery charge
const refundableOnReturn = (order) => Math.max(0, (Number(order.totalAmount) || 0) - (Number(order.shippingFee) || 0));

const describeOrder = (order, now = new Date()) => {
  const o = order && typeof order.toObject === "function" ? order.toObject() : { ...order };
  const days = returnWindowDays();
  const rr = o.returnRequest;
  const rf = o.refund;
  return {
    ...o,
    actions: {
      canCancel: canCancel(o),
      canReturn: canRequestReturn(o, now, days),
      returnBlockedReason: o.status === "delivered" ? returnBlockReason(o, now, days) : null,
      returnDeadline: o.status === "delivered" && days > 0 ? returnDeadline(o, days).toISOString() : null,
      nextStatuses: adminNextStatuses(o),
      canResolveReturn: o.status === "return_requested" && !!rr && rr.status === "requested",
      canRetryRefund: !!rf && rf.status === "failed",
      canMarkRefundPaid: !!rf && rf.status === "manual",
      defaultReturnRefund: refundableOnReturn(o),
    },
  };
};

module.exports = {
  STATUSES, RETURN_REASONS, returnWindowDays, deliveredAtOf, returnDeadline,
  adminNextStatuses, canCancel, returnBlockReason, canRequestReturn, refundableOnReturn, describeOrder,
};
