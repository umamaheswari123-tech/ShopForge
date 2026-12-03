const mongoose = require("mongoose");

mongoose.set("strictQuery", true);

// Retries instead of killing the process, so a slow Atlas / cold start doesn't crash the deploy.
const connectDB = async (retries = 5, delayMs = 4000) => {
  if (!process.env.MONGO_URI) {
    console.error("MONGO_URI is not set. Add it to your environment variables.");
    return false;
  }
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const conn = await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 8000 });
      console.log(`MongoDB connected: ${conn.connection.host}`);
      return true;
    } catch (err) {
      console.error(`MongoDB connection failed (attempt ${attempt}/${retries}): ${err.message}`);
      if (attempt < retries) await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  console.error("Could not connect to MongoDB. Check MONGO_URI and Atlas Network Access (allow 0.0.0.0/0).");
  return false;
};

module.exports = connectDB;
