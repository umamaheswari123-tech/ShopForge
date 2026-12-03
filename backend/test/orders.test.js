// Tests order logic (atomic stock, rollback, cancel) using in-memory fake models - no DB needed.
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");

const A = "507f1f77bcf86cd799439011";
const B = "507f1f77bcf86cd799439012";
let stock, orders, coupons;

const fakeProduct = {
  async findOneAndUpdate(q, upd) {
    const id = String(q._id);
    if (!(id in stock) || stock[id].stock < q.stock.$gte) return null;
    stock[id].stock += upd.$inc.stock;
    return { _id: id, ...stock[id] };
  },
  findById: (id) => ({ select: async () => (stock[id] ? { name: stock[id].name, stock: stock[id].stock } : null) }),
  async updateOne(q, upd) { stock[String(q._id)].stock += upd.$inc.stock; },
};
const fakeOrder = {
  async create(doc) { const o = { _id: "o1", ...doc, async save() {}, toObject() { return { ...this }; } }; orders.push(o); return o; },
  async deleteOne() {},
};
const fakeCoupon = {
  async findOne({ code }) { return coupons[code] || null; },
  async findOneAndUpdate(q) {
    const c = Object.values(coupons).find((x) => String(x._id) === String(q._id));
    if (!c || (q.usedCount && q.usedCount.$lt !== undefined && c.usedCount >= q.usedCount.$lt)) return null;
    c.usedCount += 1; return c;
  },
  async updateOne({ code }) { if (coupons[code] && coupons[code].usedCount > 0) coupons[code].usedCount -= 1; },
};
const load = (rel, exp) => {
  const p = require.resolve(path.join("..", rel));
  require.cache[p] = { id: p, filename: p, loaded: true, exports: exp };
};
load("models/Product", fakeProduct);
load("models/Order", fakeOrder);
load("models/Coupon", fakeCoupon);
load("utils/mailer", { sendMail: async () => true });
const { placeOrder } = require("../controllers/orderController");

const addr = { fullName: "A", phone: "9876543210", street: "s", city: "c", state: "st", pincode: "500001" };
const run = async (body) => {
  const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await placeOrder({ body, user: { _id: "u1", name: "U", email: "u@t.com" } }, res);
  return res;
};
test.beforeEach(() => {
  stock = { [A]: { name: "A", price: 100, discountPercentage: 10, imageUrl: "/a.webp", stock: 5 }, [B]: { name: "B", price: 50, discountPercentage: 0, imageUrl: "", stock: 1 } };
  orders = [];
  coupons = {
    SAVE10: { _id: "c1", code: "SAVE10", type: "percent", value: 10, active: true, minOrder: 0, usageLimit: 0, usedCount: 0 },
    ONCE: { _id: "c2", code: "ONCE", type: "flat", value: 20, active: true, minOrder: 0, usageLimit: 1, usedCount: 1 },
    BIG: { _id: "c3", code: "BIG", type: "flat", value: 50, active: true, minOrder: 5000, usageLimit: 0, usedCount: 0 },
  };
});

test("successful order deducts stock and applies discount", async () => {
  const r = await run({ items: [{ productId: A, quantity: 2 }], shippingAddress: addr });
  assert.strictEqual(r.code, 201);
  assert.strictEqual(r.body.subtotal, 180); // 100 - 10% = 90 x 2
  assert.strictEqual(r.body.shippingFee, 49); // under free-shipping limit
  assert.strictEqual(r.body.totalAmount, 229);
  assert.strictEqual(stock[A].stock, 3);
});

test("failed item rolls back stock of earlier items (no phantom stock loss)", async () => {
  const r = await run({ items: [{ productId: A, quantity: 2 }, { productId: B, quantity: 5 }], shippingAddress: addr });
  assert.strictEqual(r.code, 400);
  assert.match(r.body.message, /Only 1 left/);
  assert.strictEqual(stock[A].stock, 5);
  assert.strictEqual(orders.length, 0);
});

test("cannot oversell", async () => {
  const r = await run({ items: [{ productId: B, quantity: 2 }], shippingAddress: addr });
  assert.strictEqual(r.code, 400);
  assert.strictEqual(stock[B].stock, 1);
});

test("rejects bad address and bad quantities", async () => {
  assert.strictEqual((await run({ items: [{ productId: A, quantity: 1 }], shippingAddress: { ...addr, phone: "1" } })).code, 400);
  assert.strictEqual((await run({ items: [{ productId: A, quantity: -3 }], shippingAddress: addr })).code, 400);
  assert.strictEqual((await run({ items: [{ productId: "not-an-id", quantity: 1 }], shippingAddress: addr })).code, 404);
  assert.strictEqual(stock[A].stock, 5);
});

test("coupon is applied by the server, and free shipping kicks in", async () => {
  stock[A].price = 1000; // 900 each after 10% product discount
  const r = await run({ items: [{ productId: A, quantity: 1 }], shippingAddress: addr, couponCode: "save10" });
  assert.strictEqual(r.code, 201);
  assert.strictEqual(r.body.discount, 90);
  assert.strictEqual(r.body.shippingFee, 0);
  assert.strictEqual(r.body.totalAmount, 810);
  assert.strictEqual(coupons.SAVE10.usedCount, 1);
});

test("bad coupons are rejected and stock is rolled back", async () => {
  for (const code of ["NOPE", "ONCE", "BIG"]) {
    const r = await run({ items: [{ productId: A, quantity: 1 }], shippingAddress: addr, couponCode: code });
    assert.strictEqual(r.code, 400, code);
  }
  assert.strictEqual(stock[A].stock, 5);
  assert.strictEqual(orders.length, 0);
});
