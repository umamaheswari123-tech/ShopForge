/**
 * End-to-end smoke test against a RUNNING backend + seeded database.
 *
 *   1) npm run dev            (in one terminal)
 *   2) npm run smoke          (in another)
 *
 * Env: API_URL (default http://localhost:5000/api), ADMIN_EMAIL, ADMIN_PASSWORD (from .env).
 * Creates one throw-away customer (smoke_<time>@test.com). Exits 1 if any check fails.
 */
require("dotenv").config();
const API = (process.env.API_URL || "http://localhost:5000/api").replace(/\/$/, "");
let passed = 0, failed = 0;

const call = async (method, url, body, token, headers = {}) => {
  const res = await fetch(API + url, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  return { status: res.status, data };
};
const check = (name, cond, extra = "") => {
  cond ? passed++ : failed++;
  console.log(`${cond ? "  PASS" : "  FAIL"}  ${name}${cond ? "" : "  -> " + extra}`);
};

(async () => {
  const addr = { fullName: "Smoke Test", phone: "9876543210", street: "1 Test St", city: "Hyderabad", state: "TS", pincode: "500001" };
  const email = `smoke_${Date.now()}@test.com`;

  console.log("Server");
  const h = await fetch(API.replace(/\/api$/, "") + "/health").then((r) => r.json()).catch(() => null);
  check("health endpoint reachable", !!h, "is the backend running?");
  check("database connected", h && h.db === "connected", JSON.stringify(h));
  if (!h) return finish();

  const cfg = (await call("GET", "/config")).data;
  check("public config (no secrets)", cfg && cfg.paymentGateway && cfg.freeShippingAbove > 0 && !JSON.stringify(cfg).includes("secret"));

  console.log("Auth");
  let r = await call("POST", "/auth/register", { name: "Smoke User", email, password: "secret1234" });
  check("register works", r.status === 201 && r.data.token, JSON.stringify(r.data));
  const token = r.data.token;
  check("register never grants admin", r.data.role === "customer");
  r = await call("POST", "/auth/register", { name: "x", email, password: "secret1234" });
  check("duplicate email rejected", r.status === 400);
  r = await call("POST", "/auth/login", { email, password: "wrong" });
  check("wrong password rejected", r.status === 401);
  r = await call("POST", "/auth/login", { email: email.toUpperCase(), password: "secret1234" });
  check("login works (email case-insensitive)", r.status === 200 && r.data.token);

  console.log("Products");
  r = await call("GET", "/products?limit=12");
  check("product list returns data", r.status === 200 && r.data.products.length > 0, JSON.stringify(r.data).slice(0, 120));
  check("catalog has 50+ products", r.data.total >= 50, `total=${r.data.total}`);
  check("every product has an image path", r.data.products.every((p) => p.imageUrl && !p.imageUrl.includes("placeholder")));
  check("pagination works", r.data.pages > 1);
  const page2 = await call("GET", "/products?limit=12&page=2");
  check("page 2 differs from page 1", page2.data.products[0]._id !== r.data.products[0]._id);
  r = await call("GET", "/products/categories");
  check("categories list", r.status === 200 && r.data.length >= 3, JSON.stringify(r.data).slice(0, 100));
  const cat = r.data[0].name;
  r = await call("GET", `/products?category=${cat}`);
  check("category filter", r.data.products.length > 0 && r.data.products.every((p) => p.category === cat));
  r = await call("GET", "/products?sort=price-asc&limit=20");
  const prices = r.data.products.map((p) => p.price);
  check("sort by price ascending", prices.every((v, i) => i === 0 || prices[i - 1] <= v));
  r = await call("GET", "/products?search=" + encodeURIComponent("(("));
  check("weird search text does not crash", r.status === 200);
  r = await call("GET", "/products/not-a-real-id");
  check("bad product id -> 404 (no crash)", r.status === 404);
  r = await call("GET", "/products?limit=20");
  const inStock = r.data.products.filter((p) => p.stock >= 3);
  const p1 = inStock[0], p2 = inStock[1];
  r = await call("GET", `/products/${p1._id}`);
  check("product detail", r.status === 200 && r.data.name === p1.name);
  r = await call("GET", `/products/${p1._id}/recommendations`);
  check("recommendations never fail (fallback works)", r.status === 200 && Array.isArray(r.data) && r.data.length > 0);

  console.log("Wishlist");
  r = await call("POST", `/wishlist/${p1._id}`, null, token);
  check("add to wishlist", r.status === 201);
  r = await call("GET", "/wishlist", null, token);
  check("wishlist lists product", r.data.some((p) => p._id === p1._id));
  r = await call("DELETE", `/wishlist/${p1._id}`, null, token);
  r = await call("GET", "/wishlist", null, token);
  check("remove from wishlist", !r.data.some((p) => p._id === p1._id));
  r = await call("GET", "/wishlist");
  check("wishlist needs login", r.status === 401);

  console.log("Orders");
  r = await call("POST", "/orders", { items: [{ productId: p1._id, quantity: 1 }], shippingAddress: addr });
  check("order without login rejected", r.status === 401);
  r = await call("POST", "/orders", { items: [{ productId: p1._id, quantity: 1 }], shippingAddress: { ...addr, phone: "12" } }, token);
  check("bad address rejected", r.status === 400);
  r = await call("POST", "/orders", { items: [{ productId: p1._id, quantity: -2 }], shippingAddress: addr }, token);
  check("negative quantity rejected", r.status === 400);
  r = await call("POST", "/orders", { items: [{ productId: p1._id, quantity: 999999 }], shippingAddress: addr }, token);
  check("oversell rejected", r.status === 400);
  const before1 = (await call("GET", `/products/${p1._id}`)).data.stock;
  const before2 = (await call("GET", `/products/${p2._id}`)).data.stock;
  // second item impossible -> whole order must fail AND first item's stock must be untouched
  r = await call("POST", "/orders", { items: [{ productId: p1._id, quantity: 1 }, { productId: p2._id, quantity: before2 + 5 }], shippingAddress: addr }, token);
  check("partly-impossible order fails", r.status === 400);
  check("failed order leaves stock unchanged (rollback)", (await call("GET", `/products/${p1._id}`)).data.stock === before1);
  r = await call("POST", "/orders", { items: [{ productId: p1._id, quantity: 2 }], shippingAddress: addr, paymentMethod: "cod" }, token);
  check("valid order created", r.status === 201 && r.data.status === "pending", JSON.stringify(r.data).slice(0, 150));
  const order = r.data;
  const expected = Math.round(p1.price * (1 - (p1.discountPercentage || 0) / 100)) * 2;
  check("total uses server price + discount", order.totalAmount === expected, `${order.totalAmount} vs ${expected}`);
  check("stock reduced by order", (await call("GET", `/products/${p1._id}`)).data.stock === before1 - 2);
  r = await call("GET", "/orders/myorders", null, token);
  check("order appears in my orders", r.data.some((o) => o._id === order._id));

  check("order total = subtotal - discount + shipping", order.totalAmount === order.subtotal - order.discount + order.shippingFee);
  check("order has status timeline", Array.isArray(order.statusHistory) && order.statusHistory.length === 1);
  r = await call("GET", `/orders/${order._id}`, null, token);
  check("owner can open own order (invoice)", r.status === 200 && r.data._id === order._id);
  const other = await call("POST", "/auth/register", { name: "Other", email: "other_" + email, password: "secret1234" });
  r = await call("GET", `/orders/${order._id}`, null, other.data.token);
  check("other customers cannot see my order", r.status === 404);
  r = await call("POST", `/orders/${order._id}/verify`, { razorpay_payment_id: "x", razorpay_order_id: "y", razorpay_signature: "z" }, token);
  check("fake payment proof rejected", r.status === 400);
  r = await call("POST", "/orders", { items: [{ productId: p2._id, quantity: 1 }], shippingAddress: addr, paymentMethod: "online" }, token);
  check("online order (demo gateway) marked paid", cfg.paymentGateway === "razorpay" ? r.status === 201 && r.data.razorpay : r.status === 201 && r.data.status === "paid");
  const onlineOrder = r.data;
  await call("PUT", `/orders/${onlineOrder._id}/cancel`, null, token);

  console.log("Reviews");
  r = await call("POST", `/products/${p1._id}/reviews`, { rating: 9 }, token);
  check("invalid rating rejected", r.status === 400);
  r = await call("POST", `/products/${p1._id}/reviews`, { rating: 4, comment: "Nice" }, token);
  check("review saved", r.status === 201);
  check("verified purchase badge", r.data.verifiedPurchase === true);
  await call("POST", `/products/${p1._id}/reviews`, { rating: 5, comment: "Edited" }, token);
  r = await call("GET", `/products/${p1._id}/reviews`);
  check("one review per user (edit, not duplicate)", r.data.filter((x) => x.name === "Smoke User").length === 1);
  r = await call("GET", `/products/${p1._id}`);
  check("product rating updated from reviews", r.data.numReviews >= 1);

  console.log("Cancel");
  r = await call("PUT", `/orders/${order._id}/cancel`, null, token);
  check("order cancelled", r.status === 200 && r.data.status === "cancelled");
  check("stock restored after cancel", (await call("GET", `/products/${p1._id}`)).data.stock === before1);
  r = await call("PUT", `/orders/${order._id}/cancel`, null, token);
  check("cannot cancel twice", r.status === 400);

  console.log("Profile and password reset");
  r = await call("PUT", "/auth/profile", { name: "Renamed User" }, token);
  check("profile rename", r.status === 200 && r.data.name === "Renamed User");
  r = await call("PUT", "/auth/profile", { currentPassword: "wrong", newPassword: "newpass1234" }, token);
  check("password change needs correct current password", r.status === 400);
  r = await call("PUT", "/auth/profile", { currentPassword: "secret1234", newPassword: "short" }, token);
  check("weak new password rejected", r.status === 400);
  r = await call("PUT", "/auth/profile", { currentPassword: "secret1234", newPassword: "newpass1234" }, token);
  check("password changed", r.status === 200);
  r = await call("POST", "/auth/login", { email, password: "newpass1234" });
  check("login with new password", r.status === 200);
  r = await call("POST", "/auth/forgot-password", { email: "nobody_" + email });
  const unknownMsg = r.data && r.data.message;
  r = await call("POST", "/auth/forgot-password", { email });
  check("forgot-password never reveals if an email exists", r.status === 200 && r.data.message === unknownMsg);
  r = await call("POST", "/auth/reset-password/not-a-real-token", { password: "whatever123" });
  check("bad reset token rejected", r.status === 400);

  console.log("Admin");
  r = await call("GET", "/orders", null, token);
  check("customer blocked from admin orders", r.status === 403);
  r = await call("POST", "/products", { name: "x" }, token);
  check("customer cannot create products", r.status === 403);
  if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
    r = await call("POST", "/auth/login", { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD });
    check("admin login", r.status === 200 && r.data.role === "admin", JSON.stringify(r.data));
    const at = r.data.token;
    r = await call("GET", "/orders/stats", null, at);
    check("admin stats", r.status === 200 && typeof r.data.revenue === "number");
    r = await call("POST", "/products", { name: "Smoke Item", description: "t", price: 100, category: "test", stock: 5, _id: "bad", role: "admin" }, at);
    check("admin creates product", r.status === 201);
    const pid = r.data._id;
    r = await call("PUT", `/products/${pid}`, { price: 150 }, at);
    check("admin updates product", r.status === 200 && r.data.price === 150);
    r = await call("DELETE", `/products/${pid}`, null, at);
    check("admin deletes product", r.status === 200);
    r = await call("GET", "/orders", null, at);
    check("admin sees all orders", r.status === 200 && r.data.some((o) => o._id === order._id));

    console.log("Coupons, uploads, status rules (admin)");
    const code = "SMOKE" + (Date.now() % 100000);
    r = await call("POST", "/coupons", { code: "x", type: "flat", value: 5 }, at);
    check("bad coupon definition rejected", r.status === 400);
    r = await call("POST", "/coupons", { code, type: "percent", value: 10, usageLimit: 1, minOrder: 100 }, at);
    check("admin creates coupon", r.status === 201 && r.data.code === code);
    const couponId = r.data._id;
    r = await call("POST", "/coupons", { code, type: "flat", value: 5 }, at);
    check("duplicate coupon code rejected", r.status === 400);
    r = await call("GET", "/coupons", null, token);
    check("customers cannot list coupons", r.status === 403);
    r = await call("POST", "/coupons/validate", { code: code.toLowerCase(), subtotal: 1000 }, token);
    check("customer can preview coupon (case-insensitive)", r.status === 200 && r.data.discount === 100);
    r = await call("POST", "/coupons/validate", { code, subtotal: 50 }, token);
    check("coupon minimum order enforced", r.status === 400);
    const stockBefore = (await call("GET", `/products/${p1._id}`)).data.stock;
    r = await call("POST", "/orders", { items: [{ productId: p1._id, quantity: 1 }], shippingAddress: addr, couponCode: code }, token);
    check("order with coupon", r.status === 201 && r.data.discount > 0 && r.data.couponCode === code, JSON.stringify(r.data).slice(0, 160));
    const couponOrder = r.data;
    r = await call("POST", "/orders", { items: [{ productId: p1._id, quantity: 1 }], shippingAddress: addr, couponCode: code }, token);
    check("single-use coupon cannot be reused", r.status === 400);
    check("rejected coupon order left stock correct", (await call("GET", `/products/${p1._id}`)).data.stock === stockBefore - 1);
    await call("PUT", `/orders/${couponOrder._id}/cancel`, null, token);
    r = await call("GET", "/coupons", null, at);
    check("cancel gives the coupon use back", r.data.find((c) => c._id === couponId).usedCount === 0);
    r = await call("DELETE", `/coupons/${couponId}`, null, at);
    check("admin deletes coupon", r.status === 200);

    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
    const up = (tok, body, type = "image/png") => fetch(API + "/uploads", { method: "POST", headers: { "Content-Type": type, Authorization: `Bearer ${tok}` }, body });
    let u = await up(token, png);
    check("customers cannot upload", u.status === 403);
    u = await up(at, Buffer.from("<svg onload=alert(1)></svg>"), "image/svg+xml");
    check("SVG/non-image upload rejected", u.status === 400);
    u = await up(at, Buffer.alloc(3 * 1024 * 1024, 7));
    check("oversize upload rejected (not a crash)", u.status === 400 || u.status === 413);
    u = await up(at, png);
    const ud = await u.json();
    check("admin uploads image", u.status === 201 && ud.url.startsWith("/api/uploads/"), JSON.stringify(ud));
    const got = await fetch(API.replace(/\/api$/, "") + ud.url);
    check("uploaded image is served with right type", got.status === 200 && got.headers.get("content-type") === "image/png" && (await got.arrayBuffer()).byteLength === png.length);

    r = await call("PUT", `/orders/${order._id}/status`, { status: "pending" }, at);
    check("cancelled orders cannot be reopened", r.status === 400);
    const fresh = await call("POST", "/orders", { items: [{ productId: p1._id, quantity: 1 }], shippingAddress: addr }, token);
    r = await call("PUT", `/orders/${fresh.data._id}/status`, { status: "shipped" }, at);
    check("admin marks order shipped", r.status === 200 && r.data.status === "shipped" && r.data.statusHistory.length === 2);
    r = await call("PUT", `/orders/${fresh.data._id}/cancel`, null, token);
    check("shipped order cannot be cancelled by customer", r.status === 400);

    console.log("Order rules, idempotency, returns and refunds");
    r = await call("PUT", `/orders/${fresh.data._id}/status`, { status: "paid" }, at);
    check("admin cannot flip an order to paid (money has its own flow)", r.status === 400);
    const idemKey = "smoke-key-" + Date.now();
    const idemBody = { items: [{ productId: p1._id, quantity: 1 }], shippingAddress: addr };
    const i1 = await call("POST", "/orders", idemBody, token, { "Idempotency-Key": idemKey });
    const i2 = await call("POST", "/orders", idemBody, token, { "Idempotency-Key": idemKey });
    check("same Idempotency-Key returns the same order, not a second one", i1.status === 201 && i2.status === 200 && i2.data._id === i1.data._id && i2.data.idempotentReplay === true, `${i1.status}/${i2.status}`);
    const i3 = await call("POST", "/orders", { ...idemBody, items: [{ productId: p1._id, quantity: 2 }] }, token, { "Idempotency-Key": idemKey });
    check("key reused for a different order is refused", i3.status === 422, String(i3.status));
    await call("PUT", `/orders/${i1.data._id}/cancel`, null, token);

    const ret = await call("POST", "/orders", { items: [{ productId: p1._id, quantity: 1 }], shippingAddress: addr }, token);
    r = await call("POST", `/orders/${ret.data._id}/return`, { reason: "damaged" }, token);
    check("cannot return an order that is not delivered", r.status === 400);
    await call("PUT", `/orders/${ret.data._id}/status`, { status: "shipped" }, at);
    r = await call("PUT", `/orders/${ret.data._id}/status`, { status: "delivered" }, at);
    check("delivered order gets a delivery time and return actions", r.status === 200 && !!r.data.deliveredAt && r.data.actions.canReturn === true);
    r = await call("POST", `/orders/${ret.data._id}/return`, { reason: "bogus" }, token);
    check("return needs a valid reason", r.status === 400);
    r = await call("POST", `/orders/${ret.data._id}/return`, { reason: "damaged", comment: "Cracked <script>x()</script>" }, token);
    check("customer requests a return (comment cleaned)", r.status === 201 && r.data.status === "return_requested" && r.data.returnRequest.comment === "Cracked", JSON.stringify(r.data).slice(0, 140));
    r = await call("POST", `/orders/${ret.data._id}/return`, { reason: "damaged" }, token);
    check("a second return request is refused", r.status === 400);
    r = await call("PUT", `/orders/${ret.data._id}/return`, { action: "approve", refundAmount: 999999 }, at);
    check("refund above the order total is refused", r.status === 400);
    r = await call("PUT", `/orders/${ret.data._id}/return`, { action: "approve", adminNote: "Sorry" }, at);
    check("admin approves: returned + refund recorded", r.status === 200 && r.data.status === "returned" && ["processed", "manual"].includes(r.data.refund.status), JSON.stringify(r.data.refund));
    r = await call("PUT", `/orders/${ret.data._id}/return`, { action: "approve" }, at);
    check("approving twice is refused (no double refund)", r.status === 400);

    console.log("Featured products and input cleaning");
    r = await call("GET", "/products/featured?limit=5");
    check("featured list works", r.status === 200 && Array.isArray(r.data) && r.data.length > 0 && r.data.every((p) => p.stock > 0));
    r = await call("PUT", `/products/${p1._id}/featured`, { featured: true }, token);
    check("customers cannot feature products", r.status === 403);
    r = await call("PUT", `/products/${p1._id}/featured`, {}, at);
    const flipped = r.data.featured;
    r = await call("PUT", `/products/${p1._id}/featured`, {}, at);
    check("admin can toggle featured", r.status === 200 && r.data.featured === !flipped);
    r = await call("POST", "/products", { name: "Clean <b>Me</b>", description: "x <script>1</script>y", price: 10, category: "test", stock: 1, imageUrl: "javascript:alert(1)" }, at);
    check("unsafe image link refused", r.status === 400);
    r = await call("POST", "/products", { name: "Clean <b>Me</b>", description: "x <script>1</script>y", price: 10, category: "test", stock: 1 }, at);
    check("product text is stored clean", r.status === 201 && r.data.name === "Clean Me" && r.data.description === "x y", JSON.stringify(r.data).slice(0, 120));
    if (r.data._id) await call("DELETE", `/products/${r.data._id}`, null, at);
    r = await call("POST", "/auth/login", { email: { $gt: "" }, password: "whatever123" });
    check("NoSQL operator injection in login is blocked", r.status === 401 || r.status === 400, String(r.status));
  } else {
    console.log("  (skipped admin checks: set ADMIN_EMAIL / ADMIN_PASSWORD in .env and run `npm run seed` first)");
  }
  finish();
})().catch((e) => { console.error("Smoke test crashed:", e.message); process.exit(1); });

function finish() {
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
