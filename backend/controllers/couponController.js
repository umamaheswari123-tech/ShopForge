const mongoose = require("mongoose");
const Coupon = require("../models/Coupon");
const { couponError, couponDiscount } = require("../utils/pricing");
const { pickCouponFields } = require("../utils/helpers");

// POST /api/coupons/validate  { code, subtotal }  (preview only; the order re-checks everything)
const validateCoupon = async (req, res) => {
  try {
    const subtotal = Number(req.body.subtotal);
    if (!Number.isFinite(subtotal) || subtotal <= 0) return res.status(400).json({ message: "Invalid cart total" });
    const coupon = await Coupon.findOne({ code: String(req.body.code || "").trim().toUpperCase() });
    const err = couponError(coupon, subtotal);
    if (err) return res.status(400).json({ message: err });
    res.json({
      code: coupon.code,
      discount: couponDiscount(coupon, subtotal),
      description: coupon.type === "percent" ? `${coupon.value}% off` : `₹${coupon.value} off`,
    });
  } catch (err) {
    res.status(500).json({ message: "Could not check coupon" });
  }
};

const listCoupons = async (req, res) => {
  try {
    res.json(await Coupon.find({}).sort({ createdAt: -1 }).lean());
  } catch (err) {
    res.status(500).json({ message: "Could not load coupons" });
  }
};

const createCoupon = async (req, res) => {
  const r = pickCouponFields(req.body);
  if (r.error) return res.status(400).json({ message: r.error });
  try {
    res.status(201).json(await Coupon.create(r.data));
  } catch (err) {
    res.status(err.code === 11000 ? 400 : 500).json({ message: err.code === 11000 ? "Coupon code already exists" : "Could not create coupon" });
  }
};

const updateCoupon = async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ message: "Coupon not found" });
  const r = pickCouponFields(req.body);
  if (r.error) return res.status(400).json({ message: r.error });
  try {
    const c = await Coupon.findByIdAndUpdate(req.params.id, r.data, { new: true, runValidators: true });
    if (!c) return res.status(404).json({ message: "Coupon not found" });
    res.json(c);
  } catch (err) {
    res.status(err.code === 11000 ? 400 : 500).json({ message: err.code === 11000 ? "Coupon code already exists" : "Could not update coupon" });
  }
};

const deleteCoupon = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ message: "Coupon not found" });
    const c = await Coupon.findByIdAndDelete(req.params.id);
    if (!c) return res.status(404).json({ message: "Coupon not found" });
    res.json({ message: "Coupon deleted" });
  } catch (err) {
    res.status(500).json({ message: "Could not delete coupon" });
  }
};

module.exports = { validateCoupon, listCoupons, createCoupon, updateCoupon, deleteCoupon };
