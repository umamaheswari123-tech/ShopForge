const express = require("express");
const c = require("../controllers/productController");
const reviews = require("../controllers/reviewController");
const { protect, admin } = require("../middleware/authMiddleware");

const router = express.Router();

router.get("/", c.getProducts);
router.get("/categories", c.getCategories); // must stay above "/:id"
router.get("/featured", c.getFeatured); // must stay above "/:id"
router.get("/:id", c.getProductById);
router.get("/:id/recommendations", c.getRecommendations);
router.get("/:id/reviews", reviews.getReviews);
router.post("/:id/reviews", protect, reviews.addReview);
router.post("/", protect, admin, c.createProduct);
router.put("/:id/featured", protect, admin, c.setFeatured);
router.put("/:id", protect, admin, c.updateProduct);
router.delete("/:id", protect, admin, c.deleteProduct);

module.exports = router;
