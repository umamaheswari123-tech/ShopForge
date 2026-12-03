const express = require("express");
const c = require("../controllers/orderController");
const { protect, admin } = require("../middleware/authMiddleware");

const router = express.Router();

router.post("/", protect, c.placeOrder);
router.get("/myorders", protect, c.getMyOrders);
router.get("/stats", protect, admin, c.getStats); // keep above "/:id"
router.get("/", protect, admin, c.getAllOrders);
router.get("/:id", protect, c.getOrderById);
router.get("/:id/pay", protect, c.getPaymentInfo);
router.post("/:id/verify", protect, c.verifyPayment);
router.put("/:id/cancel", protect, c.cancelOrder);
router.post("/:id/return", protect, c.requestReturn); // customer asks to return a delivered order
router.put("/:id/return", protect, admin, c.resolveReturn); // admin approves (refunds) or rejects
router.post("/:id/refund", protect, admin, c.retryRefund); // admin: retry a failed refund / mark a manual one paid
router.put("/:id/status", protect, admin, c.updateOrderStatus);

module.exports = router;
