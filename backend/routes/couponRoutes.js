const express = require("express");
const c = require("../controllers/couponController");
const { protect, admin } = require("../middleware/authMiddleware");

const router = express.Router();
router.post("/validate", protect, c.validateCoupon);
router.get("/", protect, admin, c.listCoupons);
router.post("/", protect, admin, c.createCoupon);
router.put("/:id", protect, admin, c.updateCoupon);
router.delete("/:id", protect, admin, c.deleteCoupon);

module.exports = router;
