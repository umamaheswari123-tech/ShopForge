const test = require("node:test");
const assert = require("node:assert");
const h = require("../utils/helpers");

test("escapeRegex neutralises regex metacharacters", () => {
  assert.strictEqual(h.escapeRegex("a.b*(c)"), "a\\.b\\*\\(c\\)");
  assert.doesNotThrow(() => new RegExp(h.escapeRegex("([")));
});

test("isValidEmail", () => {
  assert.ok(h.isValidEmail("a@b.co"));
  assert.ok(!h.isValidEmail("nope"));
  assert.ok(!h.isValidEmail("a b@c.com"));
});

test("normalizeOrderItems merges duplicates and rejects bad input", () => {
  const ok = h.normalizeOrderItems([{ productId: "1", quantity: 2 }, { productId: "1", quantity: 3 }]);
  assert.deepStrictEqual(ok.items, [{ productId: "1", quantity: 5 }]);
  assert.ok(h.normalizeOrderItems([]).error);
  assert.ok(h.normalizeOrderItems([{ productId: "1", quantity: -1 }]).error);
  assert.ok(h.normalizeOrderItems([{ productId: "1", quantity: 1.5 }]).error);
  assert.ok(h.normalizeOrderItems([{ quantity: 1 }]).error);
  assert.ok(h.normalizeOrderItems([{ productId: "1", quantity: 100 }]).error);
});

test("validateAddress", () => {
  const good = { fullName: "A", phone: "9876543210", street: "s", city: "c", state: "st", pincode: "500001" };
  assert.strictEqual(h.validateAddress(good), null);
  assert.ok(h.validateAddress({ ...good, phone: "123" }));
  assert.ok(h.validateAddress({ ...good, pincode: "12" }));
  assert.ok(h.validateAddress(null));
  assert.ok(h.validateAddress({ ...good, city: " " }));
});

test("pickProductFields drops unknown fields (e.g. _id, role) and cleans text", () => {
  const out = h.pickProductFields({
    name: " <b>X</b> ", price: "10", _id: "evil", role: "admin", category: " <i>Home</i> ",
    images: ["/images/products/a.webp", "", "javascript:alert(1)", "https://cdn.example.com/b.png"],
  });
  assert.deepStrictEqual(out, { name: "X", price: 10, category: "home", images: ["/images/products/a.webp", "https://cdn.example.com/b.png"] });
});

test("pickProductFields rejects an unsafe image link instead of saving it", () => {
  assert.throws(() => h.pickProductFields({ imageUrl: "javascript:alert(1)" }), /Image must be/);
  assert.deepStrictEqual(h.pickProductFields({ imageUrl: "  " }), { imageUrl: "" }); // blank = no image
  assert.deepStrictEqual(h.pickProductFields({ imageUrl: "/images/products/a.webp" }), { imageUrl: "/images/products/a.webp" });
});

test("pickProductFields featured flag", () => {
  assert.strictEqual(h.pickProductFields({ featured: true }).featured, true);
  assert.strictEqual(h.pickProductFields({ featured: "true" }).featured, true);
  assert.strictEqual(h.pickProductFields({ featured: "yes please" }).featured, false);
  assert.strictEqual(h.pickProductFields({ featured: { $ne: 1 } }).featured, false);
  assert.ok(!("featured" in h.pickProductFields({ name: "a" })));
});

test("markFeatured picks best in-stock products, a few per category", () => {
  const mk = (name, category, rating, discount, stock = 10) => ({ name, category, rating, discountPercentage: discount, stock });
  const products = [
    mk("a", "fashion", 4.9, 10), mk("b", "fashion", 4.8, 10), mk("c", "fashion", 4.7, 10), mk("d", "fashion", 4.6, 10),
    mk("e", "home", 3.0, 5), mk("f", "home", 4.95, 0, 0), // best rated but out of stock
  ];
  const out = h.markFeatured(products, 10, 3);
  const names = out.filter((p) => p.featured).map((p) => p.name).sort();
  assert.deepStrictEqual(names, ["a", "b", "c", "e"]); // max 3 fashion, "d" skipped, "f" out of stock
  assert.strictEqual(products[0].featured, undefined); // input not mutated
  assert.strictEqual(h.markFeatured(products, 2, 3).filter((p) => p.featured).length, 2);
  assert.deepStrictEqual(h.markFeatured([], 5), []);
});

test("averageRating and validateReview", () => {
  assert.strictEqual(h.averageRating([]), 0);
  assert.strictEqual(h.averageRating([5, 4, 4]), 4.3);
  assert.ok(h.validateReview({ rating: 6 }).error);
  assert.ok(h.validateReview({ rating: 2.5 }).error);
  assert.deepStrictEqual(h.validateReview({ rating: "4", comment: "  good " }), { rating: 4, comment: "good" });
  assert.strictEqual(h.validateReview({ rating: 5, comment: "great <script>alert(1)</script>buy" }).comment, "great buy");
  assert.strictEqual(h.validateReview({ rating: 5, comment: { $gt: "" } }).comment, "");
});
