import React, { useContext, useState } from "react";
import useTitle from "../utils/useTitle";
import { useNavigate, useLocation, Link } from "react-router-dom";
import api from "../api/axiosConfig";
import { AuthContext } from "../context/AuthContext";
import { errMsg } from "../utils/format";

const Login = () => {
  useTitle("Login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { login } = useContext(AuthContext);
  const navigate = useNavigate();
  const from = useLocation().state?.from || "/";

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post("/auth/login", { email, password });
      login(data);
      navigate(from, { replace: true });
    } catch (err) {
      setError(errMsg(err, "Login failed"));
      setBusy(false);
    }
  };

  return (
    <div className="auth-form">
      <h2>Login</h2>
      {error && <p className="error">{error}</p>}
      <form onSubmit={handleSubmit}>
        <input type="email" placeholder="Email" value={email} autoComplete="email"
          onChange={(e) => setEmail(e.target.value)} required />
        <input type="password" placeholder="Password" value={password} autoComplete="current-password"
          onChange={(e) => setPassword(e.target.value)} required />
        <button type="submit" disabled={busy}>{busy ? "Logging in..." : "Login"}</button>
      </form>
      <p><Link to="/forgot-password">Forgot password?</Link></p>
      <p>New here? <Link to="/register">Create an account</Link></p>
    </div>
  );
};

export default Login;
