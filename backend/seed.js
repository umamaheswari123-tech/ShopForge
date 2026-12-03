/**
 * Seed script: loads products from data/products.json (built by `npm run fetch-catalog`)
 * and optionally creates an admin user.
 *
 *   npm run setup-data      -> fetch catalog + images, then seed (first time)
 *   npm run seed            -> re-seed only
 *
 * Admin: set ADMIN_EMAIL and ADMIN_PASSWORD (min 8 chars) in .env to create/promote an admin.
 */
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const Product = require("./models/Product");
const User = require("./models/User");
const { markFeatured } = require("./utils/helpers");

const DATA = path.join(__dirname, "data", "products.json");

const seedDB = async () => {
  if (!fs.existsSync(DATA)) {
    console.error("data/products.json not found. Run:  npm run fetch-catalog   (or npm run setup-data)");
    process.exit(1);
  }
  if (!process.env.MONGO_URI) {
    console.error("MONGO_URI missing in .env");
    process.exit(1);
  }
  const products = JSON.parse(fs.readFileSync(DATA, "utf8"));

  try {
    await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 });
    console.log("MongoDB connected for seeding...");

    await Product.deleteMany({});
    // best rated / most discounted products (a few per category) become the homepage "Featured" section
    const withFeatured = markFeatured(products);
    await Product.insertMany(withFeatured);
    console.log(`${products.length} products inserted (${withFeatured.filter((p) => p.featured).length} featured).`);

    const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
    if (ADMIN_EMAIL && ADMIN_PASSWORD) {
      if (ADMIN_PASSWORD.length < 8) throw new Error("ADMIN_PASSWORD must be at least 8 characters");
      const email = ADMIN_EMAIL.trim().toLowerCase();
      let user = await User.findOne({ email });
      if (user) {
        user.role = "admin";
        await user.save();
        console.log(`Existing user ${email} promoted to admin.`);
      } else {
        await User.create({ name: "Admin", email, password: ADMIN_PASSWORD, role: "admin" });
        console.log(`Admin user created: ${email}`);
      }
    } else {
      console.log("Tip: set ADMIN_EMAIL and ADMIN_PASSWORD in .env to auto-create an admin account.");
    }
    await mongoose.disconnect();
    process.exit(0);
  } catch (err) {
    console.error("Seeding failed:", err.message);
    process.exit(1);
  }
};

seedDB();
