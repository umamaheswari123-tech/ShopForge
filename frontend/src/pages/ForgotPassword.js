import React, { useState } from "react";
import { Link } from "react-router-dom";
import api from "../api/axiosConfig";
import useTitle from "../utils/useTitle";
import { errMsg } from "../utils/format";

const ForgotPassword = () => {
  useTitle("Forgot Password");
  const [email, setEmail] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(""); setMsg("");
    try {
      const { data } = await api.post("/auth/forgot-password", { email });
      setMsg(data.message);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-form">
      <h2>Forgot password</h2>
      <p className="muted">Enter your email and we will send you a link to set a new password.</p>
      {error && <p className="error">{error}</p>}
      {msg && <p className="ok-text">{msg}</p>}
      <form onSubmit={submit}>
        <input type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
        <button type="submit" disabled={busy}>{busy ? "Sending..." : "Send reset link"}</button>
      </form>
      <p><Link to="/login">Back to login</Link></p>
    </div>
  );
};

export default ForgotPassword;
