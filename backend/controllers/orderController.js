const crypto = require("crypto");
const mongoose = require("mongoose");
const Order = require("../models/Order");
const Product = require("../models/Product");
const Coupon = require("../models/Coupon");
const User = require("../models/User");
const { normalizeOrderItems, validateAddress } = require("../utils/helpers");
const { cleanText, cleanAddress } = require("../utils/sanitize");
const { couponError, couponDiscount, computeTotals } = require("../utils/pricing");
const {
  isRazorpayEnabled, verifySignature, verifyWebhookSignature, findCapturedPayment, createRazorpayOrder, createRazorpayRefund, isDemoPayment,
} = require("../utils/payment");
const { sendMail } = require("../utils/mailer");
const rules = require("../utils/orderRules");

const validId = (id) => mongoose.Types.ObjectId.isValid(id);
const httpError = (status, message) => Object.assign(new Error(message), { status });
const finalPrice = (p) => Math.round(p.price * (1 - (p.discountPercentage || 0) / 100));
const view = (order) => rules.describeOrder(order); // order + `actions` the UI may show
const STALE = { message: "This order was just updated by someone else. Please refresh and try again." };
const shortId = (order) => String(order._id).slice(-8).toUpperCase();
const header = (req, name) => (typeof req.get === "function" ? req.get(name) : (req.headers || {})[name.toLowerCase()]);

// ---------- small building blocks ----------

// Atomically move an order from one of `from` statuses to `to`. Returns the updated order, or null if
// someone else changed it first. This is what stops double-cancel / double-refund races.
const moveOrder = (id, from, to, set = {}, extraFilter = {}) =>
  Order.findOneAndUpdate(
    { _id: id, status: { $in: [].concat(from) }, ...extraFilter },
    { $set: { status: to, ...set }, $push: { statusHistory: { status: to, at: new Date() } } },
    { new: true }
  );

// Put stock back (failed order / cancellation / accepted return)
const restoreStock = async (items) => {
  await Promise.all(
    items.map((i) => Product.updateOne({ _id: i.product || i.productId }, { $inc: { stock: i.quantity } }))
  );
};
const releaseCoupon = async (code) => {
  if (code) await Coupon.updateOne({ code, usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 } });
};

const razorpayInfo = (order) => ({
  keyId: process.env.RAZORPAY_KEY_ID,
  orderId: order.razorpayOrderId,
  amount: Math.round(order.totalAmount * 100),
  currency: "INR",
});

// Emails never throw and never block the response
const notifyCustomer = async (order, subject, body) => {
  try {
    const user = order.user && order.user.email ? order.user : await User.findById(order.user).select("name email");
    if (!user || !user.email) return;
    await sendMail({ to: user.email, subject: `${subject} #${shortId(order)}`, text: `Hi ${user.name},\n\n${body}\n\nShopForge` });
  } catch (err) {
    console.error("notifyCustomer failed:", err.message);
  }
};

const emailConfirmation = async (order, user) => {
  try {
  const lines = order.items.map((i) => `  - ${i.name} x ${i.quantity}  ₹${i.price * i.quantity}`).join("\n");
  await sendMail({
    to: user.email,
    subject: `Order confirmed #${shortId(order)}`,
    text: `Hi ${user.name},\n\nThanks for your order!\n\n${lines}\n\nSubtotal: ₹${order.subtotal}\nDiscount: -₹${order.discount}\nShipping: ₹${order.shippingFee}\nTotal: ₹${order.totalAmount}\n\nPayment: ${order.paymentMethod === "cod" ? "Cash on Delivery" : "Paid online"}\n\nShopForge`,
  });
  } catch (err) {
    console.error("emailConfirmation failed:", err.message); // an email problem must never break an order
  }
};

// ---------- refunds ----------

// Stable per order + amount: a retry after a timeout reuses it, so Razorpay can never refund twice.
const refundKey = (order) => `rf_${order._id}_${Math.round(order.refund.amount * 100)}`;

// Does the money step for an order whose refund is already claimed (refund.status === "processing").
// Always returns the updated order; a gateway error is saved as refund.status "failed" (admin can retry).
const executeRefund = async (order) => {
  const set = {};
  try {
    if (isDemoPayment(order.paymentId)) {
      Object.assign(set, { "refund.status": "processed", "refund.method": "demo", "refund.refundId": `DEMO-RF-${Date.now()}` });
    } else if (order.paymentMethod === "online" && order.paymentId && isRazorpayEnabled()) {
      const rf = await createRazorpayRefund(order.paymentId, order.refund.amount, refundKey(order));
      if (rf.status === "failed") throw new Error("Razorpay marked the refund as failed");
      Object.assign(set, { "refund.status": "processed", "refund.method": "razorpay", "refund.refundId": String(rf.id || "") });
    } else {
      // Nothing to reverse at a gateway (cash on delivery): the store pays the customer by hand
      Object.assign(set, { "refund.status": "manual", "refund.method": "manual" });
    }
    set["refund.error"] = "";
    set["refund.processedAt"] = new Date();
  } catch (e) {
    console.error("Refund failed:", e.message);
    set["refund.status"] = "failed";
    set["refund.error"] = String(e.message).slice(0, 300);
  }
  return Order.findOneAndUpdate({ _id: order._id }, { $set: set }, { new: true });
};

// Claim the (single) refund slot of an order, then run it. null = a refund already exists.
const startRefund = async (order, amount) => {
  const claimed = await Order.findOneAndUpdate(
    { _id: order._id, refund: { $exists: false } },
    { $set: { refund: { status: "processing", amount, requestedAt: new Date() } } },
    { new: true }
  );
  return claimed ? executeRefund(claimed) : null;
};

// An approved return becomes "returned" only once the refund really went through (or is a manual payout).
const finishReturnIfRefunded = async (order) => {
  const rr = order && order.returnRequest;
  const rf = order && order.refund;
  if (order && order.status === "return_requested" && rr && rr.status === "approved" && rf && ["processed", "manual"].includes(rf.status)) {
    return (await moveOrder(order._id, "return_requested", "returned")) || order;
  }
  return order;
};

// Cancel (customer, admin or the 30-minute expiry): atomic, restores stock + coupon, refunds a paid order.
const cancelAndRefund = async (id, by, from = ["pending", "paid"]) => {
  const cancelled = await moveOrder(id, from, "cancelled", { cancelledAt: new Date(), cancelledBy: by });
  if (!cancelled) return null;
  await restoreStock(cancelled.items);
  await releaseCoupon(cancelled.couponCode);
  if (cancelled.paidAt) {
    const refunded = await startRefund(cancelled, cancelled.totalAmount);
    if (refunded) {
      notifyCustomer(refunded, "Order cancelled", refunded.refund.status === "failed"
        ? `Your order was cancelled. We are processing your refund of ₹${refunded.refund.amount} and will email you once it is done.`
        : `Your order was cancelled and ₹${refunded.refund.amount} is being refunded to you.`);
      return refunded;
    }
  } else {
    notifyCustomer(cancelled, "Order cancelled", "Your order was cancelled.");
  }
  return cancelled;
};

// ---------- place order (idempotent) ----------

const IDEMPOTENCY_KEY = /^[A-Za-z0-9_.:-]{8,100}$/;

// Same request => same fingerprint. Used to tell "retry of the same order" from "key reused for another order".
const requestFingerprint = (items, address, paymentMethod, couponCode) =>
  crypto.createHash("sha256").update(JSON.stringify({
    items: [...items].sort((a, b) => a.productId.localeCompare(b.productId)).map((i) => [i.productId, i.quantity]),
    address: [address.fullName, address.phone, address.street, address.city, address.state, address.pincode],
    paymentMethod,
    couponCode,
  })).digest("hex");

const replayResponse = (res, prior, fingerprint) => {
  if (prior.idempotencyHash && prior.idempotencyHash !== fingerprint) {
    return res.status(422).json({ message: "This Idempotency-Key was already used for a different order" });
  }
  const razorpay = prior.status === "pending" && prior.razorpayOrderId ? razorpayInfo(prior) : null;
  return res.status(200).json({ ...view(prior), razorpay, idempotentReplay: true });
};

// POST /api/orders
// header: Idempotency-Key (optional, recommended)   body: { items: [{ productId, quantity }], shippingAddress, paymentMethod, couponCode }
// Sending the same key again returns the SAME order (200, idempotentReplay: true) instead of creating a second one.
const placeOrder = async (req, res) => {
  const reserved = []; // stock already deducted (for rollback)
  let couponCode = "";
  try {
    const rawKey = header(req, "Idempotency-Key");
    const idemKey = rawKey === undefined || rawKey === null || String(rawKey).trim() === "" ? null : String(rawKey).trim();
    if (idemKey && !IDEMPOTENCY_KEY.test(idemKey)) {
      return res.status(400).json({ message: "Invalid Idempotency-Key (use 8-100 letters, numbers, - _ . :)" });
    }

    const norm = normalizeOrderItems(req.body.items);
    if (norm.error) return res.status(400).json({ message: norm.error });
    const address = cleanAddress(req.body.shippingAddress);
    const addrError = validateAddress(address);
    if (addrError) return res.status(400).json({ message: addrError });

    const paymentMethod = req.body.paymentMethod === "online" ? "online" : "cod";
    const requestedCoupon = req.body.couponCode ? cleanText(req.body.couponCode, { max: 30 }).toUpperCase() : "";
    const fingerprint = requestFingerprint(norm.items, address, paymentMethod, requestedCoupon);

    const idemId = idemKey ? `${req.user._id}:${idemKey}` : null;
    if (idemId) {
      const prior = await Order.findOne({ idempotencyId: idemId });
      if (prior) return replayResponse(res, prior, fingerprint);
    }

    const orderItems = [];
    let subtotal = 0;

    for (const item of norm.items) {
      if (!validId(item.productId)) throw httpError(404, "A product in your cart no longer exists");
      // Atomic: only deducts if enough stock remains, so concurrent orders can't oversell
      const product = await Product.findOneAndUpdate(
        { _id: item.productId, stock: { $gte: item.quantity } },
        { $inc: { stock: -item.quantity } },
        { new: true }
      );
      if (!product) {
        const exists = await Product.findById(item.productId).select("name stock");
        throw exists ? httpError(400, `Only ${exists.stock} left of ${exists.name}`) : httpError(404, "A product in your cart no longer exists");
      }
      reserved.push({ product: product._id, quantity: item.quantity });
      const price = finalPrice(product);
      orderItems.push({ product: product._id, name: product.name, image: product.imageUrl, quantity: item.quantity, price });
      subtotal += price * item.quantity;
    }

    let discount = 0;
    if (requestedCoupon) {
      const coupon = await Coupon.findOne({ code: requestedCoupon });
      const err = couponError(coupon, subtotal);
      if (err) throw httpError(400, err);
      // claim one use (atomic when the coupon has a limit)
      const claimed = await Coupon.findOneAndUpdate(
        coupon.usageLimit > 0 ? { _id: coupon._id, usedCount: { $lt: coupon.usageLimit } } : { _id: coupon._id },
        { $inc: { usedCount: 1 } }
      );
      if (!claimed) throw httpError(400, "This coupon has reached its usage limit");
      couponCode = coupon.code;
      discount = couponDiscount(coupon, subtotal);
    }

    const totals = computeTotals(subtotal, discount);
    const useGateway = paymentMethod === "online" && isRazorpayEnabled();
    // Demo "online" (no gateway keys) is marked paid; with Razorpay the order waits for verified payment.
    const status = paymentMethod === "online" && !useGateway ? "paid" : "pending";

    let order;
    try {
      order = await Order.create({
        user: req.user._id,
        items: orderItems,
        subtotal: totals.subtotal, discount: totals.discount, shippingFee: totals.shipping, couponCode,
        totalAmount: totals.total,
        paymentMethod,
        status,
        statusHistory: [{ status, at: new Date() }],
        paymentId: status === "paid" ? `DEMO-${Date.now()}` : "",
        paidAt: status === "paid" ? new Date() : undefined,
        shippingAddress: address,
        idempotencyKey: idemKey || undefined,
        idempotencyId: idemId || undefined,
        idempotencyHash: idemId ? fingerprint : undefined,
      });
    } catch (e) {
      // Two identical requests raced: the unique index let only one order in. Undo OUR stock/coupon and
      // hand back the winner's order.
      if (idemId && e && e.code === 11000) {
        await restoreStock(reserved).catch(() => {});
        await releaseCoupon(couponCode).catch(() => {});
        reserved.length = 0;
        couponCode = "";
        const prior = await Order.findOne({ idempotencyId: idemId });
        if (prior) return replayResponse(res, prior, fingerprint);
      }
      throw e;
    }

    let razorpay = null;
    if (useGateway) {
      try {
        const rp = await createRazorpayOrder(order.totalAmount, order._id);
        order.razorpayOrderId = rp.id;
        await order.save();
        razorpay = razorpayInfo(order);
      } catch (e) {
        console.error("Razorpay order failed:", e.message);
        await Order.deleteOne({ _id: order._id });
        throw httpError(502, "Payment service is unavailable right now. Please try again or choose Cash on Delivery.");
      }
    } else {
      emailConfirmation(order, req.user); // fire-and-forget, never throws
    }
    res.status(201).json({ ...view(order), razorpay });
  } catch (err) {
    if (reserved.length) await restoreStock(reserved).catch(() => {});
    await releaseCoupon(couponCode).catch(() => {});
    res.status(err.status || 500).json({ message: err.status ? err.message : "Order failed, please try again" });
  }
};

// ---------- payment ----------

// POST /api/orders/:id/verify  (after Razorpay checkout succeeds in the browser)
const verifyPayment = async (req, res) => {
  try {
    if (!validId(req.params.id)) return res.status(404).json({ message: "Order not found" });
    const order = await Order.findOne({ _id: req.params.id, user: req.user._id });
    if (!order) return res.status(404).json({ message: "Order not found" });
    if (order.paymentMethod === "online" && order.paidAt) return res.json(view(order)); // idempotent
    if (order.status !== "pending") return res.status(400).json({ message: `Order is ${order.status.replace("_", " ")}` });

    const { razorpay_payment_id, razorpay_order_id, razorpay_signature } = req.body || {};
    const paymentId = String(razorpay_payment_id || "").slice(0, 64);
    if (razorpay_order_id !== order.razorpayOrderId || !verifySignature(order.razorpayOrderId, paymentId, razorpay_signature)) {
      return res.status(400).json({ message: "Payment verification failed" });
    }
    const paid = await moveOrder(order._id, "pending", "paid", { paymentId, paidAt: new Date() });
    if (!paid) {
      const again = await Order.findOne({ _id: order._id });
      return again && again.paidAt ? res.json(view(again)) : res.status(409).json(STALE);
    }
    emailConfirmation(paid, req.user);
    res.json(view(paid));
  } catch (err) {
    res.status(500).json({ message: "Could not verify payment" });
  }
};

// GET /api/orders/:id/pay  (resume payment for an unpaid online order)
const getPaymentInfo = async (req, res) => {
  try {
    if (!validId(req.params.id)) return res.status(404).json({ message: "Order not found" });
    const order = await Order.findOne({ _id: req.params.id, user: req.user._id });
    if (!order) return res.status(404).json({ message: "Order not found" });
    if (order.status !== "pending" || !order.razorpayOrderId) return res.status(400).json({ message: "Nothing to pay for this order" });
    res.json(razorpayInfo(order));
  } catch (err) {
    res.status(500).json({ message: "Could not start payment" });
  }
};

// ---------- reading orders ----------

const getMyOrders = async (req, res) => {
  try {
    const orders = await Order.find({ user: req.user._id }).sort({ createdAt: -1 }).lean();
    res.json(orders.map(view));
  } catch (err) {
    res.status(500).json({ message: "Could not load orders" });
  }
};

// GET /api/orders/:id  (owner or admin) - used by the invoice page
const getOrderById = async (req, res) => {
  try {
    if (!validId(req.params.id)) return res.status(404).json({ message: "Order not found" });
    const order = await Order.findById(req.params.id).populate("user", "name email").lean();
    if (!order) return res.status(404).json({ message: "Order not found" });
    const ownerId = String(order.user && order.user._id);
    if (ownerId !== String(req.user._id) && req.user.role !== "admin") return res.status(404).json({ message: "Order not found" });
    res.json(view(order));
  } catch (err) {
    res.status(500).json({ message: "Could not load order" });
  }
};

// GET /api/orders?status=  (admin)
const getAllOrders = async (req, res) => {
  try {
    const filter = {};
    if (req.query.status !== undefined) {
      if (!rules.STATUSES.includes(req.query.status)) return res.status(400).json({ message: "Invalid status filter" });
      filter.status = req.query.status;
    }
    const orders = await Order.find(filter).populate("user", "name email").sort({ createdAt: -1 }).limit(200).lean();
    res.json(orders.map(view));
  } catch (err) {
    res.status(500).json({ message: "Could not load orders" });
  }
};

// ---------- cancel / status (admin) ----------

// PUT /api/orders/:id/cancel (owner, only before shipping)
const cancelOrder = async (req, res) => {
  try {
    if (!validId(req.params.id)) return res.status(404).json({ message: "Order not found" });
    const order = await Order.findOne({ _id: req.params.id, user: req.user._id });
    if (!order) return res.status(404).json({ message: "Order not found" });
    if (!rules.canCancel(order)) {
      return res.status(400).json({ message: `Cannot cancel an order that is ${order.status.replace("_", " ")}` });
    }
    const result = await cancelAndRefund(order._id, "customer");
    if (!result) return res.status(409).json(STALE);
    res.json(view(result));
  } catch (err) {
    res.status(500).json({ message: "Could not cancel order" });
  }
};

// PUT /api/orders/:id/status (admin) - only moves the order forward along the allowed path
const updateOrderStatus = async (req, res) => {
  try {
    const { status } = req.body;
    if (!["shipped", "delivered", "cancelled"].includes(status)) {
      return res.status(400).json({ message: "Status must be shipped, delivered or cancelled (payments and returns have their own actions)" });
    }
    if (!validId(req.params.id)) return res.status(404).json({ message: "Order not found" });
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ message: "Order not found" });
    if (order.status === status) return res.json(view(order)); // already there - nothing to do
    if (!rules.adminNextStatuses(order).includes(status)) {
      return res.status(400).json({ message: `Cannot move an order from ${order.status.replace("_", " ")} to ${status}` });
    }

    let result;
    if (status === "cancelled") {
      result = await cancelAndRefund(order._id, "admin");
    } else {
      const set = {};
      if (status === "delivered") {
        set.deliveredAt = new Date(); // starts the return window
        if (!order.paidAt) set.paidAt = new Date(); // cash on delivery: money is collected now
      }
      result = await moveOrder(order._id, order.status, status, set);
    }
    if (!result) return res.status(409).json(STALE);
    res.json(view(result));
  } catch (err) {
    res.status(500).json({ message: "Could not update order" });
  }
};

// ---------- returns ----------

// POST /api/orders/:id/return  { reason, comment }  (owner, delivered orders, inside the return window)
const requestReturn = async (req, res) => {
  try {
    if (!validId(req.params.id)) return res.status(404).json({ message: "Order not found" });
    const order = await Order.findOne({ _id: req.params.id, user: req.user._id });
    if (!order) return res.status(404).json({ message: "Order not found" });

    const blocked = rules.returnBlockReason(order);
    if (blocked) return res.status(400).json({ message: blocked });

    const reason = String(req.body.reason || "");
    if (!Object.prototype.hasOwnProperty.call(rules.RETURN_REASONS, reason)) {
      return res.status(400).json({ message: "Please choose a reason for the return" });
    }
    const comment = cleanText(req.body.comment, { max: 500, multiline: true });
    if (reason === "other" && !comment) return res.status(400).json({ message: "Please tell us what went wrong" });

    const updated = await moveOrder(
      order._id, "delivered", "return_requested",
      { returnRequest: { status: "requested", reason, comment, requestedAt: new Date() } },
      { returnRequest: { $exists: false } }
    );
    if (!updated) return res.status(409).json(STALE);
    res.status(201).json(view(updated));
  } catch (err) {
    res.status(500).json({ message: "Could not request the return" });
  }
};

// PUT /api/orders/:id/return  { action: "approve" | "reject", adminNote, refundAmount? }  (admin)
// approve: stock goes back, the customer is refunded (default: order total minus the delivery charge)
const resolveReturn = async (req, res) => {
  try {
    if (!validId(req.params.id)) return res.status(404).json({ message: "Order not found" });
    const { action } = req.body;
    if (action !== "approve" && action !== "reject") return res.status(400).json({ message: "Action must be approve or reject" });
    const adminNote = cleanText(req.body.adminNote, { max: 500, multiline: true });

    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ message: "Order not found" });
    if (order.status !== "return_requested" || !order.returnRequest || order.returnRequest.status !== "requested") {
      return res.status(400).json({ message: "There is no pending return request for this order" });
    }

    const now = new Date();
    const guard = { _id: order._id, status: "return_requested", "returnRequest.status": "requested" };

    if (action === "reject") {
      if (!adminNote) return res.status(400).json({ message: "Add a note explaining why the return was rejected" });
      const rejected = await Order.findOneAndUpdate(
        guard,
        { $set: { status: "delivered", "returnRequest.status": "rejected", "returnRequest.resolvedAt": now, "returnRequest.adminNote": adminNote } },
        { new: true }
      );
      if (!rejected) return res.status(409).json(STALE);
      notifyCustomer(rejected, "Return request update", `We could not accept your return request.\n\nReason: ${adminNote}`);
      return res.json(view(rejected));
    }

    const raw = req.body.refundAmount;
    const amount = raw === undefined || raw === null || raw === "" ? rules.refundableOnReturn(order) : Number(raw);
    if (!Number.isFinite(amount) || amount <= 0 || amount > order.totalAmount) {
      return res.status(400).json({ message: `Refund must be more than ₹0 and at most ₹${order.totalAmount}` });
    }
    const claimed = await Order.findOneAndUpdate(
      guard,
      {
        $set: {
          "returnRequest.status": "approved", "returnRequest.resolvedAt": now, "returnRequest.adminNote": adminNote,
          refund: { status: "processing", amount: Math.round(amount * 100) / 100, requestedAt: now },
        },
      },
      { new: true }
    );
    if (!claimed) return res.status(409).json(STALE); // another admin click got there first
    await restoreStock(claimed.items); // only the winner of the claim reaches this line
    const refunded = await executeRefund(claimed);
    const finished = await finishReturnIfRefunded(refunded);
    notifyCustomer(finished, "Return approved", `Your return was approved and ₹${claimed.refund.amount} is being refunded to you.${adminNote ? `\n\nNote: ${adminNote}` : ""}`);
    res.json(view(finished));
  } catch (err) {
    res.status(500).json({ message: "Could not process the return" });
  }
};

// POST /api/orders/:id/refund (admin)
//   refund "failed": try the gateway again (same idempotency key => cannot refund twice)
//   refund "manual": the store paid the customer by hand -> mark as paid out
const retryRefund = async (req, res) => {
  try {
    if (!validId(req.params.id)) return res.status(404).json({ message: "Order not found" });
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ message: "Order not found" });
    const rf = order.refund;
    if (!rf || !["failed", "manual"].includes(rf.status)) {
      return res.status(400).json({ message: "No refund needs attention on this order" });
    }

    if (rf.status === "manual") {
      const paidOut = await Order.findOneAndUpdate(
        { _id: order._id, "refund.status": "manual" },
        { $set: { "refund.status": "processed", "refund.processedAt": new Date() } },
        { new: true }
      );
      return paidOut ? res.json(view(paidOut)) : res.status(409).json(STALE);
    }

    const claimed = await Order.findOneAndUpdate(
      { _id: order._id, "refund.status": "failed" },
      { $set: { "refund.status": "processing", "refund.error": "" } },
      { new: true }
    );
    if (!claimed) return res.status(409).json(STALE);
    const refunded = await executeRefund(claimed);
    const finished = await finishReturnIfRefunded(refunded);
    if (finished.refund && finished.refund.status === "processed") {
      notifyCustomer(finished, "Refund processed", `Your refund of ₹${finished.refund.amount} has been processed.`);
    }
    res.json(view(finished));
  } catch (err) {
    res.status(500).json({ message: "Could not retry the refund" });
  }
};

// ---------- stats / housekeeping ----------

// GET /api/orders/stats (admin)
const getStats = async (req, res) => {
  try {
    const [byStatus, users, lowStock, products, featured] = await Promise.all([
      Order.aggregate([
        {
          $group: {
            _id: "$status", count: { $sum: 1 }, amount: { $sum: "$totalAmount" },
            refunded: { $sum: { $cond: [{ $in: ["$refund.status", ["processed", "manual"]] }, "$refund.amount", 0] } },
          },
        },
      ]),
      User.countDocuments({}),
      Product.countDocuments({ stock: { $lte: 5 } }),
      Product.countDocuments({}),
      Product.countDocuments({ featured: true }),
    ]);
    const countOf = (s) => (byStatus.find((x) => x._id === s) || {}).count || 0;
    // Revenue = what customers paid minus what was refunded; cancelled orders never count.
    const revenue = byStatus.filter((s) => s._id !== "cancelled").reduce((a, s) => a + s.amount - s.refunded, 0);
    res.json({
      orders: byStatus.reduce((a, s) => a + s.count, 0),
      revenue,
      pending: countOf("pending"),
      returnsPending: countOf("return_requested"),
      refundedTotal: byStatus.reduce((a, s) => a + s.refunded, 0),
      users, lowStock, products, featured,
    });
  } catch (err) {
    res.status(500).json({ message: "Could not load stats" });
  }
};

// Cancels online orders nobody paid for within 30 minutes, so they can't hold stock forever.
// Money really was captured at Razorpay for this order (webhook, or found while checking before an expiry).
// Makes our order agree with it, so a paying customer is never left cancelled-without-refund.
//   pending            -> paid (normal order, browser just never called /verify)
//   cancelled, unpaid  -> record the payment, then refund it in full (stock/coupon were already restored)
const applyCapturedPayment = async (order, paymentId, amountPaise) => {
  if (order.paidAt) return "already_paid";
  if (amountPaise != null && Math.round(order.totalAmount * 100) !== Number(amountPaise)) {
    console.error(`Payment ${paymentId} amount ${amountPaise} does not match order ${order._id} total ${order.totalAmount}`);
    return "amount_mismatch";
  }
  const paidAt = new Date();
  const paid = await moveOrder(order._id, "pending", "paid", { paymentId, paidAt }, { paidAt: null });
  if (paid) {
    notifyCustomer(paid, "Order confirmed", `We received your payment of ₹${paid.totalAmount}. Your order is confirmed.`);
    return "paid";
  }
  const late = await Order.findOneAndUpdate(
    { _id: order._id, status: "cancelled", paidAt: null },
    { $set: { paymentId, paidAt } },
    { new: true }
  );
  if (late) {
    const refunded = await startRefund(late, late.totalAmount);
    if (refunded) notifyCustomer(refunded, "Payment refunded", `Your order had already been cancelled when your payment of ₹${refunded.refund.amount} arrived, so it is being refunded to you.`);
    return "refunded";
  }
  return "ignored";
};

// POST /api/payments/webhook  (Razorpay -> server; no login. The signature is the only credential)
const razorpayWebhook = async (req, res) => {
  try {
    if (!process.env.RAZORPAY_WEBHOOK_SECRET) return res.status(503).json({ message: "Webhook is not configured" });
    if (!verifyWebhookSignature(req.rawBody, header(req, "X-Razorpay-Signature"))) return res.status(400).json({ message: "Invalid signature" });
    const body = req.body || {};
    if (!["payment.captured", "order.paid"].includes(body.event)) return res.json({ ok: true, ignored: true });
    const pay = body.payload && body.payload.payment && body.payload.payment.entity;
    if (!pay || !pay.id || !pay.order_id) return res.json({ ok: true, ignored: true });
    const order = await Order.findOne({ razorpayOrderId: String(pay.order_id) });
    if (!order) return res.json({ ok: true, ignored: true });
    const result = await applyCapturedPayment(order, String(pay.id).slice(0, 64), pay.amount);
    res.json({ ok: true, result });
  } catch (err) {
    console.error("Webhook failed:", err.message);
    res.status(500).json({ message: "Webhook failed" }); // non-2xx makes Razorpay retry
  }
};

const expireUnpaidOrders = async (minutes = 30) => {
  try {
    const stale = await Order.find({
      paymentMethod: "online", status: "pending", razorpayOrderId: { $ne: "" },
      createdAt: { $lt: new Date(Date.now() - minutes * 60 * 1000) },
    }).limit(50);
    let expired = 0;
    // only still-"pending": an order paid a moment ago must never be expired
    for (const o of stale) {
      if (isRazorpayEnabled()) {
        // Before giving up on an order, ask Razorpay if the customer actually paid (browser may have closed before /verify).
        // If we cannot get an answer, leave the order for the next run instead of risking a cancel without refund.
        try {
          const captured = await findCapturedPayment(o.razorpayOrderId);
          if (captured) { await applyCapturedPayment(o, String(captured.id), captured.amount); continue; }
        } catch (e) {
          console.error(`Could not check payment for order ${o._id}:`, e.message);
          continue;
        }
      }
      if (await cancelAndRefund(o._id, "system", ["pending"])) expired++;
    }
    if (expired) console.log(`Expired ${expired} unpaid online order(s)`);
  } catch (err) {
    console.error("expireUnpaidOrders failed:", err.message);
  }
};

module.exports = {
  placeOrder, verifyPayment, getPaymentInfo, getMyOrders, getOrderById, cancelOrder,
  getAllOrders, updateOrderStatus, requestReturn, resolveReturn, retryRefund, getStats, expireUnpaidOrders,
  razorpayWebhook, applyCapturedPayment,
};
