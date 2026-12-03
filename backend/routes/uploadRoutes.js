const express = require("express");
const mongoose = require("mongoose");
const Image = require("../models/Image");
const { detectImageType } = require("../utils/image");
const { protect, admin } = require("../middleware/authMiddleware");

const router = express.Router();

// POST /api/uploads  (admin) - raw image bytes in the body, max 2 MB
router.post(
  "/",
  protect,
  admin,
  express.raw({ type: () => true, limit: "2mb" }),
  async (req, res) => {
    try {
      const type = detectImageType(req.body);
      if (!type) return res.status(400).json({ message: "Only JPG, PNG, WEBP or GIF images up to 2 MB are allowed" });
      const img = await Image.create({ data: req.body, contentType: type, size: req.body.length });
      res.status(201).json({ url: `/api/uploads/${img._id}` });
    } catch (err) {
      res.status(500).json({ message: "Upload failed" });
    }
  }
);

// GET /api/uploads/:id  (public, cached)
router.get("/:id", async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).end();
    const img = await Image.findById(req.params.id);
    if (!img) return res.status(404).end();
    res.set({ "Content-Type": img.contentType, "Cache-Control": "public, max-age=31536000, immutable" });
    res.send(img.data);
  } catch (err) {
    res.status(500).end();
  }
});

module.exports = router;
