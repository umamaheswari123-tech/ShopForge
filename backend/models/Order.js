const mongoose = require("mongoose");
const { STATUSES } = require("../utils/orderRules");

const orderItemSchema = new mongoose.Schema({
  product: { type: mongoose.Schema.Types.ObjectId, ref: "Product", required: true },
  name: { type: String, required: true },
  image: { type: String, default: "" },
  quantity: { type: Number, required: true, min: 1 },
  price: { type: Number, required: true, min: 0 },
});

const addressSchema = new mongoose.Schema(
  {
    fullName: String, phone: String, street: String,
    city: String, state: String, pincode: String,
  },
  { _id: false }
);

// Customer asked to send the order back. requested -> approved | rejected (decided by an admin)
const returnRequestSchema = new mongoose.Schema(
  {
    status: { type: String, enum: ["requested", "approved", "rejected"], required: true },
    reason: { type: String, default: "" },
    comment: { type: String, default: "", maxlength: 500 },
    requestedAt: { type: Date, default: Date.now },
    resolvedAt: Date,
    adminNote: { type: String, default: "", maxlength: 500 },
  },
  { _id: false }
);

// Money going back to the customer (cancelled paid order, or approved return).
//   processing -> processed   gateway/demo refund done
//   processing -> failed      gateway error; an admin can retry (same idempotency key, so never doubled)
//   processing -> manual      no gateway payment to reverse (cash on delivery): store pays the customer by hand,
//                             then an admin marks it as paid out ("manual" -> "processed")
const refundSchema = new mongoose.Schema(
  {
    status: { type: String, enum: ["processing", "processed", "failed", "manual"], required: true },
    method: { type: String, enum: ["razorpay", "demo", "manual"] },
    amount: { type: Number, required: true, min: 0 },
    refundId: { type: String, default: "" },
    error: { type: String, default: "" },
    requestedAt: { type: Date, default: Date.now },
    processedAt: Date,
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    items: [orderItemSchema],
    shippingAddress: addressSchema,
    paymentMethod: { type: String, enum: ["cod", "online"], default: "cod" },
    subtotal: { type: Number, default: 0 },
    discount: { type: Number, default: 0 },
    shippingFee: { type: Number, default: 0 },
    couponCode: { type: String, default: "" },
    totalAmount: { type: Number, required: true },
    status: { type: String, enum: STATUSES, default: "pending" },
    paymentId: { type: String, default: "" },
    razorpayOrderId: { type: String, default: "" },
    paidAt: Date, // online: payment confirmed. COD: cash collected on delivery
    deliveredAt: Date, // starts the return window
    cancelledAt: Date,
    cancelledBy: { type: String, enum: ["customer", "admin", "system"] },
    statusHistory: [{ _id: false, status: String, at: { type: Date, default: Date.now } }],
    returnRequest: { type: returnRequestSchema, default: undefined },
    refund: { type: refundSchema, default: undefined },
    // Idempotency: the browser sends one Idempotency-Key per checkout attempt. `idempotencyId` is "<userId>:<key>"
    // and has a unique sparse index, so the same user + key can only ever create ONE order - even when two
    // identical requests arrive at the same moment. (Orders placed without a key simply have no such field.)
    idempotencyKey: { type: String },
    idempotencyId: { type: String, unique: true, sparse: true },
    idempotencyHash: { type: String }, // fingerprint of the request, to catch a key reused for a different order
  },
  { timestamps: true }
);

orderSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.model("Order", orderSchema);
