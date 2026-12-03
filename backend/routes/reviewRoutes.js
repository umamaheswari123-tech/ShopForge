const express = require("express");
const c = require("../controllers/reviewController");
const { protect } = require("../middleware/authMiddleware");

const router = express.Router();
router.delete("/:id", protect, c.deleteReview);

module.exports = router;
