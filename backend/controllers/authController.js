const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { isValidEmail, MIN_PASSWORD } = require("../utils/helpers");
const { sendMail } = require("../utils/mailer");
const { cleanText } = require("../utils/sanitize");

const generateToken = (id) => jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: "7d" });

const userPayload = (user) => ({
  _id: user._id, name: user.name, email: user.email, role: user.role, token: generateToken(user._id),
});

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

// POST /api/auth/register
const registerUser = async (req, res) => {
  try {
    const name = cleanText(req.body.name, { max: 100 });
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");

    if (!name || !email || !password) return res.status(400).json({ message: "Name, email, and password are required" });
    if (!isValidEmail(email)) return res.status(400).json({ message: "Enter a valid email" });
    if (password.length < MIN_PASSWORD) return res.status(400).json({ message: `Password must be at least ${MIN_PASSWORD} characters` });
    if (await User.findOne({ email })) return res.status(400).json({ message: "User already exists" });
    // role is never taken from client input
    const user = await User.create({ name, email, password });
    res.status(201).json(userPayload(user));
  } catch (err) {
    if (err.code === 11000) return res.status(400).json({ message: "User already exists" });
    res.status(500).json({ message: "Registration failed" });
  }
};

// POST /api/auth/login
const loginUser = async (req, res) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    const user = await User.findOne({ email });
    if (!user || !(await user.matchPassword(password))) {
      return res.status(401).json({ message: "Invalid email or password" });
    }
    res.json(userPayload(user));
  } catch (err) {
    res.status(500).json({ message: "Login failed" });
  }
};

// PUT /api/auth/profile  { name?, currentPassword?, newPassword? }
const updateProfile = async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user) return res.status(404).json({ message: "User not found" });
    if (req.body.name !== undefined) {
      const name = cleanText(req.body.name, { max: 100 });
      if (!name) return res.status(400).json({ message: "Name cannot be empty" });
      user.name = name;
    }
    if (req.body.newPassword) {
      if (!(await user.matchPassword(String(req.body.currentPassword || "")))) {
        return res.status(400).json({ message: "Current password is incorrect" });
      }
      if (String(req.body.newPassword).length < MIN_PASSWORD) {
        return res.status(400).json({ message: `New password must be at least ${MIN_PASSWORD} characters` });
      }
      user.password = String(req.body.newPassword);
    }
    await user.save();
    res.json(userPayload(user));
  } catch (err) {
    res.status(500).json({ message: "Could not update profile" });
  }
};

// POST /api/auth/forgot-password  { email }
// Always answers the same way, so nobody can discover which emails are registered.
const forgotPassword = async (req, res) => {
  const generic = { message: "If that email is registered, a reset link has been sent." };
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const user = isValidEmail(email) ? await User.findOne({ email }) : null;
    if (user) {
      const raw = crypto.randomBytes(32).toString("hex");
      user.passwordResetToken = sha256(raw); // only the hash is stored
      user.passwordResetExpires = new Date(Date.now() + 30 * 60 * 1000);
      await user.save();
      const base = (process.env.CLIENT_URL || "http://localhost:3000").split(",")[0].trim().replace(/\/$/, "");
      await sendMail({
        to: user.email,
        subject: "Reset your ShopForge password",
        text: `Hi ${user.name},\n\nUse this link to set a new password (valid for 30 minutes):\n${base}/reset-password/${raw}\n\nIf you didn't ask for this, you can ignore this email.`,
      });
    }
    res.json(generic);
  } catch (err) {
    res.json(generic);
  }
};

// POST /api/auth/reset-password/:token  { password }
const resetPassword = async (req, res) => {
  try {
    const password = String(req.body.password || "");
    if (password.length < MIN_PASSWORD) return res.status(400).json({ message: `Password must be at least ${MIN_PASSWORD} characters` });
    const user = await User.findOne({
      passwordResetToken: sha256(String(req.params.token)),
      passwordResetExpires: { $gt: new Date() },
    }).select("+passwordResetToken +passwordResetExpires");
    if (!user) return res.status(400).json({ message: "This reset link is invalid or has expired" });
    user.password = password;
    user.passwordResetToken = undefined;
    user.passwordResetExpires = undefined;
    await user.save();
    res.json({ message: "Password updated. You can log in now." });
  } catch (err) {
    res.status(500).json({ message: "Could not reset password" });
  }
};

module.exports = { registerUser, loginUser, updateProfile, forgotPassword, resetPassword };
