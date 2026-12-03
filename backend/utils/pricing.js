// Pricing rules (pure functions - unit tested in test/pricing.test.js)
const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const freeAbove = () => num(process.env.FREE_SHIPPING_ABOVE, 499);
const shippingFee = () => num(process.env.SHIPPING_FEE, 49);

const calcShipping = (amount) => (amount <= 0 || amount >= freeAbove() ? 0 : shippingFee());

// Returns an error string, or null if the coupon can be used for this subtotal
const couponError = (c, subtotal, now = new Date()) => {
  if (!c || !c.active) return "Invalid coupon code";
  if (c.expiresAt && new Date(c.expiresAt) < now) return "This coupon has expired";
  if (c.minOrder > 0 && subtotal < c.minOrder) return `Add items worth ₹${c.minOrder} or more to use this coupon`;
  if (c.usageLimit > 0 && c.usedCount >= c.usageLimit) return "This coupon has reached its usage limit";
  return null;
};

const couponDiscount = (c, subtotal) => {
  let d = c.type === "percent" ? (subtotal * c.value) / 100 : c.value;
  if (c.type === "percent" && c.maxDiscount > 0) d = Math.min(d, c.maxDiscount);
  return Math.min(Math.max(Math.round(d), 0), subtotal); // never more than the cart value
};

const computeTotals = (subtotal, discount = 0) => {
  const shipping = calcShipping(subtotal - discount);
  return { subtotal, discount, shipping, total: subtotal - discount + shipping };
};

module.exports = { calcShipping, couponError, couponDiscount, computeTotals, freeAbove, shippingFee };
