// Input sanitising (unit-tested in test/sanitize.test.js).
//
// The storefront is React, which escapes text when it renders, so the goal here is different from
// "escape for HTML": we store CLEAN PLAIN TEXT and throw away everything that has no business in a
// name / address / review / product description:
//   - HTML tags and <script>/<style>/<iframe> blocks
//   - control characters and invisible / bidi-override characters (used for spoofing and fake text)
//   - MongoDB operators in request bodies ({ "$gt": "" }, "a.b" keys) and prototype-pollution keys
//   - non-http(s) URLs such as javascript: or data:

const INVISIBLE = /[​-‏‪-‮⁠-⁤⁦-⁩﻿]/g;
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g; // keeps \t \n \r
const DANGEROUS_BLOCKS = /<\s*(script|style|iframe|object|embed|svg|math)\b[\s\S]*?<\s*\/\s*\1\s*>/gi;
const TAGS = /<\/?[a-zA-Z!?][^>]*>/g;
const DANGLING_TAG = /<\/?[a-zA-Z!?][^>]*$/; // "<img src=x onerror=..." with no closing ">"
const LONE_HIGH_SURROGATE = /[\uD800-\uDBFF]$/; // left behind if slice() cuts an emoji in half

// Any value -> safe single-line (or multi-line) plain text, trimmed and length-limited.
// Objects/arrays are never valid text, so they become "".
const cleanText = (value, { max = 200, multiline = false } = {}) => {
  if (value === null || value === undefined || typeof value === "object") return "";
  let s = String(value).normalize("NFC").replace(INVISIBLE, "").replace(CONTROL, "");
  // Repeat so nested tricks like "<scr<script>ipt>" cannot rebuild a tag after one pass.
  for (let i = 0; i < 5; i++) {
    const next = s.replace(DANGEROUS_BLOCKS, "").replace(TAGS, "").replace(DANGLING_TAG, "");
    if (next === s) break;
    s = next;
  }
  s = multiline
    ? s.replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n")
    : s.replace(/\s+/g, " ");
  return s.trim().slice(0, max).replace(LONE_HIGH_SURROGATE, "");
};

// Only our own image paths (/images/..., /api/uploads/...) or http(s) links are allowed. Else "".
const cleanUrl = (value, max = 500) => {
  const s = cleanText(value, { max });
  if (!s || /\s/.test(s)) return "";
  if (/^\/(images|api\/uploads)\/[A-Za-z0-9._\-/]+$/.test(s) && !s.includes("..")) return s;
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:" ? s : "";
  } catch {
    return "";
  }
};

// Shipping address -> cleaned copy (or null if it is not an object). Validate AFTER cleaning.
const cleanAddress = (a) => {
  if (!a || typeof a !== "object" || Array.isArray(a)) return null;
  return {
    fullName: cleanText(a.fullName, { max: 80 }),
    phone: cleanText(a.phone, { max: 15 }).replace(/[\s-]/g, ""),
    street: cleanText(a.street, { max: 200 }),
    city: cleanText(a.city, { max: 60 }),
    state: cleanText(a.state, { max: 60 }),
    pincode: cleanText(a.pincode, { max: 10 }).replace(/\s/g, ""),
  };
};

// ---- NoSQL operator injection / prototype pollution ----
const BAD_KEY = /^\$|\./;
const PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const stripOperators = (value, depth = 0) => {
  if (depth > 12) return undefined; // absurdly deep nesting is never legitimate
  if (Array.isArray(value)) return value.map((v) => stripOperators(v, depth + 1));
  if (value && typeof value === "object" && !Buffer.isBuffer(value) && !(value instanceof Date)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (BAD_KEY.test(k) || PROTO_KEYS.has(k)) continue;
      out[k] = stripOperators(v, depth + 1);
    }
    return out;
  }
  return value;
};

// Express middleware: run after express.json()
const sanitizeRequest = (req, res, next) => {
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) req.body = stripOperators(req.body);
  if (req.query && typeof req.query === "object") req.query = stripOperators(req.query);
  next();
};

module.exports = { cleanText, cleanUrl, cleanAddress, stripOperators, sanitizeRequest };
