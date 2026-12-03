import React, { useState } from "react";
import { Link, useParams } from "react-router-dom";
import api from "../api/axiosConfig";
import useTitle from "../utils/useTitle";
import { errMsg } from "../utils/format";

const ResetPassword = () => {
  useTitle("Reset Password");
  const { token } = useParams();
  const [password, setPassword] = useState("");
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError("");
    try {
      await api.post(`/auth/reset-password/${token}`, { password });
      setDone(true);
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="auth-form">
        <h2>Password updated</h2>
        <p><Link to="/login">Log in with your new password</Link></p>
      </div>
    );
  }
  return (
    <div className="auth-form">
      <h2>Set a new password</h2>
      {error && <p className="error">{error} <Link to="/forgot-password">Get a new link</Link></p>}
      <form onSubmit={submit}>
        <input type="password" placeholder="New password (min. 8 characters)" value={password} minLength={8} required
          autoComplete="new-password" onChange={(e) => setPassword(e.target.value)} />
        <button type="submit" disabled={busy}>{busy ? "Saving..." : "Update password"}</button>
      </form>
    </div>
  );
};

export default ResetPassword;
