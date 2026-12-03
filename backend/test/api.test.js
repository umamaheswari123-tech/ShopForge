// Smoke tests that need no database: routing, auth guards, 404s, health.
process.env.JWT_SECRET = "test-secret";
const test = require("node:test");
const assert = require("node:assert");
const app = require("../server");

let server, base;
test.before(async () => {
  await new Promise((r) => (server = app.listen(0, r)));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test("GET /health responds", async () => {
  const res = await fetch(`${base}/health`);
  assert.strictEqual(res.status, 200);
  assert.strictEqual((await res.json()).status, "ok");
});

test("unknown route returns JSON 404", async () => {
  const res = await fetch(`${base}/api/nope`);
  assert.strictEqual(res.status, 404);
  assert.ok((await res.json()).message);
});

test("orders require auth", async () => {
  const res = await fetch(`${base}/api/orders`, { method: "POST" });
  assert.strictEqual(res.status, 401);
});

test("admin routes reject missing/invalid token", async () => {
  const res = await fetch(`${base}/api/products`, {
    method: "POST", headers: { Authorization: "Bearer bad", "Content-Type": "application/json" }, body: "{}",
  });
  assert.strictEqual(res.status, 401);
});

test("malformed JSON does not crash the server", async () => {
  const res = await fetch(`${base}/api/auth/login`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "{bad",
  });
  assert.ok(res.status >= 400 && res.status < 500);
  const health = await fetch(`${base}/health`);
  assert.strictEqual(health.status, 200);
});
