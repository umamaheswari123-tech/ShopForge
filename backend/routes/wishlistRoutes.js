const express = require("express");
const c = require("../controllers/wishlistController");
const { protect } = require("../middleware/authMiddleware");

const router = express.Router();
router.use(protect);
router.get("/", c.getWishlist);
router.post("/:productId", c.addToWishlist);
router.delete("/:productId", c.removeFromWishlist);

module.exports = router;
