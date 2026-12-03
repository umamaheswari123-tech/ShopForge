/**
 * One-time catalog builder.
 * Downloads ~190 real products from the free DummyJSON API AND saves every product image
 * into frontend/public/images/products, so the store never depends on external image links.
 *
 *   npm run fetch-catalog      (needs internet, Node 18+)
 *
 * Output: backend/data/products.json  (read by seed.js)  +  image files (commit these to Git).
 * Safe to re-run: images already downloaded are skipped.
 */
const fs = require("fs");
const path = require("path");

const API = process.env.CATALOG_API || "https://dummyjson.com/products?limit=0";
const IMG_DIR = path.join(__dirname, "..", "..", "frontend", "public", "images", "products");
const OUT_FILE = path.join(__dirname, "..", "data", "products.json");
const USD_TO_INR = 83;
const MAX_IMAGES = 4;

const CATEGORY_MAP = {
  smartphones: "electronics", laptops: "electronics", tablets: "electronics", "mobile-accessories": "electronics",
  "mens-shirts": "fashion", "mens-shoes": "fashion", "mens-watches": "fashion", "womens-dresses": "fashion",
  "womens-shoes": "fashion", "womens-bags": "fashion", "womens-jewellery": "fashion", "womens-watches": "fashion",
  tops: "fashion", sunglasses: "fashion",
  furniture: "home", "home-decoration": "home", "kitchen-accessories": "home",
  beauty: "beauty", fragrances: "beauty", "skin-care": "beauty",
  groceries: "grocery",
  "sports-accessories": "sports",
};
const SKIP = new Set(["vehicle", "motorcycle"]); // not suitable for a normal shop

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchWithRetry(url, opts = {}, tries = 3) {
  let lastErr;
  for (let i = 1; i <= tries; i++) {
    try {
      const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(25000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res;
    } catch (e) {
      lastErr = e;
      await sleep(600 * i);
    }
  }
  throw lastErr;
}

async function download(url, destBase) {
  const ext = (path.extname(new URL(url).pathname) || ".webp").toLowerCase();
  const file = `${destBase}${ext}`;
  if (fs.existsSync(file) && fs.statSync(file).size > 500) return path.basename(file);
  const res = await fetchWithRetry(url);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 500) throw new Error("image too small / empty");
  fs.writeFileSync(file, buf);
  return path.basename(file);
}

// Run async tasks with limited concurrency
async function pool(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await worker(items[i], i);
      }
    })
  );
  return results;
}

(async () => {
  fs.mkdirSync(IMG_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });

  console.log("Fetching product list...");
  const { products: raw } = await (await fetchWithRetry(API)).json();
  const usable = raw.filter((p) => !SKIP.has(p.category) && p.thumbnail);
  console.log(`Got ${raw.length} products, using ${usable.length}. Downloading images...`);

  let failed = 0;
  const built = await pool(usable, 6, async (p, idx) => {
    try {
      const thumb = await download(p.thumbnail, path.join(IMG_DIR, `${p.id}-main`));
      const extra = [];
      const urls = (p.images || []).filter((u) => u !== p.thumbnail).slice(0, MAX_IMAGES - 1);
      for (let n = 0; n < urls.length; n++) {
        try { extra.push(await download(urls[n], path.join(IMG_DIR, `${p.id}-${n + 1}`))); } catch (e) { /* optional */ }
      }
      if ((idx + 1) % 20 === 0) console.log(`  ${idx + 1}/${usable.length} done`);
      const rupees = Math.max(49, Math.round((p.price * USD_TO_INR) / 10) * 10 - 1);
      return {
        name: p.title,
        description: p.description,
        brand: p.brand || "",
        category: CATEGORY_MAP[p.category] || p.category,
        price: rupees,
        discountPercentage: Math.min(60, Math.round(p.discountPercentage || 0)),
        rating: Math.round((p.rating || 0) * 10) / 10,
        stock: Math.max(5, Math.min(p.stock || 20, 200)),
        imageUrl: `/images/products/${thumb}`,
        images: [thumb, ...extra].map((f) => `/images/products/${f}`),
      };
    } catch (e) {
      failed++;
      console.warn(`  skipped "${p.title}": ${e.message}`);
      return null; // a product without a real image is never added
    }
  });

  const seen = new Set();
  const list = built.filter((p) => p && !seen.has(p.name) && seen.add(p.name));
  fs.writeFileSync(OUT_FILE, JSON.stringify(list, null, 2));

  const cats = list.reduce((a, p) => ((a[p.category] = (a[p.category] || 0) + 1), a), {});
  console.log(`\nDone: ${list.length} products with real images (${failed} skipped).`);
  console.log("By category:", cats);
  console.log(`Saved: ${OUT_FILE}\nImages: ${IMG_DIR}`);
  if (list.length < 50) {
    console.error("Fewer than expected - check your internet connection and run again.");
    process.exit(1);
  }
})().catch((e) => {
  console.error("fetch-catalog failed:", e.message);
  process.exit(1);
});
