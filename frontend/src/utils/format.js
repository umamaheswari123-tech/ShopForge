// Inline SVG fallback - no network needed, so a missing image can never show a broken icon
export const FALLBACK_IMG =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400">
      <rect width="400" height="400" fill="#eef0f4"/>
      <g fill="none" stroke="#9aa3b2" stroke-width="10" stroke-linecap="round" stroke-linejoin="round">
        <rect x="120" y="140" width="160" height="120" rx="14"/><circle cx="165" cy="185" r="12"/>
        <path d="M130 250l50-50 35 35 25-25 40 40"/>
      </g></svg>`
  );

export const finalPrice = (p) =>
  Math.round(p.price * (1 - (p.discountPercentage || 0) / 100));

export const money = (n) => "₹" + Number(n || 0).toLocaleString("en-IN");

export const safeParse = (raw, fallback) => {
  try {
    const v = JSON.parse(raw);
    return v ?? fallback;
  } catch {
    return fallback;
  }
};

export const errMsg = (err, fallback = "Something went wrong") =>
  err?.response?.data?.message ||
  (err?.code === "ERR_NETWORK" ? "Cannot reach the server. Please try again." : fallback);

// Backend origin (for images uploaded by the admin, which the API serves)
export const API_ORIGIN = (process.env.REACT_APP_API_URL || "http://localhost:5000/api").replace(/\/api\/?$/, "").replace(/\/$/, "");

// /images/... lives in this site; /api/uploads/... lives on the backend
export const imgSrc = (url) => (url && url.startsWith("/api/") ? API_ORIGIN + url : url);

export const loadRazorpay = () =>
  new Promise((resolve, reject) => {
    if (window.Razorpay) return resolve(window.Razorpay);
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.onload = () => (window.Razorpay ? resolve(window.Razorpay) : reject(new Error("Payment script failed")));
    s.onerror = () => reject(new Error("Could not load the payment window. Check your internet connection."));
    document.body.appendChild(s);
  });
