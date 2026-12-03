require("dotenv").config();
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const mongoose = require("mongoose");
const connectDB = require("./config/db");
const { isRazorpayEnabled } = require("./utils/payment");
const { freeAbove, shippingFee } = require("./utils/pricing");
const { sanitizeRequest } = require("./utils/sanitize");
const { returnWindowDays } = require("./utils/orderRules");

const app = express();
app.set("trust proxy", 1); // behind Render/Railway/Vercel proxies

app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));

const allowed = (process.env.CLIENT_URL || "http://localhost:3000")
  .split(",").map((s) => s.trim().replace(/\/$/, "")).filter(Boolean);
app.use(
  cors({
    origin: (origin, cb) => {
      // no origin = curl/Postman/same-origin; otherwise must be whitelisted
      if (!origin || allowed.includes(origin.replace(/\/$/, ""))) return cb(null, true);
      cb(new Error("Not allowed by CORS"));
    },
  })
);
// rawBody is kept only for the Razorpay webhook: its signature is over the exact bytes received
app.use(express.json({ limit: "100kb", verify: (req, res, buf) => { if (req.originalUrl.startsWith("/api/payments/webhook")) req.rawBody = buf; } }));
app.use(sanitizeRequest); // drops $operators / dotted / __proto__ keys from body + query (NoSQL injection)

app.use("/api", rateLimit({ windowMs: 15 * 60 * 1000, max: 600, standardHeaders: true, legacyHeaders: false }));
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 40, standardHeaders: true, legacyHeaders: false,
  message: { message: "Too many attempts, try again in a few minutes" },
});

// Placing orders is the expensive/abusable action: cap it per IP (reads and admin work are only under the global limit)
const orderLimiter = (req, res, next) => (req.method === "POST" && req.path === "/" ? placeLimiter(req, res, next) : next());
const placeLimiter = rateLimit({
  windowMs: 10 * 60 * 1000, max: () => Number(process.env.ORDER_RATE_MAX) || 30, // read per request (tests can change it) standardHeaders: true, legacyHeaders: false,
  message: { message: "Too many orders from this network. Please wait a few minutes." },
});

app.use("/api/auth", authLimiter, require("./routes/authRoutes"));
app.use("/api/products", require("./routes/productRoutes"));
app.use("/api/orders", orderLimiter, require("./routes/orderRoutes"));
app.post("/api/payments/webhook", require("./controllers/orderController").razorpayWebhook);
app.use("/api/wishlist", require("./routes/wishlistRoutes"));
app.use("/api/reviews", require("./routes/reviewRoutes"));
app.use("/api/coupons", require("./routes/couponRoutes"));
app.use("/api/uploads", require("./routes/uploadRoutes"));

// Public settings the storefront needs (never secrets)
app.get("/api/config", (req, res) =>
  res.json({
    paymentGateway: isRazorpayEnabled() ? "razorpay" : "demo",
    freeShippingAbove: freeAbove(),
    shippingFee: shippingFee(),
    returnWindowDays: returnWindowDays(),
  })
);

app.get("/", (req, res) => res.send("ShopForge API is running"));
app.get("/health", (req, res) =>
  res.json({ status: "ok", db: mongoose.connection.readyState === 1 ? "connected" : "disconnected" })
);

app.use((req, res) => res.status(404).json({ message: `Route not found: ${req.originalUrl}` }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err.status || (err.message === "Not allowed by CORS" ? 403 : 500);
  if (status >= 500) console.error(err);
  res.status(status).json({ message: status === 500 ? "Server error" : err.message });
});

if (!process.env.JWT_SECRET) console.error("WARNING: JWT_SECRET is not set - login will fail.");
if (process.env.NODE_ENV === "production") {
  // Refuse to run with a guessable secret: anyone could forge an admin token.
  const weak = !process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32 || /change|secret_here|example|password/i.test(process.env.JWT_SECRET);
  if (weak && require.main === module) { console.error("FATAL: set JWT_SECRET to a random string of 32+ characters in production."); process.exit(1); }
  if (!process.env.RAZORPAY_WEBHOOK_SECRET && process.env.RAZORPAY_KEY_ID) console.error("WARNING: RAZORPAY_WEBHOOK_SECRET is not set - payments that miss the browser callback will only be caught by the 30-minute check.");
}

const PORT = process.env.PORT || 5000;
if (require.main === module) {
  // Start listening first so the host's health check passes, then connect to the DB.
  const server = app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
  server.keepAliveTimeout = 65 * 1000;
  server.requestTimeout = 60 * 1000;

  connectDB().then((ok) => {
    if (!ok) return;
    const { expireUnpaidOrders } = require("./controllers/orderController");
    setInterval(expireUnpaidOrders, 10 * 60 * 1000).unref();
  });

  // Crash protection: one bad promise must not take the whole shop down.
  process.on("unhandledRejection", (reason) => console.error("Unhandled rejection:", reason));
  // After an uncaught exception the process state is unknown: finish in-flight requests, then exit
  // so the host (Render/Railway/pm2) restarts a clean process.
  process.on("uncaughtException", (err) => {
    console.error("Uncaught exception:", err);
    shutdown(1);
  });
  let closing = false;
  function shutdown(code = 0) {
    if (closing) return;
    closing = true;
    setTimeout(() => process.exit(code), 8000).unref();
    server.close(() => mongoose.connection.close(false).finally(() => process.exit(code)));
  }
  process.on("SIGTERM", () => shutdown(0));
  process.on("SIGINT", () => shutdown(0));
}

module.exports = app;
