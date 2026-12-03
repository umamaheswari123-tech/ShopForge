const mongoose = require("mongoose");
const Product = require("../models/Product");
const { escapeRegex, clamp, pickProductFields } = require("../utils/helpers");
const { cleanText } = require("../utils/sanitize");

const SORTS = {
  newest: { createdAt: -1 },
  "price-asc": { price: 1 },
  "price-desc": { price: -1 },
  rating: { rating: -1 },
  name: { name: 1 },
};

const validId = (id) => mongoose.Types.ObjectId.isValid(id);

// GET /api/products?search=&category=&minPrice=&maxPrice=&sort=&page=&limit=
const getProducts = async (req, res) => {
  try {
    const { category, search, minPrice, maxPrice, sort } = req.query;
    const page = clamp(parseInt(req.query.page, 10) || 1, 1, 10000);
    const limit = clamp(parseInt(req.query.limit, 10) || 12, 1, 100);
    const filter = {};

    const cat = cleanText(category, { max: 50 }).toLowerCase();
    if (cat) filter.category = cat;
    const term = cleanText(search, { max: 60 });
    if (term) {
      const rx = new RegExp(escapeRegex(term), "i");
      filter.$or = [{ name: rx }, { brand: rx }, { description: rx }];
    }
    if (req.query.featured === "true") filter.featured = true;
    if (minPrice || maxPrice) {
      filter.price = {};
      if (minPrice && !isNaN(minPrice)) filter.price.$gte = Number(minPrice);
      if (maxPrice && !isNaN(maxPrice)) filter.price.$lte = Number(maxPrice);
    }

    const [products, total] = await Promise.all([
      Product.find(filter)
        .sort(SORTS[sort] || SORTS.newest)
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Product.countDocuments(filter),
    ]);

    res.json({ products, page, pages: Math.max(1, Math.ceil(total / limit)), total });
  } catch (err) {
    console.error("PRODUCTS_ERROR:", err);
    res.status(500).json({ message: "Could not load products", error: err.message });
  }
};

// GET /api/products/featured?limit=8
const getFeatured = async (req, res) => {
  try {
    const limit = clamp(parseInt(req.query.limit, 10) || 8, 1, 24);
    const order = { rating: -1, discountPercentage: -1, createdAt: -1 };
    const flagged = await Product.find({ featured: true, stock: { $gt: 0 } }).sort(order).limit(limit).lean();
    let list = flagged;
    if (flagged.length < limit) {
      const fill = await Product.find({ featured: { $ne: true }, stock: { $gt: 0 } })
        .sort(order)
        .limit(limit - flagged.length)
        .lean();
      list = flagged.concat(fill);
    }
    res.json(list);
  } catch (err) {
    console.error("FEATURED_ERROR:", err);
    res.status(500).json({ message: "Could not load featured products", error: err.message });
  }
};

// PUT /api/products/:id/featured
const setFeatured = async (req, res) => {
  try {
    if (!validId(req.params.id)) return res.status(404).json({ message: "Product not found" });
    const product = await Product.findById(req.params.id);
    if (!product) return res.status(404).json({ message: "Product not found" });
    const body = req.body || {};
    const next = body.featured === undefined ? !product.featured : body.featured === true || body.featured === "true";
    product.featured = next;
    await product.save();
    res.json(product);
  } catch (err) {
    res.status(500).json({ message: "Could not update product" });
  }
};

// GET /api/products/categories
const getCategories = async (req, res) => {
  try {
    const cats = await Product.aggregate([
      { $group: { _id: "$category", count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]);
    res.json(cats.map((c) => ({ name: c._id, count: c.count })));
  } catch (err) {
    console.error("CATEGORIES_ERROR:", err);
    res.status(500).json({ message: "Could not load categories", error: err.message });
  }
};

// GET /api/products/:id
const getProductById = async (req, res) => {
  try {
    if (!validId(req.params.id)) return res.status(404).json({ message: "Product not found" });
    const product = await Product.findById(req.params.id).lean();
    if (!product) return res.status(404).json({ message: "Product not found" });
    res.json(product);
  } catch (err) {
    res.status(500).json({ message: "Could not load product" });
  }
};

// GET /api/products/:id/recommendations
const getRecommendations = async (req, res) => {
  try {
    if (!validId(req.params.id)) return res.json([]);
    const target = await Product.findById(req.params.id).lean();
    if (!target) return res.json([]);

    let ids = [];
    if (process.env.ML_SERVICE_URL) {
      try {
        const pool = await Product.find({}, "name description category").limit(400).lean();
        const response = await fetch(`${process.env.ML_SERVICE_URL}/recommend`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(3000),
          body: JSON.stringify({
            target_id: String(target._id),
            products: pool.map((p) => ({
              id: String(p._id), name: p.name, description: p.description, category: p.category,
            })),
          }),
        });
        if (response.ok) {
          const data = await response.json();
          ids = (data.recommendations || []).map((r) => r.id).filter(validId);
        }
      } catch (e) {}
    }

    let recs = [];
    if (ids.length) {
      const found = await Product.find({ _id: { $in: ids } }).lean();
      recs = ids.map((id) => found.find((p) => String(p._id) === id)).filter(Boolean);
    }
    if (recs.length < 4) {
      const extra = await Product.find({
        category: target.category,
        _id: { $nin: [target._id, ...recs.map((r) => r._id)] },
      })
        .limit(4 - recs.length)
        .lean();
      recs = recs.concat(extra);
    }
    res.json(recs);
  } catch (err) {
    res.json([]);
  }
};

// POST /api/products (admin)
const createProduct = async (req, res) => {
  try {
    const product = await Product.create(pickProductFields(req.body));
    res.status(201).json(product);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
};

// PUT /api/products/:id (admin)
const updateProduct = async (req, res) => {
  try {
    if (!validId(req.params.id)) return res.status(404).json({ message: "Product not found" });
    const product = await Product.findByIdAndUpdate(req.params.id, pickProductFields(req.body), {
      new: true,
      runValidators: true,
    });
    if (!product) return res.status(404).json({ message: "Product not found" });
    res.json(product);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
};

// DELETE /api/products/:id (admin)
const deleteProduct = async (req, res) => {
  try {
    if (!validId(req.params.id)) return res.status(404).json({ message: "Product not found" });
    const product = await Product.findByIdAndDelete(req.params.id);
    if (!product) return res.status(404).json({ message: "Product not found" });
    res.json({ message: "Product removed" });
  } catch (err) {
    res.status(500).json({ message: "Could not delete product" });
  }
};

module.exports = {
  getProducts, getFeatured, setFeatured, getCategories, getProductById, getRecommendations,
  createProduct, updateProduct, deleteProduct,
};