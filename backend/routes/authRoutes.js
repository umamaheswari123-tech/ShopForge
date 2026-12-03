const express = require("express");
const c = require("../controllers/authController");
const { protect } = require("../middleware/authMiddleware");

const router = express.Router();

router.post("/register", c.registerUser);
router.post("/login", c.loginUser);
router.put("/profile", protect, c.updateProfile);
router.post("/forgot-password", c.forgotPassword);
router.post("/reset-password/:token", c.resetPassword);

module.exports = router;
