const mongoose = require("mongoose");
const Review = require("../models/Review");
const Product = require("../models/Product");
const Order = require("../models/Order");
const { averageRating, validateReview } = require("../utils/helpers");

const validId = (id) => mongoose.Types.ObjectId.isValid(id);

const refreshProductRating = async (productId) => {
  const reviews = await Review.find({ product: productId }).select("rating").lean();
  await Product.updateOne(
    { _id: productId },
    { rating: averageRating(reviews.map((r) => r.rating)), numReviews: reviews.length }
  );
};

// GET /api/products/:id/reviews
const getReviews = async (req, res) => {
  try {
    if (!validId(req.params.id)) return res.json([]);
    res.json(await Review.find({ product: req.params.id }).sort({ createdAt: -1 }).limit(50).lean());
  } catch (err) {
    res.status(500).json({ message: "Could not load reviews" });
  }
};

// POST /api/products/:id/reviews  (logged in; creates or updates the user's review)
const addReview = async (req, res) => {
  try {
    if (!validId(req.params.id)) return res.status(404).json({ message: "Product not found" });
    const v = validateReview(req.body);
    if (v.error) return res.status(400).json({ message: v.error });
    if (!(await Product.exists({ _id: req.params.id }))) return res.status(404).json({ message: "Product not found" });

    const verifiedPurchase = !!(await Order.exists({
      user: req.user._id, "items.product": req.params.id, status: { $ne: "cancelled" },
    }));
    const review = await Review.findOneAndUpdate(
      { product: req.params.id, user: req.user._id },
      { rating: v.rating, comment: v.comment, name: req.user.name, verifiedPurchase },
      { new: true, upsert: true, setDefaultsOnInsert: true, runValidators: true }
    );
    await refreshProductRating(req.params.id);
    res.status(201).json(review);
  } catch (err) {
    res.status(500).json({ message: "Could not save review" });
  }
};

// DELETE /api/reviews/:id  (owner or admin)
const deleteReview = async (req, res) => {
  try {
    if (!validId(req.params.id)) return res.status(404).json({ message: "Review not found" });
    const review = await Review.findById(req.params.id);
    if (!review) return res.status(404).json({ message: "Review not found" });
    if (String(review.user) !== String(req.user._id) && req.user.role !== "admin") {
      return res.status(403).json({ message: "Not allowed" });
    }
    await review.deleteOne();
    await refreshProductRating(review.product);
    res.json({ message: "Review deleted" });
  } catch (err) {
    res.status(500).json({ message: "Could not delete review" });
  }
};

module.exports = { getReviews, addReview, deleteReview };
