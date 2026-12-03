const mongoose = require("mongoose");

// Admin-uploaded product images live in the database, so they survive free-tier hosts with temporary disks.
const imageSchema = new mongoose.Schema(
  {
    data: { type: Buffer, required: true },
    contentType: { type: String, required: true },
    size: { type: Number, required: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Image", imageSchema);
