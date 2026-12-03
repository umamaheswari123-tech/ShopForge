// Small pure helpers (unit-tested in test/helpers.test.js)
const { cleanText, cleanUrl } = require("./sanitize");

const escapeRegex = (s = "") => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const isValidEmail = (email = "") => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim());
const MIN_PASSWORD = 8;

// Returns a positive integer or null
const toPositiveInt = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

const clamp = (n, min, max) => Math.min(Math.max(n, min), max);

// Merge duplicate productIds and validate quantities. Returns { items } or { error }.
const normalizeOrderItems = (items) => {
  if (!Array.isArray(items) || items.length === 0) return { error: "No items in order" };
  if (items.length > 50) return { error: "Too many items in one order" };
  const merged = new Map();
  for (const it of items) {
    const qty = toPositiveInt(it && it.quantity);
    if (!it || !it.productId || !qty) return { error: "Invalid item or quantity" };
    if (qty > 99) return { error: "Maximum 99 units per item" };
    const key = String(it.productId);
    merged.set(key, (merged.get(key) || 0) + qty);
  }
  return { items: [...merged].map(([productId, quantity]) => ({ productId, quantity })) };
};

const validateAddress = (a) => {
  if (!a || typeof a !== "object") return "Shipping address is required";
  const required = ["fullName", "phone", "street", "city", "state", "pincode"];
  for (const k of required) {
    if (!a[k] || !String(a[k]).trim()) return `Address field "${k}" is required`;
  }
  if (!/^\d{10}$/.test(String(a.phone).trim())) return "Phone must be 10 digits";
  if (!/^\d{6}$/.test(String(a.pincode).trim())) return "Pincode must be 6 digits";
  return null;
};

// Only allow known product fields from client input, cleaned as plain text.
// Throws an Error (shown to the admin as a 400) for an image link that is not allowed.
const pickProductFields = (body = {}) => {
  const out = {};
  const textFields = { name: [200, false], description: [2000, true], category: [50, false], brand: [100, false] };
  for (const [k, [max, multiline]] of Object.entries(textFields)) {
    if (body[k] !== undefined) out[k] = cleanText(body[k], { max, multiline });
  }
  if (out.category !== undefined) out.category = out.category.toLowerCase();
  if (body.imageUrl !== undefined) {
    const url = cleanUrl(body.imageUrl);
    if (cleanText(body.imageUrl, { max: 500 }) && !url) {
      throw new Error("Image must be an uploaded image, a /images/... path or an http(s) link");
    }
    out.imageUrl = url;
  }
  for (const k of ["price", "stock", "discountPercentage"]) {
    if (body[k] !== undefined && body[k] !== "") out[k] = Number(body[k]);
  }
  if (Array.isArray(body.images)) {
    out.images = body.images.map((s) => cleanUrl(s)).filter(Boolean).slice(0, 8);
  }
  if (body.featured !== undefined) out.featured = body.featured === true || body.featured === "true";
  return out;
};

// Flag the best products as "featured" when seeding: top rated / biggest discount, in stock,
// at most `perCategory` per category so the homepage shows a mix. Returns new objects.
const markFeatured = (products, n = 12, perCategory = 3) => {
  const score = (p) => (Number(p.rating) || 0) * 10 + (Number(p.discountPercentage) || 0);
  const ranked = products
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => (Number(p.stock) || 0) > 0)
    .sort((a, b) => score(b.p) - score(a.p));
  const perCat = {};
  const picked = new Set();
  for (const { p, i } of ranked) {
    if (picked.size >= n) break;
    const c = p.category || "";
    if ((perCat[c] || 0) >= perCategory) continue;
    perCat[c] = (perCat[c] || 0) + 1;
    picked.add(i);
  }
  return products.map((p, i) => ({ ...p, featured: picked.has(i) }));
};

// Average of review ratings, rounded to 1 decimal
const averageRating = (ratings = []) =>
  ratings.length ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10) / 10 : 0;

// Returns { rating, comment } or { error }
const validateReview = (body = {}) => {
  const rating = Number(body.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return { error: "Rating must be 1 to 5" };
  const comment = cleanText(body.comment, { max: 1000, multiline: true });
  return { rating, comment };
};

// Allowed coupon fields from admin input. Returns { data } or { error }.
const pickCouponFields = (b = {}) => {
  const code = String(b.code || "").trim().toUpperCase();
  if (!/^[A-Z0-9_-]{3,30}$/.test(code)) return { error: "Code must be 3-30 letters/numbers" };
  if (!["percent", "flat"].includes(b.type)) return { error: "Type must be percent or flat" };
  const value = Number(b.value);
  if (!Number.isFinite(value) || value < 1) return { error: "Value must be at least 1" };
  if (b.type === "percent" && value > 90) return { error: "Percent discount cannot exceed 90" };
  const data = {
    code, type: b.type, value,
    minOrder: Math.max(0, Number(b.minOrder) || 0),
    maxDiscount: Math.max(0, Number(b.maxDiscount) || 0),
    usageLimit: Math.max(0, parseInt(b.usageLimit, 10) || 0),
    active: b.active === undefined ? true : !!b.active,
    expiresAt: b.expiresAt ? new Date(b.expiresAt) : null,
  };
  if (data.expiresAt && isNaN(data.expiresAt)) return { error: "Invalid expiry date" };
  return { data };
};

module.exports = {
  MIN_PASSWORD, pickCouponFields, averageRating, validateReview,
  escapeRegex, isValidEmail, toPositiveInt, clamp,
  normalizeOrderItems, validateAddress, pickProductFields, markFeatured,
};
