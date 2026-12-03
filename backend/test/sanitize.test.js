const test = require("node:test");
const assert = require("node:assert");
const s = require("../utils/sanitize");

test("cleanText strips HTML tags and script blocks but keeps normal text", () => {
  assert.strictEqual(s.cleanText("Hello <b>world</b>"), "Hello world");
  assert.strictEqual(s.cleanText("hi <script>alert(1)</script>there"), "hi there");
  assert.strictEqual(s.cleanText('<img src=x onerror="alert(1)">Nice'), "Nice");
  assert.strictEqual(s.cleanText("<style>body{display:none}</style>ok"), "ok");
  assert.strictEqual(s.cleanText("<iframe src='//evil'></iframe>ok"), "ok");
  // not a tag: ordinary maths / emoticons survive
  assert.strictEqual(s.cleanText("5 < 6 and I <3 this"), "5 < 6 and I <3 this");
});

test("cleanText cannot be tricked by nested or unfinished tags", () => {
  assert.doesNotMatch(s.cleanText("<scr<script>ipt>alert(1)</scr</script>ipt>"), /<\s*script/i);
  assert.doesNotMatch(s.cleanText("<img src=x onerror=alert(1)"), /</); // never closed
  assert.doesNotMatch(s.cleanText("<<b>b>text"), /<b>/);
});

test("cleanText removes control and invisible / bidi characters", () => {
  assert.strictEqual(s.cleanText("a\u0000b\u0007c"), "abc");
  assert.strictEqual(s.cleanText("pay​pal"), "paypal"); // zero-width space
  assert.strictEqual(s.cleanText("‮gpj.exe"), "gpj.exe"); // right-to-left override
});

test("cleanText whitespace, length and types", () => {
  assert.strictEqual(s.cleanText("  a   b \n c  "), "a b c");
  assert.strictEqual(s.cleanText("x".repeat(500), { max: 10 }), "xxxxxxxxxx");
  assert.strictEqual(s.cleanText(null), "");
  assert.strictEqual(s.cleanText(undefined), "");
  assert.strictEqual(s.cleanText({ $gt: "" }), ""); // objects are never text
  assert.strictEqual(s.cleanText(["a"]), "");
  assert.strictEqual(s.cleanText(12345), "12345");
});

test("cleanText multiline keeps paragraphs but collapses blank-line floods", () => {
  assert.strictEqual(s.cleanText("one\r\ntwo\n\n\n\n\nthree", { multiline: true }), "one\ntwo\n\nthree");
});

test("cleanText never leaves half an emoji after cutting", () => {
  const out = s.cleanText("ab😀😀", { max: 3 });
  assert.strictEqual(out, "ab");
  assert.ok(!/[\uD800-\uDBFF]$/.test(out));
});

test("cleanUrl only allows our image paths and http(s) links", () => {
  assert.strictEqual(s.cleanUrl("/images/products/1-main.webp"), "/images/products/1-main.webp");
  assert.strictEqual(s.cleanUrl("/api/uploads/507f1f77bcf86cd799439011"), "/api/uploads/507f1f77bcf86cd799439011");
  assert.strictEqual(s.cleanUrl("https://cdn.example.com/a.png"), "https://cdn.example.com/a.png");
  assert.strictEqual(s.cleanUrl("javascript:alert(1)"), "");
  assert.strictEqual(s.cleanUrl("data:text/html;base64,AAAA"), "");
  assert.strictEqual(s.cleanUrl("//evil.com/x.png"), "");
  assert.strictEqual(s.cleanUrl("/images/../../etc/passwd"), "");
  assert.strictEqual(s.cleanUrl("https://a.com/x y.png"), "");
  assert.strictEqual(s.cleanUrl(""), "");
  assert.strictEqual(s.cleanUrl({ a: 1 }), "");
});

test("cleanAddress cleans every field and tolerates bad input", () => {
  const out = s.cleanAddress({ fullName: " <b>Ravi</b> ", phone: "98765 43210", street: "1​ Main  St", city: "Hyd", state: "TS", pincode: "500 001" });
  assert.deepStrictEqual(out, { fullName: "Ravi", phone: "9876543210", street: "1 Main St", city: "Hyd", state: "TS", pincode: "500001" });
  assert.strictEqual(s.cleanAddress(null), null);
  assert.strictEqual(s.cleanAddress("street"), null);
  assert.strictEqual(s.cleanAddress([]), null);
  assert.strictEqual(s.cleanAddress({ fullName: { $ne: 1 } }).fullName, "");
});

test("stripOperators removes $operators, dotted keys and prototype-pollution keys", () => {
  const out = s.stripOperators({ email: { $gt: "" }, ok: 1, "a.b": 2, nested: { $where: "x", keep: [{ $ne: 1, fine: true }] } });
  assert.deepStrictEqual(out, { email: {}, ok: 1, nested: { keep: [{ fine: true }] } });
  const polluted = s.stripOperators(JSON.parse('{"__proto__":{"admin":true},"constructor":{"x":1},"safe":1}'));
  assert.deepStrictEqual(polluted, { safe: 1 });
  assert.strictEqual({}.admin, undefined);
  assert.strictEqual(s.stripOperators("text"), "text");
  assert.strictEqual(s.stripOperators(5), 5);
});

test("stripOperators survives absurd nesting", () => {
  let deep = { v: 1 };
  for (let i = 0; i < 50; i++) deep = { n: deep };
  assert.doesNotThrow(() => s.stripOperators(deep));
});

test("sanitizeRequest cleans body and query and leaves raw buffers alone", () => {
  const req = { body: { a: { $gt: 1 } }, query: { b: { $ne: 2 }, c: "x" } };
  let called = false;
  s.sanitizeRequest(req, {}, () => { called = true; });
  assert.ok(called);
  assert.deepStrictEqual(req.body, { a: {} });
  assert.deepStrictEqual(req.query, { b: {}, c: "x" });

  const buf = Buffer.from([1, 2, 3]);
  const rawReq = { body: buf, query: {} };
  s.sanitizeRequest(rawReq, {}, () => {});
  assert.strictEqual(rawReq.body, buf);
});
