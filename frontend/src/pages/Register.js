import React, { useContext, useState } from "react";
import useTitle from "../utils/useTitle";
import { useNavigate, Link } from "react-router-dom";
import api from "../api/axiosConfig";
import { AuthContext } from "../context/AuthContext";
import { errMsg } from "../utils/format";

const Register = () => {
  useTitle("Create Account");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { login } = useContext(AuthContext);
  const navigate = useNavigate();

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post("/auth/register", { name, email, password });
      login(data);
      navigate("/");
    } catch (err) {
      setError(errMsg(err, "Registration failed"));
      setBusy(false);
    }
  };

  return (
    <div className="auth-form">
      <h2>Create Account</h2>
      {error && <p className="error">{error}</p>}
      <form onSubmit={handleSubmit}>
        <input type="text" placeholder="Full Name" value={name} autoComplete="name"
          onChange={(e) => setName(e.target.value)} required maxLength={100} />
        <input type="email" placeholder="Email" value={email} autoComplete="email"
          onChange={(e) => setEmail(e.target.value)} required />
        <input type="password" placeholder="Password (min. 8 characters)" value={password} autoComplete="new-password"
          onChange={(e) => setPassword(e.target.value)} required minLength={8} />
        <button type="submit" disabled={busy}>{busy ? "Creating..." : "Register"}</button>
      </form>
      <p>Already have an account? <Link to="/login">Login</Link></p>
    </div>
  );
};

export default Register;
