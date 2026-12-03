const nodemailer = require("nodemailer");

let transporter = null;
const configured = () => !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);

const getTransporter = () => {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      connectionTimeout: 8000, socketTimeout: 10000,
    });
  }
  return transporter;
};

// Never throws: email trouble must never break an order or a login.
// Returns true if sent. Without SMTP settings it logs (dev convenience) and returns false.
const sendMail = async ({ to, subject, text }) => {
  try {
    if (!configured()) {
      if (process.env.NODE_ENV !== "production") console.log(`[mail not configured] To: ${to}\nSubject: ${subject}\n${text}\n`);
      else console.warn(`[mail not configured] could not send "${subject}" to ${to}`);
      return false;
    }
    await getTransporter().sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to, subject, text });
    return true;
  } catch (err) {
    console.error("Email failed:", err.message);
    return false;
  }
};

module.exports = { sendMail, configured };
