import React, { useContext, useState } from "react";
import api from "../api/axiosConfig";
import { AuthContext } from "../context/AuthContext";
import { ToastContext } from "../context/ToastContext";
import useTitle from "../utils/useTitle";
import { errMsg } from "../utils/format";

const Profile = () => {
  useTitle("My Profile");
  const { userInfo, login } = useContext(AuthContext);
  const { showToast } = useContext(ToastContext);
  const [name, setName] = useState(userInfo.name);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const body = { name };
      if (newPassword) { body.currentPassword = currentPassword; body.newPassword = newPassword; }
      const { data } = await api.put("/auth/profile", body);
      login(data); // fresh name + token
      setCurrentPassword(""); setNewPassword("");
      showToast("Profile updated");
    } catch (err) {
      showToast(errMsg(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-form">
      <h2>My Profile</h2>
      <p className="muted">{userInfo.email}</p>
      <form onSubmit={save}>
        <label>Name<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} /></label>
        <h3>Change password (optional)</h3>
        <input type="password" placeholder="Current password" value={currentPassword} autoComplete="current-password"
          onChange={(e) => setCurrentPassword(e.target.value)} />
        <input type="password" placeholder="New password (min. 8 characters)" value={newPassword} autoComplete="new-password"
          onChange={(e) => setNewPassword(e.target.value)} minLength={8} />
        <button type="submit" disabled={busy}>{busy ? "Saving..." : "Save changes"}</button>
      </form>
    </div>
  );
};

export default Profile;
