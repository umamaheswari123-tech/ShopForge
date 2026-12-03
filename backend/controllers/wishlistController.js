const mongoose = require("mongoose");
const User = require("../models/User");
const Product = require("../models/Product");

// GET /api/wishlist  -> full product objects
const getWishlist = async (req, res) => {
  try {
    const user = await User.findById(req.user._id).populate("wishlist").lean();
    res.json((user.wishlist || []).filter(Boolean)); // populate drops deleted products
  } catch (err) {
    res.status(500).json({ message: "Could not load wishlist" });
  }
};

// POST /api/wishlist/:productId
const addToWishlist = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.productId) || !(await Product.exists({ _id: req.params.productId }))) {
      return res.status(404).json({ message: "Product not found" });
    }
    await User.updateOne({ _id: req.user._id }, { $addToSet: { wishlist: req.params.productId } });
    res.status(201).json({ message: "Added to wishlist" });
  } catch (err) {
    res.status(500).json({ message: "Could not update wishlist" });
  }
};

// DELETE /api/wishlist/:productId
const removeFromWishlist = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.productId)) return res.json({ message: "Removed" });
    await User.updateOne({ _id: req.user._id }, { $pull: { wishlist: req.params.productId } });
    res.json({ message: "Removed from wishlist" });
  } catch (err) {
    res.status(500).json({ message: "Could not update wishlist" });
  }
};

module.exports = { getWishlist, addToWishlist, removeFromWishlist };
